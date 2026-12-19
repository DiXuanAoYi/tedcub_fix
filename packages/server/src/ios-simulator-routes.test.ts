import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerIosSimulatorRoutes } from "./routes/ios-simulator-routes.js";

function makeDeps() {
  const calls: string[] = [];
  const state = { visible: true, running: true };
  const plugin = {
    getStatus: async (opts?: { probeEnv?: boolean }) => {
      calls.push(`status:${opts === undefined ? "none" : JSON.stringify(opts)}`);
      return { installed: true, enabled: true };
    },
    install: async (opts: any) => {
      calls.push(`install:${JSON.stringify(opts)}`);
      if (opts.repoUrl === "boom") throw new Error("install failed");
      return { installed: true };
    },
    setEnabled: async (v: boolean) => {
      calls.push(`setEnabled:${v}`);
    },
    setAutoShutdownOnTabClose: async (v: boolean) => {
      calls.push(`autoShutdown:${v}`);
    },
    uninstall: async () => {
      calls.push("uninstall");
      return { installed: false };
    },
    ensureRunning: async () => {
      calls.push("ensureRunning");
      return { port: 4321 };
    },
    markViewerVisible: (v: boolean) => {
      calls.push(`markViewerVisible:${v}`);
    },
    sleepViewer: async () => {
      calls.push("sleepViewer");
      return { ok: true, sleeping: true };
    },
    handleTabClosed: async () => {
      calls.push("handleTabClosed");
      return { ok: true, closed: true };
    },
    isViewerVisible: () => state.visible,
    isRunning: () => state.running,
    invalidateHealthCache: () => {
      calls.push("invalidateHealthCache");
    },
  };
  return { deps: { iosSimulatorPlugin: plugin } as any, calls, state };
}

test("registerIosSimulatorRoutes registers the full ios-simulator surface", () => {
  const app = new Hono();
  registerIosSimulatorRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/plugins/ios-simulator/status",
    "POST /api/plugins/ios-simulator/install",
    "POST /api/plugins/ios-simulator/toggle",
    "POST /api/plugins/ios-simulator/uninstall",
    "POST /api/plugins/ios-simulator/start",
    "POST /api/plugins/ios-simulator/sleep",
    "POST /api/plugins/ios-simulator/tab-closed",
    "GET /api/plugins/ios-simulator/proxy",
    "ALL /api/plugins/ios-simulator/proxy/*",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("GET status passes probeEnv flag through", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerIosSimulatorRoutes(app, deps);

  const plain = await app.request("/api/plugins/ios-simulator/status");
  assert.equal(plain.status, 200);
  assert.deepEqual(await plain.json(), { ok: true, status: { installed: true, enabled: true } });
  await app.request("/api/plugins/ios-simulator/status?probe=1");
  assert.equal(calls[0], 'status:{"probeEnv":false}');
  assert.equal(calls[1], 'status:{"probeEnv":true}');
});

test("POST install fills defaults and maps errors to 400 with status", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerIosSimulatorRoutes(app, deps);

  const ok = await app.request("/api/plugins/ios-simulator/install", {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(ok.status, 200);
  assert.equal(calls[0], 'install:{"enableAfter":true,"updateIfExists":true}');

  const bad = await app.request("/api/plugins/ios-simulator/install", {
    method: "POST",
    body: JSON.stringify({ repoUrl: "boom", enableAfter: "x", updateIfExists: false }),
  });
  assert.equal(bad.status, 400);
  const body = await bad.json();
  assert.equal(body.ok, false);
  assert.equal(body.error, "install failed");
  assert.deepEqual(body.status, { installed: true, enabled: true });
  assert.equal(calls[1], 'install:{"repoUrl":"boom","enableAfter":true,"updateIfExists":false}');
  assert.equal(calls[2], "status:none");
});

test("POST toggle only applies boolean fields in fixed order", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerIosSimulatorRoutes(app, deps);

  const res = await app.request("/api/plugins/ios-simulator/toggle", {
    method: "POST",
    body: JSON.stringify({ enabled: false, autoShutdownOnTabClose: true }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    ok: true,
    status: { installed: true, enabled: true },
  });
  assert.deepEqual(calls.slice(0, 3), ["autoShutdown:true", "setEnabled:false", "status:none"]);

  calls.length = 0;
  await app.request("/api/plugins/ios-simulator/toggle", {
    method: "POST",
    body: JSON.stringify({ enabled: "yes" }),
  });
  assert.deepEqual(calls, ["status:none"]);
});

test("POST start/sleep/uninstall/tab-closed delegate and shape responses", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerIosSimulatorRoutes(app, deps);

  const started = await app.request("/api/plugins/ios-simulator/start", { method: "POST" });
  assert.equal(started.status, 200);
  const startedBody = await started.json();
  assert.equal(startedBody.ok, true);
  assert.equal(startedBody.port, 4321);
  assert.ok(calls.includes("markViewerVisible:true"));

  const slept = await app.request("/api/plugins/ios-simulator/sleep", { method: "POST" });
  assert.deepEqual(await slept.json(), { ok: true, sleeping: true });

  const closed = await app.request("/api/plugins/ios-simulator/tab-closed", { method: "POST" });
  assert.deepEqual(await closed.json(), {
    ok: true,
    closed: true,
    status: { installed: true, enabled: true },
  });

  const un = await app.request("/api/plugins/ios-simulator/uninstall", { method: "POST" });
  assert.deepEqual(await un.json(), { ok: true, status: { installed: false } });
});

test("GET /proxy redirects to trailing slash with 302", async () => {
  const app = new Hono();
  registerIosSimulatorRoutes(app, makeDeps().deps);
  const res = await app.request("/api/plugins/ios-simulator/proxy");
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/api/plugins/ios-simulator/proxy/");
});

test("proxy guard: hidden viewer short-circuits frames/status/other paths without booting sidecar", async () => {
  const app = new Hono();
  const { deps, calls, state } = makeDeps();
  registerIosSimulatorRoutes(app, deps);
  state.visible = false;
  state.running = false;

  const frame = await app.request("/api/plugins/ios-simulator/proxy/api/frame");
  assert.equal(frame.status, 204);

  const stream = await app.request("/api/plugins/ios-simulator/proxy/api/stream");
  assert.equal(stream.status, 204);

  const status = await app.request("/api/plugins/ios-simulator/proxy/api/status");
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), { ok: true, sleeping: true, booted: false, devices: [] });

  const health = await app.request("/api/plugins/ios-simulator/proxy/api/health");
  assert.deepEqual(await health.json(), { ok: true, sleeping: true, booted: false, devices: [] });

  const other = await app.request("/api/plugins/ios-simulator/proxy/api/other");
  assert.equal(other.status, 503);
  assert.deepEqual(await other.json(), {
    ok: false,
    sleeping: true,
    error: "Simulator viewer is hidden",
  });
  assert.ok(!calls.includes("ensureRunning"), "must not resurrect sidecar while hidden");
});

test("proxy forwards to sidecar port, streams SSE, and refreshes health on failure", async () => {
  const app = new Hono();
  const { deps, calls, state } = makeDeps();
  registerIosSimulatorRoutes(app, deps);

  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    seen.push(`${init?.method || "GET"} ${String(input)}`);
    if (String(input).includes("/api/stream")) {
      return new Response("data: hi\n\n", {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }
    if (String(input).includes("/api/boom")) throw new Error("sidecar down");
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json", "x-frame-seq": "42" },
    });
  }) as typeof fetch;
  try {
    const ok = await app.request("/api/plugins/ios-simulator/proxy/api/frame?x=1");
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("x-frame-seq"), "42");
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal(seen[0], "GET http://127.0.0.1:4321/api/frame?x=1");

    // hidden viewer but running: /api/status gets passive=1 injected
    state.visible = false;
    await app.request("/api/plugins/ios-simulator/proxy/api/status?foo=bar");
    assert.equal(seen[1], "GET http://127.0.0.1:4321/api/status?foo=bar&passive=1");

    state.visible = true;
    const sse = await app.request("/api/plugins/ios-simulator/proxy/api/stream");
    assert.equal(sse.headers.get("x-accel-buffering"), "no");

    const fail = await app.request("/api/plugins/ios-simulator/proxy/api/boom");
    assert.equal(fail.status, 502);
    assert.deepEqual(await fail.json(), { ok: false, error: "sidecar down" });
    assert.ok(calls.includes("invalidateHealthCache"));
  } finally {
    globalThis.fetch = realFetch;
  }
});
