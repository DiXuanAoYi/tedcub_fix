import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export interface ProgressiveListFooterProps {
  visibleCount: number;
  totalCount: number;
  hiddenCount: number;
  nextStepCount: number;
  isExpanded: boolean;
  isZh: boolean;
  onShowMore: () => void;
  onShowAll?: () => void;
  onCollapse?: () => void;
  /** "more" (bottom load more) or "earlier" (top load earlier, e.g. timelines). */
  variant?: "more" | "earlier";
  compact?: boolean;
  className?: string;
}

export function ProgressiveListFooter({
  visibleCount,
  totalCount,
  hiddenCount,
  nextStepCount,
  isExpanded,
  isZh,
  onShowMore,
  onShowAll,
  onCollapse,
  variant = "more",
  compact = false,
  className = "",
}: ProgressiveListFooterProps) {
  if (hiddenCount <= 0 && !isExpanded) return null;

  if (variant === "earlier") {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/75 px-2.5 py-1.5 text-[11px] text-slate-500 ${className}`}
      >
        <span className="tabular-nums">
          {hiddenCount > 0
            ? isZh
              ? `前面已折叠 ${hiddenCount} 步（共 ${totalCount} 步）`
              : `${hiddenCount} earlier step(s) collapsed (${totalCount} total)`
            : isZh
              ? `已展开全部 ${totalCount} 步`
              : `Showing all ${totalCount} steps`}
        </span>
        <div className="flex items-center gap-1.5">
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={onShowMore}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200/80 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 transition hover:bg-slate-100"
            >
              <ChevronUp className="h-3 w-3" />
              <span>
                {isZh ? `加载更早 ${nextStepCount} 步` : `Load ${nextStepCount} earlier`}
              </span>
            </button>
          )}
          {hiddenCount > nextStepCount && onShowAll && (
            <button
              type="button"
              onClick={onShowAll}
              className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800"
            >
              {isZh ? "展开全部" : "Show all"}
            </button>
          )}
          {isExpanded && onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800"
            >
              {isZh ? "仅看最近" : "Latest only"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 ${
        compact ? "px-2.5 py-1.5 text-[11px]" : "px-3 py-2 text-[11.5px]"
      } text-slate-500 ${className}`}
    >
      <span className="tabular-nums">
        {isZh
          ? `已显示 ${visibleCount} / ${totalCount}`
          : `Showing ${visibleCount} of ${totalCount}`}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={onShowMore}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronDown className="h-3 w-3" />
            <span>
              {isZh
                ? hiddenCount <= nextStepCount
                  ? `展开剩余 ${hiddenCount} 条`
                  : `加载更多 +${nextStepCount}`
                : hiddenCount <= nextStepCount
                  ? `Show remaining ${hiddenCount}`
                  : `Load +${nextStepCount} more`}
            </span>
          </button>
        )}
        {hiddenCount > nextStepCount && onShowAll && (
          <button
            type="button"
            onClick={onShowAll}
            className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
          >
            {isZh ? `全部 (${totalCount})` : `All (${totalCount})`}
          </button>
        )}
        {isExpanded && onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
          >
            <ChevronUp className="h-3 w-3" />
            <span>{isZh ? "收起" : "Less"}</span>
          </button>
        )}
      </div>
    </div>
  );
}
