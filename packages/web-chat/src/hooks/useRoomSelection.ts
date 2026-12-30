import { startTransition, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type ChatMessage, type ExecutionStep, type InteractivePromptPayload, type PendingApprovalRequest, type Persona, type SegmentResponse, type VirtualRoom } from "../api";
import { type LiveReviewState } from "../components/GroupReviewStage";
import { type LiveTaskPlanState } from "../components/TaskPlanTray";
import { type RoomLiveTurnSnapshot } from "../hooks/useTurnStopControl";
import { type LiveRoomTurnStatus, type UnreadRoomStatus } from "../utils/room-status";
import { findLastPersistedMessageId, type UnreadEntrySignal } from "../utils/scroll-anchor";
import { type RailSectionId } from "../workspace-state";

export interface UseRoomSelectionOptions {
  activeRoomId: string;
  activeTurnRoomIdRef: RefObject<string>;
  activeTurnRunIdRef: RefObject<string>;
  backgroundRunningRoomIdsRef: RefObject<string[]>;
  clearUnreadRoomStatus: (roomId: string) => void;
  detachForegroundTurnToBackground: () => void;
  draftMode: boolean;
  handleCollapseRightPane: () => void;
  isPreviewOpen: boolean;
  liveRoomRunIdsRef: RefObject<Record<string, string>>;
  liveRoomTurnStatusesRef: RefObject<Record<string, LiveRoomTurnStatus>>;
  loadComposerDraftForKey: (draftKey: string) => void;
  messages: ChatMessage[];
  messagesRoomId: string;
  pendingRoomNoticesRef: RefObject<Record<string, ChatMessage[]>>;
  pendingSegmentRestoreRef: RefObject<{ roomId: string; segmentId: string; segmentTopic?: string; messageId?: string; } | null>;
  recordRoomLastSeen: (roomId: string, msgId: string) => void;
  reviewRunning: boolean;
  roomLiveTurnCacheRef: RefObject<Map<string, RoomLiveTurnSnapshot>>;
  roomMessagesCacheRef: RefObject<Map<string, SegmentResponse>>;
  rooms: VirtualRoom[];
  sending: boolean;
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setHasMoreOlderMessages: Dispatch<SetStateAction<boolean>>;
  setLiveInteractivePrompt: Dispatch<SetStateAction<{ roomId: string; prompt: InteractivePromptPayload; } | null>>;
  setLiveReview: Dispatch<SetStateAction<LiveReviewState | null>>;
  setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setMessagesRoomId: Dispatch<SetStateAction<string>>;
  setMobileSidebarOpen: Dispatch<SetStateAction<boolean>>;
  setNextSegId: Dispatch<SetStateAction<string | null>>;
  setOlderCursor: Dispatch<SetStateAction<{ beforeTs: number; beforeId: string | null; } | null>>;
  setOldestPrevSegId: Dispatch<SetStateAction<string | null>>;
  setPendingApprovals: Dispatch<SetStateAction<PendingApprovalRequest[]>>;
  setPreferredSquadGroupId: Dispatch<SetStateAction<string | null>>;
  setReviewRunning: Dispatch<SetStateAction<boolean>>;
  setRightDrawerExpanded: Dispatch<SetStateAction<boolean>>;
  setRightPaneOpen: Dispatch<SetStateAction<boolean>>;
  setSending: Dispatch<SetStateAction<boolean>>;
  setShowSearch: Dispatch<SetStateAction<boolean>>;
  setShowSummaryBaton: Dispatch<SetStateAction<boolean>>;
  setStopping: Dispatch<SetStateAction<boolean>>;
  setStreamingPersona: Dispatch<SetStateAction<Persona | null>>;
  setStreamingStartedAt: Dispatch<SetStateAction<number | null>>;
  setStreamingSteps: Dispatch<SetStateAction<ExecutionStep[]>>;
  setStreamingText: Dispatch<SetStateAction<string>>;
  setUnreadEntrySignal: Dispatch<SetStateAction<UnreadEntrySignal | null>>;
  setViewingSegmentId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentRoomId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentTopic: Dispatch<SetStateAction<string | undefined>>;
  syncSegmentPaginationState: (roomId: string, seg: SegmentResponse, topicSummary?: string) => void;
  triggerUnreadEntryForRoom: (roomId: string, requireFreshFetch?: boolean) => void;
  unreadRoomStatusesRef: RefObject<Record<string, UnreadRoomStatus>>;
  userNavigatedDuringBootRef: RefObject<boolean>;
  viewportWidth: number;
}

/**
 * 房间切换主入口（handleSelectRoom，普通箭头函数，自 App.tsx 整块外迁，P6-Q14）：
 * 函数体逐字搬移。入参含 detachForegroundTurnToBackground（由 useTurnStopControl 提供，声明在本段之后），
 * 故调用点顺延到 useTurnStopControl(...) 调用之后；App 中对 handleSelectRoom 的引用全部位于函数体 / 末尾 JSX 内，延迟执行无 TDZ 风险。
 */
export function useRoomSelection(options: UseRoomSelectionOptions) {
  const { activeRoomId, activeTurnRoomIdRef, activeTurnRunIdRef, backgroundRunningRoomIdsRef, clearUnreadRoomStatus, detachForegroundTurnToBackground, draftMode, handleCollapseRightPane, isPreviewOpen, liveRoomRunIdsRef, liveRoomTurnStatusesRef, loadComposerDraftForKey, messages, messagesRoomId, pendingRoomNoticesRef, pendingSegmentRestoreRef, recordRoomLastSeen, reviewRunning, roomLiveTurnCacheRef, roomMessagesCacheRef, rooms, sending, setActiveRail, setActiveRoomId, setDraftMode, setDraftNotices, setHasMoreOlderMessages, setLiveInteractivePrompt, setLiveReview, setLiveTaskPlan, setMessages, setMessagesRoomId, setMobileSidebarOpen, setNextSegId, setOlderCursor, setOldestPrevSegId, setPendingApprovals, setPreferredSquadGroupId, setReviewRunning, setRightDrawerExpanded, setRightPaneOpen, setSending, setShowSearch, setShowSummaryBaton, setStopping, setStreamingPersona, setStreamingStartedAt, setStreamingSteps, setStreamingText, setUnreadEntrySignal, setViewingSegmentId, setViewingSegmentRoomId, setViewingSegmentTopic, syncSegmentPaginationState, triggerUnreadEntryForRoom, unreadRoomStatusesRef, userNavigatedDuringBootRef, viewportWidth } = options;

  const handleSelectRoom = (roomId: string) => {
    const wasUnread = Boolean(unreadRoomStatusesRef.current[roomId]);
    if (roomId === activeRoomId && !draftMode) {
      setActiveRail("chats");
      if (wasUnread) {
        triggerUnreadEntryForRoom(roomId);
      }
      clearUnreadRoomStatus(roomId);
      setMobileSidebarOpen(false);
      if (viewportWidth < 680 && isPreviewOpen) {
        handleCollapseRightPane();
      }
      return;
    }
    if (
      activeRoomId &&
      messagesRoomId === activeRoomId &&
      messages.length > 0 &&
      !unreadRoomStatusesRef.current[activeRoomId]
    ) {
      const lastPersistedId = findLastPersistedMessageId(messages);
      if (lastPersistedId) {
        recordRoomLastSeen(activeRoomId, lastPersistedId);
      }
    }
    if (sending || reviewRunning) {
      detachForegroundTurnToBackground();
    }
    userNavigatedDuringBootRef.current = true;
    pendingSegmentRestoreRef.current = null;
    setActiveRail("chats");
    if (wasUnread) {
      triggerUnreadEntryForRoom(roomId, true);
    } else {
      setUnreadEntrySignal(null);
    }
    clearUnreadRoomStatus(roomId);
    setDraftMode(false);
    setDraftNotices([]);
    const cachedSeg = roomMessagesCacheRef.current.get(roomId);
    const isStillRunning =
      Boolean(liveRoomTurnStatusesRef.current[roomId]) ||
      backgroundRunningRoomIdsRef.current.includes(roomId) ||
      Boolean(liveRoomRunIdsRef.current[roomId]);
    const cachedLive = isStillRunning ? roomLiveTurnCacheRef.current.get(roomId) : undefined;
    roomLiveTurnCacheRef.current.delete(roomId);

    const baseCachedMsgs = cachedSeg
      ? (() => {
          const pendingNotices = pendingRoomNoticesRef.current[roomId] || [];
          return pendingNotices.length > 0
            ? [...cachedSeg.messages, ...pendingNotices]
            : cachedSeg.messages;
        })()
      : [];
    const optMsg = cachedLive?.optimisticUserMsg;
    const hasOptAlready = optMsg
      ? baseCachedMsgs.some(
          (m) =>
            m.id === optMsg.id ||
            (m.role === "user" && m.content.trim() === optMsg.content.trim()),
        )
      : true;
    const hydratedCachedMsgs =
      optMsg && !hasOptAlready ? [...baseCachedMsgs, optMsg] : baseCachedMsgs;

    if (cachedLive) {
      activeTurnRoomIdRef.current = roomId;
      activeTurnRunIdRef.current = cachedLive.runId;
    }
    startTransition(() => {
      if (cachedSeg) {
        setMessagesRoomId(roomId);
        setMessages(hydratedCachedMsgs);
        syncSegmentPaginationState(roomId, cachedSeg);
      } else {
        setMessagesRoomId(roomId);
        setMessages(optMsg ? [optMsg] : []);
        setViewingSegmentRoomId(null);
        setOldestPrevSegId(null);
        setHasMoreOlderMessages(false);
        setOlderCursor(null);
        setNextSegId(null);
        setViewingSegmentId(null);
        setViewingSegmentTopic(undefined);
      }
      setActiveRoomId(roomId);
      if (cachedLive) {
        setStopping(false);
        if (cachedLive.kind === "group_review") {
          setSending(false);
          setReviewRunning(true);
          setLiveReview(cachedLive.review);
          setStreamingText("");
          setStreamingSteps([]);
          setPendingApprovals([]);
          setStreamingPersona(null);
          setStreamingStartedAt(null);
          setLiveTaskPlan(null);
          setLiveInteractivePrompt(null);
        } else {
          setReviewRunning(false);
          setLiveReview(null);
          setSending(true);
          setStreamingStartedAt(cachedLive.startedAt || Date.now());
          setStreamingSteps(cachedLive.steps);
          setStreamingText(cachedLive.text);
          setStreamingPersona(cachedLive.persona);
          setPendingApprovals(cachedLive.pendingApprovals);
          setLiveTaskPlan(cachedLive.plan);
          setLiveInteractivePrompt(cachedLive.interactivePrompt);
        }
      } else {
        setLiveReview(null);
      }
    });
    setShowSummaryBaton(false);
    setShowSearch(false);
    setMobileSidebarOpen(false);
    setRightDrawerExpanded(false);
    if (viewportWidth < 680 && isPreviewOpen) {
      setRightPaneOpen(false);
    }
    const nextRoomObj = rooms.find((r) => r.id === roomId);
    if (nextRoomObj && (nextRoomObj.kind === "group" || nextRoomObj.personas.length > 1)) {
      setPreferredSquadGroupId(nextRoomObj.id);
    }
    loadComposerDraftForKey(roomId);
  };

  return { handleSelectRoom };
}
