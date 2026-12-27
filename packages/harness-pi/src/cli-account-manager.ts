import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CliAccountConfig,
  CliAccountHealthStatus,
  CliAccountIsolationMode,
  CliAccountPublicState,
  CliAccountSandboxConfig,
  CliProviderAccountSettings,
  CliProviderAccountsPublicState,
  ExternalCliPluginId,
} from "@chat-sop/provider-plugins";
import {
  buildSandboxedLoginCommand,
  normalizeCliIsolationMode,
  normalizeCliSandboxConfig,
  type CliAccountSandboxLaunchSpec,
} from "./cli-sandbox.js";
import { TEDCUB_ISOLATED_GEMINI_MD } from "./turn-continuation.js";

/**
 * Multi-account isolation + anti-ban scheduling for local external CLIs.
 *
 * Redlines: never read/copy/replay OAuth tokens or credential files. We only point the
 * *official* CLI at an isolated config directory (native env vars / flags) and let it log in itself.
 */

export const HOST_DEFAULT_ACCOUNT_ID = "host-default";

export interface CliAccountLaunchContext {
  accountId: string;
  /** Extra env vars for the official CLI (empty for host-default). */
  env: Record<string, string>;
  /** `--gemini-dir` override for `agy` isolated accounts. */
  geminiDir?: string;
  /** Optional sticky per-account proxy URL (isolated non-host accounts only; never logged/exported). */
  proxyUrl?: string;
  /** Optional OS-user / container / WSL2 sandbox specification (isolated accounts only). */
  sandbox?: CliAccountSandboxLaunchSpec;
}

const ALLOWED_PROXY_PROTOCOLS = new Set(["http:", "https:", "socks4:", "socks4a:", "socks5:", "socks5h:"]);

/** Validate and normalize an optional per-account proxy URL (rejects control chars / non-proxy schemes). */
export function normalizeCliAccountProxyUrl(
  raw: unknown,
): { ok: true; value?: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, error: "代理地址必须是字符串" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  if (/[\r\n\0\s]/.test(trimmed)) {
    return { ok: false, error: "代理地址不能包含空白或控制字符" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "代理地址格式无效（示例：http://127.0.0.1:7890 或 socks5://user:pass@ip:port）" };
  }
  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) {
    return { ok: false, error: "仅支持 http://、https://、socks4://、socks5:// 协议代理" };
  }
  const cleanPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
  const authPrefix =
    parsed.username || parsed.password
      ? `${parsed.username}:${parsed.password}@`
      : "";
  return {
    ok: true,
    value: `${parsed.protocol}//${authPrefix}${parsed.host}${cleanPath}`,
  };
}

/** Mask embedded username/password in a proxy URL before sending to UI or logs. */
export function maskCliAccountProxyUrl(raw: string | undefined): string | undefined {
  const norm = normalizeCliAccountProxyUrl(raw);
  if (!norm.ok || !norm.value) return undefined;
  const parsed = new URL(norm.value);
  const cleanPath = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
  const auth = parsed.username || parsed.password ? "***@" : "";
  return `${parsed.protocol}//${auth}${parsed.host}${cleanPath}`;
}

/** Strip credentialed proxy URLs for unencrypted settings backup exports. */
export function sanitizeCliProxyUrlForPublicExport(raw: string | undefined): string | undefined {
  const norm = normalizeCliAccountProxyUrl(raw);
  if (!norm.ok || !norm.value) return undefined;
  const parsed = new URL(norm.value);
  if (parsed.username || parsed.password) return undefined;
  return norm.value;
}

export type CliErrorKind = "blocked" | "auth_expired" | "rate_limited" | "other";

export interface CliErrorClassification {
  kind: CliErrorKind;
  retryAfterSec?: number;
}

const TOOL_OUTPUT_LINE_RE =
  /^\s*(?:stdout|stderr|tool[_\s-]?output|output)\s*:|\b(?:curl|wget|httpie|fetch\(|axios|requests\.)\b|\breturned\s+HTTP\s+\d{3}\b|\bexpected\s+\d{3}\b|https?:\/\/(?:localhost|127\.0\.0\.1)/i;

const BLOCKED_RE =
  /(?:your|this|the)?\s*account[\s_-]*(?:has been |is )?(?:suspended|banned|disabled|terminated)|(?:suspended|banned|terminated)[\s_-]*account|(?:account|organization)[\s_-]*(?:suspended|banned|disabled|terminated)|账号[^\n]{0,8}(?:封禁|封停|被禁用|已停用)/i;
const AUTH_RE =
  /(?:^|[\s:({"'])401(?:\s+unauthorized)?\b|(?:^|\b)(?:not logged in|login required|please (?:log ?in|sign ?in))|(?:oauth|access|refresh|session)?\s*token (?:has )?expired|invalid_grant|\bauthentication (?:failed|required)\b|未登录|登录(?:已)?(?:失效|过期)/i;
const RATE_RE =
  /(?:^|[\s:({"'])429\b|\b(?:api|provider|upstream|usage|account|model|request)?\s*rate[\s_-]?limit(?:ed|_exceeded)?\b|\busage limit\b|\bquota (?:exceeded|exhausted)\b|\bresource_exhausted\b|\btoo many requests\b|额度(?:已)?(?:用尽|耗尽)|限流/i;

export function classifyCliError(message: string | undefined | null): CliErrorClassification {
  const raw = String(message || "");
  if (!raw.trim()) return { kind: "other" };
  const text = raw
    .split(/\r?\n/)
    .filter((line) => !TOOL_OUTPUT_LINE_RE.test(line))
    .join("\n");
  if (!text.trim()) return { kind: "other" };
  if (BLOCKED_RE.test(text)) return { kind: "blocked" };
  if (RATE_RE.test(text)) {
    const m = /retry[\s-]?after[:=\s]+(\d{1,6})/i.exec(text);
    return { kind: "rate_limited", ...(m ? { retryAfterSec: Number(m[1]) } : {}) };
  }
  if (AUTH_RE.test(text)) return { kind: "auth_expired" };
  return { kind: "other" };
}

const BACKOFF_STEPS_SEC = [300, 900, 1800, 3600];
const DEFAULT_FAILOVER_HANDOFF_GAP_SEC = 20;
const ROLLING_HOUR_MS = 60 * 60 * 1000;
const ANTI_SNAPBACK_IDLE_GRACE_MS = 60_000;

/**
 * Sample a bounded log-normal (heavy-tailed, human-like bursty) duration in ms.
 * Avoids uniform `Uniform(a, b)` robotic timing signatures while staying strictly bounded.
 */
export function sampleLogNormalMs(
  medianMs: number,
  sigma: number,
  minMs: number,
  maxMs: number,
  random: () => number = Math.random,
): number {
  if (medianMs <= 0 || maxMs <= 0) return 0;
  const lo = Math.max(0, Math.min(minMs, maxMs));
  const hi = Math.max(lo, maxMs);
  const u1 = Math.max(1e-7, Math.min(1 - 1e-7, random()));
  const u2 = Math.max(1e-7, Math.min(1 - 1e-7, random()));
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const raw = medianMs * Math.exp(sigma * z);
  if (!Number.isFinite(raw)) return Math.round(Math.max(lo, Math.min(hi, medianMs)));
  return Math.round(Math.max(lo, Math.min(hi, raw)));
}

export function computeCooldownSec(
  consecutiveFailures: number,
  retryAfterSec?: number,
  random?: () => number,
): number {
  if (retryAfterSec && retryAfterSec > 0) return Math.min(retryAfterSec, 6 * 3600);
  const idx = Math.max(0, Math.min(BACKOFF_STEPS_SEC.length - 1, consecutiveFailures - 1));
  const baseSec = BACKOFF_STEPS_SEC[idx];
  if (!random) return baseSec;
  // Skewed heavy-tailed perturbation (~0.85x to 1.45x) so backoff does not tick on fixed 300s/900s boundaries.
  const sampledMs = sampleLogNormalMs(
    baseSec * 1000 * 1.05,
    0.22,
    Math.round(baseSec * 1000 * 0.85),
    Math.round(baseSec * 1000 * 1.45),
    random,
  );
  return Math.min(6 * 3600, Math.max(1, Math.round(sampledMs / 1000)));
}

export function getCliAccountsRoot(): string {
  return process.env.TEDCUB_CLI_ACCOUNTS_DIR?.trim() || path.join(os.homedir(), ".tedcub", "cli-accounts");
}

const PROVIDER_DIR: Record<ExternalCliPluginId, string> = {
  "gemini-cli": "gemini-cli",
  "claude-cli": "claude-cli",
  "codebuddy-cli": "codebuddy-cli",
  "codex-cli": "codex-cli",
  "opencode-cli": "opencode-cli",
  "deepseek-harness": "deepseek-harness",
};

export function isSafeAccountId(id: string): boolean {
  return /^[a-zA-Z0-9._-]{1,64}$/.test(id) && id !== "." && id !== "..";
}

export function getCliAccountProfileDir(provider: ExternalCliPluginId, accountId: string, root = getCliAccountsRoot()): string {
  if (!isSafeAccountId(accountId)) throw new Error(`Invalid CLI account id: ${accountId}`);
  return path.join(root, PROVIDER_DIR[provider], accountId);
}

/**
 * Host env vars that must be scrubbed when spawning a non-host isolated CLI account,
 * preventing ambient API keys or user config dirs from leaking into isolated accounts.
 */
const ISOLATED_SCRUB_ENV_KEYS = new Set([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "DEEPSEEK_API_KEY",
  "CODEBUDDY_API_KEY",
  "OPENROUTER_API_KEY",
  "CLAUDE_CONFIG_DIR",
  "CODEBUDDY_CONFIG_DIR",
  "CODEX_HOME",
  "DSH_HOME",
  "GEMINI_CLI_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
]);

/** Build spawn env for an external CLI account. Host-default inherits baseEnv unchanged; isolated accounts scrub host credentials/config dirs first. */
export function buildCliAccountSpawnEnv(
  baseEnv: NodeJS.ProcessEnv,
  account?: CliAccountLaunchContext,
): NodeJS.ProcessEnv {
  if (!account || account.accountId === HOST_DEFAULT_ACCOUNT_ID) {
    return { ...baseEnv, ...(account?.env || {}) };
  }
  const scrubbed: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (!ISOLATED_SCRUB_ENV_KEYS.has(k.toUpperCase())) {
      scrubbed[k] = v;
    }
  }
  return { ...scrubbed, ...account.env };
}

/** Pure computation of the isolation env/flags for an account (no filesystem side effects). */
export function computeCliAccountIsolation(
  provider: ExternalCliPluginId,
  accountId: string,
  root = getCliAccountsRoot(),
  proxyUrl?: string,
  isolation?: { isolationMode?: CliAccountIsolationMode; sandboxConfig?: CliAccountSandboxConfig },
): CliAccountLaunchContext {
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) return { accountId, env: {} };
  const dir = getCliAccountProfileDir(provider, accountId, root);
  const xdg = (name: string) => path.join(dir, "xdg", name);
  const normProxy = normalizeCliAccountProxyUrl(proxyUrl);
  const cleanProxy = normProxy.ok ? normProxy.value : undefined;
  const proxyEnv: Record<string, string> = cleanProxy
    ? {
        HTTP_PROXY: cleanProxy,
        HTTPS_PROXY: cleanProxy,
        ALL_PROXY: cleanProxy,
        http_proxy: cleanProxy,
        https_proxy: cleanProxy,
        all_proxy: cleanProxy,
      }
    : {};
  const mode = normalizeCliIsolationMode(isolation?.isolationMode);
  const normSb = normalizeCliSandboxConfig(mode, isolation?.sandboxConfig);
  const sandbox: CliAccountSandboxLaunchSpec | undefined =
    mode !== "dir"
      ? {
          isolationMode: mode,
          sandboxConfig: (normSb.ok ? normSb.value : undefined) || {},
          ...(mode === "container" ? { sandboxHomeDir: path.join(dir, "sandbox-home") } : {}),
        }
      : undefined;
  const ctxWithExtras = (ctx: CliAccountLaunchContext): CliAccountLaunchContext => ({
    ...ctx,
    env: { ...ctx.env, ...proxyEnv },
    ...(cleanProxy ? { proxyUrl: cleanProxy } : {}),
    ...(sandbox ? { sandbox } : {}),
  });
  switch (provider) {
    case "gemini-cli":
      return ctxWithExtras({ accountId, env: {}, geminiDir: path.join(dir, "gemini-dir") });
    case "claude-cli":
      return ctxWithExtras({ accountId, env: { CLAUDE_CONFIG_DIR: path.join(dir, "claude-config") } });
    case "codebuddy-cli":
      return ctxWithExtras({ accountId, env: { CODEBUDDY_CONFIG_DIR: path.join(dir, "codebuddy-config") } });
    case "codex-cli":
      return ctxWithExtras({ accountId, env: { CODEX_HOME: path.join(dir, "codex-home") } });
    case "opencode-cli":
      return ctxWithExtras({
        accountId,
        env: {
          XDG_CONFIG_HOME: xdg("config"),
          XDG_DATA_HOME: xdg("data"),
          XDG_STATE_HOME: xdg("state"),
          XDG_CACHE_HOME: xdg("cache"),
        },
      });
    case "deepseek-harness":
      return ctxWithExtras({
        accountId,
        env: {
          DSH_HOME: path.join(dir, "dsh-home"),
          XDG_CONFIG_HOME: xdg("config"),
          XDG_DATA_HOME: xdg("data"),
          XDG_STATE_HOME: xdg("state"),
          XDG_CACHE_HOME: xdg("cache"),
        },
      });
  }
}

const PROXY_ENV_KEYS = new Set([
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
]);

function mkdir700(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* best effort on Windows */
  }
}

/** Creates the isolated directories (0o700). Never symlinks or copies host credential state. */
export function ensureCliAccountDirs(
  provider: ExternalCliPluginId,
  accountId: string,
  root = getCliAccountsRoot(),
  proxyUrl?: string,
  isolation?: { isolationMode?: CliAccountIsolationMode; sandboxConfig?: CliAccountSandboxConfig },
): CliAccountLaunchContext {
  const ctx = computeCliAccountIsolation(provider, accountId, root, proxyUrl, isolation);
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) return ctx;
  mkdir700(getCliAccountProfileDir(provider, accountId, root));
  for (const [k, v] of Object.entries(ctx.env)) {
    if (!PROXY_ENV_KEYS.has(k) && v) mkdir700(v);
  }
  if (ctx.sandbox?.sandboxHomeDir) {
    mkdir700(ctx.sandbox.sandboxHomeDir);
    if (provider === "gemini-cli" && process.env.CHAT_SOP_AGY_INHERIT_GLOBAL_RULES !== "1") {
      try {
        const sbGeminiDir = path.join(ctx.sandbox.sandboxHomeDir, ".gemini");
        mkdir700(sbGeminiDir);
        const sbRules = path.join(sbGeminiDir, "GEMINI.md");
        if (!fs.existsSync(sbRules) || !fs.readFileSync(sbRules, "utf8").trim()) {
          fs.writeFileSync(sbRules, TEDCUB_ISOLATED_GEMINI_MD, { encoding: "utf8", mode: 0o600 });
        }
      } catch {
        /* ignore */
      }
    }
  }
  if (ctx.geminiDir) {
    mkdir700(ctx.geminiDir);
    const rules = path.join(ctx.geminiDir, "GEMINI.md");
    const shouldWriteRules =
      process.env.CHAT_SOP_AGY_INHERIT_GLOBAL_RULES !== "1" &&
      (!fs.existsSync(rules) || !fs.readFileSync(rules, "utf8").trim());
    if (shouldWriteRules) {
      try {
        fs.writeFileSync(rules, TEDCUB_ISOLATED_GEMINI_MD, { encoding: "utf8", mode: 0o600 });
      } catch {
        /* ignore */
      }
    }
  }
  return ctx;
}

/** Shell-ready login command with the isolation env prefix or sandbox wrapper (no secrets involved). */
export function buildCliAccountLoginCommand(
  provider: ExternalCliPluginId,
  accountId: string,
  root = getCliAccountsRoot(),
  isolation?: { isolationMode?: CliAccountIsolationMode; sandboxConfig?: CliAccountSandboxConfig; proxyUrl?: string },
): string {
  const base: Record<ExternalCliPluginId, string> = {
    "gemini-cli": "agy login",
    "claude-cli": "claude auth login",
    "codebuddy-cli": "codebuddy login",
    "codex-cli": "codex login",
    "opencode-cli": "opencode auth login",
    "deepseek-harness": "dsh login",
  };
  const safePublicProxy = sanitizeCliProxyUrlForPublicExport(isolation?.proxyUrl);
  const ctx = computeCliAccountIsolation(provider, accountId, root, safePublicProxy, isolation);
  let cmd = base[provider];
  // NOTE: `agy login` / `agy usage` read the OS keyring and reject `--gemini-dir`; only `agy acp` accepts it.
  if (ctx.geminiDir && provider !== "gemini-cli") cmd += ` --gemini-dir "${ctx.geminiDir}"`;
  const entries = Object.entries(ctx.env);
  let dirCmd = cmd;
  if (entries.length > 0) {
    dirCmd =
      process.platform === "win32"
        ? `${entries.map(([k, v]) => `$env:${k}='${v.replace(/'/g, "''")}'`).join("; ")}; ${cmd}`
        : `${entries.map(([k, v]) => `${k}='${v.replace(/'/g, "'\\''")}'`).join(" ")} ${cmd}`;
  }
  return buildSandboxedLoginCommand({
    provider,
    accountId,
    baseLoginCmd: dirCmd,
    sandbox: ctx.sandbox,
    proxyUrl: safePublicProxy,
    extraEnv: ctx.env,
  });
}

/**
 * Read-only login-state probe: only checks whether the account profile directory contains
 * any entries (existence only — file contents are never read).
 */
export function probeCliAccountProfile(
  provider: ExternalCliPluginId,
  accountId: string,
  root = getCliAccountsRoot(),
  isolation?: { isolationMode?: CliAccountIsolationMode; sandboxConfig?: CliAccountSandboxConfig },
): { authConfigured: boolean | null; authSummary: string } {
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) {
    return { authConfigured: null, authSummary: "使用宿主机默认登录态（由官方 CLI 自行维护）" };
  }
  const ctx = computeCliAccountIsolation(provider, accountId, root, undefined, isolation);
  if (ctx.sandbox?.isolationMode === "os-user") {
    return {
      authConfigured: null,
      authSummary: `OS 多用户隔离（用户 ${ctx.sandbox.sandboxConfig.osUser || ""} · 凭据存于目标系统用户空间）`,
    };
  }
  const dirs = [ctx.sandbox?.sandboxHomeDir, ctx.geminiDir, ...Object.entries(ctx.env).filter(([k]) => !PROXY_ENV_KEYS.has(k)).map(([, v]) => v)].filter(Boolean) as string[];
  let populated = false;
  for (const d of dirs) {
    try {
      const entries = fs.readdirSync(d).filter((n) => n !== "GEMINI.md");
      if (entries.length > 0) {
        populated = true;
        break;
      }
    } catch {
      /* missing dir */
    }
  }
  return populated
    ? { authConfigured: true, authSummary: "隔离目录已有登录/配置数据" }
    : { authConfigured: false, authSummary: "隔离目录为空，请使用登录命令完成官方 CLI 登录" };
}

interface AccountRuntime {
  status: CliAccountHealthStatus;
  activeRequests: number;
  cooldownStartedAt: number;
  cooldownUntil: number;
  consecutiveFailures: number;
  totalRequests: number;
  totalRateLimits: number;
  totalAuthFailures: number;
  lastUsedAt: number;
  lastStartAt: number;
  recentRequestTimestamps: number[];
  lastErrorMessage: string | null;
  waiters: Array<() => void>;
}

export interface PersistedCliAccountHealth {
  status: Exclude<CliAccountHealthStatus, "ready">;
  cooldownUntil: number;
  consecutiveFailures: number;
  lastErrorMessage: string | null;
}

export interface CliAccountLease {
  provider: ExternalCliPluginId;
  accountId: string;
  context: CliAccountLaunchContext;
  release(): void;
}

export function defaultCliProviderSettings(provider: ExternalCliPluginId): CliProviderAccountSettings {
  return {
    activeAccountId: HOST_DEFAULT_ACCOUNT_ID,
    routingPolicy: "sticky",
    maxConcurrentPerAccount: 1,
    minSwitchIntervalSec: 120,
    minRequestGapMs: 1500,
    failoverHandoffGapSec: DEFAULT_FAILOVER_HANDOFF_GAP_SEC,
    softHourlyLimitPerAccount: 0,
    accounts: [
      {
        id: HOST_DEFAULT_ACCOUNT_ID,
        provider,
        label: "宿主机默认账号",
        enabled: true,
        isDefaultHost: true,
        priority: 0,
        createdAt: new Date(0).toISOString(),
      },
    ],
  };
}

function withHostDefault(provider: ExternalCliPluginId, s: CliProviderAccountSettings): CliProviderAccountSettings {
  if (s.accounts.some((a) => a.id === HOST_DEFAULT_ACCOUNT_ID)) return s;
  return { ...s, accounts: [defaultCliProviderSettings(provider).accounts[0], ...s.accounts] };
}

export class CliAccountError extends Error {
  constructor(
    message: string,
    readonly code: "blocked" | "auth_expired" | "cooling" | "disabled" | "not_found" | "queue_timeout" | "aborted" | "busy" | "invalid_proxy" | "invalid_sandbox",
  ) {
    super(message);
    this.name = "CliAccountError";
  }
}

const MAX_QUEUE_WAIT_MS = 120_000;
const BLOCKED_AUTO_EXPIRE_MS = 24 * 60 * 60 * 1000;
const OTHER_CIRCUIT_BREAKER_THRESHOLD = 5;

export interface AccountResetOptions {
  idleOnly?: boolean;
}

export class CliAccountManager {
  private settings = new Map<ExternalCliPluginId, CliProviderAccountSettings>();
  private runtime = new Map<string, AccountRuntime>();
  private lastAutoSwitchAt = new Map<ExternalCliPluginId, number>();
  private pendingFailoverReservations = new Map<
    ExternalCliPluginId,
    { token: string; nextAccountId: string; reservedAt: number }
  >();
  private root: string;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private onAccountReset?: (provider: ExternalCliPluginId, accountId: string, opts?: AccountResetOptions) => void;

  constructor(opts?: {
    root?: string;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  }) {
    this.root = opts?.root || getCliAccountsRoot();
    this.now = opts?.now || Date.now;
    this.sleep = opts?.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts?.random || Math.random;
  }
  private random: () => number;

  private onHealthChange?: () => void;

  /** Called whenever persisted-worthy health (blocked / auth_expired / cooling) changes. */
  setHealthChangeHook(hook: () => void): void {
    this.onHealthChange = hook;
  }

  /** Non-secret health snapshot keyed by `provider::accountId` (only non-ready, unexpired states). */
  exportHealth(): Record<string, PersistedCliAccountHealth> {
    const out: Record<string, PersistedCliAccountHealth> = {};
    for (const [key, r] of this.runtime.entries()) {
      const [provider, accountId] = key.split("::") as [ExternalCliPluginId, string];
      const status = this.effectiveStatus(provider, accountId);
      if (status === "ready") continue;
      out[key] = {
        status,
        cooldownUntil: status === "cooling" || status === "blocked" ? r.cooldownUntil : 0,
        consecutiveFailures: r.consecutiveFailures,
        lastErrorMessage: r.lastErrorMessage,
      };
    }
    return out;
  }

  importHealth(raw: Record<string, PersistedCliAccountHealth> | undefined): void {
    for (const [key, h] of Object.entries(raw || {})) {
      const [provider, accountId] = key.split("::");
      if (!provider || !accountId || !isSafeAccountId(accountId)) continue;
      if (!(provider in PROVIDER_DIR)) continue;
      const r = this.rt(provider as ExternalCliPluginId, accountId);
      r.status = h.status;
      r.cooldownUntil = h.cooldownUntil || 0;
      r.consecutiveFailures = h.consecutiveFailures || 0;
      r.lastErrorMessage = h.lastErrorMessage ?? null;
    }
  }

  /** Hook used to dispose ACP daemons when an account is disabled/removed/re-logged. */
  setAccountResetHook(hook: (provider: ExternalCliPluginId, accountId: string, opts?: AccountResetOptions) => void): void {
    this.onAccountReset = hook;
  }

  configure(all: Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>> | undefined): void {
    this.settings.clear();
    for (const [k, v] of Object.entries(all || {})) {
      if (v) this.settings.set(k as ExternalCliPluginId, withHostDefault(k as ExternalCliPluginId, v));
    }
  }

  getSettings(provider: ExternalCliPluginId): CliProviderAccountSettings {
    return this.settings.get(provider) || defaultCliProviderSettings(provider);
  }

  exportSettings(): Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>> {
    return Object.fromEntries(this.settings.entries()) as Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>>;
  }

  /** Replace one provider's settings (callers persist via llm-config). */
  setSettings(provider: ExternalCliPluginId, next: CliProviderAccountSettings): void {
    this.settings.set(provider, withHostDefault(provider, next));
  }

  private rt(provider: ExternalCliPluginId, accountId: string): AccountRuntime {
    const key = `${provider}::${accountId}`;
    let r = this.runtime.get(key);
    if (!r) {
      r = {
        status: "ready",
        activeRequests: 0,
        cooldownStartedAt: 0,
        cooldownUntil: 0,
        consecutiveFailures: 0,
        totalRequests: 0,
        totalRateLimits: 0,
        totalAuthFailures: 0,
        lastUsedAt: 0,
        lastStartAt: 0,
        recentRequestTimestamps: [],
        lastErrorMessage: null,
        waiters: [],
      };
      this.runtime.set(key, r);
    }
    return r;
  }

  private countRollingHourlyRequests(r: AccountRuntime): number {
    const cutoff = this.now() - ROLLING_HOUR_MS;
    if (r.recentRequestTimestamps.length > 0 && r.recentRequestTimestamps[0] < cutoff) {
      r.recentRequestTimestamps = r.recentRequestTimestamps.filter((ts) => ts >= cutoff);
    }
    return r.recentRequestTimestamps.length;
  }

  private effectiveStatus(provider: ExternalCliPluginId, accountId: string): CliAccountHealthStatus {
    const r = this.rt(provider, accountId);
    if (r.status === "cooling" && r.cooldownUntil <= this.now()) {
      r.status = "ready";
      r.cooldownUntil = 0;
    } else if (r.status === "blocked" && r.cooldownUntil > 0 && r.cooldownUntil <= this.now()) {
      r.status = "ready";
      r.cooldownUntil = 0;
      r.consecutiveFailures = 0;
    }
    return r.status;
  }

  isUsable(provider: ExternalCliPluginId, accountId: string): boolean {
    const acct = this.getSettings(provider).accounts.find((a) => a.id === accountId);
    return Boolean(acct?.enabled) && this.effectiveStatus(provider, accountId) === "ready";
  }

  /** Resolve the target account: room binding (if valid) → active account (with optional primary rebalance). */
  resolveAccountId(provider: ExternalCliPluginId, roomBinding?: string): string {
    const s = this.getSettings(provider);
    if (roomBinding) {
      const a = s.accounts.find((x) => x.id === roomBinding);
      if (a?.enabled) return a.id;
    }
    this.maybeRebalanceToPrimary(provider);
    return this.getSettings(provider).activeAccountId;
  }

  /**
   * When auto-failover + rebalanceToPrimary are enabled and the primary account has recovered,
   * smoothly switch back after the anti-flap debounce window (`minSwitchIntervalSec`).
   */
  maybeRebalanceToPrimary(provider: ExternalCliPluginId): boolean {
    const s = this.getSettings(provider);
    if (s.routingPolicy !== "auto-failover" || !s.rebalanceToPrimary) return false;
    const primaryId = s.primaryAccountId;
    if (!primaryId || primaryId === s.activeAccountId) return false;
    if (!this.isUsable(provider, primaryId)) return false;
    const last = this.lastAutoSwitchAt.get(provider) || 0;
    if (last && this.now() - last < s.minSwitchIntervalSec * 1000) return false;
    // Anti-snapback: never rip control away from an active or recently-used backup session mid-burst.
    const activeRt = this.rt(provider, s.activeAccountId);
    if (activeRt.activeRequests > 0) return false;
    if (activeRt.lastUsedAt > 0 && this.now() - activeRt.lastUsedAt < ANTI_SNAPBACK_IDLE_GRACE_MS) {
      return false;
    }
    this.onAccountReset?.(provider, s.activeAccountId, { idleOnly: true });
    this.settings.set(provider, { ...s, activeAccountId: primaryId });
    this.lastAutoSwitchAt.set(provider, this.now());
    return true;
  }

  /** Throws a CliAccountError (fail-closed) if the account may not be scheduled. */
  assertSchedulable(provider: ExternalCliPluginId, accountId: string): void {
    const s = this.getSettings(provider);
    const acct = s.accounts.find((a) => a.id === accountId);
    if (!acct) throw new CliAccountError(`CLI 账号不存在：${accountId}`, "not_found");
    if (!acct.enabled) throw new CliAccountError(`CLI 账号「${acct.label}」已停用`, "disabled");
    const st = this.effectiveStatus(provider, accountId);
    if (st === "blocked") {
      throw new CliAccountError(
        `CLI 账号「${acct.label}」疑似触发官方风控，已隔离。请人工排查后在设置中手动解除，或切换其他账号。`,
        "blocked",
      );
    }
    if (st === "auth_expired") {
      throw new CliAccountError(`CLI 账号「${acct.label}」登录已失效，请在设置中重新登录。`, "auth_expired");
    }
    if (st === "cooling") {
      const sec = Math.ceil((this.rt(provider, accountId).cooldownUntil - this.now()) / 1000);
      throw new CliAccountError(`CLI 账号「${acct.label}」限流冷却中（约 ${sec}s）。`, "cooling");
    }
  }

  /**
   * Acquire a concurrency slot + pacing gate. Queues (never diverts to another account).
   */
  async acquire(provider: ExternalCliPluginId, accountId: string, signal?: AbortSignal): Promise<CliAccountLease> {
    this.assertSchedulable(provider, accountId);
    const s = this.getSettings(provider);
    const r = this.rt(provider, accountId);
    const deadline = this.now() + MAX_QUEUE_WAIT_MS;
    while (r.activeRequests >= s.maxConcurrentPerAccount) {
      if (signal?.aborted) throw new CliAccountError("已取消", "aborted");
      if (this.now() >= deadline) {
        throw new CliAccountError(
          "当前账号正在执行任务，为防并发风控已限流排队超时，请稍后重试或为房间绑定其他账号。",
          "queue_timeout",
        );
      }
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(t);
          const idx = r.waiters.indexOf(wake);
          if (idx >= 0) r.waiters.splice(idx, 1);
          signal?.removeEventListener("abort", wake);
          resolve();
        };
        const t = setTimeout(wake, 1000);
        r.waiters.push(wake);
        signal?.addEventListener("abort", wake, { once: true });
      });
    }
    // Reserve the concurrency slot while pacing, but defer totalRequests & permanent lastStartAt
    // mutation until pacing finishes without abort.
    r.activeRequests += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      r.activeRequests = Math.max(0, r.activeRequests - 1);
      r.lastUsedAt = this.now();
      const w = r.waiters.shift();
      if (w) w();
    };
    let prevLastStartAt: number | null = null;
    let reservedStartAt: number | null = null;
    try {
      if (signal?.aborted) throw new CliAccountError("已取消", "aborted");
      const jitter =
        s.minRequestGapMs > 0
          ? sampleLogNormalMs(280, 0.55, 80, 1400, this.random)
          : 0;
      const gap = s.minRequestGapMs > 0 ? s.minRequestGapMs + jitter : 0;
      const wait = r.lastStartAt + gap - this.now();
      if (wait > 0) {
        prevLastStartAt = r.lastStartAt;
        reservedStartAt = this.now() + wait;
        r.lastStartAt = reservedStartAt; // claim the next slot time across concurrent callers
        if (signal) {
          await new Promise<void>((resolve, reject) => {
            let done = false;
            const onAbort = () => {
              if (done) return;
              done = true;
              reject(new CliAccountError("已取消", "aborted"));
            };
            signal.addEventListener("abort", onAbort, { once: true });
            void this.sleep(wait).then(
              () => {
                signal.removeEventListener("abort", onAbort);
                if (!done) {
                  done = true;
                  resolve();
                }
              },
              (err) => {
                signal.removeEventListener("abort", onAbort);
                if (!done) {
                  done = true;
                  reject(err);
                }
              },
            );
          });
        } else {
          await this.sleep(wait);
        }
      } else {
        prevLastStartAt = r.lastStartAt;
        reservedStartAt = this.now();
        r.lastStartAt = reservedStartAt;
      }
      if (signal?.aborted) throw new CliAccountError("已取消", "aborted");
      r.totalRequests += 1;
      r.recentRequestTimestamps.push(this.now());
      this.countRollingHourlyRequests(r);
      const acct = s.accounts.find((a) => a.id === accountId);
      const context = ensureCliAccountDirs(provider, accountId, this.root, acct?.proxyUrl, {
        isolationMode: acct?.isolationMode,
        sandboxConfig: acct?.sandboxConfig,
      });
      return { provider, accountId, context, release };
    } catch (err) {
      if (prevLastStartAt !== null && reservedStartAt !== null && r.lastStartAt === reservedStartAt) {
        r.lastStartAt = prevLastStartAt;
      }
      release();
      throw err;
    }
  }

  /** Update health after a turn. `message` is the CLI error text (undefined on success). */
  reportOutcome(provider: ExternalCliPluginId, accountId: string, ok: boolean, message?: string): CliErrorClassification {
    const r = this.rt(provider, accountId);
    if (ok) {
      r.consecutiveFailures = 0;
      r.lastErrorMessage = null;
      if (r.status === "cooling") {
        r.status = "ready";
        r.cooldownUntil = 0;
      }
      return { kind: "other" };
    }
    const cls = classifyCliError(message);
    r.lastErrorMessage = (message || "").slice(0, 300) || null;
    if (cls.kind !== "other") queueMicrotask(() => this.onHealthChange?.());
    if (cls.kind === "blocked") {
      r.status = "blocked";
      r.cooldownStartedAt = this.now();
      r.cooldownUntil = this.now() + BLOCKED_AUTO_EXPIRE_MS;
    } else if (cls.kind === "auth_expired") {
      r.status = "auth_expired";
      r.totalAuthFailures += 1;
    } else if (cls.kind === "rate_limited") {
      r.consecutiveFailures += 1;
      r.totalRateLimits += 1;
      r.status = "cooling";
      const durMs = computeCooldownSec(r.consecutiveFailures, cls.retryAfterSec, this.random) * 1000;
      r.cooldownStartedAt = this.now();
      r.cooldownUntil = this.now() + durMs;
    } else {
      r.consecutiveFailures += 1;
      if (r.consecutiveFailures >= OTHER_CIRCUIT_BREAKER_THRESHOLD) {
        r.status = "cooling";
        const durMs = computeCooldownSec(r.consecutiveFailures - OTHER_CIRCUIT_BREAKER_THRESHOLD + 1, undefined, this.random) * 1000;
        r.cooldownStartedAt = this.now();
        r.cooldownUntil = this.now() + durMs;
        queueMicrotask(() => this.onHealthChange?.());
      }
    }
    return cls;
  }

  classifyOnly(message: string | undefined | null): CliErrorClassification {
    return classifyCliError(message);
  }

  /**
   * Pick a healthy backup for `auto-failover` (never in sticky mode). Returns null when
   * the policy forbids switching (hysteresis) or no healthy backup exists.
   * Prefers accounts under their soft hourly limit before falling back to priority order.
   */
  pickFailoverAccount(provider: ExternalCliPluginId, failedAccountId: string): string | null {
    const s = this.getSettings(provider);
    if (s.routingPolicy !== "auto-failover") return null;
    if (this.pendingFailoverReservations.has(provider)) return null;
    const last = this.lastAutoSwitchAt.get(provider) || 0;
    if (last && this.now() - last < s.minSwitchIntervalSec * 1000) return null;
    const softCap = s.softHourlyLimitPerAccount ?? 0;
    const candidates = s.accounts
      .filter((a) => a.id !== failedAccountId && a.enabled && this.isUsable(provider, a.id))
      .sort((a, b) => {
        if (softCap > 0) {
          const aOver = this.countRollingHourlyRequests(this.rt(provider, a.id)) >= softCap ? 1 : 0;
          const bOver = this.countRollingHourlyRequests(this.rt(provider, b.id)) >= softCap ? 1 : 0;
          if (aOver !== bOver) return aOver - bOver;
        }
        return a.priority - b.priority;
      });
    return candidates[0]?.id ?? null;
  }

  /**
   * Atomically reserve a provider-level failover handoff slot before sleeping for the human handoff gap.
   * Prevents concurrent rooms from passing debounce simultaneously and triggering a thundering herd.
   */
  reserveFailoverAccount(
    provider: ExternalCliPluginId,
    failedAccountId: string,
  ): { accountId: string; token: string } | null {
    const nextAccountId = this.pickFailoverAccount(provider, failedAccountId);
    if (!nextAccountId) return null;
    const token = `${provider}:${this.now()}:${Math.floor(this.random() * 1e9).toString(36)}`;
    this.pendingFailoverReservations.set(provider, {
      token,
      nextAccountId,
      reservedAt: this.now(),
    });
    return { accountId: nextAccountId, token };
  }

  /** Release an uncommitted failover reservation (e.g. when the handoff sleep is aborted). */
  cancelFailoverReservation(provider: ExternalCliPluginId, token: string): void {
    const cur = this.pendingFailoverReservations.get(provider);
    if (cur && cur.token === token) {
      this.pendingFailoverReservations.delete(provider);
    }
  }

  /**
   * Commit a reserved failover after the handoff sleep completes.
   * Re-verifies that the backup account is still enabled and usable before switching.
   */
  commitFailoverReservation(
    provider: ExternalCliPluginId,
    token: string,
    nextAccountId: string,
  ): boolean {
    const cur = this.pendingFailoverReservations.get(provider);
    if (cur && cur.token === token) {
      this.pendingFailoverReservations.delete(provider);
    }
    const s = this.getSettings(provider);
    const acct = s.accounts.find((a) => a.id === nextAccountId);
    if (!acct || !acct.enabled || !this.isUsable(provider, nextAccountId)) {
      return false;
    }
    this.markAutoSwitched(provider, nextAccountId);
    return true;
  }

  /**
   * Sample a human-grade heavy-tailed failover handoff delay (ms) to break anti-correlated
   * 0ms machine handoff waveforms between rate-limited account A and backup account B.
   */
  computeFailoverHandoffDelayMs(provider: ExternalCliPluginId): number {
    const s = this.getSettings(provider);
    const sec = s.failoverHandoffGapSec ?? DEFAULT_FAILOVER_HANDOFF_GAP_SEC;
    if (sec <= 0) return 0;
    const medianMs = sec * 1000;
    return sampleLogNormalMs(
      medianMs,
      0.45,
      Math.round(medianMs * 0.5),
      Math.min(180_000, Math.round(medianMs * 2.5)),
      this.random,
    );
  }

  /** Abort-safe human handoff pause before activating a backup account on failover. */
  async waitForFailoverHandoff(
    provider: ExternalCliPluginId,
    signal?: AbortSignal,
    overrideMs?: number,
  ): Promise<number> {
    const delayMs = typeof overrideMs === "number" ? Math.max(0, overrideMs) : this.computeFailoverHandoffDelayMs(provider);
    if (delayMs <= 0) return 0;
    if (signal?.aborted) throw new CliAccountError("已取消", "aborted");
    if (!signal) {
      await this.sleep(delayMs);
      return delayMs;
    }
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const onAbort = () => {
        if (done) return;
        done = true;
        reject(new CliAccountError("已取消", "aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void this.sleep(delayMs).then(
        () => {
          signal.removeEventListener("abort", onAbort);
          if (!done) {
            done = true;
            resolve();
          }
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          if (!done) {
            done = true;
            reject(err);
          }
        },
      );
    });
    return delayMs;
  }

  /** Record an automatic failover switch and stick activeAccountId to the backup to prevent snapback. */
  markAutoSwitched(provider: ExternalCliPluginId, nextAccountId?: string): void {
    this.lastAutoSwitchAt.set(provider, this.now());
    if (nextAccountId) {
      const s = this.getSettings(provider);
      if (s.accounts.some((a) => a.id === nextAccountId && a.enabled) && s.activeAccountId !== nextAccountId) {
        const primaryAccountId = s.primaryAccountId || s.activeAccountId;
        this.settings.set(provider, { ...s, primaryAccountId, activeAccountId: nextAccountId });
      }
    }
  }

  resetHealth(provider: ExternalCliPluginId, accountId: string): void {
    const r = this.rt(provider, accountId);
    r.status = "ready";
    r.cooldownUntil = 0;
    r.consecutiveFailures = 0;
    r.lastErrorMessage = null;
    this.onAccountReset?.(provider, accountId, { idleOnly: true });
    this.onHealthChange?.();
  }

  forget(provider: ExternalCliPluginId, accountId: string): void {
    this.runtime.delete(`${provider}::${accountId}`);
    this.onHealthChange?.();
  }

  getIsolationContext(provider: ExternalCliPluginId, accountId: string): CliAccountLaunchContext {
    const acct = this.getSettings(provider).accounts.find((a) => a.id === accountId);
    return computeCliAccountIsolation(provider, accountId, this.root, acct?.proxyUrl, {
      isolationMode: acct?.isolationMode,
      sandboxConfig: acct?.sandboxConfig,
    });
  }

  /** Export non-secret settings for plain unencrypted backups (strips credentialed proxy URLs). */
  exportPublicSettings(): Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>> {
    const out: Partial<Record<ExternalCliPluginId, CliProviderAccountSettings>> = {};
    for (const [provider, settings] of Object.entries(this.exportSettings())) {
      if (!settings) continue;
      out[provider as ExternalCliPluginId] = {
        ...settings,
        accounts: settings.accounts.map((a) => {
          const cleanProxy = sanitizeCliProxyUrlForPublicExport(a.proxyUrl);
          const { proxyUrl: _omit, ...rest } = a;
          return {
            ...rest,
            ...(cleanProxy ? { proxyUrl: cleanProxy } : {}),
          };
        }),
      };
    }
    return out;
  }

  getProfileDirDisplay(provider: ExternalCliPluginId, accountId: string): string {
    return accountId === HOST_DEFAULT_ACCOUNT_ID ? "宿主机默认目录" : getCliAccountProfileDir(provider, accountId, this.root);
  }

  publicAccountState(provider: ExternalCliPluginId, account: CliAccountConfig): CliAccountPublicState {
    const s = this.getSettings(provider);
    const r = this.rt(provider, account.id);
    const status = this.effectiveStatus(provider, account.id);
    const probe = probeCliAccountProfile(provider, account.id, this.root, {
      isolationMode: account.isolationMode,
      sandboxConfig: account.sandboxConfig,
    });
    const remaining = status === "cooling" ? Math.max(0, Math.ceil((r.cooldownUntil - this.now()) / 1000)) : 0;
    const totalMs = status === "cooling" && r.cooldownStartedAt > 0 ? Math.max(1000, r.cooldownUntil - r.cooldownStartedAt) : 0;
    const totalSec = totalMs > 0 ? Math.ceil(totalMs / 1000) : remaining;
    const progressPct =
      status === "cooling" && totalMs > 0
        ? Math.max(0, Math.min(100, Math.round(((r.cooldownUntil - this.now()) / totalMs) * 100)))
        : 0;
    const { proxyUrl, ...safeAccount } = account;
    const proxyDisplay = !account.isDefaultHost && account.id !== HOST_DEFAULT_ACCOUNT_ID ? maskCliAccountProxyUrl(proxyUrl) : undefined;
    return {
      ...safeAccount,
      isActive: s.activeAccountId === account.id,
      isPrimary: (s.primaryAccountId || s.activeAccountId) === account.id,
      profileDir: this.getProfileDirDisplay(provider, account.id),
      authConfigured: status === "auth_expired" ? false : probe.authConfigured,
      authSummary: probe.authSummary,
      ...(proxyDisplay ? { proxyConfigured: true, proxyDisplay } : {}),
      healthStatus: status,
      activeRequests: r.activeRequests,
      cooldownUntil: status === "cooling" ? new Date(r.cooldownUntil).toISOString() : null,
      cooldownRemainingSec: remaining,
      cooldownTotalSec: status === "cooling" ? totalSec : 0,
      cooldownProgressPct: progressPct,
      consecutiveFailures: r.consecutiveFailures,
      totalRequests: r.totalRequests,
      totalRateLimits: r.totalRateLimits,
      totalAuthFailures: r.totalAuthFailures,
      hourlyRequests: this.countRollingHourlyRequests(r),
      overSoftHourlyLimit:
        (s.softHourlyLimitPerAccount ?? 0) > 0 &&
        this.countRollingHourlyRequests(r) >= (s.softHourlyLimitPerAccount ?? 0),
      lastUsedAt: r.lastUsedAt ? new Date(r.lastUsedAt).toISOString() : null,
      lastErrorMessage: r.lastErrorMessage,
      loginCommand: buildCliAccountLoginCommand(provider, account.id, this.root, {
        isolationMode: account.isolationMode,
        sandboxConfig: account.sandboxConfig,
        proxyUrl: account.proxyUrl,
      }),
    };
  }

  publicState(provider: ExternalCliPluginId): CliProviderAccountsPublicState {
    const s = this.getSettings(provider);
    const last = this.lastAutoSwitchAt.get(provider);
    return {
      provider,
      activeAccountId: s.activeAccountId,
      primaryAccountId: s.primaryAccountId || s.activeAccountId,
      rebalanceToPrimary: Boolean(s.rebalanceToPrimary),
      routingPolicy: s.routingPolicy,
      maxConcurrentPerAccount: s.maxConcurrentPerAccount,
      minSwitchIntervalSec: s.minSwitchIntervalSec,
      minRequestGapMs: s.minRequestGapMs,
      failoverHandoffGapSec: s.failoverHandoffGapSec ?? DEFAULT_FAILOVER_HANDOFF_GAP_SEC,
      softHourlyLimitPerAccount: s.softHourlyLimitPerAccount ?? 0,
      lastAutoSwitchAt: last ? new Date(last).toISOString() : null,
      accounts: [...s.accounts]
        .sort((a, b) => a.priority - b.priority)
        .map((a) => this.publicAccountState(provider, a)),
    };
  }

  /** Create a new isolated account config + directories. Does not persist. */
  addAccount(
    provider: ExternalCliPluginId,
    input: {
      label?: string;
      enabled?: boolean;
      priority?: number;
      proxyUrl?: string;
      isolationMode?: CliAccountIsolationMode;
      sandboxConfig?: CliAccountSandboxConfig;
    },
  ): CliAccountConfig {
    const s = this.getSettings(provider);
    const normProxy = normalizeCliAccountProxyUrl(input.proxyUrl);
    if (!normProxy.ok) throw new CliAccountError(normProxy.error, "invalid_proxy");
    const mode = normalizeCliIsolationMode(input.isolationMode);
    const normSb = normalizeCliSandboxConfig(mode, input.sandboxConfig);
    if (!normSb.ok) throw new CliAccountError(normSb.error, "invalid_sandbox");
    const id = `acct_${Date.now().toString(16)}${Math.floor(this.random() * 0xffff).toString(16).padStart(4, "0")}`;
    const account: CliAccountConfig = {
      id,
      provider,
      label: (input.label || "").trim().slice(0, 64) || `账号 ${s.accounts.length}`,
      enabled: input.enabled !== false,
      ...(normProxy.value ? { proxyUrl: normProxy.value } : {}),
      ...(mode !== "dir" ? { isolationMode: mode } : {}),
      ...(mode !== "dir" && normSb.value ? { sandboxConfig: normSb.value } : {}),
      priority:
        typeof input.priority === "number" && Number.isFinite(input.priority)
          ? Math.max(0, Math.min(9999, Math.floor(input.priority)))
          : s.accounts.length,
      createdAt: new Date(this.now()).toISOString(),
    };
    ensureCliAccountDirs(provider, id, this.root, normProxy.value, {
      isolationMode: account.isolationMode,
      sandboxConfig: account.sandboxConfig,
    });
    this.settings.set(provider, { ...s, accounts: [...s.accounts, account] });
    return account;
  }

  /** Remove an isolated account (host-default is protected). Optionally wipes the local profile dir. */
  removeAccount(provider: ExternalCliPluginId, accountId: string, wipeProfile = false): boolean {
    const s = this.getSettings(provider);
    const acct = s.accounts.find((a) => a.id === accountId);
    if (!acct || acct.isDefaultHost || accountId === HOST_DEFAULT_ACCOUNT_ID) return false;
    const accounts = s.accounts.filter((a) => a.id !== accountId);
    const activeAccountId =
      s.activeAccountId === accountId
        ? accounts.find((a) => a.enabled)?.id || HOST_DEFAULT_ACCOUNT_ID
        : s.activeAccountId;
    this.settings.set(provider, { ...s, accounts, activeAccountId });
    this.forget(provider, accountId);
    this.onAccountReset?.(provider, accountId);
    if (wipeProfile) {
      try {
        const dir = getCliAccountProfileDir(provider, accountId, this.root);
        const rel = path.relative(this.root, dir);
        if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      } catch {
        /* ignore */
      }
    }
    return true;
  }

  updateAccount(
    provider: ExternalCliPluginId,
    accountId: string,
    patch: {
      label?: string;
      enabled?: boolean;
      priority?: number;
      proxyUrl?: string | null;
      isolationMode?: CliAccountIsolationMode;
      sandboxConfig?: CliAccountSandboxConfig | null;
    },
  ): CliAccountConfig | null {
    const s = this.getSettings(provider);
    const idx = s.accounts.findIndex((a) => a.id === accountId);
    if (idx < 0) return null;
    const cur = s.accounts[idx];
    const isHost = Boolean(cur.isDefaultHost || accountId === HOST_DEFAULT_ACCOUNT_ID);
    let nextProxy = cur.proxyUrl;
    let proxyChanged = false;
    if (patch.proxyUrl !== undefined) {
      if (isHost) {
        if (patch.proxyUrl !== null && String(patch.proxyUrl).trim() !== "") {
          throw new CliAccountError("宿主机默认账号沿用系统/宿主网络环境，不支持单独绑定代理", "invalid_proxy");
        }
        nextProxy = undefined;
      } else if (patch.proxyUrl === null || String(patch.proxyUrl).trim() === "") {
        proxyChanged = Boolean(cur.proxyUrl);
        nextProxy = undefined;
      } else {
        const norm = normalizeCliAccountProxyUrl(patch.proxyUrl);
        if (!norm.ok) throw new CliAccountError(norm.error, "invalid_proxy");
        proxyChanged = norm.value !== cur.proxyUrl;
        nextProxy = norm.value;
      }
    }

    let nextMode: CliAccountIsolationMode | undefined = cur.isolationMode;
    let nextSandbox: CliAccountSandboxConfig | undefined = cur.sandboxConfig;
    let sandboxChanged = false;
    if (patch.isolationMode !== undefined || patch.sandboxConfig !== undefined) {
      const requestedMode = normalizeCliIsolationMode(patch.isolationMode ?? cur.isolationMode);
      if (isHost) {
        if (requestedMode !== "dir") {
          throw new CliAccountError("宿主机默认账号不能修改为 OS 用户或容器隔离", "invalid_sandbox");
        }
        nextMode = undefined;
        nextSandbox = undefined;
      } else {
        const rawSb = patch.sandboxConfig === null ? undefined : (patch.sandboxConfig ?? cur.sandboxConfig);
        const normSb = normalizeCliSandboxConfig(requestedMode, rawSb);
        if (!normSb.ok) throw new CliAccountError(normSb.error, "invalid_sandbox");
        const prevSig = `${cur.isolationMode || "dir"}:${JSON.stringify(cur.sandboxConfig || {})}`;
        const nextSig = `${requestedMode}:${JSON.stringify(normSb.value || {})}`;
        sandboxChanged = prevSig !== nextSig;
        nextMode = requestedMode !== "dir" ? requestedMode : undefined;
        nextSandbox = requestedMode !== "dir" ? normSb.value : undefined;
      }
    }

    const { proxyUrl: _oldProxy, isolationMode: _oldMode, sandboxConfig: _oldSb, ...restCur } = cur;
    const next: CliAccountConfig = {
      ...restCur,
      ...(typeof patch.label === "string" && patch.label.trim() ? { label: patch.label.trim().slice(0, 64) } : {}),
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(typeof patch.priority === "number" && Number.isFinite(patch.priority)
        ? { priority: Math.max(0, Math.min(9999, Math.floor(patch.priority))) }
        : {}),
      ...(nextProxy ? { proxyUrl: nextProxy } : {}),
      ...(nextMode ? { isolationMode: nextMode } : {}),
      ...(nextSandbox ? { sandboxConfig: nextSandbox } : {}),
    };
    const accounts = [...s.accounts];
    accounts[idx] = next;
    let activeAccountId = s.activeAccountId;
    if (activeAccountId === accountId && !next.enabled) {
      activeAccountId = accounts.find((a) => a.enabled && a.id !== accountId)?.id || activeAccountId;
    }
    this.settings.set(provider, { ...s, accounts, activeAccountId });
    if (!next.enabled) {
      this.onAccountReset?.(provider, accountId);
    } else if (proxyChanged || sandboxChanged) {
      ensureCliAccountDirs(provider, accountId, this.root, nextProxy, {
        isolationMode: nextMode,
        sandboxConfig: nextSandbox,
      });
      this.onAccountReset?.(provider, accountId, { idleOnly: true });
    }
    return next;
  }

  activateAccount(provider: ExternalCliPluginId, accountId: string): void {
    this.assertSchedulable(provider, accountId);
    const s = this.getSettings(provider);
    if (s.activeAccountId !== accountId) {
      this.onAccountReset?.(provider, s.activeAccountId, { idleOnly: true });
    }
    this.settings.set(provider, { ...s, activeAccountId: accountId, primaryAccountId: accountId });
  }

  updatePolicy(
    provider: ExternalCliPluginId,
    patch: Partial<
      Pick<
        CliProviderAccountSettings,
        | "routingPolicy"
        | "maxConcurrentPerAccount"
        | "minSwitchIntervalSec"
        | "minRequestGapMs"
        | "failoverHandoffGapSec"
        | "softHourlyLimitPerAccount"
        | "rebalanceToPrimary"
        | "primaryAccountId"
      >
    >,
  ): CliProviderAccountSettings {
    const s = this.getSettings(provider);
    const clamp = (v: unknown, lo: number, hi: number, d: number) =>
      typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d;
    const validPrimary =
      typeof patch.primaryAccountId === "string" && s.accounts.some((a) => a.id === patch.primaryAccountId && a.enabled)
        ? patch.primaryAccountId
        : s.primaryAccountId;
    const next: CliProviderAccountSettings = {
      ...s,
      routingPolicy: patch.routingPolicy === "auto-failover" ? "auto-failover" : patch.routingPolicy === "sticky" ? "sticky" : s.routingPolicy,
      rebalanceToPrimary: typeof patch.rebalanceToPrimary === "boolean" ? patch.rebalanceToPrimary : s.rebalanceToPrimary,
      primaryAccountId: validPrimary,
      maxConcurrentPerAccount: clamp(patch.maxConcurrentPerAccount, 1, 3, s.maxConcurrentPerAccount),
      minSwitchIntervalSec: clamp(patch.minSwitchIntervalSec, 30, 600, s.minSwitchIntervalSec),
      minRequestGapMs: clamp(patch.minRequestGapMs, 0, 10_000, s.minRequestGapMs),
      failoverHandoffGapSec: clamp(
        patch.failoverHandoffGapSec,
        0,
        180,
        s.failoverHandoffGapSec ?? DEFAULT_FAILOVER_HANDOFF_GAP_SEC,
      ),
      softHourlyLimitPerAccount: clamp(
        patch.softHourlyLimitPerAccount,
        0,
        500,
        s.softHourlyLimitPerAccount ?? 0,
      ),
    };
    this.settings.set(provider, next);
    return next;
  }
}

/** Process-wide singleton used by the engine and server routes. */
export const cliAccountManager = new CliAccountManager();

/**
 * Resolve room-bound or active CLI account, acquire a concurrency/pacing lease,
 * execute `runner` with `cliAccount`, report outcome (including thrown errors), and release.
 */
export async function runWithCliAccountLease<
  T extends {
    ok: boolean;
    aborted?: boolean;
    error?: string;
    sopGuardBlocked?: boolean;
    policyGuardBlocked?: boolean;
    resourceDeferred?: boolean;
    timedOut?: boolean;
    timeoutReason?: string;
  },
>(
  provider: ExternalCliPluginId,
  roomBinding: string | undefined,
  signal: AbortSignal | undefined,
  runner: (cliAccount: CliAccountLaunchContext) => Promise<T>,
): Promise<T> {
  let accountId: string;
  if (roomBinding) {
    const bound = cliAccountManager.getSettings(provider).accounts.find((a) => a.id === roomBinding);
    if (!bound) throw new CliAccountError(`CLI 账号不存在：${roomBinding}`, "not_found");
    if (!bound.enabled) throw new CliAccountError(`CLI 账号「${bound.label}」已停用`, "disabled");
    accountId = bound.id;
  } else {
    accountId = cliAccountManager.resolveAccountId(provider);
  }
  const lease = await cliAccountManager.acquire(provider, accountId, signal);
  try {
    const res = await runner(lease.context);
    const isLocalInterruption =
      Boolean(res.sopGuardBlocked) ||
      Boolean(res.policyGuardBlocked) ||
      Boolean(res.resourceDeferred) ||
      (Boolean(res.timedOut) && res.timeoutReason === "context_rollover");
    if (res.ok) {
      cliAccountManager.reportOutcome(provider, accountId, true);
    } else if (!res.aborted && !signal?.aborted && !isLocalInterruption) {
      cliAccountManager.reportOutcome(provider, accountId, false, res.error);
    }
    return res;
  } catch (err) {
    if (!signal?.aborted) {
      cliAccountManager.reportOutcome(
        provider,
        accountId,
        false,
        err instanceof Error ? err.message : String(err),
      );
    }
    throw err;
  } finally {
    lease.release();
  }
}
