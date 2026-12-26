import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgyAccountLiveUsage, AgyQuotaGroup } from "@chat-sop/provider-plugins";
import {
  CliAccountError,
  CliAccountManager,
  HOST_DEFAULT_ACCOUNT_ID,
  buildCliAccountSpawnEnv,
  classifyCliError,
  cliAccountManager,
} from "./cli-account-manager.js";
import { cleanupContainerBestEffort, wrapCliCommandWithSandbox } from "./cli-sandbox.js";
import { findAgyCliBinary } from "./gemini-cli.js";
import { resolvePlatformSpawn } from "./process-guard.js";

export const AGY_LIVE_PROBE_COOLDOWN_MS = 60_000;

export interface AgyLiveVerifyResult {
  liveChecked: boolean;
  cached: boolean;
  cooldownRemainingSec: number;
  unsupportedReason?: string;
  usage?: AgyAccountLiveUsage;
}

export function parseSignedInEmail(output: string): string | undefined {
  const m = String(output || "").match(/signed in as\s+([^\s()]+@[^\s()]+)/i);
  return m?.[1]?.trim() || undefined;
}

export function parseAgyUsageJson(rawStdout: string): AgyQuotaGroup[] {
  const trimmed = String(rawStdout || "").trim();
  if (!trimmed) return [];
  const start = trimmed.indexOf("{");
  const jsonText = start >= 0 ? trimmed.slice(start) : trimmed;
  let parsed: {
    command?: {
      data?: {
        groups?: Array<{
          name?: string;
          description?: string;
          buckets?: Array<{
            id?: string;
            name?: string;
            window?: string;
            remaining_fraction?: number;
            reset_time?: string;
            description?: string;
          }>;
        }>;
      };
    };
  };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const groups = parsed?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups
    .map((g) => ({
      name: String(g.name || "").trim(),
      ...(g.description ? { description: String(g.description) } : {}),
      buckets: Array.isArray(g.buckets)
        ? g.buckets.map((b) => ({
            id: String(b.id || ""),
            name: String(b.name || ""),
            window: String(b.window || ""),
            remainingFraction:
              typeof b.remaining_fraction === "number" && Number.isFinite(b.remaining_fraction)
                ? Math.max(0, Math.min(1, b.remaining_fraction))
                : 0,
            ...(b.reset_time ? { resetTime: String(b.reset_time) } : {}),
            ...(b.description ? { description: String(b.description) } : {}),
          }))
        : [],
    }))
    .filter((g) => g.name && g.buckets.length > 0);
}

export type AgyCliExecFn = (
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  commandOverride?: string,
  cwd?: string,
) => Promise<{ stdout: string; stderr: string; exitCode: number; errorMessage?: string }>;

function defaultExecAgy(
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  commandOverride?: string,
  cwd?: string,
): Promise<{ stdout: string; stderr: string; exitCode: number; errorMessage?: string }> {
  const bin = commandOverride || findAgyCliBinary();
  const launch = resolvePlatformSpawn(bin, args);
  return new Promise((resolve) => {
    execFile(
      launch.command,
      launch.args,
      {
        ...(cwd ? { cwd } : {}),
        timeout: timeoutMs,
        shell: launch.shell,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
        windowsHide: true,
        env,
      },
      (err, stdout, stderr) => {
        const code = typeof (err as { code?: unknown } | null)?.code === "number"
          ? ((err as { code: number }).code)
          : err
            ? 1
            : 0;
        resolve({
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          exitCode: code,
          ...(err ? { errorMessage: err.message } : {}),
        });
      },
    );
  });
}

interface CachedEntry {
  checkedAtMs: number;
  usage: AgyAccountLiveUsage;
}

/**
 * Strictly manual, single-account, anti-ban-guarded verifier for `agy login --status` & `agy usage --json`.
 * Never auto-runs, never background-polls, never fans out in parallel, and enforces >= 60s cooldown cache.
 */
export class AgyLiveProbeController {
  private cache = new Map<string, CachedEntry>();
  private inFlight = new Map<string, Promise<AgyLiveVerifyResult>>();
  private accountManager: CliAccountManager;
  private execCommand: AgyCliExecFn;
  private now: () => number;

  constructor(opts?: {
    accountManager?: CliAccountManager;
    execCommand?: AgyCliExecFn;
    now?: () => number;
  }) {
    this.accountManager = opts?.accountManager ?? cliAccountManager;
    this.execCommand = opts?.execCommand ?? defaultExecAgy;
    this.now = opts?.now ?? (() => Date.now());
  }

  getCached(accountId: string): AgyAccountLiveUsage | undefined {
    return this.cache.get(accountId)?.usage;
  }

  getCooldownRemainingSec(accountId: string): number {
    const entry = this.cache.get(accountId);
    if (!entry) return 0;
    const rem = AGY_LIVE_PROBE_COOLDOWN_MS - (this.now() - entry.checkedAtMs);
    return rem > 0 ? Math.ceil(rem / 1000) : 0;
  }

  clear(accountId?: string): void {
    if (accountId) this.cache.delete(accountId);
    else this.cache.clear();
  }

  async verify(accountId: string): Promise<AgyLiveVerifyResult> {
    const account = this.accountManager
      .publicState("gemini-cli")
      .accounts.find((a) => a.id === accountId);
    if (!account) {
      throw new CliAccountError(`CLI 账号不存在：${accountId}`, "not_found");
    }
    if (!account.enabled) {
      throw new CliAccountError(`CLI 账号「${account.label}」已停用，禁止实网核验`, "disabled");
    }
    if (account.healthStatus === "blocked") {
      throw new CliAccountError(
        `CLI 账号「${account.label}」处于风控隔离状态，为防止加重风控已禁止主动查询官方接口`,
        "blocked",
      );
    }
    if (account.healthStatus === "cooling") {
      throw new CliAccountError(
        `CLI 账号「${account.label}」限流冷却中（剩余 ${account.cooldownRemainingSec}s），冷却期间禁止主动查询配额`,
        "cooling",
      );
    }
    if (account.activeRequests > 0) {
      throw new CliAccountError(
        `CLI 账号「${account.label}」当前有 ${account.activeRequests} 个进行中的任务，为防并发风控请等待结束后再查询`,
        "busy",
      );
    }

    // Honest keyring guardrail: `agy login --status` / `agy usage --json` reject `--gemini-dir`
    // and read the OS Credential Manager / Keychain directly — unless the account is running inside
    // an OS-user / container / WSL2 sandbox with its own kernel user/home/keyring boundary.
    const isoPreview = this.accountManager.getIsolationContext("gemini-cli", accountId);
    const hasIsolatedSandbox = Boolean(isoPreview.sandbox && isoPreview.sandbox.isolationMode !== "dir");
    if (accountId !== HOST_DEFAULT_ACCOUNT_ID && !hasIsolatedSandbox) {
      return {
        liveChecked: false,
        cached: false,
        cooldownRemainingSec: 0,
        unsupportedReason:
          "`agy` 官方 CLI 将 Google OAuth 凭证保存在系统钥匙串/凭据管理器中（`login --status` 与 `usage --json` 不支持 `--gemini-dir` 参数），仅在「宿主机默认账号」或已开启「OS 用户 / 容器 / WSL2 隔离」的账号下可独立发起实网核验。",
      };
    }

    const cooldownSec = this.getCooldownRemainingSec(accountId);
    const prev = this.cache.get(accountId);
    if (cooldownSec > 0 && prev) {
      return {
        liveChecked: false,
        cached: true,
        cooldownRemainingSec: cooldownSec,
        usage: { ...prev.usage, cached: true },
      };
    }

    const pending = this.inFlight.get(accountId);
    if (pending) return pending;

    const run = this.executeSequentialLiveCheck(accountId).finally(() => {
      this.inFlight.delete(accountId);
    });
    this.inFlight.set(accountId, run);
    return run;
  }

  private resolveProbeWorkspaceCwd(iso: ReturnType<CliAccountManager["getIsolationContext"]>): string {
    if (
      iso.sandbox?.isolationMode === "container" &&
      iso.sandbox.sandboxConfig.containerRuntime !== "wsl"
    ) {
      const probeDir = iso.sandbox.sandboxHomeDir
        ? path.join(iso.sandbox.sandboxHomeDir, "probe-workspace")
        : path.join(os.tmpdir(), "tedcub-agy-probe-ws");
      try {
        fs.mkdirSync(probeDir, { recursive: true, mode: 0o700 });
        return probeDir;
      } catch {
        return os.tmpdir();
      }
    }
    return os.homedir();
  }

  private async runStep(
    accountId: string,
    iso: ReturnType<CliAccountManager["getIsolationContext"]>,
    subArgs: string[],
    baseEnv: NodeJS.ProcessEnv,
    timeoutMs: number,
  ) {
    const wrapped = wrapCliCommandWithSandbox({
      provider: "gemini-cli",
      accountId,
      binary: "agy",
      args: subArgs,
      extraEnv: { ...iso.env, NO_COLOR: "1" },
      baseEnv,
      workspaceCwd: this.resolveProbeWorkspaceCwd(iso),
      sandbox: iso.sandbox,
    });
    try {
      return await this.execCommand(
        wrapped.args,
        wrapped.env,
        timeoutMs,
        wrapped.wrapped ? wrapped.command : undefined,
        wrapped.hostCwd,
      );
    } finally {
      cleanupContainerBestEffort(wrapped.cleanupCommand);
    }
  }

  private async executeSequentialLiveCheck(accountId: string): Promise<AgyLiveVerifyResult> {
    const iso = this.accountManager.getIsolationContext("gemini-cli", accountId);
    const env: NodeJS.ProcessEnv = { ...buildCliAccountSpawnEnv(process.env, iso), NO_COLOR: "1" };
    const checkedAt = new Date(this.now()).toISOString();

    let email: string | undefined;
    let signedIn = false;
    let error: string | undefined;

    // Step 1: sequential `agy login --status` (never parallel)
    const statusRes = await this.runStep(accountId, iso, ["login", "--status"], env, 15_000);
    const statusCombined = `${statusRes.stdout}\n${statusRes.stderr}\n${statusRes.errorMessage || ""}`.trim();
    email = parseSignedInEmail(statusCombined);
    signedIn = statusRes.exitCode === 0 || /\bsigned in\b/i.test(statusCombined);

    const statusRisk = classifyCliError(statusCombined);
    if (statusRisk.kind === "rate_limited" || statusRisk.kind === "blocked") {
      this.accountManager.reportOutcome("gemini-cli", accountId, false, statusCombined);
      const usage: AgyAccountLiveUsage = {
        email,
        signedIn,
        checkedAt,
        groups: [],
        error: statusCombined.slice(0, 220),
      };
      this.cache.set(accountId, { checkedAtMs: this.now(), usage });
      return {
        liveChecked: true,
        cached: false,
        cooldownRemainingSec: Math.ceil(AGY_LIVE_PROBE_COOLDOWN_MS / 1000),
        usage,
      };
    }

    if (/not signed in/i.test(statusCombined)) {
      signedIn = false;
      error = "Not signed in";
    } else if (!signedIn && statusCombined) {
      error = statusCombined.slice(0, 220);
    }

    // Step 2: only fetch `agy usage --json` if signed in (or status ambiguous without explicit not-signed-in)
    let groups: AgyQuotaGroup[] = [];
    if (signedIn) {
      const usageRes = await this.runStep(accountId, iso, ["usage", "--json"], env, 20_000);
      const usageCombined = `${usageRes.stdout}\n${usageRes.stderr}\n${usageRes.errorMessage || ""}`.trim();
      const usageRisk = classifyCliError(usageCombined);
      if (usageRisk.kind === "rate_limited" || usageRisk.kind === "blocked") {
        this.accountManager.reportOutcome("gemini-cli", accountId, false, usageCombined);
        error = usageCombined.slice(0, 220);
      } else {
        groups = parseAgyUsageJson(usageRes.stdout);
        if (groups.length > 0) signedIn = true;
        else if (usageRes.exitCode !== 0 && !error) {
          error = (usageRes.stderr || usageRes.errorMessage || "").trim().slice(0, 220) || undefined;
        }
      }
    }

    const usage: AgyAccountLiveUsage = {
      ...(email ? { email } : {}),
      signedIn,
      checkedAt,
      groups,
      ...(error ? { error } : {}),
    };
    this.cache.set(accountId, { checkedAtMs: this.now(), usage });
    return {
      liveChecked: true,
      cached: false,
      cooldownRemainingSec: Math.ceil(AGY_LIVE_PROBE_COOLDOWN_MS / 1000),
      usage,
    };
  }
}

export const agyLiveProbe = new AgyLiveProbeController();
