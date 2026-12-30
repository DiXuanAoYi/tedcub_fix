import assert from "node:assert/strict";
import test from "node:test";
import {
  computeNextTabSelection,
  computeTabBarScrollOffset,
  prepareExternalBrowserUrls,
} from "./browser-external-open";
import { BROWSER_NEW_TAB_URL } from "./browser-tabs";

test("prepareExternalBrowserUrls filters invalid/newtab URLs, deduplicates, and enforces batch cap", () => {
  const res = prepareExternalBrowserUrls(
    [
      "",
      "   ",
      BROWSER_NEW_TAB_URL,
      "about:blank",
      "javascript:alert(1)",
      "file:///C:/secret.txt",
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/a", // duplicate
      "http://localhost:3000/test",
      "https://github.com/openai",
    ],
    3,
  );

  assert.deepEqual(res.urls, [
    "https://example.com/a",
    "https://example.com/b",
    "http://localhost:3000/test",
  ]);
  assert.equal(res.skippedCount, 6);
  assert.equal(res.truncatedCount, 1);
});

test("computeTabBarScrollOffset centers active tab on open and clamps within scroll bounds", () => {
  // Container height 300, total scrollHeight 1200, currently at top (scrollTop = 0),
  // active tab is at relative Y = 700 with height 40 -> should center at 700 - (300 - 40)/2 = 570
  const centered = computeTabBarScrollOffset({
    containerSize: 300,
    containerScroll: 0,
    containerScrollSize: 1200,
    itemStartRelative: 700,
    itemSize: 40,
    mode: "center",
  });
  assert.equal(centered, 570);

  // Near top: clamps to 0
  const nearTop = computeTabBarScrollOffset({
    containerSize: 300,
    containerScroll: 0,
    containerScrollSize: 1200,
    itemStartRelative: 20,
    itemSize: 40,
    mode: "center",
  });
  assert.equal(nearTop, 0);

  // Near bottom: clamps to maxScroll (1200 - 300 = 900)
  const nearBottom = computeTabBarScrollOffset({
    containerSize: 300,
    containerScroll: 0,
    containerScrollSize: 1200,
    itemStartRelative: 1150,
    itemSize: 40,
    mode: "center",
  });
  assert.equal(nearBottom, 900);
});

test("computeTabBarScrollOffset nearest mode is no-op when visible and scrolls minimally when off-screen", () => {
  // Already visible
  assert.equal(
    computeTabBarScrollOffset({
      containerSize: 300,
      containerScroll: 200,
      containerScrollSize: 1200,
      itemStartRelative: 100,
      itemSize: 40,
      mode: "nearest",
    }),
    null,
  );

  // Above viewport
  assert.equal(
    computeTabBarScrollOffset({
      containerSize: 300,
      containerScroll: 200,
      containerScrollSize: 1200,
      itemStartRelative: -20,
      itemSize: 40,
      mode: "nearest",
    }),
    172, // 200 + (-20) - 8
  );

  // Below viewport
  assert.equal(
    computeTabBarScrollOffset({
      containerSize: 300,
      containerScroll: 200,
      containerScrollSize: 1200,
      itemStartRelative: 290,
      itemSize: 40,
      mode: "nearest",
    }),
    238, // 200 + (290 + 40) - 300 + 8
  );
});

test("computeNextTabSelection supports Ctrl toggle, Shift range, and normal click clear", () => {
  const ordered = ["t1", "t2", "t3", "t4", "t5"];

  // First Ctrl+Click on t4 while active is t2 selects both [t2, t4] in tab order
  const step1 = computeNextTabSelection({
    orderedTabIds: ordered,
    currentSelection: [],
    activeTabId: "t2",
    clickedTabId: "t4",
    shiftKey: false,
    toggleKey: true,
  });
  assert.deepEqual(step1, ["t2", "t4"]);

  // Ctrl+Click on t2 removes t2, leaving [t4]
  const step2 = computeNextTabSelection({
    orderedTabIds: ordered,
    currentSelection: step1,
    activeTabId: "t2",
    clickedTabId: "t2",
    shiftKey: false,
    toggleKey: true,
  });
  assert.deepEqual(step2, ["t4"]);

  // Shift+Click from anchor t4 to t1 selects [t1, t2, t3, t4]
  const step3 = computeNextTabSelection({
    orderedTabIds: ordered,
    currentSelection: step2,
    activeTabId: "t2",
    clickedTabId: "t1",
    shiftKey: true,
    toggleKey: false,
  });
  assert.deepEqual(step3, ["t1", "t2", "t3", "t4"]);

  // Normal click clears selection
  const step4 = computeNextTabSelection({
    orderedTabIds: ordered,
    currentSelection: step3,
    activeTabId: "t2",
    clickedTabId: "t3",
    shiftKey: false,
    toggleKey: false,
  });
  assert.deepEqual(step4, []);
});
