import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type ChatAttachment, type SegmentResponse } from "../api";

export interface UseSegmentCacheOpsOptions {
  roomMessagesCacheRef: RefObject<Map<string, SegmentResponse>>;
  setHasMoreOlderMessages: Dispatch<SetStateAction<boolean>>;
  setLastRewindByRoom: Dispatch<SetStateAction<Record<string, { rewindId: string; removedCount: number; mode?: "after" | "before"; restoredInputText?: string; prevDraftText?: string; prevAttachments?: ChatAttachment[]; }>>>;
  setNextSegId: Dispatch<SetStateAction<string | null>>;
  setOlderCursor: Dispatch<SetStateAction<{ beforeTs: number; beforeId: string | null; } | null>>;
  setOldestPrevSegId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentRoomId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentTopic: Dispatch<SetStateAction<string | undefined>>;
}

/**
 * 分段窗口缓存簿记域（自 App.tsx 整块外迁，P6-Q25）：
 * invalidateRoomMessagesCache + cacheRoomSegmentWindow + syncSegmentPaginationState + clearLastRewindForRoom（均为 useCallback，逐字搬移，依赖数组原样保留）。
 */
export function useSegmentCacheOps(options: UseSegmentCacheOpsOptions) {
  const { roomMessagesCacheRef, setHasMoreOlderMessages, setLastRewindByRoom, setNextSegId, setOlderCursor, setOldestPrevSegId, setViewingSegmentId, setViewingSegmentRoomId, setViewingSegmentTopic } = options;

  const invalidateRoomMessagesCache = useCallback((roomId?: string | null) => {
    if (!roomId) return;
    roomMessagesCacheRef.current.delete(roomId);
  }, []);

  const cacheRoomSegmentWindow = useCallback((roomId: string, seg: SegmentResponse) => {
    if (seg.nextSegmentId) return;
    const cache = roomMessagesCacheRef.current;
    cache.delete(roomId);
    cache.set(roomId, seg);
    if (cache.size > 24) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
  }, []);

  const syncSegmentPaginationState = useCallback(
    (roomId: string, seg: SegmentResponse, topicSummary?: string) => {
      const isHistoricalSegment = Boolean(seg.nextSegmentId);
      setViewingSegmentRoomId(roomId);
      setOldestPrevSegId(seg.previousSegmentId);
      setHasMoreOlderMessages(Boolean(seg.hasMoreOlder));
      setOlderCursor(
        seg.hasMoreOlder && seg.nextBeforeTs != null
          ? { beforeTs: seg.nextBeforeTs, beforeId: seg.nextBeforeId ?? null }
          : null,
      );
      setNextSegId(seg.nextSegmentId);
      setViewingSegmentId(isHistoricalSegment ? seg.segmentId : null);
      setViewingSegmentTopic(isHistoricalSegment ? topicSummary : undefined);
    },
    [],
  );

  const clearLastRewindForRoom = useCallback((roomId?: string | null) => {
    if (!roomId) return;
    setLastRewindByRoom((prev) => {
      if (!prev[roomId]) return prev;
      const copy = { ...prev };
      delete copy[roomId];
      return copy;
    });
  }, []);

  return { invalidateRoomMessagesCache, cacheRoomSegmentWindow, syncSegmentPaginationState, clearLastRewindForRoom };
}
