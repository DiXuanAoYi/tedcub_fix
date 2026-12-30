import React, { useMemo, useState } from "react";
import { Layers, Search, X } from "lucide-react";
import { extractBrowserHostLabel, isNewTabUrl, type BrowserTabRecord } from "../../utils/browser-tabs";

interface BrowserTabSearchModalProps {
  open: boolean;
  isEn: boolean;
  tabs: BrowserTabRecord[];
  activeTabId: string;
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
}

export function BrowserTabSearchModal({
  open,
  isEn,
  tabs,
  activeTabId,
  onClose,
  onSelectTab,
  onCloseTab,
}: BrowserTabSearchModalProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tabs;
    return tabs.filter(
      (t) =>
        (t.title || "").toLowerCase().includes(q) ||
        (t.url || "").toLowerCase().includes(q),
    );
  }, [tabs, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-start justify-center bg-slate-900/35 pt-20 backdrop-blur-[1px]"
      onMouseDown={onClose}
    >
      <div
        data-tedcub-cutout="true"
        className="w-full max-w-md overflow-hidden rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-indigo-500" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && filtered[activeIdx]) {
                e.preventDefault();
                onSelectTab(filtered[activeIdx].id);
                onClose();
              }
            }}
            placeholder={isEn ? "Search open tabs (Ctrl+Shift+A)…" : "搜索已打开标签页 (Ctrl+Shift+A)…"}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-slate-800 outline-none"
          />
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto py-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-[11.5px] text-slate-400">
              {isEn ? "No matching tabs" : "没有匹配的标签页"}
            </div>
          ) : (
            filtered.map((tab, idx) => {
              const isCurrent = tab.id === activeTabId;
              const isSelected = idx === activeIdx;
              return (
                <div
                  key={tab.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  className={`flex items-center gap-2 px-3 py-2 text-left transition ${
                    isSelected ? "bg-indigo-50" : "hover:bg-slate-50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTab(tab.id);
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <Layers
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isCurrent ? "text-indigo-600" : "text-slate-400"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-medium text-slate-800">
                        {tab.title || extractBrowserHostLabel(tab.url, isEn)}
                        {isCurrent && (
                          <span className="ml-1.5 rounded bg-indigo-100 px-1 py-0.2 text-[9px] text-indigo-700">
                            {isEn ? "Active" : "当前"}
                          </span>
                        )}
                      </div>
                      {!isNewTabUrl(tab.url) && (
                        <div className="truncate font-mono text-[10px] text-slate-400">
                          {tab.url}
                        </div>
                      )}
                    </div>
                  </button>
                  {!tab.pinned && (
                    <button
                      type="button"
                      onClick={() => onCloseTab(tab.id)}
                      title={isEn ? "Close tab" : "关闭标签"}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
