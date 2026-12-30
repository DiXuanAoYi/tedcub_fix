import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  EyeOff,
  Globe,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Pin,
  Plus,
  RefreshCw,
  Trash2,
  Ungroup,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { computeTabBarScrollOffset } from "../../utils/browser-external-open";
import {
  AGENT_WORKSPACE_GROUP_ID,
  BROWSER_NEW_TAB_URL,
  BROWSER_TAB_GROUP_COLORS,
  extractBrowserHostLabel,
  extractDroppedBrowserUrl,
  extractFaviconUrl,
  getBrowserTabSleepStats,
  hasDraggableUrlHint,
  isNewTabUrl,
  type BrowserTabGroupColor,
  type BrowserTabGroupRecord,
  type BrowserTabRecord,
} from "../../utils/browser-tabs";

const GROUP_COLOR_TOKENS: Record<
  BrowserTabGroupColor,
  { dot: string; line: string; chipBg: string; chipText: string }
> = {
  blue: {
    dot: "#3b82f6",
    line: "#3b82f6",
    chipBg: "rgba(59, 130, 246, 0.16)",
    chipText: "#2563eb",
  },
  emerald: {
    dot: "#10b981",
    line: "#10b981",
    chipBg: "rgba(16, 185, 129, 0.16)",
    chipText: "#059669",
  },
  amber: {
    dot: "#f59e0b",
    line: "#f59e0b",
    chipBg: "rgba(245, 158, 11, 0.18)",
    chipText: "#d97706",
  },
  rose: {
    dot: "#f43f5e",
    line: "#f43f5e",
    chipBg: "rgba(244, 63, 94, 0.16)",
    chipText: "#e11d48",
  },
  violet: {
    dot: "#8b5cf6",
    line: "#8b5cf6",
    chipBg: "rgba(139, 92, 246, 0.16)",
    chipText: "#7c3aed",
  },
  cyan: {
    dot: "#06b6d4",
    line: "#06b6d4",
    chipBg: "rgba(6, 182, 212, 0.16)",
    chipText: "#0891b2",
  },
  slate: {
    dot: "#64748b",
    line: "#64748b",
    chipBg: "rgba(100, 116, 139, 0.16)",
    chipText: "#475569",
  },
};

function TabGroupEditorPopover({
  group,
  x,
  y,
  isEn,
  onClose,
  onUpdate,
  onUngroup,
  onCloseGroup,
}: {
  group: BrowserTabGroupRecord;
  x: number;
  y: number;
  isEn: boolean;
  onClose: () => void;
  onUpdate?: (groupId: string, patch: Partial<Pick<BrowserTabGroupRecord, "title" | "color">>) => void;
  onUngroup?: (groupId: string) => void;
  onCloseGroup?: (groupId: string) => void;
}) {
  const [title, setTitle] = useState(group.title);

  useEffect(() => {
    setTitle(group.title);
  }, [group.id, group.title]);

  useEffect(() => {
    const onDown = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const commitTitle = () => {
    const clean = title.trim();
    if (clean && clean !== group.title) {
      onUpdate?.(group.id, { title: clean });
    }
  };

  return (
    <div
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 224)),
        top: Math.max(8, Math.min(y, window.innerHeight - 210)),
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-[110] w-52 rounded-xl border border-slate-200 bg-white p-2.5 text-[11.5px] text-slate-700 shadow-xl"
    >
      <div className="mb-1.5 text-[10px] font-semibold text-slate-400">
        {isEn ? "Edit Tab Group" : "编辑标签分组"}
      </div>
      <input
        type="text"
        value={title}
        autoFocus
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitTitle();
            onClose();
          }
        }}
        placeholder={isEn ? "Group name" : "输入分组名称"}
        className="mb-2 w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11.5px] text-slate-900 outline-none focus:border-blue-500"
      />
      <div className="mb-2.5 flex items-center justify-between gap-1">
        {BROWSER_TAB_GROUP_COLORS.map((c) => {
          const active = group.color === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => onUpdate?.(group.id, { color: c })}
              title={c}
              className={`h-4 w-4 rounded-full transition ${
                active ? "scale-110 ring-2 ring-blue-500 ring-offset-1" : "opacity-80 hover:opacity-100"
              }`}
              style={{ backgroundColor: GROUP_COLOR_TOKENS[c].dot }}
            />
          );
        })}
      </div>
      <div className="flex flex-col gap-0.5 border-t border-slate-100 pt-1.5">
        {onUngroup && (
          <button
            type="button"
            onClick={() => {
              onUngroup(group.id);
              onClose();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-slate-100"
          >
            <Ungroup className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Ungroup Tabs" : "解散此分组"}</span>
          </button>
        )}
        {onCloseGroup && (
          <button
            type="button"
            onClick={() => {
              onCloseGroup(group.id);
              onClose();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-rose-600 hover:bg-rose-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{isEn ? "Close All in Group" : "关闭组内全部标签"}</span>
          </button>
        )}
      </div>
    </div>
  );
}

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
  | { mode: "group"; groupId: string }
  | null;

interface SharedTabBarProps {
  tabs: BrowserTabRecord[];
  groups?: BrowserTabGroupRecord[];
  activeTabId: string;
  isEn: boolean;
  isVisible?: boolean;
  selectedTabIds?: string[];
  onSelectTab: (tabId: string) => void;
  onTabClick?: (
    tabId: string,
    modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  ) => void;
  onClearSelectedTabs?: () => void;
  onOpenSelectedExternal?: () => void;
  onPackSelectedToAi?: () => void;
  onCloseTab: (tabId: string) => void;
  onOpenNewTab: (url?: string, options?: { incognito?: boolean; forceNew?: boolean; fromCtrlClick?: boolean }) => void;
  onOpenContextMenu: (ev: BrowserTabBarContextMenuEvent) => void;
  onChangeLayout: (mode: BrowserTabLayoutMode) => void;
  onDropUrlOnTab?: (tabId: string, url: string) => void;
  onDropUrlInsertAt?: (insertIndex: number, url: string) => void;
  onReorderTab?: (fromTabId: string, toIndex: number) => void;
  onToggleGroupCollapsed?: (groupId: string) => void;
  onUpdateGroup?: (
    groupId: string,
    patch: Partial<Pick<BrowserTabGroupRecord, "title" | "color">>,
  ) => void;
  onAssignTabToGroup?: (tabId: string, groupId: string | null) => void;
  onUngroup?: (groupId: string) => void;
  onCloseGroup?: (groupId: string) => void;
  onToggleTabMuted?: (tabId: string) => void;
}

function useAutoScrollActiveTab(params: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  activeTabId: string;
  axis: "horizontal" | "vertical";
  isVisible: boolean;
  layoutKey?: string | boolean;
}) {
  const { containerRef, activeTabId, axis, isVisible, layoutKey } = params;
  const didInitialScrollRef = useRef(false);
  const prevVisibleRef = useRef(isVisible);
  const prevLayoutKeyRef = useRef(layoutKey);

  useEffect(() => {
    if (!isVisible) {
      prevVisibleRef.current = false;
      return;
    }

    const becameVisible = !prevVisibleRef.current;
    const layoutChanged = prevLayoutKeyRef.current !== layoutKey;
    const mode: "center" | "nearest" =
      !didInitialScrollRef.current || becameVisible || layoutChanged ? "center" : "nearest";

    prevVisibleRef.current = true;
    prevLayoutKeyRef.current = layoutKey;

    const performScroll = (): boolean => {
      const container = containerRef.current;
      if (!container) return false;
      const containerSize = axis === "horizontal" ? container.clientWidth : container.clientHeight;
      if (containerSize <= 0) return false;

      const tabs = container.querySelectorAll<HTMLElement>("[data-tab-id]");
      let targetEl: HTMLElement | null = null;
      for (let i = 0; i < tabs.length; i += 1) {
        if (tabs[i].getAttribute("data-tab-id") === activeTabId) {
          targetEl = tabs[i];
          break;
        }
      }
      if (!targetEl) return false;

      const containerRect = container.getBoundingClientRect();
      const itemRect = targetEl.getBoundingClientRect();
      const nextOffset = computeTabBarScrollOffset({
        containerSize,
        containerScroll: axis === "horizontal" ? container.scrollLeft : container.scrollTop,
        containerScrollSize: axis === "horizontal" ? container.scrollWidth : container.scrollHeight,
        itemStartRelative:
          axis === "horizontal"
            ? itemRect.left - containerRect.left
            : itemRect.top - containerRect.top,
        itemSize: axis === "horizontal" ? itemRect.width : itemRect.height,
        mode,
      });

      if (nextOffset !== null) {
        if (axis === "horizontal") {
          container.scrollLeft = nextOffset;
        } else {
          container.scrollTop = nextOffset;
        }
      }
      didInitialScrollRef.current = true;
      return true;
    };

    let timerId: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      if (!performScroll()) {
        timerId = window.setTimeout(() => {
          performScroll();
        }, 60);
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [containerRef, activeTabId, axis, isVisible, layoutKey]);
}

function BrowserTabIcon({
  tab,
  isActive,
  onToggleMute,
  isEn,
}: {
  tab: BrowserTabRecord;
  isActive: boolean;
  onToggleMute?: (tabId: string) => void;
  isEn?: boolean;
}) {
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
  if ((tab.muted || tab.isPlayingAudio) && !isNewTabUrl(tab.url)) {
    const icon = tab.muted ? (
      <VolumeX
        className={`h-3.5 w-3.5 shrink-0 ${
          isIncog && isActive ? "text-amber-300" : "text-slate-400"
        }`}
      />
    ) : (
      <Volume2
        className={`h-3.5 w-3.5 shrink-0 animate-pulse ${
          isIncog && isActive ? "text-amber-300" : "text-emerald-500"
        }`}
      />
    );
    if (!onToggleMute) return icon;
    return (
      <span
        role="button"
        tabIndex={-1}
        title={
          tab.muted
            ? isEn
              ? "Click to unmute tab"
              : "点击取消静音"
            : isEn
              ? "Playing audio — click to mute"
              : "正在播放音频 — 点击静音"
        }
        onClick={(e) => {
          e.stopPropagation();
          onToggleMute(tab.id);
        }}
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
      >
        {icon}
      </span>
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
  groups = [],
  activeTabId,
  isEn,
  isVisible = true,
  selectedTabIds = [],
  onSelectTab,
  onTabClick,
  onClearSelectedTabs,
  onOpenSelectedExternal,
  onPackSelectedToAi,
  onCloseTab,
  onOpenNewTab,
  onOpenContextMenu,
  onChangeLayout,
  onDropUrlOnTab,
  onDropUrlInsertAt,
  onReorderTab,
  onToggleGroupCollapsed,
  onUpdateGroup,
  onAssignTabToGroup,
  onUngroup,
  onCloseGroup,
  onToggleTabMuted,
}: SharedTabBarProps) {
  const [dropTarget, setDropTarget] = useState<TabDropTarget>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<{ groupId: string; x: number; y: number } | null>(
    null,
  );
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const selectedSet = new Set(selectedTabIds);
  const canDropUrl = Boolean(onDropUrlOnTab || onDropUrlInsertAt);
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const editingGroupRecord = editingGroup ? groupMap.get(editingGroup.groupId) ?? null : null;

  useAutoScrollActiveTab({
    containerRef: tabListRef,
    activeTabId,
    axis: "horizontal",
    isVisible,
  });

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
      const draggedTab = fromIdx >= 0 ? tabs[fromIdx] : null;
      if (fromIdx >= 0) {
        const toIndex = fromIdx < insertIndex ? insertIndex - 1 : insertIndex;
        if (toIndex !== fromIdx) {
          onReorderTab(draggedId, toIndex);
        }
        // Dragging a tab onto a grouped tab assigns it to that group; dragging onto an ungrouped tab removes it from its group
        if (onAssignTabToGroup && draggedTab && !draggedTab.pinned && !tab.pinned) {
          const targetGroupId = tab.groupId ?? null;
          if ((draggedTab.groupId ?? null) !== targetGroupId) {
            onAssignTabToGroup(draggedId, targetGroupId);
          }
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
        ref={tabListRef}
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
            const draggedTab = fromIdx >= 0 ? tabs[fromIdx] : null;
            if (onAssignTabToGroup && draggedTab?.groupId) {
              onAssignTabToGroup(draggedId, null);
            }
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
        {(() => {
          const seenGroups = new Set<string>();
          return tabs.map((tab, idx) => {
            const tabGroup = !tab.pinned && tab.groupId ? groupMap.get(tab.groupId) ?? null : null;
            const isFirstOfGroup = Boolean(tabGroup && !seenGroups.has(tabGroup.id));
            if (tabGroup && isFirstOfGroup) {
              seenGroups.add(tabGroup.id);
            }
            const groupMemberCount = tabGroup
              ? tabs.filter((t) => t.groupId === tabGroup.id && !t.pinned).length
              : 0;
            const groupColors = tabGroup ? GROUP_COLOR_TOKENS[tabGroup.color] || GROUP_COLOR_TOKENS.blue : null;
            const isHiddenByCollapse = Boolean(tabGroup?.collapsed && tab.id !== activeTabId);
            const isActive = tab.id === activeTabId;
            const isMultiSelected = selectedSet.has(tab.id);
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
            const isGroupDropHighlight = Boolean(
              tabGroup && dropTarget?.mode === "group" && dropTarget.groupId === tabGroup.id,
            );

            return (
              <React.Fragment key={tab.id}>
                {isFirstOfGroup && tabGroup && groupColors && (
                  <button
                    type="button"
                    onClick={() => onToggleGroupCollapsed?.(tabGroup.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingGroup({ groupId: tabGroup.id, x: e.clientX, y: e.clientY + 6 });
                    }}
                    onDragOver={(e) => {
                      if (!isTabDrag(e) || !onAssignTabToGroup) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = "move";
                      setDropTarget({ mode: "group", groupId: tabGroup.id });
                    }}
                    onDrop={(e) => {
                      const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
                      setDropTarget(null);
                      setDraggingTabId(null);
                      if (draggedId && onAssignTabToGroup) {
                        e.preventDefault();
                        e.stopPropagation();
                        onAssignTabToGroup(draggedId, tabGroup.id);
                      }
                    }}
                    title={
                      isEn
                        ? `${tabGroup.title} (${groupMemberCount}) — Click to collapse/expand, right-click to edit, drop tab to join`
                        : `${tabGroup.title}（${groupMemberCount} 个标签）— 点击折叠/展开，右键重命名/换色，拖入标签加入分组`
                    }
                    style={{
                      backgroundColor: groupColors.chipBg,
                      color: groupColors.chipText,
                      borderColor: isGroupDropHighlight ? groupColors.line : "transparent",
                    }}
                    className={`mb-1 flex h-[22px] shrink-0 items-center gap-1 rounded-md border px-2 text-[10.5px] font-semibold transition select-none hover:opacity-85 ${
                      isGroupDropHighlight ? "ring-2 ring-blue-400/70" : ""
                    }`}
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        tabGroup.id === AGENT_WORKSPACE_GROUP_ID ? "animate-pulse" : ""
                      }`}
                      style={{ backgroundColor: groupColors.dot }}
                    />
                    <span className="max-w-[84px] truncate">{tabGroup.title}</span>
                    {tabGroup.collapsed && (
                      <span className="rounded bg-black/10 px-1 text-[9.5px] leading-tight">
                        {groupMemberCount}
                      </span>
                    )}
                  </button>
                )}
                {!isHiddenByCollapse && (
                  <div
                    role="tab"
                    data-tab-id={tab.id}
                    aria-selected={isActive}
                    draggable
                    title={
                      showReplace
                        ? isEn
                          ? "Drop to replace this tab"
                          : "松开以替换当前标签页"
                        : `${buildTabTooltip(tab, label, isEn)}\n${
                            isEn
                              ? "Ctrl/Shift+Click to multi-select tabs"
                              : "Ctrl/Shift+点击可多选标签"
                          }`
                    }
                    onClick={(e) => {
                      if (onTabClick && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                        e.preventDefault();
                        onTabClick(tab.id, {
                          ctrlKey: e.ctrlKey,
                          metaKey: e.metaKey,
                          shiftKey: e.shiftKey,
                        });
                        return;
                      }
                      if (onTabClick) {
                        onTabClick(tab.id, { ctrlKey: false, metaKey: false, shiftKey: false });
                      } else {
                        onSelectTab(tab.id);
                      }
                    }}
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
                    style={
                      groupColors
                        ? { boxShadow: `inset 0 -2px 0 0 ${groupColors.line}` }
                        : undefined
                    }
                    className={`group relative flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-x border-t px-2 text-[11px] transition select-none ${
                      isPinned ? "max-w-[110px]" : "min-w-[82px] max-w-[168px]"
                    } ${draggingTabId === tab.id ? "opacity-50" : isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                      showReplace
                        ? "border-blue-500 bg-blue-50 font-medium text-blue-900 ring-2 ring-blue-400/70"
                        : isMultiSelected
                          ? "border-blue-500/80 bg-blue-500/15 font-medium text-blue-700 ring-1 ring-inset ring-blue-500/60"
                          : isActive
                            ? isIncog
                              ? "border-slate-700 bg-slate-800 font-medium text-slate-100"
                              : "border-slate-200/90 bg-white font-medium text-slate-900"
                            : isIncog
                              ? "border-transparent bg-slate-700/15 text-slate-700 hover:bg-slate-700/25"
                              : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
                    }`}
                  >
                    {isMultiSelected && (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm bg-blue-500 text-white"
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    )}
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
                    <BrowserTabIcon tab={tab} isActive={isActive} onToggleMute={onToggleTabMuted} isEn={isEn} />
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
                )}
              </React.Fragment>
            );
          });
        })()}
      </div>

      {editingGroup && editingGroupRecord && (
        <TabGroupEditorPopover
          group={editingGroupRecord}
          x={editingGroup.x}
          y={editingGroup.y}
          isEn={isEn}
          onClose={() => setEditingGroup(null)}
          onUpdate={onUpdateGroup}
          onUngroup={onUngroup}
          onCloseGroup={onCloseGroup}
        />
      )}

      <div className="mb-1 flex shrink-0 items-center gap-0.5">
        {selectedTabIds.length > 0 && onOpenSelectedExternal && (
          <div className="mr-1 flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-blue-600">
            <button
              type="button"
              onClick={onOpenSelectedExternal}
              title={
                isEn
                  ? `Open ${selectedTabIds.length} selected tabs in external browser`
                  : `在外部浏览器打开选中的 ${selectedTabIds.length} 个标签`
              }
              className="inline-flex items-center gap-1 hover:text-blue-700"
            >
              <ExternalLink className="h-3 w-3" />
              <span>
                {isEn ? `External (${selectedTabIds.length})` : `外部打开 (${selectedTabIds.length})`}
              </span>
            </button>
            {onPackSelectedToAi && (
              <button
                type="button"
                onClick={onPackSelectedToAi}
                title={
                  isEn
                    ? `Pack ${selectedTabIds.length} selected tabs as AI research context`
                    : `将选中的 ${selectedTabIds.length} 个标签打包为 AI 跨页研究上下文`
                }
                className="inline-flex items-center gap-1 border-l border-blue-500/30 pl-1.5 hover:text-indigo-700"
              >
                <span>{isEn ? "Pack AI" : "打包发AI"}</span>
              </button>
            )}
            {onClearSelectedTabs && (
              <button
                type="button"
                onClick={onClearSelectedTabs}
                title={isEn ? "Clear selection" : "取消多选"}
                className="rounded p-0.5 text-blue-500 hover:bg-blue-500/15 hover:text-blue-700"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={(e) =>
            e.ctrlKey || e.metaKey
              ? onOpenNewTab(undefined, { forceNew: true, fromCtrlClick: true })
              : onOpenNewTab()
          }
          title={isEn ? "New tab (Ctrl/Cmd+Click to open in background)" : "新建标签页（Ctrl/Cmd+点击按设置后台打开）"}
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
  groups = [],
  pinnedTabs,
  regularTabs,
  activeTabId,
  isEn,
  isVisible = true,
  selectedTabIds = [],
  isNativeEngine,
  collapsed,
  onToggleCollapsed,
  onSelectTab,
  onTabClick,
  onClearSelectedTabs,
  onOpenSelectedExternal,
  onPackSelectedToAi,
  onCloseTab,
  onOpenNewTab,
  onOpenContextMenu,
  onChangeLayout,
  onDropUrlOnTab,
  onDropUrlInsertAt,
  onReorderTab,
  onToggleGroupCollapsed,
  onUpdateGroup,
  onAssignTabToGroup,
  onUngroup,
  onCloseGroup,
  onToggleTabMuted,
}: VerticalTabSidebarProps) {
  const [dropTarget, setDropTarget] = useState<TabDropTarget>(null);
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<{ groupId: string; x: number; y: number } | null>(
    null,
  );
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const selectedSet = new Set(selectedTabIds);
  const canDropUrl = Boolean(onDropUrlOnTab || onDropUrlInsertAt);
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const editingGroupRecord = editingGroup ? groupMap.get(editingGroup.groupId) ?? null : null;

  useAutoScrollActiveTab({
    containerRef: tabListRef,
    activeTabId,
    axis: "vertical",
    isVisible,
    layoutKey: collapsed,
  });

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
      const draggedTab = fromIdx >= 0 ? tabs[fromIdx] : null;
      if (fromIdx >= 0) {
        const toIndex = fromIdx < insertIndex ? insertIndex - 1 : insertIndex;
        if (toIndex !== fromIdx) {
          onReorderTab(draggedId, toIndex);
        }
        if (onAssignTabToGroup && draggedTab && !draggedTab.pinned && !tab.pinned) {
          const targetGroupId = tab.groupId ?? null;
          if ((draggedTab.groupId ?? null) !== targetGroupId) {
            onAssignTabToGroup(draggedId, targetGroupId);
          }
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
          onClick={(e) =>
            e.ctrlKey || e.metaKey
              ? onOpenNewTab(undefined, { forceNew: true, fromCtrlClick: true })
              : onOpenNewTab()
          }
          title={isEn ? "New tab (Ctrl/Cmd+Click to open in background)" : "新建标签页（Ctrl/Cmd+点击按设置后台打开）"}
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
        ref={tabListRef}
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
            const draggedTab = fromIdx >= 0 ? tabs[fromIdx] : null;
            if (onAssignTabToGroup && draggedTab?.groupId) {
              onAssignTabToGroup(draggedId, null);
            }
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
              const isMultiSelected = selectedSet.has(tab.id);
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
                  data-tab-id={tab.id}
                  aria-selected={isActive}
                  draggable
                  title={
                    showReplace
                      ? isEn
                        ? "Drop to replace this tab"
                        : "松开以替换当前标签页"
                      : `${buildTabTooltip(tab, label, isEn)}\n${
                          isEn ? "Ctrl/Shift+Click to multi-select" : "Ctrl/Shift+点击可多选标签"
                        }`
                  }
                  onClick={(e) => {
                    if (onTabClick && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                      e.preventDefault();
                      onTabClick(tab.id, {
                        ctrlKey: e.ctrlKey,
                        metaKey: e.metaKey,
                        shiftKey: e.shiftKey,
                      });
                      return;
                    }
                    if (onTabClick) {
                      onTabClick(tab.id, { ctrlKey: false, metaKey: false, shiftKey: false });
                    } else {
                      onSelectTab(tab.id);
                    }
                  }}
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
                      : isMultiSelected
                        ? "border-blue-500/80 bg-blue-500/15 font-medium text-blue-700 ring-1 ring-inset ring-blue-500/60"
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
                  <BrowserTabIcon tab={tab} isActive={isActive} onToggleMute={onToggleTabMuted} isEn={isEn} />
                  {!collapsed && <span className="truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        )}

        {(() => {
          const seenGroups = new Set<string>();
          return regularTabs.map((tab, rIdx) => {
            const tabGroup = tab.groupId ? groupMap.get(tab.groupId) ?? null : null;
            const isFirstOfGroup = Boolean(tabGroup && !seenGroups.has(tabGroup.id));
            if (tabGroup && isFirstOfGroup) {
              seenGroups.add(tabGroup.id);
            }
            const groupMemberCount = tabGroup
              ? regularTabs.filter((t) => t.groupId === tabGroup.id).length
              : 0;
            const groupColors = tabGroup
              ? GROUP_COLOR_TOKENS[tabGroup.color] || GROUP_COLOR_TOKENS.blue
              : null;
            const isHiddenByCollapse = Boolean(tabGroup?.collapsed && tab.id !== activeTabId);
            const isGroupDropHighlight = Boolean(
              tabGroup && dropTarget?.mode === "group" && dropTarget.groupId === tabGroup.id,
            );
            const isActive = tab.id === activeTabId;
            const isMultiSelected = selectedSet.has(tab.id);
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
              <React.Fragment key={tab.id}>
                {isFirstOfGroup && tabGroup && groupColors && (
                  <button
                    type="button"
                    onClick={() => onToggleGroupCollapsed?.(tabGroup.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingGroup({ groupId: tabGroup.id, x: e.clientX, y: e.clientY + 6 });
                    }}
                    onDragOver={(e) => {
                      if (!isTabDrag(e) || !onAssignTabToGroup) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = "move";
                      setDropTarget({ mode: "group", groupId: tabGroup.id });
                    }}
                    onDrop={(e) => {
                      const draggedId = e.dataTransfer.getData(TAB_DRAG_MIME) || draggingTabId;
                      setDropTarget(null);
                      setDraggingTabId(null);
                      if (draggedId && onAssignTabToGroup) {
                        e.preventDefault();
                        e.stopPropagation();
                        onAssignTabToGroup(draggedId, tabGroup.id);
                      }
                    }}
                    title={
                      isEn
                        ? `${tabGroup.title} (${groupMemberCount}) — Click to collapse/expand, right-click to edit, drop tab to join`
                        : `${tabGroup.title}（${groupMemberCount} 个标签）— 点击折叠/展开，右键编辑，拖入标签加入分组`
                    }
                    style={{
                      backgroundColor: groupColors.chipBg,
                      color: groupColors.chipText,
                      borderColor: isGroupDropHighlight ? groupColors.line : "transparent",
                    }}
                    className={`mt-0.5 flex items-center rounded-md border text-[10.5px] font-semibold transition select-none hover:opacity-85 ${
                      collapsed ? "mx-auto h-6 w-7 justify-center px-0" : "gap-1.5 px-2 py-1"
                    } ${isGroupDropHighlight ? "ring-2 ring-blue-400/70" : ""}`}
                  >
                    {!collapsed &&
                      (tabGroup.collapsed ? (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      ))}
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        tabGroup.id === AGENT_WORKSPACE_GROUP_ID ? "animate-pulse" : ""
                      }`}
                      style={{ backgroundColor: groupColors.dot }}
                    />
                    {!collapsed && (
                      <>
                        <span className="min-w-0 flex-1 truncate text-left">{tabGroup.title}</span>
                        <span className="rounded bg-black/10 px-1 text-[9.5px] leading-tight">
                          {groupMemberCount}
                        </span>
                      </>
                    )}
                  </button>
                )}
                {!isHiddenByCollapse && (
                  <div
                    role="tab"
                    data-tab-id={tab.id}
                    aria-selected={isActive}
                    draggable
                    title={
                      showReplace
                        ? isEn
                          ? "Drop to replace this tab"
                          : "松开以替换当前标签页"
                        : `${buildTabTooltip(tab, label, isEn)}\n${
                            isEn
                              ? "Ctrl/Shift+Click to multi-select tabs"
                              : "Ctrl/Shift+点击可多选标签"
                          }`
                    }
                    onClick={(e) => {
                      if (onTabClick && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                        e.preventDefault();
                        onTabClick(tab.id, {
                          ctrlKey: e.ctrlKey,
                          metaKey: e.metaKey,
                          shiftKey: e.shiftKey,
                        });
                        return;
                      }
                      if (onTabClick) {
                        onTabClick(tab.id, { ctrlKey: false, metaKey: false, shiftKey: false });
                      } else {
                        onSelectTab(tab.id);
                      }
                    }}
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
                    style={
                      groupColors
                        ? { boxShadow: `inset 3px 0 0 0 ${groupColors.line}` }
                        : undefined
                    }
                    className={`group relative flex cursor-pointer items-center rounded-lg border transition ${
                      collapsed ? "mx-auto h-8 w-8 justify-center" : tabGroup ? "ml-1.5 gap-2 px-2 py-1.5" : "gap-2 px-2 py-1.5"
                    } ${draggingTabId === tab.id ? "opacity-50" : isSleeping ? "opacity-65 hover:opacity-95" : ""} ${
                      showReplace
                        ? "border-blue-500 bg-blue-50 text-blue-900 ring-2 ring-blue-400/70"
                        : isMultiSelected
                          ? "border-blue-500/80 bg-blue-500/15 text-blue-700 ring-1 ring-inset ring-blue-500/60"
                          : isActive
                            ? isIncog
                              ? "border-slate-700 bg-slate-800 text-slate-100 shadow-2xs"
                              : "border-slate-200/90 bg-white text-slate-900 shadow-2xs"
                            : isIncog
                              ? "border-transparent bg-slate-700/10 text-slate-700 hover:bg-slate-700/20"
                              : "border-transparent text-slate-600 hover:bg-white/65 hover:text-slate-900"
                    }`}
                  >
                    {isMultiSelected && !collapsed && (
                      <span
                        aria-hidden="true"
                        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm bg-blue-500 text-white"
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    )}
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
                    {isActive && !collapsed && !groupColors && (
                      <span
                        aria-hidden="true"
                        className={`absolute top-1.5 bottom-1.5 left-0.5 w-[2.5px] rounded-full ${
                          isIncog ? "bg-amber-400" : "bg-blue-500"
                        }`}
                      />
                    )}
                    <BrowserTabIcon tab={tab} isActive={isActive} onToggleMute={onToggleTabMuted} isEn={isEn} />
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
                )}
              </React.Fragment>
            );
          });
        })()}
      </div>

      {editingGroup && editingGroupRecord && (
        <TabGroupEditorPopover
          group={editingGroupRecord}
          x={editingGroup.x}
          y={editingGroup.y}
          isEn={isEn}
          onClose={() => setEditingGroup(null)}
          onUpdate={onUpdateGroup}
          onUngroup={onUngroup}
          onCloseGroup={onCloseGroup}
        />
      )}

      {selectedTabIds.length > 0 && onOpenSelectedExternal && (
        <div
          className={`flex shrink-0 items-center border-t border-blue-500/30 bg-blue-500/10 px-1.5 py-1 text-[10.5px] text-blue-600 ${
            collapsed ? "flex-col gap-1" : "justify-between gap-1"
          }`}
        >
          <button
            type="button"
            onClick={onOpenSelectedExternal}
            title={
              isEn
                ? `Open ${selectedTabIds.length} selected tabs in external browser`
                : `在外部浏览器打开选中的 ${selectedTabIds.length} 个标签`
            }
            className={`inline-flex items-center justify-center gap-1 rounded bg-blue-600 font-medium text-white transition hover:bg-blue-700 ${
              collapsed ? "h-6 w-7 px-0" : "flex-1 px-2 py-1"
            }`}
          >
            <ExternalLink className="h-3 w-3 shrink-0" />
            {!collapsed && (
              <span className="truncate">
                {isEn ? `External (${selectedTabIds.length})` : `外部打开 (${selectedTabIds.length})`}
              </span>
            )}
          </button>
          {onPackSelectedToAi && !collapsed && (
            <button
              type="button"
              onClick={onPackSelectedToAi}
              title={
                isEn
                  ? `Pack ${selectedTabIds.length} selected tabs as AI research context`
                  : `将选中的 ${selectedTabIds.length} 个标签打包为 AI 跨页研究上下文`
              }
              className="inline-flex shrink-0 items-center justify-center rounded bg-indigo-600 px-2 py-1 font-medium text-white transition hover:bg-indigo-700"
            >
              {isEn ? "AI" : "发AI"}
            </button>
          )}
          {onClearSelectedTabs && (
            <button
              type="button"
              onClick={onClearSelectedTabs}
              title={isEn ? "Clear selection" : "取消多选"}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-blue-600 hover:bg-blue-500/15"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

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
