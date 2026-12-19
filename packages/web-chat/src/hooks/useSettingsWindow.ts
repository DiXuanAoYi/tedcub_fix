import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { api, type TurnTrace } from "../api";
import {
  normalizeSettingsTab,
  type LegacySettingsTabId,
  type SettingsTabId,
} from "../components/SettingsWindow";
import type { SettingsSubTabState } from "../workspace-state";

export interface UseSettingsWindowOptions {
  initialOpen: boolean;
  initialTab: SettingsTabId;
  initialSubTabs: SettingsSubTabState;
  refreshSopStatus: () => Promise<void>;
  setTraces: Dispatch<SetStateAction<TurnTrace[]>>;
}

/**
 * P6-J 状态容器化 · 第四域：设置窗口（Settings Window）域。
 * 开关 / 当前 tab / 子 tab 记忆 / 按 tab 懒加载数据 / 统一入口 openSettingsWindow。
 * 从 App() 中整块原样搬出，语义与副作用依赖未做任何改动。
 */
export function useSettingsWindow({
  initialOpen,
  initialTab,
  initialSubTabs,
  refreshSopStatus,
  setTraces,
}: UseSettingsWindowOptions) {
  const [showSettingsWindow, setShowSettingsWindow] = useState<boolean>(initialOpen);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>(initialTab);
  const [settingsSubTabs, setSettingsSubTabs] = useState<SettingsSubTabState>(initialSubTabs);

  const handleLoadSettingsTabData = useCallback(
    (tab: SettingsTabId) => {
      if (tab === "dashboard") {
        void refreshSopStatus();
        api
          .listTraces()
          .then((r) => setTraces(r.traces))
          .catch(() => {});
      }
    },
    [refreshSopStatus, setTraces],
  );

  const openSettingsWindow = useCallback(
    (requestedTab: LegacySettingsTabId = "general") => {
      const { tab, dashboardSubTab } = normalizeSettingsTab(requestedTab);
      if (dashboardSubTab) {
        setSettingsSubTabs((prev) => ({ ...prev, dashboard: dashboardSubTab }));
      }
      setSettingsTab(tab);
      setShowSettingsWindow(true);
      handleLoadSettingsTabData(tab);
    },
    [handleLoadSettingsTabData],
  );

  return {
    showSettingsWindow,
    setShowSettingsWindow,
    settingsTab,
    setSettingsTab,
    settingsSubTabs,
    setSettingsSubTabs,
    handleLoadSettingsTabData,
    openSettingsWindow,
  };
}
