import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { api, type ChatAttachment, type SegmentResponse, type VirtualRoom } from "../api";
import type { LiveReviewState } from "../components/GroupReviewStage";
import type { AppLanguage } from "../i18n";
import type { LiveRoomTurnStatus } from "../utils/room-status";

export interface UseParallelGroupReviewOptions {
  composerRef: RefObject<HTMLTextAreaElement | null>;
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  activeTurnRunIdRef: RefObject<string>;
  detachedStreamsRef: RefObject<WeakSet<AbortController>>;
  liveRoomRunIdsRef: RefObject<Record<string, string>>;
  language: AppLanguage;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  clearComposerDraftForKey: (draftKey: string) => void;
  clearLiveRoomTurnStatus: (roomId: string) => void;
  clearStopFallbackTimer: () => void;
  clearUnreadRoomStatus: (roomId: string) => void;
  createClientRunId: () => string;
  markLiveRoomTurnStarted: (roomId: string, startedAt?: number) => void;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
  setBackgroundRunningRoomIds: Dispatch<SetStateAction<string[]>>;
  setLastRewindByRoom: Dispatch<SetStateAction<Record<string, { rewindId: string; removedCount: number; mode?: "after" | "before"; restoredInputText?: string; prevDraftText?: string; prevAttachments?: ChatAttachment[]; }>>>;
  setLiveReview: Dispatch<SetStateAction<LiveReviewState | null>>;
  setLiveRoomTurnStatuses: Dispatch<SetStateAction<Record<string, LiveRoomTurnStatus>>>;
  setReviewRunning: Dispatch<SetStateAction<boolean>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
  setStopping: Dispatch<SetStateAction<boolean>>;
}

/**
 * 群交叉审核（并行多成员审核 + 主持人汇总）流式动作域（自 App.tsx 2848-3097 整块外迁，P6-N）。
 * 原 runParallelGroupReview 是普通 async 箭头函数（非 useCallback），外迁后每次渲染
 * 返回新函数引用的语义与原先一致；函数体逐字保持。
 */
export function useParallelGroupReview(options: UseParallelGroupReviewOptions) {
  const { composerRef, activeStreamAbortRef, activeTurnRoomIdRef, activeTurnRunIdRef, detachedStreamsRef, liveRoomRunIdsRef, language, loadRoomMessages, appendSystemNotice, clearComposerDraftForKey, clearLiveRoomTurnStatus, clearStopFallbackTimer, clearUnreadRoomStatus, createClientRunId, markLiveRoomTurnStarted, upsertFreshRoom, setBackgroundRunningRoomIds, setLastRewindByRoom, setLiveReview, setLiveRoomTurnStatuses, setReviewRunning, setRooms, setStopping } = options;

  const runParallelGroupReview = async (
    groupRoom: VirtualRoom,
    topic: string,
    reviewOptions?: {
      memberPersonaIds?: string[];
      memberFocusById?: Record<string, string>;
      leadPersonaId?: string;
      skipTopicMessage?: boolean;
    },
  ) => {
    const streamController = new AbortController();
    const clientRunId = createClientRunId();
    let currentRunId = clientRunId;
    activeStreamAbortRef.current = streamController;
    activeTurnRoomIdRef.current = groupRoom.id;
    activeTurnRunIdRef.current = clientRunId;
    liveRoomRunIdsRef.current[groupRoom.id] = clientRunId;

    clearUnreadRoomStatus(groupRoom.id);
    setLiveRoomTurnStatuses((prev) =>
      prev[groupRoom.id] === "typing" ? prev : { ...prev, [groupRoom.id]: "typing" },
    );
    markLiveRoomTurnStarted(groupRoom.id);
    const optimisticGroupUpdatedAt = new Date().toISOString();
    setRooms((prev) =>
      prev.map((r) =>
        r.id === groupRoom.id ? { ...r, updatedAt: optimisticGroupUpdatedAt } : r,
      ),
    );
    setBackgroundRunningRoomIds((prev) =>
      prev.includes(groupRoom.id) ? prev : [...prev, groupRoom.id],
    );

    setReviewRunning(true);
    setStopping(false);
    clearComposerDraftForKey(groupRoom.id);
    setLastRewindByRoom((prev) => {
      if (!prev[groupRoom.id]) return prev;
      const copy = { ...prev };
      delete copy[groupRoom.id];
      return copy;
    });
    const initialMembers =
      reviewOptions?.memberPersonaIds && reviewOptions.memberPersonaIds.length > 0
        ? groupRoom.personas.filter((p) => reviewOptions.memberPersonaIds!.includes(p.id))
        : groupRoom.personas;
    setLiveReview({
      reviewId: `pending_${Date.now()}`,
      topic,
      members: initialMembers.map((p) => {
        const focus = reviewOptions?.memberFocusById?.[p.id];
        return {
          personaId: p.id,
          name: p.name,
          avatar: p.avatar,
          role: p.role,
          ...(focus ? { focus } : {}),
          status: "waiting",
          text: "",
        };
      }),
    });

    const isDetached = () => detachedStreamsRef.current.has(streamController);

    try {
      await api.runGroupReviewStream(
        groupRoom.id,
        topic,
        {
          onRunStarted: (ev) => {
            currentRunId = ev.runId;
            liveRoomRunIdsRef.current[groupRoom.id] = ev.runId;
            if (!isDetached() && activeStreamAbortRef.current === streamController) {
              activeTurnRunIdRef.current = ev.runId;
            }
          },
          onStarted: (ev) => {
            if (isDetached()) return;
            setLiveReview({
              reviewId: ev.reviewId,
              topic,
              members: ev.members.map((m) => ({
                personaId: m.personaId,
                name: m.name,
                avatar: m.avatar,
                role: m.role,
                ...(m.focus ? { focus: m.focus } : {}),
                status: "waiting",
                text: "",
              })),
            });
          },
          onMemberStart: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev
                ? {
                    ...prev,
                    members: prev.members.map((m) =>
                      m.personaId === ev.personaId ? { ...m, status: "streaming" } : m,
                    ),
                  }
                : prev,
            );
          },
          onMemberDelta: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev
                ? {
                    ...prev,
                    members: prev.members.map((m) =>
                      m.personaId === ev.personaId
                        ? { ...m, status: "streaming", text: m.text + ev.text }
                        : m,
                    ),
                  }
                : prev,
            );
          },
          onMemberDone: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev
                ? {
                    ...prev,
                    members: prev.members.map((m) =>
                      m.personaId === ev.personaId
                        ? {
                            ...m,
                            status: ev.error ? "error" : "done",
                            text: ev.message.content,
                            durationMs: ev.durationMs,
                            error: ev.error,
                          }
                        : m,
                    ),
                  }
                : prev,
            );
          },
          onLeadStart: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev
                ? {
                    ...prev,
                    leadSummary: {
                      personaId: ev.personaId,
                      name: ev.personaName,
                      avatar: ev.personaAvatar,
                      role: ev.personaRole,
                      status: "streaming",
                      text: "",
                    },
                  }
                : prev,
            );
          },
          onLeadDelta: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev?.leadSummary
                ? {
                    ...prev,
                    leadSummary: {
                      ...prev.leadSummary,
                      status: "streaming",
                      text: prev.leadSummary.text + ev.text,
                    },
                  }
                : prev,
            );
          },
          onLeadDone: (ev) => {
            if (isDetached()) return;
            setLiveReview((prev) =>
              prev?.leadSummary
                ? {
                    ...prev,
                    leadSummary: {
                      ...prev.leadSummary,
                      status: ev.error ? "error" : "done",
                      text: ev.message?.content || prev.leadSummary.text,
                      ...(ev.error ? { error: ev.error } : {}),
                    },
                  }
                : prev,
            );
          },
          onAborted: async (ev) => {
            if (isDetached()) return;
            clearStopFallbackTimer();
            clearLiveRoomTurnStatus(groupRoom.id);
            upsertFreshRoom(ev.room);
            await loadRoomMessages(groupRoom.id);
            setLiveReview(null);
          },
          onDone: async (ev) => {
            if (isDetached()) return;
            clearStopFallbackTimer();
            clearLiveRoomTurnStatus(groupRoom.id);
            upsertFreshRoom(ev.room);
            await loadRoomMessages(groupRoom.id);
            setLiveReview(null);
          },
          onError: (msg) => {
            if (isDetached()) return;
            clearLiveRoomTurnStatus(groupRoom.id);
            appendSystemNotice(
              `群交叉审核失败：${msg}`,
              groupRoom.id,
              currentRunId ? `run_err:${currentRunId}` : undefined,
            );
            setLiveReview(null);
          },
        },
        reviewOptions?.memberPersonaIds,
        streamController.signal,
        clientRunId,
        language,
        {
          memberFocusById: reviewOptions?.memberFocusById,
          leadPersonaId: reviewOptions?.leadPersonaId,
          skipTopicMessage: reviewOptions?.skipTopicMessage,
        },
      );
    } catch (err) {
      if (!streamController.signal.aborted && !isDetached()) {
        clearLiveRoomTurnStatus(groupRoom.id);
        appendSystemNotice(
          `群交叉审核失败：${(err as Error).message}`,
          groupRoom.id,
          currentRunId ? `run_err:${currentRunId}` : undefined,
        );
        setLiveReview(null);
      }
    } finally {
      if (activeStreamAbortRef.current === streamController) {
        clearStopFallbackTimer();
        activeStreamAbortRef.current = null;
        activeTurnRoomIdRef.current = "";
        activeTurnRunIdRef.current = "";
        setReviewRunning(false);
        setStopping(false);
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    }
  };

  return { runParallelGroupReview };
}
