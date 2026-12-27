import React, { Suspense, lazy } from "react";
import { api } from "../api";
import type {
  ChatMessage,
  HealthInfo,
  IosSimulatorPluginStatus,
  Persona,
  SegmentResponse,
  SopHubSnapshot,
  TrailEntry,
  TurnTrace,
  VirtualRoom,
} from "../api";
import type { UiPluginId, UiPluginStateMap } from "../plugins";
import type { AppUpdateState } from "../shell-bridge";
import type { UnreadRoomStatus } from "../utils/room-status";
import { saveUnreadRoomStatuses } from "../utils/room-status";
import { DRAFT_FALLBACK_KEY } from "../utils/composer-drafts";
import type { LlmHealthMutationPatch } from "./llm-settings-form";
import type { RailSectionId, SettingsSubTabState } from "../workspace-state";
import type { SettingsTabId } from "./SettingsWindow";
import { PaneErrorBoundary } from "./PaneErrorBoundary";
import type { SopMemoryStageTab } from "./SopMemoryStage";

const HistorySearchDialog = lazy(() =>
  import("./HistorySearchDialog").then((m) => ({ default: m.HistorySearchDialog })),
);
const PersonaProfileModal = lazy(() =>
  import("./PersonaProfileModal").then((m) => ({ default: m.PersonaProfileModal })),
);
const RoomAuthModal = lazy(() =>
  import("./RoomAuthModal").then((m) => ({ default: m.RoomAuthModal })),
);
const SettingsWindow = lazy(() =>
  import("./SettingsWindow").then((m) => ({ default: m.SettingsWindow })),
);
const SummaryBatonDialog = lazy(() =>
  import("./SummaryBatonDialog").then((m) => ({ default: m.SummaryBatonDialog })),
);

/**
 * P6-D 第二阶段：App() 返回树里 5 个全局浮层（Persona 资料卡 / 摘要接力 / 房间鉴权 /
 * 设置窗口 / 历史搜索）的容器化抽取。JSX 逐字搬运、行为零改动；
 * 状态、setter、回调与 ref 全部经 props 显式注入。
 */
export interface AppOverlaysProps {
  profilePersona: Persona | null;
  setProfilePersona: React.Dispatch<React.SetStateAction<Persona | null>>;
  handleOpenPersonaDirectMessage: (persona: Persona, options?: { observeOnly?: boolean; groupRoomId?: string }) => Promise<void>;
  handleSavePersonaProfile: (personaId: string, payload: { name: string; avatar: string; bio: string; role?: string }) => Promise<void>;
  handleTogglePersonaContacts: (persona: Persona, nextInContacts: boolean) => Promise<void>;
  showSummaryBaton: boolean;
  setShowSummaryBaton: React.Dispatch<React.SetStateAction<boolean>>;
  selectedRoom: VirtualRoom | null;
  handleStartDraft: (prefillText?: string, options?: { skipDetach?: boolean }) => void;
  showRoomAuthModal: boolean;
  setShowRoomAuthModal: React.Dispatch<React.SetStateAction<boolean>>;
  rooms: VirtualRoom[];
  upsertFreshRoom: (incoming: VirtualRoom) => void;
  showSettingsWindow: boolean;
  settingsTab: SettingsTabId;
  settingsSubTabs: SettingsSubTabState;
  setSettingsTab: React.Dispatch<React.SetStateAction<SettingsTabId>>;
  setSettingsSubTabs: React.Dispatch<React.SetStateAction<SettingsSubTabState>>;
  setShowSettingsWindow: React.Dispatch<React.SetStateAction<boolean>>;
  handleLoadSettingsTabData: (tab: SettingsTabId) => void;
  refreshSettingsHealth: (patch?: LlmHealthMutationPatch) => Promise<void>;
  health: HealthInfo | null;
  hub: SopHubSnapshot | null;
  trails: TrailEntry[];
  traces: TurnTrace[];
  uiPlugins: UiPluginStateMap;
  handleToggleUiPlugin: (id: UiPluginId) => void;
  handleIosSimulatorStatusChange: (next: IosSimulatorPluginStatus) => void;
  handleOpenIosSimulator: () => void;
  sending: boolean;
  reviewRunning: boolean;
  detachForegroundTurnToBackground: () => void;
  setActiveRail: React.Dispatch<React.SetStateAction<RailSectionId>>;
  setSopMemoryTab?: React.Dispatch<React.SetStateAction<SopMemoryStageTab>>;
  setDraftMode: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveRoomId: React.Dispatch<React.SetStateAction<string>>;
  setDraftNotices: React.Dispatch<React.SetStateAction<string[]>>;
  setDraftTextForKey: (draftKey: string, val: string) => void;
  setPendingAiGuidePrompt: React.Dispatch<React.SetStateAction<string | null>>;
  setPendingRoomAutoSend?: React.Dispatch<React.SetStateAction<{ roomId: string; prompt: string } | null>>;
  setHub: React.Dispatch<React.SetStateAction<SopHubSnapshot | null>>;
  applyHealthMutation: (patch: Partial<HealthInfo>) => void;
  refreshSopStatus: () => Promise<void>;
  activeRoomId: string;
  setRooms: React.Dispatch<React.SetStateAction<VirtualRoom[]>>;
  setPersonas: React.Dispatch<React.SetStateAction<Persona[]>>;
  clearUnreadRoomStatus: (roomId: string) => void;
  loadComposerDraftForKey: (draftKey: string) => void;
  loadRoomMessages: (roomId: string, segmentId?: string, topicSummary?: string) => Promise<SegmentResponse | null>;
  roomMessagesCacheRef: React.RefObject<Map<string, SegmentResponse>>;
  unreadRoomStatusesRef: React.RefObject<Record<string, UnreadRoomStatus>>;
  setUnreadRoomStatuses: React.Dispatch<React.SetStateAction<Record<string, UnreadRoomStatus>>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  clearComposerDraftForKey: (draftKey: string) => void;
  refreshAll: () => Promise<{ rooms: VirtualRoom[]; personas: Persona[] }>;
  handleForceRollover: () => Promise<void>;
  setTraces: React.Dispatch<React.SetStateAction<TurnTrace[]>>;
  setTrails: React.Dispatch<React.SetStateAction<TrailEntry[]>>;
  appUpdateState: AppUpdateState | null;
  setAppUpdateState: React.Dispatch<React.SetStateAction<AppUpdateState | null>>;
  showSearch: boolean;
  setShowSearch: React.Dispatch<React.SetStateAction<boolean>>;
  handleJumpToSegment: (segmentId: string, topicSummary?: string, messageId?: string) => Promise<void>;
}

export function AppOverlays({
  profilePersona,
  setProfilePersona,
  handleOpenPersonaDirectMessage,
  handleSavePersonaProfile,
  handleTogglePersonaContacts,
  showSummaryBaton,
  setShowSummaryBaton,
  selectedRoom,
  handleStartDraft,
  showRoomAuthModal,
  setShowRoomAuthModal,
  rooms,
  upsertFreshRoom,
  showSettingsWindow,
  settingsTab,
  settingsSubTabs,
  setSettingsTab,
  setSettingsSubTabs,
  setShowSettingsWindow,
  handleLoadSettingsTabData,
  refreshSettingsHealth,
  health,
  hub,
  trails,
  traces,
  uiPlugins,
  handleToggleUiPlugin,
  handleIosSimulatorStatusChange,
  handleOpenIosSimulator,
  sending,
  reviewRunning,
  detachForegroundTurnToBackground,
  setActiveRail,
  setSopMemoryTab,
  setDraftMode,
  setActiveRoomId,
  setDraftNotices,
  setDraftTextForKey,
  setPendingAiGuidePrompt,
  setPendingRoomAutoSend,
  setHub,
  applyHealthMutation,
  refreshSopStatus,
  activeRoomId,
  setRooms,
  setPersonas,
  clearUnreadRoomStatus,
  loadComposerDraftForKey,
  loadRoomMessages,
  roomMessagesCacheRef,
  unreadRoomStatusesRef,
  setUnreadRoomStatuses,
  setMessages,
  clearComposerDraftForKey,
  refreshAll,
  handleForceRollover,
  setTraces,
  setTrails,
  appUpdateState,
  setAppUpdateState,
  showSearch,
  setShowSearch,
  handleJumpToSegment,
}: AppOverlaysProps) {
  return (
    <>
      {/* WeChat-style Minimal Persona Profile Card */}
      {Boolean(profilePersona) && (
        <Suspense fallback={null}>
          <PersonaProfileModal
            open={Boolean(profilePersona)}
            persona={profilePersona}
            onOpenChange={(v) => {
              if (!v) setProfilePersona(null);
            }}
            onSendMessage={handleOpenPersonaDirectMessage}
            onSaveProfile={handleSavePersonaProfile}
            onToggleContacts={handleTogglePersonaContacts}
          />
        </Suspense>
      )}

      {/* Plain-text Summary / Baton Dialog */}
      {showSummaryBaton && (
        <Suspense fallback={null}>
          <SummaryBatonDialog
            open={showSummaryBaton}
            room={selectedRoom}
            onOpenChange={setShowSummaryBaton}
            onStartNewChatWithBaton={(plainText) => {
              handleStartDraft(plainText);
            }}
          />
        </Suspense>
      )}

      {showRoomAuthModal && (
        <Suspense fallback={null}>
          <RoomAuthModal
            open={showRoomAuthModal}
            room={selectedRoom}
            allRooms={rooms}
            onOpenChange={setShowRoomAuthModal}
            onRoomUpdated={(updatedRoom) => {
              upsertFreshRoom(updatedRoom);
            }}
          />
        </Suspense>
      )}

      {/* Unified Two-Column Secondary Settings Window */}
      {showSettingsWindow && (
        <PaneErrorBoundary paneLabel="Settings" resetKey={showSettingsWindow ? settingsTab : "closed"}>
          <Suspense fallback={null}>
            <SettingsWindow
        open={showSettingsWindow}
        activeTab={settingsTab}
        subTabs={settingsSubTabs}
        onTabChange={(next) => {
          setSettingsTab(next);
          handleLoadSettingsTabData(next);
        }}
        onSubTabChange={(key, value) => {
          setSettingsSubTabs((prev) => ({ ...prev, [key]: value }));
        }}
        onOpenChange={setShowSettingsWindow}
        onRefreshHealth={refreshSettingsHealth}
        health={health}
        room={selectedRoom}
        hub={hub}
        trails={trails}
        traces={traces}
        pluginStates={uiPlugins}
        onTogglePlugin={handleToggleUiPlugin}
        onIosSimulatorStatusChange={handleIosSimulatorStatusChange}
        onOpenIosSimulatorTab={handleOpenIosSimulator}
        onStartAiGuide={(prompt, _title, targetPersonaId) => {
          setShowSettingsWindow(false);
          if (sending || reviewRunning) {
            detachForegroundTurnToBackground();
          }
          setActiveRail("chats");
          if (targetPersonaId && setPendingRoomAutoSend) {
            const targetRoom = rooms.find(
              (r) =>
                r.kind !== "group" &&
                !r.parentGroupId &&
                !r.archived &&
                !r.deletedAt &&
                r.primaryPersonaId === targetPersonaId,
            );
            if (targetRoom) {
              setDraftMode(false);
              setActiveRoomId(targetRoom.id);
              setPendingRoomAutoSend({ roomId: targetRoom.id, prompt });
              return;
            }
          }
          setDraftMode(true);
          setActiveRoomId("");
          setDraftNotices([]);
          setDraftTextForKey("draft", "");
          setPendingAiGuidePrompt(prompt);
        }}
        onSaveLlmAndContext={async (payload) => {
          // Context settings only: never POST /api/config/llm from here. LLM mutations are
          // sent as PATCH /api/config/llm/modules/:id by the dialog itself.
          if (!payload.context) return;
          const ctxRes = await api.updateContextConfig(payload.context);
          if (ctxRes.hub) {
            setHub(ctxRes.hub);
          }
          // Write the response back into health (and invalidate older in-flight polls).
          applyHealthMutation({
            kernelConfig: ctxRes.context,
            ...(ctxRes.tokenOptimization ? { tokenOptimization: ctxRes.tokenOptimization } : {}),
          });
          return { context: ctxRes.context, tokenOptimization: ctxRes.tokenOptimization };
        }}
        onAuthPolicyUpdated={() => {
          void refreshSopStatus();
        }}
        onRoomUpdated={upsertFreshRoom}
        onRestoredFromTrash={(updatedRooms, restoredRoom, updatedPersonas) => {
          if ((sending || reviewRunning) && restoredRoom.id !== activeRoomId) {
            detachForegroundTurnToBackground();
          }
          setRooms(updatedRooms);
          if (updatedPersonas) setPersonas(updatedPersonas);
          clearUnreadRoomStatus(restoredRoom.id);
          setDraftMode(false);
          setDraftNotices([]);
          setActiveRail("chats");
          setActiveRoomId(restoredRoom.id);
          loadComposerDraftForKey(restoredRoom.id);
          void loadRoomMessages(restoredRoom.id);
        }}
        activeChatCount={
          rooms.filter((r) => !r.archived && (!r.parentGroupId || r.kind === "group")).length
        }
        onAllChatsCleared={(updatedRooms, updatedPersonas) => {
          if (sending || reviewRunning) {
            detachForegroundTurnToBackground();
          }
          roomMessagesCacheRef.current.clear();
          setRooms(updatedRooms);
          setPersonas(updatedPersonas);
          unreadRoomStatusesRef.current = {};
          saveUnreadRoomStatuses({});
          setUnreadRoomStatuses({});
          setMessages([]);
          for (const r of rooms) {
            clearComposerDraftForKey(r.id);
          }
          clearComposerDraftForKey(DRAFT_FALLBACK_KEY);
          handleStartDraft("", { skipDetach: true });
        }}
        onRefreshAll={async () => {
          await refreshAll();
        }}
        onForceRollover={handleForceRollover}
        onClearTraces={async () => {
          await api.clearTraces();
          setTraces([]);
        }}
        onTrailAdded={(nextTrails) => {
          setTrails(nextTrails);
        }}
        onSynced={() => {
          // SopInspectorDrawer renders quiet inline feedback directly inside SettingsWindow
        }}
        onLoadTabData={handleLoadSettingsTabData}
        onOpenSopMemoryFullscreen={(tab) => {
          setShowSettingsWindow(false);
          setSopMemoryTab?.(tab);
          setActiveRail("sop-memory");
          void refreshSopStatus();
        }}
        appUpdateState={appUpdateState}
        onAppUpdateStateChange={setAppUpdateState}
      />
          </Suspense>
        </PaneErrorBoundary>
      )}

      {/* History Search & Segment Bookmarks Dialog (Accessed via `...` -> 查找聊天记录) */}
      {showSearch && (
        <Suspense fallback={null}>
          <HistorySearchDialog
            open={showSearch}
            onOpenChange={setShowSearch}
            roomId={selectedRoom?.id || ""}
            roomLabel={selectedRoom?.name}
            onJumpToSegment={handleJumpToSegment}
          />
        </Suspense>
      )}
    </>
  );
}
