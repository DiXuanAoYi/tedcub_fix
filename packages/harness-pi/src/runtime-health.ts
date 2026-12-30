import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ProviderPluginId } from "@chat-sop/provider-plugins";
import type { ChannelErrorCode } from "./channel-health.js";

const execFileAsync = promisify(execFile);

export type CoreHealthAlertKind =
  | "security_session_stale"
  | "provider_auth_required"
  | "provider_tls_broken";

export interface CoreHealthAlertDiagnostics {
  runningLoginSessionId?: string | null;
  observedLoginSessionId?: string | null;
  shellPidAlive?: boolean;
  keychainProbeOk?: boolean;
  keychainProbeError?: string;
}

export interface CoreHealthAlert {
  id: string;
  kind: CoreHealthAlertKind;
  severity: "warning" | "error";
  provider?: ProviderPluginId;
  model?: string;
  title: string;
  detail: string;
  actionHint: string;
  canRestartCore: boolean;
  autoRestartScheduled: boolean;
  detectedAtMs: number;
  updatedAtMs: number;
  occurrences: number;
  dismissed: boolean;
  diagnostics?: CoreHealthAlertDiagnostics;
}

export interface CoreHealthMonitorOptions {
  platform?: NodeJS.Platform;
  runtimeLoginSessionId?: string | null;
  runtimeShellPid?: number | null;
  shellSupervised?: boolean;
  /** Cooldown between automatic idle core restarts to prevent restart loops. Default: 5 min. */
  autoRestartCooldownMs?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => number;
  /** Injectable process liveness probe for deterministic tests. */
  isPidAlive?: (pid: number) => boolean;
  /** Injectable lightweight macOS Keychain connectivity probe (never reads any secret value). */
  probeKeychainHealth?: () => Promise<{ ok: boolean; error?: string }>;
  /** Triggered when a stale security session qualifies for automatic idle restart. */
  onRequestAutoRestart?: (reason: string) => Promise<boolean> | boolean;
}

export interface ChannelFailureReportInput {
  provider: ProviderPluginId;
  model: string;
  code: ChannelErrorCode;
  detail: string;
}

export interface ShellSessionReportInput {
  observedLoginSessionId?: string | null;
  observedShellPid?: number | null;
  source?: string;
}

export interface ShellSessionReportResult {
  mismatch: boolean;
  orphanedShell: boolean;
  alert: CoreHealthAlert | null;
  autoRestartScheduled: boolean;
}

const KEYCHAIN_FAILURE_DETAIL_RE =
  /missing keychain unlock entry|osstatus\s*-?26276|errsecinternalcomponent|keychain.*not available|securityd|failed to verify certificate.*osstatus/i;

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

/**
 * Lightweight, zero-secret macOS Keychain connectivity check.
 * Only verifies whether `security default-keychain` can communicate with `securityd`
 * inside the current process's audit/Mach session; never reads or prints any password.
 */
export async function defaultProbeMacKeychainHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const { stdout } = await execFileAsync("security", ["default-keychain"], {
      timeout: 3_000,
    });
    if (String(stdout || "").trim().length > 0) {
      return { ok: true };
    }
    return { ok: false, error: "empty default-keychain output" };
  } catch (err: any) {
    const msg = String(err?.stderr || err?.message || err || "keychain probe failed")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    return { ok: false, error: msg };
  }
}

function providerDisplayLabel(provider?: ProviderPluginId): string {
  switch (provider) {
    case "gemini-cli":
      return "Antigravity (agy)";
    case "claude-cli":
      return "Claude Code CLI";
    case "codex-cli":
      return "Codex CLI";
    case "opencode-cli":
      return "OpenCode CLI";
    case "zengate":
      return "ZenGate";
    case "ninerouter":
      return "9Router";
    case "ollama":
      return "Ollama";
    case "openai-compatible":
      return "OpenAI 兼容接口";
    default:
      return provider || "模型渠道";
  }
}

export function isLikelySecuritySessionDetail(detail?: string | null): boolean {
  if (!detail) return false;
  return KEYCHAIN_FAILURE_DETAIL_RE.test(detail);
}

/**
 * Layer 2C stateful runtime health monitor.
 * Tracks stale OS security sessions (e.g. macOS securityd/trustd restart leaving an older
 * core process unable to reach Keychain or verify TLS certs) and channel auth/TLS outages,
 * coordinates bounded automatic idle self-recovery, and broadcasts alerts to the UI.
 */
export class CoreHealthMonitor {
  private readonly platform: NodeJS.Platform;
  private readonly runtimeLoginSessionId: string | null;
  private readonly runtimeShellPid: number | null;
  private readonly shellSupervised: boolean;
  private readonly autoRestartCooldownMs: number;
  private readonly now: () => number;
  private readonly isPidAlive: (pid: number) => boolean;
  private readonly probeKeychainHealth: () => Promise<{ ok: boolean; error?: string }>;
  private readonly onRequestAutoRestart?: (reason: string) => Promise<boolean> | boolean;

  private currentAlert: CoreHealthAlert | null = null;
  private lastAutoRestartAttemptAtMs = 0;
  private observedLoginSessionId: string | null = null;
  private listeners = new Set<(alert: CoreHealthAlert | null) => void>();

  constructor(opts: CoreHealthMonitorOptions = {}) {
    this.platform = opts.platform ?? process.platform;
    this.runtimeLoginSessionId = opts.runtimeLoginSessionId?.trim() || null;
    this.runtimeShellPid =
      typeof opts.runtimeShellPid === "number" && Number.isInteger(opts.runtimeShellPid) && opts.runtimeShellPid > 1
        ? opts.runtimeShellPid
        : null;
    this.shellSupervised = Boolean(opts.shellSupervised);
    this.autoRestartCooldownMs = opts.autoRestartCooldownMs ?? 5 * 60_000;
    this.now = opts.now ?? (() => Date.now());
    this.isPidAlive = opts.isPidAlive ?? defaultIsPidAlive;
    this.probeKeychainHealth = opts.probeKeychainHealth ?? defaultProbeMacKeychainHealth;
    this.onRequestAutoRestart = opts.onRequestAutoRestart;
  }

  getAlert(): CoreHealthAlert | null {
    return this.currentAlert ? { ...this.currentAlert } : null;
  }

  getVisibleAlert(): CoreHealthAlert | null {
    if (!this.currentAlert || this.currentAlert.dismissed) return null;
    return { ...this.currentAlert };
  }

  subscribe(listener: (alert: CoreHealthAlert | null) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getVisibleAlert();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber failures
      }
    }
  }

  dismiss(alertId?: string): boolean {
    if (!this.currentAlert) return false;
    if (alertId && this.currentAlert.id !== alertId) return false;
    if (this.currentAlert.dismissed) return true;
    this.currentAlert = {
      ...this.currentAlert,
      dismissed: true,
      updatedAtMs: this.now(),
    };
    this.emit();
    return true;
  }

  clear(): void {
    if (!this.currentAlert) return;
    this.currentAlert = null;
    this.emit();
  }

  private async maybeScheduleAutoRestart(reason: string): Promise<boolean> {
    if (!this.shellSupervised || !this.onRequestAutoRestart) return false;
    const t = this.now();
    if (
      this.lastAutoRestartAttemptAtMs > 0 &&
      t - this.lastAutoRestartAttemptAtMs < this.autoRestartCooldownMs
    ) {
      return Boolean(this.currentAlert?.autoRestartScheduled);
    }
    this.lastAutoRestartAttemptAtMs = t;
    try {
      const scheduled = await this.onRequestAutoRestart(reason);
      return Boolean(scheduled);
    } catch {
      return false;
    }
  }

  private upsertAlert(next: Omit<CoreHealthAlert, "id" | "detectedAtMs" | "updatedAtMs" | "occurrences" | "dismissed">): CoreHealthAlert {
    const t = this.now();
    const prev = this.currentAlert;
    const sameCategory =
      prev &&
      prev.kind === next.kind &&
      (next.kind === "security_session_stale" || prev.provider === next.provider);

    const updated: CoreHealthAlert = {
      ...next,
      id: sameCategory ? prev.id : `alert_${next.kind}_${t}`,
      detectedAtMs: sameCategory ? prev.detectedAtMs : t,
      updatedAtMs: t,
      occurrences: sameCategory ? prev.occurrences + 1 : 1,
      dismissed: false,
    };
    this.currentAlert = updated;
    this.emit();
    return { ...updated };
  }

  /**
   * Called by the native desktop shell (on boot when busy, system wake, or window focus)
   * to report the active OS login/security session ID and shell PID.
   */
  async reportShellSession(input: ShellSessionReportInput): Promise<ShellSessionReportResult> {
    const observed = input.observedLoginSessionId?.trim() || null;
    if (observed) {
      this.observedLoginSessionId = observed;
    }
    const mismatch = Boolean(
      observed &&
        this.runtimeLoginSessionId &&
        observed !== this.runtimeLoginSessionId,
    );
    const shellPidAlive = this.runtimeShellPid ? this.isPidAlive(this.runtimeShellPid) : true;
    const orphanedShell = Boolean(
      this.runtimeShellPid &&
        !shellPidAlive &&
        input.observedShellPid &&
        input.observedShellPid !== this.runtimeShellPid,
    );

    if (!mismatch && !orphanedShell) {
      return {
        mismatch: false,
        orphanedShell: false,
        alert: this.getVisibleAlert(),
        autoRestartScheduled: Boolean(this.currentAlert?.autoRestartScheduled),
      };
    }

    const reason = mismatch
      ? `login_session_mismatch(${this.runtimeLoginSessionId} != ${observed})`
      : `orphaned_shell_pid(${this.runtimeShellPid})`;
    const autoRestartScheduled = await this.maybeScheduleAutoRestart(reason);

    const alert = this.upsertAlert({
      kind: "security_session_stale",
      severity: "error",
      title: "系统安全会话已变更，本地核心需要重启以恢复模型认证",
      detail: mismatch
        ? "检测到系统安全/证书服务已切换会话，当前运行中的本地核心无法读取钥匙串登录态或校验 HTTPS 证书（可能导致 Antigravity / agy 报 Authentication required）。"
        : "检测到当前本地核心仍挂载在旧桌面壳会话中，可能无法正常读取最新系统钥匙串认证。",
      actionHint: autoRestartScheduled
        ? "已排期在全部对话空闲后自动平滑重启恢复；如需立刻恢复，可点击「立即重启核心恢复」。"
        : this.shellSupervised
          ? "点击「立即重启核心恢复」（约 3 秒）即可重新接入最新系统安全会话，无需重新登录账号。"
          : "当前核心以独立进程启动，请手动退出并重启本地核心服务以重新接入系统安全会话（无需重新登录账号）。",
      canRestartCore: this.shellSupervised,
      autoRestartScheduled,
      diagnostics: {
        runningLoginSessionId: this.runtimeLoginSessionId,
        observedLoginSessionId: observed,
        shellPidAlive,
      },
    });

    return {
      mismatch,
      orphanedShell,
      alert,
      autoRestartScheduled,
    };
  }

  /**
   * Called whenever a model channel fails with AUTH_REQUIRED / UNAUTHORIZED_401 / TLS_ERROR.
   * On macOS, probes whether the current core process itself lost its security/keychain session
   * so users get automatic self-recovery instead of cryptic auth errors.
   */
  async reportChannelAuthOrTlsFailure(
    input: ChannelFailureReportInput,
  ): Promise<CoreHealthAlert | null> {
    if (
      input.code !== "AUTH_REQUIRED" &&
      input.code !== "UNAUTHORIZED_401" &&
      input.code !== "TLS_ERROR"
    ) {
      return this.getVisibleAlert();
    }

    const sessionMismatch = Boolean(
      this.observedLoginSessionId &&
        this.runtimeLoginSessionId &&
        this.observedLoginSessionId !== this.runtimeLoginSessionId,
    );
    const shellPidAlive = this.runtimeShellPid ? this.isPidAlive(this.runtimeShellPid) : true;

    let keychainProbe: { ok: boolean; error?: string } | null = null;
    if (
      this.platform === "darwin" &&
      (input.provider === "gemini-cli" || input.code === "TLS_ERROR" || isLikelySecuritySessionDetail(input.detail))
    ) {
      keychainProbe = await this.probeKeychainHealth();
    }

    const isStaleSecuritySession =
      this.platform === "darwin" &&
      (sessionMismatch ||
        !shellPidAlive ||
        (keychainProbe !== null && !keychainProbe.ok) ||
        isLikelySecuritySessionDetail(input.detail));

    if (isStaleSecuritySession) {
      const reason = sessionMismatch
        ? `channel_${input.code}_session_mismatch`
        : !shellPidAlive
          ? `channel_${input.code}_orphaned_shell`
          : `channel_${input.code}_keychain_unreachable`;
      const autoRestartScheduled = await this.maybeScheduleAutoRestart(reason);
      return this.upsertAlert({
        kind: "security_session_stale",
        severity: "error",
        provider: input.provider,
        model: input.model,
        title: `${providerDisplayLabel(input.provider)} 无法读取系统钥匙串，建议重启本地核心`,
        detail:
          "当前本地核心进程与系统钥匙串/证书服务失联（通常发生在系统休眠、证书服务重启或旧后台进程残留后），重启核心即可恢复认证，账号本身通常无需重登。",
        actionHint: autoRestartScheduled
          ? "已自动排期在全部对话空闲后平滑重启核心；也可点击「立即重启核心恢复」立刻修复。"
          : this.shellSupervised
            ? "点击「立即重启核心恢复」或完全退出并重开 Tedcub 即可恢复。"
            : "当前核心以独立进程启动，请手动退出并重启本地核心服务即可恢复。",
        canRestartCore: this.shellSupervised,
        autoRestartScheduled,
        diagnostics: {
          runningLoginSessionId: this.runtimeLoginSessionId,
          observedLoginSessionId: this.observedLoginSessionId,
          shellPidAlive,
          ...(keychainProbe ? { keychainProbeOk: keychainProbe.ok, keychainProbeError: keychainProbe.error } : {}),
        },
      });
    }

    // Do not downgrade an active security_session_stale alert to a generic provider auth warning.
    if (this.currentAlert?.kind === "security_session_stale") {
      return this.getVisibleAlert();
    }

    if (input.code === "TLS_ERROR") {
      return this.upsertAlert({
        kind: "provider_tls_broken",
        severity: "error",
        provider: input.provider,
        model: input.model,
        title: `${providerDisplayLabel(input.provider)} HTTPS 证书校验失败`,
        detail: `${input.detail.slice(0, 180)}`,
        actionHint: "请检查系统代理/VPN 证书设置，或尝试重启 Tedcub 本地核心后重试。",
        canRestartCore: this.shellSupervised,
        autoRestartScheduled: false,
      });
    }

    const label = providerDisplayLabel(input.provider);
    return this.upsertAlert({
      kind: "provider_auth_required",
      severity: "warning",
      provider: input.provider,
      model: input.model,
      title: `${label} 认证已失效，当前模型暂时不可用`,
      detail:
        input.provider === "gemini-cli"
          ? "Antigravity (agy) 返回未登录或认证失效（Authentication required）。如确认终端已登录，重启本地核心通常也可恢复。"
          : `${label} 返回认证失败（${input.code}），请检查 API Key 或登录状态。`,
      actionHint:
        input.provider === "gemini-cli"
          ? "请前往「设置 → 模型与渠道」刷新或重新登录 Antigravity 账号，或点击「立即重启核心恢复」。"
          : "请前往「设置 → 模型与渠道」更新该渠道密钥/登录态，或临时切换其他可用模型。",
      canRestartCore: input.provider === "gemini-cli" && this.shellSupervised,
      autoRestartScheduled: false,
      diagnostics: {
        runningLoginSessionId: this.runtimeLoginSessionId,
        observedLoginSessionId: this.observedLoginSessionId,
        shellPidAlive,
        ...(keychainProbe ? { keychainProbeOk: keychainProbe.ok } : {}),
      },
    });
  }

  /**
   * Clears provider-scoped auth/TLS alerts when the user updates credentials/endpoints or disables that module,
   * while preserving host-level `security_session_stale` alerts until the core restarts or genuinely recovers.
   */
  clearProviderConfigAlert(provider?: ProviderPluginId): void {
    if (!this.currentAlert) return;
    if (this.currentAlert.kind === "security_session_stale") return;
    if (!provider || !this.currentAlert.provider || this.currentAlert.provider === provider) {
      this.clear();
    }
  }

  /**
   * Clears provider-scoped alerts once that provider succeeds again (e.g. after re-login or token refresh).
   */
  reportChannelRecovered(provider?: ProviderPluginId): void {
    if (!this.currentAlert) return;
    if (this.currentAlert.kind === "security_session_stale") {
      // Only clear stale session alert if the owning shell/session are healthy AND the keychain-backed provider worked.
      const sessionStillMismatched = Boolean(
        this.observedLoginSessionId &&
          this.runtimeLoginSessionId &&
          this.observedLoginSessionId !== this.runtimeLoginSessionId,
      );
      const shellStillDead = Boolean(
        this.runtimeShellPid && !this.isPidAlive(this.runtimeShellPid),
      );
      if (sessionStillMismatched || shellStillDead) return;
      if (this.currentAlert.provider) {
        if (provider && this.currentAlert.provider !== provider) return;
      } else if (provider && provider !== "gemini-cli") {
        // An offline/API turn (e.g. ollama/demo) does not prove macOS Keychain session health.
        return;
      }
      this.clear();
      return;
    }
    if (!provider || !this.currentAlert.provider || this.currentAlert.provider === provider) {
      this.clear();
    }
  }
}
