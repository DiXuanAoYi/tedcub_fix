import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BROWSER_NEW_TAB_URL,
  applyNativeBrowserEvent,
  closeBrowserTab,
  closeOtherBrowserTabs,
  closeTabsToRight,
  createInitialBrowserTabsState,
  deserializeBrowserTabsState,
  duplicateBrowserTab,
  isGitHubRepoLikeUrl,
  isLocalOriginUrl,
  navigateBrowserTab,
  normalizeBrowserInput,
  openOrFocusBrowserTab,
  serializeBrowserTabsState,
  shouldKeepIframeTabWarm,
  stepBrowserTabHistory,
  stripTrackingParams,
  toggleMuteBrowserTab,
  togglePinBrowserTab,
} from "./browser-tabs.js";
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
