import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CliAccountConfig,
  CliAccountHealthStatus,
  CliAccountPublicState,
  CliProviderAccountSettings,
  CliProviderAccountsPublicState,
  ExternalCliPluginId,
} from "@chat-sop/provider-plugins";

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

export function computeCooldownSec(consecutiveFailures: number, retryAfterSec?: number): number {
  if (retryAfterSec && retryAfterSec > 0) return Math.min(retryAfterSec, 6 * 3600);
  const idx = Math.max(0, Math.min(BACKOFF_STEPS_SEC.length - 1, consecutiveFailures - 1));
  return BACKOFF_STEPS_SEC[idx];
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
): CliAccountLaunchContext {
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) return { accountId, env: {} };
  const dir = getCliAccountProfileDir(provider, accountId, root);
  const xdg = (name: string) => path.join(dir, "xdg", name);
  switch (provider) {
    case "gemini-cli":
      return { accountId, env: {}, geminiDir: path.join(dir, "gemini-dir") };
    case "claude-cli":
      return { accountId, env: { CLAUDE_CONFIG_DIR: path.join(dir, "claude-config") } };
    case "codebuddy-cli":
      return { accountId, env: { CODEBUDDY_CONFIG_DIR: path.join(dir, "codebuddy-config") } };
    case "codex-cli":
      return { accountId, env: { CODEX_HOME: path.join(dir, "codex-home") } };
    case "opencode-cli":
      return {
        accountId,
        env: {
          XDG_CONFIG_HOME: xdg("config"),
          XDG_DATA_HOME: xdg("data"),
          XDG_STATE_HOME: xdg("state"),
          XDG_CACHE_HOME: xdg("cache"),
        },
      };
    case "deepseek-harness":
      return {
        accountId,
        env: {
          DSH_HOME: path.join(dir, "dsh-home"),
          XDG_CONFIG_HOME: xdg("config"),
          XDG_DATA_HOME: xdg("data"),
          XDG_STATE_HOME: xdg("state"),
          XDG_CACHE_HOME: xdg("cache"),
        },
      };
  }
}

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
): CliAccountLaunchContext {
  const ctx = computeCliAccountIsolation(provider, accountId, root);
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) return ctx;
  mkdir700(getCliAccountProfileDir(provider, accountId, root));
  for (const v of Object.values(ctx.env)) mkdir700(v);
  if (ctx.geminiDir) {
    mkdir700(ctx.geminiDir);
    const rules = path.join(ctx.geminiDir, "GEMINI.md");
    if (!fs.existsSync(rules)) {
      try {
        fs.writeFileSync(rules, "", { mode: 0o600 });
      } catch {
        /* ignore */
      }
    }
  }
  return ctx;
}

/** Shell-ready login command with the isolation env prefix (no secrets involved). */
export function buildCliAccountLoginCommand(provider: ExternalCliPluginId, accountId: string, root = getCliAccountsRoot()): string {
  const base: Record<ExternalCliPluginId, string> = {
    "gemini-cli": "agy login",
    "claude-cli": "claude auth login",
    "codebuddy-cli": "codebuddy login",
    "codex-cli": "codex login",
    "opencode-cli": "opencode auth login",
    "deepseek-harness": "dsh login",
  };
  const ctx = computeCliAccountIsolation(provider, accountId, root);
  let cmd = base[provider];
  if (ctx.geminiDir) cmd += ` --gemini-dir "${ctx.geminiDir}"`;
  const entries = Object.entries(ctx.env);
  if (entries.length === 0) return cmd;
  if (process.platform === "win32") {
    return `${entries.map(([k, v]) => `$env:${k}='${v.replace(/'/g, "''")}'`).join("; ")}; ${cmd}`;
  }
  return `${entries.map(([k, v]) => `${k}='${v.replace(/'/g, "'\\''")}'`).join(" ")} ${cmd}`;
}

/**
 * Read-only login-state probe: only checks whether the account profile directory contains
 * any entries (existence only — file contents are never read).
 */
export function probeCliAccountProfile(
  provider: ExternalCliPluginId,
  accountId: string,
  root = getCliAccountsRoot(),
): { authConfigured: boolean | null; authSummary: string } {
  if (accountId === HOST_DEFAULT_ACCOUNT_ID) {
    return { authConfigured: null, authSummary: "使用宿主机默认登录态（由官方 CLI 自行维护）" };
  }
  const ctx = computeCliAccountIsolation(provider, accountId, root);
  const dirs = [ctx.geminiDir, ...Object.values(ctx.env)].filter(Boolean) as string[];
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
    readonly code: "blocked" | "auth_expired" | "cooling" | "disabled" | "not_found" | "queue_timeout" | "aborted",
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
        lastErrorMessage: null,
        waiters: [],
      };
      this.runtime.set(key, r);
    }
    return r;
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
    // Reserve the slot immediately so concurrent callers see it while pacing.
    r.activeRequests += 1;
    r.totalRequests += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      r.activeRequests = Math.max(0, r.activeRequests - 1);
      r.lastUsedAt = this.now();
      const w = r.waiters.shift();
      if (w) w();
    };
    try {
      const jitter = Math.floor(this.random() * 400);
      const gap = s.minRequestGapMs > 0 ? s.minRequestGapMs + jitter : 0;
      const wait = r.lastStartAt + gap - this.now();
      if (wait > 0) {
        r.lastStartAt = this.now() + wait; // claim the next slot time
        await this.sleep(wait);
      } else {
        r.lastStartAt = this.now();
      }
      if (signal?.aborted) throw new CliAccountError("已取消", "aborted");
      const context = ensureCliAccountDirs(provider, accountId, this.root);
      return { provider, accountId, context, release };
    } catch (err) {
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
      const durMs = computeCooldownSec(r.consecutiveFailures, cls.retryAfterSec) * 1000;
      r.cooldownStartedAt = this.now();
      r.cooldownUntil = this.now() + durMs;
    } else {
      r.consecutiveFailures += 1;
      if (r.consecutiveFailures >= OTHER_CIRCUIT_BREAKER_THRESHOLD) {
        r.status = "cooling";
        const durMs = computeCooldownSec(r.consecutiveFailures - OTHER_CIRCUIT_BREAKER_THRESHOLD + 1) * 1000;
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
   */
  pickFailoverAccount(provider: ExternalCliPluginId, failedAccountId: string): string | null {
    const s = this.getSettings(provider);
    if (s.routingPolicy !== "auto-failover") return null;
    const last = this.lastAutoSwitchAt.get(provider) || 0;
    if (last && this.now() - last < s.minSwitchIntervalSec * 1000) return null;
    const candidates = s.accounts
      .filter((a) => a.id !== failedAccountId && a.enabled && this.isUsable(provider, a.id))
      .sort((a, b) => a.priority - b.priority);
    return candidates[0]?.id ?? null;
  }

  markAutoSwitched(provider: ExternalCliPluginId): void {
    this.lastAutoSwitchAt.set(provider, this.now());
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

  getProfileDirDisplay(provider: ExternalCliPluginId, accountId: string): string {
    return accountId === HOST_DEFAULT_ACCOUNT_ID ? "宿主机默认目录" : getCliAccountProfileDir(provider, accountId, this.root);
  }

  publicAccountState(provider: ExternalCliPluginId, account: CliAccountConfig): CliAccountPublicState {
    const s = this.getSettings(provider);
    const r = this.rt(provider, account.id);
    const status = this.effectiveStatus(provider, account.id);
    const probe = probeCliAccountProfile(provider, account.id, this.root);
    const remaining = status === "cooling" ? Math.max(0, Math.ceil((r.cooldownUntil - this.now()) / 1000)) : 0;
    const totalMs = status === "cooling" && r.cooldownStartedAt > 0 ? Math.max(1000, r.cooldownUntil - r.cooldownStartedAt) : 0;
    const totalSec = totalMs > 0 ? Math.ceil(totalMs / 1000) : remaining;
    const progressPct =
      status === "cooling" && totalMs > 0
        ? Math.max(0, Math.min(100, Math.round(((r.cooldownUntil - this.now()) / totalMs) * 100)))
        : 0;
    return {
      ...account,
      isActive: s.activeAccountId === account.id,
      isPrimary: (s.primaryAccountId || s.activeAccountId) === account.id,
      profileDir: this.getProfileDirDisplay(provider, account.id),
      authConfigured: status === "auth_expired" ? false : probe.authConfigured,
      authSummary: probe.authSummary,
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
      lastUsedAt: r.lastUsedAt ? new Date(r.lastUsedAt).toISOString() : null,
      lastErrorMessage: r.lastErrorMessage,
      loginCommand: buildCliAccountLoginCommand(provider, account.id, this.root),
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
      lastAutoSwitchAt: last ? new Date(last).toISOString() : null,
      accounts: [...s.accounts]
        .sort((a, b) => a.priority - b.priority)
        .map((a) => this.publicAccountState(provider, a)),
    };
  }

  /** Create a new isolated account config + directories. Does not persist. */
  addAccount(provider: ExternalCliPluginId, input: { label?: string; enabled?: boolean; priority?: number }): CliAccountConfig {
    const s = this.getSettings(provider);
    const id = `acct_${Date.now().toString(16)}${Math.floor(this.random() * 0xffff).toString(16).padStart(4, "0")}`;
    const account: CliAccountConfig = {
      id,
      provider,
      label: (input.label || "").trim().slice(0, 64) || `账号 ${s.accounts.length}`,
      enabled: input.enabled !== false,
      priority:
        typeof input.priority === "number" && Number.isFinite(input.priority)
          ? Math.max(0, Math.min(9999, Math.floor(input.priority)))
          : s.accounts.length,
      createdAt: new Date(this.now()).toISOString(),
    };
    ensureCliAccountDirs(provider, id, this.root);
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
    patch: { label?: string; enabled?: boolean; priority?: number },
  ): CliAccountConfig | null {
    const s = this.getSettings(provider);
    const idx = s.accounts.findIndex((a) => a.id === accountId);
    if (idx < 0) return null;
    const cur = s.accounts[idx];
    const next: CliAccountConfig = {
      ...cur,
      ...(typeof patch.label === "string" && patch.label.trim() ? { label: patch.label.trim().slice(0, 64) } : {}),
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(typeof patch.priority === "number" && Number.isFinite(patch.priority)
        ? { priority: Math.max(0, Math.min(9999, Math.floor(patch.priority))) }
        : {}),
    };
    const accounts = [...s.accounts];
    accounts[idx] = next;
    let activeAccountId = s.activeAccountId;
    if (activeAccountId === accountId && !next.enabled) {
      activeAccountId = accounts.find((a) => a.enabled && a.id !== accountId)?.id || activeAccountId;
    }
    this.settings.set(provider, { ...s, accounts, activeAccountId });
    if (!next.enabled) this.onAccountReset?.(provider, accountId);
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
        "routingPolicy" | "maxConcurrentPerAccount" | "minSwitchIntervalSec" | "minRequestGapMs" | "rebalanceToPrimary" | "primaryAccountId"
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
