import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BROWSER_NEW_TAB_URL,
  MAX_TAB_SELECTION_HISTORY,
  applyNativeBrowserEvent,
  clampSplitRatio,
  clearDomainZoom,
  closeBrowserTab,
  closeOtherBrowserTabs,
  closeTabsToRight,
  createInitialBrowserTabsState,
  deserializeBrowserTabsState,
  duplicateBrowserTab,
  enterSplitView,
  extractDroppedBrowserUrl,
  getDomainZoom,
  insertBrowserTabAt,
  isGitHubRepoLikeUrl,
  isLocalOriginUrl,
  navigateBrowserTab,
  normalizeBrowserInput,
  openOrFocusBrowserTab,
  reconcileSplitAfterTabChange,
  reorderBrowserTab,
  selectBrowserTab,
  serializeBrowserTabsState,
  setDomainZoom,
  shouldKeepIframeTabWarm,
  stepBrowserTabHistory,
  stripTrackingParams,
  toggleMuteBrowserTab,
  togglePinBrowserTab,
  type BrowserSplitViewState,
} from "./browser-tabs.js";
import { shouldSendBrowserSync } from "./browser-geometry.js";
import {
  filterBrowserHistory,
  recordBrowserHistoryVisit,
  removeBrowserHistoryEntry,
} from "./browser-history.js";

test("normalizes URLs, localhost ports, and search terms", () => {
  assert.equal(normalizeBrowserInput(""), BROWSER_NEW_TAB_URL);
  assert.equal(normalizeBrowserInput("tedcub://newtab"), BROWSER_NEW_TAB_URL);
  assert.equal(
    normalizeBrowserInput("https://github.com/DiXuanAoYi/tedcub_fix"),
    "https://github.com/DiXuanAoYi/tedcub_fix",
  );
  assert.equal(normalizeBrowserInput("github.com/foo/bar"), "https://github.com/foo/bar");
  assert.equal(normalizeBrowserInput("localhost:5173"), "http://localhost:5173");
  assert.equal(normalizeBrowserInput("127.0.0.1:8080/api"), "http://127.0.0.1:8080/api");
  assert.equal(
    normalizeBrowserInput("tedcub release notes"),
    "https://www.bing.com/search?q=tedcub%20release%20notes",
  );
});

test("detects local origins including IPv6 and GitHub repo URLs", () => {
  assert.equal(isLocalOriginUrl("http://localhost:5173"), true);
  assert.equal(isLocalOriginUrl("http://127.0.0.1:3000"), true);
  assert.equal(isLocalOriginUrl("http://[::1]:4000/"), true);
  assert.equal(isLocalOriginUrl("https://github.com/DiXuanAoYi/tedcub_fix"), false);
  assert.equal(isGitHubRepoLikeUrl("https://github.com/DiXuanAoYi/tedcub_fix"), true);
  assert.equal(isGitHubRepoLikeUrl("https://github.com/"), false);
});

test("opens new tabs without overwriting existing ones and focuses duplicates", () => {
  let state = createInitialBrowserTabsState("https://github.com/DiXuanAoYi/tedcub_fix");
  const firstId = state.activeTabId;

  const r1 = openOrFocusBrowserTab(state, "https://developer.mozilla.org");
  state = r1.state;
  assert.equal(r1.reused, false);
  assert.equal(state.tabs.length, 2);
  assert.equal(state.activeTabId, r1.tabId);

  const r2 = openOrFocusBrowserTab(state, "https://github.com/DiXuanAoYi/tedcub_fix");
  state = r2.state;
  assert.equal(r2.reused, true);
  assert.equal(r2.tabId, firstId);
  assert.equal(state.tabs.length, 2);
  assert.equal(state.activeTabId, firstId);

  const r3 = openOrFocusBrowserTab(state, "https://example.com", { background: true });
  state = r3.state;
  assert.equal(state.tabs.length, 3);
  assert.equal(state.activeTabId, firstId);
});

test("closes tabs, records recently closed, and keeps pinned tabs when closing others", () => {
  let state = createInitialBrowserTabsState("https://a.example.com");
  const aId = state.activeTabId;
  const b = openOrFocusBrowserTab(state, "https://b.example.com");
  state = b.state;
  const c = openOrFocusBrowserTab(state, "https://c.example.com", { incognito: true });
  state = c.state;

  state = togglePinBrowserTab(state, b.tabId);
  assert.equal(state.tabs[0].id, b.tabId);

  const closedIncognito = closeBrowserTab(state, c.tabId);
  state = closedIncognito.state;
  assert.equal(state.recentlyClosed.length, 0);

  const closedOther = closeOtherBrowserTabs(state, aId);
  state = closedOther.state;
  assert.deepEqual(
    state.tabs.map((t) => t.id).sort(),
    [aId, b.tabId].sort(),
  );

  const closedA = closeBrowserTab(state, aId);
  state = closedA.state;
  assert.equal(state.recentlyClosed[0]?.url, "https://a.example.com");

  const closedLast = closeBrowserTab(state, b.tabId);
  assert.equal(closedLast.state.tabs.length, 1);
  assert.equal(closedLast.state.tabs[0].url, BROWSER_NEW_TAB_URL);
});

test("tracks history back/forward and applies native browser events", () => {
  let state = createInitialBrowserTabsState("https://one.example.com");
  const id = state.activeTabId;
  state = navigateBrowserTab(state, id, "https://two.example.com");
  assert.equal(state.tabs[0].canGoBack, true);
  assert.equal(state.tabs[0].canGoForward, false);

  const back = stepBrowserTabHistory(state, id, -1);
  state = back.state;
  assert.equal(back.targetUrl, "https://one.example.com");
  assert.equal(state.tabs[0].canGoForward, true);

  state = applyNativeBrowserEvent(state, {
    type: "state",
    tabId: id,
    url: "https://github.com/DiXuanAoYi/tedcub_fix",
    title: "DiXuanAoYi/tedcub_fix",
    isLoading: false,
    canGoBack: true,
    canGoForward: false,
  });
  assert.equal(state.tabs[0].title, "DiXuanAoYi/tedcub_fix");
  assert.equal(state.tabs[0].isLoading, false);

  state = applyNativeBrowserEvent(state, {
    type: "new-tab",
    tabId: id,
    url: "https://github.com/DiXuanAoYi/tedcub_fix/releases",
  });
  assert.equal(state.tabs.length, 2);
  assert.equal(state.tabs[1].url, "https://github.com/DiXuanAoYi/tedcub_fix/releases");

  state = applyNativeBrowserEvent(state, {
    type: "error",
    tabId: state.activeTabId,
    error: "ERR_NAME_NOT_RESOLVED",
  });
  assert.equal(state.tabs[1].error, "ERR_NAME_NOT_RESOLVED");
  assert.equal(state.tabs[1].isLoading, false);

  const unchanged = applyNativeBrowserEvent(state, {
    type: "cite-selection",
    tabId: state.tabs[1].id,
    selectionText: "hello world",
  });
  assert.equal(unchanged, state);
});

test("omits incognito tabs from persistence and hibernates old iframe tabs", () => {
  let state = createInitialBrowserTabsState("https://keep.example.com");
  const inc = openOrFocusBrowserTab(state, "https://secret.example.com", { incognito: true });
  state = inc.state;
  const raw = serializeBrowserTabsState(state);
  const restored = deserializeBrowserTabsState(raw);
  assert.equal(restored.tabs.length, 1);
  assert.equal(restored.tabs[0].url, "https://keep.example.com");

  let many = createInitialBrowserTabsState("https://t0.example.com");
  for (let i = 1; i <= 6; i++) {
    many = openOrFocusBrowserTab(many, `https://t${i}.example.com`).state;
  }
  const warmCount = many.tabs.filter((t) =>
    shouldKeepIframeTabWarm(t, many.activeTabId, many.tabs, 4),
  ).length;
  assert.equal(warmCount, 4);
});

test("duplicates tab next to source, closes tabs to the right, and toggles mute", () => {
  let state = createInitialBrowserTabsState("https://a.example.com");
  const b = openOrFocusBrowserTab(state, "https://b.example.com");
  state = b.state;
  const c = openOrFocusBrowserTab(state, "https://c.example.com");
  state = c.state;

  const dup = duplicateBrowserTab(state, state.tabs[0].id);
  assert.ok(dup.duplicatedTabId);
  assert.equal(dup.state.tabs.length, 4);
  assert.equal(dup.state.tabs[1].url, "https://a.example.com");

  const muted = toggleMuteBrowserTab(dup.state, dup.state.tabs[1].id);
  assert.equal(muted.tabs[1].muted, true);

  const rightClosed = closeTabsToRight(muted, muted.tabs[1].id);
  assert.equal(rightClosed.closedIds.length, 2);
  assert.equal(rightClosed.state.tabs.length, 2);
});

test("strips common tracking query params cleanly", () => {
  assert.equal(
    stripTrackingParams("https://example.com/page?utm_source=x&fbclid=123&id=42#top"),
    "https://example.com/page?id=42#top",
  );
  assert.equal(
    stripTrackingParams("https://example.com/clean?q=hello"),
    "https://example.com/clean?q=hello",
  );
});

test("records, deduplicates, filters, and removes browser history entries", () => {
  let h = recordBrowserHistoryVisit([], "https://example.com/a", "Example A", 1000);
  h = recordBrowserHistoryVisit(h, "https://example.com/b", "Example B", 2000);
  h = recordBrowserHistoryVisit(h, "https://example.com/a", "Example A Updated", 3000);
  assert.equal(h.length, 2);
  assert.equal(h[0].url, "https://example.com/a");
  assert.equal(h[0].visitCount, 2);
  assert.equal(filterBrowserHistory(h, "updated").length, 1);
  assert.equal(removeBrowserHistoryEntry(h, "https://example.com/b").length, 1);
});

test("persists and restores tab muted state across serialization", () => {
  let state = createInitialBrowserTabsState("https://audio.example.com");
  const second = openOrFocusBrowserTab(state, "https://video.example.com");
  state = toggleMuteBrowserTab(second.state, state.tabs[0].id);
  assert.equal(state.tabs[0].muted, true);
  assert.equal(state.tabs[1].muted, undefined);

  const raw = serializeBrowserTabsState(state);
  const restored = deserializeBrowserTabsState(raw);
  assert.equal(restored.tabs.length, 2);
  assert.equal(restored.tabs[0].muted, true);
  assert.equal(restored.tabs[1].muted, false);
});

test("handles Ctrl+Click new-tab in background vs foreground based on setting", () => {
  const base = createInitialBrowserTabsState("https://parent.example.com");
  const parentId = base.activeTabId;
  const withTail = openOrFocusBrowserTab(base, "https://tail.example.com", { background: true }).state;

  // Ctrl+Click with ctrlClickOpenInBackground=true opens right after source tab and stays on parentId
  const bgState = applyNativeBrowserEvent(
    withTail,
    {
      type: "new-tab",
      tabId: parentId,
      url: "https://child-bg.example.com",
      fromCtrlClick: true,
    },
    false,
    { ctrlClickOpenInBackground: true },
  );
  assert.equal(bgState.tabs.length, 3);
  assert.equal(bgState.tabs[1].url, "https://child-bg.example.com");
  assert.equal(bgState.activeTabId, parentId);

  // Ctrl+Click with ctrlClickOpenInBackground=false switches focus to the new tab
  const fgState = applyNativeBrowserEvent(
    withTail,
    {
      type: "new-tab",
      tabId: parentId,
      url: "https://child-fg.example.com",
      fromCtrlClick: true,
    },
    false,
    { ctrlClickOpenInBackground: false },
  );
  assert.equal(fgState.tabs.length, 3);
  assert.equal(fgState.tabs[1].url, "https://child-fg.example.com");
  assert.equal(fgState.activeTabId, fgState.tabs[1].id);
});

test("inserts dropped URLs at exact index, extracts dropped URLs, and reorders tabs pinned-first", () => {
  let state = createInitialBrowserTabsState("https://one.example.com");
  state = openOrFocusBrowserTab(state, "https://two.example.com").state;
  state = togglePinBrowserTab(state, state.tabs[0].id);

  const inserted = insertBrowserTabAt(state, "https://inserted.example.com", 1);
  assert.equal(inserted.state.tabs.length, 3);
  assert.equal(inserted.state.tabs[1].url, "https://inserted.example.com");

  const reordered = reorderBrowserTab(inserted.state, inserted.state.tabs[2].id, 1);
  assert.equal(reordered.tabs[0].pinned, true);
  assert.equal(reordered.tabs[1].url, "https://two.example.com");

  const fakeDt = {
    getData(type: string) {
      if (type === "text/uri-list") return "# comment\nhttps://dropped.example.com/path";
      return "";
    },
  };
  assert.equal(extractDroppedBrowserUrl(fakeDt), "https://dropped.example.com/path");

  const htmlDt = {
    getData(type: string) {
      if (type === "text/html") return '<a href="https://anchor.example.com">Link</a>';
      return "";
    },
  };
  assert.equal(extractDroppedBrowserUrl(htmlDt), "https://anchor.example.com");
});

test("manages split view layout, ratio clamping, pane reconciliation, and sync frame dedup", () => {
  assert.equal(clampSplitRatio(0.1), 0.25);
  assert.equal(clampSplitRatio(0.9), 0.75);
  assert.equal(clampSplitRatio(0.625), 0.625);

  const single = createInitialBrowserTabsState("https://left.example.com");
  const initialSplit: BrowserSplitViewState = {
    layout: "none",
    ratio: 0.5,
    primaryTabId: single.activeTabId,
    secondaryTabId: null,
    focusedPane: "primary",
  };

  // Entering split with 1 tab creates a 2nd tab automatically
  const entered = enterSplitView(single, initialSplit, "horizontal");
  assert.equal(entered.state.tabs.length, 2);
  assert.equal(entered.split.layout, "horizontal");
  assert.equal(entered.split.primaryTabId, single.activeTabId);
  assert.ok(entered.split.secondaryTabId && entered.split.secondaryTabId !== entered.split.primaryTabId);
  assert.ok(entered.createdTabId);

  // Keeps split secondary tab warm even when maxWarmTabs=1
  assert.equal(
    shouldKeepIframeTabWarm(
      { ...entered.state.tabs[1], url: "https://right.example.com" },
      entered.split.primaryTabId,
      entered.state.tabs,
      1,
      entered.split.secondaryTabId,
    ),
    true,
  );

  // Closing one tab exits split cleanly
  const closed = closeBrowserTab(entered.state, entered.split.secondaryTabId!);
  const reconciled = reconcileSplitAfterTabChange(
    closed.state.tabs,
    entered.split,
    closed.state.activeTabId,
  );
  assert.equal(reconciled.layout, "none");
  assert.equal(reconciled.secondaryTabId, null);

  // Sync deduplication detects pane changes even when primary bounds unchanged
  const frame1 = {
    visible: true,
    activeTabId: "t1",
    bounds: { x: 0, y: 0, width: 400, height: 600 },
    panes: [
      { paneId: "primary" as const, tabId: "t1", bounds: { x: 0, y: 0, width: 400, height: 600 } },
      { paneId: "secondary" as const, tabId: "t2", bounds: { x: 406, y: 0, width: 400, height: 600 } },
    ],
  };
  assert.equal(shouldSendBrowserSync(frame1, { ...frame1, panes: [...frame1.panes] }), false);
  assert.equal(
    shouldSendBrowserSync(frame1, {
      ...frame1,
      panes: [
        frame1.panes[0],
        { paneId: "secondary", tabId: "t3", bounds: { x: 406, y: 0, width: 400, height: 600 } },
      ],
    }),
    true,
  );
});

test("stores, clamps, and clears per-domain zoom with 125% precision", () => {
  const storage = new Map<string, string>();
  const prevWin = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
  };
  try {
    assert.equal(getDomainZoom("example.com", 1), 1);
    setDomainZoom("Example.com", 1.25);
    assert.equal(getDomainZoom("example.com", 1), 1.25);
    setDomainZoom("example.com", 5);
    assert.equal(getDomainZoom("example.com", 1), 2.0);
    setDomainZoom("example.com", 0.1);
    assert.equal(getDomainZoom("example.com", 1), 0.5);
    clearDomainZoom("example.com");
    assert.equal(getDomainZoom("example.com", 1), 1);
  } finally {
    if (prevWin === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window: unknown }).window = prevWin;
    }
  }
});

test("closing active tab falls back along bounded MRU selection history", () => {
  let state = createInitialBrowserTabsState("https://a.example.com");
  const aId = state.activeTabId;
  const b = openOrFocusBrowserTab(state, "https://b.example.com");
  state = b.state;
  const c = openOrFocusBrowserTab(state, "https://c.example.com");
  state = c.state;
  const d = openOrFocusBrowserTab(state, "https://d.example.com");
  state = d.state;

  // Select non-adjacent sequence: A -> C -> B -> D
  state = selectBrowserTab(state, aId);
  state = selectBrowserTab(state, c.tabId);
  state = selectBrowserTab(state, b.tabId);
  state = selectBrowserTab(state, d.tabId);
  assert.deepEqual(state.selectionHistory, [d.tabId, b.tabId, c.tabId, aId]);

  // Close current active (D) -> jumps back to B, keeping C as next fallback
  state = closeBrowserTab(state, d.tabId).state;
  assert.equal(state.activeTabId, b.tabId);
  assert.deepEqual(state.selectionHistory, [b.tabId, c.tabId, aId]);

  // Close non-active (C) -> stays on B, promotes A as next fallback
  state = closeBrowserTab(state, c.tabId).state;
  assert.equal(state.activeTabId, b.tabId);
  assert.deepEqual(state.selectionHistory, [b.tabId, aId]);

  // Close current active (B) -> jumps back to A
  state = closeBrowserTab(state, b.tabId).state;
  assert.equal(state.activeTabId, aId);
  assert.deepEqual(state.selectionHistory, [aId]);
});

test("selectionHistory stays bounded at MAX_TAB_SELECTION_HISTORY and survives serialize/deserialize", () => {
  let state = createInitialBrowserTabsState("https://tab-0.example.com");
  for (let i = 1; i <= MAX_TAB_SELECTION_HISTORY + 30; i += 1) {
    state = openOrFocusBrowserTab(state, `https://tab-${i}.example.com`, { forceNew: true }).state;
  }
  assert.equal(state.selectionHistory?.length, MAX_TAB_SELECTION_HISTORY);
  assert.equal(state.selectionHistory?.[0], state.activeTabId);

  const raw = serializeBrowserTabsState(state);
  const restored = deserializeBrowserTabsState(raw);
  assert.equal(restored.selectionHistory?.length, MAX_TAB_SELECTION_HISTORY);
  assert.equal(restored.selectionHistory?.[0], restored.activeTabId);
});
