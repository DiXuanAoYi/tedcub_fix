import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Grid,
  Grid3x3,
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
import type { ImageAnnotationItem } from "../utils/image-annotations";
import { ImageAnnotationOverlay } from "./ImageAnnotationOverlay";
import type { PreviewMediaNavInfo } from "./PreviewToolbar";

export function ImageLightboxModal({
  src,
  name,
  isSvg = false,
  svgSource,
  backdrop,
  isEn,
  mediaNav,
  annotations,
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
  annotations?: ImageAnnotationItem[];
  onBackdropChange: (next: ImageBackdropMode) => void;
  onClose: () => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [showPins, setShowPins] = useState(true);
  const [pixelGrid, setPixelGrid] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [copyStatus, setCopyStatus] = useState<"idle" | "image" | "svg-text" | "failed">("idle");
  const dragOriginRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const lastWheelNavAtRef = useRef(0);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [src]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(8, Number((z * 1.25).toFixed(2))));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setZoom((z) => {
          const next = Math.max(0.25, Number((z / 1.25).toFixed(2)));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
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

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const canWheelSwitch =
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      zoom <= 1.01 &&
      Boolean(mediaNav && (mediaNav.hasPrev || mediaNav.hasNext));
    if (canWheelSwitch && mediaNav) {
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 4) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelNavAtRef.current < 180) return;
      if (delta > 0 && mediaNav.hasNext) {
        lastWheelNavAtRef.current = now;
        mediaNav.onNext();
      } else if (delta < 0 && mediaNav.hasPrev) {
        lastWheelNavAtRef.current = now;
        mediaNav.onPrev();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      setZoom((z) => {
        const next = Math.min(8, Math.max(0.25, Number((z * factor).toFixed(2))));
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    dragOriginRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || !dragOriginRef.current) return;
    e.stopPropagation();
    setPan({
      x: dragOriginRef.current.px + (e.clientX - dragOriginRef.current.x),
      y: dragOriginRef.current.py + (e.clientY - dragOriginRef.current.y),
    });
  };

  const handleStagePointerUp = () => {
    setDragging(false);
    dragOriginRef.current = null;
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={onClose}
      onWheel={handleWheel}
      className="fixed inset-0 z-[1250] flex flex-col bg-slate-950/92 text-white backdrop-blur-sm select-none"
    >
      {/* Top Bar */}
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
          {annotations && annotations.length > 0 && (
            <button
              type="button"
              onClick={() => setShowPins((v) => !v)}
              className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                showPins
                  ? "border-rose-400/50 bg-rose-500/25 text-rose-100"
                  : "border-white/15 bg-white/10 text-white/80 hover:bg-white/20"
              }`}
            >
              {showPins ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>{annotations.length}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setPixelGrid((v) => !v)}
            title={isEn ? "Pixel rendering" : "像素网格/最近邻渲染"}
            className={`inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border px-2 transition ${
              pixelGrid
                ? "border-indigo-400/50 bg-indigo-500/30 text-indigo-100"
                : "border-white/15 bg-white/10 text-white/90 hover:bg-white/20"
            }`}
          >
            <Grid3x3 className="h-3.5 w-3.5" />
          </button>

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

          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? "Close" : "关闭"}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/15 bg-white/10 text-white/90 transition hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Stage (supports drag-to-pan when zoomed!) */}
      <div
        onClick={onClose}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-8 ${
          zoom > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : ""
        }`}
      >
        {mediaNav?.hasPrev && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              mediaNav.onPrev();
            }}
            aria-label={isEn ? "Previous image" : "上一张"}
            className="absolute left-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white transition hover:bg-black/80"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            ...getImageBackdropStyle(backdrop),
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
          className={`relative max-h-full max-w-full rounded-xl shadow-2xl ${
            dragging ? "" : "transition-transform duration-150"
          } ${isSvg ? "p-6" : "overflow-hidden"}`}
        >
          <img
            src={src}
            alt={name}
            draggable={false}
            onLoad={(e) =>
              setNaturalSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
            }
            style={pixelGrid ? { imageRendering: "pixelated" } : undefined}
            className="block max-h-[82vh] max-w-[88vw] object-contain"
          />
          {showPins && annotations && annotations.length > 0 && (
            <ImageAnnotationOverlay
              src={src}
              annotations={annotations}
              tool="pan"
              color="#ef4444"
              strokeWidth={3}
              naturalWidth={naturalSize.w}
              naturalHeight={naturalSize.h}
              interactive={false}
              hoveredId={null}
              selectedId={null}
              onHoverChange={() => {}}
              onSelectChange={() => {}}
              onCommitAnnotations={() => {}}
              isEn={isEn}
            />
          )}
        </div>

        {mediaNav?.hasNext && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              mediaNav.onNext();
            }}
            aria-label={isEn ? "Next image" : "下一张"}
            className="absolute right-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-black/50 text-white transition hover:bg-black/80"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Bottom Zoom Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex shrink-0 items-center justify-center pb-5 pt-2"
      >
        <div className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-1 backdrop-blur-md">
          <button
            type="button"
            onClick={() =>
              setZoom((z) => {
                const next = Math.max(0.25, Number((z / 1.25).toFixed(2)));
                if (next <= 1) setPan({ x: 0, y: 0 });
                return next;
              })
            }
            aria-label={isEn ? "Zoom out" : "缩小"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/90 hover:bg-white/15"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[46px] text-center font-mono text-[11px] text-white/90">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(8, Number((z * 1.25).toFixed(2))))}
            aria-label={isEn ? "Zoom in" : "放大"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/90 hover:bg-white/15"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            title={isEn ? "Reset zoom (0)" : "重置缩放 (0)"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white/90 hover:bg-white/15"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
