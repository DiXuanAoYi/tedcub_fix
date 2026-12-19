import { useMemo, type RefObject } from "react";
import { type VirtualRoom } from "../api";
import { type SquadLiveFlowSnapshot } from "../plugins/squad-board";
import { type LiveRoomTurnStatus } from "../utils/room-status";

export interface UseRoomLiveProjectionOptions {
  activeRoomId: string;
  activeTurnRoomIdRef: RefObject<string>;
  backgroundRunningRoomIds: string[];
  liveRoomStartedAt: Record<string, number>;
  liveRoomTurnStatuses: Record<string, LiveRoomTurnStatus>;
  liveSquadFlowsByGroup: Record<string, SquadLiveFlowSnapshot>;
  reviewRunning: boolean;
  rooms: VirtualRoom[];
  sending: boolean;
}

/**
 * 房间实时状态投影域（自 App.tsx 4823-4886 整块外迁，P6-Q6）：
 * projectedLiveRoomTurnStatuses + typingRoomIds + projectedLiveTurnStartedAt（均为 useMemo，逐字搬移，依赖数组原样保留）。
 */
export function useRoomLiveProjection(options: UseRoomLiveProjectionOptions) {
  const { activeRoomId, activeTurnRoomIdRef, backgroundRunningRoomIds, liveRoomStartedAt, liveRoomTurnStatuses, liveSquadFlowsByGroup, reviewRunning, rooms, sending } = options;

  const projectedLiveRoomTurnStatuses = useMemo(() => {
    const merged: Record<string, LiveRoomTurnStatus> = { ...liveRoomTurnStatuses };
    for (const room of rooms) {
      if (room.kind === "direct" && room.parentGroupId) {
        const childState =
          liveRoomTurnStatuses[room.id] ||
          (backgroundRunningRoomIds.includes(room.id) ? "typing" : undefined);
        if (childState) {
          if (childState === "waiting_approval" || !merged[room.parentGroupId]) {
            merged[room.parentGroupId] = childState;
          }
        }
      }
    }
    for (const [squadGroupId, flow] of Object.entries(liveSquadFlowsByGroup)) {
      const subState = flow.activeBackendRoomId
        ? liveRoomTurnStatuses[flow.activeBackendRoomId]
        : undefined;
      merged[squadGroupId] = subState === "waiting_approval" ? "waiting_approval" : "typing";
    }
    return merged;
  }, [liveRoomTurnStatuses, backgroundRunningRoomIds, rooms, liveSquadFlowsByGroup]);

  const typingRoomIds = useMemo(() => {
    const ids = new Set<string>(backgroundRunningRoomIds);
    for (const [rid, state] of Object.entries(projectedLiveRoomTurnStatuses)) {
      if (state === "typing") ids.add(rid);
    }
    for (const squadGroupId of Object.keys(liveSquadFlowsByGroup)) {
      ids.add(squadGroupId);
    }
    if (sending || reviewRunning) {
      const current = activeTurnRoomIdRef.current || activeRoomId;
      if (current) ids.add(current);
    }
    return Array.from(ids);
  }, [
    backgroundRunningRoomIds,
    projectedLiveRoomTurnStatuses,
    liveSquadFlowsByGroup,
    sending,
    reviewRunning,
    activeRoomId,
  ]);

  const projectedLiveTurnStartedAt = useMemo(() => {
    const merged: Record<string, number> = { ...liveRoomStartedAt };
    for (const room of rooms) {
      if (room.kind === "direct" && room.parentGroupId) {
        const childTs = liveRoomStartedAt[room.id];
        if (typeof childTs === "number" && childTs > (merged[room.parentGroupId] ?? 0)) {
          merged[room.parentGroupId] = childTs;
        }
      }
    }
    for (const [squadGroupId, flow] of Object.entries(liveSquadFlowsByGroup)) {
      const childTs = flow.activeBackendRoomId ? liveRoomStartedAt[flow.activeBackendRoomId] ?? 0 : 0;
      const bestTs = Math.max(merged[squadGroupId] ?? 0, flow.startedAt || 0, childTs);
      if (bestTs > 0) {
        merged[squadGroupId] = bestTs;
      }
    }
    return merged;
  }, [liveRoomStartedAt, rooms, liveSquadFlowsByGroup]);

  return { projectedLiveRoomTurnStatuses, typingRoomIds, projectedLiveTurnStartedAt };
}
