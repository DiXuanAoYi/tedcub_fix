import {
  useCallback,
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { api, type ChatMessage, type SegmentResponse, type VirtualRoom } from "../api";
import {
  connectSquadBackendSync,
  getAllSquadLiveFlows,
  getPausedSquadRecordForRoom,
  getSquadLiveFlow,
  subscribeSquadLiveFlow,
  subscribeSquadProgress,
  type SquadDispatchRunRecord,
  type SquadLiveFlowSnapshot,
} from "../plugins/squad-board";
import type { RailSectionId } from "../workspace-state";

export interface UseRoomMessagesSyncOptions {
  lanReady: boolean;
  activeRoomId: string;
  draftMode: boolean;
  activeRoomIdRef: RefObject<string>;
  activeTurnRoomIdRef: RefObject<string>;
  draftModeRef: RefObject<boolean>;
  activeRailRef: RefObject<RailSectionId>;
  nextSegIdRef: RefObject<string | null>;
  loadSeqRef: RefObject<number>;
  roomMessagesCacheRef: RefObject<Map<string, SegmentResponse>>;
  pendingRoomNoticesRef: RefObject<Record<string, ChatMessage[]>>;
  prevSquadLiveGroupIdsRef: RefObject<Set<string>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setMessagesRoomId: Dispatch<SetStateAction<string>>;
  setLiveSquadFlowsByGroup: Dispatch<SetStateAction<Record<string, SquadLiveFlowSnapshot>>>;
  setPausedSquadRecord: Dispatch<SetStateAction<SquadDispatchRunRecord | null>>;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  cacheRoomSegmentWindow: (roomId: string, seg: SegmentResponse) => void;
  syncSegmentPaginationState: (roomId: string, seg: SegmentResponse, topicSummary?: string) => void;
  bumpRoomFreshVersion: (roomId: string) => void;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  getUiActions: () => { applyExternalRoomUpdated: (room: VirtualRoom) => void };
}

/**
 * 房间消息装载与 Squad 实时流程订阅域（自 App.tsx 1151-1336 整块外迁，P6-M）。
 * 含 loadRoomMessages / 全局 Squad Pipeline SSE 订阅 effect / live snapshot 同步 effect；
 * 语句顺序、hook 顺序与依赖数组逐字保持。
 * latestUiActionsRef 在 App 中声明于本调用点之后，故通过 getUiActions 惰性读取（避免 TDZ）。
 */
export function useRoomMessagesSync(options: UseRoomMessagesSyncOptions) {
  const { lanReady, activeRoomId, draftMode, activeRoomIdRef, activeTurnRoomIdRef, draftModeRef, activeRailRef, nextSegIdRef, loadSeqRef, roomMessagesCacheRef, pendingRoomNoticesRef, prevSquadLiveGroupIdsRef, setMessages, setMessagesRoomId, setLiveSquadFlowsByGroup, setPausedSquadRecord, invalidateRoomMessagesCache, cacheRoomSegmentWindow, syncSegmentPaginationState, bumpRoomFreshVersion, appendSystemNotice, getUiActions } = options;

  const loadRoomMessages = useCallback(
    async (
      roomId: string,
      segmentId?: string,
      topicSummary?: string,
    ): Promise<SegmentResponse | null> => {
      const seq = ++loadSeqRef.current;

      const applySegment = (seg: SegmentResponse, skipIfSame = false) => {
        // Guard against background room refreshes overwriting a different currently-viewed room
        if (draftModeRef.current || activeRoomIdRef.current !== roomId) {
          return;
        }
        const pendingNotices = !segmentId ? pendingRoomNoticesRef.current[roomId] || [] : [];
        const baseList =
          pendingNotices.length > 0 ? [...seg.messages, ...pendingNotices] : seg.messages;
        setMessagesRoomId(roomId);
        setMessages((prev) => {
          // Preserve any in-flight optimistic user bubble if server segment doesn't contain it yet
          let nextList = baseList;
          if (!segmentId && activeTurnRoomIdRef.current === roomId) {
            const optimisticUsers = prev.filter(
              (m) =>
                m.role === "user" &&
                (m.id.startsWith("temp_") || m.id.startsWith("reattach_temp_")),
            );
            if (optimisticUsers.length > 0) {
              const tailServerTexts = new Set(
                baseList
                  .slice(-4)
                  .filter((m) => m.role === "user")
                  .map((m) => m.content.trim()),
              );
              const missingOptimistic = optimisticUsers.filter(
                (opt) => !tailServerTexts.has(opt.content.trim()),
              );
              if (missingOptimistic.length > 0) {
                nextList = [...baseList, ...missingOptimistic];
              }
            }
          }
          if (
            skipIfSame &&
            prev.length === nextList.length &&
            prev.every(
              (m, i) =>
                m.id === nextList[i]?.id &&
                m.content === nextList[i]?.content &&
                m.createdAt === nextList[i]?.createdAt &&
                m.meta?.aborted === nextList[i]?.meta?.aborted,
            )
          ) {
            return prev;
          }
          return nextList;
        });
        syncSegmentPaginationState(roomId, seg, topicSummary);
      };

      // Instant 0ms hydration from in-memory LRU cache when switching back to a visited room
      let hydratedFromCache = false;
      const prevCached = !segmentId ? roomMessagesCacheRef.current.get(roomId) : undefined;
      if (prevCached) {
        hydratedFromCache = true;
        applySegment(prevCached, true);
      }

      const freshSeg = await api.getMessages(roomId, segmentId, { limit: 50 });
      let effectiveSeg = freshSeg;
      // Preserve already-loaded older messages for the same room so reading anchors above the
      // latest 50-item window never vanish during background refresh or room re-entry
      if (!segmentId && prevCached && freshSeg.messages.length > 0 && prevCached.messages.length > freshSeg.messages.length) {
        const firstNewId = freshSeg.messages[0]?.id;
        const overlapIdx = firstNewId ? prevCached.messages.findIndex((m) => m.id === firstNewId) : -1;
        if (overlapIdx > 0) {
          const incomingIds = new Set(freshSeg.messages.map((m) => m.id));
          const olderPrefix = prevCached.messages
            .slice(0, overlapIdx)
            .filter((m) => !incomingIds.has(m.id));
          if (olderPrefix.length > 0) {
            effectiveSeg = {
              ...freshSeg,
              messages: [...olderPrefix, ...freshSeg.messages],
              hasMoreOlder: prevCached.hasMoreOlder,
              nextBeforeTs: prevCached.nextBeforeTs,
              nextBeforeId: prevCached.nextBeforeId,
              previousSegmentId: prevCached.previousSegmentId,
            };
          }
        }
      }
      if (!segmentId) {
        cacheRoomSegmentWindow(roomId, effectiveSeg);
      }
      if (seq !== loadSeqRef.current) return null;
      applySegment(effectiveSeg, hydratedFromCache);
      if (!segmentId) {
        bumpRoomFreshVersion(roomId);
      }
      return effectiveSeg;
    },
    [cacheRoomSegmentWindow, syncSegmentPaginationState, bumpRoomFreshVersion],
  );

  // Connect global backend-authoritative Squad Pipeline SSE (100% refresh-decoupled)
  useEffect(() => {
    if (!lanReady) return;
    return connectSquadBackendSync({
      onHydrated: ({ liveFlows }) => {
        const prevLiveIds = prevSquadLiveGroupIdsRef.current;
        const nextLiveIds = new Set(Object.keys(liveFlows));
        prevSquadLiveGroupIdsRef.current = nextLiveIds;
        setLiveSquadFlowsByGroup(liveFlows);
        const rid = draftModeRef.current ? "" : activeRoomIdRef.current;
        setPausedSquadRecord(rid ? getPausedSquadRecordForRoom(rid) : null);
        if (
          rid &&
          prevLiveIds.has(rid) &&
          !nextLiveIds.has(rid) &&
          activeRailRef.current === "chats" &&
          !nextSegIdRef.current
        ) {
          invalidateRoomMessagesCache(rid);
          void loadRoomMessages(rid).catch(() => {});
        }
      },
      onRoomUpdated: (updatedRoom) => {
        getUiActions().applyExternalRoomUpdated(updatedRoom);
      },
      onGroupMessagesUpdated: (groupRoomId) => {
        invalidateRoomMessagesCache(groupRoomId);
        if (
          activeRailRef.current === "chats" &&
          !draftModeRef.current &&
          activeRoomIdRef.current === groupRoomId &&
          !nextSegIdRef.current
        ) {
          void loadRoomMessages(groupRoomId).catch(() => {});
        }
      },
      onNotice: (message, roomId) => {
        appendSystemNotice(message, roomId);
      },
    });
  }, [lanReady, invalidateRoomMessagesCache, loadRoomMessages, appendSystemNotice]);

  // Sync unified squad pipeline live snapshots & paused micro-control state
  useEffect(() => {
    const syncPausedForCurrent = () => {
      const rid = draftModeRef.current ? "" : activeRoomIdRef.current;
      setPausedSquadRecord(rid ? getPausedSquadRecordForRoom(rid) : null);
    };

    syncPausedForCurrent();
    const allLive = getAllSquadLiveFlows();
    if (Object.keys(allLive).length > 0) {
      setLiveSquadFlowsByGroup((prev) => ({ ...prev, ...allLive }));
    }
    if (!draftMode && activeRoomId) {
      const existingLive = getSquadLiveFlow(activeRoomId);
      if (existingLive) {
        setLiveSquadFlowsByGroup((prev) => ({ ...prev, [activeRoomId]: existingLive }));
      }
    }

    const unsubLive = subscribeSquadLiveFlow(({ groupRoomId, snapshot }) => {
      setLiveSquadFlowsByGroup((prev) => {
        if (!snapshot) {
          if (!(groupRoomId in prev)) return prev;
          const copy = { ...prev };
          delete copy[groupRoomId];
          return copy;
        }
        return { ...prev, [groupRoomId]: snapshot };
      });
    });

    const unsubProgress = subscribeSquadProgress(() => {
      syncPausedForCurrent();
    });

    return () => {
      unsubLive();
      unsubProgress();
    };
  }, [activeRoomId, draftMode]);

  return { loadRoomMessages };
}
