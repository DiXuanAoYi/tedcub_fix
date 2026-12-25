import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeRotatedBoxAngleDeg,
  deserializeAnnotationsFromServer,
  formatImageAnnotationPayload,
  getFreehandBounds,
  getMeasurementStats,
  moveArrowOrMeasure,
  moveFreehandPoints,
  moveNormalizedBox,
  normalizeBox,
  pushAnnotationHistory,
  redoAnnotationHistory,
  resizeRotatedBox,
  rgbToHex,
  rgbToOklchString,
  rotateFreehandPoints,
  scaleFreehandPoints,
  serializeAnnotationsToServer,
  undoAnnotationHistory,
  type ImageAnnotationItem,
} from "./image-annotations.js";

function samplePin(id: string, comment: string): ImageAnnotationItem {
  return {
    id,
    type: "pin",
    status: "open",
    color: "#ef4444",
    strokeWidth: 3,
    x: 0.25,
    y: 0.5,
    comment,
    tag: "对齐",
    createdAt: 1000,
  };
}

test("undo/redo history stack tracks edits and clears future on new push", () => {
  const initial = { past: [], present: [] as ImageAnnotationItem[], future: [] };
  const h1 = pushAnnotationHistory(initial, [samplePin("1", "a")]);
  const h2 = pushAnnotationHistory(h1, [samplePin("1", "a"), samplePin("2", "b")]);
  assert.equal(h2.present.length, 2);

  const u1 = undoAnnotationHistory(h2);
  assert.equal(u1.present.length, 1);
  assert.equal(u1.future.length, 1);

  const r1 = redoAnnotationHistory(u1);
  assert.equal(r1.present.length, 2);
  assert.equal(r1.future.length, 0);

  const branched = pushAnnotationHistory(u1, [samplePin("3", "c")]);
  assert.equal(branched.present[0].id, "3");
  assert.equal(branched.future.length, 0);
});

test("normalizeBox and measurement stats calculate clamped normalized and pixel metrics", () => {
  const box = normalizeBox(0.8, 1.2, -0.1, 0.2);
  assert.deepEqual(box, { x: 0, y: 0.2, w: 0.8, h: 0.8 });

  const stats = getMeasurementStats({ x: 0.1, y: 0.2, x2: 0.4, y2: 0.6 }, 1000, 1000);
  assert.equal(stats.dxPx, 300);
  assert.equal(stats.dyPx, 400);
  assert.equal(stats.distPx, 500);
  assert.equal(stats.pctW, 30);
  assert.equal(stats.pctH, 40);
});

test("color conversion returns exact HEX and valid oklch()", () => {
  assert.equal(rgbToHex(255, 0, 128), "#FF0080");
  const oklch = rgbToOklchString(37, 99, 235);
  assert.match(oklch, /^oklch\(\d+\.\d% \d+\.\d{3} \d+\)$/);
});

test("payload formatter includes pixel coordinates, tags, semantic target, and skips resolved", () => {
  const items: ImageAnnotationItem[] = [
    {
      ...samplePin("1", "按钮偏右 4px"),
      semanticTarget: "HeroButton (Primary)",
    },
    {
      id: "2",
      type: "rect",
      status: "open",
      color: "#2563eb",
      strokeWidth: 3,
      x: 0.1,
      y: 0.2,
      w: 0.3,
      h: 0.1,
      comment: "这里文字对比度不足",
      tag: "配色",
      createdAt: 1001,
    },
    {
      ...samplePin("3", "已修复"),
      status: "resolved",
    },
  ];
  const prompt = formatImageAnnotationPayload({
    fileName: "ui.png",
    filePath: "C:/tmp/ui.png",
    width: 1000,
    height: 800,
    annotations: items,
  });
  assert.match(prompt, /2 条视觉标注/);
  assert.match(prompt, /按钮偏右 4px/);
  assert.match(prompt, /HeroButton \(Primary\)/);
  assert.match(prompt, /250,400px/);
  assert.match(prompt, /100,160 300×80px/);
  assert.doesNotMatch(prompt, /已修复/);

  const roundtrip = deserializeAnnotationsFromServer(serializeAnnotationsToServer(items, "image", "fp1"));
  assert.equal(roundtrip.length, 3);
  assert.equal(roundtrip[0].semanticTarget, "HeroButton (Primary)");
  assert.equal(roundtrip[1].w, 0.3);
});

test("box move, rotated resize, and angle snap helpers keep geometry consistent", () => {
  const moved = moveNormalizedBox({ x: 0.7, y: 0.8, w: 0.25, h: 0.25 }, 0.2, 0.1);
  assert.deepEqual(moved, { x: 0.75, y: 0.75 });

  // Resize right edge at 0° keeps left edge (x=0.2) pinned
  const r0 = resizeRotatedBox({
    box: { x: 0.2, y: 0.2, w: 0.2, h: 0.2, rotationDeg: 0 },
    handle: "e",
    pointerPx: { x: 600, y: 300 },
    containerW: 1000,
    containerH: 1000,
  });
  assert.equal(r0.x, 0.2);
  assert.equal(r0.w, 0.4);
  assert.equal(r0.h, 0.2);

  // Resize at 90° clockwise swaps local width along screen +Y
  const r90 = resizeRotatedBox({
    box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2, rotationDeg: 90 },
    handle: "e",
    pointerPx: { x: 500, y: 800 },
    containerW: 1000,
    containerH: 1000,
  });
  assert.equal(r90.w, 0.4);
  assert.equal(r90.h, 0.2);

  assert.equal(computeRotatedBoxAngleDeg({ x: 100, y: 100 }, { x: 200, y: 100 }, 0), 90);
  assert.equal(computeRotatedBoxAngleDeg({ x: 100, y: 100 }, { x: 150, y: 40 }, 15), 45);
});

test("arrow, measure, and freehand move/scale/rotate transform helpers keep bounds accurate", () => {
  const movedArrow = moveArrowOrMeasure({ x: 0.7, y: 0.8, x2: 0.9, y2: 0.95 }, 0.2, 0.2);
  assert.deepEqual(movedArrow, { x: 0.8, y: 0.85, x2: 1, y2: 1 });

  const pts = [
    { x: 0.2, y: 0.2 },
    { x: 0.4, y: 0.2 },
    { x: 0.4, y: 0.4 },
  ];
  const bounds = getFreehandBounds(pts);
  assert.equal(bounds.x, 0.2);
  assert.equal(Number(bounds.w.toFixed(2)), 0.2);

  const movedPts = moveFreehandPoints(pts, 0.1, -0.1);
  assert.equal(movedPts[0].x, 0.3);
  assert.equal(movedPts[0].y, 0.1);

  const scaledPts = scaleFreehandPoints(pts, { x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, { x: 0.2, y: 0.2, w: 0.4, h: 0.4 });
  assert.equal(scaledPts[2].x, 0.6);
  assert.equal(scaledPts[2].y, 0.6);

  const rotatedPts = rotateFreehandPoints([{ x: 0.7, y: 0.5 }], { x: 0.5, y: 0.5 }, 90, 1000, 1000);
  assert.equal(rotatedPts[0].x, 0.5);
  assert.equal(rotatedPts[0].y, 0.7);
});
