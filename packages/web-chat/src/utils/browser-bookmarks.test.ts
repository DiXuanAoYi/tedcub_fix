import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BOOKMARK_FOLDER,
  createBookmarkFolder,
  deleteBookmarkFolder,
  listBookmarkFolders,
  reorderBrowserBookmarks,
  upsertBrowserBookmark,
} from "./browser-bookmarks";

test("createBookmarkFolder & deleteBookmarkFolder preserve default folder only and reassign bookmarks", () => {
  const base = listBookmarkFolders([]);
  assert.deepEqual(base, [DEFAULT_BOOKMARK_FOLDER]);

  const created = createBookmarkFolder(base, "AI 工具");
  assert.equal(created.ok, true);
  assert.equal(created.created, "AI 工具");
  assert.deepEqual(created.folders, [DEFAULT_BOOKMARK_FOLDER, "AI 工具"]);

  // Duplicate case-insensitive folder reuses existing
  const dup = createBookmarkFolder(created.folders, "  ai 工具 ");
  assert.equal(dup.ok, true);
  assert.equal(dup.folders.length, 2);

  const up = upsertBrowserBookmark([], {
    url: "https://example.com/?utm_source=x",
    title: "Example",
    folder: "AI 工具",
  });
  assert.equal(up.created, true);
  assert.equal(up.record?.folder, "AI 工具");
  assert.equal(up.record?.url, "https://example.com/");

  const deleted = deleteBookmarkFolder(up.list, created.folders, "AI 工具");
  assert.deepEqual(deleted.folders, [DEFAULT_BOOKMARK_FOLDER]);
  assert.equal(deleted.list[0].folder, DEFAULT_BOOKMARK_FOLDER);

  // Only DEFAULT_BOOKMARK_FOLDER is protected from deletion
  const protectedDel = deleteBookmarkFolder(deleted.list, deleted.folders, DEFAULT_BOOKMARK_FOLDER);
  assert.equal(protectedDel.folders.length, 1);

  // Legacy "收藏栏" folder can be deleted cleanly if present
  const withLegacy = createBookmarkFolder(base, "收藏栏").folders;
  const legacyDeleted = deleteBookmarkFolder([], withLegacy, "收藏栏");
  assert.deepEqual(legacyDeleted.folders, [DEFAULT_BOOKMARK_FOLDER]);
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
    folder: "工作文档",
  });
  assert.equal(edited.created, false);
  assert.equal(edited.record?.title, "A Docs");
  assert.equal(edited.record?.folder, "工作文档");
  assert.ok(listBookmarkFolders(edited.list).includes("工作文档"));
});
