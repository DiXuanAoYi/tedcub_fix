import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerTrailsRoutes } from "./routes/trails-routes.js";

function makeDeps() {
  const calls: string[] = [];
  const kernel = {
    smellTrails: (q?: string) => {
      calls.push(`smell:${q ?? ""}`);
      return [{ target: "x" }];
    },
    appendTrailSafe: (sign: string, target: string, note: string, opts: any) => {
      calls.push(`append:${sign}:${target}:${note}:${JSON.stringify(opts)}`);
      if (target === "blocked") return { ok: false, error: "BLOCKED_RULE", ruleId: "r1" };
      return { ok: true, entry: { sign, target, note } };
    },
    getHotContextPath: () => "/tmp/hot.yaml",
    resolveDefaultWorkDir: () => "/tmp/work",
    getHotContext: () => ({ projects: [] }),
    pinHotProject: (root: string, label?: string, topic?: string) => {
      calls.push(`pin:${root}:${label ?? ""}:${topic ?? ""}`);
      return { root, label, topic };
    },
  };
  return { deps: { kernel } as any, calls };
}

test("registerTrailsRoutes registers the full trails/hot-context surface", () => {
  const app = new Hono();
  registerTrailsRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/trails",
    "POST /api/trails",
    "GET /api/hot-context",
    "POST /api/hot-context/pin",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("POST /api/trails validates sign and required fields", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerTrailsRoutes(app, deps);

  const bad = await app.request("/api/trails", {
    method: "POST",
    body: JSON.stringify({ sign: "?", target: "a", note: "b" }),
  });
  assert.equal(bad.status, 400);

  const missing = await app.request("/api/trails", {
    method: "POST",
    body: JSON.stringify({ sign: "+", target: "a" }),
  });
  assert.equal(missing.status, 400);
  assert.equal(calls.length, 0);
});

test("POST /api/trails forwards governance flags to appendTrailSafe", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerTrailsRoutes(app, deps);

  const res = await app.request("/api/trails", {
    method: "POST",
    body: JSON.stringify({
      sign: "~",
      target: "legacy-spam-channel",
      note: "cool down",
      until: "2026-12-20",
      req: ["a", "", "b"],
      targetHub: true,
      roomId: " r2 ",
      force: true,
    }),
  });
  assert.equal(res.status, 201);
  const opts = JSON.parse(calls[0].split(":").slice(4).join(":"));
  assert.deepEqual(opts, {
    until: "2026-12-20",
    req: ["a", "b"],
    targetHub: true,
    roomId: "r2",
    force: true,
    allowLocalPaths: false,
  });
});

test("POST /api/trails maps governance blocks to 400 with ruleId", async () => {
  const app = new Hono();
  registerTrailsRoutes(app, makeDeps().deps);
  const res = await app.request("/api/trails", {
    method: "POST",
    body: JSON.stringify({ sign: "x", target: "blocked", note: "nope" }),
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as any;
  assert.equal(body.ruleId, "r1");
  assert.equal(body.error, "BLOCKED_RULE");
});

test("GET /api/hot-context and POST /api/hot-context/pin", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerTrailsRoutes(app, deps);

  const ctx = await app.request("/api/hot-context");
  assert.equal(ctx.status, 200);
  assert.deepEqual(await ctx.json(), {
    path: "/tmp/hot.yaml",
    defaultWorkDir: "/tmp/work",
    hotContext: { projects: [] },
  });

  const emptyPin = await app.request("/api/hot-context/pin", {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(emptyPin.status, 400);

  const pin = await app.request("/api/hot-context/pin", {
    method: "POST",
    body: JSON.stringify({ path: "/proj", label: " L ", topic: " T " }),
  });
  assert.equal(pin.status, 201);
  assert.equal(calls[0], "pin:/proj:L:T");
  const body = (await pin.json()) as any;
  assert.equal(body.project.root, "/proj");
});
