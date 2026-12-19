import {
  resolveReasoningCapability,
  type ReasoningCapability,
  type ReasoningLevel,
} from "@chat-sop/provider-plugins";

export type ReasoningLevelValue = ReasoningLevel;
export { resolveReasoningCapability, type ReasoningCapability };

const roomOverrides = new Map<string, ReasoningLevelValue>();

export function getRoomReasoningOverride(roomId?: string | null): ReasoningLevelValue | undefined {
  if (!roomId) return undefined;
  return roomOverrides.get(roomId);
}

export function setRoomReasoningOverride(
  roomId: string | null | undefined,
  level: ReasoningLevelValue | undefined,
): void {
  if (!roomId) return;
  if (!level) {
    roomOverrides.delete(roomId);
  } else {
    roomOverrides.set(roomId, level);
  }
}

/** Clamps a desired reasoning level to the closest valid option supported by the active model. */
export function clampReasoningLevel(
  desired: ReasoningLevelValue | undefined,
  cap: ReasoningCapability,
): ReasoningLevelValue {
  if (!cap.supported || cap.levels.length === 0) return "off";
  if (desired && cap.levels.includes(desired)) return desired;
  if (desired === "xhigh" && cap.levels.includes("high")) return "high";
  if (desired === "off" && !cap.levels.includes("off")) return cap.levels[0];
  return cap.defaultLevel;
}
