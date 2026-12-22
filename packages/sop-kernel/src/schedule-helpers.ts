import type { Persona, ScheduledTaskSelfCheckMeta, VirtualRoom } from "./types.js";

export function normalizeSelfCheckMeta(
  raw: ScheduledTaskSelfCheckMeta | undefined,
  fallbackNowIso: string,
): ScheduledTaskSelfCheckMeta | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const pid =
    typeof raw.pid === "number" && Number.isInteger(raw.pid) && raw.pid > 0
      ? raw.pid
      : undefined;
  const logPath =
    typeof raw.logPath === "string" && raw.logPath.trim()
      ? raw.logPath.trim().slice(0, 500)
      : undefined;
  const attempt =
    typeof raw.attempt === "number" && Number.isFinite(raw.attempt) && raw.attempt >= 1
      ? Math.min(48, Math.round(raw.attempt))
      : 1;
  const maxAttempts =
    typeof raw.maxAttempts === "number" && Number.isFinite(raw.maxAttempts) && raw.maxAttempts >= 1
      ? Math.min(48, Math.max(attempt, Math.round(raw.maxAttempts)))
      : 24;
  const estimatedSeconds =
    typeof raw.estimatedSeconds === "number" &&
    Number.isFinite(raw.estimatedSeconds) &&
    raw.estimatedSeconds > 0
      ? Math.round(raw.estimatedSeconds)
      : undefined;
  const jobStartedAt =
    typeof raw.jobStartedAt === "string" && Number.isFinite(Date.parse(raw.jobStartedAt))
      ? raw.jobStartedAt
      : fallbackNowIso;
  const waitForResource =
    raw.waitForResource === "heavy" || raw.waitForResource === "scan"
      ? raw.waitForResource
      : undefined;
  const recoveryKind =
    raw.recoveryKind === "resource_defer" ||
    raw.recoveryKind === "transient_network" ||
    raw.recoveryKind === "timeout_stall" ||
    raw.recoveryKind === "mid_task_drop" ||
    raw.recoveryKind === "unexpected_error"
      ? raw.recoveryKind
      : undefined;
  const goalContinuation = raw.goalContinuation === true ? true : undefined;
  const originObjective =
    typeof raw.originObjective === "string" && raw.originObjective.trim()
      ? raw.originObjective.trim().slice(0, 260)
      : undefined;
  const lastFailureReason =
    typeof raw.lastFailureReason === "string" && raw.lastFailureReason.trim()
      ? raw.lastFailureReason.trim().slice(0, 260)
      : undefined;
  return {
    ...(pid !== undefined ? { pid } : {}),
    ...(logPath !== undefined ? { logPath } : {}),
    attempt,
    maxAttempts,
    jobStartedAt,
    ...(estimatedSeconds !== undefined ? { estimatedSeconds } : {}),
    ...(waitForResource ? { waitForResource } : {}),
    ...(recoveryKind ? { recoveryKind } : {}),
    ...(goalContinuation ? { goalContinuation } : {}),
    ...(originObjective ? { originObjective } : {}),
    ...(lastFailureReason ? { lastFailureReason } : {}),
  };
}

export function resolveSchedulePersonaFromRoom(
  room: Pick<VirtualRoom, "name" | "personas" | "primaryPersonaId" | "activePersonaId"> & {
    kind?: VirtualRoom["kind"];
  },
  loadAllPersonas: () => Persona[],
  requestedPersonaId?: string,
  fallbackName?: string,
  fallbackAvatar?: string,
): { personaId?: string; personaName?: string; personaAvatar?: string } {
  const trimmedId = requestedPersonaId?.trim() || undefined;
  const inRoomMatch = trimmedId ? room.personas.find((p) => p.id === trimmedId) : undefined;
  // Never cross-bind a foreign persona onto a direct room (prevents pointer drift when another room schedules for it).
  const allPersonas =
    trimmedId && !inRoomMatch && room.kind !== "direct" ? loadAllPersonas() : [];
  const matched =
    inRoomMatch ||
    (trimmedId && room.kind !== "direct"
      ? allPersonas.find((p) => p.id === trimmedId)
      : undefined) ||
    room.personas.find((p) => p.id === room.primaryPersonaId) ||
    room.personas.find((p) => p.id === room.activePersonaId) ||
    room.personas[0];
  if (matched) {
    return {
      personaId: matched.id,
      personaName: matched.name,
      personaAvatar: matched.avatar,
    };
  }
  return {
    personaId: trimmedId,
    personaName: fallbackName?.trim() || room.name,
    personaAvatar: fallbackAvatar?.trim() || undefined,
  };
}
