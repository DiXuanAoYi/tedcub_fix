import { useMemo } from "react";
import { type VirtualRoom } from "../api";
import { type RoomActivityStatus } from "../utils/room-status";

export interface UseAttentionRoomsOptions {
  projectedLiveTurnStartedAt: Record<string, number>;
  rooms: VirtualRoom[];
  roomStatusMap: Record<string, RoomActivityStatus>;
}

/**
 * 注意力托盘房间清单（attentionRooms，useMemo，自 App.tsx 整块外迁，P6-Q5）：
 * 函数体与依赖数组逐字搬移。
 */
export function useAttentionRooms(options: UseAttentionRoomsOptions) {
  const { projectedLiveTurnStartedAt, rooms, roomStatusMap } = options;

  const attentionRooms = useMemo(() => {
    const existingGroupIds = new Set(
      rooms.filter((r) => r.kind === "group" && !r.archived).map((r) => r.id),
    );
    return rooms
      .filter((room) => {
        if (room.archived) return false;
        const isHiddenSubRoom =
          room.kind === "direct" &&
          Boolean(room.parentGroupId) &&
          existingGroupIds.has(room.parentGroupId!);
        const st = roomStatusMap[room.id];
        if (isHiddenSubRoom) {
          return st === "waiting_approval";
        }
        return st === "awaiting_reply" || st === "waiting_approval" || st === "error";
      })
      .sort((a, b) => {
        const aPin = a.pinned ? 1 : 0;
        const bPin = b.pinned ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        const aTs = Math.max(
          Date.parse(a.updatedAt || "") || 0,
          projectedLiveTurnStartedAt[a.id] ?? 0,
          a.pinned ? Date.parse(a.pinnedAt || "") || 0 : 0,
        );
        const bTs = Math.max(
          Date.parse(b.updatedAt || "") || 0,
          projectedLiveTurnStartedAt[b.id] ?? 0,
          b.pinned ? Date.parse(b.pinnedAt || "") || 0 : 0,
        );
        if (bTs !== aTs) return bTs - aTs;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [rooms, roomStatusMap, projectedLiveTurnStartedAt]);

  return { attentionRooms };
}
