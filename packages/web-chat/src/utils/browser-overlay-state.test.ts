import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_BROWSER_OVERLAY_IDS,
  computeNativeViewportVisibility,
  type BrowserOverlayFlags,
} from "./browser-overlay-state.js";

function allClosed(): BrowserOverlayFlags {
  const flags = {} as BrowserOverlayFlags;
  for (const id of ALL_BROWSER_OVERLAY_IDS) flags[id] = false;
  return flags;
}

describe("Browser overlay SSOT state machine invariants", () => {
  it("shows native WebView iff native engine is active, no host blocker holds, and zero overlays are open", () => {
    const base = {
      isNativeEngine: true,
      occluded: false,
      paneAnimating: false,
      modalOpen: false,
      docHidden: false,
      anyVisibleTabNonBlank: true,
      overlays: allClosed(),
    };
    const res = computeNativeViewportVisibility(base);
    assert.equal(res.shouldShow, true);
    assert.equal(res.blockingReason, null);
    assert.deepEqual(res.activeOverlays, []);
  });

  it("hides native WebView deterministically whenever ANY single overlay is open", () => {
    for (const overlayId of ALL_BROWSER_OVERLAY_IDS) {
      const overlays = allClosed();
      overlays[overlayId] = true;
      const res = computeNativeViewportVisibility({
        isNativeEngine: true,
        occluded: false,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: true,
        overlays,
      });
      assert.equal(res.shouldShow, false, `overlay ${overlayId} must hide native WebView`);
      assert.equal(res.blockingReason, "overlay");
      assert.deepEqual(res.activeOverlays, [overlayId]);
    }
  });

  it("reports host blocking reasons in priority order", () => {
    const overlays = allClosed();
    assert.equal(
      computeNativeViewportVisibility({
        isNativeEngine: false,
        occluded: false,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: true,
        overlays,
      }).blockingReason,
      "not_native",
    );
    assert.equal(
      computeNativeViewportVisibility({
        isNativeEngine: true,
        occluded: true,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: true,
        overlays,
      }).blockingReason,
      "occluded",
    );
    assert.equal(
      computeNativeViewportVisibility({
        isNativeEngine: true,
        occluded: false,
        paneAnimating: false,
        modalOpen: false,
        docHidden: false,
        anyVisibleTabNonBlank: false,
        overlays,
      }).blockingReason,
      "blank_tab",
    );
  });
});
