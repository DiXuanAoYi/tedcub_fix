import React, { useState } from "react";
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
  VolumeX,
  X,
} from "lucide-react";
import {
  BROWSER_NEW_TAB_URL,
  extractBrowserHostLabel,
  extractDroppedBrowserUrl,
  extractFaviconUrl,
  getBrowserTabSleepStats,
  hasDraggableUrlHint,
  isNewTabUrl,
  type BrowserTabRecord,
} from "../../utils/browser-tabs";

export type BrowserTabLayoutMode = "vertical" | "horizontal";

export const TAB_DRAG_MIME = "application/x-tedcub-tab-id";

export interface BrowserTabBarContextMenuEvent {
  tabId: string;
  x: number;
  y: number;
}

type TabDropTarget =
  | { mode: "insert"; insertIndex: number }
  | { mode: "replace"; tabId: string }
  | null;

interface SharedTabBarProps {
  tabs: BrowserTabRecord[];
  activeTabId: string;
  isEn: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: (url?: string, options?: { incognito?: boolean; forceNew?: boolean }) => void;
  onOpenContextMenu: (ev: BrowserTabBarContextMenuEvent) => void;
  onChangeLayout: (mode: BrowserTabLayoutMode) => void;
  onDropUrlOnTab?: (tabId: string, url: string) => void;
  onDropUrlInsertAt?: (insertIndex: number, url: string) => void;
  onReorderTab?: (fromTabId: string, toIndex: number) => void;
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
  if (tab.muted && !isNewTabUrl(tab.url)) {
    return (
      <VolumeX
        className={`h-3.5 w-3.5 shrink-0 ${
          isIncog && isActive ? "text-amber-300" : "text-slate-400"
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
  const fav = extractFaviconUrl(tab.url);
  if (fav) {
    return <BrowserTabFavicon src={fav} isActive={isActive} />;
  }
  return (
    <Globe
      className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-blue-600" : "text-slate-400"}`}
    />
  );
}

function BrowserTabFavicon({ src, isActive }: { src: string; isActive: boolean }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <Globe
        className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-blue-600" : "text-slate-400"}`}
      />
    );
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain"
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
  onDropUrlOnTab,
  onDropUrlInsertAt,
  onReorderTab,
}: SharedTabBarProps) {
  const [dropTarget, setDropTarget] = useState<TabDropTarget>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const canDropUrl = Boolean(onDropUrlOnTab || onDropUrlInsertAt);

  const isTabDrag = (e: React.DragEvent): boolean =>
    Boolean(draggingTabId || Array.from(e.dataTransfer?.types || []).includes(TAB_DRAG_MIME));

  const handleTabDragStart = (e: React.DragEvent<HTMLElement>, tab: BrowserTabRecord) => {
    setDraggingTabId(tab.id);
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData(TAB_DRAG_MIME, tab.id);
    if (!isNewTabUrl(tab.url)) {
      e.dataTransfer.setData("text/uri-list", tab.url);
      e.dataTransfer.setData("text/plain", tab.url);
    }
  };

  const handleTabDragEnd = () => {
    setDraggingTabId(null);
    setDropTarget(null);
  };

  const handleTabDragOver = (e: React.DragEvent<HTMLElement>, tab: BrowserTabRecord, idx: number) => {
    const draggingTab = isTabDrag(e);
    if (draggingTab && onReorderTab) {
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      e.dataTransfer.dropEffect = "move";
      setDropTarget({ mode: "insert", insertIndex: ratio < 0.5 ? idx : idx + 1 });
      return;
    }
    if (!canDropUrl || !hasDraggableUrlHint(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    if (ratio < 0.25 && onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: idx });
    } else if (ratio > 0.75 && onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: idx + 1 });
    } else if (onDropUrlOnTab) {
      e.dataTransfer.dropEffect = "link";
      setDropTarget({ mode: "replace", tabId: tab.id });
    } else if (onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: ratio < 0.5 ? idx : idx + 1 });
    }
  };

  const handleTabDrop = (e: React.DragEvent<HTMLElement>, tab: BrowserTabRecord, idx: number) => {
    const current = dropTarget;
    const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
    setDropTarget(null);
    setDraggingTabId(null);

    if (draggedId && onReorderTab) {
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const insertIndex =
        current?.mode === "insert" ? current.insertIndex : ratio < 0.5 ? idx : idx + 1;
      const fromIdx = tabs.findIndex((t) => t.id === draggedId);
      if (fromIdx >= 0) {
        const toIndex = fromIdx < insertIndex ? insertIndex - 1 : insertIndex;
        if (toIndex !== fromIdx) {
          onReorderTab(draggedId, toIndex);
        }
      }
      return;
    }

    if (!canDropUrl) return;
    const url = extractDroppedBrowserUrl(e.dataTransfer);
    if (!url) return;
    e.preventDefault();
    e.stopPropagation();
    if (current?.mode === "insert" && onDropUrlInsertAt) {
      onDropUrlInsertAt(current.insertIndex, url);
      return;
    }
    if (current?.mode === "replace" && onDropUrlOnTab) {
      onDropUrlOnTab(current.tabId, url);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    if (ratio < 0.25 && onDropUrlInsertAt) {
      onDropUrlInsertAt(idx, url);
    } else if (ratio > 0.75 && onDropUrlInsertAt) {
      onDropUrlInsertAt(idx + 1, url);
    } else if (onDropUrlOnTab) {
      onDropUrlOnTab(tab.id, url);
    }
  };

  return (
    <div
      className="flex shrink-0 items-center gap-1 border-b border-slate-200/80 bg-slate-100/90 px-2 pt-1.5"
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget(null);
        }
      }}
    >
      <div
        role="tablist"
        aria-label={isEn ? "Browser tabs" : "内置浏览器标签页"}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY;
          }
        }}
        onDragOver={(e) => {
          if (isTabDrag(e) && onReorderTab) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget({ mode: "insert", insertIndex: tabs.length });
            return;
          }
          if (!onDropUrlInsertAt || !hasDraggableUrlHint(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropTarget({ mode: "insert", insertIndex: tabs.length });
        }}
        onDrop={(e) => {
          const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
          setDropTarget(null);
          setDraggingTabId(null);
          if (draggedId && onReorderTab) {
            e.preventDefault();
            const fromIdx = tabs.findIndex((t) => t.id === draggedId);
            if (fromIdx >= 0 && fromIdx !== tabs.length - 1) {
              onReorderTab(draggedId, tabs.length - 1);
            }
            return;
          }
          if (!onDropUrlInsertAt) return;
          const url = extractDroppedBrowserUrl(e.dataTransfer);
          if (!url) return;
          e.preventDefault();
          onDropUrlInsertAt(tabs.length, url);
        }}
        className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, idx) => {
          const isActive = tab.id === activeTabId;
          const isPinned = Boolean(tab.pinned);
          const isIncog = Boolean(tab.incognito);
          const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          const showInsertLeft = dropTarget?.mode === "insert" && dropTarget.insertIndex === idx;
          const showInsertRight =
            dropTarget?.mode === "insert" &&
            dropTarget.insertIndex === idx + 1 &&
            idx === tabs.length - 1;
          const showReplace = dropTarget?.mode === "replace" && dropTarget.tabId === tab.id;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              draggable
              title={
                showReplace
                  ? isEn
                    ? "Drop to replace this tab"
                    : "松开以替换当前标签页"
                  : buildTabTooltip(tab, label, isEn)
              }
              onClick={() => onSelectTab(tab.id)}
              onDragStart={(e) => handleTabDragStart(e, tab)}
              onDragEnd={handleTabDragEnd}
              onDragOver={(e) => handleTabDragOver(e, tab, idx)}
              onDrop={(e) => handleTabDrop(e, tab, idx)}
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
              className={`group relative flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-x border-t px-2 text-[11px] transition select-none ${
                isPinned ? "max-w-[110px]" : "min-w-[82px] max-w-[168px]"
              } ${draggingTabId === tab.id ? "opacity-50" : isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                showReplace
                  ? "border-blue-500 bg-blue-50 font-medium text-blue-900 ring-2 ring-blue-400/70"
                  : isActive
                    ? isIncog
                      ? "border-slate-700 bg-slate-800 font-medium text-slate-100"
                      : "border-slate-200/90 bg-white font-medium text-slate-900"
                    : isIncog
                      ? "border-transparent bg-slate-700/15 text-slate-700 hover:bg-slate-700/25"
                      : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
              }`}
            >
              {showInsertLeft && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 -left-[3px] bottom-0 z-10 w-[3px] rounded-full bg-blue-500"
                />
              )}
              {showInsertRight && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 -right-[3px] bottom-0 z-10 w-[3px] rounded-full bg-blue-500"
                />
              )}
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
  onDropUrlOnTab,
  onDropUrlInsertAt,
  onReorderTab,
}: VerticalTabSidebarProps) {
  const [dropTarget, setDropTarget] = useState<TabDropTarget>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const canDropUrl = Boolean(onDropUrlOnTab || onDropUrlInsertAt);

  const isTabDrag = (e: React.DragEvent): boolean =>
    Boolean(draggingTabId || Array.from(e.dataTransfer?.types || []).includes(TAB_DRAG_MIME));

  const handleVertTabDragStart = (e: React.DragEvent<HTMLElement>, tab: BrowserTabRecord) => {
    setDraggingTabId(tab.id);
    e.dataTransfer.effectAllowed = "copyMove";
    e.dataTransfer.setData(TAB_DRAG_MIME, tab.id);
    if (!isNewTabUrl(tab.url)) {
      e.dataTransfer.setData("text/uri-list", tab.url);
      e.dataTransfer.setData("text/plain", tab.url);
    }
  };

  const handleVertTabDragEnd = () => {
    setDraggingTabId(null);
    setDropTarget(null);
  };

  const handleVertTabDragOver = (
    e: React.DragEvent<HTMLElement>,
    tab: BrowserTabRecord,
    globalIdx: number,
    horizontalGrid = false,
  ) => {
    const draggingTab = isTabDrag(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = horizontalGrid
      ? rect.width > 0
        ? (e.clientX - rect.left) / rect.width
        : 0.5
      : rect.height > 0
        ? (e.clientY - rect.top) / rect.height
        : 0.5;

    if (draggingTab && onReorderTab) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDropTarget({ mode: "insert", insertIndex: ratio < 0.5 ? globalIdx : globalIdx + 1 });
      return;
    }

    if (!canDropUrl || !hasDraggableUrlHint(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    if (ratio < 0.25 && onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: globalIdx });
    } else if (ratio > 0.75 && onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: globalIdx + 1 });
    } else if (onDropUrlOnTab) {
      e.dataTransfer.dropEffect = "link";
      setDropTarget({ mode: "replace", tabId: tab.id });
    } else if (onDropUrlInsertAt) {
      e.dataTransfer.dropEffect = "copy";
      setDropTarget({ mode: "insert", insertIndex: ratio < 0.5 ? globalIdx : globalIdx + 1 });
    }
  };

  const handleVertTabDrop = (
    e: React.DragEvent<HTMLElement>,
    tab: BrowserTabRecord,
    globalIdx: number,
    horizontalGrid = false,
  ) => {
    const current = dropTarget;
    const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
    setDropTarget(null);
    setDraggingTabId(null);

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = horizontalGrid
      ? rect.width > 0
        ? (e.clientX - rect.left) / rect.width
        : 0.5
      : rect.height > 0
        ? (e.clientY - rect.top) / rect.height
        : 0.5;

    if (draggedId && onReorderTab) {
      e.preventDefault();
      e.stopPropagation();
      const insertIndex =
        current?.mode === "insert" ? current.insertIndex : ratio < 0.5 ? globalIdx : globalIdx + 1;
      const fromIdx = tabs.findIndex((t) => t.id === draggedId);
      if (fromIdx >= 0) {
        const toIndex = fromIdx < insertIndex ? insertIndex - 1 : insertIndex;
        if (toIndex !== fromIdx) {
          onReorderTab(draggedId, toIndex);
        }
      }
      return;
    }

    if (!canDropUrl) return;
    const url = extractDroppedBrowserUrl(e.dataTransfer);
    if (!url) return;
    e.preventDefault();
    e.stopPropagation();
    if (current?.mode === "insert" && onDropUrlInsertAt) {
      onDropUrlInsertAt(current.insertIndex, url);
      return;
    }
    if (current?.mode === "replace" && onDropUrlOnTab) {
      onDropUrlOnTab(current.tabId, url);
      return;
    }
    if (ratio < 0.25 && onDropUrlInsertAt) {
      onDropUrlInsertAt(globalIdx, url);
    } else if (ratio > 0.75 && onDropUrlInsertAt) {
      onDropUrlInsertAt(globalIdx + 1, url);
    } else if (onDropUrlOnTab) {
      onDropUrlOnTab(tab.id, url);
    }
  };

  return (
    <aside
      aria-label={isEn ? "Vertical browser tabs" : "垂直标签栏"}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget(null);
        }
      }}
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
        onDragOver={(e) => {
          if (isTabDrag(e) && onReorderTab) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget({ mode: "insert", insertIndex: tabs.length });
            return;
          }
          if (!onDropUrlInsertAt || !hasDraggableUrlHint(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropTarget({ mode: "insert", insertIndex: tabs.length });
        }}
        onDrop={(e) => {
          const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
          setDropTarget(null);
          setDraggingTabId(null);
          if (draggedId && onReorderTab) {
            e.preventDefault();
            const fromIdx = tabs.findIndex((t) => t.id === draggedId);
            if (fromIdx >= 0 && fromIdx !== tabs.length - 1) {
              onReorderTab(draggedId, tabs.length - 1);
            }
            return;
          }
          if (!onDropUrlInsertAt) return;
          const url = extractDroppedBrowserUrl(e.dataTransfer);
          if (!url) return;
          e.preventDefault();
          onDropUrlInsertAt(tabs.length, url);
        }}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-1.5 [scrollbar-width:thin]"
      >
        {pinnedTabs.length > 0 && (
          <div
            className={`mb-0.5 border-b border-slate-200/70 pb-1.5 ${
              collapsed ? "flex flex-col items-center gap-1" : "grid grid-cols-2 gap-1"
            }`}
          >
            {pinnedTabs.map((tab, pIdx) => {
              const isActive = tab.id === activeTabId;
              const isIncog = Boolean(tab.incognito);
              const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
              const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
              const globalIdx = tabs.findIndex((t) => t.id === tab.id);
              const showInsertBefore =
                dropTarget?.mode === "insert" && dropTarget.insertIndex === globalIdx;
              const showInsertAfter =
                dropTarget?.mode === "insert" &&
                dropTarget.insertIndex === globalIdx + 1 &&
                pIdx === pinnedTabs.length - 1;
              const showReplace = dropTarget?.mode === "replace" && dropTarget.tabId === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  draggable
                  title={
                    showReplace
                      ? isEn
                        ? "Drop to replace this tab"
                        : "松开以替换当前标签页"
                      : buildTabTooltip(tab, label, isEn)
                  }
                  onClick={() => onSelectTab(tab.id)}
                  onDragStart={(e) => handleVertTabDragStart(e, tab)}
                  onDragEnd={handleVertTabDragEnd}
                  onDragOver={(e) => handleVertTabDragOver(e, tab, globalIdx, !collapsed)}
                  onDrop={(e) => handleVertTabDrop(e, tab, globalIdx, !collapsed)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
                  }}
                  className={`relative flex items-center justify-center gap-1 rounded-lg border px-1.5 text-[10.5px] transition ${
                    collapsed ? "h-7 w-7" : "h-8 min-w-0"
                  } ${draggingTabId === tab.id ? "opacity-50" : isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                    showReplace
                      ? "border-blue-500 bg-blue-50 font-medium text-blue-900 ring-2 ring-blue-400/70"
                      : isActive
                        ? isIncog
                          ? "border-amber-400/50 bg-slate-800 font-medium text-slate-100 shadow-2xs"
                          : "border-blue-200 bg-white font-medium text-slate-900 shadow-2xs"
                        : "border-transparent bg-white/50 text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  {showInsertBefore && (
                    <span
                      aria-hidden="true"
                      className={
                        collapsed
                          ? "pointer-events-none absolute -top-[3px] right-0.5 left-0.5 z-10 h-[3px] rounded-full bg-blue-500"
                          : "pointer-events-none absolute top-0.5 -left-[3px] bottom-0.5 z-10 w-[3px] rounded-full bg-blue-500"
                      }
                    />
                  )}
                  {showInsertAfter && (
                    <span
                      aria-hidden="true"
                      className={
                        collapsed
                          ? "pointer-events-none absolute right-0.5 -bottom-[3px] left-0.5 z-10 h-[3px] rounded-full bg-blue-500"
                          : "pointer-events-none absolute top-0.5 -right-[3px] bottom-0.5 z-10 w-[3px] rounded-full bg-blue-500"
                      }
                    />
                  )}
                  <BrowserTabIcon tab={tab} isActive={isActive} />
                  {!collapsed && <span className="truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        )}

        {regularTabs.map((tab, rIdx) => {
          const isActive = tab.id === activeTabId;
          const isIncog = Boolean(tab.incognito);
          const isSleeping = (tab.sleepLevel || "awake") !== "awake" && !isActive;
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          const hostSub = isNewTabUrl(tab.url) ? "" : extractBrowserHostLabel(tab.url, isEn);
          const globalIdx = tabs.findIndex((t) => t.id === tab.id);
          const showInsertTop = dropTarget?.mode === "insert" && dropTarget.insertIndex === globalIdx;
          const showInsertBottom =
            dropTarget?.mode === "insert" &&
            dropTarget.insertIndex === globalIdx + 1 &&
            rIdx === regularTabs.length - 1;
          const showReplace = dropTarget?.mode === "replace" && dropTarget.tabId === tab.id;
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              draggable
              title={
                showReplace
                  ? isEn
                    ? "Drop to replace this tab"
                    : "松开以替换当前标签页"
                  : buildTabTooltip(tab, label, isEn)
              }
              onClick={() => onSelectTab(tab.id)}
              onDragStart={(e) => handleVertTabDragStart(e, tab)}
              onDragEnd={handleVertTabDragEnd}
              onDragOver={(e) => handleVertTabDragOver(e, tab, globalIdx)}
              onDrop={(e) => handleVertTabDrop(e, tab, globalIdx)}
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
              } ${draggingTabId === tab.id ? "opacity-50" : isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                showReplace
                  ? "border-blue-500 bg-blue-50 text-blue-900 ring-2 ring-blue-400/70"
                  : isActive
                    ? isIncog
                      ? "border-slate-700 bg-slate-800 text-slate-100 shadow-2xs"
                      : "border-slate-200/90 bg-white text-slate-900 shadow-2xs"
                    : isIncog
                      ? "border-transparent bg-slate-700/10 text-slate-700 hover:bg-slate-700/20"
                      : "border-transparent text-slate-600 hover:bg-white/65 hover:text-slate-900"
              }`}
            >
              {showInsertTop && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-[3px] right-1 left-1 z-10 h-[3px] rounded-full bg-blue-500"
                />
              )}
              {showInsertBottom && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 -bottom-[3px] left-1 z-10 h-[3px] rounded-full bg-blue-500"
                />
              )}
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
