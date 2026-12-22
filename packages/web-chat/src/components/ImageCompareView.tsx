import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Columns2,
  Flame,
  Layers,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  getImageBackdropStyle,
  type ImageBackdropMode,
} from "../utils/image-clipboard";
import {
  computePixelDiffHeatmap,
  type ImageAnnotationItem,
} from "../utils/image-annotations";
import { ImageAnnotationOverlay } from "./ImageAnnotationOverlay";

export interface ImageSiblingOption {
  name: string;
  path: string;
  rawUrl: string;
  ext: string;
  unresolvedCount?: number;
}

export type ImageCompareMode = "wipe" | "side" | "onion" | "diff";

export function ImageCompareView({
  primarySrc,
  primaryName,
  compareSrc,
  compareName,
  siblings,
  backdrop,
  isEn,
  annotations,
  onCommitAnnotations,
  onSelectCompare,
  onSwap,
  onClose,
}: {
  primarySrc: string;
  primaryName: string;
  compareSrc: string;
  compareName: string;
  siblings: ImageSiblingOption[];
  backdrop: ImageBackdropMode;
  isEn: boolean;
  annotations?: ImageAnnotationItem[];
  onCommitAnnotations?: (next: ImageAnnotationItem[]) => void;
  onSelectCompare: (path: string) => void;
  onSwap: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<ImageCompareMode>("wipe");
  const [splitPct, setSplitPct] = useState(50);
  const [onionOpacity, setOnionOpacity] = useState(0.5);
  const [diffThreshold, setDiffThreshold] = useState(16);
  const [diffData, setDiffData] = useState<{
    dataUrl: string;
    diffPct: number;
    changedPixels: number;
    totalPixels: number;
  } | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);

  const [dragging, setDragging] = useState(false);
  const [sizeA, setSizeA] = useState<{ w: number; h: number } | null>(null);
  const [sizeB, setSizeB] = useState<{ w: number; h: number } | null>(null);

  // Synchronized zoom & pan for side-by-side mode
  const [sideZoom, setSideZoom] = useState(1);
  const paneARef = useRef<HTMLDivElement | null>(null);
  const paneBRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [pinMode, setPinMode] = useState(false);
  const [pinSide, setPinSide] = useState<"a" | "b">("a");
  const [hoveredAnnId, setHoveredAnnId] = useState<string | null>(null);
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);

  // Compute real pixel diff heatmap when diff mode is active
  useEffect(() => {
    if (mode !== "diff") return;
    let cancelled = false;
    setDiffLoading(true);
    setDiffError(null);
    void computePixelDiffHeatmap({
      srcA: primarySrc,
      srcB: compareSrc,
      threshold: diffThreshold,
    })
      .then((res) => {
        if (!cancelled) setDiffData(res);
      })
      .catch((err) => {
        if (!cancelled) setDiffError((err as Error)?.message || "Pixel diff failed");
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, primarySrc, compareSrc, diffThreshold]);

  const handleSyncScroll = useCallback((source: "a" | "b") => {
    if (syncingScrollRef.current) return;
    const from = source === "a" ? paneARef.current : paneBRef.current;
    const to = source === "a" ? paneBRef.current : paneARef.current;
    if (!from || !to) return;
    syncingScrollRef.current = true;
    const rx = from.scrollWidth > from.clientWidth ? from.scrollLeft / (from.scrollWidth - from.clientWidth) : 0;
    const ry = from.scrollHeight > from.clientHeight ? from.scrollTop / (from.scrollHeight - from.clientHeight) : 0;
    to.scrollLeft = rx * Math.max(0, to.scrollWidth - to.clientWidth);
    to.scrollTop = ry * Math.max(0, to.scrollHeight - to.clientHeight);
    window.requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  }, []);

  const updateSplit = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / Math.max(1, rect.width)) * 100));
    setSplitPct(pct);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== "wipe" || pinMode) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    updateSplit(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || mode !== "wipe") return;
    updateSplit(e.clientX);
  };

  const handlePointerUp = () => setDragging(false);

  const backdropStyle = getImageBackdropStyle(backdrop);
  const isDarkBackdrop = backdrop === "dark";
  const canAnnotate = Boolean(annotations && onCommitAnnotations);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#fafbfc]">
      {/* Compare Sub-Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="inline-flex overflow-hidden rounded-md border border-slate-200/90 bg-slate-50">
            {(
              [
                { id: "wipe", icon: SlidersHorizontal, zh: "卷帘", en: "Wipe" },
                { id: "side", icon: Columns2, zh: "并排", en: "Side" },
                { id: "onion", icon: Layers, zh: "洋葱皮", en: "Onion" },
                { id: "diff", icon: Flame, zh: "热力差", en: "Diff" },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`inline-flex cursor-pointer items-center gap-1 px-2 py-0.5 font-medium transition ${
                    mode === tab.id
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-200/70"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{isEn ? tab.en : tab.zh}</span>
                </button>
              );
            })}
          </div>

          <span className="inline-flex max-w-[140px] items-center gap-1 truncate rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700">
            <span className="shrink-0 font-mono text-[10px]">A</span>
            <span className="truncate">{primaryName}</span>
          </span>

          <button
            type="button"
            onClick={onSwap}
            title={isEn ? "Swap A and B" : "交换 A / B"}
            aria-label={isEn ? "Swap A and B" : "交换 A / B"}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <ArrowLeftRight className="h-3 w-3" />
          </button>

          <label className="inline-flex min-w-0 items-center gap-1 rounded border border-emerald-200 bg-emerald-50/70 px-1.5 py-0.5 font-medium text-emerald-700">
            <span className="shrink-0 font-mono text-[10px]">B</span>
            <select
              value={siblings.find((s) => s.rawUrl === compareSrc)?.path ?? ""}
              onChange={(e) => onSelectCompare(e.target.value)}
              aria-label={isEn ? "Select image B" : "选择对比图 B"}
              className="max-w-[160px] cursor-pointer truncate bg-transparent text-[11px] font-medium text-emerald-800 outline-none"
            >
              {siblings.map((s) => (
                <option key={s.path} value={s.path}>
                  {s.name}
                  {s.unresolvedCount ? ` (${s.unresolvedCount})` : ""}
                </option>
              ))}
            </select>
          </label>

          {/* Mode-specific controls */}
          {mode === "onion" && (
            <label className="inline-flex items-center gap-1.5 rounded bg-slate-100 px-2 py-0.5 text-[10.5px]">
              <span>{isEn ? "Opacity" : "透明"}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={onionOpacity}
                onChange={(e) => setOnionOpacity(Number(e.target.value))}
                className="h-1 w-16 accent-slate-900"
              />
              <span className="w-7 text-right font-mono">{Math.round(onionOpacity * 100)}%</span>
            </label>
          )}

          {mode === "diff" && (
            <div className="inline-flex items-center gap-1.5 rounded bg-rose-50 px-2 py-0.5 text-[10.5px] text-rose-700">
              <span>{isEn ? "Thresh" : "阈值"}</span>
              <input
                type="range"
                min={2}
                max={80}
                step={2}
                value={diffThreshold}
                onChange={(e) => setDiffThreshold(Number(e.target.value))}
                className="h-1 w-14 accent-rose-600"
              />
              <span className="font-mono font-semibold">
                {diffLoading ? "…" : diffData ? `${diffData.diffPct}%` : "-"}
              </span>
            </div>
          )}

          {mode === "side" && (
            <div className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setSideZoom((z) => Math.max(0.25, Number((z / 1.25).toFixed(2))))}
                className="cursor-pointer rounded p-0.5 hover:bg-slate-200"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="w-9 text-center">{Math.round(sideZoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setSideZoom((z) => Math.min(4, Number((z * 1.25).toFixed(2))))}
                className="cursor-pointer rounded p-0.5 hover:bg-slate-200"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setSideZoom(1)}
                title={isEn ? "Reset sync zoom" : "重置同步缩放"}
                className="cursor-pointer rounded p-0.5 hover:bg-slate-200"
              >
                <RotateCcw className="h-2.5 w-2.5" />
              </button>
            </div>
          )}

          {canAnnotate && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPinMode((v) => !v)}
                className={`cursor-pointer rounded-md px-2 py-0.5 font-medium transition ${
                  pinMode ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {pinMode ? (isEn ? "Pinning" : "打针中") : isEn ? "Pin Diff" : "对比打针"}
              </button>
              {pinMode && mode === "side" && (
                <button
                  type="button"
                  onClick={() => setPinSide((s) => (s === "a" ? "b" : "a"))}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                >
                  {pinSide}
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
        >
          <X className="h-3 w-3" />
          <span>{isEn ? "Exit Compare" : "退出对比"}</span>
        </button>
      </div>

      {/* Stage */}
      {mode === "wipe" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={backdropStyle}
            className={`relative max-h-full max-w-full select-none overflow-hidden rounded-xl border border-slate-200/80 shadow-xs ${
              pinMode ? "cursor-crosshair" : "cursor-ew-resize"
            }`}
          >
            <img
              src={compareSrc}
              alt={compareName}
              draggable={false}
              onLoad={(e) =>
                setSizeB({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }
              className="block max-h-[72vh] max-w-full object-contain"
            />
            <img
              src={primarySrc}
              alt={primaryName}
              draggable={false}
              onLoad={(e) =>
                setSizeA({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
              }
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
            {canAnnotate && (
              <ImageAnnotationOverlay
                src={primarySrc}
                annotations={annotations ?? []}
                tool={pinMode ? "pin" : "pan"}
                color="#ef4444"
                strokeWidth={3}
                naturalWidth={sizeA?.w ?? 0}
                naturalHeight={sizeA?.h ?? 0}
                interactive={pinMode}
                hoveredId={hoveredAnnId}
                selectedId={selectedAnnId}
                onHoverChange={setHoveredAnnId}
                onSelectChange={setSelectedAnnId}
                onCommitAnnotations={onCommitAnnotations!}
                sideTag="a"
                isEn={isEn}
              />
            )}
            <div className="pointer-events-none absolute left-2 top-2 rounded bg-blue-600/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-xs backdrop-blur-xs">
              A · {primaryName}
              {sizeA ? ` (${sizeA.w}×${sizeA.h})` : ""}
            </div>
            <div className="pointer-events-none absolute right-2 top-2 rounded bg-emerald-600/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-xs backdrop-blur-xs">
              B · {compareName}
              {sizeB ? ` (${sizeB.w}×${sizeB.h})` : ""}
            </div>
            <div
              style={{ left: `${splitPct}%` }}
              className="pointer-events-none absolute inset-y-0 -translate-x-1/2"
            >
              <div className="h-full w-0.5 bg-white shadow-[0_0_6px_rgba(15,23,42,0.75)]" />
              <div className="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300 bg-white/95 text-slate-800 shadow-md">
                <ArrowLeftRight className="h-3.5 w-3.5" />
              </div>
            </div>
          </div>
        </div>
      ) : mode === "onion" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
          <div
            style={backdropStyle}
            className="relative max-h-full max-w-full overflow-hidden rounded-xl border border-slate-200/80 shadow-xs"
          >
            <img
              src={compareSrc}
              alt={compareName}
              draggable={false}
              onLoad={(e) => setSizeB({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              className="block max-h-[72vh] max-w-full object-contain"
            />
            <img
              src={primarySrc}
              alt={primaryName}
              draggable={false}
              onLoad={(e) => setSizeA({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              style={{ opacity: onionOpacity }}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
            {canAnnotate && (
              <ImageAnnotationOverlay
                src={primarySrc}
                annotations={annotations ?? []}
                tool={pinMode ? "pin" : "pan"}
                color="#ef4444"
                strokeWidth={3}
                naturalWidth={sizeA?.w ?? 0}
                naturalHeight={sizeA?.h ?? 0}
                interactive={pinMode}
                hoveredId={hoveredAnnId}
                selectedId={selectedAnnId}
                onHoverChange={setHoveredAnnId}
                onSelectChange={setSelectedAnnId}
                onCommitAnnotations={onCommitAnnotations!}
                sideTag="a"
                isEn={isEn}
              />
            )}
          </div>
        </div>
      ) : mode === "diff" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
          {diffLoading ? (
            <div className="flex items-center gap-2 text-[12px] text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{isEn ? "Computing pixel diff heatmap…" : "正在计算像素差异热力图…"}</span>
            </div>
          ) : diffError ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
              {isEn ? `Diff unavailable: ${diffError}` : `无法生成热力差图：${diffError}`}
            </div>
          ) : diffData ? (
            <div className="relative overflow-hidden rounded-xl border border-slate-200/80 bg-slate-950 shadow-xs">
              <img
                src={diffData.dataUrl}
                alt="Pixel Diff Heatmap"
                className="block max-h-[72vh] max-w-full object-contain"
              />
              {canAnnotate && (
                <ImageAnnotationOverlay
                  src={diffData.dataUrl}
                  annotations={annotations ?? []}
                  tool={pinMode ? "pin" : "pan"}
                  color="#f43f5e"
                  strokeWidth={3}
                  naturalWidth={sizeA?.w ?? 0}
                  naturalHeight={sizeA?.h ?? 0}
                  interactive={pinMode}
                  hoveredId={hoveredAnnId}
                  selectedId={selectedAnnId}
                  onHoverChange={setHoveredAnnId}
                  onSelectChange={setSelectedAnnId}
                  onCommitAnnotations={onCommitAnnotations!}
                  sideTag="a"
                  isEn={isEn}
                />
              )}
              <div className="pointer-events-none absolute left-2 top-2 rounded bg-rose-600/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-white shadow-xs">
                {diffData.diffPct}% diff ({diffData.changedPixels.toLocaleString()} px)
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className={`grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 sm:grid-cols-2 ${
            isDarkBackdrop ? "bg-slate-950" : "bg-[#fafbfc]"
          }`}
        >
          {(["a", "b"] as const).map((side) => {
            const isA = side === "a";
            const sSrc = isA ? primarySrc : compareSrc;
            const sName = isA ? primaryName : compareName;
            const sSize = isA ? sizeA : sizeB;
            return (
              <div
                key={side}
                className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-2xs"
              >
                <div
                  className={`flex shrink-0 items-center justify-between border-b px-2.5 py-1 text-[10.5px] font-medium ${
                    isA
                      ? "border-blue-100 bg-blue-50/70 text-blue-700"
                      : "border-emerald-100 bg-emerald-50/70 text-emerald-700"
                  }`}
                >
                  <span className="truncate font-mono">
                    {side.toUpperCase()} · {sName}
                  </span>
                  {sSize && (
                    <span className="ml-2 shrink-0 font-mono text-[10px] opacity-80">
                      {sSize.w}×{sSize.h}
                    </span>
                  )}
                </div>
                <div
                  ref={isA ? paneARef : paneBRef}
                  onScroll={() => handleSyncScroll(side)}
                  style={backdropStyle}
                  className="relative flex min-h-0 flex-1 overflow-auto p-2"
                >
                  <div
                    className="relative m-auto shrink-0"
                    style={
                      sSize && sideZoom !== 1
                        ? { width: `${Math.round(sSize.w * sideZoom)}px` }
                        : undefined
                    }
                  >
                    <img
                      src={sSrc}
                      alt={sName}
                      draggable={false}
                      onLoad={(e) => {
                        const next = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
                        if (isA) setSizeA(next);
                        else setSizeB(next);
                      }}
                      className={`block ${
                        sideZoom === 1 ? "max-h-[66vh] max-w-full object-contain" : "h-auto w-full"
                      }`}
                    />
                    {canAnnotate && (
                      <ImageAnnotationOverlay
                        src={sSrc}
                        annotations={(annotations ?? []).filter((a) => !a.side || a.side === side)}
                        tool={pinMode && pinSide === side ? "pin" : "pan"}
                        color={isA ? "#2563eb" : "#10b981"}
                        strokeWidth={3}
                        naturalWidth={sSize?.w ?? 0}
                        naturalHeight={sSize?.h ?? 0}
                        interactive={pinMode && pinSide === side}
                        hoveredId={hoveredAnnId}
                        selectedId={selectedAnnId}
                        onHoverChange={setHoveredAnnId}
                        onSelectChange={setSelectedAnnId}
                        onCommitAnnotations={onCommitAnnotations!}
                        sideTag={side}
                        isEn={isEn}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
