import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type RoomGoalStatus, type VirtualRoom } from "../api";

export interface UseRoomPreferenceTogglesOptions {
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  pendingPinByRoomRef: RefObject<Record<string, { pinned: boolean; token: number; }>>;
  pinMutationSeqRef: RefObject<number>;
  reconcileFreshRoomList: (incomingList: VirtualRoom[]) => void;
  roomsRef: RefObject<VirtualRoom[]>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
}

/**
 * 房间偏好开关域（置顶 / 防休眠，自 App.tsx 整块外迁，P6-Q19）：
 * handleTogglePin（31 行）+ handleTogglePreventSleep（17 行），均为普通箭头函数，逐字搬移。
 */
export function useRoomPreferenceToggles(options: UseRoomPreferenceTogglesOptions) {
  const { appendSystemNotice, pendingPinByRoomRef, pinMutationSeqRef, reconcileFreshRoomList, roomsRef, setRooms } = options;

  const handleTogglePin = async (room: VirtualRoom) => {
    const latestRoom = roomsRef.current.find((r) => r.id === room.id) || room;
    const prevPinned = Boolean(latestRoom.pinned);
    const prevPinnedAt = latestRoom.pinnedAt;
    const nextPinned = !prevPinned;
    const nextPinnedAt = nextPinned ? new Date().toISOString() : undefined;
    const token = ++pinMutationSeqRef.current;
    pendingPinByRoomRef.current[room.id] = { pinned: nextPinned, token };
    setRooms((prev) =>
      prev.map((r) =>
        r.id === room.id ? { ...r, pinned: nextPinned, pinnedAt: nextPinnedAt } : r,
      ),
    );
    try {
      const res = await api.updateRoom(room.id, { pinned: nextPinned });
      if (pendingPinByRoomRef.current[room.id]?.token === token) {
        delete pendingPinByRoomRef.current[room.id];
      }
      reconcileFreshRoomList(res.rooms);
    } catch (err) {
      if (pendingPinByRoomRef.current[room.id]?.token === token) {
        delete pendingPinByRoomRef.current[room.id];
        setRooms((prev) =>
          prev.map((r) =>
            r.id === room.id ? { ...r, pinned: prevPinned, pinnedAt: prevPinnedAt } : r,
          ),
        );
      }
      appendSystemNotice(`操作失败：${(err as Error).message}`);
    }
  };

  const handleTogglePreventSleep = useCallback(
    async (roomId: string, nextValue: boolean) => {
      setRooms((curr) =>
        curr.map((r) => (r.id === roomId ? { ...r, preventSleep: nextValue } : r)),
      );
      try {
        const res = await api.updateRoom(roomId, { preventSleep: nextValue });
        reconcileFreshRoomList(res.rooms);
      } catch (err) {
        setRooms((curr) =>
          curr.map((r) => (r.id === roomId ? { ...r, preventSleep: !nextValue } : r)),
        );
        appendSystemNotice(`防休眠开关保存失败：${(err as Error).message}`, roomId);
      }
    },
    [],
  );

  const handleUpdateGoalState = useCallback(
    async (
      roomId: string,
      patch: {
        autoContinue?: boolean;
        maxHops?: number;
        status?: RoomGoalStatus;
        pauseReason?: string;
        reset?: boolean;
      },
    ) => {
      try {
        const res = await api.updateRoomGoal(roomId, patch);
        reconcileFreshRoomList(res.rooms);
      } catch (err) {
        appendSystemNotice(`长程自主续跑设置失败：${(err as Error).message}`, roomId);
      }
    },
    [],
  );

  return { handleTogglePin, handleTogglePreventSleep, handleUpdateGoalState };
}
