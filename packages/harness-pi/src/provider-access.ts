import type { HarnessAuthPolicy } from "@chat-sop/harness-auth";
import type { SopKernel } from "@chat-sop/sop-kernel";
import { resolveEffectiveRoomAuth } from "./room-auth.js";

/**
 * Generic external CLIs can bridge local tool execution to their own upstream model/credentials.
 * They are therefore only allowed inside rooms whose effective auth preset is `full-auto`.
 * `gemini-cli` (Antigravity `agy` ACP) and `deepseek-harness` (DSH ACP) have their own
 * one-shot permission bridge into Tedcub's authorization gate and are intentionally not gated here.
 */
export const GENERIC_EXTERNAL_CLI_PROVIDER_IDS = [
  "claude-cli",
  "codebuddy-cli",
  "codex-cli",
  "opencode-cli",
] as const;

const GENERIC_EXTERNAL_CLI_PROVIDER_SET: ReadonlySet<string> = new Set(
  GENERIC_EXTERNAL_CLI_PROVIDER_IDS,
);

export interface ProviderRoomAccessDecision {
  allowed: boolean;
  reason?: string;
}

export class GenericCliRoomAccessError extends Error {
  readonly roomId: string;
  readonly providerId: string;

  constructor(roomId: string, providerId: string, reason: string) {
    super(reason);
    this.name = "GenericCliRoomAccessError";
    this.roomId = roomId;
    this.providerId = providerId;
  }
}

export function isGenericExternalCliProvider(providerId: string): boolean {
  return GENERIC_EXTERNAL_CLI_PROVIDER_SET.has(providerId);
}

export function canUseProviderInRoom(
  kernel: SopKernel,
  defaultPolicy: HarnessAuthPolicy,
  roomId: string,
  providerId: string,
): ProviderRoomAccessDecision {
  if (!isGenericExternalCliProvider(providerId)) return { allowed: true };
  const resolved = resolveEffectiveRoomAuth(kernel, defaultPolicy, roomId);
  if (resolved?.authState.preset === "full-auto") return { allowed: true };
  if (!resolved) {
    return {
      allowed: false,
      reason: `房间不存在或权限无法解析，已拒绝使用 ${providerId}（仅 full-auto 房间允许通用外部 CLI）。`,
    };
  }
  return {
    allowed: false,
    reason:
      `当前房间权限预设为 ${resolved.authState.preset}，不允许使用 ${providerId}：` +
      `claude-cli / codebuddy-cli / codex-cli / opencode-cli 可将本地工具调用桥接到外部模型，仅允许在 full-auto 房间中使用。` +
      `请改用其他模型，或由老板将该房间权限切换为 full-auto 后重试。`,
  };
}

/** Fail-closed assertion placed immediately before an actual generic external CLI launch. */
export function assertGenericCliLaunchAllowed(
  kernel: SopKernel,
  defaultPolicy: HarnessAuthPolicy,
  roomId: string,
  providerId: string,
): void {
  const decision = canUseProviderInRoom(kernel, defaultPolicy, roomId, providerId);
  if (!decision.allowed) {
    throw new GenericCliRoomAccessError(
      roomId,
      providerId,
      decision.reason || `当前房间不允许使用 ${providerId}。`,
    );
  }
}

/**
 * Single guarded launch helper for generic external CLIs (`claude-cli` / `codex-cli` / `opencode-cli`).
 * It re-checks room access at spawn time, so any caller that forgets a precheck fails closed instead
 * of silently executing a CLI in a readonly/workspace room.
 */
export async function launchGenericExternalCliInRoom<T>(
  kernel: SopKernel,
  defaultPolicy: HarnessAuthPolicy,
  roomId: string,
  providerId: string,
  launch: () => Promise<T>,
): Promise<T> {
  assertGenericCliLaunchAllowed(kernel, defaultPolicy, roomId, providerId);
  return await launch();
}
