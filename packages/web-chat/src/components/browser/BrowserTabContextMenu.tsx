import React from "react";
import {
  CheckSquare,
  Columns2,
  Copy,
  CopyPlus,
  ExternalLink,
  FolderMinus,
  FolderPlus,
  Moon,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  isNewTabUrl,
  type BrowserTabGroupColor,
  type BrowserTabGroupRecord,
  type BrowserTabRecord,
} from "../../utils/browser-tabs";

const GROUP_DOT_HEX: Record<BrowserTabGroupColor, string> = {
  blue: "#3b82f6",
  emerald: "#10b981",
  amber: "#f59e0b",
  rose: "#f43f5e",
  violet: "#8b5cf6",
  cyan: "#06b6d4",
  slate: "#64748b",
};

interface BrowserTabContextMenuProps {
  x: number;
  y: number;
  tab: BrowserTabRecord;
  groups?: BrowserTabGroupRecord[];
  isActive: boolean;
  isEn: boolean;
  hasTabsToRight?: boolean;
  hasOtherUnpinnedTabs?: boolean;
  hasSleepableBackground?: boolean;
  isSplitActive?: boolean;
  isMultiSelected?: boolean;
  selectedTabCount?: number;
  onCloseMenu: () => void;
  onNewTab: () => void;
  onReloadTab: (tabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
  onToggleMute?: (tabId: string) => void;
  onOpenInSplit?: (tabId: string) => void;
  onToggleSelectTab?: (tabId: string) => void;
  onOpenExternalBrowser?: (tabId: string, useSelectedBatch: boolean) => void;
  onCreateGroupForTab?: (tabId: string) => void;
  onAssignTabToGroup?: (tabId: string, groupId: string | null) => void;
  onCopyUrl: (url: string) => void;
  onTogglePin: (tabId: string) => void;
  onSleepTab: (tabId: string, level: "light" | "deep") => void;
  onSleepAllBackground: () => void;
  onWakeTab: (tabId: string) => void;
  onCloseRight?: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function BrowserTabContextMenu({
  x,
  y,
  tab,
  groups = [],
  isActive,
  isEn,
  hasTabsToRight = false,
  hasOtherUnpinnedTabs = false,
  hasSleepableBackground = true,
  isSplitActive = false,
  isMultiSelected = false,
  selectedTabCount = 0,
  onCloseMenu,
  onNewTab,
  onReloadTab,
  onDuplicateTab,
  onToggleMute,
  onOpenInSplit,
  onToggleSelectTab,
  onOpenExternalBrowser,
  onCreateGroupForTab,
  onAssignTabToGroup,
  onCopyUrl,
  onTogglePin,
  onSleepTab,
  onSleepAllBackground,
  onWakeTab,
  onCloseRight,
  onCloseOthers,
  onCloseTab,
}: BrowserTabContextMenuProps) {
  const isBlank = isNewTabUrl(tab.url);
  const sleepLevel = tab.sleepLevel || "awake";
  const isSleeping = sleepLevel !== "awake";
  const otherGroups = groups.filter((g) => g.id !== tab.groupId);

  return (
    <div
      data-tedcub-cutout="true"
      style={{
        left: Math.min(x, window.innerWidth - 230),
        top: Math.min(y, window.innerHeight - 420),
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-[100] w-54 rounded-lg border border-slate-200 bg-white py-1 text-[11.5px] text-slate-700 shadow-lg"
    >
      <button
        type="button"
        onClick={() => {
          onCloseMenu();
          onNewTab();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        <Plus className="h-3.5 w-3.5 text-slate-400" />
        <span>{isEn ? "New Tab" : "新建标签页"}</span>
      </button>
      {!isBlank && (
        <button
          type="button"
          onClick={() => {
            onReloadTab(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
        >
          <RefreshCw className="h-3.5 w-3.5 text-slate-400" />
          <span>{isEn ? "Reload Tab" : "重新加载"}</span>
        </button>
      )}
      {!isBlank && onDuplicateTab && (
        <button
          type="button"
          onClick={() => {
            onDuplicateTab(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
        >
          <CopyPlus className="h-3.5 w-3.5 text-slate-400" />
          <span>{isEn ? "Duplicate Tab" : "复制当前标签"}</span>
        </button>
      )}
      {!isBlank && onToggleMute && (
        <button
          type="button"
          onClick={() => {
            onToggleMute(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
        >
          {tab.muted ? (
            <>
              <Volume2 className="h-3.5 w-3.5 text-slate-400" />
              <span>{isEn ? "Unmute Tab" : "取消静音"}</span>
            </>
          ) : (
            <>
              <VolumeX className="h-3.5 w-3.5 text-slate-400" />
              <span>{isEn ? "Mute Tab" : "静音此标签"}</span>
            </>
          )}
        </button>
      )}
      {!isBlank && onOpenInSplit && (
        <button
          type="button"
          onClick={() => {
            onOpenInSplit(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
        >
          <Columns2 className="h-3.5 w-3.5 text-indigo-500" />
          <span>
            {isSplitActive
              ? isEn
                ? "Show in Split Pane"
                : "在分屏窗格打开"
              : isEn
                ? "Open in Split View"
                : "在分屏窗格打开"}
          </span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onTogglePin(tab.id);
          onCloseMenu();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        {tab.pinned ? (
          <>
            <PinOff className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Unpin Tab" : "取消固定"}</span>
          </>
        ) : (
          <>
            <Pin className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Pin Tab" : "固定标签"}</span>
          </>
        )}
      </button>
      {onToggleSelectTab && (
        <button
          type="button"
          onClick={() => {
            onToggleSelectTab(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
        >
          {isMultiSelected ? (
            <>
              <CheckSquare className="h-3.5 w-3.5 text-blue-500" />
              <span>{isEn ? "Remove from Multi-Select" : "取消多选此标签"}</span>
            </>
          ) : (
            <>
              <Square className="h-3.5 w-3.5 text-slate-400" />
              <span>{isEn ? "Add to Multi-Select" : "加入多选（批量发送）"}</span>
            </>
          )}
        </button>
      )}
      {!isBlank && (
        <>
          <button
            type="button"
            onClick={() => {
              onCopyUrl(tab.url);
              onCloseMenu();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <Copy className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Copy URL" : "复制网址"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onCloseMenu();
              if (onOpenExternalBrowser) {
                onOpenExternalBrowser(tab.id, false);
              } else {
                window.open(tab.url, "_blank", "noopener,noreferrer");
              }
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Open Externally" : "在外部浏览器打开"}</span>
          </button>
        </>
      )}
      {selectedTabCount > 1 && onOpenExternalBrowser && (
        <button
          type="button"
          onClick={() => {
            onCloseMenu();
            onOpenExternalBrowser(tab.id, true);
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-medium text-blue-600 hover:bg-blue-50"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>
            {isEn
              ? `Open ${selectedTabCount} Selected Externally`
              : `在外部浏览器打开选中的 ${selectedTabCount} 个标签`}
          </span>
        </button>
      )}

      {!tab.pinned && (onCreateGroupForTab || onAssignTabToGroup) && (
        <>
          <div className="my-1 border-t border-slate-100" />
          {onCreateGroupForTab && (
            <button
              type="button"
              onClick={() => {
                onCreateGroupForTab(tab.id);
                onCloseMenu();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
            >
              <FolderPlus className="h-3.5 w-3.5 text-blue-500" />
              <span>{isEn ? "Add Tab to New Group" : "添加到新分组"}</span>
            </button>
          )}
          {onAssignTabToGroup && otherGroups.length > 0 && (
            <div className="px-3 py-1">
              <div className="mb-1 text-[10px] font-medium text-slate-400">
                {isEn ? "Move to Group" : "移入已有分组"}
              </div>
              <div className="flex flex-wrap gap-1">
                {otherGroups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => {
                      onAssignTabToGroup(tab.id, grp.id);
                      onCloseMenu();
                    }}
                    className="inline-flex max-w-[110px] items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 text-[10.5px] hover:bg-slate-100"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: GROUP_DOT_HEX[grp.color] || GROUP_DOT_HEX.blue }}
                    />
                    <span className="truncate">{grp.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {onAssignTabToGroup && tab.groupId && (
            <button
              type="button"
              onClick={() => {
                onAssignTabToGroup(tab.id, null);
                onCloseMenu();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-amber-600 hover:bg-amber-50"
            >
              <FolderMinus className="h-3.5 w-3.5" />
              <span>{isEn ? "Remove from Group" : "移出当前分组"}</span>
            </button>
          )}
        </>
      )}

      <div className="my-1 border-t border-slate-100" />

      {isSleeping ? (
        <button
          type="button"
          onClick={() => {
            onWakeTab(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-indigo-600 hover:bg-indigo-50"
        >
          <Sun className="h-3.5 w-3.5" />
          <span>{isEn ? "Wake Tab Now" : "立即唤醒"}</span>
        </button>
      ) : (
        !isBlank &&
        !isActive && (
          <button
            type="button"
            onClick={() => {
              onSleepTab(tab.id, "light");
              onCloseMenu();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-indigo-600 hover:bg-indigo-50"
          >
            <Moon className="h-3.5 w-3.5" />
            <span>{isEn ? "Sleep This Tab" : "休眠此标签"}</span>
          </button>
        )
      )}
      {!isBlank && !isActive && sleepLevel !== "deep" && (
        <button
          type="button"
          onClick={() => {
            onSleepTab(tab.id, "deep");
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-slate-600 hover:bg-slate-100"
        >
          <Moon className="h-3.5 w-3.5 text-indigo-500" />
          <span>{isEn ? "Deep Unload (Free RAM)" : "深度卸载释放内存"}</span>
        </button>
      )}
      <button
        type="button"
        disabled={!hasSleepableBackground}
        title={
          hasSleepableBackground
            ? undefined
            : isEn
              ? "No active background tabs to sleep"
              : "当前没有可休眠的后台标签页"
        }
        onClick={() => {
          onSleepAllBackground();
          onCloseMenu();
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <span className="flex items-center gap-2">
          <Moon className="h-3.5 w-3.5 text-slate-400" />
          <span>{isEn ? "Sleep All Background" : "休眠全部后台标签"}</span>
        </span>
      </button>

      <div className="my-1 border-t border-slate-100" />
      {onCloseRight && (
        <button
          type="button"
          disabled={!hasTabsToRight}
          title={
            hasTabsToRight
              ? undefined
              : isEn
                ? "No closable unpinned tabs to the right"
                : "右侧没有可关闭的非固定标签"
          }
          onClick={() => {
            onCloseRight(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <span className="flex items-center gap-2">
            <X className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Close Tabs to the Right" : "关闭右侧标签"}</span>
          </span>
          {!hasTabsToRight && (
            <span className="text-[10px] text-slate-400">{isEn ? "None" : "无"}</span>
          )}
        </button>
      )}
      <button
        type="button"
        disabled={!hasOtherUnpinnedTabs}
        title={
          hasOtherUnpinnedTabs
            ? undefined
            : isEn
              ? "No other non-pinned tabs to close"
              : "没有其他可关闭的非固定标签"
        }
        onClick={() => {
          onCloseOthers(tab.id);
          onCloseMenu();
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        <span className="flex items-center gap-2">
          <X className="h-3.5 w-3.5 text-slate-400" />
          <span>{isEn ? "Close Other Tabs" : "关闭其他标签"}</span>
        </span>
        {!hasOtherUnpinnedTabs && (
          <span className="text-[10px] text-slate-400">{isEn ? "None" : "无"}</span>
        )}
      </button>
      <button
        type="button"
        disabled={Boolean(tab.pinned)}
        title={
          tab.pinned
            ? isEn
              ? "Unpin tab before closing"
              : "固定标签需先取消固定才可关闭"
            : undefined
        }
        onClick={() => {
          onCloseTab(tab.id);
          onCloseMenu();
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:opacity-45 disabled:hover:bg-transparent"
      >
        <span className="flex items-center gap-2">
          <Trash2 className="h-3.5 w-3.5" />
          <span>{isEn ? "Close Tab" : "关闭此标签"}</span>
        </span>
        {tab.pinned && (
          <span className="text-[10px] text-slate-400">{isEn ? "Pinned" : "已固定"}</span>
        )}
      </button>
    </div>
  );
}
