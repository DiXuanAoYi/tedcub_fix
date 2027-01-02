import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExecutionStep } from "@chat-sop/sop-kernel";
import {
  mapEffortForClaudeCli,
  mapEffortForCodeBuddyCli,
  mapEffortForCodexCli,
  mapEffortForOpenCodeCli,
  type ExternalCliPluginId,
} from "@chat-sop/provider-plugins";
import {
  resolveTurnTimeouts,
  type AgyCliRunOptions,
  type AgyCliRunResult,
  type ExternalCliAuthPolicy,
  type RawAgyToolCallEvent,
} from "./gemini-cli.js";
import { extractRawPathsFromToolInput } from "./agy-acp-client.js";
import { HOST_DEFAULT_ACCOUNT_ID, buildCliAccountSpawnEnv, cliAccountManager } from "./cli-account-manager.js";
import {
  CLI_PORTABLE_COMMAND_NAME,
  checkCliAccountSandbox,
  cleanupContainerBestEffort,
  wrapCliCommandWithSandbox,
} from "./cli-sandbox.js";
import { ReasoningTagStreamFilter } from "./reasoning-stream-filter.js";
import { InTurnWatermark, estimateWatermarkChars } from "./turn-watermark.js";
import { extractCacheWriteTokens, normalizeCodexUsage } from "./usage-accounting.js";
import {
  killProcessTree,
  probeProcessTreeActivity,
  processGuard,
  resolvePlatformSpawn,
} from "./process-guard.js";

/** External CLIs that drive their own proprietary JSON stream; the two ACP bridges are handled separately. */
export type GenericExternalCliProvider = Exclude<
  ExternalCliPluginId,
  "gemini-cli" | "deepseek-harness"
>;

export interface DetectedCliRuntime {
  id: ExternalCliPluginId | "ninerouter" | "zengate" | "ollama";
  binary: string;
  installed: boolean;
  resolvedPath: string | null;
}

export interface ExternalCliHealthProbe {
  provider: ExternalCliPluginId;
  ok: boolean;
  installed: boolean;
  binary: string;
  resolvedPath: string | null;
  version?: string;
  reasonCode?: "not_installed" | "not_executable" | "exec_error";
  warningZh?: string;
  warningEn?: string;
  installCommand?: string;
  loginCommand?: string;
}

const CLI_META_MAP: Record<
  ExternalCliPluginId,
  { label: string; binary: string; installCommand?: string; loginCommand?: string }
> = {
  "gemini-cli": {
    label: "Antigravity CLI (agy)",
    binary: "agy",
    loginCommand: "agy login",
  },
  "deepseek-harness": {
    label: "DeepSeek Harness (dsh ACP)",
    binary: "dsh",
  },
  "claude-cli": {
    label: "Claude Code CLI (claude)",
    binary: "claude",
    installCommand: "npm install -g @anthropic-ai/claude-code",
    loginCommand: "claude login",
  },
  "codebuddy-cli": {
    label: "CodeBuddy Code CLI (codebuddy)",
    binary: "codebuddy",
    installCommand: "npm install -g @tencent-ai/codebuddy-code",
    loginCommand: "codebuddy login",
  },
  "codex-cli": {
    label: "Codex CLI (codex)",
    binary: "codex",
    installCommand: "npm install -g @openai/codex",
    loginCommand: "codex login",
  },
  "opencode-cli": {
    label: "OpenCode CLI (opencode)",
    binary: "opencode",
    installCommand: "npm install -g opencode-ai",
    loginCommand: "opencode auth login",
  },
};

export function hasSandboxedCliAccount(provider: ExternalCliPluginId): boolean {
  return cliAccountManager
    .getSettings(provider)
    .accounts.some((a) => a.enabled && Boolean(a.isolationMode && a.isolationMode !== "dir"));
}

export function isExternalCliRunnable(provider: ExternalCliPluginId): boolean {
  return Boolean(resolveExternalCliBinary(provider)) || hasSandboxedCliAccount(provider);
}

/**
 * Lightweight, non-blocking health probe for an external CLI runner when a user enables
 * or selects it. Verifies binary presence and basic executability within 2.5s without
 * burning model tokens or blocking the server event loop.
 */
export async function probeExternalCliHealth(
  provider: ExternalCliPluginId,
): Promise<ExternalCliHealthProbe> {
  const meta = CLI_META_MAP[provider];
  const resolvedPath = resolveExternalCliBinary(provider);
  if (!resolvedPath) {
    const sandboxAcct = cliAccountManager
      .getSettings(provider)
      .accounts.find((a) => a.enabled && a.isolationMode && a.isolationMode !== "dir");
    if (sandboxAcct?.isolationMode) {
      const sbCheck = await checkCliAccountSandbox({
        provider,
        mode: sandboxAcct.isolationMode,
        sandboxConfig: sandboxAcct.sandboxConfig,
        profileDir: cliAccountManager.getProfileDirDisplay(provider, sandboxAcct.id),
      });
      if (sbCheck.ready) {
        return {
          provider,
          ok: true,
          installed: true,
          binary: meta.binary,
          resolvedPath: CLI_PORTABLE_COMMAND_NAME[provider],
          version: sbCheck.summary,
          installCommand: meta.installCommand,
          loginCommand: meta.loginCommand,
        };
      }
      return {
        provider,
        ok: false,
        installed: false,
        binary: meta.binary,
        resolvedPath: null,
        reasonCode: "not_installed",
        warningZh: sbCheck.summary,
        warningEn: sbCheck.summary,
        installCommand: meta.installCommand,
        loginCommand: meta.loginCommand,
      };
    }
    const installHintZh = meta.installCommand
      ? `请先安装（\`${meta.installCommand}\`）${meta.loginCommand ? `并执行 \`${meta.loginCommand}\` 登录` : ""}，或点击下方「用 AI 一键配置」。`
      : `请先安装 ${meta.label} 并完成登录，或点击下方「用 AI 一键配置」。`;
    const installHintEn = meta.installCommand
      ? `Install it (\`${meta.installCommand}\`)${meta.loginCommand ? ` and sign in via \`${meta.loginCommand}\`` : ""}, or use AI Setup below.`
      : `Install and sign in to ${meta.label}, or use AI Setup below.`;
    return {
      provider,
      ok: false,
      installed: false,
      binary: meta.binary,
      resolvedPath: null,
      reasonCode: "not_installed",
      warningZh: `未在本机检测到 ${meta.label}。${installHintZh}`,
      warningEn: `${meta.label} was not detected on this machine. ${installHintEn}`,
      installCommand: meta.installCommand,
      loginCommand: meta.loginCommand,
    };
  }

  return await new Promise<ExternalCliHealthProbe>((resolve) => {
    const launch = resolvePlatformSpawn(resolvedPath, ["--version"]);
    execFile(
      launch.command,
      launch.args,
      {
        timeout: 4000,
        shell: launch.shell,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
        windowsHide: true,
        env: { ...process.env,
        ...(provider === "codebuddy-cli" ? { CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS: "1" } : {}), NO_COLOR: "1" },
      },
      (err, stdout, stderr) => {
        const versionLine =
          String(stdout || stderr || "")
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find(Boolean)
            ?.slice(0, 80) || undefined;
        if (!err) {
          resolve({
            provider,
            ok: true,
            installed: true,
            binary: meta.binary,
            resolvedPath,
            version: versionLine,
            installCommand: meta.installCommand,
            loginCommand: meta.loginCommand,
          });
          return;
        }
        const errCode = (err as NodeJS.ErrnoException).code;
        if (errCode === "ENOENT" || errCode === "EACCES" || errCode === "EPERM") {
          resolve({
            provider,
            ok: false,
            installed: false,
            binary: meta.binary,
            resolvedPath,
            reasonCode: "not_executable",
            warningZh: `找到 ${meta.binary}（${resolvedPath}），但无法执行（${errCode}）。请检查文件权限或重新安装。`,
            warningEn: `Found ${meta.binary} (${resolvedPath}) but cannot execute it (${errCode}). Check permissions or reinstall.`,
            installCommand: meta.installCommand,
            loginCommand: meta.loginCommand,
          });
          return;
        }
        // Some CLIs print version/help or exit non-zero on `--version` or time out slowly while loading;
        // if the binary exists and spawned, treat as installed & ready (runtime fallback still guards live turns).
        resolve({
          provider,
          ok: true,
          installed: true,
          binary: meta.binary,
          resolvedPath,
          version: versionLine,
          installCommand: meta.installCommand,
          loginCommand: meta.loginCommand,
        });
      },
    );
  });
}

const SESSION_PREFIX_MAP: Record<GenericExternalCliProvider, string> = {
  "claude-cli": "claude:",
  "codebuddy-cli": "codebuddy:",
  "codex-cli": "codex:",
  "opencode-cli": "opencode:",
};

function isWindowsExecutableFile(fullPath: string): boolean {
  try {
    const st = fs.statSync(fullPath);
    if (!st.isFile()) return false;
    return /\.(?:exe|cmd|bat|com)$/i.test(fullPath);
  } catch {
    return false;
  }
}

export function findExecutableInPath(binName: string, extraDirs: string[] = []): string | null {
  if (!binName) return null;
  const isWin = process.platform === "win32";
  const winExts = isWin
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e === ".exe" || e === ".cmd" || e === ".bat" || e === ".com")
    : [];
  const orderedWinExts = winExts.length > 0 ? winExts : [".exe", ".cmd", ".bat", ".com"];

  if (binName.includes("/") || binName.includes("\\")) {
    if (isWin) {
      if (isWindowsExecutableFile(binName)) return binName;
      for (const ext of orderedWinExts) {
        const candidate = `${binName}${ext}`;
        if (isWindowsExecutableFile(candidate)) return candidate;
      }
      return null;
    }
    try {
      fs.accessSync(binName, fs.constants.X_OK);
      return binName;
    } catch {
      return null;
    }
  }

  const home = os.homedir();
  const winExtraDirs = isWin
    ? [
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "agy", "bin") : "",
        process.env.APPDATA ? path.join(process.env.APPDATA, "npm") : "",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "Ollama") : "",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links") : "",
        path.join(home, "scoop", "shims"),
        path.join(home, ".cargo", "bin"),
      ].filter(Boolean)
    : ["/opt/homebrew/bin", "/usr/local/bin"];

  const pathDirs = [
    ...(process.env.PATH || "").split(path.delimiter).filter(Boolean),
    path.join(home, ".local", "bin"),
    path.join(home, ".opencode", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".bun", "bin"),
    ...winExtraDirs,
    ...extraDirs,
  ];
  const seen = new Set<string>();
  const hasExplicitWinExt = isWin && /\.(?:exe|cmd|bat|com)$/i.test(binName);
  for (const dir of pathDirs) {
    if (!dir) continue;
    const key = isWin ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);

    if (isWin) {
      const candidates = hasExplicitWinExt
        ? [path.join(dir, binName)]
        : orderedWinExts.map((ext) => path.join(dir, `${binName}${ext}`));
      for (const full of candidates) {
        if (isWindowsExecutableFile(full)) {
          return full;
        }
      }
      continue;
    }

    const full = path.join(dir, binName);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) {
        fs.accessSync(full, fs.constants.X_OK);
        return full;
      }
    } catch {
      // continue
    }
  }
  return null;
}

const EXTERNAL_CLI_CACHE_TTL_MS = 15_000;
let detectedClisCache: { key: string; at: number; data: DetectedCliRuntime[] } | null = null;
const resolvedCliBinaryCache = new Map<string, { key: string; at: number; value: string | null }>();

function getCliEnvCacheKey(): string {
  return [
    process.env.PATH || "",
    process.env.PATHEXT || "",
    process.env.AGY_CLI_BIN || "",
    process.env.DSH_CLI_BIN || "",
    process.env.DEEPSEEK_HARNESS_BIN || "",
    process.env.CLAUDE_CLI_BIN || "",
    process.env.CODEBUDDY_CLI_BIN || "",
    process.env.CODEX_CLI_BIN || "",
    process.env.OPENCODE_CLI_BIN || "",
    process.env.NINEROUTER_BIN || "",
    process.env.OLLAMA_BIN || "",
    process.env.ZEN_GATE_BIN || "",
    process.env.ZENGATE_BIN || "",
  ].join("\0");
}

export function clearExternalCliDetectionCache(): void {
  detectedClisCache = null;
  resolvedCliBinaryCache.clear();
}

export function resolveExternalCliBinary(
  provider: ExternalCliPluginId | "ninerouter" | "zengate" | "ollama",
  options?: { forceRefresh?: boolean },
): string | null {
  const key = getCliEnvCacheKey();
  if (!options?.forceRefresh) {
    const cached = resolvedCliBinaryCache.get(provider);
    if (cached && cached.key === key && Date.now() - cached.at < EXTERNAL_CLI_CACHE_TTL_MS) {
      return cached.value;
    }
  }
  const value = resolveExternalCliBinaryUncached(provider);
  resolvedCliBinaryCache.set(provider, { key, at: Date.now(), value });
  return value;
}

function resolveExternalCliBinaryUncached(
  provider: ExternalCliPluginId | "ninerouter" | "zengate" | "ollama",
): string | null {
  const envOverride =
    provider === "gemini-cli"
      ? process.env.AGY_CLI_BIN
      : provider === "deepseek-harness"
        ? process.env.DSH_CLI_BIN || process.env.DEEPSEEK_HARNESS_BIN
        : provider === "claude-cli"
        ? process.env.CLAUDE_CLI_BIN
        : provider === "codebuddy-cli"
          ? process.env.CODEBUDDY_CLI_BIN
          : provider === "codex-cli"
          ? process.env.CODEX_CLI_BIN
          : provider === "opencode-cli"
            ? process.env.OPENCODE_CLI_BIN
            : provider === "ninerouter"
              ? process.env.NINEROUTER_BIN
              : provider === "ollama"
                ? process.env.OLLAMA_BIN
                : process.env.ZEN_GATE_BIN || process.env.ZENGATE_BIN;
  if (envOverride?.trim()) {
    return findExecutableInPath(envOverride.trim());
  }
  if (provider === "ninerouter") {
    return findExecutableInPath("9router");
  }
  if (provider === "ollama") {
    if (process.platform === "win32") {
      const winCandidates = [
        process.env.LOCALAPPDATA
          ? path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe")
          : "",
        process.env.ProgramFiles
          ? path.join(process.env.ProgramFiles, "Ollama", "ollama.exe")
          : "",
      ].filter(Boolean);
      for (const cliPath of winCandidates) {
        if (isWindowsExecutableFile(cliPath)) return cliPath;
      }
      return findExecutableInPath("ollama");
    }
    for (const cliPath of [
      "/opt/homebrew/bin/ollama",
      "/opt/homebrew/opt/ollama/bin/ollama",
      path.join(os.homedir(), ".local", "bin", "ollama"),
    ]) {
      try {
        if (fs.existsSync(cliPath)) {
          fs.accessSync(cliPath, fs.constants.X_OK);
          return cliPath;
        }
      } catch {
        // continue
      }
    }
    const found = findExecutableInPath("ollama");
    if (found) return found;
    const appBin = "/Applications/Ollama.app/Contents/Resources/ollama";
    try {
      if (fs.existsSync(appBin)) {
        fs.accessSync(appBin, fs.constants.X_OK);
        return appBin;
      }
    } catch {
      // ignore
    }
    return null;
  }
  if (provider === "zengate") {
    const found = findExecutableInPath("zen-gate") || findExecutableInPath("zengate");
    if (found) return found;
    const homeBin = path.join(
      os.homedir(),
      "bin",
      process.platform === "win32" ? "zen-gate.exe" : "zen-gate",
    );
    try {
      if (fs.existsSync(homeBin)) {
        fs.accessSync(homeBin, fs.constants.X_OK);
        return homeBin;
      }
    } catch {
      // ignore
    }
    return null;
  }
  if (provider === "codebuddy-cli") {
    const found = findExecutableInPath("codebuddy") || findExecutableInPath("cbc");
    if (found) return found;
    if (process.platform === "darwin") {
      const macCandidates = [
        "/Applications/WorkBuddy.app/Contents/Resources/app/bin/codebuddy",
        path.join(os.homedir(), ".codebuddy/bin/codebuddy"),
      ];
      for (const c of macCandidates) {
        if (fs.existsSync(c)) return c;
      }
    }
    return null;
  }
  if (provider === "deepseek-harness") {
    const home = os.homedir();
    const candidates: string[] = [];
    if (process.platform === "win32") {
      if (process.env.LOCALAPPDATA) {
        candidates.push(
          path.join(
            process.env.LOCALAPPDATA,
            "Programs",
            "DeepSeek Harness",
            "resources",
            "runtime",
            "cli",
            "bin",
            "dsh.cmd",
          ),
        );
      }
      if (process.env.ProgramFiles) {
        candidates.push(
          path.join(
            process.env.ProgramFiles,
            "DeepSeek Harness",
            "resources",
            "runtime",
            "cli",
            "bin",
            "dsh.cmd",
          ),
        );
      }
    } else if (process.platform === "darwin") {
      candidates.push(
        "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
        path.join(
          home,
          "Applications",
          "DeepSeek Harness.app",
          "Contents",
          "Resources",
          "runtime",
          "cli",
          "bin",
          "dsh",
        ),
      );
    } else {
      candidates.push(
        "/opt/DeepSeek Harness/resources/runtime/cli/bin/dsh",
        path.join(
          home,
          ".local",
          "share",
          "deepseek-harness",
          "resources",
          "runtime",
          "cli",
          "bin",
          "dsh",
        ),
      );
    }
    for (const candidate of candidates) {
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (process.platform === "win32") return candidate;
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // continue
      }
    }
    return findExecutableInPath("dsh");
  }
  const binaryName =
    provider === "gemini-cli"
      ? "agy"
      : provider === "claude-cli"
        ? "claude"
        : provider === "codex-cli"
          ? "codex"
          : "opencode";
  return findExecutableInPath(binaryName);
}

export function detectInstalledExternalClis(
  options?: { forceRefresh?: boolean },
): DetectedCliRuntime[] {
  const key = getCliEnvCacheKey();
  if (
    !options?.forceRefresh &&
    detectedClisCache &&
    detectedClisCache.key === key &&
    Date.now() - detectedClisCache.at < EXTERNAL_CLI_CACHE_TTL_MS
  ) {
    return detectedClisCache.data;
  }
  const targets: Array<{ id: ExternalCliPluginId | "ninerouter" | "zengate" | "ollama"; binary: string }> = [
    { id: "gemini-cli", binary: "agy" },
    { id: "deepseek-harness", binary: "dsh" },
    { id: "claude-cli", binary: "claude" },
    { id: "codebuddy-cli", binary: "codebuddy" },
    { id: "codex-cli", binary: "codex" },
    { id: "opencode-cli", binary: "opencode" },
    { id: "ninerouter", binary: "9router" },
    { id: "zengate", binary: "zengate" },
    { id: "ollama", binary: "ollama" },
  ];
  const data = targets.map((t) => {
    const resolvedPath = resolveExternalCliBinary(t.id, options);
    return {
      id: t.id,
      binary: t.binary,
      installed: Boolean(resolvedPath),
      resolvedPath,
    };
  });
  detectedClisCache = { key, at: Date.now(), data };
  return data;
}

function unwrapScopedSessionId(
  provider: GenericExternalCliProvider,
  stored?: string,
): string | undefined {
  if (!stored) return undefined;
  const prefix = SESSION_PREFIX_MAP[provider];
  if (stored.startsWith(prefix)) {
    const raw = stored.slice(prefix.length).trim();
    return raw || undefined;
  }
  return undefined;
}

function wrapScopedSessionId(provider: GenericExternalCliProvider, rawSessionId: string): string {
  const clean = rawSessionId.trim();
  if (!clean) return "";
  const prefix = SESSION_PREFIX_MAP[provider];
  return clean.startsWith(prefix) ? clean : `${prefix}${clean}`;
}

export interface ResolvedExternalCliAuthSummary {
  effectiveTier: "readonly" | "workspace" | "full-auto";
  codexSandbox: "read-only" | "workspace-write" | "danger-full-access";
  codexApproval: "never";
  claudePermissionMode: "plan" | "acceptEdits" | "bypassPermissions";
  opencodeAuto: boolean;
  labelZh: string;
  labelEn: string;
}

export function resolveExternalCliAuthSummary(
  authPolicy?: ExternalCliAuthPolicy,
): ResolvedExternalCliAuthSummary {
  const preset = authPolicy?.preset;
  const sandboxMode = authPolicy?.sandboxMode;
  if (preset === "full-auto" || sandboxMode === "full-access") {
    return {
      effectiveTier: "full-auto",
      codexSandbox: "danger-full-access",
      codexApproval: "never",
      claudePermissionMode: "bypassPermissions",
      opencodeAuto: true,
      labelZh: "全自动 → danger-full-access / never",
      labelEn: "Full Auto → danger-full-access / never",
    };
  }
  if (preset === "workspace" || sandboxMode === "workspace-write") {
    return {
      effectiveTier: "workspace",
      codexSandbox: "workspace-write",
      codexApproval: "never",
      claudePermissionMode: "acceptEdits",
      opencodeAuto: false,
      labelZh: "审批执行 → workspace-write / never",
      labelEn: "Ask to Act → workspace-write / never",
    };
  }
  return {
    effectiveTier: "readonly",
    codexSandbox: "read-only",
    codexApproval: "never",
    claudePermissionMode: "plan",
    opencodeAuto: false,
    labelZh: "只读观察 → read-only / never",
    labelEn: "Read-Only → read-only / never",
  };
}

function collectExtraWritableDirs(authPolicy: ExternalCliAuthPolicy | undefined, cwd?: string): string[] {
  const dirs = authPolicy?.allowedDirectories;
  if (!Array.isArray(dirs) || dirs.length === 0) return [];
  const normCwd = cwd ? path.resolve(cwd).toLowerCase() : "";
  const seen = new Set<string>();
  const extras: string[] = [];
  for (const raw of dirs) {
    const clean = (raw || "").trim();
    if (!clean) continue;
    const resolved = path.resolve(clean);
    const key = resolved.toLowerCase();
    if (key === normCwd || seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        extras.push(resolved);
      }
    } catch {
      // Skip inaccessible paths
    }
    if (extras.length >= 8) break;
  }
  return extras;
}

export function buildCliInvocation(
  provider: GenericExternalCliProvider,
  opts: {
    model?: string;
    prompt: string;
    rawSessionId?: string;
    cwd?: string;
    authPolicy?: ExternalCliAuthPolicy;
    effort?: AgyCliRunOptions["effort"];
    fastMode?: boolean;
  },
): { args: string[]; stdinText: string | null; authSummary: ResolvedExternalCliAuthSummary } {
  const cleanModel = (opts.model || "").trim();
  const useModel =
    cleanModel &&
    cleanModel !== "default" &&
    cleanModel !== "demo" &&
    cleanModel !== "demo-local"
      ? cleanModel
      : "";
  const authSummary = resolveExternalCliAuthSummary(opts.authPolicy);
  const extraDirs = collectExtraWritableDirs(opts.authPolicy, opts.cwd);

  if (provider === "claude-cli" || provider === "codebuddy-cli") {
    const args = ["-p", "--output-format", "stream-json", "--verbose"];
    if (provider === "codebuddy-cli") {
      args.push("-y");
    } else {
      args.push("--permission-mode", authSummary.claudePermissionMode);
      if (authSummary.effectiveTier === "readonly") {
        args.push("--disallowedTools", "Edit,Write,NotebookEdit,Bash");
      } else if (authSummary.effectiveTier === "workspace" && extraDirs.length > 0) {
        for (const dir of extraDirs) {
          args.push("--add-dir", dir);
        }
      }
    }
    if (useModel) {
      args.push("--model", useModel);
    }
    const mappedEffort =
      provider === "claude-cli"
        ? mapEffortForClaudeCli(opts.effort)
        : mapEffortForCodeBuddyCli(opts.effort);
    if (mappedEffort) {
      args.push("--effort", mappedEffort);
    }
    if (provider === "claude-cli" && opts.fastMode === true) {
      args.push("--settings", '{"fastMode":true}');
    }
    if (opts.rawSessionId) {
      args.push("--resume", opts.rawSessionId);
    }
    return { args, stdinText: opts.prompt, authSummary };
  }

  if (provider === "codex-cli") {
    // Pass top-level `-a <approval_policy>` and `-s <sandbox_mode>` BEFORE `exec` / `exec resume`
    // so BOTH fresh sessions and resumed sessions deterministically apply the room's active tier
    // (non-interactive `codex exec` has no TTY approval channel, so `never` prevents 25ms
    // `approval request failed` loops while sandbox_mode enforces read-only / workspace-write / full-access).
    const args: string[] = [
      "-a",
      authSummary.codexApproval,
      "-s",
      authSummary.codexSandbox,
    ];
    const mappedCodexEffort = mapEffortForCodexCli(opts.effort);
    if (mappedCodexEffort) {
      args.push("-c", `model_reasoning_effort=${mappedCodexEffort}`);
    }
    if (opts.fastMode === true) {
      args.push("-c", 'service_tier="fast"');
    }
    if (opts.rawSessionId) {
      args.push("exec", "resume", opts.rawSessionId, "--json", "--skip-git-repo-check");
    } else {
      args.push("exec", "--json", "--skip-git-repo-check");
      if (authSummary.codexSandbox === "workspace-write" && extraDirs.length > 0) {
        for (const dir of extraDirs) {
          args.push("--add-dir", dir);
        }
      }
    }
    if (useModel) {
      args.push("--model", useModel);
    }
    args.push("-");
    return { args, stdinText: opts.prompt, authSummary };
  }

  // opencode-cli: `opencode run --format json [--auto] [--model <m>] [--variant <v>] [--session <sid>] <prompt>`
  const args = ["run", "--format", "json"];
  if (authSummary.opencodeAuto) {
    args.push("--auto");
  }
  if (useModel) {
    args.push("--model", useModel);
  }
  const mappedOpenCodeVariant = mapEffortForOpenCodeCli(opts.effort);
  if (mappedOpenCodeVariant) {
    args.push("--variant", mappedOpenCodeVariant);
  }
  if (opts.rawSessionId) {
    args.push("--session", opts.rawSessionId);
  }
  args.push(opts.prompt);
  return { args, stdinText: null, authSummary };
}

export function extractModelUsageContextWindow(
  modelUsage: unknown,
  requestedModel?: string,
): number | undefined {
  if (!modelUsage || typeof modelUsage !== "object" || Array.isArray(modelUsage)) {
    return undefined;
  }
  const req = String(requestedModel || "").trim().toLowerCase();
  let exactWin = 0;
  let prefixWin = 0;
  let maxWin = 0;
  for (const [mKey, mVal] of Object.entries(modelUsage as Record<string, unknown>)) {
    if (!mVal || typeof mVal !== "object") continue;
    const rec = mVal as Record<string, unknown>;
    const cw = Number(rec.contextWindow ?? rec.context_window ?? 0);
    if (!Number.isFinite(cw) || cw <= 0) continue;
    const rounded = Math.round(cw);
    if (rounded > maxWin) maxWin = rounded;
    if (req) {
      const keyLower = mKey.trim().toLowerCase();
      if (keyLower === req) {
        exactWin = rounded;
      } else if (
        !prefixWin &&
        (keyLower.startsWith(`${req}-`) || keyLower.startsWith(`${req}@`) || req.startsWith(`${keyLower}-`))
      ) {
        prefixWin = rounded;
      }
    }
  }
  const resolved = exactWin || prefixWin || maxWin;
  return resolved > 0 ? resolved : undefined;
}

function formatExternalCliToolDetail(input: unknown): string | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return input ? JSON.stringify(input).slice(0, 140) : undefined;
  }
  const rec = input as Record<string, unknown>;
  const filePath =
    rec.file_path || rec.filePath || rec.path || rec.Path || rec.AbsolutePath || rec.TargetFile;
  if (typeof filePath === "string" && filePath.trim()) {
    const trimmed = filePath.trim();
    const parts = trimmed.split(/[\\/]/).filter(Boolean);
    const shortPath = parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : trimmed;
    const num = (v: unknown): number | undefined => {
      if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
      if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10);
      return undefined;
    };
    const startLine = num(rec.StartLine ?? rec.startLine ?? rec.start_line ?? rec.line_start);
    const endLine = num(rec.EndLine ?? rec.endLine ?? rec.end_line ?? rec.line_end);
    if (startLine !== undefined || endLine !== undefined) {
      const range =
        startLine !== undefined && endLine !== undefined
          ? ` (L${startLine}-${endLine})`
          : startLine !== undefined
            ? ` (L${startLine}+)`
            : ` (L1-${endLine})`;
      return `${shortPath}${range}`;
    }
    const offset = num(rec.offset ?? rec.Offset);
    const limit = num(rec.limit ?? rec.Limit);
    if (offset !== undefined || limit !== undefined) {
      const rp: string[] = [];
      if (offset !== undefined) rp.push(`offset=${offset}`);
      if (limit !== undefined) rp.push(`limit=${limit}`);
      return `${shortPath} (${rp.join(",")})`;
    }
    return shortPath;
  }
  return JSON.stringify(input).slice(0, 140);
}

function extractTextFromContentBlocks(blocks: unknown): string {
  if (typeof blocks === "string") return blocks;
  if (!Array.isArray(blocks)) return "";
  const chunks: string[] = [];
  for (const item of blocks) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === "text" && typeof rec.text === "string") {
      chunks.push(rec.text);
    }
  }
  return chunks.join("");
}

/**
 * Unified streaming runner for external AI CLIs (`claude-cli`, `codex-cli`, `opencode-cli`).
 * Mirrors `runAgyCliTurn`'s contract (`AgyCliRunResult`) so Tedcub's segment rollover,
 * live status/step timeline, abort handling, and process-tree cleanup work identically.
 */
export async function runExternalCliTurn(
  provider: GenericExternalCliProvider,
  opts: AgyCliRunOptions,
): Promise<AgyCliRunResult> {
  const startedAt = Date.now();
  const isZh = opts.locale !== "en";
  const hasSandboxedRuntime = Boolean(
    opts.cliAccount?.sandbox && opts.cliAccount.sandbox.isolationMode !== "dir",
  );
  const hostBinary = resolveExternalCliBinary(provider);
  const binary = hostBinary || (hasSandboxedRuntime ? CLI_PORTABLE_COMMAND_NAME[provider] : null);
  const label = CLI_META_MAP[provider].label;

  if (!binary) {
    return {
      ok: false,
      text: "",
      sessionId: "",
      resumed: false,
      ttftMs: null,
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      steps: [],
      error: isZh
        ? `未在本机检测到 ${label}，请先安装登录或在设置中切换可用模型通道。`
        : `${label} was not found on this machine. Please install/sign in or switch provider in Settings.`,
    };
  }

  const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
  const rawSessionId = unwrapScopedSessionId(provider, opts.existingSessionId);
  const { args, stdinText, authSummary } = buildCliInvocation(provider, {
    model: opts.model,
    prompt: opts.prompt,
    rawSessionId,
    cwd,
    authPolicy: opts.authPolicy,
    effort: opts.effort,
    fastMode: opts.fastMode,
  });

  const timeouts = resolveTurnTimeouts({
    timeoutMs: opts.timeoutMs,
    idleTimeoutMs: opts.idleTimeoutMs,
    toolIdleTimeoutMs: opts.toolIdleTimeoutMs,
    maxTimeoutMs: opts.maxTimeoutMs,
  });
  const steps: ExecutionStep[] = [];
  const stepMap = new Map<string, ExecutionStep>();
  const rawToolCallsById = new Map<string, RawAgyToolCallEvent>();
  const rawToolCalls: RawAgyToolCallEvent[] = [];
  const recordRawToolCall = (
    callId: string,
    toolName: string,
    status: string,
    rawInput: Record<string, unknown>,
    command?: string,
    extraPaths?: string[],
  ) => {
    const paths = Array.from(
      new Set([
        ...extractRawPathsFromToolInput(rawInput, command, cwd),
        ...(extraPaths || []).map((p) => (path.isAbsolute(p) ? path.resolve(p) : path.resolve(cwd, p))),
      ]),
    );
    const existing = rawToolCallsById.get(callId);
    if (existing) {
      existing.status = status;
      if (Object.keys(rawInput).length > 0) {
        existing.rawInput = { ...existing.rawInput, ...rawInput };
      }
      if (paths.length > 0) {
        existing.paths = Array.from(new Set([...existing.paths, ...paths]));
      }
      if (command) existing.command = command;
    } else {
      const ev: RawAgyToolCallEvent = { callId, toolName, status, rawInput, paths, command };
      rawToolCallsById.set(callId, ev);
      rawToolCalls.push(ev);
    }
  };
  let streamedText = "";
  let finalText = "";
  let capturedSessionId = rawSessionId || "";
  let ttftMs: number | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let observedContextWindow: number | undefined;
  let sawProviderUsage = false;
  let peakWindowUsage:
    | {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
      }
    | undefined;
  const recordStepWindowUsage = (
    stepIn: number,
    stepOut: number,
    stepCacheRead: number,
    stepCacheWrite: number,
  ) => {
    const inTok = Number.isFinite(stepIn) && stepIn > 0 ? Math.round(stepIn) : 0;
    const outTok = Number.isFinite(stepOut) && stepOut > 0 ? Math.round(stepOut) : 0;
    const crTok = Number.isFinite(stepCacheRead) && stepCacheRead > 0 ? Math.round(stepCacheRead) : 0;
    const cwTok = Number.isFinite(stepCacheWrite) && stepCacheWrite > 0 ? Math.round(stepCacheWrite) : 0;
    const stepWindow = inTok + crTok + cwTok;
    if (stepWindow <= 0) return;
    sawProviderUsage = true;
    const prevPeak = peakWindowUsage
      ? peakWindowUsage.inputTokens + peakWindowUsage.cacheReadTokens + peakWindowUsage.cacheWriteTokens
      : 0;
    if (!peakWindowUsage || stepWindow >= prevPeak) {
      peakWindowUsage = {
        inputTokens: inTok,
        outputTokens: outTok,
        cacheReadTokens: crTok,
        cacheWriteTokens: cwTok,
      };
    }
    watermark.observeProviderWindowTokens(stepWindow);
    opts.onLiveContextUsage?.({
      windowTokens: stepWindow,
      inputTokens: inTok,
      outputTokens: outTok,
      cacheReadTokens: crTok,
      cacheWriteTokens: cwTok,
      ...(observedContextWindow ? { contextWindow: observedContextWindow } : {}),
    });
  };
  let stderrBuf = "";
  let structuredErrorMsg = "";
  let plainStdoutFallback = "";
  let sawStructuredEvent = false;
  let aborted = false;
  let timedOut = false;
  let timeoutReason: "idle" | "tool_idle" | "max_wall_clock" | "context_rollover" | undefined;
  let lastActivityAt = Date.now();
  let activeTools = 0;
  // Black-box in-turn watermark: every structured line a stream-json CLI emits (tool inputs/results,
  // assistant text) is context its session now carries.
  const watermark = new InTurnWatermark(opts.midTurnRolloverTokens ?? 0, opts.prompt);

  const upsertStep = (step: ExecutionStep) => {
    const existing = stepMap.get(step.id);
    if (existing) {
      Object.assign(existing, step);
    } else {
      stepMap.set(step.id, step);
      steps.push(step);
    }
    opts.onStep?.({ ...(stepMap.get(step.id) || step) });
  };

  const reasoningFilter = new ReasoningTagStreamFilter();
  let inlineThinkingBuf = "";
  const emitThinkingChunk = (thinkChunk: string) => {
    if (!thinkChunk) return;
    inlineThinkingBuf += thinkChunk;
    upsertStep({
      id: "ext_cli_inline_thinking",
      kind: "thinking",
      title: isZh ? "模型思考过程" : "Model reasoning",
      outputPreview: inlineThinkingBuf.slice(-2400),
      state: "active",
    });
  };
  const emitDelta = (chunk: string) => {
    if (!chunk) return;
    lastActivityAt = Date.now();
    const filtered = reasoningFilter.push(chunk);
    if (filtered.thinking) emitThinkingChunk(filtered.thinking);
    if (!filtered.text) return;
    if (ttftMs === null) ttftMs = Date.now() - startedAt;
    streamedText += filtered.text;
    opts.onDelta?.(filtered.text);
  };

  const emitFullTextDiff = (nextFull: string) => {
    if (!nextFull) return;
    lastActivityAt = Date.now();
    const cleanFilter = new ReasoningTagStreamFilter();
    const first = cleanFilter.push(nextFull);
    const tail = cleanFilter.flush();
    const cleanFull = `${first.text}${tail.text}`;
    const cleanThink = `${first.thinking}${tail.thinking}`;
    if (cleanThink && !inlineThinkingBuf) {
      emitThinkingChunk(cleanThink);
    }
    if (cleanFull.startsWith(streamedText)) {
      const diff = cleanFull.slice(streamedText.length);
      if (diff) {
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        streamedText += diff;
        opts.onDelta?.(diff);
      }
    } else if (!streamedText && cleanFull) {
      if (ttftMs === null) ttftMs = Date.now() - startedAt;
      streamedText += cleanFull;
      opts.onDelta?.(cleanFull);
    }
    finalText = cleanFull;
  };

  const handleJsonLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== "object") return;
      obj = parsed as Record<string, unknown>;
    } catch {
      plainStdoutFallback += `${line}\n`;
      return;
    }

    sawStructuredEvent = true;
    lastActivityAt = Date.now();

    // Capture session / thread ID across all 3 CLI protocols
    const sid =
      (typeof obj.session_id === "string" && obj.session_id) ||
      (typeof obj.sessionId === "string" && obj.sessionId) ||
      (typeof obj.sessionID === "string" && obj.sessionID) ||
      (typeof obj.thread_id === "string" && obj.thread_id) ||
      (typeof (obj.session as Record<string, unknown> | undefined)?.id === "string" &&
        String((obj.session as Record<string, unknown>).id));
    if (sid) capturedSessionId = sid;

    if (provider === "claude-cli" || provider === "codebuddy-cli") {
      if (obj.type === "stream_event" && obj.event && typeof obj.event === "object") {
        const ev = obj.event as Record<string, unknown>;
        const delta = ev.delta as Record<string, unknown> | undefined;
        if (delta?.type === "text_delta" && typeof delta.text === "string") {
          emitDelta(delta.text);
        } else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
          const thinkBrand = provider === "codebuddy-cli" ? "CodeBuddy" : "Claude";
          opts.onStatus?.(isZh ? `${thinkBrand} 正在深度思考…` : `${thinkBrand} is thinking…`);
        }
        return;
      }

      if (obj.type === "assistant" && obj.message && typeof obj.message === "object") {
        const msg = obj.message as Record<string, unknown>;
        const msgUsage = msg.usage as Record<string, unknown> | undefined;
        if (msgUsage && typeof msgUsage === "object") {
          recordStepWindowUsage(
            Number(msgUsage.input_tokens || 0) || 0,
            Number(msgUsage.output_tokens || 0) || 0,
            Number(msgUsage.cache_read_input_tokens || 0) || 0,
            extractCacheWriteTokens(msgUsage),
          );
        }
        const content = Array.isArray(msg.content) ? msg.content : [];
        const text = extractTextFromContentBlocks(content);
        if (text) emitFullTextDiff(text);
        for (const blk of content) {
          if (!blk || typeof blk !== "object") continue;
          const b = blk as Record<string, unknown>;
          if (b.type === "tool_use") {
            activeTools += 1;
            const callId = String(b.id || `claude_tool_${steps.length + 1}`);
            const name = String(b.name || "tool");
            const toolInput =
              b.input && typeof b.input === "object" && !Array.isArray(b.input)
                ? (b.input as Record<string, unknown>)
                : {};
            const cmdStr =
              typeof (toolInput.command || toolInput.cmd) === "string"
                ? String(toolInput.command || toolInput.cmd)
                : undefined;
            recordRawToolCall(callId, name, "in_progress", toolInput, cmdStr);
            upsertStep({
              id: `cli_${callId}`,
              title: isZh ? `调用工具 · ${name}` : `Tool · ${name}`,
              detail: b.input ? formatExternalCliToolDetail(b.input) : undefined,
              state: "active",
              kind: "tool",
            });
          }
        }
        return;
      }

      if (obj.type === "user" && obj.message && typeof obj.message === "object") {
        const msg = obj.message as Record<string, unknown>;
        const content = Array.isArray(msg.content) ? msg.content : [];
        for (const blk of content) {
          if (!blk || typeof blk !== "object") continue;
          const b = blk as Record<string, unknown>;
          if (b.type === "tool_result" && b.tool_use_id) {
            activeTools = Math.max(0, activeTools - 1);
            const id = `cli_${String(b.tool_use_id)}`;
            const existing = stepMap.get(id);
            if (existing) {
              upsertStep({
                ...existing,
                state: b.is_error ? "error" : "done",
              });
            }
          }
        }
        return;
      }

      if (obj.type === "result") {
        if (typeof obj.result === "string" && obj.result) {
          emitFullTextDiff(obj.result);
        }
        const resolvedWin = extractModelUsageContextWindow(obj.modelUsage, opts.model);
        if (resolvedWin) {
          observedContextWindow = resolvedWin;
          if (peakWindowUsage) {
            const peakWin =
              peakWindowUsage.inputTokens +
              peakWindowUsage.cacheReadTokens +
              peakWindowUsage.cacheWriteTokens;
            if (peakWin > 0) {
              opts.onLiveContextUsage?.({
                windowTokens: peakWin,
                inputTokens: peakWindowUsage.inputTokens,
                outputTokens: peakWindowUsage.outputTokens,
                cacheReadTokens: peakWindowUsage.cacheReadTokens,
                cacheWriteTokens: peakWindowUsage.cacheWriteTokens,
                contextWindow: observedContextWindow,
              });
            }
          }
        }
        const usage = obj.usage as Record<string, unknown> | undefined;
        if (usage) {
          inputTokens = Number(usage.input_tokens || 0) || inputTokens;
          outputTokens = Number(usage.output_tokens || 0) || outputTokens;
          cacheReadTokens = Number(usage.cache_read_input_tokens || 0) || cacheReadTokens;
          cacheWriteTokens = extractCacheWriteTokens(usage) || cacheWriteTokens;
          if (inputTokens > 0 || outputTokens > 0 || cacheReadTokens > 0 || cacheWriteTokens > 0) {
            sawProviderUsage = true;
          }
        }
        return;
      }
      return;
    }

    if (provider === "codex-cli") {
      const evType = String(obj.type || "");
      const item = obj.item as Record<string, unknown> | undefined;
      if (item && typeof item === "object") {
        const itemType = String(item.type || "");
        const itemId = String(item.id || `codex_${steps.length + 1}`);
        if (itemType === "agent_message" || itemType === "message") {
          const text =
            typeof item.text === "string"
              ? item.text
              : extractTextFromContentBlocks(item.content);
          if (text) emitFullTextDiff(text);
        } else if (itemType === "reasoning") {
          opts.onStatus?.(isZh ? "Codex 正在推理规划…" : "Codex is reasoning…");
        } else if (
          itemType === "command_execution" ||
          itemType === "mcp_tool_call" ||
          itemType === "file_change"
        ) {
          const done = evType === "item.completed" || item.status === "completed";
          const failed = item.status === "failed" || Boolean(item.exit_code && Number(item.exit_code) !== 0);
          if (evType === "item.started") activeTools += 1;
          if (done) activeTools = Math.max(0, activeTools - 1);
          const title =
            itemType === "command_execution"
              ? isZh
                ? "执行命令"
                : "Run command"
              : itemType === "file_change"
                ? isZh
                  ? "修改文件"
                  : "Edit file"
                : String(item.tool || item.name || "MCP Tool");
          const detail =
            typeof item.command === "string"
              ? item.command.slice(0, 140)
              : typeof item.path === "string"
                ? item.path
                : undefined;
          const changePaths = Array.isArray(item.changes)
            ? item.changes
                .map((c) =>
                  c && typeof c === "object" && typeof (c as Record<string, unknown>).path === "string"
                    ? String((c as Record<string, unknown>).path)
                    : "",
                )
                .filter(Boolean)
            : [];
          const codexToolName =
            itemType === "command_execution"
              ? "command_execution"
              : itemType === "file_change"
                ? "file_change"
                : String(item.tool || item.name || "mcp_tool");
          recordRawToolCall(
            itemId,
            codexToolName,
            done ? (failed ? "error" : "completed") : "in_progress",
            item,
            typeof item.command === "string" ? item.command : undefined,
            changePaths,
          );
          upsertStep({
            id: `cli_${itemId}`,
            title,
            detail,
            state: done ? (failed ? "error" : "done") : "active",
            kind: "tool",
          });
        }
      }
      if (evType === "turn.failed" && obj.error && typeof obj.error === "object") {
        const msg = String((obj.error as Record<string, unknown>).message || "").trim();
        if (msg) structuredErrorMsg = msg;
      } else if (evType === "error" && typeof obj.message === "string" && obj.message.trim()) {
        structuredErrorMsg = obj.message.trim();
      }
      if (evType === "turn.completed" && obj.usage && typeof obj.usage === "object") {
        const usage = obj.usage as Record<string, unknown>;
        const rawInputTokens = Number(usage.input_tokens || 0) || 0;
        const rawCachedInputTokens = Number(usage.cached_input_tokens || 0) || 0;
        // Codex reports `input_tokens` inclusive of `cached_input_tokens`; normalize so the fresh
        // input ledger excludes cached tokens instead of double counting them in turn totals.
        if (rawInputTokens > 0 || rawCachedInputTokens > 0) {
          sawProviderUsage = true;
          const normalized = normalizeCodexUsage(rawInputTokens, rawCachedInputTokens);
          inputTokens = normalized.input;
          cacheReadTokens = normalized.cacheRead;
          const outTok = Number(usage.output_tokens || 0) || outputTokens;
          const toolCountSoFar = steps.filter((s) => s.kind === "tool").length;
          if (toolCountSoFar === 0) {
            recordStepWindowUsage(normalized.input, outTok, normalized.cacheRead, 0);
          }
        }
        const finalCodexOut = Number(usage.output_tokens || 0) || 0;
        if (finalCodexOut > 0) {
          sawProviderUsage = true;
          outputTokens = finalCodexOut;
        }
      }
      return;
    }

    // opencode-cli JSONL
    const evType = String(obj.type || "");
    const part = obj.part as Record<string, unknown> | undefined;
    if (evType === "text" || part?.type === "text") {
      const delta =
        (typeof obj.delta === "string" && obj.delta) ||
        (typeof part?.delta === "string" && part.delta) ||
        "";
      const text =
        (typeof obj.text === "string" && obj.text) ||
        (typeof part?.text === "string" && part.text) ||
        "";
      if (delta) emitDelta(delta);
      else if (text) emitFullTextDiff(text);
    } else if (evType === "tool_use" || part?.type === "tool") {
      const toolName = String(part?.tool || obj.tool || "tool");
      const callId = String(part?.callID || part?.id || obj.id || `oc_${steps.length + 1}`);
      const partState = part?.state as Record<string, unknown> | undefined;
      const status = String(partState?.status || "");
      const isDone = status === "completed" || status === "error";
      const prevStep = stepMap.get(`cli_${callId}`);
      if (!prevStep && !isDone) activeTools += 1;
      if (prevStep?.state === "active" && isDone) activeTools = Math.max(0, activeTools - 1);
      const inputCandidate = partState?.input ?? part?.input ?? obj.input;
      const rawInput =
        inputCandidate && typeof inputCandidate === "object" && !Array.isArray(inputCandidate)
          ? (inputCandidate as Record<string, unknown>)
          : {};
      const cmdStr =
        typeof (rawInput.command || rawInput.cmd) === "string"
          ? String(rawInput.command || rawInput.cmd)
          : undefined;
      recordRawToolCall(callId, toolName, status || "in_progress", rawInput, cmdStr);
      upsertStep({
        id: `cli_${callId}`,
        title: isZh ? `调用工具 · ${toolName}` : `Tool · ${toolName}`,
        state: status === "error" ? "error" : isDone ? "done" : "active",
        kind: "tool",
      });
    } else if (evType === "step_finish" && part?.tokens && typeof part.tokens === "object") {
      const tokens = part.tokens as Record<string, unknown>;
      const stepIn = Number(tokens.input || 0) || 0;
      const stepOut = Number(tokens.output || 0) || 0;
      const cache = tokens.cache as Record<string, unknown> | undefined;
      const stepCacheRead = cache ? Number(cache.read || 0) || 0 : 0;
      const stepCacheWrite = extractCacheWriteTokens(cache ?? tokens);
      inputTokens += stepIn;
      outputTokens += stepOut;
      cacheReadTokens += stepCacheRead;
      cacheWriteTokens += stepCacheWrite;
      recordStepWindowUsage(stepIn, stepOut, stepCacheRead, stepCacheWrite);
    }
  };

  opts.onStatus?.(
    isZh
      ? `正在通过 ${label} 执行（${authSummary.labelZh}${rawSessionId ? " · 恢复会话" : ""}）…`
      : `Running via ${label} (${authSummary.labelEn}${rawSessionId ? " · resumed" : ""})…`,
  );

  return await new Promise<AgyCliRunResult>((resolve) => {
    const rawEnv: NodeJS.ProcessEnv = {
      ...buildCliAccountSpawnEnv(process.env, opts.cliAccount),
      ...(provider === "codebuddy-cli" ? { CODEBUDDY_CODE_DISABLE_BACKGROUND_TASKS: "1" } : {}),
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    };
    const wrapped = wrapCliCommandWithSandbox({
      provider,
      accountId: opts.cliAccount?.accountId || HOST_DEFAULT_ACCOUNT_ID,
      binary,
      args,
      extraEnv: {
        ...(opts.cliAccount?.env || {}),
        NO_COLOR: "1",
        FORCE_COLOR: "0",
      },
      baseEnv: rawEnv,
      workspaceCwd: cwd,
      sandbox: opts.cliAccount?.sandbox,
    });
    const launch = resolvePlatformSpawn(wrapped.command, wrapped.args);
    const isPosixDetached = process.platform !== "win32";
    const child = spawn(launch.command, launch.args, {
      cwd: wrapped.hostCwd,
      stdio: ["pipe", "pipe", "pipe"],
      detached: isPosixDetached,
      shell: launch.shell,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      windowsHide: true,
      env: wrapped.env,
    });

    const cancelEscalations: Array<() => void> = [];
    const terminateChild = (graceMs: number) => {
      cleanupContainerBestEffort(wrapped.cleanupCommand);
      if (!child.pid) return;
      const handle = killProcessTree(child.pid, {
        graceMs,
        detached: isPosixDetached,
      });
      cancelEscalations.push(handle.cancelEscalation);
    };

    const guardHandle = processGuard.register({
      roomId: opts.roomId || `adhoc_${provider}`,
      kind: "cli-child",
      detail: `${provider}:${opts.model || "default"}`,
      pid: child.pid,
      pgid: isPosixDetached ? child.pid : undefined,
      terminate: (reason, force) => {
        aborted = true;
        terminateChild(force || reason.includes("force") ? 200 : 800);
      },
    });

    // Child processes may exit before consuming stdin (e.g. an auth failure or a
    // fast-exiting wrapper). Writable.write reports EPIPE asynchronously via an
    // 'error' event, so a surrounding try/catch cannot prevent an uncaught error.
    child.stdin?.on("error", () => {
      // The child's exit/error handlers below remain the source of truth for the result.
    });

    if (stdinText !== null) {
      try {
        child.stdin?.write(stdinText);
        child.stdin?.end();
      } catch {
        // ignore broken pipe on early exit
      }
    } else {
      child.stdin?.end();
    }

    let lineBuf = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      lineBuf += chunk.toString("utf8");
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? "";
      for (const l of lines) {
        handleJsonLine(l);
        watermark.add(estimateWatermarkChars(l));
      }
      if (!timedOut && !aborted) {
        const completed = steps.filter((s) => s.kind === "tool" && s.state === "done").length;
        if (watermark.shouldWarnSoft(activeTools, completed)) {
          upsertStep({
            id: "context_rollover_soft",
            kind: "sop",
            title: isZh ? "回合内软水位预警 · 建议优先落盘" : "In-turn soft watermark · prioritize write-back",
            detail: `~${watermark.estimateTokens()}/${watermark.limit} tokens (soft ${watermark.softLimit}) · ${completed} tools`,
            state: "done",
          });
        }
        if (watermark.shouldRotate(activeTools, completed)) {
          timedOut = true;
          timeoutReason = "context_rollover";
          upsertStep({
            id: `context_rollover_${Date.now()}`,
            kind: "sop",
            title: isZh ? "回合内水位闸门 · 安全换段" : "In-turn watermark · safe rollover",
            detail: `~${watermark.estimateTokens()}/${watermark.limit} tokens · ${completed} tools`,
            state: "done",
          });
          terminateChild(400);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const s = chunk.toString("utf8");
      stderrBuf += s;
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    let settled = false;
    const finish = (code: number | null, errMsg?: string) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdogTimer);
      for (const cancel of cancelEscalations.splice(0)) {
        cancel();
      }
      guardHandle.unregister();
      opts.signal?.removeEventListener("abort", onAbort);

      if (lineBuf.trim()) handleJsonLine(lineBuf);

      const flushed = reasoningFilter.flush();
      if (flushed.thinking) emitThinkingChunk(flushed.thinking);
      if (flushed.text) {
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        streamedText += flushed.text;
        opts.onDelta?.(flushed.text);
      }

      const resolvedText = (finalText || streamedText || (!sawStructuredEvent ? plainStdoutFallback : "")).trim();
      const ok = !aborted && !timedOut && !errMsg && code === 0;
      const scopedSessionId = capturedSessionId
        ? wrapScopedSessionId(provider, capturedSessionId)
        : "";

      // Mark any trailing active steps finished
      for (const s of steps) {
        if (s.state === "active") {
          s.state = ok ? "done" : "error";
        }
      }

      const rawErrTail = (errMsg || structuredErrorMsg || stderrBuf.trim().slice(-320) || "").trim();
      const approvalPipeHint =
        !ok && /approval request failed/i.test(`${rawErrTail}\n${resolvedText}`)
          ? isZh
            ? `（当前 ${label} 运行在非交互管道模式，无法弹出 UI 审批；生效映射：${authSummary.labelZh}）`
            : ` (${label} runs in non-interactive pipe mode without interactive UI approval; effective mapping: ${authSummary.labelEn})`
          : "";

      resolve({
        ok,
        aborted,
        timedOut,
        timeoutReason,
        text: resolvedText,
        sessionId: scopedSessionId,
        resumed: Boolean(rawSessionId && capturedSessionId === rawSessionId),
        ttftMs,
        durationMs: Date.now() - startedAt,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        ...(peakWindowUsage ? { peakWindowUsage } : {}),
        ...(observedContextWindow ? { contextWindow: observedContextWindow } : {}),
        ...(sawProviderUsage ? { usageSource: "provider" as const } : {}),
        steps,
        ...(rawToolCalls.length > 0 ? { rawToolCalls } : {}),
        error: ok
          ? undefined
          : aborted
            ? isZh
              ? "已手动中止执行"
              : "Turn aborted by user"
            : timedOut
              ? timeoutReason === "context_rollover"
                ? isZh
                  ? `回合内上下文到达水位（约 ${watermark.estimateTokens()}/${watermark.limit} tokens），已安全换段`
                  : `In-turn context watermark reached; rolled over safely`
                : isZh
                ? `${label} 执行超时，已安全中止`
                : `${label} timed out`
              : `${rawErrTail || `${label} exited with code ${code ?? -1}`}${approvalPipeHint}`,
      });
    };

    const onAbort = () => {
      aborted = true;
      terminateChild(400);
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
      } else {
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    let lastProbeAt = 0;
    let lastProbeCpuSec = -1;
    let probeInFlight = false;
    const watchdogTimer = setInterval(() => {
      if (settled || aborted || timedOut) return;
      const now = Date.now();
      const elapsed = now - startedAt;
      const idle = now - lastActivityAt;
      const idleCap = activeTools > 0 ? timeouts.toolIdleTimeoutMs : timeouts.idleTimeoutMs;
      if (elapsed >= timeouts.maxTimeoutMs) {
        timedOut = true;
        timeoutReason = "max_wall_clock";
        terminateChild(400);
        return;
      }

      if (activeTools > 0 && child.pid && !probeInFlight && now - lastProbeAt >= 8_000) {
        lastProbeAt = now;
        probeInFlight = true;
        void probeProcessTreeActivity(child.pid)
          .then((act) => {
            if (settled || aborted || timedOut) return;
            const cpuMoved = lastProbeCpuSec >= 0 && act.totalCpuSeconds > lastProbeCpuSec + 0.05;
            if (act.totalCpuSeconds > lastProbeCpuSec) lastProbeCpuSec = act.totalCpuSeconds;
            if (act.descendantCount > 0 || cpuMoved) {
              lastActivityAt = Date.now();
              const names =
                act.descendantNames.length > 0 ? act.descendantNames.join(", ") : "child";
              opts.onStatus?.(
                isZh
                  ? `${label} 后台执行中 (${names} · CPU ${act.totalCpuPercent}%)…`
                  : `${label} running subprocess (${names} · CPU ${act.totalCpuPercent}%)…`,
              );
            }
          })
          .finally(() => {
            probeInFlight = false;
          });
      }

      if (idle >= idleCap) {
        timedOut = true;
        timeoutReason = activeTools > 0 ? "tool_idle" : "idle";
        terminateChild(400);
      }
    }, 1000);
    watchdogTimer.unref();

    child.on("error", (err) => {
      finish(-1, err.message);
    });
    child.on("close", (code) => {
      finish(code);
    });
  });
}
