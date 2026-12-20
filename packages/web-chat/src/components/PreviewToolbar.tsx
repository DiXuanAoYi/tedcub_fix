import React from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  FolderOpen,
  Loader2,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export interface PreviewMediaNavInfo {
  index: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  prevLabel?: string;
  nextLabel?: string;
  onPrev: () => void;
  onNext: () => void;
}

export interface PreviewZoomControls {
  /** 当前真实缩放比（1 = 100% 实际大小） */
  percent: number;
  /** 是否正处于 100% 实际大小 */
  atActual: boolean;
  canZoomOut?: boolean;
  canZoomIn?: boolean;
  onZoomOut: () => void;
  onZoomIn: () => void;
  /** 点击百分比数字：跳到 100% 实际大小 */
  onActualSize: () => void;
  /** 重置为适应窗口 */
  onResetFit: () => void;
  resetTitle?: string;
}

export interface PreviewToolbarProps {
  isEn: boolean;
  /** 左侧「适应窗口」按钮；不传则不显示（源码视图 / 不支持缩放） */
  onFit?: () => void;
  fitActive?: boolean;
  fitTitle?: string;
  /** 「适应窗口」后面的格式专属开关（如 SVG 棋盘格） */
  extraLeft?: React.ReactNode;
  viewMode?: "preview" | "source";
  onToggleViewMode?: () => void;
  /** 「复制源码」；不传则不显示 */
  onCopySource?: (() => void) | null;
  copiedSource?: boolean;
  copySourceLabel?: string;
  /** 原抽屉顶栏的路径信息，跟在「复制源码」后面，点击即可复制路径 */
  pathLabel?: string;
  pathTitle?: string;
  copiedPath?: boolean;
  onCopyPath?: () => void;
  onOpenFolder?: () => void;
  openingFolder?: boolean;
  /** 外链图标（远程图片 / HTML 新窗口打开） */
  externalHref?: string;
  externalTitle?: string;
  /** 同一会话内的媒体翻页 */
  mediaNav?: PreviewMediaNavInfo;
  zoom?: PreviewZoomControls;
  /** 缩放组左侧的附加信息（图片尺寸 / PDF 页数等） */
  rightExtra?: React.ReactNode;
}

/**
 * 右侧预览抽屉统一顶栏（SVG / 图片 / HTML / PDF 共用）：
 * 左侧 = 适应窗口 + 格式开关 + 源码/复制源码 + 路径（点击复制）+ 打开文件夹；
 * 右侧 = 媒体翻页 + 缩小 / 百分比(点击=100%实际大小) / 放大 / 重置为适应窗口。
 */
export function PreviewToolbar({
  isEn,
  onFit,
  fitActive = false,
  fitTitle,
  extraLeft,
  viewMode,
  onToggleViewMode,
  onCopySource,
  copiedSource = false,
  copySourceLabel,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  externalHref,
  externalTitle,
  mediaNav,
  zoom,
  rightExtra,
}: PreviewToolbarProps) {
  const percentRounded = zoom ? Math.round(zoom.percent * 100) : 100;
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {onFit && (
          <button
            type="button"
            onClick={onFit}
            title={fitTitle || (isEn ? "Fit to window" : "缩放至适应窗口")}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              fitActive ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            <Maximize2 className="h-3 w-3" />
            <span>{isEn ? "Fit Window" : "适应窗口"}</span>
          </button>
        )}
        {extraLeft}
        {onToggleViewMode && (
          <button
            type="button"
            onClick={onToggleViewMode}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              viewMode === "source"
                ? "bg-blue-600 text-white"
                : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
            }`}
          >
            {viewMode === "source" ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            <span>
              {viewMode === "source" ? (isEn ? "Preview" : "返回预览") : isEn ? "Source" : "源码"}
            </span>
          </button>
        )}
        {onCopySource && (
          <button
            type="button"
            onClick={() => void onCopySource()}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-200"
          >
            {copiedSource ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>
              {copiedSource
                ? isEn
                  ? "Copied"
                  : "已复制"
                : copySourceLabel || (isEn ? "Copy Source" : "复制源码")}
            </span>
          </button>
        )}

        {/* 原抽屉顶栏路径信息：跟在「复制源码」后面，点击即可复制路径 */}
        {pathLabel && onCopyPath && (
          <button
            type="button"
            onClick={onCopyPath}
            title={pathTitle || pathLabel}
            className="group ml-0.5 flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none"
          >
            <code className="min-w-0 truncate font-mono text-[11px] text-slate-500 transition group-hover:text-slate-900">
              {pathLabel}
            </code>
            {copiedPath && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600">
                <Check className="h-2.5 w-2.5" />
                {isEn ? "Copied" : "已复制"}
              </span>
            )}
          </button>
        )}
        {onOpenFolder && (
          <button
            type="button"
            disabled={openingFolder}
            onClick={onOpenFolder}
            title={isEn ? "Show in Finder" : "打开所在文件夹"}
            aria-label={isEn ? "Show in Finder" : "打开所在文件夹"}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-wait disabled:opacity-60"
          >
            {openingFolder ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5" />
            )}
          </button>
        )}
        {externalHref && (
          <a
            href={externalHref}
            target="_blank"
            rel="noopener noreferrer"
            title={externalTitle || (isEn ? "Open in new window" : "新窗口打开")}
            aria-label={externalTitle || (isEn ? "Open in new window" : "新窗口打开")}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {rightExtra}
        {mediaNav && (
          <div className="mr-0.5 flex items-center gap-0.5 rounded-md border border-slate-200/80 bg-white/80 px-1 py-0.5">
            <button
              type="button"
              disabled={!mediaNav.hasPrev}
              onClick={mediaNav.onPrev}
              title={
                mediaNav.hasPrev
                  ? isEn
                    ? `Previous: ${mediaNav.prevLabel ?? ""}`
                    : `上一个：${mediaNav.prevLabel ?? ""}`
                  : isEn
                    ? "First item"
                    : "已是第一个"
              }
              aria-label={isEn ? "Previous media" : "上一个素材"}
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="select-none px-1 font-mono text-[10.5px] font-medium tabular-nums text-slate-500">
              {mediaNav.index + 1}/{mediaNav.total}
            </span>
            <button
              type="button"
              disabled={!mediaNav.hasNext}
              onClick={mediaNav.onNext}
              title={
                mediaNav.hasNext
                  ? isEn
                    ? `Next: ${mediaNav.nextLabel ?? ""}`
                    : `下一个：${mediaNav.nextLabel ?? ""}`
                  : isEn
                    ? "Last item"
                    : "已是最后一个"
              }
              aria-label={isEn ? "Next media" : "下一个素材"}
              className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {zoom && (
          <>
            <button
              type="button"
              disabled={zoom.canZoomOut === false}
              onClick={zoom.onZoomOut}
              title={isEn ? "Zoom out" : "缩小"}
              aria-label={isEn ? "Zoom out" : "缩小"}
              className="rounded p-1 hover:bg-slate-100 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={zoom.onActualSize}
              title={
                isEn
                  ? `Current ${percentRounded}% · Click for 100% actual size`
                  : `当前 ${percentRounded}% · 点击切换 100% 实际大小`
              }
              aria-label={isEn ? "Actual size 100%" : "100% 实际大小"}
              className={`min-w-11 cursor-pointer rounded px-1 py-0.5 text-center font-mono text-[10.5px] tabular-nums transition ${
                zoom.atActual
                  ? "bg-blue-50 font-semibold text-blue-700"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {percentRounded}%
            </button>
            <button
              type="button"
              disabled={zoom.canZoomIn === false}
              onClick={zoom.onZoomIn}
              title={isEn ? "Zoom in" : "放大"}
              aria-label={isEn ? "Zoom in" : "放大"}
              className="rounded p-1 hover:bg-slate-100 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={zoom.onResetFit}
              title={zoom.resetTitle || (isEn ? "Reset to fit window" : "重置为适应窗口")}
              aria-label={isEn ? "Reset to fit window" : "重置为适应窗口"}
              className="rounded p-1 hover:bg-slate-100"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
