import { type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatAttachment, type ChatMessage, type RewindFilePreviewItem, type SegmentResponse, type VirtualRoom } from "../api";
import { type AppLanguage } from "../i18n";
import { type SquadLiveFlowSnapshot } from "../plugins/squad-board";
import { toast } from "sonner";

export interface UseRewindActionsOptions {
  activeRoomIdRef: RefObject<string>;
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  cacheRoomSegmentWindow: (roomId: string, seg: SegmentResponse) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  confirmRewind: { room: VirtualRoom; msg: ChatMessage; mode: "after" | "before"; loadingPreview?: boolean; files?: RewindFilePreviewItem[]; selectedPaths?: Record<string, boolean>; } | null;
  draftModeRef: RefObject<boolean>;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  language: AppLanguage;
  reconcileFreshRoomList: (incomingList: VirtualRoom[]) => void;
  reviewRunning: boolean;
  rewinding: boolean;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
  setConfirmRewind: Dispatch<SetStateAction<{ room: VirtualRoom; msg: ChatMessage; mode: "after" | "before"; loadingPreview?: boolean; files?: RewindFilePreviewItem[]; selectedPaths?: Record<string, boolean>; } | null>>;
  setDraftAttachmentsForKey: (draftKey: string, nextOrUpdater: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[])) => void;
  setDraftTextForKey: (draftKey: string, val: string) => void;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setRewinding: Dispatch<SetStateAction<boolean>>;
  syncSegmentPaginationState: (roomId: string, seg: SegmentResponse, topicSummary?: string) => void;
}

/**
 * 消息回退（rewind）动作域（自 App.tsx 3651-3743 整块外迁，P6-Q3）：
 * handleRequestRewindToMessage + handleConfirmRewind（普通箭头函数，逐字搬移）。
 */
export function useRewindActions(options: UseRewindActionsOptions) {
  const { activeRoomIdRef, activeSquadLiveFlow, appendSystemNotice, cacheRoomSegmentWindow, composerRef, confirmRewind, draftModeRef, invalidateRoomMessagesCache, language, reconcileFreshRoomList, reviewRunning, rewinding, selectedRoom, sending, setConfirmRewind, setDraftAttachmentsForKey, setDraftTextForKey, setMessages, setRewinding, syncSegmentPaginationState } = options;

  const handleRequestRewindToMessage = (msg: ChatMessage, mode: "after" | "before") => {
    if (!selectedRoom || sending || reviewRunning || Boolean(activeSquadLiveFlow)) return;
    const targetRoom = selectedRoom;
    setConfirmRewind({
      room: targetRoom,
      msg,
      mode,
      loadingPreview: true,
      files: [],
      selectedPaths: {},
    });
    void api
      .previewRewind(targetRoom.id, msg.id, mode)
      .then((res) => {
        const files = res.preview?.files || [];
        const initialSelected: Record<string, boolean> = {};
        for (const f of files) {
          if (f.reversible && !f.conflict) {
            initialSelected[f.path] = true;
          }
        }
        setConfirmRewind((cur) => {
          if (!cur || cur.room.id !== targetRoom.id || cur.msg.id !== msg.id) return cur;
          return {
            ...cur,
            loadingPreview: false,
            files,
            selectedPaths: initialSelected,
          };
        });
      })
      .catch(() => {
        setConfirmRewind((cur) => {
          if (!cur || cur.room.id !== targetRoom.id || cur.msg.id !== msg.id) return cur;
          return { ...cur, loadingPreview: false, files: [] };
        });
      });
  };

  const handleConfirmRewind = async () => {
    if (!confirmRewind || rewinding) return;
    if (sending || reviewRunning || Boolean(activeSquadLiveFlow)) return;
    const { room, msg, mode, files, selectedPaths } = confirmRewind;
    const roomId = room.id;
    const revertPaths = (files || [])
      .filter((f) => f.reversible && Boolean(selectedPaths?.[f.path]))
      .map((f) => f.path);
    setRewinding(true);
    try {
      const res = await api.rewindToMessage(roomId, msg.id, mode, revertPaths);
      invalidateRoomMessagesCache(roomId);
      cacheRoomSegmentWindow(roomId, res.segment);
      reconcileFreshRoomList(res.rooms);
      if (!draftModeRef.current && activeRoomIdRef.current === roomId) {
        setMessages(res.segment.messages);
        syncSegmentPaginationState(roomId, res.segment);
      }

      if (
        mode === "before" &&
        res.rewind.restoredInputText !== undefined
      ) {
        setDraftTextForKey(roomId, res.rewind.restoredInputText);
        setDraftAttachmentsForKey(roomId, res.rewind.restoredAttachments || []);
      }
      const fileRewind = res.rewind.fileRewind;
      if (fileRewind && fileRewind.revertedCount > 0) {
        const parts: string[] = [];
        if (fileRewind.restoredCount > 0) {
          parts.push(
            language === "en"
              ? `${fileRewind.restoredCount} restored`
              : `已还原 ${fileRewind.restoredCount} 个修改文件`,
          );
        }
        if (fileRewind.trashedCount > 0) {
          parts.push(
            language === "en"
              ? `${fileRewind.trashedCount} moved to Trash`
              : `已将 ${fileRewind.trashedCount} 个新建文件移入废纸篓`,
          );
        }
        toast.success(parts.join(" · "));
      }
      setConfirmRewind(null);
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (err) {
      setConfirmRewind(null);
      appendSystemNotice(`撤回失败：${(err as Error).message}`, roomId);
    } finally {
      setRewinding(false);
    }
  };

  return { handleRequestRewindToMessage, handleConfirmRewind };
}
