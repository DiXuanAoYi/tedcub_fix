import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, Columns2, Copy, Expand, Grid, Pencil } from "lucide-react";
import { api, type ChatAttachment } from "../api";
import {
  getImageTransformCss,
  useImageAnnotationSession,
} from "../hooks/useImageAnnotationSession";
import { getAnnotationBounds } from "../utils/image-annotations";
import {
  copyImageToClipboard,
  getImageBackdropLabel,
  getImageBackdropStyle,
  nextImageBackdrop,
  type ImageBackdropMode,
} from "../utils/image-clipboard";
import {
  clampZoomScale,
  stepZoomScale,
  usePanZoomViewport,
} from "../utils/pan-zoom";
import { ImageAnnotationOverlay } from "./ImageAnnotationOverlay";
import { ImageAnnotationSidebar } from "./ImageAnnotationSidebar";
import { ImageAnnotationToolbar } from "./ImageAnnotationToolbar";
import { ImageCompareView, type ImageSiblingOption } from "./ImageCompareView";
import { ImageLightboxModal } from "./ImageLightboxModal";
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
  artifactPath,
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
  onCiteMedia,
}: {
  src: string;
  name: string;
  artifactPath?: string;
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
  /** 将合成带标注 PNG 或局部裁剪图连同坐标回传到对话输入框 */
  onCiteMedia?: (payload: { text: string; attachment?: ChatAttachment }) => void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prevSrcRef = useRef(src);
  const lastWheelNavAtRef = useRef(0);

  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoomState, setZoomState] = useState<ImageZoomState>({ mode: "fit" });
  const [backdrop, setBackdrop] = useState<ImageBackdropMode>("white");
  const [copyStatus, setCopyStatus] = useState<"idle" | "image" | "svg-text" | "failed">("idle");
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [siblings, setSiblings] = useState<ImageSiblingOption[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparePath, setComparePath] = useState<string | null>(null);
  const [compareSwapped, setCompareSwapped] = useState(false);

  useEffect(() => {
    setCompareOpen(false);
    setComparePath(null);
    setCompareSwapped(false);
    setSiblings([]);
    if (!artifactPath || /^(?:data:|https?:)/i.test(artifactPath)) return;
    let cancelled = false;
    void api
      .getArtifactSiblings(artifactPath)
      .then((res) => {
        if (cancelled || !res.ok || res.kind !== "image") return;
        const others: ImageSiblingOption[] = res.siblings
          .filter((s) => !s.isCurrent)
          .map(({ name: sName, path: sPath, rawUrl, ext }) => ({
            name: sName,
            path: sPath,
            rawUrl,
            ext,
          }));
        setSiblings(others);
        if (others.length > 0) {
          setComparePath((prev) =>
            prev && others.some((o) => o.path === prev) ? prev : others[0].path,
          );
          void api
            .getArtifactAnnotationsSummary(others.map((o) => o.path))
            .then((sumRes) => {
              if (cancelled || !sumRes.ok) return;
              setSiblings((prev) =>
                prev.map((s) => {
                  const info = sumRes.summary[s.path];
                  return info ? { ...s, unresolvedCount: info.open + info.pendingReview } : s;
                }),
              );
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [artifactPath]);

  const handleCopyImage = useCallback(async () => {
    const res = await copyImageToClipboard({ src, isSvg });
    setCopyStatus(res);
    window.setTimeout(() => setCopyStatus("idle"), 1800);
  }, [isSvg, src]);

  const compareSibling = siblings.find((s) => s.path === comparePath) ?? siblings[0] ?? null;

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

  const session = useImageAnnotationSession({
    src,
    name,
    artifactPath,
    kind: isSvg ? "svg" : "image",
    naturalWidth: naturalSize?.width ?? 0,
    naturalHeight: naturalSize?.height ?? 0,
    isEn,
    onCiteMedia,
  });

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
    enabled: Boolean(naturalSize) && session.tool === "pan",
    onZoomScaleChange: handlePinchScale,
  });

  // Re-anchor scroll position synchronously before paint so cursor-focused zoom never jumps
  useLayoutEffect(() => {
    applyPendingAnchor();
  }, [effectiveScale, displaySize?.width, displaySize?.height, applyPendingAnchor]);

  // Mouse wheel switches previous / next photo when fitted cleanly in the viewport (Ctrl/Cmd + wheel still zooms;
  // zoomed-in pan/scroll stays completely native).
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !mediaNav || (!mediaNav.hasPrev && !mediaNav.hasNext) || compareOpen) return;
    if (zoomState.mode !== "fit" || canPan) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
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
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [mediaNav, compareOpen, zoomState.mode, canPan]);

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
      if (session.tool !== "pan") return;
      if (zoomState.mode === "fit") {
        // Click from Fit jumps to 1:1 (or 200% if the image already fits at 1:1)
        const targetScale = fitScale < 0.99 ? 1 : 2;
        applyScaleWithAnchor({ mode: "scale", scale: targetScale }, e.clientX, e.clientY);
        return;
      }
      handleResetFit();
    },
    [consumeSuppressedClick, session.tool, zoomState.mode, fitScale, applyScaleWithAnchor, handleResetFit],
  );

  const handleFocusAnnotation = useCallback(
    (item: (typeof session.annotations)[number]) => {
      session.setSelectedId(item.id);
      const el = scrollContainerRef.current;
      const frame = frameRef.current;
      if (!el || !frame) return;
      const b = getAnnotationBounds(item);
      const cx = frame.offsetLeft + frame.offsetWidth * (b.x + b.w / 2);
      const cy = frame.offsetTop + frame.offsetHeight * (b.y + b.h / 2);
      el.scrollTo({
        left: Math.max(0, cx - el.clientWidth / 2),
        top: Math.max(0, cy - el.clientHeight / 2),
        behavior: "smooth",
      });
    },
    [session],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (session.handleShortcutKey(e)) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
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
    [session, handleStepZoom, handleResetFit, handleActualSize],
  );

  const isAtOneToOne = Math.abs(effectiveScale - 1) < 0.015;
  const cursorClass =
    session.tool !== "pan"
      ? "cursor-crosshair"
      : isDragging
        ? "cursor-grabbing"
        : canPan
          ? "cursor-grab"
          : zoomState.mode === "fit"
            ? "cursor-zoom-in"
            : "cursor-zoom-out";
  const imageTransformCss = getImageTransformCss(session.transform);

  return (
    <div className="relative flex min-h-0 flex-1 h-full w-full flex-col bg-[#fafbfc]">
      <PreviewToolbar
        isEn={isEn}
        onFit={!compareOpen ? handleResetFit : undefined}
        fitActive={!compareOpen && zoomState.mode === "fit"}
        fitTitle={isEn ? "Fit to window (0)" : "缩放至适应窗口 (0)"}
        extraLeft={
          <>
            <button
              type="button"
              onClick={() => setBackdrop((b) => nextImageBackdrop(b))}
              title={getImageBackdropLabel(backdrop, isEn)}
              aria-label={getImageBackdropLabel(backdrop, isEn)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                backdrop === "checker"
                  ? "bg-slate-800 text-white"
                  : backdrop === "dark"
                    ? "bg-slate-900 text-amber-200"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Grid className="h-3 w-3" />
              <span className="hidden min-[520px]:inline">
                {backdrop === "checker"
                  ? isEn
                    ? "Grid"
                    : "棋盘格"
                  : backdrop === "dark"
                    ? isEn
                      ? "Dark"
                      : "深底"
                    : isEn
                      ? "White"
                      : "白底"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopyImage()}
              title={isEn ? "Copy image to clipboard" : "复制图片到剪贴板"}
              aria-label={isEn ? "Copy image" : "复制图片"}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 transition hover:bg-slate-200"
            >
              {copyStatus === "image" || copyStatus === "svg-text" ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span className="hidden min-[560px]:inline">
                {copyStatus === "image"
                  ? isEn
                    ? "Copied"
                    : "已复制"
                  : copyStatus === "failed"
                    ? isEn
                      ? "Failed"
                      : "失败"
                    : isEn
                      ? "Copy"
                      : "复制"}
              </span>
            </button>
            {!compareOpen && (
              <button
                type="button"
                onClick={() => {
                  session.setAnnotateOpen((v) => {
                    const next = !v;
                    if (!next) session.setTool("pan");
                    return next;
                  });
                }}
                title={isEn ? "Toggle annotation & critique tools" : "开启/收起图面标注与取证工具"}
                aria-label={isEn ? "Annotate image" : "标注图片"}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                  session.annotateOpen
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Pencil className="h-3 w-3" />
                <span className="hidden min-[440px]:inline">{isEn ? "Annotate" : "标注"}</span>
                {session.unresolvedCount > 0 && (
                  <span className="rounded-full bg-rose-500 px-1 text-[9.5px] font-bold leading-tight text-white">
                    {session.unresolvedCount}
                  </span>
                )}
              </button>
            )}
            {compareSibling && (
              <button
                type="button"
                onClick={() => setCompareOpen((v) => !v)}
                title={isEn ? "A/B compare with sibling image" : "与同目录图片 A/B 对比"}
                aria-label={isEn ? "Compare images" : "对比图片"}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                  compareOpen
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                <Columns2 className="h-3 w-3" />
                <span className="hidden min-[480px]:inline">{isEn ? "A/B" : "对比"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              title={isEn ? "Open fullscreen lightbox" : "全屏灯箱查看"}
              aria-label={isEn ? "Fullscreen lightbox" : "全屏灯箱"}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
            >
              <Expand className="h-3 w-3" />
            </button>
          </>
        }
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
          !compareOpen && naturalSize ? (
            <span className="mr-1 hidden font-mono text-[10.5px] tabular-nums text-slate-500 sm:inline">
              {naturalSize.width} × {naturalSize.height}
            </span>
          ) : null
        }
        zoom={
          !compareOpen
            ? {
                percent: effectiveScale,
                atActual: isAtOneToOne,
                canZoomOut: Boolean(naturalSize) && effectiveScale > minAllowedScale + 0.005,
                canZoomIn: Boolean(naturalSize) && effectiveScale < MAX_IMAGE_SCALE - 0.005,
                onZoomOut: () => handleStepZoom(-1),
                onZoomIn: () => handleStepZoom(1),
                onActualSize: handleActualSize,
                onResetFit: handleResetFit,
              }
            : undefined
        }
      />

      {!compareOpen && session.annotateOpen && (
        <ImageAnnotationToolbar
          tool={session.tool}
          onToolChange={session.setTool}
          color={session.color}
          onColorChange={session.setColor}
          strokeWidth={session.strokeWidth}
          onStrokeWidthChange={session.setStrokeWidth}
          canUndo={session.canUndo}
          canRedo={session.canRedo}
          onUndo={session.undo}
          onRedo={session.redo}
          onRotate={session.rotate}
          flipX={session.transform.flipX}
          onToggleFlip={session.toggleFlip}
          pixelGrid={session.pixelGrid}
          onTogglePixelGrid={session.togglePixelGrid}
          sidebarOpen={session.sidebarOpen}
          onToggleSidebar={() => session.setSidebarOpen((v) => !v)}
          unresolvedCount={session.unresolvedCount}
          totalCount={session.annotations.length}
          sending={session.sending}
          canSend={session.unresolvedCount > 0}
          onClearAll={session.clearAll}
          onSend={() => void session.sendToAgent()}
          isEn={isEn}
        />
      )}

      {compareOpen && compareSibling ? (
        <ImageCompareView
          primarySrc={compareSwapped ? compareSibling.rawUrl : src}
          primaryName={compareSwapped ? compareSibling.name : name}
          compareSrc={compareSwapped ? src : compareSibling.rawUrl}
          compareName={compareSwapped ? name : compareSibling.name}
          siblings={siblings}
          backdrop={backdrop}
          isEn={isEn}
          annotations={session.annotations}
          onCommitAnnotations={session.commitAnnotations}
          onSelectCompare={(nextPath) => {
            setComparePath(nextPath);
            setCompareSwapped(false);
          }}
          onSwap={() => setCompareSwapped((v) => !v)}
          onClose={() => setCompareOpen(false)}
        />
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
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
              session.tool !== "pan"
                ? ""
                : isDragging
                  ? "cursor-grabbing"
                  : canPan
                    ? "cursor-grab"
                    : ""
            }`}
          >
            <div className={`flex min-h-full p-4 ${displaySize ? "w-max min-w-full" : "w-full"}`}>
              <div
                ref={frameRef}
                onClick={(e) => {
                  e.stopPropagation();
                  handleFrameClick(e);
                }}
                style={{
                  ...getImageBackdropStyle(backdrop),
                  transform: imageTransformCss,
                  transformOrigin: "center center",
                }}
                className={`relative m-auto shrink-0 rounded-xl border border-slate-200/80 shadow-xs ${
                  isSvg ? "p-4" : "overflow-visible"
                } ${cursorClass}`}
              >
                <div className="relative">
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
                        ? {
                            width: `${displaySize.width}px`,
                            height: `${displaySize.height}px`,
                            imageRendering: session.pixelGrid ? "pixelated" : undefined,
                          }
                        : {
                            imageRendering: session.pixelGrid ? "pixelated" : undefined,
                          }
                    }
                    className={`block select-none ${
                      displaySize ? "max-w-none" : "max-h-[75vh] max-w-full object-contain"
                    }`}
                  />
                  {session.pixelGrid && (
                    <div
                      className="pointer-events-none absolute inset-0"
                      style={{
                        backgroundImage:
                          "linear-gradient(to right, rgba(148,163,184,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.28) 1px, transparent 1px)",
                        backgroundSize: `${Math.max(4, Math.round(effectiveScale * 4))}px ${Math.max(4, Math.round(effectiveScale * 4))}px`,
                      }}
                    />
                  )}
                  {(session.annotateOpen || session.annotations.length > 0) && (
                    <ImageAnnotationOverlay
                      src={src}
                      annotations={session.annotations}
                      tool={session.tool}
                      color={session.color}
                      strokeWidth={session.strokeWidth}
                      naturalWidth={naturalSize?.width ?? 0}
                      naturalHeight={naturalSize?.height ?? 0}
                      interactive={session.annotateOpen}
                      hoveredId={session.hoveredId}
                      selectedId={session.selectedId}
                      onHoverChange={session.setHoveredId}
                      onSelectChange={session.setSelectedId}
                      onCommitAnnotations={session.commitAnnotations}
                      onCropComplete={session.handleCropComplete}
                      onColorPick={session.handleColorPick}
                      onResolveElement={
                        artifactPath && !/^(?:data:|https?:)/i.test(artifactPath)
                          ? session.handleResolveElement
                          : undefined
                      }
                      isEn={isEn}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {session.sidebarOpen && (
            <ImageAnnotationSidebar
              annotations={session.annotations}
              naturalWidth={naturalSize?.width ?? 0}
              naturalHeight={naturalSize?.height ?? 0}
              hoveredId={session.hoveredId}
              selectedId={session.selectedId}
              staleCount={session.staleCount}
              sending={session.sending}
              canSend={session.unresolvedCount > 0}
              onHoverChange={session.setHoveredId}
              onFocusItem={handleFocusAnnotation}
              onCycleStatus={session.cycleStatus}
              onDeleteItem={session.deleteItem}
              onClearAll={session.clearAll}
              onMigrateStale={session.migrateStale}
              onSend={() => void session.sendToAgent()}
              onDownloadPng={() => void session.downloadPng()}
              onCopyMarkdown={() => void session.copyMarkdown()}
              onExportJson={session.exportJson}
              onClose={() => session.setSidebarOpen(false)}
              isEn={isEn}
            />
          )}

          {session.toast && (
            <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900/92 px-3.5 py-1.5 text-[11px] font-medium text-white shadow-lg">
              {session.toast}
            </div>
          )}
        </div>
      )}

      {lightboxOpen && (
        <ImageLightboxModal
          src={src}
          name={name}
          isSvg={isSvg}
          backdrop={backdrop}
          isEn={isEn}
          mediaNav={mediaNav}
          annotations={session.annotations}
          onBackdropChange={setBackdrop}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
}
