import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_BROWSER_OVERLAY_IDS,
  FLOATING_CUTOUT_OVERLAY_IDS,
  FULLSCREEN_HIDE_OVERLAY_IDS,
  computeNativeViewportVisibility,
  reduceExclusiveToolbarPopover,
  type BrowserOverlayFlags,
  type ExclusiveToolbarPopoverId,
} from "./browser-overlay-state";
import { clipCutoutRects, shouldSendBrowserSync } from "./browser-geometry";

function makeEmptyOverlays(): BrowserOverlayFlags {
  const flags = {} as BrowserOverlayFlags;
  for (const id of ALL_BROWSER_OVERLAY_IDS) {
    flags[id] = false;
  }
  return flags;
}

/** Deterministic PRNG (Mulberry32) for reproducible 500-case property tests. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("Browser overlay SSOT & SetWindowRgn cutout property tests", () => {
  it("Property 1 (Video Continuity Invariant): 500 random combinations of all 19 floating overlays NEVER hide native WebView", () => {
    const rand = makeRng(20261229);
    assert.equal(FLOATING_CUTOUT_OVERLAY_IDS.length, 19);
    assert.deepEqual(FULLSCREEN_HIDE_OVERLAY_IDS, ["annotate"]);

    for (let trial = 0; trial < 500; trial += 1) {
      const overlays = makeEmptyOverlays();
      let expectedFloatingCount = 0;
      for (const id of FLOATING_CUTOUT_OVERLAY_IDS) {
        const active = rand() < 0.25;
        overlays[id] = active;
        if (active) expectedFloatingCount += 1;
      }
      const res = computeNativeViewportVisibility({
        isNativeEngine: true,
        occluded: false,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: true,
        overlays,
      });
      assert.equal(res.shouldShow, true, `trial ${trial}: floating overlays must never hide video`);
      assert.equal(res.blockingReason, null);
      assert.equal(res.cutoutActive, expectedFloatingCount > 0);
      assert.equal(res.floatingOverlays.length, expectedFloatingCount);
      assert.deepEqual(res.fullscreenOverlays, []);
    }
  });

  it("Property 2 (Fullscreen Freeze Isolation): annotate overlay hides native WebView cleanly", () => {
    const overlays = makeEmptyOverlays();
    overlays.annotate = true;
    overlays.moreMenu = true;
    const res = computeNativeViewportVisibility({
      isNativeEngine: true,
      occluded: false,
      paneAnimating: false,
      modalOpen: false,
      docHidden: false,
      anyVisibleTabNonBlank: true,
      overlays,
    });
    assert.equal(res.shouldShow, false);
    assert.equal(res.cutoutActive, false);
    assert.equal(res.blockingReason, "overlay");
    assert.deepEqual(res.fullscreenOverlays, ["annotate"]);
  });

  it("Property 3 (Host Blocker Priority): reports host blocking reasons in strict priority order", () => {
    const empty = makeEmptyOverlays();
    const cases: Array<[Partial<Parameters<typeof computeNativeViewportVisibility>[0]>, string]> = [
      [{ isNativeEngine: false, occluded: true, modalOpen: true }, "not_native"],
      [{ occluded: true, paneAnimating: true, modalOpen: true }, "occluded"],
      [{ paneAnimating: true, modalOpen: true, docHidden: true }, "animating"],
      [{ modalOpen: true, docHidden: true, anyVisibleTabNonBlank: false }, "modal"],
      [{ docHidden: true, anyVisibleTabNonBlank: false }, "doc_hidden"],
      [{ anyVisibleTabNonBlank: false }, "blank_tab"],
    ];
    for (const [override, expected] of cases) {
      const res = computeNativeViewportVisibility({
        isNativeEngine: true,
        occluded: false,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: true,
        overlays: empty,
        ...override,
      });
      assert.equal(res.shouldShow, false);
      assert.equal(res.blockingReason, expected);
    }
  });

  it("Property 4 (Cutout Geometry Invariant): 500 random viewports & rects always clip strictly inside bounds with zero degenerate rects", () => {
    const rand = makeRng(998877);
    for (let trial = 0; trial < 500; trial += 1) {
      const vp = {
        x: Math.floor(rand() * 400),
        y: Math.floor(rand() * 200),
        width: 200 + Math.floor(rand() * 1600),
        height: 200 + Math.floor(rand() * 900),
      };
      const count = Math.floor(rand() * 6);
      const raw = [];
      for (let i = 0; i < count; i += 1) {
        raw.push({
          x: -200 + rand() * 2200,
          y: -200 + rand() * 1300,
          width: -50 + rand() * 700,
          height: -50 + rand() * 600,
          radius: rand() < 0.2 ? 9999 : rand() * 32,
        });
      }
      // Inject adversarial NaN/Infinity inputs
      raw.push({ x: Number.NaN, y: 10, width: 100, height: 100 });
      raw.push({ x: 10, y: 10, width: 0, height: 50 });

      const clipped = clipCutoutRects(vp, raw);
      for (const r of clipped) {
        assert.ok(r.width > 0 && r.height > 0, "cutout must be non-degenerate");
        // Must intersect viewport
        assert.ok(
          r.x + r.width > vp.x && r.x < vp.x + vp.width && r.y + r.height > vp.y && r.y < vp.y + vp.height,
          "cutout must intersect viewport",
        );
        const radius = r.radius ?? 0;
        if (radius === 0) {
          assert.ok(r.x >= vp.x && r.y >= vp.y, "unrounded clipped cutout must not escape top-left");
          assert.ok(
            r.x + r.width <= vp.x + vp.width && r.y + r.height <= vp.y + vp.height,
            "unrounded clipped cutout must not escape bottom-right",
          );
        }
        assert.ok(
          radius >= 0 && radius <= Math.floor(Math.min(r.width, r.height) / 2),
          "cutout radius must be clamped to half of min dimension",
        );
      }
    }
  });

  it("Property 5 (Sync Frame Dedup): cutout changes always sync, identical cutout frames never cross bridge", () => {
    const base = {
      visible: true,
      activeTabId: "tab-1",
      bounds: { x: 100, y: 80, width: 1000, height: 700 },
      anchorMode: "docked-right" as const,
      clientWidth: 1440,
      clientHeight: 900,
      cutouts: [{ x: 700, y: 84, width: 320, height: 420, radius: 12 }],
    };
    assert.equal(shouldSendBrowserSync(base, { ...base, cutouts: [{ x: 700, y: 84, width: 320, height: 420, radius: 12 }] }), false);
    assert.equal(shouldSendBrowserSync(base, { ...base, cutouts: [{ x: 702, y: 84, width: 320, height: 420, radius: 12 }] }), true);
    assert.equal(shouldSendBrowserSync(base, { ...base, cutouts: [] }), true);
  });

  it("Property 6 (Mutual Exclusion Reducer): 500 random popover sequences remain mutually exclusive & toggle-involutive", () => {
    const ids: ExclusiveToolbarPopoverId[] = [
      "sitePopover",
      "history",
      "bookmarks",
      "tabManager",
      "downloads",
      "zoomPopover",
      "editBookmark",
      "moreMenu",
      "extensions",
      "aiReadyInfo",
      "bookmarksOverflow",
    ];
    const rand = makeRng(424242);
    let cur: ExclusiveToolbarPopoverId | null = null;
    for (let i = 0; i < 500; i += 1) {
      const id = ids[Math.floor(rand() * ids.length)];
      const roll = rand();
      if (roll < 0.4) {
        cur = reduceExclusiveToolbarPopover(cur, { type: "open", id });
        assert.equal(cur, id);
      } else if (roll < 0.8) {
        const before: ExclusiveToolbarPopoverId | null = cur;
        cur = reduceExclusiveToolbarPopover(cur, { type: "toggle", id });
        assert.equal(cur, before === id ? null : id);
      } else {
        cur = reduceExclusiveToolbarPopover(cur, { type: "close" });
        assert.equal(cur, null);
      }
    }
  });
});
