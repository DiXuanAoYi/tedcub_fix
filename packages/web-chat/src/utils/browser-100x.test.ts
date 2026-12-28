import test from "node:test";
import assert from "node:assert/strict";
import {
  assignTabsToGroup,
  batchCloseBrowserTabs,
  batchSleepBrowserTabs,
  createBrowserSpaceSnapshot,
  createBrowserTabGroup,
  createInitialBrowserTabsState,
  openOrFocusBrowserTab,
  restoreBrowserSpaceToState,
  setTabAudioPlaying,
  ungroupBrowserTabGroup,
  updateBrowserTabGroup,
} from "./browser-tabs";
import {
  bookmarksToHtml,
  importBrowserBookmarks,
  parseBookmarksHtml,
  type BrowserBookmarkRecord,
} from "./browser-bookmarks";
import { DEFAULT_BROWSER_SETTINGS, getBrowserSitePolicy, normalizeBrowserSettings } from "./browser-settings";
import { ALL_BROWSER_OVERLAY_IDS, computeNativeViewportVisibility, type BrowserOverlayFlags } from "./browser-overlay-state";

test("Tab Groups, Spaces, Batch Ops, and Audio Playing state transitions", () => {
  let state = createInitialBrowserTabsState("https://a.example.com");
  const r2 = openOrFocusBrowserTab(state, "https://b.example.com", { forceNew: true });
  state = r2.state;
  const r3 = openOrFocusBrowserTab(state, "https://c.example.com", { forceNew: true });
  state = r3.state;

  const [t1, t2, t3] = state.tabs;
  // Audio playing badge
  state = setTabAudioPlaying(state, t1.id, true);
  assert.equal(state.tabs.find((t) => t.id === t1.id)?.isPlayingAudio, true);

  // Colored Tab Groups
  const grouped = createBrowserTabGroup(state, [t1.id, t2.id], "Research", "emerald");
  state = grouped.state;
  assert.equal(state.groups?.length, 1);
  assert.equal(state.tabs.filter((t) => t.groupId === grouped.groupId).length, 2);

  state = updateBrowserTabGroup(state, grouped.groupId, { collapsed: true, title: "Deep Research" });
  assert.equal(state.groups?.[0].collapsed, true);
  assert.equal(state.groups?.[0].title, "Deep Research");

  state = assignTabsToGroup(state, [t3.id], grouped.groupId);
  assert.equal(state.tabs.filter((t) => t.groupId === grouped.groupId).length, 3);

  // Spaces snapshot & restore
  const space = createBrowserSpaceSnapshot("Work Sprint", state);
  assert.equal(space.tabs.length, 3);
  const restored = restoreBrowserSpaceToState(space);
  assert.equal(restored.tabs.length, 3);
  assert.equal(restored.groups?.length, 1);

  // Batch sleep & batch close
  state = batchSleepBrowserTabs(state, [t1.id, t2.id]);
  assert.equal(state.tabs.find((t) => t.id === t1.id)?.sleepLevel, "light");

  const closed = batchCloseBrowserTabs(state, [t1.id, t2.id]);
  assert.equal(closed.closedCount, 2);
  assert.equal(closed.state.tabs.length, 1);

  state = ungroupBrowserTabGroup(state, grouped.groupId);
  assert.equal(state.groups?.length, 0);
});

test("Netscape / Chrome / Edge HTML Bookmarks export and import round-trip preserves folders and deduplicates", () => {
  const sample: BrowserBookmarkRecord[] = [
    {
      id: "b1",
      url: "https://developer.mozilla.org/en-US/",
      title: "MDN Web Docs",
      folder: "Docs",
      tags: [],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    },
    {
      id: "b2",
      url: "https://github.com/",
      title: "GitHub",
      folder: "Dev",
      tags: [],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    },
  ];
  const html = bookmarksToHtml(sample);
  assert.ok(html.includes("<H3>Docs</H3>"));
  assert.ok(html.includes("<H3>Dev</H3>"));

  const parsed = parseBookmarksHtml(html);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].folder, "Docs");
  assert.equal(parsed[1].folder, "Dev");

  const imported = importBrowserBookmarks([sample[0]], parsed);
  assert.equal(imported.added, 1);
  assert.equal(imported.skipped, 1);
  assert.equal(imported.list.length, 2);
});

test("Per-domain Site Policies normalize cleanly and Overlay SSOT hides native WebView for new overlays", () => {
  const norm = normalizeBrowserSettings({
    ...DEFAULT_BROWSER_SETTINGS,
    sitePolicies: {
      "HTTPS://Meet.Example.com/room/1": { camera: "allow", microphone: "deny", notifications: "invalid" },
    },
  });
  const pol = getBrowserSitePolicy(norm, "https://meet.example.com/other");
  assert.equal(pol.camera, "allow");
  assert.equal(pol.microphone, "deny");
  assert.equal(pol.notifications, undefined);

  const zeroOverlays = Object.fromEntries(ALL_BROWSER_OVERLAY_IDS.map((k) => [k, false])) as BrowserOverlayFlags;
  const openPalette = computeNativeViewportVisibility({
    isNativeEngine: true,
    occluded: false,
    paneAnimating: false,
    modalOpen: false,
    docHidden: false,
    anyVisibleTabNonBlank: true,
    overlays: { ...zeroOverlays, commandPalette: true },
  });
  assert.equal(openPalette.shouldShow, false);
  assert.equal(openPalette.blockingReason, "overlay");

  const openStudio = computeNativeViewportVisibility({
    isNativeEngine: true,
    occluded: false,
    paneAnimating: false,
    modalOpen: false,
    docHidden: false,
    anyVisibleTabNonBlank: true,
    overlays: { ...zeroOverlays, powerStudio: true },
  });
  assert.equal(openStudio.shouldShow, false);
  assert.equal(openStudio.blockingReason, "overlay");
});
