import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerSquadsRoutes } from "./routes/squads-routes.js";

function makeDeps() {
  const calls: string[] = [];
  const kernel = {
    listRooms: () => [{ id: "g1" }],
  };
  const squadRunner = {
    getStateSnapshot: () => ({ records: [{ id: "r" }], liveFlows: {} }),
    subscribe: (cb: (ev: any) => void) => {
      calls.push("subscribe");
      return () => calls.push("unsubscribe");
    },
    executeDispatch: async (req: any) => {
      calls.push(`execute:${JSON.stringify(req)}`);
      if (req.sourceRoomId === "boom") throw new Error("dispatch failed");
      return { ok: true, recordKey: req.recordKey };
    },
    resumeFlow: async (req: any) => {
      calls.push(`resume:${JSON.stringify(req)}`);
      if (!req.recordKey) return null;
      return { ok: true, recordKey: req.recordKey };
    },
    stopFlowByRoom: async (roomId: string, source: string, opts: any) => {
      calls.push(`stop:${roomId}:${source}:${JSON.stringify(opts)}`);
      return { stopped: true };
    },
    abandonFlow: async (roomId: string, locale?: string) => {
      calls.push(`abandon:${roomId}:${locale ?? ""}`);
    },
    recordFollowUp: (groupRoomId: string, text: string) => {
      calls.push(`followUp:${groupRoomId}:${text}`);
      return { id: groupRoomId, text };
    },
  };
  return { deps: { kernel, squadRunner } as any, calls };
}

test("registerSquadsRoutes registers the full squads surface", () => {
  const app = new Hono();
  registerSquadsRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/squads/state",
    "GET /api/squads/events",
    "POST /api/squads/execute",
    "POST /api/squads/resume",
    "POST /api/squads/stop",
    "POST /api/squads/abandon",
    "POST /api/squads/follow-up",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("GET /api/squads/state returns the runner snapshot as-is", async () => {
  const app = new Hono();
  registerSquadsRoutes(app, makeDeps().deps);
  const res = await app.request("/api/squads/state");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { records: [{ id: "r" }], liveFlows: {} });
});

test("POST /api/squads/execute fills defaults and normalizes arrays/locale", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerSquadsRoutes(app, deps);

  const res = await app.request("/api/squads/execute", {
    method: "POST",
    body: JSON.stringify({
      sourceRoomId: "src1",
      plan: { steps: [] },
      selectedDelegates: "not-array",
      priorDirectExcerpts: ["a"],
      hadEarlierDirectHistory: 1,
      locale: "en-US",
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.recordKey.startsWith("squad_"), "recordKey should fall back to generated key");
  const req = JSON.parse(calls[0].slice("execute:".length));
  assert.equal(req.sourceRoomId, "src1");
  assert.equal(req.originalUserMessage, undefined);
  assert.equal(req.hadEarlierDirectHistory, true);
  assert.deepEqual(req.priorDirectExcerpts, ["a"]);
  assert.deepEqual(req.selectedDelegates, []);
  assert.equal(req.selectedRemovals, undefined);
  assert.equal(req.locale, "en");
});

test("POST /api/squads/execute maps runner errors to 400", async () => {
  const app = new Hono();
  registerSquadsRoutes(app, makeDeps().deps);
  const res = await app.request("/api/squads/execute", {
    method: "POST",
    body: JSON.stringify({ sourceRoomId: "boom" }),
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "dispatch failed" });
});

test("POST /api/squads/resume defaults mode to with_latest and 404s on missing flow", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerSquadsRoutes(app, deps);

  const missing = await app.request("/api/squads/resume", {
    method: "POST",
    body: JSON.stringify({ recordKey: "" }),
  });
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Paused squad flow not found" });

  const ok = await app.request("/api/squads/resume", {
    method: "POST",
    body: JSON.stringify({ recordKey: "rk1", mode: "skip_current" }),
  });
  assert.equal(ok.status, 200);
  const okReq = JSON.parse(calls[1].slice("resume:".length));
  assert.equal(okReq.mode, "skip_current");

  await app.request("/api/squads/resume", {
    method: "POST",
    body: JSON.stringify({ recordKey: "rk2", mode: "weird" }),
  });
  const third = JSON.parse(calls[2].slice("resume:".length));
  assert.equal(third.mode, "with_latest");
});

test("POST /api/squads/stop validates roomId, defaults source to group, returns rooms", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerSquadsRoutes(app, deps);

  const bad = await app.request("/api/squads/stop", {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(bad.status, 400);
  assert.equal(calls.length, 0);

  const res = await app.request("/api/squads/stop", {
    method: "POST",
    body: JSON.stringify({ roomId: "g1", source: "member", keepUserMessage: 1, wait: "yes" }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { stopped: true, rooms: [{ id: "g1" }] });
  const args = calls[0].split(":");
  assert.equal(args[1], "g1");
  assert.equal(args[2], "member");
  const opts = JSON.parse(args.slice(3).join(":"));
  assert.equal(opts.reason, undefined);
  assert.equal(opts.keepUserMessage, true);
  assert.equal(opts.wait, true);
  assert.equal(opts.followUpText, undefined);
});

test("POST /api/squads/abandon requires groupRoomId and returns rooms", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerSquadsRoutes(app, deps);

  const bad = await app.request("/api/squads/abandon", { method: "POST", body: "{}" });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: "groupRoomId is required" });

  const res = await app.request("/api/squads/abandon", {
    method: "POST",
    body: JSON.stringify({ groupRoomId: "g9" }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, rooms: [{ id: "g1" }] });
  assert.ok(calls[0].startsWith("abandon:g9:"));
});

test("POST /api/squads/follow-up requires groupRoomId and trimmed text", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerSquadsRoutes(app, deps);

  const bad = await app.request("/api/squads/follow-up", {
    method: "POST",
    body: JSON.stringify({ groupRoomId: "g1", text: "   " }),
  });
  assert.equal(bad.status, 400);

  const res = await app.request("/api/squads/follow-up", {
    method: "POST",
    body: JSON.stringify({ groupRoomId: "g1", text: "  上一步怎样了  " }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    room: { id: "g1", text: "上一步怎样了" },
    rooms: [{ id: "g1" }],
  });
  assert.equal(calls[0], "followUp:g1:上一步怎样了");
});
