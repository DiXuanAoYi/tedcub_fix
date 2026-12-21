import React, { useCallback, useRef, useState } from "react";
import { ArrowLeftRight, Columns2, SlidersHorizontal, X } from "lucide-react";
import {
  getImageBackdropStyle,
  type ImageBackdropMode,
} from "../utils/image-clipboard";

export interface ImageSiblingOption {
  name: string;
  path: string;
  rawUrl: string;
  ext: string;
}

export type ImageCompareMode = "wipe" | "side";

export function ImageCompareView({
  primarySrc,
  primaryName,
  compareSrc,
  compareName,
  siblings,
  backdrop,
  isEn,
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
  onSelectCompare: (path: string) => void;
  onSwap: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<ImageCompareMode>("wipe");
  const [splitPct, setSplitPct] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [sizeA, setSizeA] = useState<string | null>(null);
  const [sizeB, setSizeB] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const updateSplit = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / Math.max(1, rect.width)) * 100));
    setSplitPct(pct);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== "wipe") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    updateSplit(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || mode !== "wipe") return;
    updateSplit(e.clientX);
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const backdropStyle = getImageBackdropStyle(backdrop);
  const isDarkBackdrop = backdrop === "dark";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#fafbfc]">
      {/* Compare Sub-Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="inline-flex overflow-hidden rounded-md border border-slate-200/90 bg-slate-50">
            <button
              type="button"
              onClick={() => setMode("wipe")}
              className={`inline-flex cursor-pointer items-center gap-1 px-2 py-0.5 font-medium transition ${
                mode === "wipe"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-200/70"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>{isEn ? "Wipe" : "卷帘"}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("side")}
              className={`inline-flex cursor-pointer items-center gap-1 px-2 py-0.5 font-medium transition ${
                mode === "side"
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-200/70"
              }`}
            >
              <Columns2 className="h-3 w-3" />
              <span>{isEn ? "Side-by-Side" : "并排"}</span>
            </button>
          </div>

          <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700">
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
              className="max-w-[180px] cursor-pointer truncate bg-transparent text-[11px] font-medium text-emerald-800 outline-none"
            >
              {siblings.map((s) => (
                <option key={s.path} value={s.path}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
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
            className="relative max-h-full max-w-full cursor-ew-resize select-none overflow-hidden rounded-xl border border-slate-200/80 shadow-xs"
          >
            {/* Base layer: B */}
            <img
              src={compareSrc}
              alt={compareName}
              draggable={false}
              onLoad={(e) =>
                setSizeB(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)
              }
              className="block max-h-[72vh] max-w-full object-contain"
            />
            {/* Top clipped layer: A */}
            <img
              src={primarySrc}
              alt={primaryName}
              draggable={false}
              onLoad={(e) =>
                setSizeA(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)
              }
              style={{
                clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
              }}
              className="pointer-events-none absolute inset-0 h-full w-full object-contain"
            />
            {/* Corner Badges */}
            <div className="pointer-events-none absolute left-2 top-2 rounded bg-blue-600/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-xs backdrop-blur-xs">
              A · {primaryName}
              {sizeA ? ` (${sizeA})` : ""}
            </div>
            <div className="pointer-events-none absolute right-2 top-2 rounded bg-emerald-600/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-xs backdrop-blur-xs">
              B · {compareName}
              {sizeB ? ` (${sizeB})` : ""}
            </div>
            {/* Draggable Wipe Divider */}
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
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-auto p-4 md:grid-cols-2">
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200/80 shadow-xs">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200/70 bg-white px-2.5 py-1 text-[11px]">
              <span className="truncate font-medium text-blue-700">A · {primaryName}</span>
              {sizeA && <span className="font-mono text-[10px] text-slate-400">{sizeA}</span>}
            </div>
            <div
              style={backdropStyle}
              className="flex min-h-[200px] flex-1 items-center justify-center overflow-auto p-3"
            >
              <img
                src={primarySrc}
                alt={primaryName}
                draggable={false}
                onLoad={(e) =>
                  setSizeA(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)
                }
                className="max-h-[68vh] max-w-full object-contain"
              />
            </div>
          </div>

          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200/80 shadow-xs">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200/70 bg-white px-2.5 py-1 text-[11px]">
              <span className="truncate font-medium text-emerald-700">B · {compareName}</span>
              {sizeB && <span className="font-mono text-[10px] text-slate-400">{sizeB}</span>}
            </div>
            <div
              style={backdropStyle}
              className={`flex min-h-[200px] flex-1 items-center justify-center overflow-auto p-3 ${
                isDarkBackdrop ? "text-slate-200" : "text-slate-800"
              }`}
            >
              <img
                src={compareSrc}
                alt={compareName}
                draggable={false}
                onLoad={(e) =>
                  setSizeB(`${e.currentTarget.naturalWidth}×${e.currentTarget.naturalHeight}`)
                }
                className="max-h-[68vh] max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
