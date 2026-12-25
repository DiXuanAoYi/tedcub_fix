/**
 * Pure utilities & Canvas export pipeline for Right-Pane Image / SVG / Compare Annotations.
 * All coordinates are stored normalized in [0, 1] relative to the natural (unrotated) image frame
 * so zooming, pane resizing, and responsive rendering never drift.
 */

export type ImageAnnotationTool =
  | "pan"
  | "select"
  | "pin"
  | "rect"
  | "ellipse"
  | "arrow"
  | "freehand"
  | "text"
  | "blur"
  | "crop"
  | "measure"
  | "eyedropper";

export type ImageAnnotationStatus = "open" | "pending_review" | "resolved";

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface ImageAnnotationItem {
  id: string;
  type: "pin" | "rect" | "ellipse" | "arrow" | "freehand" | "text" | "blur" | "measure";
  status: ImageAnnotationStatus;
  color: string;
  strokeWidth: number;
  /** Primary anchor point (normalized 0..1) */
  x: number;
  y: number;
  /** Width/height for rect/ellipse/blur */
  w?: number;
  h?: number;
  /** Optional clockwise rotation around center in degrees (rect/ellipse/blur/text) */
  rotationDeg?: number;
  /** Optional scale multiplier (pin/text: 0.6..3.0, default 1) */
  scale?: number;
  /** End point for arrow/measure */
  x2?: number;
  y2?: number;
  /** Freehand polyline points */
  points?: NormalizedPoint[];
  /** Text callout content or comment */
  text?: string;
  comment: string;
  tag?: string;
  /** Optional A/B side tag in Compare view */
  side?: "a" | "b";
  /** Optional resolved semantic object info (e.g. Blender raycast hit) */
  semanticTarget?: string;
  reviewNote?: string;
  versionFingerprint?: string;
  stale?: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface ImageTransformState {
  rotateDeg: 0 | 90 | 180 | 270;
  flipX: boolean;
}

export interface AnnotationHistoryState {
  past: ImageAnnotationItem[][];
  present: ImageAnnotationItem[];
  future: ImageAnnotationItem[][];
}

export const ANNOTATION_COLORS = [
  "#ef4444", // red
  "#f59e0b", // amber
  "#10b981", // emerald
  "#2563eb", // blue
  "#a855f7", // purple
  "#0f172a", // slate
] as const;

export const ANNOTATION_STROKE_WIDTHS = [2, 3, 5, 8] as const;

export const UI_TAG_PRESETS = ["对齐", "配色", "文案", "间距", "交互"] as const;
export const RENDER_3D_TAG_PRESETS = ["穿模", "材质", "布光", "构图", "降噪"] as const;

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function roundNorm(n: number): number {
  return Number(clamp01(n).toFixed(4));
}

export function makeAnnotationId(prefix = "img"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function pushAnnotationHistory(
  history: AnnotationHistoryState,
  next: ImageAnnotationItem[],
  maxDepth = 50,
): AnnotationHistoryState {
  const past = [...history.past, history.present];
  if (past.length > maxDepth) {
    past.splice(0, past.length - maxDepth);
  }
  return {
    past,
    present: next,
    future: [],
  };
}

export function undoAnnotationHistory(history: AnnotationHistoryState): AnnotationHistoryState {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoAnnotationHistory(history: AnnotationHistoryState): AnnotationHistoryState {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function normalizeBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): { x: number; y: number; w: number; h: number } {
  const nx1 = clamp01(x1);
  const ny1 = clamp01(y1);
  const nx2 = clamp01(x2);
  const ny2 = clamp01(y2);
  return {
    x: roundNorm(Math.min(nx1, nx2)),
    y: roundNorm(Math.min(ny1, ny2)),
    w: roundNorm(Math.abs(nx2 - nx1)),
    h: roundNorm(Math.abs(ny2 - ny1)),
  };
}

export type BoxResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export function normalizeBoxAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let wrapped = ((deg % 360) + 360) % 360;
  if (wrapped > 180) wrapped -= 360;
  return Math.round(wrapped * 10) / 10;
}

export function moveNormalizedBox(
  box: { x: number; y: number; w: number; h: number },
  dxNorm: number,
  dyNorm: number,
): { x: number; y: number } {
  const w = clamp01(box.w);
  const h = clamp01(box.h);
  const maxX = Math.max(0, 1 - w);
  const maxY = Math.max(0, 1 - h);
  return {
    x: Number(Math.max(0, Math.min(maxX, box.x + dxNorm)).toFixed(4)),
    y: Number(Math.max(0, Math.min(maxY, box.y + dyNorm)).toFixed(4)),
  };
}

export function computeRotatedBoxAngleDeg(
  centerPx: NormalizedPoint,
  pointerPx: NormalizedPoint,
  snapStepDeg = 0,
): number {
  const raw = (Math.atan2(pointerPx.y - centerPx.y, pointerPx.x - centerPx.x) * 180) / Math.PI + 90;
  const snapped = snapStepDeg > 0 ? Math.round(raw / snapStepDeg) * snapStepDeg : raw;
  return normalizeBoxAngleDeg(snapped);
}

/**
 * Resize an oriented box in true pixel coordinates so rotated boxes stretch cleanly
 * along their local rotated axes while keeping the opposite edge/corner anchor pinned.
 */
export function resizeRotatedBox(opts: {
  box: { x: number; y: number; w: number; h: number; rotationDeg?: number };
  handle: BoxResizeHandle;
  pointerPx: NormalizedPoint;
  containerW: number;
  containerH: number;
  minSizePx?: number;
}): { x: number; y: number; w: number; h: number } {
  const { box, handle, pointerPx, containerW, containerH, minSizePx = 12 } = opts;
  const W = Math.max(1, containerW);
  const H = Math.max(1, containerH);
  const minW = Math.min(W, minSizePx);
  const minH = Math.min(H, minSizePx);

  const pw0 = Math.max(minW, (box.w || 0) * W);
  const ph0 = Math.max(minH, (box.h || 0) * H);
  const cx0 = (box.x + (box.w || 0) / 2) * W;
  const cy0 = (box.y + (box.h || 0) / 2) * H;

  const rad = ((box.rotationDeg ?? 0) * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -Math.sin(rad);
  const vy = Math.cos(rad);

  const moveW = handle.includes("w");
  const moveE = handle.includes("e");
  const moveN = handle.includes("n");
  const moveS = handle.includes("s");

  const anchorU = moveE ? -pw0 / 2 : moveW ? pw0 / 2 : 0;
  const anchorV = moveS ? -ph0 / 2 : moveN ? ph0 / 2 : 0;
  const anchorX = cx0 + anchorU * ux + anchorV * vx;
  const anchorY = cy0 + anchorU * uy + anchorV * vy;

  const px = Math.max(0, Math.min(W, pointerPx.x));
  const py = Math.max(0, Math.min(H, pointerPx.y));
  const du = (px - anchorX) * ux + (py - anchorY) * uy;
  const dv = (px - anchorX) * vx + (py - anchorY) * vy;

  let newPw = pw0;
  let offsetU = 0;
  if (moveE) {
    newPw = Math.max(minW, du);
    offsetU = newPw / 2;
  } else if (moveW) {
    newPw = Math.max(minW, -du);
    offsetU = -newPw / 2;
  }

  let newPh = ph0;
  let offsetV = 0;
  if (moveS) {
    newPh = Math.max(minH, dv);
    offsetV = newPh / 2;
  } else if (moveN) {
    newPh = Math.max(minH, -dv);
    offsetV = -newPh / 2;
  }

  const cx1 = anchorX + offsetU * ux + offsetV * vx;
  const cy1 = anchorY + offsetU * uy + offsetV * vy;
  const nextW = Number(Math.max(minW / W, Math.min(1, newPw / W)).toFixed(4));
  const nextH = Number(Math.max(minH / H, Math.min(1, newPh / H)).toFixed(4));

  return {
    x: Number(((cx1 - newPw / 2) / W).toFixed(4)),
    y: Number(((cy1 - newPh / 2) / H).toFixed(4)),
    w: nextW,
    h: nextH,
  };
}

export function getRotatedBoxCornerPx(
  x: number,
  y: number,
  w: number,
  h: number,
  rotationDeg = 0,
): { bx: number; by: number } {
  if (!rotationDeg) return { bx: x, by: y };
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = -w / 2;
  const dy = -h / 2;
  return {
    bx: cx + dx * cos - dy * sin,
    by: cy + dx * sin + dy * cos,
  };
}

export function clampAnnotationScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Number(Math.max(0.6, Math.min(3, scale)).toFixed(2));
}

export function moveArrowOrMeasure(
  item: { x: number; y: number; x2?: number; y2?: number },
  dxNorm: number,
  dyNorm: number,
): { x: number; y: number; x2: number; y2: number } {
  const x2 = item.x2 ?? item.x;
  const y2 = item.y2 ?? item.y;
  const minX = Math.min(item.x, x2);
  const maxX = Math.max(item.x, x2);
  const minY = Math.min(item.y, y2);
  const maxY = Math.max(item.y, y2);
  const clampedDx = Math.max(-minX, Math.min(1 - maxX, dxNorm));
  const clampedDy = Math.max(-minY, Math.min(1 - maxY, dyNorm));
  return {
    x: roundNorm(item.x + clampedDx),
    y: roundNorm(item.y + clampedDy),
    x2: roundNorm(x2 + clampedDx),
    y2: roundNorm(y2 + clampedDy),
  };
}

export function getFreehandBounds(points: NormalizedPoint[]): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: minX,
    y: minY,
    w: Math.max(0.015, maxX - minX),
    h: Math.max(0.015, maxY - minY),
  };
}

export function moveFreehandPoints(
  points: NormalizedPoint[],
  dxNorm: number,
  dyNorm: number,
): NormalizedPoint[] {
  if (!points.length) return points;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const cdx = Math.max(-minX, Math.min(1 - maxX, dxNorm));
  const cdy = Math.max(-minY, Math.min(1 - maxY, dyNorm));
  return points.map((p) => ({
    x: roundNorm(p.x + cdx),
    y: roundNorm(p.y + cdy),
  }));
}

export function scaleFreehandPoints(
  points: NormalizedPoint[],
  fromBox: { x: number; y: number; w: number; h: number },
  toBox: { x: number; y: number; w: number; h: number },
): NormalizedPoint[] {
  const fw = Math.max(0.001, fromBox.w);
  const fh = Math.max(0.001, fromBox.h);
  return points.map((p) => {
    const rx = (p.x - fromBox.x) / fw;
    const ry = (p.y - fromBox.y) / fh;
    return {
      x: roundNorm(toBox.x + rx * toBox.w),
      y: roundNorm(toBox.y + ry * toBox.h),
    };
  });
}

export function rotateFreehandPoints(
  points: NormalizedPoint[],
  centerNorm: NormalizedPoint,
  deltaDeg: number,
  containerW: number,
  containerH: number,
): NormalizedPoint[] {
  if (!points.length || !deltaDeg) return points;
  const W = Math.max(1, containerW);
  const H = Math.max(1, containerH);
  const cx = centerNorm.x * W;
  const cy = centerNorm.y * H;
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return points.map((p) => {
    const dx = p.x * W - cx;
    const dy = p.y * H - cy;
    return {
      x: roundNorm((cx + dx * cos - dy * sin) / W),
      y: roundNorm((cy + dx * sin + dy * cos) / H),
    };
  });
}

export function getMeasurementStats(
  item: Pick<ImageAnnotationItem, "x" | "y" | "x2" | "y2">,
  naturalWidth: number,
  naturalHeight: number,
): { dxPx: number; dyPx: number; distPx: number; pctW: number; pctH: number; angleDeg: number } {
  const x2 = item.x2 ?? item.x;
  const y2 = item.y2 ?? item.y;
  const dx = x2 - item.x;
  const dy = y2 - item.y;
  const dxPx = Math.round(Math.abs(dx) * naturalWidth);
  const dyPx = Math.round(Math.abs(dy) * naturalHeight);
  const distPx = Math.round(Math.hypot(dx * naturalWidth, dy * naturalHeight));
  const pctW = Math.round(Math.abs(dx) * 100);
  const pctH = Math.round(Math.abs(dy) * 100);
  const angleDeg = Math.round((Math.atan2(dy * naturalHeight, dx * naturalWidth) * 180) / Math.PI);
  return { dxPx, dyPx, distPx, pctW, pctH, angleDeg };
}

export function getAnnotationBounds(item: ImageAnnotationItem): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  if (item.type === "rect" || item.type === "ellipse" || item.type === "blur") {
    return { x: item.x, y: item.y, w: item.w ?? 0, h: item.h ?? 0 };
  }
  if (item.type === "arrow" || item.type === "measure") {
    return normalizeBox(item.x, item.y, item.x2 ?? item.x, item.y2 ?? item.y);
  }
  if (item.type === "freehand" && item.points && item.points.length > 0) {
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const p of item.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  return { x: item.x, y: item.y, w: 0, h: 0 };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Approximate CSS oklch(L C h) conversion from sRGB 0..255 */
export function rgbToOklchString(r: number, g: number, b: number): string {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb;
  const m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb;
  const s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return `oklch(${(L * 100).toFixed(1)}% ${C.toFixed(3)} ${Math.round(H)})`;
}

export function getAnnotationIndexLabel(items: ImageAnnotationItem[], id: string): number {
  const idx = items.findIndex((item) => item.id === id);
  return idx >= 0 ? idx + 1 : 0;
}

export function formatImageAnnotationPayload(opts: {
  fileName: string;
  filePath?: string;
  width?: number;
  height?: number;
  annotations: ImageAnnotationItem[];
  isEn?: boolean;
  includeResolved?: boolean;
}): string {
  const { fileName, filePath, width = 0, height = 0, annotations, isEn = false, includeResolved = false } = opts;
  const active = includeResolved
    ? annotations
    : annotations.filter((a) => a.status !== "resolved");
  if (active.length === 0) return "";
  const ref = filePath || fileName;
  const dim = width > 0 && height > 0 ? ` (${width}×${height})` : "";
  const header = isEn
    ? `Please review and address the following ${active.length} visual annotation(s) on \`${ref}\`${dim}:`
    : `请按以下 ${active.length} 条视觉标注修改 \`${ref}\`${dim}：`;

  const lines = active.map((ann, idx) => {
    const num = idx + 1;
    const statusText =
      ann.status === "resolved"
        ? isEn
          ? "resolved"
          : "已解决"
        : ann.status === "pending_review"
          ? isEn
            ? "pending review"
            : "待复核"
          : isEn
            ? "open"
            : "待处理";
    const tagPart = ann.tag ? ` [${ann.tag}]` : "";
    const sidePart = ann.side ? ` [${ann.side.toUpperCase()}]` : "";
    const semanticPart = ann.semanticTarget ? ` → ${ann.semanticTarget}` : "";

    let coordPart = `(${Math.round(ann.x * 100)}%, ${Math.round(ann.y * 100)}%)`;
    if (width > 0 && height > 0) {
      if (ann.type === "rect" || ann.type === "ellipse" || ann.type === "blur") {
        const px = Math.round(ann.x * width);
        const py = Math.round(ann.y * height);
        const pw = Math.round((ann.w ?? 0) * width);
        const ph = Math.round((ann.h ?? 0) * height);
        const rotPart = ann.rotationDeg ? ` rot=${Math.round(ann.rotationDeg)}°` : "";
        coordPart = `(${Math.round(ann.x * 100)}%, ${Math.round(ann.y * 100)}%, ${Math.round((ann.w ?? 0) * 100)}%×${Math.round((ann.h ?? 0) * 100)}% | ${px},${py} ${pw}×${ph}px${rotPart})`;
      } else if (ann.type === "measure") {
        const m = getMeasurementStats(ann, width, height);
        coordPart = `Δx=${m.dxPx}px Δy=${m.dyPx}px d=${m.distPx}px (${m.pctW}%×${m.pctH}%)`;
      } else if (ann.type === "arrow") {
        coordPart = `(${Math.round(ann.x * 100)}%,${Math.round(ann.y * 100)}%)→(${Math.round((ann.x2 ?? ann.x) * 100)}%,${Math.round((ann.y2 ?? ann.y) * 100)}%)`;
      } else {
        coordPart = `(${Math.round(ann.x * 100)}%, ${Math.round(ann.y * 100)}% | ${Math.round(ann.x * width)},${Math.round(ann.y * height)}px)`;
      }
    }

    const body =
      ann.type === "blur"
        ? ann.comment || (isEn ? "Redacted sensitive region" : "已打码脱敏区域")
        : ann.comment || ann.text || (isEn ? "(visual highlight)" : "（图面标记区域）");

    return `${num}. **#${num} ${ann.type}**${sidePart}${tagPart} (${statusText}) @ ${coordPart}${semanticPart}：${body}`;
  });

  return `${header}\n${lines.join("\n")}`;
}

export function serializeAnnotationsToServer(
  items: ImageAnnotationItem[],
  kind: "image" | "svg" = "image",
  fingerprint?: string | null,
) {
  return items.map((ann) => ({
    id: ann.id,
    kind,
    status: ann.status,
    comment: ann.comment,
    tag: ann.tag,
    createdAt: ann.createdAt,
    updatedAt: ann.updatedAt,
    versionFingerprint: ann.versionFingerprint ?? fingerprint ?? undefined,
    reviewNote: ann.reviewNote,
    side: ann.side,
    payload: {
      type: ann.type,
      color: ann.color,
      strokeWidth: ann.strokeWidth,
      x: ann.x,
      y: ann.y,
      w: ann.w,
      h: ann.h,
      rotationDeg: ann.rotationDeg,
      scale: ann.scale,
      x2: ann.x2,
      y2: ann.y2,
      points: ann.points,
      text: ann.text,
      semanticTarget: ann.semanticTarget,
    },
  }));
}

export function deserializeAnnotationsFromServer(
  records: Array<{
    id: string;
    status: ImageAnnotationStatus;
    comment: string;
    tag?: string;
    createdAt: number;
    updatedAt?: number;
    versionFingerprint?: string;
    reviewNote?: string;
    side?: string;
    stale?: boolean;
    payload: Record<string, unknown>;
  }>,
): ImageAnnotationItem[] {
  const validTypes = new Set(["pin", "rect", "ellipse", "arrow", "freehand", "text", "blur", "measure"]);
  return records
    .map((r): ImageAnnotationItem | null => {
      const p = r.payload || {};
      const typeRaw = String(p.type || "pin");
      const type = (validTypes.has(typeRaw) ? typeRaw : "pin") as ImageAnnotationItem["type"];
      if (typeof p.x !== "number" || typeof p.y !== "number") return null;
      return {
        id: r.id,
        type,
        status: r.status || "open",
        color: typeof p.color === "string" ? p.color : ANNOTATION_COLORS[0],
        strokeWidth: typeof p.strokeWidth === "number" ? p.strokeWidth : 3,
        x: clamp01(p.x),
        y: clamp01(p.y),
        w: typeof p.w === "number" ? clamp01(p.w) : undefined,
        h: typeof p.h === "number" ? clamp01(p.h) : undefined,
        rotationDeg:
          typeof p.rotationDeg === "number" ? normalizeBoxAngleDeg(p.rotationDeg) : undefined,
        scale: typeof p.scale === "number" ? clampAnnotationScale(p.scale) : undefined,
        x2: typeof p.x2 === "number" ? clamp01(p.x2) : undefined,
        y2: typeof p.y2 === "number" ? clamp01(p.y2) : undefined,
        points: Array.isArray(p.points)
          ? p.points
              .filter(
                (pt): pt is { x: number; y: number } =>
                  Boolean(pt && typeof pt.x === "number" && typeof pt.y === "number"),
              )
              .map((pt) => ({ x: clamp01(pt.x), y: clamp01(pt.y) }))
          : undefined,
        text: typeof p.text === "string" ? p.text : undefined,
        comment: r.comment || "",
        tag: r.tag,
        side: r.side === "a" || r.side === "b" ? r.side : undefined,
        semanticTarget: typeof p.semanticTarget === "string" ? p.semanticTarget : undefined,
        reviewNote: r.reviewNote,
        versionFingerprint: r.versionFingerprint,
        stale: Boolean(r.stale),
        createdAt: r.createdAt || Date.now(),
        updatedAt: r.updatedAt,
      };
    })
    .filter((x): x is ImageAnnotationItem => x !== null);
}

export function resolveSafeCanvasImageUrl(src: string): string {
  if (/^https?:\/\//i.test(src) && typeof window !== "undefined") {
    try {
      const target = new URL(src, window.location.origin);
      if (target.origin !== window.location.origin) {
        return `/api/artifacts/proxy-image?url=${encodeURIComponent(src)}`;
      }
    } catch {
      return src;
    }
  }
  return src;
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  const safeSrc = resolveSafeCanvasImageUrl(src);
  const tryLoad = (url: string, crossOrigin?: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (crossOrigin) img.crossOrigin = crossOrigin;
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("IMAGE_LOAD_FAILED"));
      img.src = url;
    });
  try {
    return await tryLoad(safeSrc, "anonymous");
  } catch {
    if (safeSrc !== src) {
      return tryLoad(src, "anonymous");
    }
    throw new Error("IMAGE_CORS_OR_LOAD_FAILED");
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headLen: number,
  color: string,
): void {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMosaicRegion(
  ctx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const rx = Math.max(0, Math.floor(x));
  const ry = Math.max(0, Math.floor(y));
  const rw = Math.max(1, Math.min(sourceCanvas.width - rx, Math.ceil(w)));
  const rh = Math.max(1, Math.min(sourceCanvas.height - ry, Math.ceil(h)));
  const blockSize = Math.max(8, Math.round(Math.min(rw, rh) / 10));
  const sw = Math.max(1, Math.ceil(rw / blockSize));
  const sh = Math.max(1, Math.ceil(rh / blockSize));
  const tmp = document.createElement("canvas");
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext("2d");
  if (!tctx) return;
  tctx.imageSmoothingEnabled = true;
  tctx.drawImage(sourceCanvas, rx, ry, rw, rh, 0, 0, sw, sh);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, sw, sh, rx, ry, rw, rh);
  ctx.restore();
}

export async function renderAnnotatedImageBlob(opts: {
  src: string;
  annotations: ImageAnnotationItem[];
  transform?: ImageTransformState;
  maxDim?: number;
  maxBytes?: number;
}): Promise<{ blob: Blob; mimeType: string; width: number; height: number; ext: string }> {
  const { src, annotations, transform = { rotateDeg: 0, flipX: false }, maxDim = 2560, maxBytes = 9.5 * 1024 * 1024 } = opts;
  const img = await loadImageElement(src);
  const nw = Math.max(1, img.naturalWidth || 1024);
  const nh = Math.max(1, img.naturalHeight || 1024);
  const scale = Math.max(nw, nh) > maxDim ? maxDim / Math.max(nw, nh) : 1;
  const cw = Math.max(1, Math.round(nw * scale));
  const ch = Math.max(1, Math.round(nh * scale));

  // First draw unrotated base image + annotations onto logical canvas
  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = cw;
  baseCanvas.height = ch;
  const bctx = baseCanvas.getContext("2d");
  if (!bctx) throw new Error("Canvas unavailable");
  bctx.drawImage(img, 0, 0, cw, ch);

  const lineScale = Math.max(1, Math.min(cw, ch) / 720);

  // Pass 1: apply mosaic redaction blocks directly on base image
  for (const ann of annotations) {
    if (ann.type === "blur" && ann.w && ann.h) {
      const bx = ann.x * cw;
      const by = ann.y * ch;
      const bw = ann.w * cw;
      const bh = ann.h * ch;
      if (ann.rotationDeg) {
        const cx = bx + bw / 2;
        const cy = by + bh / 2;
        const rad = (ann.rotationDeg * Math.PI) / 180;
        const minX = Math.max(0, Math.floor(cx - Math.hypot(bw, bh) / 2));
        const minY = Math.max(0, Math.floor(cy - Math.hypot(bw, bh) / 2));
        const maxX = Math.min(cw, Math.ceil(cx + Math.hypot(bw, bh) / 2));
        const maxY = Math.min(ch, Math.ceil(cy + Math.hypot(bw, bh) / 2));
        bctx.save();
        bctx.beginPath();
        bctx.translate(cx, cy);
        bctx.rotate(rad);
        bctx.rect(-bw / 2, -bh / 2, bw, bh);
        bctx.clip();
        bctx.setTransform(1, 0, 0, 1, 0, 0);
        drawMosaicRegion(bctx, baseCanvas, minX, minY, maxX - minX, maxY - minY);
        bctx.restore();
      } else {
        drawMosaicRegion(bctx, baseCanvas, bx, by, bw, bh);
      }
    }
  }

  // Pass 2: draw vector shapes & numbered badges
  annotations.forEach((ann, idx) => {
    if (ann.type === "blur") return;
    const strokeW = Math.max(2, ann.strokeWidth * lineScale);
    const num = String(idx + 1);
    const dimmed = ann.status === "resolved";
    bctx.save();
    if (dimmed) bctx.globalAlpha = 0.55;
    bctx.strokeStyle = ann.color;
    bctx.fillStyle = ann.color;
    bctx.lineWidth = strokeW;
    bctx.lineCap = "round";
    bctx.lineJoin = "round";

    const drawBadge = (bx: number, by: number, scale = 1) => {
      const r = Math.max(11, 12 * lineScale) * clampAnnotationScale(scale);
      bctx.save();
      bctx.beginPath();
      bctx.arc(bx, by, r, 0, Math.PI * 2);
      bctx.fillStyle = ann.status === "resolved" ? "#10b981" : ann.color;
      bctx.fill();
      bctx.lineWidth = Math.max(2, 2 * lineScale);
      bctx.strokeStyle = "#ffffff";
      bctx.stroke();
      bctx.fillStyle = "#ffffff";
      bctx.font = `700 ${Math.round(r * 1.1)}px system-ui, -apple-system, sans-serif`;
      bctx.textAlign = "center";
      bctx.textBaseline = "middle";
      bctx.fillText(num, bx, by + 0.5);
      bctx.restore();
    };

    if (ann.type === "pin") {
      drawBadge(ann.x * cw, ann.y * ch, ann.scale ?? 1);
    } else if (ann.type === "rect" && ann.w && ann.h) {
      const x = ann.x * cw;
      const y = ann.y * ch;
      const w = ann.w * cw;
      const h = ann.h * ch;
      if (ann.rotationDeg) {
        const cx = x + w / 2;
        const cy = y + h / 2;
        bctx.save();
        bctx.translate(cx, cy);
        bctx.rotate((ann.rotationDeg * Math.PI) / 180);
        bctx.strokeRect(-w / 2, -h / 2, w, h);
        bctx.restore();
      } else {
        bctx.strokeRect(x, y, w, h);
      }
      const badgePos = getRotatedBoxCornerPx(x, y, w, h, ann.rotationDeg);
      drawBadge(badgePos.bx, badgePos.by);
    } else if (ann.type === "ellipse" && ann.w && ann.h) {
      const x = ann.x * cw;
      const y = ann.y * ch;
      const w = ann.w * cw;
      const h = ann.h * ch;
      bctx.beginPath();
      bctx.ellipse(
        x + w / 2,
        y + h / 2,
        Math.abs(w / 2),
        Math.abs(h / 2),
        ((ann.rotationDeg ?? 0) * Math.PI) / 180,
        0,
        Math.PI * 2,
      );
      bctx.stroke();
      const badgePos = getRotatedBoxCornerPx(x, y, w, h, ann.rotationDeg);
      drawBadge(badgePos.bx, badgePos.by);
    } else if (ann.type === "arrow") {
      const x1 = ann.x * cw;
      const y1 = ann.y * ch;
      const x2 = (ann.x2 ?? ann.x) * cw;
      const y2 = (ann.y2 ?? ann.y) * ch;
      bctx.beginPath();
      bctx.moveTo(x1, y1);
      bctx.lineTo(x2, y2);
      bctx.stroke();
      drawArrowHead(bctx, x1, y1, x2, y2, Math.max(12, strokeW * 4), ann.color);
      drawBadge(x1, y1);
    } else if (ann.type === "measure") {
      const x1 = ann.x * cw;
      const y1 = ann.y * ch;
      const x2 = (ann.x2 ?? ann.x) * cw;
      const y2 = (ann.y2 ?? ann.y) * ch;
      bctx.setLineDash([6 * lineScale, 4 * lineScale]);
      bctx.beginPath();
      bctx.moveTo(x1, y1);
      bctx.lineTo(x2, y2);
      bctx.stroke();
      bctx.setLineDash([]);
      const m = getMeasurementStats(ann, nw, nh);
      const label = `${m.distPx}px (${m.dxPx}×${m.dyPx})`;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      bctx.font = `600 ${Math.round(12 * lineScale)}px ui-monospace, monospace`;
      const tw = bctx.measureText(label).width;
      const pad = 6 * lineScale;
      bctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      bctx.fillRect(mx - tw / 2 - pad, my - 10 * lineScale, tw + pad * 2, 20 * lineScale);
      bctx.fillStyle = "#ffffff";
      bctx.textAlign = "center";
      bctx.textBaseline = "middle";
      bctx.fillText(label, mx, my);
    } else if (ann.type === "freehand" && ann.points && ann.points.length > 1) {
      bctx.beginPath();
      ann.points.forEach((p, pi) => {
        if (pi === 0) bctx.moveTo(p.x * cw, p.y * ch);
        else bctx.lineTo(p.x * cw, p.y * ch);
      });
      bctx.stroke();
      drawBadge(ann.points[0].x * cw, ann.points[0].y * ch);
    } else if (ann.type === "text") {
      const text = ann.text || ann.comment || `#${num}`;
      const tx = ann.x * cw;
      const ty = ann.y * ch;
      const tScale = clampAnnotationScale(ann.scale ?? 1);
      const fontSize = Math.round(15 * lineScale * tScale);
      bctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const tw = bctx.measureText(text).width;
      const pad = 7 * lineScale * tScale;
      bctx.save();
      bctx.translate(tx, ty);
      if (ann.rotationDeg) {
        bctx.rotate((ann.rotationDeg * Math.PI) / 180);
      }
      bctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      bctx.fillRect(-pad, -fontSize / 2 - pad * 0.6, tw + pad * 2, fontSize + pad * 1.2);
      bctx.strokeStyle = ann.color;
      bctx.lineWidth = Math.max(1.5, 1.5 * lineScale);
      bctx.strokeRect(-pad, -fontSize / 2 - pad * 0.6, tw + pad * 2, fontSize + pad * 1.2);
      bctx.fillStyle = ann.color;
      bctx.textAlign = "left";
      bctx.textBaseline = "middle";
      bctx.fillText(text, 0, 0);
      bctx.restore();
    }
    bctx.restore();
  });

  // Apply rotate/flip transform if requested
  const rot = transform.rotateDeg;
  const outCanvas =
    rot === 0 && !transform.flipX ? baseCanvas : document.createElement("canvas");
  if (outCanvas !== baseCanvas) {
    const swap = rot === 90 || rot === 270;
    outCanvas.width = swap ? ch : cw;
    outCanvas.height = swap ? cw : ch;
    const octx = outCanvas.getContext("2d");
    if (!octx) throw new Error("Canvas unavailable");
    octx.translate(outCanvas.width / 2, outCanvas.height / 2);
    if (transform.flipX) octx.scale(-1, 1);
    octx.rotate((rot * Math.PI) / 180);
    octx.drawImage(baseCanvas, -cw / 2, -ch / 2);
  }

  let blob = await new Promise<Blob | null>((resolve) => outCanvas.toBlob(resolve, "image/png"));
  let mimeType = "image/png";
  let ext = "png";
  if (!blob) throw new Error("PNG_EXPORT_FAILED");
  if (blob.size > maxBytes) {
    blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob(resolve, "image/jpeg", 0.88),
    );
    if (blob) {
      mimeType = "image/jpeg";
      ext = "jpg";
    }
  }
  if (!blob) throw new Error("IMAGE_EXPORT_FAILED");
  return { blob, mimeType, width: outCanvas.width, height: outCanvas.height, ext };
}

export async function cropImageRegionToPng(opts: {
  src: string;
  region: { x: number; y: number; w: number; h: number };
  maxDim?: number;
}): Promise<{ blob: Blob; pxRect: { x: number; y: number; w: number; h: number } }> {
  const { src, region, maxDim = 2048 } = opts;
  const img = await loadImageElement(src);
  const nw = Math.max(1, img.naturalWidth);
  const nh = Math.max(1, img.naturalHeight);
  const rx = Math.max(0, Math.round(clamp01(region.x) * nw));
  const ry = Math.max(0, Math.round(clamp01(region.y) * nh));
  const rw = Math.max(1, Math.min(nw - rx, Math.round(clamp01(region.w) * nw)));
  const rh = Math.max(1, Math.min(nh - ry, Math.round(clamp01(region.h) * nh)));
  const scale = Math.max(rw, rh) > maxDim ? maxDim / Math.max(rw, rh) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rw * scale));
  canvas.height = Math.max(1, Math.round(rh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(img, rx, ry, rw, rh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("CROP_EXPORT_FAILED");
  return { blob, pxRect: { x: rx, y: ry, w: rw, h: rh } };
}

/**
 * Compute pixel-difference heatmap between two images (for A/B Compare diff mode).
 * Returns a data URL PNG heatmap plus exact changed pixel percentage.
 */
export async function computePixelDiffHeatmap(opts: {
  srcA: string;
  srcB: string;
  threshold?: number; // 0..255 per-channel delta threshold
  maxDim?: number;
}): Promise<{ dataUrl: string; diffPct: number; changedPixels: number; totalPixels: number }> {
  const { srcA, srcB, threshold = 16, maxDim = 960 } = opts;
  const [imgA, imgB] = await Promise.all([loadImageElement(srcA), loadImageElement(srcB)]);
  const w = Math.max(imgA.naturalWidth, imgB.naturalWidth, 1);
  const h = Math.max(imgA.naturalHeight, imgB.naturalHeight, 1);
  const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));

  const cA = document.createElement("canvas");
  const cB = document.createElement("canvas");
  const cOut = document.createElement("canvas");
  cA.width = cB.width = cOut.width = cw;
  cA.height = cB.height = cOut.height = ch;
  const ctxA = cA.getContext("2d");
  const ctxB = cB.getContext("2d");
  const ctxOut = cOut.getContext("2d");
  if (!ctxA || !ctxB || !ctxOut) throw new Error("Canvas unavailable");

  ctxA.drawImage(imgA, 0, 0, cw, ch);
  ctxB.drawImage(imgB, 0, 0, cw, ch);
  const dA = ctxA.getImageData(0, 0, cw, ch).data;
  const dB = ctxB.getImageData(0, 0, cw, ch).data;
  const outImg = ctxOut.createImageData(cw, ch);
  const dO = outImg.data;

  let changed = 0;
  const total = cw * ch;
  for (let i = 0; i < dA.length; i += 4) {
    const dr = Math.abs(dA[i] - dB[i]);
    const dg = Math.abs(dA[i + 1] - dB[i + 1]);
    const db = Math.abs(dA[i + 2] - dB[i + 2]);
    const da = Math.abs(dA[i + 3] - dB[i + 3]);
    const maxDelta = Math.max(dr, dg, db, da);
    if (maxDelta > threshold) {
      changed += 1;
      const intensity = Math.min(1, maxDelta / 96);
      // Warm neon magenta/amber heatmap for instant visual pop
      dO[i] = 255;
      dO[i + 1] = Math.round((1 - intensity) * 180);
      dO[i + 2] = Math.round(intensity * 90);
      dO[i + 3] = 235;
    } else {
      // Dimmed grayscale baseline so changed pixels stand out cleanly
      const lum = Math.round((dA[i] * 0.299 + dA[i + 1] * 0.587 + dA[i + 2] * 0.114) * 0.35);
      dO[i] = lum;
      dO[i + 1] = lum;
      dO[i + 2] = lum + 12;
      dO[i + 3] = 255;
    }
  }
  ctxOut.putImageData(outImg, 0, 0);
  return {
    dataUrl: cOut.toDataURL("image/png"),
    diffPct: Number(((changed / Math.max(1, total)) * 100).toFixed(2)),
    changedPixels: changed,
    totalPixels: total,
  };
}
