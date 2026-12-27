import React, { Suspense, lazy } from "react";
import type { ContactsSidebar as ContactsSidebarType } from "./ContactsSidebar";
import { Sidebar } from "./Sidebar";
import { ResizableDivider } from "./ResizableDivider";

const ContactsSidebar = lazy(() =>
  import("./ContactsSidebar").then((m) => ({ default: m.ContactsSidebar })),
);

type SidebarProps = React.ComponentProps<typeof Sidebar>;
type ContactsProps = React.ComponentProps<typeof ContactsSidebarType>;
type DividerProps = React.ComponentProps<typeof ResizableDivider>;

export interface AppLeftColumnProps {
  hasDesktopLeft: boolean;
  leftSlotStyle: React.CSSProperties;
  isVisualLeftOpen: boolean;
  isLeftIdleHidden: boolean;
  paneAnimClass: string;
  shouldAnimatePanes: boolean;
  activeRail: string;
  personas: ContactsProps["personas"];
  rooms: SidebarProps["rooms"];
  selectedContact: ContactsProps["selectedContact"];
  effectiveLeftWidth: number;
  handleSelectContactStable: ContactsProps["onSelectContact"];
  handleCreateContactPersona: ContactsProps["onCreatePersona"];
  handleRequestBatchCleanContactsStable: ContactsProps["onRequestBatchCleanContacts"];
  activeRoomId: SidebarProps["activeRoomId"];
  typingRoomIds: SidebarProps["typingRoomIds"];
  roomStatusMap: SidebarProps["roomStatusMap"];
  waitingScheduleByRoom: SidebarProps["waitingScheduleByRoom"];
  roomResourceActivityByRoom: SidebarProps["roomResourceActivityByRoom"];
  projectedLiveTurnStartedAt: SidebarProps["activeTurnStartedAtByRoom"];
  draftMode: SidebarProps["draftMode"];
  health: SidebarProps["health"];
  handleStartDraftStable: SidebarProps["onStartDraft"];
  handleSelectRoomStable: SidebarProps["onSelectRoom"];
  handleSelectMessageHitStable: SidebarProps["onSelectMessageHit"];
  handleTogglePin: SidebarProps["onTogglePin"];
  handleRequestDeleteRoomStable: SidebarProps["onRequestDeleteRoom"];
  handleRequestBatchDeleteRoomsStable: SidebarProps["onRequestBatchDeleteRooms"];
  handleRequestBatchCreateGroupStable: SidebarProps["onRequestBatchCreateGroup"];
  handleOpenGeneralSettingsStable: SidebarProps["onOpenSettings"];
  handleLeftDividerResizeStart: DividerProps["onResizeStart"];
  handleLeftDividerResize: DividerProps["onResize"];
  handleDividerResizeEnd: DividerProps["onResizeEnd"];
  setLeftSidebarWidth: (width: number) => void;
  clampLeftWidth: (candidate: number, cardWidth?: number) => number;
  leftDefaultWidth: number;
}

export const AppLeftColumn = React.memo(function AppLeftColumn({
  hasDesktopLeft,
  leftSlotStyle,
  isVisualLeftOpen,
  isLeftIdleHidden,
  paneAnimClass,
  shouldAnimatePanes,
  activeRail,
  personas,
  rooms,
  selectedContact,
  effectiveLeftWidth,
  handleSelectContactStable,
  handleCreateContactPersona,
  handleRequestBatchCleanContactsStable,
  activeRoomId,
  typingRoomIds,
  roomStatusMap,
  waitingScheduleByRoom,
  roomResourceActivityByRoom,
  projectedLiveTurnStartedAt,
  draftMode,
  health,
  handleStartDraftStable,
  handleSelectRoomStable,
  handleSelectMessageHitStable,
  handleTogglePin,
  handleRequestDeleteRoomStable,
  handleRequestBatchDeleteRoomsStable,
  handleRequestBatchCreateGroupStable,
  handleOpenGeneralSettingsStable,
  handleLeftDividerResizeStart,
  handleLeftDividerResize,
  handleDividerResizeEnd,
  setLeftSidebarWidth,
  clampLeftWidth,
  leftDefaultWidth,
}: AppLeftColumnProps) {
  return (
    <>
      {hasDesktopLeft && (
      <div
        style={leftSlotStyle}
        aria-hidden={!isVisualLeftOpen}
        className={`tedcub-pane-layer tedcub-pane-layer--isolated hidden md:block ${paneAnimClass} ${
          isLeftIdleHidden
            ? "tedcub-pane-layer--idle-hidden"
            : !isVisualLeftOpen
              ? "tedcub-pane-layer--offscreen"
              : ""
        }`}
      >
        <div className="h-full w-full overflow-hidden">
          {activeRail === "contacts" && (
            <div className="h-full">
              <Suspense fallback={<div className="h-full w-full bg-white" />}>
                <ContactsSidebar
                  personas={personas}
                  rooms={rooms}
                  selectedContact={selectedContact}
                  width={effectiveLeftWidth}
                  hideRightBorder
                  onSelectContact={handleSelectContactStable}
                  onCreatePersona={handleCreateContactPersona}
                  onRequestBatchCleanContacts={handleRequestBatchCleanContactsStable}
                />
              </Suspense>
            </div>
          )}
          <div className={activeRail === "chats" ? "h-full" : "hidden"}>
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
              width={effectiveLeftWidth}
              hideRightBorder
              onStartDraft={handleStartDraftStable}
              onSelectRoom={handleSelectRoomStable}
              onSelectMessageHit={handleSelectMessageHitStable}
              onTogglePin={handleTogglePin}
              onRequestDeleteRoom={handleRequestDeleteRoomStable}
              onRequestBatchDeleteRooms={handleRequestBatchDeleteRoomsStable}
              onRequestBatchCreateGroup={handleRequestBatchCreateGroupStable}
              onOpenSettings={handleOpenGeneralSettingsStable}
            />
          </div>
        </div>
        <ResizableDivider
          direction="left"
          edge="right"
          hidden={!isVisualLeftOpen && !shouldAnimatePanes}
          onResizeStart={handleLeftDividerResizeStart}
          onResize={handleLeftDividerResize}
          onResizeEnd={handleDividerResizeEnd}
          onDoubleClick={() => setLeftSidebarWidth(clampLeftWidth(leftDefaultWidth))}
          ariaLabel="拖动调整左侧栏宽度，双击恢复默认"
        />
      </div>
      )}
    </>
  );
});
