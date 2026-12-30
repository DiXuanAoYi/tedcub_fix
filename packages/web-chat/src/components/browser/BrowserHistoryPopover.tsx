import React, { useMemo, useState } from "react";
import { Clock, Trash2, X } from "lucide-react";
import {
  filterBrowserHistory,
  type BrowserHistoryEntry,
} from "../../utils/browser-history";
import { useHoverIntentPopover } from "./useHoverIntentPopover";
import { BrowserFloatingSurface } from "./BrowserFloatingSurface";
import { VirtualList } from "../VirtualList";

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

  const listHeight = Math.min(360, Math.max(54, filtered.length * 46));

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
        <BrowserFloatingSurface
          title={isEn ? "History" : "历史记录"}
          icon={<Clock className="h-3.5 w-3.5 text-indigo-500" />}
          badge={
            <span className="rounded-full bg-[var(--tc-surface-subtle)] px-1.5 py-0.2 text-[10px] font-medium opacity-70">
              {entries.length}
            </span>
          }
          headerActions={
            entries.length > 0 ? (
              <button
                type="button"
                onClick={onClearAll}
                title={isEn ? "Clear all history" : "清空全部历史记录"}
                className="rounded-md p-1 opacity-70 transition hover:bg-rose-500/10 hover:text-rose-500 hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null
          }
          onClose={onClose}
          searchQuery={query}
          onSearchChange={setQuery}
          searchPlaceholder={isEn ? "Search history…" : "搜索标题或网址…"}
        >
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-[11.5px] opacity-55">
              {entries.length === 0
                ? isEn
                  ? "No browsing history yet"
                  : "暂无浏览历史记录"
                : isEn
                  ? "No matching history entries"
                  : "没有匹配的历史记录"}
            </div>
          ) : (
            <VirtualList
              items={filtered}
              itemHeight={46}
              height={listHeight}
              getKey={(item) => item.url}
              renderItem={(item) => (
                <div className="group flex h-[46px] items-center gap-2 border-b border-[var(--tc-border)] px-3 transition hover:bg-[var(--tc-hover)]">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUrl(item.url);
                      onClose();
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[11.5px] font-medium">
                      {item.title || item.url}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] opacity-60">
                      <span className="truncate font-mono">{item.url}</span>
                      <span className="shrink-0">{formatVisitedTime(item.visitedAt, isEn)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveEntry(item.url)}
                    title={isEn ? "Remove entry" : "删除此条"}
                    className="shrink-0 rounded p-1 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
            />
          )}
        </BrowserFloatingSurface>
      )}
    </div>
  );
}
