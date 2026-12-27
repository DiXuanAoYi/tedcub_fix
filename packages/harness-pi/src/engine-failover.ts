import type { ExternalCliPluginId } from "@chat-sop/provider-plugins";
import { CliAccountError, type CliAccountManager } from "./cli-account-manager.js";

export interface CliFailoverAttemptResult {
  ok: boolean;
  aborted?: boolean;
  error?: string;
}

export interface ExecuteCliFailoverParams<T extends CliFailoverAttemptResult> {
  accountManager: CliAccountManager;
  provider: ExternalCliPluginId;
  initialAccountId: string;
  turnSignal: AbortSignal;
  isZhUi: boolean;
  canFailover: () => boolean;
  onStatus?: (text: string) => void;
  onAccountSwitched: (nextAccountId: string) => void;
  buildFailoverPrompt: () => string;
  buildAbortedResult: (message: string) => T;
  attempt: (accountId: string, sessionIdOverride: string | undefined, promptStr: string) => Promise<T>;
  initialSessionIdOverride: string | undefined;
  initialPrompt: string;
}

/**
 * Cohesive multi-account failover state machine extracted from engine.ts (SE-2).
 * Handles atomic reservation (anti-thundering-herd), heavy-tailed human handoff pause,
 * abort cleanup, and post-sleep backup usability re-verification.
 */
export async function executeWithCliAccountFailover<T extends CliFailoverAttemptResult>(
  params: ExecuteCliFailoverParams<T>,
): Promise<{ result: T; failoverUsed: boolean; finalAccountId: string }> {
  const {
    accountManager,
    provider,
    initialAccountId,
    turnSignal,
    isZhUi,
    canFailover,
    onStatus,
    onAccountSwitched,
    buildFailoverPrompt,
    buildAbortedResult,
    attempt,
    initialSessionIdOverride,
    initialPrompt,
  } = params;

  let res = await attempt(initialAccountId, initialSessionIdOverride, initialPrompt);
  if (res.ok || res.aborted || turnSignal.aborted || !canFailover()) {
    return { result: res, failoverUsed: false, finalAccountId: initialAccountId };
  }

  const cls = accountManager.classifyOnly(res.error);
  if (cls.kind !== "rate_limited" && cls.kind !== "auth_expired" && cls.kind !== "blocked") {
    return { result: res, failoverUsed: false, finalAccountId: initialAccountId };
  }

  const reservation = accountManager.reserveFailoverAccount(provider, initialAccountId);
  if (!reservation) {
    return { result: res, failoverUsed: false, finalAccountId: initialAccountId };
  }

  const next = reservation.accountId;
  let committed = false;
  try {
    const nextLabel =
      accountManager.getSettings(provider).accounts.find((a) => a.id === next)?.label || next;
    const handoffMs = accountManager.computeFailoverHandoffDelayMs(provider);
    if (handoffMs > 0) {
      const handoffSec = Math.max(1, Math.round(handoffMs / 1000));
      onStatus?.(
        isZhUi
          ? `主账号受限，将在 ${handoffSec}s 后以人类级换手节奏切换至备用账号「${nextLabel}」（防关联波形）`
          : `Primary account limited; pausing ${handoffSec}s before switching to backup "${nextLabel}"`,
      );
      try {
        await accountManager.waitForFailoverHandoff(provider, turnSignal, handoffMs);
      } catch (err) {
        if (err instanceof CliAccountError && err.code === "aborted") {
          return {
            result: buildAbortedResult(err.message),
            failoverUsed: true,
            finalAccountId: initialAccountId,
          };
        }
        throw err;
      }
    }

    committed = accountManager.commitFailoverReservation(provider, reservation.token, next);
    if (!committed) {
      onStatus?.(
        isZhUi
          ? `备用账号「${nextLabel}」在换手等待期间已变为不可用，已取消本次自动切换`
          : `Backup account "${nextLabel}" became unusable during handoff pause; cancelled auto-failover`,
      );
      return { result: res, failoverUsed: true, finalAccountId: initialAccountId };
    }

    onAccountSwitched(next);
    onStatus?.(
      isZhUi
        ? `主账号受限，已安全切换至备用账号「${nextLabel}」并新开干净会话`
        : `Primary account limited; safely switched to backup "${nextLabel}" with a fresh session`,
    );
    const failoverPrompt = buildFailoverPrompt();
    res = await attempt(next, undefined, failoverPrompt);
    return { result: res, failoverUsed: true, finalAccountId: next };
  } finally {
    if (!committed) {
      accountManager.cancelFailoverReservation(provider, reservation.token);
    }
  }
}
