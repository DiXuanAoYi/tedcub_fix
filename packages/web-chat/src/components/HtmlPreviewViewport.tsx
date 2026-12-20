import React, { useCallback, useEffect, useRef, useState } from "react";
import { clampZoomScale, stepZoomScale } from "../utils/pan-zoom";
import { PreviewToolbar, type PreviewMediaNavInfo } from "./PreviewToolbar";

const HTML_ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5] as const;
const MIN_HTML_SCALE = 0.15;
const MAX_HTML_SCALE = 3;
// 滚动区 p-2（16）+ 画布边框（2）
const HTML_STAGE_CHROME = 18;

function clampHtmlScale(z: number): number {
  return clampZoomScale(Number(z.toFixed(3)), MIN_HTML_SCALE, MAX_HTML_SCALE);
}

interface HtmlPreviewViewportProps {
  src?: string;
  srcDoc?: string;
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

  // fit = 自动贴合窗口宽度；manual = 用户指定绝对缩放比（1 = 100% 原始像素）
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState<number>(1);
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [fetchedSource, setFetchedSource] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState("");
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [contentSize, setContentSize] = useState<{ width: number; height: number }>({
    width: 1024,
    height: 760,
  });
  // Opaque sandboxed iframes cannot expose contentDocument; track whether we got a real DOM measurement.
  const [hasMeasuredDom, setHasMeasuredDom] = useState(false);

  // 无论预览还是源码视图都预取源码，保证「复制源码」随时可用
  useEffect(() => {
    setFetchedSource(null);
    setSourceError(null);
    if (srcDoc !== undefined || !src) return;
    let cancelled = false;
    fetch(src)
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
  }, [src, srcDoc]);

  // 切换文档后回到「适应窗口」
  useEffect(() => {
    setHasMeasuredDom(false);
    setContentSize({ width: 1024, height: 760 });
    setScaleMode("fit");
    setManualScale(1);
    const el = containerRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [src, srcDoc]);

  // 测量滚动视口尺寸（抽屉拉动 / 窗口缩放 / 展开切换时实时更新）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      setContainerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    });
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const measureIframeContent = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    try {
      const doc = iframe.contentDocument;
      if (!doc || !doc.documentElement) {
        // Opaque-origin sandboxed iframe: contentDocument is null by spec.
        // Fall back to fluid container fill so the iframe scrolls internally instead of clipping at 1024x760.
        setHasMeasuredDom(false);
        return;
      }
      const body = doc.body;
      const measuredW = Math.max(
        320,
        Math.round(Math.max(doc.documentElement.scrollWidth || 0, body?.scrollWidth || 0)),
      );
      const measuredH = Math.max(
        200,
        Math.round(Math.max(doc.documentElement.scrollHeight || 0, body?.scrollHeight || 0)),
      );
      setHasMeasuredDom(true);
      setContentSize((prev) =>
        prev.width === measuredW && prev.height === measuredH
          ? prev
          : { width: measuredW, height: measuredH },
      );
    } catch {
      setHasMeasuredDom(false);
    }
  }, []);

  // 内容宽度重排后高度可能变化，补测一次让滚动区高度同步
  useEffect(() => {
    if (viewMode !== "preview") return;
    const t = window.setTimeout(() => measureIframeContent(), 180);
    return () => window.clearTimeout(t);
  }, [contentSize.width, viewMode, measureIframeContent]);

  const availableWidth = Math.max(80, containerSize.w - HTML_STAGE_CHROME);
  const availableHeight = Math.max(360, containerSize.h - HTML_STAGE_CHROME);
  const useFluidOpaqueViewport = !hasMeasuredDom && scaleMode === "fit";
  // 适应窗口：整页宽度铺满视口且绝不放大超过 100%（高度自然滚动）；opaque 沙箱下铺满视口并由 iframe 内部滚动
  const fitScale = useFluidOpaqueViewport
    ? 1
    : contentSize.width > 0 && containerSize.w > 40
      ? Math.max(MIN_HTML_SCALE, Math.min(1, availableWidth / contentSize.width))
      : 1;

  const effectiveScale = scaleMode === "fit" ? fitScale : manualScale;
  const effectiveContentWidth = hasMeasuredDom ? contentSize.width : Math.max(320, availableWidth);
  const effectiveContentHeight = hasMeasuredDom ? contentSize.height : Math.max(360, availableHeight);
  const scaledWidth = Math.round(effectiveContentWidth * effectiveScale);
  const scaledHeight = Math.round(effectiveContentHeight * effectiveScale);
  const atActual = Math.abs(effectiveScale - 1) < 0.01;

  const resolvedSourceText = srcDoc !== undefined ? srcDoc : fetchedSource;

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
    const el = containerRef.current;
    if (el) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
    measureIframeContent();
  }, [measureIframeContent]);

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
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100/70">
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

      <div ref={containerRef} className="relative flex-1 overflow-auto p-2">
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
        ) : (
          <div
            className="mx-auto overflow-hidden rounded-lg border border-slate-200/80 bg-white shadow-xs"
            style={
              useFluidOpaqueViewport
                ? { width: "100%", height: `${availableHeight}px` }
                : {
                    width: `${Math.max(160, scaledWidth)}px`,
                    height: `${Math.max(200, scaledHeight)}px`,
                  }
            }
          >
            <iframe
              ref={iframeRef}
              title={title}
              src={src}
              srcDoc={srcDoc}
              onLoad={() => {
                measureIframeContent();
                window.setTimeout(measureIframeContent, 350);
              }}
              sandbox="allow-scripts allow-forms"
              style={
                useFluidOpaqueViewport
                  ? { width: "100%", height: "100%" }
                  : {
                      width: `${effectiveContentWidth}px`,
                      height: `${effectiveContentHeight}px`,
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
