import React, { Suspense, lazy, useEffect } from "react";
import type {
  ApprovalDecision,
  ChatAttachment,
  ChatMessage,
  ExecutionStep,
  HealthInfo,
  InteractivePromptPayload,
  LlmProviderMode,
  PendingApprovalRequest,
  PermissionProfilePreset,
  Persona,
  RoomGoalStatus,
  ScheduledTaskMode,
  SopHubSnapshot,
  VirtualRoom,
} from "../api";
import type { LiveReviewState } from "./GroupReviewStage";
import type { LegacySettingsTabId } from "./SettingsWindow";
import type { LiveTaskPlanState } from "./TaskPlanTray";
import type { UiPluginStateMap } from "../plugins";
import type { RightPaneTab } from "../plugins/right-pane-tabs";
import type { RoomResourceActivity, RoomWaitingScheduleSummary } from "../plugins/scheduler/scheduleDisplay";
import type {
  SquadDelegateSpec,
  SquadLiveFlowSnapshot,
  SquadPlanSpec,
  SquadRemoveSpec,
} from "../plugins/squad-board";
import type { RailSectionId, SelectedContactRef } from "../workspace-state";
import type { UnreadEntrySignal } from "../utils/scroll-anchor";

const ChatStage = lazy(() =>
  import("./ChatStage").then((m) => ({ default: m.ChatStage })),
);
const ContactDetailStage = lazy(() =>
  import("./ContactDetailStage").then((m) => ({ default: m.ContactDetailStage })),
);
const DraftStage = lazy(() =>
  import("./DraftStage").then((m) => ({ default: m.DraftStage })),
);

/**
 * P6-H 第四阶段（展示层外迁 · Layer 2 居中列）：
 * App() 返回树里 <main> 内 Layer 2 居中列 JSX（ContactDetailStage + DraftStage / ChatStage）
 * 整块逐字搬出，行为零改动；所需状态/回调/ref 全部经 props 显式注入。
 */
export interface AppCenterColumnProps {
  acknowledgeRoomUnread: (roomId: string) => void;
  activeInteractivePrompt: InteractivePromptPayload | null;
  activeRail: RailSectionId;
  activeRightTabId: string | null;
  activeSquadLiveFlow: SquadLiveFlowSnapshot | null;
  appendSystemNotice: (content: string, roomId?: string, dedupKey?: string) => void;
  attachments: ChatAttachment[];
  backgroundRunningRoomIds: string[];
  booting: boolean;
  canToggleRightPane: boolean;
  centerSlotStyle: React.CSSProperties;
  centerSlotWidth: number;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  consumeUnreadEntrySignal: (roomId: string) => void;
  draftAuthPreset: PermissionProfilePreset | null;
  draftMode: boolean;
  draftNotices: string[];
  globalPendingApprovals: PendingApprovalRequest[];
  handleAttachmentsChange: (nextOrUpdater: ChatAttachment[] | ((prev: ChatAttachment[]) => ChatAttachment[]), targetKey?: string) => void;
  handleBackToLatestSegment: () => Promise<void>;
  handleCollapseRightPane: () => void;
  handleContinueAborted: (msg: ChatMessage) => Promise<void>;
  handleDismissInteractivePrompt: () => void;
  handleExecuteSquadPlan: (plan: SquadPlanSpec, selectedDelegates: SquadDelegateSpec[], recordKey: string, selectedRemovals?: SquadRemoveSpec[], overrideSourceRoom?: VirtualRoom) => Promise<void>;
  handleInputChange: (val: string) => void;
  handleLoadNextSegment: () => Promise<void>;
  handleLoadOlderSegment: () => Promise<void>;
  handleOpenArtifact: (filePath: string, label?: string) => void;
  handleOpenBuiltinGit: (dir?: string) => void;
  handleOpenBuiltinTerminal: (cwd?: string) => void;
  handleOpenChatInfoForRename: () => void;
  handleOpenContactRoom: (room: VirtualRoom) => Promise<void>;
  handleOpenOriginRoom: (sourceRoomId: string, leadPersonaId?: string) => void;
  handleOpenPersonaDirectMessage: (persona: Persona, options?: { observeOnly?: boolean; groupRoomId?: string; }) => Promise<void>;
  handleOpenScheduler: (opts?: { mode?: ScheduledTaskMode; roomId?: string; taskId?: string; }) => void;
  handleOpenSquadBoard: (targetGroupId?: string) => void;
  handleQuickSelectAuthPreset: (preset: PermissionProfilePreset) => Promise<void>;
  handleQuickSelectModel: (
    modelId: string,
    mode?: LlmProviderMode,
    reasoningEffort?: import("../api").ReasoningEffort,
    fastMode?: boolean,
  ) => Promise<void>;
  handleRequestRewindToMessage: (msg: ChatMessage, mode: "after" | "before") => void;
  handleForkAtMessage?: (msg: ChatMessage, mode: "after" | "before") => void;
  handleCompareAtMessage?: (msg: ChatMessage) => void;
  handleRequestStopWithConfirm: () => void;
  handleResolveApproval: (requestId: string, decision: ApprovalDecision) => Promise<void>;
  handleSavePersonaProfile: (personaId: string, payload: { name: string; avatar: string; bio: string; role?: string; }) => Promise<void>;
  handleSelectRoom: (roomId: string) => void;
  handleSend: (overrideText?: string, overrideAttachments?: ChatAttachment[], overrideRoom?: VirtualRoom, options?: { forceNewDraft?: boolean; }) => Promise<void>;
  handleStopGeneration: () => void;
  handleSubmitInteractivePrompt: (formattedReply: string, detail?: { promptId: string; selectedOptionIds: string[]; customText?: string; }) => Promise<void>;
  handleToggleArtifactDrawer: () => void;
  handleToggleChatInfo: () => void;
  handleTogglePersonaContacts: (persona: Persona, nextInContacts: boolean) => Promise<void>;
  handleTogglePreventSleep: (roomId: string, nextValue: boolean) => Promise<void>;
  handleUpdateGoalState?: (
    roomId: string,
    patch: {
      autoContinue?: boolean;
      maxHops?: number;
      status?: RoomGoalStatus;
      pauseReason?: string;
      reset?: boolean;
    },
  ) => Promise<void>;
  handleUnfollowPersona: (persona: Persona) => Promise<void>;
  hasDesktopLeft: boolean;
  hasMoreOlderMessages: boolean;
  health: HealthInfo | null;
  highlightedMessageId: string | null;
  hub: SopHubSnapshot | null;
  inputText: string;
  isCenterIdleHidden: boolean;
  isChatInfoOpen: boolean;
  isPreviewOpen: boolean;
  isSquadBoardOpen: boolean;
  isVisualRightExpanded: boolean;
  liveReview: LiveReviewState | null;
  loadingOlderMessages: boolean;
  messages: ChatMessage[];
  mobileAlertTone: "attention" | "typing" | null;
  nextSegId: string | null;
  observeReturnGroup: { id: string; name: string; } | null;
  oldestPrevSegId: string | null;
  openSettingsWindow: (requestedTab?: LegacySettingsTabId) => void;
  paneAnimClass: "tedcub-pane-layer--animating" | "";
  pendingApprovals: PendingApprovalRequest[];
  personas: Persona[];
  refreshAll: () => Promise<{ rooms: VirtualRoom[]; personas: Persona[]; }>;
  reviewRunning: boolean;
  rightPaneTabs: RightPaneTab[];
  roomFreshVersions: Record<string, number>;
  roomResourceActivityByRoom: Record<string, RoomResourceActivity>;
  rooms: VirtualRoom[];
  selectedContact: SelectedContactRef | null;
  selectedRoom: VirtualRoom | null;
  sending: boolean;
  setConfirmDeleteRoom: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setProfilePersona: React.Dispatch<React.SetStateAction<Persona | null>>;
  setSelectedContact: React.Dispatch<React.SetStateAction<SelectedContactRef | null>>;
  setShowRoomAuthModal: React.Dispatch<React.SetStateAction<boolean>>;
  stopping: boolean;
  uiPlugins: UiPluginStateMap;
  unreadEntrySignal: UnreadEntrySignal | null;
  viewingSegmentId: string | null;
  viewingSegmentRoomId: string | null;
  viewingSegmentTopic: string | undefined;
  waitingScheduleByRoom: Record<string, RoomWaitingScheduleSummary>;
  upsertFreshRoom: (incoming: VirtualRoom) => void;
}

export const AppCenterColumn = React.memo(function AppCenterColumn({
  acknowledgeRoomUnread,
  activeInteractivePrompt,
  activeRail,
  activeRightTabId,
  activeSquadLiveFlow,
  appendSystemNotice,
  attachments,
  backgroundRunningRoomIds,
  booting,
  canToggleRightPane,
  centerSlotStyle,
  centerSlotWidth,
  composerRef,
  consumeUnreadEntrySignal,
  draftAuthPreset,
  draftMode,
  draftNotices,
  globalPendingApprovals,
  handleAttachmentsChange,
  handleBackToLatestSegment,
  handleCollapseRightPane,
  handleContinueAborted,
  handleDismissInteractivePrompt,
  handleExecuteSquadPlan,
  handleInputChange,
  handleLoadNextSegment,
  handleLoadOlderSegment,
  handleOpenArtifact,
  handleOpenBuiltinGit,
  handleOpenBuiltinTerminal,
  handleOpenChatInfoForRename,
  handleOpenContactRoom,
  handleOpenOriginRoom,
  handleOpenPersonaDirectMessage,
  handleOpenScheduler,
  handleOpenSquadBoard,
  handleQuickSelectAuthPreset,
  handleQuickSelectModel,
  handleRequestRewindToMessage,
  handleForkAtMessage,
  handleCompareAtMessage,
  handleRequestStopWithConfirm,
  handleResolveApproval,
  handleSavePersonaProfile,
  handleSelectRoom,
  handleSend,
  handleStopGeneration,
  handleSubmitInteractivePrompt,
  handleToggleArtifactDrawer,
  handleToggleChatInfo,
  handleTogglePersonaContacts,
  handleTogglePreventSleep,
  handleUpdateGoalState,
  handleUnfollowPersona,
  hasDesktopLeft,
  hasMoreOlderMessages,
  health,
  highlightedMessageId,
  hub,
  inputText,
  isCenterIdleHidden,
  isChatInfoOpen,
  isPreviewOpen,
  isSquadBoardOpen,
  isVisualRightExpanded,
  liveReview,
  loadingOlderMessages,
  messages,
  mobileAlertTone,
  nextSegId,
  observeReturnGroup,
  oldestPrevSegId,
  openSettingsWindow,
  paneAnimClass,
  pendingApprovals,
  personas,
  refreshAll,
  reviewRunning,
  rightPaneTabs,
  roomFreshVersions,
  roomResourceActivityByRoom,
  rooms,
  selectedContact,
  selectedRoom,
  sending,
  setConfirmDeleteRoom,
  setMobileSidebarOpen,
  setProfilePersona,
  setSelectedContact,
  setShowRoomAuthModal,
  stopping,
  uiPlugins,
  unreadEntrySignal,
  viewingSegmentId,
  viewingSegmentRoomId,
  viewingSegmentTopic,
  waitingScheduleByRoom,
  upsertFreshRoom,
}: AppCenterColumnProps) {
  useEffect(() => {
    if (activeRail === "chats") {
      void import("./ChatStage");
    }
  }, [activeRail]);

  return (
    <>
      <div
        style={centerSlotStyle}
        aria-hidden={isVisualRightExpanded}
        className={`tedcub-pane-layer tedcub-pane-layer--center flex min-w-0 flex-col overflow-clip bg-white ${paneAnimClass} ${
          isCenterIdleHidden
            ? "tedcub-pane-layer--idle-hidden"
            : isVisualRightExpanded
              ? "tedcub-pane-layer--offscreen"
              : ""
        }`}
      >
        {activeRail === "contacts" && (
          <Suspense fallback={<div className="flex h-full flex-1 bg-white" />}>
            <ContactDetailStage
              selectedContact={selectedContact}
              personas={personas}
              rooms={rooms}
              onSelectContact={(ref) => setSelectedContact(ref)}
              onMessagePersona={handleOpenPersonaDirectMessage}
              onOpenRoom={handleOpenContactRoom}
              onUnfollowPersona={handleUnfollowPersona}
              onTogglePersonaContacts={handleTogglePersonaContacts}
              onDeleteGroupRoom={(r) => setConfirmDeleteRoom(r)}
              onSavePersonaProfile={handleSavePersonaProfile}
              leftSidebarCollapsed={hasDesktopLeft && isPreviewOpen}
              onExpandLeftSidebar={handleCollapseRightPane}
              onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
              rightPaneOpen={isPreviewOpen}
              onToggleRightPane={canToggleRightPane ? handleToggleArtifactDrawer : undefined}
            />
          </Suspense>
        )}
        <div
          className={
            activeRail === "chats"
              ? "flex h-full min-w-0 flex-1 flex-col overflow-hidden"
              : "hidden"
          }
        >
          {!draftMode && !selectedRoom && booting ? (
            <div className="flex h-full flex-1 items-center justify-center bg-white" />
          ) : (
            <Suspense fallback={<div className="flex h-full flex-1 items-center justify-center bg-white" />}>
              {draftMode || !selectedRoom ? (
                <DraftStage
              inputText={inputText}
              attachments={attachments}
              sending={sending}
              stopping={stopping}
              hub={hub}
              health={health}
              rooms={rooms}
              runningRoomIds={backgroundRunningRoomIds}
              enableMentions={uiPlugins["persona-mention"]}
              leftSidebarCollapsed={hasDesktopLeft && isPreviewOpen}
              onExpandLeftSidebar={handleCollapseRightPane}
              rightPaneOpen={isPreviewOpen}
              onToggleRightPane={handleToggleArtifactDrawer}
              onOpenArtifact={handleOpenArtifact}
              onInputChange={handleInputChange}
              onAttachmentsChange={handleAttachmentsChange}
              onSend={(override) => void handleSend(override)}
              onStop={handleStopGeneration}
              onRequestStopByEsc={handleRequestStopWithConfirm}
              onSelectModel={handleQuickSelectModel}
              onOpenModelSettings={() => openSettingsWindow("model")}
              draftAuthPreset={draftAuthPreset}
              onSelectAuthPreset={handleQuickSelectAuthPreset}
              onOpenAuthSettings={() => openSettingsWindow("permissions")}
              onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
              mobileAlertTone={mobileAlertTone}
              notices={draftNotices}
              onNotice={(msg) => appendSystemNotice(msg)}
              onRefreshHealth={async () => {
                await refreshAll();
              }}
            />
          ) : (
            <ChatStage
              room={selectedRoom}
              runningRoomIds={backgroundRunningRoomIds}
              layoutWidthPx={centerSlotWidth}
              isVisible={activeRail === "chats"}
              messages={viewingSegmentRoomId === selectedRoom.id ? messages : []}
              messagesReady={viewingSegmentRoomId === selectedRoom.id}
              oldestPrevSegId={
                viewingSegmentRoomId === selectedRoom.id ? oldestPrevSegId : null
              }
              hasMoreOlder={
                viewingSegmentRoomId === selectedRoom.id ? hasMoreOlderMessages : false
              }
              loadingOlder={loadingOlderMessages}
              nextSegId={viewingSegmentRoomId === selectedRoom.id ? nextSegId : null}
              viewingSegmentId={
                viewingSegmentRoomId === selectedRoom.id ? viewingSegmentId : null
              }
              viewingSegmentTopic={
                viewingSegmentRoomId === selectedRoom.id ? viewingSegmentTopic : undefined
              }
              hub={hub}
              health={health}
              inputText={inputText}
              attachments={attachments}
              sending={sending || Boolean(activeSquadLiveFlow)}
              stopping={stopping}
              streamingText={activeSquadLiveFlow ? activeSquadLiveFlow.liveText : undefined}
              streamingSteps={activeSquadLiveFlow ? activeSquadLiveFlow.steps : undefined}
              taskPlan={
                activeSquadLiveFlow
                  ? activeSquadLiveFlow.plan && activeSquadLiveFlow.plan.length > 0
                    ? {
                        roomId: selectedRoom.id,
                        steps: activeSquadLiveFlow.plan,
                        phase: "running" as const,
                      }
                    : null
                  : undefined
              }
              interactivePrompt={activeInteractivePrompt}
              onSubmitInteractivePrompt={handleSubmitInteractivePrompt}
              onDismissInteractivePrompt={handleDismissInteractivePrompt}
              pendingApprovals={(() => {
                const merged: PendingApprovalRequest[] = [];
                const seen = new Set<string>();
                const pushUnique = (list?: PendingApprovalRequest[]) => {
                  if (!list) return;
                  for (const item of list) {
                    if (!seen.has(item.requestId)) {
                      seen.add(item.requestId);
                      merged.push(item);
                    }
                  }
                };
                pushUnique(pendingApprovals);
                pushUnique(
                  globalPendingApprovals.filter(
                    (item) => !item.roomId || item.roomId === selectedRoom.id,
                  ),
                );
                pushUnique(activeSquadLiveFlow?.pendingApprovals);
                return merged;
              })()}
              streamingPersona={
                activeSquadLiveFlow ? activeSquadLiveFlow.speaker : undefined
              }
              streamingBadgeText={activeSquadLiveFlow ? activeSquadLiveFlow.badgeText : null}
              streamingStartedAt={
                activeSquadLiveFlow ? activeSquadLiveFlow.startedAt : undefined
              }
              allPersonas={personas}
              allRooms={rooms}
              reviewRunning={reviewRunning}
              liveReview={liveReview}
              composerRef={composerRef}
              artifactDrawerOpen={isPreviewOpen}
              onToggleArtifactDrawer={handleToggleArtifactDrawer}
              enableMentions={uiPlugins["persona-mention"]}
              enableSquadPlugin={uiPlugins["squad-board"]}
              squadBoardOpen={isSquadBoardOpen}
              onOpenSquadBoard={uiPlugins["squad-board"] ? handleOpenSquadBoard : undefined}
              onExecuteSquadPlan={uiPlugins["squad-board"] ? handleExecuteSquadPlan : undefined}
              onOpenArtifact={handleOpenArtifact}
              activeArtifactPath={
                isPreviewOpen
                  ? rightPaneTabs.find((t) => t.id === activeRightTabId)?.targetPath ?? null
                  : null
              }
              onOpenGitPanel={handleOpenBuiltinGit}
              onOpenTerminalPanel={handleOpenBuiltinTerminal}
              onSelectModel={handleQuickSelectModel}
              onOpenModelSettings={() => openSettingsWindow("model")}
              onSelectAuthPreset={handleQuickSelectAuthPreset}
              onOpenAuthSettings={() => setShowRoomAuthModal(true)}
              onTogglePreventSleep={handleTogglePreventSleep}
              onUpdateGoalState={handleUpdateGoalState}
              waitingSchedule={waitingScheduleByRoom[selectedRoom.id] ?? null}
              roomResourceActivity={roomResourceActivityByRoom[selectedRoom.id] ?? null}
              onOpenScheduler={uiPlugins.scheduler ? handleOpenScheduler : undefined}
              onInputChange={handleInputChange}
              onAttachmentsChange={handleAttachmentsChange}
              onSend={() => void handleSend()}
              onStop={handleStopGeneration}
              onRequestStopByEsc={handleRequestStopWithConfirm}
              onResolveApproval={handleResolveApproval}
              onRewindToMessage={handleRequestRewindToMessage}
              onForkAtMessage={handleForkAtMessage}
              onCompareAtMessage={handleCompareAtMessage}
              onOpenForkOrigin={(sourceRoomId) => handleSelectRoom(sourceRoomId)}
              onContinueAborted={(msg) => void handleContinueAborted(msg)}
              onLoadOlderSegment={handleLoadOlderSegment}
              onLoadNextSegment={handleLoadNextSegment}
              onBackToLatestSegment={handleBackToLatestSegment}
              chatInfoOpen={isChatInfoOpen}
              onOpenInfoSheet={handleToggleChatInfo}
              onOpenRenameSheet={handleOpenChatInfoForRename}
              onOpenPersonaProfile={(p) => setProfilePersona(p)}
              highlightedMessageId={highlightedMessageId}
              onOpenOriginRoom={handleOpenOriginRoom}
              returnToGroup={observeReturnGroup}
              onReturnToGroup={(groupId) => handleSelectRoom(groupId)}
              onToggleMobileSidebar={() => setMobileSidebarOpen(true)}
              mobileAlertTone={mobileAlertTone}
              leftSidebarCollapsed={hasDesktopLeft && isPreviewOpen}
              onExpandLeftSidebar={handleCollapseRightPane}
              onAcknowledgeUnread={acknowledgeRoomUnread}
              unreadEntrySignal={unreadEntrySignal}
              messagesFreshVersion={roomFreshVersions[selectedRoom.id] ?? 0}
              onConsumeUnreadEntry={consumeUnreadEntrySignal}
              onNotice={(msg) => appendSystemNotice(msg, selectedRoom.id)}
              onRoomUpdated={upsertFreshRoom}
            />
              )}
            </Suspense>
          )}
        </div>
      </div>
    </>
  );
});
