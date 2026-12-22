import assert from "node:assert/strict";
import test from "node:test";
import {
  NEXT_STEP_ENABLED_KEY,
  NEXT_STEP_MODE_KEY,
  NEXT_STEP_MODEL_KEY,
  NEXT_STEP_PREF_EVENT,
  getNextStepMode,
  getNextStepModelOverride,
  isNextStepEnabled,
  setNextStepEnabled,
  setNextStepMode,
  setNextStepModelOverride,
  subscribeNextStepPrefs,
} from "./next-step-prefs";

function installFakeWindow() {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fakeWindow = {
    localStorage: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
    addEventListener: (type: string, cb: (event: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener: (type: string, cb: (event: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (event: { type: string }) => {
      for (const cb of listeners.get(event.type) || []) cb(event);
      return true;
    },
  };
  (globalThis as { window?: unknown }).window = fakeWindow;
  return { store, listeners };
}

test("next-step prefs default to enabled + template mode, and honour the legacy key", () => {
  const { store } = installFakeWindow();
  try {
    assert.equal(isNextStepEnabled(), true);
    assert.equal(getNextStepMode(), "template");

    // 旧版本点过「不再提示」写入的 0 仍视为关闭
    store.set(NEXT_STEP_ENABLED_KEY, "0");
    assert.equal(isNextStepEnabled(), false);

    store.set(NEXT_STEP_MODE_KEY, "auto");
    assert.equal(getNextStepMode(), "auto");

    store.set(NEXT_STEP_MODE_KEY, "template");
    assert.equal(getNextStepMode(), "template");

    store.set(NEXT_STEP_MODE_KEY, "garbage");
    assert.equal(getNextStepMode(), "template");
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("setNextStepEnabled / setNextStepMode persist and notify subscribers", () => {
  const { store } = installFakeWindow();
  try {
    let calls = 0;
    const unsubscribe = subscribeNextStepPrefs(() => {
      calls++;
    });

    setNextStepEnabled(false);
    assert.equal(store.get(NEXT_STEP_ENABLED_KEY), "0");
    assert.equal(isNextStepEnabled(), false);
    assert.equal(calls, 1);

    setNextStepEnabled(true);
    assert.equal(store.get(NEXT_STEP_ENABLED_KEY), "1");
    assert.equal(isNextStepEnabled(), true);
    assert.equal(calls, 2);

    setNextStepMode("template");
    assert.equal(store.get(NEXT_STEP_MODE_KEY), "template");
    assert.equal(calls, 3);

    setNextStepMode("auto");
    assert.equal(store.get(NEXT_STEP_MODE_KEY), "auto");
    assert.equal(calls, 4);

    unsubscribe();
    setNextStepEnabled(false);
    assert.equal(calls, 4, "unsubscribed listener must not be called");
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("setNextStepModelOverride persists, clears, and notifies subscribers", () => {
  const { store } = installFakeWindow();
  try {
    assert.equal(getNextStepModelOverride(), null);
    let calls = 0;
    const unsubscribe = subscribeNextStepPrefs(() => {
      calls++;
    });

    setNextStepModelOverride({ mode: "openai-compatible", model: "deepseek-chat" });
    assert.ok(store.get(NEXT_STEP_MODEL_KEY));
    assert.deepEqual(getNextStepModelOverride(), {
      mode: "openai-compatible",
      model: "deepseek-chat",
    });
    assert.equal(calls, 1);

    setNextStepModelOverride(null);
    assert.equal(store.has(NEXT_STEP_MODEL_KEY), false);
    assert.equal(getNextStepModelOverride(), null);
    assert.equal(calls, 2);

    store.set(NEXT_STEP_MODEL_KEY, "{bad json");
    assert.equal(getNextStepModelOverride(), null);

    unsubscribe();
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("next-step prefs stay safe without a window (SSR / node)", () => {
  delete (globalThis as { window?: unknown }).window;
  assert.equal(isNextStepEnabled(), true);
  assert.equal(getNextStepMode(), "template");
  assert.doesNotThrow(() => setNextStepEnabled(false));
  const off = subscribeNextStepPrefs(() => {});
  assert.doesNotThrow(() => off());
  assert.equal(NEXT_STEP_PREF_EVENT, "tedcub:next-step-prefs-changed");
});
