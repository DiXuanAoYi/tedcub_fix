import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Agent } from "@mariozechner/pi-agent-core";
import { SopKernel } from "@chat-sop/sop-kernel";
import {
  API_PROTOCOL_DESCRIPTORS,
  isApiProtocol,
  type ProviderModuleConfig,
} from "@chat-sop/provider-plugins";
import {
  buildPiModel,
  normalizeBaseUrlForProtocol,
  resolveClientHeaders,
  sanitizeCustomHeaders,
  toPiProtocolBinding,
} from "./model-gateway.js";
import {
  ModelDiscoveryError,
  discoverModels,
  type DiscoverModelsInput,
} from "./model-discovery.js";
import { ChannelHealthMonitor } from "./channel-health.js";
import {
  ChatSopEngine,
  type EngineMode,
  type LlmRuntimeConfig,
  type ProviderModuleUpdatePatch,
} from "./engine.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface CapturedRequest {
  url: string;
  method: string;
  headers: http.IncomingHttpHeaders;
}

async function startMockServer(
  handler: (req: CapturedRequest, res: http.ServerResponse) => void,
): Promise<{
  baseUrl: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const captured: CapturedRequest = {
      url: req.url || "",
      method: req.method || "GET",
      headers: req.headers,
    };
    requests.push(captured);
    handler(captured, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("mock server has no port");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json" });
  res.end(data);
}

async function expectDiscoveryError(
  promise: Promise<unknown>,
  expectedCode: ModelDiscoveryError["code"],
  expectedStatus?: number,
): Promise<ModelDiscoveryError> {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof ModelDiscoveryError, `expected ModelDiscoveryError, got ${String(err)}`);
    assert.equal(err.code, expectedCode);
    if (expectedStatus !== undefined) assert.equal(err.status, expectedStatus);
    assert.equal(err.name, "ModelDiscoveryError");
    return err;
  }
  assert.fail(`expected discovery to reject with ${expectedCode}`);
}

function makeTempDataDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeKernel(dataDir: string): SopKernel {
  return new SopKernel({
    dataDir,
    rolloverSoftTokenLimit: 32000,
    rolloverWindowTurns: 12,
    sopHubDir: null,
    workspaceRootDir: path.join(dataDir, "..", "workspaces"),
    fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
  });
}

function makeEngine(
  kernel: SopKernel,
  initial: Partial<LlmRuntimeConfig> = { mode: "demo" },
): ChatSopEngine {
  const engine = new ChatSopEngine(kernel, initial);
  // Never start/consult real local gateway services or installed binaries in unit tests.
  (engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }).ensureGatewayModuleReady =
    async () => false;
  return engine;
}

function cleanupDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Windows may keep the kernel's SQLite handle briefly; best-effort cleanup.
  }
}

// ---------------------------------------------------------------------------
// Pure gateway: descriptors, headers, base URL normalization, model factory
// ---------------------------------------------------------------------------

test("protocol descriptors: four wire protocols with default base URLs and list modes", () => {
  assert.equal(API_PROTOCOL_DESCRIPTORS.length, 4);
  const byId = new Map(API_PROTOCOL_DESCRIPTORS.map((d) => [d.id, d]));
  assert.equal(byId.get("openai-completions")?.defaultBaseUrl, "https://api.openai.com/v1");
  assert.equal(byId.get("openai-responses")?.defaultBaseUrl, "https://api.openai.com/v1");
  assert.equal(byId.get("anthropic-messages")?.defaultBaseUrl, "https://api.anthropic.com");
  assert.equal(byId.get("anthropic-messages")?.defaultApiVersion, "2023-06-01");
  assert.equal(
    byId.get("google-generative-ai")?.defaultBaseUrl,
    "https://generativelanguage.googleapis.com/v1beta",
  );
  assert.equal(byId.get("openai-completions")?.modelListMode, "openai");
  assert.equal(byId.get("openai-responses")?.modelListMode, "openai");
  assert.equal(byId.get("anthropic-messages")?.modelListMode, "anthropic");
  assert.equal(byId.get("google-generative-ai")?.modelListMode, "gemini");
  for (const d of API_PROTOCOL_DESCRIPTORS) {
    assert.equal(isApiProtocol(d.id), true);
    assert.equal(d.supportsModelDiscovery, true);
    assert.ok(d.label && d.labelZh);
  }
  assert.equal(isApiProtocol("openai"), false);
  assert.equal(isApiProtocol(undefined), false);
  assert.equal(isApiProtocol(42), false);
});

test("toPiProtocolBinding maps each protocol to pi-ai api/provider", () => {
  assert.deepEqual(toPiProtocolBinding("openai-completions"), {
    api: "openai-completions",
    provider: "openai",
  });
  assert.deepEqual(toPiProtocolBinding("openai-responses"), {
    api: "openai-responses",
    provider: "openai",
  });
  assert.deepEqual(toPiProtocolBinding("anthropic-messages"), {
    api: "anthropic-messages",
    provider: "anthropic",
  });
  assert.deepEqual(toPiProtocolBinding("google-generative-ai"), {
    api: "google-generative-ai",
    provider: "google",
  });
});

test("sanitizeCustomHeaders accepts valid headers, deduplicates case-insensitively, rejects reserved/invalid", () => {
  const ok = sanitizeCustomHeaders({ "X-Title": "Tedcub", "x-trace-id": "abc" });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.headers, { "X-Title": "Tedcub", "x-trace-id": "abc" });

  const dedupe = sanitizeCustomHeaders({ "X-Title": "first", "x-title": "second" });
  assert.deepEqual(dedupe.errors, []);
  assert.deepEqual(dedupe.headers, { "x-title": "second" });

  for (const reserved of [
    "Host",
    "Content-Length",
    "Transfer-Encoding",
    "Connection",
    "Cookie",
    "Authorization",
    "x-api-key",
    "X-Goog-Api-Key",
    "anthropic-version",
  ]) {
    const res = sanitizeCustomHeaders({ [reserved]: "value" });
    assert.equal(Object.keys(res.headers).length, 0, reserved);
    assert.ok(res.errors.length > 0, `reserved header ${reserved} must be rejected`);
    assert.ok(res.errors[0].includes(reserved), "error names the header");
  }

  for (const badValue of ["line1\r\nX-Injected: 1", "line1\nX: 1", "nul\u0000byte", "中文值"]) {
    const res = sanitizeCustomHeaders({ "X-Bad": badValue });
    assert.equal(Object.keys(res.headers).length, 0, `value ${JSON.stringify(badValue)} must be rejected`);
    assert.ok(res.errors.length > 0);
    assert.ok(
      !res.errors.join(" ").includes(badValue),
      "error must never echo the supplied header value",
    );
  }

  for (const badName of ["Bad Header", "X:Injected", "X-中文", ""]) {
    const res = sanitizeCustomHeaders({ [badName]: "v" });
    assert.equal(Object.keys(res.headers).length, 0);
    assert.ok(res.errors.length > 0);
  }
  assert.ok(sanitizeCustomHeaders({ "X-Num": 1 }).errors.length > 0);
  assert.ok(sanitizeCustomHeaders(["not", "an", "object"]).errors.length > 0);
  // Resource limits: too many headers / too long values are rejected without echoing values.
  const many: Record<string, string> = {};
  for (let i = 0; i < 40; i += 1) many[`X-H-${i}`] = "v";
  assert.ok(sanitizeCustomHeaders(many).errors.length > 0);
  const long = sanitizeCustomHeaders({ "X-Long": "a".repeat(9000) });
  assert.ok(long.errors.length > 0);
  assert.ok(!long.errors.join(" ").includes("aaaa"));
});

test("resolveClientHeaders: default Tedcub UA + four CLI-compat presets + explicit User-Agent override", () => {
  const uaOf = (headers: Record<string, string>) =>
    Object.entries(headers).find(([k]) => k.toLowerCase() === "user-agent")?.[1];
  assert.match(uaOf(resolveClientHeaders("default")) || "", /^Tedcub\/\d+\.\d+\.\d+$/);
  assert.equal(uaOf(resolveClientHeaders("claude-code")), "claude-cli/2.1.0 (external, cli)");
  assert.equal(uaOf(resolveClientHeaders("codex-cli")), "codex_cli_rs/0.98.0");
  assert.equal(uaOf(resolveClientHeaders("gemini-cli")), "GeminiCLI/0.1.0");
  // Object form (as consumed by buildPiModel) merges allowed provider.headers.
  const merged = resolveClientHeaders({
    clientCompatibility: "claude-code",
    headers: { "X-Title": "Tedcub", Authorization: "Bearer nope" },
  });
  assert.equal(merged["User-Agent"], "claude-cli/2.1.0 (external, cli)");
  assert.equal(merged["X-Title"], "Tedcub");
  assert.equal(merged.Authorization, undefined, "reserved header must never be merged");
  // Explicit custom User-Agent overrides the preset.
  const custom = resolveClientHeaders({
    clientCompatibility: "codex-cli",
    headers: { "user-agent": "my-agent/1.0", "X-Trace": "t1" },
  });
  assert.equal(uaOf(custom), "my-agent/1.0");
  assert.equal(custom["X-Trace"], "t1");
  // No profile fallback → default UA.
  assert.match(uaOf(resolveClientHeaders(undefined)) || "", /^Tedcub\//);
});

test("normalizeBaseUrlForProtocol: OpenAI keeps/adds /v1, Anthropic strips /v1, Gemini adds /v1beta", () => {
  assert.equal(
    normalizeBaseUrlForProtocol("https://api.openai.com", "openai-completions"),
    "https://api.openai.com/v1",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://api.openai.com/", "openai-responses"),
    "https://api.openai.com/v1",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://gateway.example/openai/v1///", "openai-completions"),
    "https://gateway.example/openai/v1",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://gateway.example/openai", "openai-responses"),
    "https://gateway.example/openai",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://api.anthropic.com/v1/", "anthropic-messages"),
    "https://api.anthropic.com",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://proxy.example/anthropic/v1", "anthropic-messages"),
    "https://proxy.example/anthropic",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://generativelanguage.googleapis.com", "google-generative-ai"),
    "https://generativelanguage.googleapis.com/v1beta",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://generativelanguage.googleapis.com/v1beta/", "google-generative-ai"),
    "https://generativelanguage.googleapis.com/v1beta",
  );
  assert.equal(
    normalizeBaseUrlForProtocol("https://generativelanguage.googleapis.com", "google-generative-ai", "v1"),
    "https://generativelanguage.googleapis.com/v1",
  );
  assert.equal(normalizeBaseUrlForProtocol("", "openai-completions"), "");
  for (const bad of ["ftp://example.com/v1", "file:///etc/passwd", "javascript:alert(1)", "not a url"]) {
    assert.throws(() => normalizeBaseUrlForProtocol(bad, "openai-completions"), /Base URL/);
  }
});

test("buildPiModel: four protocols map api/provider/baseUrl, metadata overrides and resolved headers", () => {
  const base = {
    baseUrl: "https://gateway.example/v1/",
    model: "gpt-x",
    apiKey: "sk-must-not-appear-in-model",
  };

  const chat = buildPiModel({ ...base, apiProtocol: "openai-completions" }) as any;
  assert.equal(chat.api, "openai-completions");
  assert.equal(chat.provider, "openai");
  assert.equal(chat.baseUrl, "https://gateway.example/v1");
  assert.equal(chat.reasoning, false);
  assert.equal(chat.contextWindow, 128000);
  assert.equal(chat.maxTokens, 8192);
  assert.deepEqual(chat.input, ["text"]);
  assert.equal(chat.maxTokens === 4096, false, "must no longer hardcode 4096 output tokens");
  assert.match(chat.headers["User-Agent"], /^Tedcub\//);
  assert.equal(JSON.stringify(chat).includes(base.apiKey), false);

  const responses = buildPiModel({ ...base, apiProtocol: "openai-responses" }) as any;
  assert.equal(responses.api, "openai-responses");
  assert.equal(responses.provider, "openai");
  assert.equal(responses.baseUrl, "https://gateway.example/v1");

  const anthropic = buildPiModel({
    ...base,
    apiProtocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-x",
    apiVersion: "2024-10-22",
    clientCompatibility: "claude-code",
  }) as any;
  assert.equal(anthropic.api, "anthropic-messages");
  assert.equal(anthropic.provider, "anthropic");
  assert.equal(anthropic.baseUrl, "https://api.anthropic.com");
  assert.equal(anthropic.headers["anthropic-version"], "2024-10-22");
  assert.equal(anthropic.headers["User-Agent"], "claude-cli/2.1.0 (external, cli)");
  // Default Anthropic version is not forced into model headers (SDK already defaults to 2023-06-01).
  const anthropicDefault = buildPiModel({
    ...base,
    apiProtocol: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    model: "claude-x",
  }) as any;
  assert.equal(anthropicDefault.headers["anthropic-version"], undefined);

  const gemini = buildPiModel({
    ...base,
    apiProtocol: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/",
    model: "gemini-x",
    clientCompatibility: "gemini-cli",
  }) as any;
  assert.equal(gemini.api, "google-generative-ai");
  assert.equal(gemini.provider, "google");
  assert.equal(gemini.baseUrl, "https://generativelanguage.googleapis.com/v1beta");
  assert.equal(gemini.headers["User-Agent"], "GeminiCLI/0.1.0");

  const withMeta = buildPiModel({
    ...base,
    apiProtocol: "openai-completions",
    reasoningLevel: "high",
    clientCompatibility: "codex-cli",
    headers: { "X-Title": "Tedcub", "User-Agent": "override-agent/2.0" },
    modelMetadata: {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true },
      "other": { contextWindow: 999999 },
    },
  }) as any;
  assert.equal(withMeta.reasoning, true);
  assert.equal(withMeta.contextWindow, 64000);
  assert.equal(withMeta.maxTokens, 2048);
  assert.equal(withMeta.headers["User-Agent"], "override-agent/2.0");
  assert.equal(withMeta.headers["X-Title"], "Tedcub");
  assert.equal(withMeta.id, "gpt-x");
  assert.equal(withMeta.name, "gpt-x");

  const noBase = buildPiModel({
    apiProtocol: "anthropic-messages",
    baseUrl: "",
    model: "claude-x",
  }) as any;
  assert.equal(noBase.baseUrl, "https://api.anthropic.com");
  const noBaseGemini = buildPiModel({
    apiProtocol: "google-generative-ai",
    baseUrl: "",
    model: "gemini-x",
  }) as any;
  assert.equal(noBaseGemini.baseUrl, "https://generativelanguage.googleapis.com/v1beta");
});

// ---------------------------------------------------------------------------
// Model discovery (local mock HTTP server + injected fetch)
// ---------------------------------------------------------------------------

test("discovery: OpenAI Chat & Responses call <root>/models with Bearer auth, UA and parse data", async () => {
  const server = await startMockServer((_req, res) => {
    sendJson(res, 200, {
      object: "list",
      data: [
        { id: "gpt-a" },
        { id: "gpt-b", name: "GPT B", context_length: 32000, max_output_tokens: 1000 },
      ],
    });
  });
  try {
    for (const protocol of ["openai-completions", "openai-responses"] as const) {
      const result = await discoverModels({
        apiProtocol: protocol,
        baseUrl: server.baseUrl,
        apiKey: "sk-openai-secret",
        clientCompatibility: "codex-cli",
        headers: { "X-Title": "Tedcub-Test" },
      });
      assert.equal(result.endpoint, `${server.baseUrl}/v1/models`);
      assert.deepEqual(
        result.models.map((m) => m.id),
        ["gpt-a", "gpt-b"],
      );
      assert.equal(result.models[1].name, "GPT B");
      assert.equal(result.models[1].contextWindow, 32000);
      assert.equal(result.models[1].maxTokens, 1000);
    }
    assert.equal(server.requests.length, 2);
    for (const req of server.requests) {
      assert.equal(req.method, "GET");
      assert.equal(req.url, "/v1/models");
      assert.equal(req.headers.authorization, "Bearer sk-openai-secret");
      assert.equal(req.headers["user-agent"], "codex_cli_rs/0.98.0");
      assert.equal(req.headers["x-title"], "Tedcub-Test");
    }
    assert.equal(JSON.stringify(server.requests).includes("sk-openai-secret"), true); // sent to upstream only
  } finally {
    await server.close();
  }
});

test("discovery: Anthropic uses x-api-key + anthropic-version and paginates with after_id", async () => {
  const seenAfterIds: string[] = [];
  const server = await startMockServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    assert.equal(url.pathname, "/v1/models");
    assert.equal(url.searchParams.get("limit"), "1000");
    const afterId = url.searchParams.get("after_id");
    if (afterId) seenAfterIds.push(afterId);
    if (!afterId) {
      sendJson(res, 200, {
        data: [{ id: "model-a", display_name: "Model A" }],
        has_more: true,
        last_id: "model-a",
      });
    } else {
      sendJson(res, 200, {
        data: [{ id: "model-b", display_name: "Model B" }],
        has_more: false,
      });
    }
  });
  try {
    const result = await discoverModels({
      apiProtocol: "anthropic-messages",
      baseUrl: `${server.baseUrl}/v1/`,
      apiKey: "sk-ant-secret",
    });
    assert.equal(result.endpoint, `${server.baseUrl}/v1/models?limit=1000`);
    assert.deepEqual(
      result.models.map((m) => m.id),
      ["model-a", "model-b"],
    );
    assert.equal(result.models[0].name, "Model A");
    assert.deepEqual(seenAfterIds, ["model-a"]);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[0].url, "/v1/models?limit=1000");
    assert.equal(server.requests[1].url, "/v1/models?limit=1000&after_id=model-a");
    for (const req of server.requests) {
      assert.equal(req.headers["x-api-key"], "sk-ant-secret");
      assert.equal(req.headers["anthropic-version"], "2023-06-01");
      assert.equal(req.headers.authorization, undefined);
      assert.match(String(req.headers["user-agent"]), /^Tedcub\//);
    }

    // Explicit apiVersion override reaches the anthropic-version header.
    await discoverModels({
      apiProtocol: "anthropic-messages",
      baseUrl: server.baseUrl,
      apiKey: "sk-ant-secret",
      apiVersion: "2024-01-01",
    });
    const last = server.requests[server.requests.length - 1];
    assert.equal(last.headers["anthropic-version"], "2024-01-01");
  } finally {
    await server.close();
  }
});

test("discovery: Gemini strips models/ prefix, filters supportedGenerationMethods, paginates pageToken", async () => {
  const server = await startMockServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    assert.equal(url.pathname, "/v1beta/models");
    assert.equal(url.searchParams.get("pageSize"), "1000");
    if (!url.searchParams.get("pageToken")) {
      sendJson(res, 200, {
        models: [
          {
            name: "models/gemini-a",
            displayName: "Gemini A",
            inputTokenLimit: 1000000,
            outputTokenLimit: 65536,
            supportedGenerationMethods: ["generateContent", "countTokens"],
          },
          {
            name: "models/embed-only",
            supportedGenerationMethods: ["embedContent", "batchEmbedContents"],
          },
          // No supportedGenerationMethods → kept (we only filter arrays that exist).
          { name: "models/gemini-b" },
        ],
        nextPageToken: "page-2-token",
      });
    } else {
      sendJson(res, 200, {
        models: [
          { name: "models/gemini-c", supportedGenerationMethods: ["generateContent"] },
        ],
      });
    }
  });
  try {
    const result = await discoverModels({
      apiProtocol: "google-generative-ai",
      baseUrl: server.baseUrl,
      apiKey: "gem-key-secret",
      clientCompatibility: "gemini-cli",
    });
    assert.equal(result.endpoint, `${server.baseUrl}/v1beta/models?pageSize=1000`);
    assert.deepEqual(
      result.models.map((m) => m.id),
      ["gemini-a", "gemini-b", "gemini-c"],
    );
    assert.equal(result.models[0].name, "Gemini A");
    assert.equal(result.models[0].contextWindow, 1000000);
    assert.equal(result.models[0].maxTokens, 65536);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[0].url, "/v1beta/models?pageSize=1000");
    assert.equal(
      server.requests[1].url,
      "/v1beta/models?pageSize=1000&pageToken=page-2-token",
    );
    for (const req of server.requests) {
      assert.equal(req.headers["x-goog-api-key"], "gem-key-secret");
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.headers["user-agent"], "GeminiCLI/0.1.0");
    }
  } finally {
    await server.close();
  }
});

test("discovery: status mapping and sanitized errors never leak key or header values", async () => {
  let status = 401;
  const server = await startMockServer((_req, res) => {
    sendJson(res, status, {
      error: "upstream says sk-discovery-secret-123 and header-secret-456 are invalid",
    });
  });
  try {
    const cases: Array<[number, ModelDiscoveryError["code"]]> = [
      [401, "unauthorized"],
      [403, "unauthorized"],
      [404, "unsupported"],
      [405, "unsupported"],
      [429, "rate_limited"],
      [500, "invalid_response"],
      [400, "invalid_response"],
    ];
    for (const [httpStatus, code] of cases) {
      status = httpStatus;
      const err = await expectDiscoveryError(
        discoverModels({
          apiProtocol: "openai-completions",
          baseUrl: server.baseUrl,
          apiKey: "sk-discovery-secret-123",
          headers: { "X-Trace-Secret": "header-secret-456" },
        }),
        code,
        httpStatus,
      );
      assert.equal(err.message.includes("sk-discovery-secret-123"), false);
      assert.equal(err.message.includes("header-secret-456"), false);
      assert.equal(JSON.stringify({ message: err.message, code: err.code, status: err.status }).includes("secret"), false);
    }
  } finally {
    await server.close();
  }
});

test("discovery: invalid JSON → invalid_response; timeout → network; fetch failure → network; reserved headers never sent", async () => {
  const invalidJsonServer = await startMockServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("this is not json");
  });
  const hangingServer = await startMockServer(() => {
    // Intentionally never respond; the discovery timeout must abort it.
  });
  try {
    await expectDiscoveryError(
      discoverModels({
        apiProtocol: "openai-completions",
        baseUrl: invalidJsonServer.baseUrl,
        apiKey: "k",
      }),
      "invalid_response",
    );

    const startedAt = Date.now();
    const timeoutErr = await expectDiscoveryError(
      discoverModels({
        apiProtocol: "anthropic-messages",
        baseUrl: hangingServer.baseUrl,
        apiKey: "k",
        timeoutMs: 80,
      }),
      "network",
    );
    assert.ok(Date.now() - startedAt < 5000, "timeout must abort promptly");
    assert.match(timeoutErr.message, /timed out/i);

    // An injected fetchImpl that ignores AbortSignal must still respect the total timeout.
    const hangingFetch = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const injectedTimeout = await expectDiscoveryError(
      discoverModels({
        apiProtocol: "openai-completions",
        baseUrl: "https://hanging.example/v1",
        apiKey: "sk-timeout-secret",
        timeoutMs: 40,
        fetchImpl: hangingFetch,
      }),
      "network",
    );
    assert.match(injectedTimeout.message, /timed out/i);
    assert.equal(injectedTimeout.message.includes("sk-timeout-secret"), false);

    let fetchCalled = false;
    const failingFetch = (async () => {
      fetchCalled = true;
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const networkErr = await expectDiscoveryError(
      discoverModels({
        apiProtocol: "openai-completions",
        baseUrl: "https://unreachable.example/v1",
        apiKey: "sk-network-secret",
        fetchImpl: failingFetch,
      }),
      "network",
    );
    assert.equal(fetchCalled, true);
    assert.equal(networkErr.message.includes("sk-network-secret"), false);

    let reservedFetchCalled = false;
    const guardFetch = (async () => {
      reservedFetchCalled = true;
      throw new Error("must not be called");
    }) as unknown as typeof fetch;
    const reservedErr = await expectDiscoveryError(
      discoverModels({
        apiProtocol: "openai-completions",
        baseUrl: "https://unreachable.example/v1",
        apiKey: "sk-reserved-secret",
        headers: { Host: "evil.example", "X-Bad": "a\r\nb" },
        fetchImpl: guardFetch,
      }),
      "invalid_response",
    );
    assert.equal(reservedFetchCalled, false, "invalid headers are rejected before any network call");
    assert.equal(reservedErr.message.includes("sk-reserved-secret"), false);
    assert.equal(reservedErr.message.includes("evil.example"), false);

    // Injected fetch: asserts exact URLs & auth headers for all four protocols without any network.
    const seen: Array<{ url: string; auth?: string; apiKey?: string; goog?: string; ua?: string }> = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({
        url,
        auth: headers.Authorization,
        apiKey: headers["x-api-key"],
        goog: headers["x-goog-api-key"],
        ua: headers["User-Agent"],
      });
      if (url.includes("anthropic")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200 });
      if (url.includes("googleapis")) return new Response(JSON.stringify({ models: [] }), { status: 200 });
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const inputs: DiscoverModelsInput[] = [
      { apiProtocol: "openai-completions", baseUrl: "https://api.openai.com", apiKey: "k1" },
      { apiProtocol: "openai-responses", baseUrl: "https://api.openai.com/v1", apiKey: "k2" },
      { apiProtocol: "anthropic-messages", baseUrl: "https://api.anthropic.com", apiKey: "k3" },
      {
        apiProtocol: "google-generative-ai",
        baseUrl: "https://generativelanguage.googleapis.com",
        apiKey: "k4",
      },
    ];
    for (const input of inputs) await discoverModels({ ...input, fetchImpl: fakeFetch });
    assert.deepEqual(
      seen.map((s) => s.url),
      [
        "https://api.openai.com/v1/models",
        "https://api.openai.com/v1/models",
        "https://api.anthropic.com/v1/models?limit=1000",
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      ],
    );
    assert.equal(seen[0].auth, "Bearer k1");
    assert.equal(seen[1].auth, "Bearer k2");
    assert.equal(seen[2].apiKey, "k3");
    assert.equal(seen[2].auth, undefined);
    assert.equal(seen[3].goog, "k4");
    assert.equal(seen[3].auth, undefined);
    for (const s of seen.slice(0, 2)) assert.match(s.ua || "", /^Tedcub\//);
  } finally {
    await invalidJsonServer.close();
    await hangingServer.close();
  }
});

// ---------------------------------------------------------------------------
// Engine: persistence, key lifecycle, fallback gating, truncation
// ---------------------------------------------------------------------------

test("engine: connection fields round-trip through updateProviderModule → snapshot → bootstrap → runtime", async () => {
  const tmp = makeTempDataDir("tedcub-gw-roundtrip-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);

    const applied = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "gpt-x",
      baseUrl: "https://api.example.com/v1/",
      apiKey: "sk-roundtrip-999",
      models: ["gpt-x", "gpt-y"],
      apiProtocol: "openai-responses",
      apiVersion: "2025-03-01",
      clientCompatibility: "codex-cli",
      headers: { "X-Title": "Tedcub-Test", "X-Secret-Value": "header-secret-roundtrip" },
      reasoningLevel: "low",
      modelMetadata: { "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true } },
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.module?.apiProtocol, "openai-responses");

    const pub = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(pub);
    assert.equal(pub.apiProtocol, "openai-responses");
    assert.equal(pub.apiVersion, "2025-03-01");
    assert.equal(pub.clientCompatibility, "codex-cli");
    assert.deepEqual([...(pub.headerNames ?? [])].sort(), ["X-Secret-Value", "X-Title"]);
    assert.equal(pub.reasoningLevel, "low");
    assert.deepEqual(pub.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true },
    });
    const pubJson = JSON.stringify(pub);
    assert.equal(pubJson.includes("sk-roundtrip-999"), false, "public state must never echo the API key");
    assert.equal(pubJson.includes("header-secret-roundtrip"), false, "public state must never echo header values");
    assert.equal(pubJson.includes('"headers"'), false);

    const llmPub = engine.getLlmPublicConfig();
    assert.equal(llmPub.mode, "openai-compatible");
    assert.equal(llmPub.apiProtocol, "openai-responses");
    assert.equal(llmPub.apiVersion, "2025-03-01");
    assert.equal(llmPub.clientCompatibility, "codex-cli");
    assert.equal(llmPub.reasoningLevel, "low");
    assert.deepEqual(llmPub.headerNames.sort(), ["X-Secret-Value", "X-Title"]);
    assert.deepEqual(llmPub.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true },
    });
    const llmJson = JSON.stringify(llmPub);
    assert.equal(llmJson.includes("sk-roundtrip-999"), false);
    assert.equal(llmJson.includes("header-secret-roundtrip"), false);
    assert.equal(llmPub.hasApiKey, true);

    const slot = engine.getPersistedModulesSnapshot()["openai-compatible"];
    assert.ok(slot);
    assert.equal(slot.enabled, true);
    assert.equal(slot.apiProtocol, "openai-responses");
    assert.equal(slot.apiVersion, "2025-03-01");
    assert.equal(slot.clientCompatibility, "codex-cli");
    assert.equal(slot.reasoningLevel, "low");
    assert.equal(slot.headers?.["X-Title"], "Tedcub-Test");
    assert.deepEqual(slot.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true },
    });

    const runtime = await engine.resolveTurnLlmConfig();
    assert.equal(runtime.mode, "openai-compatible");
    assert.equal(runtime.apiProtocol, "openai-responses");
    assert.equal(runtime.apiVersion, "2025-03-01");
    assert.equal(runtime.clientCompatibility, "codex-cli");
    assert.equal(runtime.reasoningLevel, "low");
    assert.equal(runtime.headers?.["X-Secret-Value"], "header-secret-roundtrip");
    const piModel = buildPiModel(runtime) as any;
    assert.equal(piModel.api, "openai-responses");
    assert.equal(piModel.provider, "openai");
    assert.equal(piModel.baseUrl, "https://api.example.com/v1");
    assert.equal(piModel.reasoning, true);
    assert.equal(piModel.contextWindow, 64000);
    assert.equal(piModel.maxTokens, 2048);
    assert.equal(piModel.headers["User-Agent"], "codex_cli_rs/0.98.0");
    assert.equal(piModel.headers["X-Title"], "Tedcub-Test");

    // A fresh engine hydrated only from the persisted snapshot must reproduce everything.
    const engine2 = makeEngine(kernel, {
      mode: "openai-compatible",
      apiProtocol: "openai-responses",
      apiVersion: "2025-03-01",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-roundtrip-999",
      model: "gpt-x",
    });
    await engine2.bootstrapEnabledModules({ "openai-compatible": slot }, null);
    const pub2 = engine2.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(pub2);
    assert.equal(pub2.enabled, true);
    assert.equal(pub2.apiProtocol, "openai-responses");
    assert.equal(pub2.apiVersion, "2025-03-01");
    assert.equal(pub2.clientCompatibility, "codex-cli");
    assert.deepEqual([...(pub2.headerNames ?? [])].sort(), ["X-Secret-Value", "X-Title"]);
    assert.equal(pub2.reasoningLevel, "low");
    assert.deepEqual(pub2.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048, reasoning: true },
    });
    const runtime2 = await engine2.resolveTurnLlmConfig();
    assert.equal(runtime2.apiProtocol, "openai-responses");
    assert.equal(runtime2.apiVersion, "2025-03-01");
    assert.equal(runtime2.clientCompatibility, "codex-cli");
    assert.equal(runtime2.headers?.["X-Title"], "Tedcub-Test");
    assert.equal(runtime2.reasoningLevel, "low");
    const slot2 = engine2.getPersistedModulesSnapshot()["openai-compatible"];
    assert.ok(slot2);
    assert.deepEqual(slot2.headers, slot.headers);
    assert.equal(slot2.apiKey, "sk-roundtrip-999");
    assert.deepEqual(slot2.modelMetadata, slot.modelMetadata);
    const piModel2 = buildPiModel(runtime2) as any;
    assert.equal(piModel2.api, "openai-responses");
    assert.equal(piModel2.maxTokens, 2048);
    assert.equal(piModel2.headers["X-Secret-Value"], "header-secret-roundtrip");
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: updateProviderModule key lifecycle — same-origin keeps key, origin/protocol change revokes it, clearApiKey clears", async () => {
  const tmp = makeTempDataDir("tedcub-gw-keys-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const slotOf = () => engine.getPersistedModulesSnapshot()["openai-compatible"];

    let res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "gpt-a",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-lifecycle-1",
      apiProtocol: "openai-completions",
      models: ["gpt-a"],
    });
    assert.equal(res.applied, true);
    assert.equal(engine.getLlmPublicConfig().mode, "openai-compatible");

    // Same-origin path change with apiKey omitted retains the stored key.
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://api.example.com/v2",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.apiKey, "sk-lifecycle-1");
    assert.equal(slotOf()?.baseUrl, "https://api.example.com/v2");

    // Protocol change with apiKey omitted must never reuse the old key.
    res = await engine.updateProviderModule("openai-compatible", {
      apiProtocol: "anthropic-messages",
    });
    assert.equal(res.applied, false);
    assert.match(res.warning || "", /API Key/);
    let slot = slotOf();
    assert.equal(slot?.enabled, false);
    assert.equal(slot?.apiKey, undefined);
    assert.equal(slot?.apiProtocol, "anthropic-messages");
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");

    // Re-enable with an explicit new key on the new protocol.
    res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      apiProtocol: "anthropic-messages",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-lifecycle-2",
      defaultModel: "claude-x",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.apiKey, "sk-lifecycle-2");
    const runtime2 = await engine.resolveTurnLlmConfig();
    assert.equal(runtime2.apiProtocol, "anthropic-messages");
    const model2 = buildPiModel(runtime2) as any;
    assert.equal(model2.baseUrl, "https://api.example.com");
    assert.equal(model2.provider, "anthropic");

    // Different origin with apiKey omitted: revoked, slot saved disabled, active switched away.
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://other.example.com/v1",
    });
    assert.equal(res.applied, false);
    slot = slotOf();
    assert.equal(slot?.enabled, false);
    assert.equal(slot?.apiKey, undefined);
    assert.equal(slot?.baseUrl, "https://other.example.com/v1");
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");
    assert.equal(engine.getLlmPublicConfig().mode, "demo");

    // Re-enable on the new origin with a fresh key, then explicitly clear it.
    res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "https://other.example.com/v1",
      apiKey: "sk-lifecycle-3",
    });
    assert.equal(res.applied, true);
    const lastWorkingEvents: Array<{ mode: string } | null> = [];
    engine.setOnLastWorkingChanged((route) => lastWorkingEvents.push(route));

    res = await engine.updateProviderModule("openai-compatible", { clearApiKey: true });
    assert.equal(res.applied, false);
    slot = slotOf();
    assert.equal(slot?.enabled, false);
    assert.equal(slot?.apiKey, undefined);
    const pub = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.equal(pub?.hasApiKey, false);
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);

    // clearApiKey on loopback keeps the keyless local endpoint usable and stores apiKey "".
    res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "http://127.0.0.1:1234/v1",
      apiKey: "sk-local-placeholder",
      defaultModel: "local-model",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.apiKey, "sk-local-placeholder");
    res = await engine.updateProviderModule("openai-compatible", { clearApiKey: true });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.enabled, true);
    assert.equal(slotOf()?.apiKey, undefined);
    assert.equal(engine.getLlmPublicConfig().mode, "openai-compatible");
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);
    const localRuntime = await engine.resolveTurnLlmConfig();
    assert.equal(localRuntime.apiKey, "local-no-key");
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: updateLlmConfig persists four-protocol fields and enforces the same key lifecycle", async () => {
  const tmp = makeTempDataDir("tedcub-gw-llmconfig-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const slotOf = () => engine.getPersistedModulesSnapshot()["openai-compatible"];

    let res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://api.llm.example/v1",
      apiKey: "sk-llm-1",
      model: "gpt-llm",
      apiProtocol: "openai-responses",
      apiVersion: "2025-04-01",
      clientCompatibility: "claude-code",
      headers: { "X-Client-Trace": "trace-secret-1" },
      reasoningLevel: "medium",
      modelMetadata: { "gpt-llm": { maxTokens: 4096, contextWindow: 100000, reasoning: true } },
    });
    assert.equal(res.applied, true);
    let pub = engine.getLlmPublicConfig();
    assert.equal(pub.mode, "openai-compatible");
    assert.equal(pub.apiProtocol, "openai-responses");
    assert.equal(pub.apiVersion, "2025-04-01");
    assert.equal(pub.clientCompatibility, "claude-code");
    assert.equal(pub.reasoningLevel, "medium");
    assert.deepEqual(pub.headerNames, ["X-Client-Trace"]);
    assert.deepEqual(pub.modelMetadata, {
      "gpt-llm": { maxTokens: 4096, contextWindow: 100000, reasoning: true },
    });
    assert.equal(JSON.stringify(pub).includes("trace-secret-1"), false);
    assert.equal(JSON.stringify(pub).includes("sk-llm-1"), false);
    let slot = slotOf();
    assert.equal(slot?.apiProtocol, "openai-responses");
    assert.equal(slot?.apiVersion, "2025-04-01");
    assert.equal(slot?.clientCompatibility, "claude-code");
    assert.equal(slot?.reasoningLevel, "medium");
    assert.equal(slot?.headers?.["X-Client-Trace"], "trace-secret-1");
    const model = buildPiModel(await engine.resolveTurnLlmConfig()) as any;
    assert.equal(model.api, "openai-responses");
    assert.equal(model.baseUrl, "https://api.llm.example/v1");
    assert.equal(model.maxTokens, 4096);
    assert.equal(model.contextWindow, 100000);
    assert.equal(model.reasoning, true);
    assert.equal(model.headers["User-Agent"], "claude-cli/2.1.0 (external, cli)");

    // Origin change without a new key is rejected and the old saved config stays untouched.
    res = await engine.updateLlmConfig({ mode: "openai-compatible", baseUrl: "https://evil.example/v1" });
    assert.equal(res.applied, false);
    assert.match(res.warning || "", /API Key/);
    assert.equal(engine.getLlmPublicConfig().baseUrl, "https://api.llm.example/v1");
    assert.equal(engine.getLlmPublicConfig().hasApiKey, true);

    // Protocol change without a new key is rejected too.
    res = await engine.updateLlmConfig({ mode: "openai-compatible", apiProtocol: "anthropic-messages" });
    assert.equal(res.applied, false);

    // Same-origin path change keeps the key and updates persisted fields.
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://api.llm.example/v2",
      apiProtocol: "google-generative-ai",
      apiKey: "sk-llm-2",
      model: "gemini-x",
    });
    assert.equal(res.applied, true);
    slot = slotOf();
    assert.equal(slot?.apiKey, "sk-llm-2");
    assert.equal(slot?.apiProtocol, "google-generative-ai");
    assert.equal(slot?.apiVersion, "2025-04-01", "unspecified fields remain intact");
    const geminiModel = buildPiModel(await engine.resolveTurnLlmConfig()) as any;
    assert.equal(geminiModel.provider, "google");
    assert.equal(geminiModel.baseUrl, "https://api.llm.example/v2");

    // Clearing on a remote endpoint succeeds as a clear command: the stored key is removed,
    // the slot is disabled and the active runtime moves away from the keyless endpoint.
    res = await engine.updateLlmConfig({ mode: "openai-compatible", clearApiKey: true });
    assert.equal(res.applied, true);
    assert.match(res.warning || "", /API Key 已清除/);
    assert.equal(slotOf()?.apiKey, undefined);
    assert.equal(slotOf()?.enabled, false);
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");

    // Clearing on a loopback endpoint succeeds and stores apiKey "".
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "http://127.0.0.1:4321/v1",
      apiKey: "sk-local-old",
      model: "local-x",
      apiProtocol: "openai-completions",
    });
    assert.equal(res.applied, true);
    slot = slotOf();
    assert.equal(slot?.apiKey, "sk-local-old");
    res = await engine.updateLlmConfig({ mode: "openai-compatible", clearApiKey: true });
    assert.equal(res.applied, true);
    slot = slotOf();
    assert.equal(slot?.enabled, true);
    assert.equal(slot?.apiKey, undefined);
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);

    // Headers sanitization rejects reserved/CRLF headers without echoing values.
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      headers: { Authorization: "Bearer secret-header-value" },
    });
    assert.equal(res.applied, false);
    assert.equal(JSON.stringify(res).includes("secret-header-value"), false);
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: disabled modules are never reported or resolved as fallback; invalid enable clears fallback/lastWorking", async () => {
  const tmp = makeTempDataDir("tedcub-gw-fallback-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const room = kernel.createRoom({ name: "FallbackRoom", kind: "direct" });
    const resolve = (): Promise<{ config: { mode: string; model?: string } } | null> =>
      (
        engine as unknown as {
          resolveFallbackCandidate(
            roomId: string,
            excludeModes: Set<EngineMode>,
          ): Promise<{ config: { mode: string; model?: string } } | null>;
        }
      ).resolveFallbackCandidate(room.id, new Set<EngineMode>());

    // Enable the standalone Model API and pin it as fallback + last-working.
    let res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "gpt-fallback",
      baseUrl: "https://api.fallback.example/v1",
      apiKey: "sk-fallback-1",
      apiProtocol: "openai-completions",
      models: ["gpt-fallback"],
    });
    assert.equal(res.applied, true);
    const pinned = await engine.setFallbackModule("openai-compatible");
    assert.equal(pinned.applied, true);
    (
      engine as unknown as { recordLastWorkingRoute: (mode: EngineMode, model: string) => void }
    ).recordLastWorkingRoute("openai-compatible", "gpt-fallback");
    assert.equal(engine.getFallbackStatus().effectiveModuleId, "openai-compatible");
    assert.equal(engine.getFallbackStatus().lastWorking?.mode, "openai-compatible");
    const picked = await resolve();
    assert.equal(picked?.config.mode, "openai-compatible");
    assert.equal(picked?.config.model, "gpt-fallback");

    // Changing origin with no key disables the slot and must purge fallback + lastWorking,
    // switch the active route away from the old endpoint, and stop offering it as fallback.
    const lastWorkingEvents: Array<{ mode: string } | null> = [];
    engine.setOnLastWorkingChanged((route) => lastWorkingEvents.push(route));
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://changed.example.org/v1",
    });
    assert.equal(res.applied, false);
    assert.equal(engine.getPersistedFallbackConfig().fallbackModule, null);
    assert.equal(engine.getPersistedFallbackConfig().lastWorking, null);
    assert.ok(lastWorkingEvents.some((ev) => ev === null), "clearing lastWorking notifies persistence");
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");
    const status = engine.getFallbackStatus();
    assert.equal(status.configuredModuleId, null);
    assert.equal(status.lastWorking, null);
    assert.equal(status.effectiveModuleId, null);
    assert.equal(status.effectiveReason, "none");
    assert.equal(await resolve(), null);

    // Even stale in-memory pointers to a disabled module must not make it fallback-eligible.
    const internal = engine as unknown as {
      fallbackModuleId: EngineMode | null;
      lastWorkingRoute: { mode: EngineMode; model: string; updatedAt: string } | null;
    };
    internal.fallbackModuleId = "openai-compatible";
    internal.lastWorkingRoute = {
      mode: "openai-compatible",
      model: "gpt-fallback",
      updatedAt: new Date().toISOString(),
    };
    const staleStatus = engine.getFallbackStatus();
    assert.equal(staleStatus.configuredModuleId, null);
    assert.equal(staleStatus.lastWorking, null);
    assert.equal(staleStatus.effectiveModuleId, null);
    assert.equal(await resolve(), null);
    internal.fallbackModuleId = null;
    internal.lastWorkingRoute = null;
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: discoverModels reuses saved key only for unchanged connection and refuses reuse after change", async () => {
  const tmp = makeTempDataDir("tedcub-gw-discover-");
  const server = await startMockServer((_req, res) => {
    sendJson(res, 200, { data: [{ id: "model-1" }, { id: "model-2" }] });
  });
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);

    // Loopback endpoint with no saved key: discovery is allowed without credentials.
    const loopbackResult = await engine.discoverModels({
      apiProtocol: "openai-completions",
      baseUrl: server.baseUrl,
      apiKey: "",
    });
    assert.deepEqual(
      loopbackResult.models.map((m) => m.id),
      ["model-1", "model-2"],
    );
    assert.equal(server.requests[0].headers.authorization, undefined);

    // Save credentials for the mock endpoint under a `/v1` base URL.
    const res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "model-1",
      baseUrl: `${server.baseUrl}/v1`,
      apiKey: "sk-saved-discovery-key",
      apiProtocol: "openai-completions",
    });
    assert.equal(res.applied, true);

    // Unchanged connection reuses the saved key.
    await engine.discoverModels({});
    let last = server.requests[server.requests.length - 1];
    assert.equal(last.headers.authorization, "Bearer sk-saved-discovery-key");

    // Base URL path change with apiKey omitted: refuse to reuse the saved key.
    const changedUrlErr = await expectDiscoveryError(
      engine.discoverModels({ baseUrl: `${server.baseUrl}/other` }),
      "unauthorized",
    );
    assert.match(changedUrlErr.message, /API Key/);
    assert.equal(changedUrlErr.message.includes("sk-saved-discovery-key"), false);

    // Protocol change with apiKey omitted: refuse to reuse the saved key.
    const changedProtocolErr = await expectDiscoveryError(
      engine.discoverModels({ apiProtocol: "openai-responses" }),
      "unauthorized",
    );
    assert.equal(changedProtocolErr.message.includes("sk-saved-discovery-key"), false);

    // Explicit new key after a change is used (and not echoed back).
    const before = server.requests.length;
    const okResult = await engine.discoverModels({
      baseUrl: server.baseUrl,
      apiProtocol: "openai-responses",
      apiKey: "sk-new-discovery-key",
    });
    assert.equal(server.requests.length, before + 1);
    const changedReq = server.requests[server.requests.length - 1];
    assert.equal(changedReq.headers.authorization, "Bearer sk-new-discovery-key");
    assert.equal(JSON.stringify(okResult).includes("sk-new-discovery-key"), false);

    // Non-loopback endpoint without any key is rejected before any network call.
    const requireKeyErr = await expectDiscoveryError(
      engine.discoverModels({
        apiProtocol: "openai-completions",
        baseUrl: "https://api.remote.example/v1",
        apiKey: "",
      }),
      "unauthorized",
    );
    assert.match(requireKeyErr.message, /API Key/);
  } finally {
    await server.close();
    cleanupDir(tmp);
  }
});

test("channel-health: any executed tool blocks fallback; truncation never falls back or probes", () => {
  const monitor = new ChannelHealthMonitor();
  const base = {
    mode: "openai-compatible" as const,
    error: "fetch failed",
    aborted: false,
    timedOut: false,
    permissionDenied: false,
    streamedChars: 0,
    executedToolsCount: 0,
    sameChannelRetried: false,
    sameChannelRetryCount: 0,
  };
  // Without tools and after retries are exhausted, a transient blip may still fall back.
  const allowed = monitor.decideFallbackAction({ ...base, sameChannelRetryCount: 5 });
  assert.equal(allowed.allowFallback, true);
  assert.equal(allowed.temporaryOnly, true);

  // Hard-unavailable errors used to fall back unconditionally; with executed tools they must not.
  for (const error of ["401 unauthorized", "fetch failed", "turn timed out after 10s"]) {
    const decision = monitor.decideFallbackAction({
      ...base,
      error,
      timedOut: error.includes("timed out"),
      executedToolsCount: 1,
      sameChannelRetryCount: 5,
    });
    assert.equal(decision.allowFallback, false, error);
    assert.equal(decision.retrySameChannelFirst, false, error);
    assert.equal(decision.temporaryOnly, false, error);
    assert.equal(decision.reason, "tools_executed", error);
  }

  // Truncated output is explicitly non-fallback and never asks for same-channel probes.
  const truncated = monitor.decideFallbackAction({
    ...base,
    error: "模型回复达到 max_tokens 输出上限被截断（stopReason=length）",
    truncated: true,
    sameChannelRetryCount: 5,
  });
  assert.equal(truncated.allowFallback, false);
  assert.equal(truncated.retrySameChannelFirst, false);
  assert.equal(truncated.reason, "output_truncated");
});

test("engine: stopReason=length keeps partial text, appends a visible warning, sets runError and records no channel failure", async () => {
  const tmp = makeTempDataDir("tedcub-gw-length-");
  const originalPrompt = Agent.prototype.prompt;
  const observed: { thinkingLevel?: string } = {};
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      observed.thinkingLevel = (this.state as unknown as { thinkingLevel?: string }).thinkingLevel;
      const assistant = {
        role: "assistant",
        content: [{ type: "text", text: "PARTIAL_ANSWER_BEFORE_TRUNCATION" }],
        api: "openai-completions",
        provider: "openai",
        model: "test-model",
        usage: {
          input: 10,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 15,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "length",
        timestamp: Date.now(),
      };
      this.state.messages = [...this.state.messages, assistant as any];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    let res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: "https://api.length.example/v1",
      apiKey: "sk-length-test",
      apiProtocol: "openai-completions",
      reasoningLevel: "low",
    });
    assert.equal(res.applied, true);
    const room = kernel.createRoom({ name: "LengthRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "Write a very long answer");
    assert.match(result.assistantMessage.content, /PARTIAL_ANSWER_BEFORE_TRUNCATION/);
    assert.match(result.assistantMessage.content, /max_tokens/);
    assert.match(result.assistantMessage.content, /截断/);
    assert.match(result.error || "", /max_tokens/);
    assert.equal(engine.channelHealth.getStatus("openai-compatible", true).failureCount, 0);
    assert.equal(engine.channelHealth.getStatus("openai-compatible", true).consecutiveFailures, 0);
    assert.equal(observed.thinkingLevel, "low", "reasoningLevel drives Agent thinkingLevel");
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("engine: default reasoningLevel stays off (no costly reasoning unless explicitly configured)", async () => {
  const tmp = makeTempDataDir("tedcub-gw-thinking-");
  const originalPrompt = Agent.prototype.prompt;
  const observed: { thinkingLevel?: string } = {};
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      observed.thinkingLevel = (this.state as unknown as { thinkingLevel?: string }).thinkingLevel;
      this.state.messages = [
        ...this.state.messages,
        {
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
          api: "openai-completions",
          provider: "openai",
          model: "test-model",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: "stop",
          timestamp: Date.now(),
        } as any,
      ];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: "https://api.think.example/v1",
      apiKey: "sk-think-test",
      apiProtocol: "openai-responses",
    });
    assert.equal(res.applied, true);
    const room = kernel.createRoom({ name: "ThinkRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "hi");
    assert.equal(result.error, undefined);
    assert.equal(observed.thinkingLevel, "off");
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("provider registry: openai-compatible exposes the standalone four-protocol Model API description", async () => {
  const { BUILTIN_PROVIDER_PLUGINS } = await import("@chat-sop/provider-plugins");
  const desc = BUILTIN_PROVIDER_PLUGINS.find((p) => p.id === "openai-compatible");
  assert.ok(desc);
  assert.equal(desc.nameZh, "独立模型 API");
  assert.match(desc.description, /OpenAI Chat/);
  assert.match(desc.description, /OpenAI Responses/);
  assert.match(desc.description, /Anthropic/);
  assert.match(desc.description, /Gemini/);
  assert.notEqual(desc.name.toLowerCase().includes("openai-compatible"), true);
  // Other module ids stay unchanged.
  assert.deepEqual(
    BUILTIN_PROVIDER_PLUGINS.map((p) => p.id),
    [
      "gemini-cli",
      "claude-cli",
      "codex-cli",
      "opencode-cli",
      "openai-compatible",
      "ninerouter",
      "zengate",
      "ollama",
      "demo",
    ],
  );
});

// Type-level sanity: the exported update patch accepts clearApiKey while persisted config does not carry it.
const _patch: ProviderModuleUpdatePatch = { clearApiKey: true, apiProtocol: "openai-responses" };
const _persisted: ProviderModuleConfig = { enabled: false, apiProtocol: "google-generative-ai" };
void _patch;
void _persisted;
