import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Crosshair, RotateCw, Trash2, X } from "lucide-react";
import {
  RENDER_3D_TAG_PRESETS,
  UI_TAG_PRESETS,
  clamp01,
  computeRotatedBoxAngleDeg,
  getMeasurementStats,
  makeAnnotationId,
  moveNormalizedBox,
  normalizeBox,
  resizeRotatedBox,
  rgbToHex,
  rgbToOklchString,
  roundNorm,
  type BoxResizeHandle,
  type ImageAnnotationItem,
  type ImageAnnotationTool,
  type NormalizedPoint,
} from "../utils/image-annotations";
import { resolveSafeCanvasImageUrl } from "../utils/image-annotations";

export interface SampledColorInfo {
  hex: string;
  rgb: string;
  oklch: string;
  x: number;
  y: number;
}

export interface ImageAnnotationOverlayProps {
  src: string;
  annotations: ImageAnnotationItem[];
  tool: ImageAnnotationTool;
  color: string;
  strokeWidth: number;
  naturalWidth: number;
  naturalHeight: number;
  interactive: boolean;
  hoveredId: string | null;
  selectedId: string | null;
  onHoverChange: (id: string | null) => void;
  onSelectChange: (id: string | null) => void;
  onCommitAnnotations: (next: ImageAnnotationItem[]) => void;
  onCropComplete?: (region: { x: number; y: number; w: number; h: number }) => void;
  onColorPick?: (info: SampledColorInfo) => void;
  onResolveElement?: (id: string, u: number, v: number) => Promise<string | null>;
  sideTag?: "a" | "b";
  isEn: boolean;
}

export function ImageAnnotationOverlay({
  src,
  annotations,
  tool,
  color,
  strokeWidth,
  naturalWidth,
  naturalHeight,
  interactive,
  hoveredId,
  selectedId,
  onHoverChange,
  onSelectChange,
  onCommitAnnotations,
  onCropComplete,
  onColorPick,
  onResolveElement,
  sideTag,
  isEn,
}: ImageAnnotationOverlayProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplerReadyRef = useRef(false);

  const [draft, setDraft] = useState<ImageAnnotationItem | null>(null);
  const [cropBox, setCropBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editComment, setEditComment] = useState("");
  const [editTag, setEditTag] = useState<string | undefined>(undefined);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [loupe, setLoupe] = useState<{
    nx: number;
    ny: number;
    hex: string;
    rgb: string;
    oklch: string;
  } | null>(null);

  const dragStartRef = useRef<NormalizedPoint | null>(null);
  const isDrawingRef = useRef(false);

  type BoxTransformDrag =
    | {
        kind: "move";
        id: string;
        startNorm: NormalizedPoint;
        originBox: { x: number; y: number; w: number; h: number };
        preview: ImageAnnotationItem;
        dirty: boolean;
      }
    | {
        kind: "resize";
        id: string;
        handle: BoxResizeHandle;
        originItem: ImageAnnotationItem;
        preview: ImageAnnotationItem;
        dirty: boolean;
      }
    | {
        kind: "rotate";
        id: string;
        centerPx: NormalizedPoint;
        startPointerAngle: number;
        startRotationDeg: number;
        originItem: ImageAnnotationItem;
        preview: ImageAnnotationItem;
        dirty: boolean;
      };

  const transformRef = useRef<BoxTransformDrag | null>(null);
  const [transformPreview, setTransformPreview] = useState<ImageAnnotationItem | null>(null);

  // Sync editing popover when a user selects an annotation from the sidebar
  const openEditor = useCallback((item: ImageAnnotationItem) => {
    setEditingId(item.id);
    setEditComment(item.comment || item.text || "");
    setEditTag(item.tag);
    onSelectChange(item.id);
  }, [onSelectChange]);

  // Reset sampler when src changes
  useEffect(() => {
    samplerCanvasRef.current = null;
    samplerReadyRef.current = false;
    setLoupe(null);
  }, [src]);

  // Lazily decode image onto offscreen canvas when eyedropper is active
  useEffect(() => {
    if (tool !== "eyedropper" || !interactive || samplerReadyRef.current) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, img.naturalWidth);
      canvas.height = Math.max(1, img.naturalHeight);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      try {
        ctx.drawImage(img, 0, 0);
        // Probe read to catch CORS taint early
        ctx.getImageData(0, 0, 1, 1);
        samplerCanvasRef.current = canvas;
        samplerReadyRef.current = true;
      } catch {
        samplerCanvasRef.current = null;
        samplerReadyRef.current = false;
      }
    };
    img.src = resolveSafeCanvasImageUrl(src);
    return () => {
      cancelled = true;
    };
  }, [tool, interactive, src]);

  const toNormalized = useCallback((clientX: number, clientY: number): NormalizedPoint => {
    const el = layerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: roundNorm((clientX - rect.left) / Math.max(1, rect.width)),
      y: roundNorm((clientY - rect.top) / Math.max(1, rect.height)),
    };
  }, []);

  const samplePixel = useCallback((nx: number, ny: number) => {
    const canvas = samplerCanvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const px = Math.min(canvas.width - 1, Math.max(0, Math.round(nx * (canvas.width - 1))));
    const py = Math.min(canvas.height - 1, Math.max(0, Math.round(ny * (canvas.height - 1))));
    try {
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      return {
        hex: rgbToHex(r, g, b),
        rgb: `rgb(${r}, ${g}, ${b})`,
        oklch: rgbToOklchString(r, g, b),
        x: px,
        y: py,
      };
    } catch {
      return null;
    }
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || tool === "pan") return;
    if (e.button !== 0) return;
    // Ignore clicks coming from popovers or existing pin buttons
    if ((e.target as HTMLElement).closest("[data-ann-ui='true']")) return;

    if (tool === "select") {
      onSelectChange(null);
      setEditingId(null);
      return;
    }

    e.stopPropagation();
    e.preventDefault();
    const pt = toNormalized(e.clientX, e.clientY);

    if (tool === "eyedropper") {
      const info = samplePixel(pt.x, pt.y);
      if (info && onColorPick) onColorPick(info);
      return;
    }

    if (tool === "pin" || tool === "text") {
      const item: ImageAnnotationItem = {
        id: makeAnnotationId(tool),
        type: tool,
        status: "open",
        color,
        strokeWidth,
        x: pt.x,
        y: pt.y,
        text: tool === "text" ? "" : undefined,
        comment: "",
        side: sideTag,
        createdAt: Date.now(),
      };
      onCommitAnnotations([...annotations, item]);
      openEditor(item);
      return;
    }

    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStartRef.current = pt;
    isDrawingRef.current = true;

    if (tool === "crop") {
      setCropBox({ x: pt.x, y: pt.y, w: 0, h: 0 });
      return;
    }

    const base: ImageAnnotationItem = {
      id: makeAnnotationId(tool),
      type: tool === "rect" || tool === "ellipse" || tool === "arrow" || tool === "freehand" || tool === "blur" || tool === "measure"
        ? tool
        : "rect",
      status: "open",
      color,
      strokeWidth,
      x: pt.x,
      y: pt.y,
      w: tool === "rect" || tool === "ellipse" || tool === "blur" ? 0 : undefined,
      h: tool === "rect" || tool === "ellipse" || tool === "blur" ? 0 : undefined,
      x2: tool === "arrow" || tool === "measure" ? pt.x : undefined,
      y2: tool === "arrow" || tool === "measure" ? pt.y : undefined,
      points: tool === "freehand" ? [pt] : undefined,
      comment: "",
      side: sideTag,
      createdAt: Date.now(),
    };
    setDraft(base);
  };

  const startBoxTransform = (
    e: React.PointerEvent<HTMLElement>,
    item: ImageAnnotationItem,
    mode: "move" | "rotate" | { resize: BoxResizeHandle },
  ) => {
    if (!interactive || tool === "pan" || tool === "eyedropper" || tool === "crop") return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectChange(item.id);
    setEditingId(null);

    const layer = layerRef.current;
    if (!layer) return;
    const rect = layer.getBoundingClientRect();
    const wNorm = item.w ?? 0;
    const hNorm = item.h ?? 0;

    layer.setPointerCapture?.(e.pointerId);

    if (mode === "move") {
      const startNorm = toNormalized(e.clientX, e.clientY);
      transformRef.current = {
        kind: "move",
        id: item.id,
        startNorm,
        originBox: { x: item.x, y: item.y, w: wNorm, h: hNorm },
        preview: { ...item },
        dirty: false,
      };
      setTransformPreview({ ...item });
    } else if (mode === "rotate") {
      const centerPx = {
        x: (item.x + wNorm / 2) * rect.width,
        y: (item.y + hNorm / 2) * rect.height,
      };
      const pointerPx = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      const startPointerAngle = computeRotatedBoxAngleDeg(centerPx, pointerPx, 0);
      transformRef.current = {
        kind: "rotate",
        id: item.id,
        centerPx,
        startPointerAngle,
        startRotationDeg: item.rotationDeg ?? 0,
        originItem: { ...item },
        preview: { ...item },
        dirty: false,
      };
      setTransformPreview({ ...item });
    } else {
      transformRef.current = {
        kind: "resize",
        id: item.id,
        handle: mode.resize,
        originItem: { ...item },
        preview: { ...item },
        dirty: false,
      };
      setTransformPreview({ ...item });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;

    const tr = transformRef.current;
    if (tr) {
      const layer = layerRef.current;
      if (!layer) return;
      const rect = layer.getBoundingClientRect();
      let nextPreview = tr.preview;
      if (tr.kind === "move") {
        const cur = toNormalized(e.clientX, e.clientY);
        const dx = cur.x - tr.startNorm.x;
        const dy = cur.y - tr.startNorm.y;
        const moved = moveNormalizedBox(tr.originBox, dx, dy);
        nextPreview = { ...tr.preview, x: moved.x, y: moved.y, updatedAt: Date.now() };
      } else if (tr.kind === "resize") {
        const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const resized = resizeRotatedBox({
          box: {
            x: tr.originItem.x,
            y: tr.originItem.y,
            w: tr.originItem.w ?? 0.05,
            h: tr.originItem.h ?? 0.05,
            rotationDeg: tr.originItem.rotationDeg,
          },
          handle: tr.handle,
          pointerPx,
          containerW: rect.width,
          containerH: rect.height,
        });
        nextPreview = {
          ...tr.originItem,
          x: resized.x,
          y: resized.y,
          w: resized.w,
          h: resized.h,
          updatedAt: Date.now(),
        };
      } else if (tr.kind === "rotate") {
        const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const snap = e.shiftKey ? 15 : 0;
        const curAngle = computeRotatedBoxAngleDeg(tr.centerPx, pointerPx, snap);
        const rawRot = snap
          ? curAngle
          : tr.startRotationDeg + (curAngle - tr.startPointerAngle);
        let wrapped = ((rawRot % 360) + 360) % 360;
        if (wrapped > 180) wrapped -= 360;
        nextPreview = {
          ...tr.originItem,
          rotationDeg: Math.round(wrapped * 10) / 10,
          updatedAt: Date.now(),
        };
      }
      tr.preview = nextPreview;
      tr.dirty = true;
      setTransformPreview(nextPreview);
      return;
    }

    const pt = toNormalized(e.clientX, e.clientY);

    if (tool === "eyedropper") {
      const info = samplePixel(pt.x, pt.y);
      if (info) {
        setLoupe({ nx: pt.x, ny: pt.y, hex: info.hex, rgb: info.rgb, oklch: info.oklch });
      }
      return;
    }

    if (!isDrawingRef.current || !dragStartRef.current) return;
    const start = dragStartRef.current;

    if (tool === "crop") {
      setCropBox(normalizeBox(start.x, start.y, pt.x, pt.y));
      return;
    }

    setDraft((prev) => {
      if (!prev) return null;
      if (prev.type === "rect" || prev.type === "ellipse" || prev.type === "blur") {
        const b = normalizeBox(start.x, start.y, pt.x, pt.y);
        return { ...prev, x: b.x, y: b.y, w: b.w, h: b.h };
      }
      if (prev.type === "arrow" || prev.type === "measure") {
        return { ...prev, x2: pt.x, y2: pt.y };
      }
      if (prev.type === "freehand") {
        const pts = prev.points ?? [];
        const last = pts[pts.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return prev;
        return { ...prev, points: [...pts, pt] };
      }
      return prev;
    });
  };

  const finishDrawing = useCallback(() => {
    if (transformRef.current) {
      const tr = transformRef.current;
      transformRef.current = null;
      setTransformPreview(null);
      if (tr.dirty) {
        onCommitAnnotations(
          annotations.map((a) => (a.id === tr.id ? tr.preview : a)),
        );
      }
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    dragStartRef.current = null;

    if (tool === "crop") {
      const box = cropBox;
      setCropBox(null);
      if (box && box.w > 0.015 && box.h > 0.015 && onCropComplete) {
        onCropComplete(box);
      }
      return;
    }

    const finished = draft;
    setDraft(null);
    if (!finished) return;

    const tooSmall =
      ((finished.type === "rect" || finished.type === "ellipse" || finished.type === "blur") &&
        (finished.w ?? 0) < 0.01 &&
        (finished.h ?? 0) < 0.01) ||
      ((finished.type === "arrow" || finished.type === "measure") &&
        Math.hypot((finished.x2 ?? finished.x) - finished.x, (finished.y2 ?? finished.y) - finished.y) < 0.015) ||
      (finished.type === "freehand" && (!finished.points || finished.points.length < 2));
    if (tooSmall) return;

    onCommitAnnotations([...annotations, finished]);
    onSelectChange(finished.id);
    if (finished.type !== "blur" && finished.type !== "freehand" && finished.type !== "measure") {
      openEditor(finished);
    }
  }, [tool, cropBox, onCropComplete, draft, onCommitAnnotations, annotations, openEditor, onSelectChange]);

  const handleSaveEdit = () => {
    if (!editingId) return;
    const next = annotations.map((a) =>
      a.id === editingId
        ? {
            ...a,
            comment: editComment.trim(),
            text: a.type === "text" ? editComment.trim() : a.text,
            tag: editTag,
            updatedAt: Date.now(),
          }
        : a,
    );
    onCommitAnnotations(next);
    setEditingId(null);
  };

  const handleDelete = (id: string) => {
    onCommitAnnotations(annotations.filter((a) => a.id !== id));
    if (editingId === id) setEditingId(null);
    if (selectedId === id) onSelectChange(null);
  };

  const handleResolveClick = async (item: ImageAnnotationItem) => {
    if (!onResolveElement || resolvingId) return;
    setResolvingId(item.id);
    try {
      const target = await onResolveElement(item.id, item.x, item.y);
      if (target) {
        onCommitAnnotations(
          annotations.map((a) => (a.id === item.id ? { ...a, semanticTarget: target, updatedAt: Date.now() } : a)),
        );
      }
    } finally {
      setResolvingId(null);
    }
  };

  const baseRenderList = draft ? [...annotations, draft] : annotations;
  const renderList = transformPreview
    ? baseRenderList.map((a) => (a.id === transformPreview.id ? transformPreview : a))
    : baseRenderList;
  const editingItem = editingId ? annotations.find((a) => a.id === editingId) ?? null : null;

  const cursorClass = !interactive || tool === "pan"
    ? "pointer-events-none"
    : tool === "select"
      ? "cursor-default"
      : "cursor-crosshair";

  const BOX_HANDLES: Array<{
    id: BoxResizeHandle;
    posCls: string;
    cursorCls: string;
  }> = [
    { id: "nw", posCls: "-left-1.5 -top-1.5", cursorCls: "cursor-nwse-resize" },
    { id: "n", posCls: "left-1/2 -top-1.5 -translate-x-1/2", cursorCls: "cursor-ns-resize" },
    { id: "ne", posCls: "-right-1.5 -top-1.5", cursorCls: "cursor-nesw-resize" },
    { id: "e", posCls: "-right-1.5 top-1/2 -translate-y-1/2", cursorCls: "cursor-ew-resize" },
    { id: "se", posCls: "-bottom-1.5 -right-1.5", cursorCls: "cursor-nwse-resize" },
    { id: "s", posCls: "-bottom-1.5 left-1/2 -translate-x-1/2", cursorCls: "cursor-ns-resize" },
    { id: "sw", posCls: "-bottom-1.5 -left-1.5", cursorCls: "cursor-nesw-resize" },
    { id: "w", posCls: "-left-1.5 top-1/2 -translate-y-1/2", cursorCls: "cursor-ew-resize" },
  ];

  return (
    <div
      ref={layerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrawing}
      onPointerCancel={finishDrawing}
      onPointerLeave={() => {
        if (tool === "eyedropper") setLoupe(null);
      }}
      onClick={(e) => {
        if (interactive && tool !== "pan") e.stopPropagation();
      }}
      className={`absolute inset-0 z-10 select-none ${cursorClass}`}
    >
      {/* Interactive rotated boxes (rect, ellipse, blur) rendered in true pixel space (zero aspect shear) */}
      {renderList.map((a, idx) => {
        if ((a.type !== "rect" && a.type !== "ellipse" && a.type !== "blur") || (a.w ?? 0) <= 0 || (a.h ?? 0) <= 0) {
          return null;
        }
        const num = idx + 1;
        const isDraft = draft?.id === a.id;
        const isSelected = selectedId === a.id;
        const isFocus = hoveredId === a.id || isSelected;
        const opacity = a.status === "resolved" ? 0.5 : 1;
        const rotDeg = a.rotationDeg ?? 0;
        const canManipulateDirectly =
          !isDraft &&
          interactive &&
          tool !== "pan" &&
          tool !== "eyedropper" &&
          tool !== "crop" &&
          (tool === "select" || isSelected);
        const bg =
          a.status === "resolved"
            ? "#10b981"
            : a.status === "pending_review"
              ? "#f59e0b"
              : a.color;

        return (
          <div
            key={`box-${a.id}`}
            data-ann-ui={canManipulateDirectly ? "true" : undefined}
            onMouseEnter={() => onHoverChange(a.id)}
            onMouseLeave={() => onHoverChange(null)}
            onPointerDown={(e) => {
              if (!canManipulateDirectly) return;
              startBoxTransform(e, a, "move");
            }}
            onDoubleClick={(e) => {
              if (isDraft || !interactive) return;
              e.stopPropagation();
              openEditor(a);
            }}
            style={{
              left: `${a.x * 100}%`,
              top: `${a.y * 100}%`,
              width: `${(a.w ?? 0) * 100}%`,
              height: `${(a.h ?? 0) * 100}%`,
              transform: rotDeg ? `rotate(${rotDeg}deg)` : undefined,
              transformOrigin: "center center",
              opacity,
              ...(a.type === "blur"
                ? {
                    backdropFilter: "blur(10px) saturate(0.6)",
                    WebkitBackdropFilter: "blur(10px) saturate(0.6)",
                  }
                : {
                    borderWidth: `${Math.max(1.5, a.strokeWidth)}px`,
                    borderColor: a.color,
                    borderStyle: "solid",
                    backgroundColor: isFocus ? `${a.color}1e` : "transparent",
                  }),
            }}
            className={`absolute ${
              a.type === "ellipse"
                ? "rounded-full"
                : a.type === "blur"
                  ? "rounded-xs border border-dashed border-slate-500/70 bg-slate-900/25"
                  : ""
            } ${
              canManipulateDirectly ? "pointer-events-auto cursor-move" : "pointer-events-none"
            }`}
          >
            {/* Numbered badge on top-left corner (counter-rotated so digit stays upright) */}
            {!(a.type === "blur" && isDraft) && (
              <button
                type="button"
                data-ann-ui="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  openEditor(a);
                }}
                style={{
                  backgroundColor: bg,
                  transform: rotDeg
                    ? `translate(-50%, -50%) rotate(${-rotDeg}deg)`
                    : "translate(-50%, -50%)",
                }}
                title={`#${num}${a.tag ? ` [${a.tag}]` : ""}${a.comment ? ` ${a.comment}` : ""}`}
                className={`pointer-events-auto absolute left-0 top-0 z-20 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-md transition ${
                  isFocus ? "scale-125 ring-2 ring-blue-400/60" : "hover:scale-110"
                }`}
              >
                {num}
              </button>
            )}

            {/* Selection transform gizmo: dashed outline + 8 stretch handles + top rotation lollipop */}
            {!isDraft && isSelected && interactive && tool !== "pan" && tool !== "eyedropper" && tool !== "crop" && (
              <div className="pointer-events-none absolute -inset-[3px] border border-dashed border-blue-400/90">
                {/* Top rotation lollipop stem + handle */}
                <div className="pointer-events-none absolute -top-7 left-1/2 flex -translate-x-1/2 flex-col items-center">
                  {rotDeg !== 0 && (
                    <span className="mb-1 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white shadow-sm ring-1 ring-white/25">
                      {Math.round(rotDeg)}°
                    </span>
                  )}
                  <button
                    type="button"
                    data-ann-ui="true"
                    title={isEn ? "Drag to rotate (Hold Shift: snap 15°)" : "拖拽旋转（按住 Shift 按 15° 吸附）"}
                    onPointerDown={(e) => startBoxTransform(e, a, "rotate")}
                    className="pointer-events-auto flex h-4.5 w-4.5 cursor-grab items-center justify-center rounded-full border border-blue-500 bg-white text-blue-600 shadow-md transition hover:scale-110 hover:bg-blue-50 active:cursor-grabbing"
                  >
                    <RotateCw className="h-2.5 w-2.5" />
                  </button>
                  <div className="h-2.5 w-px bg-blue-400/90" />
                </div>

                {/* 8 corner & edge resize handles */}
                {BOX_HANDLES.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    data-ann-ui="true"
                    aria-label={`resize-${h.id}`}
                    onPointerDown={(e) => startBoxTransform(e, a, { resize: h.id })}
                    className={`pointer-events-auto absolute h-2.5 w-2.5 rounded-[2px] border border-blue-600 bg-white shadow-xs transition hover:scale-125 ${h.posCls} ${h.cursorCls}`}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      {/* Crop marquee */}
      {cropBox && (
        <div
          style={{
            left: `${cropBox.x * 100}%`,
            top: `${cropBox.y * 100}%`,
            width: `${cropBox.w * 100}%`,
            height: `${cropBox.h * 100}%`,
          }}
          className="pointer-events-none absolute border-2 border-dashed border-blue-500 bg-blue-500/15 shadow-[0_0_0_9999px_rgba(15,23,42,0.28)]"
        />
      )}

      {/* Vector SVG shapes for arrows, measurements, and freehand paths */}
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        <defs>
          {annotations.concat(draft ? [draft] : []).map((a) =>
            a.type === "arrow" ? (
              <marker
                key={`mk-${a.id}`}
                id={`arr-${a.id}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="4.5"
                markerHeight="4.5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={a.color} />
              </marker>
            ) : null,
          )}
        </defs>

        {renderList.map((a) => {
          const isFocus = hoveredId === a.id || selectedId === a.id;
          const opacity = a.status === "resolved" ? 0.5 : 1;
          const sw = Math.max(0.35, a.strokeWidth * 0.18) * (isFocus ? 1.35 : 1);

          if (a.type === "arrow") {
            return (
              <line
                key={a.id}
                x1={a.x * 100}
                y1={a.y * 100}
                x2={(a.x2 ?? a.x) * 100}
                y2={(a.y2 ?? a.y) * 100}
                stroke={a.color}
                strokeWidth={sw}
                vectorEffect="non-scaling-stroke"
                markerEnd={`url(#arr-${a.id})`}
                opacity={opacity}
              />
            );
          }
          if (a.type === "measure") {
            return (
              <line
                key={a.id}
                x1={a.x * 100}
                y1={a.y * 100}
                x2={(a.x2 ?? a.x) * 100}
                y2={(a.y2 ?? a.y) * 100}
                stroke={a.color}
                strokeWidth={sw}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
                opacity={opacity}
              />
            );
          }
          if (a.type === "freehand" && a.points && a.points.length > 1) {
            const d = a.points
              .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x * 100} ${p.y * 100}`)
              .join(" ");
            return (
              <path
                key={a.id}
                d={d}
                fill="none"
                stroke={a.color}
                strokeWidth={sw}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
                opacity={opacity}
              />
            );
          }
          return null;
        })}
      </svg>

      {/* Interactive numbered pins, text callouts & measurement labels */}
      {renderList.map((a, idx) => {
        if (a.type === "rect" || a.type === "ellipse" || a.type === "blur") {
          return null;
        }
        const num = idx + 1;
        const isFocus = hoveredId === a.id || selectedId === a.id;
        const bg =
          a.status === "resolved"
            ? "#10b981"
            : a.status === "pending_review"
              ? "#f59e0b"
              : a.color;

        if (a.type === "measure") {
          const stats = getMeasurementStats(a, naturalWidth || 1000, naturalHeight || 1000);
          const mx = ((a.x + (a.x2 ?? a.x)) / 2) * 100;
          const my = ((a.y + (a.y2 ?? a.y)) / 2) * 100;
          return (
            <button
              key={a.id}
              type="button"
              data-ann-ui="true"
              onClick={(e) => {
                e.stopPropagation();
                openEditor(a);
              }}
              style={{ left: `${mx}%`, top: `${my}%` }}
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-sm ring-1 ring-white/40"
            >
              {stats.distPx}px ({stats.dxPx}×{stats.dyPx})
            </button>
          );
        }

        if (a.type === "text") {
          return (
            <button
              key={a.id}
              type="button"
              data-ann-ui="true"
              onMouseEnter={() => onHoverChange(a.id)}
              onMouseLeave={() => onHoverChange(null)}
              onClick={(e) => {
                e.stopPropagation();
                openEditor(a);
              }}
              style={{
                left: `${a.x * 100}%`,
                top: `${a.y * 100}%`,
                borderColor: a.color,
                color: a.color,
              }}
              className={`pointer-events-auto absolute -translate-y-1/2 cursor-pointer rounded-md border bg-white/95 px-2 py-0.5 text-[11px] font-semibold shadow-sm transition ${
                isFocus ? "scale-105 ring-2 ring-blue-400/50" : ""
              }`}
            >
              {a.text || a.comment || `#${num}`}
            </button>
          );
        }

        const bx = a.type === "freehand" && a.points?.length ? a.points[0].x : a.x;
        const by = a.type === "freehand" && a.points?.length ? a.points[0].y : a.y;

        return (
          <button
            key={a.id}
            type="button"
            data-ann-ui="true"
            onMouseEnter={() => onHoverChange(a.id)}
            onMouseLeave={() => onHoverChange(null)}
            onClick={(e) => {
              e.stopPropagation();
              openEditor(a);
            }}
            style={{
              left: `${bx * 100}%`,
              top: `${by * 100}%`,
              backgroundColor: bg,
            }}
            title={`#${num}${a.tag ? ` [${a.tag}]` : ""}${a.comment ? ` ${a.comment}` : ""}`}
            className={`pointer-events-auto absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-md transition ${
              isFocus ? "z-20 scale-125 ring-2 ring-blue-400/60" : "hover:scale-110"
            }`}
          >
            {num}
          </button>
        );
      })}

      {/* Eyedropper floating loupe */}
      {tool === "eyedropper" && loupe && (
        <div
          style={{
            left: `${clamp01(loupe.nx) * 100}%`,
            top: `${clamp01(loupe.ny) * 100}%`,
            transform: loupe.nx > 0.72 ? "translate(-110%, -110%)" : "translate(12%, -110%)",
          }}
          className="pointer-events-none absolute z-30 flex items-center gap-2 rounded-lg border border-white/25 bg-slate-900/92 px-2 py-1.5 text-[10px] text-white shadow-lg backdrop-blur-xs"
        >
          <span
            className="h-5 w-5 shrink-0 rounded border border-white/60"
            style={{ backgroundColor: loupe.hex }}
          />
          <div className="font-mono leading-tight">
            <div className="font-bold">{loupe.hex}</div>
            <div className="text-slate-300">{loupe.rgb}</div>
            <div className="text-slate-400">{loupe.oklch}</div>
          </div>
        </div>
      )}

      {/* Inline Pin / Shape Comment Popover */}
      {editingItem && (
        <div
          data-ann-ui="true"
          onClick={(e) => e.stopPropagation()}
          style={{
            left: `${Math.min(72, Math.max(4, editingItem.x * 100))}%`,
            top: `${Math.min(74, Math.max(4, editingItem.y * 100 + 3))}%`,
          }}
          className="pointer-events-auto absolute z-40 w-64 rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] text-slate-700 shadow-xl"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900">
              {isEn ? `Annotation` : "批注详情"}
              {editingItem.semanticTarget ? (
                <span className="ml-1 rounded bg-purple-50 px-1 py-0.5 font-mono text-[9.5px] text-purple-700">
                  {editingItem.semanticTarget}
                </span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mb-1.5 flex flex-wrap gap-1">
            {[...UI_TAG_PRESETS, ...RENDER_3D_TAG_PRESETS].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setEditTag((prev) => (prev === t ? undefined : t))}
                className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                  editTag === t
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <textarea
            value={editComment}
            autoFocus
            rows={2}
            onChange={(e) => setEditComment(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                setEditingId(null);
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                handleSaveEdit();
              }
            }}
            placeholder={isEn ? "Describe what to change… (Cmd/Ctrl+Enter)" : "描述需要调整的地方…（Cmd/Ctrl+Enter 保存）"}
            className="w-full resize-none rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] outline-none focus:border-blue-500"
          />

          <div className="mt-2 flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleDelete(editingItem.id)}
                title={isEn ? "Delete" : "删除"}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-rose-500 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              {onResolveElement && (
                <button
                  type="button"
                  disabled={resolvingId === editingItem.id}
                  onClick={() => void handleResolveClick(editingItem)}
                  title={isEn ? "Resolve 3D object via live Blender bridge" : "通过 Blender 实时桥接射线定位 3D 物体"}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-purple-50 px-1.5 text-[10px] font-medium text-purple-700 hover:bg-purple-100 disabled:opacity-50"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>{resolvingId === editingItem.id ? "…" : isEn ? "Locate" : "定位物体"}</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleSaveEdit}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-2 font-medium text-white hover:bg-slate-800"
            >
              <Check className="h-3 w-3" />
              <span>{isEn ? "Save" : "保存"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
