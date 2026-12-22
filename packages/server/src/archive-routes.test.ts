import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerArchiveRoutes } from "./routes/archive-routes.js";

function makeDeps() {
  const calls: string[] = [];
  const rooms = [
    { id: "g1", kind: "group", archived: false },
    { id: "d1", kind: "direct", archived: false },
    { id: "d2", kind: "direct", archived: true },
  ];
  let trash = [{ id: "t1" }, { id: "t2" }];
  const kernel = {
    getArchiveStats: () => ({ total: 3 }),
    listRecoverableTrashPaged: (opts: any) => {
      calls.push(`trash:${JSON.stringify(opts)}`);
      return { deletedRooms: trash.map((t) => ({ ...t })) };
    },
    restoreRoom: (id: string) => {
      calls.push(`restore:${id}`);
      return id === "missing" ? { room: undefined } : { room: { id } };
    },
    purgeRoom: (id: string) => {
      calls.push(`purge:${id}`);
      trash = trash.filter((t) => t.id !== id);
      return { purged: id !== "missing" };
    },
    listRooms: () => rooms,
    clearRoomChat: (id: string) => {
      calls.push(`clear:${id}`);
      return id === "d1" ? { cleared: true, room: { id } } : { cleared: true };
    },
    listPersonas: () => [{ id: "p1" }],
    exportChatArchive: () => ({ rooms: 3 }),
  };
  const deps = {
    kernel: kernel as any,
    emitRoomUpdated: (room: any) => calls.push(`updated:${room.id}`),
    emitRoomDeleted: (id: string) => calls.push(`deleted:${id}`),
    terminateRoomBackgroundWork: (id: string, reason: string, opts?: any) =>
      calls.push(`term:${id}:${reason}:${JSON.stringify(opts ?? null)}`),
  };
  return { deps: deps as any, calls };
}

test("registerArchiveRoutes registers the full archive surface", () => {
  const app = new Hono();
  registerArchiveRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/archive/stats",
    "GET /api/archive/deleted",
    "POST /api/archive/rooms/:id/restore",
    "DELETE /api/archive/rooms/:id",
    "POST /api/archive/trash/purge-batch",
    "POST /api/archive/clear-all-chats",
    "GET /api/archive/export",
    "POST /api/archive/import",
    "GET /api/rooms/:id/export",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("GET /api/archive/deleted parses pagination params", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerArchiveRoutes(app, deps);

  const stats = await app.request("/api/archive/stats");
  assert.deepEqual(await stats.json(), { stats: { total: 3 } });

  const bad = await app.request("/api/archive/deleted?beforeTs=abc&limit=xyz");
  assert.deepEqual(await bad.json(), { deletedRooms: [{ id: "t1" }, { id: "t2" }] });
  assert.equal(calls[0], 'trash:{"limit":50}');

  await app.request("/api/archive/deleted?beforeTs=1234&limit=10");
  assert.equal(calls[1], 'trash:{"beforeTs":1234,"limit":10}');
});

test("POST restore returns 404 for unknown room and emits update on success", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerArchiveRoutes(app, deps);

  const miss = await app.request("/api/archive/rooms/missing/restore", { method: "POST" });
  assert.equal(miss.status, 404);
  assert.equal(calls.length, 1); // only restore call

  calls.length = 0;
  const ok = await app.request("/api/archive/rooms/r1/restore", { method: "POST" });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as any;
  assert.equal(body.room.id, "r1");
  assert.deepEqual(body.stats, { total: 3 });
  assert.deepEqual(body.deletedRooms, [{ id: "t1" }, { id: "t2" }]);
  assert.deepEqual(calls, ["restore:r1", "updated:r1", 'trash:{"limit":50}']);
});

test("DELETE archive room terminates background work before purging", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerArchiveRoutes(app, deps);

  const miss = await app.request("/api/archive/rooms/missing", { method: "DELETE" });
  assert.equal(miss.status, 404);
  assert.deepEqual(calls, [
    'term:missing:room_purged:{"force":true,"clearSessionGrants":true}',
    "purge:missing",
  ]);

  calls.length = 0;
  const ok = await app.request("/api/archive/rooms/r9", { method: "DELETE" });
  assert.equal(ok.status, 200);
  const body = (await ok.json()) as any;
  assert.equal(body.purged, true);
  assert.equal(body.stats.total, 3);
});

test("POST purge-batch supports explicit ids and purgeAll drain", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerArchiveRoutes(app, deps);

  const ids = await app.request("/api/archive/trash/purge-batch", {
    method: "POST",
    body: JSON.stringify({ roomIds: [" a ", "", 7, "b"] }),
  });
  assert.equal(ids.status, 200);
  assert.equal(((await ids.json()) as any).purgedCount, 2);
  assert.deepEqual(
    calls.filter((c) => c.startsWith("purge:")),
    ["purge: a ", "purge:b"], // 原逻辑只校验 trim() 非空，不 trim 传入值
  );

  calls.length = 0;
  const all = await app.request("/api/archive/trash/purge-batch", {
    method: "POST",
    body: JSON.stringify({ purgeAll: true }),
  });
  assert.equal(((await all.json()) as any).purgedCount, 2);
  assert.ok(calls.some((c) => c.startsWith("term:t1:room_purged:")));
  assert.ok(calls.some((c) => c.startsWith("term:t2:room_purged:")));
  assert.ok(calls.includes("purge:t2"));
});

test("POST clear-all-chats clears groups then directs and emits updates/deletes", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerArchiveRoutes(app, deps);

  const res = await app.request("/api/archive/clear-all-chats", { method: "POST" });
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.clearedCount, 2);
  assert.deepEqual(body.personas, [{ id: "p1" }]);
  assert.deepEqual(
    calls.filter((c) => c.startsWith("clear:") || c.startsWith("updated:") || c.startsWith("deleted:")),
    ["clear:g1", "deleted:g1", "clear:d1", "updated:d1"],
  );
});

test("GET /api/archive/export sets attachment header", async () => {
  const app = new Hono();
  registerArchiveRoutes(app, makeDeps().deps);
  const res = await app.request("/api/archive/export");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Disposition") || "", /^attachment; filename="chat-archive-\d{4}-\d{2}-\d{2}\.json"$/);
  assert.deepEqual(await res.json(), { rooms: 3 });
});
