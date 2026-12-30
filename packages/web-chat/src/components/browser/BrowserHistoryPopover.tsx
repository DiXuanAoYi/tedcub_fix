import React, { useMemo, useState } from "react";
import { Clock, Search, Trash2, X } from "lucide-react";
import {
  filterBrowserHistory,
  type BrowserHistoryEntry,
} from "../../utils/browser-history";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

interface BrowserHistoryPopoverProps {
  open: boolean;
  isEn: boolean;
  incognito: boolean;
  entries: BrowserHistoryEntry[];
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
  onRemoveEntry: (url: string) => void;
  onClearAll: () => void;
}

function formatVisitedTime(ts: number, isEn: boolean): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if (sameDay) return `${hh}:${mm}`;
    return isEn
      ? `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
      : `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  } catch {
    return "";
  }
}

export function BrowserHistoryPopover({
  open,
  isEn,
  incognito,
  entries,
  popoverRef,
  onToggle,
  onClose,
  onOpenUrl,
  onRemoveEntry,
  onClearAll,
}: BrowserHistoryPopoverProps) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => filterBrowserHistory(entries, query), [entries, query]);
  const hoverIntent = useHoverIntentPopover(open, onClose);

  return (
    <div
      ref={popoverRef}
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
      className="relative shrink-0"
    >
      <button
        type="button"
        onClick={onToggle}
        title={isEn ? "Browsing History" : "浏览历史记录"}
        aria-label={isEn ? "Browsing History" : "浏览历史记录"}
        className={`rounded-md p-1 transition ${
          open
            ? incognito
              ? "bg-slate-700 text-amber-300"
              : "bg-indigo-100 text-indigo-700"
            : incognito
              ? "text-slate-300 hover:bg-slate-700 hover:text-white"
              : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <Clock className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[90] pt-1.5">
        <div data-tedcub-cutout="true" className="flex max-h-[65vh] w-[340px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Clock className="h-3.5 w-3.5 text-indigo-500" />
              <span>{isEn ? "History" : "历史记录"}</span>
              <span className="rounded-full bg-slate-100 px-1.5 py-0.2 text-[10px] font-medium text-slate-500">
                {entries.length}
              </span>
            </div>
            <div className="flex items-center gap-1">
              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  title={isEn ? "Clear all history" : "清空全部历史记录"}
                  className="rounded-md p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                title={isEn ? "Close" : "关闭"}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="border-b border-slate-100 px-2.5 py-1.5">
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 focus-within:border-indigo-400 focus-within:bg-white">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isEn ? "Search history…" : "搜索标题或网址…"}
                autoFocus
                className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="px-4 py-8 text-center text-[11.5px] text-slate-400">
                {entries.length === 0
                  ? isEn
                    ? "No browsing history yet"
                    : "暂无浏览历史记录"
                  : isEn
                    ? "No matching history entries"
                    : "没有匹配的历史记录"}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <div
                    key={item.url}
                    className="group flex items-center gap-2 px-3 py-2 transition hover:bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenUrl(item.url);
                        onClose();
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-[11.5px] font-medium text-slate-800">
                        {item.title || item.url}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="truncate font-mono">{item.url}</span>
                        <span className="shrink-0">{formatVisitedTime(item.visitedAt, isEn)}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveEntry(item.url)}
                      title={isEn ? "Remove entry" : "删除此条"}
                      className="shrink-0 rounded p-1 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
