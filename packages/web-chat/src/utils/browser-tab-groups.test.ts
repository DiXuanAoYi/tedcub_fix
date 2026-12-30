import test from "node:test";
import assert from "node:assert/strict";
import {
  assignTabsToGroup,
  closeBrowserTabGroup,
  createBrowserTabGroup,
  createInitialBrowserTabsState,
  deserializeBrowserTabsState,
  openOrFocusBrowserTab,
  serializeBrowserTabsState,
  toggleBrowserTabGroupCollapsed,
  ungroupBrowserTabGroup,
  updateBrowserTabGroup,
} from "./browser-tabs";

test("tab groups: create, toggle collapse, rename/recolor, assign, serialize & deserialize", () => {
  let state = createInitialBrowserTabsState("https://github.com/DiXuanAoYi/tedcub_fix");
  const r2 = openOrFocusBrowserTab(state, "https://developer.mozilla.org", { forceNew: true });
  state = r2.state;
  const r3 = openOrFocusBrowserTab(state, "https://apple.com", { forceNew: true });
  state = r3.state;

  const [t1, t2, t3] = state.tabs;
  const created = createBrowserTabGroup(state, [t1.id, t2.id], "工作流", "blue");
  state = created.state;
  assert.equal(state.groups?.length, 1);
  assert.equal(state.tabs[0].groupId, created.groupId);
  assert.equal(state.tabs[1].groupId, created.groupId);
  assert.equal(state.tabs[2].groupId ?? null, null);

  // Toggle collapse
  state = toggleBrowserTabGroupCollapsed(state, created.groupId);
  assert.equal(state.groups?.[0].collapsed, true);

  // Update title & color
  state = updateBrowserTabGroup(state, created.groupId, { title: "核心研发", color: "emerald" });
  assert.equal(state.groups?.[0].title, "核心研发");
  assert.equal(state.groups?.[0].color, "emerald");

  // Serialize & deserialize preserves groups and groupId
  const raw = serializeBrowserTabsState(state);
  const restored = deserializeBrowserTabsState(raw);
  assert.equal(restored.groups?.length, 1);
  assert.equal(restored.groups?.[0].title, "核心研发");
  assert.equal(restored.groups?.[0].color, "emerald");
  assert.equal(restored.groups?.[0].collapsed, true);
  assert.equal(restored.tabs[0].groupId, created.groupId);

  // Drag third tab into group
  state = assignTabsToGroup(state, [t3.id], created.groupId);
  assert.equal(state.tabs[2].groupId, created.groupId);

  // Drag all tabs out prunes the empty group automatically
  state = assignTabsToGroup(state, [t1.id, t2.id, t3.id], null);
  assert.equal(state.groups?.length, 0);
});

test("tab groups: closeBrowserTabGroup closes group tabs and cleans up group", () => {
  let state = createInitialBrowserTabsState("https://example.com");
  const r2 = openOrFocusBrowserTab(state, "https://a.com", { forceNew: true });
  state = r2.state;
  const r3 = openOrFocusBrowserTab(state, "https://b.com", { forceNew: true });
  state = r3.state;

  const created = createBrowserTabGroup(state, [r2.tabId, r3.tabId], "调研", "violet");
  state = created.state;

  const closed = closeBrowserTabGroup(state, created.groupId);
  assert.equal(closed.closedCount, 2);
  assert.equal(closed.state.tabs.length, 1);
  assert.equal(closed.state.groups?.length, 0);

  // Ungroup on non-existent group is a safe no-op
  const same = ungroupBrowserTabGroup(closed.state, "non-existent");
  assert.equal(same.tabs.length, 1);
});
