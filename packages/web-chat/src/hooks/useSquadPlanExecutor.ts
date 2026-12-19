import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  api,
  type ChatMessage,
  type GroupOriginExcerpt,
  type Persona,
  type SegmentResponse,
  type VirtualRoom,
} from "../api";
import type { UiPluginStateMap } from "../plugins";
import type { RightPaneTab } from "../plugins/right-pane-tabs";
import {
  createSquadBoardTab,
  executeShallowSquadDispatch,
  type SquadDelegateSpec,
  type SquadPlanSpec,
  type SquadRemoveSpec,
} from "../plugins/squad-board";
import type { AppLanguage } from "../i18n";
import type { RailSectionId } from "../workspace-state";

export interface UseSquadPlanExecutorOptions {
  activeRoomIdRef: RefObject<string>;
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  draftModeRef: RefObject<boolean>;
  steerInterruptInProgressRef: RefObject<boolean>;
  language: AppLanguage;
  messages: ChatMessage[];
  personas: Persona[];
  selectedRoom: VirtualRoom | null;
  hasMoreOlderMessages: boolean;
  uiPlugins: UiPluginStateMap;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  clearLastRewindForRoom: (roomId?: string | null) => void;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  loadComposerDraftForKey: (draftKey: string) => void;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  openTab: (tab: RightPaneTab, reveal?: boolean) => void;
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setHasMoreOlderMessages: Dispatch<SetStateAction<boolean>>;
  setNextSegId: Dispatch<SetStateAction<string | null>>;
  setOlderCursor: Dispatch<SetStateAction<{ beforeTs: number; beforeId: string | null } | null>>;
  setOldestPrevSegId: Dispatch<SetStateAction<string | null>>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setPreferredSquadGroupId: Dispatch<SetStateAction<string | null>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
  setViewingSegmentId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentRoomId: Dispatch<SetStateAction<string | null>>;
  setViewingSegmentTopic: Dispatch<SetStateAction<string | undefined>>;
}

/**
 * Squad 计划执行域（自 App.tsx 4362-4512 整块外迁，P6-O）。
 * 原 handleExecuteSquadPlan 为普通 async 箭头函数（非 useCallback），函数体逐字搬移。
 */
export function useSquadPlanExecutor(options: UseSquadPlanExecutorOptions) {
  const { activeRoomIdRef, activeStreamAbortRef, activeTurnRoomIdRef, draftModeRef, steerInterruptInProgressRef, language, messages, personas, selectedRoom, hasMoreOlderMessages, uiPlugins, appendSystemNotice, clearLastRewindForRoom, invalidateRoomMessagesCache, loadComposerDraftForKey, loadRoomMessages, openTab, setActiveRail, setActiveRoomId, setDraftMode, setDraftNotices, setHasMoreOlderMessages, setNextSegId, setOlderCursor, setOldestPrevSegId, setPersonas, setPreferredSquadGroupId, setRooms, setViewingSegmentId, setViewingSegmentRoomId, setViewingSegmentTopic } = options;

  const handleExecuteSquadPlan = async (
    plan: SquadPlanSpec,
    selectedDelegates: SquadDelegateSpec[],
    recordKey: string,
    selectedRemovals?: SquadRemoveSpec[],
    overrideSourceRoom?: VirtualRoom,
  ) => {
    const srcRoom = overrideSourceRoom ?? selectedRoom;
    if (!srcRoom) return;
    // Find the user's original message right before the Lead's proposal message AND capture
    // earlier 1-on-1 context excerpts so promoting a 1v1 chat to a group never feels truncated.
    const proposalMsgId = recordKey.includes(":") ? recordKey.split(":").slice(1).join(":") : "";
    let sourceTimeline = messages;
    if (srcRoom.kind !== "group" && hasMoreOlderMessages) {
      try {
        const wider = await api.getMessages(srcRoom.id, undefined, { limit: 100 });
        if (wider.messages.length >= messages.length) {
          sourceTimeline = wider.messages;
        }
      } catch {
        // Fallback cleanly to currently loaded messages
      }
    }

    let originalUserMessage: string | undefined;
    let originalUserIdx = -1;
    if (proposalMsgId) {
      const idx = sourceTimeline.findIndex((m) => m.id === proposalMsgId);
      const searchEnd = idx > 0 ? idx - 1 : sourceTimeline.length - 1;
      for (let i = searchEnd; i >= 0; i -= 1) {
        if (sourceTimeline[i].role === "user" && sourceTimeline[i].content.trim()) {
          originalUserMessage = sourceTimeline[i].content.trim();
          originalUserIdx = i;
          break;
        }
      }
    }
    if (!originalUserMessage) {
      for (let i = sourceTimeline.length - 1; i >= 0; i -= 1) {
        if (sourceTimeline[i].role === "user" && sourceTimeline[i].content.trim()) {
          originalUserMessage = sourceTimeline[i].content.trim();
          originalUserIdx = i;
          break;
        }
      }
    }

    const priorDirectExcerpts: GroupOriginExcerpt[] = [];
    if (srcRoom.kind !== "group" && originalUserIdx > 0) {
      const stripSquadFence = (raw: string) =>
        raw.replace(/```tedcub-squad[\s\S]*?```/g, "").trim();
      const rawPrior = sourceTimeline
        .slice(0, originalUserIdx)
        .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
        .map((m): GroupOriginExcerpt | null => {
          const cleaned = m.role === "assistant" ? stripSquadFence(m.content) : m.content.trim();
          if (!cleaned) return null;
          return {
            role: m.role as "user" | "assistant",
            speakerName:
              m.role === "user"
                ? language === "en"
                  ? "Me"
                  : "我"
                : m.personaName || srcRoom.personas[0]?.name || srcRoom.name,
            content: cleaned.length > 800 ? `${cleaned.slice(0, 800)}…` : cleaned,
            createdAt: m.createdAt,
          };
        })
        .filter((item): item is GroupOriginExcerpt => Boolean(item));

      if (rawPrior.length <= 12) {
        priorDirectExcerpts.push(...rawPrior);
      } else {
        // Always preserve the very first 2 messages (initial prompt + reply) + most recent 10 turns
        priorDirectExcerpts.push(...rawPrior.slice(0, 2), ...rawPrior.slice(-10));
      }
    }

    const hadEarlierDirectHistory =
      srcRoom.kind !== "group" &&
      sourceTimeline.filter((m) => m.role === "user" && Boolean(m.content.trim())).length > 1;

    try {
      await executeShallowSquadDispatch({
        recordKey,
        sourceRoom: srcRoom,
        originalUserMessage,
        hadEarlierDirectHistory,
        priorDirectExcerpts,
        plan,
        selectedDelegates,
        selectedRemovals,
        existingPersonas: personas,
        callbacks: {
          locale: language,
          onRoomsAndPersonasUpdated: (nextRooms, nextPersonas) => {
            setRooms(nextRooms);
            setPersonas(nextPersonas);
          },
          onFocusGroup: (groupRoom) => {
            clearLastRewindForRoom(srcRoom.id);
            clearLastRewindForRoom(groupRoom.id);
            setActiveRail("chats");
            setDraftMode(false);
            setDraftNotices([]);
            if (groupRoom.id !== activeRoomIdRef.current) {
              setViewingSegmentRoomId(null);
              setOldestPrevSegId(null);
              setHasMoreOlderMessages(false);
              setOlderCursor(null);
              setNextSegId(null);
              setViewingSegmentId(null);
              setViewingSegmentTopic(undefined);
              loadComposerDraftForKey(groupRoom.id);
            }
            setPreferredSquadGroupId(groupRoom.id);
            setActiveRoomId(groupRoom.id);
            // Open the Task Map tab automatically when a squad actually starts running
            if (selectedDelegates.length > 0 && uiPlugins["squad-board"]) {
              openTab(createSquadBoardTab(groupRoom, language), false);
            }
          },
          onGroupMessagesUpdated: async (groupRoomId) => {
            invalidateRoomMessagesCache(groupRoomId);
            const isActiveForegroundTurn =
              activeTurnRoomIdRef.current === groupRoomId &&
              Boolean(activeStreamAbortRef.current);
            if (
              !draftModeRef.current &&
              activeRoomIdRef.current === groupRoomId &&
              !steerInterruptInProgressRef.current &&
              !isActiveForegroundTurn
            ) {
              await loadRoomMessages(groupRoomId).catch(() => {});
            }
          },
          onSystemNotice: (msg, roomId) => {
            appendSystemNotice(msg, roomId);
          },
        },
      });
    } catch (err) {
      appendSystemNotice(
        language === "en"
          ? `Team dispatch failed: ${(err as Error).message}`
          : `群聊分派失败：${(err as Error).message}`,
        srcRoom.id,
      );
    }
  };

  return { handleExecuteSquadPlan };
}
