import React from "react";
import {
  EyeOff,
  Globe,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Pin,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  BROWSER_NEW_TAB_URL,
  extractBrowserHostLabel,
  getBrowserTabSleepStats,
  isNewTabUrl,
  type BrowserTabRecord,
} from "../../utils/browser-tabs";

export type BrowserTabLayoutMode = "vertical" | "horizontal";

export interface BrowserTabBarContextMenuEvent {
  tabId: string;
  x: number;
  y: number;
}

interface SharedTabBarProps {
  tabs: BrowserTabRecord[];
  activeTabId: string;
  isEn: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: (url?: string, options?: { incognito?: boolean; forceNew?: boolean }) => void;
  onOpenContextMenu: (ev: BrowserTabBarContextMenuEvent) => void;
  onChangeLayout: (mode: BrowserTabLayoutMode) => void;
}

function BrowserTabIcon({ tab, isActive }: { tab: BrowserTabRecord; isActive: boolean }) {
  const isIncog = Boolean(tab.incognito);
  const sleepLevel = tab.sleepLevel || "awake";
  if (sleepLevel !== "awake" && !isActive && !isNewTabUrl(tab.url)) {
    return (
      <Moon
        className={`h-3.5 w-3.5 shrink-0 ${
          sleepLevel === "deep" ? "text-indigo-500" : "text-indigo-400"
        }`}
      />
    );
  }
  if (tab.isLoading && !isNewTabUrl(tab.url)) {
    return (
      <RefreshCw
        className={`h-3.5 w-3.5 shrink-0 animate-spin ${
          isIncog && isActive ? "text-amber-300" : "text-emerald-600"
        }`}
      />
    );
  }
  if (isIncog) {
    return (
      <EyeOff
        className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-amber-300" : "text-slate-500"}`}
      />
    );
  }
  return (
    <Globe
      className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-blue-600" : "text-slate-400"}`}
    />
  );
}

function buildTabTooltip(tab: BrowserTabRecord, label: string, isEn: boolean): string {
  const base = isNewTabUrl(tab.url) ? label : `${label}\n${tab.url}`;
  const sleepLevel = tab.sleepLevel || "awake";
  if (sleepLevel === "deep") {
    return `${base}\n${isEn ? "Deep unloaded (RAM released)" : "已深度卸载（内存已释放）"}`;
  }
  if (sleepLevel === "light") {
    return `${base}\n${isEn ? "Sleeping (suspended)" : "已轻休眠（已挂起）"}`;
  }
  return base;
}

export function BrowserHorizontalTabStrip({
  tabs,
  activeTabId,
  isEn,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
  onOpenContextMenu,
  onChangeLayout,
}: SharedTabBarProps) {
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-slate-200/80 bg-slate-100/90 px-2 pt-1.5">
      <div
        role="tablist"
        aria-label={isEn ? "Browser tabs" : "内置浏览器标签页"}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY;
          }
        }}
        className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isPinned = Boolean(tab.pinned);
          const isIncog = Boolean(tab.incognito);
          const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              title={buildTabTooltip(tab, label, isEn)}
              onClick={() => onSelectTab(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1 && !isPinned) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
              }}
              className={`group flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-x border-t px-2 text-[11px] transition select-none ${
                isPinned ? "max-w-[110px]" : "min-w-[82px] max-w-[168px]"
              } ${isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                isActive
                  ? isIncog
                    ? "border-slate-700 bg-slate-800 font-medium text-slate-100"
                    : "border-slate-200/90 bg-white font-medium text-slate-900"
                  : isIncog
                    ? "border-transparent bg-slate-700/15 text-slate-700 hover:bg-slate-700/25"
                    : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
              }`}
            >
              <BrowserTabIcon tab={tab} isActive={isActive} />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {isPinned && (
                <Pin
                  className={`h-2.5 w-2.5 shrink-0 ${
                    isActive && isIncog ? "text-amber-300" : "text-slate-400"
                  }`}
                />
              )}
              {!isPinned && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  title={isEn ? "Close tab" : "关闭标签"}
                  aria-label={isEn ? `Close ${label}` : `关闭 ${label}`}
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded transition ${
                    isActive && isIncog
                      ? "text-slate-300 hover:bg-slate-600 hover:text-white"
                      : "text-slate-400 hover:bg-slate-200/80 hover:text-slate-800"
                  } ${isActive ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="mb-1 flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => onOpenNewTab()}
          title={isEn ? "New tab" : "新建标签页"}
          aria-label={isEn ? "New tab" : "新建标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true })}
          title={isEn ? "New incognito tab (isolated session)" : "新建无痕标签页（独立临时会话）"}
          aria-label={isEn ? "New incognito tab" : "新建无痕标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-amber-300"
        >
          <EyeOff className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onChangeLayout("vertical")}
          title={isEn ? "Switch to vertical tabs" : "切换为垂直标签页"}
          aria-label={isEn ? "Switch to vertical tabs" : "切换为垂直标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          <PanelLeftOpen className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

interface VerticalTabSidebarProps extends SharedTabBarProps {
  pinnedTabs: BrowserTabRecord[];
  regularTabs: BrowserTabRecord[];
  isNativeEngine: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

export function BrowserVerticalTabSidebar({
  tabs,
  pinnedTabs,
  regularTabs,
  activeTabId,
  isEn,
  isNativeEngine,
  collapsed,
  onToggleCollapsed,
  onSelectTab,
  onCloseTab,
  onOpenNewTab,
  onOpenContextMenu,
  onChangeLayout,
}: VerticalTabSidebarProps) {
  return (
    <aside
      aria-label={isEn ? "Vertical browser tabs" : "垂直标签栏"}
      className={`flex shrink-0 flex-col border-r border-slate-200/80 bg-slate-100/85 select-none transition-[width] duration-150 ${
        collapsed ? "w-[42px]" : "w-[172px]"
      }`}
    >
      <div
        className={`flex shrink-0 items-center border-b border-slate-200/70 px-1.5 py-1.5 ${
          collapsed ? "flex-col gap-1" : "justify-between gap-1"
        }`}
      >
        <button
          type="button"
          onClick={() => onOpenNewTab()}
          title={isEn ? "New tab" : "新建标签页"}
          aria-label={isEn ? "New tab" : "新建标签页"}
          className={`flex items-center justify-center gap-1 rounded-md border border-slate-200/80 bg-white text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-950 ${
            collapsed ? "h-7 w-7 p-0" : "h-7 flex-1 px-2"
          }`}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          {!collapsed && <span className="truncate">{isEn ? "New Tab" : "新标签"}</span>}
        </button>
        <button
          type="button"
          onClick={() => onOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true })}
          title={isEn ? "New incognito tab" : "新建无痕标签页"}
          aria-label={isEn ? "New incognito tab" : "新建无痕标签页"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-amber-300"
        >
          <EyeOff className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleCollapsed}
          title={
            collapsed
              ? isEn
                ? "Expand vertical tabs"
                : "展开垂直标签栏"
              : isEn
                ? "Collapse to icon rail"
                : "折叠为图标栏"
          }
          aria-label={
            collapsed
              ? isEn
                ? "Expand vertical tabs"
                : "展开垂直标签栏"
              : isEn
                ? "Collapse to icon rail"
                : "折叠垂直标签栏"
          }
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={isEn ? "Browser tabs" : "内置浏览器标签页"}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-1.5 [scrollbar-width:thin]"
      >
        {pinnedTabs.length > 0 && (
          <div
            className={`mb-0.5 border-b border-slate-200/70 pb-1.5 ${
              collapsed ? "flex flex-col items-center gap-1" : "grid grid-cols-2 gap-1"
            }`}
          >
            {pinnedTabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              const isIncog = Boolean(tab.incognito);
              const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
              const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={buildTabTooltip(tab, label, isEn)}
                  onClick={() => onSelectTab(tab.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
                  }}
                  className={`flex items-center justify-center gap-1 rounded-lg border px-1.5 text-[10.5px] transition ${
                    collapsed ? "h-7 w-7" : "h-8 min-w-0"
                  } ${isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                    isActive
                      ? isIncog
                        ? "border-amber-400/50 bg-slate-800 font-medium text-slate-100 shadow-2xs"
                        : "border-blue-200 bg-white font-medium text-slate-900 shadow-2xs"
                      : "border-transparent bg-white/50 text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <BrowserTabIcon tab={tab} isActive={isActive} />
                  {!collapsed && <span className="truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        )}

        {regularTabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isIncog = Boolean(tab.incognito);
          const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          const hostSub = isNewTabUrl(tab.url) ? "" : extractBrowserHostLabel(tab.url, isEn);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              title={buildTabTooltip(tab, label, isEn)}
              onClick={() => onSelectTab(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
              }}
              className={`group relative flex cursor-pointer items-center rounded-lg border transition ${
                collapsed ? "mx-auto h-8 w-8 justify-center" : "gap-2 px-2 py-1.5"
              } ${isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                isActive
                  ? isIncog
                    ? "border-slate-700 bg-slate-800 text-slate-100 shadow-2xs"
                    : "border-slate-200/90 bg-white text-slate-900 shadow-2xs"
                  : isIncog
                    ? "border-transparent bg-slate-700/10 text-slate-700 hover:bg-slate-700/20"
                    : "border-transparent text-slate-600 hover:bg-white/65 hover:text-slate-900"
              }`}
            >
              {isActive && !collapsed && (
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 bottom-1.5 left-0.5 w-[2.5px] rounded-full ${
                    isIncog ? "bg-amber-400" : "bg-blue-500"
                  }`}
                />
              )}
              <BrowserTabIcon tab={tab} isActive={isActive} />
              {!collapsed && (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] leading-tight font-medium">{label}</div>
                    {hostSub && hostSub !== label && (
                      <div
                        className={`mt-0.5 truncate font-mono text-[9.5px] leading-tight ${
                          isActive && isIncog ? "text-slate-400" : "text-slate-400"
                        }`}
                      >
                        {hostSub}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(tab.id);
                    }}
                    title={isEn ? "Close tab" : "关闭标签"}
                    aria-label={isEn ? `Close ${label}` : `关闭 ${label}`}
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded transition ${
                      isActive && isIncog
                        ? "text-slate-300 hover:bg-slate-600 hover:text-white"
                        : "text-slate-400 hover:bg-slate-200/80 hover:text-slate-800"
                    } ${isActive ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div
        className={`flex shrink-0 items-center border-t border-slate-200/70 px-2 py-1.5 text-[10px] text-slate-400 ${
          collapsed ? "justify-center" : "justify-between"
        }`}
      >
        {!collapsed && (() => {
          const stats = getBrowserTabSleepStats(tabs);
          return (
            <span className="truncate">
              {stats.sleeping > 0
                ? isEn
                  ? `${stats.awake} active · ${stats.sleeping} slept`
                  : `活跃 ${stats.awake} · 休眠 ${stats.sleeping}`
                : `${tabs.length} ${isEn ? "tabs" : "个标签"}`}{" "}
              · {isNativeEngine ? (isEn ? "Native" : "原生") : isEn ? "Proxy" : "代理"}
            </span>
          );
        })()}
        <button
          type="button"
          onClick={() => onChangeLayout("horizontal")}
          title={isEn ? "Switch to horizontal top tabs" : "切换为顶部横向标签"}
          aria-label={isEn ? "Switch to horizontal top tabs" : "切换为顶部横向标签"}
          className="flex h-5 w-5 items-center justify-center rounded text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          <PanelTop className="h-3 w-3" />
        </button>
      </div>
    </aside>
  );
}
