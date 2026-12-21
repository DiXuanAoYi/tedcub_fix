import { useMemo } from "react";
import { type IosSimulatorPluginStatus, type VirtualRoom } from "../api";
import { type RightPaneQuickPanelItem } from "../components/RightPaneHost";
import { type AppLanguage } from "../i18n";
import { type UiPluginStateMap } from "../plugins";
import { IOS_SIMULATOR_PLUGIN_ID } from "../plugins/ios-simulator";
import { BUILTIN_BROWSER_PLUGIN_ID, BUILTIN_FILETREE_PLUGIN_ID, BUILTIN_GIT_PLUGIN_ID, BUILTIN_MEMORY_PLUGIN_ID, BUILTIN_TERMINAL_PLUGIN_ID, CHAT_INFO_PLUGIN_ID } from "../plugins/right-pane-tabs";
import { SCHEDULER_PLUGIN_ID } from "../plugins/scheduler";
import { type ScheduleIndicatorState } from "../plugins/scheduler/scheduleDisplay";
import { SQUAD_BOARD_PLUGIN_ID, type SquadLiveFlowSnapshot } from "../plugins/squad-board";

export interface UseRightPaneQuickPanelsOptions {
  hasActiveWorkflowForSelectedRoom: boolean;
  iosSimStatus: IosSimulatorPluginStatus | null;
  language: AppLanguage;
  liveSquadFlowsByGroup: Record<string, SquadLiveFlowSnapshot>;
  scheduleIndicator: ScheduleIndicatorState | null;
  selectedRoom: VirtualRoom | null;
  uiPlugins: UiPluginStateMap;
  workflowTargetGroup: VirtualRoom | null;
}

/**
 * 右栏快捷面板清单（rightPaneQuickPanels，useMemo，自 App.tsx 整块外迁，P6-Q8）：
 * 函数体与依赖数组逐字搬移。
 */
export function useRightPaneQuickPanels(options: UseRightPaneQuickPanelsOptions) {
  const { hasActiveWorkflowForSelectedRoom, iosSimStatus, language, liveSquadFlowsByGroup, scheduleIndicator, selectedRoom, uiPlugins, workflowTargetGroup } = options;

  const rightPaneQuickPanels = useMemo<RightPaneQuickPanelItem[]>(() => {
    const items: RightPaneQuickPanelItem[] = [];
    const isEn = language === "en";
    if (selectedRoom) {
      const isGroup = selectedRoom.kind === "group" || selectedRoom.personas.length > 1;
      items.push({
        pluginId: CHAT_INFO_PLUGIN_ID,
        title: isEn ? (isGroup ? "Group Info" : "Chat Details") : isGroup ? "聊天信息" : "聊天详情",
        subtitle: isEn ? "Members & chat settings" : "成员管理与会话设置",
      });
    }
    if (uiPlugins["squad-board"] && selectedRoom && hasActiveWorkflowForSelectedRoom) {
      const targetLive = workflowTargetGroup
        ? liveSquadFlowsByGroup[workflowTargetGroup.id]
        : undefined;
      const targetPhase = targetLive?.phase || workflowTargetGroup?.squadState?.phase;
      items.push({
        pluginId: SQUAD_BOARD_PLUGIN_ID,
        title: isEn ? "Task Map" : "任务脑图",
        subtitle: isEn ? "Main task & member progress" : "主任务与成员分工进度",
        badge:
          targetPhase === "dispatching" || targetPhase === "assembling" || targetPhase === "summarizing"
            ? isEn
              ? "Active"
              : "推进中"
            : targetPhase === "paused"
              ? isEn
                ? "Paused"
                : "已暂停"
              : undefined,
      });
    }
    items.push({
      pluginId: BUILTIN_BROWSER_PLUGIN_ID,
      title: isEn ? "Built-in Browser" : "内置浏览器",
      subtitle: isEn ? "Open links inside right pane" : "右侧栏直接浏览网页 · 防乱弹外窗",
    });
    items.push({
      pluginId: BUILTIN_TERMINAL_PLUGIN_ID,
      title: isEn ? "Terminal" : "交互终端",
      subtitle: isEn ? "Run commands & send logs to AI" : "本机交互终端 · 报错一键发AI",
    });
    items.push({
      pluginId: BUILTIN_FILETREE_PLUGIN_ID,
      title: isEn ? "File Tree" : "文件树",
      subtitle: isEn ? "Workspace files · this turn · changes" : "工作区文件 · 本轮涉及 · 改动标记",
    });
    items.push({
      pluginId: BUILTIN_GIT_PLUGIN_ID,
      title: isEn ? "Git & GitHub" : "Git 面板",
      subtitle: isEn ? "Init repo, switch branch, commit & push" : "初始化仓库 · 切分支 · Diff 提交推送",
    });
    items.push({
      pluginId: BUILTIN_MEMORY_PLUGIN_ID,
      title: isEn ? "Memory & Rules" : "记忆与规则",
      subtitle: isEn ? "trails.log · hot-context · MEMORY.md" : "避坑痕量 · 跨房焦点 · 长期偏好",
    });
    if (uiPlugins.scheduler) {
      const unreadExp = scheduleIndicator?.unreadExpiredCount ?? 0;
      const todayTotal = scheduleIndicator?.todayCount ?? 0;
      items.push({
        pluginId: SCHEDULER_PLUGIN_ID,
        title: isEn ? "Schedules" : "定时提醒与执行",
        subtitle: isEn ? "Notify memos & AI actions" : "定时提醒记事 · 唤醒角色执行",
        badge:
          unreadExp > 0
            ? isEn
              ? `${unreadExp} attention`
              : `${unreadExp} 待处理`
            : todayTotal > 0
              ? isEn
                ? `${todayTotal} today`
                : `今日 ${todayTotal}`
              : undefined,
      });
    }
    if (iosSimStatus?.enabled) {
      items.push({
        pluginId: IOS_SIMULATOR_PLUGIN_ID,
        title: isEn ? "iOS Simulator" : "iOS 模拟器",
        subtitle: isEn ? "On-demand · Auto-off on close" : "按需启停 · 关标签自动关机",
        badge: iosSimStatus.running
          ? isEn
            ? "Live"
            : "运行中"
          : undefined,
      });
    }
    return items;
  }, [
    selectedRoom,
    uiPlugins,
    hasActiveWorkflowForSelectedRoom,
    workflowTargetGroup,
    liveSquadFlowsByGroup,
    language,
    scheduleIndicator,
    iosSimStatus,
  ]);

  return { rightPaneQuickPanels };
}
