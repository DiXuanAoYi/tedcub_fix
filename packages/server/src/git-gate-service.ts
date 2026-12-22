import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type GitGateMode = "quick" | "full";
export type GitGateStepStatus = "pending" | "running" | "pass" | "fail" | "cancelled";
export type GitGateRunStatus = "running" | "pass" | "fail" | "cancelled";
export type GitGateReportKind = "latest" | "baseline";

const WHITELIST_SCRIPTS = [
  "typecheck",
  "test",
  "build:server",
  "build:web",
  "test:load",
  "test:load:full",
] as const;

type WhitelistScript = (typeof WHITELIST_SCRIPTS)[number];

const TAIL_MAX_CHARS = 4000;
const STEP_TIMEOUT_MS = 10 * 60 * 1000;

export interface GitGateBenchSummary {
  filePath: string;
  mode: string;
  passed: boolean;
  startedAt: string;
  finishedAt: string;
  rps: number | null;
  errorRate: number | null;
  readP95Ms: number | null;
  nextStepsP95Ms: number | null;
  rssFinalMb: number | null;
  logicProbes: {
    malformedRejected: number | null;
    malformedTotal: number | null;
    roomIsolated: boolean | null;
    langIsolated: boolean | null;
    faultNotCached: boolean | null;
    ok: boolean;
  } | null;
  hasRegression: boolean | null;
  regressionCount: number;
  checksSummary: {
    passed: number;
    failed: number;
    skipped: number;
  };
}

export interface GitGateCapabilities {
  hasPackageJson: boolean;
  scripts: WhitelistScript[];
  hasLoadBenchScript: boolean;
  hasServerDist: boolean;
  canRunQuick: boolean;
  canRunFull: boolean;
  quickSteps: string[];
  fullSteps: string[];
}

export interface GitGateStepState {
  id: string;
  label: string;
  status: GitGateStepStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  outputTail: string;
}

export interface GitGateRunState {
  runId: string;
  repoRoot: string;
  mode: GitGateMode;
  status: GitGateRunStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  steps: GitGateStepState[];
  error?: string;
}

export interface GitGateStatusSnapshot {
  dir: string;
  repoRoot: string;
  capabilities: GitGateCapabilities;
  baseline: GitGateBenchSummary | null;
  latest: GitGateBenchSummary | null;
  reports: {
    latestHtmlPath: string | null;
    baselineHtmlPath: string | null;
  };
  run: GitGateRunState | null;
  activeOtherRepo: string | null;
}

interface InternalStepPlan {
  id: string;
  label: string;
  kind: "npm-script" | "load-bench";
  scriptName?: WhitelistScript;
  benchMode?: GitGateMode;
}

interface ActiveRunControl {
  runId: string;
  repoRoot: string;
  cancelled: boolean;
  child: ChildProcess | null;
}

const lastRunsByRepo = new Map<string, GitGateRunState>();
let activeRun: ActiveRunControl | null = null;

function normalizeRepoKey(dir: string): string {
  const resolved = path.resolve(dir);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function getTmpDir(repoRoot: string): string {
  return path.join(repoRoot, ".tmp");
}

function getReportPaths(repoRoot: string) {
  const tmpDir = getTmpDir(repoRoot);
  return {
    tmpDir,
    latestJson: path.join(tmpDir, "bench-latest.json"),
    latestHtml: path.join(tmpDir, "bench-latest.html"),
    baselineJson: path.join(tmpDir, "bench-baseline.json"),
    baselineHtml: path.join(tmpDir, "bench-baseline.html"),
  };
}

function resolveGitRepoRoot(dir: string): string {
  const resolved = path.resolve(dir);
  let cur = resolved;
  while (true) {
    if (fs.existsSync(path.join(cur, ".git"))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return resolved;
    cur = parent;
  }
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function toFiniteOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function toBoolOrNull(val: unknown): boolean | null {
  return typeof val === "boolean" ? val : null;
}

function readBenchSummary(filePath: string): GitGateBenchSummary | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const data = JSON.parse(raw) as Record<string, unknown>;
    const metrics = (data.metrics && typeof data.metrics === "object" ? data.metrics : {}) as Record<string, unknown>;
    const load = (metrics.load && typeof metrics.load === "object" ? metrics.load : {}) as Record<string, unknown>;
    const loadRead = (load.read && typeof load.read === "object" ? load.read : {}) as Record<string, unknown>;
    const loadNs = (load.nextSteps && typeof load.nextSteps === "object" ? load.nextSteps : {}) as Record<string, unknown>;
    const rssMb = (data.rssMb && typeof data.rssMb === "object" ? data.rssMb : {}) as Record<string, unknown>;
    const rawProbes =
      metrics.logicProbes && typeof metrics.logicProbes === "object"
        ? (metrics.logicProbes as Record<string, unknown>)
        : null;
    const checks = Array.isArray(data.checks) ? (data.checks as Array<Record<string, unknown>>) : [];
    const baselineDiff =
      data.baselineDiff && typeof data.baselineDiff === "object"
        ? (data.baselineDiff as Record<string, unknown>)
        : null;
    const regressions = Array.isArray(baselineDiff?.regressions) ? baselineDiff.regressions : [];

    let logicProbes: GitGateBenchSummary["logicProbes"] = null;
    if (rawProbes) {
      const malformedRejected = toFiniteOrNull(rawProbes.malformedRejected);
      const malformedTotal = toFiniteOrNull(rawProbes.malformedTotal);
      const roomIsolated = toBoolOrNull(rawProbes.roomIsolated);
      const langIsolated = toBoolOrNull(rawProbes.langIsolated);
      const faultNotCached = toBoolOrNull(rawProbes.faultNotCached);
      const malformedOk =
        malformedTotal !== null && malformedRejected !== null ? malformedRejected === malformedTotal : false;
      logicProbes = {
        malformedRejected,
        malformedTotal,
        roomIsolated,
        langIsolated,
        faultNotCached,
        ok: malformedOk && roomIsolated === true && langIsolated === true && faultNotCached === true,
      };
    }

    return {
      filePath,
      mode: typeof data.mode === "string" ? data.mode : "quick",
      passed: Boolean(data.passed),
      startedAt: typeof data.startedAt === "string" ? data.startedAt : "",
      finishedAt: typeof data.finishedAt === "string" ? data.finishedAt : "",
      rps: toFiniteOrNull(load.rps),
      errorRate: toFiniteOrNull(load.errorRate),
      readP95Ms: toFiniteOrNull(loadRead.p95),
      nextStepsP95Ms: toFiniteOrNull(loadNs.p95),
      rssFinalMb: toFiniteOrNull(rssMb.final),
      logicProbes,
      hasRegression: baselineDiff ? Boolean(baselineDiff.hasRegression) : null,
      regressionCount: regressions.length,
      checksSummary: {
        passed: checks.filter((c) => c.status === "PASS").length,
        failed: checks.filter((c) => c.status === "FAIL").length,
        skipped: checks.filter((c) => c.status === "SKIP").length,
      },
    };
  } catch {
    return null;
  }
}

export function detectGitGateCapabilities(repoRoot: string): GitGateCapabilities {
  const pkgPath = path.join(repoRoot, "package.json");
  let hasPackageJson = false;
  const scripts: WhitelistScript[] = [];

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { scripts?: Record<string, unknown> };
      hasPackageJson = true;
      const pkgScripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
      for (const name of WHITELIST_SCRIPTS) {
        if (typeof pkgScripts[name] === "string" && (pkgScripts[name] as string).trim()) {
          scripts.push(name);
        }
      }
    } catch {
      hasPackageJson = false;
    }
  }

  const hasLoadBenchScript = fs.existsSync(path.join(repoRoot, "scripts", "load-bench.mjs"));
  const hasServerDist = fs.existsSync(path.join(repoRoot, "packages", "server", "dist", "server.mjs"));
  const quickPlan = buildStepPlan(
    { hasPackageJson, scripts, hasLoadBenchScript, hasServerDist, canRunQuick: false, canRunFull: false, quickSteps: [], fullSteps: [] },
    "quick",
  );
  const fullPlan = buildStepPlan(
    { hasPackageJson, scripts, hasLoadBenchScript, hasServerDist, canRunQuick: false, canRunFull: false, quickSteps: [], fullSteps: [] },
    "full",
  );

  return {
    hasPackageJson,
    scripts,
    hasLoadBenchScript,
    hasServerDist,
    canRunQuick: quickPlan.length > 0,
    canRunFull: fullPlan.length > 0,
    quickSteps: quickPlan.map((s) => s.id),
    fullSteps: fullPlan.map((s) => s.id),
  };
}

function buildStepPlan(caps: GitGateCapabilities, mode: GitGateMode): InternalStepPlan[] {
  const has = (name: WhitelistScript) => caps.scripts.includes(name);
  const steps: InternalStepPlan[] = [];

  if (has("typecheck")) {
    steps.push({ id: "typecheck", label: "typecheck", kind: "npm-script", scriptName: "typecheck" });
  }
  if (has("test")) {
    steps.push({ id: "test", label: "test", kind: "npm-script", scriptName: "test" });
  }

  if (mode === "full") {
    if (has("build:server")) {
      steps.push({ id: "build:server", label: "build:server", kind: "npm-script", scriptName: "build:server" });
    }
    if (has("build:web")) {
      steps.push({ id: "build:web", label: "build:web", kind: "npm-script", scriptName: "build:web" });
    }
    if (caps.hasLoadBenchScript) {
      steps.push({ id: "load-bench:full", label: "load-bench (full)", kind: "load-bench", benchMode: "full" });
    } else if (has("test:load:full")) {
      steps.push({ id: "test:load:full", label: "test:load:full", kind: "npm-script", scriptName: "test:load:full" });
    }
  } else {
    if (caps.hasLoadBenchScript) {
      if (!caps.hasServerDist && has("build:server")) {
        steps.push({ id: "build:server", label: "build:server", kind: "npm-script", scriptName: "build:server" });
      }
      steps.push({ id: "load-bench:quick", label: "load-bench (quick)", kind: "load-bench", benchMode: "quick" });
    } else if (has("test:load")) {
      steps.push({ id: "test:load", label: "test:load", kind: "npm-script", scriptName: "test:load" });
    }
  }

  return steps;
}

export function inspectGitGate(dir: string): GitGateStatusSnapshot {
  const repoRoot = resolveGitRepoRoot(dir);
  const key = normalizeRepoKey(repoRoot);
  const paths = getReportPaths(repoRoot);
  const capabilities = detectGitGateCapabilities(repoRoot);
  const baseline = readBenchSummary(paths.baselineJson);
  const latest = readBenchSummary(paths.latestJson);
  const latestHtmlPath = fs.existsSync(paths.latestHtml) ? paths.latestHtml : null;
  const baselineHtmlPath = fs.existsSync(paths.baselineHtml) ? paths.baselineHtml : null;
  const run = lastRunsByRepo.get(key) ?? null;
  const activeOtherRepo =
    activeRun && normalizeRepoKey(activeRun.repoRoot) !== key ? activeRun.repoRoot : null;

  return {
    dir: path.resolve(dir),
    repoRoot,
    capabilities,
    baseline,
    latest,
    reports: {
      latestHtmlPath,
      baselineHtmlPath,
    },
    run,
    activeOtherRepo,
  };
}

function appendTail(current: string, chunk: string): string {
  const combined = current + chunk;
  return combined.length > TAIL_MAX_CHARS ? combined.slice(-TAIL_MAX_CHARS) : combined;
}

function killChildTree(child: ChildProcess | null): void {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") {
    void execFileAsync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      timeout: 5000,
    }).catch(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    });
    return;
  }
  try {
    child.kill("SIGTERM");
    setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }, 1500).unref();
  } catch {
    // ignore
  }
}

function spawnWhitelistStep(repoRoot: string, step: InternalStepPlan): ChildProcess {
  if (step.kind === "load-bench") {
    const scriptPath = path.join(repoRoot, "scripts", "load-bench.mjs");
    const paths = getReportPaths(repoRoot);
    fs.mkdirSync(paths.tmpDir, { recursive: true });
    const args = [
      scriptPath,
      "--mode",
      step.benchMode === "full" ? "full" : "quick",
      "--json",
      paths.latestJson,
      "--html",
      paths.latestHtml,
    ];
    if (fs.existsSync(paths.baselineJson)) {
      args.push("--baseline", paths.baselineJson, "--fail-on-regression");
    }
    return spawn(process.execPath, args, {
      cwd: repoRoot,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  if (!step.scriptName || !WHITELIST_SCRIPTS.includes(step.scriptName)) {
    throw new Error(`不允许执行非白名单脚本: ${String(step.scriptName)}`);
  }

  if (process.platform === "win32") {
    const comspec = process.env.ComSpec || "cmd.exe";
    return spawn(comspec, ["/d", "/s", "/c", "npm", "run", step.scriptName], {
      cwd: repoRoot,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
  }

  return spawn("npm", ["run", step.scriptName], {
    cwd: repoRoot,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function runStepProcess(
  repoRoot: string,
  stepPlan: InternalStepPlan,
  stepState: GitGateStepState,
  control: ActiveRunControl,
): Promise<{ ok: boolean; cancelled: boolean }> {
  return new Promise((resolve) => {
    const startedMs = Date.now();
    stepState.status = "running";
    stepState.startedAt = new Date(startedMs).toISOString();

    let child: ChildProcess;
    try {
      child = spawnWhitelistStep(repoRoot, stepPlan);
    } catch (err) {
      stepState.status = "fail";
      stepState.exitCode = -1;
      stepState.outputTail = (err as Error)?.message || String(err);
      stepState.finishedAt = new Date().toISOString();
      stepState.durationMs = Date.now() - startedMs;
      resolve({ ok: false, cancelled: false });
      return;
    }

    control.child = child;
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      stepState.outputTail = appendTail(stepState.outputTail, "\n[gate] Step timed out.\n");
      killChildTree(child);
    }, STEP_TIMEOUT_MS);

    child.stdout?.on("data", (buf) => {
      stepState.outputTail = appendTail(stepState.outputTail, buf.toString("utf8"));
    });
    child.stderr?.on("data", (buf) => {
      stepState.outputTail = appendTail(stepState.outputTail, buf.toString("utf8"));
    });

    const finish = (code: number | null, errText?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (control.child === child) control.child = null;
      if (errText) stepState.outputTail = appendTail(stepState.outputTail, `\n${errText}\n`);
      stepState.finishedAt = new Date().toISOString();
      stepState.durationMs = Date.now() - startedMs;
      stepState.exitCode = code;

      if (control.cancelled) {
        stepState.status = "cancelled";
        resolve({ ok: false, cancelled: true });
        return;
      }
      if (!timedOut && code === 0) {
        stepState.status = "pass";
        resolve({ ok: true, cancelled: false });
        return;
      }
      stepState.status = "fail";
      resolve({ ok: false, cancelled: false });
    };

    child.on("error", (err) => finish(-1, err.message));
    child.on("close", (code) => finish(code));
  });
}

export function startGitGateRun(
  dir: string,
  mode: GitGateMode,
): { ok: true; status: GitGateStatusSnapshot } | { ok: false; code: 400 | 409; error: string; status?: GitGateStatusSnapshot } {
  const repoRoot = resolveGitRepoRoot(dir);
  if (activeRun) {
    return {
      ok: false,
      code: 409,
      error: `已有门禁任务正在运行（${activeRun.repoRoot}），请等待完成或先取消。`,
      status: inspectGitGate(dir),
    };
  }

  const caps = detectGitGateCapabilities(repoRoot);
  const plan = buildStepPlan(caps, mode);
  if (plan.length === 0) {
    return {
      ok: false,
      code: 400,
      error: "当前仓库未检测到可执行的白名单门禁脚本（typecheck / test / build:* / load-bench）。",
      status: inspectGitGate(dir),
    };
  }

  const runId = `gate_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const startedMs = Date.now();
  const runState: GitGateRunState = {
    runId,
    repoRoot,
    mode,
    status: "running",
    startedAt: new Date(startedMs).toISOString(),
    finishedAt: null,
    durationMs: null,
    steps: plan.map((s) => ({
      id: s.id,
      label: s.label,
      status: "pending",
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      exitCode: null,
      outputTail: "",
    })),
  };

  const control: ActiveRunControl = {
    runId,
    repoRoot,
    cancelled: false,
    child: null,
  };
  activeRun = control;
  lastRunsByRepo.set(normalizeRepoKey(repoRoot), runState);

  void (async () => {
    let allPassed = true;
    for (let i = 0; i < plan.length; i++) {
      if (control.cancelled) {
        for (let j = i; j < runState.steps.length; j++) {
          runState.steps[j].status = "cancelled";
        }
        allPassed = false;
        break;
      }
      const res = await runStepProcess(repoRoot, plan[i], runState.steps[i], control);
      if (!res.ok) {
        allPassed = false;
        for (let j = i + 1; j < runState.steps.length; j++) {
          runState.steps[j].status = res.cancelled ? "cancelled" : "pending";
        }
        break;
      }
    }

    runState.finishedAt = new Date().toISOString();
    runState.durationMs = Date.now() - startedMs;
    runState.status = control.cancelled ? "cancelled" : allPassed ? "pass" : "fail";
    if (activeRun?.runId === control.runId) {
      activeRun = null;
    }
  })();

  return { ok: true, status: inspectGitGate(dir) };
}

export function cancelGitGateRun(): { ok: true; cancelled: boolean; runId: string | null } {
  if (!activeRun) {
    return { ok: true, cancelled: false, runId: null };
  }
  const target = activeRun;
  target.cancelled = true;
  killChildTree(target.child);
  return { ok: true, cancelled: true, runId: target.runId };
}

export function promoteGitGateBaseline(
  dir: string,
): { ok: true; status: GitGateStatusSnapshot } | { ok: false; error: string } {
  const repoRoot = resolveGitRepoRoot(dir);
  const paths = getReportPaths(repoRoot);
  if (!fs.existsSync(paths.latestJson)) {
    return { ok: false, error: "未找到最新压测报告（.tmp/bench-latest.json），请先运行门禁。" };
  }
  const summary = readBenchSummary(paths.latestJson);
  if (!summary || !summary.passed) {
    return { ok: false, error: "最新压测报告未通过或格式损坏，不能设为基线。" };
  }
  fs.mkdirSync(paths.tmpDir, { recursive: true });
  fs.copyFileSync(paths.latestJson, paths.baselineJson);
  if (fs.existsSync(paths.latestHtml)) {
    fs.copyFileSync(paths.latestHtml, paths.baselineHtml);
  }
  return { ok: true, status: inspectGitGate(dir) };
}

export function readGitGateHtmlReport(
  dir: string,
  kind: GitGateReportKind,
): { ok: true; html: string; filePath: string } | { ok: false; status: 400 | 404; error: string } {
  if (kind !== "latest" && kind !== "baseline") {
    return { ok: false, status: 400, error: "report kind 必须是 latest 或 baseline" };
  }
  const repoRoot = resolveGitRepoRoot(dir);
  const paths = getReportPaths(repoRoot);
  const target = kind === "latest" ? paths.latestHtml : paths.baselineHtml;
  if (!isPathInsideDir(target, paths.tmpDir)) {
    return { ok: false, status: 400, error: "非法报告路径" };
  }
  if (!fs.existsSync(target)) {
    return {
      ok: false,
      status: 404,
      error: kind === "latest" ? "暂无最新 HTML 报告，请先运行压测门禁。" : "暂无基线 HTML 报告。",
    };
  }
  try {
    const realTmp = fs.realpathSync(paths.tmpDir);
    const realTarget = fs.realpathSync(target);
    if (!isPathInsideDir(realTarget, realTmp)) {
      return { ok: false, status: 400, error: "报告路径越界（拒绝符号链接）" };
    }
    const html = fs.readFileSync(realTarget, "utf8");
    return { ok: true, html, filePath: realTarget };
  } catch (err) {
    return { ok: false, status: 404, error: (err as Error)?.message || "读取报告失败" };
  }
}
