import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Grid } from "lucide-react";
import {
  parseSvgIntrinsicDimensions,
  resolveSvgNaturalSize,
} from "../utils/preview-viewport";
import {
  PreviewToolbar,
  type PreviewMediaNavInfo,
} from "./PreviewToolbar";

export type SvgMediaNavInfo = PreviewMediaNavInfo;

interface SvgPreviewViewportProps {
  src?: string;
  svgCode?: string;
  name: string;
  isEn?: boolean;
  /** 原抽屉顶栏的路径信息，合并显示在「复制源码」按钮后面 */
  pathLabel?: string;
  pathTitle?: string;
  copiedPath?: boolean;
  onCopyPath?: () => void;
  onOpenFolder?: () => void;
  openingFolder?: boolean;
  /** 同一会话内的媒体翻页（原抽屉顶栏内容），合并进工具栏右侧 */
  mediaNav?: PreviewMediaNavInfo;
}

// 外层滚动区 p-3（24）+ 内层画布 p-4（32）+ 边框（2）
const STAGE_CHROME = 58;
const SVG_ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8] as const;
const MIN_SVG_SCALE = 0.05;
const MAX_SVG_SCALE = 8;

function clampSvgScale(z: number): number {
  return Math.min(MAX_SVG_SCALE, Math.max(MIN_SVG_SCALE, Number(z.toFixed(3))));
}

export function SvgPreviewViewport({
  src,
  svgCode,
  name,
  isEn = false,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  mediaNav,
}: SvgPreviewViewportProps) {
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  // fit = 始终自动贴合窗口；manual = 用户指定绝对缩放比（1 = 100% 原始像素）
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState<number>(1);
  const [checkerboard, setCheckerboard] = useState(false);
  const [fetchedSource, setFetchedSource] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedQuote, setSelectedQuote] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(() => {
    const parsed = parseSvgIntrinsicDimensions(svgCode);
    return parsed ? { w: parsed.w, h: parsed.h } : null;
  });

  useEffect(() => {
    setFetchedSource(null);
    if (svgCode !== undefined || !src) return;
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
  }, [src, svgCode]);

  const resolvedSource = svgCode !== undefined ? svgCode : fetchedSource;

  const dataUri = useMemo(() => {
    if (src) return src;
    if (!svgCode) return "";
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgCode)}`;
  }, [src, svgCode]);

  const prevDataUriRef = useRef(dataUri);

  const measureViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const w = Math.floor(el.clientWidth);
    const h = Math.floor(el.clientHeight);
    if (w > 0 && h > 0) {
      setViewport((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    }
  }, []);

  const syncImageNatural = useCallback(
    (imgEl?: HTMLImageElement | null, sourceOverride?: string | null) => {
      const target = imgEl ?? imgRef.current;
      const source = sourceOverride !== undefined ? sourceOverride : resolvedSource;
      const imgDims =
        target && target.complete && target.naturalWidth > 0 && target.naturalHeight > 0
          ? { w: target.naturalWidth, h: target.naturalHeight }
          : null;
      const next = resolveSvgNaturalSize(imgDims, source);
      if (next) {
        setNatural((prev) => (prev && prev.w === next.w && prev.h === next.h ? prev : next));
      } else if (target && target.complete) {
        setNatural((prev) => prev ?? { w: 1200, h: 800 });
      }
    },
    [resolvedSource],
  );

  // 仅在图像源实际切换时重置状态（避免初次挂载时 passive useEffect 晚于同步/缓存 img.onLoad 把 natural 抹回 null）
  useLayoutEffect(() => {
    if (prevDataUriRef.current !== dataUri) {
      prevDataUriRef.current = dataUri;
      const parsed = parseSvgIntrinsicDimensions(svgCode);
      setNatural(parsed ? { w: parsed.w, h: parsed.h } : null);
      setScaleMode("fit");
      setManualScale(1);
      scrollRef.current?.scrollTo({ top: 0, left: 0 });
    }
    syncImageNatural(imgRef.current, resolvedSource);
  }, [dataUri, svgCode, resolvedSource, syncImageNatural]);

  // 真实测量预览视口尺寸（useLayoutEffect 保证首帧即拿到准确宽高，随抽屉/窗口缩放实时更新）
  useLayoutEffect(() => {
    if (viewMode !== "preview") return;
    const el = scrollRef.current;
    if (!el) return;
    measureViewport();
    const rafId = window.requestAnimationFrame(measureViewport);
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measureViewport);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.removeEventListener("resize", measureViewport);
      };
    }
    const ro = new ResizeObserver(measureViewport);
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [viewMode, measureViewport]);

  // 适应窗口 = 把整张图缩到容器内（只缩小不放大，100% 为原始像素）
  const fitScale = useMemo(() => {
    if (!natural || natural.w <= 0 || natural.h <= 0) return 1;
    const availW = viewport.w - STAGE_CHROME;
    const availH = viewport.h - STAGE_CHROME;
    if (availW <= 40 || availH <= 40) return 1;
    return Math.max(MIN_SVG_SCALE, Math.min(1, availW / natural.w, availH / natural.h));
  }, [natural, viewport]);

  const effectiveScale = scaleMode === "fit" ? fitScale : manualScale;
  const isFit = scaleMode === "fit";
  const atActual = Math.abs(effectiveScale - 1) < 0.01;

  const handleFit = useCallback(() => {
    setScaleMode("fit");
    measureViewport();
    syncImageNatural(imgRef.current);
    scrollRef.current?.scrollTo({ top: 0, left: 0 });
  }, [measureViewport, syncImageNatural]);

  const applyManualScale = useCallback((next: number) => {
    setScaleMode("manual");
    setManualScale(clampSvgScale(next));
  }, []);

  const handleActualSize = useCallback(() => {
    applyManualScale(1);
  }, [applyManualScale]);

  const handleStepZoom = useCallback(
    (direction: -1 | 1) => {
      let next: number;
      if (direction > 0) {
        next =
          SVG_ZOOM_STEPS.find((s) => s > effectiveScale + 0.02 && s <= MAX_SVG_SCALE) ??
          MAX_SVG_SCALE;
      } else {
        next =
          [...SVG_ZOOM_STEPS].reverse().find((s) => s < effectiveScale - 0.02) ?? MIN_SVG_SCALE;
      }
      applyManualScale(next);
    },
    [effectiveScale, applyManualScale],
  );

  const handleCopy = async () => {
    if (!resolvedSource) return;
    try {
      await navigator.clipboard.writeText(resolvedSource);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex min-h-0 flex-1 h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <PreviewToolbar
        isEn={isEn}
        onFit={viewMode === "preview" ? handleFit : undefined}
        fitActive={isFit}
        onToggleViewMode={() => setViewMode((v) => (v === "preview" ? "source" : "preview"))}
        viewMode={viewMode}
        onCopySource={resolvedSource ? handleCopy : null}
        copiedSource={copied}
        pathLabel={pathLabel}
        pathTitle={pathTitle}
        copiedPath={copiedPath}
        onCopyPath={onCopyPath}
        onOpenFolder={onOpenFolder}
        openingFolder={openingFolder}
        mediaNav={mediaNav}
        zoom={
          viewMode === "preview"
            ? {
                percent: effectiveScale,
                atActual,
                canZoomOut: effectiveScale > MIN_SVG_SCALE + 0.005,
                canZoomIn: effectiveScale < MAX_SVG_SCALE - 0.005,
                onZoomOut: () => handleStepZoom(-1),
                onZoomIn: () => handleStepZoom(1),
                onActualSize: handleActualSize,
                onResetFit: handleFit,
              }
            : undefined
        }
        extraLeft={
          viewMode === "preview" ? (
            <button
              type="button"
              onClick={() => setCheckerboard((v) => !v)}
              title={isEn ? "Toggle transparent grid" : "切换透明棋盘格背景"}
              aria-label={isEn ? "Toggle transparent grid" : "切换透明棋盘格背景"}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                checkerboard
                  ? "bg-slate-800 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Grid className="h-3 w-3" />
            </button>
          ) : undefined
        }
      />

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto p-3">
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
                    const snippet = `关于 \`${name}\` SVG 源码片段：\n\`\`\`svg\n${selectedQuote}\n\`\`\`\n`;
                    window.dispatchEvent(
                      new CustomEvent("tedcub:insert-composer-quote", {
                        detail: { text: snippet },
                      }),
                    );
                    setSelectedQuote("");
                  }}
                  className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white shadow-md"
                >
                  {isEn ? "Quote to Chat →" : "引用选中代码到对话框 →"}
                </button>
              </div>
            )}
            <pre className="whitespace-pre-wrap break-all font-mono text-[11.5px] leading-relaxed text-slate-800">
              {resolvedSource ?? (isEn ? "Loading SVG source…" : "正在加载 SVG 源码…")}
            </pre>
          </div>
        ) : (
          <div
            className={`flex min-h-full items-center justify-center rounded-xl border border-slate-200/80 p-4 shadow-xs ${
              natural ? "w-max min-w-full" : "w-full"
            }`}
            style={
              checkerboard
                ? {
                    backgroundColor: "#ffffff",
                    backgroundImage:
                      "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
                    backgroundSize: "16px 16px",
                    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
                  }
                : { backgroundColor: "#ffffff" }
            }
          >
            {dataUri ? (
              <img
                ref={imgRef}
                key={dataUri}
                src={dataUri}
                alt={name}
                draggable={false}
                onLoad={(e) => {
                  measureViewport();
                  syncImageNatural(e.currentTarget);
                }}
                onError={() => setNatural((prev) => prev ?? { w: 1200, h: 800 })}
                style={
                  natural
                    ? {
                        width: Math.max(1, Math.round(natural.w * effectiveScale)),
                        height: Math.max(1, Math.round(natural.h * effectiveScale)),
                        maxWidth: "none",
                        maxHeight: "none",
                      }
                    : { maxWidth: "100%", maxHeight: "100%" }
                }
                className="shrink-0 select-none"
              />
            ) : (
              <span className="text-xs text-slate-400">{isEn ? "Empty SVG" : "暂无 SVG 内容"}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
