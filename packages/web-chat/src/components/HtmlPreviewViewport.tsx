import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clampZoomScale, stepZoomScale } from "../utils/pan-zoom";
import {
  computeHtmlViewportLayout,
  injectHtmlMeasureScript,
  MAX_HTML_SCALE,
  MIN_HTML_SCALE,
  type HtmlMeasureSnapshot,
} from "../utils/preview-viewport";
import { PreviewToolbar, type PreviewMediaNavInfo } from "./PreviewToolbar";

const HTML_ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5] as const;

function clampHtmlScale(z: number): number {
  return clampZoomScale(Number(z.toFixed(3)), MIN_HTML_SCALE, MAX_HTML_SCALE);
}

function createMeasureToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `html-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface HtmlPreviewViewportProps {
  src?: string;
  srcDoc?: string;
  /** File-backed HTML source preloaded from /api/artifacts/meta so opaque sandboxed srcDoc can measure & fit on Frame 0 */
  initialSource?: string;
  title: string;
  isEn?: boolean;
  /** 原抽屉顶栏的路径信息，合并显示在「复制源码」按钮后面 */
  pathLabel?: string;
  pathTitle?: string;
  copiedPath?: boolean;
  onCopyPath?: () => void;
  onOpenFolder?: () => void;
  openingFolder?: boolean;
  mediaNav?: PreviewMediaNavInfo;
}

export function HtmlPreviewViewport({
  src,
  srcDoc,
  initialSource,
  title,
  isEn = false,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  mediaNav,
}: HtmlPreviewViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const docKey = `${src ?? ""}\0${srcDoc ?? ""}`;
  const prevDocKeyRef = useRef(docKey);
  const measureToken = useMemo(() => createMeasureToken(), [docKey]);

  // fit = 自动贴合窗口宽度；manual = 用户指定绝对缩放比（1 = 100% 原始像素）
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState<number>(1);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [fetchedSource, setFetchedSource] = useState<string | null>(() =>
    srcDoc === undefined && initialSource !== undefined ? initialSource : null,
  );
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState("");
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [measured, setMeasured] = useState<HtmlMeasureSnapshot | null>(null);
  const [overflowWidth, setOverflowWidth] = useState<number | null>(null);

  // 无论预览还是源码视图都预取源码，保证「复制源码」以及 opaque 沙箱测量随时可用
  useEffect(() => {
    setSourceError(null);
    if (srcDoc !== undefined) {
      setFetchedSource(null);
      return;
    }
    if (initialSource !== undefined) {
      setFetchedSource(initialSource);
      return;
    }
    setFetchedSource(null);
    if (!src) return;
    let cancelled = false;
    fetch(src, { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((txt) => {
        if (!cancelled) setFetchedSource(txt);
      })
      .catch((err) => {
        if (!cancelled) setSourceError((err as Error)?.message || "无法读取源码");
      });
    return () => {
      cancelled = true;
    };
  }, [src, srcDoc, initialSource]);

  const measureContainer = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const w = Math.floor(el.clientWidth);
    const h = Math.floor(el.clientHeight);
    if (w > 0 && h > 0) {
      setContainerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    }
  }, []);

  const requestIframeMeasure = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    // Also try postMessage probe for opaque sandboxed srcDoc iframes
    try {
      iframe.contentWindow?.postMessage({ __tedcubHtmlMeasureRequest: measureToken }, "*");
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, [measureToken]);

  // 仅在文档实际切换时重置状态（避免初次挂载的 passive useEffect 抹掉已经到达的测量结果）
  useLayoutEffect(() => {
    if (prevDocKeyRef.current !== docKey) {
      prevDocKeyRef.current = docKey;
      setMeasured(null);
      setOverflowWidth(null);
      setScaleMode("fit");
      setManualScale(1);
      const el = containerRef.current;
      if (el) {
        el.scrollLeft = 0;
        el.scrollTop = 0;
      }
    }
  }, [docKey]);

  // 同步测量滚动视口尺寸（首帧即拿到真实宽高，抽屉拉动 / 窗口缩放 / 展开切换时实时更新）
  useLayoutEffect(() => {
    const el = containerRef.current;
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
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measureContainer);
    });
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [measureContainer]);

  // 接收来自 opaque 沙箱 iframe 的只读尺寸上报（严格校验 event.source 与每挂载随机 nonce）
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.__tedcubHtmlMeasure !== measureToken) return;
      const rawW = Number(data.scrollWidth);
      const rawH = Number(data.scrollHeight);
      const rawVw = Number(data.viewportWidth);
      if (!Number.isFinite(rawW) || !Number.isFinite(rawH)) return;
      const scrollWidth = Math.max(320, Math.min(12000, Math.round(rawW)));
      const scrollHeight = Math.max(200, Math.min(30000, Math.round(rawH)));
      const viewportWidth = Number.isFinite(rawVw) && rawVw > 0 ? Math.round(rawVw) : 0;

      if (viewportWidth > 0 && scrollWidth > viewportWidth + 2) {
        setOverflowWidth((prev) => (prev && prev >= scrollWidth ? prev : scrollWidth));
      }
      setMeasured((prev) => {
        if (
          prev &&
          Math.abs(prev.scrollWidth - scrollWidth) <= 2 &&
          Math.abs(prev.scrollHeight - scrollHeight) <= 2 &&
          Math.abs(prev.viewportWidth - viewportWidth) <= 2
        ) {
          return prev;
        }
        return { scrollWidth, scrollHeight, viewportWidth };
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [measureToken]);

  // 容器宽度确定或变化后，通知 iframe 补测一次尺寸
  useEffect(() => {
    if (viewMode !== "preview" || containerSize.w <= 0) return;
    requestIframeMeasure();
    const t = window.setTimeout(requestIframeMeasure, 180);
    return () => window.clearTimeout(t);
  }, [containerSize.w, viewMode, requestIframeMeasure]);

  const resolvedSourceText = srcDoc !== undefined ? srcDoc : fetchedSource;
  const instrumentedSrcDoc = useMemo(() => {
    if (resolvedSourceText === null) return undefined;
    return injectHtmlMeasureScript(resolvedSourceText, measureToken);
  }, [resolvedSourceText, measureToken]);

  const waitingForSourceFetch = srcDoc === undefined && Boolean(src) && resolvedSourceText === null && !sourceError;

  const layout = computeHtmlViewportLayout({
    containerWidth: containerSize.w,
    containerHeight: containerSize.h,
    scaleMode,
    manualScale,
    measured,
    overflowWidth,
  });
  const effectiveScale = layout.effectiveScale;
  const atActual = Math.abs(effectiveScale - 1) < 0.01;

  const handleCopySource = async () => {
    if (!resolvedSourceText) return;
    try {
      await navigator.clipboard.writeText(resolvedSourceText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const applyManualScale = useCallback((next: number) => {
    setScaleMode("manual");
    setManualScale(clampHtmlScale(next));
  }, []);

  const handleFit = useCallback(() => {
    setScaleMode("fit");
    setManualScale(1);
    measureContainer();
    const el = containerRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
    requestIframeMeasure();
  }, [measureContainer, requestIframeMeasure]);

  const handleActualSize = useCallback(() => {
    applyManualScale(1);
  }, [applyManualScale]);

  const handleStepZoom = useCallback(
    (direction: -1 | 1) => {
      applyManualScale(
        stepZoomScale(effectiveScale, direction, HTML_ZOOM_STEPS, MIN_HTML_SCALE, MAX_HTML_SCALE),
      );
    },
    [effectiveScale, applyManualScale],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (viewMode !== "preview" || (!e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      applyManualScale(effectiveScale * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [viewMode, effectiveScale, applyManualScale]);

  return (
    <div className="flex min-h-0 flex-1 h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <PreviewToolbar
        isEn={isEn}
        onFit={viewMode === "preview" ? handleFit : undefined}
        fitActive={scaleMode === "fit"}
        fitTitle={
          isEn ? "Fit to window width (height scrolls)" : "缩放至适应窗口宽度（高度自然滚动）"
        }
        onToggleViewMode={() => setViewMode((v) => (v === "preview" ? "source" : "preview"))}
        viewMode={viewMode}
        onCopySource={resolvedSourceText ? handleCopySource : null}
        copiedSource={copied}
        pathLabel={pathLabel}
        pathTitle={pathTitle}
        copiedPath={copiedPath}
        onCopyPath={onCopyPath}
        onOpenFolder={onOpenFolder}
        openingFolder={openingFolder}
        externalHref={src}
        externalTitle={isEn ? "Open in new window" : "新窗口打开"}
        mediaNav={mediaNav}
        zoom={
          viewMode === "preview"
            ? {
                percent: effectiveScale,
                atActual,
                canZoomOut: effectiveScale > MIN_HTML_SCALE + 0.005,
                canZoomIn: effectiveScale < MAX_HTML_SCALE - 0.005,
                onZoomOut: () => handleStepZoom(-1),
                onZoomIn: () => handleStepZoom(1),
                onActualSize: handleActualSize,
                onResetFit: handleFit,
              }
            : undefined
        }
      />

      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-auto p-2">
        {viewMode === "source" ? (
          <div
            className="relative min-h-full rounded-lg border border-slate-200/80 bg-white p-3.5 shadow-xs"
            onMouseUp={() => {
              const sel = window.getSelection()?.toString().trim() || "";
              setSelectedQuote(sel.length >= 2 ? sel.slice(0, 1200) : "");
            }}
          >
            {selectedQuote && (
              <div className="sticky top-2 z-20 mb-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const snippet = `关于 \`${title}\` HTML 源码片段：\n\`\`\`html\n${selectedQuote}\n\`\`\`\n`;
                    window.dispatchEvent(
                      new CustomEvent("tedcub:insert-composer-quote", {
                        detail: { text: snippet },
                      }),
                    );
                    setSelectedQuote("");
                  }}
                  className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white shadow-md hover:bg-slate-800"
                >
                  {isEn ? "Quote to Chat →" : "引用选中代码到对话框 →"}
                </button>
              </div>
            )}
            {sourceError ? (
              <div className="text-xs text-rose-600">{sourceError}</div>
            ) : resolvedSourceText === null ? (
              <div className="text-xs text-slate-400">
                {isEn ? "Loading HTML source…" : "正在加载 HTML 源码…"}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-slate-800">
                {resolvedSourceText}
              </pre>
            )}
          </div>
        ) : waitingForSourceFetch ? (
          <div className="flex h-full min-h-[200px] items-center justify-center text-xs text-slate-400">
            {isEn ? "Loading preview…" : "正在加载预览…"}
          </div>
        ) : (
          <div
            className="mx-auto overflow-hidden rounded-lg border border-slate-200/80 bg-white shadow-xs"
            style={
              layout.useFluidFallback
                ? { width: "100%", height: `${layout.availableHeight}px` }
                : {
                    width: `${Math.max(160, layout.scaledWidth)}px`,
                    height: `${Math.max(200, layout.scaledHeight)}px`,
                  }
            }
          >
            <iframe
              ref={iframeRef}
              title={title}
              src={instrumentedSrcDoc !== undefined ? undefined : src}
              srcDoc={instrumentedSrcDoc}
              onLoad={() => {
                measureContainer();
                requestIframeMeasure();
                window.setTimeout(requestIframeMeasure, 300);
              }}
              sandbox="allow-scripts allow-forms"
              style={
                layout.useFluidFallback
                  ? { width: "100%", height: "100%" }
                  : {
                      width: `${layout.iframeWidth}px`,
                      height: `${layout.iframeHeight}px`,
                      transform: `scale(${effectiveScale})`,
                      transformOrigin: "top left",
                    }
              }
              className="border-0 bg-white"
            />
          </div>
        )}
      </div>
    </div>
  );
}
