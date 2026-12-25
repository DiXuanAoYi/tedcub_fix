import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Crosshair, RotateCw, Trash2, X } from "lucide-react";
import {
  RENDER_3D_TAG_PRESETS,
  UI_TAG_PRESETS,
  clamp01,
  clampAnnotationScale,
  computeRotatedBoxAngleDeg,
  getFreehandBounds,
  getMeasurementStats,
  makeAnnotationId,
  moveArrowOrMeasure,
  moveFreehandPoints,
  moveNormalizedBox,
  normalizeBox,
  resizeRotatedBox,
  rgbToHex,
  rgbToOklchString,
  rotateFreehandPoints,
  roundNorm,
  scaleFreehandPoints,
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

export interface ImageOverlayDomElement {
  tag: string;
  text?: string;
  selector?: string;
  nx: number;
  ny: number;
  nw: number;
  nh: number;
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
  domElements?: ImageOverlayDomElement[];
  domPickEnabled?: boolean;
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
  domElements,
  domPickEnabled = true,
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
  const [hoveredDomEl, setHoveredDomEl] = useState<ImageOverlayDomElement | null>(null);
  const [loupe, setLoupe] = useState<{
    nx: number;
    ny: number;
    hex: string;
    rgb: string;
    oklch: string;
  } | null>(null);

  const dragStartRef = useRef<NormalizedPoint | null>(null);
  const isDrawingRef = useRef(false);
  const selectPendingRef = useRef<{
    startNorm: NormalizedPoint;
    startClient: { x: number; y: number };
    pickedDom: ImageOverlayDomElement | null;
    isDraggingBox: boolean;
  } | null>(null);

  type BoxTransformDrag =
    | {
        kind: "move";
        id: string;
        startNorm: NormalizedPoint;
        startClient: { x: number; y: number };
        originItem: ImageAnnotationItem;
        openEditorOnClick?: boolean;
        preview: ImageAnnotationItem;
        dirty: boolean;
      }
    | {
        kind: "resize";
        id: string;
        handle: BoxResizeHandle;
        originItem: ImageAnnotationItem;
        originBox: { x: number; y: number; w: number; h: number };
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
      }
    | {
        kind: "endpoint";
        id: string;
        endpoint: "start" | "end";
        originItem: ImageAnnotationItem;
        preview: ImageAnnotationItem;
        dirty: boolean;
      }
    | {
        kind: "scale";
        id: string;
        centerPx: NormalizedPoint;
        startDist: number;
        originScale: number;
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

  // Dismiss stale editor/transform states when items are cleared or removed
  useEffect(() => {
    if (editingId && !annotations.some((a) => a.id === editingId)) {
      setEditingId(null);
      setEditComment("");
      setEditTag(undefined);
    }
    if (annotations.length === 0) {
      transformRef.current = null;
      setTransformPreview(null);
      setDraft(null);
      isDrawingRef.current = false;
      selectPendingRef.current = null;
    }
  }, [annotations, editingId]);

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

  const findDomElementAt = useCallback(
    (pt: NormalizedPoint): ImageOverlayDomElement | null => {
      if (!domPickEnabled || !domElements || domElements.length === 0) return null;
      let best: ImageOverlayDomElement | null = null;
      let bestArea = Infinity;
      for (const el of domElements) {
        if (
          pt.x >= el.nx &&
          pt.x <= el.nx + el.nw &&
          pt.y >= el.ny &&
          pt.y <= el.ny + el.nh
        ) {
          const area = el.nw * el.nh;
          if (area < bestArea) {
            bestArea = area;
            best = el;
          }
        }
      }
      return best;
    },
    [domElements, domPickEnabled],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || tool === "pan") return;
    if (e.button !== 0) return;
    // Ignore clicks coming from popovers or existing pin buttons
    if ((e.target as HTMLElement).closest("[data-ann-ui='true']")) return;

    e.stopPropagation();
    e.preventDefault();
    const pt = toNormalized(e.clientX, e.clientY);

    if (tool === "select") {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const hitDom = findDomElementAt(pt);
      selectPendingRef.current = {
        startNorm: pt,
        startClient: { x: e.clientX, y: e.clientY },
        pickedDom: hitDom,
        isDraggingBox: false,
      };
      isDrawingRef.current = true;
      dragStartRef.current = pt;
      return;
    }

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

  const getItemTransformBox = (
    item: ImageAnnotationItem,
  ): { x: number; y: number; w: number; h: number } => {
    if (item.type === "freehand" && item.points?.length) {
      return getFreehandBounds(item.points);
    }
    return {
      x: item.x,
      y: item.y,
      w: item.w ?? 0.05,
      h: item.h ?? 0.05,
    };
  };

  const startBoxTransform = (
    e: React.PointerEvent<HTMLElement>,
    item: ImageAnnotationItem,
    mode:
      | "move"
      | "rotate"
      | "scale"
      | { resize: BoxResizeHandle }
      | { endpoint: "start" | "end" },
    openEditorOnClick = false,
  ) => {
    if (!interactive || tool === "pan" || tool === "eyedropper" || tool === "crop") return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    setHoveredDomEl(null);
    onSelectChange(item.id);
    setEditingId(null);

    const layer = layerRef.current;
    if (!layer) return;
    const rect = layer.getBoundingClientRect();
    const box = getItemTransformBox(item);

    layer.setPointerCapture?.(e.pointerId);

    if (mode === "move") {
      const startNorm = toNormalized(e.clientX, e.clientY);
      transformRef.current = {
        kind: "move",
        id: item.id,
        startNorm,
        startClient: { x: e.clientX, y: e.clientY },
        originItem: { ...item },
        openEditorOnClick,
        preview: { ...item },
        dirty: false,
      };
      setTransformPreview({ ...item });
    } else if (mode === "rotate") {
      const centerPx =
        item.type === "text" || item.type === "pin"
          ? { x: item.x * rect.width, y: item.y * rect.height }
          : {
              x: (box.x + box.w / 2) * rect.width,
              y: (box.y + box.h / 2) * rect.height,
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
    } else if (mode === "scale") {
      const centerPx = { x: item.x * rect.width, y: item.y * rect.height };
      const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const startDist = Math.max(12, Math.hypot(pointerPx.x - centerPx.x, pointerPx.y - centerPx.y));
      transformRef.current = {
        kind: "scale",
        id: item.id,
        centerPx,
        startDist,
        originScale: item.scale ?? 1,
        originItem: { ...item },
        preview: { ...item },
        dirty: false,
      };
      setTransformPreview({ ...item });
    } else if ("endpoint" in mode) {
      transformRef.current = {
        kind: "endpoint",
        id: item.id,
        endpoint: mode.endpoint,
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
        originBox: box,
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
        const moveDist = Math.hypot(e.clientX - tr.startClient.x, e.clientY - tr.startClient.y);
        if (!tr.dirty && moveDist < 3) return;
        const cur = toNormalized(e.clientX, e.clientY);
        const dx = cur.x - tr.startNorm.x;
        const dy = cur.y - tr.startNorm.y;
        const o = tr.originItem;
        if (o.type === "arrow" || o.type === "measure") {
          const moved = moveArrowOrMeasure(o, dx, dy);
          nextPreview = { ...o, x: moved.x, y: moved.y, x2: moved.x2, y2: moved.y2, updatedAt: Date.now() };
        } else if (o.type === "freehand" && o.points?.length) {
          const pts = moveFreehandPoints(o.points, dx, dy);
          nextPreview = {
            ...o,
            x: pts[0]?.x ?? o.x,
            y: pts[0]?.y ?? o.y,
            points: pts,
            updatedAt: Date.now(),
          };
        } else if (o.type === "pin" || o.type === "text") {
          nextPreview = {
            ...o,
            x: roundNorm(clamp01(o.x + dx)),
            y: roundNorm(clamp01(o.y + dy)),
            updatedAt: Date.now(),
          };
        } else {
          const moved = moveNormalizedBox(
            { x: o.x, y: o.y, w: o.w ?? 0, h: o.h ?? 0 },
            dx,
            dy,
          );
          nextPreview = { ...o, x: moved.x, y: moved.y, updatedAt: Date.now() };
        }
      } else if (tr.kind === "resize") {
        const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const resized = resizeRotatedBox({
          box: {
            ...tr.originBox,
            rotationDeg: tr.originItem.type === "freehand" ? 0 : tr.originItem.rotationDeg,
          },
          handle: tr.handle,
          pointerPx,
          containerW: rect.width,
          containerH: rect.height,
        });
        if (tr.originItem.type === "freehand" && tr.originItem.points?.length) {
          const nextPts = scaleFreehandPoints(tr.originItem.points, tr.originBox, resized);
          nextPreview = {
            ...tr.originItem,
            x: nextPts[0]?.x ?? tr.originItem.x,
            y: nextPts[0]?.y ?? tr.originItem.y,
            points: nextPts,
            updatedAt: Date.now(),
          };
        } else {
          nextPreview = {
            ...tr.originItem,
            x: resized.x,
            y: resized.y,
            w: resized.w,
            h: resized.h,
            updatedAt: Date.now(),
          };
        }
      } else if (tr.kind === "rotate") {
        const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const snap = e.shiftKey ? 15 : 0;
        const curAngle = computeRotatedBoxAngleDeg(tr.centerPx, pointerPx, snap);
        const deltaAngle = curAngle - tr.startPointerAngle;
        if (tr.originItem.type === "freehand" && tr.originItem.points?.length) {
          const box = getItemTransformBox(tr.originItem);
          const nextPts = rotateFreehandPoints(
            tr.originItem.points,
            { x: box.x + box.w / 2, y: box.y + box.h / 2 },
            deltaAngle,
            rect.width,
            rect.height,
          );
          nextPreview = {
            ...tr.originItem,
            x: nextPts[0]?.x ?? tr.originItem.x,
            y: nextPts[0]?.y ?? tr.originItem.y,
            points: nextPts,
            updatedAt: Date.now(),
          };
        } else {
          const rawRot = snap ? curAngle : tr.startRotationDeg + deltaAngle;
          let wrapped = ((rawRot % 360) + 360) % 360;
          if (wrapped > 180) wrapped -= 360;
          nextPreview = {
            ...tr.originItem,
            rotationDeg: Math.round(wrapped * 10) / 10,
            updatedAt: Date.now(),
          };
        }
      } else if (tr.kind === "endpoint") {
        const cur = toNormalized(e.clientX, e.clientY);
        if (tr.endpoint === "start") {
          nextPreview = { ...tr.originItem, x: cur.x, y: cur.y, updatedAt: Date.now() };
        } else {
          nextPreview = { ...tr.originItem, x2: cur.x, y2: cur.y, updatedAt: Date.now() };
        }
      } else if (tr.kind === "scale") {
        const pointerPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const curDist = Math.max(4, Math.hypot(pointerPx.x - tr.centerPx.x, pointerPx.y - tr.centerPx.y));
        const nextScale = clampAnnotationScale(tr.originScale * (curDist / tr.startDist));
        nextPreview = { ...tr.originItem, scale: nextScale, updatedAt: Date.now() };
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

    if (tool === "select" && !isDrawingRef.current) {
      setHoveredDomEl(findDomElementAt(pt));
      return;
    }

    if (!isDrawingRef.current || !dragStartRef.current) return;
    const start = dragStartRef.current;

    if (tool === "select" && selectPendingRef.current) {
      const distPx = Math.hypot(
        e.clientX - selectPendingRef.current.startClient.x,
        e.clientY - selectPendingRef.current.startClient.y,
      );
      if (!selectPendingRef.current.isDraggingBox && distPx < 5) {
        return;
      }
      selectPendingRef.current.isDraggingBox = true;
      setHoveredDomEl(null);
      const b = normalizeBox(start.x, start.y, pt.x, pt.y);
      setDraft({
        id: makeAnnotationId("rect"),
        type: "rect",
        status: "open",
        color,
        strokeWidth,
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        comment: "",
        side: sideTag,
        createdAt: Date.now(),
      });
      return;
    }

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
      } else if (tr.kind === "move" && tr.openEditorOnClick) {
        openEditor(tr.originItem);
      }
      return;
    }

    if (tool === "select" && selectPendingRef.current) {
      const pending = selectPendingRef.current;
      selectPendingRef.current = null;
      isDrawingRef.current = false;
      dragStartRef.current = null;

      if (!pending.isDraggingBox) {
        setDraft(null);
        const picked = pending.pickedDom;
        if (picked) {
          const descParts = [
            `<${picked.tag}>`,
            picked.text ? `"${picked.text}"` : "",
            picked.selector ? `(${picked.selector})` : "",
          ].filter(Boolean);
          const item: ImageAnnotationItem = {
            id: makeAnnotationId("rect"),
            type: "rect",
            status: "open",
            color,
            strokeWidth,
            x: roundNorm(picked.nx),
            y: roundNorm(picked.ny),
            w: Math.max(0.012, roundNorm(picked.nw)),
            h: Math.max(0.012, roundNorm(picked.nh)),
            semanticTarget: descParts.join(" ").slice(0, 120),
            comment: "",
            side: sideTag,
            createdAt: Date.now(),
          };
          setHoveredDomEl(null);
          onCommitAnnotations([...annotations, item]);
          onSelectChange(item.id);
          openEditor(item);
        } else {
          onSelectChange(null);
          setEditingId(null);
        }
        return;
      }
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
  }, [tool, cropBox, onCropComplete, draft, onCommitAnnotations, annotations, openEditor, onSelectChange, color, strokeWidth, sideTag]);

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
        setHoveredDomEl(null);
      }}
      onClick={(e) => {
        if (interactive && tool !== "pan") e.stopPropagation();
      }}
      className={`absolute inset-0 z-10 select-none ${cursorClass}`}
    >
      {/* Live hovered DOM element picker highlight (select tool) */}
      {interactive && tool === "select" && domPickEnabled && hoveredDomEl && !transformPreview && (
        <div
          style={{
            left: `${hoveredDomEl.nx * 100}%`,
            top: `${hoveredDomEl.ny * 100}%`,
            width: `${hoveredDomEl.nw * 100}%`,
            height: `${hoveredDomEl.nh * 100}%`,
          }}
          className="pointer-events-none absolute z-15 rounded-xs border-2 border-dashed border-emerald-400 bg-emerald-400/15 shadow-[0_0_0_1px_rgba(16,185,129,0.25)]"
        >
          <span
            className={`absolute left-0 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white shadow-md ${
              hoveredDomEl.ny > 0.06 ? "-top-5" : "top-full mt-1"
            }`}
          >
            &lt;{hoveredDomEl.tag}&gt;
            {hoveredDomEl.text ? ` "${hoveredDomEl.text.slice(0, 22)}"` : ""}
          </span>
        </div>
      )}

      {/* Interactive rotated boxes (rect, ellipse, blur) & freehand transform frames rendered in true pixel space */}
      {renderList.map((a, idx) => {
        const isBoxLike =
          (a.type === "rect" || a.type === "ellipse" || a.type === "blur") &&
          (a.w ?? 0) > 0 &&
          (a.h ?? 0) > 0;
        const isFreehand = a.type === "freehand" && (a.points?.length ?? 0) > 1;
        if (!isBoxLike && !isFreehand) {
          return null;
        }
        const bounds = isFreehand ? getFreehandBounds(a.points!) : { x: a.x, y: a.y, w: a.w ?? 0, h: a.h ?? 0 };
        const num = idx + 1;
        const isDraft = draft?.id === a.id;
        const isSelected = selectedId === a.id;
        const isFocus = hoveredId === a.id || isSelected;
        const opacity = a.status === "resolved" ? 0.5 : 1;
        const rotDeg = isFreehand ? 0 : (a.rotationDeg ?? 0);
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
            onMouseEnter={() => {
              onHoverChange(a.id);
              setHoveredDomEl(null);
            }}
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
              left: `${bounds.x * 100}%`,
              top: `${bounds.y * 100}%`,
              width: `${bounds.w * 100}%`,
              height: `${bounds.h * 100}%`,
              transform: rotDeg ? `rotate(${rotDeg}deg)` : undefined,
              transformOrigin: "center center",
              opacity,
              ...(isFreehand
                ? undefined
                : a.type === "blur"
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
              isFreehand
                ? ""
                : a.type === "ellipse"
                  ? "rounded-full"
                  : a.type === "blur"
                    ? "rounded-xs border border-dashed border-slate-500/70 bg-slate-900/25"
                    : ""
            } ${
              canManipulateDirectly ? "pointer-events-auto cursor-move" : "pointer-events-none"
            }`}
          >
            {/* Numbered badge on top-left corner (counter-rotated so digit stays upright) */}
            {!isFreehand && !(a.type === "blur" && isDraft) && (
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

            {/* Selection transform gizmo: dashed outline + 8 stretch/scale handles + top rotation lollipop */}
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

                {/* 8 corner & edge resize/scale handles */}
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
            const canDragLine =
              interactive &&
              tool !== "pan" &&
              tool !== "eyedropper" &&
              tool !== "crop" &&
              (tool === "select" || selectedId === a.id);
            return (
              <g key={a.id}>
                <line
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
                {canDragLine && (
                  <line
                    data-ann-ui="true"
                    x1={a.x * 100}
                    y1={a.y * 100}
                    x2={(a.x2 ?? a.x) * 100}
                    y2={(a.y2 ?? a.y) * 100}
                    stroke="transparent"
                    strokeWidth={14}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: "stroke", cursor: "move" }}
                    onMouseEnter={() => {
                      onHoverChange(a.id);
                      setHoveredDomEl(null);
                    }}
                    onMouseLeave={() => onHoverChange(null)}
                    onPointerDown={(e) => startBoxTransform(e as unknown as React.PointerEvent<HTMLElement>, a, "move")}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      openEditor(a);
                    }}
                  />
                )}
              </g>
            );
          }
          if (a.type === "measure") {
            const canDragLine =
              interactive &&
              tool !== "pan" &&
              tool !== "eyedropper" &&
              tool !== "crop" &&
              (tool === "select" || selectedId === a.id);
            return (
              <g key={a.id}>
                <line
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
                {canDragLine && (
                  <line
                    data-ann-ui="true"
                    x1={a.x * 100}
                    y1={a.y * 100}
                    x2={(a.x2 ?? a.x) * 100}
                    y2={(a.y2 ?? a.y) * 100}
                    stroke="transparent"
                    strokeWidth={14}
                    vectorEffect="non-scaling-stroke"
                    style={{ pointerEvents: "stroke", cursor: "move" }}
                    onMouseEnter={() => {
                      onHoverChange(a.id);
                      setHoveredDomEl(null);
                    }}
                    onMouseLeave={() => onHoverChange(null)}
                    onPointerDown={(e) => startBoxTransform(e as unknown as React.PointerEvent<HTMLElement>, a, "move")}
                  />
                )}
              </g>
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
          const isSelected = selectedId === a.id;
          return (
            <React.Fragment key={a.id}>
              <button
                type="button"
                data-ann-ui="true"
                onMouseEnter={() => {
                  onHoverChange(a.id);
                  setHoveredDomEl(null);
                }}
                onMouseLeave={() => onHoverChange(null)}
                onPointerDown={(e) => startBoxTransform(e, a, "move", true)}
                style={{ left: `${mx}%`, top: `${my}%` }}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 cursor-move whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-sm ${
                  isSelected ? "ring-2 ring-blue-400" : "ring-1 ring-white/40"
                }`}
              >
                {stats.distPx}px ({stats.dxPx}×{stats.dyPx})
              </button>
              {isSelected && interactive && tool !== "pan" && (
                <>
                  <button
                    type="button"
                    data-ann-ui="true"
                    aria-label="stretch-measure-start"
                    onPointerDown={(e) => startBoxTransform(e, a, { endpoint: "start" })}
                    style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
                    className="pointer-events-auto absolute z-30 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-blue-600 bg-white shadow-md hover:scale-125"
                  />
                  <button
                    type="button"
                    data-ann-ui="true"
                    aria-label="stretch-measure-end"
                    onPointerDown={(e) => startBoxTransform(e, a, { endpoint: "end" })}
                    style={{ left: `${(a.x2 ?? a.x) * 100}%`, top: `${(a.y2 ?? a.y) * 100}%` }}
                    className="pointer-events-auto absolute z-30 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-blue-600 bg-white shadow-md hover:scale-125"
                  />
                </>
              )}
            </React.Fragment>
          );
        }

        if (a.type === "text") {
          const isSelected = selectedId === a.id;
          const rotDeg = a.rotationDeg ?? 0;
          const tScale = clampAnnotationScale(a.scale ?? 1);
          return (
            <div
              key={a.id}
              data-ann-ui="true"
              onMouseEnter={() => {
                onHoverChange(a.id);
                setHoveredDomEl(null);
              }}
              onMouseLeave={() => onHoverChange(null)}
              onPointerDown={(e) => startBoxTransform(e, a, "move", true)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                openEditor(a);
              }}
              style={{
                left: `${a.x * 100}%`,
                top: `${a.y * 100}%`,
                transform: `translateY(-50%) rotate(${rotDeg}deg) scale(${tScale})`,
                transformOrigin: "center center",
              }}
              className="pointer-events-auto absolute z-20 cursor-move"
            >
              <div
                style={{
                  borderColor: a.color,
                  color: a.color,
                }}
                className={`rounded-md border bg-white/95 px-2 py-0.5 text-[11px] font-semibold shadow-sm transition ${
                  isSelected
                    ? "ring-2 ring-blue-400/80"
                    : isFocus
                      ? "ring-2 ring-blue-400/40"
                      : ""
                }`}
              >
                {a.text || a.comment || `#${num}`}
              </div>
              {isSelected && interactive && tool !== "pan" && (
                <>
                  <button
                    type="button"
                    data-ann-ui="true"
                    title={isEn ? "Drag to rotate (Shift: 15° snap)" : "拖拽旋转（按住 Shift 15° 吸附）"}
                    onPointerDown={(e) => startBoxTransform(e, a, "rotate")}
                    className="pointer-events-auto absolute -top-6 left-1/2 flex h-4 w-4 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-blue-500 bg-white text-blue-600 shadow-sm hover:scale-110 active:cursor-grabbing"
                  >
                    <RotateCw className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    data-ann-ui="true"
                    title={isEn ? "Drag to scale text" : "拖拽缩放文字大小"}
                    onPointerDown={(e) => startBoxTransform(e, a, "scale")}
                    className="pointer-events-auto absolute -bottom-1.5 -right-1.5 h-2.5 w-2.5 cursor-nwse-resize rounded-[2px] border border-blue-600 bg-white shadow-xs hover:scale-125"
                  />
                </>
              )}
            </div>
          );
        }

        const bx = a.type === "freehand" && a.points?.length ? a.points[0].x : a.x;
        const by = a.type === "freehand" && a.points?.length ? a.points[0].y : a.y;
        const isPin = a.type === "pin";
        const isArrow = a.type === "arrow";
        const isSelected = selectedId === a.id;
        const pinScale = isPin ? clampAnnotationScale(a.scale ?? 1) : 1;

        return (
          <React.Fragment key={a.id}>
            <div
              data-ann-ui="true"
              onMouseEnter={() => {
                onHoverChange(a.id);
                setHoveredDomEl(null);
              }}
              onMouseLeave={() => onHoverChange(null)}
              onPointerDown={(e) => startBoxTransform(e, a, "move", true)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                openEditor(a);
              }}
              style={{
                left: `${bx * 100}%`,
                top: `${by * 100}%`,
                transform: `translate(-50%, -50%) scale(${pinScale})`,
              }}
              className={`pointer-events-auto absolute cursor-move ${isFocus ? "z-25" : "z-20"}`}
            >
              <button
                type="button"
                style={{ backgroundColor: bg }}
                title={`#${num}${a.tag ? ` [${a.tag}]` : ""}${a.comment ? ` ${a.comment}` : ""}`}
                className={`flex h-5 w-5 cursor-move items-center justify-center rounded-full border-2 border-white text-[10px] font-bold text-white shadow-md transition ${
                  isFocus ? "ring-2 ring-blue-400/70" : "hover:scale-110"
                }`}
              >
                {num}
              </button>
              {isPin && isSelected && interactive && tool !== "pan" && (
                <button
                  type="button"
                  data-ann-ui="true"
                  title={isEn ? "Drag to scale marker" : "拖拽缩放大小"}
                  onPointerDown={(e) => startBoxTransform(e, a, "scale")}
                  className="pointer-events-auto absolute -bottom-1.5 -right-1.5 h-2.5 w-2.5 cursor-nwse-resize rounded-[2px] border border-blue-600 bg-white shadow-xs hover:scale-125"
                />
              )}
            </div>

            {/* Arrow stretch/rotate endpoint handles */}
            {isArrow && isSelected && interactive && tool !== "pan" && (
              <>
                <button
                  type="button"
                  data-ann-ui="true"
                  aria-label="stretch-arrow-start"
                  onPointerDown={(e) => startBoxTransform(e, a, { endpoint: "start" })}
                  style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
                  className="pointer-events-auto absolute z-30 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-blue-600 bg-white shadow-md hover:scale-125"
                />
                <button
                  type="button"
                  data-ann-ui="true"
                  aria-label="stretch-arrow-end"
                  onPointerDown={(e) => startBoxTransform(e, a, { endpoint: "end" })}
                  style={{ left: `${(a.x2 ?? a.x) * 100}%`, top: `${(a.y2 ?? a.y) * 100}%` }}
                  className="pointer-events-auto absolute z-30 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-blue-600 bg-white shadow-md hover:scale-125"
                />
              </>
            )}
          </React.Fragment>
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
