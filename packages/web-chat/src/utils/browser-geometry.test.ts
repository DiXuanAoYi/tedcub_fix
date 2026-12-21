import test from "node:test";
import assert from "node:assert/strict";
import {
  computeAnchoredBoundsPx,
  hasRelevantModalMutation,
  shouldSendBrowserSync,
} from "./browser-geometry";

test("computes docked-right anchored bounds synchronously across high-DPI resize", () => {
  const baseline = {
    mode: "docked-right" as const,
    cssX: 600,
    cssY: 100,
    cssW: 480,
    cssH: 600,
    clientW: 1350, // 1080 CSS px @ 1.25x
    clientH: 875, // 700 CSS px @ 1.25x
  };
  // Grow window by +250px wide, +125px tall @ 1.25x (+200 CSS w, +100 CSS h)
  const rect = computeAnchoredBoundsPx(baseline, 1600, 1000, 1.25);
  assert.deepEqual(rect, { x: 1000, y: 125, width: 600, height: 875 });
});

test("computes expanded anchored bounds synchronously and clamps to client size", () => {
  const baseline = {
    mode: "expanded" as const,
    cssX: 200,
    cssY: 100,
    cssW: 800,
    cssH: 600,
    clientW: 1000,
    clientH: 700,
  };
  const grown = computeAnchoredBoundsPx(baseline, 1400, 900, 1);
  assert.deepEqual(grown, { x: 200, y: 100, width: 1200, height: 800 });
  const shrunk = computeAnchoredBoundsPx(baseline, 500, 300, 1);
  assert.deepEqual(shrunk, { x: 200, y: 100, width: 300, height: 200 });
});

test("deduplicates identical sync frames and ignores bounds when hidden", () => {
  const a = {
    visible: true,
    activeTabId: "t1",
    bounds: { x: 100, y: 80, width: 500, height: 600 },
    anchorMode: "docked-right" as const,
    clientWidth: 1200,
    clientHeight: 800,
  };
  assert.equal(shouldSendBrowserSync(null, a), true);
  assert.equal(shouldSendBrowserSync(a, { ...a, bounds: { ...a.bounds } }), false);
  assert.equal(shouldSendBrowserSync(a, { ...a, bounds: { ...a.bounds, width: 501 } }), true);
  assert.equal(
    shouldSendBrowserSync(
      { visible: false, activeTabId: null, bounds: { x: 0, y: 0, width: 0, height: 0 } },
      { visible: false, activeTabId: null, bounds: { x: 12, y: 34, width: 56, height: 78 } },
    ),
    false,
  );
});

test("filters unrelated DOM mutations so chat streaming & resize skip layout checks", () => {
  const chatNode = {
    nodeType: 1,
    matches: () => false,
    querySelector: () => null,
  };
  const dialogNode = {
    nodeType: 1,
    matches: (sel: string) => sel.includes("dialog"),
    querySelector: () => null,
  };
  assert.equal(
    hasRelevantModalMutation(
      [
        { type: "childList", target: chatNode, addedNodes: [chatNode] },
        { type: "attributes", target: chatNode, attributeName: "class" },
        { type: "attributes", target: chatNode, attributeName: "style" },
      ],
      false,
    ),
    false,
  );
  assert.equal(
    hasRelevantModalMutation(
      [{ type: "childList", target: chatNode, addedNodes: [dialogNode] }],
      false,
    ),
    true,
  );
  const ancestors = new Set<unknown>([chatNode]);
  assert.equal(
    hasRelevantModalMutation(
      [{ type: "attributes", target: chatNode, attributeName: "aria-hidden" }],
      true,
      ancestors,
    ),
    true,
  );
});
