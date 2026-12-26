import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerLlmConfigRoutes } from "./routes/llm-config-routes.js";

const EFFECTIVE_LLM = {
  mode: "openai-compatible",
  apiProtocol: "openai-completions",
  apiVersion: "2024-06-01",
  baseUrl: "https://api.example.com/v1",
  model: "gpt-x",
};

function makeDeps(overrides: Record<string, any> = {}) {
  const calls: string[] = [];
  const saved: any[] = [];
  const providers: any[] = [
    { id: "p1", name: "P1", enabled: true, apiProtocol: "openai-completions", baseUrl: "https://a/v1", apiKey: "sk-1", defaultModel: "m1", models: ["m1", "m2"] },
    { id: "p2", name: "P2", enabled: true, apiProtocol: "openai-completions", baseUrl: "https://b/v1", defaultModel: "m9", models: ["m9"] },
  ];
  let activeId: string | null = "p1";
  const engine: any = {
    refreshOllamaStateIfStale: async (ms: number) => { calls.push(`refresh:${ms}`); },
    getLlmPublicConfig: () => EFFECTIVE_LLM,
    getModulesPublicState: () => ({ "openai-compatible": { enabled: true } }),
    listProviderPlugins: () => [{ id: "openai-compatible" }],
    getPersistedFallbackConfig: () => ({ fallbackModule: "ollama", lastWorking: "openai-compatible" }),
    getPersistedModulesSnapshot: () => ({ "openai-compatible": { apiKey: "sk-active" }, ollama: { apiKey: "" } }),
    updateProviderModule: async (id: string, patch: any) => { calls.push(`updateProviderModule:${id}:${JSON.stringify(patch)}`); return { applied: true, warning: "w", notice: "n", serviceAction: "s", autoActivatedFallback: "f", module: { id } }; },
    updateLlmConfig: async (patch: any) => { calls.push(`updateLlmConfig:${JSON.stringify(patch)}`); return { applied: true, warning: null }; },
    setFallbackModule: async (id: string | null) => { calls.push(`setFallback:${id}`); return { applied: true, warning: "fw", fallback: id }; },
    evaluateAllChannels: async (opts: any) => { calls.push(`evaluate:${JSON.stringify(opts)}`); return { channels: [{ id: "c" }], evaluatedAt: "T" }; },
    discoverModels: async (opts: any) => { calls.push(`discover:${JSON.stringify(opts)}`); if (opts.baseUrl === "https://boom") { const e: any = new Error("upstream failed"); e.code = "http_error"; e.status = 401; throw e; } return { endpoint: "https://x/v1/models", models: ["a", "b"], warnings: ["w1"] }; },
    ...overrides.engine,
  };
  const kernel: any = {
    getContextConfig: () => ({ rolloverSoftTokenLimit: 100000 }),
    getRoom: (id: string) => (id === "r1" ? { id: "r1" } : null),
    updateRoom: (id: string, patch: any) => { calls.push(`updateRoom:${id}:${JSON.stringify(patch)}`); return { id, ...patch }; },
    ...overrides.kernel,
  };
  const llmConfigStore: any = {
    save: (cfg: any) => { saved.push(cfg); calls.push("save"); return true; },
  };
  const standaloneProviders: any = overrides.standaloneProviders ?? {
    listPublic: () => ({ providers, activeStandaloneProviderId: activeId }),
    getById: (id: string) => providers.find((p) => p.id === id) ?? null,
    upsert: (input: any) => {
      calls.push(`upsert:${JSON.stringify(input)}`);
      if (input.name === "bad") return { provider: providers[0], activeStandaloneProviderId: activeId, error: "bad input" };
      if (input.id) {
        const hit = providers.find((p) => p.id === input.id);
        if (hit) return { provider: { ...hit, ...input }, activeStandaloneProviderId: activeId };
      }
      return { provider: { id: input.id ?? "p3", enabled: input.enabled ?? true, apiProtocol: "openai-completions", baseUrl: input.baseUrl ?? "https://c/v1", defaultModel: input.defaultModel ?? "m3", models: ["m3"] }, activeStandaloneProviderId: activeId };
    },
    setActive: (id: string) => { calls.push(`setActive:${id}`); const hit = providers.find((p) => p.id === id); if (!hit) return null; activeId = id; return hit; },
    remove: (id: string) => { calls.push(`remove:${id}`); if (id === "p1") { activeId = "p2"; return { removed: true, activeStandaloneProviderId: "p2" }; } if (id === "p2") { activeId = null; return { removed: true, activeStandaloneProviderId: null }; } return { removed: false, activeStandaloneProviderId: activeId }; },
    reorder: (ids: string[]) => { calls.push(`reorder:${ids.join(",")}`); },
    duplicate: (id: string) => { calls.push(`duplicate:${id}`); const hit = providers.find((p) => p.id === id); return hit ? { ...hit, id: `${id}_copy` } : null; },
  };
  const normalizeEngineMode = (raw: unknown) => (raw === "openai-compatible" ? "openai-compatible" : "demo");
  const getActiveTokenOptimizationState = (opts?: { syncIfAuto?: boolean }) => { calls.push(`tokenOpt:${JSON.stringify(opts ?? {})}`); return { effectiveLimit: 123 }; };
  const detectInstalledExternalClis = () => { calls.push("detectClis"); return [{ id: "claude" }]; };
  return {
    deps: { engine, kernel, llmConfigStore, standaloneProviders, normalizeEngineMode, getActiveTokenOptimizationState, detectInstalledExternalClis } as any,
    calls,
    saved,
  };
}

test("registerLlmConfigRoutes registers the full llm/provider surface", () => {
  const app = new Hono();
  registerLlmConfigRoutes(app, makeDeps().deps);
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/config/llm",
    "GET /api/providers",
    "PATCH /api/config/llm/modules/:id",
    "GET /api/config/llm/standalone",
    "POST /api/config/llm/standalone",
    "PUT /api/config/llm/standalone/:id",
    "DELETE /api/config/llm/standalone/:id",
    "POST /api/config/llm/standalone/reorder",
    "POST /api/config/llm/standalone/:id/duplicate",
    "POST /api/config/llm/standalone/:id/activate",
    "PUT /api/config/llm/fallback",
    "POST /api/config/llm/evaluate",
    "POST /api/config/llm/models/discover",
    "POST /api/config/llm",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("GET /api/config/llm refreshes ollama state and GET /api/providers reports activeMode", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const res = await app.request("/api/config/llm");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    llm: EFFECTIVE_LLM,
    modules: { "openai-compatible": { enabled: true } },
    providers: [{ id: "openai-compatible" }],
  });
  assert.equal(calls[0], "refresh:5000");

  const prov = await app.request("/api/providers");
  assert.equal(prov.status, 200);
  assert.deepEqual(await prov.json(), {
    providers: [{ id: "openai-compatible" }],
    modules: { "openai-compatible": { enabled: true } },
    activeMode: "openai-compatible",
  });
});

test("PATCH /api/config/llm/modules/:id rejects invalid connection fields and never calls the engine", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const badProto = await app.request("/api/config/llm/modules/openai-compatible", {
    method: "PATCH",
    body: JSON.stringify({ apiProtocol: "nope" }),
  });
  assert.equal(badProto.status, 400);
  const b1 = (await badProto.json()) as any;
  assert.equal(b1.code, "invalid_request");
  assert.equal(b1.applied, false);
  assert.equal(b1.warning, b1.error);

  const badVersion = await app.request("/api/config/llm/modules/openai-compatible", {
    method: "PATCH",
    body: JSON.stringify({ apiVersion: "bad version!" }),
  });
  assert.equal(badVersion.status, 400);

  assert.ok(!calls.some((c) => c.startsWith("updateProviderModule")));
  assert.equal(calls.length, 0);
});

test("PATCH /api/config/llm/modules/:id forwards fields, persists snapshot and syncs token optimization", async () => {
  const app = new Hono();
  const { deps, calls, saved } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const res = await app.request("/api/config/llm/modules/openai-compatible", {
    method: "PATCH",
    body: JSON.stringify({
      enabled: true,
      defaultModel: "gpt-x",
      models: ["gpt-x", 7],
      apiProtocol: "openai-responses",
      apiVersion: " 2025-01-01 ",
      clientCompatibility: "codex-cli",
      headers: { "X-A": "1" },
      modelMetadata: { "gpt-x": { contextWindow: 128000 } },
      clearApiKey: true,
      apiKey: "sk-should-pass",
    }),
  });
  assert.equal(res.status, 200);
  const patchCall = calls.find((c) => c.startsWith("updateProviderModule:"));
  assert.ok(patchCall);
  const patch = JSON.parse(patchCall!.split(":").slice(2).join(":"));
  assert.equal(patchCall!.split(":")[1], "openai-compatible");
  assert.equal(patch.enabled, true);
  assert.equal(patch.defaultModel, "gpt-x");
  assert.deepEqual(patch.models, ["gpt-x", "7"]);
  assert.equal(patch.apiProtocol, "openai-responses");
  assert.equal(patch.apiVersion, " 2025-01-01 ");
  assert.equal(patch.clientCompatibility, "codex-cli");
  assert.deepEqual(patch.headers, { "X-A": "1" });
  assert.equal(patch.clearApiKey, true);
  assert.equal(patch.apiKey, "sk-should-pass");

  assert.equal(saved.length, 1);
  assert.equal(saved[0].mode, "openai-compatible");
  assert.equal(saved[0].apiKey, "sk-active");
  assert.equal(saved[0].fallbackModule, "ollama");
  assert.equal(saved[0].lastWorking, "openai-compatible");

  assert.ok(calls.includes("tokenOpt:{\"syncIfAuto\":true}"));
  const body = (await res.json()) as any;
  assert.equal(body.applied, true);
  assert.equal(body.notice, "n");
  assert.equal(body.serviceAction, "s");
  assert.equal(body.autoActivatedFallback, "f");
  assert.deepEqual(body.tokenOptimization, { effectiveLimit: 123 });
  assert.deepEqual(body.detectedClis, [{ id: "claude" }]);
});

test("unknown module id falls back to demo mode and non-openai modes clear the top-level api key", async () => {
  const app = new Hono();
  const { deps, calls, saved } = makeDeps({
    engine: {
      updateProviderModule: async (id: string, patch: any) => { calls.push(`updateProviderModule:${id}:${JSON.stringify(patch)}`); return { applied: true }; },
      getLlmPublicConfig: () => ({ mode: "demo", model: "demo" }),
    },
  });
  registerLlmConfigRoutes(app, deps);

  const res = await app.request("/api/config/llm/modules/unknown-mode", {
    method: "PATCH",
    body: JSON.stringify({}),
  });
  assert.equal(res.status, 200);
  assert.ok(calls.some((c) => c.startsWith("updateProviderModule:demo:")));
  assert.equal(saved[0].apiKey, "");
  const body = (await res.json()) as any;
  assert.equal(body.warning, null);
  assert.equal(body.notice, null);
  assert.equal(body.module, null);
});

test("standalone CRUD keeps the engine in sync with the active provider", async () => {
  const app = new Hono();
  const { deps, calls, saved } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const list = await app.request("/api/config/llm/standalone");
  assert.equal(list.status, 200);
  assert.equal(((await list.json()) as any).activeStandaloneProviderId, "p1");

  const bad = await app.request("/api/config/llm/standalone", { method: "POST", body: JSON.stringify({ name: "bad" }) });
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as any).error, "bad input");

  // creating the active provider (id p1) re-syncs the engine
  const created = await app.request("/api/config/llm/standalone", { method: "POST", body: JSON.stringify({ id: "p1" }) });
  assert.equal(created.status, 201);
  assert.ok(calls.some((c) => c.startsWith("updateProviderModule:openai-compatible:")));
  assert.equal(saved.length, 1);

  // updating a non-active provider must not touch the engine
  const before = calls.length;
  const upd = await app.request("/api/config/llm/standalone/p2", { method: "PUT", body: JSON.stringify({ name: "P2 renamed" }) });
  assert.equal(upd.status, 200);
  assert.ok(!calls.slice(before).some((c) => c.startsWith("updateProviderModule")));

  // activate:true switches active + activates the mode
  const act = await app.request("/api/config/llm/standalone/p2", { method: "PUT", body: JSON.stringify({ activate: true }) });
  assert.equal(act.status, 200);
  assert.ok(calls.includes("setActive:p2"));
  assert.ok(calls.some((c) => c.startsWith("updateLlmConfig:")));

  // delete active p1 -> falls back to p2 and syncs without mode activation
  const del = await app.request("/api/config/llm/standalone/p1", { method: "DELETE" });
  assert.equal(del.status, 200);
  assert.ok(calls.includes("remove:p1"));

  const del404 = await app.request("/api/config/llm/standalone/zzz", { method: "DELETE" });
  assert.equal(del404.status, 404);
});

test("standalone reorder / duplicate / activate validate input and map 404", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const badReorder = await app.request("/api/config/llm/standalone/reorder", { method: "POST", body: JSON.stringify({ orderedIds: "p1" }) });
  assert.equal(badReorder.status, 400);

  const reorder = await app.request("/api/config/llm/standalone/reorder", { method: "POST", body: JSON.stringify({ orderedIds: ["p2", "p1"] }) });
  assert.equal(reorder.status, 200);
  assert.ok(calls.includes("reorder:p2,p1"));

  const dup404 = await app.request("/api/config/llm/standalone/zzz/duplicate", { method: "POST" });
  assert.equal(dup404.status, 404);
  const dup = await app.request("/api/config/llm/standalone/p1/duplicate", { method: "POST" });
  assert.equal(dup.status, 201);
  const dupBody = (await dup.json()) as any;
  assert.equal(dupBody.provider.id, "p1_copy");
  assert.equal(dupBody.provider.hasApiKey, true);
  assert.ok(!("apiKey" in dupBody.provider));

  const act404 = await app.request("/api/config/llm/standalone/zzz/activate", { method: "POST", body: JSON.stringify({}) });
  assert.equal(act404.status, 404);

  // activate with a chosen model that differs from defaultModel -> upsert + activate mode
  const act = await app.request("/api/config/llm/standalone/p2/activate", { method: "POST", body: JSON.stringify({ model: "  m10  " }) });
  assert.equal(act.status, 200);
  const actBody = (await act.json()) as any;
  assert.equal(actBody.ok, true);
  assert.ok(calls.some((c) => c.startsWith("upsert:") && c.includes("\"defaultModel\":\"m10\"") && c.includes("\"id\":\"p2\"")));
  assert.ok(calls.some((c) => c.startsWith("updateLlmConfig:")));
});

test("PUT /api/config/llm/fallback normalizes empty ids to null and only persists when applied", async () => {
  const app = new Hono();
  const { deps, calls, saved } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  for (const moduleId of [null, "", undefined]) {
    const res = await app.request("/api/config/llm/fallback", { method: "PUT", body: JSON.stringify({ moduleId }) });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.applied, true);
    assert.equal(body.fallback, null);
  }
  assert.ok(calls.includes("setFallback:null"));
  assert.equal(saved.length, 3);
  assert.equal(saved[0].fallbackModule, "ollama");
  assert.equal(saved[0].mode, "openai-compatible");
  assert.ok(calls.includes("tokenOpt:{\"syncIfAuto\":true}"));

  const app2 = new Hono();
  const d2 = makeDeps({
    engine: { setFallbackModule: async (id: string | null) => ({ applied: false, warning: "nope", fallback: id }) },
  });
  registerLlmConfigRoutes(app2, d2.deps);
  const res2 = await app2.request("/api/config/llm/fallback", { method: "PUT", body: JSON.stringify({ moduleId: "ollama" }) });
  const body2 = (await res2.json()) as any;
  assert.equal(body2.ok, false);
  assert.equal(body2.warning, "nope");
  assert.equal(d2.saved.length, 0);
  assert.ok(d2.calls.includes("tokenOpt:{\"syncIfAuto\":false}"));
});

test("POST /api/config/llm/evaluate forwards timeoutMs only when finite", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const res = await app.request("/api/config/llm/evaluate", { method: "POST", body: JSON.stringify({ timeoutMs: 1500 }) });
  assert.equal(res.status, 200);
  assert.ok(calls.includes("evaluate:{\"timeoutMs\":1500}"));
  const body = (await res.json()) as any;
  assert.deepEqual(body.channels, [{ id: "c" }]);
  assert.equal(body.evaluatedAt, "T");

  const res2 = await app.request("/api/config/llm/evaluate", { method: "POST", body: "not-json" });
  assert.equal(res2.status, 200);
  assert.ok(calls.includes("evaluate:{}"));
});

test("POST /api/config/llm/models/discover validates, reuses the saved standalone credentials and sanitizes errors", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const bad = await app.request("/api/config/llm/models/discover", { method: "POST", body: JSON.stringify({ apiProtocol: "bogus" }) });
  assert.equal(bad.status, 200);
  const badBody = (await bad.json()) as any;
  assert.equal(badBody.ok, false);
  assert.equal(badBody.code, "invalid_request");
  assert.equal(badBody.status, null);
  assert.ok(!calls.some((c) => c.startsWith("discover:")));

  const ok = await app.request("/api/config/llm/models/discover", {
    method: "POST",
    body: JSON.stringify({ standaloneProviderId: " p1 ", timeoutMs: 2000, apiProtocol: "openai-responses" }),
  });
  assert.equal(ok.status, 200);
  const okBody = (await ok.json()) as any;
  assert.deepEqual(okBody.models, ["a", "b"]);
  assert.deepEqual(okBody.warnings, ["w1"]);
  const call = calls.find((c) => c.startsWith("discover:"))!;
  const opts = JSON.parse(call.slice("discover:".length));
  assert.equal(opts.apiKey, "sk-1");
  assert.equal(opts.baseUrl, "https://a/v1");
  assert.equal(opts.apiProtocol, "openai-responses");
  assert.equal(opts.timeoutMs, 2000);

  const boom = await app.request("/api/config/llm/models/discover", {
    method: "POST",
    body: JSON.stringify({ baseUrl: "https://boom", apiKey: "sk-secret" }),
  });
  assert.equal(boom.status, 200);
  const boomBody = (await boom.json()) as any;
  assert.equal(boomBody.ok, false);
  assert.equal(boomBody.error, "upstream failed");
  assert.equal(boomBody.code, "http_error");
  assert.equal(boomBody.status, 401);
  assert.ok(!JSON.stringify(boomBody).includes("sk-secret"));
});

test("POST /api/config/llm persists config, updates the room's preferred model and honours clearApiKey", async () => {
  const app = new Hono();
  const { deps, calls, saved } = makeDeps();
  registerLlmConfigRoutes(app, deps);

  const bad = await app.request("/api/config/llm", { method: "POST", body: JSON.stringify({ apiProtocol: "nope" }) });
  assert.equal(bad.status, 400);
  assert.equal(calls.length, 0);

  const res = await app.request("/api/config/llm", {
    method: "POST",
    body: JSON.stringify({ mode: "nope-mode", baseUrl: " https://api.example.com/v1 ", apiKey: " sk-new ", model: " gpt-x ", roomId: "r1" }),
  });
  assert.equal(res.status, 200);
  const upd = calls.find((c) => c.startsWith("updateLlmConfig:"))!;
  const patch = JSON.parse(upd.slice("updateLlmConfig:".length));
  assert.equal(patch.mode, "demo");
  assert.equal(patch.baseUrl, "https://api.example.com/v1");
  assert.equal(patch.apiKey, "sk-new");
  assert.equal(patch.model, "gpt-x");
  assert.equal(patch.clearApiKey, false);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].apiKey, "sk-active");
  assert.ok(calls.includes("updateRoom:r1:{\"preferredLlm\":{\"mode\":\"openai-compatible\",\"model\":\"gpt-x\"}}"));
  const body = (await res.json()) as any;
  assert.equal(body.room.id, "r1");

  // roomId pointing at a missing room is ignored; clearApiKey persists even when the switch was rejected
  const app2 = new Hono();
  const d2 = makeDeps({
    engine: { updateLlmConfig: async () => ({ applied: false, warning: "cli missing" }) },
  });
  registerLlmConfigRoutes(app2, d2.deps);
  const res2 = await app2.request("/api/config/llm", {
    method: "POST",
    body: JSON.stringify({ mode: "openai-compatible", roomId: "ghost", clearApiKey: true }),
  });
  assert.equal(res2.status, 200);
  assert.equal(d2.saved.length, 1);
  assert.ok(!d2.calls.some((c) => c.startsWith("updateRoom:")));
  const body2 = (await res2.json()) as any;
  assert.equal(body2.ok, false);
  assert.equal(body2.warning, "cli missing");
  assert.ok(!("room" in body2));
});

test("POST /api/config/llm preserves room accountId on same-mode switch and blocks LAN callers with 403", async () => {
  const app = new Hono();
  const { deps, calls } = makeDeps({
    engine: {
      getLlmPublicConfig: () => ({ mode: "codex-cli", model: "gpt-5.3-codex" }),
    },
    kernel: {
      getRoom: (id: string) =>
        id === "r1"
          ? { id: "r1", preferredLlm: { mode: "codex-cli", model: "old-model", accountId: "acct_bound_1" } }
          : null,
    },
  });
  registerLlmConfigRoutes(app, deps);

  const res = await app.request("/api/config/llm", {
    method: "POST",
    body: JSON.stringify({ mode: "codex-cli", model: "gpt-5.3-codex", roomId: "r1" }),
  });
  assert.equal(res.status, 200);
  assert.ok(
    calls.includes('updateRoom:r1:{"preferredLlm":{"mode":"codex-cli","model":"gpt-5.3-codex","accountId":"acct_bound_1"}}'),
    `expected accountId preserved in room patch, got: ${JSON.stringify(calls)}`,
  );

  // Switching to a different mode drops the old provider's accountId
  const resDiff = await app.request("/api/config/llm", {
    method: "POST",
    body: JSON.stringify({ mode: "openai-compatible", model: "gpt-x", roomId: "r1" }),
  });
  assert.equal(resDiff.status, 200);

  // Non-local LAN callers receive 403 on mutating/probing llm-config routes
  const lanApp = new Hono();
  const lanDeps = makeDeps();
  lanDeps.deps.isLocalDesktopRequest = () => false;
  registerLlmConfigRoutes(lanApp, lanDeps.deps);
  for (const [method, url] of [
    ["POST", "/api/config/llm"],
    ["PATCH", "/api/config/llm/modules/openai-compatible"],
    ["PUT", "/api/config/llm/fallback"],
    ["POST", "/api/config/llm/evaluate"],
    ["POST", "/api/config/llm/models/discover"],
    ["POST", "/api/config/llm/standalone"],
  ] as const) {
    const lanRes = await lanApp.request(url, {
      method,
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(lanRes.status, 403, `${method} ${url} should deny LAN caller`);
  }

  // Invalid accountId on POST /api/config/llm is rejected with 400 before mutating room
  const badAcctRes = await app.request("/api/config/llm", {
    method: "POST",
    body: JSON.stringify({ mode: "codex-cli", model: "gpt-5.3-codex", roomId: "r1", accountId: "../evil" }),
  });
  assert.equal(badAcctRes.status, 400);
});
