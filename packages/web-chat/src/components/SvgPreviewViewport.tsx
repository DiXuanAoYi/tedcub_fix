import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
  parseSvgIntrinsicDimensions,
  resolveSvgNaturalSize,
} from "../utils/preview-viewport";
import { ImageAnnotationOverlay } from "./ImageAnnotationOverlay";
import { ImageAnnotationSidebar } from "./ImageAnnotationSidebar";
import { ImageAnnotationToolbar } from "./ImageAnnotationToolbar";
import { ImageCompareView, type ImageSiblingOption } from "./ImageCompareView";
import { ImageLightboxModal } from "./ImageLightboxModal";
import {
  PreviewToolbar,
  type PreviewMediaNavInfo,
} from "./PreviewToolbar";

export type SvgMediaNavInfo = PreviewMediaNavInfo;

interface SvgPreviewViewportProps {
  src?: string;
  svgCode?: string;
  name: string;
  artifactPath?: string;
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
  /** 将合成带标注 PNG 或局部裁剪图连同坐标回传到对话输入框 */
  onCiteMedia?: (payload: { text: string; attachment?: ChatAttachment }) => void;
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
  artifactPath,
  isEn = false,
  pathLabel,
  pathTitle,
  copiedPath = false,
  onCopyPath,
  onOpenFolder,
  openingFolder = false,
  mediaNav,
  onCiteMedia,
}: SvgPreviewViewportProps) {
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  // fit = 始终自动贴合窗口；manual = 用户指定绝对缩放比（1 = 100% 原始像素）
  const [scaleMode, setScaleMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState<number>(1);
  const [backdrop, setBackdrop] = useState<ImageBackdropMode>("white");
  const [copyImgStatus, setCopyImgStatus] = useState<"idle" | "image" | "svg-text" | "failed">("idle");
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [siblings, setSiblings] = useState<ImageSiblingOption[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparePath, setComparePath] = useState<string | null>(null);
  const [compareSwapped, setCompareSwapped] = useState(false);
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

  const compareSibling = siblings.find((s) => s.path === comparePath) ?? siblings[0] ?? null;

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
  const frameRef = useRef<HTMLDivElement | null>(null);

  const session = useImageAnnotationSession({
    src: dataUri,
    name,
    artifactPath,
    kind: "svg",
    naturalWidth: natural?.w ?? 0,
    naturalHeight: natural?.h ?? 0,
    isEn,
    onCiteMedia,
  });

  const handleFocusAnnotation = useCallback(
    (item: (typeof session.annotations)[number]) => {
      session.setSelectedId(item.id);
      const el = scrollRef.current;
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

  const handleCopyImage = useCallback(async () => {
    if (!dataUri) return;
    const res = await copyImageToClipboard({
      src: dataUri,
      isSvg: true,
      svgSource: resolvedSource,
    });
    setCopyImgStatus(res);
    window.setTimeout(() => setCopyImgStatus("idle"), 1800);
  }, [dataUri, resolvedSource]);

  return (
    <div className="flex min-h-0 flex-1 h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <PreviewToolbar
        isEn={isEn}
        onFit={viewMode === "preview" && !compareOpen ? handleFit : undefined}
        fitActive={isFit && !compareOpen}
        onToggleViewMode={() => {
          setCompareOpen(false);
          setViewMode((v) => (v === "preview" ? "source" : "preview"));
        }}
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
          viewMode === "preview" && !compareOpen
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
                title={isEn ? "Copy SVG as PNG image" : "复制图片到剪贴板"}
                aria-label={isEn ? "Copy image" : "复制图片"}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 transition hover:bg-slate-200"
              >
                {copyImgStatus === "image" || copyImgStatus === "svg-text" ? (
                  <Check className="h-3 w-3 text-emerald-600" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span className="hidden min-[560px]:inline">
                  {copyImgStatus === "image"
                    ? isEn
                      ? "Copied"
                      : "已复制"
                    : copyImgStatus === "svg-text"
                      ? isEn
                        ? "SVG"
                        : "已复制"
                      : copyImgStatus === "failed"
                        ? isEn
                          ? "Failed"
                          : "失败"
                        : isEn
                          ? "Copy Img"
                          : "复制图"}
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
                  aria-label={isEn ? "Annotate SVG" : "标注 SVG"}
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
          ) : undefined
        }
      />

      {viewMode === "preview" && !compareOpen && session.annotateOpen && (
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

      {viewMode === "preview" && compareOpen && compareSibling && dataUri ? (
        <ImageCompareView
          primarySrc={compareSwapped ? compareSibling.rawUrl : dataUri}
          primaryName={compareSwapped ? compareSibling.name : name}
          compareSrc={compareSwapped ? dataUri : compareSibling.rawUrl}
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
          <div
            ref={scrollRef}
            tabIndex={0}
            onKeyDown={(e) => {
              if (viewMode === "preview") session.handleShortcutKey(e);
            }}
            className="relative min-h-0 flex-1 overflow-auto p-3 outline-none"
          >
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
                style={getImageBackdropStyle(backdrop)}
              >
                {dataUri ? (
                  <div
                    ref={frameRef}
                    className="relative shrink-0"
                    style={{
                      transform: getImageTransformCss(session.transform),
                      transformOrigin: "center center",
                    }}
                  >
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
                              imageRendering: session.pixelGrid ? "pixelated" : undefined,
                            }
                          : {
                              maxWidth: "100%",
                              maxHeight: "100%",
                              imageRendering: session.pixelGrid ? "pixelated" : undefined,
                            }
                      }
                      className="block shrink-0 select-none"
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
                        src={dataUri}
                        annotations={session.annotations}
                        tool={session.tool}
                        color={session.color}
                        strokeWidth={session.strokeWidth}
                        naturalWidth={natural?.w ?? 0}
                        naturalHeight={natural?.h ?? 0}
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
                ) : (
                  <span className="text-xs text-slate-400">{isEn ? "Empty SVG" : "暂无 SVG 内容"}</span>
                )}
              </div>
            )}
          </div>

          {viewMode === "preview" && session.sidebarOpen && (
            <ImageAnnotationSidebar
              annotations={session.annotations}
              naturalWidth={natural?.w ?? 0}
              naturalHeight={natural?.h ?? 0}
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

      {lightboxOpen && dataUri && (
        <ImageLightboxModal
          src={dataUri}
          name={name}
          isSvg
          svgSource={resolvedSource}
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
