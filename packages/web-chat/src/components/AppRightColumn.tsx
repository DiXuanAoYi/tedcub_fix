import React, { Suspense, lazy } from "react";
import type {
  ChatAttachment,
  IosSimulatorPluginStatus,
  Persona,
  ScheduledTask,
  ScheduledTaskMode,
  VirtualRoom,
} from "../api";
import type { UiPluginStateMap } from "../plugins";
import { extractRoomMediaSequence } from "../plugins/artifact-extractor";
import { IOS_SIMULATOR_PLUGIN_ID, IOS_SIMULATOR_TAB_ID } from "../plugins/ios-simulator";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_TAB_ID,
  BUILTIN_FILETREE_PLUGIN_ID,
  BUILTIN_GIT_PLUGIN_ID,
  BUILTIN_MEMORY_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
  CHAT_INFO_PLUGIN_ID,
  CHAT_INFO_TAB_ID,
  createBrowserTab,
  type RightPaneRecentItem,
  type RightPaneTab,
} from "../plugins/right-pane-tabs";
import { SCHEDULER_PLUGIN_ID, type ScheduleIndicatorState } from "../plugins/scheduler";
import { SQUAD_BOARD_PLUGIN_ID, type SquadLiveFlowSnapshot } from "../plugins/squad-board";
import { LAYOUT_LIMITS } from "../utils/app-shell-storage";
import { writeDraftText } from "../utils/composer-drafts";
import { buildRoomActivityStatusMap, type LiveRoomTurnStatus } from "../utils/room-status";
import type { FileTreeRoundFile } from "./FileTreePanel";
import { PaneErrorBoundary } from "./PaneErrorBoundary";
import { ResizableDivider } from "./ResizableDivider";
import {
  RightPaneHost,
  type RightPaneQuickPanelItem,
  type SuggestedArtifactItem,
} from "./RightPaneHost";

const BrowserPaneTab = lazy(() =>
  import("./BrowserPaneTab").then((m) => ({ default: m.BrowserPaneTab })),
);
const ChatInfoSheet = lazy(() =>
  import("./ChatInfoSheet").then((m) => ({ default: m.ChatInfoSheet })),
);
const FileTreePanel = lazy(() =>
  import("./FileTreePanel").then((m) => ({ default: m.FileTreePanel })),
);
const GitPaneTab = lazy(() =>
  import("./GitPaneTab").then((m) => ({ default: m.GitPaneTab })),
);
const MemoryRulesPaneTab = lazy(() =>
  import("./MemoryRulesPaneTab").then((m) => ({ default: m.MemoryRulesPaneTab })),
);
const TerminalPaneTab = lazy(() =>
  import("./TerminalPaneTab").then((m) => ({ default: m.TerminalPaneTab })),
);
const SquadBoardTab = lazy(() =>
  import("../plugins/squad-board").then((m) => ({ default: m.SquadBoardTab })),
);
const SchedulerTab = lazy(() =>
  import("../plugins/scheduler").then((m) => ({ default: m.SchedulerTab })),
);
const IosSimulatorTab = lazy(() =>
  import("../plugins/ios-simulator").then((m) => ({ default: m.IosSimulatorTab })),
);

/**
 * P6-G 第三阶段第三步（展示层外迁 · Layer 3 右栏）：
 * App() 返回树里 <main> 内 Layer 3 右栏 JSX（ResizableDivider + RightPaneHost + 各插件 Tab 渲染分支）
 * 整块逐字搬出，行为零改动；所需状态/回调/ref 全部经 props 显式注入。
 */
export interface AppRightColumnProps {
  rightPaneMounted: boolean;
  rightSlotStyle: React.CSSProperties;
  isVisualRightOpen: boolean;
  isVisualRightExpanded: boolean;
  isRightIdleHidden: boolean;
  shouldAnimatePanes: boolean;
  paneAnimClass: string;
  rightHeaderOffset: number | string;
  isRightExpanded: boolean;
  rightFullWidth: boolean;
  isPreviewOpen: boolean;
  rightPaneBodyHibernated: boolean;
  clampRightWidth: (width: number) => number;
  setRightDrawerWidth: (width: number) => void;
  handleRightDividerResizeStart: () => void;
  handleRightDividerResize: (delta: number) => void;
  handleDividerResizeEnd: () => void;
  rightPaneTabs: RightPaneTab[];
  setRightPaneTabs: React.Dispatch<React.SetStateAction<RightPaneTab[]>>;
  activeRightTabId: string | null;
  rightPaneRecent: RightPaneRecentItem[];
  rightPaneRevealSeq: number;
  chatInfoFocusNameSeq: number;
  handleSelectRightTabStable: (tabId: string) => void;
  handleCloseRightTab: (tabId: string) => void;
  handleOpenArtifact: (filePath: string, label?: string) => void;
  handleReplaceArtifactTab: (tabId: string, filePath: string, label?: string) => void;
  handleCiteMedia?: (opts: { text: string; attachment?: ChatAttachment }) => void;
  handleOpenRightPluginTabStable: (pluginId: string) => void;
  handleRemoveRightRecent: (id: string) => void;
  handleToggleRightExpandStable: () => void;
  handleToggleArtifactDrawer: () => void;
  handleIosSimulatorStatusChange: (next: IosSimulatorPluginStatus) => void;
  roomArtifactSuggestions: SuggestedArtifactItem[];
  roomRoundFiles: FileTreeRoundFile[];
  roomMediaItems: ReturnType<typeof extractRoomMediaSequence>;
  rightPaneQuickPanels: RightPaneQuickPanelItem[];
  selectedRoom: VirtualRoom | null;
  rooms: VirtualRoom[];
  personas: Persona[];
  language: "en" | "zh-CN";
  uiPlugins: UiPluginStateMap;
  roomStatusMap: ReturnType<typeof buildRoomActivityStatusMap>;
  typingRoomIds: string[];
  projectedLiveTurnStartedAt: Record<string, number>;
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  preferredSquadGroupId: string | null;
  liveSquadFlowsByGroup: Record<string, SquadLiveFlowSnapshot>;
  liveRoomTurnStatuses: Record<string, LiveRoomTurnStatus>;
  scheduleRefreshSeq: number;
  schedulerPreferredMode: ScheduledTaskMode | null;
  schedulerPreferredModeSeq: number;
  schedulerFocusTaskId: string | null;
  schedulerFocusTaskSeq: number;
  setScheduleIndicator: React.Dispatch<React.SetStateAction<ScheduleIndicatorState | null>>;
  setScheduledTasks: React.Dispatch<React.SetStateAction<ScheduledTask[]>>;
  activeDraftKey: string;
  draftTextMemoryRef: React.RefObject<Record<string, string>>;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  setInputText: React.Dispatch<React.SetStateAction<string>>;
  setProfilePersona: React.Dispatch<React.SetStateAction<Persona | null>>;
  setShowSummaryBaton: React.Dispatch<React.SetStateAction<boolean>>;
  setShowRoomAuthModal: React.Dispatch<React.SetStateAction<boolean>>;
  setShowSearch: React.Dispatch<React.SetStateAction<boolean>>;
  setConfirmDeleteRoom: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  setConfirmDissolveGroup: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  handleSelectRoom: (roomId: string) => void;
  handleOpenScheduler: (opts?: { mode?: ScheduledTaskMode; roomId?: string; taskId?: string }) => void;
  handleTogglePin: (room: VirtualRoom) => Promise<void>;
  handleAddPersonaToChat: (targetRoom: VirtualRoom, personaId: string) => Promise<void>;
  handleBatchAddPersonasToChat: (targetRoom: VirtualRoom, personaIds: string[]) => Promise<void>;
  handleCreateAndAddPersona: (targetRoom: VirtualRoom, payload: { name: string; bio: string; avatar: string }) => Promise<void>;
  handleRemoveGroupMember: (roomId: string, personaId: string) => Promise<void>;
  handleUpdateGroupMeta: (roomId: string, payload: { name?: string; sharedBrief?: string }) => Promise<void>;
  handleOpenPersonaDirectMessage: (persona: Persona, options?: { observeOnly?: boolean; groupRoomId?: string }) => Promise<void>;
  handleTogglePersonaContacts: (persona: Persona, nextInContacts: boolean) => Promise<void>;
}

export const AppRightColumn = React.memo(function AppRightColumn({
  rightPaneMounted,
  rightSlotStyle,
  isVisualRightOpen,
  isVisualRightExpanded,
  isRightIdleHidden,
  shouldAnimatePanes,
  paneAnimClass,
  rightHeaderOffset,
  isRightExpanded,
  rightFullWidth,
  isPreviewOpen,
  rightPaneBodyHibernated,
  clampRightWidth,
  setRightDrawerWidth,
  handleRightDividerResizeStart,
  handleRightDividerResize,
  handleDividerResizeEnd,
  rightPaneTabs,
  setRightPaneTabs,
  activeRightTabId,
  rightPaneRecent,
  rightPaneRevealSeq,
  chatInfoFocusNameSeq,
  handleSelectRightTabStable,
  handleCloseRightTab,
  handleOpenArtifact,
  handleReplaceArtifactTab,
  handleCiteMedia,
  handleOpenRightPluginTabStable,
  handleRemoveRightRecent,
  handleToggleRightExpandStable,
  handleToggleArtifactDrawer,
  handleIosSimulatorStatusChange,
  roomArtifactSuggestions,
  roomRoundFiles,
  roomMediaItems,
  rightPaneQuickPanels,
  selectedRoom,
  rooms,
  personas,
  language,
  uiPlugins,
  roomStatusMap,
  typingRoomIds,
  projectedLiveTurnStartedAt,
  activeSquadLiveFlow,
  preferredSquadGroupId,
  liveSquadFlowsByGroup,
  liveRoomTurnStatuses,
  scheduleRefreshSeq,
  schedulerPreferredMode,
  schedulerPreferredModeSeq,
  schedulerFocusTaskId,
  schedulerFocusTaskSeq,
  setScheduleIndicator,
  setScheduledTasks,
  activeDraftKey,
  draftTextMemoryRef,
  composerRef,
  setInputText,
  setProfilePersona,
  setShowSummaryBaton,
  setShowRoomAuthModal,
  setShowSearch,
  setConfirmDeleteRoom,
  setConfirmDissolveGroup,
  handleSelectRoom,
  handleOpenScheduler,
  handleTogglePin,
  handleAddPersonaToChat,
  handleBatchAddPersonasToChat,
  handleCreateAndAddPersona,
  handleRemoveGroupMember,
  handleUpdateGroupMeta,
  handleOpenPersonaDirectMessage,
  handleTogglePersonaContacts,
}: AppRightColumnProps) {
  return (
    <>
  {/* Layer 3: Right Column (pure GPU translate3d + inverse-transform fullscreen expansion) */}
  {rightPaneMounted && (
    <div
      style={rightSlotStyle}
      aria-hidden={!isVisualRightOpen}
      className={`tedcub-pane-layer tedcub-pane-layer--isolated ${paneAnimClass} ${
        isRightIdleHidden
          ? "tedcub-pane-layer--idle-hidden"
          : !isVisualRightOpen
            ? "tedcub-pane-layer--offscreen"
            : ""
      }`}
    >
      <ResizableDivider
        direction="right"
        edge="left"
        hidden={(!isVisualRightOpen && !shouldAnimatePanes) || isVisualRightExpanded}
        onResizeStart={handleRightDividerResizeStart}
        onResize={handleRightDividerResize}
        onResizeEnd={handleDividerResizeEnd}
        onDoubleClick={() => setRightDrawerWidth(clampRightWidth(LAYOUT_LIMITS.RIGHT_DEFAULT))}
        ariaLabel="拖动调整右侧栏目宽度，双击恢复默认"
      />
      <div className="h-full w-full overflow-hidden">
        <RightPaneHost
          tabs={rightPaneTabs}
          activeTabId={activeRightTabId}
          recentItems={rightPaneRecent}
          roomSuggestions={roomArtifactSuggestions}
          roomMediaItems={roomMediaItems}
          quickPanels={rightPaneQuickPanels}
          expanded={isRightExpanded}
          hibernateHeavyContent={rightPaneBodyHibernated && !isPreviewOpen}
          revealSeq={rightPaneRevealSeq}
          headerRightOffset={rightHeaderOffset}
          headerRightAnimate={shouldAnimatePanes && rightFullWidth}
          onSelectTab={handleSelectRightTabStable}
          onCloseTab={handleCloseRightTab}
          onOpenArtifact={handleOpenArtifact}
          onReplaceArtifactTab={handleReplaceArtifactTab}
          onCiteMedia={handleCiteMedia}
          onOpenPluginTab={handleOpenRightPluginTabStable}
          renderPluginTab={(tab) => {
            const wrap = (node: React.ReactNode) => (
              <PaneErrorBoundary
                paneLabel={tab.title || tab.pluginId}
                resetKey={tab.id}
                isEn={language === "en"}
              >
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      {language === "en" ? "Loading panel..." : "正在加载面板…"}
                    </div>
                  }
                >
                  {node}
                </Suspense>
              </PaneErrorBoundary>
            );
            if (tab.pluginId === BUILTIN_BROWSER_PLUGIN_ID) {
              return wrap(
                <BrowserPaneTab
                  initialUrl={tab.targetPath}
                  openRequestKey={`${tab.openedAt || 0}:${tab.targetPath || ""}`}
                  isEn={language === "en"}
                  occluded={!isVisualRightOpen || isRightIdleHidden}
                  paneAnimating={shouldAnimatePanes}
                  anchorMode={isRightExpanded ? "expanded" : "docked-right"}
                  onCiteToPartner={handleCiteMedia}
                  onUrlChange={(nextUrl, nextTitle) => {
                    setRightPaneTabs((prev) =>
                      prev.map((t) =>
                        t.id === BUILTIN_BROWSER_TAB_ID
                          ? {
                              ...t,
                              subtitle: nextTitle ? `${nextTitle} · ${nextUrl}` : nextUrl,
                            }
                          : t,
                      ),
                    );
                  }}
                />,
              );
            }
            if (tab.pluginId === BUILTIN_TERMINAL_PLUGIN_ID) {
              return wrap(
                <TerminalPaneTab
                  cwd={tab.targetPath}
                  isEn={language === "en"}
                />,
              );
            }
            if (tab.pluginId === BUILTIN_FILETREE_PLUGIN_ID) {
              return wrap(
                <FileTreePanel
                  roomId={selectedRoom?.id}
                  rootDir={tab.targetPath}
                  roundFiles={roomRoundFiles}
                  isEn={language === "en"}
                  onOpenArtifact={handleOpenArtifact}
                />,
              );
            }
            if (tab.pluginId === BUILTIN_GIT_PLUGIN_ID) {
              return wrap(
                <GitPaneTab
                  dir={tab.targetPath}
                  roomId={selectedRoom?.id}
                  isEn={language === "en"}
                  onOpenArtifact={handleOpenArtifact}
                />,
              );
            }
            if (tab.pluginId === BUILTIN_MEMORY_PLUGIN_ID) {
              return wrap(
                <MemoryRulesPaneTab
                  roomId={selectedRoom?.id}
                  isEn={language === "en"}
                />,
              );
            }
            if (tab.pluginId === CHAT_INFO_PLUGIN_ID) {
              return wrap(
                <ChatInfoSheet
                  room={selectedRoom}
                  allPersonas={personas}
                  allRooms={rooms}
                  roomStatusMap={roomStatusMap}
                  typingRoomIds={typingRoomIds}
                  activeTurnStartedAtByRoom={projectedLiveTurnStartedAt}
                  focusNameRequestSeq={chatInfoFocusNameSeq}
                  onClose={() => handleCloseRightTab(CHAT_INFO_TAB_ID)}
                  onOpenPersonaProfile={(p) => setProfilePersona(p)}
                  onAddPersonaToChat={handleAddPersonaToChat}
                  onBatchAddPersonasToChat={handleBatchAddPersonasToChat}
                  onCreateAndAddPersona={handleCreateAndAddPersona}
                  onRemoveGroupMember={handleRemoveGroupMember}
                  onUpdateGroupMeta={handleUpdateGroupMeta}
                  onTogglePin={handleTogglePin}
                  onTogglePersonaContacts={handleTogglePersonaContacts}
                  onRequestDeleteRoom={(r) => setConfirmDeleteRoom(r)}
                  onDissolveGroup={(g) => setConfirmDissolveGroup(g)}
                  onOpenSearch={() => setShowSearch(true)}
                  onOpenSummaryBaton={() => setShowSummaryBaton(true)}
                  onOpenScheduler={uiPlugins.scheduler ? handleOpenScheduler : undefined}
                  onOpenRoomAuth={() => setShowRoomAuthModal(true)}
                  onTriggerGroupReview={() => {
                    setInputText((prev) => {
                      const next = prev.startsWith("@所有人")
                        ? prev
                        : `@所有人 ${prev}`;
                      writeDraftText(
                        activeDraftKey,
                        next,
                        draftTextMemoryRef.current,
                      );
                      return next;
                    });
                    requestAnimationFrame(() => composerRef.current?.focus());
                  }}
                />,
              );
            }
            if (tab.pluginId === SQUAD_BOARD_PLUGIN_ID && uiPlugins["squad-board"]) {
              return wrap(
                <SquadBoardTab
                  activeRoom={selectedRoom}
                  allRooms={rooms}
                  liveRoomTurnStatuses={liveRoomTurnStatuses}
                  liveSquadFlow={
                    activeSquadLiveFlow ||
                    (preferredSquadGroupId
                      ? liveSquadFlowsByGroup[preferredSquadGroupId] || null
                      : null)
                  }
                  preferredGroupRoomId={preferredSquadGroupId}
                  onJumpToDirectPersona={(p, opts) =>
                    void handleOpenPersonaDirectMessage(p, opts)
                  }
                  onOpenGroupRoom={(groupId) => handleSelectRoom(groupId)}
                />,
              );
            }
            if (tab.pluginId === SCHEDULER_PLUGIN_ID && uiPlugins.scheduler) {
              return wrap(
                <SchedulerTab
                  activeRoom={selectedRoom}
                  allRooms={rooms}
                  refreshSignal={scheduleRefreshSeq}
                  preferredMode={schedulerPreferredMode}
                  preferredModeSeq={schedulerPreferredModeSeq}
                  focusTaskId={schedulerFocusTaskId}
                  focusTaskSeq={schedulerFocusTaskSeq}
                  onJumpToRoom={(roomId) => handleSelectRoom(roomId)}
                  onIndicatorChanged={setScheduleIndicator}
                  onTasksChanged={setScheduledTasks}
                />,
              );
            }
            if (tab.pluginId === IOS_SIMULATOR_PLUGIN_ID) {
              return wrap(
                <IosSimulatorTab
                  isVisible={
                    isPreviewOpen &&
                    activeRightTabId === IOS_SIMULATOR_TAB_ID &&
                    !rightPaneBodyHibernated
                  }
                  onStatusChange={handleIosSimulatorStatusChange}
                />,
              );
            }
            return null;
          }}
          onRemoveRecent={handleRemoveRightRecent}
          onToggleExpand={handleToggleRightExpandStable}
          onToggleRightPane={handleToggleArtifactDrawer}
        />
      </div>
    </div>
  )}
    </>
  );
});
