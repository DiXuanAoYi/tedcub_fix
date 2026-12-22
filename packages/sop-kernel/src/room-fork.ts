import crypto from "node:crypto";
import type {
  ChatMessage,
  RoomForkOrigin,
  RoomGoalState,
  VirtualRoom,
} from "./types.js";

export type ForkBoundaryMode = "after" | "before";

export interface ForkMessageCloneOptions {
  /** Destination segment ID assigned to every cloned message. */
  targetSegmentId: string;
  /** Optional custom ID factory for deterministic tests. */
  makeId?: () => string;
}

function defaultMakeForkMessageId(): string {
  return `msg_${crypto.randomBytes(6).toString("hex")}`;
}

/**
 * Builds a concise, human-readable title for a forked room without accumulating repeated suffixes.
 */
export function buildForkRoomName(
  sourceName: string,
  customName?: string,
  label?: string,
): string {
  const explicit = String(customName || "").trim();
  if (explicit) return explicit.slice(0, 80);

  const base = String(sourceName || "对话")
    .trim()
    .replace(/\s*·\s*(分叉|Fork)(\s*#\d+)?$/i, "")
    .trim() || "对话";

  const cleanLabel = String(label || "").trim();
  if (cleanLabel) {
    return `${base} · ${cleanLabel}`.slice(0, 80);
  }
  return `${base} · 分叉`.slice(0, 80);
}

/**
 * Deep-clones messages up to the fork boundary with brand-new message IDs so the source room
 * remains 100% untouched and both rooms can diverge independently.
 */
export function cloneMessagesForFork(
  sourceMessages: ChatMessage[],
  options: ForkMessageCloneOptions,
): ChatMessage[] {
  const makeId = options.makeId || defaultMakeForkMessageId;
  const targetSegmentId = options.targetSegmentId || "seg_001";

  return sourceMessages.map((msg) => {
    const cloned: ChatMessage = {
      id: makeId(),
      segmentId: targetSegmentId,
      role: msg.role,
      content: msg.content,
      createdAt: msg.createdAt,
      estimatedTokens: msg.estimatedTokens || 0,
    };
    if (msg.personaId) cloned.personaId = msg.personaId;
    if (msg.personaName) cloned.personaName = msg.personaName;
    if (msg.personaAvatar) cloned.personaAvatar = msg.personaAvatar;
    if (msg.attachments && msg.attachments.length > 0) {
      cloned.attachments = structuredClone(msg.attachments);
    }
    if (msg.meta) {
      const clonedMeta = structuredClone(msg.meta);
      // Do not inherit file rewind pre-images from the source room into the fork to avoid cross-room rewind collisions.
      if (clonedMeta.fileMutations) {
        delete clonedMeta.fileMutations;
      }
      cloned.meta = clonedMeta;
    }
    return cloned;
  });
}

/**
 * Sanitizes a room's autonomous goal state when forking so a newly created branch never
 * silently launches a duplicate autonomous continuation loop.
 */
export function sanitizeForkGoalState(
  sourceGoal?: RoomGoalState,
  nowIso = new Date().toISOString(),
): RoomGoalState | undefined {
  if (!sourceGoal) return undefined;
  return {
    ...structuredClone(sourceGoal),
    autoContinue: false,
    status: "idle",
    hopsUsed: 0,
    stagnantHops: 0,
    pauseReason: undefined,
    lastProgressSignature: undefined,
    updatedAt: nowIso,
  };
}

/**
 * Builds the lightweight lineage pointer stored on `room.forkOrigin`.
 */
export function buildForkOrigin(params: {
  sourceRoom: Pick<VirtualRoom, "id" | "name">;
  sourceSegmentId: string;
  sourceMessageId: string;
  mode: ForkBoundaryMode;
  copiedMessageCount: number;
  label?: string;
  nowIso?: string;
}): RoomForkOrigin {
  const cleanLabel = String(params.label || "").trim();
  return {
    sourceRoomId: params.sourceRoom.id,
    sourceRoomName: params.sourceRoom.name || params.sourceRoom.id,
    sourceSegmentId: params.sourceSegmentId,
    sourceMessageId: params.sourceMessageId,
    forkedAt: params.nowIso || new Date().toISOString(),
    mode: params.mode,
    copiedMessageCount: params.copiedMessageCount,
    ...(cleanLabel ? { label: cleanLabel } : {}),
  };
}
