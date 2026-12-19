import { type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatMessage, type SegmentResponse, type VirtualRoom } from "../api";
import { type RailSectionId } from "../workspace-state";

export interface UseSegmentNavigationActionsOptions {
  activeRoomId: string;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  cacheRoomSegmentWindow: (roomId: string, seg: SegmentResponse) => void;
  clearUnreadRoomStatus: (roomId: string) => void;
  draftMode: boolean;
  flashHighlightMessage: (messageId: string) => void;
  handleSelectRoom: (roomId: string) => void;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  messages: ChatMessage[];
  pendingSegmentRestoreRef: RefObject<{ roomId: string; segmentId: string; segmentTopic?: string; messageId?: string; } | null>;
  rooms: VirtualRoom[];
  selectedRoom: VirtualRoom | null;
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setMobileSidebarOpen: Dispatch<SetStateAction<boolean>>;
  showSettingsWindow: boolean;
  syncSegmentPaginationState: (roomId: string, seg: SegmentResponse, topicSummary?: string) => void;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
}

/**
 * 分段导航与切段动作域（自 App.tsx 4434-4512 整块外迁，P6-Q10）：
 * handleBackToLatestSegment + handleJumpToSegment + handleJumpToSearchMessage + handleForceRollover（普通箭头函数，逐字搬移）。
 */
export function useSegmentNavigationActions(options: UseSegmentNavigationActionsOptions) {
  const { activeRoomId, appendSystemNotice, cacheRoomSegmentWindow, clearUnreadRoomStatus, draftMode, flashHighlightMessage, handleSelectRoom, invalidateRoomMessagesCache, loadRoomMessages, messages, pendingSegmentRestoreRef, rooms, selectedRoom, setActiveRail, setMessages, setMobileSidebarOpen, showSettingsWindow, syncSegmentPaginationState, upsertFreshRoom } = options;

  const handleBackToLatestSegment = async () => {
    if (!selectedRoom) return;
    await loadRoomMessages(selectedRoom.id);
  };

  const handleJumpToSegment = async (
    segmentId: string,
    topicSummary?: string,
    messageId?: string,
  ) => {
    if (!selectedRoom) return;
    if (segmentId === selectedRoom.activeSegmentId) {
      // Prefer continuous multi-segment active window; only switch to single-segment load
      // if the targeted message is older than the latest 50-item window.
      const loaded = await loadRoomMessages(selectedRoom.id);
      if (messageId && loaded && !loaded.messages.some((m) => m.id === messageId)) {
        await loadRoomMessages(selectedRoom.id, segmentId, topicSummary);
      }
    } else {
      await loadRoomMessages(selectedRoom.id, segmentId, topicSummary);
    }
    if (messageId) {
      flashHighlightMessage(messageId);
    }
  };

  const handleJumpToSearchMessage = async (
    roomId: string,
    segmentId: string,
    messageId: string,
  ) => {
    const alreadyInRoom = roomId === activeRoomId && !draftMode;
    if (alreadyInRoom) {
      setActiveRail("chats");
      clearUnreadRoomStatus(roomId);
      setMobileSidebarOpen(false);
      if (!messages.some((m) => m.id === messageId)) {
        const curRoom = rooms.find((r) => r.id === roomId);
        if (curRoom && segmentId === curRoom.activeSegmentId) {
          const loaded = await loadRoomMessages(roomId);
          if (loaded && !loaded.messages.some((m) => m.id === messageId)) {
            await loadRoomMessages(roomId, segmentId);
          }
        } else {
          await loadRoomMessages(roomId, segmentId);
        }
      }
      flashHighlightMessage(messageId);
      return;
    }
    handleSelectRoom(roomId);
    pendingSegmentRestoreRef.current = { roomId, segmentId, messageId };
    flashHighlightMessage(messageId);
  };

  const handleForceRollover = async () => {
    if (!selectedRoom) return;
    const roomId = selectedRoom.id;
    try {
      const res = await api.forceRollover(roomId);
      invalidateRoomMessagesCache(roomId);
      cacheRoomSegmentWindow(roomId, res.segment);
      upsertFreshRoom(res.room);
      setMessages((prev) => {
        const seen = new Set<string>();
        return [...prev, ...res.segment.messages].filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
      });
      syncSegmentPaginationState(roomId, res.segment);
    } catch (err) {
      const msg = `切段失败：${(err as Error).message}`;
      if (showSettingsWindow) {
        throw new Error(msg);
      }
      appendSystemNotice(msg, roomId);
    }
  };

  return { handleBackToLatestSegment, handleJumpToSegment, handleJumpToSearchMessage, handleForceRollover };
}
