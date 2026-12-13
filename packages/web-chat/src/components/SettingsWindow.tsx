import React, { useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  Cpu,
  Info,
  Puzzle,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import type {
  HealthInfo,
  IosSimulatorPluginStatus,
  LlmProviderMode,
  Persona,
  SopHubSnapshot,
  TrailEntry,
  TurnTrace,
  VirtualRoom,
} from "../api";
import type { I18nKey } from "../i18n";
import type { UiPluginId, UiPluginStateMap } from "../plugins";
import type { AppUpdateState } from "../shell-bridge";
import type { SettingsSubTabState } from "../workspace-state";
import { useAppPreferences } from "../preferences";
import { AboutSettingsPanel } from "./AboutSettingsPanel";
import { ArchiveManagerDialog } from "./ArchiveManagerDialog";
import { GeneralSettingsPanel } from "./GeneralSettingsPanel";
import { LlmSettingsDialog } from "./LlmSettingsDialog";
import { PermissionsSettingsPanel } from "./PermissionsSettingsPanel";
import { PluginsDialog } from "./PluginsDialog";
import { SopInspectorDrawer } from "./SopInspectorDrawer";

export type SettingsTabId =
  | "general"
  | "permissions"
  | "model"
  | "plugins"
  | "archive"
  | "sop"
  | "trails"
  | "diag"
  | "about";

interface SettingsNavItem {
  id: SettingsTabId;
  labelKey: I18nKey;
  subtitleKey: I18nKey;
  icon: React.ComponentType<{ className?: string }>;
  group: "general" | "system" | "info";
}

const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: "general",
    labelKey: "settings.nav.general.label",
    subtitleKey: "settings.nav.general.subtitle",
    icon: SlidersHorizontal,
    group: "general",
  },
  {
    id: "permissions",
    labelKey: "settings.nav.permissions.label",
    subtitleKey: "settings.nav.permissions.subtitle",
    icon: ShieldCheck,
    group: "general",
  },
  {
    id: "model",
    labelKey: "settings.nav.model.label",
    subtitleKey: "settings.nav.model.subtitle",
    icon: Cpu,
    group: "general",
  },
  {
    id: "archive",
    labelKey: "settings.nav.archive.label",
    subtitleKey: "settings.nav.archive.subtitle",
    icon: Trash2,
    group: "general",
  },
  {
    id: "plugins",
    labelKey: "settings.nav.plugins.label",
    subtitleKey: "settings.nav.plugins.subtitle",
    icon: Puzzle,
    group: "system",
  },
  {
    id: "sop",
    labelKey: "settings.nav.sop.label",
    subtitleKey: "settings.nav.sop.subtitle",
    icon: Sparkles,
    group: "system",
  },
  {
    id: "trails",
    labelKey: "settings.nav.trails.label",
    subtitleKey: "settings.nav.trails.subtitle",
    icon: Waypoints,
    group: "system",
  },
  {
    id: "diag",
    labelKey: "settings.nav.diag.label",
    subtitleKey: "settings.nav.diag.subtitle",
    icon: Activity,
    group: "system",
  },
  {
    id: "about",
    labelKey: "settings.nav.about.label",
    subtitleKey: "settings.nav.about.subtitle",
    icon: Info,
    group: "info",
  },
];

export function SettingsWindow({
  open,
  activeTab,
  subTabs,
  onTabChange,
  onSubTabChange,
  onOpenChange,
  health,
  room,
  hub,
  trails,
  traces,
  pluginStates,
  onTogglePlugin,
  onIosSimulatorStatusChange,
  onOpenIosSimulatorTab,
  onSaveLlmAndContext,
  onAuthPolicyUpdated,
  onRoomUpdated,
  onRestoredFromTrash,
  onAllChatsCleared,
  activeChatCount,
  onRefreshAll,
  onForceRollover,
  onClearTraces,
  onTrailAdded,
  onSynced,
  onLoadTabData,
  appUpdateState,
  onAppUpdateStateChange,
}: {
  open: boolean;
  activeTab: SettingsTabId;
  subTabs?: SettingsSubTabState;
  onTabChange: (tab: SettingsTabId) => void;
  onSubTabChange?: <K extends keyof SettingsSubTabState>(
    key: K,
    value: SettingsSubTabState[K],
  ) => void;
  onOpenChange: (open: boolean) => void;
  health: HealthInfo | null;
  room: VirtualRoom | null;
  hub: SopHubSnapshot | null;
  trails: TrailEntry[];
  traces: TurnTrace[];
  pluginStates: UiPluginStateMap;
  onTogglePlugin: (id: UiPluginId) => void;
  onIosSimulatorStatusChange?: (status: IosSimulatorPluginStatus) => void;
  onOpenIosSimulatorTab?: () => void;
  onSaveLlmAndContext: (payload: {
    mode: LlmProviderMode;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    context?: {
      rolloverSoftTokenLimit: number;
      autoRolloverBaton: boolean;
      rolloverCarryoverTurns: number;
      sopHubDir?: string | null;
      workspaceRootDir?: string | null;
    };
  }) => Promise<void>;
  onAuthPolicyUpdated: () => void;
  onRoomUpdated?: (room: VirtualRoom) => void;
  onRestoredFromTrash: (
    rooms: VirtualRoom[],
    restoredRoom: VirtualRoom,
    personas: Persona[],
  ) => void;
  onAllChatsCleared?: (rooms: VirtualRoom[], personas: Persona[]) => void;
  activeChatCount?: number;
  onRefreshAll: () => Promise<void>;
  onForceRollover: () => Promise<void>;
  onClearTraces: () => Promise<void>;
  onTrailAdded: (trails: TrailEntry[]) => void;
  onSynced: (msg: string, ok: boolean) => void;
  onLoadTabData?: (tab: SettingsTabId) => void;
  appUpdateState?: AppUpdateState | null;
  onAppUpdateStateChange?: (next: AppUpdateState | null) => void;
}) {
  const { t, language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [internalSopSubTab, setInternalSopSubTab] = React.useState<"hub" | "sop">(
    subTabs?.sop ?? "hub",
  );
  const sopSubTab = subTabs?.sop ?? internalSopSubTab;
  const setSopSubTab = (next: "hub" | "sop") => {
    setInternalSopSubTab(next);
    onSubTabChange?.("sop", next);
  };

  useEffect(() => {
    if (!open) return;
    onLoadTabData?.(activeTab);
  }, [open, activeTab, onLoadTabData]);

  const activeMeta =
    SETTINGS_NAV_ITEMS.find((item) => item.id === activeTab) || SETTINGS_NAV_ITEMS[0];

  const generalItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "general");
  const systemItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "system");
  const infoItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "info");

  const hasAppUpdate =
    appUpdateState?.status === "available" ||
    appUpdateState?.status === "downloading" ||
    appUpdateState?.status === "verifying" ||
    appUpdateState?.status === "installing";

  const renderBadge = (id: SettingsTabId) => {
    if (id === "sop" && hub?.connected) {
      return (
        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
          {hub.nodes.length}
        </span>
      );
    }
    if (id === "about" && hasAppUpdate) {
      return (
        <span
          title={
            appUpdateState?.release?.version
              ? isZh
                ? `发现新版本 v${appUpdateState.release.version}`
                : `Update available: v${appUpdateState.release.version}`
              : undefined
          }
          className="h-2 w-2 shrink-0 rounded-full bg-rose-500"
        />
      );
    }
    return null;
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-40 bg-slate-900/28" />
        <Dialog.Content
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="tedcub-dialog-content tedcub-safe-top tedcub-safe-bottom fixed left-1/2 top-1/2 z-50 flex h-[100dvh] w-screen max-w-none -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-none border-0 border-slate-200/90 bg-white shadow-2xl outline-none md:h-[82vh] md:max-h-[720px] md:w-[94vw] md:max-w-[920px] md:rounded-2xl md:border"
        >
          {/* Left Navigation Sidebar (padding lives inside overflow scroll viewport so borders/shadows never clip) */}
          <nav className="hidden w-[216px] shrink-0 flex-col border-r border-slate-200/80 bg-[#f5f7fa] py-3 md:flex">
            <div className="mb-3 px-5 pt-0.5">
              <Dialog.Title className="text-[14px] font-semibold tracking-tight text-slate-900">
                {t("settings.title")}
              </Dialog.Title>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-0.5">
              <div className="min-h-[calc(100%+1px)] space-y-4">
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  {t("settings.group.general")}
                </div>
                {generalItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onTabChange(item.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-[12.5px] transition outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 ${
                        active
                          ? "border-slate-200/90 bg-white font-medium text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                          : "border-transparent text-slate-600 hover:bg-slate-200/55 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-slate-900" : "text-slate-400"
                          }`}
                        />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </span>
                      {renderBadge(item.id)}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  {t("settings.group.system")}
                </div>
                {systemItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onTabChange(item.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-[12.5px] transition outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 ${
                        active
                          ? "border-slate-200/90 bg-white font-medium text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                          : "border-transparent text-slate-600 hover:bg-slate-200/55 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-slate-900" : "text-slate-400"
                          }`}
                        />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </span>
                      {renderBadge(item.id)}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-0.5 border-t border-slate-200/70 pt-3">
                {infoItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onTabChange(item.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-[12.5px] transition outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50 ${
                        active
                          ? "border-slate-200/90 bg-white font-medium text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                          : "border-transparent text-slate-600 hover:bg-slate-200/55 hover:text-slate-900"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-slate-900" : "text-slate-400"
                          }`}
                        />
                        <span className="truncate">{t(item.labelKey)}</span>
                      </span>
                      {renderBadge(item.id)}
                    </button>
                  );
                })}
              </div>
              </div>
            </div>
          </nav>

          {/* Right Content Stage */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
            {/* Minimalist Single-Row Panel Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3 md:px-6 md:py-3.5">
              <h2 className="min-w-0 truncate text-[15px] font-semibold text-slate-900">
                {t(activeMeta.labelKey)}
              </h2>
              <Dialog.Close asChild>
                <button
                  type="button"
                  title={t("settings.closeTitle")}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>

            {/* Mobile Horizontal Tab Strip (replaces desktop left sidebar on < 768px) */}
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200/70 bg-[#f5f7fa] px-3 py-2 md:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {SETTINGS_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] transition ${
                      active
                        ? "border-slate-300 bg-white font-semibold text-slate-900 shadow-2xs"
                        : "border-transparent text-slate-600 hover:bg-slate-200/60"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-slate-900" : "text-slate-400"}`} />
                    <span>{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Setting View */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {activeTab === "general" && <GeneralSettingsPanel />}

              {activeTab === "permissions" && (
                <PermissionsSettingsPanel
                  health={health}
                  onPolicyUpdated={onAuthPolicyUpdated}
                  onRoomUpdated={onRoomUpdated}
                  onOpenDiagnostics={() => onTabChange("diag")}
                />
              )}

              {activeTab === "model" && (
                <LlmSettingsDialog
                  open={open}
                  onOpenChange={onOpenChange}
                  health={health}
                  onSave={onSaveLlmAndContext}
                  onRefreshHealth={onRefreshAll}
                  embedded
                />
              )}

              {activeTab === "plugins" && (
                <PluginsDialog
                  open={open}
                  onOpenChange={onOpenChange}
                  pluginStates={pluginStates}
                  onTogglePlugin={onTogglePlugin}
                  onIosSimulatorStatusChange={onIosSimulatorStatusChange}
                  onOpenIosSimulatorTab={onOpenIosSimulatorTab}
                  activeTab={subTabs?.plugins}
                  onTabChange={(next) => onSubTabChange?.("plugins", next)}
                  embedded
                />
              )}

              {activeTab === "archive" && (
                <ArchiveManagerDialog
                  open={open}
                  onOpenChange={onOpenChange}
                  onRestoredFromTrash={onRestoredFromTrash}
                  onAllChatsCleared={onAllChatsCleared}
                  activeChatCount={activeChatCount}
                  embedded
                />
              )}

              {(activeTab === "sop" || activeTab === "trails" || activeTab === "diag") && (
                <>
                  {activeTab === "sop" && (
                    <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-100 bg-slate-50/60 px-6 py-2">
                      <button
                        type="button"
                        onClick={() => setSopSubTab("hub")}
                        className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition ${
                          sopSubTab === "hub"
                            ? "bg-slate-900 text-white"
                            : "text-slate-600 hover:bg-slate-200/70"
                        }`}
                      >
                        {isZh ? "SOP 中枢与内核" : "SOP Hub & Core"} ({hub?.nodes.length ?? 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSopSubTab("sop")}
                        className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition ${
                          sopSubTab === "sop"
                            ? "bg-slate-900 text-white"
                            : "text-slate-600 hover:bg-slate-200/70"
                        }`}
                      >
                        {isZh ? "当前对话状态与切段" : "Session State & Rollover"}
                      </button>
                    </div>
                  )}
                  <SopInspectorDrawer
                    open={open}
                    tab={activeTab === "sop" ? sopSubTab : activeTab}
                    onTabChange={(next) => {
                      if (next === "trails") onTabChange("trails");
                      else if (next === "diag") onTabChange("diag");
                      else {
                        setSopSubTab(next);
                        onTabChange("sop");
                      }
                    }}
                    onClose={() => onOpenChange(false)}
                    room={room}
                    health={health}
                    hub={hub}
                    trails={trails}
                    traces={traces}
                    onRefreshAll={onRefreshAll}
                    onForceRollover={onForceRollover}
                    onClearTraces={onClearTraces}
                    onTrailAdded={onTrailAdded}
                    onSynced={onSynced}
                    embedded
                  />
                </>
              )}

              {activeTab === "about" && (
                <AboutSettingsPanel
                  health={health}
                  updateState={appUpdateState}
                  onUpdateStateChange={onAppUpdateStateChange}
                />
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
