import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Grid,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  copyImageToClipboard,
  getImageBackdropLabel,
  getImageBackdropStyle,
  nextImageBackdrop,
  type ImageBackdropMode,
} from "../utils/image-clipboard";
import type { PreviewMediaNavInfo } from "./PreviewToolbar";

export function ImageLightboxModal({
  src,
  name,
  isSvg = false,
  svgSource,
  backdrop,
  isEn,
  mediaNav,
  onBackdropChange,
  onClose,
}: {
  src: string;
  name: string;
  isSvg?: boolean;
  svgSource?: string | null;
  backdrop: ImageBackdropMode;
  isEn: boolean;
  mediaNav?: PreviewMediaNavInfo;
  onBackdropChange: (next: ImageBackdropMode) => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [copyStatus, setCopyStatus] = useState<"idle" | "image" | "svg-text" | "failed">("idle");

  useEffect(() => {
    setZoom(1);
  }, [src]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setZoom((z) => Math.max(0.25, Number((z / 1.25).toFixed(2))));
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
      } else if (e.key === "ArrowLeft" && mediaNav?.hasPrev) {
        e.preventDefault();
        mediaNav.onPrev();
      } else if (e.key === "ArrowRight" && mediaNav?.hasNext) {
        e.preventDefault();
        mediaNav.onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [mediaNav, onClose]);

  const handleCopy = async () => {
    const res = await copyImageToClipboard({ src, isSvg, svgSource });
    setCopyStatus(res);
    window.setTimeout(() => setCopyStatus("idle"), 1800);
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={onClose}
      className="fixed inset-0 z-[1250] flex flex-col bg-slate-950/92 text-white backdrop-blur-sm select-none"
    >
      {/* Top Bar (left padding clears macOS frameless traffic lights) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex shrink-0 items-center justify-between gap-3 bg-gradient-to-b from-black/70 to-transparent pb-4 pl-24 pr-4 pt-3"
      >
        <div className="min-w-0 truncate text-[13px] font-medium text-white/95">
          {name}
          {mediaNav ? (
            <span className="ml-2 font-mono text-[11px] text-white/60">
              {mediaNav.index + 1}/{mediaNav.total}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => onBackdropChange(nextImageBackdrop(backdrop))}
            title={getImageBackdropLabel(backdrop, isEn)}
            className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition ${
              backdrop === "checker"
                ? "border-sky-400/50 bg-sky-500/25 text-sky-100"
                : "border-white/15 bg-white/10 text-white/90 hover:bg-white/20"
            }`}
          >
            <Grid className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{getImageBackdropLabel(backdrop, isEn)}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            title={isEn ? "Copy image" : "复制图片"}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 text-[11px] font-medium text-white/90 transition hover:bg-white/20"
          >
            {copyStatus === "image" || copyStatus === "svg-text" ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>
              {copyStatus === "image"
                ? isEn
                  ? "Copied"
                  : "已复制"
                : copyStatus === "svg-text"
                  ? isEn
                    ? "Copied SVG"
                    : "已复制源码"
                  : copyStatus === "failed"
                    ? isEn
                      ? "Failed"
                      : "复制失败"
                    : isEn
                      ? "Copy Image"
                      : "复制图片"}
            </span>
          </button>

          <div className="mx-1 hidden h-4 w-px bg-white/20 sm:block" />

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.25, Number((z / 1.25).toFixed(2))))}
            aria-label={isEn ? "Zoom out" : "缩小"}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/90 hover:bg-white/20"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-11 text-center font-mono text-[11px] tabular-nums text-white/80">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))))}
            aria-label={isEn ? "Zoom in" : "放大"}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/90 hover:bg-white/20"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title={isEn ? "Reset zoom (0)" : "重置缩放 (0)"}
            aria-label={isEn ? "Reset zoom" : "重置缩放"}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/90 hover:bg-white/20"
          >
            {zoom === 1 ? <Maximize2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onClose}
            title={isEn ? "Close (Esc)" : "关闭 (Esc)"}
            aria-label={isEn ? "Close" : "关闭"}
            className="ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Centered Viewport */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        <div
          onClick={(e) => e.stopPropagation()}
          style={
            backdrop === "white" || backdrop === "checker"
              ? getImageBackdropStyle(backdrop)
              : undefined
          }
          className={`flex items-center justify-center rounded-xl transition ${
            backdrop === "dark" ? "bg-transparent" : "p-2 shadow-2xl"
          }`}
        >
          <img
            src={src}
            alt={name}
            draggable={false}
            style={{
              transform: zoom !== 1 ? `scale(${zoom})` : undefined,
              transformOrigin: "center center",
            }}
            onDoubleClick={() => setZoom((z) => (z > 1.05 ? 1 : 2))}
            className="block max-h-[82vh] max-w-[90vw] object-contain transition-transform duration-150"
          />
        </div>

        {mediaNav?.hasPrev && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              mediaNav.onPrev();
            }}
            title={isEn ? `Previous: ${mediaNav.prevLabel ?? ""}` : `上一个：${mediaNav.prevLabel ?? ""}`}
            aria-label={isEn ? "Previous image" : "上一张"}
            className="absolute left-4 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {mediaNav?.hasNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              mediaNav.onNext();
            }}
            title={isEn ? `Next: ${mediaNav.nextLabel ?? ""}` : `下一个：${mediaNav.nextLabel ?? ""}`}
            aria-label={isEn ? "Next image" : "下一张"}
            className="absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
