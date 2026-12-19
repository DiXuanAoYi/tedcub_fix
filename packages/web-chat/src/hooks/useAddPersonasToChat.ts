import { type Dispatch, type SetStateAction } from "react";
import { api, type VirtualRoom } from "../api";

export interface UseAddPersonasToChatOptions {
  activeRoomId: string;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  clearUnreadRoomStatus: (roomId: string) => void;
  detachForegroundTurnToBackground: () => void;
  loadComposerDraftForKey: (draftKey: string) => void;
  reviewRunning: boolean;
  rooms: VirtualRoom[];
  sending: boolean;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
}

/**
 * 拉人进会话动作域（自 App.tsx 3905-3960 整块外迁，P6-Q11）：
 * handleAddPersonaToChat + handleBatchAddPersonasToChat（普通箭头函数，逐字搬移）。
 */
export function useAddPersonasToChat(options: UseAddPersonasToChatOptions) {
  const { activeRoomId, appendSystemNotice, clearUnreadRoomStatus, detachForegroundTurnToBackground, loadComposerDraftForKey, reviewRunning, rooms, sending, setActiveRoomId, setDraftMode, setDraftNotices, setRooms } = options;

  const handleAddPersonaToChat = async (targetRoom: VirtualRoom, personaId: string) => {
    try {
      const res = await api.addOrMergeMember(targetRoom.id, personaId);
      setRooms(res.rooms);
      if (res.alreadyMember) {
        return;
      }
      if (res.createdNewGroup) {
        if ((sending || reviewRunning) && res.room.id !== activeRoomId) {
          detachForegroundTurnToBackground();
        }
        clearUnreadRoomStatus(res.room.id);
        setDraftMode(false);
        setDraftNotices([]);
        setActiveRoomId(res.room.id);
        loadComposerDraftForKey(res.room.id);
      }
    } catch (err) {
      appendSystemNotice(`操作失败：${(err as Error).message}`);
    }
  };

  const handleBatchAddPersonasToChat = async (targetRoom: VirtualRoom, personaIds: string[]) => {
    const unique = Array.from(new Set(personaIds.filter(Boolean)));
    if (unique.length === 0) return;
    if (unique.length === 1) {
      await handleAddPersonaToChat(targetRoom, unique[0]);
      return;
    }
    try {
      if (targetRoom.kind !== "group") {
        const memberIds = Array.from(
          new Set([...targetRoom.personas.map((p) => p.id), ...unique]),
        );
        const created = await api.createGroup({ personaIds: memberIds });
        setRooms(created.rooms);
        if ((sending || reviewRunning) && created.room.id !== activeRoomId) {
          detachForegroundTurnToBackground();
        }
        clearUnreadRoomStatus(created.room.id);
        setDraftMode(false);
        setDraftNotices([]);
        setActiveRoomId(created.room.id);
        loadComposerDraftForKey(created.room.id);
      } else {
        let latestRooms = rooms;
        for (const pid of unique) {
          const res = await api.addOrMergeMember(targetRoom.id, pid);
          latestRooms = res.rooms;
        }
        setRooms(latestRooms);
      }
    } catch (err) {
      appendSystemNotice(`操作失败：${(err as Error).message}`);
    }
  };

  return { handleAddPersonaToChat, handleBatchAddPersonasToChat };
}
