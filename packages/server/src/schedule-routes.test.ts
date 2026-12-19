import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerScheduleRoutes } from "./routes/scheduled-routes.js";

function makeDeps(overrides: Partial<{ kernel: any; schedulerRunner: any }> = {}) {
  const calls: string[] = [];
  const kernel = {
    listScheduledTasks: (q: unknown) => {
      calls.push(`list:${JSON.stringify(q)}`);
      return [];
    },
    createScheduledTask: (input: any) => {
      calls.push(`create:${input.kind}:${input.mode}`);
      return { id: "t1", ...input };
    },
    updateScheduledTask: (id: string, patch: any) => {
      calls.push(`update:${id}:${patch.status ?? ""}`);
      return { id, ...patch };
    },
    clearCompletedScheduledTasks: (mode?: string) => {
      calls.push(`clear:${mode ?? "all"}`);
      return 3;
    },
    deleteScheduledTask: (id: string) => {
      calls.push(`delete:${id}`);
      return id !== "missing";
    },
  };
  const schedulerRunner = {
    runTaskNow: async (id: string) => {
      calls.push(`run:${id}`);
      if (id === "missing") throw new Error("Scheduled task not found");
      return { ok: true, id };
    },
    cancelTask: (id: string) => {
      calls.push(`cancel:${id}`);
    },
  };
  return { deps: { kernel: overrides.kernel ?? kernel, schedulerRunner: overrides.schedulerRunner ?? schedulerRunner } as any, calls };
}

test("registerScheduleRoutes registers the full /api/schedules surface", () => {
  const app = new Hono();
  registerScheduleRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/schedules",
    "POST /api/schedules",
    "PATCH /api/schedules/:id",
    "POST /api/schedules/:id/run",
    "DELETE /api/schedules/completed",
    "DELETE /api/schedules/:id",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("GET /api/schedules forwards filters and drops invalid status", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerScheduleRoutes(app, deps);

  const res = await app.request("/api/schedules?roomId=r1&status=paused");
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0], 'list:{"roomId":"r1","status":"paused"}');

  await app.request("/api/schedules?status=bogus");
  assert.equal(calls[1], "list:{}");
});

test("POST /api/schedules normalizes kind/mode and defaults createdBy", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerScheduleRoutes(app, deps);
  const res = await app.request("/api/schedules", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "bogus", prompt: "hi", roomId: "r1" }),
  });
  assert.equal(res.status, 201);
  assert.ok(calls.includes("create:once:execute"));
  const body = (await res.json()) as { task: { createdBy: string; kind: string } };
  assert.equal(body.task.createdBy, "user");
  assert.equal(body.task.kind, "once");
});

test("run/delete/patch map not-found errors to 404", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerScheduleRoutes(app, deps);

  const run = await app.request("/api/schedules/missing/run", { method: "POST" });
  assert.equal(run.status, 404);

  const del = await app.request("/api/schedules/missing", { method: "DELETE" });
  assert.equal(del.status, 404);
  assert.ok(calls.includes("cancel:missing"));

  const okDel = await app.request("/api/schedules/t1", { method: "DELETE" });
  assert.equal(okDel.status, 200);

  const cleared = await app.request("/api/schedules/completed?mode=notify", { method: "DELETE" });
  const clearedBody = (await cleared.json()) as { ok: boolean; removed: number };
  assert.equal(clearedBody.removed, 3);
  assert.ok(calls.includes("clear:notify"));
});
