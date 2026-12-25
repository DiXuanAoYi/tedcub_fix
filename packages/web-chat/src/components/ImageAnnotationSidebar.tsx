import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Download,
  FileJson,
  Send,
  Trash2,
  X,
} from "lucide-react";
import type {
  ImageAnnotationItem,
  ImageAnnotationStatus,
} from "../utils/image-annotations";

export interface ImageAnnotationSidebarProps {
  annotations: ImageAnnotationItem[];
  naturalWidth: number;
  naturalHeight: number;
  hoveredId: string | null;
  selectedId: string | null;
  staleCount: number;
  sending: boolean;
  canSend: boolean;
  onHoverChange: (id: string | null) => void;
  onFocusItem: (item: ImageAnnotationItem) => void;
  onCycleStatus: (id: string) => void;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
  onMigrateStale: () => void;
  onSend: () => void;
  onDownloadPng: () => void;
  onCopyMarkdown: () => void;
  onExportJson: () => void;
  onClose: () => void;
  isEn: boolean;
}

export function ImageAnnotationSidebar({
  annotations,
  naturalWidth,
  naturalHeight,
  hoveredId,
  selectedId,
  staleCount,
  sending,
  canSend,
  onHoverChange,
  onFocusItem,
  onCycleStatus,
  onDeleteItem,
  onClearAll,
  onMigrateStale,
  onSend,
  onDownloadPng,
  onCopyMarkdown,
  onExportJson,
  onClose,
  isEn,
}: ImageAnnotationSidebarProps) {
  const [filter, setFilter] = useState<"all" | ImageAnnotationStatus>("all");

  const counts = useMemo(() => {
    let open = 0;
    let pending = 0;
    let resolved = 0;
    for (const a of annotations) {
      if (a.status === "resolved") resolved += 1;
      else if (a.status === "pending_review") pending += 1;
      else open += 1;
    }
    return { all: annotations.length, open, pending_review: pending, resolved };
  }, [annotations]);

  const visible = useMemo(
    () => (filter === "all" ? annotations : annotations.filter((a) => a.status === filter)),
    [annotations, filter],
  );

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l border-slate-200/80 bg-white text-[11px] text-slate-700">
      <div className="flex items-center justify-between border-b border-slate-200/80 px-2.5 py-2">
        <div className="font-semibold text-slate-900">
          {isEn ? "Review Pins" : "图面批注"} ({annotations.length})
        </div>
        <div className="flex items-center gap-1">
          {annotations.length > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              title={isEn ? "Clear all annotations" : "清空全部标注"}
              aria-label={isEn ? "Clear all annotations" : "清空全部标注"}
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3 w-3" />
              <span>{isEn ? "Clear" : "清空"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Stale version warning */}
      {staleCount > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-2.5 py-2 text-[10.5px] text-amber-800">
          <div className="flex items-center gap-1 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {isEn ? `${staleCount} pin(s) from older image` : `源图已更新，${staleCount} 条旧批注`}
            </span>
          </div>
          <div className="mt-1.5 flex gap-1.5">
            <button
              type="button"
              onClick={onMigrateStale}
              className="cursor-pointer rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-amber-700"
            >
              {isEn ? "Keep & Migrate" : "迁移到新版"}
            </button>
            <button
              type="button"
              onClick={onClearAll}
              className="cursor-pointer rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-amber-800 hover:bg-amber-100"
            >
              {isEn ? "Clear" : "清空"}
            </button>
          </div>
        </div>
      )}

      {/* Filter tabs */}
      <div className="grid grid-cols-4 border-b border-slate-100 bg-slate-50/70 p-1 text-[10px]">
        {(
          [
            { id: "all", label: isEn ? "All" : "全部", count: counts.all },
            { id: "open", label: isEn ? "Open" : "待办", count: counts.open },
            { id: "pending_review", label: isEn ? "Rev" : "复核", count: counts.pending_review },
            { id: "resolved", label: isEn ? "Done" : "完成", count: counts.resolved },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`cursor-pointer rounded py-1 font-medium transition ${
              filter === tab.id ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            {tab.label} {tab.count > 0 ? tab.count : ""}
          </button>
        ))}
      </div>

      {/* Items */}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {visible.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-[10.5px] text-slate-400">
            {isEn
              ? "Pick Pin (P), Rect (R), or Arrow (A) and click on the image."
              : "选择编号针(P)、矩形框(R)或箭头(A)，在图面上点击/拖拽即可批注。"}
          </div>
        ) : (
          visible.map((item) => {
            const idx = annotations.findIndex((a) => a.id === item.id) + 1;
            const active = hoveredId === item.id || selectedId === item.id;
            const pxX = naturalWidth > 0 ? Math.round(item.x * naturalWidth) : null;
            const pxY = naturalHeight > 0 ? Math.round(item.y * naturalHeight) : null;
            const StatusIcon =
              item.status === "resolved"
                ? CheckCircle2
                : item.status === "pending_review"
                  ? Clock
                  : Circle;

            return (
              <div
                key={item.id}
                onMouseEnter={() => onHoverChange(item.id)}
                onMouseLeave={() => onHoverChange(null)}
                onClick={() => onFocusItem(item)}
                className={`cursor-pointer rounded-lg border p-2 transition ${
                  active
                    ? "border-blue-400 bg-blue-50/50 shadow-2xs"
                    : "border-slate-200/80 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      style={{
                        backgroundColor:
                          item.status === "resolved"
                            ? "#10b981"
                            : item.status === "pending_review"
                              ? "#f59e0b"
                              : item.color,
                      }}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
                    >
                      {idx}
                    </span>
                    <span className="font-mono text-[10px] font-medium text-slate-500">
                      {item.type}
                    </span>
                    {item.side && (
                      <span className="rounded bg-slate-100 px-1 font-mono text-[9px] uppercase text-slate-600">
                        {item.side}
                      </span>
                    )}
                    {item.tag && (
                      <span className="rounded bg-slate-100 px-1 text-[9.5px] font-medium text-slate-700">
                        {item.tag}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCycleStatus(item.id);
                      }}
                      title={
                        isEn
                          ? "Cycle status (open / pending_review / resolved)"
                          : "切换状态（待办 / 待复核 / 已完成）"
                      }
                      className={`cursor-pointer rounded p-0.5 hover:bg-slate-100 ${
                        item.status === "resolved"
                          ? "text-emerald-600"
                          : item.status === "pending_review"
                            ? "text-amber-600"
                            : "text-slate-400"
                      }`}
                    >
                      <StatusIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteItem(item.id);
                      }}
                      title={isEn ? "Delete" : "删除"}
                      className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="mt-1 line-clamp-3 text-[11px] leading-snug text-slate-800">
                  {item.comment || item.text || (isEn ? "(visual highlight)" : "（图面标记区域）")}
                </div>

                {item.semanticTarget && (
                  <div className="mt-1 truncate rounded bg-purple-50 px-1.5 py-0.5 font-mono text-[9.5px] text-purple-700">
                    {item.semanticTarget}
                  </div>
                )}

                {item.reviewNote && (
                  <div className="mt-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
                    {isEn ? "AI: " : "复核: "}
                    {item.reviewNote}
                  </div>
                )}

                <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-slate-400">
                  <span>
                    {Math.round(item.x * 100)}%, {Math.round(item.y * 100)}%
                    {pxX !== null && pxY !== null ? ` · ${pxX},${pxY}px` : ""}
                  </span>
                  {item.stale && <span className="text-amber-600">{isEn ? "stale" : "旧版"}</span>}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer actions */}
      <div className="space-y-1.5 border-t border-slate-200/80 bg-slate-50/70 p-2">
        {canSend && (
          <button
            type="button"
            disabled={sending || annotations.length === 0}
            onClick={onSend}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-blue-600 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            <span>
              {sending
                ? isEn
                  ? "Exporting & Sending…"
                  : "正在合成并发送…"
                : isEn
                  ? "Send Annotated Image"
                  : "发送带标注图到对话"}
            </span>
          </button>
        )}
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={onDownloadPng}
            title={isEn ? "Download annotated PNG" : "下载合成 PNG"}
            className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-200 bg-white py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <Download className="h-3 w-3" />
            <span>PNG</span>
          </button>
          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={onCopyMarkdown}
            title={isEn ? "Copy Markdown review list" : "复制 Markdown 清单"}
            className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-200 bg-white py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <Copy className="h-3 w-3" />
            <span>MD</span>
          </button>
          <button
            type="button"
            disabled={annotations.length === 0}
            onClick={onExportJson}
            title={isEn ? "Export JSON" : "导出 JSON"}
            className="flex cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-200 bg-white py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <FileJson className="h-3 w-3" />
            <span>JSON</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
