import assert from "node:assert/strict";
import test from "node:test";
import {
  computePrependScrollTop,
  computeReadingAnchorFromRects,
  computeRestoredScrollTop,
  createRoomScrollStore,
  shouldPersistRoomScrollCleanup,
  shouldStopAutoChaseOnScroll,
  shouldStopAutoChaseOnWheel,
} from "./scroll-anchor";

test("shouldPersistRoomScrollCleanup rejects cross-room DOM pollution after room switch", () => {
  assert.equal(
    shouldPersistRoomScrollCleanup({
      cleanupRoomId: "room_a",
      currentRoomId: "room_b",
      settledForRoomId: "room_a",
      messagesReady: true,
      wasViewingHistoricalSegment: false,
      isViewingHistoricalSegment: false,
      hasHighlightedMessage: false,
    }),
    false,
  );

  // Also skips cleanup if leaving a historical segment back to latest
  assert.equal(
    shouldPersistRoomScrollCleanup({
      cleanupRoomId: "room_a",
      currentRoomId: "room_a",
      settledForRoomId: "room_a",
      messagesReady: true,
      wasViewingHistoricalSegment: true,
      isViewingHistoricalSegment: false,
      hasHighlightedMessage: false,
    }),
    false,
  );

  // Allows cleanup only when still on the same settled active room
  assert.equal(
    shouldPersistRoomScrollCleanup({
      cleanupRoomId: "room_a",
      currentRoomId: "room_a",
      settledForRoomId: "room_a",
      messagesReady: true,
      wasViewingHistoricalSegment: false,
      isViewingHistoricalSegment: false,
      hasHighlightedMessage: false,
    }),
    true,
  );
});

test("computeReadingAnchorFromRects captures exact message ratio away from bottom", () => {
  const anchor = computeReadingAnchorFromRects({
    scrollTop: 1500,
    scrollHeight: 4000,
    clientHeight: 700,
    isNearBottom: false,
    containerTop: 100,
    containerHeight: 700,
    nodes: [
      { messageId: "m1", top: -200, bottom: 150, height: 350 },
      { messageId: "m2", top: 166, bottom: 566, height: 400 },
      { messageId: "m3", top: 582, bottom: 982, height: 400 },
    ],
    fallbackAnchor: { pinnedBottom: true },
  });

  // readingLineOffset = min(120, round(700 * 0.25)) = 120 -> readingLineY = 220 (inside m2)
  assert.equal(anchor.pinnedBottom, false);
  if (!anchor.pinnedBottom) {
    assert.equal(anchor.messageId, "m2");
    assert.equal(anchor.mode, "ratio");
    assert.equal(anchor.viewportOffsetPx, 120);
    assert.ok(Math.abs(anchor.ratioInMessage - (220 - 166) / 400) < 1e-6);
  }
});

test("computeRestoredScrollTop restores exact anchor even if scrollTop started at 0", () => {
  // Capture anchor while scrolled to scrollTop=1500
  const anchor = computeReadingAnchorFromRects({
    scrollTop: 1500,
    scrollHeight: 4000,
    clientHeight: 700,
    isNearBottom: false,
    containerTop: 100,
    containerHeight: 700,
    nodes: [{ messageId: "m2", top: 166, bottom: 566, height: 400 }],
    fallbackAnchor: { pinnedBottom: true },
  });

  // Simulate returning to roomA when scrollTop was reset to 0 (so m2 is currently at top = 1666)
  // and even after an earlier message grew by +300px (so m2 is at top = 1966)!
  const restored = computeRestoredScrollTop({
    anchor,
    currentScrollTop: 0,
    scrollHeight: 4300,
    clientHeight: 700,
    containerTop: 100,
    containerHeight: 700,
    targetRect: { top: 1966, height: 400 },
    fallbackScrollTop: 1500,
  });

  // m2 was at absTop 1566 before (+300 growth -> 1866), so restored scrollTop should be 1800
  assert.equal(restored.nextScrollTop, 1800);
  assert.equal(restored.isNearBottom, false);
});

test("computeRestoredScrollTop handles missing target via fallbackScrollTop and skips hidden containers", () => {
  const hidden = computeRestoredScrollTop({
    anchor: {
      pinnedBottom: false,
      messageId: "m2",
      mode: "ratio",
      viewportOffsetPx: 120,
      ratioInMessage: 0.2,
    },
    currentScrollTop: 0,
    scrollHeight: 4000,
    clientHeight: 0,
    containerTop: 0,
    containerHeight: 0,
    targetRect: { top: 0, height: 0 },
    fallbackScrollTop: 1500,
  });
  assert.equal(hidden.nextScrollTop, null);

  const fallback = computeRestoredScrollTop({
    anchor: {
      pinnedBottom: false,
      messageId: "missing",
      mode: "ratio",
      viewportOffsetPx: 120,
      ratioInMessage: 0.2,
    },
    currentScrollTop: 0,
    scrollHeight: 2000,
    clientHeight: 700,
    containerTop: 100,
    containerHeight: 700,
    targetRect: null,
    fallbackScrollTop: 1500,
  });
  assert.equal(fallback.nextScrollTop, 1300); // clamped to maxTop (2000 - 700)
  assert.equal(fallback.isNearBottom, true);
});

test("auto-chase yields on any upward micro-wheel or small drag and store evicts LRU", () => {
  assert.equal(shouldStopAutoChaseOnWheel(-1), true);
  assert.equal(shouldStopAutoChaseOnWheel(0), false);
  assert.equal(shouldStopAutoChaseOnWheel(4), false);

  assert.equal(shouldStopAutoChaseOnScroll(997, 1000), true);
  assert.equal(shouldStopAutoChaseOnScroll(999, 1000), false);

  assert.equal(computePrependScrollTop(40, 1200, 3200), 2040);
  assert.equal(computePrependScrollTop(40, 1200, 1200), null);

  const store = createRoomScrollStore(2);
  store.save("r1", { anchor: { pinnedBottom: true }, scrollTop: 100, isNearBottom: true });
  store.save("r2", { anchor: { pinnedBottom: true }, scrollTop: 200, isNearBottom: true });
  store.save("r3", { anchor: { pinnedBottom: true }, scrollTop: 300, isNearBottom: true });
  assert.equal(store.size(), 2);
  assert.equal(store.get("r1"), undefined);
  assert.equal(store.get("r3")?.scrollTop, 300);
});
