import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { type Persona, type SegmentResponse, type VirtualRoom } from "../api";
import { type AppLanguage } from "../i18n";
import { abandonSquadFlow, resumeSquadFlow, type SquadDispatchRunRecord } from "../plugins/squad-board";
import { type RailSectionId } from "../workspace-state";

export interface UseSquadFlowControlsOptions {
  activeRoomIdRef: RefObject<string>;
  activeStreamAbortRef: RefObject<AbortController | null>;
  activeTurnRoomIdRef: RefObject<string>;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  draftModeRef: RefObject<boolean>;
  invalidateRoomMessagesCache: (roomId?: string | null) => void;
  language: AppLanguage;
  loadComposerDraftForKey: (draftKey: string) => void;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  personas: Persona[];
  rooms: VirtualRoom[];
  setActiveRail: Dispatch<SetStateAction<RailSectionId>>;
  setActiveRoomId: Dispatch<SetStateAction<string>>;
  setDraftMode: Dispatch<SetStateAction<boolean>>;
  setDraftNotices: Dispatch<SetStateAction<string[]>>;
  setPausedSquadRecord: Dispatch<SetStateAction<SquadDispatchRunRecord | null>>;
  setPersonas: Dispatch<SetStateAction<Persona[]>>;
  setRooms: Dispatch<SetStateAction<VirtualRoom[]>>;
  steerInterruptInProgressRef: RefObject<boolean>;
}

/**
 * Squad 流程恢复 / 放弃动作域（自 App.tsx 整块外迁，P6-Q16）：
 * handleResumeSquadFlow（52 行 useCallback）+ handleAbandonSquadFlow（7 行 useCallback），逐字搬移，依赖数组原样保留。
 */
export function useSquadFlowControls(options: UseSquadFlowControlsOptions) {
  const { activeRoomIdRef, activeStreamAbortRef, activeTurnRoomIdRef, appendSystemNotice, draftModeRef, invalidateRoomMessagesCache, language, loadComposerDraftForKey, loadRoomMessages, personas, rooms, setActiveRail, setActiveRoomId, setDraftMode, setDraftNotices, setPausedSquadRecord, setPersonas, setRooms, steerInterruptInProgressRef } = options;

  const handleResumeSquadFlow = useCallback(
    async (recordKey: string, mode: "with_latest" | "skip_current") => {
      try {
        await resumeSquadFlow({
          recordKey,
          mode,
          allRooms: rooms,
          existingPersonas: personas,
          callbacks: {
            locale: language,
            onRoomsAndPersonasUpdated: (nextRooms, nextPersonas) => {
              setRooms(nextRooms);
              setPersonas(nextPersonas);
            },
            onFocusGroup: (groupRoom) => {
              setActiveRail("chats");
              setDraftMode(false);
              setDraftNotices([]);
              if (groupRoom.id !== activeRoomIdRef.current) {
                loadComposerDraftForKey(groupRoom.id);
              }
              setActiveRoomId(groupRoom.id);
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
            ? `Failed to resume flow: ${(err as Error).message}`
            : `恢复群流程失败：${(err as Error).message}`,
        );
      }
    },
    [rooms, personas, language, invalidateRoomMessagesCache, loadRoomMessages, appendSystemNotice],
  );

  const handleAbandonSquadFlow = useCallback(
    (groupRoomId: string) => {
      abandonSquadFlow(groupRoomId, language);
      setPausedSquadRecord(null);
    },
    [language],
  );

  return { handleResumeSquadFlow, handleAbandonSquadFlow };
}
