import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import { Activity, Brain, GitBranch, Menu, RefreshCw } from "lucide-react";
import type { HealthInfo, SopHubSnapshot, TrailEntry, VirtualRoom } from "../api";
import { useAppPreferences } from "../preferences";
import { handleFramelessTopbarMouseDown } from "../shell-bridge";
import { MemoryRulesView } from "./MemoryRulesView";
import { SopNeuralLoopView } from "./SopNeuralLoopView";
import { SopTopologyTab } from "./SopTopologyTab";

export type SopMemoryStageTab = "loop" | "memory" | "topology";

interface SopMemoryStageProps {
  activeTab: SopMemoryStageTab;
  onTabChange: (tab: SopMemoryStageTab) => void;
  sopTopologyEnabled: boolean;
  room: VirtualRoom | null;
  health: HealthInfo | null;
  hub: SopHubSnapshot | null;
  trails: TrailEntry[];
  onToggleMobileSidebar?: () => void;
  onRefreshAll: () => Promise<void>;
  onForceRollover: () => Promise<void>;
  onOpenHubSettings?: () => void;
  onStartAiGuide?: (prompt: string, title?: string, targetPersonaId?: string | null) => void;
}

export const SopMemoryStage = React.memo(function SopMemoryStage({
  activeTab,
  onTabChange,
  sopTopologyEnabled,
  room,
  health,
  hub,
  trails,
  onToggleMobileSidebar,
  onRefreshAll,
  onForceRollover,
  onOpenHubSettings,
  onStartAiGuide,
}: SopMemoryStageProps) {
  const { language } = useAppPreferences();
  const isZh = language !== "en";

  const [refreshing, setRefreshing] = useState(false);
  const [childRefreshSignal, setChildRefreshSignal] = useState(0);

  const effectiveTab: SopMemoryStageTab =
    !sopTopologyEnabled && activeTab === "topology" ? "loop" : activeTab;

  useEffect(() => {
    if (!sopTopologyEnabled && activeTab === "topology") {
      onTabChange("loop");
    }
  }, [sopTopologyEnabled, activeTab, onTabChange]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshAll();
      setChildRefreshSignal((n) => n + 1);
      toast.success(
        isZh ? "已刷新 SOP 中枢神经系统状态" : "Refreshed SOP Central Nervous System",
      );
    } catch {
      toast.error(isZh ? "刷新失败，请检查本地服务连接" : "Failed to refresh");
    } finally {
      setRefreshing(false);
    }
  };

  const memoryCount = (hub?.nodes.length ?? 0) + trails.length;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-white">
      {/* Unified Frameless Topbar (mirrors TokenOptimizationStage) */}
      <header
        onMouseDown={handleFramelessTopbarMouseDown}
        className="flex h-13 shrink-0 select-none items-center justify-between gap-2 border-b border-slate-200/70 px-5 max-md:px-3"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {onToggleMobileSidebar && (
            <button
              type="button"
              onClick={onToggleMobileSidebar}
              aria-label={isZh ? "打开导航" : "Open navigation"}
              className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 max-md:inline-flex"
            >
              <Menu className="h-[18px] w-[18px]" />
            </button>
          )}

          <div className="inline-flex min-w-0 items-center gap-2">
            <Brain className="h-4 w-4 shrink-0 text-teal-600" />
            <h1 className="truncate text-[14px] font-semibold text-slate-900 max-sm:hidden">
              {isZh ? "SOP 中枢神经系统" : "SOP Central Nervous System"}
            </h1>
          </div>

          {/* Quiet Hub Connection Pill (Desktop) */}
          <button
            type="button"
            onClick={onOpenHubSettings}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-slate-200/90 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 transition hover:border-slate-300 hover:text-slate-900 max-md:hidden"
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                hub?.connected ? "bg-emerald-500" : "bg-slate-400"
              }`}
            />
            <span className="max-w-[180px] truncate font-medium">
              {hub?.connected
                ? hub.hubName
                : isZh
                  ? "未挂载 SOP 中枢"
                  : "No SOP Hub"}
            </span>
            {hub?.connected && (
              <>
                <span className="text-slate-400">·</span>
                <span className="tabular-nums text-slate-500">
                  {hub.nodes.length} SOP
                </span>
              </>
            )}
          </button>
        </div>

        {/* Top Switcher (SOP Graph [Live/Demo] / Memory & Rules) + Refresh */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="tablist"
            aria-label={isZh ? "SOP 中枢神经系统视图切换" : "SOP Central Nervous System views"}
            className="inline-flex items-center rounded-lg border border-slate-200/90 bg-slate-50 p-0.5 text-[11.5px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "topology" || effectiveTab === "loop"}
              onClick={() => onTabChange(sopTopologyEnabled ? "topology" : "loop")}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition max-md:px-2 ${
                effectiveTab === "topology" || effectiveTab === "loop"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0 max-sm:hidden" />
              <span>{isZh ? "神经拓扑" : "Neural Topology"}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "memory"}
              onClick={() => onTabChange("memory")}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 font-medium transition max-md:px-2 ${
                effectiveTab === "memory"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Brain className="h-3.5 w-3.5 shrink-0 max-sm:hidden" />
              <span>
                {isZh ? "记忆与规则" : "Memory & Rules"}
                <span className="ml-1 text-[10.5px] tabular-nums opacity-65 max-sm:hidden">
                  ({memoryCount})
                </span>
              </span>
            </button>
          </div>

          {(effectiveTab === "topology" || effectiveTab === "loop") && sopTopologyEnabled && (
            <div className="inline-flex items-center rounded-lg border border-slate-200/90 bg-slate-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => onTabChange("topology")}
                className={`rounded-md px-2 py-0.5 font-medium transition ${
                  effectiveTab === "topology"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {isZh ? "实时运行态" : "Live Graph"}
              </button>
              <button
                type="button"
                onClick={() => onTabChange("loop")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                  effectiveTab === "loop"
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Activity className="h-3 w-3" />
                {isZh ? "原理演示态" : "Neural Demo"}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            title={isZh ? "刷新" : "Refresh"}
            aria-label={isZh ? "刷新" : "Refresh"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Fullscreen Single-Scroll Canvas */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 text-xs max-md:px-4 max-md:py-4">
        <div className="mx-auto w-full max-w-6xl">
          {effectiveTab === "loop" && (
            <SopNeuralLoopView
              active={effectiveTab === "loop"}
              isZh={isZh}
              sopTopologyEnabled={sopTopologyEnabled}
              refreshSignal={childRefreshSignal}
              room={room}
              health={health}
              hub={hub}
              trails={trails}
              onJumpTab={(next) => onTabChange(next)}
              onOpenHubSettings={onOpenHubSettings}
            />
          )}

          {effectiveTab === "memory" && (
            <MemoryRulesView
              room={room}
              health={health}
              hub={hub}
              trails={trails}
              isZh={isZh}
              variant="fullscreen"
              onForceRollover={onForceRollover}
              onRefreshAll={onRefreshAll}
              onNotice={(msg) => toast.info(msg)}
            />
          )}

          {effectiveTab === "topology" && sopTopologyEnabled && (
            <SopTopologyTab
              active={effectiveTab === "topology"}
              isZh={isZh}
              variant="fullscreen"
              refreshSignal={childRefreshSignal}
              onStartAiGuide={onStartAiGuide}
              onNotify={(msg, ok) => {
                if (ok) toast.success(msg);
                else toast.info(msg);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
});
