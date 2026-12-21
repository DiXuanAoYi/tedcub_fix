import React from "react";
import { ExternalLink, Pin, PinOff, Plus, Trash2, X } from "lucide-react";
import { isNewTabUrl, type BrowserTabRecord } from "../../utils/browser-tabs";

interface BrowserTabContextMenuProps {
  x: number;
  y: number;
  tab: BrowserTabRecord;
  isEn: boolean;
  onCloseMenu: () => void;
  onNewTab: () => void;
  onTogglePin: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function BrowserTabContextMenu({
  x,
  y,
  tab,
  isEn,
  onCloseMenu,
  onNewTab,
  onTogglePin,
  onCloseOthers,
  onCloseTab,
}: BrowserTabContextMenuProps) {
  return (
    <div
      style={{
        left: Math.min(x, window.innerWidth - 180),
        top: Math.min(y, window.innerHeight - 180),
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-[100] w-44 rounded-lg border border-slate-200 bg-white py-1 text-[11.5px] text-slate-700 shadow-lg"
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
      {!isNewTabUrl(tab.url) && (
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
      )}
      <div className="my-1 border-t border-slate-100" />
      <button
        type="button"
        onClick={() => {
          onCloseOthers(tab.id);
          onCloseMenu();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
      >
        <X className="h-3.5 w-3.5 text-slate-400" />
        <span>{isEn ? "Close Other Tabs" : "关闭其他标签"}</span>
      </button>
      {!tab.pinned && (
        <button
          type="button"
          onClick={() => {
            onCloseTab(tab.id);
            onCloseMenu();
          }}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{isEn ? "Close Tab" : "关闭此标签"}</span>
        </button>
      )}
    </div>
  );
}
