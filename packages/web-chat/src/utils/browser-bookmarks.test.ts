import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BOOKMARKS_BAR_FOLDER,
  DEFAULT_BOOKMARK_FOLDER,
  createBookmarkFolder,
  deleteBookmarkFolder,
  listBookmarkFolders,
  reorderBrowserBookmarks,
  upsertBrowserBookmark,
} from "./browser-bookmarks";

test("createBookmarkFolder & deleteBookmarkFolder preserve default folders and reassign bookmarks", () => {
  const base = [DEFAULT_BOOKMARK_FOLDER, BOOKMARKS_BAR_FOLDER];
  const created = createBookmarkFolder(base, "AI 工具");
  assert.equal(created.ok, true);
  assert.equal(created.created, "AI 工具");
  assert.deepEqual(created.folders, [DEFAULT_BOOKMARK_FOLDER, BOOKMARKS_BAR_FOLDER, "AI 工具"]);

  // Duplicate case-insensitive folder reuses existing
  const dup = createBookmarkFolder(created.folders, "  ai 工具 ");
  assert.equal(dup.ok, true);
  assert.equal(dup.folders.length, 3);

  const up = upsertBrowserBookmark([], {
    url: "https://example.com/?utm_source=x",
    title: "Example",
    folder: "AI 工具",
  });
  assert.equal(up.created, true);
  assert.equal(up.record?.folder, "AI 工具");
  assert.equal(up.record?.url, "https://example.com/");

  const deleted = deleteBookmarkFolder(up.list, created.folders, "AI 工具");
  assert.deepEqual(deleted.folders, [DEFAULT_BOOKMARK_FOLDER, BOOKMARKS_BAR_FOLDER]);
  assert.equal(deleted.list[0].folder, DEFAULT_BOOKMARK_FOLDER);

  // Default folders cannot be deleted
  const protectedDel = deleteBookmarkFolder(deleted.list, deleted.folders, DEFAULT_BOOKMARK_FOLDER);
  assert.equal(protectedDel.folders.length, 2);
});

test("upsertBrowserBookmark updates existing item cleanly and reorderBrowserBookmarks swaps positions", () => {
  const r1 = upsertBrowserBookmark([], { url: "https://a.com", title: "A" });
  const r2 = upsertBrowserBookmark(r1.list, { url: "https://b.com", title: "B" });
  assert.equal(r2.list.length, 2);
  const reordered = reorderBrowserBookmarks(r2.list, r1.record!.id, r2.record!.id);
  assert.deepEqual(
    reordered.map((x) => x.url),
    ["https://a.com", "https://b.com"],
  );

  const edited = upsertBrowserBookmark(reordered, {
    id: r1.record!.id,
    url: "https://a.com/docs",
    title: "A Docs",
    folder: BOOKMARKS_BAR_FOLDER,
  });
  assert.equal(edited.created, false);
  assert.equal(edited.record?.title, "A Docs");
  assert.equal(edited.record?.folder, BOOKMARKS_BAR_FOLDER);
  assert.ok(listBookmarkFolders(edited.list).includes(BOOKMARKS_BAR_FOLDER));
});
