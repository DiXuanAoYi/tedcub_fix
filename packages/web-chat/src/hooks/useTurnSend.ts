import { type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, type ChatAttachment, type ChatMessage, type ExecutionStep, type HealthInfo, type LlmSwitchedEvent, type PendingApprovalRequest, type PermissionProfilePreset, type Persona, type SegmentResponse, type TaskPlanStep, type TrailEntry, type TurnTrace, type VirtualRoom } from "../api";
import { type LiveReviewState } from "../components/GroupReviewStage";
import { type LiveTaskPlanState } from "../components/TaskPlanTray";
import { type AppLanguage } from "../i18n";
import { type UiPluginStateMap } from "../plugins";
import { extractGroupReviewFromMessage, extractSquadPlanFromMessage, getActiveSquadGroupForRoom, getPausedSquadRecordForRoom, getSquadDispatchRecord, isAutoConjuredHostPersona, isEphemeralSquadPersona, isShortExecuteConfirmation, pauseSquadFlowForSteer, recordSquadFollowUpForGroup, resolveExplicitMentionInGroupClient, resolveGroupDefaultSpeakerClient, resolveGroupLeadPersonaClient, resolveGroupReviewTargets, type SquadDelegateSpec, type SquadDispatchRunRecord, type SquadLiveFlowSnapshot, type SquadPlanSpec, type SquadRemoveSpec } from "../plugins/squad-board";
import { getComposerDraftKey, isSystemSquadDispatchText } from "../utils/composer-drafts";
import { enqueueOfflineMessage } from "../utils/offline-send-queue";
import { findDirectRoomForPersona, isManagerRoom } from "../utils/manager-registry";
import { type LiveRoomTurnStatus, type UnreadRoomStatus } from "../utils/room-status";
import { requestContextUsageRefresh } from "../utils/context-usage";

export interface UseTurnSendOptions {
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  activeTurnRunIdRef: RefObject<string>;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  applyLlmSwitchedEvent: (ev: LlmSwitchedEvent) => void;
  attachments: ChatAttachment[];
  cacheRoomSegmentWindow: (roomId: string, seg: SegmentResponse) => void;
  clearLastRewindForRoom: (roomId?: string | null) => void;
  clearLiveRoomTurnStatus: (roomId: string) => void;
  clearStopFallbackTimer: () => void;
  clearUnreadRoomStatus: (roomId: string) => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  createClientRunId: () => string;
  detachedStreamsRef: RefObject<WeakSet<AbortController>>;
  draftAuthPreset: PermissionProfilePreset | null;
  finalizeLiveTaskPlan: (roomId: string, phase: "completing" | "stopped", fallbackSteps?: TaskPlanStep[]) => void;
  handleExecuteSquadPlan: (plan: SquadPlanSpec, selectedDelegates: SquadDelegateSpec[], recordKey: string, selectedRemovals?: SquadRemoveSpec[], overrideSourceRoom?: VirtualRoom) => Promise<void>;
  handleResumeSquadFlow: (recordKey: string, mode: "with_latest" | "skip_current") => Promise<void>;
  handleStopGeneration: () => void;
  health: HealthInfo | null;
  inputText: string;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  language: AppLanguage;
  liveRoomRunIdsRef: RefObject<Record<string, string>>;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  loadSeqRef: RefObject<number>;
  markedTerminalRunIdsRef: RefObject<Set<string>>;
  markLiveRoomTurnStarted: (roomId: string, startedAt?: number) => void;
  markUnreadRoomStatus: (roomId: string, status: UnreadRoomStatus) => void;
  messages: ChatMessage[];
  nextSegId: string | null;
  nextSegIdRef: RefObject<string | null>;
  paginationMetaRef: RefObject<{ oldestPrevSegId: string | null; hasMoreOlderMessages: boolean; olderCursor: { beforeTs: number; beforeId: string | null; } | null; }>;
  pausedSquadRecord: SquadDispatchRunRecord | null;
  pendingRoomNoticesRef: RefObject<Record<string, ChatMessage[]>>;
  pendingSegmentRestoreRef: RefObject<{ roomId: string; segmentId: string; segmentTopic?: string; messageId?: string; } | null>;
  reconcileFreshRoomList: (incomingList: VirtualRoom[]) => void;
  recordMarkedRunId: (runId?: string) => void;
  reviewRunning: boolean;
  rooms: VirtualRoom[];
  roomsRef: RefObject<VirtualRoom[]>;
  runParallelGroupReview: (groupRoom: VirtualRoom, topic: string, reviewOptions?: { memberPersonaIds?: string[]; memberFocusById?: Record<string, string>; leadPersonaId?: string; skipTopicMessage?: boolean; }) => Promise<void>;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setBackgroundRunningRoomIds: Dispatch<SetStateAction<string[]>>;
  setDraftAttachmentsForKey: (draftKey: string, nextOrUpdater: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[])) => void;
  setDraftAuthPreset: Dispatch<SetStateAction<PermissionProfilePreset | null>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setDraftTextForKey: (draftKey: string, val: string) => void;
  setLastRewindByRoom: Dispatch<SetStateAction<Record<string, { rewindId: string; removedCount: number; mode?: "after" | "before"; restoredInputText?: string; prevDraftText?: string; prevAttachments?: ChatAttachment[]; }>>>;
  setLiveReview: Dispatch<SetStateAction<LiveReviewState | null>>;
  setLiveRoomTurnStatuses: Dispatch<SetStateAction<Record<string, LiveRoomTurnStatus>>>;
  setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setPendingApprovals: Dispatch<SetStateAction<PendingApprovalRequest[]>>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setReviewRunning: Dispatch<SetStateAction<boolean>>;
  setSending: Dispatch<SetStateAction<boolean>>;
  setStopping: Dispatch<SetStateAction<boolean>>;
  setStreamingPersona: Dispatch<SetStateAction<Persona | null>>;
  setStreamingStartedAt: Dispatch<SetStateAction<number | null>>;
  setStreamingSteps: Dispatch<SetStateAction<ExecutionStep[]>>;
  setStreamingText: Dispatch<SetStateAction<string>>;
  setTraces: Dispatch<SetStateAction<TurnTrace[]>>;
  setTrails: Dispatch<SetStateAction<TrailEntry[]>>;
  setViewingSegmentRoomId: Dispatch<SetStateAction<string | null>>;
  skipNextLoadRoomIdRef: RefObject<string | null>;
  steerCancelledByStopRef: RefObject<boolean>;
  steerInterruptInProgressRef: RefObject<boolean>;
  syncSegmentPaginationState: (roomId: string, seg: SegmentResponse, topicSummary?: string) => void;
  uiPlugins: UiPluginStateMap;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
  upsertStreamStep: (step: ExecutionStep) => void;
  viewingSegmentId: string | null;
  viewingSegmentRoomId: string | null;
  viewingSegmentRoomIdRef: RefObject<string | null>;
}

/**
 * 回合发送主链路（handleSend，普通 async 箭头函数，1000 行，自 App.tsx 整块外迁，P6-Q15）：
 * 函数体逐字搬移。入参中 handleExecuteSquadPlan / handleResumeSquadFlow 在原文件中声明于本段之后，
 * 故调用点顺延到 handleResumeSquadFlow 声明之后；App 中对其余引用（均在所在函数体内延迟执行或末尾 JSX）无 TDZ 风险。
 */
function isLikelyOfflineFetchError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (!(err instanceof TypeError)) return false;
  const msg = err.message || "";
  return /failed to fetch|networkerror|load failed|network request failed/i.test(msg);
}

export function useTurnSend(options: UseTurnSendOptions) {
  const { activeSquadLiveFlow, activeStreamAbortRef, activeTurnRoomIdRef, activeTurnRunIdRef, appendSystemNotice, applyLlmSwitchedEvent, attachments, cacheRoomSegmentWindow, clearLastRewindForRoom, clearLiveRoomTurnStatus, clearStopFallbackTimer, clearUnreadRoomStatus, composerRef, createClientRunId, detachedStreamsRef, draftAuthPreset, finalizeLiveTaskPlan, handleExecuteSquadPlan, handleResumeSquadFlow, handleStopGeneration, health, inputText, invalidateRoomMessagesCache, language, liveRoomRunIdsRef, loadRoomMessages, loadSeqRef, markedTerminalRunIdsRef, markLiveRoomTurnStarted, markUnreadRoomStatus, messages, nextSegId, nextSegIdRef, paginationMetaRef, pausedSquadRecord, pendingRoomNoticesRef, pendingSegmentRestoreRef, reconcileFreshRoomList, recordMarkedRunId, reviewRunning, rooms, roomsRef, runParallelGroupReview, selectedRoom, sending, setActiveRoomId, setBackgroundRunningRoomIds, setDraftAttachmentsForKey, setDraftAuthPreset, setDraftMode, setDraftNotices, setDraftTextForKey, setLastRewindByRoom, setLiveReview, setLiveRoomTurnStatuses, setLiveTaskPlan, setMessages, setPendingApprovals, setPersonas, setReviewRunning, setSending, setStopping, setStreamingPersona, setStreamingStartedAt, setStreamingSteps, setStreamingText, setTraces, setTrails, setViewingSegmentRoomId, skipNextLoadRoomIdRef, steerCancelledByStopRef, steerInterruptInProgressRef, syncSegmentPaginationState, uiPlugins, upsertFreshRoom, upsertStreamStep, viewingSegmentId, viewingSegmentRoomId, viewingSegmentRoomIdRef } = options;

  const handleSend = async (
    overrideText?: string,
    overrideAttachments?: ChatAttachment[],
    overrideRoom?: VirtualRoom,
    options?: {
      forceNewDraft?: boolean;
      fromOfflineQueue?: boolean;
      onOfflineQueueResult?: (ok: boolean, error?: string) => void;
    },
  ) => {
    const text = (overrideText ?? inputText).trim();
    const outgoingAttachments =
      overrideAttachments !== undefined
        ? overrideAttachments.length > 0
          ? [...overrideAttachments]
          : undefined
        : attachments.length > 0
          ? [...attachments]
          : undefined;
    if (!text && !outgoingAttachments) return;

    const forceNewDraft = Boolean(options?.forceNewDraft);
    const targetRoomForTurn = forceNewDraft
      ? null
      : overrideRoom ??
        selectedRoom ??
        (activeTurnRoomIdRef.current
          ? rooms.find((r) => r.id === activeTurnRoomIdRef.current) ?? null
          : null);
    const isDraftTurn = forceNewDraft ? true : overrideRoom ? false : !targetRoomForTurn;
    const sourceDraftKey = getComposerDraftKey(targetRoomForTurn?.id, isDraftTurn);
    const isGroup = Boolean(
      targetRoomForTurn &&
        (targetRoomForTurn.kind === "group" || targetRoomForTurn.personas.length > 1),
    );

    const fromOfflineQueue = Boolean(options?.fromOfflineQueue);
    const onOfflineQueueResult = options?.onOfflineQueueResult;
    const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false;

    if (isBrowserOffline) {
      if (fromOfflineQueue) {
        onOfflineQueueResult?.(false, "offline");
        return;
      }
      enqueueOfflineMessage({
        roomId: isDraftTurn ? null : targetRoomForTurn?.id ?? null,
        roomName: targetRoomForTurn?.name,
        text,
        attachments: outgoingAttachments,
        lastError: "offline",
      });
      if (overrideText === undefined) {
        setDraftTextForKey(sourceDraftKey, "");
      }
      if (overrideAttachments === undefined) {
        setDraftAttachmentsForKey(sourceDraftKey, []);
      }
      appendSystemNotice(
        language === "en"
          ? "Offline — message queued locally and will send automatically once reconnected."
          : "当前处于离线状态 — 消息已暂存至离线队列，联网后将自动补发。",
        isDraftTurn ? undefined : targetRoomForTurn?.id,
      );
      return;
    }

    const isMidFlightInterrupt = sending || reviewRunning || Boolean(activeSquadLiveFlow);
    if (fromOfflineQueue && isMidFlightInterrupt) {
      onOfflineQueueResult?.(false, "busy");
      return;
    }
    let steerContinuation = false;
    let syncedMessagesBeforeSend: ChatMessage[] | null = null;
    let effectiveTargetRoom: VirtualRoom | null = targetRoomForTurn;

    if (isMidFlightInterrupt) {
      if (steerInterruptInProgressRef.current) return;
      if (isDraftTurn || !targetRoomForTurn) {
        // Draft room has no persisted roomId yet; gently stop before retry
        handleStopGeneration();
        return;
      }

      steerInterruptInProgressRef.current = true;
      steerCancelledByStopRef.current = false;
      if (overrideText === undefined) {
        setDraftTextForKey(sourceDraftKey, "");
      }
      if (overrideAttachments === undefined) {
        setDraftAttachmentsForKey(sourceDraftKey, []);
      }
      // Always detach any foreground SSE stream (including member re-attached streams)
      // BEFORE interrupting backend or squad pipeline so stale `onAborted` cannot clobber Turn 2.
      const oldStreamCtrl = activeStreamAbortRef.current;
      if (oldStreamCtrl) {
        detachedStreamsRef.current.add(oldStreamCtrl);
        oldStreamCtrl.abort();
        activeStreamAbortRef.current = null;
      }
      clearStopFallbackTimer();
      if (reviewRunning) {
        setReviewRunning(false);
        setLiveReview(null);
      }
      setStopping(false);

      try {
        const activeSquadMatch = getActiveSquadGroupForRoom(targetRoomForTurn.id);
        if (activeSquadMatch || activeSquadLiveFlow) {
          // Mid-flight append during active Squad pipeline ("断点续传"):
          // Gracefully pause at current node, preserve completed nodes & sync checkpoint to SQLite!
          const steerSource: "group" | "member" =
            activeSquadMatch?.role || (isGroup ? "group" : "member");
          await pauseSquadFlowForSteer(targetRoomForTurn.id, steerSource, text);
          steerContinuation = true;
          try {
            const freshRoomRes = await api.getRoom(targetRoomForTurn.id);
            effectiveTargetRoom = freshRoomRes.room;
            upsertFreshRoom(freshRoomRes.room);
            const freshSeg = await api.getMessages(targetRoomForTurn.id);
            syncedMessagesBeforeSend = freshSeg.messages;
          } catch {
            // continue with current state
          }
        } else {
          // Mid-flight append during single-agent or parallel review turn:
          // Await backend abort settlement (preserving Turn 1's user prompt and any partial reply!),
          // then seamlessly launch Turn 2 as a merged continuation.
          await api
            .abortRoomTurn(targetRoomForTurn.id, {
              reason: "user_append_steer",
              keepUserMessage: true,
              wait: true,
            })
            .catch(() => {});
          steerContinuation = true;
          try {
            const freshSeg = await api.getMessages(targetRoomForTurn.id);
            syncedMessagesBeforeSend = freshSeg.messages;
          } catch {
            // continue with current messages
          }
        }
      } finally {
        steerInterruptInProgressRef.current = false;
      }

      if (steerCancelledByStopRef.current) {
        steerCancelledByStopRef.current = false;
        activeTurnRoomIdRef.current = "";
        activeTurnRunIdRef.current = "";
        setSending(false);
        setStopping(false);
        setStreamingText("");
        setStreamingSteps([]);
        setPendingApprovals([]);
        setStreamingPersona(null);
        setStreamingStartedAt(null);
        if (syncedMessagesBeforeSend) {
          setMessages(syncedMessagesBeforeSend);
          invalidateRoomMessagesCache(targetRoomForTurn.id);
        } else {
          await loadRoomMessages(targetRoomForTurn.id).catch(() => {});
        }
        if (overrideText === undefined && text) {
          setDraftTextForKey(sourceDraftKey, text);
        }
        if (overrideAttachments === undefined && outgoingAttachments?.length) {
          setDraftAttachmentsForKey(sourceDraftKey, outgoingAttachments);
        }
        return;
      }
    }

    // Natural chat/voice confirmation shortcut: if the last assistant message has an unexecuted
    // SquadDispatchCard and the user replies with a short confirmation ("开始" / "继续" / "go"),
    // immediately execute that pending Task Map plan instead of wasting an LLM turn on plain text!
    if (
      !isMidFlightInterrupt &&
      !isDraftTurn &&
      effectiveTargetRoom &&
      uiPlugins["squad-board"] &&
      !outgoingAttachments &&
      isShortExecuteConfirmation(text)
    ) {
      const lastNonSystem = [...messages]
        .reverse()
        .find((m) => m.role === "user" || m.role === "assistant");
      if (lastNonSystem?.role === "assistant") {
        const parsedPending = extractSquadPlanFromMessage(lastNonSystem.content, language);
        const pendingRecordKey = `${effectiveTargetRoom.id}:${lastNonSystem.id}`;
        if (parsedPending.plan && !getSquadDispatchRecord(pendingRecordKey)) {
          if (overrideText === undefined) {
            setDraftTextForKey(sourceDraftKey, "");
          }
          try {
            const recRes = await api.recordRoomMessage(effectiveTargetRoom.id, {
              role: "user",
              content: text,
            });
            clearLastRewindForRoom(effectiveTargetRoom.id);
            reconcileFreshRoomList(recRes.rooms);
            invalidateRoomMessagesCache(effectiveTargetRoom.id);
            await loadRoomMessages(effectiveTargetRoom.id).catch(() => {});
            await handleExecuteSquadPlan(
              parsedPending.plan,
              parsedPending.plan.delegates,
              pendingRecordKey,
              parsedPending.plan.removeMembers,
              recRes.room,
            );
            return;
          } catch {
            // Fall through to normal send if shortcut fails
          }
        }
      }
    }

    // Short natural-language breakpoint resume shortcut: when a squad pipeline is paused/halted
    // in this group and the user simply says "继续 / 接着做 / 继续推进 / resume" (with no new
    // requirement or attachments), resume directly from the exact breakpoint without re-running
    // already-completed nodes!
    if (
      !isDraftTurn &&
      effectiveTargetRoom &&
      isGroup &&
      !outgoingAttachments?.length
    ) {
      const normalizedResumeCmd = text
        .trim()
        .replace(/[！!。.,，？?~～\s]+/g, "")
        .toLowerCase();
      const isPureBreakpointResumeCmd =
        /^(继续|接着做|接着干|继续做|继续干|继续推进|继续执行|往下推进|往下做|接着往下推|接着往下做|继续后续|继续后续流程|恢复流程|断点续传|重试|continue|resume|proceed|retry)$/.test(
          normalizedResumeCmd,
        );
      if (isPureBreakpointResumeCmd) {
        const pausedForResume =
          pausedSquadRecord?.groupRoomId === effectiveTargetRoom.id
            ? pausedSquadRecord
            : getPausedSquadRecordForRoom(effectiveTargetRoom.id);
        if (pausedForResume?.groupRoomId === effectiveTargetRoom.id) {
          if (overrideText === undefined) {
            setDraftTextForKey(sourceDraftKey, "");
          }
          try {
            const recRes = await api.recordRoomMessage(effectiveTargetRoom.id, {
              role: "user",
              content: text,
            });
            clearLastRewindForRoom(effectiveTargetRoom.id);
            reconcileFreshRoomList(recRes.rooms);
            invalidateRoomMessagesCache(effectiveTargetRoom.id);
            await loadRoomMessages(effectiveTargetRoom.id).catch(() => {});
            await handleResumeSquadFlow(pausedForResume.key, "with_latest");
            return;
          } catch {
            // Fall through to normal send if shortcut fails
          }
        }
      }
    }

    // `@所有人` / `@全体` / `@all` inside a group:
    // - When squad-board is enabled and a real main-line coordinator exists in a >=2-member group,
    //   route FIRST to the main-line partner so AI decides: direct answer vs focused parallel
    //   discussion (`tedcub-review` + lead report) vs Task Map pipeline (`tedcub-squad`).
    // - Otherwise fall back to direct parallel review (still returning to lead if available).
    const reviewMentionRe = /@(?:所有人|全体|all)(?=\s|$|[，。！？,.!?:：])/i;
    let explicitLeadPersonaId: string | undefined;
    let shouldAutoHostGroup = false;
    let coordinatedBroadcastLeadId: string | undefined;

    if (!isDraftTurn && effectiveTargetRoom && isGroup && reviewMentionRe.test(text)) {
      const baseTopic = text
        .replace(/@(?:所有人|全体|all)(?:\s|[，。！？,.!?:：])*/gi, "")
        .trim();
      const attSummary = outgoingAttachments
        ? outgoingAttachments
            .map((a) =>
              a.textExcerpt?.trim()
                ? `[附件 ${a.name}]\n${a.textExcerpt.trim().slice(0, 1200)}`
                : `[附件 ${a.name}]`,
            )
            .join("\n")
        : "";
      const cleanedTopic = [baseTopic, attSummary].filter(Boolean).join("\n\n").trim();
      if (!cleanedTopic) {
        appendSystemNotice("请在 @所有人 后输入需要大家讨论或协同处理的事情", effectiveTargetRoom.id);
        return;
      }

      const pausedForThisGroup =
        pausedSquadRecord?.groupRoomId === effectiveTargetRoom.id
          ? pausedSquadRecord
          : getPausedSquadRecordForRoom(effectiveTargetRoom.id);
      const defaultTarget = resolveGroupDefaultSpeakerClient(effectiveTargetRoom, {
        hasPausedRecord: pausedForThisGroup?.groupRoomId === effectiveTargetRoom.id,
        liveLeadPersonaId: pausedForThisGroup?.leadPersonaId,
      });
      const candidateLead =
        defaultTarget.persona &&
        !isEphemeralSquadPersona(defaultTarget.persona) &&
        !isAutoConjuredHostPersona(defaultTarget.persona)
          ? defaultTarget.persona
          : resolveGroupLeadPersonaClient(effectiveTargetRoom, pausedForThisGroup?.leadPersonaId);

      if (
        uiPlugins["squad-board"] &&
        candidateLead &&
        !isAutoConjuredHostPersona(candidateLead) &&
        effectiveTargetRoom.personas.length >= 2
      ) {
        explicitLeadPersonaId = candidateLead.id;
        coordinatedBroadcastLeadId = candidateLead.id;
      } else {
        await runParallelGroupReview(effectiveTargetRoom, cleanedTopic, {
          ...(candidateLead && !isAutoConjuredHostPersona(candidateLead)
            ? { leadPersonaId: candidateLead.id }
            : {}),
        });
        return;
      }
    }

    // Group routing:
    // - Explicit `@Member` routes to that member (via their direct room) and updates sticky `activePersonaId`.
    // - Without `@`: active/paused pipeline coordinates via Lead; otherwise sticks to `activePersonaId`
    //   so subsequent messages keep talking to the last `@`-mentioned member without burning all-member tokens.
    if (!isDraftTurn && effectiveTargetRoom && isGroup && !coordinatedBroadcastLeadId) {
      const mentionedMember = resolveExplicitMentionInGroupClient(
        effectiveTargetRoom,
        text,
        rooms,
      );
      if (mentionedMember) {
        if (steerContinuation && mentionedMember.id !== effectiveTargetRoom.activePersonaId) {
          steerContinuation = false;
        }
      } else {
        const pausedForThisGroup =
          pausedSquadRecord?.groupRoomId === effectiveTargetRoom.id
            ? pausedSquadRecord
            : getPausedSquadRecordForRoom(effectiveTargetRoom.id);
        const defaultTarget = resolveGroupDefaultSpeakerClient(effectiveTargetRoom, {
          hasPausedRecord: pausedForThisGroup?.groupRoomId === effectiveTargetRoom.id,
          liveLeadPersonaId: pausedForThisGroup?.leadPersonaId,
        });
        if (defaultTarget.persona) {
          explicitLeadPersonaId = defaultTarget.persona.id;
        } else if (defaultTarget.shouldAutoHost) {
          shouldAutoHostGroup = true;
        }
        if (
          defaultTarget.isPipelineCoordinated &&
          !steerContinuation &&
          (pausedForThisGroup?.groupRoomId === effectiveTargetRoom.id ||
            Boolean(effectiveTargetRoom.squadState))
        ) {
          const updatedWithFollowUp = await recordSquadFollowUpForGroup(effectiveTargetRoom, text);
          if (updatedWithFollowUp) {
            effectiveTargetRoom = updatedWithFollowUp;
            upsertFreshRoom(updatedWithFollowUp);
          }
          if (pausedForThisGroup?.groupRoomId === effectiveTargetRoom.id) {
            steerContinuation = true;
          }
        }
      }
    }

    const disabledContextPlugins: string[] = [];
    if (!uiPlugins["persona-mention"]) disabledContextPlugins.push("persona-mention-summary");
    if (!uiPlugins["squad-board"]) disabledContextPlugins.push("squad-dispatch");
    if (!uiPlugins.scheduler) disabledContextPlugins.push("scheduler");
    if (!uiPlugins["goal-command"]) disabledContextPlugins.push("goal-contract");

    // If user was viewing an older segment, snap back to active segment cleanly
    if (
      !isDraftTurn &&
      effectiveTargetRoom &&
      viewingSegmentRoomId === effectiveTargetRoom.id &&
      viewingSegmentId &&
      nextSegId &&
      viewingSegmentId !== effectiveTargetRoom.activeSegmentId
    ) {
      await loadRoomMessages(effectiveTargetRoom.id);
    }

    const streamController = new AbortController();
    const clientRunId = createClientRunId();
    let currentRunId = clientRunId;
    activeStreamAbortRef.current = streamController;
    activeTurnRoomIdRef.current = targetRoomForTurn?.id || "";
    activeTurnRunIdRef.current = clientRunId;

    if (targetRoomForTurn?.id) {
      liveRoomRunIdsRef.current[targetRoomForTurn.id] = clientRunId;
      clearUnreadRoomStatus(targetRoomForTurn.id);
      setLiveRoomTurnStatuses((prev) =>
        prev[targetRoomForTurn.id] === "typing"
          ? prev
          : { ...prev, [targetRoomForTurn.id]: "typing" },
      );
      markLiveRoomTurnStarted(targetRoomForTurn.id);
      setBackgroundRunningRoomIds((prev) =>
        prev.includes(targetRoomForTurn.id) ? prev : [...prev, targetRoomForTurn.id],
      );
    }

    setSending(true);
    setStopping(false);
    setStreamingText("");
    setStreamingSteps([]);
    setLiveTaskPlan(null);
    setPendingApprovals([]);
    setStreamingPersona(null);
    setStreamingStartedAt(Date.now());
    if (overrideText === undefined) {
      setDraftTextForKey(sourceDraftKey, "");
    }
    if (overrideAttachments === undefined) {
      setDraftAttachmentsForKey(sourceDraftKey, []);
    }

    if (targetRoomForTurn) {
      setLastRewindByRoom((prev) => {
        if (!prev[targetRoomForTurn.id]) return prev;
        const copy = { ...prev };
        delete copy[targetRoomForTurn.id];
        return copy;
      });
    }

    const displayContent = text || (outgoingAttachments ? `发送了 ${outgoingAttachments.length} 个附件` : "");
    const activeModelLabel = health
      ? health.llm.mode === "demo" ||
        ((health.llm.mode === "ninerouter" ||
          health.llm.mode === "zengate" ||
          health.llm.mode === "ollama" ||
          health.llm.mode === "openai-compatible") &&
          (!health.llm.baseUrl || !health.llm.hasApiKey))
        ? "demo"
        : health.llm.model
      : undefined;
    const tempId = `temp_${Date.now()}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      segmentId: targetRoomForTurn?.activeSegmentId || "seg_001",
      role: "user",
      content: displayContent,
      attachments: outgoingAttachments,
      createdAt: new Date().toISOString(),
      estimatedTokens: 0,
      meta: {
        kind: "normal",
        ...(activeModelLabel ? { model: activeModelLabel } : {}),
      },
    };

    if (!isDraftTurn && effectiveTargetRoom) {
      delete pendingRoomNoticesRef.current[effectiveTargetRoom.id];
      const baseMsgs = syncedMessagesBeforeSend ?? messages;
      setMessages([...baseMsgs.filter((m) => m.meta?.kind !== "client_notice"), optimisticMsg]);
    } else {
      setDraftNotices([]);
      setMessages([optimisticMsg]);
    }

    const prevLastMsgId = !isDraftTurn
      ? (syncedMessagesBeforeSend ?? messages)[(syncedMessagesBeforeSend ?? messages).length - 1]?.id || ""
      : "";

    let targetRoomId = effectiveTargetRoom?.id || "";
    let handledTerminalEvent = false;
    let localStreamedText = "";
    const pendingAutoExecuteSquadRef: {
      current: {
        plan: SquadPlanSpec;
        recordKey: string;
        room: VirtualRoom;
      } | null;
    } = { current: null };
    const pendingAutoReviewRef: {
      current: {
        groupRoom: VirtualRoom;
        topic: string;
        memberPersonaIds: string[];
        memberFocusById: Record<string, string>;
        leadPersonaId?: string;
      } | null;
    } = { current: null };

    const restoreFailedInput = () => {
      if (fromOfflineQueue) return;
      const restoreKey = getComposerDraftKey(targetRoomId, !targetRoomId);
      if (!localStreamedText.trim() && text) {
        setDraftTextForKey(restoreKey, text);
      }
      if (!localStreamedText.trim() && outgoingAttachments && outgoingAttachments.length > 0) {
        setDraftAttachmentsForKey(restoreKey, outgoingAttachments);
      }
    };

    const dedup = (list: ChatMessage[]) => {
      const seen = new Set<string>();
      return list.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });
    };

    const isDetached = () => detachedStreamsRef.current.has(streamController);

    const handlers = {
      onRunStarted: (ev: { runId: string; roomId: string | null }) => {
        currentRunId = ev.runId;
        if (targetRoomId) {
          liveRoomRunIdsRef.current[targetRoomId] = ev.runId;
        }
        if (!isDetached() && activeStreamAbortRef.current === streamController) {
          activeTurnRunIdRef.current = ev.runId;
        }
      },
      onRoomCreated: (newRoom: VirtualRoom) => {
        targetRoomId = newRoom.id;
        liveRoomRunIdsRef.current[newRoom.id] = currentRunId;
        upsertFreshRoom(newRoom);
        setLiveRoomTurnStatuses((prev) => ({ ...prev, [newRoom.id]: "typing" }));
        markLiveRoomTurnStarted(newRoom.id);
        setBackgroundRunningRoomIds((prev) =>
          prev.includes(newRoom.id) ? prev : [...prev, newRoom.id],
        );
        if (isDetached()) return;
        activeTurnRoomIdRef.current = newRoom.id;
        skipNextLoadRoomIdRef.current = newRoom.id;
        pendingSegmentRestoreRef.current = null;
        if (newRoom.personas[0]) {
          setStreamingPersona(newRoom.personas[0]);
          setPersonas((prev) =>
            prev.some((p) => p.id === newRoom.personas[0].id)
              ? prev
              : [...prev, newRoom.personas[0]],
          );
        }
        setDraftMode(false);
        setViewingSegmentRoomId(newRoom.id);
        setActiveRoomId(newRoom.id);
        setLiveTaskPlan((prev) =>
          prev && !prev.roomId ? { ...prev, roomId: newRoom.id } : prev,
        );
      },
      onSpeakerResolved: (persona: Persona, updatedRoom: VirtualRoom) => {
        upsertFreshRoom(updatedRoom);
        setPersonas((prev) =>
          prev.some((p) => p.id === persona.id)
            ? prev.map((p) => (p.id === persona.id ? persona : p))
            : [...prev, persona],
        );
        if (isDetached()) return;
        setStreamingPersona(persona);
      },
      onPersonaInitialized: (persona: Persona, updatedRoom: VirtualRoom) => {
        upsertFreshRoom(updatedRoom);
        setPersonas((prev) =>
          prev.some((p) => p.id === persona.id)
            ? prev.map((p) => (p.id === persona.id ? persona : p))
            : [...prev, persona],
        );
      },
      onLlmSwitched: (ev: LlmSwitchedEvent) => {
        applyLlmSwitchedEvent(ev);
      },
      onStepUpsert: (step: ExecutionStep) => {
        if (isDetached()) return;
        upsertStreamStep(step);
      },
      onPlanUpdate: (steps: TaskPlanStep[]) => {
        if (isDetached()) return;
        setLiveTaskPlan({
          roomId: targetRoomId,
          steps,
          phase: "running",
        });
      },
      onPermissionRequest: (req: PendingApprovalRequest) => {
        if (isDetached()) return;
        setPendingApprovals((prev) =>
          prev.some((p) => p.requestId === req.requestId) ? prev : [...prev, req],
        );
      },
      onPermissionResolved: (ev: { requestId: string }) => {
        if (isDetached()) return;
        setPendingApprovals((prev) => prev.filter((p) => p.requestId !== ev.requestId));
      },
      onDelta: (delta: string) => {
        localStreamedText += delta;
        if (isDetached()) return;
        setStreamingText((prev) => prev + delta);
      },
      onAborted: async (ev: {
        roomId: string;
        partialSaved: boolean;
        userMessage?: ChatMessage;
        assistantMessage?: ChatMessage;
        restoredUserText?: string;
        restoredAttachments?: ChatAttachment[];
        room?: VirtualRoom;
      }) => {
        handledTerminalEvent = true;
        onOfflineQueueResult?.(false, "aborted");
        if (targetRoomId) {
          const isSuperseded =
            Boolean(liveRoomRunIdsRef.current[targetRoomId]) &&
            liveRoomRunIdsRef.current[targetRoomId] !== currentRunId;
          if (!isSuperseded) {
            clearLiveRoomTurnStatus(targetRoomId);
          }
          invalidateRoomMessagesCache(targetRoomId);
        }
        if (ev.room) {
          upsertFreshRoom(ev.room);
        }
        if (isDetached()) return;
        clearStopFallbackTimer();
        finalizeLiveTaskPlan(targetRoomId, "stopped");
        if (ev.partialSaved && ev.userMessage && ev.assistantMessage) {
          loadSeqRef.current += 1;
          setMessages((prev) => {
            const nextMsgs = dedup([
              ...prev.filter((m) => m.id !== tempId),
              ev.userMessage!,
              ev.assistantMessage!,
            ]);
            if (
              targetRoomId &&
              !nextSegIdRef.current &&
              viewingSegmentRoomIdRef.current === targetRoomId
            ) {
              const segId = ev.room?.activeSegmentId || roomsRef.current.find((r) => r.id === targetRoomId)?.activeSegmentId || "";
              if (segId) {
                cacheRoomSegmentWindow(targetRoomId, {
                  segmentId: segId,
                  previousSegmentId: paginationMetaRef.current.oldestPrevSegId,
                  nextSegmentId: null,
                  messages: nextMsgs,
                  hasMoreOlder: paginationMetaRef.current.hasMoreOlderMessages,
                  nextBeforeTs: paginationMetaRef.current.olderCursor?.beforeTs ?? null,
                  nextBeforeId: paginationMetaRef.current.olderCursor?.beforeId ?? null,
                });
              }
            }
            return nextMsgs;
          });
        } else {
          // Aborted during thinking before any text emitted -> remove optimistic bubble & restore input
          // only when the server explicitly provides `restoredUserText` (user Stop, not force-abort on delete/clear).
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          const restored = ev.restoredUserText;
          const restoreKey = getComposerDraftKey(targetRoomId, !targetRoomId);
          if (restored && !isSystemSquadDispatchText(restored)) {
            setDraftTextForKey(restoreKey, restored);
          }
          if (ev.restoredAttachments && ev.restoredAttachments.length > 0) {
            setDraftAttachmentsForKey(restoreKey, ev.restoredAttachments);
          }
        }
      },
      onDone: async (res: {
        userMessage: ChatMessage;
        assistantMessage: ChatMessage;
        rollover: {
          triggered: boolean;
          fromSegmentId?: string;
          toSegmentId?: string;
          topicSummary?: string;
        };
        room: VirtualRoom;
        plan?: TaskPlanStep[];
        trace: TurnTrace;
      }) => {
        handledTerminalEvent = true;
        onOfflineQueueResult?.(true);
        const isSupersededOnDone =
          Boolean(liveRoomRunIdsRef.current[res.room.id]) &&
          liveRoomRunIdsRef.current[res.room.id] !== currentRunId;
        if (!isSupersededOnDone) {
          clearLiveRoomTurnStatus(res.room.id);
        }
        invalidateRoomMessagesCache(res.room.id);
        if (res.room.kind === "group" && res.assistantMessage?.personaId) {
          const replyPid = res.assistantMessage.personaId;
          for (const r of roomsRef.current) {
            if (
              r.kind === "direct" &&
              (r.primaryPersonaId === replyPid || r.personas[0]?.id === replyPid)
            ) {
              invalidateRoomMessagesCache(r.id);
            }
          }
          void api
            .listRooms()
            .then((listed) => {
              reconcileFreshRoomList(listed.rooms);
              setPersonas(listed.personas);
            })
            .catch(() => {});
        }

        upsertFreshRoom(res.room);
        // Sync any newly conjured group host persona into personas registry state
        if (res.room.personas.length > 0) {
          setPersonas((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            for (const p of res.room.personas) {
              byId.set(p.id, p);
            }
            return Array.from(byId.values());
          });
        }
        setTraces((prev) => [res.trace, ...prev].slice(0, 30));

        if (isDetached()) return;
        clearStopFallbackTimer();
        finalizeLiveTaskPlan(res.room.id, "completing", res.plan);
        loadSeqRef.current += 1;

        if (res.rollover.triggered && targetRoomId) {
          const freshSeg = await api.getMessages(targetRoomId);
          cacheRoomSegmentWindow(targetRoomId, freshSeg);
          setMessages((prev) =>
            dedup([
              ...prev.filter((m) => m.id !== tempId),
              ...freshSeg.messages,
              res.userMessage,
              res.assistantMessage,
            ]),
          );
          syncSegmentPaginationState(targetRoomId, freshSeg);
          requestContextUsageRefresh(targetRoomId);
        } else {
          setMessages((prev) => {
            const nextMsgs = dedup([
              ...prev.filter((m) => m.id !== tempId),
              res.userMessage,
              res.assistantMessage,
            ]);
            if (
              targetRoomId &&
              !nextSegIdRef.current &&
              viewingSegmentRoomIdRef.current === targetRoomId
            ) {
              cacheRoomSegmentWindow(targetRoomId, {
                segmentId: res.room.activeSegmentId,
                previousSegmentId: paginationMetaRef.current.oldestPrevSegId,
                nextSegmentId: null,
                messages: nextMsgs,
                hasMoreOlder: paginationMetaRef.current.hasMoreOlderMessages,
                nextBeforeTs: paginationMetaRef.current.olderCursor?.beforeTs ?? null,
                nextBeforeId: paginationMetaRef.current.olderCursor?.beforeId ?? null,
              });
            }
            return nextMsgs;
          });
        }
        api
          .listTrails()
          .then((t) => setTrails(t.trails))
          .catch(() => {});

        // If Lead emitted a Task Map plan with `autoExecute: true` (either fresh manual-group dispatch
        // or merge replan), OR emitted a focused `tedcub-review` discussion plan, schedule seamless
        // execution right after `finally` releases `sending`.
        if (uiPlugins["squad-board"] && isGroup && res.assistantMessage?.content) {
          const parsedAuto = extractSquadPlanFromMessage(res.assistantMessage.content, language);
          const autoKey = `${res.room.id}:${res.assistantMessage.id}`;
          const speakerPersonaId =
            res.assistantMessage.personaId || res.room.activePersonaId || explicitLeadPersonaId;
          const latestRooms = roomsRef.current;
          const speakerIsManager = Boolean(
            speakerPersonaId && isManagerRoom(findDirectRoomForPersona(latestRooms, speakerPersonaId)),
          );
          const hasOtherManagersInGroup = res.room.personas.some(
            (p) =>
              p.id !== speakerPersonaId &&
              isManagerRoom(findDirectRoomForPersona(latestRooms, p.id)),
          );
          if (
            parsedAuto.plan &&
            parsedAuto.plan.autoExecute &&
            speakerIsManager &&
            !hasOtherManagersInGroup &&
            !getSquadDispatchRecord(autoKey)
          ) {
            pendingAutoExecuteSquadRef.current = {
              plan: parsedAuto.plan,
              recordKey: autoKey,
              room: res.room,
            };
          } else {
            const parsedReview = extractGroupReviewFromMessage(
              res.assistantMessage.content,
              language,
            );
            if (parsedReview.reviewPlan) {
              const leadIdForReview =
                coordinatedBroadcastLeadId ||
                explicitLeadPersonaId ||
                res.assistantMessage.personaId ||
                res.room.activePersonaId;
              const targets = resolveGroupReviewTargets(
                res.room,
                parsedReview.reviewPlan,
                leadIdForReview,
              );
              pendingAutoReviewRef.current = {
                groupRoom: res.room,
                topic: parsedReview.reviewPlan.topic,
                memberPersonaIds: targets.memberPersonaIds,
                memberFocusById: targets.memberFocusById,
                leadPersonaId: leadIdForReview,
              };
            }
          }
        }
        const hasImmediateAutoFollowup = Boolean(
          pendingAutoExecuteSquadRef.current || pendingAutoReviewRef.current,
        );
        if (!isSupersededOnDone) {
          recordMarkedRunId(currentRunId);
          if (!hasImmediateAutoFollowup) {
            markUnreadRoomStatus(res.room.id, "awaiting_reply");
          }
        }
      },
      onError: async (msg: string) => {
        handledTerminalEvent = true;
        onOfflineQueueResult?.(false, msg);
        if (targetRoomId) {
          const isSuperseded =
            Boolean(liveRoomRunIdsRef.current[targetRoomId]) &&
            liveRoomRunIdsRef.current[targetRoomId] !== currentRunId;
          if (!isSuperseded) {
            clearLiveRoomTurnStatus(targetRoomId);
            if (!currentRunId || !markedTerminalRunIdsRef.current.has(currentRunId)) {
              recordMarkedRunId(currentRunId);
              markUnreadRoomStatus(targetRoomId, "error");
            }
          }
          invalidateRoomMessagesCache(targetRoomId);
        }
        if (isDetached()) return;
        clearStopFallbackTimer();
        finalizeLiveTaskPlan(targetRoomId, "stopped");
        if (targetRoomId) {
          try {
            const latestSeg = await api.getMessages(targetRoomId);
            cacheRoomSegmentWindow(targetRoomId, latestSeg);
            const pendingNotices = pendingRoomNoticesRef.current[targetRoomId] || [];
            setMessages(
              pendingNotices.length > 0
                ? [...latestSeg.messages, ...pendingNotices]
                : latestSeg.messages,
            );
            syncSegmentPaginationState(targetRoomId, latestSeg);
          } catch {
            setMessages((prev) => prev.filter((m) => m.id !== tempId));
          }
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
        }
        restoreFailedInput();
        appendSystemNotice(
          `发送失败：${msg}`,
          targetRoomId || undefined,
          currentRunId ? `run_err:${currentRunId}` : undefined,
        );
      },
    };

    try {
      if (isDraftTurn) {
        const chosenDraftPreset = draftAuthPreset || undefined;
        setDraftAuthPreset(null);
        await api.sendDraftMessageStream(displayContent, handlers, {
          attachments: outgoingAttachments,
          signal: streamController.signal,
          locale: language,
          runId: clientRunId,
          disabledContextPlugins:
            disabledContextPlugins.length > 0 ? disabledContextPlugins : undefined,
          authPreset: chosenDraftPreset,
        });
      } else if (effectiveTargetRoom) {
        await api.sendMessageStream(effectiveTargetRoom.id, displayContent, handlers, {
          personaId: explicitLeadPersonaId,
          attachments: outgoingAttachments,
          autoHostIfUnspecified: shouldAutoHostGroup,
          steerContinuation,
          steerMode:
            window.localStorage.getItem("tedcub_steer_mode") === "pause_and_answer"
              ? "pause_and_answer"
              : "steer_and_continue",
          signal: streamController.signal,
          locale: language,
          runId: clientRunId,
          disabledContextPlugins:
            disabledContextPlugins.length > 0 ? disabledContextPlugins : undefined,
        });
      }
      // If client aborted stream directly before receiving backend terminal event, reconcile cleanly
      if (!handledTerminalEvent && streamController.signal.aborted) {
        if (isDetached()) {
          return;
        }
        if (targetRoomId) {
          clearLiveRoomTurnStatus(targetRoomId);
          await loadRoomMessages(targetRoomId).catch(() => {});
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
        }
        if (!localStreamedText.trim()) {
          const restoreKey = getComposerDraftKey(targetRoomId, !targetRoomId);
          if (text) setDraftTextForKey(restoreKey, text);
          if (outgoingAttachments && outgoingAttachments.length > 0) {
            setDraftAttachmentsForKey(restoreKey, outgoingAttachments);
          }
        }
      } else if (!handledTerminalEvent && !streamController.signal.aborted) {
        if (isDetached()) return;
        if (targetRoomId) clearLiveRoomTurnStatus(targetRoomId);
        // Unexpected stream EOF (e.g. server hot-restart or transient disconnect) without terminal event
        if (targetRoomId) {
          try {
            const latestSeg = await api.getMessages(targetRoomId);
            cacheRoomSegmentWindow(targetRoomId, latestSeg);
            const pendingNotices = pendingRoomNoticesRef.current[targetRoomId] || [];
            setMessages(
              pendingNotices.length > 0
                ? [...latestSeg.messages, ...pendingNotices]
                : latestSeg.messages,
            );
            syncSegmentPaginationState(targetRoomId, latestSeg);
            const lastMsg = latestSeg.messages[latestSeg.messages.length - 1];
            const gotNewAssistantReply =
              lastMsg?.role === "assistant" && lastMsg.id !== prevLastMsgId;
            if (!gotNewAssistantReply) {
              onOfflineQueueResult?.(false, "stream_interrupted");
              restoreFailedInput();
              appendSystemNotice(
                "连接意外中断，未收到完整回复；已同步最新记录，可直接重试",
                targetRoomId,
              );
            } else {
              onOfflineQueueResult?.(true);
            }
          } catch {
            setMessages((prev) => prev.filter((m) => m.id !== tempId));
            onOfflineQueueResult?.(false, "stream_interrupted");
            restoreFailedInput();
            appendSystemNotice("与后端连接意外中断，刚才的消息已退回输入框", targetRoomId);
          }
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          onOfflineQueueResult?.(false, "stream_interrupted");
          restoreFailedInput();
          appendSystemNotice("连接意外中断，未收到回复，内容已退回输入框");
        }
      }
    } catch (err) {
      if (!streamController.signal.aborted && !isDetached()) {
        if (targetRoomId) clearLiveRoomTurnStatus(targetRoomId);
        if (targetRoomId) {
          try {
            const latestSeg = await api.getMessages(targetRoomId);
            cacheRoomSegmentWindow(targetRoomId, latestSeg);
            const pendingNotices = pendingRoomNoticesRef.current[targetRoomId] || [];
            setMessages(
              pendingNotices.length > 0
                ? [...latestSeg.messages, ...pendingNotices]
                : latestSeg.messages,
            );
            syncSegmentPaginationState(targetRoomId, latestSeg);
            const lastMsg = latestSeg.messages[latestSeg.messages.length - 1];
            if (lastMsg?.role === "assistant" && lastMsg.id !== prevLastMsgId) {
              onOfflineQueueResult?.(true);
              return;
            }
          } catch {
            setMessages((prev) => prev.filter((m) => m.id !== tempId));
          }
        } else {
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
        }
        const errMsg = (err as Error).message;
        if (fromOfflineQueue) {
          onOfflineQueueResult?.(false, errMsg);
        } else if (!localStreamedText.trim() && isLikelyOfflineFetchError(err)) {
          enqueueOfflineMessage({
            roomId: targetRoomId || null,
            roomName: effectiveTargetRoom?.name,
            text,
            attachments: outgoingAttachments,
            lastError: errMsg,
          });
          appendSystemNotice(
            language === "en"
              ? "Network unavailable — message saved to offline queue and will auto-send when reconnected."
              : "网络连接中断 — 消息已自动转存至离线队列，联网后将自动补发。",
            targetRoomId || undefined,
          );
        } else {
          restoreFailedInput();
          appendSystemNotice(
            `发送失败：${errMsg}`,
            targetRoomId || undefined,
            currentRunId ? `run_err:${currentRunId}` : undefined,
          );
        }
      }
    } finally {
      if (activeStreamAbortRef.current === streamController) {
        clearStopFallbackTimer();
        activeStreamAbortRef.current = null;
        activeTurnRoomIdRef.current = "";
        activeTurnRunIdRef.current = "";
        setSending(false);
        setStopping(false);
        setStreamingText("");
        setStreamingSteps([]);
        setPendingApprovals([]);
        setStreamingPersona(null);
        setStreamingStartedAt(null);
        setLiveTaskPlan((prev) =>
          prev && (!prev.roomId || prev.roomId === targetRoomId) && prev.phase === "running"
            ? { ...prev, phase: "stopped" }
            : prev,
        );
        requestAnimationFrame(() => composerRef.current?.focus());
        if (pendingAutoExecuteSquadRef.current) {
          const toRun = pendingAutoExecuteSquadRef.current;
          pendingAutoExecuteSquadRef.current = null;
          window.setTimeout(() => {
            void handleExecuteSquadPlan(
              toRun.plan,
              toRun.plan.delegates,
              toRun.recordKey,
              toRun.plan.removeMembers,
              toRun.room,
            );
          }, 0);
        } else if (pendingAutoReviewRef.current) {
          const toReview = pendingAutoReviewRef.current;
          pendingAutoReviewRef.current = null;
          window.setTimeout(() => {
            void runParallelGroupReview(toReview.groupRoom, toReview.topic, {
              memberPersonaIds: toReview.memberPersonaIds,
              memberFocusById: toReview.memberFocusById,
              leadPersonaId: toReview.leadPersonaId,
              skipTopicMessage: true,
            });
          }, 0);
        }
      }
    }
  };

  return { handleSend };
}
