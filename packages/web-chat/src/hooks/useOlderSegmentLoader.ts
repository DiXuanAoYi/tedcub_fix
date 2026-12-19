import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatMessage, type SegmentResponse, type VirtualRoom } from "../api";

export interface UseOlderSegmentLoaderOptions {
  activeRoomIdRef: RefObject<string>;
  cacheRoomSegmentWindow: (roomId: string, seg: SegmentResponse) => void;
  draftModeRef: RefObject<boolean>;
  loadingOlderMessages: boolean;
  olderCursor: { beforeTs: number; beforeId: string | null; } | null;
  oldestPrevSegId: string | null;
  roomMessagesCacheRef: RefObject<Map<string, SegmentResponse>>;
  selectedRoom: VirtualRoom | null;
  setHasMoreOlderMessages: Dispatch<SetStateAction<boolean>>;
  setLoadingOlderMessages: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setOlderCursor: Dispatch<SetStateAction<{ beforeTs: number; beforeId: string | null; } | null>>;
  setOldestPrevSegId: Dispatch<SetStateAction<string | null>>;
}

/**
 * 向上翻页装载更早分段（handleLoadOlderSegment，useCallback，自 App.tsx 整块外迁，P6-Q4）：
 * 函数体与依赖数组逐字搬移。
 */
export function useOlderSegmentLoader(options: UseOlderSegmentLoaderOptions) {
  const { activeRoomIdRef, cacheRoomSegmentWindow, draftModeRef, loadingOlderMessages, olderCursor, oldestPrevSegId, roomMessagesCacheRef, selectedRoom, setHasMoreOlderMessages, setLoadingOlderMessages, setMessages, setOlderCursor, setOldestPrevSegId } = options;

  const handleLoadOlderSegment = useCallback(async () => {
    if (!selectedRoom || loadingOlderMessages) return;
    const reqRoomId = selectedRoom.id;
    if (olderCursor) {
      setLoadingOlderMessages(true);
      try {
        const older = await api.getMessages(reqRoomId, undefined, {
          beforeTs: olderCursor.beforeTs,
          beforeId: olderCursor.beforeId ?? undefined,
          limit: 50,
        });
        if (draftModeRef.current || activeRoomIdRef.current !== reqRoomId) return;
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const uniqueOlder = older.messages.filter((m) => !seen.has(m.id));
          const merged = [...uniqueOlder, ...prev];
          const existingCache = roomMessagesCacheRef.current.get(reqRoomId);
          if (existingCache) {
            cacheRoomSegmentWindow(reqRoomId, {
              ...existingCache,
              messages: merged,
              hasMoreOlder: Boolean(older.hasMoreOlder),
              nextBeforeTs: older.nextBeforeTs ?? null,
              nextBeforeId: older.nextBeforeId ?? null,
              previousSegmentId: older.previousSegmentId,
            });
          }
          return merged;
        });
        setHasMoreOlderMessages(Boolean(older.hasMoreOlder));
        setOlderCursor(
          older.hasMoreOlder && older.nextBeforeTs != null
            ? { beforeTs: older.nextBeforeTs, beforeId: older.nextBeforeId ?? null }
            : null,
        );
        setOldestPrevSegId(older.previousSegmentId);
      } finally {
        setLoadingOlderMessages(false);
      }
      return;
    }
    if (!oldestPrevSegId) return;
    setLoadingOlderMessages(true);
    try {
      const older = await api.getMessages(reqRoomId, oldestPrevSegId);
      if (draftModeRef.current || activeRoomIdRef.current !== reqRoomId) return;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.messages.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setOldestPrevSegId(older.previousSegmentId);
      setHasMoreOlderMessages(Boolean(older.previousSegmentId));
    } finally {
      setLoadingOlderMessages(false);
    }
  }, [selectedRoom, loadingOlderMessages, olderCursor, oldestPrevSegId]);

  return { handleLoadOlderSegment };
}
