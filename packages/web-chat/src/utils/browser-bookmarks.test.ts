import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BOOKMARK_FOLDER,
  buildBookmarkFolderTree,
  createBookmarkFolder,
  deleteBookmarkFolder,
  listBookmarkFolders,
  moveBookmarkFolder,
  moveBookmarkItem,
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

  // Nested sub-folder inside "AI 工具"
  const sub = createBookmarkFolder(created.folders, "提示词", "AI 工具");
  assert.equal(sub.ok, true);
  assert.equal(sub.created, "AI 工具/提示词");
  assert.ok(sub.folders.includes("AI 工具/提示词"));

  // Duplicate case-insensitive folder reuses existing
  const dup = createBookmarkFolder(created.folders, "  ai 工具 ");
  assert.equal(dup.ok, true);
  assert.equal(dup.folders.length, 2);

  const up = upsertBrowserBookmark([], {
    url: "https://example.com/?utm_source=x",
    title: "Example",
    folder: "AI 工具/提示词",
  });
  assert.equal(up.created, true);
  assert.equal(up.record?.folder, "AI 工具/提示词");
  assert.equal(up.record?.url, "https://example.com/");

  const tree = buildBookmarkFolderTree(sub.folders, up.list);
  const aiNode = tree.find((n) => n.path === "AI 工具");
  assert.ok(aiNode);
  assert.equal(aiNode.totalCount, 1);
  assert.equal(aiNode.children[0].name, "提示词");
  assert.equal(aiNode.children[0].directItems.length, 1);

  // Deleting sub-folder moves its bookmarks up to parent "AI 工具"
  const deletedSub = deleteBookmarkFolder(up.list, sub.folders, "AI 工具/提示词");
  assert.equal(deletedSub.list[0].folder, "AI 工具");
  assert.ok(!deletedSub.folders.includes("AI 工具/提示词"));

  // Deleting root folder moves its bookmarks to DEFAULT_BOOKMARK_FOLDER
  const deletedRoot = deleteBookmarkFolder(deletedSub.list, deletedSub.folders, "AI 工具");
  assert.deepEqual(deletedRoot.folders, [DEFAULT_BOOKMARK_FOLDER]);
  assert.equal(deletedRoot.list[0].folder, DEFAULT_BOOKMARK_FOLDER);

  // Only DEFAULT_BOOKMARK_FOLDER is protected from deletion
  const protectedDel = deleteBookmarkFolder(
    deletedRoot.list,
    deletedRoot.folders,
    DEFAULT_BOOKMARK_FOLDER,
  );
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

test("moveBookmarkItem and moveBookmarkFolder reorder and reparent folders/bookmarks safely", () => {
  const b1 = upsertBrowserBookmark([], { url: "https://one.com", title: "One", folder: "A" });
  const b2 = upsertBrowserBookmark(b1.list, { url: "https://two.com", title: "Two", folder: "B" });
  const b3 = upsertBrowserBookmark(b2.list, { url: "https://three.com", title: "Three", folder: "B" });
  const folders = listBookmarkFolders(b3.list, [DEFAULT_BOOKMARK_FOLDER, "A", "B", "A/Sub"]);

  // Move bookmark from A directly after a bookmark in B
  const bmMoved = moveBookmarkItem(b3.list, b1.record!.id, {
    targetId: b2.record!.id,
    position: "after",
  });
  const movedRec = bmMoved.find((b) => b.id === b1.record!.id)!;
  assert.equal(movedRec.folder, "B");
  assert.equal(
    bmMoved.map((b) => b.id).indexOf(b1.record!.id),
    bmMoved.map((b) => b.id).indexOf(b2.record!.id) + 1,
  );

  // Move folder A (including A/Sub) inside folder B
  const fInside = moveBookmarkFolder(bmMoved, folders, "A", "B", "inside");
  assert.equal(fInside.movedPath, "B/A");
  assert.ok(fInside.folders.includes("B/A"));
  assert.ok(fInside.folders.includes("B/A/Sub"));

  // Prevent cycle: B cannot be moved inside its own child B/A
  const cycleBlocked = moveBookmarkFolder(fInside.list, fInside.folders, "B", "B/A", "inside");
  assert.equal(cycleBlocked.movedPath, null);

  // Reorder folder B before DEFAULT_BOOKMARK_FOLDER
  const reorderedRoot = moveBookmarkFolder(
    fInside.list,
    fInside.folders,
    "B",
    DEFAULT_BOOKMARK_FOLDER,
    "before",
  );
  assert.equal(reorderedRoot.folders[0], "B");
});
