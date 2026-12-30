import type { VirtualRoom } from "@chat-sop/sop-kernel";

type RoomSegment = VirtualRoom["segments"][number];

const LIST_WIRE_MAX_ASSETS = 12;

function stripInternalSegmentFields(
  seg: RoomSegment,
  mode: "list" | "detail",
): RoomSegment {
  const projected: RoomSegment = {
    segmentId: seg.segmentId,
    index: seg.index,
    startedAt: seg.startedAt,
    messageCount: seg.messageCount,
    estimatedTokens: seg.estimatedTokens,
  };
  if (seg.closedAt !== undefined) projected.closedAt = seg.closedAt;
  if (seg.rolloverReason !== undefined) projected.rolloverReason = seg.rolloverReason;
  if (seg.topicSummary !== undefined) projected.topicSummary = seg.topicSummary;
  if (seg.previewText !== undefined) projected.previewText = seg.previewText;
  if (seg.carriedWindowCount !== undefined) projected.carriedWindowCount = seg.carriedWindowCount;
  if (seg.carryoverTailCount !== undefined) projected.carryoverTailCount = seg.carryoverTailCount;
  if (seg.baselineInputTokens !== undefined) projected.baselineInputTokens = seg.baselineInputTokens;
  if (mode === "detail") {
    if (seg.carryoverBaton !== undefined) projected.carryoverBaton = seg.carryoverBaton;
    if (seg.carryoverBatonSource !== undefined) {
      projected.carryoverBatonSource = seg.carryoverBatonSource;
    }
  }
  return projected;
}

/**
 * Projects a VirtualRoom for list responses (`/api/rooms`, mutation snapshots, SSE room_updated):
 * - Strips backend-only prompt-cache blobs (`hotContextSnapshot`, `hotContextDigest`, `carryoverBaton`,
 *   `cliSession*`) and closed historical segments (bookmarks live at `GET /api/rooms/:id/segments`),
 *   keeping the active segment's lightweight metrics (`estimatedTokens`, `messageCount`, etc.).
 * - Caps `assets` to the latest 12 entries (preserving tail-newest ordering for artifact quick picks).
 */
export function projectRoomForList<T extends VirtualRoom>(room: T): T {
  const segments = Array.isArray(room.segments) ? room.segments : [];
  const activeSeg =
    segments.find((s) => s.segmentId === room.activeSegmentId) ??
    segments[segments.length - 1];
  const projectedSegments = activeSeg ? [stripInternalSegmentFields(activeSeg, "list")] : [];

  const assets = Array.isArray(room.assets) ? room.assets : [];
  const projectedAssets =
    assets.length > LIST_WIRE_MAX_ASSETS ? assets.slice(-LIST_WIRE_MAX_ASSETS) : assets;

  return {
    ...room,
    segments: projectedSegments,
    assets: projectedAssets,
  };
}

export function projectRoomsForList<T extends VirtualRoom>(rooms: T[]): T[] {
  return rooms.map(projectRoomForList);
}

/**
 * Projects a single VirtualRoom for detail responses (`GET /api/rooms/:id`):
 * - Retains full `assets` and segment timeline metadata, stripping only backend-only
 *   `hotContextSnapshot` and `hotContextDigest` prompt-cache strings.
 */
export function projectRoomForDetail<T extends VirtualRoom>(room: T): T {
  const segments = Array.isArray(room.segments)
    ? room.segments.map((s) => stripInternalSegmentFields(s, "detail"))
    : [];
  return {
    ...room,
    segments,
  };
}

function isRoomLike(value: unknown): value is VirtualRoom {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as VirtualRoom).id === "string" &&
    Array.isArray((value as VirtualRoom).segments)
  );
}

/**
 * Projects embedded `room` / `result.room` objects on uncompressed SSE turn frames
 * (`turn_snapshot`, `turn_status`, `done`, `aborted`, `room_created`, `speaker_resolved`, etc.)
 * so long-lived rooms never leak `hotContextSnapshot` or closed segment arrays over SSE.
 */
export function projectTurnWirePayload<T>(payload: T): T {
  if (!payload || typeof payload !== "object") return payload;
  const record = payload as Record<string, unknown>;
  let changed = false;
  let nextRoom: VirtualRoom | undefined;
  let nextResult: Record<string, unknown> | undefined;

  if (isRoomLike(record.room)) {
    nextRoom = projectRoomForList(record.room);
    changed = true;
  }
  if (record.result && typeof record.result === "object") {
    const resObj = record.result as Record<string, unknown>;
    if (isRoomLike(resObj.room)) {
      nextResult = { ...resObj, room: projectRoomForList(resObj.room) };
      changed = true;
    }
  }
  if (!changed) return payload;
  return {
    ...record,
    ...(nextRoom ? { room: nextRoom } : {}),
    ...(nextResult ? { result: nextResult } : {}),
  } as T;
}
