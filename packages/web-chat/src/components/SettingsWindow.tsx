import React, { Suspense, lazy, useEffect } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Activity,
  Cpu,
  Globe,
  Info,
  Puzzle,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import type {
  HealthInfo,
  IosSimulatorPluginStatus,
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
import type {
  ContextSaveResult,
  LlmHealthMutationPatch,
  LlmSettingsSavePayload,
} from "./llm-settings-form";
import type { DashboardSubTab } from "./SystemDashboardPanel";

const AboutSettingsPanel = lazy(() =>
  import("./AboutSettingsPanel").then((m) => ({ default: m.AboutSettingsPanel })),
);
const ArchiveManagerDialog = lazy(() =>
  import("./ArchiveManagerDialog").then((m) => ({ default: m.ArchiveManagerDialog })),
);
const BrowserSettingsSection = lazy(() =>
  import("./BrowserSettingsSection").then((m) => ({ default: m.BrowserSettingsSection })),
);
const GeneralSettingsPanel = lazy(() =>
  import("./GeneralSettingsPanel").then((m) => ({ default: m.GeneralSettingsPanel })),
);
const LanSettingsSection = lazy(() =>
  import("./LanSettingsSection").then((m) => ({ default: m.LanSettingsSection })),
);
const LlmSettingsDialog = lazy(() =>
  import("./LlmSettingsDialog").then((m) => ({ default: m.LlmSettingsDialog })),
);
const PermissionsSettingsPanel = lazy(() =>
  import("./PermissionsSettingsPanel").then((m) => ({ default: m.PermissionsSettingsPanel })),
);
const PluginsDialog = lazy(() =>
  import("./PluginsDialog").then((m) => ({ default: m.PluginsDialog })),
);
const SystemDashboardPanel = lazy(() =>
  import("./SystemDashboardPanel").then((m) => ({ default: m.SystemDashboardPanel })),
);

function SettingsTabFallback() {
  return (
    <div className="flex flex-1 items-center justify-center p-10 text-[12px] text-slate-400">
      Loading…
    </div>
  );
}

export type SettingsTabId =
  | "general"
  | "browser"
  | "model"
  | "capabilities"
  | "permissions"
  | "remote"
  | "archive"
  | "dashboard"
  | "about";

export type LegacySettingsTabId =
  | SettingsTabId
  | "plugins"
  | "sop"
  | "trails"
  | "diag"
  | "auth"
  | "mobile"
  | "lan";

export function normalizeSettingsTab(tab: LegacySettingsTabId): {
  tab: SettingsTabId;
  dashboardSubTab?: DashboardSubTab;
} {
  if (tab === "plugins") return { tab: "capabilities" };
  if (tab === "auth") return { tab: "permissions" };
  if (tab === "mobile" || tab === "lan") return { tab: "remote" };
  if (tab === "diag") return { tab: "dashboard", dashboardSubTab: "overview" };
  if (tab === "sop" || tab === "trails") return { tab: "dashboard", dashboardSubTab: "memory" };
  return { tab };
}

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
    id: "browser",
    labelKey: "settings.nav.browser.label",
    subtitleKey: "settings.nav.browser.subtitle",
    icon: Globe,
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
    id: "capabilities",
    labelKey: "settings.nav.plugins.label",
    subtitleKey: "settings.nav.plugins.subtitle",
    icon: Puzzle,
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
    id: "remote",
    labelKey: "settings.nav.remote.label",
    subtitleKey: "settings.nav.remote.subtitle",
    icon: Smartphone,
    group: "general",
  },
  {
    id: "archive",
    labelKey: "settings.nav.archive.label",
    subtitleKey: "settings.nav.archive.subtitle",
    icon: Trash2,
    group: "system",
  },
  {
    id: "dashboard",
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
  onStartAiGuide,
  onSaveLlmAndContext,
  onRefreshHealth,
  onAuthPolicyUpdated,
  onRoomUpdated,
  onRestoredFromTrash,
  onAllChatsCleared,
  activeChatCount,
  onRefreshAll,
  onForceRollover,
  onClearTraces,
  onSynced,
  onLoadTabData,
  onOpenSopMemoryFullscreen,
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
  onStartAiGuide?: (prompt: string, title?: string, targetPersonaId?: string | null) => void;
  onSaveLlmAndContext: (payload: LlmSettingsSavePayload) => Promise<ContextSaveResult | void>;
  /**
   * Health-only refresh (no rooms/traces). When given a mutation response patch, applies it
   * directly instead of re-fetching.
   */
  onRefreshHealth?: (patch?: LlmHealthMutationPatch) => Promise<void> | void;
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
  onTrailAdded?: (trails: TrailEntry[]) => void;
  onSynced: (msg: string, ok: boolean) => void;
  onLoadTabData?: (tab: SettingsTabId) => void;
  onOpenSopMemoryFullscreen?: (tab: "memory" | "topology") => void;
  appUpdateState?: AppUpdateState | null;
  onAppUpdateStateChange?: (next: AppUpdateState | null) => void;
}) {
  const { t, language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [navSearch, setNavSearch] = React.useState("");
  const [internalDashboardSubTab, setInternalDashboardSubTab] =
    React.useState<DashboardSubTab>(subTabs?.dashboard ?? "overview");
  const dashboardSubTab = subTabs?.dashboard ?? internalDashboardSubTab;
  const setDashboardSubTab = (next: DashboardSubTab) => {
    setInternalDashboardSubTab(next);
    onSubTabChange?.("dashboard", next);
  };

  useEffect(() => {
    if (!open) return;
    onLoadTabData?.(activeTab);
  }, [open, activeTab, onLoadTabData]);

  const activeMeta =
    SETTINGS_NAV_ITEMS.find((item) => item.id === activeTab) || SETTINGS_NAV_ITEMS[0];

  const navKeywords: Record<SettingsTabId, string> = {
    general: "通用 外观 字体 语言 音效 语音 识别 麦克风 腾讯 讯飞 豆包 github 镜像 加速 下载 mirror asr voice sound theme language",
    browser: "浏览器 内置 休眠 标签 搜索引擎 代理 域名 缩放 内存 卸载 审计 browser sleep tab zoom proxy search engine ai",
    model: "模型 通道 独立 api agent2api codebuddy openai anthropic gemini deepseek openrouter ollama fallback model",
    capabilities: "能力 插件 扩展 mcp skills 定时 派单 ios plugins",
    permissions: "权限 授权 安全 审批 只读 全自动 permissions auth",
    remote: "远程 局域网 手机 伴侣 lan mobile remote",
    archive: "归档 回收站 清理 聊天记录 archive trash",
    dashboard: "监控 诊断 记忆 token 曲线 sop trails dashboard",
    about: "关于 版本 更新 检查 about update",
  };
  const matchesNavSearch = (item: SettingsNavItem) => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t(item.labelKey).toLowerCase().includes(q) ||
      t(item.subtitleKey).toLowerCase().includes(q) ||
      (navKeywords[item.id] || "").toLowerCase().includes(q)
    );
  };
  const generalItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "general" && matchesNavSearch(i));
  const systemItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "system" && matchesNavSearch(i));
  const infoItems = SETTINGS_NAV_ITEMS.filter((i) => i.group === "info" && matchesNavSearch(i));

  const hasAppUpdate =
    appUpdateState?.status === "available" ||
    appUpdateState?.status === "downloading" ||
    appUpdateState?.status === "verifying" ||
    appUpdateState?.status === "installing";

  const renderBadge = (id: SettingsTabId) => {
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
          {/* Left Navigation Sidebar */}
          <nav className="hidden w-[216px] shrink-0 flex-col border-r border-slate-200/80 bg-[var(--tc-surface-subtle,#f5f7fa)] py-3 md:flex">
            <div className="mb-2.5 space-y-2 px-4 pt-0.5">
              <Dialog.Title className="px-1 text-[14px] font-semibold tracking-tight text-slate-900">
                {t("settings.title")}
              </Dialog.Title>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={navSearch}
                  onChange={(e) => setNavSearch(e.target.value)}
                  placeholder={isZh ? "搜索设置（如：语音 / 独立 API）" : "Search settings…"}
                  className="w-full rounded-lg border border-slate-200/90 bg-white py-1.5 pl-7 pr-2 text-[11.5px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400"
                />
              </div>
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

            {/* Mobile Horizontal Tab Strip */}
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200/70 bg-[var(--tc-surface-subtle,#f5f7fa)] px-3 py-2 md:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
              <Suspense fallback={<SettingsTabFallback />}>
                {activeTab === "general" && <GeneralSettingsPanel health={health} />}

                {activeTab === "browser" && (
                  <div className="p-6">
                    <BrowserSettingsSection />
                  </div>
                )}

                {/* Kept mounted once visited across tab switches so unsaved model/context drafts survive. */}
                <div className={activeTab === "model" ? "contents" : "hidden"}>
                  {activeTab === "model" && (
                    <LlmSettingsDialog
                      open={open}
                      onOpenChange={onOpenChange}
                      health={health}
                      onSave={onSaveLlmAndContext}
                      onRefreshHealth={onRefreshHealth ?? onRefreshAll}
                      embedded
                    />
                  )}
                </div>

                {activeTab === "capabilities" && (
                  <PluginsDialog
                    open={open}
                    onOpenChange={onOpenChange}
                    pluginStates={pluginStates}
                    onTogglePlugin={onTogglePlugin}
                    onIosSimulatorStatusChange={onIosSimulatorStatusChange}
                    onOpenIosSimulatorTab={onOpenIosSimulatorTab}
                    onOpenKernelDashboard={() => {
                      setDashboardSubTab("kernel");
                      onTabChange("dashboard");
                    }}
                    onOpenPermissionsTab={() => {
                      onTabChange("permissions");
                    }}
                    onStartAiGuide={onStartAiGuide}
                    embedded
                  />
                )}

                {activeTab === "permissions" && (
                  <PermissionsSettingsPanel
                    active={open && activeTab === "permissions"}
                    health={health}
                    onPolicyUpdated={onAuthPolicyUpdated}
                    onRoomUpdated={onRoomUpdated}
                  />
                )}

                {activeTab === "remote" && <LanSettingsSection />}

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

                {activeTab === "dashboard" && (
                  <SystemDashboardPanel
                    open={open}
                    activeSubTab={dashboardSubTab}
                    onSubTabChange={setDashboardSubTab}
                    room={room}
                    health={health}
                    hub={hub}
                    trails={trails}
                    traces={traces}
                    pluginStates={pluginStates}
                    onRefreshAll={onRefreshAll}
                    onForceRollover={onForceRollover}
                    onClearTraces={onClearTraces}
                    onSynced={onSynced}
                    onStartAiGuide={onStartAiGuide}
                    onOpenSopMemoryFullscreen={onOpenSopMemoryFullscreen}
                  />
                )}

                {activeTab === "about" && (
                  <AboutSettingsPanel
                    health={health}
                    updateState={appUpdateState}
                    onUpdateStateChange={onAppUpdateStateChange}
                  />
                )}
              </Suspense>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
