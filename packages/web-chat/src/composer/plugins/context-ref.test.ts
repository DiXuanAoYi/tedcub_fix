import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTEXT_REF_ITEMS, filterContextRefItems, personaMentionPlugin } from "./persona-mention-plugin";

test("filterContextRefItems: empty query exposes all 5 context references", () => {
  const items = filterContextRefItems("");
  assert.equal(items.length, 5);
  assert.deepEqual(
    items.map((i) => i.id),
    ["ctx:terminal", "ctx:gitdiff", "ctx:workspace", "ctx:history", "ctx:url"],
  );
  // Every entry must force single insert (no multi-select toggle) and carry a badge.
  for (const item of items) {
    assert.equal(item.disableMultiSelect, true);
    assert.equal(item.badge, "上下文引用");
    assert.ok(item.insertText.startsWith("@"));
  }
});

test("filterContextRefItems: keyword matching covers terminal / git / workspace / history / url", () => {
  assert.deepEqual(
    filterContextRefItems("终端").map((i) => i.id),
    ["ctx:terminal"],
  );
  assert.deepEqual(
    filterContextRefItems("terminal").map((i) => i.id),
    ["ctx:terminal"],
  );
  assert.deepEqual(
    filterContextRefItems("git diff").map((i) => i.id),
    ["ctx:gitdiff"],
  );
  assert.deepEqual(
    filterContextRefItems("diff").map((i) => i.id),
    ["ctx:gitdiff"],
  );
  assert.deepEqual(
    filterContextRefItems("工作区").map((i) => i.id),
    ["ctx:workspace"],
  );
  assert.deepEqual(
    filterContextRefItems("workspace").map((i) => i.id),
    ["ctx:workspace"],
  );
  assert.deepEqual(
    filterContextRefItems("历史").map((i) => i.id),
    ["ctx:history"],
  );
  assert.deepEqual(
    filterContextRefItems("url").map((i) => i.id),
    ["ctx:url"],
  );
  assert.deepEqual(
    filterContextRefItems("https://example.com/a").map((i) => i.id),
    ["ctx:url"],
  );
  assert.equal(filterContextRefItems("zzz-not-a-keyword").length, 0);
  assert.equal(CONTEXT_REF_ITEMS.length, 5);
});

test("personaMentionPlugin: bare @ lists context refs up front; typed @终端 returns the ctx item", () => {
  const ctx = {
    isGroup: false,
    currentRoomId: "room-self",
    groupMembers: [],
    rooms: [],
    runningRoomIds: [],
    workspaceFiles: ["src/app.ts"],
  };
  const bare = personaMentionPlugin.getSuggestions("", ctx);
  assert.deepEqual(
    bare.slice(0, 5).map((s) => s.id),
    ["ctx:terminal", "ctx:gitdiff", "ctx:workspace", "ctx:history", "ctx:url"],
  );

  const typed = personaMentionPlugin.getSuggestions("终端", ctx);
  assert.equal(typed[0].id, "ctx:terminal");

  const gitTyped = personaMentionPlugin.getSuggestions("git", ctx);
  assert.equal(gitTyped[0].id, "ctx:gitdiff");
});
