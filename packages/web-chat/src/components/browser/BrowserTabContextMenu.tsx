import React from "react";
import {
  Columns2,
  Copy,
  CopyPlus,
  ExternalLink,
  Moon,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { isNewTabUrl, type BrowserTabRecord } from "../../utils/browser-tabs";

interface BrowserTabContextMenuProps {
  x: number;
  y: number;
  tab: BrowserTabRecord;
  isActive: boolean;
  isEn: boolean;
  hasTabsToRight?: boolean;
  hasOtherUnpinnedTabs?: boolean;
  hasSleepableBackground?: boolean;
  isSplitActive?: boolean;
  onCloseMenu: () => void;
  onNewTab: () => void;
  onReloadTab: (tabId: string) => void;
  onDuplicateTab?: (tabId: string) => void;
  onToggleMute?: (tabId: string) => void;
  onOpenInSplit?: (tabId: string) => void;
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
  isActive,
  isEn,
  hasTabsToRight = false,
  hasOtherUnpinnedTabs = false,
  hasSleepableBackground = true,
  isSplitActive = false,
  onCloseMenu,
  onNewTab,
  onReloadTab,
  onDuplicateTab,
  onToggleMute,
  onOpenInSplit,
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

  return (
    <div
      style={{
        left: Math.min(x, window.innerWidth - 224),
        top: Math.min(y, window.innerHeight - 360),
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
          <a
            href={tab.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onCloseMenu}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Open Externally" : "在外部浏览器打开"}</span>
          </a>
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
