import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ExecutionStep, InteractivePromptPayload } from "@chat-sop/sop-kernel";
import {
  formatToolTitle,
  isBenignToolProbeMiss,
  resolveTurnTimeouts,
  type AcpCliFlavor,
  type AgyCliRunOptions,
  type AgyCliRunResult,
  type RawAgyToolCallEvent,
} from "./gemini-cli.js";
import {
  killProcessTree,
  probeProcessTreeActivity,
  processGuard,
  reapRunawaySearchDescendants,
  resolvePlatformSpawn,
} from "./process-guard.js";
import { racePromiseWithAbort } from "./reasoning-stream-filter.js";
import {
  HOST_DEFAULT_ACCOUNT_ID,
  buildCliAccountSpawnEnv,
  cliAccountManager,
  type AccountResetOptions,
  type CliAccountLaunchContext,
} from "./cli-account-manager.js";
import {
  cleanupContainerBestEffort,
  rewriteProxyUrlForContainer,
  toWslPath,
  wrapCliCommandWithSandbox,
} from "./cli-sandbox.js";
import {
  formatInteractivePromptFallbackText,
  interactivePromptSignature,
  isInteractivePromptToolName,
  normalizeInteractivePromptPayload,
} from "./interactive-prompt-parser.js";
import { isPlanToolName, normalizePlanPayload, planSignature } from "./plan-parser.js";
import { TurnProgressMonitor } from "./turn-progress-monitor.js";
import { TEDCUB_ISOLATED_GEMINI_MD } from "./turn-continuation.js";
import { didHostSleepDuringDelay } from "./turn-recovery.js";
import { InTurnWatermark, estimateWatermarkChars } from "./turn-watermark.js";
import { extractCacheWriteTokens } from "./usage-accounting.js";
import {
  DEEPSEEK_HARNESS_DEFAULT_MODEL,
  mapDshReasoningEffort,
  resolveDshPermissionMode,
  toDshModelConfigValue,
} from "./dsh-protocol.js";

interface PendingRpc {
  method: string;
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

type SessionUpdateHandler = (update: Record<string, any>) => void;
type PermissionRpcHandler = (
  params: Record<string, any>,
) => Promise<{ optionId: string }>;

const IDLE_SHUTDOWN_MS = Math.max(
  15_000,
  Number(process.env.TEDCUB_ACP_IDLE_SHUTDOWN_MS || 75_000) || 75_000,
);
const MAX_IDLE_DAEMONS = Math.max(
  0,
  Number.isFinite(Number(process.env.TEDCUB_ACP_MAX_IDLE_DAEMONS))
    ? Number(process.env.TEDCUB_ACP_MAX_IDLE_DAEMONS)
    : 1,
);
const HOST_RULE_FILE_RE = /^(?:gemini|agents)\.md(?:\..+)?$/i;

/**
 * DeepSeek Harness advertises compact tool names (`pwsh`, `write`, `read`, ...).
 * Normalize them to the canonical names Tedcub's titles, guard and resource
 * classifier already understand, while leaving MCP / unknown names untouched.
 */
export function normalizeDeepSeekHarnessToolName(rawName: string): string {
  const name = (rawName || "").trim();
  const key = name.toLowerCase();
  if (key === "pwsh" || key === "powershell" || key === "shell" || key === "bash") return "run_command";
  if (key === "write") return "write_file";
  if (key === "edit" || key === "apply_patch" || key === "patch" || key === "multi_edit" || key === "str_replace") {
    return "edit_file";
  }
  if (key === "read") return "read_file";
  if (key === "grep") return "grep_search";
  if (key === "glob") return "find_by_name";
  if (key === "ls") return "list_dir";
  return name;
}

export function extractRawPathsFromToolInput(
  rawInput: Record<string, unknown>,
  command?: string,
  cwd?: string,
): string[] {
  const out = new Set<string>();
  const baseCwd = cwd && path.isAbsolute(cwd) ? cwd : undefined;
  const homeDirResolved = path.resolve(os.homedir());
  const MALFORMED_PATH_RE = /[*?<>|;`${}()[\]"'\r\n]|%0?\d+[dsx]|\\$/;
  const NON_PROJECT_PSEUDO_PATH_RE =
    /^\/(?:dev|etc|proc|sys|api|v[12]|oauth|graphql)(?:\/|$)|^\/(?:Users|home)\/?$/i;

  const resolveCandidate = (raw: string, requireExistingIfRelative = false): string | null => {
    const trimmed = raw.trim().replace(/[,;:]+$/, "");
    if (!trimmed || MALFORMED_PATH_RE.test(trimmed)) return null;
    if (trimmed.startsWith("~/")) {
      const expanded = path.resolve(path.join(homeDirResolved, trimmed.slice(2)));
      return expanded === homeDirResolved ? null : expanded;
    }
    if (path.isAbsolute(trimmed)) {
      if (
        trimmed.length <= 3 ||
        trimmed.startsWith("/usr/bin") ||
        NON_PROJECT_PSEUDO_PATH_RE.test(trimmed)
      ) {
        return null;
      }
      const resolved = path.resolve(trimmed);
      return resolved === homeDirResolved ? null : resolved;
    }
    if (baseCwd && (/\.(?:py|sh|mjs|cjs|ts|js|rb|md|yaml|yml|json)$/i.test(trimmed) || trimmed.includes("/"))) {
      const candidate = path.resolve(baseCwd, trimmed);
      if (!requireExistingIfRelative || fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  };

  const pathKeys = [
    "AbsolutePath",
    "Path",
    "path",
    "file_path",
    "TargetFile",
    "file",
    "filePath",
    "DirectoryPath",
    "SearchPath",
    "Uri",
    "cwd",
  ];
  for (const key of pathKeys) {
    const val = rawInput[key];
    if (typeof val === "string" && val.trim()) {
      let resolved = resolveCandidate(val, false);
      // DeepSeek Harness merges relative and absolute `file_path` targets across retries.
      // An explicit file-path field is safe to resolve against the session cwd regardless
      // of extension (e.g. a new `.txt` file), so write-policy/pre-image capture covers both.
      if (!resolved && baseCwd && (key === "file_path" || key === "filePath") && !path.isAbsolute(val.trim())) {
        resolved = resolveCandidate(path.resolve(baseCwd, val.trim()), false);
      }
      if (resolved) out.add(resolved);
    }
  }
  if (Array.isArray(rawInput.paths)) {
    for (const item of rawInput.paths) {
      if (typeof item === "string" && item.trim()) {
        const resolved = resolveCandidate(item, false);
        if (resolved) out.add(resolved);
      }
    }
  }
  // Extract target file paths from apply_patch / unified diff payloads (`*** Update File: ...`, `*** Add File: ...`)
  for (const patchKey of ["patch", "input", "diff"] as const) {
    const patchBody = rawInput[patchKey];
    if (typeof patchBody === "string" && patchBody.includes("*** ")) {
      for (const pm of patchBody.matchAll(/^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$|^\*\*\*\s+Move\s+to:\s*(.+)$/gm)) {
        const rawTarget = (pm[1] || pm[2] || "").trim().replace(/^["']|["']$/g, "");
        if (!rawTarget) continue;
        let resolved = resolveCandidate(rawTarget, false);
        if (!resolved && baseCwd && !path.isAbsolute(rawTarget)) {
          resolved = resolveCandidate(path.resolve(baseCwd, rawTarget), false);
        }
        if (resolved) out.add(resolved);
      }
    }
  }
  // Extract quoted paths (supporting spaces, CJK folder names & Windows drive paths)
  // as well as unquoted absolute/relative script paths in shell commands.
  if (command) {
    for (const qm of command.matchAll(/["']([^"'\r\n]{2,320})["']/g)) {
      const inner = qm[1]?.trim() || "";
      if (
        inner.startsWith("/") ||
        inner.startsWith("~/") ||
        /^[a-zA-Z]:[\\/]/.test(inner) ||
        /\.(?:py|sh|mjs|cjs|ts|js|rb|md|yaml|yml|ps1|blend|zip)$/i.test(inner)
      ) {
        const resolved = resolveCandidate(
          inner,
          !path.isAbsolute(inner) && !inner.startsWith("~/") && !/^[a-zA-Z]:[\\/]/.test(inner),
        );
        if (resolved) out.add(resolved);
      }
    }
    const strippedQuotes = command.replace(/["'][^"'\r\n]*["']/g, " ");
    for (const tok of strippedQuotes.split(/\s+/)) {
      const cleanTok = tok.replace(/^[\s"'=(]+/, "").replace(/[),;:]+$/, "");
      if (!cleanTok) continue;
      if (cleanTok.startsWith("/") || cleanTok.startsWith("~/") || /^[a-zA-Z]:[\\/]/.test(cleanTok)) {
        const resolved = resolveCandidate(cleanTok, false);
        if (resolved) out.add(resolved);
      } else if (/\.(?:py|sh|mjs|cjs|ts|js|rb|md|ps1)$/i.test(cleanTok)) {
        const resolved = resolveCandidate(cleanTok, true);
        if (resolved) out.add(resolved);
      }
    }
  }
  return Array.from(out);
}

function isRealAgyBinary(bin: string): boolean {
  const base = path.basename(bin || "").toLowerCase();
  return base === "agy" || base === "agy.exe";
}

/**
 * Prepares an isolated `--gemini-dir` for `agy acp` so host global rules (`~/.gemini/GEMINI.md`,
 * which may hard-lock a single language or persona) never hijack Tedcub's own turn-level language
 * and partner persona — while preserving auth, MCP servers, plugins, skills, and session storage
 * by symlinking non-rule entries from `~/.gemini`.
 *
 * Set `CHAT_SOP_AGY_INHERIT_GLOBAL_RULES=1` to opt out and inherit host `~/.gemini/GEMINI.md`.
 */
export function prepareIsolatedAgyGeminiDir(options?: {
  sourceGeminiDir?: string;
  targetDir?: string;
}): string | null {
  if (process.env.CHAT_SOP_AGY_INHERIT_GLOBAL_RULES === "1") {
    return null;
  }
  const home = os.homedir();
  const sourceDir = options?.sourceGeminiDir || path.join(home, ".gemini");
  // If user has never initialized ~/.gemini yet, let agy initialize ~/.gemini normally on first run
  if (!fs.existsSync(sourceDir)) {
    return null;
  }

  const preferredTarget =
    options?.targetDir ||
    process.env.CHAT_SOP_AGY_GEMINI_DIR?.trim() ||
    path.join(home, ".tedcub", "agy-gemini");

  let targetDir = preferredTarget;
  try {
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  } catch {
    targetDir = path.join(os.tmpdir(), "tedcub-agy-gemini");
    try {
      fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    } catch {
      return null;
    }
  }

  try {
    const srcEntries = fs.readdirSync(sourceDir);
    const keepNames = new Set<string>(["GEMINI.md"]);

    for (const name of srcEntries) {
      if (HOST_RULE_FILE_RE.test(name)) continue;
      keepNames.add(name);
      const srcPath = path.join(sourceDir, name);
      const dstPath = path.join(targetDir, name);

      let srcStat: fs.Stats;
      try {
        srcStat = fs.statSync(srcPath);
      } catch {
        continue;
      }

      let alreadyLinked = false;
      try {
        const dstLstat = fs.lstatSync(dstPath);
        if (dstLstat.isSymbolicLink()) {
          const existingTarget = fs.readlinkSync(dstPath);
          if (path.resolve(targetDir, existingTarget) === path.resolve(srcPath)) {
            alreadyLinked = true;
          }
        }
        if (!alreadyLinked) {
          fs.rmSync(dstPath, { recursive: true, force: true });
        }
      } catch {
        // dst does not exist yet
      }

      if (!alreadyLinked) {
        const linkType = srcStat.isDirectory()
          ? process.platform === "win32"
            ? "junction"
            : "dir"
          : "file";
        try {
          fs.symlinkSync(srcPath, dstPath, linkType);
        } catch {
          // On Windows without symlink privileges, fall back to copying small config files
          if (srcStat.isFile() && srcStat.size <= 512 * 1024) {
            try {
              fs.copyFileSync(srcPath, dstPath);
            } catch {
              // ignore non-critical file
            }
          }
        }
      }
    }

    // Clean up stale entries that disappeared from ~/.gemini
    for (const existingName of fs.readdirSync(targetDir)) {
      if (!keepNames.has(existingName)) {
        try {
          fs.rmSync(path.join(targetDir, existingName), { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }

    const isolatedRulesPath = path.join(targetDir, "GEMINI.md");
    const currentRules = fs.existsSync(isolatedRulesPath)
      ? fs.readFileSync(isolatedRulesPath, "utf8")
      : "";
    if (currentRules !== TEDCUB_ISOLATED_GEMINI_MD) {
      fs.writeFileSync(isolatedRulesPath, TEDCUB_ISOLATED_GEMINI_MD, "utf8");
    }

    return targetDir;
  } catch {
    return null;
  }
}

function formatReadRangeSuffix(args: Record<string, any>): string {
  const num = (v: unknown): number | undefined => {
    if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
    if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number.parseInt(v.trim(), 10);
    return undefined;
  };
  const startLine = num(args.StartLine ?? args.startLine ?? args.start_line ?? args.line_start);
  const endLine = num(args.EndLine ?? args.endLine ?? args.end_line ?? args.line_end);
  if (startLine !== undefined || endLine !== undefined) {
    if (startLine !== undefined && endLine !== undefined) return ` (L${startLine}-${endLine})`;
    if (startLine !== undefined) return ` (L${startLine}+)`;
    return ` (L1-${endLine})`;
  }
  const offset = num(args.offset ?? args.Offset);
  const limit = num(args.limit ?? args.Limit);
  if (offset !== undefined || limit !== undefined) {
    const parts: string[] = [];
    if (offset !== undefined) parts.push(`offset=${offset}`);
    if (limit !== undefined) parts.push(`limit=${limit}`);
    return ` (${parts.join(",")})`;
  }
  return "";
}

function formatToolDetail(
  toolName: string,
  args?: Record<string, any>,
  fallbackTitle?: string,
): string | undefined {
  if (args && typeof args === "object") {
    const cmd = args.CommandLine || args.command || args.cmd;
    if (typeof cmd === "string" && cmd.trim()) {
      return cmd.trim().slice(0, 140);
    }
    const filePath =
      args.AbsolutePath ||
      args.Path ||
      args.path ||
      args.file_path ||
      args.filePath ||
      args.TargetFile ||
      args.DirectoryPath ||
      args.SearchPath;
    if (typeof filePath === "string" && filePath.trim()) {
      const parts = filePath.split(/[\\/]/).filter(Boolean);
      const shortPath = parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : filePath;
      return `${shortPath}${formatReadRangeSuffix(args)}`;
    }
    const query = args.Query || args.query || args.Pattern || args.pattern || args.url || args.Url;
    if (typeof query === "string" && query.trim()) {
      return query.trim().slice(0, 120);
    }
    const mcpTool = args.ToolName || args.ServerName;
    const isScheduleTool =
      /tedcub_schedule/i.test(toolName) || /tedcub_schedule/i.test(String(args.ToolName || ""));
    if (isScheduleTool) {
      const schedArgs =
        args.Arguments && typeof args.Arguments === "object" && !Array.isArray(args.Arguments)
          ? (args.Arguments as Record<string, unknown>)
          : args;
      const isSelfCheck = schedArgs.purpose === "self_check";
      const schedTitle = typeof schedArgs.title === "string" ? schedArgs.title.trim() : "";
      const delaySec =
        typeof schedArgs.delaySeconds === "number" && Number.isFinite(schedArgs.delaySeconds)
          ? Math.round(schedArgs.delaySeconds)
          : undefined;
      const delayLabel = delaySec
        ? delaySec >= 60
          ? ` · ${Math.round(delaySec / 60)}分钟后`
          : ` · ${delaySec}秒后`
        : "";
      if (isSelfCheck) {
        return `后台复查${schedTitle ? ` · ${schedTitle}` : ""}${delayLabel}`.slice(0, 120);
      }
      return `tedcub-memory:tedcub_schedule${schedTitle ? ` · ${schedTitle}` : ""}${delayLabel}`.slice(
        0,
        120,
      );
    }
    if (typeof mcpTool === "string" && mcpTool.trim()) {
      const base = `${args.ServerName ? `${args.ServerName}:` : ""}${args.ToolName || ""}`;
      let mcpArgs: Record<string, unknown> | undefined;
      if (args.Arguments && typeof args.Arguments === "object" && !Array.isArray(args.Arguments)) {
        mcpArgs = args.Arguments as Record<string, unknown>;
      } else if (typeof args.Arguments === "string" && args.Arguments.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(args.Arguments);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            mcpArgs = parsed as Record<string, unknown>;
          }
        } catch {
          // ignore malformed JSON string
        }
      }
      if (!mcpArgs) return base;
      const hints: string[] = [];
      if (typeof mcpArgs.action === "string" && mcpArgs.action.trim()) {
        hints.push(mcpArgs.action.trim());
      }
      if (typeof mcpArgs.tabId === "number" || typeof mcpArgs.tabId === "string") {
        const tid = String(mcpArgs.tabId).trim();
        if (tid) hints.push(`tab ${tid}`);
      }
      if (typeof mcpArgs.browser === "string" && mcpArgs.browser.trim()) {
        hints.push(mcpArgs.browser.trim().slice(0, 28));
      }
      if (typeof mcpArgs.ref === "number" || typeof mcpArgs.ref === "string") {
        const r = String(mcpArgs.ref).trim();
        if (r) hints.push(r.startsWith("ref=") ? r : `ref=${r}`);
      } else if (typeof mcpArgs.elementId === "string" && mcpArgs.elementId.trim()) {
        hints.push(mcpArgs.elementId.trim().slice(0, 24));
      } else if (typeof mcpArgs.selector === "string" && mcpArgs.selector.trim()) {
        hints.push(mcpArgs.selector.trim().slice(0, 28));
      } else if (typeof mcpArgs.app === "string" && mcpArgs.app.trim()) {
        hints.push(mcpArgs.app.trim().slice(0, 24));
      }
      return hints.length > 0 ? `${base} (${hints.join(", ")})`.slice(0, 120) : base;
    }
  }
  if (typeof fallbackTitle === "string" && fallbackTitle.trim()) {
    return fallbackTitle.trim().slice(0, 140);
  }
  return toolName || undefined;
}

function tailWindow(text: string, maxLen = 3200): string {
  const clean = text.replace(/\r\n/g, "\n");
  if (clean.length <= maxLen) return clean;
  return `…${clean.slice(-maxLen)}`;
}

function extractLatestLine(text: string, maxLen = 120): string | undefined {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return undefined;
  const last = lines[lines.length - 1];
  return last.length > maxLen ? `${last.slice(0, maxLen)}…` : last;
}

function extractToolPreviewText(value: unknown, depth = 0): string | undefined {
  if (depth > 4 || value == null) return undefined;
  if (typeof value === "string") {
    const clean = value.replace(/\r\n/g, "\n").trim();
    return clean || undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => {
        if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          return (
            extractToolPreviewText(obj.content, depth + 1) ||
            extractToolPreviewText(obj.text, depth + 1) ||
            extractToolPreviewText(obj.error, depth + 1) ||
            extractToolPreviewText(obj.message, depth + 1) ||
            extractToolPreviewText(item, depth + 1)
          );
        }
        return extractToolPreviewText(item, depth + 1);
      })
      .filter((s): s is string => Boolean(s));
    const joined = parts.join("\n").trim();
    return joined || undefined;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const preferred =
      extractToolPreviewText(obj.error, depth + 1) ||
      extractToolPreviewText(obj.message, depth + 1) ||
      extractToolPreviewText(obj.reason, depth + 1) ||
      extractToolPreviewText(obj.text, depth + 1) ||
      extractToolPreviewText(obj.content, depth + 1) ||
      extractToolPreviewText(obj.output, depth + 1) ||
      extractToolPreviewText(obj.result, depth + 1);
    if (preferred) return preferred;
    try {
      const keys = Object.keys(obj);
      if (keys.length === 0) return undefined;
      const serialized = JSON.stringify(obj);
      return serialized && serialized !== "{}" ? serialized : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function extractToolOutputPreview(update: Record<string, any>): string | undefined {
  const candidates = [
    update.rawOutput,
    update.output,
    update.error,
    update.content,
    update.result,
    update._meta?.error,
    update.statusMessage,
    update.message,
    update.reason,
  ];
  for (const candidate of candidates) {
    const text = extractToolPreviewText(candidate);
    if (text) {
      return text.length > 420 ? `${text.slice(0, 420)}\n…` : text;
    }
  }
  return undefined;
}

const ACCOUNT_SCOPE_MARK = "::acct:";

export function resolveDaemonWorkspaceCwd(
  flavor: AcpCliFlavor,
  spawnCwd: string,
  account?: CliAccountLaunchContext,
): string {
  const sb = account?.sandbox;
  if (sb?.isolationMode === "container") {
    const runtime = sb.sandboxConfig.containerRuntime || (process.platform === "win32" ? "wsl" : "docker");
    if (runtime !== "wsl") {
      // Never mount os.homedir() into an isolated Docker/Podman container when no room workspace is given.
      if (path.resolve(spawnCwd) === path.resolve(os.homedir())) {
        const isolatedWs = sb.sandboxHomeDir
          ? path.join(sb.sandboxHomeDir, "workspace")
          : path.join(os.tmpdir(), "tedcub-agy-acp-ws");
        try {
          fs.mkdirSync(isolatedWs, { recursive: true, mode: 0o700 });
          return isolatedWs;
        } catch {
          return os.tmpdir();
        }
      }
      return spawnCwd;
    }
    return spawnCwd;
  }
  return flavor === "deepseek-harness" ? spawnCwd : os.homedir();
}

export function resolveAcpSandboxSessionParams(
  hostCwd: string,
  account?: CliAccountLaunchContext,
): { sessionCwd: string; rewriteLoopbackHttpUrl: (url: string) => string } {
  const sb = account?.sandbox;
  if (sb?.isolationMode === "container") {
    const runtime = sb.sandboxConfig.containerRuntime || (process.platform === "win32" ? "wsl" : "docker");
    if (runtime === "wsl") {
      return {
        sessionCwd: toWslPath(hostCwd),
        rewriteLoopbackHttpUrl: (url: string) => url,
      };
    }
    return {
      sessionCwd: "/workspace",
      rewriteLoopbackHttpUrl: rewriteProxyUrlForContainer,
    };
  }
  return {
    sessionCwd: hostCwd,
    rewriteLoopbackHttpUrl: (url: string) => url,
  };
}

class WarmAgyAcpDaemon {
  readonly bin: string;
  readonly scopeKey: string;
  readonly roomId: string;
  readonly flavor: AcpCliFlavor;
  readonly spawnCwd: string;
  readonly account?: CliAccountLaunchContext;
  readonly authPolicy?: AgyCliRunOptions["authPolicy"];
  private child: ChildProcessWithoutNullStreams | null = null;
  private initPromise: Promise<void> | null = null;
  private reqId = 1;
  private stdoutBuf = "";
  private stderrTail = "";
  private pending = new Map<number, PendingRpc>();
  private sessionHandlers = new Map<string, SessionUpdateHandler>();
  private permissionHandlers = new Map<string, PermissionRpcHandler>();
  private activeTurns = 0;
  private knownSessions = new Set<string>();
  private lastActiveAt = Date.now();
  private tainted = false;
  private idleTimer: NodeJS.Timeout | null = null;
  private guardHandle: {
    id: string;
    update: (patch: { pid?: number; pgid?: number; sessionId?: string; detail?: string }) => void;
    unregister: () => void;
  } | null = null;
  private cancelKillEscalation: (() => void) | null = null;
  private cleanupContainer?: { command: string; args: string[] };

  constructor(
    bin: string,
    scopeKey: string,
    roomId: string,
    flavor: AcpCliFlavor = "agy",
    spawnCwd?: string,
    account?: CliAccountLaunchContext,
    authPolicy?: AgyCliRunOptions["authPolicy"],
  ) {
    this.account = account;
    this.authPolicy = authPolicy;
    this.bin = bin;
    this.scopeKey = scopeKey;
    this.roomId = roomId;
    this.flavor = flavor;
    this.spawnCwd = spawnCwd || os.homedir();
  }

  isKnownSession(sessionId: string): boolean {
    return this.flavor === "deepseek-harness" && this.knownSessions.has(sessionId);
  }

  markSessionKnown(sessionId: string): void {
    if (this.flavor === "deepseek-harness" && sessionId) this.knownSessions.add(sessionId);
  }

  isIdle(): boolean {
    return this.activeTurns === 0;
  }

  getLastActiveAt(): number {
    return this.lastActiveAt;
  }

  getPid(): number | undefined {
    return this.child?.pid;
  }

  private scheduleIdleShutdown(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.activeTurns > 0 || !this.child) return;
    this.idleTimer = setTimeout(() => {
      if (this.activeTurns === 0) {
        this.dispose(false);
      }
    }, IDLE_SHUTDOWN_MS);
    this.idleTimer.unref();
  }

  private cancelIdleShutdown(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  async ensureReady(): Promise<void> {
    if (this.child && !this.child.killed && this.child.exitCode === null && this.initPromise) {
      return this.initPromise;
    }

    this.dispose(false, false);
    daemonByKey.set(this.scopeKey, this);
    this.initPromise = this.boot();
    try {
      await this.initPromise;
    } catch (err) {
      this.dispose(true, true);
      throw err;
    }
  }

  private async boot(): Promise<void> {
    // Reclaim older idle daemons (and their 3 MCP sub-processes) before spawning a new daemon
    evictExcessIdleDaemons(Math.max(0, MAX_IDLE_DAEMONS - 1), this.scopeKey);
    const detached = process.platform !== "win32";
    this.knownSessions.clear();
    const isDsh = this.flavor === "deepseek-harness";
    const acpArgs = isDsh ? ["--profile", "acp"] : ["acp"];
    if (!isDsh && isRealAgyBinary(this.bin)) {
      // Isolated accounts get their own credential-free-by-default gemini-dir; never symlink host auth.
      const isolatedGeminiDir = this.account?.geminiDir || prepareIsolatedAgyGeminiDir();
      if (isolatedGeminiDir) {
        if (this.account?.geminiDir && process.env.CHAT_SOP_AGY_INHERIT_GLOBAL_RULES !== "1") {
          try {
            fs.mkdirSync(isolatedGeminiDir, { recursive: true, mode: 0o700 });
            const isoRules = path.join(isolatedGeminiDir, "GEMINI.md");
            if (!fs.existsSync(isoRules) || fs.readFileSync(isoRules, "utf8") !== TEDCUB_ISOLATED_GEMINI_MD) {
              fs.writeFileSync(isoRules, TEDCUB_ISOLATED_GEMINI_MD, { encoding: "utf8", mode: 0o600 });
            }
          } catch {
            /* ignore */
          }
        }
        if (this.account?.sandbox?.sandboxHomeDir && process.env.CHAT_SOP_AGY_INHERIT_GLOBAL_RULES !== "1") {
          try {
            const containerGeminiDir = path.join(this.account.sandbox.sandboxHomeDir, ".gemini");
            fs.mkdirSync(containerGeminiDir, { recursive: true, mode: 0o700 });
            const containerRules = path.join(containerGeminiDir, "GEMINI.md");
            if (!fs.existsSync(containerRules) || fs.readFileSync(containerRules, "utf8") !== TEDCUB_ISOLATED_GEMINI_MD) {
              fs.writeFileSync(containerRules, TEDCUB_ISOLATED_GEMINI_MD, { encoding: "utf8", mode: 0o600 });
            }
          } catch {
            /* ignore */
          }
        }
        acpArgs.push("--gemini-dir", isolatedGeminiDir);
      }
    }
    const dshPermissionMode = isDsh
      ? resolveDshPermissionMode(this.account?.env, process.env, this.authPolicy)
      : undefined;
    const rawEnv: NodeJS.ProcessEnv = {
      ...buildCliAccountSpawnEnv(process.env, this.account),
      NO_COLOR: "1",
      // Default DSH to `workspace-write` (sandbox: workspace-write, approval: ask) so
      // in-workspace file edits are permitted after ACP approval instead of being locked
      // read-only by DSH's sandbox-policy.
      ...(isDsh && dshPermissionMode ? { DSH_PERMISSION_MODE: dshPermissionMode } : {}),
      ...(this.roomId ? { TEDCUB_ROOM_ID: this.roomId } : {}),
    };
    const workspaceCwd = resolveDaemonWorkspaceCwd(this.flavor, this.spawnCwd, this.account);
    const wrapped = wrapCliCommandWithSandbox({
      provider: isDsh ? "deepseek-harness" : "gemini-cli",
      accountId: this.account?.accountId || HOST_DEFAULT_ACCOUNT_ID,
      binary: this.bin,
      args: acpArgs,
      extraEnv: {
        ...(this.account?.env || {}),
        NO_COLOR: "1",
        ...(isDsh && dshPermissionMode ? { DSH_PERMISSION_MODE: dshPermissionMode } : {}),
        ...(this.roomId ? { TEDCUB_ROOM_ID: this.roomId } : {}),
      },
      baseEnv: rawEnv,
      workspaceCwd,
      sandbox: this.account?.sandbox,
    });
    this.cleanupContainer = wrapped.cleanupCommand;
    const acpLaunch = resolvePlatformSpawn(wrapped.command, wrapped.args);
    const child = spawn(acpLaunch.command, acpLaunch.args, {
      cwd: wrapped.hostCwd,
      detached,
      shell: acpLaunch.shell,
      windowsVerbatimArguments: acpLaunch.windowsVerbatimArguments,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: wrapped.env,
    });
    this.child = child;
    this.stdoutBuf = "";
    this.stderrTail = "";
    this.lastActiveAt = Date.now();

    // Prevent async EPIPE / broken-pipe crashes when a room is killed right after `session/cancel`
    child.stdin.on("error", () => {});
    child.stdout.on("error", () => {});
    child.stderr.on("error", () => {});

    this.guardHandle?.unregister();
    this.guardHandle = processGuard.register({
      roomId: this.roomId,
      kind: "acp-daemon",
      pid: child.pid,
      pgid: detached ? child.pid : undefined,
      detail: this.scopeKey,
      terminate: (_reason, force) => {
        this.dispose(Boolean(force));
      },
    });

    child.stdout.on("data", (buf: Buffer) => {
      this.stdoutBuf += buf.toString("utf8");
      const lines = this.stdoutBuf.split("\n");
      this.stdoutBuf = lines.pop() || "";
      for (const line of lines) {
        this.handleLine(line);
      }
    });

    child.stderr.on("data", (buf: Buffer) => {
      const chunk = buf.toString("utf8");
      this.stderrTail = `${this.stderrTail}${chunk}`.slice(-1200);
    });

    child.on("error", (err) => {
      this.failAllPending(new Error(`agy acp process error: ${err.message}`));
      if (this.child === child) {
        this.child = null;
        this.initPromise = null;
        this.cancelKillEscalation?.();
        this.cancelKillEscalation = null;
        this.guardHandle?.unregister();
        this.guardHandle = null;
      }
    });

    child.on("close", (code) => {
      const reason = this.stderrTail.trim()
        ? `agy acp exited (${code}): ${this.stderrTail.trim().slice(-240)}`
        : `agy acp exited with code ${code}`;
      this.failAllPending(new Error(reason));
      if (this.child === child) {
        this.child = null;
        this.initPromise = null;
        this.cancelKillEscalation?.();
        this.cancelKillEscalation = null;
        this.guardHandle?.unregister();
        this.guardHandle = null;
        if (daemonByKey.get(this.scopeKey) === this) {
          daemonByKey.delete(this.scopeKey);
        }
      }
    });

    await this.call(
      "initialize",
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "tedcub", version: "0.9.5" },
      },
      20_000,
    );
  }

  private failAllPending(err: Error): void {
    for (const [id, p] of this.pending.entries()) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(err);
    }
  }

  private writeJson(payload: Record<string, unknown>): void {
    if (
      !this.child ||
      this.child.killed ||
      this.child.exitCode !== null ||
      this.child.stdin.destroyed ||
      !this.child.stdin.writable
    ) {
      throw new Error("agy acp daemon is not running");
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith("{")) return;
    let obj: Record<string, any>;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return;
    }

    // 1. Response to a client->server RPC request
    if (typeof obj.id === "number" && !obj.method && this.pending.has(obj.id)) {
      const p = this.pending.get(obj.id)!;
      this.pending.delete(obj.id);
      clearTimeout(p.timer);
      if (obj.error) {
        const msg =
          typeof obj.error?.message === "string"
            ? obj.error.message
            : JSON.stringify(obj.error);
        p.reject(new Error(`${p.method}: ${msg}`));
      } else {
        p.resolve(obj.result);
      }
      return;
    }

    // 2. Server->client permission request: delegate to unified HarnessAuthManager via session handler
    if (obj.method === "session/request_permission" && obj.id !== undefined) {
      const rpcId = obj.id;
      const params = (obj.params && typeof obj.params === "object" ? obj.params : {}) as Record<
        string,
        any
      >;
      const sessionId = typeof params.sessionId === "string" ? params.sessionId : "";
      const options = Array.isArray(params.options) ? params.options : [];
      const rejectOpt =
        options.find((o: any) =>
          /reject|deny|cancel/i.test(String(o?.kind || o?.optionId || "")),
        ) || options[options.length - 1];
      const fallbackRejectId =
        typeof rejectOpt?.optionId === "string" ? rejectOpt.optionId : "reject_once";

      const replyOption = (optionId: string) => {
        try {
          this.writeJson({
            jsonrpc: "2.0",
            id: rpcId,
            result: {
              outcome: {
                outcome: "selected",
                optionId,
              },
            },
          });
        } catch {
          // ignore if process already closing
        }
      };

      const permHandler = sessionId ? this.permissionHandlers.get(sessionId) : undefined;
      if (!permHandler) {
        replyOption(fallbackRejectId);
        return;
      }

      permHandler(params)
        .then((res) => replyOption(res?.optionId || fallbackRejectId))
        .catch(() => replyOption(fallbackRejectId));
      return;
    }

    // 3. Server->client streaming session/update notification
    if (obj.method === "session/update") {
      const sessionId = obj.params?.sessionId;
      const update = obj.params?.update;
      if (typeof sessionId === "string" && update && typeof update === "object") {
        const handler = this.sessionHandlers.get(sessionId);
        handler?.(update);
      }
    }
  }

  call<T = any>(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.reqId++;
      let sleepGraceLeft = 3;
      const armTimer = (): NodeJS.Timeout => {
        const armedAt = Date.now();
        return setTimeout(() => {
          if (!this.pending.has(id)) return;
          const elapsed = Date.now() - armedAt;
          // Host slept (e.g. idle sleep froze Node timer): grant a bounded grace window
          // so Wi-Fi/TCP/ACP can recover instead of falsely killing the session on wake.
          if (sleepGraceLeft > 0 && didHostSleepDuringDelay(elapsed, timeoutMs)) {
            sleepGraceLeft -= 1;
            const nextTimer = armTimer();
            const entry = this.pending.get(id);
            if (entry) entry.timer = nextTimer;
            return;
          }
          this.pending.delete(id);
          reject(new Error(`ACP RPC timeout (${method}, ${Math.round(timeoutMs / 1000)}s)`));
        }, timeoutMs);
      };
      const timer = armTimer();
      this.pending.set(id, { method, resolve, reject, timer });
      try {
        this.writeJson({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    try {
      this.writeJson({ jsonrpc: "2.0", method, params });
    } catch {
      // ignore
    }
  }

  beginTurn(): void {
    this.activeTurns += 1;
    this.lastActiveAt = Date.now();
    this.cancelIdleShutdown();
  }

  markTainted(): void {
    this.tainted = true;
  }

  endTurn(): void {
    this.activeTurns = Math.max(0, this.activeTurns - 1);
    this.lastActiveAt = Date.now();
    if (this.activeTurns === 0 && this.tainted) {
      this.dispose(true);
      return;
    }
    this.scheduleIdleShutdown();
    evictExcessIdleDaemons();
  }

  registerSessionHandler(sessionId: string, handler: SessionUpdateHandler): () => void {
    this.sessionHandlers.set(sessionId, handler);
    this.guardHandle?.update({ sessionId });
    return () => {
      if (this.sessionHandlers.get(sessionId) === handler) {
        this.sessionHandlers.delete(sessionId);
      }
    };
  }

  registerPermissionHandler(sessionId: string, handler: PermissionRpcHandler): () => void {
    this.permissionHandlers.set(sessionId, handler);
    return () => {
      if (this.permissionHandlers.get(sessionId) === handler) {
        this.permissionHandlers.delete(sessionId);
      }
    };
  }

  dispose(force = false, removeFromRegistry = true): void {
    this.tainted = false;
    this.cancelIdleShutdown();
    this.failAllPending(new Error("agy acp daemon disposed"));
    this.sessionHandlers.clear();
    this.permissionHandlers.clear();
    this.knownSessions.clear();
    this.guardHandle?.unregister();
    this.guardHandle = null;
    if (removeFromRegistry && daemonByKey.get(this.scopeKey) === this) {
      daemonByKey.delete(this.scopeKey);
    }
    if (this.cleanupContainer) {
      cleanupContainerBestEffort(this.cleanupContainer);
      this.cleanupContainer = undefined;
    }
    if (this.child) {
      const c = this.child;
      const pid = c.pid;
      this.child = null;
      this.initPromise = null;
      try {
        c.stdin.end();
      } catch {
        // ignore
      }
      this.cancelKillEscalation?.();
      if (pid) {
        const res = killProcessTree(pid, {
          graceMs: force ? 250 : 1_500,
          detached: process.platform !== "win32",
        });
        this.cancelKillEscalation = res.cancelEscalation;
        // Because `this.child` was nulled above, bind cancellation directly to `c` so clean exit cancels SIGKILL escalation.
        c.once("exit", res.cancelEscalation);
        c.once("close", res.cancelEscalation);
      } else {
        try {
          c.kill(force ? "SIGKILL" : "SIGTERM");
        } catch {
          // ignore
        }
      }
      try {
        c.unref();
      } catch {
        // ignore
      }
    }
  }
}

const daemonByKey = new Map<string, WarmAgyAcpDaemon>();

function evictExcessIdleDaemons(maxKeep = MAX_IDLE_DAEMONS, excludeScopeKey?: string): void {
  const idleDaemons = Array.from(daemonByKey.values())
    .filter((d) => d.scopeKey !== excludeScopeKey && d.isIdle() && d.getPid() !== undefined)
    .sort((a, b) => a.getLastActiveAt() - b.getLastActiveAt());
  while (idleDaemons.length > maxKeep) {
    const victim = idleDaemons.shift();
    victim?.dispose(false);
  }
}

/** Pure computation of the warm-daemon scope key, isolated per account. */
export function computeAgyDaemonScopeKey(
  baseScopeKey: string,
  flavor: AcpCliFlavor = "agy",
  spawnCwd?: string,
  account?: CliAccountLaunchContext,
): string {
  // DSH pins its sandbox workspace root to process.cwd() at boot, and Docker/Podman
  // container sandboxes bind-mount `spawnCwd` to `/workspace` at boot, so a warm daemon
  // is only reusable for the same physical working directory.
  const isContainerBindMount =
    account?.sandbox?.isolationMode === "container" &&
    (account.sandbox.sandboxConfig.containerRuntime || (process.platform === "win32" ? "wsl" : "docker")) !== "wsl";
  const cwdScoped =
    flavor === "deepseek-harness" || isContainerBindMount
      ? `${baseScopeKey}::cwd=${path.resolve(spawnCwd || os.homedir()).toLowerCase()}`
      : baseScopeKey;
  // Never share a warm daemon across accounts (prevents cross-account session correlation).
  return account && account.accountId !== HOST_DEFAULT_ACCOUNT_ID
    ? `${cwdScoped}${ACCOUNT_SCOPE_MARK}${account.accountId}`
    : cwdScoped;
}

function getDaemon(
  bin: string,
  roomId?: string,
  daemonScopeKey?: string,
  flavor: AcpCliFlavor = "agy",
  spawnCwd?: string,
  account?: CliAccountLaunchContext,
  authPolicy?: AgyCliRunOptions["authPolicy"],
): WarmAgyAcpDaemon {
  const effectiveRoomId = roomId || "__shared__";
  const baseScopeKey = daemonScopeKey
    ? `${bin}::${daemonScopeKey}`
    : roomId
      ? `${bin}::${roomId}`
      : `${bin}::__shared__`;
  const dshPermSuffix =
    flavor === "deepseek-harness"
      ? `::perm=${resolveDshPermissionMode(account?.env, process.env, authPolicy)}`
      : "";
  const scopeKey = `${computeAgyDaemonScopeKey(baseScopeKey, flavor, spawnCwd, account)}${dshPermSuffix}`;
  let daemon = daemonByKey.get(scopeKey);
  if (!daemon) {
    daemon = new WarmAgyAcpDaemon(bin, scopeKey, effectiveRoomId, flavor, spawnCwd, account, authPolicy);
    daemonByKey.set(scopeKey, daemon);
  }
  return daemon;
}

/**
 * Immediately disposes and kills all `agy acp` daemons owned by the given roomId
 * without affecting any other active rooms.
 */
export function disposeAgyAcpDaemonForRoom(roomId: string, force = true): number {
  let count = 0;
  for (const d of Array.from(daemonByKey.values())) {
    if (d.roomId === roomId) {
      d.dispose(force);
      count += 1;
    }
  }
  return count;
}

/** Disposes warm daemons bound to the given CLI account (any room/cwd). */
export function disposeAgyAcpDaemonsForAccount(
  accountId: string,
  force = true,
  opts?: AccountResetOptions,
): number {
  if (!accountId) return 0;
  let count = 0;
  const isHost = accountId === HOST_DEFAULT_ACCOUNT_ID;
  for (const d of Array.from(daemonByKey.values())) {
    const matches = isHost
      ? !d.scopeKey.includes(ACCOUNT_SCOPE_MARK)
      : d.scopeKey.endsWith(`${ACCOUNT_SCOPE_MARK}${accountId}`);
    if (!matches) continue;
    if (opts?.idleOnly && !d.isIdle()) continue;
    d.dispose(force);
    count += 1;
  }
  return count;
}

export function disposeIdleAgyAcpDaemons(force = false): number {
  let count = 0;
  for (const d of Array.from(daemonByKey.values())) {
    if (d.isIdle() && d.getPid() !== undefined) {
      d.dispose(force);
      count += 1;
    }
  }
  return count;
}

export function hasWarmAgyAcpDaemonForRoom(roomId: string): boolean {
  for (const d of daemonByKey.values()) {
    if (d.roomId === roomId && d.getPid() !== undefined) {
      return true;
    }
  }
  return false;
}

const DAEMON_TAINTING_RPC_ERROR_RE =
  /authentication required|auth_required|silent sign-in failed|not logged in|not logged into|missing keychain unlock entry|invalid[_\s-]?api[_\s-]?key|authentication failed|unauthorized|\b401\b|x509|osstatus\s*-?\d+|failed to verify certificate|certificate verify failed|securityd|errsecinternalcomponent|keychain.*not available|acp rpc timeout|daemon disposed|broken pipe|epipe|econnreset|unexpected eof|process exited|enoent/i;

export function isDaemonTaintingRpcError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  if (!msg) return false;
  return DAEMON_TAINTING_RPC_ERROR_RE.test(msg);
}

export function disposeAgyAcpDaemons(force = true): void {
  for (const d of Array.from(daemonByKey.values())) {
    d.dispose(force);
  }
  daemonByKey.clear();
}

export interface AcpRunOutcome {
  /** True only when ACP itself failed before a session could start, signaling safe fallback to stream-json. */
  fallbackRecommended?: boolean;
  result: AgyCliRunResult;
}

export interface AcpConfigOptionEntry {
  id?: string;
  name?: string;
  category?: string;
  type?: string;
  currentValue?: unknown;
  options?: unknown[];
}

export interface AcpThoughtLevelResolution {
  configId: string;
  matchedFromOptions: boolean;
  allowedValues?: string[];
  currentValue?: string;
}

export function extractAcpConfigOptions(payload: unknown): AcpConfigOptionEntry[] {
  if (!payload || typeof payload !== "object") return [];
  const raw = (payload as { configOptions?: unknown }).configOptions;
  return Array.isArray(raw) ? (raw as AcpConfigOptionEntry[]) : [];
}

function extractAllowedOptionValues(option: AcpConfigOptionEntry): string[] | undefined {
  if (!Array.isArray(option.options)) return undefined;
  const values: string[] = [];
  for (const item of option.options) {
    if (typeof item === "string" && item.trim()) {
      values.push(item.trim());
      continue;
    }
    if (item && typeof item === "object") {
      const rec = item as { value?: unknown; options?: unknown };
      if (typeof rec.value === "string" && rec.value.trim()) {
        values.push(rec.value.trim());
      } else if (Array.isArray(rec.options)) {
        for (const sub of rec.options) {
          if (typeof sub === "string" && sub.trim()) {
            values.push(sub.trim());
          } else if (
            sub &&
            typeof sub === "object" &&
            typeof (sub as { value?: unknown }).value === "string"
          ) {
            const v = (sub as { value: string }).value.trim();
            if (v) values.push(v);
          }
        }
      }
    }
  }
  return values.length > 0 ? Array.from(new Set(values)) : undefined;
}

export function resolveAcpThoughtLevelOption(
  configOptions: AcpConfigOptionEntry[],
): AcpThoughtLevelResolution {
  const byCategory = configOptions.find(
    (opt) =>
      opt?.category === "thought_level" &&
      typeof opt?.id === "string" &&
      opt.id.trim().length > 0,
  );
  const byId =
    byCategory ||
    configOptions.find(
      (opt) => typeof opt?.id === "string" && opt.id.trim() === "thought_level",
    );
  if (!byId || typeof byId.id !== "string" || !byId.id.trim()) {
    return { configId: "thought_level", matchedFromOptions: false };
  }
  return {
    configId: byId.id.trim(),
    matchedFromOptions: true,
    allowedValues: extractAllowedOptionValues(byId),
    currentValue: typeof byId.currentValue === "string" ? byId.currentValue : undefined,
  };
}

export function readAcpConfigOptionValue(payload: unknown, configId: string): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const rec = payload as {
    currentValue?: unknown;
    value?: unknown;
    configOption?: { currentValue?: unknown; value?: unknown };
  };
  const opts = extractAcpConfigOptions(payload);
  const matched =
    opts.find((opt) => typeof opt?.id === "string" && opt.id.trim() === configId) ||
    opts.find((opt) => opt?.category === "thought_level");
  if (matched && typeof matched.currentValue === "string") {
    return matched.currentValue;
  }
  if (typeof rec.currentValue === "string") return rec.currentValue;
  if (typeof rec.value === "string") return rec.value;
  if (rec.configOption) {
    if (typeof rec.configOption.currentValue === "string") return rec.configOption.currentValue;
    if (typeof rec.configOption.value === "string") return rec.configOption.value;
  }
  return undefined;
}

function attachConfigWarnings(
  outcome: AcpRunOutcome,
  warnings: string[],
): AcpRunOutcome {
  if (warnings.length > 0) {
    outcome.result.configWarnings = [
      ...(outcome.result.configWarnings || []),
      ...warnings,
    ];
  }
  return outcome;
}

/**
 * Executes one turn over Antigravity's native ACP JSON-RPC stdio server (`agy acp`).
 * Streams live `agent_thought_chunk` thinking text, `tool_call`/`tool_call_update`,
 * and `agent_message_chunk` replies with ~18ms warm session startup and KV-cache resume.
 */
function estimateTextTokens(txt: string): number {
  if (!txt) return 0;
  let cjk = 0;
  for (let i = 0; i < txt.length; i++) {
    const code = txt.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) cjk++;
  }
  const rest = txt.length - cjk;
  return Math.max(1, Math.ceil(cjk * 0.7 + rest * 0.25));
}

export interface AcpUsageTracker {
  applyUsageObj: (usageObj: any) => void;
  applyDshUsageUpdate: (u: Record<string, unknown>) => void;
  applyFallbackEstimates: (opts: {
    promptText: string;
    toolOutputText: string;
    completedCount: number;
    effectiveReplyText: string;
    thoughtDump: string;
  }) => void;
  getSnapshot: () => {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    peakWindowUsage?: {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
    };
    contextWindow?: number;
    sawProviderUsage: boolean;
    usageSource: "provider" | "estimated";
  };
}

export function createAcpUsageTracker(hooks?: {
  onWindowTokens?: (windowTokens: number) => void;
  onLiveContextUsage?: AgyCliRunOptions["onLiveContextUsage"];
}): AcpUsageTracker {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let sawProviderUsage = false;
  let observedContextWindow: number | undefined;
  let peakWindowUsage:
    | {
        inputTokens: number;
        outputTokens: number;
        cacheReadTokens: number;
        cacheWriteTokens: number;
      }
    | undefined;

  const recordPeakStepWindow = (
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
  };

  return {
    applyUsageObj(usageObj: any) {
      if (!usageObj || typeof usageObj !== "object") return;
      const inTok = Number(
        usageObj.inputTokens ??
          usageObj.input_tokens ??
          usageObj.promptTokens ??
          usageObj.prompt_tokens ??
          0,
      );
      const outTok = Number(
        usageObj.outputTokens ??
          usageObj.output_tokens ??
          usageObj.completionTokens ??
          usageObj.completion_tokens ??
          0,
      );
      const cacheTok = Number(
        usageObj.cachedReadTokens ??
          usageObj.cacheReadTokens ??
          usageObj.cache_read_tokens ??
          usageObj.cache_read_input_tokens ??
          0,
      );
      const cacheWriteTok = extractCacheWriteTokens(usageObj);
      const rawCtxWin = Number(usageObj.contextWindow ?? usageObj.size ?? 0);
      if (Number.isFinite(rawCtxWin) && rawCtxWin > 0) {
        observedContextWindow = Math.round(rawCtxWin);
      }
      if (inTok > 0) inputTokens = Math.max(inputTokens, inTok);
      if (outTok > 0) outputTokens = Math.max(outputTokens, outTok);
      if (cacheTok > 0) cacheReadTokens = Math.max(cacheReadTokens, cacheTok);
      if (cacheWriteTok > 0) cacheWriteTokens = Math.max(cacheWriteTokens, cacheWriteTok);
      const stepWindow =
        (inTok > 0 ? inTok : 0) +
        (cacheTok > 0 ? cacheTok : 0) +
        (cacheWriteTok > 0 ? cacheWriteTok : 0);
      if (stepWindow > 0 || outTok > 0) {
        sawProviderUsage = true;
      }
      if (stepWindow > 0) {
        recordPeakStepWindow(inTok, outTok, cacheTok, cacheWriteTok);
        hooks?.onWindowTokens?.(stepWindow);
        hooks?.onLiveContextUsage?.({
          windowTokens: Math.round(stepWindow),
          inputTokens: Math.max(0, Math.round(inTok)),
          outputTokens: Math.max(0, Math.round(outTok)),
          cacheReadTokens: Math.max(0, Math.round(cacheTok)),
          cacheWriteTokens: Math.max(0, Math.round(cacheWriteTok)),
          ...(observedContextWindow ? { contextWindow: observedContextWindow } : {}),
        });
      }
    },
    applyDshUsageUpdate(u: Record<string, unknown>) {
      const rawSize = Number(u.size);
      if (Number.isFinite(rawSize) && rawSize > 0) {
        observedContextWindow = Math.round(rawSize);
      }
      const used = Number(u.used);
      if (Number.isFinite(used) && used > 0) {
        sawProviderUsage = true;
        const roundedUsed = Math.round(used);
        inputTokens = Math.max(inputTokens, roundedUsed);
        recordPeakStepWindow(roundedUsed, 0, 0, 0);
        hooks?.onWindowTokens?.(roundedUsed);
        hooks?.onLiveContextUsage?.({
          windowTokens: roundedUsed,
          inputTokens: roundedUsed,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          ...(observedContextWindow ? { contextWindow: observedContextWindow } : {}),
        });
      }
    },
    applyFallbackEstimates(params) {
      // Never pollute real provider-reported usage with character-based estimates (e.g. DSH reports
      // `used` without `outputTokens`; synthesizing `outputTokens` would inflate `windowTokens` at turn end).
      if (sawProviderUsage) return;
      if (inputTokens === 0) {
        inputTokens =
          estimateTextTokens(params.promptText) +
          estimateTextTokens(params.toolOutputText) +
          params.completedCount * 180;
      }
      if (outputTokens === 0 && (params.effectiveReplyText || params.thoughtDump)) {
        outputTokens =
          estimateTextTokens(params.effectiveReplyText) +
          estimateTextTokens(params.thoughtDump);
      }
    },
    getSnapshot() {
      return {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        ...(peakWindowUsage ? { peakWindowUsage } : {}),
        ...(observedContextWindow ? { contextWindow: observedContextWindow } : {}),
        sawProviderUsage,
        usageSource: sawProviderUsage ? "provider" : "estimated",
      };
    },
  };
}

export async function runAgyAcpTurn(
  bin: string,
  opts: AgyCliRunOptions,
): Promise<AcpRunOutcome> {
  const startedAt = Date.now();
  const resumed = Boolean(opts.existingSessionId);
  const cwd = opts.cwd || os.homedir();
  const flavor = opts.acpFlavor || "agy";
  const runnerLabel = flavor === "deepseek-harness" ? "DeepSeek Harness" : "agy";
  const { idleTimeoutMs, toolIdleTimeoutMs, maxTimeoutMs } = resolveTurnTimeouts(opts);

  if (opts.signal?.aborted) {
    return {
      result: {
        ok: false,
        aborted: true,
        text: "",
        sessionId: opts.existingSessionId || "",
        resumed,
        ttftMs: null,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        steps: [],
        error: "用户已停止生成",
      },
    };
  }

  const daemon = getDaemon(bin, opts.roomId, opts.daemonScopeKey, flavor, path.resolve(cwd), opts.cliAccount, opts.authPolicy);
  daemon.beginTurn();

  const stepsMap = new Map<string, ExecutionStep>();
  const stepStartTimes = new Map<string, number>();
  const thinkingBuffers = new Map<string, string>();
  let fullText = "";
  let ttftMs: number | null = null;
  let conversationId = opts.existingSessionId || "";
  // Track real LLM inference rounds/waves so parallel tool bursts count as one step instead of
  // dividing turn-cumulative token usage by `toolCount + 1`.
  let llmStepCount = 1;
  let awaitingNextWaveAfterTool = false;
  let lastToolWaveCompletedAt = 0;
  const TOOL_WAVE_IDLE_GAP_MS = 400;
  let thinkSegmentIdx = 0;
  let activeThinkStepId: string | null = null;
  let abortedByUser = false;
  let timedOut = false;
  let timeoutReason: "idle" | "tool_idle" | "max_wall_clock" | "loop_detected" | "context_rollover" | undefined;
  let loopBreakerReason = "";
  // In-turn watermark gate: rotate to a fresh session at a tool boundary before the black-box
  // session balloons past the kernel's emergency line (engine continues with a baton).
  const watermark = new InTurnWatermark(opts.midTurnRolloverTokens ?? 0, opts.prompt);
  const usageTracker = createAcpUsageTracker({
    onWindowTokens: (w) => watermark.observeProviderWindowTokens(w),
    onLiveContextUsage: opts.onLiveContextUsage,
  });
  const progressMonitor = new TurnProgressMonitor({
    maxGraceExtensions: maxTimeoutMs >= 60_000 ? 2 : 0,
  });
  let lastDeniedReason = "";
  let lastDeniedByPolicy = false;
  let lastDeniedByTimeout = false;
  let lastTimeoutDeniedReason = "";
  let lastDeniedBySopGuard = false;
  let lastSopGuardReason = "";
  let lastDeniedByResource = false;
  let lastResourceDeferredKind: "heavy" | "scan" | undefined;
  let lastResourceDeferredReason = "";
  let sleepGraceResetsLeft = 3;
  const configWarnings: string[] = [];
  let textCharsSinceLastDenial = 0;
  let textCharsSinceLastToolError = 0;
  let sawToolErrorAfterLastText = false;
  let lastToolErrorDetail = "";
  let permissionDenialCount = 0;
  let pendingApprovalCount = 0;
  let cancelGraceTimer: NodeJS.Timeout | null = null;
  let idleTimeoutTimer: NodeJS.Timeout | null = null;
  let toolHeartbeatTimer: NodeJS.Timeout | null = null;
  let maxWallTimeoutTimer: NodeJS.Timeout | null = null;
  let triggerWatchdogTimeout:
    | ((reason: "idle" | "tool_idle" | "max_wall_clock" | "loop_detected" | "context_rollover", detail?: string) => void)
    | null = null;

  const activeToolSteps = new Map<
    string,
    { title: string; baseDetail?: string; startedAt: number }
  >();
  let lastToolActivityAt = Date.now();
  let lastObservedCpuSec = -1;
  let toolProbeInFlight = false;
  let sawShellOrSearchTool = false;

  const formatElapsedBrief = (ms: number): string => {
    const totalSec = Math.max(1, Math.round(ms / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
  };

  const pauseIdleWatchdog = () => {
    if (idleTimeoutTimer) {
      clearTimeout(idleTimeoutTimer);
      idleTimeoutTimer = null;
    }
  };

  const stopToolHeartbeat = () => {
    if (toolHeartbeatTimer) {
      clearInterval(toolHeartbeatTimer);
      toolHeartbeatTimer = null;
    }
  };

  const runToolHeartbeatProbe = async () => {
    if (
      toolProbeInFlight ||
      abortedByUser ||
      timedOut ||
      pendingApprovalCount > 0 ||
      activeToolSteps.size === 0 ||
      !triggerWatchdogTimeout
    ) {
      return;
    }
    toolProbeInFlight = true;
    try {
      const now = Date.now();
      const pid = daemon.getPid();
      const act = await probeProcessTreeActivity(pid);
      if (abortedByUser || timedOut || activeToolSteps.size === 0) return;

      if (act.runawaySearchProcesses.length > 0) {
        for (const runaway of act.runawaySearchProcesses) {
          killProcessTree(runaway.pid, { graceMs: 200, detached: false });
        }
        const killedLabel = act.runawaySearchProcesses
          .map((r) => `${r.comm} (PID ${r.pid}, CPU ${Math.round(r.cpuSeconds)}s)`)
          .join("、");
        upsertStep({
          id: `runaway_search_${Date.now()}`,
          kind: "sop",
          title: "已自动清理失控递归搜索子进程",
          detail: killedLabel,
          outputPreview: `检测到只读递归检索持续空烧 CPU 并已自动终止，主会话继续执行（请改用 rg 或窄目录）。`,
          state: "done",
        });
      }

      const cpuAdvanced =
        lastObservedCpuSec >= 0 && act.totalCpuSeconds > lastObservedCpuSec + 0.05;
      if (act.totalCpuSeconds > lastObservedCpuSec) {
        lastObservedCpuSec = act.totalCpuSeconds;
      }
      const isActivelyWorking =
        act.descendantCount > 0 || act.totalCpuPercent >= 0.5 || cpuAdvanced;

      // Pick the oldest currently executing tool step to surface live elapsed + process heartbeat
      let primaryId: string | null = null;
      let primaryEntry: { title: string; baseDetail?: string; startedAt: number } | null = null;
      for (const [id, entry] of activeToolSteps.entries()) {
        if (!primaryEntry || entry.startedAt < primaryEntry.startedAt) {
          primaryId = id;
          primaryEntry = entry;
        }
      }

      if (isActivelyWorking) {
        lastToolActivityAt = now;
        if (primaryId && primaryEntry) {
          const elapsed = formatElapsedBrief(now - primaryEntry.startedAt);
          const procLabel =
            act.descendantNames.length > 0 ? ` · 活跃进程: ${act.descendantNames.join(", ")}` : "";
          const liveNote = `后台执行中 ${elapsed}${procLabel}`;
          const prevStep = stepsMap.get(primaryId);
          if (prevStep && prevStep.state === "active") {
            upsertStep({
              ...prevStep,
              detail: primaryEntry.baseDetail
                ? `${primaryEntry.baseDetail.slice(0, 88)} · ${liveNote}`
                : liveNote,
            });
          }
          opts.onStatus?.(`${primaryEntry.title}：${liveNote}…`);
        }
      } else {
        if (primaryId && primaryEntry) {
          const elapsed = formatElapsedBrief(now - primaryEntry.startedAt);
          const liveNote = `等待工具返回 (${elapsed})`;
          const prevStep = stepsMap.get(primaryId);
          if (prevStep && prevStep.state === "active") {
            upsertStep({
              ...prevStep,
              detail: primaryEntry.baseDetail
                ? `${primaryEntry.baseDetail.slice(0, 88)} · ${liveNote}`
                : liveNote,
            });
          }
          opts.onStatus?.(`${primaryEntry.title}：${liveNote}…`);
        }
        if (now - lastToolActivityAt >= toolIdleTimeoutMs) {
          triggerWatchdogTimeout?.("tool_idle");
        }
      }
    } finally {
      toolProbeInFlight = false;
    }
  };

  const ensureToolHeartbeatRunning = () => {
    if (toolHeartbeatTimer || abortedByUser || timedOut || !triggerWatchdogTimeout) return;
    const intervalMs =
      idleTimeoutMs < 5_000 ? Math.max(40, Math.floor(idleTimeoutMs / 3)) : 15_000;
    toolHeartbeatTimer = setInterval(() => {
      void runToolHeartbeatProbe();
    }, intervalMs);
    toolHeartbeatTimer.unref();
  };

  const touchActivity = () => {
    if (abortedByUser || timedOut || pendingApprovalCount > 0 || !triggerWatchdogTimeout) return;
    if (activeToolSteps.size > 0) {
      lastToolActivityAt = Date.now();
      pauseIdleWatchdog();
      ensureToolHeartbeatRunning();
      return;
    }
    stopToolHeartbeat();
    if (idleTimeoutTimer) clearTimeout(idleTimeoutTimer);
    const armedAt = Date.now();
    idleTimeoutTimer = setTimeout(() => {
      if (sleepGraceResetsLeft > 0 && didHostSleepDuringDelay(Date.now() - armedAt, idleTimeoutMs)) {
        sleepGraceResetsLeft -= 1;
        opts.onStatus?.("检测到宿主机刚从休眠唤醒，已自动重置无响应等待计时…");
        touchActivity();
        return;
      }
      triggerWatchdogTimeout?.("idle");
    }, idleTimeoutMs);
  };

  const upsertStep = (step: ExecutionStep) => {
    stepsMap.set(step.id, step);
    opts.onStep?.(step);
  };

  const closeTransientThinkingSteps = () => {
    for (const transientId of ["agy_thinking_init", "agy_next_plan"]) {
      const s = stepsMap.get(transientId);
      if (s && s.state === "active") {
        upsertStep({
          ...s,
          state: "done",
          durationMs: Date.now() - (stepStartTimes.get(transientId) || startedAt),
        });
      }
    }
  };

  const closeActiveThoughtStep = () => {
    if (!activeThinkStepId) return;
    const prev = stepsMap.get(activeThinkStepId);
    if (prev && prev.state === "active") {
      upsertStep({
        ...prev,
        title: "推理过程",
        state: "done",
        durationMs: Date.now() - (stepStartTimes.get(activeThinkStepId) || startedAt),
      });
    }
    activeThinkStepId = null;
  };

  const finalizeSteps = (isOk: boolean): ExecutionStep[] => {
    const finalSteps: ExecutionStep[] = [];
    for (const [k, s] of stepsMap.entries()) {
      if (s.state === "active") {
        const isThinkingStep = s.kind === "thinking";
        const closedStep: ExecutionStep = {
          ...s,
          state: isOk || abortedByUser || isThinkingStep ? "done" : "error",
          detail: abortedByUser ? `${s.detail ? `${s.detail} · ` : ""}已停止` : s.detail,
          durationMs: s.durationMs ?? Date.now() - (stepStartTimes.get(k) || startedAt),
        };
        upsertStep(closedStep);
        finalSteps.push(closedStep);
      } else {
        finalSteps.push(s);
      }
    }
    return finalSteps;
  };

  let unregisterHandler: (() => void) | null = null;
  let unregisterPermissionHandler: (() => void) | null = null;
  let onAbortListener: (() => void) | null = null;
  let permStepSeq = 0;

  try {
    opts.onStatus?.(
      resumed
        ? `复用本段会话 (${opts.existingSessionId!.slice(0, 8)})…`
        : `开启全新会话 (${opts.model || "gemini-4-hydrogen-high"})…`,
    );

    try {
      const bootRace = await racePromiseWithAbort(daemon.ensureReady(), opts.signal, {
        graceMs: 1200,
        onGraceExpired: () => daemon.markTainted(),
      });
      if (!bootRace.settled) {
        abortedByUser = true;
        return {
          result: {
            ok: false,
            aborted: true,
            text: "",
            sessionId: conversationId,
            resumed,
            ttftMs: null,
            durationMs: Date.now() - startedAt,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            steps: [],
            error: "用户已停止生成",
          },
        };
      }
    } catch (bootErr) {
      return {
        fallbackRecommended: true,
        result: {
          ok: false,
          text: "",
          sessionId: conversationId,
          resumed,
          ttftMs: null,
          durationMs: Date.now() - startedAt,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          steps: [],
          error: `ACP 初始化失败: ${(bootErr as Error).message}`,
        },
      };
    }

    if (opts.signal?.aborted) {
      abortedByUser = true;
      return {
        result: {
          ok: false,
          aborted: true,
          text: "",
          sessionId: conversationId,
          resumed,
          ttftMs: null,
          durationMs: Date.now() - startedAt,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          steps: finalizeSteps(false),
          error: "用户已停止生成",
        },
      };
    }

    // 1. Open or resume ACP session (append Tedcub local HTTP / bundled stdio MCP servers when provided)
    const { sessionCwd, rewriteLoopbackHttpUrl } = resolveAcpSandboxSessionParams(cwd, opts.cliAccount);
    const mcpServersPayload = (opts.mcpServers || []).map((srv) =>
      srv.type === "stdio"
        ? {
            name: srv.name,
            command: srv.command,
            args: srv.args || [],
            env: srv.env || [],
          }
        : {
            type: "http",
            name: srv.name,
            url: rewriteLoopbackHttpUrl(srv.url),
            headers: srv.headers || [],
          },
    );
    let sessionConfigOptions: AcpConfigOptionEntry[] = [];
    let initialModelId: string | undefined;
    let initialModelValue: string | undefined;
    // DSH rejects `session/resume` for a session that is still active in this daemon.
    // Reuse it in place; only ask DSH to restore from persistence after a daemon restart.
    const reuseActiveDshSession =
      flavor === "deepseek-harness" &&
      resumed &&
      Boolean(opts.existingSessionId) &&
      daemon.isKnownSession(opts.existingSessionId!);
    if (reuseActiveDshSession && opts.existingSessionId) {
      conversationId = opts.existingSessionId;
    } else if (resumed && opts.existingSessionId) {
      try {
        const resRace = await racePromiseWithAbort(
          daemon.call(
            "session/resume",
            {
              sessionId: opts.existingSessionId,
              cwd: sessionCwd,
              mcpServers: mcpServersPayload,
            },
            20_000,
          ),
          opts.signal,
          { graceMs: 0, onAbort: () => daemon.markTainted() },
        );
        if (!resRace.settled) {
          abortedByUser = true;
          return attachConfigWarnings({
            result: {
              ok: false,
              aborted: true,
              text: "",
              sessionId: conversationId,
              resumed,
              ttftMs: null,
              durationMs: Date.now() - startedAt,
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              steps: finalizeSteps(false),
              error: "用户已停止生成",
            },
          }, configWarnings);
        }
        const res = resRace.value;
        conversationId = res?.sessionId || opts.existingSessionId;
        sessionConfigOptions = extractAcpConfigOptions(res);
        initialModelId =
          typeof res?.models?.currentModelId === "string"
            ? res.models.currentModelId
            : undefined;
        const modelOpt = sessionConfigOptions.find(
          (o) => o?.category === "model" || o?.id === "model",
        );
        initialModelValue =
          typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue : undefined;
        if (flavor === "deepseek-harness") daemon.markSessionKnown(conversationId);
      } catch (resumeErr) {
        if (isDaemonTaintingRpcError(resumeErr)) {
          daemon.markTainted();
        }
        // Return clean zero-output failure so ChatSopEngine can distinguish auth/channel faults from stale session IDs
        return attachConfigWarnings({
          result: {
            ok: false,
            text: "",
            sessionId: "",
            resumed: true,
            ttftMs: null,
            durationMs: Date.now() - startedAt,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            steps: finalizeSteps(false),
            error: `ACP 续接会话失败: ${(resumeErr as Error).message}`,
          },
        }, configWarnings);
      }
    } else {
      const createdRace = await racePromiseWithAbort(
        daemon.call(
          "session/new",
          {
            cwd: sessionCwd,
            mcpServers: mcpServersPayload,
          },
          30_000,
        ),
        opts.signal,
        { graceMs: 0, onAbort: () => daemon.markTainted() },
      );
      if (!createdRace.settled) {
        abortedByUser = true;
        return attachConfigWarnings({
          result: {
            ok: false,
            aborted: true,
            text: "",
            sessionId: conversationId,
            resumed,
            ttftMs: null,
            durationMs: Date.now() - startedAt,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            steps: finalizeSteps(false),
            error: "用户已停止生成",
          },
        }, configWarnings);
      }
      const created = createdRace.value;
      conversationId = created?.sessionId || "";
      if (!conversationId) {
        throw new Error("ACP session/new 未返回 sessionId");
      }
      sessionConfigOptions = extractAcpConfigOptions(created);
      initialModelId =
        typeof created?.models?.currentModelId === "string"
          ? created.models.currentModelId
          : undefined;
      const modelOpt = sessionConfigOptions.find(
        (o) => o?.category === "model" || o?.id === "model",
      );
      initialModelValue =
        typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue : undefined;
      if (flavor === "deepseek-harness") daemon.markSessionKnown(conversationId);
    }

    // 2. Pin model & optional reasoning effort
    const targetModel =
      flavor === "deepseek-harness"
        ? opts.model?.trim() || DEEPSEEK_HARNESS_DEFAULT_MODEL
        : opts.model || "gemini-4-hydrogen-high";
    if (flavor === "deepseek-harness") {
      const modelValue = toDshModelConfigValue(targetModel);
      if (!modelValue) {
        throw new Error(`DeepSeek Harness 模型标识无效（需为 provider/model）：${targetModel}`);
      }
      // DSH only supports opaque JSON-tuple values via the standard config option.
      // Unlike agy's best-effort `session/set_model`, a failure here is fatal: silently
      // falling back to DSH's built-in deepseek-official route can hit a broken API-key credential.
      const dshModelRes = await daemon.call(
        "session/set_config_option",
        { sessionId: conversationId, configId: "model", value: modelValue },
        20_000,
      );
      const refreshedDshOptions = extractAcpConfigOptions(dshModelRes);
      if (refreshedDshOptions.length > 0) {
        sessionConfigOptions = refreshedDshOptions;
      }
      if (opts.effort) {
        const recordConfigWarning = (msg: string) => {
          configWarnings.push(msg);
          console.warn(`[DshAcp] ${msg}`);
        };
        const effortValue = mapDshReasoningEffort(opts.effort);
        if (effortValue) {
          try {
            const dshEffortRes = await daemon.call(
              "session/set_config_option",
              { sessionId: conversationId, configId: "reasoning_effort", value: effortValue },
              10_000,
            );
            const refreshedAfterEffort = extractAcpConfigOptions(dshEffortRes);
            if (refreshedAfterEffort.length > 0) {
              sessionConfigOptions = refreshedAfterEffort;
            }
            const appliedValue = readAcpConfigOptionValue(dshEffortRes, "reasoning_effort");
            if (appliedValue !== undefined && appliedValue !== effortValue) {
              recordConfigWarning(
                `DSH ACP reasoning_effort 回读不一致：请求 ${effortValue}，实际 ${appliedValue}（模型 ${targetModel}）`,
              );
            }
          } catch (effortErr) {
            recordConfigWarning(
              `DSH ACP session/set_config_option(reasoning_effort=${effortValue}) 失败（模型 ${targetModel}）：${(effortErr as Error).message}`,
            );
          }
        }
      }
    } else {
      let modelSwitched = false;
      try {
        const modelRace = await racePromiseWithAbort(
          daemon.call(
            "session/set_model",
            {
              sessionId: conversationId,
              modelId: targetModel,
            },
            10_000,
          ),
          opts.signal,
          { graceMs: 0, onAbort: () => daemon.markTainted() },
        );
        if (!modelRace.settled) {
          abortedByUser = true;
          return attachConfigWarnings({
            result: {
              ok: false,
              aborted: true,
              text: "",
              sessionId: conversationId,
              resumed,
              ttftMs: null,
              durationMs: Date.now() - startedAt,
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              steps: finalizeSteps(false),
              error: "用户已停止生成",
            },
          }, configWarnings);
        }
        const refreshedOptions = extractAcpConfigOptions(modelRace.value);
        if (refreshedOptions.length > 0) {
          sessionConfigOptions = refreshedOptions;
          modelSwitched = false;
        } else {
          const stayedOnInitial =
            (Boolean(initialModelId) && targetModel === initialModelId) ||
            (!initialModelId &&
              Boolean(initialModelValue) &&
              targetModel === initialModelValue);
          modelSwitched = !stayedOnInitial;
        }
      } catch {
        // Best-effort: continue with session default if custom slug is not recognized
        modelSwitched = false;
      }

      if (opts.effort) {
        const thoughtOption = resolveAcpThoughtLevelOption(sessionConfigOptions);
        const recordConfigWarning = (msg: string) => {
          configWarnings.push(msg);
          console.warn(`[AgyAcp] ${msg}`);
        };

        // Note: `session/set_model` in real `agy acp` returns `{}` without refreshed `configOptions`,
        // so only pre-validate against `allowedValues` when the options reflect the active model.
        if (
          !modelSwitched &&
          thoughtOption.allowedValues &&
          !thoughtOption.allowedValues.includes(opts.effort)
        ) {
          recordConfigWarning(
            `跳过 session/set_config_option(${thoughtOption.configId}=${opts.effort})：模型 ${targetModel} 可选值为 [${thoughtOption.allowedValues.join(", ")}]`,
          );
        } else {
          try {
            const effortRace = await racePromiseWithAbort(
              daemon.call(
                "session/set_config_option",
                {
                  sessionId: conversationId,
                  configId: thoughtOption.configId,
                  value: opts.effort,
                },
                10_000,
              ),
              opts.signal,
              { graceMs: 0, onAbort: () => daemon.markTainted() },
            );
            if (!effortRace.settled) {
              abortedByUser = true;
              return attachConfigWarnings({
                result: {
                  ok: false,
                  aborted: true,
                  text: "",
                  sessionId: conversationId,
                  resumed,
                  ttftMs: null,
                  durationMs: Date.now() - startedAt,
                  inputTokens: 0,
                  outputTokens: 0,
                  cacheReadTokens: 0,
                  cacheWriteTokens: 0,
                  steps: finalizeSteps(false),
                  error: "用户已停止生成",
                },
              }, configWarnings);
            }
            const refreshedAfterSet = extractAcpConfigOptions(effortRace.value);
            if (refreshedAfterSet.length > 0) {
              sessionConfigOptions = refreshedAfterSet;
            }
            const appliedValue = readAcpConfigOptionValue(
              effortRace.value,
              thoughtOption.configId,
            );
            if (appliedValue !== undefined && appliedValue !== opts.effort) {
              recordConfigWarning(
                `ACP ${thoughtOption.configId} 回读不一致：请求 ${opts.effort}，实际 ${appliedValue}（模型 ${targetModel}）`,
              );
            }
          } catch (effortErr) {
            recordConfigWarning(
              `ACP session/set_config_option(${thoughtOption.configId}=${opts.effort}) 失败（模型 ${targetModel}）：${(effortErr as Error).message}`,
            );
          }
        }
      }
    }

    // Emit initial thinking anchor right before prompting
    const initStepId = "agy_thinking_init";
    stepStartTimes.set(initStepId, Date.now());
    upsertStep({
      id: initStepId,
      kind: "thinking",
      title: "模型思考与规划",
      detail: `${targetModel}${resumed ? " · 续接本段缓存" : " · 新会话"}`,
      state: "active",
    });

    const toolNameByCallId = new Map<string, string>();
    const rawInputByCallId = new Map<string, Record<string, unknown>>();

    // 3. Subscribe to live session/update events & unified permission gate for this session
    unregisterPermissionHandler = daemon.registerPermissionHandler(conversationId, async (params) => {
      const options = Array.isArray(params.options) ? params.options : [];
      const pickOption = (regex: RegExp, fallback: string) => {
        const found = options.find((o: any) =>
          regex.test(String(o?.kind || o?.optionId || o?.name || "")),
        );
        return typeof found?.optionId === "string" ? found.optionId : fallback;
      };
      const rejectOptionId = pickOption(/reject|deny|cancel/i, "reject_once");
      const allowOnceOptionId = pickOption(/allow_once|allow/i, "allow_once");

      const toolCall = (params.toolCall && typeof params.toolCall === "object"
        ? params.toolCall
        : {}) as Record<string, any>;
      const permCallId = String(toolCall.toolCallId || toolCall.id || "");
      const directRawInput = (toolCall.rawInput || toolCall.arguments || {}) as Record<string, any>;
      const priorRawInput = permCallId ? rawInputByCallId.get(permCallId) : undefined;
      const rawInput = {
        ...(priorRawInput || {}),
        ...directRawInput,
      } as Record<string, any>;
      const command =
        typeof (rawInput.CommandLine || rawInput.command || rawInput.cmd) === "string"
          ? String(rawInput.CommandLine || rawInput.command || rawInput.cmd)
          : undefined;
      const explicitToolNameRaw =
        toolCall._meta?.toolName ||
        toolCall.toolName ||
        (permCallId ? toolNameByCallId.get(permCallId) : undefined);
      const explicitToolName =
        flavor === "deepseek-harness" && explicitToolNameRaw
          ? normalizeDeepSeekHarnessToolName(String(explicitToolNameRaw))
          : explicitToolNameRaw;
      const rawKind = typeof toolCall.kind === "string" ? toolCall.kind.trim() : "";
      const rawToolName = String(
        explicitToolName ||
          (command && (!rawKind || /^(?:other|execute|command|shell)$/i.test(rawKind))
            ? "run_command"
            : rawKind) ||
          "run_command",
      );
      const targetPaths = extractRawPathsFromToolInput(rawInput, command, cwd);
      const title = formatToolTitle(rawToolName);
      const detail = formatToolDetail(rawToolName, rawInput, toolCall.title);

      if (!opts.onPermissionRequest) {
        permissionDenialCount += 1;
        lastDeniedByPolicy = false;
        lastDeniedBySopGuard = false;
        lastDeniedReason = `工具「${title}」未配置交互审批处理器`;
        return { optionId: rejectOptionId };
      }

      const permStepId = `agy_perm_${Date.now()}_${++permStepSeq}`;
      const permStartedAt = Date.now();
      let showedInteractiveStep = false;

      const authRes = await opts.onPermissionRequest({
        callId: permCallId || undefined,
        toolName: rawToolName,
        title,
        detail,
        command,
        targetPaths,
        rawInput,
        rawOptions: options.map((o: any) => ({
          optionId: String(o?.optionId || ""),
          name: typeof o?.name === "string" ? o.name : undefined,
          kind: typeof o?.kind === "string" ? o.kind : undefined,
        })),
        onPending: () => {
          showedInteractiveStep = true;
          pendingApprovalCount += 1;
          pauseIdleWatchdog();
          stepStartTimes.set(permStepId, permStartedAt);
          upsertStep({
            id: permStepId,
            kind: "tool",
            title: `授权确认 · ${title}`,
            detail: detail || command,
            state: "active",
          });
          opts.onStatus?.(`等待授权确认：${title}…`);
        },
      });

      if (showedInteractiveStep) {
        pendingApprovalCount = Math.max(0, pendingApprovalCount - 1);
      }
      // Keep the inactivity watchdog alive across tool permission handshakes
      touchActivity();

      // Only emit a timeline step when interactive approval happened OR when a tool was blocked/denied.
      // Policy auto-allows (`allow_policy` / `allow_session_grant`) stay silent to prevent 2x duplicate tool steps.
      if (showedInteractiveStep || !authRes.allowed) {
        upsertStep({
          id: permStepId,
          kind: "tool",
          title: authRes.allowed
            ? `已授权 · ${title}`
            : authRes.resourceDeferred
              ? `算力排队延后 · ${title}`
              : authRes.sopGuardBlocked
                ? `红线跳过 · ${title}`
                : `已拦截 · ${title}`,
          detail: detail || command,
          outputPreview: authRes.reason,
          state: authRes.allowed ? "done" : "blocked",
          durationMs: Math.max(1, Date.now() - permStartedAt),
        });
      }

      if (authRes.allowed) {
        if (showedInteractiveStep) {
          opts.onStatus?.(`已授权，继续执行：${title}…`);
        }
        // SECURITY: Always reply `allow_once` to downstream ACP so Tedcub's HarnessAuthManager
        // remains the single source of truth for session/always grants and policy enforcement.
        return { optionId: allowOnceOptionId };
      }

      permissionDenialCount += 1;
      textCharsSinceLastDenial = 0;
      lastDeniedByResource = Boolean(authRes.resourceDeferred);
      if (lastDeniedByResource) {
        lastResourceDeferredKind = authRes.resourceKind;
        lastResourceDeferredReason = authRes.reason;
      }
      lastDeniedBySopGuard = !lastDeniedByResource && Boolean(authRes.sopGuardBlocked);
      if (lastDeniedBySopGuard) {
        lastSopGuardReason = authRes.reason;
      }
      lastDeniedByPolicy = !lastDeniedByResource && authRes.decision === "deny_policy";
      if (!lastDeniedByResource && authRes.decision === "deny_timeout") {
        lastDeniedByTimeout = true;
        lastTimeoutDeniedReason = `操作「${title}」等待审批超时（${authRes.reason}）`;
      }
      lastDeniedReason = `操作「${title}」未获授权（${authRes.reason}）`;
      return { optionId: rejectOptionId };
    });

    let lastPlanSig = "";
    let lastPromptSig = "";
    let capturedInteractivePrompt: InteractivePromptPayload | undefined;
    const capturedRawToolCallsById = new Map<string, RawAgyToolCallEvent>();
    const capturedRawToolCalls: RawAgyToolCallEvent[] = [];
    const observedRawCallKeys = new Set<string>();
    const emitPlanIfChanged = (payload: unknown): boolean => {
      const parsed = normalizePlanPayload(payload);
      if (!parsed || parsed.length === 0) return false;
      const sig = planSignature(parsed);
      if (sig !== lastPlanSig) {
        lastPlanSig = sig;
        opts.onPlanUpdate?.(parsed);
      }
      return true;
    };
    const emitInteractivePromptIfChanged = (payload: unknown): boolean => {
      const parsed = normalizeInteractivePromptPayload(payload, "agy-acp");
      if (!parsed) return false;
      const sig = interactivePromptSignature(parsed);
      if (sig !== lastPromptSig) {
        lastPromptSig = sig;
        capturedInteractivePrompt = parsed;
        opts.onInteractivePrompt?.(parsed);
      }
      return true;
    };

    const applyUsageObj = (usageObj: any) => usageTracker.applyUsageObj(usageObj);

    unregisterHandler = daemon.registerSessionHandler(conversationId, (u) => {
      if (abortedByUser || timedOut) return;
      touchActivity();
      applyUsageObj(u.usage || u._meta?.usage);
      const kind = String(u.sessionUpdate || u.type || "");
      if (flavor === "deepseek-harness" && kind === "usage_update") {
        // DSH reports live context occupancy (`used`/`size`) instead of token usage tuples.
        usageTracker.applyDshUsageUpdate(u as Record<string, unknown>);
        return;
      }

      // Standard ACP native plan notification (`entries: [{ content, status }]`)
      if (kind === "plan") {
        emitPlanIfChanged(u);
        return;
      }

      if (kind === "agent_thought_chunk") {
        const chunk =
          typeof u.content?.text === "string"
            ? u.content.text
            : typeof u.text === "string"
              ? u.text
              : "";
        if (!chunk) return;
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        if (awaitingNextWaveAfterTool) {
          llmStepCount += 1;
          awaitingNextWaveAfterTool = false;
        }

        closeTransientThinkingSteps();
        if (!activeThinkStepId) {
          thinkSegmentIdx += 1;
          activeThinkStepId = `agy_think_${thinkSegmentIdx}`;
          stepStartTimes.set(activeThinkStepId, Date.now());
        }
        const prevBuf = thinkingBuffers.get(activeThinkStepId) || "";
        const nextBuf = tailWindow(prevBuf + chunk, 3200);
        thinkingBuffers.set(activeThinkStepId, nextBuf);

        upsertStep({
          id: activeThinkStepId,
          kind: "thinking",
          title: "深度推理中",
          detail: extractLatestLine(nextBuf),
          outputPreview: nextBuf.trim(),
          state: "active",
        });
        return;
      }

      if (kind === "agent_message_chunk") {
        const chunk =
          typeof u.content?.text === "string"
            ? u.content.text
            : typeof u.text === "string"
              ? u.text
              : "";
        if (!chunk) return;
        if (awaitingNextWaveAfterTool) {
          llmStepCount += 1;
          awaitingNextWaveAfterTool = false;
        }
        closeTransientThinkingSteps();
        closeActiveThoughtStep();
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        progressMonitor.recordAssistantText(chunk.length);
        fullText += chunk;
        textCharsSinceLastDenial += chunk.length;
        textCharsSinceLastToolError += chunk.length;
        sawToolErrorAfterLastText = false;
        watermark.add(chunk.length);
        opts.onDelta?.(chunk);
        return;
      }

      if (kind === "tool_call" || kind === "tool_call_update") {
        if (ttftMs === null) ttftMs = Date.now() - startedAt;
        const callIdKey = String(u.toolCallId || u.id || "");
        const explicitNameRaw =
          (typeof u._meta?.toolName === "string" && u._meta.toolName.trim()) ||
          (typeof u.name === "string" && u.name.trim()) ||
          (typeof u.toolName === "string" && u.toolName.trim()) ||
          (flavor === "deepseek-harness" && typeof u.title === "string" ? u.title.trim() : "") ||
          "";
        const explicitName =
          flavor === "deepseek-harness" && explicitNameRaw
            ? normalizeDeepSeekHarnessToolName(explicitNameRaw)
            : explicitNameRaw;
        if (callIdKey && explicitName) {
          toolNameByCallId.set(callIdKey, explicitName);
        }
        const toolName = explicitName || (callIdKey ? toolNameByCallId.get(callIdKey) : "") || "tool";
        // Intercept checklist/plan tool calls (Antigravity `update_steps`, Codex `update_plan`, Claude `TodoWrite`)
        // and route them straight to the dedicated live Task Plan Tray without spamming ExecutionTimeline.
        if (isPlanToolName(toolName)) {
          emitPlanIfChanged(u.args || u.rawInput || u.parameters || u);
          return;
        }
        // Intercept interactive question / confirmation tool calls (Antigravity `ask_question`,
        // Claude `AskUserQuestion`, Codex `request_user_input`) and route them to the interactive drawer.
        if (isInteractivePromptToolName(toolName)) {
          const matched = emitInteractivePromptIfChanged(u.args || u.rawInput || u.parameters || u);
          if (matched && capturedInteractivePrompt) {
            closeTransientThinkingSteps();
            closeActiveThoughtStep();
            const qCount = capturedInteractivePrompt.questions.length;
            upsertStep({
              id: `agy_ask_${callIdKey || "prompt"}`,
              kind: "status",
              title: qCount > 1 ? `向你确认 ${qCount} 个问题` : "等待你的确认",
              detail: capturedInteractivePrompt.questions[0]?.question.slice(0, 80),
              state: "done",
            });
            opts.onStatus?.("等待你的选择与确认…");
          } else if (!matched && String(u.status || "").toLowerCase() !== "pending") {
            const rawPreview = (() => {
              try {
                return JSON.stringify(u.args || u.rawInput || u.parameters || {}).slice(0, 180);
              } catch {
                return "";
              }
            })();
            upsertStep({
              id: `agy_ask_err_${callIdKey || "prompt"}`,
              kind: "status",
              title: "交互确认卡参数解析失败",
              detail: rawPreview || `${toolName} payload missing valid questions`,
              state: "error",
            });
          }
          return;
        }

        closeTransientThinkingSteps();
        closeActiveThoughtStep();

        const rawId = String(u.toolCallId || u.id || `t_${Date.now()}`);
        const stepId = `agy_tool_${rawId}`;
        const rawStatus = String(u.status || "in_progress").toLowerCase();
        const rawInputCandidate = u.args ?? u.rawInput ?? u.parameters;
        let rawInputObj: Record<string, unknown> = {};
        if (rawInputCandidate && typeof rawInputCandidate === "object" && !Array.isArray(rawInputCandidate)) {
          rawInputObj = rawInputCandidate as Record<string, unknown>;
        } else if (typeof rawInputCandidate === "string" && rawInputCandidate.trim().startsWith("{")) {
          try {
            const parsed = JSON.parse(rawInputCandidate);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              rawInputObj = parsed as Record<string, unknown>;
            }
          } catch {
            // ignore non-JSON rawInput string
          }
        }
        if (callIdKey && Object.keys(rawInputObj).length > 0) {
          rawInputByCallId.set(callIdKey, rawInputObj);
        } else if (callIdKey && Object.keys(rawInputObj).length === 0 && rawInputByCallId.has(callIdKey)) {
          // Recover rawInput from initial `tool_call` so `tool_call_update` ("completed") harvests newly created relative scripts!
          rawInputObj = rawInputByCallId.get(callIdKey)!;
        }
        const rawCommand =
          typeof (rawInputObj.CommandLine || rawInputObj.command || rawInputObj.cmd) === "string"
            ? String(rawInputObj.CommandLine || rawInputObj.command || rawInputObj.cmd)
            : undefined;
        if (rawCommand || /^(?:run_command|bash|shell|execute|command|grep|find)/i.test(toolName)) {
          sawShellOrSearchTool = true;
        }
        const rawPaths = extractRawPathsFromToolInput(rawInputObj, rawCommand, cwd);

        // Observe raw tool_call BEFORE display truncation so ALL file/script actions are captured
        // and SOP [x] hard-inhibited targets are enforced even when agy skips permission prompts.
        const rawObsKey = `${rawId}:${rawPaths.join("|")}:${rawCommand || ""}:${rawStatus}`;
        if (!observedRawCallKeys.has(rawObsKey)) {
          observedRawCallKeys.add(rawObsKey);
          const rawEvent: RawAgyToolCallEvent = {
            callId: rawId,
            toolName,
            status: rawStatus,
            rawInput: rawInputObj,
            paths: rawPaths,
            command: rawCommand,
          };
          const dedupKey = callIdKey || rawId;
          const existingRaw = dedupKey ? capturedRawToolCallsById.get(dedupKey) : undefined;
          if (existingRaw) {
            // Merge updated status/paths/command without inflating tool count per status transition
            existingRaw.status = rawStatus;
            if (Object.keys(rawInputObj).length > 0) {
              existingRaw.rawInput = { ...existingRaw.rawInput, ...rawInputObj };
            }
            if (rawPaths.length > 0) {
              existingRaw.paths = Array.from(new Set([...existingRaw.paths, ...rawPaths]));
            }
            if (rawCommand) existingRaw.command = rawCommand;
          } else {
            if (dedupKey) capturedRawToolCallsById.set(dedupKey, rawEvent);
            capturedRawToolCalls.push(rawEvent);
          }
          const guardRes = opts.onRawToolCall?.(rawEvent);
          if (guardRes?.blocked) {
            const guardReason = guardRes.reason || `命中 SOP [x] 硬抑制红线（已记录告警：${toolName}）`;
            upsertStep({
              id: stepId,
              kind: "tool",
              title: `红线提示 · ${formatToolTitle(toolName)}`,
              detail: rawCommand || rawPaths[0] || toolName,
              outputPreview: guardReason,
              state: "blocked",
            });
            opts.onStatus?.(`SOP 红线提示（仅跳过该受限项）：${guardReason}`);
            // IMPORTANT: Do NOT blindly send `session/cancel` to kill the entire multi-step turn
            // on an observational `tool_call` stream match! Only cancel when caller explicitly sets `abortTurn: true`
            // (single-tool rejection is safely handled via `onPermissionRequest` reject_once without aborting the turn).
            if (guardRes.abortTurn === true) {
              permissionDenialCount += 1;
              textCharsSinceLastDenial = 0;
              lastDeniedByResource = false;
              lastDeniedByPolicy = true;
              lastDeniedReason = guardReason;
              daemon.notify("session/cancel", { sessionId: conversationId });
            }
            return;
          }
        }

        const detail = formatToolDetail(
          toolName,
          rawInputObj as Record<string, any>,
          typeof u.title === "string" ? u.title : undefined,
        );
        const title = formatToolTitle(toolName, detail);

        if (rawStatus === "in_progress" || rawStatus === "pending") {
          const toolStartAt = stepStartTimes.get(stepId) ?? Date.now();
          if (!stepStartTimes.has(stepId)) {
            stepStartTimes.set(stepId, toolStartAt);
          }
          if (
            !activeToolSteps.has(stepId) &&
            activeToolSteps.size === 0 &&
            awaitingNextWaveAfterTool &&
            Date.now() - lastToolWaveCompletedAt >= TOOL_WAVE_IDLE_GAP_MS
          ) {
            llmStepCount += 1;
            awaitingNextWaveAfterTool = false;
          }
          activeToolSteps.set(stepId, { title, baseDetail: detail, startedAt: toolStartAt });
          lastToolActivityAt = Date.now();
          touchActivity();
          upsertStep({
            id: stepId,
            kind: "tool",
            title,
            detail,
            state: "active",
          });
          opts.onStatus?.(`${title}${detail ? `：${detail}` : ""}…`);
        } else {
          if (
            !activeToolSteps.has(stepId) &&
            activeToolSteps.size === 0 &&
            awaitingNextWaveAfterTool &&
            Date.now() - lastToolWaveCompletedAt >= TOOL_WAVE_IDLE_GAP_MS
          ) {
            llmStepCount += 1;
            awaitingNextWaveAfterTool = false;
          }
          activeToolSteps.delete(stepId);
          if (activeToolSteps.size === 0) {
            awaitingNextWaveAfterTool = true;
            lastToolWaveCompletedAt = Date.now();
          }
          touchActivity();
          const started = stepStartTimes.get(stepId);
          const outputPreview = extractToolOutputPreview(u) ?? stepsMap.get(stepId)?.outputPreview;
          const structuredErr =
            (u.rawOutput && typeof u.rawOutput === "object" && u.rawOutput.isError === true) ||
            (u.output && typeof u.output === "object" && u.output.isError === true);
          const rawErr = rawStatus === "failed" || rawStatus === "error" || Boolean(structuredErr);
          const isErr = rawErr && !isBenignToolProbeMiss(toolName, outputPreview);
          if (isErr) {
            sawToolErrorAfterLastText = true;
            textCharsSinceLastToolError = 0;
            lastToolErrorDetail = [title, detail || outputPreview].filter(Boolean).join(": ").slice(0, 180);
          }
          upsertStep({
            id: stepId,
            kind: "tool",
            title,
            detail,
            outputPreview,
            state: isErr ? "error" : "done",
            durationMs: started ? Math.max(1, Date.now() - started) : undefined,
          });

          const loopTripped = progressMonitor.recordToolResult({
            toolName,
            detail,
            outputPreview,
            isError: isErr,
            rawError: rawErr,
          });
          if (loopTripped) {
            upsertStep({
              id: `loop_breaker_${Date.now()}`,
              kind: "sop",
              title: "死循环熔断保护",
              detail: loopTripped.kind === "repeated_error_loop" ? "重复报错死循环" : "无进展轮询空转",
              outputPreview: loopTripped.reason,
              state: "error",
            });
            triggerWatchdogTimeout?.("loop_detected", loopTripped.reason);
            return;
          }

          watermark.add(
            estimateWatermarkChars(u.rawOutput ?? u.content ?? u.output) +
              estimateWatermarkChars(capturedRawToolCallsById.get(callIdKey || rawId)?.rawInput),
          );
          const completedSoFar = Array.from(stepsMap.values()).filter(
            (s) => s.kind === "tool" && s.state === "done",
          ).length;
          if (watermark.shouldWarnSoft(activeToolSteps.size, completedSoFar)) {
            const est = watermark.estimateTokens();
            upsertStep({
              id: "context_rollover_soft",
              kind: "sop",
              title: "回合内软水位预警 · 建议优先落盘",
              detail: `上下文约 ${est}/${watermark.limit} tokens（软水位 ${watermark.softLimit}），请优先写入结论/改动后再继续摸底`,
              state: "done",
            });
          }
          if (watermark.shouldRotate(activeToolSteps.size, completedSoFar)) {
            const est = watermark.estimateTokens();
            upsertStep({
              id: `context_rollover_${Date.now()}`,
              kind: "sop",
              title: "回合内水位闸门 · 安全换段",
              detail: `上下文约 ${est}/${watermark.limit} tokens，已完成 ${completedSoFar} 步，携带接力棒换新会话继续`,
              state: "done",
            });
            triggerWatchdogTimeout?.("context_rollover", `回合内上下文约 ${est}/${watermark.limit} tokens`);
            return;
          }

          const nextPlanId = "agy_next_plan";
          stepStartTimes.set(nextPlanId, Date.now());
          upsertStep({
            id: nextPlanId,
            kind: "thinking",
            title: isErr ? "处理工具报错并调整路径" : "消化工具结果并规划下一步",
            detail: detail ? `基于「${detail.slice(0, 60)}」继续推理` : "分析返回结果…",
            state: "active",
          });
        }
      }
    });

    // 4. Send session/prompt with dual-layer watchdog (inactivity idle reset + max wall-clock cap)
    // Reserve headroom for up to 2 grace extensions (+10 min each) so armMaxWallTimer remains the authoritative watchdog.
    const rpcPromptTimeoutMs = maxTimeoutMs + 2 * 600_000 + 30_000;
    const promptPromise = daemon.call<Record<string, any>>(
      "session/prompt",
      {
        sessionId: conversationId,
        prompt: [{ type: "text", text: opts.prompt }],
      },
      rpcPromptTimeoutMs,
    );
    // Attach silent handler so late rejection after cancel/timeout never becomes UnhandledPromiseRejection
    promptPromise.catch(() => {});

    let promptSettled = false;
    const cancelResult = await new Promise<{
      kind: "prompt_done" | "aborted" | "timeout" | "error";
      payload?: any;
      error?: Error;
    }>((resolve) => {
      let settled = false;
      const done = (v: {
        kind: "prompt_done" | "aborted" | "timeout" | "error";
        payload?: any;
        error?: Error;
      }) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };

      const scheduleCancelGrace = (kind: "aborted" | "timeout", graceMs = 2_500) => {
        if (cancelGraceTimer) clearTimeout(cancelGraceTimer);
        cancelGraceTimer = setTimeout(() => {
          if (!promptSettled) {
            // Upstream agy acp did not converge after session/cancel (e.g. stuck in a slow MCP/browser call).
            // Because daemons are isolated per room/scope, taint & dispose kills ONLY this room's process group!
            daemon.markTainted();
          }
          done({ kind });
        }, graceMs);
      };

      onAbortListener = () => {
        if (abortedByUser || timedOut) return;
        abortedByUser = true;
        pauseIdleWatchdog();
        stopToolHeartbeat();
        // Immediately reject any subsequent permission requests from this cancelled session
        unregisterPermissionHandler?.();
        unregisterPermissionHandler = null;
        opts.onStatus?.("正在停止执行…");
        const reasonStr = String((opts.signal as { reason?: unknown } | undefined)?.reason || "");
        const isForcedRoomTermination = /room_|whitelist|shutdown|deleted|cleared|archived/i.test(
          reasonStr,
        );
        daemon.notify("session/cancel", { sessionId: conversationId });
        if (isForcedRoomTermination) {
          daemon.markTainted();
        }
        scheduleCancelGrace("aborted", isForcedRoomTermination ? 350 : 2_500);
      };
      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbortListener();
        } else {
          opts.signal.addEventListener("abort", onAbortListener, { once: true });
        }
      }

      triggerWatchdogTimeout = (reason, detail) => {
        if (settled || abortedByUser || timedOut) return;
        timedOut = true;
        timeoutReason = reason;
        if (reason === "loop_detected" && detail) {
          loopBreakerReason = detail;
        }
        pauseIdleWatchdog();
        stopToolHeartbeat();
        const limitMs =
          reason === "idle"
            ? idleTimeoutMs
            : reason === "tool_idle"
              ? toolIdleTimeoutMs
              : maxTimeoutMs;
        const secs = Math.round(limitMs / 1000);
        opts.onStatus?.(
          reason === "context_rollover"
            ? `${detail || "回合内上下文到达水位"}，正在携带接力棒安全换段…`
            : reason === "loop_detected"
            ? detail || "检测到死循环空转，正在自动熔断止损…"
            : reason === "idle"
              ? `执行无响应超时 (连续 ${secs}s 无进展)，正在中止…`
              : reason === "tool_idle"
                ? `工具执行无响应超时 (连续 ${secs}s 无子进程或输出进展)，正在中止…`
                : `长任务达到单轮最长执行上限 (${Math.round(secs / 60)} 分钟)，正在中止…`,
        );
        daemon.notify("session/cancel", { sessionId: conversationId });
        scheduleCancelGrace("timeout");
      };

      touchActivity();
      const armMaxWallTimer = (delayMs: number) => {
        if (maxWallTimeoutTimer) clearTimeout(maxWallTimeoutTimer);
        const armedAt = Date.now();
        maxWallTimeoutTimer = setTimeout(() => {
          if (sleepGraceResetsLeft > 0 && didHostSleepDuringDelay(Date.now() - armedAt, delayMs)) {
            sleepGraceResetsLeft -= 1;
            opts.onStatus?.("检测到宿主机刚从休眠唤醒，已为长任务补回宽限窗口…");
            armMaxWallTimer(Math.min(delayMs, 300_000));
            return;
          }
          const grace = progressMonitor.tryGrantGraceExtension();
          if (grace.granted) {
            const extraMs = Math.min(600_000, Math.max(60_000, Math.round(maxTimeoutMs * 0.25)));
            opts.onStatus?.(
              `检测到任务仍在持续推进，已自动续期收尾 (${grace.used}/${grace.max}，+${Math.round(extraMs / 60_000)} 分钟)…`,
            );
            armMaxWallTimer(extraMs);
            return;
          }
          triggerWatchdogTimeout?.("max_wall_clock");
        }, delayMs);
      };
      armMaxWallTimer(maxTimeoutMs);

      promptPromise.then(
        (res) => {
          promptSettled = true;
          done({
            kind: abortedByUser ? "aborted" : timedOut ? "timeout" : "prompt_done",
            payload: res,
          });
        },
        (err) => {
          promptSettled = true;
          done({
            kind: abortedByUser ? "aborted" : timedOut ? "timeout" : "error",
            error: err,
          });
        },
      );
    });

    const applyFallbackTokenEstimates = (
      effectiveReplyText: string,
      completedCount: number,
    ): void => {
      const toolOutputText = Array.from(stepsMap.values())
        .map((s) => `${s.detail || ""}\n${s.outputPreview || ""}`)
        .join("\n");
      const thoughtDump = Array.from(thinkingBuffers.values()).join("\n");
      usageTracker.applyFallbackEstimates({
        promptText: opts.prompt,
        toolOutputText,
        completedCount,
        effectiveReplyText,
        thoughtDump,
      });
    };

    const buildUsageFields = () => {
      const snap = usageTracker.getSnapshot();
      return {
        inputTokens: snap.inputTokens,
        outputTokens: snap.outputTokens,
        cacheReadTokens: snap.cacheReadTokens,
        cacheWriteTokens: snap.cacheWriteTokens,
        ...(snap.peakWindowUsage ? { peakWindowUsage: snap.peakWindowUsage } : {}),
        ...(snap.contextWindow ? { contextWindow: snap.contextWindow } : {}),
        usageSource: snap.usageSource,
      };
    };

    if (cancelResult.kind === "aborted" || abortedByUser) {
      const doneTools = Array.from(stepsMap.values()).filter(
        (s) => s.kind === "tool" && s.state === "done",
      ).length;
      applyFallbackTokenEstimates(fullText.trim(), doneTools);
      return {
        result: {
          ok: false,
          aborted: true,
          text: fullText.trim(),
          sessionId: conversationId,
          resumed,
          ttftMs,
          durationMs: Date.now() - startedAt,
          ...buildUsageFields(),
          llmSteps: llmStepCount,
          steps: finalizeSteps(false),
          error: "用户已停止生成",
        },
      };
    }

    if (cancelResult.kind === "timeout" || timedOut) {
      const reason = timeoutReason || "idle";
      const limitMs =
        reason === "idle"
          ? idleTimeoutMs
          : reason === "tool_idle"
            ? toolIdleTimeoutMs
            : maxTimeoutMs;
      const secs = Math.round(limitMs / 1000);
      const completedTools = Array.from(stepsMap.values()).filter(
        (s) => s.kind === "tool" && s.state === "done",
      ).length;
      applyFallbackTokenEstimates(fullText.trim(), completedTools);
      const errMsg =
        reason === "context_rollover"
          ? `回合内上下文到达水位（约 ${watermark.estimateTokens()}/${watermark.limit} tokens），已在工具间隙安全换段${completedTools > 0 ? `（已完成 ${completedTools} 次工具操作）` : ""}`
          : reason === "loop_detected"
          ? loopBreakerReason ||
            `检测到执行死循环，已自动熔断止损${completedTools > 0 ? `（已完成 ${completedTools} 次工具操作）` : ""}`
          : reason === "idle"
            ? `执行无响应超时 (连续 ${secs}s 无进展)，已自动中止${completedTools > 0 ? `（已完成 ${completedTools} 次工具操作）` : ""}`
            : reason === "tool_idle"
              ? `工具执行长时间无响应 (连续 ${secs}s 无子进程或进展)，已自动中止${completedTools > 0 ? `（已完成 ${completedTools} 次工具操作）` : ""}`
              : `长任务达到单轮最长上限 (${Math.round(secs / 60)} 分钟 / ${secs}s)，已自动中止${completedTools > 0 ? `（已完成 ${completedTools} 次工具操作）` : ""}`;
      return {
        result: {
          ok: false,
          timedOut: true,
          timeoutReason: reason,
          text: fullText.trim(),
          sessionId: conversationId,
          resumed,
          ttftMs,
          durationMs: Date.now() - startedAt,
          ...buildUsageFields(),
          llmSteps: llmStepCount,
          steps: finalizeSteps(false),
          error: errMsg,
        },
      };
    }

    if (cancelResult.kind === "error") {
      if (!promptSettled) {
        daemon.notify("session/cancel", { sessionId: conversationId });
        daemon.markTainted();
      }
      throw cancelResult.error || new Error("ACP session/prompt 执行失败");
    }

    const res = cancelResult.payload || {};
    applyUsageObj(res.usage || res._meta?.usage);

    // If the model produced thinking tokens without emitting thought chunks, attach token count to init step
    const thoughtTokens = Number(res.usage?.thoughtTokens || res._meta?.usage?.thoughtTokens || 0);
    const initStep = stepsMap.get("agy_thinking_init");
    if (thoughtTokens > 0 && initStep && !stepsMap.has("agy_think_1")) {
      upsertStep({
        ...initStep,
        state: "done",
        detail: `思考 ${thoughtTokens} tokens`,
        durationMs: initStep.durationMs ?? Date.now() - (stepStartTimes.get("agy_thinking_init") || startedAt),
      });
    }

    const isCancelledStop = res.stopReason === "cancelled";
    const isOutputTruncated =
      res.stopReason === "max_tokens" || res.stopReason === "length";
    // Crucial: even if earlier mid-turn progress text exists in `fullText`, zero closing text
    // AFTER the latest permission/resource denial means ACP aborted mid-task and MUST NOT be
    // treated as a normal completed turn (`ok: true`).
    const noReplyAfterLastDenial = permissionDenialCount > 0 && textCharsSinceLastDenial === 0;
    const wasBlockedWithoutReply = (!fullText.trim() || noReplyAfterLastDenial) && permissionDenialCount > 0;
    const wasDeferredByResourceAbort =
      lastDeniedByResource && permissionDenialCount > 0 && (wasBlockedWithoutReply || isCancelledStop);
    const wasBlockedBySopGuardAbort =
      !wasDeferredByResourceAbort &&
      lastDeniedBySopGuard &&
      permissionDenialCount > 0 &&
      (wasBlockedWithoutReply || isCancelledStop);
    const wasBlockedByPolicyGuardAbort =
      !wasDeferredByResourceAbort &&
      !wasBlockedBySopGuardAbort &&
      lastDeniedByPolicy &&
      permissionDenialCount > 0 &&
      (wasBlockedWithoutReply || isCancelledStop);
    const wasBlockedByApprovalTimeout =
      !wasDeferredByResourceAbort &&
      !wasBlockedBySopGuardAbort &&
      !wasBlockedByPolicyGuardAbort &&
      lastDeniedByTimeout &&
      permissionDenialCount > 0 &&
      (wasBlockedWithoutReply || isCancelledStop);
    const endedSilentlyAfterToolError =
      !isCancelledStop &&
      !wasBlockedWithoutReply &&
      !capturedInteractivePrompt &&
      sawToolErrorAfterLastText &&
      textCharsSinceLastToolError === 0;
    // Policy/permission/resource-triggered session/cancel must surface as structured error, NOT user abort!
    const isUserCancelledStop =
      isCancelledStop &&
      !wasBlockedWithoutReply &&
      !lastDeniedByPolicy &&
      !lastDeniedByTimeout &&
      !lastDeniedByResource &&
      !lastDeniedBySopGuard;
    let effectiveText = fullText.trim();
    if (!effectiveText && capturedInteractivePrompt && !isCancelledStop) {
      effectiveText = formatInteractivePromptFallbackText(capturedInteractivePrompt, opts.locale);
      if (ttftMs === null) ttftMs = Date.now() - startedAt;
      opts.onDelta?.(effectiveText);
    }
    const completedToolSteps = Array.from(stepsMap.values()).filter(
      (s) => s.kind === "tool" && s.state === "done",
    );
    if (
      !effectiveText &&
      !isCancelledStop &&
      !wasBlockedWithoutReply &&
      !endedSilentlyAfterToolError &&
      completedToolSteps.length > 0
    ) {
      const summaryLabels = completedToolSteps
        .slice(-3)
        .map((s) => `${s.title}${s.detail ? ` (${s.detail})` : ""}`)
        .join("、");
      effectiveText =
        opts.locale === "en"
          ? `Completed tool execution: ${summaryLabels}.`
          : `已完成操作：${summaryLabels}。`;
      if (ttftMs === null) ttftMs = Date.now() - startedAt;
      opts.onDelta?.(effectiveText);
    }

    applyFallbackTokenEstimates(effectiveText, completedToolSteps.length);

    const hasUsableReply = Boolean(effectiveText) || Boolean(capturedInteractivePrompt);
    const hadMidTaskDrop =
      wasDeferredByResourceAbort ||
      wasBlockedBySopGuardAbort ||
      wasBlockedByPolicyGuardAbort ||
      wasBlockedWithoutReply ||
      endedSilentlyAfterToolError;
    const isOk = !isCancelledStop && hasUsableReply && !hadMidTaskDrop;
    const finalSteps = finalizeSteps(isOk);

    return attachConfigWarnings({
      result: {
        ok: isOk,
        aborted: isUserCancelledStop || undefined,
        permissionDenied:
          (!wasDeferredByResourceAbort &&
            (wasBlockedWithoutReply || wasBlockedBySopGuardAbort || wasBlockedByPolicyGuardAbort)) ||
          undefined,
        permissionTimedOut: wasBlockedByApprovalTimeout || undefined,
        permissionTimeoutReason: wasBlockedByApprovalTimeout
          ? lastTimeoutDeniedReason || lastDeniedReason
          : undefined,
        resourceDeferred: wasDeferredByResourceAbort || undefined,
        resourceDeferredKind: wasDeferredByResourceAbort ? lastResourceDeferredKind : undefined,
        resourceDeferredReason: wasDeferredByResourceAbort
          ? lastResourceDeferredReason || lastDeniedReason
          : undefined,
        sopGuardBlocked: wasBlockedBySopGuardAbort || undefined,
        sopGuardReason: wasBlockedBySopGuardAbort
          ? lastSopGuardReason || lastDeniedReason
          : undefined,
        policyGuardBlocked: wasBlockedByPolicyGuardAbort || undefined,
        policyGuardReason: wasBlockedByPolicyGuardAbort ? lastDeniedReason : undefined,
        abortedMidTask: (hadMidTaskDrop && !isUserCancelledStop) || undefined,
        outputTruncated: isOutputTruncated || undefined,
        text: effectiveText,
        sessionId: conversationId,
        resumed,
        ttftMs,
        durationMs: Date.now() - startedAt,
        ...buildUsageFields(),
        llmSteps: llmStepCount + (awaitingNextWaveAfterTool ? 1 : 0),
        steps: finalSteps,
        rawToolCalls: capturedRawToolCalls,
        ...(capturedInteractivePrompt ? { interactivePrompt: capturedInteractivePrompt } : {}),
        error: isUserCancelledStop
          ? "用户已停止生成"
          : isOk
            ? undefined
            : wasDeferredByResourceAbort
              ? lastResourceDeferredReason || lastDeniedReason
              : endedSilentlyAfterToolError
                ? `工具执行出错后回合意外中断${lastToolErrorDetail ? `（${lastToolErrorDetail}）` : ""}`
                : wasBlockedWithoutReply
                  ? wasBlockedByApprovalTimeout
                    ? `${lastTimeoutDeniedReason || lastDeniedReason}。这不是你的拒绝，进度已保留；回来后点击继续或调整本对话权限即可接着跑。`
                    : lastDeniedByPolicy
                      ? `${lastDeniedReason}。该操作命中安全策略保护红线，已被直接拦截。`
                      : `${lastDeniedReason}。如需放行，可在聊天审批卡点击允许，或点击输入框旁权限胶囊调整本对话授权规则。`
                  : "ACP 未返回文本内容",
      },
    }, configWarnings);
  } catch (err) {
    if (isDaemonTaintingRpcError(err)) {
      daemon.markTainted();
    }
    const errSnap = usageTracker.getSnapshot();
    return attachConfigWarnings({
      result: {
        ok: false,
        text: fullText.trim(),
        sessionId: conversationId,
        resumed,
        ttftMs,
        durationMs: Date.now() - startedAt,
        inputTokens: errSnap.inputTokens,
        outputTokens: errSnap.outputTokens,
        cacheReadTokens: errSnap.cacheReadTokens,
        cacheWriteTokens: errSnap.cacheWriteTokens,
        ...(errSnap.peakWindowUsage ? { peakWindowUsage: errSnap.peakWindowUsage } : {}),
        ...(errSnap.contextWindow ? { contextWindow: errSnap.contextWindow } : {}),
        ...(errSnap.sawProviderUsage ? { usageSource: "provider" as const } : {}),
        steps: finalizeSteps(false),
        error: `${runnerLabel} ACP 执行失败: ${(err as Error).message}`,
      },
    }, configWarnings);
  } finally {
    triggerWatchdogTimeout = null;
    if (idleTimeoutTimer) clearTimeout(idleTimeoutTimer);
    stopToolHeartbeat();
    if (maxWallTimeoutTimer) clearTimeout(maxWallTimeoutTimer);
    if (cancelGraceTimer) clearTimeout(cancelGraceTimer);
    if (opts.signal && onAbortListener) {
      opts.signal.removeEventListener("abort", onAbortListener);
    }
    unregisterPermissionHandler?.();
    unregisterHandler?.();
    const daemonPidBeforeEnd = daemon.getPid();
    daemon.endTurn();
    if (sawShellOrSearchTool && daemon.isIdle() && daemonPidBeforeEnd) {
      void reapRunawaySearchDescendants(daemonPidBeforeEnd, { killAllSearch: true });
    }
  }
}

// Destroy warm daemons bound to an account when it is disabled/removed/reset/switched away.
cliAccountManager.setAccountResetHook((_provider, accountId, opts) => {
  disposeAgyAcpDaemonsForAccount(accountId, true, opts);
});
