import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type ChatAttachment, type ChatMessage, type ExecutionStep, type InteractivePromptPayload, type PendingApprovalRequest, type PermissionProfilePreset, type Persona } from "../api";
import { type LiveReviewState } from "../components/GroupReviewStage";
import { type LiveTaskPlanState } from "../components/TaskPlanTray";
import { type RoomLiveTurnSnapshot } from "../hooks/useTurnStopControl";
import { CHAT_INFO_TAB_ID } from "../plugins/right-pane-tabs";
import { DRAFT_FALLBACK_KEY, readDraftAttachments, readDraftText } from "../utils/composer-drafts";
import { type RailSectionId } from "../workspace-state";

export interface UseDraftTurnStartOptions {
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  activeTurnRunIdRef: RefObject<string>;
  clearStopFallbackTimer: () => void;
  detachedStreamsRef: RefObject<WeakSet<AbortController>>;
  detachForegroundTurnToBackground: () => void;
  draftAttachmentsMemoryRef: RefObject<Record<string, ChatAttachment[]>>;
  draftTextMemoryRef: RefObject<Record<string, string>>;
  handleCloseRightTab: (tabId: string) => void;
  isPreviewOpen: boolean;
  pendingSegmentRestoreRef: RefObject<{ roomId: string; segmentId: string; segmentTopic?: string; messageId?: string; } | null>;
  reattachAbortRef: RefObject<AbortController | null>;
  reviewRunning: boolean;
  roomLiveTurnCacheRef: RefObject<Map<string, RoomLiveTurnSnapshot>>;
  sending: boolean;
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setAttachments: Dispatch<SetStateAction<ChatAttachment[]>>;
  setDraftAuthPreset: Dispatch<SetStateAction<PermissionProfilePreset | null>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setDraftTextForKey: (draftKey: string, val: string) => void;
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
  setViewingSegmentId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentRoomId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentTopic: Dispatch<SetStateAction<string | undefined>>;
  userNavigatedDuringBootRef: RefObject<boolean>;
  viewportWidth: number;
}

/**
 * 草稿态开场 / 清空前台回合影（自 App.tsx 整块外迁，P6-Q17）：
 * clearForegroundTurnState（27 行 useCallback）+ handleStartDraft（33 行普通箭头函数），逐字搬移，依赖数组原样保留。
 * 入参含 detachForegroundTurnToBackground（由 useTurnStopControl 提供，声明在本段之后），故调用点顺延到 useTurnStopControl(...) 调用之后。
 */
export function useDraftTurnStart(options: UseDraftTurnStartOptions) {
  const { activeStreamAbortRef, activeTurnRoomIdRef, activeTurnRunIdRef, clearStopFallbackTimer, detachedStreamsRef, detachForegroundTurnToBackground, draftAttachmentsMemoryRef, draftTextMemoryRef, handleCloseRightTab, isPreviewOpen, pendingSegmentRestoreRef, reattachAbortRef, reviewRunning, roomLiveTurnCacheRef, sending, setActiveRail, setActiveRoomId, setAttachments, setDraftAuthPreset, setDraftMode, setDraftNotices, setDraftTextForKey, setHasMoreOlderMessages, setLiveInteractivePrompt, setLiveReview, setLiveTaskPlan, setMessages, setMessagesRoomId, setMobileSidebarOpen, setNextSegId, setOlderCursor, setOldestPrevSegId, setPendingApprovals, setReviewRunning, setRightDrawerExpanded, setRightPaneOpen, setSending, setShowSearch, setShowSummaryBaton, setStopping, setStreamingPersona, setStreamingStartedAt, setStreamingSteps, setStreamingText, setViewingSegmentId, setViewingSegmentRoomId, setViewingSegmentTopic, userNavigatedDuringBootRef, viewportWidth } = options;

  const clearForegroundTurnState = useCallback(() => {
    const streamCtrl = activeStreamAbortRef.current;
    clearStopFallbackTimer();
    if (streamCtrl) {
      detachedStreamsRef.current.add(streamCtrl);
      activeStreamAbortRef.current = null;
      streamCtrl.abort();
    }
    if (reattachAbortRef.current) {
      reattachAbortRef.current.abort();
      reattachAbortRef.current = null;
    }
    activeTurnRoomIdRef.current = "";
    activeTurnRunIdRef.current = "";
    roomLiveTurnCacheRef.current.clear();
    setSending(false);
    setReviewRunning(false);
    setLiveReview(null);
    setStopping(false);
    setStreamingText("");
    setStreamingSteps([]);
    setPendingApprovals([]);
    setStreamingPersona(null);
    setStreamingStartedAt(null);
    setLiveTaskPlan(null);
    setLiveInteractivePrompt(null);
  }, [clearStopFallbackTimer]);


  const handleStartDraft = (prefillText = "", options?: { skipDetach?: boolean }) => {
    if (!options?.skipDetach && (sending || reviewRunning)) {
      detachForegroundTurnToBackground();
    }
    userNavigatedDuringBootRef.current = true;
    pendingSegmentRestoreRef.current = null;
    setActiveRail("chats");
    setDraftMode(true);
    setDraftAuthPreset(null);
    setActiveRoomId("");
    setMessagesRoomId("");
    setMessages([]);
    setDraftNotices([]);
    setOldestPrevSegId(null);
    setHasMoreOlderMessages(false);
    setOlderCursor(null);
    setNextSegId(null);
    setViewingSegmentRoomId(null);
    setViewingSegmentId(null);
    setViewingSegmentTopic(undefined);
    setLiveReview(null);
    const nextText = prefillText || readDraftText(DRAFT_FALLBACK_KEY, draftTextMemoryRef.current);
    setDraftTextForKey(DRAFT_FALLBACK_KEY, nextText);
    setAttachments(readDraftAttachments(DRAFT_FALLBACK_KEY, draftAttachmentsMemoryRef.current));
    handleCloseRightTab(CHAT_INFO_TAB_ID);
    setShowSummaryBaton(false);
    setShowSearch(false);
    setMobileSidebarOpen(false);
    setRightDrawerExpanded(false);
    if (viewportWidth < 680 && isPreviewOpen) {
      setRightPaneOpen(false);
    }
  };

  return { clearForegroundTurnState, handleStartDraft };
}
