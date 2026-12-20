import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  clampZoomScale,
  stepZoomScale,
  usePanZoomViewport,
} from "../utils/pan-zoom";
import { PreviewToolbar, type PreviewMediaNavInfo } from "./PreviewToolbar";

interface PdfPageEntry {
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
}

// 缩放档位按「百分比」定义（100% = 实际大小）
const PDF_ZOOM_PERCENT_STEPS = [25, 50, 75, 100, 125, 150, 200, 250, 300] as const;
const MIN_PDF_PERCENT = 20;
const MAX_PDF_PERCENT = 300;
// 100% 实际大小：PDF 1pt = 1/72in，屏幕 96dpi 下 1pt = 4/3 CSS px
const PDF_ACTUAL_SCALE = 96 / 72;
const MIN_PDF_SCALE = (MIN_PDF_PERCENT / 100) * PDF_ACTUAL_SCALE;
const MAX_PDF_SCALE = (MAX_PDF_PERCENT / 100) * PDF_ACTUAL_SCALE;

function clampPdfScale(z: number): number {
  return clampZoomScale(Number(z.toFixed(4)), MIN_PDF_SCALE, MAX_PDF_SCALE);
}

function pdfScaleToPercent(scale: number): number {
  return (scale / PDF_ACTUAL_SCALE) * 100;
}

function pdfPercentToScale(percent: number): number {
  return (percent / 100) * PDF_ACTUAL_SCALE;
}

/**
 * Adaptive Fit-Window PDF Previewer powered by lazy-loaded `pdfjs-dist`.
 * 缩放采用绝对比例：100% = 实际大小（96dpi），适应窗口 = 整页完整落在视口内。
 */
export function PdfReadOnlyPreview({
  rawUrl,
  name,
  isEn,
  expanded = false,
  onFailed,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  mediaNav,
}: {
  rawUrl: string;
  name: string;
  isEn: boolean;
  expanded?: boolean;
  onFailed: () => void;
  /** 原抽屉顶栏的路径信息，合并显示在工具栏里 */
  pathLabel?: string;
  pathTitle?: string;
  copiedPath?: boolean;
  onCopyPath?: () => void;
  onOpenFolder?: () => void;
  openingFolder?: boolean;
  mediaNav?: PreviewMediaNavInfo;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pagesColumnRef = useRef<HTMLDivElement | null>(null);
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const pdfDocRef = useRef<any>(null);
  const renderGenerationRef = useRef(0);
  const activeTasksRef = useRef<Array<{ cancel: () => void }>>([]);

  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [pages, setPages] = useState<PdfPageEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [fallbackIframe, setFallbackIframe] = useState(false);
  // fit = 整页适应窗口；manual = 绝对缩放比（1 = 100% 实际大小）
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState<number>(1);
  const [renderScale, setRenderScale] = useState<number | null>(null);

  const measureContainer = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const w = Math.floor(el.clientWidth);
    const h = Math.floor(el.clientHeight);
    if (w > 0 && h > 0) {
      setContainerSize((prev) =>
        Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2 ? prev : { w, h },
      );
    }
  }, []);

  // Track live container size synchronously before paint so first open & split <-> fullscreen immediately fit
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    let rafId = 0;
    measureContainer();
    rafId = window.requestAnimationFrame(measureContainer);

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measureContainer);
      return () => {
        if (rafId) window.cancelAnimationFrame(rafId);
        window.removeEventListener("resize", measureContainer);
      };
    }
    const observer = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measureContainer);
    });
    observer.observe(el);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [measureContainer]);

  // Reset zoom to Fit-Window whenever opening a new PDF or toggling fullscreen expand
  useEffect(() => {
    setScaleMode("fit");
    setManualScale(1);
    setRenderScale(null);
  }, [rawUrl, expanded]);

  // Load PDF document lazily when rawUrl changes
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFallbackIframe(false);
    setPages([]);
    setRenderScale(null);

    const prevDoc = pdfDocRef.current;
    pdfDocRef.current = null;
    if (prevDoc && typeof prevDoc.destroy === "function") {
      void prevDoc.destroy().catch(() => {});
    }

    void (async () => {
      try {
        const [resp, pdfjsLib, workerMod] = await Promise.all([
          fetch(rawUrl),
          import("pdfjs-dist"),
          import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
        ]);

        if (!resp.ok) {
          if (!cancelled) onFailed();
          return;
        }

        const buf = await resp.arrayBuffer();
        if (cancelled) return;

        if (workerMod?.default && pdfjsLib.GlobalWorkerOptions.workerSrc !== workerMod.default) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
        }

        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          verbosity: 0,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.().catch(() => {});
          return;
        }

        pdfDocRef.current = doc;
        const metaPages: PdfPageEntry[] = [];
        for (let i = 1; i <= doc.numPages; i += 1) {
          const page = await doc.getPage(i);
          if (cancelled) return;
          const vp = page.getViewport({ scale: 1 });
          metaPages.push({
            pageNumber: i,
            baseWidth: vp.width,
            baseHeight: vp.height,
          });
        }
        if (!cancelled) {
          setPages(metaPages);
        }
      } catch {
        if (!cancelled) {
          setFallbackIframe(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const task of activeTasksRef.current) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      activeTasksRef.current = [];
      const doc = pdfDocRef.current;
      pdfDocRef.current = null;
      if (doc && typeof doc.destroy === "function") {
        void doc.destroy().catch(() => {});
      }
    };
  }, [rawUrl, onFailed]);

  const maxBaseW = pages.reduce((m, p) => Math.max(m, p.baseWidth), 0);
  const maxBaseH = pages.reduce((m, p) => Math.max(m, p.baseHeight), 0);
  // 滚动区左右 px-2.5(20)/sm:px-4(32) + 页框 2px；上下 py-3(24)/sm:py-4(32) + 页框 2px
  const wide = containerSize.w >= 640;
  const availW = Math.max(40, containerSize.w - (wide ? 34 : 22));
  const availH = Math.max(40, containerSize.h - (wide ? 34 : 26));

  // 适应窗口：整页（含最高/最宽一页）完整落在视口内，且不放大超过 100% 实际大小
  const fitScale =
    maxBaseW > 0 && maxBaseH > 0 && containerSize.w > 0 && containerSize.h > 0
      ? Math.max(
          MIN_PDF_SCALE,
          Math.min(PDF_ACTUAL_SCALE, availW / maxBaseW, availH / maxBaseH),
        )
      : PDF_ACTUAL_SCALE;

  const effectiveScale =
    pages.length === 0 ? PDF_ACTUAL_SCALE : scaleMode === "fit" ? fitScale : manualScale;
  const effectivePercent = pdfScaleToPercent(effectiveScale);
  const atActual = Math.abs(effectivePercent - 100) < 1;

  // 连续捏合时防抖，避免每帧重渲染 canvas
  useEffect(() => {
    if (renderScale === null) {
      setRenderScale(effectiveScale);
      return;
    }
    if (Math.abs(effectiveScale - renderScale) < 0.005) return;
    const timer = window.setTimeout(() => setRenderScale(effectiveScale), 90);
    return () => window.clearTimeout(timer);
  }, [effectiveScale, renderScale]);

  // Render pages sharply at renderScale * devicePixelRatio
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || pages.length === 0 || renderScale === null || fallbackIframe) return;

    const gen = ++renderGenerationRef.current;
    for (const task of activeTasksRef.current) {
      try {
        task.cancel();
      } catch {
        // ignore
      }
    }
    activeTasksRef.current = [];

    setRendering(true);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    void (async () => {
      try {
        for (const entry of pages) {
          if (renderGenerationRef.current !== gen) return;
          const canvas = canvasRefs.current[entry.pageNumber];
          if (!canvas) continue;

          const page = await doc.getPage(entry.pageNumber);
          if (renderGenerationRef.current !== gen) return;

          const renderViewport = page.getViewport({ scale: renderScale * dpr });

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;

          canvas.width = Math.max(1, Math.floor(renderViewport.width));
          canvas.height = Math.max(1, Math.floor(renderViewport.height));

          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          const task = page.render({
            canvasContext: ctx,
            viewport: renderViewport,
          });
          activeTasksRef.current.push(task);
          await task.promise;
        }
      } catch (err: any) {
        if (err?.name !== "RenderingCancelledException" && renderGenerationRef.current === gen) {
          setFallbackIframe(true);
        }
      } finally {
        if (renderGenerationRef.current === gen) {
          setRendering(false);
        }
      }
    })();
  }, [pages, renderScale, fallbackIframe]);

  const handlePinchScale = useCallback((nextScale: number) => {
    setScaleMode("manual");
    setManualScale(clampPdfScale(nextScale));
  }, []);

  const {
    isDragging,
    handlePointerDown,
    captureAnchor,
    scheduleAnchor,
    applyPendingAnchor,
  } = usePanZoomViewport({
    scrollRef: scrollContainerRef,
    contentRef: pagesColumnRef,
    currentScale: effectiveScale,
    minScale: MIN_PDF_SCALE,
    maxScale: MAX_PDF_SCALE,
    enabled: !fallbackIframe && !loading && pages.length > 0,
    onZoomScaleChange: handlePinchScale,
  });

  useLayoutEffect(() => {
    applyPendingAnchor();
  }, [effectiveScale, applyPendingAnchor]);

  const applyManualScale = useCallback(
    (nextZoom: number) => {
      scheduleAnchor(captureAnchor());
      setScaleMode("manual");
      setManualScale(clampPdfScale(nextZoom));
    },
    [captureAnchor, scheduleAnchor],
  );

  const handleStepZoom = useCallback(
    (delta: -1 | 1) => {
      const nextPercent = stepZoomScale(
        effectivePercent,
        delta,
        PDF_ZOOM_PERCENT_STEPS,
        MIN_PDF_PERCENT,
        MAX_PDF_PERCENT,
      );
      applyManualScale(pdfPercentToScale(nextPercent));
    },
    [effectivePercent, applyManualScale],
  );

  const handleFit = useCallback(() => {
    setScaleMode("fit");
    setManualScale(1);
    measureContainer();
    const el = scrollContainerRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [measureContainer]);

  const handleActualSize = useCallback(() => {
    applyManualScale(PDF_ACTUAL_SCALE);
  }, [applyManualScale]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      handleStepZoom(1);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      handleStepZoom(-1);
    } else if (e.key === "0") {
      e.preventDefault();
      handleFit();
    } else if (e.key === "1") {
      e.preventDefault();
      handleActualSize();
    }
  };

  const canZoom = !fallbackIframe && !loading && pages.length > 0;

  return (
    <div className="relative flex min-h-0 flex-1 h-full w-full flex-col bg-[#f3f5f8]">
      <PreviewToolbar
        isEn={isEn}
        onFit={canZoom ? handleFit : undefined}
        fitActive={scaleMode === "fit"}
        fitTitle={isEn ? "Fit page to window (0)" : "缩放至整页适应窗口 (0)"}
        pathLabel={pathLabel}
        pathTitle={pathTitle}
        copiedPath={copiedPath}
        onCopyPath={onCopyPath}
        onOpenFolder={onOpenFolder}
        openingFolder={openingFolder}
        mediaNav={mediaNav}
        rightExtra={
          pages.length > 0 ? (
            <span className="mr-1 inline-flex items-center gap-1 text-[10.5px] text-slate-500">
              <span className="font-medium text-slate-600">
                {isEn
                  ? `${pages.length} page${pages.length > 1 ? "s" : ""}`
                  : `共 ${pages.length} 页`}
              </span>
              {rendering && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
            </span>
          ) : undefined
        }
        zoom={
          canZoom
            ? {
                percent: effectivePercent / 100,
                atActual,
                canZoomOut: effectivePercent > MIN_PDF_PERCENT + 0.5,
                canZoomIn: effectivePercent < MAX_PDF_PERCENT - 0.5,
                onZoomOut: () => handleStepZoom(-1),
                onZoomIn: () => handleStepZoom(1),
                onActualSize: handleActualSize,
                onResetFit: handleFit,
              }
            : undefined
        }
      />

      <div
        ref={scrollContainerRef}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        className={`relative min-h-0 flex-1 overflow-auto overscroll-contain outline-none select-none ${
          isDragging ? "cursor-grabbing" : canZoom && effectivePercent > 101 ? "cursor-grab" : ""
        }`}
      >
        {loading ? (
          <div className="flex h-full min-h-[200px] items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{isEn ? "Rendering PDF..." : "正在渲染 PDF…"}</span>
          </div>
        ) : fallbackIframe ? (
          <iframe
            key={rawUrl}
            title={name}
            src={`${rawUrl}#view=FitH`}
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <div
            ref={pagesColumnRef}
            className="flex min-h-full w-max min-w-full flex-col items-center gap-3.5 px-2.5 py-3 sm:px-4 sm:py-4"
          >
            {pages.map((entry) => {
              const estWidth = Math.max(1, Math.floor(entry.baseWidth * effectiveScale));
              const estHeight = Math.max(1, Math.floor(entry.baseHeight * effectiveScale));
              return (
                <div
                  key={entry.pageNumber}
                  style={{ width: `${estWidth}px`, height: `${estHeight}px` }}
                  className="shrink-0 overflow-hidden rounded-lg border border-slate-200/85 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.06)]"
                >
                  <canvas
                    ref={(node) => {
                      canvasRefs.current[entry.pageNumber] = node;
                    }}
                    className="block h-full w-full"
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
