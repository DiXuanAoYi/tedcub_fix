import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bookmarksToHtml,
  bookmarksToMarkdown,
  filterBrowserBookmarks,
  importBrowserBookmarks,
  parseBookmarksHtml,
  toggleBrowserBookmark,
  updateBrowserBookmarkMeta,
} from "./browser-bookmarks.js";
import {
  createEmptyTabStashState,
  estimateSavedMemoryLabel,
  filterStashedTabs,
  stashTabsIntoCategory,
  tabStashToMarkdown,
  takeTabSnapshot,
} from "./browser-tab-stash.js";
import { buildOmniboxSuggestions } from "./browser-omnibox.js";
import { detectSiteContextActions } from "./browser-site-actions.js";
import {
  createInitialBrowserTabsState,
  extractFaviconUrl,
  openOrFocusBrowserTab,
  reorderBrowserTab,
} from "./browser-tabs.js";

test("bookmarks: toggle, edit meta, filter, export & import HTML round-trip", () => {
  const first = toggleBrowserBookmark([], "https://example.com/a?utm_source=x", "Alpha", "Work", 100);
  assert.equal(first.added, true);
  assert.equal(first.list[0].url, "https://example.com/a");

  const updated = updateBrowserBookmarkMeta(first.list, first.list[0].id, {
    tags: "docs, ref",
    note: "important",
  });
  assert.deepEqual(updated[0].tags, ["docs", "ref"]);
  assert.equal(filterBrowserBookmarks(updated, { query: "important" }).length, 1);

  const md = bookmarksToMarkdown(updated);
  assert.match(md, /\[Alpha\]\(https:\/\/example\.com\/a\)/);

  const html = bookmarksToHtml(updated);
  const parsed = parseBookmarksHtml(html);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].url, "https://example.com/a");

  const imported = importBrowserBookmarks(updated, parsed);
  assert.equal(imported.added, 0);
  assert.equal(imported.skipped, 1);
});

test("tab stash: dedupes, estimates memory, filters, snapshots, exports MD", () => {
  let st = createEmptyTabStashState();
  const res = stashTabsIntoCategory(
    st,
    [
      { url: "https://a.example.com?utm_medium=email", title: "A" },
      { url: "https://a.example.com", title: "A dup" },
      { url: "https://b.example.com", title: "B" },
    ],
    "Docs",
    1000,
  );
  assert.equal(res.added, 2);
  assert.equal(res.skippedDuplicates, 1);
  assert.equal(estimateSavedMemoryLabel(10), "1.1 GB");
  assert.equal(filterStashedTabs(res.state.items, "b", "Docs").length, 1);
  assert.match(tabStashToMarkdown(res.state.items), /## Docs \(2\)/);

  const snap = takeTabSnapshot(res.state, [{ url: "https://c.example.com", title: "C" }], "Morning");
  assert.ok(snap.snapshot);
  assert.equal(snap.state.snapshots.length, 1);
});

test("omnibox: prioritizes open tabs, deduplicates URLs across bookmarks & history", () => {
  const s = createInitialBrowserTabsState("https://example.com/open");
  const suggestions = buildOmniboxSuggestions({
    query: "example",
    tabs: s.tabs,
    bookmarks: [
      {
        id: "b1",
        url: "https://example.com/open",
        title: "Open Dup",
        folder: "默认收藏",
        tags: [],
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "b2",
        url: "https://example.com/saved",
        title: "Saved",
        folder: "默认收藏",
        tags: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    history: [{ url: "https://example.com/hist", title: "Hist", visitedAt: 1, visitCount: 2 }],
  });
  assert.equal(suggestions[0].kind, "tab");
  assert.equal(suggestions[1].kind, "bookmark");
  assert.equal(suggestions[2].kind, "history");
  assert.equal(suggestions.length, 3);
});

test("site actions, reorderBrowserTab, and extractFaviconUrl", () => {
  assert.equal(detectSiteContextActions("https://github.com/org/repo/pull/42")[0].id, "gh_review_pr");
  assert.equal(detectSiteContextActions("https://github.com/org/repo/issues/7")[0].id, "gh_issue_plan");
  assert.equal(detectSiteContextActions("http://localhost:5173/app")[0].id, "local_health");
  assert.equal(extractFaviconUrl("https://example.com/foo"), "https://example.com/favicon.ico");
  assert.equal(extractFaviconUrl("http://localhost:5173"), null);

  let st = createInitialBrowserTabsState("https://a.example.com");
  st = openOrFocusBrowserTab(st, "https://b.example.com").state;
  const reordered = reorderBrowserTab(st, st.tabs[1].id, 0);
  assert.equal(reordered.tabs[0].url, "https://b.example.com");
});
