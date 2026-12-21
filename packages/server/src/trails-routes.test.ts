import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerTrailsRoutes } from "./routes/trails-routes.js";

function makeDeps() {
  const calls: string[] = [];
  let memory = {
    path: "/tmp/MEMORY.md",
    content: "",
    chars: 0,
    estimatedTokens: 0,
    maxChars: 4000,
    updatedAt: null as string | null,
  };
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
    updateTrail: (match: any, patch: any) => {
      calls.push(`update:${JSON.stringify(match)}:${JSON.stringify(patch)}`);
      if (match.target === "missing") return { entry: null, trails: [] };
      return { entry: { target: match.target, ...patch }, trails: [{ target: match.target }] };
    },
    deleteTrail: (target: string, opts: any) => {
      calls.push(`delete:${target}:${JSON.stringify(opts)}`);
      if (target === "missing") return { removed: false, trails: [] };
      return { removed: true, trails: [] };
    },
    getHotContextPath: () => "/tmp/hot.yaml",
    resolveDefaultWorkDir: () => "/tmp/work",
    getHotContext: () => ({ projects: [], scripts: [], decisions: [] }),
    pinHotProject: (root: string, label?: string, topic?: string) => {
      calls.push(`pin:${root}:${label ?? ""}:${topic ?? ""}`);
      return { root, label, topic };
    },
    unpinHotProject: (root: string) => {
      calls.push(`unpin:${root}`);
      return root === "/missing" ? null : { root, pinned: false };
    },
    removeHotProject: (root: string) => {
      calls.push(`rmProject:${root}`);
      return root !== "/missing";
    },
    removeHotDecision: (decision: string, timestamp?: string) => {
      calls.push(`rmDecision:${decision}:${timestamp ?? ""}`);
      return decision !== "missing";
    },
    removeHotScript: (scriptPath: string) => {
      calls.push(`rmScript:${scriptPath}`);
      return scriptPath !== "/missing.sh";
    },
    getUserMemory: () => memory,
    saveUserMemory: (content: string, opts: any) => {
      calls.push(`saveMemory:${content.length}:${JSON.stringify(opts)}`);
      if (content.length > 4000) {
        return { ok: false, error: "too long", memory };
      }
      memory = {
        ...memory,
        content,
        chars: content.length,
        estimatedTokens: Math.ceil(content.length / 2),
        updatedAt: "2026-12-21T00:00:00.000Z",
      };
      return { ok: true, appliedToRoom: Boolean(opts?.applyNow && opts?.roomId), memory };
    },
  };
  return { deps: { kernel } as any, calls };
}

test("registerTrailsRoutes registers the full trails/hot-context/memory surface", () => {
  const app = new Hono();
  registerTrailsRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/trails",
    "POST /api/trails",
    "PATCH /api/trails",
    "DELETE /api/trails",
    "GET /api/hot-context",
    "POST /api/hot-context/pin",
    "POST /api/hot-context/unpin",
    "DELETE /api/hot-context/project",
    "DELETE /api/hot-context/decision",
    "DELETE /api/hot-context/script",
    "GET /api/memory",
    "PUT /api/memory",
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
    hotContext: { projects: [], scripts: [], decisions: [] },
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

test("PATCH and DELETE /api/trails handle updates, removals, and 404s", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerTrailsRoutes(app, deps);

  const patchBad = await app.request("/api/trails", {
    method: "PATCH",
    body: JSON.stringify({ target: "foo", sign: "?" }),
  });
  assert.equal(patchBad.status, 400);

  const patchMiss = await app.request("/api/trails", {
    method: "PATCH",
    body: JSON.stringify({ target: "missing", note: "updated" }),
  });
  assert.equal(patchMiss.status, 404);

  const patchOk = await app.request("/api/trails", {
    method: "PATCH",
    body: JSON.stringify({ target: "foo", matchSign: "x", sign: "~", note: "cooled", until: "2026-12-30", source: "local" }),
  });
  assert.equal(patchOk.status, 200);
  assert.ok(calls[1].startsWith("update:"));

  const delMiss = await app.request("/api/trails", {
    method: "DELETE",
    body: JSON.stringify({ target: "missing" }),
  });
  assert.equal(delMiss.status, 404);

  const delOk = await app.request("/api/trails?target=foo&sign=x&source=hub", {
    method: "DELETE",
  });
  assert.equal(delOk.status, 200);
  const delBody = (await delOk.json()) as any;
  assert.equal(delBody.removed, true);
});

test("hot-context unpin and remove routes work and validate input", async () => {
  const app = new Hono();
  registerTrailsRoutes(app, makeDeps().deps);

  assert.equal(
    (await app.request("/api/hot-context/unpin", { method: "POST", body: JSON.stringify({ root: "/missing" }) })).status,
    404,
  );
  assert.equal(
    (await app.request("/api/hot-context/unpin", { method: "POST", body: JSON.stringify({ root: "/proj" }) })).status,
    200,
  );
  assert.equal(
    (await app.request("/api/hot-context/project", { method: "DELETE", body: JSON.stringify({ root: "/missing" }) })).status,
    404,
  );
  assert.equal(
    (await app.request("/api/hot-context/project", { method: "DELETE", body: JSON.stringify({ root: "/proj" }) })).status,
    200,
  );
  assert.equal(
    (await app.request("/api/hot-context/decision", { method: "DELETE", body: JSON.stringify({ decision: "keep A" }) })).status,
    200,
  );
  assert.equal(
    (await app.request("/api/hot-context/script", { method: "DELETE", body: JSON.stringify({ path: "/run.sh" }) })).status,
    200,
  );
});

test("GET and PUT /api/memory read, save, and enforce maxChars", async () => {
  const app = new Hono();
  registerTrailsRoutes(app, makeDeps().deps);

  const initial = await app.request("/api/memory");
  assert.equal(initial.status, 200);
  const initBody = (await initial.json()) as any;
  assert.equal(initBody.maxChars, 4000);

  const tooLong = await app.request("/api/memory", {
    method: "PUT",
    body: JSON.stringify({ content: "x".repeat(4001) }),
  });
  assert.equal(tooLong.status, 400);

  const badType = await app.request("/api/memory", {
    method: "PUT",
    body: JSON.stringify({ content: 123 }),
  });
  assert.equal(badType.status, 400);

  const ok = await app.request("/api/memory", {
    method: "PUT",
    body: JSON.stringify({ content: "- Use concise replies", applyNow: true, roomId: "r1" }),
  });
  assert.equal(ok.status, 200);
  const okBody = (await ok.json()) as any;
  assert.equal(okBody.ok, true);
  assert.equal(okBody.appliedToRoom, true);
  assert.equal(okBody.memory.content, "- Use concise replies");
});
