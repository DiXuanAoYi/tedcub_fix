import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ScheduledTask, type ScheduledTaskMode, type VirtualRoom } from "../api";
import {
  computeScheduleIndicator,
  computeWaitingScheduleByRoom,
  type ScheduleIndicatorState,
} from "../plugins/scheduler";
import type { RailSectionId } from "../workspace-state";

export interface UseSchedulerDomainOptions {
  lanReady: boolean;
  schedulerEnabled: boolean;
  rooms: VirtualRoom[];
  selectedRoom: VirtualRoom | null;
  openSchedulerTab: (room: VirtualRoom | null) => void;
  activeRail: RailSectionId;
  setActiveRail: (rail: RailSectionId) => void;
  isPreviewOpen: boolean;
  isSchedulerOpen: boolean;
  handleCollapseRightPane: () => void;
}

/**
 * P6-I 状态容器化 · 第三域：调度器（Scheduler）域。
 * 定时任务列表 / 提示指示器 / 刷新序号 / 右栏聚焦参数（mode / taskId + seq），
 * 60s 轮询同步、调度器入口与活动栏开关、按房间聚合的等待调度表。
 * 从 App() 中整块原样搬出，语义与副作用依赖未做任何改动。
 * 注：全局 SSE 的 onSchedulerUpdated / onSchedulerTriggered 仍留在 App 的订阅 effect 内，
 *    通过本 hook 暴露的 setScheduleRefreshSeq / setScheduledTasks 接线（行为不变）。
 */
export function useSchedulerDomain({
  lanReady,
  schedulerEnabled,
  rooms,
  selectedRoom,
  openSchedulerTab,
  activeRail,
  setActiveRail,
  isPreviewOpen,
  isSchedulerOpen,
  handleCollapseRightPane,
}: UseSchedulerDomainOptions) {
  const [scheduleRefreshSeq, setScheduleRefreshSeq] = useState(0);
  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTask[]>([]);
  const [scheduleIndicator, setScheduleIndicator] = useState<ScheduleIndicatorState | null>(null);
  const [schedulerPreferredMode, setSchedulerPreferredMode] = useState<ScheduledTaskMode | null>(
    null,
  );
  const [schedulerPreferredModeSeq, setSchedulerPreferredModeSeq] = useState(0);
  const [schedulerFocusTaskId, setSchedulerFocusTaskId] = useState<string | null>(null);
  const [schedulerFocusTaskSeq, setSchedulerFocusTaskSeq] = useState(0);

  // Keep schedule indicator (today / expired-unread / none) & live room wait states in sync
  useEffect(() => {
    if (!lanReady || !schedulerEnabled) {
      setScheduledTasks([]);
      setScheduleIndicator(null);
      return;
    }
    let cancelled = false;
    const syncSchedules = () => {
      api
        .listSchedules()
        .then((res) => {
          if (!cancelled) {
            setScheduledTasks(res.tasks);
            setScheduleIndicator(computeScheduleIndicator(res.tasks));
          }
        })
        .catch(() => {});
    };
    syncSchedules();
    const timer = window.setInterval(() => {
      if (!document.hidden) syncSchedules();
    }, 60_000);
    const onVisible = () => {
      if (!document.hidden) syncSchedules();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [lanReady, schedulerEnabled, scheduleRefreshSeq]);

  const handleOpenScheduler = useCallback(
    (opts?: { mode?: ScheduledTaskMode; roomId?: string; taskId?: string }) => {
      if (!schedulerEnabled) return;
      if (opts?.mode) {
        setSchedulerPreferredMode(opts.mode);
        setSchedulerPreferredModeSeq((n) => n + 1);
      }
      if (opts?.taskId) {
        setSchedulerFocusTaskId(opts.taskId);
        setSchedulerFocusTaskSeq((n) => n + 1);
      }
      const targetRoom =
        (opts?.roomId ? rooms.find((r) => r.id === opts.roomId) : null) ?? selectedRoom;
      openSchedulerTab(targetRoom);
    },
    [schedulerEnabled, rooms, selectedRoom, openSchedulerTab],
  );

  const handleToggleSchedulerFromRail = useCallback(() => {
    if (!schedulerEnabled) return;
    if (activeRail !== "chats") {
      setActiveRail("chats");
      handleOpenScheduler();
      return;
    }
    if (isPreviewOpen && isSchedulerOpen) {
      handleCollapseRightPane();
      return;
    }
    handleOpenScheduler();
  }, [
    schedulerEnabled,
    activeRail,
    setActiveRail,
    isPreviewOpen,
    isSchedulerOpen,
    handleCollapseRightPane,
    handleOpenScheduler,
  ]);

  const waitingScheduleByRoom = useMemo(
    () => (schedulerEnabled ? computeWaitingScheduleByRoom(scheduledTasks, rooms) : {}),
    [schedulerEnabled, scheduledTasks, rooms],
  );

  return {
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
  };
}
