import { OPEN_TERMINAL_EVENT } from "./terminal-bus";
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Toaster, toast } from "sonner";
import {
  api,
  type ApprovalDecision,
  type ChatAttachment,
  type ChatMessage,
  type ExecutionStep,
  type GroupOriginExcerpt,
  type CoreHealthAlert,
  type HealthInfo,
  type InteractivePromptPayload,
  type IosSimulatorPluginStatus,
  type LlmProviderMode,
  type LlmSwitchedEvent,
  type PendingApprovalRequest,
  type PermissionProfilePreset,
  type Persona,
  type RewindFilePreviewItem,
  type SegmentResponse,
  type SopHubSnapshot,
  type TaskPlanStep,
  type TrailEntry,
  type TurnTrace,
  type VirtualRoom,
} from "./api";
import { ActivityRail } from "./components/ActivityRail";
import { AudioPlayerProvider } from "./components/AudioPlayerContext";
import { useGlobalBuiltinBrowserBridge } from "./hooks/useBuiltinBrowserBridge";
import {
  BROWSER_TABS_STORAGE_KEY,
  deserializeBrowserTabsState,
  isNewTabUrl,
} from "./utils/browser-tabs";
import type { LiveReviewState } from "./components/GroupReviewStage";
import { AppOverlays } from "./components/AppOverlays";
import { AppLeftColumn } from "./components/AppLeftColumn";
import { AppCenterColumn } from "./components/AppCenterColumn";
import { AppRightColumn } from "./components/AppRightColumn";
import { ActiveTasksPill } from "./components/ActiveTasksPill";
import { CoreHealthAlertBanner } from "./components/CoreHealthAlertBanner";
import { usePaneLayout } from "./hooks/usePaneLayout";
import { useRightPaneTabs } from "./hooks/useRightPaneTabs";
import { useSchedulerDomain } from "./hooks/useSchedulerDomain";
import { useSettingsWindow } from "./hooks/useSettingsWindow";
import { useRoomAdminActions } from "./hooks/useRoomAdminActions";
import { useLanGate } from "./hooks/useLanGate";
import { useRoomMessagesSync } from "./hooks/useRoomMessagesSync";
import { useParallelGroupReview } from "./hooks/useParallelGroupReview";
import { useSquadPlanExecutor } from "./hooks/useSquadPlanExecutor";
import { useInteractivePrompt } from "./hooks/useInteractivePrompt";
import { useTurnStopControl } from "./hooks/useTurnStopControl";
import { useModelSwitchFeedback } from "./hooks/useModelSwitchFeedback";
import { useRewindActions } from "./hooks/useRewindActions";
import { useOlderSegmentLoader } from "./hooks/useOlderSegmentLoader";
import { useAttentionRooms } from "./hooks/useAttentionRooms";
import { useRoomLiveProjection } from "./hooks/useRoomLiveProjection";
import { useReturnGroupObserver } from "./hooks/useReturnGroupObserver";
import { useRightPaneQuickPanels } from "./hooks/useRightPaneQuickPanels";
import { useRoomArtifactSuggestions } from "./hooks/useRoomArtifactSuggestions";
import { useSegmentNavigationActions } from "./hooks/useSegmentNavigationActions";
import { useAddPersonasToChat } from "./hooks/useAddPersonasToChat";
import { useGroupMemberActions } from "./hooks/useGroupMemberActions";
import { usePersonaContactActions } from "./hooks/usePersonaContactActions";
import { useRoomSelection } from "./hooks/useRoomSelection";
import { useTurnSend } from "./hooks/useTurnSend";
import { useSquadFlowControls } from "./hooks/useSquadFlowControls";
import { useDraftTurnStart } from "./hooks/useDraftTurnStart";
import { useApprovalResolution } from "./hooks/useApprovalResolution";
import { useRoomPreferenceToggles } from "./hooks/useRoomPreferenceToggles";
import { useRoomStatusBuckets } from "./hooks/useRoomStatusBuckets";
import { usePersonaProfileActions } from "./hooks/usePersonaProfileActions";
import { useHealthRefreshActions } from "./hooks/useHealthRefreshActions";
import { usePickFirstVisibleRoom } from "./hooks/usePickFirstVisibleRoom";
import { useAuthPresetQuickSelect } from "./hooks/useAuthPresetQuickSelect";
import { useSegmentCacheOps } from "./hooks/useSegmentCacheOps";
import { useComposerDraftHelpers } from "./hooks/useComposerDraftHelpers";
import { useLiveTaskPlanFinalizer } from "./hooks/useLiveTaskPlanFinalizer";
import { turnStreamStore } from "./stores/turnStreamStore";
import { useRewindFileAndContinue } from "./hooks/useRewindFileAndContinue";
import type { RoomLiveTurnSnapshot } from "./hooks/useTurnStopControl";
import type {
  CommandPaletteAction,
  CommandPaletteView,
  ShortcutHelpRow,
} from "./components/CommandPalette";
import { NetworkStatusBanner } from "./components/NetworkStatusBanner";
import {
  loadOfflineQueue,
  markOfflineMessageAttempt,
  removeOfflineMessage,
} from "./utils/offline-send-queue";
import { UndoDeleteToast, type UndoDeletePayload } from "./components/UndoDeleteToast";
import { PaneErrorBoundary } from "./components/PaneErrorBoundary";
import { PersonaAvatar } from "./components/PersonaAvatar";
import { ResizableDivider } from "./components/ResizableDivider";

const ContactsSidebar = lazy(() =>
  import("./components/ContactsSidebar").then((m) => ({ default: m.ContactsSidebar })),
);
const AppConfirmDialogs = lazy(() =>
  import("./components/AppConfirmDialogs").then((m) => ({ default: m.AppConfirmDialogs })),
);
const CommandPalette = lazy(() =>
  import("./components/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
const ExpansionCenterModal = lazy(() =>
  import("./components/ExpansionCenterModal").then((m) => ({ default: m.ExpansionCenterModal })),
);
const EvolutionInboxModal = lazy(() =>
  import("./components/EvolutionInboxModal").then((m) => ({ default: m.EvolutionInboxModal })),
);
const UniversalSearchModal = lazy(() =>
  import("./components/UniversalSearchModal").then((m) => ({ default: m.UniversalSearchModal })),
);
const ShortcutCheatsheetModal = lazy(() =>
  import("./components/ShortcutCheatsheetModal").then((m) => ({
    default: m.ShortcutCheatsheetModal,
  })),
);
const WorkspaceSnapshotsModal = lazy(() =>
  import("./components/WorkspaceSnapshotsModal").then((m) => ({
    default: m.WorkspaceSnapshotsModal,
  })),
);
import { AppDialogHost } from "./components/AppDialogHost";
import { evolutionProbes } from "./utils/evolution-probes";
const LanAuthGate = lazy(() =>
  import("./components/LanAuthGate").then((m) => ({ default: m.LanAuthGate })),
);
const MobileNavDrawer = lazy(() =>
  import("./components/MobileNavDrawer").then((m) => ({ default: m.MobileNavDrawer })),
);
import {
  RightPaneHost,
  type RightPaneQuickPanelItem,
  type SuggestedArtifactItem,
} from "./components/RightPaneHost";
import type { LegacySettingsTabId } from "./components/SettingsWindow";
import { Sidebar } from "./components/Sidebar";
import { shellBridge, type AppUpdateState } from "./shell-bridge";
import { triggerDevReload } from "./utils/dev-reload";
import {
  findLastPersistedMessageId,
  loadRoomLastSeenMap,
  saveRoomLastSeenMap,
  type UnreadEntrySignal,
} from "./utils/scroll-anchor";
import type { LiveTaskPlanState } from "./components/TaskPlanTray";
import { OPEN_FILETREE_EVENT } from "./utils/filetree-bus";
import {
  BUILTIN_UI_PLUGINS,
  loadUiPluginStates,
  saveUiPluginStates,
  type UiPluginId,
  type UiPluginStateMap,
} from "./plugins";
import {
  extractArtifactsFromMessage,
  extractRoomMediaSequence,
} from "./plugins/artifact-extractor";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_TAB_ID,
  BUILTIN_FILETREE_PLUGIN_ID,
  BUILTIN_GIT_PLUGIN_ID,
  BUILTIN_GIT_TAB_ID,
  BUILTIN_MEMORY_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
  BUILTIN_TERMINAL_TAB_ID,
  CHAT_INFO_PLUGIN_ID,
  CHAT_INFO_TAB_ID,
  createBrowserTab,
  createChatInfoTab,
} from "./plugins/right-pane-tabs";
import {
  abandonSquadFlow,
  createSquadBoardTab,
  executeShallowSquadDispatch,
  extractGroupReviewFromMessage,
  extractSquadPlanFromMessage,
  findLatestSquadRecordForRoom,
  getActiveSquadGroupForRoom,
  getPausedSquadRecordForRoom,
  getSquadDispatchRecord,
  hasGroupActiveWorkflow,
  isAutoConjuredHostPersona,
  isEphemeralSquadPersona,
  isShortExecuteConfirmation,
  pauseSquadFlowForSteer,
  recordSquadFollowUpForGroup,
  resolveExplicitMentionInGroupClient,
  resolveGroupDefaultSpeakerClient,
  resolveGroupLeadPersonaClient,
  resolveGroupReviewTargets,
  resolveSquadWorkflowTargetGroup,
  resumeSquadFlow,
  SQUAD_BOARD_PLUGIN_ID,
  SQUAD_BOARD_TAB_ID,
  stopSquadFlowByRoom,
  type SquadDelegateSpec,
  type SquadDispatchRunRecord,
  type SquadLiveFlowSnapshot,
  type SquadPlanSpec,
  type SquadRemoveSpec,
} from "./plugins/squad-board";
import {
  computeRoomResourceActivityByRoom,
  createSchedulerTab,
  isProgrammaticWaitTask,
  SCHEDULER_PLUGIN_ID,
  SCHEDULER_TAB_ID,
} from "./plugins/scheduler";
import {
  IOS_SIMULATOR_PLUGIN_ID,
  IOS_SIMULATOR_TAB_ID,
} from "./plugins/ios-simulator";
import {
  DEFAULT_FONT_SCALE,
  formatChatBodyFontPx,
  formatFontScalePercent,
  useAppPreferences,
} from "./preferences";
import type { SopMemoryStageTab } from "./components/SopMemoryStage";

const TokenOptimizationStage = lazy(() =>
  import("./components/TokenOptimizationStage").then((m) => ({ default: m.TokenOptimizationStage })),
);
const MissionControlStage = lazy(() =>
  import("./components/MissionControlStage").then((m) => ({ default: m.MissionControlStage })),
);
const SopMemoryStage = lazy(() =>
  import("./components/SopMemoryStage").then((m) => ({ default: m.SopMemoryStage })),
);
const UsageDashboard = lazy(() =>
  import("./components/UsageDashboard").then((m) => ({ default: m.UsageDashboard })),
);
const AbCompareModal = lazy(() =>
  import("./components/AbCompareModal").then((m) => ({ default: m.AbCompareModal })),
);
import {
  findDirectRoomForPersona,
  isManagerRoom,
  OPEN_ROOM_EVENT,
  registerManagerToggle,
  syncManagerNames,
} from "./utils/manager-registry";
import { playNotificationSlotSound } from "./audio";
import {
  buildRoomActivityStatusMap,
  loadUnreadRoomStatuses,
  mergeFreshRoomList,
  mergeFreshRoomSnapshot,
  resolveTerminalUnreadStatus,
  saveUnreadRoomStatuses,
  type LiveRoomTurnStatus,
  type UnreadRoomStatus,
} from "./utils/room-status";
import {
  clearDraftForKey,
  DRAFT_FALLBACK_KEY,
  getComposerDraftKey,
  isSystemSquadDispatchText,
  readDraftAttachments,
  readDraftText,
  writeDraftAttachments,
  writeDraftText,
} from "./utils/composer-drafts";
import {
  DEFAULT_SETTINGS_SUB_TABS,
  LEGACY_LAST_ROOM_STORAGE_KEY,
  loadPersistedWorkspaceState,
  savePersistedWorkspaceState,
  type PersistedWorkspaceState,
  type RailSectionId,
  type SelectedContactRef,
} from "./workspace-state";
import {
  DISMISSED_PROMPTS_STORAGE_KEY,
  LAYOUT_LIMITS,
  loadDismissedPromptIds,
  readStorage,
  saveDismissedPromptIds,
  writeStorage,
} from "./utils/app-shell-storage";


export default function App() {
  const {
    theme,
    resolvedTheme,
    language,
    sound,
    setTheme,
    stepFontScale,
    resetFontScale,
    t,
  } = useAppPreferences();
  const soundPrefsRef = useRef(sound);
  soundPrefsRef.current = sound;

  // Synchronously load the persisted workspace view snapshot so refreshes restore
  // the exact last screen (New Chat, specific room/segment, Settings tab, overlays, right pane)
  // without ever snapping back to a hardcoded room or flashing.
  const initialWorkspaceRef = useRef<PersistedWorkspaceState | null | undefined>(undefined);
  if (initialWorkspaceRef.current === undefined) {
    initialWorkspaceRef.current = loadPersistedWorkspaceState();
  }
  const initialWorkspace = initialWorkspaceRef.current;

  const [booting, setBooting] = useState<boolean>(true);
  const isLocalHostOrigin =
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "::1");
  const [lanGate, setLanGate] = useState<{
    checked: boolean;
    enabled: boolean;
    authenticated: boolean;
    isLoopback: boolean;
    pairing: boolean;
    errorMessage: string | null;
  }>(() => ({
    checked: isLocalHostOrigin,
    enabled: true,
    authenticated: isLocalHostOrigin,
    isLoopback: isLocalHostOrigin,
    pairing: false,
    errorMessage: null,
  }));
  const lanReady = lanGate.isLoopback || lanGate.authenticated;
  const workspaceHydratedRef = useRef<boolean>(false);
  const userNavigatedDuringBootRef = useRef<boolean>(false);
  const pendingProfilePersonaIdRef = useRef<string | null>(
    initialWorkspace?.overlays.profilePersonaId ?? null,
  );
  const pendingSegmentRestoreRef = useRef<{
    roomId: string;
    segmentId: string;
    segmentTopic?: string;
    messageId?: string;
  } | null>(
    initialWorkspace?.stage.kind === "room" && initialWorkspace.stage.segmentId
      ? {
          roomId: initialWorkspace.stage.roomId,
          segmentId: initialWorkspace.stage.segmentId,
          segmentTopic: initialWorkspace.stage.segmentTopic,
        }
      : null,
  );

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [liveTrafficLight, setLiveTrafficLight] = useState<HealthInfo["trafficLight"]>(undefined);
  const [liveCoreHealthAlert, setLiveCoreHealthAlert] = useState<CoreHealthAlert | null | undefined>(undefined);
  const [recoveringCore, setRecoveringCore] = useState(false);
  // Monotonic generation for `/api/health` polls: older responses must never overwrite a newer
  // health snapshot coming from a mutation response, SSE switch event or newer focus refresh.
  const healthGenerationRef = useRef(0);
  const [hub, setHub] = useState<SopHubSnapshot | null>(null);
  const [rooms, setRooms] = useState<VirtualRoom[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string>(
    initialWorkspace?.stage.kind === "room" ? initialWorkspace.stage.roomId : "",
  );
  const [draftMode, setDraftMode] = useState<boolean>(
    initialWorkspace?.stage.kind === "draft",
  );
  const [pendingAiGuidePrompt, setPendingAiGuidePrompt] = useState<string | null>(null);
  const [pendingRoomAutoSend, setPendingRoomAutoSend] = useState<{
    roomId: string;
    prompt: string;
  } | null>(null);
  const [activeRail, setActiveRail] = useState<RailSectionId>(
    initialWorkspace?.rail ?? "chats",
  );
  const [sopMemoryTab, setSopMemoryTab] = useState<SopMemoryStageTab>(
    initialWorkspace?.sopMemoryTab ?? "loop",
  );
  const [selectedContact, setSelectedContact] = useState<SelectedContactRef | null>(
    initialWorkspace?.selectedContact ?? null,
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);
  const [undoDeletePayload, setUndoDeletePayload] = useState<UndoDeletePayload | null>(null);
  const [undoRestoring, setUndoRestoring] = useState<boolean>(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesRoomId, setMessagesRoomId] = useState<string>("");
  const [oldestPrevSegId, setOldestPrevSegId] = useState<string | null>(null);
  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState<boolean>(false);
  const [olderCursor, setOlderCursor] = useState<{ beforeTs: number; beforeId: string | null } | null>(
    null,
  );
  const [loadingOlderMessages, setLoadingOlderMessages] = useState<boolean>(false);
  const [nextSegId, setNextSegId] = useState<string | null>(null);
  const [viewingSegmentRoomId, setViewingSegmentRoomId] = useState<string | null>(null);
  const [viewingSegmentId, setViewingSegmentId] = useState<string | null>(null);
  const [viewingSegmentTopic, setViewingSegmentTopic] = useState<string | undefined>(undefined);

  const [trails, setTrails] = useState<TrailEntry[]>([]);
  const [traces, setTraces] = useState<TurnTrace[]>([]);

  // Composer & live streaming state (per-room/role independent text & attachments)
  const draftTextMemoryRef = useRef<Record<string, string>>({});
  const draftAttachmentsMemoryRef = useRef<Record<string, ChatAttachment[]>>({});
  const initialDraftKey =
    initialWorkspace?.stage.kind === "draft"
      ? DRAFT_FALLBACK_KEY
      : initialWorkspace?.stage.kind === "room" && initialWorkspace.stage.roomId
        ? initialWorkspace.stage.roomId
        : "";
  const [inputText, setInputText] = useState<string>(() =>
    initialDraftKey ? readDraftText(initialDraftKey, draftTextMemoryRef.current) : "",
  );
  const [preferredSquadGroupId, setPreferredSquadGroupId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ChatAttachment[]>(() =>
    initialDraftKey ? readDraftAttachments(initialDraftKey, draftAttachmentsMemoryRef.current) : [],
  );
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [backgroundRunningRoomIds, setBackgroundRunningRoomIds] = useState<string[]>([]);
  const [liveRoomTurnStatuses, setLiveRoomTurnStatuses] = useState<
    Record<string, LiveRoomTurnStatus>
  >({});
  const [liveRoomStartedAt, setLiveRoomStartedAt] = useState<Record<string, number>>({});
  const [unreadRoomStatuses, setUnreadRoomStatuses] = useState<Record<string, UnreadRoomStatus>>(
    () => loadUnreadRoomStatuses(),
  );
  // High-frequency streaming turn state lives in external `turnStreamStore`
  // (`useSyncExternalStore`) so 100 tok/s SSE deltas trigger strictly 0 re-renders
  // of App, AppLeftColumn, AppCenterColumn, AppRightColumn, ChatStage, and ChatComposer.
  const setStreamingText = turnStreamStore.setStreamingText;
  const setStreamingSteps = turnStreamStore.setStreamingSteps;
  const setLiveTaskPlan = turnStreamStore.setLiveTaskPlan;
  const setStreamingPersona = turnStreamStore.setStreamingPersona;
  const setStreamingStartedAt = turnStreamStore.setStreamingStartedAt;
  const [liveInteractivePrompt, setLiveInteractivePrompt] = useState<{
    roomId: string;
    prompt: InteractivePromptPayload;
  } | null>(null);
  const [dismissedPromptIds, setDismissedPromptIds] = useState<Record<string, boolean>>(() =>
    loadDismissedPromptIds(),
  );
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalRequest[]>([]);
  const [globalPendingApprovals, setGlobalPendingApprovals] = useState<PendingApprovalRequest[]>([]);
  const [draftNotices, setDraftNotices] = useState<string[]>([]);
  const pendingRoomNoticesRef = useRef<Record<string, ChatMessage[]>>({});
  const pendingPinByRoomRef = useRef<Record<string, { pinned: boolean; token: number }>>({});
  const pinMutationSeqRef = useRef(0);

  const upsertFreshRoom = useCallback((incoming: VirtualRoom) => {
    const pendingPin = pendingPinByRoomRef.current[incoming.id]?.pinned;
    setRooms((prev) => {
      const existing = prev.find((r) => r.id === incoming.id);
      const merged = mergeFreshRoomSnapshot(
        existing,
        incoming,
        pendingPin !== undefined ? { pendingPin } : undefined,
      );
      return existing
        ? prev.map((r) => (r.id === incoming.id ? merged : r))
        : [merged, ...prev];
    });
  }, []);

  const reconcileFreshRoomList = useCallback((incomingList: VirtualRoom[]) => {
    setRooms((prev) => mergeFreshRoomList(incomingList, prev, pendingPinByRoomRef.current));
  }, []);

  // Per-room recent rewind info for one-click Undo banner (also preserves pre-rewind draft cleanly)
  const [lastRewindByRoom, setLastRewindByRoom] = useState<
    Record<
      string,
      {
        rewindId: string;
        removedCount: number;
        mode?: "after" | "before";
        restoredInputText?: string;
        prevDraftText?: string;
        prevAttachments?: ChatAttachment[];
      }
    >
  >({});

  // Inline Group Parallel Cross-Review (`@所有人`) state
  const [reviewRunning, setReviewRunning] = useState(false);
  const [liveReview, setLiveReview] = useState<LiveReviewState | null>(null);

  // Unified Squad Pipeline Flow live snapshots (keyed by groupRoomId) & paused micro-control state
  const [liveSquadFlowsByGroup, setLiveSquadFlowsByGroup] = useState<
    Record<string, SquadLiveFlowSnapshot>
  >({});
  const [pausedSquadRecord, setPausedSquadRecord] = useState<SquadDispatchRunRecord | null>(null);

  // Clean WeChat-style dialogs (restored from persisted workspace state on refresh)
  const [profilePersona, setProfilePersona] = useState<Persona | null>(null);
  const [showSummaryBaton, setShowSummaryBaton] = useState<boolean>(
    Boolean(initialWorkspace?.stage.kind === "room" && initialWorkspace.overlays.summaryBaton),
  );
  const [showRoomAuthModal, setShowRoomAuthModal] = useState<boolean>(false);
  const [draftAuthPreset, setDraftAuthPreset] = useState<PermissionProfilePreset | null>(null);
  const [appUpdateState, setAppUpdateState] = useState<AppUpdateState | null>(null);
  const [devReloading, setDevReloading] = useState(false);
  const [showSearch, setShowSearch] = useState<boolean>(
    Boolean(initialWorkspace?.stage.kind === "room" && initialWorkspace.overlays.historySearch),
  );
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const flashHighlightMessage = useCallback((messageId: string) => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    setHighlightedMessageId(messageId);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId((cur) => (cur === messageId ? null : cur));
      highlightTimerRef.current = null;
    }, 3200);
  }, []);
  const [confirmPromoteRoom, setConfirmPromoteRoom] = useState<VirtualRoom | null>(null);
  const [confirmStopTask, setConfirmStopTask] = useState<boolean>(false);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState<VirtualRoom | null>(null);
  const [deleteRoomError, setDeleteRoomError] = useState<string | null>(null);
  const [deletingRoom, setDeletingRoom] = useState<boolean>(false);
  const [confirmRewind, setConfirmRewind] = useState<{
    room: VirtualRoom;
    msg: ChatMessage;
    mode: "after" | "before";
    loadingPreview?: boolean;
    files?: RewindFilePreviewItem[];
    selectedPaths?: Record<string, boolean>;
  } | null>(null);
  const [rewinding, setRewinding] = useState<boolean>(false);
  const [confirmDissolveGroup, setConfirmDissolveGroup] = useState<VirtualRoom | null>(null);
  const [dissolvingGroup, setDissolvingGroup] = useState<boolean>(false);
  const [confirmBatchDeleteRooms, setConfirmBatchDeleteRooms] = useState<{
    rooms: VirtualRoom[];
    onDone?: () => void;
  } | null>(null);
  const [batchDeletingRooms, setBatchDeletingRooms] = useState<boolean>(false);
  const [confirmBatchCreateGroup, setConfirmBatchCreateGroup] = useState<{
    rooms: VirtualRoom[];
    personas: Persona[];
    onDone?: () => void;
  } | null>(null);
  const [batchGroupNameDraft, setBatchGroupNameDraft] = useState<string>("");
  const [batchCreatingGroup, setBatchCreatingGroup] = useState<boolean>(false);
  const [confirmBatchCleanContacts, setConfirmBatchCleanContacts] = useState<{
    rooms: VirtualRoom[];
    personas: Persona[];
    onDone?: () => void;
  } | null>(null);
  const [batchCleaningContacts, setBatchCleaningContacts] = useState<boolean>(false);

  // Layer 1 UI Plugin states & Right-side Modular Tabbed Workspace Host
  // (Seamlessly migrates legacy `overlays.infoSheet` into the unified RightPaneHost tab strip)
  const legacyInfoOpen = Boolean(
    initialWorkspace?.stage.kind === "room" && initialWorkspace.overlays.infoSheet,
  );
  const [uiPlugins, setUiPlugins] = useState<UiPluginStateMap>(() => loadUiPluginStates());
  const [rightPaneOpen, setRightPaneOpen] = useState<boolean>(
    Boolean(initialWorkspace?.rightPane.open || legacyInfoOpen),
  );
  const [iosSimStatus, setIosSimStatus] = useState<IosSimulatorPluginStatus | null>(null);

  const {
    rightPaneTabs,
    setRightPaneTabs,
    activeRightTabId,
    setActiveRightTabId,
    rightPaneRecent,
    rightPaneRevealSeq,
    hasSystemRightTab,
    isChatInfoOpen,
    isSquadBoardOpen,
    isSchedulerOpen,
    openTab,
    closeTabsByPlugin,
    handleOpenArtifact,
    handleReplaceArtifactTab,
    handleCloseRightTab,
    handleRemoveRightRecent,
    handleSelectRightTabStable,
    openChatInfoTab,
    openSquadBoardTab,
    openSchedulerTab,
    handleOpenIosSimulator,
    handleIosSimulatorStatusChange,
    handleOpenBuiltinBrowser,
    handleOpenBuiltinTerminal,
    handleOpenBuiltinGit,
    handleOpenBuiltinFileTree,
    handleOpenBuiltinMemory,
  } = useRightPaneTabs({
    initialWorkspace,
    legacyInfoOpen,
    rightPaneOpen,
    language,
    activeRail,
    setActiveRail,
    setRightPaneOpen,
    setIosSimStatus,
  });

  const {
    leftSidebarWidth,
    setLeftSidebarWidth,
    rightDrawerWidth,
    setRightDrawerWidth,
    rightDrawerExpanded,
    setRightDrawerExpanded,
    resizingPanel,
    setResizingPanel,
    viewportWidth,
    unifiedCardRef,
    dragStartWidthRef,
    hasDesktopLeft,
    effectiveCardWidth,
    effectiveLeftWidth,
    effectiveRightWidth,
    isRightExpanded,
    targetPaneMode,
    rightPaneMounted,
    visualPaneMode,
    rightFullWidth,
    centerWidthMode,
    isPaneAnimating,
    rightPaneBodyHibernated,
    clampLeftWidth,
    clampRightWidth,
  } = usePaneLayout({
    rightPaneOpen,
    initialExpanded: Boolean(initialWorkspace?.rightPane.open && initialWorkspace?.rightPane.expanded),
  });

  // Right-side reader/file manager is a built-in core capability (always available, never disabled by plugin switches)
  const canToggleRightPane = true;
  const isPreviewOpen = Boolean(rightPaneOpen);
  const [chatInfoFocusNameSeq, setChatInfoFocusNameSeq] = useState<number>(0);

  // Suppress browser/WKWebView context menu ("Reload / Inspect Element") across the app UI,
  // while keeping the native OS menu whenever the user selects text or right-clicks inside an editable input.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable ||
            target.closest("input, textarea, [contenteditable='true']")),
      );
      const hasSelection = Boolean(window.getSelection()?.toString().trim());
      if (!isEditable && !hasSelection) {
        e.preventDefault();
      }
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  const handleCollapseRightPane = useCallback(() => {
    React.startTransition(() => {
      setRightPaneOpen(false);
      setRightDrawerExpanded(false);
    });
  }, []);

  const handleToggleUiPlugin = useCallback((id: UiPluginId) => {
    setUiPlugins((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveUiPluginStates(next);
      if (!next[id] && (id === "squad-board" || id === "scheduler")) {
        closeTabsByPlugin(id);
      }
      return next;
    });
  }, [closeTabsByPlugin]);

  const enabledUiPluginsCount = useMemo(
    () => BUILTIN_UI_PLUGINS.filter((p) => uiPlugins[p.id]).length,
    [uiPlugins],
  );

  const skipNextLoadRoomIdRef = useRef<string | null>(null);
  const loadSeqRef = useRef<number>(0);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const activeStreamAbortRef = useRef<AbortController | null>(null);
  const steerInterruptInProgressRef = useRef<boolean>(false);
  const steerCancelledByStopRef = useRef<boolean>(false);
  const reattachAbortRef = useRef<AbortController | null>(null);
  const activeTurnRoomIdRef = useRef<string>("");
  const activeTurnRunIdRef = useRef<string>("");
  const stopFallbackTimerRef = useRef<number | null>(null);
  const detachedStreamsRef = useRef<WeakSet<AbortController>>(new WeakSet());
  const activeRoomIdRef = useRef<string>(activeRoomId);
  activeRoomIdRef.current = activeRoomId;
  const roomsRef = useRef<VirtualRoom[]>(rooms);
  roomsRef.current = rooms;
  const draftModeRef = useRef<boolean>(draftMode);
  draftModeRef.current = draftMode;
  const activeRailRef = useRef<RailSectionId>(activeRail);
  activeRailRef.current = activeRail;
  const nextSegIdRef = useRef<string | null>(nextSegId);
  nextSegIdRef.current = nextSegId;
  const paginationMetaRef = useRef({
    oldestPrevSegId,
    hasMoreOlderMessages,
    olderCursor,
  });
  paginationMetaRef.current = { oldestPrevSegId, hasMoreOlderMessages, olderCursor };
  const viewingSegmentRoomIdRef = useRef<string | null>(viewingSegmentRoomId);
  viewingSegmentRoomIdRef.current = viewingSegmentRoomId;
  const globalTurnSseSnapshotReceivedRef = useRef<boolean>(false);
  const prevSquadLiveGroupIdsRef = useRef<Set<string>>(new Set());
  const liveRoomTurnStatusesRef = useRef<Record<string, LiveRoomTurnStatus>>(liveRoomTurnStatuses);
  liveRoomTurnStatusesRef.current = liveRoomTurnStatuses;
  const backgroundRunningRoomIdsRef = useRef<string[]>(backgroundRunningRoomIds);
  backgroundRunningRoomIdsRef.current = backgroundRunningRoomIds;
  const roomMessagesCacheRef = useRef<Map<string, SegmentResponse>>(new Map());
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const roomLiveTurnCacheRef = useRef<Map<string, RoomLiveTurnSnapshot>>(new Map());
  const liveForegroundRef = useRef({
    sending: false,
    reviewRunning: false,
    pendingApprovals: [] as PendingApprovalRequest[],
    liveInteractivePrompt: null as { roomId: string; prompt: InteractivePromptPayload } | null,
    liveReview: null as LiveReviewState | null,
    get streamingText(): string {
      return turnStreamStore.getText();
    },
    get streamingSteps(): ExecutionStep[] {
      return turnStreamStore.getSteps();
    },
    get streamingPersona(): Persona | null {
      return turnStreamStore.getPersona();
    },
    get streamingStartedAt(): number | null {
      return turnStreamStore.getStartedAt();
    },
    get liveTaskPlan(): LiveTaskPlanState | null {
      return turnStreamStore.getTaskPlan();
    },
  });
  liveForegroundRef.current.sending = sending;
  liveForegroundRef.current.reviewRunning = reviewRunning;
  liveForegroundRef.current.pendingApprovals = pendingApprovals;
  liveForegroundRef.current.liveInteractivePrompt = liveInteractivePrompt;
  liveForegroundRef.current.liveReview = liveReview;
  const liveRoomRunIdsRef = useRef<Record<string, string>>({});
  const notifiedNoticeKeysRef = useRef<Set<string>>(new Set());
  const unreadRoomStatusesRef = useRef<Record<string, UnreadRoomStatus>>(unreadRoomStatuses);
  unreadRoomStatusesRef.current = unreadRoomStatuses;
  const roomLastSeenMessageIdRef = useRef<Record<string, string>>(loadRoomLastSeenMap());
  const recordRoomLastSeen = useCallback((roomId: string, msgId: string) => {
    if (!roomId || !msgId) return;
    if (roomLastSeenMessageIdRef.current[roomId] === msgId) return;
    roomLastSeenMessageIdRef.current[roomId] = msgId;
    saveRoomLastSeenMap(roomLastSeenMessageIdRef.current);
  }, []);
  const roomFreshVersionRef = useRef<Record<string, number>>({});
  const [roomFreshVersions, setRoomFreshVersions] = useState<Record<string, number>>({});
  const bumpRoomFreshVersion = useCallback((roomId: string) => {
    if (!roomId) return;
    const next = (roomFreshVersionRef.current[roomId] || 0) + 1;
    roomFreshVersionRef.current = {
      ...roomFreshVersionRef.current,
      [roomId]: next,
    };
    setRoomFreshVersions((prev) => ({ ...prev, [roomId]: next }));
  }, []);
  const [unreadEntrySignal, setUnreadEntrySignal] = useState<UnreadEntrySignal | null>(null);
  const triggerUnreadEntryForRoom = useCallback(
    (roomId: string, requireFreshFetch = false) => {
      if (!roomId || !unreadRoomStatusesRef.current[roomId]) return;
      const currentVer = roomFreshVersionRef.current[roomId] || 0;
      setUnreadEntrySignal({
        roomId,
        afterMessageId: roomLastSeenMessageIdRef.current[roomId] ?? null,
        seq: Date.now(),
        minFreshVersion: requireFreshFetch ? currentVer + 1 : currentVer,
      });
    },
    [],
  );
  const consumeUnreadEntrySignal = useCallback((roomId: string) => {
    setUnreadEntrySignal((prev) => (prev && prev.roomId === roomId ? null : prev));
  }, []);
  const markedTerminalRunIdsRef = useRef<Set<string>>(new Set());

  const recordMarkedRunId = useCallback((runId?: string) => {
    if (!runId) return;
    const set = markedTerminalRunIdsRef.current;
    set.add(runId);
    if (set.size > 200) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
  }, []);

  const createClientRunId = useCallback(
    () => `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    [],
  );

  const clearUnreadRoomStatus = useCallback((roomId: string) => {
    if (!roomId) return;
    if (unreadRoomStatusesRef.current[roomId]) {
      const nextRef = { ...unreadRoomStatusesRef.current };
      delete nextRef[roomId];
      unreadRoomStatusesRef.current = nextRef;
    }
    setUnreadRoomStatuses((prev) => {
      if (!(roomId in prev)) return prev;
      const next = { ...prev };
      delete next[roomId];
      saveUnreadRoomStatuses(next);
      return next;
    });
  }, []);

  const markUnreadRoomStatus = useCallback((roomId: string, status: UnreadRoomStatus) => {
    if (!roomId) return;
    unreadRoomStatusesRef.current = {
      ...unreadRoomStatusesRef.current,
      [roomId]: status,
    };
    setUnreadRoomStatuses((prev) => {
      if (prev[roomId] === status) return prev;
      const next = { ...prev, [roomId]: status };
      saveUnreadRoomStatuses(next);
      return next;
    });
  }, []);

  const acknowledgeRoomUnread = useCallback(
    (roomId: string) => {
      if (!roomId || !unreadRoomStatusesRef.current[roomId]) return;
      clearUnreadRoomStatus(roomId);
    },
    [clearUnreadRoomStatus],
  );

  const markLiveRoomTurnStarted = useCallback(
    (roomId: string, startedAt?: number) => {
      if (!roomId) return;
      const ts = typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt > 0
        ? startedAt
        : Date.now();
      setLiveRoomStartedAt((prev) => {
        if (prev[roomId] === ts) return prev;
        return { ...prev, [roomId]: ts };
      });
    },
    [],
  );

  const clearLiveRoomTurnStatus = useCallback((roomId: string) => {
    if (!roomId) return;
    roomLiveTurnCacheRef.current.delete(roomId);
    setLiveRoomTurnStatuses((prev) => {
      if (!(roomId in prev)) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    setLiveRoomStartedAt((prev) => {
      if (!(roomId in prev)) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    setBackgroundRunningRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : prev,
    );
  }, []);

  const clearStopFallbackTimer = useCallback(() => {
    if (stopFallbackTimerRef.current !== null) {
      window.clearTimeout(stopFallbackTimerRef.current);
      stopFallbackTimerRef.current = null;
    }
  }, []);

  const selectedRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId],
  );

  const {
    scheduleRefreshSeq,
    setScheduleRefreshSeq,
    scheduledTasks,
    setScheduledTasks,
    scheduleIndicator,
    setScheduleIndicator,
    schedulerPreferredMode,
    schedulerPreferredModeSeq,
    schedulerFocusTaskId,
    schedulerFocusTaskSeq,
    handleOpenScheduler,
    handleToggleSchedulerFromRail,
    waitingScheduleByRoom,
  } = useSchedulerDomain({
    lanReady,
    schedulerEnabled: uiPlugins.scheduler,
    rooms,
    selectedRoom,
    openSchedulerTab,
    activeRail,
    setActiveRail,
    isPreviewOpen,
    isSchedulerOpen,
    handleCollapseRightPane,
  });

  const { pickFirstVisibleRoom } = usePickFirstVisibleRoom({
  });

  /**
   * Applies a health slice from a mutation response (`llm`/`modules`/`providers`) or a context
   * save. Bumps the health generation so any older in-flight poll response is ignored.
   */
  const { applyHealthMutation, refreshHealthOnly, applyHealthMutationPatch, refreshSettingsHealth, refreshAll, refreshSopStatus } = useHealthRefreshActions({
    healthGenerationRef,
    reconcileFreshRoomList,
    setHealth,
    setHub,
    setLiveTrafficLight,
    setPersonas,
    setTraces,
    setTrails,
  });

  const {
    showSettingsWindow,
    setShowSettingsWindow,
    settingsTab,
    setSettingsTab,
    settingsSubTabs,
    setSettingsSubTabs,
    handleLoadSettingsTabData,
    openSettingsWindow,
  } = useSettingsWindow({
    initialOpen: Boolean(initialWorkspace?.settings.open),
    initialTab: initialWorkspace?.settings.tab ?? "general",
    initialSubTabs: initialWorkspace?.settings.subTabs ?? DEFAULT_SETTINGS_SUB_TABS,
    refreshSopStatus,
    setTraces,
  });

  const { appendSystemNotice, applyLlmSwitchedEvent, handleQuickSelectModel } = useModelSwitchFeedback({
    activeRoomId,
    activeRoomIdRef,
    applyHealthMutationPatch,
    draftMode,
    draftModeRef,
    health,
    healthGenerationRef,
    notifiedNoticeKeysRef,
    pendingRoomNoticesRef,
    rooms,
    setDraftNotices,
    setHealth,
    setMessages,
    setRooms,
    upsertFreshRoom,
  });

  const { handleQuickSelectAuthPreset } = useAuthPresetQuickSelect({
    activeRoomId,
    appendSystemNotice,
    draftMode,
    setDraftAuthPreset,
    upsertFreshRoom,
  });

  const { invalidateRoomMessagesCache, cacheRoomSegmentWindow, syncSegmentPaginationState, clearLastRewindForRoom } = useSegmentCacheOps({
    roomMessagesCacheRef,
    setHasMoreOlderMessages,
    setLastRewindByRoom,
    setNextSegId,
    setOlderCursor,
    setOldestPrevSegId,
    setViewingSegmentId,
    setViewingSegmentRoomId,
    setViewingSegmentTopic,
  });

  const { loadRoomMessages } = useRoomMessagesSync({
    lanReady,
    activeRoomId,
    draftMode,
    activeRoomIdRef,
    activeTurnRoomIdRef,
    draftModeRef,
    activeRailRef,
    nextSegIdRef,
    loadSeqRef,
    roomMessagesCacheRef,
    pendingRoomNoticesRef,
    prevSquadLiveGroupIdsRef,
    setMessages,
    setMessagesRoomId,
    setLiveSquadFlowsByGroup,
    setPausedSquadRecord,
    invalidateRoomMessagesCache,
    cacheRoomSegmentWindow,
    syncSegmentPaginationState,
    bumpRoomFreshVersion,
    appendSystemNotice,
    getUiActions: () => latestUiActionsRef.current,
  });

  const { checkLanGate, handleSubmitLanPasscode } = useLanGate({
    isLocalHostOrigin,
    setLanGate,
  });

  useEffect(() => {
    if (!lanReady) return;
    Promise.all([
      refreshAll(),
      api
        .listActiveTurns()
        .catch(() => ({ runningRoomIds: [], recentlyFinishedRoomIds: [], statuses: [] })),
    ])
      .then(([{ rooms: loadedRooms, personas: loadedPersonas }, activeTurns]) => {
        if (!globalTurnSseSnapshotReceivedRef.current) {
          setBackgroundRunningRoomIds(activeTurns.runningRoomIds);
          if (activeTurns.statuses && activeTurns.statuses.length > 0) {
            const initialLive: Record<string, LiveRoomTurnStatus> = {};
            const initialStartedAt: Record<string, number> = {};
            for (const item of activeTurns.statuses) {
              initialLive[item.roomId] =
                item.status === "waiting_approval" ? "waiting_approval" : "typing";
              if (typeof item.startedAt === "number" && Number.isFinite(item.startedAt)) {
                initialStartedAt[item.roomId] = item.startedAt;
              }
              if (item.runId) {
                liveRoomRunIdsRef.current[item.roomId] = item.runId;
              }
            }
            liveRoomTurnStatusesRef.current = initialLive;
            setLiveRoomTurnStatuses(initialLive);
            if (Object.keys(initialStartedAt).length > 0) {
              setLiveRoomStartedAt(initialStartedAt);
            }
          }
        }
        const persisted = initialWorkspaceRef.current;

        // Restore persona profile modal if it was open before refresh
        const pendingPersonaId = pendingProfilePersonaIdRef.current;
        pendingProfilePersonaIdRef.current = null;
        if (pendingPersonaId) {
          const matchedPersona = loadedPersonas.find((p) => p.id === pendingPersonaId) || null;
          setProfilePersona(matchedPersona);
        }

        // If the user already manually navigated while initial boot was in flight, respect their action
        if (!userNavigatedDuringBootRef.current) {
          const runningRoom =
            activeTurns.runningRoomIds.length > 0
              ? loadedRooms.find((r) => r.id === activeTurns.runningRoomIds[0] && !r.archived)
              : null;

          if (persisted) {
            if (persisted.stage.kind === "draft") {
              setDraftMode(true);
              setActiveRoomId("");
              loadComposerDraftForKey(DRAFT_FALLBACK_KEY);
              setShowSummaryBaton(false);
              setShowSearch(false);
            } else {
              const savedRoomId = persisted.stage.roomId;
              const savedRoom = loadedRooms.find(
                (r) => r.id === savedRoomId && !r.archived,
              );
              if (savedRoom) {
                setActiveRoomId(savedRoom.id);
                setDraftMode(false);
                loadComposerDraftForKey(savedRoom.id);
              } else {
                // Saved room was deleted/archived externally — fall back cleanly
                pendingSegmentRestoreRef.current = null;
                setShowSummaryBaton(false);
                setShowSearch(false);
                const fallback = runningRoom || pickFirstVisibleRoom(loadedRooms);
                if (fallback) {
                  setActiveRoomId(fallback.id);
                  setDraftMode(false);
                  loadComposerDraftForKey(fallback.id);
                } else {
                  setActiveRoomId("");
                  setDraftMode(true);
                  loadComposerDraftForKey(DRAFT_FALLBACK_KEY);
                }
              }
            }
          } else {
            // First boot (or migration from legacy last-room storage key)
            const legacyRoomId = readStorage(LEGACY_LAST_ROOM_STORAGE_KEY);
            const legacyRoom = legacyRoomId
              ? loadedRooms.find((r) => r.id === legacyRoomId && !r.archived)
              : null;
            const target = legacyRoom || runningRoom || pickFirstVisibleRoom(loadedRooms);
            if (target) {
              setActiveRoomId(target.id);
              setDraftMode(false);
              loadComposerDraftForKey(target.id);
            } else {
              setActiveRoomId("");
              setDraftMode(true);
              loadComposerDraftForKey(DRAFT_FALLBACK_KEY);
            }
          }
        }

        workspaceHydratedRef.current = true;
        setBooting(false);

        const currentActiveRoomId = !draftModeRef.current ? activeRoomIdRef.current : "";
        const finishedDuringBoot = new Set<string>(activeTurns.recentlyFinishedRoomIds || []);
        if (globalTurnSseSnapshotReceivedRef.current) {
          for (const rid of activeTurns.runningRoomIds) {
            if (!(rid in liveRoomTurnStatusesRef.current)) {
              finishedDuringBoot.add(rid);
            }
          }
        }
        if (
          currentActiveRoomId &&
          finishedDuringBoot.has(currentActiveRoomId) &&
          !nextSegIdRef.current &&
          (activeTurnRoomIdRef.current !== currentActiveRoomId ||
            !activeStreamAbortRef.current ||
            activeStreamAbortRef.current.signal.aborted)
        ) {
          invalidateRoomMessagesCache(currentActiveRoomId);
          void loadRoomMessages(currentActiveRoomId).catch(() => {});
        }
      })
      .catch((err) => {
        console.error(err);
        workspaceHydratedRef.current = true;
        setBooting(false);
      });
  }, [lanReady, refreshAll, pickFirstVisibleRoom]);

  // Global real-time room turn status state machine subscription (zero-polling SSE)
  useEffect(() => {
    if (!lanReady) return;
    return api.subscribeGlobalTurnEvents({
      onSchedulerUpdated: () => {
        setScheduleRefreshSeq((n) => n + 1);
      },
      onSchedulerTriggered: (ev) => {
        // Optimistically clear completed programmatic wait tasks so capsules vanish immediately
        setScheduledTasks((prev) =>
          prev.filter((t) => !(t.id === ev.taskId && isProgrammaticWaitTask(t))),
        );
        setScheduleRefreshSeq((n) => n + 1);
        playNotificationSlotSound("scheduleTrigger", soundPrefsRef.current);
        api
          .listRooms()
          .then((res) => reconcileFreshRoomList(res.rooms))
          .catch(() => {});

        const isViewingNow =
          activeRailRef.current === "chats" &&
          !draftModeRef.current &&
          activeRoomIdRef.current === ev.roomId;

        if (ev.mode === "notify") {
          if (isViewingNow && !nextSegIdRef.current) {
            void loadRoomMessages(ev.roomId).catch(() => {});
          }
          markUnreadRoomStatus(ev.roomId, "awaiting_reply");
        }
      },
      onSnapshot: ({ runningRoomIds, recentlyFinishedRoomIds, statuses }) => {
        globalTurnSseSnapshotReceivedRef.current = true;
        setBackgroundRunningRoomIds(runningRoomIds);
        const next: Record<string, LiveRoomTurnStatus> = {};
        const nextRunIds: Record<string, string> = {};
        const nextStartedAt: Record<string, number> = {};
        for (const id of runningRoomIds) {
          next[id] = "typing";
        }
        for (const item of statuses) {
          next[item.roomId] =
            item.status === "waiting_approval" ? "waiting_approval" : "typing";
          if (typeof item.startedAt === "number" && Number.isFinite(item.startedAt)) {
            nextStartedAt[item.roomId] = item.startedAt;
          }
          if (item.runId) {
            nextRunIds[item.roomId] = item.runId;
          }
        }
        // Reconcile any room that finished while SSE was temporarily disconnected
        // or right during page refresh before SSE/REST completed.
        const prev = liveRoomTurnStatusesRef.current;
        const finishedRoomsToMark: string[] = [];
        const finishedViewingRooms: string[] = [];
        const candidateFinished = new Set<string>(Object.keys(prev));
        if (Array.isArray(recentlyFinishedRoomIds)) {
          for (const rid of recentlyFinishedRoomIds) {
            candidateFinished.add(rid);
          }
        }
        for (const prevRoomId of candidateFinished) {
          if (!(prevRoomId in next)) {
            const isViewing =
              activeRailRef.current === "chats" &&
              !draftModeRef.current &&
              activeRoomIdRef.current === prevRoomId;
            if (prevRoomId in prev) {
              finishedRoomsToMark.push(prevRoomId);
            }
            if (
              isViewing &&
              !nextSegIdRef.current &&
              (activeTurnRoomIdRef.current !== prevRoomId ||
                !activeStreamAbortRef.current ||
                activeStreamAbortRef.current.signal.aborted)
            ) {
              finishedViewingRooms.push(prevRoomId);
            }
          }
        }
        liveRoomTurnStatusesRef.current = next;
        liveRoomRunIdsRef.current = nextRunIds;
        setLiveRoomTurnStatuses(next);
        setLiveRoomStartedAt(nextStartedAt);
        if (finishedRoomsToMark.length > 0 || finishedViewingRooms.length > 0) {
          for (const rid of finishedRoomsToMark) {
            markUnreadRoomStatus(rid, "awaiting_reply");
          }
          for (const rid of finishedViewingRooms) {
            invalidateRoomMessagesCache(rid);
            void loadRoomMessages(rid).catch(() => {});
          }
          api
            .listRooms()
            .then((res) => reconcileFreshRoomList(res.rooms))
            .catch(() => {});
        }
      },
      onPluginOpenPane: (ev) => {
        if (ev.pluginId === IOS_SIMULATOR_PLUGIN_ID) {
          latestUiActionsRef.current.handleOpenIosSimulator?.();
        }
      },
      onRoomUpdated: (updatedRoom) => {
        latestUiActionsRef.current.applyExternalRoomUpdated(updatedRoom);
      },
      onRoomDeleted: (roomId) => {
        latestUiActionsRef.current.applyExternalRoomDeleted(roomId);
      },
      onRoomMessagesUpdated: ({ roomId, room }) => {
        if (room) {
          latestUiActionsRef.current.applyExternalRoomUpdated(room);
        }
        invalidateRoomMessagesCache(roomId);
        const isViewingNow =
          activeRailRef.current === "chats" &&
          !draftModeRef.current &&
          activeRoomIdRef.current === roomId;
        if (isViewingNow && !nextSegIdRef.current) {
          void loadRoomMessages(roomId).catch(() => {});
        }
      },
      onPendingApprovalsSnapshot: (pending) => {
        setGlobalPendingApprovals(pending);
      },
      onPermissionRequest: (request) => {
        setGlobalPendingApprovals((prev) => {
          const idx = prev.findIndex((p) => p.requestId === request.requestId);
          if (idx >= 0) {
            const copy = prev.slice();
            copy[idx] = request;
            return copy;
          }
          return [...prev, request];
        });
      },
      onPermissionResolved: ({ requestId }) => {
        setGlobalPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId));
        setPendingApprovals((prev) => prev.filter((p) => p.requestId !== requestId));
      },
      onTrafficLightUpdated: (snapshot) => {
        setLiveTrafficLight(snapshot);
      },
      onCoreHealthAlert: (alert) => {
        setLiveCoreHealthAlert(alert);
      },
      onStatus: (ev) => {
        if (ev.room) {
          const updatedRoom = ev.room;
          upsertFreshRoom(updatedRoom);
          if (updatedRoom.personas.length > 0) {
            setPersonas((prev) => {
              const byId = new Map(prev.map((p) => [p.id, p]));
              for (const p of updatedRoom.personas) byId.set(p.id, p);
              return Array.from(byId.values());
            });
          }
        }

        const isViewingNow =
          activeRailRef.current === "chats" &&
          !draftModeRef.current &&
          activeRoomIdRef.current === ev.roomId;

        if (ev.status === "running" || ev.status === "waiting_approval") {
          const isNewRun = Boolean(ev.runId && liveRoomRunIdsRef.current[ev.roomId] !== ev.runId);
          if (ev.runId) {
            liveRoomRunIdsRef.current[ev.roomId] = ev.runId;
          }
          const liveState: LiveRoomTurnStatus =
            ev.status === "waiting_approval" ? "waiting_approval" : "typing";
          setLiveRoomTurnStatuses((prev) =>
            prev[ev.roomId] === liveState ? prev : { ...prev, [ev.roomId]: liveState },
          );
          setLiveRoomStartedAt((prev) => {
            const candidateTs =
              ev.status === "waiting_approval"
                ? ev.timestamp
                : typeof ev.startedAt === "number" && Number.isFinite(ev.startedAt)
                  ? ev.startedAt
                  : isNewRun || !(ev.roomId in prev)
                    ? ev.timestamp
                    : prev[ev.roomId];
            const prevTs = prev[ev.roomId] ?? 0;
            const nextTs = Math.max(prevTs, candidateTs);
            return prev[ev.roomId] === nextTs ? prev : { ...prev, [ev.roomId]: nextTs };
          });
          setBackgroundRunningRoomIds((prev) =>
            prev.includes(ev.roomId) ? prev : [...prev, ev.roomId],
          );
          clearUnreadRoomStatus(ev.roomId);
          return;
        }
        // Ignore stale terminal events from a superseded earlier run in the same room
        const latestRunId = liveRoomRunIdsRef.current[ev.roomId];
        if (latestRunId && ev.runId && latestRunId !== ev.runId) {
          return;
        }
        delete liveRoomRunIdsRef.current[ev.roomId];

        // Terminal status: completed / aborted / error
        clearLiveRoomTurnStatus(ev.roomId);

        const hasForegroundStreamForRoom =
          activeTurnRoomIdRef.current === ev.roomId &&
          Boolean(activeStreamAbortRef.current);

        if (ev.status === "completed") {
          const completedRoom = ev.room ?? roomsRef.current.find((r) => r.id === ev.roomId);
          if (ev.source !== "schedule" && !completedRoom?.parentGroupId) {
            playNotificationSlotSound("chatDone", soundPrefsRef.current);
          }
          if (isViewingNow && !hasForegroundStreamForRoom && !nextSegIdRef.current) {
            void loadRoomMessages(ev.roomId).catch(() => {});
          }
          if (!ev.runId || !markedTerminalRunIdsRef.current.has(ev.runId)) {
            recordMarkedRunId(ev.runId);
            const nextUnread = resolveTerminalUnreadStatus({
              status: "completed",
              isViewingNow,
            });
            if (nextUnread) markUnreadRoomStatus(ev.roomId, nextUnread);
          }
        } else if (ev.status === "aborted") {
          if (
            isViewingNow &&
            ev.partialSaved &&
            !hasForegroundStreamForRoom &&
            !steerInterruptInProgressRef.current &&
            !nextSegIdRef.current
          ) {
            void loadRoomMessages(ev.roomId).catch(() => {});
          }
          const nextUnread = resolveTerminalUnreadStatus({
            status: "aborted",
            isViewingNow,
            partialSaved: ev.partialSaved,
          });
          if (nextUnread) {
            markUnreadRoomStatus(ev.roomId, nextUnread);
          }
        } else if (ev.status === "error") {
          if (ev.error && !hasForegroundStreamForRoom) {
            appendSystemNotice(
              `生成异常：${ev.error}`,
              ev.roomId,
              ev.runId ? `run_err:${ev.runId}` : undefined,
            );
          }
          if (!ev.runId || !markedTerminalRunIdsRef.current.has(ev.runId)) {
            recordMarkedRunId(ev.runId);
            const nextUnread = resolveTerminalUnreadStatus({
              status: "error",
              isViewingNow,
            });
            if (nextUnread) markUnreadRoomStatus(ev.roomId, nextUnread);
          }
        }
      },
    });
  }, [
    lanReady,
    clearLiveRoomTurnStatus,
    clearUnreadRoomStatus,
    markUnreadRoomStatus,
    recordMarkedRunId,
    appendSystemNotice,
    loadRoomMessages,
  ]);

  useEffect(() => {
    if (!lanReady) return;
    let cancelled = false;
    api
      .getIosSimulatorStatus(false)
      .then((res) => {
        if (!cancelled) setIosSimStatus(res.status);
      })
      .catch(() => {
        // ignore if older backend doesn't expose this plugin route yet
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Clicking/viewing a room immediately clears its "awaiting reply / error" sidebar status back to idle,
  // while capturing a one-shot unread entry signal so ChatStage can anchor to the first unread AI reply head.
  useEffect(() => {
    if (activeRail === "chats" && !draftMode && activeRoomId) {
      if (unreadRoomStatusesRef.current[activeRoomId]) {
        triggerUnreadEntryForRoom(activeRoomId);
      }
      clearUnreadRoomStatus(activeRoomId);
    }
  }, [activeRail, draftMode, activeRoomId, clearUnreadRoomStatus, triggerUnreadEntryForRoom]);

  // Track the latest seen message ID for each viewed room so returning with unread replies
  // anchors cleanly to the first new assistant reply after what the user last saw.
  useEffect(() => {
    if (
      activeRail === "chats" &&
      !draftMode &&
      activeRoomId &&
      messagesRoomId === activeRoomId &&
      messages.length > 0 &&
      !unreadRoomStatusesRef.current[activeRoomId] &&
      !(unreadEntrySignal && unreadEntrySignal.roomId === activeRoomId)
    ) {
      const lastPersistedId = findLastPersistedMessageId(messages);
      if (lastPersistedId) {
        recordRoomLastSeen(activeRoomId, lastPersistedId);
      }
    }
  }, [activeRail, draftMode, activeRoomId, messagesRoomId, messages, unreadEntrySignal]);

  // Listen for native menu shortcut (Cmd+, / Ctrl+,) event to open unified Settings Window
  useEffect(() => {
    const onOpenSettings = (ev: Event) => {
      const requestedTab = (ev as CustomEvent<{ tab?: LegacySettingsTabId }>).detail?.tab;
      openSettingsWindow(requestedTab || "general");
    };
    const onOpenAuth = () => openSettingsWindow("permissions");
    const onKeyDown = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key === ",") {
        ev.preventDefault();
        openSettingsWindow("general");
      }
    };
    window.addEventListener("tedcub:open-settings", onOpenSettings);
    window.addEventListener("tedcub:open-auth-settings", onOpenAuth);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("tedcub:open-settings", onOpenSettings);
      window.removeEventListener("tedcub:open-auth-settings", onOpenAuth);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openSettingsWindow]);

  // Sync software update state globally (for bottom-left Settings dot & About tab badge)
  useEffect(() => {
    let active = true;
    shellBridge
      .getUpdateState?.()
      .then((st) => {
        if (active && st) setAppUpdateState(st);
      })
      .catch(() => {});
    const onUpdateState = (ev: Event) => {
      const detail = (ev as CustomEvent<AppUpdateState>).detail;
      if (detail) setAppUpdateState(detail);
    };
    const onWindowFocus = () => {
      // Generation-guarded health-only refresh: a slow old response cannot overwrite newer state.
      void refreshHealthOnly().catch(() => {});
    };
    window.addEventListener("tedcub:update-state", onUpdateState);
    window.addEventListener("tedcub:window-focus", onWindowFocus);
    return () => {
      active = false;
      window.removeEventListener("tedcub:update-state", onUpdateState);
      window.removeEventListener("tedcub:window-focus", onWindowFocus);
    };
  }, [refreshHealthOnly]);

  const { handleResolveApproval } = useApprovalResolution({
    appendSystemNotice,
    refreshSopStatus,
    setGlobalPendingApprovals,
    setLiveSquadFlowsByGroup,
    setPendingApprovals,
    upsertFreshRoom,
  });

  // Persist the exact current workspace view (main stage, active room/segment or draft,
  // Settings window & tabs/sub-tabs, overlays, and right pane workspace) so refreshing always
  // lands right back on whatever screen the user was last interacting with.
  useEffect(() => {
    if (booting || !workspaceHydratedRef.current) return;
    const isInRoom = !draftMode && Boolean(activeRoomId);
    const pendingSeg =
      isInRoom && pendingSegmentRestoreRef.current?.roomId === activeRoomId
        ? pendingSegmentRestoreRef.current
        : null;
    const hasPinnedHistoricalSegment = Boolean(
      isInRoom && viewingSegmentRoomId === activeRoomId && nextSegId && viewingSegmentId,
    );
    const pinnedSegmentId = hasPinnedHistoricalSegment
      ? viewingSegmentId
      : pendingSeg?.segmentId;
    const pinnedSegmentTopic = hasPinnedHistoricalSegment
      ? viewingSegmentTopic
      : pendingSeg?.segmentTopic;

    savePersistedWorkspaceState({
      version: 1,
      rail: activeRail,
      sopMemoryTab,
      selectedContact,
      stage: isInRoom
        ? {
            kind: "room",
            roomId: activeRoomId,
            ...(pinnedSegmentId
              ? {
                  segmentId: pinnedSegmentId,
                  segmentTopic: pinnedSegmentTopic,
                }
              : {}),
          }
        : { kind: "draft" },
      settings: {
        open: showSettingsWindow,
        tab: settingsTab,
        subTabs: settingsSubTabs,
      },
      overlays: {
        infoSheet: false,
        summaryBaton: isInRoom && showSummaryBaton,
        historySearch: isInRoom && showSearch,
        profilePersonaId: profilePersona?.id ?? null,
      },
      rightPane: {
        open: rightPaneOpen,
        expanded: rightPaneOpen && rightDrawerExpanded,
        tabs: rightPaneTabs,
        activeTabId: activeRightTabId,
      },
    });
  }, [
    booting,
    activeRail,
    sopMemoryTab,
    selectedContact,
    draftMode,
    activeRoomId,
    viewingSegmentRoomId,
    nextSegId,
    viewingSegmentId,
    viewingSegmentTopic,
    showSettingsWindow,
    settingsTab,
    settingsSubTabs,
    showSummaryBaton,
    showSearch,
    profilePersona,
    rightPaneOpen,
    rightDrawerExpanded,
    rightPaneTabs,
    activeRightTabId,
  ]);

  // Persist unsent composer draft (text + pasted images/attachments) independently per room/role
  const activeDraftKey = getComposerDraftKey(activeRoomId, draftMode);
  const { getCurrentActiveDraftKey, loadComposerDraftForKey, setDraftTextForKey, setDraftAttachmentsForKey, clearComposerDraftForKey } = useComposerDraftHelpers({
    activeRoomIdRef,
    draftAttachmentsMemoryRef,
    draftModeRef,
    draftTextMemoryRef,
    setAttachments,
    setInputText,
  });
  const handleInputChange = useCallback(
    (val: string) => {
      if (!draftModeRef.current && activeRoomIdRef.current) {
        acknowledgeRoomUnread(activeRoomIdRef.current);
      }
      setInputText(val);
      writeDraftText(activeDraftKey, val, draftTextMemoryRef.current);
    },
    [activeDraftKey, acknowledgeRoomUnread],
  );
  const handleAttachmentsChange = useCallback(
    (
      nextOrUpdater: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[]),
      targetKey?: string,
    ) => {
      if (!draftModeRef.current && activeRoomIdRef.current) {
        acknowledgeRoomUnread(activeRoomIdRef.current);
      }
      setDraftAttachmentsForKey(targetKey || activeDraftKey, nextOrUpdater);
    },
    [activeDraftKey, setDraftAttachmentsForKey, acknowledgeRoomUnread],
  );
  const handleCiteMedia = useCallback(
    (opts: { text: string; attachment?: ChatAttachment }) => {
      const draftKey = getCurrentActiveDraftKey();
      if (!draftModeRef.current && activeRoomIdRef.current) {
        acknowledgeRoomUnread(activeRoomIdRef.current);
      }
      const snippet = String(opts.text || "").trim();
      if (snippet) {
        setInputText((prev) => {
          const base = prev || "";
          const sep = base.length === 0 ? "" : /\s$/.test(base) ? "" : " ";
          const next = `${base}${sep}${snippet} `;
          writeDraftText(draftKey, next, draftTextMemoryRef.current);
          return next;
        });
      }
      if (opts.attachment) {
        const incoming = opts.attachment;
        setDraftAttachmentsForKey(draftKey, (prev) =>
          prev.some((a) => a.id === incoming.id) ? prev : [...prev, incoming],
        );
      }
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (!el) return;
        el.focus();
        const end = el.value.length;
        try {
          el.setSelectionRange(end, end);
        } catch {
          // ignore on unsupported input types
        }
      });
    },
    [acknowledgeRoomUnread, getCurrentActiveDraftKey, setDraftAttachmentsForKey],
  );

  const { finalizeLiveTaskPlan } = useLiveTaskPlanFinalizer({
    setLiveTaskPlan,
  });

  // Effect A: Load room messages on room switch & tear down any previous room's reattach stream
  useEffect(() => {
    if (draftMode || !activeRoomId) {
      reattachAbortRef.current?.abort();
      reattachAbortRef.current = null;
      return;
    }

    if (skipNextLoadRoomIdRef.current === activeRoomId) {
      skipNextLoadRoomIdRef.current = null;
      setMessagesRoomId(activeRoomId);
      return;
    }

    reattachAbortRef.current?.abort();
    reattachAbortRef.current = null;
    const targetRoomId = activeRoomId;
    let cancelled = false;

    void (async () => {
      const pendingSeg =
        pendingSegmentRestoreRef.current?.roomId === targetRoomId
          ? pendingSegmentRestoreRef.current
          : null;
      try {
        if (pendingSeg) {
          const targetRoom = roomsRef.current.find((r) => r.id === targetRoomId);
          const isTargetActiveSeg = Boolean(
            targetRoom && pendingSeg.segmentId === targetRoom.activeSegmentId,
          );
          if (isTargetActiveSeg) {
            // Keep continuous multi-segment window when jumping to the active segment;
            // only fall back to single-segment load if the specific hit is older than the 50-item window.
            const loaded = await loadRoomMessages(targetRoomId);
            if (
              pendingSeg.messageId &&
              loaded &&
              !loaded.messages.some((m) => m.id === pendingSeg.messageId)
            ) {
              await loadRoomMessages(targetRoomId, pendingSeg.segmentId, pendingSeg.segmentTopic);
            }
          } else {
            try {
              await loadRoomMessages(targetRoomId, pendingSeg.segmentId, pendingSeg.segmentTopic);
            } catch {
              await loadRoomMessages(targetRoomId);
            }
          }
        } else {
          await loadRoomMessages(targetRoomId);
        }
      } catch (err) {
        if (!cancelled) console.error(err);
      } finally {
        if (pendingSegmentRestoreRef.current?.roomId === targetRoomId) {
          pendingSegmentRestoreRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
      reattachAbortRef.current?.abort();
      reattachAbortRef.current = null;
    };
  }, [activeRoomId, draftMode, loadRoomMessages]);

  // Effect B: Reactive zero-race reattach — connects whenever the currently viewed room has
  // an active backend turn (even if global SSE turn_statuses_snapshot arrives AFTER mount!).
  // Never aborts on status->idle transition so the stream receives its own terminal done frame.
  const activeRoomNeedsReattach = Boolean(
    !draftMode &&
      activeRoomId &&
      !liveSquadFlowsByGroup[activeRoomId] &&
      (Boolean(liveRoomTurnStatuses[activeRoomId]) ||
        backgroundRunningRoomIds.includes(activeRoomId)),
  );

  useEffect(() => {
    if (!activeRoomNeedsReattach || !activeRoomId || draftMode) return;
    const targetRoomId = activeRoomId;

    // Skip if handleSend or an existing active reattach stream already owns this room
    if (
      activeTurnRoomIdRef.current === targetRoomId &&
      activeStreamAbortRef.current &&
      !activeStreamAbortRef.current.signal.aborted
    ) {
      return;
    }
    if (reattachAbortRef.current && !reattachAbortRef.current.signal.aborted) return;

    const attachCtrl = new AbortController();
    reattachAbortRef.current = attachCtrl;
    const wasRunningBeforeLoad = true;
    const pendingSeg =
      pendingSegmentRestoreRef.current?.roomId === targetRoomId
        ? pendingSegmentRestoreRef.current
        : null;

    void (async () => {
      let attached = false;
      let handledTerminal = false;
      let tempUserMsgId = "";
      let attachedRunId = "";

      const dedupMsgs = (list: ChatMessage[]) => {
        const seen = new Set<string>();
        return list.filter((m) => {
          if (seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
      };

      try {
        await api.attachActiveTurnStream(
          targetRoomId,
          {
            onRunStarted: (ev) => {
              if (attachCtrl.signal.aborted) return;
              attachedRunId = ev.runId;
            },
            onTurnIdle: (idleRoomId, meta) => {
              clearLiveRoomTurnStatus(idleRoomId);
              if (
                !attachCtrl.signal.aborted &&
                !pendingSeg &&
                (wasRunningBeforeLoad || meta?.recentlyFinishedAt != null)
              ) {
                void loadRoomMessages(targetRoomId).catch(() => {});
                api
                  .listRooms()
                  .then((res) => reconcileFreshRoomList(res.rooms))
                  .catch(() => {});
              }
            },
            onTurnSnapshot: (snap) => {
              if (attachCtrl.signal.aborted) return;
              attached = true;
              attachedRunId = snap.runId;
              activeTurnRoomIdRef.current = targetRoomId;
              activeTurnRunIdRef.current = snap.runId;
              liveRoomRunIdsRef.current[targetRoomId] = snap.runId;
              activeStreamAbortRef.current = attachCtrl;
              setStopping(false);

              if (snap.room) {
                upsertFreshRoom(snap.room);
              }

              if (snap.kind === "group_review") {
                setSending(false);
                setReviewRunning(true);
                if (snap.review) {
                  setLiveReview(snap.review);
                }
                return;
              }

              setReviewRunning(false);
              setLiveReview(null);
              setSending(true);
              setStreamingStartedAt(snap.startedAt || Date.now());
              setStreamingSteps(snap.steps || []);
              if (snap.plan && snap.plan.length > 0) {
                setLiveTaskPlan({
                  roomId: targetRoomId,
                  steps: snap.plan,
                  phase: "running",
                });
              }
              if (snap.interactivePrompt) {
                setLiveInteractivePrompt({
                  roomId: targetRoomId,
                  prompt: snap.interactivePrompt,
                });
              }
              setPendingApprovals(snap.pendingApprovals || []);
              setStreamingText(snap.text || "");
              setStreamingPersona(snap.persona || null);
              if (snap.userText) {
                setMessages((prev) => {
                  let lastRealMsg: ChatMessage | undefined;
                  for (let i = prev.length - 1; i >= 0; i -= 1) {
                    const item = prev[i];
                    if (item.role !== "system" && item.meta?.kind !== "client_notice") {
                      lastRealMsg = item;
                      break;
                    }
                  }
                  const candidateId = `reattach_temp_${snap.runId}`;
                  if (
                    (lastRealMsg &&
                      lastRealMsg.role === "user" &&
                      lastRealMsg.content.trim() === snap.userText.trim()) ||
                    prev.some((m) => m.id === candidateId)
                  ) {
                    return prev;
                  }
                  tempUserMsgId = candidateId;
                  return [
                    ...prev,
                    {
                      id: tempUserMsgId,
                      segmentId: snap.room?.activeSegmentId || "seg_001",
                      role: "user",
                      content: snap.userText,
                      attachments: snap.attachments,
                      createdAt: new Date(snap.startedAt || Date.now()).toISOString(),
                      estimatedTokens: 0,
                      meta: {
                        kind: "normal",
                        ...(snap.model ? { model: snap.model } : {}),
                      },
                    },
                  ];
                });
              }
            },
              onReviewStarted: (ev) => {
                if (attachCtrl.signal.aborted) return;
                setReviewRunning(true);
                setLiveReview({
                  reviewId: ev.reviewId,
                  topic: ev.topicMessage.content,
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
              onReviewMemberStart: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewMemberDelta: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewMemberDone: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewLeadStart: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewLeadDelta: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewLeadDone: (ev) => {
                if (attachCtrl.signal.aborted) return;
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
              onReviewAborted: async (ev) => {
                if (attachCtrl.signal.aborted) return;
                handledTerminal = true;
                clearStopFallbackTimer();
                clearLiveRoomTurnStatus(targetRoomId);
                upsertFreshRoom(ev.room);
                await loadRoomMessages(targetRoomId).catch(() => {});
                setLiveReview(null);
              },
              onReviewDone: async (ev) => {
                if (attachCtrl.signal.aborted) return;
                handledTerminal = true;
                clearStopFallbackTimer();
                clearLiveRoomTurnStatus(targetRoomId);
                upsertFreshRoom(ev.room);
                await loadRoomMessages(targetRoomId).catch(() => {});
                setLiveReview(null);
              },
              onSpeakerResolved: (persona, updatedRoom) => {
                if (attachCtrl.signal.aborted) return;
                setStreamingPersona(persona);
                upsertFreshRoom(updatedRoom);
                setPersonas((prev) =>
                  prev.some((p) => p.id === persona.id)
                    ? prev.map((p) => (p.id === persona.id ? persona : p))
                    : [...prev, persona],
                );
              },
              onPersonaInitialized: (persona, updatedRoom) => {
                if (attachCtrl.signal.aborted) return;
                upsertFreshRoom(updatedRoom);
                setPersonas((prev) =>
                  prev.some((p) => p.id === persona.id)
                    ? prev.map((p) => (p.id === persona.id ? persona : p))
                    : [...prev, persona],
                );
              },
              onLlmSwitched: (ev) => {
                if (attachCtrl.signal.aborted) return;
                applyLlmSwitchedEvent(ev);
              },
              onStepUpsert: (step) => {
                if (attachCtrl.signal.aborted) return;
                upsertStreamStep(step);
              },
              onPlanUpdate: (steps) => {
                if (attachCtrl.signal.aborted) return;
                setLiveTaskPlan({
                  roomId: targetRoomId,
                  steps,
                  phase: "running",
                });
              },
              onPermissionRequest: (req) => {
                if (attachCtrl.signal.aborted) return;
                setPendingApprovals((prev) =>
                  prev.some((p) => p.requestId === req.requestId) ? prev : [...prev, req],
                );
              },
              onPermissionResolved: (ev) => {
                if (attachCtrl.signal.aborted) return;
                setPendingApprovals((prev) => prev.filter((p) => p.requestId !== ev.requestId));
              },
              onDelta: (delta) => {
                if (attachCtrl.signal.aborted) return;
                setStreamingText((prev) => prev + delta);
              },
              onAborted: async (ev) => {
                if (attachCtrl.signal.aborted) return;
                handledTerminal = true;
                clearStopFallbackTimer();
                clearLiveRoomTurnStatus(targetRoomId);
                invalidateRoomMessagesCache(targetRoomId);
                finalizeLiveTaskPlan(targetRoomId, "stopped");
                if (ev.room) {
                  upsertFreshRoom(ev.room);
                }
                if (ev.partialSaved && ev.userMessage && ev.assistantMessage) {
                  loadSeqRef.current += 1;
                  setMessages((prev) =>
                    dedupMsgs([
                      ...prev.filter((m) => !tempUserMsgId || m.id !== tempUserMsgId),
                      ev.userMessage!,
                      ev.assistantMessage!,
                    ]),
                  );
                } else {
                  await loadRoomMessages(targetRoomId).catch(() => {});
                  if (ev.restoredUserText && !isSystemSquadDispatchText(ev.restoredUserText)) {
                    setDraftTextForKey(targetRoomId, ev.restoredUserText);
                  }
                  if (ev.restoredAttachments && ev.restoredAttachments.length > 0) {
                    setDraftAttachmentsForKey(targetRoomId, ev.restoredAttachments);
                  }
                }
              },
              onDone: async (res) => {
                if (attachCtrl.signal.aborted) return;
                handledTerminal = true;
                clearStopFallbackTimer();
                clearLiveRoomTurnStatus(res.room.id);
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
                finalizeLiveTaskPlan(targetRoomId, "completing", res.plan);
                upsertFreshRoom(res.room);
                if (res.room.personas.length > 0) {
                  setPersonas((prev) => {
                    const byId = new Map(prev.map((p) => [p.id, p]));
                    for (const p of res.room.personas) byId.set(p.id, p);
                    return Array.from(byId.values());
                  });
                }
                setTraces((prev) => [res.trace, ...prev].slice(0, 30));
                loadSeqRef.current += 1;
                const hadSyncedHistory = viewingSegmentRoomIdRef.current === targetRoomId;
                if (res.rollover.triggered || !hadSyncedHistory) {
                  const freshSeg = await api.getMessages(targetRoomId);
                  cacheRoomSegmentWindow(targetRoomId, freshSeg);
                  setMessages((prev) =>
                    dedupMsgs([
                      ...prev.filter((m) => !tempUserMsgId || m.id !== tempUserMsgId),
                      ...freshSeg.messages,
                      res.userMessage,
                      res.assistantMessage,
                    ]),
                  );
                  syncSegmentPaginationState(targetRoomId, freshSeg);
                } else {
                  setMessages((prev) =>
                    dedupMsgs([
                      ...prev.filter((m) => !tempUserMsgId || m.id !== tempUserMsgId),
                      res.userMessage,
                      res.assistantMessage,
                    ]),
                  );
                }
                api
                  .listTrails()
                  .then((t) => setTrails(t.trails))
                  .catch(() => {});
              },
              onError: async (msg) => {
                if (attachCtrl.signal.aborted) return;
                handledTerminal = true;
                clearStopFallbackTimer();
                clearLiveRoomTurnStatus(targetRoomId);
                finalizeLiveTaskPlan(targetRoomId, "stopped");
                setLiveReview(null);
                await loadRoomMessages(targetRoomId).catch(() => {});
                appendSystemNotice(
                  `生成异常：${msg}`,
                  targetRoomId,
                  attachedRunId ? `run_err:${attachedRunId}` : undefined,
                );
              },
            },
            attachCtrl.signal,
          );
          if (!handledTerminal && !attachCtrl.signal.aborted) {
            clearLiveRoomTurnStatus(targetRoomId);
            invalidateRoomMessagesCache(targetRoomId);
            await loadRoomMessages(targetRoomId).catch(() => {});
          }
        } catch {
          if (!attachCtrl.signal.aborted) {
            clearLiveRoomTurnStatus(targetRoomId);
            invalidateRoomMessagesCache(targetRoomId);
            await loadRoomMessages(targetRoomId).catch(() => {});
          }
        } finally {
          if (activeStreamAbortRef.current === attachCtrl) {
            activeStreamAbortRef.current = null;
          }
          if (activeTurnRoomIdRef.current === targetRoomId && activeStreamAbortRef.current === null) {
            activeTurnRoomIdRef.current = "";
          }
          if (attachedRunId && activeTurnRunIdRef.current === attachedRunId) {
            activeTurnRunIdRef.current = "";
          }
          if (attached && !attachCtrl.signal.aborted) {
            clearStopFallbackTimer();
            setSending(false);
            setReviewRunning(false);
            setLiveReview(null);
            setStopping(false);
            setStreamingText("");
            setStreamingSteps([]);
            setPendingApprovals([]);
            setStreamingPersona(null);
            setStreamingStartedAt(null);
            setLiveTaskPlan((prev) =>
              prev && prev.roomId === targetRoomId && prev.phase === "running"
                ? { ...prev, phase: "stopped" }
                : prev,
            );
            setBackgroundRunningRoomIds((prev) => prev.filter((id) => id !== targetRoomId));
          }
          if (reattachAbortRef.current === attachCtrl) {
            reattachAbortRef.current = null;
          }
        }
      })();
  }, [
    activeRoomNeedsReattach,
    activeRoomId,
    draftMode,
    loadRoomMessages,
    cacheRoomSegmentWindow,
    syncSegmentPaginationState,
    clearStopFallbackTimer,
    clearLiveRoomTurnStatus,
    finalizeLiveTaskPlan,
    appendSystemNotice,
  ]);

  const upsertStreamStep = (step: ExecutionStep) => {
    setStreamingSteps((prev) => {
      const idx = prev.findIndex((s) => s.id === step.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = step;
        return copy;
      }
      return [...prev, step];
    });
  };


  const handleSelectRoomRef = useRef<((roomId: string) => void) | null>(null);

  const activeSquadLiveFlow = useMemo(
    () => (!draftMode && activeRoomId ? liveSquadFlowsByGroup[activeRoomId] || null : null),
    [draftMode, activeRoomId, liveSquadFlowsByGroup],
  );

  const { detachForegroundTurnToBackground, handleStopGeneration } = useTurnStopControl({
    activeRoomId,
    activeRoomIdRef,
    activeSquadLiveFlow,
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    activeTurnRunIdRef,
    clearStopFallbackTimer,
    detachedStreamsRef,
    draftMode,
    finalizeLiveTaskPlan,
    invalidateRoomMessagesCache,
    liveForegroundRef,
    liveRoomRunIdsRef,
    loadRoomMessages,
    messagesRef,
    reviewRunning,
    roomLiveTurnCacheRef,
    selectedRoom,
    sending,
    setBackgroundRunningRoomIds,
    setLiveInteractivePrompt,
    setLiveReview,
    setLiveRoomTurnStatuses,
    setLiveTaskPlan,
    setPendingApprovals,
    setReviewRunning,
    setSending,
    setStopping,
    setStreamingPersona,
    setStreamingStartedAt,
    setStreamingSteps,
    setStreamingText,
    steerCancelledByStopRef,
    steerInterruptInProgressRef,
    stopFallbackTimerRef,
    stopping,
  });

  const { clearForegroundTurnState, handleStartDraft } = useDraftTurnStart({
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    activeTurnRunIdRef,
    clearStopFallbackTimer,
    detachedStreamsRef,
    detachForegroundTurnToBackground,
    draftAttachmentsMemoryRef,
    draftTextMemoryRef,
    handleCloseRightTab,
    isPreviewOpen,
    pendingSegmentRestoreRef,
    reattachAbortRef,
    reviewRunning,
    roomLiveTurnCacheRef,
    sending,
    setActiveRail,
    setActiveRoomId,
    setAttachments,
    setDraftAuthPreset,
    setDraftMode,
    setDraftNotices,
    setDraftTextForKey,
    setHasMoreOlderMessages,
    setLiveInteractivePrompt,
    setLiveReview,
    setLiveTaskPlan,
    setMessages,
    setMessagesRoomId,
    setMobileSidebarOpen,
    setNextSegId,
    setOlderCursor,
    setOldestPrevSegId,
    setPendingApprovals,
    setReviewRunning,
    setRightDrawerExpanded,
    setRightPaneOpen,
    setSending,
    setShowSearch,
    setShowSummaryBaton,
    setStopping,
    setStreamingPersona,
    setStreamingStartedAt,
    setStreamingSteps,
    setStreamingText,
    setViewingSegmentId,
    setViewingSegmentRoomId,
    setViewingSegmentTopic,
    userNavigatedDuringBootRef,
    viewportWidth,
  });

  const { handleSelectRoom } = useRoomSelection({
    activeRoomId,
    activeTurnRoomIdRef,
    activeTurnRunIdRef,
    backgroundRunningRoomIdsRef,
    clearUnreadRoomStatus,
    detachForegroundTurnToBackground,
    draftMode,
    handleCollapseRightPane,
    isPreviewOpen,
    liveRoomRunIdsRef,
    liveRoomTurnStatusesRef,
    loadComposerDraftForKey,
    messages,
    messagesRoomId,
    pendingRoomNoticesRef,
    pendingSegmentRestoreRef,
    recordRoomLastSeen,
    reviewRunning,
    roomLiveTurnCacheRef,
    roomMessagesCacheRef,
    rooms,
    sending,
    setActiveRail,
    setActiveRoomId,
    setDraftMode,
    setDraftNotices,
    setHasMoreOlderMessages,
    setLiveInteractivePrompt,
    setLiveReview,
    setLiveTaskPlan,
    setMessages,
    setMessagesRoomId,
    setMobileSidebarOpen,
    setNextSegId,
    setOlderCursor,
    setOldestPrevSegId,
    setPendingApprovals,
    setPreferredSquadGroupId,
    setReviewRunning,
    setRightDrawerExpanded,
    setRightPaneOpen,
    setSending,
    setShowSearch,
    setShowSummaryBaton,
    setStopping,
    setStreamingPersona,
    setStreamingStartedAt,
    setStreamingSteps,
    setStreamingText,
    setUnreadEntrySignal,
    setViewingSegmentId,
    setViewingSegmentRoomId,
    setViewingSegmentTopic,
    syncSegmentPaginationState,
    triggerUnreadEntryForRoom,
    unreadRoomStatusesRef,
    userNavigatedDuringBootRef,
    viewportWidth,
  });

  // Secondary confirmation gate before Esc aborts a running task
  const handleRequestStopWithConfirm = useCallback(() => {
    if ((!sending && !reviewRunning && !activeSquadLiveFlow) || stopping) return;
    setConfirmStopTask(true);
  }, [sending, reviewRunning, activeSquadLiveFlow, stopping]);

  // Auto-close the stop-task confirmation if the running task settles on its own
  useEffect(() => {
    if (!confirmStopTask) return;
    if (!sending && !reviewRunning && !activeSquadLiveFlow) {
      setConfirmStopTask(false);
    }
  }, [confirmStopTask, sending, reviewRunning, activeSquadLiveFlow]);

  // Global Esc shortcut opens confirmation before stopping an active task
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (e.defaultPrevented) return;
      if (!sending && !reviewRunning && !activeSquadLiveFlow) return;
      if (
        Boolean(profilePersona) ||
        showSummaryBaton ||
        showSettingsWindow ||
        showSearch ||
        showRoomAuthModal ||
        Boolean(confirmPromoteRoom) ||
        Boolean(confirmStopTask) ||
        Boolean(confirmDeleteRoom) ||
        Boolean(confirmRewind) ||
        Boolean(confirmDissolveGroup) ||
        Boolean(confirmBatchDeleteRooms) ||
        Boolean(confirmBatchCreateGroup) ||
        Boolean(confirmBatchCleanContacts)
      ) {
        return;
      }
      e.preventDefault();
      handleRequestStopWithConfirm();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    sending,
    reviewRunning,
    activeSquadLiveFlow,
    profilePersona,
    showSummaryBaton,
    showSettingsWindow,
    showSearch,
    showRoomAuthModal,
    confirmPromoteRoom,
    confirmStopTask,
    confirmDeleteRoom,
    confirmRewind,
    confirmDissolveGroup,
    confirmBatchDeleteRooms,
    confirmBatchCreateGroup,
    confirmBatchCleanContacts,
    handleRequestStopWithConfirm,
  ]);

  const { runParallelGroupReview } = useParallelGroupReview({
    composerRef,
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    activeTurnRunIdRef,
    detachedStreamsRef,
    liveRoomRunIdsRef,
    language,
    loadRoomMessages,
    appendSystemNotice,
    clearComposerDraftForKey,
    clearLiveRoomTurnStatus,
    clearStopFallbackTimer,
    clearUnreadRoomStatus,
    createClientRunId,
    markLiveRoomTurnStarted,
    upsertFreshRoom,
    setBackgroundRunningRoomIds,
    setLastRewindByRoom,
    setLiveReview,
    setLiveRoomTurnStatuses,
    setReviewRunning,
    setRooms,
    setStopping,
  });


  const [abCompareState, setAbCompareState] = useState<{
    open: boolean;
    message: ChatMessage | null;
    initialPrompt: string;
  }>({ open: false, message: null, initialPrompt: "" });

  const handleForkAtMessage = useCallback(
    async (
      msg: ChatMessage | null,
      mode: "after" | "before",
      extra?: { label?: string; preferredLlm?: { mode: string; model: string } },
    ) => {
      if (!selectedRoom || !msg) return;
      try {
        const res = await api.forkRoom(selectedRoom.id, {
          messageId: msg.id,
          mode,
          label: extra?.label,
          preferredLlm: extra?.preferredLlm,
        });
        reconcileFreshRoomList(res.rooms);
        setActiveRail("chats");
        handleSelectRoom(res.room.id);
        toast.success(
          language === "en"
            ? `Forked "${res.room.name}" (${res.copiedCount} msgs)`
            : `已无损分叉出新会话「${res.room.name}」（${res.copiedCount} 条消息）`,
        );
      } catch (err) {
        toast.error(
          (err as Error)?.message || (language === "en" ? "Fork failed" : "会话分叉失败"),
        );
      }
    },
    [selectedRoom, reconcileFreshRoomList, handleSelectRoom, language],
  );

  const handleCompareAtMessage = useCallback(
    (msg: ChatMessage) => {
      let promptText = String(msg.content || "").trim();
      if (msg.role === "assistant") {
        const idx = messages.findIndex((m) => m.id === msg.id);
        for (let i = idx - 1; i >= 0; i -= 1) {
          if (messages[i]?.role === "user" && String(messages[i].content || "").trim()) {
            promptText = String(messages[i].content || "").trim();
            break;
          }
        }
      }
      setAbCompareState({
        open: true,
        message: msg,
        initialPrompt: promptText,
      });
    },
    [messages],
  );

  // ==================== AI Conversation Control: Rewind / Undo / Continue / Regenerate ====================

  const { handleRequestRewindToMessage, handleConfirmRewind } = useRewindActions({
    activeRoomIdRef,
    activeSquadLiveFlow,
    appendSystemNotice,
    cacheRoomSegmentWindow,
    composerRef,
    confirmRewind,
    draftModeRef,
    invalidateRoomMessagesCache,
    language,
    reconcileFreshRoomList,
    reviewRunning,
    rewinding,
    selectedRoom,
    sending,
    setConfirmRewind,
    setDraftAttachmentsForKey,
    setDraftTextForKey,
    setMessages,
    setRewinding,
    syncSegmentPaginationState,
  });


  // ==================== WeChat Actions ====================

  // 升职 / 降职（主管 ⇄ 员工）：老板专属手动动作；降职立即生效，升职先确认（套用权限管理中的新晋主管默认调度模式）。
  const applyManagerRank = useCallback(async (room: VirtualRoom, promote: boolean) => {
    try {
      const defaultManagerMode = health?.auth?.governance?.defaultManagerMode || "allow";
      const res = await api.updateRoomAuth(room.id, {
        capabilities: { orchestrate: promote ? defaultManagerMode : null },
      });
      if (res.room) {
        upsertFreshRoom(res.room);
      }
    } catch (err) {
      appendSystemNotice(`${promote ? "升职" : "降职"}失败：${(err as Error).message}`);
    }
  }, [health?.auth?.governance?.defaultManagerMode]);

  useEffect(() => {
    if (!pendingAiGuidePrompt || !draftMode || activeRoomId) return;
    const prompt = pendingAiGuidePrompt;
    setPendingAiGuidePrompt(null);
    void handleSend(prompt, [], undefined, { forceNewDraft: true });
  }, [pendingAiGuidePrompt, draftMode, activeRoomId]);

  useEffect(() => {
    if (!pendingRoomAutoSend || draftMode || activeRoomId !== pendingRoomAutoSend.roomId) return;
    const { prompt } = pendingRoomAutoSend;
    setPendingRoomAutoSend(null);
    void handleSend(prompt);
  }, [pendingRoomAutoSend, draftMode, activeRoomId]);

  const handleStartTokenCalibration = useCallback(async () => {
    const res = await api.openTokenCalibrator(language === "en" ? "en" : "zh-CN");
    if (sending || reviewRunning) {
      detachForegroundTurnToBackground();
    }
    setRooms(res.rooms);
    setPersonas(res.personas);
    setDraftMode(false);
    setDraftNotices([]);
    setActiveRail("chats");
    setActiveRoomId(res.room.id);
    loadComposerDraftForKey(res.room.id);
    void loadRoomMessages(res.room.id);
    setPendingRoomAutoSend({ roomId: res.room.id, prompt: res.prompt });
  }, [language, sending, reviewRunning]);

  useEffect(() => {
    registerManagerToggle((room) => {
      if (isManagerRoom(room)) {
        void applyManagerRank(room, false);
      } else {
        setConfirmPromoteRoom(room);
      }
    });
    return () => registerManagerToggle(null);
  }, [applyManagerRank]);

  useEffect(() => {
    syncManagerNames(rooms);
  }, [rooms]);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const id = (ev as CustomEvent<{ roomId?: string }>).detail?.roomId;
      if (id) handleSelectRoomRef.current?.(id);
    };
    window.addEventListener(OPEN_ROOM_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ROOM_EVENT, onOpen);
  }, []);
  useEffect(() => {
    handleSelectRoomRef.current = handleSelectRoom;
  });

  const { handleTogglePin, handleTogglePreventSleep, handleUpdateGoalState } = useRoomPreferenceToggles({
    appendSystemNotice,
    pendingPinByRoomRef,
    pinMutationSeqRef,
    reconcileFreshRoomList,
    roomsRef,
    setRooms,
  });

  const {
    cleanupRemovedRoomState,
    evacuateRemovedRoomsIfActive,
    applyExternalRoomUpdated,
    applyExternalRoomDeleted,
    handleConfirmDeleteRoom,
    handleConfirmBatchDeleteRooms,
    handleConfirmBatchCreateGroup,
    handleConfirmBatchCleanContacts,
    handleUnfollowPersona,
    handleDissolveGroup,
  } = useRoomAdminActions({
    activeRailRef,
    activeRoomId,
    activeRoomIdRef,
    activeTurnRoomIdRef,
    appendSystemNotice,
    batchCleaningContacts,
    batchCreatingGroup,
    batchDeletingRooms,
    batchGroupNameDraft,
    clearComposerDraftForKey,
    clearForegroundTurnState,
    clearLastRewindForRoom,
    clearLiveRoomTurnStatus,
    clearUnreadRoomStatus,
    confirmBatchCleanContacts,
    confirmBatchCreateGroup,
    confirmBatchDeleteRooms,
    confirmDeleteRoom,
    deletingRoom,
    detachForegroundTurnToBackground,
    draftModeRef,
    handleStartDraft,
    invalidateRoomMessagesCache,
    language,
    liveRoomRunIdsRef,
    loadComposerDraftForKey,
    pendingPinByRoomRef,
    pendingRoomNoticesRef,
    personas,
    pickFirstVisibleRoom,
    reviewRunning,
    rooms,
    roomsRef,
    selectedContact,
    sending,
    setActiveRoomId,
    setBatchCleaningContacts,
    setBatchCreatingGroup,
    setBatchDeletingRooms,
    setBatchGroupNameDraft,
    setConfirmBatchCleanContacts,
    setConfirmBatchCreateGroup,
    setConfirmBatchDeleteRooms,
    setConfirmDeleteRoom,
    setDeleteRoomError,
    setDeletingRoom,
    setDraftMode,
    setDraftNotices,
    setMobileSidebarOpen,
    setPersonas,
    setRooms,
    setSelectedContact,
    upsertFreshRoom,
    onRoomDeletedUndoable: (deletedRoom) => {
      setUndoDeletePayload({
        roomId: deletedRoom.id,
        roomName: deletedRoom.name || deletedRoom.id,
        deletedAtMs: Date.now(),
        durationMs: 5500,
      });
    },
  });

  const handleDismissUndoDelete = useCallback(() => {
    setUndoDeletePayload(null);
  }, []);

  const handleUndoDeleteRoom = useCallback(
    async (roomId: string) => {
      if (undoRestoring) return;
      setUndoRestoring(true);
      try {
        const res = await api.restoreDeletedRoom(roomId);
        setRooms(res.rooms);
        setPersonas(res.personas);
        setUndoDeletePayload(null);
        if (res.room?.id) {
          clearUnreadRoomStatus(res.room.id);
          setDraftMode(false);
          setDraftNotices([]);
          setActiveRoomId(res.room.id);
          loadComposerDraftForKey(res.room.id);
        }
      } catch (err) {
        appendSystemNotice(
          language === "en"
            ? `Failed to restore chat: ${(err as Error).message}`
            : `撤销恢复失败：${(err as Error).message}`,
        );
        setUndoDeletePayload(null);
      } finally {
        setUndoRestoring(false);
      }
    },
    [
      undoRestoring,
      setRooms,
      setPersonas,
      clearUnreadRoomStatus,
      setDraftMode,
      setDraftNotices,
      setActiveRoomId,
      loadComposerDraftForKey,
      appendSystemNotice,
      language,
    ],
  );

  const { handleAddPersonaToChat, handleBatchAddPersonasToChat } = useAddPersonasToChat({
    activeRoomId,
    appendSystemNotice,
    clearUnreadRoomStatus,
    detachForegroundTurnToBackground,
    loadComposerDraftForKey,
    reviewRunning,
    rooms,
    sending,
    setActiveRoomId,
    setDraftMode,
    setDraftNotices,
    setRooms,
  });

  const workflowTargetGroup = useMemo(() => {
    if (!uiPlugins["squad-board"] || !selectedRoom || draftMode) return null;
    const latestRec = findLatestSquadRecordForRoom(selectedRoom.id);
    return resolveSquadWorkflowTargetGroup(selectedRoom, rooms, {
      preferredGroupRoomId: preferredSquadGroupId,
      latestRecordForActiveRoom: latestRec,
      liveSquadFlowsByGroup,
    });
  }, [uiPlugins, selectedRoom, draftMode, rooms, preferredSquadGroupId, liveSquadFlowsByGroup]);

  const hasActiveWorkflowForSelectedRoom = useMemo(() => {
    if (!uiPlugins["squad-board"] || !workflowTargetGroup) return false;
    const latestRec = findLatestSquadRecordForRoom(workflowTargetGroup.id);
    const liveFlow = liveSquadFlowsByGroup[workflowTargetGroup.id] || null;
    return hasGroupActiveWorkflow(workflowTargetGroup, latestRec, liveFlow);
  }, [uiPlugins, workflowTargetGroup, liveSquadFlowsByGroup]);

  // Keep unified Chat Info & Task Map tab titles/subtitles synced with active room & language,
  // and automatically hide the Task Map tab when the active chat has no AI-formed workflow.
  useEffect(() => {
    setRightPaneTabs((prev) => {
      let changed = false;
      const filtered = hasActiveWorkflowForSelectedRoom
        ? prev
        : prev.filter((tab) => {
            if (tab.id === SQUAD_BOARD_TAB_ID) {
              changed = true;
              return false;
            }
            return true;
          });
      const next = filtered.map((tab) => {
        if (tab.id === CHAT_INFO_TAB_ID) {
          const fresh = createChatInfoTab(selectedRoom, language);
          if (tab.title !== fresh.title || tab.subtitle !== fresh.subtitle) {
            changed = true;
            return { ...tab, title: fresh.title, subtitle: fresh.subtitle };
          }
        } else if (tab.id === SQUAD_BOARD_TAB_ID) {
          const fresh = createSquadBoardTab(workflowTargetGroup || selectedRoom, language);
          if (tab.title !== fresh.title || tab.subtitle !== fresh.subtitle) {
            changed = true;
            return { ...tab, title: fresh.title, subtitle: fresh.subtitle };
          }
        } else if (tab.id === SCHEDULER_TAB_ID) {
          const fresh = createSchedulerTab(selectedRoom, language);
          if (tab.title !== fresh.title || tab.subtitle !== fresh.subtitle) {
            changed = true;
            return { ...tab, title: fresh.title, subtitle: fresh.subtitle };
          }
        }
        return tab;
      });
      return changed ? next : prev;
    });
  }, [
    selectedRoom,
    workflowTargetGroup,
    hasActiveWorkflowForSelectedRoom,
    language,
  ]);

  useEffect(() => {
    if (!hasActiveWorkflowForSelectedRoom && activeRightTabId === SQUAD_BOARD_TAB_ID) {
      const remaining = rightPaneTabs.filter((tab) => tab.id !== SQUAD_BOARD_TAB_ID);
      setActiveRightTabId(remaining[0]?.id ?? null);
    }
  }, [hasActiveWorkflowForSelectedRoom, activeRightTabId, rightPaneTabs]);

  const handleOpenChatInfo = useCallback(() => {
    openChatInfoTab(selectedRoom);
  }, [openChatInfoTab, selectedRoom]);

  const handleToggleChatInfo = useCallback(() => {
    if (isChatInfoOpen) {
      handleCloseRightTab(CHAT_INFO_TAB_ID);
      return;
    }
    handleOpenChatInfo();
  }, [isChatInfoOpen, handleCloseRightTab, handleOpenChatInfo]);

  const handleOpenChatInfoForRename = useCallback(() => {
    handleOpenChatInfo();
    setChatInfoFocusNameSeq((n) => n + 1);
  }, [handleOpenChatInfo]);

  const handleOpenSquadBoard = useCallback(
    (targetGroupId?: string) => {
      if (!uiPlugins["squad-board"]) return;
      if (targetGroupId && targetGroupId !== activeRoomId) {
        setActiveRail("chats");
        setDraftMode(false);
        setActiveRoomId(targetGroupId);
      }
      const refRoom =
        (targetGroupId ? rooms.find((r) => r.id === targetGroupId) : null) || selectedRoom;
      openSquadBoardTab(refRoom);
    },
    [uiPlugins, activeRoomId, rooms, selectedRoom, openSquadBoardTab],
  );

  useEffect(() => {
    const onOpenTerminal = () => latestUiActionsRef.current.handleOpenBuiltinTerminal();
    window.addEventListener(OPEN_TERMINAL_EVENT, onOpenTerminal);
    return () => window.removeEventListener(OPEN_TERMINAL_EVENT, onOpenTerminal);
  }, []);

  useEffect(() => {
    const onOpenBrowserEvent = (ev: Event) => {
      const url = (ev as CustomEvent<{ url?: string }>).detail?.url;
      if (url) handleOpenBuiltinBrowser(url);
    };
    window.addEventListener("tedcub:open-builtin-browser", onOpenBrowserEvent);
    return () => window.removeEventListener("tedcub:open-builtin-browser", onOpenBrowserEvent);
  }, [handleOpenBuiltinBrowser]);

  const { handleExecuteSquadPlan } = useSquadPlanExecutor({
    activeRoomIdRef,
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    draftModeRef,
    steerInterruptInProgressRef,
    language,
    messages,
    personas,
    selectedRoom,
    hasMoreOlderMessages,
    uiPlugins,
    appendSystemNotice,
    clearLastRewindForRoom,
    invalidateRoomMessagesCache,
    loadComposerDraftForKey,
    loadRoomMessages,
    openTab,
    setActiveRail,
    setActiveRoomId,
    setDraftMode,
    setDraftNotices,
    setHasMoreOlderMessages,
    setNextSegId,
    setOlderCursor,
    setOldestPrevSegId,
    setPersonas,
    setPreferredSquadGroupId,
    setRooms,
    setViewingSegmentId,
    setViewingSegmentRoomId,
    setViewingSegmentTopic,
  });

  const { handleResumeSquadFlow, handleAbandonSquadFlow } = useSquadFlowControls({
    activeRoomIdRef,
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    appendSystemNotice,
    draftModeRef,
    invalidateRoomMessagesCache,
    language,
    loadComposerDraftForKey,
    loadRoomMessages,
    personas,
    rooms,
    setActiveRail,
    setActiveRoomId,
    setDraftMode,
    setDraftNotices,
    setPausedSquadRecord,
    setPersonas,
    setRooms,
    steerInterruptInProgressRef,
  });

  const { handleCreateAndAddPersona, handleRemoveGroupMember, handleUpdateGroupMeta } = useGroupMemberActions({
    appendSystemNotice,
    handleAddPersonaToChat,
    setPersonas,
    setRooms,
  });

  const { handleOpenPersonaDirectMessage, handleOpenContactRoom, handleCreateContactPersona } = usePersonaContactActions({
    activeRailRef,
    appendSystemNotice,
    composerRef,
    handleSelectRoom,
    language,
    loadComposerDraftForKey,
    profilePersona,
    roomsRef,
    selectedRoom,
    setActiveRail,
    setDraftMode,
    setPersonas,
    setPreferredSquadGroupId,
    setRooms,
    setSelectedContact,
  });

  const { handleSavePersonaProfile, handleTogglePersonaContacts, handleOpenOriginRoom } = usePersonaProfileActions({
    handleOpenContactRoom,
    handleOpenPersonaDirectMessage,
    language,
    personas,
    rooms,
    setPersonas,
    setProfilePersona,
    setRooms,
  });

  // Seamless 50-item keyset lazy loading & segment navigation (no 24h day cutoff)
  const { handleLoadOlderSegment } = useOlderSegmentLoader({
    activeRoomIdRef,
    cacheRoomSegmentWindow,
    draftModeRef,
    loadingOlderMessages,
    olderCursor,
    oldestPrevSegId,
    roomMessagesCacheRef,
    selectedRoom,
    setHasMoreOlderMessages,
    setLoadingOlderMessages,
    setMessages,
    setOlderCursor,
    setOldestPrevSegId,
  });

  const handleLoadNextSegment = async () => {
    if (!selectedRoom || !nextSegId) return;
    if (nextSegId === selectedRoom.activeSegmentId) {
      await loadRoomMessages(selectedRoom.id);
      return;
    }
    await loadRoomMessages(selectedRoom.id, nextSegId);
  };

  const { handleBackToLatestSegment, handleJumpToSegment, handleJumpToSearchMessage, handleForceRollover } = useSegmentNavigationActions({
    activeRoomId,
    appendSystemNotice,
    cacheRoomSegmentWindow,
    clearUnreadRoomStatus,
    draftMode,
    flashHighlightMessage,
    handleSelectRoom,
    invalidateRoomMessagesCache,
    loadRoomMessages,
    messages,
    pendingSegmentRestoreRef,
    rooms,
    selectedRoom,
    setActiveRail,
    setMessages,
    setMobileSidebarOpen,
    showSettingsWindow,
    syncSegmentPaginationState,
    upsertFreshRoom,
  });

  const { roomArtifactSuggestions } = useRoomArtifactSuggestions({
    messages,
    rooms,
    selectedRoom,
  });

  // 「本轮涉及」文件：从最新一条用户消息之后的所有 AI 消息里汇总（文件变更 + 工具步骤产物），供右栏文件树与气泡入口共用
  const roomRoundFiles = useMemo<{ path: string; label: string }[]>(() => {
    const out: { path: string; label: string }[] = [];
    const seen = new Set<string>();
    const push = (rawPath?: string, label?: string) => {
      const clean = (rawPath || "").trim();
      if (!clean || /^(data:|diff-preview:|code-preview:|https?:)/i.test(clean)) return;
      const key = clean.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const base = clean.replace(/\\/g, "/").split("/").pop() || clean;
      out.push({ path: clean, label: label || base });
    };
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m) continue;
      if (m.role === "user") break;
      for (const mut of m.meta?.fileMutations ?? []) {
        if (mut?.path) push(mut.path);
      }
      for (const art of extractArtifactsFromMessage(m)) {
        if (art.source === "tool-step") push(art.path, art.label);
      }
    }
    return out;
  }, [messages]);

  const roomMediaItems = useMemo(
    () =>
      !draftMode && activeRoomId && messagesRoomId === activeRoomId
        ? extractRoomMediaSequence(messages)
        : [],
    [messages, draftMode, activeRoomId, messagesRoomId],
  );

  const { rightPaneQuickPanels } = useRightPaneQuickPanels({
    hasActiveWorkflowForSelectedRoom,
    iosSimStatus,
    language,
    liveSquadFlowsByGroup,
    scheduleIndicator,
    selectedRoom,
    uiPlugins,
    workflowTargetGroup,
  });

  const handleToggleArtifactDrawer = useCallback(() => {
    if (rightPaneOpen) {
      handleCollapseRightPane();
      return;
    }
    React.startTransition(() => {
      setRightPaneOpen(true);
    });
  }, [rightPaneOpen, handleCollapseRightPane]);

  const { handleSend } = useTurnSend({
    activeSquadLiveFlow,
    activeStreamAbortRef,
    activeTurnRoomIdRef,
    activeTurnRunIdRef,
    appendSystemNotice,
    applyLlmSwitchedEvent,
    attachments,
    cacheRoomSegmentWindow,
    clearLastRewindForRoom,
    clearLiveRoomTurnStatus,
    clearStopFallbackTimer,
    clearUnreadRoomStatus,
    composerRef,
    createClientRunId,
    detachedStreamsRef,
    draftAuthPreset,
    finalizeLiveTaskPlan,
    handleExecuteSquadPlan,
    handleResumeSquadFlow,
    handleStopGeneration,
    health,
    inputText,
    invalidateRoomMessagesCache,
    language,
    liveRoomRunIdsRef,
    loadRoomMessages,
    loadSeqRef,
    markedTerminalRunIdsRef,
    markLiveRoomTurnStarted,
    markUnreadRoomStatus,
    messages,
    nextSegId,
    nextSegIdRef,
    paginationMetaRef,
    pausedSquadRecord,
    pendingRoomNoticesRef,
    pendingSegmentRestoreRef,
    reconcileFreshRoomList,
    recordMarkedRunId,
    reviewRunning,
    rooms,
    roomsRef,
    runParallelGroupReview,
    selectedRoom,
    sending,
    setActiveRoomId,
    setBackgroundRunningRoomIds,
    setDraftAttachmentsForKey,
    setDraftAuthPreset,
    setDraftMode,
    setDraftNotices,
    setDraftTextForKey,
    setLastRewindByRoom,
    setLiveReview,
    setLiveRoomTurnStatuses,
    setLiveTaskPlan,
    setMessages,
    setPendingApprovals,
    setPersonas,
    setReviewRunning,
    setSending,
    setStopping,
    setStreamingPersona,
    setStreamingStartedAt,
    setStreamingSteps,
    setStreamingText,
    setTraces,
    setTrails,
    setViewingSegmentRoomId,
    skipNextLoadRoomIdRef,
    steerCancelledByStopRef,
    steerInterruptInProgressRef,
    syncSegmentPaginationState,
    uiPlugins,
    upsertFreshRoom,
    upsertStreamStep,
    viewingSegmentId,
    viewingSegmentRoomId,
    viewingSegmentRoomIdRef,
  });

  const { handleRevealRewindFile, handleContinueAborted } = useRewindFileAndContinue({
    activeSquadLiveFlow,
    handleSend,
    language,
    reviewRunning,
    selectedRoom,
    sending,
  });

  const handleFlushOfflineQueue = useCallback(async () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (sending || reviewRunning || Boolean(activeSquadLiveFlow)) return;
    const items = loadOfflineQueue();
    if (items.length === 0) return;

    for (const item of items) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) break;
      let targetRoom: VirtualRoom | undefined;
      if (item.roomId) {
        targetRoom = roomsRef.current.find((r) => r.id === item.roomId);
        if (!targetRoom) {
          try {
            const res = await api.getRoom(item.roomId);
            targetRoom = res.room;
            upsertFreshRoom(res.room);
          } catch (err) {
            const status = (err as { status?: number })?.status;
            if (status === 404) {
              removeOfflineMessage(item.id);
              appendSystemNotice(
                language === "en"
                  ? `Dropped queued message for deleted room (${item.roomName || item.roomId}).`
                  : `已跳过一条离线队列消息：目标会话「${item.roomName || item.roomId}」已不存在。`,
              );
              continue;
            }
            markOfflineMessageAttempt(item.id, (err as Error)?.message || "network_error");
            break;
          }
        }
      }

      let delivered = false;
      let failureMsg: string | undefined;
      await handleSend(item.text, item.attachments, targetRoom, {
        forceNewDraft: !item.roomId,
        fromOfflineQueue: true,
        onOfflineQueueResult: (ok, errMsg) => {
          delivered = ok;
          failureMsg = errMsg;
        },
      });

      if (delivered) {
        removeOfflineMessage(item.id);
      } else {
        markOfflineMessageAttempt(item.id, failureMsg || "send_failed");
        break;
      }
    }
  }, [
    activeSquadLiveFlow,
    appendSystemNotice,
    handleSend,
    language,
    reviewRunning,
    roomsRef,
    sending,
    upsertFreshRoom,
  ]);

  // Global shortcuts: Cmd+\ or Cmd+Shift+\ toggles between Left Sidebar and Right Pane;
  // Cmd/Ctrl + (= / + / - / 0) scales UI & chat typography cleanly without cluttering chat chrome.
  useEffect(() => {
    const showFontScaleHud = (scale: number) => {
      const pct = formatFontScalePercent(scale);
      const px = formatChatBodyFontPx(scale);
      toast(`${t("general.fontSize.shortcutHud")} ${pct}% · ${t("general.fontSize.bodyLabel")} ${px}px`, {
        id: "tedcub-font-scale-hud",
        duration: 1300,
      });
    };

    const onFontScaleEvent = (ev: Event) => {
      const action = (ev as CustomEvent<{ action?: "increase" | "decrease" | "reset" }>).detail?.action;
      if (action === "increase") {
        showFontScaleHud(stepFontScale(1));
      } else if (action === "decrease") {
        showFontScaleHud(stepFontScale(-1));
      } else if (action === "reset") {
        resetFontScale();
        showFontScaleHud(DEFAULT_FONT_SCALE);
      }
    };

    const onLayoutKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (e.key === "\\" && canToggleRightPane) {
        e.preventDefault();
        handleToggleArtifactDrawer();
        return;
      }
      // Yield Ctrl/Cmd + = / + / - / 0 to the built-in browser pane so it zooms the webpage per-domain instead of scaling the app UI.
      const targetEl =
        e.target instanceof Element
          ? e.target
          : e.target instanceof Node
            ? e.target.parentElement
            : null;
      const activeEl =
        typeof document !== "undefined" && document.activeElement instanceof Element
          ? document.activeElement
          : null;
      const inBrowserPane =
        Boolean(targetEl?.closest?.('[data-browser-pane="true"]')) ||
        ((!targetEl || targetEl === document.body || targetEl === document.documentElement) &&
          Boolean(activeEl?.closest?.('[data-browser-pane="true"]')));
      if (inBrowserPane) return;
      if (
        e.key === "=" ||
        e.key === "+" ||
        e.code === "Equal" ||
        e.code === "NumpadAdd"
      ) {
        e.preventDefault();
        showFontScaleHud(stepFontScale(1));
        return;
      }
      if (
        e.key === "-" ||
        e.key === "_" ||
        e.code === "Minus" ||
        e.code === "NumpadSubtract"
      ) {
        e.preventDefault();
        showFontScaleHud(stepFontScale(-1));
        return;
      }
      if (!e.shiftKey && (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")) {
        e.preventDefault();
        resetFontScale();
        showFontScaleHud(DEFAULT_FONT_SCALE);
      }
    };

    window.addEventListener("tedcub:font-scale", onFontScaleEvent);
    window.addEventListener("keydown", onLayoutKeyDown);
    return () => {
      window.removeEventListener("tedcub:font-scale", onFontScaleEvent);
      window.removeEventListener("keydown", onLayoutKeyDown);
    };
  }, [canToggleRightPane, handleToggleArtifactDrawer, stepFontScale, resetFontScale, t]);

  const handleLeftDividerResizeStart = useCallback(() => {
    dragStartWidthRef.current = effectiveLeftWidth;
    setResizingPanel("left");
  }, [effectiveLeftWidth]);

  const handleLeftDividerResize = useCallback(
    (delta: number) => {
      setLeftSidebarWidth(clampLeftWidth(dragStartWidthRef.current + delta));
    },
    [clampLeftWidth],
  );

  const handleRightDividerResizeStart = useCallback(() => {
    dragStartWidthRef.current = effectiveRightWidth;
    setResizingPanel("right");
  }, [effectiveRightWidth]);

  const handleRightDividerResize = useCallback(
    (delta: number) => {
      setRightDrawerWidth(clampRightWidth(dragStartWidthRef.current + delta));
    },
    [clampRightWidth],
  );

  const handleDividerResizeEnd = useCallback(() => {
    setResizingPanel(null);
  }, []);

  // When observing a hidden temporary group spoke room (not shown in the outer left sidebar),
  // expose a crisp `← 返回群聊` jump target in the ChatStage header so the user is never stranded
  // even when the right pane is collapsed.
  const { observeReturnGroup } = useReturnGroupObserver({
    draftMode,
    preferredSquadGroupId,
    rooms,
    selectedRoom,
  });

  const { activeInteractivePrompt, handleSubmitInteractivePrompt, handleDismissInteractivePrompt } =
    useInteractivePrompt({
      activeSquadLiveFlow,
      dismissedPromptIds,
      draftMode,
      handleAbandonSquadFlow,
      handleResumeSquadFlow,
      handleSend,
      language,
      liveInteractivePrompt,
      messages,
      nextSegId,
      pausedSquadRecord,
      reviewRunning,
      selectedRoom,
      sending,
      setDismissedPromptIds,
    });

  // Project running/waiting_approval child sub-room statuses onto their parent group
  // so Sidebar & Attention Tray ALWAYS reflect active background agents immediately after reload!
  const { projectedLiveRoomTurnStatuses, typingRoomIds, projectedLiveTurnStartedAt } = useRoomLiveProjection({
    activeRoomId,
    activeTurnRoomIdRef,
    backgroundRunningRoomIds,
    liveRoomStartedAt,
    liveRoomTurnStatuses,
    liveSquadFlowsByGroup,
    reviewRunning,
    rooms,
    sending,
  });

  const effectiveTrafficLight = liveTrafficLight ?? health?.trafficLight ?? null;

  const { roomResourceActivityByRoom, waitingScheduleRoomIds, resourceQueuedRoomIds, backgroundJobRoomIds, roomStatusMap } = useRoomStatusBuckets({
    effectiveTrafficLight,
    projectedLiveRoomTurnStatuses,
    rooms,
    typingRoomIds,
    unreadRoomStatuses,
    waitingScheduleByRoom,
  });

  const { attentionRooms } = useAttentionRooms({
    projectedLiveTurnStartedAt,
    rooms,
    roomStatusMap,
  });

  const attentionCount = attentionRooms.length;

  // Stable callbacks so React.memo on ActivityRail / Sidebar / ContactsSidebar / RightPaneHost skips
  // redundant re-renders during 60Hz AI streaming updates.
  const latestUiActionsRef = useRef({
    isPreviewOpen,
    activeRail,
    attentionRooms,
    activeRoomId,
    selectedRoomId: selectedRoom?.id,
    handleCollapseRightPane,
    handleSelectRoom,
    handleStartDraft,
    handleJumpToSearchMessage,
    handleOpenChatInfo,
    handleOpenSquadBoard,
    handleOpenScheduler,
    handleOpenIosSimulator,
    handleOpenBuiltinBrowser,
    handleOpenBuiltinTerminal,
    handleOpenBuiltinGit,
    handleOpenBuiltinFileTree,
    handleOpenBuiltinMemory,
    handleToggleSchedulerFromRail,
    openSettingsWindow,
    applyExternalRoomUpdated,
    applyExternalRoomDeleted,
  });
  latestUiActionsRef.current = {
    isPreviewOpen,
    activeRail,
    attentionRooms,
    activeRoomId,
    selectedRoomId: selectedRoom?.id,
    handleCollapseRightPane,
    handleSelectRoom,
    handleStartDraft,
    handleJumpToSearchMessage,
    handleOpenChatInfo,
    handleOpenSquadBoard,
    handleOpenScheduler,
    handleOpenIosSimulator,
    handleOpenBuiltinBrowser,
    handleOpenBuiltinTerminal,
    handleOpenBuiltinGit,
    handleOpenBuiltinFileTree,
    handleOpenBuiltinMemory,
    handleToggleSchedulerFromRail,
    openSettingsWindow,
    applyExternalRoomUpdated,
    applyExternalRoomDeleted,
  };

  const handleSelectRailStable = useCallback((nextRail: RailSectionId) => {
    const cur = latestUiActionsRef.current;
    if (nextRail === "sop-memory") {
      void refreshSopStatus();
    }
    if (cur.isPreviewOpen) {
      cur.handleCollapseRightPane();
      setActiveRail(nextRail);
      return;
    }
    if (nextRail === "chats" && cur.activeRail === "chats" && cur.attentionRooms.length > 0) {
      const nextUnread =
        cur.attentionRooms.find((r) => r.id !== cur.activeRoomId) || cur.attentionRooms[0];
      if (nextUnread) {
        cur.handleSelectRoom(nextUnread.id);
      }
    }
    setActiveRail(nextRail);
  }, []);

  const handleOpenGeneralSettingsStable = useCallback(() => {
    latestUiActionsRef.current.openSettingsWindow("general");
  }, []);

  const handleDevReloadStable = useCallback(() => {
    if (devReloading) return;
    setDevReloading(true);
    void triggerDevReload()
      .then((res) => {
        if (!res.ok && res.error) {
          toast.warning(res.error);
        }
      })
      .catch((err) => {
        toast.error((err as Error).message);
      })
      .finally(() => {
        setDevReloading(false);
      });
  }, [devReloading]);

  const handleStartDraftStable = useCallback(() => {
    latestUiActionsRef.current.handleStartDraft();
  }, []);

  const handleSelectRoomStable = useCallback((roomId: string) => {
    latestUiActionsRef.current.handleSelectRoom(roomId);
  }, []);

  const handleSelectMessageHitStable = useCallback(
    (roomId: string, segmentId: string, messageId: string) => {
      void latestUiActionsRef.current.handleJumpToSearchMessage(roomId, segmentId, messageId);
    },
    [],
  );

  const handleRequestDeleteRoomStable = useCallback((r: VirtualRoom) => {
    setConfirmDeleteRoom(r);
  }, []);

  const handleRequestBatchDeleteRoomsStable = useCallback(
    (targets: VirtualRoom[], onDone?: () => void) => {
      if (targets.length === 0) return;
      setConfirmBatchDeleteRooms({ rooms: targets, onDone });
    },
    [],
  );

  const handleRequestBatchCreateGroupStable = useCallback(
    (targetRooms: VirtualRoom[], targetPersonas: Persona[], onDone?: () => void) => {
      if (targetPersonas.length === 0) return;
      setBatchGroupNameDraft("");
      setConfirmBatchCreateGroup({ rooms: targetRooms, personas: targetPersonas, onDone });
    },
    [],
  );

  const handleRequestBatchCleanContactsStable = useCallback(
    (payload: { rooms: VirtualRoom[]; personas: Persona[] }, onDone?: () => void) => {
      if (payload.rooms.length === 0 && payload.personas.length === 0) return;
      setConfirmBatchCleanContacts({ ...payload, onDone });
    },
    [],
  );

  const handleSelectContactStable = useCallback((ref: SelectedContactRef) => {
    setSelectedContact(ref);
  }, []);

  const handleSelectContactFromMobile = useCallback(
    (ref: SelectedContactRef) => {
      setSelectedContact(ref);
      setActiveRail("contacts");
      setMobileSidebarOpen(false);
      if (viewportWidth < 680 && isPreviewOpen) {
        handleCollapseRightPane();
      }
    },
    [viewportWidth, isPreviewOpen, handleCollapseRightPane],
  );

  const handleToggleSchedulerFromRailStable = useCallback(() => {
    latestUiActionsRef.current.handleToggleSchedulerFromRail();
  }, []);

  const handleOpenRightPluginTabStable = useCallback((pluginId: string) => {
    const cur = latestUiActionsRef.current;
    if (pluginId === CHAT_INFO_PLUGIN_ID) {
      cur.handleOpenChatInfo();
    } else if (pluginId === SQUAD_BOARD_PLUGIN_ID) {
      cur.handleOpenSquadBoard(cur.selectedRoomId);
    } else if (pluginId === SCHEDULER_PLUGIN_ID) {
      cur.handleOpenScheduler();
    } else if (pluginId === IOS_SIMULATOR_PLUGIN_ID) {
      cur.handleOpenIosSimulator();
    } else if (pluginId === BUILTIN_BROWSER_PLUGIN_ID) {
      cur.handleOpenBuiltinBrowser();
    } else if (pluginId === BUILTIN_TERMINAL_PLUGIN_ID) {
      cur.handleOpenBuiltinTerminal();
    } else if (pluginId === BUILTIN_GIT_PLUGIN_ID) {
      cur.handleOpenBuiltinGit();
    } else if (pluginId === BUILTIN_FILETREE_PLUGIN_ID) {
      cur.handleOpenBuiltinFileTree();
    } else if (pluginId === BUILTIN_MEMORY_PLUGIN_ID) {
      cur.handleOpenBuiltinMemory();
    }
  }, []);

  // Chat bubbles / other surfaces ask for the「文件树」tab via the filetree bus
  useEffect(() => {
    const onOpenFileTree = () => {
      latestUiActionsRef.current.handleOpenBuiltinFileTree();
    };
    window.addEventListener(OPEN_FILETREE_EVENT, onOpenFileTree);
    return () => window.removeEventListener(OPEN_FILETREE_EVENT, onOpenFileTree);
  }, []);

  /* ---------------- Command Palette (Ctrl/⌘+K) + Shortcut Cheat Sheet ---------------- */
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteView, setPaletteView] = useState<CommandPaletteView>("actions");
  const [expansionModal, setExpansionModal] = useState<{ open: boolean; tab: "hub" | "trace" | "eval" | "gateway" | "sync" | "search" }>({ open: false, tab: "hub" });
  const [evolutionInboxOpen, setEvolutionInboxOpen] = useState(false);
  const [universalSearchOpen, setUniversalSearchOpen] = useState(false);
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [workspaceSnapshotsOpen, setWorkspaceSnapshotsOpen] = useState(false);
  // Always-on AI built-in browser bridge (stays connected even when right pane is collapsed).
  useGlobalBuiltinBrowserBridge(true);
  const [usageDashOpen, setUsageDashOpen] = useState(false);

  // Passive local runtime self-evolution probes + global P2 modal shortcuts
  useEffect(() => {
    const stopProbes = evolutionProbes.start();
    const onOpenEvo = () => setEvolutionInboxOpen(true);
    const onKeyEvo = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setEvolutionInboxOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setUniversalSearchOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "/") {
        e.preventDefault();
        setShortcutSheetOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        setWorkspaceSnapshotsOpen((v) => !v);
      }
    };
    window.addEventListener("tedcub:open-evolution-inbox", onOpenEvo);
    window.addEventListener("keydown", onKeyEvo);
    return () => {
      stopProbes();
      window.removeEventListener("tedcub:open-evolution-inbox", onOpenEvo);
      window.removeEventListener("keydown", onKeyEvo);
    };
  }, []);

  useEffect(() => {
    const onOpenUsage = () => setUsageDashOpen(true);
    window.addEventListener("tedcub:open-usage-dashboard", onOpenUsage);
    return () => window.removeEventListener("tedcub:open-usage-dashboard", onOpenUsage);
  }, []);

  // /compact 成功后（ChatComposer 派发 tedcub:context-compacted）：
  // 服务端已把房间切到新段，这里立刻同步 room + 重载当前段消息，
  // 让「上下文用量」水位条跟着回落到新段读数（否则界面停在旧段，看起来点了没反应）。
  useEffect(() => {
    const onContextCompacted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ roomId?: string; room?: VirtualRoom | null }>).detail || {};
      const rid = detail.roomId;
      if (!rid) return;
      invalidateRoomMessagesCache(rid);
      if (detail.room) upsertFreshRoom(detail.room);
      if (!draftModeRef.current && activeRoomIdRef.current === rid) {
        void loadRoomMessages(rid).catch(() => {});
      }
    };
    window.addEventListener("tedcub:context-compacted", onContextCompacted);
    return () => window.removeEventListener("tedcub:context-compacted", onContextCompacted);
  }, [invalidateRoomMessagesCache, loadRoomMessages, upsertFreshRoom]);

  // /goal 更新后（ChatComposer 派发 tedcub:goal-updated）即时同步房间 goalState，让 Goal 胶囊立即可见
  useEffect(() => {
    const onGoalUpdated = (ev: Event) => {
      const detail =
        (ev as CustomEvent<{
          roomId?: string;
          room?: VirtualRoom | null;
          rooms?: VirtualRoom[] | null;
        }>).detail || {};
      if (Array.isArray(detail.rooms) && detail.rooms.length > 0) {
        reconcileFreshRoomList(detail.rooms);
      } else if (detail.room) {
        upsertFreshRoom(detail.room);
      }
    };
    window.addEventListener("tedcub:goal-updated", onGoalUpdated);
    return () => window.removeEventListener("tedcub:goal-updated", onGoalUpdated);
  }, [reconcileFreshRoomList, upsertFreshRoom]);

  useEffect(() => {
    const onPaletteKey = (e: KeyboardEvent) => {
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        const editable = (e.target as HTMLElement | null)?.isContentEditable;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !editable) {
          e.preventDefault();
          setPaletteView("shortcuts");
          setPaletteOpen(true);
          return;
        }
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      if (e.key === "k" || e.key === "K") {
        e.preventDefault();
        setPaletteView("actions");
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key === "/" || e.code === "Slash") {
        e.preventDefault();
        setPaletteView("shortcuts");
        setPaletteOpen(true);
        return;
      }
    };
    const onOpenPaletteEvent = () => {
      setPaletteView("actions");
      setPaletteOpen(true);
    };
    window.addEventListener("keydown", onPaletteKey);
    window.addEventListener("tedcub:open-command-palette", onOpenPaletteEvent);
    return () => {
      window.removeEventListener("keydown", onPaletteKey);
      window.removeEventListener("tedcub:open-command-palette", onOpenPaletteEvent);
    };
  }, []);

  const runComposerCommand = useCallback((command: string) => {
    try {
      window.dispatchEvent(new CustomEvent("tedcub:run-composer-command", { detail: { command } }));
    } catch {
      // ignore
    }
  }, []);

  const uiZh = language === "zh-CN";
  const paletteActions: CommandPaletteAction[] = [
    // 100x 扩展中心
    {
      id: "exp-hub",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "Tedcub Hub 生态市场（.tedcub 软件包）" : "Tedcub Hub (.tedcub Bundles)",
      icon: "📦",
      run: () => setExpansionModal({ open: true, tab: "hub" }),
    },
    {
      id: "exp-trace",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "Turn Trace 火焰图 & 时光机分叉" : "Turn Trace Flamegraph & Time-Travel Fork",
      icon: "🔥",
      run: () => setExpansionModal({ open: true, tab: "trace" }),
    },
    {
      id: "exp-eval",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "自治评测工场（Eval Lab）" : "Autonomous Eval Lab",
      icon: "🧪",
      run: () => setExpansionModal({ open: true, tab: "eval" }),
    },
    {
      id: "exp-gateway",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "统一本地 AI 网关（OpenAI / Anthropic）" : "Universal Local AI Gateway",
      icon: "🌐",
      run: () => setExpansionModal({ open: true, tab: "gateway" }),
    },
    {
      id: "exp-sync",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "E2EE 端到端加密多机同步" : "E2EE Multi-Machine Sync",
      icon: "🔐",
      run: () => setExpansionModal({ open: true, tab: "sync" }),
    },
    {
      id: "exp-search",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "结构化高级检索（from:/has:artifact/after:）" : "Structured Power Search",
      icon: "🔎",
      run: () => setExpansionModal({ open: true, tab: "search" }),
    },
    {
      id: "exp-evolution-inbox",
      group: uiZh ? "100x 扩展中心" : "100x Expansion",
      title: uiZh ? "运行时自进化建议箱（主题/性能/异常体检）" : "Runtime Self-Evolution Inbox (UI/Perf/Error Audit)",
      subtitle: "Ctrl+Shift+E",
      icon: "🧬",
      run: () => setEvolutionInboxOpen(true),
    },
    // 导航
    {
      id: "nav-new-chat",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "新建对话" : "New chat",
      subtitle: uiZh ? "回到空白草稿，开始一段新对话" : "Start a fresh draft",
      icon: "✏️",
      run: () => latestUiActionsRef.current.handleStartDraft(),
    },
    {
      id: "nav-search",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "搜索聊天记录" : "Search chats",
      icon: "🔍",
      run: () => setShowSearch(true),
    },
    {
      id: "nav-right-pane",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开 / 收起右侧栏" : "Toggle right pane",
      shortcut: "Ctrl+\\",
      icon: "🗂",
      run: () => {
        if (canToggleRightPane) handleToggleArtifactDrawer();
      },
    },
    {
      id: "nav-filetree",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开文件树" : "Open file tree",
      subtitle: uiZh ? "右栏工作区文件树（本轮 / 改动筛选）" : "Workspace file tree in the right pane",
      icon: "🌲",
      run: () => latestUiActionsRef.current.handleOpenBuiltinFileTree(),
    },
    {
      id: "nav-git",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开 Git 变更" : "Open Git panel",
      icon: "🌿",
      run: () => latestUiActionsRef.current.handleOpenBuiltinGit(),
    },
    {
      id: "nav-memory",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开记忆与规则" : "Open Memory & Rules",
      subtitle: uiZh ? "避坑痕量 · 跨房焦点 · 长期偏好" : "trails.log · hot-context · MEMORY.md",
      icon: "🧠",
      run: () => latestUiActionsRef.current.handleOpenBuiltinMemory(),
    },
    {
      id: "nav-terminal",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开终端" : "Open terminal",
      icon: "💻",
      run: () => latestUiActionsRef.current.handleOpenBuiltinTerminal(),
    },
    {
      id: "nav-browser",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开内置浏览器" : "Open built-in browser",
      icon: "🌐",
      run: () => latestUiActionsRef.current.handleOpenBuiltinBrowser(),
    },
    {
      id: "nav-squad-board",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开任务看板" : "Open squad board",
      icon: "📋",
      run: () => latestUiActionsRef.current.handleOpenSquadBoard(latestUiActionsRef.current.selectedRoomId),
    },
    {
      id: "nav-scheduler",
      group: uiZh ? "导航" : "Navigate",
      title: uiZh ? "打开定时任务" : "Open scheduler",
      icon: "⏰",
      run: () => latestUiActionsRef.current.handleOpenScheduler(),
    },
    ...(selectedRoom
      ? [
          {
            id: "room-export-md",
            group: uiZh ? "当前会话" : "Current chat",
            title: uiZh ? "导出当前会话为 Markdown" : "Export current chat as Markdown",
            icon: "📝",
            run: () => {
              const a = document.createElement("a");
              a.href = `/api/rooms/${encodeURIComponent(selectedRoom.id)}/export?format=markdown&locale=${uiZh ? "zh-CN" : "en"}`;
              a.download = "";
              document.body.appendChild(a);
              a.click();
              a.remove();
            },
          },
          {
            id: "room-export-html",
            group: uiZh ? "当前会话" : "Current chat",
            title: uiZh ? "导出当前会话为 HTML" : "Export current chat as HTML",
            icon: "🌐",
            run: () => {
              const a = document.createElement("a");
              a.href = `/api/rooms/${encodeURIComponent(selectedRoom.id)}/export?format=html&locale=${uiZh ? "zh-CN" : "en"}`;
              a.download = "";
              document.body.appendChild(a);
              a.click();
              a.remove();
            },
          },
        ]
      : []),
    // 设置
    {
      id: "set-general",
      group: uiZh ? "设置" : "Settings",
      title: uiZh ? "通用设置" : "General settings",
      shortcut: "Ctrl+,",
      icon: "⚙️",
      run: () => openSettingsWindow("general"),
    },
    {
      id: "set-model",
      group: uiZh ? "设置" : "Settings",
      title: uiZh ? "模型与通道" : "Models & channels",
      icon: "🧠",
      run: () => openSettingsWindow("model"),
    },
    {
      id: "set-cli-accounts",
      group: uiZh ? "设置" : "Settings",
      title: uiZh ? "外接 CLI 多账号与防封管理" : "CLI Multi-Account & Anti-Ban",
      subtitle: uiZh ? "独立出口代理 · 隔离 OAuth 登录 · OS/容器边界" : "Clean exit proxies · Isolated OAuth · Sandbox boundaries",
      icon: "🛡️",
      run: () => openSettingsWindow("model"),
    },
    ...rooms.slice(0, 12).map((room) => ({
      id: `room-jump-${room.id}`,
      group: uiZh ? "切换会话房间" : "Switch room",
      title: room.name || room.id,
      subtitle: room.description || undefined,
      icon: room.id === selectedRoom?.id ? "●" : "💬",
      run: () => handleSelectRoomStable(room.id),
    })),
    {
      id: "set-permission",
      group: uiZh ? "设置" : "Settings",
      title: uiZh ? "权限预设" : "Permission presets",
      icon: "🛡",
      run: () => openSettingsWindow("permissions"),
    },
    // 外观
    {
      id: "look-theme-toggle",
      group: uiZh ? "外观" : "Appearance",
      title: uiZh
        ? resolvedTheme === "dark"
          ? "切换到浅色主题"
          : "切换到深色主题"
        : resolvedTheme === "dark"
          ? "Switch to light theme"
          : "Switch to dark theme",
      subtitle: uiZh ? `当前：${theme === "system" ? "跟随系统" : resolvedTheme === "dark" ? "深色" : "浅色"}` : `Now: ${theme}`,
      icon: resolvedTheme === "dark" ? "☀️" : "🌙",
      run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
    },
    {
      id: "look-theme-system",
      group: uiZh ? "外观" : "Appearance",
      title: uiZh ? "主题跟随系统" : "Follow system theme",
      icon: "🖥",
      run: () => setTheme("system"),
    },
    {
      id: "look-font-up",
      group: uiZh ? "外观" : "Appearance",
      title: uiZh ? "放大字号" : "Increase font size",
      shortcut: "Ctrl++",
      icon: "🔠",
      run: () => stepFontScale(1),
    },
    {
      id: "look-font-down",
      group: uiZh ? "外观" : "Appearance",
      title: uiZh ? "缩小字号" : "Decrease font size",
      shortcut: "Ctrl+-",
      icon: "🔡",
      run: () => stepFontScale(-1),
    },
    {
      id: "look-font-reset",
      group: uiZh ? "外观" : "Appearance",
      title: uiZh ? "重置字号" : "Reset font size",
      shortcut: "Ctrl+0",
      icon: "↩️",
      run: () => resetFontScale(),
    },
    // 斜杠命令（立即执行）
    {
      id: "cmd-compact",
      group: uiZh ? "斜杠命令 · 立即执行" : "Slash commands",
      title: "/compact · " + (uiZh ? "压缩上下文" : "Compact context"),
      subtitle: uiZh ? "在安全子任务边界执行接力压缩" : "Compact at the next safe boundary",
      icon: "🗜",
      run: () => runComposerCommand("/compact"),
    },
    {
      id: "cmd-usage",
      group: uiZh ? "斜杠命令 · 立即执行" : "Slash commands",
      title: "/usage · " + (uiZh ? "查看上下文用量" : "Context usage"),
      icon: "📊",
      run: () => runComposerCommand("/usage"),
    },
    {
      id: "view-usage-dashboard",
      group: uiZh ? "用量与成本" : "Usage & cost",
      title: uiZh ? "用量与成本看板" : "Usage & cost dashboard",
      subtitle: uiZh ? "每日趋势 · 每房间排行 · 缓存命中 · 月度预算提醒" : "Daily trend · per-room ranking · cache hit · monthly budget",
      icon: "💳",
      run: () => setUsageDashOpen(true),
    },
    {
      id: "browser-open-settings",
      group: uiZh ? "内置浏览器" : "Built-in Browser",
      title: uiZh ? "内置浏览器设置" : "Built-in Browser settings",
      subtitle: uiZh ? "两级休眠超时、永不休眠域名、搜索引擎与 AI 禁访名单" : "Sleep timeouts, never-sleep domains, search engine & AI blocklist",
      keywords: "browser settings sleep tab 浏览器 设置 休眠 域名",
      icon: "⚙️",
      run: () => openSettingsWindow("browser"),
    },
    {
      id: "browser-sleep-bg",
      group: uiZh ? "内置浏览器" : "Built-in Browser",
      title: uiZh ? "休眠全部后台标签页" : "Sleep all background tabs",
      subtitle: uiZh ? "释放 WebView 内存（保留 Cookie、登录态与滚动位置）" : "Free WebView memory while preserving cookies & scroll",
      keywords: "hibernate suspend memory 内存 休眠 浏览器",
      icon: "🌙",
      run: () => {
        window.dispatchEvent(new CustomEvent("tedcub:browser-sleep-background"));
        toast.success(uiZh ? "已触发后台标签页休眠" : "Requested background tab sleep");
      },
    },
    {
      id: "browser-audit-dash",
      group: uiZh ? "内置浏览器" : "Built-in Browser",
      title: uiZh ? "查看 AI 浏览器操作审计" : "View AI browser audit log",
      subtitle: uiZh ? "权限层级（只读 / 交互 / 脚本）与域名黑名单拦截记录" : "Read/interact/script tiers & domain blocks",
      keywords: "audit log browser 审计 黑名单",
      icon: "🧾",
      run: () => openSettingsWindow("dashboard"),
    },
    ...(() => {
      if (!paletteOpen || typeof window === "undefined") return [] as CommandPaletteAction[];
      try {
        const raw = window.localStorage.getItem(BROWSER_TABS_STORAGE_KEY);
        if (!raw) return [] as CommandPaletteAction[];
        const st = deserializeBrowserTabsState(raw, undefined, !uiZh);
        return st.tabs
          .filter((t) => !isNewTabUrl(t.url))
          .slice(0, 8)
          .map((t): CommandPaletteAction => ({
            id: `btab:${t.id}`,
            group: uiZh ? "已打开浏览器标签页" : "Open browser tabs",
            title: `${t.sleepLevel && t.sleepLevel !== "awake" ? "🌙 " : ""}${t.title || t.url}`,
            subtitle: t.url,
            keywords: `tab browser ${t.url}`,
            icon: "🌐",
            run: () => {
              latestUiActionsRef.current.handleOpenBuiltinBrowser();
              window.setTimeout(() => {
                window.dispatchEvent(
                  new CustomEvent("tedcub:browser-focus-tab", { detail: { tabId: t.id } }),
                );
              }, 80);
            },
          }));
      } catch {
        return [] as CommandPaletteAction[];
      }
    })(),
    {
      id: "sys-export-backup",
      group: uiZh ? "系统" : "System",
      title: uiZh ? "导出完整配置备份（脱敏）" : "Export full settings backup",
      subtitle: uiZh ? "包含独立 API 结构、浏览器设置、增强检索、安检词库与预设" : "Providers, browser, search, safeguard & presets (redacted)",
      keywords: "backup export 备份 导出 配置",
      icon: "💾",
      run: () => {
        void import("./utils/settings-backup")
          .then(({ exportFullSettingsBackup }) => exportFullSettingsBackup())
          .then((res) => {
            if (res.ok) {
              toast.success(uiZh ? `已导出备份：${res.fileName}` : `Exported: ${res.fileName}`);
            } else {
              toast.error(uiZh ? `导出失败：${res.error}` : `Export failed: ${res.error}`);
            }
          });
      },
    },
    {
      id: "cmd-tree",
      group: uiZh ? "斜杠命令 · 立即执行" : "Slash commands",
      title: "/tree · " + (uiZh ? "打开右栏文件树" : "Open file tree"),
      icon: "🌲",
      run: () => runComposerCommand("/tree"),
    },
    {
      id: "cmd-model",
      group: uiZh ? "斜杠命令 · 立即执行" : "Slash commands",
      title: "/model · " + (uiZh ? "弹出模型选择" : "Open model picker"),
      icon: "🔀",
      run: () => runComposerCommand("/model"),
    },
    {
      id: "cmd-export",
      group: uiZh ? "斜杠命令 · 立即执行" : "Slash commands",
      title: "/export · " + (uiZh ? "导出当前会话 Markdown" : "Export chat as Markdown"),
      icon: "📤",
      run: () => runComposerCommand("/export"),
    },
    // 帮助
    {
      id: "help-shortcuts",
      group: uiZh ? "帮助" : "Help",
      title: uiZh ? "快捷键速查" : "Keyboard shortcut cheat sheet",
      shortcut: "Ctrl+/",
      icon: "⌨️",
      run: () => {
        setPaletteView("shortcuts");
        setPaletteOpen(true);
      },
    },
  ];

  const shortcutRows: ShortcutHelpRow[] = [
    { group: uiZh ? "输入" : "Compose", keys: "Enter", label: uiZh ? "发送（生成中按当前模式：调整续跑 / 排队 / 暂停问答）" : "Send (mid-flight: steer / queue / pause)" },
    { group: uiZh ? "输入" : "Compose", keys: "Shift+Enter", label: uiZh ? "换行" : "New line" },
    { group: uiZh ? "输入" : "Compose", keys: "↑ / ↓", label: uiZh ? "在 @ / / 候选列表中选择" : "Move in @ or / suggestions" },
    { group: uiZh ? "输入" : "Compose", keys: "Esc", label: uiZh ? "停止当前生成 / 关闭弹层或候选" : "Stop generation / close popups" },
    { group: uiZh ? "输入" : "Compose", keys: "Alt+V", label: uiZh ? "语音输入开关（长按模式按住说话）" : "Toggle voice input (hold mode supported)" },
    { group: uiZh ? "输入" : "Compose", keys: "Ctrl/⌘+V", label: uiZh ? "粘贴截图 / 图片直接变成附件" : "Paste screenshots as attachments" },
    { group: uiZh ? "输入" : "Compose", keys: "/", label: uiZh ? "斜杠命令（/compact /tree /usage /model /export…）" : "Slash commands" },
    { group: uiZh ? "输入" : "Compose", keys: "@", label: uiZh ? "提及搭档，或输入文件名补全工作区文件" : "Mention a partner or complete a workspace file" },
    { group: uiZh ? "全局" : "Global", keys: "Ctrl/⌘+K", label: uiZh ? "打开命令面板" : "Open command palette" },
    { group: uiZh ? "全局" : "Global", keys: "Ctrl/⌘+/", label: uiZh ? "打开快捷键速查" : "Open shortcut cheat sheet" },
    { group: uiZh ? "全局" : "Global", keys: "Ctrl/⌘+,", label: uiZh ? "打开设置" : "Open settings" },
    { group: uiZh ? "全局" : "Global", keys: "Ctrl/⌘+\\", label: uiZh ? "打开 / 收起右侧栏" : "Toggle right pane" },
    { group: uiZh ? "全局" : "Global", keys: "Ctrl/⌘+ + / - / 0", label: uiZh ? "放大 / 缩小 / 重置聊天字号" : "Font size up / down / reset" },
  ];

  const handleToggleRightExpandStable = useCallback(() => {
    setRightDrawerExpanded((prev) => !prev);
  }, []);

  // Pure-GPU 3-Layer Coordinate Geometry (ALL layers anchored `left: 0`, moved strictly via `translate3d`):
  const desktopLeftW = hasDesktopLeft ? effectiveLeftWidth : 0;
  const centerWidthForLeft = Math.max(240, effectiveCardWidth - desktopLeftW);
  const centerWidthForRight =
    viewportWidth < 680
      ? effectiveCardWidth
      : Math.max(240, effectiveCardWidth - effectiveRightWidth);

  const isVisualLeftOpen = hasDesktopLeft && visualPaneMode === "left";
  const isVisualRightOpen = visualPaneMode === "right" || visualPaneMode === "expanded";
  const isVisualRightExpanded = visualPaneMode === "expanded";
  const shouldAnimatePanes = isPaneAnimating && !resizingPanel;
  const paneAnimClass = shouldAnimatePanes ? "tedcub-pane-layer--animating" : "";

  // Layer 1: Left Sidebar (`width = L`, GPU translate 0 <-> -L)
  const leftLayerX = isVisualLeftOpen ? 0 : -effectiveLeftWidth;
  const isLeftIdleHidden = !isVisualLeftOpen && !isPaneAnimating;
  const leftSlotStyle: React.CSSProperties = {
    width: `${effectiveLeftWidth}px`,
    transform: `translate3d(${leftLayerX}px, 0, 0)`,
    zIndex: 12,
  };

  // Layer 2: Center Stage (NEVER changes width during GPU slide; moves strictly via translate3d!)
  // Uses CSS container width (`100cqw`) so window resize/zoom updates Frame 0 with zero React state lag.
  const centerSlotWidth =
    centerWidthMode === "left" ? centerWidthForLeft : centerWidthForRight;
  const centerSlotWidthCss =
    centerWidthMode === "left"
      ? hasDesktopLeft
        ? `calc(100cqw - ${desktopLeftW}px)`
        : "100cqw"
      : viewportWidth < 680
        ? "100cqw"
        : `calc(100cqw - ${effectiveRightWidth}px)`;
  const centerLayerXCss =
    visualPaneMode === "left"
      ? `${desktopLeftW}px`
      : visualPaneMode === "expanded"
        ? viewportWidth < 680
          ? "-100cqw"
          : `calc(${effectiveRightWidth}px - 100cqw)`
        : "0px";
  const isCenterIdleHidden = isVisualRightExpanded && !isPaneAnimating;
  const centerSlotStyle: React.CSSProperties = {
    width: centerSlotWidthCss,
    transform: `translate3d(${centerLayerXCss}, 0, 0)`,
    opacity: isVisualRightExpanded ? 0.35 : 1,
    zIndex: 5,
  };

  // Layer 3: Right Pane (GPU translate W <-> C_right <-> 0; Fullscreen pins top-right buttons via inverse transform!)
  const rightLayerWidthCss = rightFullWidth ? "100cqw" : `${effectiveRightWidth}px`;
  const rightLayerXCss =
    visualPaneMode === "left"
      ? "100cqw"
      : visualPaneMode === "expanded"
        ? "0px"
        : viewportWidth < 680
          ? "0px"
          : `calc(100cqw - ${effectiveRightWidth}px)`;
  const rightHeaderOffset =
    rightFullWidth && visualPaneMode === "right"
      ? viewportWidth < 680
        ? "0px"
        : `calc(${effectiveRightWidth}px - 100cqw)`
      : 0;
  const isRightIdleHidden = !isVisualRightOpen && !isPaneAnimating;
  const rightSlotStyle: React.CSSProperties = {
    width: rightLayerWidthCss,
    transform: `translate3d(${rightLayerXCss}, 0, 0)`,
    zIndex: 16,
  };

  if (!lanReady) {
    if (!lanGate.checked && !lanGate.pairing) {
      return <div className="h-full w-full bg-slate-50" />;
    }
    return (
      <Suspense fallback={<div className="h-full w-full bg-slate-50" />}>
        <LanAuthGate
          enabled={lanGate.enabled}
          pairing={lanGate.pairing}
          errorMessage={lanGate.errorMessage}
          onSubmitPasscode={handleSubmitLanPasscode}
          onRetryStatus={checkLanGate}
        />
      </Suspense>
    );
  }

  const mobileAlertTone: "attention" | "typing" | null =
    attentionCount > 0 ? "attention" : typingRoomIds.length > 0 ? "typing" : null;
  const mobileDrawerWidth = Math.max(260, Math.min(328, Math.round(viewportWidth * 0.85)));
  const hasAppUpdateForBadge =
    appUpdateState?.status === "available" ||
    appUpdateState?.status === "downloading" ||
    appUpdateState?.status === "verifying" ||
    appUpdateState?.status === "installing";

  return (
    <AudioPlayerProvider>
      {/* Transparent full-viewport capture layer while resizing so iframes never steal pointer events */}
      {resizingPanel && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-50 cursor-col-resize select-none"
        />
      )}

      <div className="tedcub-frosted-base relative flex h-full w-full max-w-full overflow-clip text-slate-900">
        {/* WeChat-aligned Leftmost Vertical Activity Rail (76px, directly on native Apple frosted baseplate) */}
        <div className="hidden h-full shrink-0 md:flex">
          <ActivityRail
            activeRail={activeRail}
            typingCount={typingRoomIds.length}
            attentionCount={attentionCount}
            schedulerEnabled={uiPlugins.scheduler}
            schedulerActive={
              activeRail !== "token-opt" &&
              activeRail !== "sop-memory" &&
              activeRail !== "mission-control" &&
              isPreviewOpen &&
              isSchedulerOpen
            }
            scheduleIndicator={scheduleIndicator}
            health={health}
            appUpdateState={appUpdateState}
            devReloading={devReloading}
            onSelectRail={handleSelectRailStable}
            onOpenScheduler={handleToggleSchedulerFromRailStable}
            onDevReload={handleDevReloadStable}
            onOpenSettings={handleOpenGeneralSettingsStable}
          />
        </div>

        {/* Mobile Responsive WeChat-Style Navigation Drawer */}
        {mobileSidebarOpen && (
          <Suspense fallback={null}>
            <MobileNavDrawer
              open={mobileSidebarOpen}
              widthPx={mobileDrawerWidth}
              activeRail={activeRail}
              attentionCount={attentionCount}
              typingCount={typingRoomIds.length}
              schedulerEnabled={uiPlugins.scheduler}
              schedulerActive={
                activeRail !== "token-opt" &&
                activeRail !== "sop-memory" &&
                activeRail !== "mission-control" &&
                isPreviewOpen &&
                isSchedulerOpen
              }
              scheduleIndicator={scheduleIndicator}
              hasAppUpdate={hasAppUpdateForBadge}
              health={health}
              onClose={() => setMobileSidebarOpen(false)}
              onSelectRail={(rail) => handleSelectRailStable(rail)}
              onOpenScheduler={() => {
                setMobileSidebarOpen(false);
                handleToggleSchedulerFromRailStable();
              }}
              onOpenSettings={() => {
                setMobileSidebarOpen(false);
                openSettingsWindow("general");
              }}
            >
              {activeRail === "contacts" ? (
                <Suspense fallback={<div className="h-full w-full bg-white" />}>
                  <ContactsSidebar
                    personas={personas}
                    rooms={rooms}
                    selectedContact={selectedContact}
                    width={mobileDrawerWidth}
                    hideRightBorder
                    onSelectContact={handleSelectContactFromMobile}
                    onCreatePersona={handleCreateContactPersona}
                    onRequestBatchCleanContacts={handleRequestBatchCleanContactsStable}
                  />
                </Suspense>
              ) : (
                <Sidebar
                  rooms={rooms}
                  activeRoomId={activeRoomId}
                  typingRoomIds={typingRoomIds}
                  roomStatusMap={roomStatusMap}
                  waitingScheduleByRoom={waitingScheduleByRoom}
                  roomResourceActivityByRoom={roomResourceActivityByRoom}
                  activeTurnStartedAtByRoom={projectedLiveTurnStartedAt}
                  draftMode={draftMode}
                  health={health}
                  hasAppUpdate={hasAppUpdateForBadge}
                  width={mobileDrawerWidth}
                  hideRightBorder
                  showBrandAndSettings={false}
                  onStartDraft={() => handleStartDraft()}
                  onSelectRoom={handleSelectRoom}
                  onSelectMessageHit={(roomId, segmentId, messageId) =>
                    void handleJumpToSearchMessage(roomId, segmentId, messageId)
                  }
                  onTogglePin={handleTogglePin}
                  onRequestDeleteRoom={(r) => setConfirmDeleteRoom(r)}
                  onRequestBatchDeleteRooms={handleRequestBatchDeleteRoomsStable}
                  onRequestBatchCreateGroup={handleRequestBatchCreateGroupStable}
                  onOpenSettings={() => {
                    setMobileSidebarOpen(false);
                    openSettingsWindow("general");
                  }}
                />
              )}
            </MobileNavDrawer>
          </Suspense>
        )}

        {/* Outer Frosted Bezel Frame holding ONE Unified Floating Rounded White Card (Pure-GPU 3-Layer Sliding Blocks) */}
        <main className="tedcub-safe-top flex h-full min-w-0 flex-1 p-0 md:py-2 md:pr-2 md:pl-0">
          <div
            ref={unifiedCardRef}
            className="tedcub-unified-card relative h-full min-w-0 flex-1 overflow-clip"
          >
            {activeRail === "token-opt" && (
              <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-white">
                <Suspense fallback={<div className="flex flex-1 items-center justify-center text-xs text-slate-400">Loading...</div>}>
                  <TokenOptimizationStage
                    health={health}
                    onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
                    onConfigUpdated={async () => {
                      await refreshAll();
                    }}
                    onOpenModelSettings={() => openSettingsWindow("model")}
                    onStartCalibration={handleStartTokenCalibration}
                  />
                </Suspense>
              </div>
            )}
            {activeRail === "sop-memory" && (
              <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-white">
                <Suspense fallback={<div className="flex flex-1 items-center justify-center text-xs text-slate-400">Loading...</div>}>
                  <SopMemoryStage
                    activeTab={sopMemoryTab}
                    onTabChange={setSopMemoryTab}
                    sopTopologyEnabled={uiPlugins["sop-consolidation"] !== false}
                    room={selectedRoom}
                    health={health}
                    hub={hub}
                    trails={trails}
                    onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
                    onRefreshAll={async () => {
                      await refreshAll();
                    }}
                    onForceRollover={handleForceRollover}
                    onOpenHubSettings={() => openSettingsWindow("model")}
                    onStartAiGuide={(prompt, _title, targetPersonaId) => {
                      setShowSettingsWindow(false);
                      if (sending || reviewRunning) {
                        detachForegroundTurnToBackground();
                      }
                      setActiveRail("chats");
                      if (targetPersonaId) {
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
                  />
                </Suspense>
              </div>
            )}
            {activeRail === "mission-control" && (
              <div className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-white">
                <Suspense fallback={<div className="flex flex-1 items-center justify-center text-xs text-slate-400">Loading...</div>}>
                  <MissionControlStage
                    rooms={rooms}
                    onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
                    onJumpToRoom={(roomId) => {
                      setActiveRail("chats");
                      handleSelectRoom(roomId);
                    }}
                    onOpenScheduler={(opts) => {
                      setActiveRail("chats");
                      handleOpenScheduler(opts);
                    }}
                    onRoomsChanged={async () => {
                      await refreshAll();
                    }}
                  />
                </Suspense>
              </div>
            )}
            {/* Layer 1: Left Column (pure GPU translate3d, 0 internal reflow) */}
            <PaneErrorBoundary paneLabel={language === "en" ? "Sidebar" : "左侧边栏"} isEn={language === "en"}>
              <AppLeftColumn
              hasDesktopLeft={hasDesktopLeft}
              leftSlotStyle={leftSlotStyle}
              isVisualLeftOpen={isVisualLeftOpen}
              isLeftIdleHidden={isLeftIdleHidden}
              paneAnimClass={paneAnimClass}
              shouldAnimatePanes={shouldAnimatePanes}
              activeRail={activeRail}
              personas={personas}
              rooms={rooms}
              selectedContact={selectedContact}
              effectiveLeftWidth={effectiveLeftWidth}
              handleSelectContactStable={handleSelectContactStable}
              handleCreateContactPersona={handleCreateContactPersona}
              handleRequestBatchCleanContactsStable={handleRequestBatchCleanContactsStable}
              activeRoomId={activeRoomId}
              typingRoomIds={typingRoomIds}
              roomStatusMap={roomStatusMap}
              waitingScheduleByRoom={waitingScheduleByRoom}
              roomResourceActivityByRoom={roomResourceActivityByRoom}
              projectedLiveTurnStartedAt={projectedLiveTurnStartedAt}
              draftMode={draftMode}
              health={health}
              handleStartDraftStable={handleStartDraftStable}
              handleSelectRoomStable={handleSelectRoomStable}
              handleSelectMessageHitStable={handleSelectMessageHitStable}
              handleTogglePin={handleTogglePin}
              handleRequestDeleteRoomStable={handleRequestDeleteRoomStable}
              handleRequestBatchDeleteRoomsStable={handleRequestBatchDeleteRoomsStable}
              handleRequestBatchCreateGroupStable={handleRequestBatchCreateGroupStable}
              handleOpenGeneralSettingsStable={handleOpenGeneralSettingsStable}
              handleLeftDividerResizeStart={handleLeftDividerResizeStart}
              handleLeftDividerResize={handleLeftDividerResize}
              handleDividerResizeEnd={handleDividerResizeEnd}
              setLeftSidebarWidth={setLeftSidebarWidth}
              clampLeftWidth={clampLeftWidth}
              leftDefaultWidth={LAYOUT_LIMITS.LEFT_DEFAULT}
            />
            </PaneErrorBoundary>

            {/* Layer 2: Center Column（已外迁至 components/AppCenterColumn，P6-H） */}
            <PaneErrorBoundary paneLabel={language === "en" ? "Main Stage" : "主工作区"} isEn={language === "en"}>
              <AppCenterColumn
              acknowledgeRoomUnread={acknowledgeRoomUnread}
              activeInteractivePrompt={activeInteractivePrompt}
              activeRail={activeRail}
              activeRightTabId={activeRightTabId}
              activeSquadLiveFlow={activeSquadLiveFlow}
              appendSystemNotice={appendSystemNotice}
              attachments={attachments}
              backgroundRunningRoomIds={backgroundRunningRoomIds}
              booting={booting}
              canToggleRightPane={canToggleRightPane}
              centerSlotStyle={centerSlotStyle}
              centerSlotWidth={centerSlotWidth}
              composerRef={composerRef}
              consumeUnreadEntrySignal={consumeUnreadEntrySignal}
              draftAuthPreset={draftAuthPreset}
              draftMode={draftMode}
              draftNotices={draftNotices}
              globalPendingApprovals={globalPendingApprovals}
              handleAttachmentsChange={handleAttachmentsChange}
              handleBackToLatestSegment={handleBackToLatestSegment}
              handleCollapseRightPane={handleCollapseRightPane}
              handleContinueAborted={handleContinueAborted}
              handleDismissInteractivePrompt={handleDismissInteractivePrompt}
              handleExecuteSquadPlan={handleExecuteSquadPlan}
              handleInputChange={handleInputChange}
              handleLoadNextSegment={handleLoadNextSegment}
              handleLoadOlderSegment={handleLoadOlderSegment}
              handleOpenArtifact={handleOpenArtifact}
              handleOpenBuiltinGit={handleOpenBuiltinGit}
              handleOpenBuiltinTerminal={handleOpenBuiltinTerminal}
              handleOpenChatInfoForRename={handleOpenChatInfoForRename}
              handleOpenContactRoom={handleOpenContactRoom}
              handleOpenOriginRoom={handleOpenOriginRoom}
              handleOpenPersonaDirectMessage={handleOpenPersonaDirectMessage}
              handleOpenScheduler={handleOpenScheduler}
              handleOpenSquadBoard={handleOpenSquadBoard}
              handleQuickSelectAuthPreset={handleQuickSelectAuthPreset}
              handleQuickSelectModel={handleQuickSelectModel}
              handleRequestRewindToMessage={handleRequestRewindToMessage}
              handleForkAtMessage={(msg, mode) => void handleForkAtMessage(msg, mode)}
              handleCompareAtMessage={handleCompareAtMessage}
              handleRequestStopWithConfirm={handleRequestStopWithConfirm}
              handleResolveApproval={handleResolveApproval}
              handleSavePersonaProfile={handleSavePersonaProfile}
              handleSelectRoom={handleSelectRoom}
              handleSend={handleSend}
              handleStopGeneration={handleStopGeneration}
              handleSubmitInteractivePrompt={handleSubmitInteractivePrompt}
              handleToggleArtifactDrawer={handleToggleArtifactDrawer}
              handleToggleChatInfo={handleToggleChatInfo}
              handleTogglePersonaContacts={handleTogglePersonaContacts}
              handleTogglePreventSleep={handleTogglePreventSleep}
              handleUpdateGoalState={handleUpdateGoalState}
              handleUnfollowPersona={handleUnfollowPersona}
              hasDesktopLeft={hasDesktopLeft}
              hasMoreOlderMessages={hasMoreOlderMessages}
              health={health}
              highlightedMessageId={highlightedMessageId}
              hub={hub}
              inputText={inputText}
              isCenterIdleHidden={isCenterIdleHidden}
              isChatInfoOpen={isChatInfoOpen}
              isPreviewOpen={isPreviewOpen}
              isSquadBoardOpen={isSquadBoardOpen}
              isVisualRightExpanded={isVisualRightExpanded}
              liveReview={liveReview}
              loadingOlderMessages={loadingOlderMessages}
              messages={messages}
              mobileAlertTone={mobileAlertTone}
              nextSegId={nextSegId}
              observeReturnGroup={observeReturnGroup}
              oldestPrevSegId={oldestPrevSegId}
              openSettingsWindow={openSettingsWindow}
              paneAnimClass={paneAnimClass}
              pendingApprovals={pendingApprovals}
              personas={personas}
              refreshAll={refreshAll}
              reviewRunning={reviewRunning}
              rightPaneTabs={rightPaneTabs}
              roomFreshVersions={roomFreshVersions}
              roomResourceActivityByRoom={roomResourceActivityByRoom}
              rooms={rooms}
              selectedContact={selectedContact}
              selectedRoom={selectedRoom}
              sending={sending}
              setConfirmDeleteRoom={setConfirmDeleteRoom}
              setMobileSidebarOpen={setMobileSidebarOpen}
              setProfilePersona={setProfilePersona}
              setSelectedContact={setSelectedContact}
              setShowRoomAuthModal={setShowRoomAuthModal}
              stopping={stopping}
              uiPlugins={uiPlugins}
              unreadEntrySignal={unreadEntrySignal}
              viewingSegmentId={viewingSegmentId}
              viewingSegmentRoomId={viewingSegmentRoomId}
              viewingSegmentTopic={viewingSegmentTopic}
              waitingScheduleByRoom={waitingScheduleByRoom}
              upsertFreshRoom={upsertFreshRoom}
            />
            </PaneErrorBoundary>

            {/* Layer 3: Right Column（已外迁至 components/AppRightColumn，P6-G） */}
            <AppRightColumn
              rightPaneMounted={rightPaneMounted}
              rightSlotStyle={rightSlotStyle}
              isVisualRightOpen={isVisualRightOpen}
              isVisualRightExpanded={isVisualRightExpanded}
              isRightIdleHidden={isRightIdleHidden}
              shouldAnimatePanes={shouldAnimatePanes}
              paneAnimClass={paneAnimClass}
              rightHeaderOffset={rightHeaderOffset}
              isRightExpanded={isRightExpanded}
              rightFullWidth={rightFullWidth}
              isPreviewOpen={isPreviewOpen}
              rightPaneBodyHibernated={rightPaneBodyHibernated}
              clampRightWidth={clampRightWidth}
              setRightDrawerWidth={setRightDrawerWidth}
              handleRightDividerResizeStart={handleRightDividerResizeStart}
              handleRightDividerResize={handleRightDividerResize}
              handleDividerResizeEnd={handleDividerResizeEnd}
              rightPaneTabs={rightPaneTabs}
              setRightPaneTabs={setRightPaneTabs}
              activeRightTabId={activeRightTabId}
              rightPaneRecent={rightPaneRecent}
              rightPaneRevealSeq={rightPaneRevealSeq}
              chatInfoFocusNameSeq={chatInfoFocusNameSeq}
              handleSelectRightTabStable={handleSelectRightTabStable}
              handleCloseRightTab={handleCloseRightTab}
              handleOpenArtifact={handleOpenArtifact}
              handleReplaceArtifactTab={handleReplaceArtifactTab}
              handleCiteMedia={handleCiteMedia}
              handleOpenRightPluginTabStable={handleOpenRightPluginTabStable}
              handleRemoveRightRecent={handleRemoveRightRecent}
              handleToggleRightExpandStable={handleToggleRightExpandStable}
              handleToggleArtifactDrawer={handleToggleArtifactDrawer}
              handleIosSimulatorStatusChange={handleIosSimulatorStatusChange}
              roomArtifactSuggestions={roomArtifactSuggestions}
          roomRoundFiles={roomRoundFiles}
              roomMediaItems={roomMediaItems}
              rightPaneQuickPanels={rightPaneQuickPanels}
              selectedRoom={selectedRoom}
              rooms={rooms}
              personas={personas}
              language={language}
              uiPlugins={uiPlugins}
              roomStatusMap={roomStatusMap}
              typingRoomIds={typingRoomIds}
              projectedLiveTurnStartedAt={projectedLiveTurnStartedAt}
              activeSquadLiveFlow={activeSquadLiveFlow}
              preferredSquadGroupId={preferredSquadGroupId}
              liveSquadFlowsByGroup={liveSquadFlowsByGroup}
              liveRoomTurnStatuses={liveRoomTurnStatuses}
              scheduleRefreshSeq={scheduleRefreshSeq}
              schedulerPreferredMode={schedulerPreferredMode}
              schedulerPreferredModeSeq={schedulerPreferredModeSeq}
              schedulerFocusTaskId={schedulerFocusTaskId}
              schedulerFocusTaskSeq={schedulerFocusTaskSeq}
              setScheduleIndicator={setScheduleIndicator}
              setScheduledTasks={setScheduledTasks}
              activeDraftKey={activeDraftKey}
              draftTextMemoryRef={draftTextMemoryRef}
              composerRef={composerRef}
              setInputText={setInputText}
              setProfilePersona={setProfilePersona}
              setShowSummaryBaton={setShowSummaryBaton}
              setShowRoomAuthModal={setShowRoomAuthModal}
              setShowSearch={setShowSearch}
              setConfirmDeleteRoom={setConfirmDeleteRoom}
              setConfirmDissolveGroup={setConfirmDissolveGroup}
              handleSelectRoom={handleSelectRoom}
              handleOpenScheduler={handleOpenScheduler}
              handleTogglePin={handleTogglePin}
              handleAddPersonaToChat={handleAddPersonaToChat}
              handleBatchAddPersonasToChat={handleBatchAddPersonasToChat}
              handleCreateAndAddPersona={handleCreateAndAddPersona}
              handleRemoveGroupMember={handleRemoveGroupMember}
              handleUpdateGroupMeta={handleUpdateGroupMeta}
              handleOpenPersonaDirectMessage={handleOpenPersonaDirectMessage}
              handleTogglePersonaContacts={handleTogglePersonaContacts}
            />
          </div>
        </main>
      </div>

      <AppOverlays
        profilePersona={profilePersona}
        setProfilePersona={setProfilePersona}
        handleOpenPersonaDirectMessage={handleOpenPersonaDirectMessage}
        handleSavePersonaProfile={handleSavePersonaProfile}
        handleTogglePersonaContacts={handleTogglePersonaContacts}
        showSummaryBaton={showSummaryBaton}
        setShowSummaryBaton={setShowSummaryBaton}
        selectedRoom={selectedRoom}
        handleStartDraft={handleStartDraft}
        showRoomAuthModal={showRoomAuthModal}
        setShowRoomAuthModal={setShowRoomAuthModal}
        rooms={rooms}
        upsertFreshRoom={upsertFreshRoom}
        showSettingsWindow={showSettingsWindow}
        settingsTab={settingsTab}
        settingsSubTabs={settingsSubTabs}
        setSettingsTab={setSettingsTab}
        setSettingsSubTabs={setSettingsSubTabs}
        setShowSettingsWindow={setShowSettingsWindow}
        handleLoadSettingsTabData={handleLoadSettingsTabData}
        refreshSettingsHealth={refreshSettingsHealth}
        health={health}
        hub={hub}
        trails={trails}
        traces={traces}
        uiPlugins={uiPlugins}
        handleToggleUiPlugin={handleToggleUiPlugin}
        handleIosSimulatorStatusChange={handleIosSimulatorStatusChange}
        handleOpenIosSimulator={handleOpenIosSimulator}
        sending={sending}
        reviewRunning={reviewRunning}
        detachForegroundTurnToBackground={detachForegroundTurnToBackground}
        setActiveRail={setActiveRail}
        setSopMemoryTab={setSopMemoryTab}
        setDraftMode={setDraftMode}
        setActiveRoomId={setActiveRoomId}
        setDraftNotices={setDraftNotices}
        setDraftTextForKey={setDraftTextForKey}
        setPendingAiGuidePrompt={setPendingAiGuidePrompt}
        setPendingRoomAutoSend={setPendingRoomAutoSend}
        setHub={setHub}
        applyHealthMutation={applyHealthMutation}
        refreshSopStatus={refreshSopStatus}
        activeRoomId={activeRoomId}
        setRooms={setRooms}
        setPersonas={setPersonas}
        clearUnreadRoomStatus={clearUnreadRoomStatus}
        loadComposerDraftForKey={loadComposerDraftForKey}
        loadRoomMessages={loadRoomMessages}
        roomMessagesCacheRef={roomMessagesCacheRef}
        unreadRoomStatusesRef={unreadRoomStatusesRef}
        setUnreadRoomStatuses={setUnreadRoomStatuses}
        setMessages={setMessages}
        clearComposerDraftForKey={clearComposerDraftForKey}
        refreshAll={refreshAll}
        handleForceRollover={handleForceRollover}
        setTraces={setTraces}
        setTrails={setTrails}
        appUpdateState={appUpdateState}
        setAppUpdateState={setAppUpdateState}
        showSearch={showSearch}
        setShowSearch={setShowSearch}
        handleJumpToSegment={handleJumpToSegment}
      />

      {(confirmPromoteRoom ||
        confirmDeleteRoom ||
        confirmRewind ||
        confirmDissolveGroup ||
        confirmBatchDeleteRooms ||
        confirmBatchCreateGroup ||
        confirmBatchCleanContacts ||
        confirmStopTask) && (
        <Suspense fallback={null}>
          <AppConfirmDialogs
            language={language}
            resolvedTheme={resolvedTheme}
            selectedRoom={selectedRoom}
            applyManagerRank={applyManagerRank}
            confirmPromoteRoom={confirmPromoteRoom}
            setConfirmPromoteRoom={setConfirmPromoteRoom}
            confirmDeleteRoom={confirmDeleteRoom}
            setConfirmDeleteRoom={setConfirmDeleteRoom}
            deleteRoomError={deleteRoomError}
            setDeleteRoomError={setDeleteRoomError}
            deletingRoom={deletingRoom}
            handleConfirmDeleteRoom={handleConfirmDeleteRoom}
            confirmRewind={confirmRewind}
            setConfirmRewind={setConfirmRewind}
            rewinding={rewinding}
            handleRevealRewindFile={handleRevealRewindFile}
            handleConfirmRewind={handleConfirmRewind}
            confirmDissolveGroup={confirmDissolveGroup}
            setConfirmDissolveGroup={setConfirmDissolveGroup}
            dissolvingGroup={dissolvingGroup}
            setDissolvingGroup={setDissolvingGroup}
            handleDissolveGroup={handleDissolveGroup}
            confirmBatchDeleteRooms={confirmBatchDeleteRooms}
            setConfirmBatchDeleteRooms={setConfirmBatchDeleteRooms}
            batchDeletingRooms={batchDeletingRooms}
            handleConfirmBatchDeleteRooms={handleConfirmBatchDeleteRooms}
            confirmBatchCreateGroup={confirmBatchCreateGroup}
            setConfirmBatchCreateGroup={setConfirmBatchCreateGroup}
            batchGroupNameDraft={batchGroupNameDraft}
            setBatchGroupNameDraft={setBatchGroupNameDraft}
            batchCreatingGroup={batchCreatingGroup}
            handleConfirmBatchCreateGroup={handleConfirmBatchCreateGroup}
            confirmBatchCleanContacts={confirmBatchCleanContacts}
            setConfirmBatchCleanContacts={setConfirmBatchCleanContacts}
            batchCleaningContacts={batchCleaningContacts}
            handleConfirmBatchCleanContacts={handleConfirmBatchCleanContacts}
            confirmStopTask={confirmStopTask}
            setConfirmStopTask={setConfirmStopTask}
            handleStopGeneration={handleStopGeneration}
          />
        </Suspense>
      )}

      <Toaster theme={resolvedTheme} position="top-right" richColors closeButton />

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            isZh={uiZh}
            actions={paletteActions}
            shortcuts={shortcutRows}
            initialView={paletteView}
          />
        </Suspense>
      )}

      {expansionModal.open && (
        <Suspense fallback={null}>
          <ExpansionCenterModal
            open={expansionModal.open}
            initialTab={expansionModal.tab}
            activeRoomId={selectedRoom?.id ?? null}
            isEn={!uiZh}
            onClose={() => setExpansionModal((prev) => ({ ...prev, open: false }))}
            onSelectRoom={(rid) => {
              setActiveRoomId(rid);
            }}
          />
        </Suspense>
      )}

      {evolutionInboxOpen && (
        <Suspense fallback={null}>
          <EvolutionInboxModal
            open={evolutionInboxOpen}
            isEn={!uiZh}
            activeRoomId={activeRoomId || undefined}
            onClose={() => setEvolutionInboxOpen(false)}
            onSendToAi={(prompt) => {
              setInputText((prev) => (prev.trim() ? `${prev}\n\n${prompt}` : prompt));
            }}
          />
        </Suspense>
      )}

      {universalSearchOpen && (
        <Suspense fallback={null}>
          <UniversalSearchModal
            open={universalSearchOpen}
            onOpenChange={setUniversalSearchOpen}
            rooms={rooms}
            onSelectRoom={(rid) => setActiveRoomId(rid)}
            onOpenSettingsTab={(tab) => {
              setSettingsTab(tab);
              setShowSettingsWindow(true);
            }}
            onOpenShortcuts={() => setShortcutSheetOpen(true)}
            onOpenWorkspaceSnapshots={() => setWorkspaceSnapshotsOpen(true)}
          />
        </Suspense>
      )}

      {shortcutSheetOpen && (
        <Suspense fallback={null}>
          <ShortcutCheatsheetModal
            open={shortcutSheetOpen}
            onOpenChange={setShortcutSheetOpen}
          />
        </Suspense>
      )}

      {workspaceSnapshotsOpen && (
        <Suspense fallback={null}>
          <WorkspaceSnapshotsModal
            open={workspaceSnapshotsOpen}
            onOpenChange={setWorkspaceSnapshotsOpen}
            currentRoomId={selectedRoom?.id ?? null}
            currentRoomTitle={selectedRoom?.name}
            getCurrentBrowserTabs={() => {
              try {
                const raw = window.localStorage.getItem("tedcub.builtinBrowser.tabs.v1");
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed)
                  ? parsed.map((t: any) => ({
                      url: String(t?.url || ""),
                      title: String(t?.title || ""),
                      pinned: Boolean(t?.pinned),
                      groupId: t?.groupId ?? null,
                      profileId: t?.profileId ?? null,
                    }))
                  : [];
              } catch {
                return [];
              }
            }}
            onRestoreSnapshot={(snap) => {
              if (snap.activeRoomId) setActiveRoomId(snap.activeRoomId);
              window.dispatchEvent(
                new CustomEvent("tedcub:restore-workspace-snapshot", { detail: snap }),
              );
            }}
          />
        </Suspense>
      )}

      <AppDialogHost />

      <CoreHealthAlertBanner
        alert={liveCoreHealthAlert !== undefined ? liveCoreHealthAlert : (health?.runtime?.healthAlert ?? null)}
        recovering={recoveringCore}
        onRestartCore={async () => {
          if (recoveringCore) return;
          setRecoveringCore(true);
          try {
            const res = await api.recoverCore({ reason: "health_banner_click" });
            if (!res.ok && res.busy) {
              const forceRes = await api.recoverCore({ force: true, reason: "health_banner_force" });
              if (!forceRes.ok) {
                await shellBridge.restartCore?.();
              }
            } else if (!res.ok) {
              await shellBridge.restartCore?.();
            }
            setLiveCoreHealthAlert(null);
          } catch {
            try {
              await shellBridge.restartCore?.();
            } catch {
              // ignore
            }
          } finally {
            setTimeout(() => setRecoveringCore(false), 3500);
          }
        }}
        onOpenModelSettings={() => {
          setSettingsTab("model");
          setShowSettingsWindow(true);
        }}
        onDismiss={async () => {
          const cur = liveCoreHealthAlert !== undefined ? liveCoreHealthAlert : (health?.runtime?.healthAlert ?? null);
          setLiveCoreHealthAlert(null);
          try {
            await api.dismissCoreHealthAlert(cur?.id);
          } catch {
            // ignore
          }
        }}
      />

      <ActiveTasksPill
        runningRoomIds={backgroundRunningRoomIds}
        rooms={rooms}
        activeRoomId={activeRoomId}
        isZh={uiZh}
        onSelectRoom={(roomId) => {
          setActiveRail("chats");
          handleSelectRoom(roomId);
        }}
        onOpenMissionControl={() => handleSelectRailStable("mission-control")}
      />

      {usageDashOpen && (
        <Suspense fallback={null}>
          <UsageDashboard open={usageDashOpen} onClose={() => setUsageDashOpen(false)} isZh={uiZh} />
        </Suspense>
      )}

      {abCompareState.open && (
        <Suspense fallback={null}>
          <AbCompareModal
            open={abCompareState.open}
            room={selectedRoom}
            targetMessage={abCompareState.message}
            initialPrompt={abCompareState.initialPrompt}
            health={health}
            onClose={() => setAbCompareState((prev) => ({ ...prev, open: false }))}
            onSelectModelForRoom={handleQuickSelectModel}
            onForkWithModel={(msg, opts) =>
              handleForkAtMessage(msg || messages[messages.length - 1] || null, opts.mode, {
                label: opts.label,
                preferredLlm: opts.preferredLlm,
              })
            }
          />
        </Suspense>
      )}

      <NetworkStatusBanner isEn={language === "en"} onFlushQueue={handleFlushOfflineQueue} />

      <UndoDeleteToast
        payload={undoDeletePayload}
        isEn={language === "en"}
        restoring={undoRestoring}
        onUndo={(roomId) => void handleUndoDeleteRoom(roomId)}
        onDismiss={handleDismissUndoDelete}
      />
    </AudioPlayerProvider>
  );
}
