import assert from "node:assert/strict";
import test from "node:test";
import {
  DISMISSED_PROMPTS_STORAGE_KEY,
  LAYOUT_LIMITS,
  LAYOUT_STORAGE_KEY,
  PANE_ANIMATION_MS,
  RIGHT_PANE_HIBERNATE_MS,
  loadDismissedPromptIds,
  loadPersistedLayout,
  readStorage,
  saveDismissedPromptIds,
  writeStorage,
} from "./app-shell-storage";

function withMockWindow<T>(store: Record<string, string>, fn: () => T): T {
  const g = globalThis as unknown as { window?: unknown };
  const prev = g.window;
  g.window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    },
  };
  try {
    return fn();
  } finally {
    if (prev === undefined) delete g.window;
    else g.window = prev;
  }
}

test("layout storage constants stay in sync with the UI contract", () => {
  assert.equal(LAYOUT_STORAGE_KEY, "tedcub_layout_v2");
  assert.equal(DISMISSED_PROMPTS_STORAGE_KEY, "tedcub_dismissed_prompts_v1");
  assert.equal(PANE_ANIMATION_MS, 260);
  assert.equal(RIGHT_PANE_HIBERNATE_MS, 60000);
  assert.equal(LAYOUT_LIMITS.LEFT_DEFAULT, 320);
  assert.equal(LAYOUT_LIMITS.RIGHT_MAX, 960);
});

test("loadPersistedLayout: defaults without storage, clamps + rounds persisted widths", () => {
  // no window at all → defaults (ReferenceError swallowed)
  assert.deepEqual(loadPersistedLayout(), {
    leftCollapsed: false,
    leftWidth: LAYOUT_LIMITS.LEFT_DEFAULT,
    rightWidth: LAYOUT_LIMITS.RIGHT_DEFAULT,
  });
  // empty store → defaults
  withMockWindow({}, () => {
    assert.deepEqual(loadPersistedLayout(), { leftCollapsed: false, leftWidth: 320, rightWidth: 320 });
  });
  // out-of-range + fractional values → clamped + rounded
  withMockWindow({ [LAYOUT_STORAGE_KEY]: JSON.stringify({ leftCollapsed: 1, leftWidth: 9999.4, rightWidth: 10.6 }) }, () => {
    assert.deepEqual(loadPersistedLayout(), {
      leftCollapsed: true,
      leftWidth: LAYOUT_LIMITS.LEFT_MAX,
      rightWidth: LAYOUT_LIMITS.RIGHT_MIN,
    });
  });
  // non-numeric fields fall back individually
  withMockWindow({ [LAYOUT_STORAGE_KEY]: JSON.stringify({ leftWidth: "wide", rightWidth: 400.2 }) }, () => {
    assert.deepEqual(loadPersistedLayout(), { leftCollapsed: false, leftWidth: 320, rightWidth: 400 });
  });
  // corrupt JSON → defaults
  withMockWindow({ [LAYOUT_STORAGE_KEY]: "{not json" }, () => {
    assert.deepEqual(loadPersistedLayout(), { leftCollapsed: false, leftWidth: 320, rightWidth: 320 });
  });
});

test("dismissed prompts: round-trip through localStorage, drops blanks/dupes, keeps last 60", () => {
  const store: Record<string, string> = {};
  withMockWindow(store, () => {
    assert.deepEqual(loadDismissedPromptIds(), {});
    saveDismissedPromptIds({ a: true, b: false, c: true });
    assert.deepEqual(JSON.parse(store[DISMISSED_PROMPTS_STORAGE_KEY]), ["a", "c"]);
    assert.deepEqual(loadDismissedPromptIds(), { a: true, c: true });
    // saving an empty map removes the key
    saveDismissedPromptIds({ b: false });
    assert.equal(DISMISSED_PROMPTS_STORAGE_KEY in store, false);
    // non-array / garbage payloads load as empty
    store[DISMISSED_PROMPTS_STORAGE_KEY] = '{"a":true}';
    assert.deepEqual(loadDismissedPromptIds(), {});
    store[DISMISSED_PROMPTS_STORAGE_KEY] = '["x","", "y", 5, "x"]';
    assert.deepEqual(loadDismissedPromptIds(), { x: true, y: true });
    // cap: only the last 60 keys survive
    const big: Record<string, boolean> = {};
    for (let i = 0; i < 70; i++) big[`p${i}`] = true;
    saveDismissedPromptIds(big);
    const kept = JSON.parse(store[DISMISSED_PROMPTS_STORAGE_KEY]) as string[];
    assert.equal(kept.length, 60);
    assert.equal(kept[0], "p10");
    assert.equal(kept[59], "p69");
  });
});

test("readStorage / writeStorage: missing keys, empty value removes key, storage errors swallowed", () => {
  const store: Record<string, string> = {};
  withMockWindow(store, () => {
    assert.equal(readStorage("nope"), "");
    writeStorage("k", "v");
    assert.equal(readStorage("k"), "v");
    writeStorage("k", "");
    assert.equal("k" in store, false);
  });
  // localStorage throwing (privacy mode) must not bubble up
  const g = globalThis as unknown as { window?: unknown };
  const prev = g.window;
  g.window = {
    localStorage: {
      getItem: () => { throw new Error("denied"); },
      setItem: () => { throw new Error("denied"); },
      removeItem: () => { throw new Error("denied"); },
    },
  };
  try {
    assert.equal(readStorage("k"), "");
    assert.doesNotThrow(() => writeStorage("k", "v"));
    assert.doesNotThrow(() => writeStorage("k", ""));
    assert.deepEqual(loadPersistedLayout(), { leftCollapsed: false, leftWidth: 320, rightWidth: 320 });
    assert.deepEqual(loadDismissedPromptIds(), {});
    assert.doesNotThrow(() => saveDismissedPromptIds({ a: true }));
    assert.doesNotThrow(() => saveDismissedPromptIds({}));
  } finally {
    if (prev === undefined) delete g.window;
    else g.window = prev;
  }
});
