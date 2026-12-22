import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatMessage, type ExecutionStep, type InteractivePromptPayload, type PendingApprovalRequest, type Persona, type SegmentResponse, type TaskPlanStep, type VirtualRoom } from "../api";
import { type LiveReviewState } from "../components/GroupReviewStage";
import { type LiveTaskPlanState } from "../components/TaskPlanTray";
import { getActiveSquadGroupForRoom, stopSquadFlowByRoom, type SquadLiveFlowSnapshot } from "../plugins/squad-board";
import { type LiveRoomTurnStatus } from "../utils/room-status";

export interface UseTurnStopControlOptions {
  activeRoomId: string;
  activeRoomIdRef: RefObject<string>;
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  activeTurnRunIdRef: RefObject<string>;
  clearStopFallbackTimer: () => void;
  detachedStreamsRef: RefObject<WeakSet<AbortController>>;
  draftMode: boolean;
  finalizeLiveTaskPlan: (roomId: string, phase: "completing" | "stopped", fallbackSteps?: TaskPlanStep[]) => void;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  liveForegroundRef: RefObject<{ sending: boolean; reviewRunning: boolean; streamingText: string; streamingSteps: ExecutionStep[]; pendingApprovals: PendingApprovalRequest[]; streamingPersona: Persona | null; streamingStartedAt: number | null; liveTaskPlan: LiveTaskPlanState | null; liveInteractivePrompt: { roomId: string; prompt: InteractivePromptPayload; } | null; liveReview: LiveReviewState | null; }>;
  liveRoomRunIdsRef: RefObject<Record<string, string>>;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  messagesRef: RefObject<ChatMessage[]>;
  reviewRunning: boolean;
  roomLiveTurnCacheRef: RefObject<Map<string, RoomLiveTurnSnapshot>>;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
  setBackgroundRunningRoomIds: Dispatch<SetStateAction<string[]>>;
  setLiveInteractivePrompt: Dispatch<SetStateAction<{ roomId: string; prompt: InteractivePromptPayload; } | null>>;
  setLiveReview: Dispatch<SetStateAction<LiveReviewState | null>>;
  setLiveRoomTurnStatuses: Dispatch<SetStateAction<Record<string, LiveRoomTurnStatus>>>;
  setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>>;
  setPendingApprovals: Dispatch<SetStateAction<PendingApprovalRequest[]>>;
  setReviewRunning: Dispatch<SetStateAction<boolean>>;
  setSending: Dispatch<SetStateAction<boolean>>;
  setStopping: Dispatch<SetStateAction<boolean>>;
  setStreamingPersona: Dispatch<SetStateAction<Persona | null>>;
  setStreamingStartedAt: Dispatch<SetStateAction<number | null>>;
  setStreamingSteps: Dispatch<SetStateAction<ExecutionStep[]>>;
  setStreamingText: Dispatch<SetStateAction<string>>;
  steerCancelledByStopRef: RefObject<boolean>;
  steerInterruptInProgressRef: RefObject<boolean>;
  stopFallbackTimerRef: RefObject<number | null>;
  stopping: boolean;
}

/**
 * 前台回合停止 / 转后台域（自 App.tsx 整块外迁，P6-Q1）：
 * detachForegroundTurnToBackground + handleStopGeneration（均为 useCallback，逐字搬移，依赖数组原样保留）。
 * 调用点落在原 handleStopGeneration 处（晚于 activeSquadLiveFlow 等入参声明）。
 * RoomLiveTurnSnapshot 接口自 App.tsx 原样搬出并导出（App.tsx 改为 type import）。
 */
export function useTurnStopControl(options: UseTurnStopControlOptions) {
  const { activeRoomId, activeRoomIdRef, activeSquadLiveFlow, activeStreamAbortRef, activeTurnRoomIdRef, activeTurnRunIdRef, clearStopFallbackTimer, detachedStreamsRef, draftMode, finalizeLiveTaskPlan, invalidateRoomMessagesCache, liveForegroundRef, liveRoomRunIdsRef, loadRoomMessages, messagesRef, reviewRunning, roomLiveTurnCacheRef, selectedRoom, sending, setBackgroundRunningRoomIds, setLiveInteractivePrompt, setLiveReview, setLiveRoomTurnStatuses, setLiveTaskPlan, setPendingApprovals, setReviewRunning, setSending, setStopping, setStreamingPersona, setStreamingStartedAt, setStreamingSteps, setStreamingText, steerCancelledByStopRef, steerInterruptInProgressRef, stopFallbackTimerRef, stopping } = options;

  const handleStopGeneration = useCallback(() => {
    const roomIdToAbort =
      activeTurnRoomIdRef.current || (!draftMode && selectedRoom ? activeRoomId : "");
    const activeSquadMatch = roomIdToAbort ? getActiveSquadGroupForRoom(roomIdToAbort) : null;
    const isSquadOnlyRunning = Boolean(activeSquadLiveFlow) || Boolean(activeSquadMatch);

    if (steerInterruptInProgressRef.current) {
      // User explicitly hit Stop while a mid-flight steer handoff was waiting for Turn 1 settlement:
      // cancel the pending Turn 2 launch and keep the room cleanly stopped.
      steerCancelledByStopRef.current = true;
      setStopping(true);
      if (activeSquadMatch) {
        stopSquadFlowByRoom(roomIdToAbort, activeSquadMatch.role);
      }
      if (roomIdToAbort) {
        api.abortRoomTurn(roomIdToAbort).catch(() => {});
      }
      return;
    }

    if ((!sending && !reviewRunning && !isSquadOnlyRunning) || stopping) return;

    // 1. Unified Squad Flow Master/Micro Stop: halts active backend member turn & freezes entire pipeline
    if (activeSquadMatch) {
      stopSquadFlowByRoom(roomIdToAbort, activeSquadMatch.role);
      if (!sending && !reviewRunning) {
        // Pure group-level squad pipeline stop completes synchronously with 0ms UI feedback
        setStopping(false);
        return;
      }
    }

    setStopping(true);
    const runIdToAbort = activeTurnRunIdRef.current;
    if (roomIdToAbort) {
      finalizeLiveTaskPlan(roomIdToAbort, "stopped");
    }

    if (roomIdToAbort || runIdToAbort) {
      const abortReq = roomIdToAbort
        ? api.abortRoomTurn(roomIdToAbort)
        : api.abortRun(runIdToAbort);
      abortReq.catch(() => {
        activeStreamAbortRef.current?.abort();
      });
      // Safety net: if SSE doesn't close gracefully within 1.5s, force-close client fetch & sync state;
      // if still stuck after 3.5s, unlock the Stop button & sending state so the UI never deadlocks.
      clearStopFallbackTimer();
      stopFallbackTimerRef.current = window.setTimeout(() => {
        activeStreamAbortRef.current?.abort();
        if (roomIdToAbort) {
          invalidateRoomMessagesCache(roomIdToAbort);
          loadRoomMessages(roomIdToAbort).catch(() => {});
        }
        stopFallbackTimerRef.current = window.setTimeout(() => {
          setStopping(false);
          setSending(false);
          setReviewRunning(false);
        }, 2000);
      }, 1500);
    } else {
      activeStreamAbortRef.current?.abort();
    }
  }, [
    sending,
    reviewRunning,
    activeSquadLiveFlow,
    stopping,
    draftMode,
    selectedRoom,
    activeRoomId,
    clearStopFallbackTimer,
    invalidateRoomMessagesCache,
    loadRoomMessages,
    finalizeLiveTaskPlan,
  ]);

  const detachForegroundTurnToBackground = useCallback(() => {
    const fg = liveForegroundRef.current;
    if (!fg.sending && !fg.reviewRunning) return;
    const runningRoomId = activeTurnRoomIdRef.current || activeRoomIdRef.current;
    const runningRunId = activeTurnRunIdRef.current || (runningRoomId ? liveRoomRunIdsRef.current[runningRoomId] || "" : "");
    const streamCtrl = activeStreamAbortRef.current;

    if (runningRoomId && (fg.sending || fg.reviewRunning)) {
      const bgState: LiveRoomTurnStatus =
        fg.pendingApprovals.length > 0 ? "waiting_approval" : "typing";
      setLiveRoomTurnStatuses((prev) =>
        prev[runningRoomId] === bgState ? prev : { ...prev, [runningRoomId]: bgState },
      );
      setBackgroundRunningRoomIds((prev) =>
        prev.includes(runningRoomId) ? prev : [...prev, runningRoomId],
      );
      const currentMsgs = messagesRef.current;
      const optimisticUserMsg = [...currentMsgs]
        .reverse()
        .find(
          (m) =>
            m.role === "user" &&
            (m.id.startsWith("temp_") || m.id.startsWith("reattach_temp_")),
        );
      roomLiveTurnCacheRef.current.set(runningRoomId, {
        kind: fg.reviewRunning ? "group_review" : "chat",
        runId: runningRunId,
        startedAt: fg.streamingStartedAt,
        steps: fg.streamingSteps,
        text: fg.streamingText,
        plan: fg.liveTaskPlan && fg.liveTaskPlan.roomId === runningRoomId ? fg.liveTaskPlan : null,
        persona: fg.streamingPersona,
        pendingApprovals: fg.pendingApprovals,
        interactivePrompt:
          fg.liveInteractivePrompt && fg.liveInteractivePrompt.roomId === runningRoomId
            ? fg.liveInteractivePrompt
            : null,
        review: fg.liveReview,
        ...(optimisticUserMsg ? { optimisticUserMsg } : {}),
      });
    }

    clearStopFallbackTimer();
    if (streamCtrl) {
      detachedStreamsRef.current.add(streamCtrl);
      activeStreamAbortRef.current = null;
      streamCtrl.abort();
    }
    activeTurnRoomIdRef.current = "";
    activeTurnRunIdRef.current = "";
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

  return { detachForegroundTurnToBackground, handleStopGeneration };
}

// 自 App.tsx 原样搬出并导出，供 App.tsx 与 hook 共用（RoomLiveTurnSnapshot）
export interface RoomLiveTurnSnapshot {
  kind: "chat" | "group_review";
  runId: string;
  startedAt: number | null;
  steps: ExecutionStep[];
  text: string;
  plan: LiveTaskPlanState | null;
  persona: Persona | null;
  pendingApprovals: PendingApprovalRequest[];
  interactivePrompt: { roomId: string; prompt: InteractivePromptPayload } | null;
  review: LiveReviewState | null;
  optimisticUserMsg?: ChatMessage;
}
