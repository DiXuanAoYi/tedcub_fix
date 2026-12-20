import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  clampZoomScale,
  stepZoomScale,
  usePanZoomViewport,
} from "../utils/pan-zoom";
import { PreviewToolbar, type PreviewMediaNavInfo } from "./PreviewToolbar";

const IMAGE_ZOOM_STEPS = [
  0.1, 0.15, 0.25, 0.35, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8,
] as const;
const MIN_IMAGE_SCALE = 0.05;
const MAX_IMAGE_SCALE = 8;

type ImageZoomState =
  | { mode: "fit" }
  | { mode: "scale"; scale: number };

/**
 * Interactive Read-Only Image & SVG Viewer for the Right Preview Drawer.
 *
 * - Default mode fits cleanly inside the viewport (never upscaling small images past 1:1).
 * - Click toggles Fit <-> 1:1 (or 200% if already 1:1) centered on the clicked point.
 * - Once content overflows in any direction, supports:
 *   1. Native macOS two-finger trackpad panning (up/down/left/right/diagonal)
 *   2. Hand-tool click-and-drag panning in all directions without edge clipping
 *   3. Trackpad pinch-to-zoom (`gesturestart`/`gesturechange`) and `Ctrl/Cmd + wheel`
 *   4. Toolbar controls (`-`, `%`, `+`, `1:1`, `Fit`) & keyboard shortcuts (`+`/`-`/`1`/`0`)
 */
export function ImageReadOnlyPreview({
  src,
  name,
  isSvg = false,
  isEn,
  onFailed,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  externalHref,
  mediaNav,
}: {
  src: string;
  name: string;
  isSvg?: boolean;
  isEn: boolean;
  onFailed: () => void;
  /** 原抽屉顶栏的路径信息，合并显示在「复制源码」/格式信息后面 */
  pathLabel?: string;
  pathTitle?: string;
  copiedPath?: boolean;
  onCopyPath?: () => void;
  onOpenFolder?: () => void;
  openingFolder?: boolean;
  /** 远程图片：在浏览器中打开原图 */
  externalHref?: string;
  mediaNav?: PreviewMediaNavInfo;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevSrcRef = useRef(src);

  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoomState, setZoomState] = useState<ImageZoomState>({ mode: "fit" });

  const measureViewport = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const w = Math.floor(el.clientWidth);
    const h = Math.floor(el.clientHeight);
    if (w > 0 && h > 0) {
      setViewportSize((prev) =>
        prev && Math.abs(prev.width - w) < 2 && Math.abs(prev.height - h) < 2
          ? prev
          : { width: w, height: h },
      );
    }
  }, []);

  const syncNaturalFromImg = useCallback((imgEl?: HTMLImageElement | null) => {
    const target = imgEl ?? imgRef.current;
    if (!target || !target.complete) return;
    const nw = target.naturalWidth;
    const nh = target.naturalHeight;
    if (nw > 0 && nh > 0) {
      setNaturalSize((prev) =>
        prev && prev.width === nw && prev.height === nh ? prev : { width: nw, height: nh },
      );
    }
  }, []);

  // Only reset when src actually changes (never wipe naturalSize after a fast/cached onLoad on initial mount)
  useLayoutEffect(() => {
    if (prevSrcRef.current !== src) {
      prevSrcRef.current = src;
      setZoomState({ mode: "fit" });
      setNaturalSize(null);
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollLeft = 0;
        el.scrollTop = 0;
      }
    }
    syncNaturalFromImg(imgRef.current);
  }, [src, syncNaturalFromImg]);

  // Measure live viewport dimensions synchronously before first paint + via ResizeObserver
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    let rafId = 0;
    measureViewport();
    rafId = window.requestAnimationFrame(measureViewport);

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measureViewport);
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        window.removeEventListener("resize", measureViewport);
      };
    }

    const observer = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measureViewport);
    });
    observer.observe(el);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [measureViewport]);

  // Outer p-4 (32px) + 1px border (2px) + optional SVG p-4 (32px)
  const frameChromePx = isSvg ? 34 : 2;
  const totalChromePx = 32 + frameChromePx;

  const fitScale = (() => {
    if (!naturalSize || !viewportSize) return 1;
    const availW = Math.max(48, viewportSize.width - totalChromePx);
    const availH = Math.max(48, viewportSize.height - totalChromePx);
    return Math.max(
      MIN_IMAGE_SCALE,
      Math.min(1, availW / naturalSize.width, availH / naturalSize.height),
    );
  })();

  const effectiveScale = zoomState.mode === "fit" ? fitScale : zoomState.scale;
  const minAllowedScale = Math.min(MIN_IMAGE_SCALE, fitScale);

  const displaySize = naturalSize
    ? {
        width: Math.max(1, Math.round(naturalSize.width * effectiveScale)),
        height: Math.max(1, Math.round(naturalSize.height * effectiveScale)),
      }
    : null;

  const canPan = Boolean(
    viewportSize &&
      displaySize &&
      (displaySize.width + totalChromePx > viewportSize.width + 1 ||
        displaySize.height + totalChromePx > viewportSize.height + 1),
  );

  const handlePinchScale = useCallback((nextScale: number) => {
    setZoomState({
      mode: "scale",
      scale: clampZoomScale(nextScale, minAllowedScale, MAX_IMAGE_SCALE),
    });
  }, [minAllowedScale]);

  const {
    isDragging,
    handlePointerDown,
    consumeSuppressedClick,
    captureAnchor,
    scheduleAnchor,
    applyPendingAnchor,
  } = usePanZoomViewport({
    scrollRef: scrollContainerRef,
    contentRef: frameRef,
    currentScale: effectiveScale,
    minScale: minAllowedScale,
    maxScale: MAX_IMAGE_SCALE,
    enabled: Boolean(naturalSize),
    onZoomScaleChange: handlePinchScale,
  });

  // Re-anchor scroll position synchronously before paint so cursor-focused zoom never jumps
  useLayoutEffect(() => {
    applyPendingAnchor();
  }, [effectiveScale, displaySize?.width, displaySize?.height, applyPendingAnchor]);

  const applyScaleWithAnchor = useCallback(
    (nextMode: ImageZoomState, clientX?: number, clientY?: number) => {
      scheduleAnchor(captureAnchor(clientX, clientY));
      setZoomState(nextMode);
    },
    [captureAnchor, scheduleAnchor],
  );

  const handleStepZoom = useCallback(
    (direction: -1 | 1) => {
      const next = stepZoomScale(
        effectiveScale,
        direction,
        IMAGE_ZOOM_STEPS,
        minAllowedScale,
        MAX_IMAGE_SCALE,
      );
      applyScaleWithAnchor({ mode: "scale", scale: next });
    },
    [effectiveScale, minAllowedScale, applyScaleWithAnchor],
  );

  const handleResetFit = useCallback(() => {
    setZoomState({ mode: "fit" });
    measureViewport();
    syncNaturalFromImg(imgRef.current);
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [measureViewport, syncNaturalFromImg]);

  const handleActualSize = useCallback(() => {
    applyScaleWithAnchor({ mode: "scale", scale: 1 });
  }, [applyScaleWithAnchor]);

  const handleFrameClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (consumeSuppressedClick()) return;
      if (zoomState.mode === "fit") {
        // Click from Fit jumps to 1:1 (or 200% if the image already fits at 1:1)
        const targetScale = fitScale < 0.99 ? 1 : 2;
        applyScaleWithAnchor({ mode: "scale", scale: targetScale }, e.clientX, e.clientY);
        return;
      }
      handleResetFit();
    },
    [consumeSuppressedClick, zoomState.mode, fitScale, applyScaleWithAnchor, handleResetFit],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        handleStepZoom(1);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        handleStepZoom(-1);
      } else if (e.key === "0") {
        e.preventDefault();
        handleResetFit();
      } else if (e.key === "1") {
        e.preventDefault();
        handleActualSize();
      }
    },
    [handleStepZoom, handleResetFit, handleActualSize],
  );

  const isAtOneToOne = Math.abs(effectiveScale - 1) < 0.015;
  const cursorClass = isDragging
    ? "cursor-grabbing"
    : canPan
      ? "cursor-grab"
      : zoomState.mode === "fit"
        ? "cursor-zoom-in"
        : "cursor-zoom-out";

  return (
    <div className="relative flex min-h-0 flex-1 h-full w-full flex-col bg-[#fafbfc]">
      <PreviewToolbar
        isEn={isEn}
        onFit={handleResetFit}
        fitActive={zoomState.mode === "fit"}
        fitTitle={isEn ? "Fit to window (0)" : "缩放至适应窗口 (0)"}
        pathLabel={pathLabel}
        pathTitle={pathTitle}
        copiedPath={copiedPath}
        onCopyPath={onCopyPath}
        onOpenFolder={onOpenFolder}
        openingFolder={openingFolder}
        externalHref={externalHref}
        externalTitle={isEn ? "Open image in browser" : "在浏览器中打开原图"}
        mediaNav={mediaNav}
        rightExtra={
          naturalSize ? (
            <span className="mr-1 hidden font-mono text-[10.5px] tabular-nums text-slate-500 sm:inline">
              {naturalSize.width} × {naturalSize.height}
            </span>
          ) : null
        }
        zoom={{
          percent: effectiveScale,
          atActual: isAtOneToOne,
          canZoomOut: Boolean(naturalSize) && effectiveScale > minAllowedScale + 0.005,
          canZoomIn: Boolean(naturalSize) && effectiveScale < MAX_IMAGE_SCALE - 0.005,
          onZoomOut: () => handleStepZoom(-1),
          onZoomIn: () => handleStepZoom(1),
          onActualSize: handleActualSize,
          onResetFit: handleResetFit,
        }}
      />

      {/* Scrollable + Hand-Draggable Pan/Zoom Viewport (m-auto avoids negative-offset left/top clipping) */}
      <div
        ref={scrollContainerRef}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        onClick={() => {
          // Consume suppressed click even if pointer ended on background padding
          consumeSuppressedClick();
        }}
        className={`relative min-h-0 flex-1 overflow-auto overscroll-contain outline-none select-none ${
          isDragging ? "cursor-grabbing" : canPan ? "cursor-grab" : ""
        }`}
      >
        <div className={`flex min-h-full p-4 ${displaySize ? "w-max min-w-full" : "w-full"}`}>
          <div
            ref={frameRef}
            onClick={(e) => {
              e.stopPropagation();
              handleFrameClick(e);
            }}
            className={`m-auto shrink-0 rounded-xl border border-slate-200/80 bg-white shadow-xs ${
              isSvg ? "p-4" : "overflow-hidden"
            } ${cursorClass}`}
          >
            <img
              ref={imgRef}
              src={src}
              alt={name}
              draggable={false}
              onLoad={(e) => {
                measureViewport();
                syncNaturalFromImg(e.currentTarget);
              }}
              onError={onFailed}
              style={
                displaySize
                  ? { width: `${displaySize.width}px`, height: `${displaySize.height}px` }
                  : undefined
              }
              className={`block select-none ${
                displaySize ? "max-w-none" : "max-h-[75vh] max-w-full object-contain"
              }`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
