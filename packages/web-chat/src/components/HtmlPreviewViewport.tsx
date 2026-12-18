import React, { useCallback, useEffect, useRef, useState } from "react";
import { Code2, ExternalLink, Eye, Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

interface HtmlPreviewViewportProps {
  src?: string;
  srcDoc?: string;
  title: string;
  isEn?: boolean;
}

export function HtmlPreviewViewport({
  src,
  srcDoc,
  title,
  isEn = false,
}: HtmlPreviewViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const [mode, setMode] = useState<"fit" | "actual">("fit");
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [fetchedSource, setFetchedSource] = useState<string | null>(null);

  useEffect(() => {
    if (viewMode !== "source" || srcDoc || !src) return;
    let cancelled = false;
    fetch(src)
      .then((r) => (r.ok ? r.text() : ""))
      .then((txt) => {
        if (!cancelled) setFetchedSource(txt);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [viewMode, src, srcDoc]);
  const [manualZoom, setManualZoom] = useState<number>(1);
  const [containerWidth, setContainerWidth] = useState<number>(600);
  const [contentSize, setContentSize] = useState<{ width: number; height: number }>({
    width: 1024,
    height: 760,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(entry.contentRect.width);
        }
      }
    });
    ro.observe(el);
    setContainerWidth(el.clientWidth || 600);
    return () => ro.disconnect();
  }, []);

  const measureIframeContent = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    try {
      const doc = iframe.contentDocument;
      if (!doc || !doc.documentElement) return;
      const body = doc.body;
      const measuredW = Math.max(
        doc.documentElement.scrollWidth || 0,
        body?.scrollWidth || 0,
        640,
      );
      const measuredH = Math.max(
        doc.documentElement.scrollHeight || 0,
        body?.scrollHeight || 0,
        480,
      );
      setContentSize({ width: measuredW, height: measuredH });
    } catch {
      setContentSize({ width: 1200, height: 820 });
    }
  }, []);

  const fitScale =
    containerWidth > 40 && contentSize.width > containerWidth
      ? Math.max(0.25, Math.min(1, (containerWidth - 16) / contentSize.width))
      : 1;

  const effectiveScale = mode === "fit" ? fitScale * manualZoom : manualZoom;
  const scaledWidth = Math.round(contentSize.width * effectiveScale);
  const scaledHeight = Math.round(contentSize.height * effectiveScale);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    setManualZoom((prev) => Math.max(0.3, Math.min(2.5, Number((prev + delta).toFixed(2)))));
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setMode("fit");
              setManualZoom(1);
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              mode === "fit" && manualZoom === 1
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            <Maximize2 className="h-3 w-3" />
            <span>{isEn ? "Fit Window" : "适应窗口"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("actual");
              setManualZoom(1);
            }}
            className={`rounded-md px-2 py-0.5 font-medium transition ${
              mode === "actual" && manualZoom === 1
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => setViewMode((v) => (v === "preview" ? "source" : "preview"))}
            className={`ml-1 inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
              viewMode === "source"
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {viewMode === "source" ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            <span>{viewMode === "source" ? (isEn ? "Preview" : "预览") : isEn ? "Source" : "源码"}</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setManualZoom((z) => Math.max(0.3, Number((z - 0.15).toFixed(2))))}
            title={isEn ? "Zoom Out" : "缩小"}
            className="rounded p-1 hover:bg-slate-100"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[10.5px] text-slate-500">
            {Math.round(effectiveScale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setManualZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
            title={isEn ? "Zoom In" : "放大"}
            className="rounded p-1 hover:bg-slate-100"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("fit");
              setManualZoom(1);
              measureIframeContent();
            }}
            title={isEn ? "Reset & Re-fit" : "重置适应"}
            className="rounded p-1 hover:bg-slate-100"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          {src && (
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              title={isEn ? "Open in new window" : "新窗口打开"}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>

      <div ref={containerRef} onWheel={handleWheel} className="relative flex-1 overflow-auto p-2">
        {mode === "actual" && manualZoom === 1 ? (
          <iframe
            ref={iframeRef}
            title={title}
            src={src}
            srcDoc={srcDoc}
            onLoad={measureIframeContent}
            sandbox="allow-scripts allow-forms allow-same-origin"
            className="h-full min-h-[560px] w-full rounded-lg border border-slate-200/80 bg-white shadow-xs"
          />
        ) : (
          <div
            className="mx-auto overflow-hidden rounded-lg border border-slate-200/80 bg-white shadow-xs"
            style={{
              width: `${Math.max(240, scaledWidth)}px`,
              height: `${Math.max(360, scaledHeight)}px`,
            }}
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
              sandbox="allow-scripts allow-forms allow-same-origin"
              style={{
                width: `${contentSize.width}px`,
                height: `${contentSize.height}px`,
                transform: `scale(${effectiveScale})`,
                transformOrigin: "top left",
              }}
              className="border-0 bg-white"
            />
          </div>
        )}
      </div>
    </div>
  );
}
