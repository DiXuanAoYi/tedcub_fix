import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearOfflineQueue,
  enqueueOfflineMessage,
  isTransientNetworkError,
  loadOfflineQueue,
  markOfflineMessageAttempt,
  removeOfflineMessage,
  sanitizeOfflineQueueItem,
} from "./offline-send-queue";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test("offline-send-queue enqueues, updates attempts, removes and clears messages", () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadOfflineQueue(storage), []);

  assert.equal(enqueueOfflineMessage({ roomId: "r1", text: "   " }, storage), null);

  const first = enqueueOfflineMessage(
    { roomId: "r1", roomName: "主会话", text: "离线草稿 A", lastError: "offline" },
    storage,
  );
  const second = enqueueOfflineMessage(
    { roomId: null, text: "草稿箱 B" },
    storage,
  );
  assert.ok(first && second);

  const loaded = loadOfflineQueue(storage);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].roomName, "主会话");
  assert.equal(loaded[1].roomId, null);

  markOfflineMessageAttempt(first.id, "network_error", storage);
  const afterAttempt = loadOfflineQueue(storage);
  assert.equal(afterAttempt[0].attempts, 1);
  assert.equal(afterAttempt[0].lastError, "network_error");

  removeOfflineMessage(first.id, storage);
  assert.equal(loadOfflineQueue(storage).length, 1);
  assert.equal(loadOfflineQueue(storage)[0].id, second.id);

  clearOfflineQueue(storage);
  assert.deepEqual(loadOfflineQueue(storage), []);
});

test("offline-send-queue caps size at 50 and strips invalid entries", () => {
  const storage = createMemoryStorage();
  for (let i = 0; i < 60; i++) {
    enqueueOfflineMessage({ roomId: "r1", text: `msg-${i}` }, storage);
  }
  const items = loadOfflineQueue(storage);
  assert.equal(items.length, 50);
  assert.equal(items[0].text, "msg-10");
  assert.equal(items[49].text, "msg-59");

  assert.equal(sanitizeOfflineQueueItem(null), null);
  assert.equal(sanitizeOfflineQueueItem({ id: "x", text: "  " }), null);
  assert.equal(sanitizeOfflineQueueItem({ id: "", text: "hi" }), null);
  const valid = sanitizeOfflineQueueItem({ id: "ok_1", roomId: " r2 ", text: "hi", attempts: 2.9 });
  assert.deepEqual(valid && { id: valid.id, roomId: valid.roomId, attempts: valid.attempts }, {
    id: "ok_1",
    roomId: "r2",
    attempts: 2,
  });
});

test("offline-send-queue strips large attachment textExcerpt on storage quota error", () => {
  const map = new Map<string, string>();
  let failedOnce = false;
  const tightStorage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => map.delete(k),
    setItem: (k, v) => {
      if (!failedOnce && v.includes("HUGE_EXCERPT")) {
        failedOnce = true;
        throw new Error("QuotaExceededError");
      }
      map.set(k, v);
    },
  };

  const added = enqueueOfflineMessage(
    {
      roomId: "r1",
      text: "see file",
      attachments: [
        {
          id: "att_1",
          name: "big.txt",
          path: "/tmp/big.txt",
          size: 99999,
          mime: "text/plain",
          textExcerpt: "HUGE_EXCERPT",
        } as never,
      ],
    },
    tightStorage,
  );
  assert.ok(added);
  const saved = loadOfflineQueue(tightStorage);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].attachments?.[0]?.textExcerpt, undefined);
});

test("isTransientNetworkError classifies network/502-504 vs application errors", () => {
  assert.equal(isTransientNetworkError(new Error("TypeError: Failed to fetch")), true);
  assert.equal(isTransientNetworkError(new Error("HTTP 503 Service Unavailable")), true);
  assert.equal(isTransientNetworkError("ECONNREFUSED 127.0.0.1:3789"), true);
  assert.equal(isTransientNetworkError(new Error("Invalid API key")), false);
  assert.equal(isTransientNetworkError("HTTP 400 Bad Request"), false);
});
