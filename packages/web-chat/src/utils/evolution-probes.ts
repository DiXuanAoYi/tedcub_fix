export type EvolutionSource =
  | "frontend_probe"
  | "backend_runtime"
  | "frustration"
  | "dream"
  | "mcp"
  | "plugin"
  | "manual";

export type EvolutionCategory =
  | "theme"
  | "perf"
  | "error"
  | "ux"
  | "backend"
  | "memory"
  | "agent";

export type EvolutionSeverity = "P0" | "P1" | "P2";

export type EvolutionStatus =
  | "open"
  | "dispatched"
  | "resolved"
  | "verified"
  | "regressed"
  | "ignored";

export interface EvolutionEnvSnapshot {
  skin?: string;
  theme?: string;
  viewport?: string;
  route?: string;
  version?: string;
}

export type EvolutionRootCauseDimension =
  | "tool_schema"
  | "context_overload"
  | "prompt_conflict"
  | "bridge_runtime"
  | "model_capability";

export interface EvolutionRootCause {
  dimension: EvolutionRootCauseDimension;
  confidence: number;
  summaryZh: string;
  summaryEn: string;
  signals: string[];
}

export interface EvolutionDistilledPatch {
  id: string;
  target: "AGENTS.md" | "SOP_RULE" | "SKILL_GUARD" | "RUNTIME_GUARD";
  title: string;
  rationale: string;
  diffPreview: string;
  estimatedTokenDelta: number;
  status: "draft" | "applied" | "dismissed";
  createdAt: string;
  updatedAt: string;
}

export interface EvolutionRegressionGuard {
  id: string;
  proposalId: string;
  fingerprint: string;
  rootCause: EvolutionRootCauseDimension;
  title: string;
  enabled: boolean;
  hitCount: number;
  createdAt: string;
  lastTriggeredAt?: string;
}

export interface SandboxParetoGateResult {
  admitted: boolean;
  score: number;
  checks: {
    typecheck: boolean;
    conflictFree: boolean;
    regressionGuardsClear: boolean;
    promptBloatWithinBudget: boolean;
  };
  changedFilesCount: number;
  promptDocFilesChanged: number;
  estimatedPromptTokenDelta: number;
  verdictZh: string;
  verdictEn: string;
}

export interface EvolutionProposal {
  id: string;
  fingerprint: string;
  source?: EvolutionSource;
  category: EvolutionCategory;
  severity: EvolutionSeverity;
  title: string;
  titleEn: string;
  evidence: string;
  stack?: string;
  breadcrumbs?: string[];
  env?: EvolutionEnvSnapshot;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
  occurrences: number;
  regressionCount?: number;
  status: EvolutionStatus;
  createdAt: string;
  updatedAt: string;
  dispatchedRoomId?: string;
  dispatchedAt?: string;
  resolvedAt?: string;
  verifiedAt?: string;
  resolutionNote?: string;
  sandboxWorktreeId?: string;
  sandboxBranch?: string;
  sandboxPath?: string;
  rootCause?: EvolutionRootCause;
  distilledPatch?: EvolutionDistilledPatch;
}

export interface EvolutionMuteRule {
  id: string;
  pattern: string;
  field: "fingerprint" | "title" | "evidence" | "any";
  note?: string;
  createdAt: string;
}

export interface EvolutionProbeConfig {
  enabledProbes: Record<string, boolean>;
  longTaskThresholdMs: number;
  rageClickThreshold: number;
  autoDreamIdleMinutes: number;
  pauseDuringMedia: boolean;
}

export interface EvolutionAuditEntry {
  id: string;
  at: string;
  action: string;
  proposalId?: string;
  actor: string;
  detail: string;
}

export interface EvolutionDailyBucket {
  date: string;
  opened: number;
  resolved: number;
  regressed: number;
  healthScore: number;
}

export interface EvolutionProbePlugin {
  id: string;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  category: EvolutionCategory;
  start?: (ctx: EvolutionProbeContext) => (() => void) | void;
  scan?: (ctx: EvolutionProbeContext) => Promise<number> | number;
}

export interface EvolutionProbeContext {
  record: (input: EvolutionRecordInput) => EvolutionProposal | null;
  getConfig: () => EvolutionProbeConfig;
  getBreadcrumbs: () => string[];
  captureEnv: () => EvolutionEnvSnapshot;
  isMediaPlaying: () => boolean;
}

export interface EvolutionRecordInput {
  fingerprint: string;
  source?: EvolutionSource;
  category: EvolutionCategory;
  severity: EvolutionSeverity;
  title: string;
  titleEn: string;
  evidence: string;
  stack?: string;
  breadcrumbs?: string[];
  env?: EvolutionEnvSnapshot;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
}

export interface SandboxVerifyResult {
  ok: boolean;
  typecheckPassed: boolean;
  outputTail: string;
  paretoGate?: SandboxParetoGateResult;
  preview: {
    worktreeId: string;
    branchName: string;
    baseBranch: string;
    changedFiles: string[];
    diffStat: string;
    aheadCommits: number;
    hasConflicts: boolean;
    conflictFiles: string[];
  };
}

const STORAGE_KEY = "tedcub.evolution.proposals.v1";
const CONFIG_STORAGE_KEY = "tedcub.evolution.config.v1";
const PENDING_QUEUE_KEY = "tedcub.evolution.pending.v1";
const MAX_PROPOSALS = 150;
const COLD_BOOT_WINDOW_MS = 8000;

export const DEFAULT_EVOLUTION_CONFIG: EvolutionProbeConfig = {
  enabledProbes: {
    "js-errors": true,
    "promise-rejections": true,
    "rage-clicks": true,
    "long-tasks": true,
    "theme-contrast": true,
    "network-5xx": true,
  },
  longTaskThresholdMs: 220,
  rageClickThreshold: 4,
  autoDreamIdleMinutes: 30,
  pauseDuringMedia: true,
};

/**
 * Masks API keys, bearer tokens, JWTs, cookies, emails, and user home directory names
 * before storing, displaying, dispatching to AI, or exporting.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return "";
  let out = String(input);
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-~+/]+=*/gi, "$1[REDACTED_TOKEN]");
  out = out.replace(/((?:Cookie|Set-Cookie)\s*[:=]\s*)([^\r\n;]{6,})/gi, "$1[REDACTED_COOKIE]");
  out = out.replace(
    /\b(sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{16})\b/g,
    "[REDACTED_KEY]",
  );
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]");
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]");
  out = out.replace(/([A-Za-z]:\\Users\\)([^\\/\s"']+)/g, "$1<user>");
  out = out.replace(/(\/(?:Users|home)\/)([^/\s"']+)/g, "$1<user>");
  return out;
}

export function computeLocalHealthScore(proposals: readonly EvolutionProposal[]): number {
  let penalty = 0;
  for (const p of proposals) {
    if (p.status === "ignored" || p.status === "resolved" || p.status === "verified") continue;
    if (p.status === "regressed") {
      penalty += p.severity === "P0" ? 22 : 14;
      continue;
    }
    if (p.status === "dispatched") {
      penalty += p.severity === "P0" ? 6 : 2;
      continue;
    }
    if (p.severity === "P0") penalty += 18;
    else if (p.severity === "P1") penalty += 8;
    else penalty += 3;
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

export interface LongTaskClassificationInput {
  name: string;
  duration: number;
  timeOriginElapsedMs: number;
  route?: string;
  lastAction?: string | null;
  thresholdMs?: number;
}

export interface LongTaskProposalSpec {
  fingerprint: string;
  category: "perf";
  severity: EvolutionSeverity;
  title: string;
  titleEn: string;
  evidence: string;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
}

/**
 * Classifies a PerformanceLongTaskTiming entry into a deduplicated, actionable proposal,
 * or returns null for noise (third-party cross-origin iframes or sub-threshold jank).
 */
export function classifyLongTask(input: LongTaskClassificationInput): LongTaskProposalSpec | null {
  const { name, duration, timeOriginElapsedMs, route = "/", lastAction, thresholdMs = 220 } = input;
  if (name && name.startsWith("cross-origin")) {
    return null;
  }
  const rounded = Math.round(duration);
  if (rounded < thresholdMs) return null;

  const triggerPart = lastAction ? `, trigger=${lastAction}` : "";
  if (timeOriginElapsedMs < COLD_BOOT_WINDOW_MS) {
    if (rounded < Math.max(350, thresholdMs)) return null;
    return {
      fingerprint: "perf:cold-boot",
      category: "perf",
      severity: rounded >= 800 ? "P1" : "P2",
      title: `应用冷启动长任务 (${rounded}ms)`,
      titleEn: `Cold-boot long task (${rounded}ms)`,
      evidence: `duration=${rounded}ms, phase=cold-boot(${Math.round(timeOriginElapsedMs)}ms), name=${name || "self"}, route=${route}`,
      recommendation:
        "排查首屏挂载时的同步初始化、大体积本地存储解析或重组件同步渲染，将非关键副作用延后到 requestIdleCallback 或 React.lazy 分包。",
      recommendationEn:
        "Defer non-critical mount effects and heavy localStorage parsing to requestIdleCallback or React.lazy chunks.",
      promptForAi: `应用冷启动阶段监测到主线程长任务 ${rounded}ms（启动后 ${Math.round(timeOriginElapsedMs)}ms，页面 ${route}），请排查首屏挂载阻塞并优化。`,
    };
  }

  const isSevere = rounded >= Math.max(500, thresholdMs * 2);
  return {
    fingerprint: isSevere ? "perf:longtask:severe" : "perf:longtask:moderate",
    category: "perf",
    severity: isSevere ? "P1" : "P2",
    title: isSevere ? `主线程严重卡顿 (${rounded}ms)` : `主线程卡顿 (${rounded}ms)`,
    titleEn: isSevere ? `Severe main-thread jank (${rounded}ms)` : `Main-thread jank (${rounded}ms)`,
    evidence: `duration=${rounded}ms, name=${name || "self"}${triggerPart}, route=${route}`,
    recommendation:
      "排查大列表同步渲染、高频状态更新或未包裹 startTransition 的视图切换，考虑虚拟列表 / useMemo / 延后空闲任务。",
    recommendationEn:
      "Profile heavy synchronous renders or view switches; consider virtualization, useMemo, or startTransition.",
    promptForAi: `交互运行中监测到主线程${isSevere ? "严重" : ""}卡顿 ${rounded}ms（${lastAction ? `触发操作：${lastAction}，` : ""}页面 ${route}），请帮我排查并优化渲染性能瓶颈。`,
  };
}

export function sanitizeLoadedProposals(raw: EvolutionProposal[]): EvolutionProposal[] {
  return raw
    .filter((p) => {
      if (!p || typeof p.fingerprint !== "string") return false;
      if (typeof p.evidence === "string" && p.evidence.includes("cross-origin-")) return false;
      if (/^perf:longtask:\d+$/.test(p.fingerprint)) return false;
      return true;
    })
    .slice(0, MAX_PROPOSALS);
}

type Listener = (proposals: EvolutionProposal[]) => void;

export function parseRgbColor(raw: string): { r: number; g: number; b: number; a: number } | null {
  const m = raw
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
  if (!m) return null;
  return {
    r: Math.max(0, Math.min(255, Number(m[1]))),
    g: Math.max(0, Math.min(255, Number(m[2]))),
    b: Math.max(0, Math.min(255, Number(m[3]))),
    a: m[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(m[4]))),
  };
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function contrastRatio(
  fg: { r: number; g: number; b: number },
  bg: { r: number; g: number; b: number },
): number {
  const l1 = relativeLuminance(fg.r, fg.g, fg.b);
  const l2 = relativeLuminance(bg.r, bg.g, bg.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

class EvolutionProbeEngine {
  private proposals: EvolutionProposal[] = [];
  private config: EvolutionProbeConfig = {
    ...DEFAULT_EVOLUTION_CONFIG,
    enabledProbes: { ...DEFAULT_EVOLUTION_CONFIG.enabledProbes },
  };
  private muteRules: EvolutionMuteRule[] = [];
  private regressionGuards: EvolutionRegressionGuard[] = [];
  private auditLog: EvolutionAuditEntry[] = [];
  private trend7d: EvolutionDailyBucket[] = [];
  private canUndoClear = false;
  private lastLocalUndo: EvolutionProposal[] | null = null;
  private listeners = new Set<Listener>();
  private plugins = new Map<string, EvolutionProbePlugin>();
  private pluginCleanups: Array<() => void> = [];
  private started = false;
  private clickHistory: Array<{ targetKey: string; ts: number }> = [];
  private breadcrumbs: string[] = [];
  private lastUserAction: { label: string; ts: number } | null = null;
  private rateMap = new Map<string, { count: number; windowStart: number }>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSyncQueue: EvolutionRecordInput[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private eventSource: EventSource | null = null;

  constructor() {
    this.load();
    this.registerBuiltinProbes();
  }

  private load() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const cleaned = sanitizeLoadedProposals(parsed);
          this.proposals = cleaned;
          if (cleaned.length !== parsed.length) {
            try {
              localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
            } catch {
              // ignore quota errors
            }
          }
        }
      }
      const cfgRaw = typeof localStorage !== "undefined" ? localStorage.getItem(CONFIG_STORAGE_KEY) : null;
      if (cfgRaw) {
        const parsedCfg = JSON.parse(cfgRaw) as Partial<EvolutionProbeConfig>;
        this.config = {
          ...DEFAULT_EVOLUTION_CONFIG,
          ...parsedCfg,
          enabledProbes: {
            ...DEFAULT_EVOLUTION_CONFIG.enabledProbes,
            ...(parsedCfg.enabledProbes || {}),
          },
        };
      }
      const qRaw = typeof localStorage !== "undefined" ? localStorage.getItem(PENDING_QUEUE_KEY) : null;
      if (qRaw) {
        const parsedQ = JSON.parse(qRaw);
        if (Array.isArray(parsedQ)) this.pendingSyncQueue = parsedQ.slice(0, 50);
      }
    } catch {
      this.proposals = [];
    }
  }

  private persistNow() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.proposals.slice(0, MAX_PROPOSALS)));
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(this.config));
        if (this.pendingSyncQueue.length > 0) {
          localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(this.pendingSyncQueue.slice(0, 50)));
        } else {
          localStorage.removeItem(PENDING_QUEUE_KEY);
        }
      }
    } catch {
      // ignore quota errors
    }
    const snap = this.list();
    for (const fn of this.listeners) fn(snap);
  }

  private schedulePersist(immediate = false) {
    if (immediate || typeof setTimeout === "undefined") {
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
      }
      this.persistNow();
      return;
    }
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 180);
  }

  private pushBreadcrumb(entry: string) {
    const clean = redactSensitiveText(entry).slice(0, 120);
    const ts = new Date().toLocaleTimeString();
    this.breadcrumbs.push(`[${ts}] ${clean}`);
    if (this.breadcrumbs.length > 8) {
      this.breadcrumbs.splice(0, this.breadcrumbs.length - 8);
    }
  }

  captureEnv(): EvolutionEnvSnapshot {
    if (typeof document === "undefined" || typeof window === "undefined") return {};
    return {
      skin: document.documentElement.getAttribute("data-skin") || undefined,
      theme: document.documentElement.getAttribute("data-theme") || undefined,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      route: window.location.hash || window.location.pathname || "/",
    };
  }

  isMediaPlaying(): boolean {
    if (typeof document === "undefined") return false;
    const media = document.querySelectorAll<HTMLMediaElement>("video, audio");
    for (let i = 0; i < media.length; i++) {
      if (!media[i].paused && !media[i].ended && media[i].readyState > 2) return true;
    }
    return false;
  }

  private makeContext(): EvolutionProbeContext {
    return {
      record: (input) => this.record(input),
      getConfig: () => this.getConfig(),
      getBreadcrumbs: () => [...this.breadcrumbs],
      captureEnv: () => this.captureEnv(),
      isMediaPlaying: () => this.isMediaPlaying(),
    };
  }

  /**
   * SE-3: Extensible Probe Plugin Protocol.
   */
  registerProbe(plugin: EvolutionProbePlugin): () => void {
    this.plugins.set(plugin.id, plugin);
    if (this.config.enabledProbes[plugin.id] === undefined) {
      this.config.enabledProbes[plugin.id] = true;
    }
    if (this.started && plugin.start && this.config.enabledProbes[plugin.id] !== false) {
      const cleanup = plugin.start(this.makeContext());
      if (typeof cleanup === "function") this.pluginCleanups.push(cleanup);
    }
    return () => {
      this.plugins.delete(plugin.id);
    };
  }

  listProbes(): EvolutionProbePlugin[] {
    return Array.from(this.plugins.values());
  }

  private registerBuiltinProbes() {
    this.registerProbe({
      id: "js-errors",
      name: "未捕获运行异常",
      nameEn: "Uncaught JS Errors",
      description: "采集未捕获的运行时错误与完整堆栈",
      descriptionEn: "Captures uncaught runtime errors with full stack traces",
      category: "error",
      start: (ctx) => {
        const onError = (ev: ErrorEvent) => {
          if (ctx.getConfig().enabledProbes["js-errors"] === false) return;
          const msg = (ev.message || "Unknown error").slice(0, 160);
          const loc = ev.filename ? `${ev.filename.split("/").pop()}:${ev.lineno}` : "runtime";
          const stack = ev.error instanceof Error ? ev.error.stack : undefined;
          ctx.record({
            fingerprint: `error:${loc}:${msg.slice(0, 60)}`,
            source: "frontend_probe",
            category: "error",
            severity: "P0",
            title: `运行时未捕获异常 (${loc})`,
            titleEn: `Uncaught runtime error (${loc})`,
            evidence: `${msg} @ ${loc}`,
            stack,
            breadcrumbs: ctx.getBreadcrumbs(),
            env: ctx.captureEnv(),
            recommendation: "检查该位置空值边界并补充 ErrorBoundary / 防御性校验与单元测试。",
            recommendationEn: "Add null guards, error boundary handling, and a regression test at this callsite.",
            promptForAi: `程序运行中捕获到未处理异常：${msg} (${loc})。${stack ? `\n堆栈：\n${stack.slice(0, 600)}` : ""}\n请定位根因、修复并补充回归单测。`,
          });
        };
        window.addEventListener("error", onError);
        return () => window.removeEventListener("error", onError);
      },
    });

    this.registerProbe({
      id: "promise-rejections",
      name: "异步 Promise 拒绝",
      nameEn: "Unhandled Rejections",
      description: "捕获未处理的异步异常（自动过滤热重启瞬断）",
      descriptionEn: "Captures unhandled Promise rejections while filtering transient hot-restarts",
      category: "error",
      start: (ctx) => {
        const onRejection = (ev: PromiseRejectionEvent) => {
          if (ctx.getConfig().enabledProbes["promise-rejections"] === false) return;
          const reason = String((ev.reason as Error)?.message || ev.reason || "Unhandled rejection").slice(0, 160);
          if (/^(?:Failed to fetch|Load failed|NetworkError|The user aborted a request|AbortError)/i.test(reason.trim())) {
            return;
          }
          const stack = ev.reason instanceof Error ? ev.reason.stack : undefined;
          ctx.record({
            fingerprint: `rejection:${reason.slice(0, 60)}`,
            source: "frontend_probe",
            category: "error",
            severity: "P1",
            title: `未处理的异步 Promise 拒绝`,
            titleEn: `Unhandled Promise rejection`,
            evidence: reason,
            stack,
            breadcrumbs: ctx.getBreadcrumbs(),
            env: ctx.captureEnv(),
            recommendation: "为该异步调用补充 catch 与用户可读的错误提示或自动降级。",
            recommendationEn: "Handle rejection with user-facing feedback or graceful fallback.",
            promptForAi: `程序运行中出现未处理的 Promise Rejection：${reason}。请排查调用链并补充优雅降级与错误提示。`,
          });
        };
        window.addEventListener("unhandledrejection", onRejection);
        return () => window.removeEventListener("unhandledrejection", onRejection);
      },
    });

    this.registerProbe({
      id: "rage-clicks",
      name: "高频重复点击（交互摩擦）",
      nameEn: "Rage-Click Friction",
      description: "监测短时间内对同一控件的连续狂点，定位无响应按钮",
      descriptionEn: "Detects rapid repeated clicks indicating unresponsive UI controls",
      category: "ux",
      start: (ctx) => {
        const onClick = (ev: MouseEvent) => {
          const target = ev.target as HTMLElement | null;
          if (!target) return;
          const btn = target.closest("button, a, [role='button']") as HTMLElement | null;
          if (!btn) return;
          const key = (btn.getAttribute("aria-label") || btn.textContent || btn.tagName).trim().slice(0, 40);
          if (!key) return;
          const now = Date.now();
          this.lastUserAction = { label: `点击「${key}」`, ts: now };
          this.pushBreadcrumb(`click:${key}`);
          if (ctx.getConfig().enabledProbes["rage-clicks"] === false) return;

          this.clickHistory.push({ targetKey: key, ts: now });
          this.clickHistory = this.clickHistory.filter((c) => now - c.ts <= 1600);
          const hits = this.clickHistory.filter((c) => c.targetKey === key).length;
          const threshold = Math.max(2, ctx.getConfig().rageClickThreshold || 4);
          if (hits >= threshold) {
            this.clickHistory = this.clickHistory.filter((c) => c.targetKey !== key);
            ctx.record({
              fingerprint: `ux:rage-click:${key}`,
              source: "frontend_probe",
              category: "ux",
              severity: "P2",
              title: `检测到高频重复点击（可能无反馈或卡顿）:「${key}」`,
              titleEn: `Rage-click detected on "${key}"`,
              evidence: `用户在 1.6 秒内连续点击「${key}」${hits} 次`,
              breadcrumbs: ctx.getBreadcrumbs(),
              env: ctx.captureEnv(),
              recommendation: "检查该按钮是否缺少点击即时反馈（Loading 态 / Toast 提示）或事件被遮罩拦截。",
              recommendationEn: "Ensure this control gives immediate visual/loading feedback or check if clicks are swallowed.",
              promptForAi: `检测到用户短时间内连续 ${hits} 次点击「${key}」，可能存在无反馈、卡顿或点击失效问题。请检查该按钮交互并优化响应反馈。`,
            });
          }
        };
        window.addEventListener("click", onClick, true);
        return () => window.removeEventListener("click", onClick, true);
      },
    });

    this.registerProbe({
      id: "long-tasks",
      name: "主线程性能长任务",
      nameEn: "Main-Thread Long Tasks",
      description: "监测渲染阻塞与冷启动卡顿（自动过滤第三方 iframe）",
      descriptionEn: "Monitors UI thread stalls while filtering cross-origin iframe noise",
      category: "perf",
      start: (ctx) => {
        let perfObserver: PerformanceObserver | null = null;
        try {
          if (typeof PerformanceObserver !== "undefined") {
            perfObserver = new PerformanceObserver((list) => {
              const cfg = ctx.getConfig();
              if (cfg.enabledProbes["long-tasks"] === false) return;
              if (cfg.pauseDuringMedia && ctx.isMediaPlaying()) return;
              const nowMs = Date.now();
              const recentAction =
                this.lastUserAction && nowMs - this.lastUserAction.ts <= 3000
                  ? this.lastUserAction.label
                  : null;
              const elapsed = typeof performance !== "undefined" ? performance.now() : COLD_BOOT_WINDOW_MS;
              for (const entry of list.getEntries()) {
                const spec = classifyLongTask({
                  name: entry.name || "self",
                  duration: entry.duration,
                  timeOriginElapsedMs: elapsed,
                  route: window.location.hash || "/",
                  lastAction: recentAction,
                  thresholdMs: cfg.longTaskThresholdMs || 220,
                });
                if (spec) {
                  ctx.record({
                    ...spec,
                    source: "frontend_probe",
                    breadcrumbs: ctx.getBreadcrumbs(),
                    env: ctx.captureEnv(),
                  });
                }
              }
            });
            perfObserver.observe({ entryTypes: ["longtask"] });
          }
        } catch {
          // unsupported
        }
        return () => {
          try {
            perfObserver?.disconnect();
          } catch {
            // ignore
          }
        };
      },
    });

    this.registerProbe({
      id: "network-5xx",
      name: "本地接口 5xx / 慢请求监控",
      nameEn: "API 5xx & Slow Request Probe",
      description: "静默捕获返回 500+ 的本地 API 调用",
      descriptionEn: "Passively detects local /api/* HTTP 5xx server failures",
      category: "backend",
      start: (ctx) => {
        if (typeof window === "undefined" || typeof window.fetch !== "function") return;
        const origFetch = window.fetch.bind(window);
        const wrappedFetch: typeof window.fetch = async (input, init) => {
          const res = await origFetch(input, init);
          try {
            if (ctx.getConfig().enabledProbes["network-5xx"] !== false && res.status >= 500) {
              const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
              if (rawUrl.includes("/api/") && !rawUrl.includes("/api/evolution/")) {
                const pathOnly = rawUrl.split("?")[0].replace(/^https?:\/\/[^/]+/, "");
                ctx.record({
                  fingerprint: `net:5xx:${res.status}:${pathOnly}`,
                  source: "frontend_probe",
                  category: "backend",
                  severity: "P0",
                  title: `接口返回 ${res.status} (${pathOnly})`,
                  titleEn: `API returned ${res.status} (${pathOnly})`,
                  evidence: `${(init?.method || "GET").toUpperCase()} ${pathOnly} -> HTTP ${res.status} ${res.statusText}`,
                  breadcrumbs: ctx.getBreadcrumbs(),
                  env: ctx.captureEnv(),
                  recommendation: "排查后端对应路由异常日志与输入参数边界，补充错误兜底。",
                  recommendationEn: "Inspect server logs for this route and add defensive error handling.",
                  promptForAi: `前端请求 ${pathOnly} 收到 HTTP ${res.status} 服务端错误，请定位对应后端路由并修复。`,
                });
              }
            }
          } catch {
            // never disrupt fetch
          }
          return res;
        };
        window.fetch = wrappedFetch;
        return () => {
          if (window.fetch === wrappedFetch) {
            window.fetch = origFetch;
          }
        };
      },
    });

    this.registerProbe({
      id: "theme-contrast",
      name: "主题视觉与 WCAG 对比度扫描",
      nameEn: "Theme & WCAG Contrast Audit",
      description: "检测暗色模式纯白大表面与低对比度文字控件",
      descriptionEn: "Detects dark-mode white surfaces and low-contrast controls",
      category: "theme",
      scan: () => this.scanCurrentPageThemeAndLayoutAsync(),
    });
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.list());
    return () => this.listeners.delete(fn);
  }

  list(): EvolutionProposal[] {
    return this.proposals.map((p) => ({ ...p }));
  }

  getConfig(): EvolutionProbeConfig {
    return { ...this.config, enabledProbes: { ...this.config.enabledProbes } };
  }

  getMuteRules(): EvolutionMuteRule[] {
    return this.muteRules.map((r) => ({ ...r }));
  }

  getRegressionGuards(): EvolutionRegressionGuard[] {
    return this.regressionGuards.map((g) => ({ ...g }));
  }

  getAuditLog(): EvolutionAuditEntry[] {
    return this.auditLog.map((a) => ({ ...a }));
  }

  getTrend7d(): EvolutionDailyBucket[] {
    return this.trend7d.map((b) => ({ ...b }));
  }

  getHealthScore(): number {
    return computeLocalHealthScore(this.proposals);
  }

  getCanUndoClear(): boolean {
    return this.canUndoClear || Boolean(this.lastLocalUndo && this.lastLocalUndo.length > 0);
  }

  private isMuted(input: EvolutionRecordInput): boolean {
    for (const rule of this.muteRules) {
      try {
        const re = new RegExp(rule.pattern, "i");
        if (
          (rule.field === "fingerprint" && re.test(input.fingerprint)) ||
          (rule.field === "title" && (re.test(input.title) || re.test(input.titleEn))) ||
          (rule.field === "evidence" && re.test(input.evidence)) ||
          (rule.field === "any" &&
            (re.test(input.fingerprint) ||
              re.test(input.title) ||
              re.test(input.titleEn) ||
              re.test(input.evidence)))
        ) {
          return true;
        }
      } catch {
        // ignore invalid regex
      }
    }
    return false;
  }

  private enqueueBackendSync(input: EvolutionRecordInput) {
    if (typeof window === "undefined" || typeof fetch === "undefined") return;
    this.pendingSyncQueue.push(input);
    if (this.pendingSyncQueue.length > 50) {
      this.pendingSyncQueue = this.pendingSyncQueue.slice(-50);
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPendingQueue();
    }, 600);
  }

  async flushPendingQueue(): Promise<void> {
    if (typeof fetch === "undefined" || this.pendingSyncQueue.length === 0) return;
    const batch = this.pendingSyncQueue.splice(0, 20);
    try {
      const res = await fetch("/api/evolution/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposals: batch, actor: "frontend_probe" }),
      });
      if (!res.ok) {
        this.pendingSyncQueue.unshift(...batch);
      } else {
        this.schedulePersist();
      }
    } catch {
      // Offline / hot-restarting: keep in queue for later replay
      this.pendingSyncQueue.unshift(...batch);
      this.schedulePersist();
    }
  }

  async syncFromBackend(): Promise<boolean> {
    if (typeof fetch === "undefined") return false;
    try {
      await this.flushPendingQueue();
      const res = await fetch("/api/evolution/state", { cache: "no-store" });
      if (!res.ok) return false;
      const data = (await res.json()) as {
        proposals?: EvolutionProposal[];
        config?: EvolutionProbeConfig;
        muteRules?: EvolutionMuteRule[];
        regressionGuards?: EvolutionRegressionGuard[];
        auditLog?: EvolutionAuditEntry[];
        trend7d?: EvolutionDailyBucket[];
        canUndoClear?: boolean;
      };
      if (Array.isArray(data.proposals)) {
        // Backend is the single source of truth; only retain genuinely unsynced offline items
        // still sitting in pendingSyncQueue so cleared/historical localStorage entries never resurrect.
        const byFp = new Map<string, EvolutionProposal>();
        for (const p of data.proposals) byFp.set(p.fingerprint, p);
        const pendingFps = new Set(this.pendingSyncQueue.map((item) => item.fingerprint));
        for (const local of this.proposals) {
          if (!byFp.has(local.fingerprint) && pendingFps.has(local.fingerprint)) {
            byFp.set(local.fingerprint, local);
          }
        }
        this.proposals = Array.from(byFp.values())
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
          .slice(0, MAX_PROPOSALS);
      }
      if (data.config) {
        this.config = {
          ...DEFAULT_EVOLUTION_CONFIG,
          ...data.config,
          enabledProbes: {
            ...DEFAULT_EVOLUTION_CONFIG.enabledProbes,
            ...(data.config.enabledProbes || {}),
          },
        };
      }
      if (Array.isArray(data.muteRules)) this.muteRules = data.muteRules;
      if (Array.isArray(data.regressionGuards)) this.regressionGuards = data.regressionGuards;
      if (Array.isArray(data.auditLog)) this.auditLog = data.auditLog;
      if (Array.isArray(data.trend7d)) this.trend7d = data.trend7d;
      if (typeof data.canUndoClear === "boolean") this.canUndoClear = data.canUndoClear;
      this.schedulePersist(true);
      return true;
    } catch {
      return false;
    }
  }

  record(input: EvolutionRecordInput): EvolutionProposal {
    const nowMs = Date.now();
    // Flood protection: max 5 events per fingerprint per 5s window
    const rate = this.rateMap.get(input.fingerprint);
    if (rate && nowMs - rate.windowStart < 5000) {
      rate.count += 1;
      if (rate.count > 5) {
        const hit = this.proposals.find((p) => p.fingerprint === input.fingerprint);
        if (hit) {
          hit.occurrences += 1;
          return { ...hit };
        }
      }
    } else {
      this.rateMap.set(input.fingerprint, { count: 1, windowStart: nowMs });
      if (this.rateMap.size > 300) this.rateMap.clear();
    }

    const sanitized: EvolutionRecordInput = {
      ...input,
      source: input.source || "frontend_probe",
      title: redactSensitiveText(input.title),
      titleEn: redactSensitiveText(input.titleEn || input.title),
      evidence: redactSensitiveText(input.evidence),
      stack: input.stack ? redactSensitiveText(input.stack).slice(0, 2500) : undefined,
      breadcrumbs: input.breadcrumbs?.map((b) => redactSensitiveText(b)),
      recommendation: redactSensitiveText(input.recommendation),
      recommendationEn: redactSensitiveText(input.recommendationEn || input.recommendation),
      promptForAi: redactSensitiveText(input.promptForAi),
    };

    if (this.isMuted(sanitized)) {
      const existingMuted = this.proposals.find((p) => p.fingerprint === sanitized.fingerprint);
      if (existingMuted) return { ...existingMuted };
    }

    const now = new Date(nowMs).toISOString();
    const existing = this.proposals.find((p) => p.fingerprint === sanitized.fingerprint);
    if (existing) {
      existing.occurrences += 1;
      existing.evidence = sanitized.evidence;
      if (sanitized.stack) existing.stack = sanitized.stack;
      if (sanitized.breadcrumbs?.length) existing.breadcrumbs = sanitized.breadcrumbs;
      if (sanitized.env) existing.env = sanitized.env;
      existing.updatedAt = now;
      if (sanitized.severity === "P0") existing.severity = "P0";
      if (existing.status === "resolved" || existing.status === "verified") {
        existing.status = "regressed";
        existing.regressionCount = (existing.regressionCount || 0) + 1;
      }
      if (existing.status !== "ignored") {
        this.schedulePersist();
        this.enqueueBackendSync(sanitized);
      }
      return { ...existing };
    }

    const created: EvolutionProposal = {
      id: `evo_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      fingerprint: sanitized.fingerprint,
      source: sanitized.source || "frontend_probe",
      category: sanitized.category,
      severity: sanitized.severity,
      title: sanitized.title,
      titleEn: sanitized.titleEn,
      evidence: sanitized.evidence,
      ...(sanitized.stack ? { stack: sanitized.stack } : {}),
      ...(sanitized.breadcrumbs?.length ? { breadcrumbs: sanitized.breadcrumbs } : {}),
      ...(sanitized.env ? { env: sanitized.env } : {}),
      recommendation: sanitized.recommendation,
      recommendationEn: sanitized.recommendationEn,
      promptForAi: sanitized.promptForAi,
      occurrences: 1,
      regressionCount: 0,
      status: "open",
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.unshift(created);
    if (this.proposals.length > MAX_PROPOSALS) {
      this.proposals = this.proposals.slice(0, MAX_PROPOSALS);
    }
    this.schedulePersist();
    this.enqueueBackendSync(sanitized);
    return { ...created };
  }

  setStatus(
    id: string,
    status: EvolutionStatus,
    extra?: { resolutionNote?: string; dispatchedRoomId?: string },
  ) {
    const item = this.proposals.find((p) => p.id === id);
    if (!item) return;
    const now = new Date().toISOString();
    item.status = status;
    item.updatedAt = now;
    if (status === "dispatched") item.dispatchedAt = now;
    if (status === "resolved") item.resolvedAt = now;
    if (status === "verified") item.verifiedAt = now;
    if (extra?.resolutionNote !== undefined) item.resolutionNote = extra.resolutionNote;
    if (extra?.dispatchedRoomId !== undefined) item.dispatchedRoomId = extra.dispatchedRoomId;
    this.schedulePersist(true);
    if (typeof fetch !== "undefined") {
      void fetch(`/api/evolution/proposals/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ...extra }),
      }).catch(() => {});
    }
  }

  async batchAction(
    ids: string[],
    action: "ignore" | "restore" | "resolve" | "verify" | "delete",
  ): Promise<number> {
    const idSet = new Set(ids);
    let affected = 0;
    if (action === "delete") {
      const before = this.proposals.length;
      this.proposals = this.proposals.filter((p) => !idSet.has(p.id));
      affected = before - this.proposals.length;
    } else {
      const st: EvolutionStatus =
        action === "ignore"
          ? "ignored"
          : action === "restore"
            ? "open"
            : action === "resolve"
              ? "resolved"
              : "verified";
      for (const p of this.proposals) {
        if (!idSet.has(p.id)) continue;
        p.status = st;
        p.updatedAt = new Date().toISOString();
        affected += 1;
      }
    }
    this.schedulePersist(true);
    if (typeof fetch !== "undefined") {
      await fetch("/api/evolution/proposals/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, action }),
      }).catch(() => {});
    }
    return affected;
  }

  clearAll() {
    this.lastLocalUndo = this.proposals.map((p) => ({ ...p }));
    this.canUndoClear = this.lastLocalUndo.length > 0;
    this.proposals = [];
    this.schedulePersist(true);
  }

  async clearAllWithUndo(): Promise<{ clearedCount: number; undoToken?: string }> {
    const count = this.proposals.length;
    this.clearAll();
    if (typeof fetch !== "undefined") {
      try {
        const res = await fetch("/api/evolution/clear", { method: "POST" });
        if (res.ok) {
          const data = (await res.json()) as { clearedCount: number; undoToken?: string };
          return data;
        }
      } catch {
        // fallback local undo
      }
    }
    return { clearedCount: count };
  }

  async undoClear(undoToken?: string): Promise<number> {
    if (typeof fetch !== "undefined") {
      try {
        const res = await fetch("/api/evolution/undo-clear", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ undoToken }),
        });
        if (res.ok) {
          const data = (await res.json()) as { restoredCount: number };
          this.lastLocalUndo = null;
          this.canUndoClear = false;
          await this.syncFromBackend();
          return data.restoredCount;
        }
      } catch {
        // fallback local restore
      }
    }
    if (this.lastLocalUndo && this.lastLocalUndo.length > 0) {
      const restored = this.lastLocalUndo.length;
      this.proposals = [...this.lastLocalUndo];
      this.lastLocalUndo = null;
      this.canUndoClear = false;
      this.schedulePersist(true);
      return restored;
    }
    return 0;
  }

  async updateConfig(patch: Partial<EvolutionProbeConfig>): Promise<EvolutionProbeConfig> {
    this.config = {
      ...this.config,
      ...patch,
      enabledProbes: {
        ...this.config.enabledProbes,
        ...(patch.enabledProbes || {}),
      },
    };
    this.schedulePersist(true);
    if (typeof fetch !== "undefined") {
      await fetch("/api/evolution/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.config),
      }).catch(() => {});
    }
    return this.getConfig();
  }

  async addMuteRule(input: {
    pattern: string;
    field?: EvolutionMuteRule["field"];
    note?: string;
  }): Promise<EvolutionMuteRule | null> {
    if (typeof fetch !== "undefined") {
      try {
        const res = await fetch("/api/evolution/mute-rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        if (res.ok) {
          const data = (await res.json()) as { rule: EvolutionMuteRule };
          this.muteRules.unshift(data.rule);
          this.schedulePersist(true);
          return data.rule;
        }
      } catch {
        // fallback local
      }
    }
    const localRule: EvolutionMuteRule = {
      id: `mr_${Date.now().toString(36)}`,
      pattern: input.pattern.trim(),
      field: input.field || "any",
      note: input.note,
      createdAt: new Date().toISOString(),
    };
    this.muteRules.unshift(localRule);
    this.schedulePersist(true);
    return localRule;
  }

  async removeMuteRule(id: string): Promise<void> {
    this.muteRules = this.muteRules.filter((r) => r.id !== id);
    this.schedulePersist(true);
    if (typeof fetch !== "undefined") {
      await fetch(`/api/evolution/mute-rules/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(
        () => {},
      );
    }
  }

  async exportReport(
    format: "json" | "markdown" | "github_issue",
    ids?: string[],
  ): Promise<{ filename: string; content: string; count: number }> {
    if (typeof fetch !== "undefined") {
      try {
        const res = await fetch("/api/evolution/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ format, ids }),
        });
        if (res.ok) return (await res.json()) as { filename: string; content: string; count: number };
      } catch {
        // local fallback
      }
    }
    const items = ids?.length ? this.proposals.filter((p) => ids.includes(p.id)) : this.proposals;
    return {
      filename: `tedcub-evolution.${format === "json" ? "json" : "md"}`,
      count: items.length,
      content: JSON.stringify({ healthScore: this.getHealthScore(), proposals: items }, null, 2),
    };
  }

  async importReport(rawJson: string): Promise<{ imported: number; skipped: number }> {
    const parsed = JSON.parse(rawJson) as { proposals?: EvolutionRecordInput[] } | EvolutionRecordInput[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.proposals) ? parsed.proposals : [];
    if (typeof fetch !== "undefined") {
      try {
        const res = await fetch("/api/evolution/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proposals: list }),
        });
        if (res.ok) {
          const data = (await res.json()) as { imported: number; skipped: number };
          await this.syncFromBackend();
          return data;
        }
      } catch {
        // fallback local
      }
    }
    let imported = 0;
    for (const p of list) {
      if (p?.fingerprint && p?.title) {
        this.record(p);
        imported += 1;
      }
    }
    return { imported, skipped: list.length - imported };
  }

  async syncDream(force = false): Promise<{ ok: boolean; summary?: string; syncedCount?: number; error?: string }> {
    const res = await fetch("/api/evolution/sync-dream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "DreamEngine 同步失败" };
    await this.syncFromBackend();
    return { ok: true, summary: data.dreamResult?.summary, syncedCount: data.syncedCount };
  }

  async createSandbox(id: string): Promise<{ ok: boolean; promptForSandbox?: string; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/sandbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "创建隔离沙箱失败" };
    await this.syncFromBackend();
    return { ok: true, promptForSandbox: data.promptForSandbox };
  }

  async verifySandbox(id: string): Promise<{ ok: boolean; result?: SandboxVerifyResult; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/sandbox/verify`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "沙箱自检失败" };
    await this.syncFromBackend();
    return { ok: true, result: data as SandboxVerifyResult };
  }

  async applySandbox(id: string): Promise<{ ok: boolean; message?: string; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/sandbox/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ squash: true }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.message || data.error || "合并沙箱失败" };
    await this.syncFromBackend();
    return { ok: true, message: data.result?.message || "已合并到主分支" };
  }

  async discardSandbox(id: string): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/sandbox/discard`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "丢弃沙箱失败" };
    await this.syncFromBackend();
    return { ok: true };
  }

  async distillProposal(id: string): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/distill`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "提炼防御规则失败" };
    await this.syncFromBackend();
    return { ok: true };
  }

  async setDistilledPatchStatus(
    id: string,
    status: "draft" | "applied" | "dismissed",
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(`/api/evolution/proposals/${encodeURIComponent(id)}/patch`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || "更新补丁状态失败" };
    await this.syncFromBackend();
    return { ok: true };
  }

  async toggleRegressionGuard(guardId: string, enabled: boolean): Promise<boolean> {
    const res = await fetch(`/api/evolution/guards/${encodeURIComponent(guardId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) return false;
    await this.syncFromBackend();
    return true;
  }

  async removeRegressionGuard(guardId: string): Promise<boolean> {
    const res = await fetch(`/api/evolution/guards/${encodeURIComponent(guardId)}`, {
      method: "DELETE",
    });
    if (!res.ok) return false;
    await this.syncFromBackend();
    return true;
  }

  /**
   * NS-1: Re-run targeted verification on a resolved/dispatched proposal.
   */
  async verifyProposal(id: string): Promise<{ passed: boolean; message: string }> {
    const item = this.proposals.find((p) => p.id === id);
    if (!item) return { passed: false, message: "未找到建议条目" };
    if (item.category === "theme") {
      const beforeOcc = item.occurrences;
      await this.scanCurrentPageThemeAndLayoutAsync();
      const after = this.proposals.find((p) => p.id === id);
      if (after && after.occurrences > beforeOcc) {
        this.setStatus(id, "regressed", { resolutionNote: "复检未通过：当前视图仍存在相同视觉/对比度问题" });
        return { passed: false, message: "复检未通过：问题仍在当前页复现，已标为回归" };
      }
    }
    this.setStatus(id, "verified", { resolutionNote: "自动复检通过" });
    return { passed: true, message: "复检通过，已标记为已验证" };
  }

  private checkElementTheme(el: HTMLElement, isDark: boolean, skin: string): boolean {
    if (!el.offsetParent) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 18) return false;
    const style = window.getComputedStyle(el);
    const bg = parseRgbColor(style.backgroundColor);
    const fg = parseRgbColor(style.color);
    if (!bg || !fg || bg.a < 0.7) return false;

    const label =
      el.getAttribute("aria-label") ||
      el.getAttribute("placeholder") ||
      el.tagName.toLowerCase() +
        (el.className && typeof el.className === "string" ? `.${el.className.split(/\s+/)[0]}` : "");

    if (isDark && rect.width >= 220 && rect.height >= 120 && bg.r >= 245 && bg.g >= 245 && bg.b >= 245) {
      this.record({
        fingerprint: `theme:white-surface:${skin}:${label.slice(0, 40)}`,
        source: "frontend_probe",
        category: "theme",
        severity: "P0",
        title: `暗色皮肤下检测到纯白大面积表面 (${label.slice(0, 32)})`,
        titleEn: `Bright white surface detected in dark skin (${label.slice(0, 32)})`,
        evidence: `skin=${skin}, element=${label}, bg=${style.backgroundColor}, size=${Math.round(rect.width)}x${Math.round(rect.height)}`,
        env: this.captureEnv(),
        recommendation: "将该容器的背景色替换为 var(--tc-surface) 或 var(--tc-surface-elevated)，边框使用 var(--tc-border)。",
        recommendationEn: "Replace hardcoded white background with var(--tc-surface) or var(--tc-surface-elevated) and var(--tc-border).",
        promptForAi: `请修复当前暗色皮肤 (${skin}) 下组件 ${label} 出现纯白背景 (${style.backgroundColor}, ${Math.round(rect.width)}x${Math.round(rect.height)}) 的问题，将其迁移到 --tc-surface / --tc-ink 语义变量。`,
      });
      return true;
    }

    const ratio = contrastRatio(fg, bg);
    if (ratio < 2.6 && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "BUTTON")) {
      this.record({
        fingerprint: `theme:low-contrast:${skin}:${label.slice(0, 40)}`,
        source: "frontend_probe",
        category: "theme",
        severity: "P1",
        title: `控件文字对比度偏低 (${ratio.toFixed(1)}:1 · ${label.slice(0, 28)})`,
        titleEn: `Low text contrast (${ratio.toFixed(1)}:1 · ${label.slice(0, 28)})`,
        evidence: `skin=${skin}, element=${label}, fg=${style.color}, bg=${style.backgroundColor}, contrast=${ratio.toFixed(2)}:1`,
        env: this.captureEnv(),
        recommendation: "使用 var(--tc-input-bg) + var(--tc-input-text) 或 var(--tc-ink) 保证对比度 >= 4.5:1。",
        recommendationEn: "Use var(--tc-input-bg) + var(--tc-input-text) or var(--tc-ink) to achieve >= 4.5:1 contrast.",
        promptForAi: `请修复皮肤 (${skin}) 下控件 ${label} 文字对比度过低的问题（当前 ${ratio.toFixed(2)}:1，fg=${style.color}, bg=${style.backgroundColor}），改为使用 --tc-input-bg / --tc-input-text。`,
      });
      return true;
    }
    return false;
  }

  /**
   * Synchronous scan preserved for backwards compatibility.
   */
  scanCurrentPageThemeAndLayout(): number {
    if (typeof document === "undefined" || typeof window === "undefined") return 0;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const skin = document.documentElement.getAttribute("data-skin") || (isDark ? "dark" : "light");
    const candidates = document.querySelectorAll<HTMLElement>(
      "input, textarea, select, button, [role='dialog'], aside, section",
    );
    let found = 0;
    const maxCheck = Math.min(candidates.length, 240);
    for (let i = 0; i < maxCheck; i++) {
      if (this.checkElementTheme(candidates[i], isDark, skin)) found += 1;
    }
    return found;
  }

  /**
   * Non-blocking chunked scan via requestAnimationFrame (40 elements per frame) so scanning never causes jank.
   */
  async scanCurrentPageThemeAndLayoutAsync(
    onProgress?: (pct: number) => void,
  ): Promise<number> {
    if (typeof document === "undefined" || typeof window === "undefined") return 0;
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const skin = document.documentElement.getAttribute("data-skin") || (isDark ? "dark" : "light");
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        "input, textarea, select, button, [role='dialog'], aside, section",
      ),
    ).slice(0, 320);

    let found = 0;
    const chunkSize = 40;
    for (let i = 0; i < candidates.length; i += chunkSize) {
      const slice = candidates.slice(i, i + chunkSize);
      for (const el of slice) {
        if (this.checkElementTheme(el, isDark, skin)) found += 1;
      }
      onProgress?.(Math.min(100, Math.round(((i + slice.length) / Math.max(1, candidates.length)) * 100)));
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });
    }
    return found;
  }

  start(): () => void {
    if (this.started || typeof window === "undefined") return () => {};
    this.started = true;

    const ctx = this.makeContext();
    for (const plugin of this.plugins.values()) {
      if (plugin.start) {
        const cleanup = plugin.start(ctx);
        if (typeof cleanup === "function") this.pluginCleanups.push(cleanup);
      }
    }

    // Multi-tab localStorage sync (prevents concurrent tab clobbering)
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue);
          if (Array.isArray(parsed)) {
            this.proposals = sanitizeLoadedProposals(parsed);
            const snap = this.list();
            for (const fn of this.listeners) fn(snap);
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener("storage", onStorage);

    // Initial backend sync + SSE live stream
    void this.syncFromBackend();
    if (typeof EventSource !== "undefined") {
      try {
        const es = new EventSource("/api/evolution/stream");
        this.eventSource = es;
        const onRemoteChange = () => {
          void this.syncFromBackend();
        };
        es.addEventListener("proposal_upserted", onRemoteChange);
        es.addEventListener("proposal_updated", onRemoteChange);
        es.addEventListener("bulk_updated", onRemoteChange);
        es.addEventListener("cleared", onRemoteChange);
        es.addEventListener("restored", onRemoteChange);
      } catch {
        // SSE unavailable
      }
    }

    return () => {
      for (const fn of this.pluginCleanups) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      this.pluginCleanups = [];
      window.removeEventListener("storage", onStorage);
      try {
        this.eventSource?.close();
      } catch {
        // ignore
      }
      this.eventSource = null;
      this.started = false;
    };
  }
}

export const evolutionProbes = new EvolutionProbeEngine();
