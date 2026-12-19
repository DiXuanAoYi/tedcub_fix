import { useMemo } from "react";
import { type TrafficLightSnapshot } from "../../../harness-pi/src/resource-gate";
import { type VirtualRoom } from "../api";
import { computeRoomResourceActivityByRoom } from "../plugins/scheduler";
import { type RoomWaitingScheduleSummary } from "../plugins/scheduler/scheduleDisplay";
import { buildRoomActivityStatusMap, type LiveRoomTurnStatus, type UnreadRoomStatus } from "../utils/room-status";

export interface UseRoomStatusBucketsOptions {
  effectiveTrafficLight: TrafficLightSnapshot | null;
  projectedLiveRoomTurnStatuses: Record<string, LiveRoomTurnStatus>;
  rooms: VirtualRoom[];
  typingRoomIds: string[];
  unreadRoomStatuses: Record<string, UnreadRoomStatus>;
  waitingScheduleByRoom: Record<string, RoomWaitingScheduleSummary>;
}

/**
 * 房间状态分桶用例域（自 App.tsx 整块外迁，P6-Q20）：
 * roomResourceActivityByRoom + waitingScheduleRoomIds + resourceQueuedRoomIds + backgroundJobRoomIds + roomStatusMap（5 段 useMemo，逐字搬移，依赖数组原样保留）。
 */
export function useRoomStatusBuckets(options: UseRoomStatusBucketsOptions) {
  const { effectiveTrafficLight, projectedLiveRoomTurnStatuses, rooms, typingRoomIds, unreadRoomStatuses, waitingScheduleByRoom } = options;

  const roomResourceActivityByRoom = useMemo(
    () => computeRoomResourceActivityByRoom(waitingScheduleByRoom, effectiveTrafficLight, rooms),
    [waitingScheduleByRoom, effectiveTrafficLight, rooms],
  );

  const waitingScheduleRoomIds = useMemo(
    () =>
      Object.entries(roomResourceActivityByRoom)
        .filter(([, a]) => a.kind === "waiting_schedule")
        .map(([id]) => id),
    [roomResourceActivityByRoom],
  );

  const resourceQueuedRoomIds = useMemo(
    () =>
      Object.entries(roomResourceActivityByRoom)
        .filter(([, a]) => a.kind === "resource_queued")
        .map(([id]) => id),
    [roomResourceActivityByRoom],
  );

  const backgroundJobRoomIds = useMemo(
    () =>
      Object.entries(roomResourceActivityByRoom)
        .filter(([, a]) => a.kind === "background_running")
        .map(([id]) => id),
    [roomResourceActivityByRoom],
  );

  const roomStatusMap = useMemo(
    () =>
      buildRoomActivityStatusMap(
        projectedLiveRoomTurnStatuses,
        unreadRoomStatuses,
        typingRoomIds,
        waitingScheduleRoomIds,
        resourceQueuedRoomIds,
        backgroundJobRoomIds,
      ),
    [
      projectedLiveRoomTurnStatuses,
      unreadRoomStatuses,
      typingRoomIds,
      waitingScheduleRoomIds,
      resourceQueuedRoomIds,
      backgroundJobRoomIds,
    ],
  );

  return { roomResourceActivityByRoom, waitingScheduleRoomIds, resourceQueuedRoomIds, backgroundJobRoomIds, roomStatusMap };
}
