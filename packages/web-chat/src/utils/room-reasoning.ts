export type ReasoningLevelValue = "off" | "low" | "medium" | "high";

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
