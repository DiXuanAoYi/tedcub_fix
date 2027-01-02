import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import { SopKernel } from "@chat-sop/sop-kernel";
import {
  API_PROTOCOL_DESCRIPTORS,
  isApiProtocol,
  type ProviderModuleConfig,
} from "@chat-sop/provider-plugins";
import {
  buildPiModel,
  inferKnownModelDefaults,
  normalizeBaseUrlForProtocol,
  resolveClientHeaders,
  resolveKnownModelContextWindow,
  sanitizeCustomHeaders,
  toPiProtocolBinding,
} from "./model-gateway.js";
import { createNativeSopTools } from "./tools.js";
import {
  ModelDiscoveryError,
  discoverModels,
  type DiscoverModelsInput,
} from "./model-discovery.js";
import { ChannelHealthMonitor } from "./channel-health.js";
import { sanitizeErrorMessage } from "./error-redaction.js";
import { classifyAutoRecoveryDecision } from "./turn-recovery.js";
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
  assert.deepEqual(chat.input, ["text", "image"]);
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
    clientCompatibility: "codex-cli",
    headers: { "X-Title": "Tedcub", "User-Agent": "override-agent/2.0" },
    modelMetadata: {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048 },
      "other": { contextWindow: 999999 },
    },
  }) as any;
  assert.equal(withMeta.reasoning, false);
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
          // No supportedGenerationMethods → kept; display name falls back to the stripped id.
          { name: "models/gemini-b" },
          // Present NON-array supportedGenerationMethods values are not chat-capable.
          { name: "models/gemini-object-methods", supportedGenerationMethods: { generateContent: true } },
          { name: "models/gemini-string-methods", supportedGenerationMethods: "generateContent" },
          { name: "models/gemini-null-methods", supportedGenerationMethods: null },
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
    assert.equal(result.models[1].name, "gemini-b", "fallback name must strip the models/ prefix");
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
      modelMetadata: { "gpt-x": { contextWindow: 64000, maxTokens: 2048 } },
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.module?.apiProtocol, "openai-responses");

    const pub = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(pub);
    assert.equal(pub.apiProtocol, "openai-responses");
    assert.equal(pub.apiVersion, "2025-03-01");
    assert.equal(pub.clientCompatibility, "codex-cli");
    assert.deepEqual([...(pub.headerNames ?? [])].sort(), ["X-Secret-Value", "X-Title"]);
    assert.deepEqual(pub.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048 },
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
    assert.deepEqual(llmPub.headerNames.sort(), ["X-Secret-Value", "X-Title"]);
    assert.deepEqual(llmPub.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048 },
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
    assert.equal(slot.headers?.["X-Title"], "Tedcub-Test");
    assert.deepEqual(slot.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048 },
    });

    const runtime = await engine.resolveTurnLlmConfig();
    assert.equal(runtime.mode, "openai-compatible");
    assert.equal(runtime.apiProtocol, "openai-responses");
    assert.equal(runtime.apiVersion, "2025-03-01");
    assert.equal(runtime.clientCompatibility, "codex-cli");
    assert.equal(runtime.headers?.["X-Secret-Value"], "header-secret-roundtrip");
    const piModel = buildPiModel(runtime) as any;
    assert.equal(piModel.api, "openai-responses");
    assert.equal(piModel.provider, "openai");
    assert.equal(piModel.baseUrl, "https://api.example.com/v1");
    assert.equal(piModel.reasoning, false);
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
    assert.deepEqual(pub2.modelMetadata, {
      "gpt-x": { contextWindow: 64000, maxTokens: 2048 },
    });
    const runtime2 = await engine2.resolveTurnLlmConfig();
    assert.equal(runtime2.apiProtocol, "openai-responses");
    assert.equal(runtime2.apiVersion, "2025-03-01");
    assert.equal(runtime2.clientCompatibility, "codex-cli");
    assert.equal(runtime2.headers?.["X-Title"], "Tedcub-Test");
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
      modelMetadata: { "gpt-llm": { maxTokens: 4096, contextWindow: 100000 } },
    });
    assert.equal(res.applied, true);
    let pub = engine.getLlmPublicConfig();
    assert.equal(pub.mode, "openai-compatible");
    assert.equal(pub.apiProtocol, "openai-responses");
    assert.equal(pub.apiVersion, "2025-04-01");
    assert.equal(pub.clientCompatibility, "claude-code");
    assert.deepEqual(pub.headerNames, ["X-Client-Trace"]);
    assert.deepEqual(pub.modelMetadata, {
      "gpt-llm": { maxTokens: 4096, contextWindow: 100000 },
    });
    assert.equal(JSON.stringify(pub).includes("trace-secret-1"), false);
    assert.equal(JSON.stringify(pub).includes("sk-llm-1"), false);
    let slot = slotOf();
    assert.equal(slot?.apiProtocol, "openai-responses");
    assert.equal(slot?.apiVersion, "2025-04-01");
    assert.equal(slot?.clientCompatibility, "claude-code");
    assert.equal(slot?.headers?.["X-Client-Trace"], "trace-secret-1");
    const model = buildPiModel(await engine.resolveTurnLlmConfig()) as any;
    assert.equal(model.api, "openai-responses");
    assert.equal(model.baseUrl, "https://api.llm.example/v1");
    assert.equal(model.maxTokens, 4096);
    assert.equal(model.contextWindow, 100000);
    assert.equal(model.reasoning, false);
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
    assert.equal(observed.thinkingLevel, "off", "Agent thinkingLevel stays off (upstream default)");
    // Terminal truncation: exactly one visible warning, no auto-recovery retry/notice/task.
    const content = result.assistantMessage.content;
    assert.equal(
      (content.match(/max_tokens/g) || []).length,
      1,
      "the truncation warning must appear exactly once (no auto-recovery notice appended)",
    );
    assert.equal(/自动复查|自动挂起|Auto-recovery|recovery scheduled/i.test(content), false);
    assert.equal(
      kernel.listScheduledTasks({ roomId: room.id }).length,
      0,
      "no auto-recovery self_check task may be scheduled for output truncation",
    );
    assert.equal(
      result.steps.some((s) => String(s.id).startsWith("auto_recovery")),
      false,
      "no auto-recovery step for terminal truncation",
    );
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
      "deepseek-harness",
      "claude-cli",
      "codebuddy-cli",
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

// ---------------------------------------------------------------------------
// Task 4 review fixes
// ---------------------------------------------------------------------------

test("turn-recovery: max_tokens truncation is terminal (explicit skip, no retry scheduled)", () => {
  const base = {
    wasAborted: false,
    signalAborted: false,
    hasInteractivePrompt: false,
    isDemoMode: false,
    permissionDenied: false,
    resourceDeferred: false,
    timedOut: false,
    abortedMidTask: false,
    executedToolsCount: 0,
    alreadyHasActiveSelfCheck: false,
  };
  const truncationErrors = [
    "模型回复达到 max_tokens 输出上限被截断（stopReason=length），内容不完整",
    "response truncated because it reached the max output limit",
  ];
  for (const error of truncationErrors) {
    const withFlag = classifyAutoRecoveryDecision({ ...base, error, outputTruncated: true });
    assert.deepEqual(withFlag, { action: "skip", reason: "output_truncated_terminal" });
    const byText = classifyAutoRecoveryDecision({ ...base, error });
    assert.deepEqual(byText, { action: "skip", reason: "output_truncated_terminal" });
  }
  // Sanity: an ordinary unexpected error is still recoverable (not over-broad).
  const normal = classifyAutoRecoveryDecision({ ...base, error: "some unexpected failure" });
  assert.equal(normal.action, "schedule_retry");
});

test("buildPiModel: non-empty invalid Base URL / apiVersion fail closed; only absent baseUrl uses vendor default", () => {
  for (const protocol of [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
  ] as const) {
    assert.throws(
      () => buildPiModel({ apiProtocol: protocol, baseUrl: "ftp://evil.example/v1", model: "m" }),
      /Base URL/,
      `${protocol} must reject ftp:// instead of falling back to a vendor default`,
    );
    assert.throws(
      () => buildPiModel({ apiProtocol: protocol, baseUrl: "not a url", model: "m" }),
      /Base URL/,
    );
  }
  assert.throws(
    () =>
      buildPiModel({
        apiProtocol: "openai-completions",
        baseUrl: "https://api.example.com/v1",
        model: "m",
        apiVersion: "bad/version",
      }),
    /API Version/,
  );
  assert.throws(
    () =>
      buildPiModel({
        apiProtocol: "anthropic-messages",
        baseUrl: "https://api.anthropic.com",
        model: "m",
        apiVersion: "x".repeat(33),
      }),
    /API Version/,
  );
  // Absent/blank baseUrl may still use the descriptor default.
  const openaiDefault = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "   ",
    model: "m",
  }) as any;
  assert.equal(openaiDefault.baseUrl, "https://api.openai.com/v1");
});

test("engine: hand-edited invalid ftp Base URL is rejected/demoted on bootstrap with zero network calls", async () => {
  const tmp = makeTempDataDir("tedcub-gw-invalid-url-");
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("unexpected network fetch from invalid URL test");
  }) as unknown as typeof fetch;
  try {
    const kernel = makeKernel(tmp);
    const persisted = {
      enabled: true,
      defaultModel: "m",
      baseUrl: "ftp://evil.example/v1",
      apiKey: "sk-ftp-secret",
      apiProtocol: "openai-completions" as const,
    };
    const engine = makeEngine(kernel, {
      mode: "openai-compatible",
      apiProtocol: "openai-completions",
      baseUrl: "ftp://evil.example/v1",
      apiKey: "sk-ftp-secret",
      model: "m",
    });
    await engine.bootstrapEnabledModules({ "openai-compatible": persisted }, null);
    assert.equal(fetchCalls, 0, "no request may be made to a vendor default or the invalid URL");
    const pub = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(pub);
    assert.equal(pub.enabled, false, "invalid enabled slot must be demoted to disabled");
    assert.equal(pub.available, false);
    assert.equal(engine.getLlmPublicConfig().mode, "demo");
    assert.equal((await engine.resolveTurnLlmConfig()).mode, "demo");
    assert.equal(engine.getPersistedModulesSnapshot()["openai-compatible"]?.enabled, false);
    assert.equal(fetchCalls, 0);

    // Direct update APIs reject invalid non-http(s) URLs too.
    const fresh = makeEngine(kernel);
    let res = await fresh.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "m",
      baseUrl: "ftp://evil.example/v1",
      apiKey: "sk-ftp-secret",
      apiProtocol: "openai-completions",
    });
    assert.equal(res.applied, false);
    assert.match(res.warning || "", /Base URL/);
    assert.equal(fresh.getLlmPublicConfig().mode, "demo");
    assert.equal(fresh.getPersistedModulesSnapshot()["openai-compatible"]?.apiKey, undefined);
    assert.equal(fetchCalls, 0);

    res = await fresh.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "ftp://evil.example/v1",
      apiKey: "sk-ftp-secret",
      model: "m",
    });
    assert.equal(res.applied, false);
    assert.match(res.warning || "", /Base URL/);
    assert.equal(fresh.getLlmPublicConfig().mode, "demo");
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    cleanupDir(tmp);
  }
});

test("engine: apiVersion must be a bounded token; invalid values are rejected without leaking into state", async () => {
  const tmp = makeTempDataDir("tedcub-gw-bad-version-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const badVersions = ["bad/version", "has space", "x".repeat(33), "../../etc", "v1?x=1"];
    for (const apiVersion of badVersions) {
      let res = await engine.updateProviderModule("openai-compatible", {
        enabled: true,
        defaultModel: "m",
        baseUrl: "https://api.version.example/v1",
        apiKey: "sk-version-test",
        apiVersion,
      });
      assert.equal(res.applied, false, `module update must reject apiVersion ${apiVersion}`);
      assert.match(res.warning || "", /API Version/);
      assert.equal(JSON.stringify(res).includes(apiVersion), false, "warning must not echo the invalid value");
      assert.equal(engine.getPersistedModulesSnapshot()["openai-compatible"]?.apiVersion, undefined);
      assert.equal(engine.getLlmPublicConfig().mode, "demo");

      res = await engine.updateLlmConfig({
        mode: "openai-compatible",
        baseUrl: "https://api.version.example/v1",
        apiKey: "sk-version-test",
        model: "m",
        apiVersion,
      });
      assert.equal(res.applied, false, `llm update must reject apiVersion ${apiVersion}`);
      assert.match(res.warning || "", /API Version/);
      assert.equal(engine.getLlmPublicConfig().mode, "demo");

      const err = await expectDiscoveryError(
        engine.discoverModels({
          apiProtocol: "openai-completions",
          baseUrl: "https://api.version.example/v1",
          apiKey: "sk-version-test",
          apiVersion,
        }),
        "invalid_response",
      );
      assert.match(err.message, /API Version/);
      assert.equal(err.message.includes(apiVersion), false);
    }
    // Valid tokens still work (letters/digits/dot/underscore/hyphen, ≤32 chars).
    const ok = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "m",
      baseUrl: "https://api.version.example/v1",
      apiKey: "sk-version-test",
      apiProtocol: "anthropic-messages",
      apiVersion: "2024-10-22",
    });
    assert.equal(ok.applied, true);
    assert.equal(engine.getPersistedModulesSnapshot()["openai-compatible"]?.apiVersion, "2024-10-22");
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: explicit clearApiKey works when mode is omitted, demo, or CLI (processed before early returns)", async () => {
  const tmp = makeTempDataDir("tedcub-gw-clear-early-");
  const savedClaudeBin = process.env.CLAUDE_CLI_BIN;
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const slotOf = () => engine.getPersistedModulesSnapshot()["openai-compatible"];
    const configure = async (apiKey: string, baseUrl: string) => {
      const res = await engine.updateProviderModule("openai-compatible", {
        enabled: true,
        defaultModel: "m",
        baseUrl,
        apiKey,
        models: ["m"],
        apiProtocol: "anthropic-messages",
        apiVersion: "2024-01-01",
        clientCompatibility: "codex-cli",
        headers: { "X-Trace": "hdr-value" },
        modelMetadata: { m: { maxTokens: 2048, contextWindow: 64000 } },
      });
      assert.equal(res.applied, true);
      assert.equal(engine.getLlmPublicConfig().mode, "openai-compatible");
    };

    // (1) mode omitted: clears the active remote slot, disables it and moves active away.
    await configure("sk-clear-omit", "https://api.clear1.example/v1");
    let res = await engine.updateLlmConfig({ clearApiKey: true });
    assert.equal(res.applied, true);
    let slot = slotOf();
    assert.equal(slot?.apiKey, undefined);
    assert.equal(slot?.enabled, false);
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);

    // (2) mode demo: early-return path must still have cleared the slot and reset projection.
    await configure("sk-clear-demo", "https://api.clear2.example/v1");
    res = await engine.updateLlmConfig({ mode: "demo", clearApiKey: true });
    assert.equal(res.applied, true);
    slot = slotOf();
    assert.equal(slot?.apiKey, undefined);
    assert.equal(slot?.enabled, false);
    const demoPub = engine.getLlmPublicConfig();
    assert.equal(demoPub.mode, "demo");
    assert.equal(demoPub.hasApiKey, false);
    assert.equal(demoPub.apiVersion, undefined);
    assert.equal(demoPub.clientCompatibility, undefined);
    assert.equal(demoPub.modelMetadata, undefined);
    assert.deepEqual(demoPub.headerNames, []);

    // (3) mode CLI: the CLI probe fails (binary missing) and returns early — the explicit clear
    // must already have been applied to the persisted custom slot before that early return.
    await configure("sk-clear-cli", "https://api.clear3.example/v1");
    process.env.CLAUDE_CLI_BIN = path.join(tmp, "missing-claude-binary");
    res = await engine.updateLlmConfig({ mode: "claude-cli", clearApiKey: true });
    assert.equal(res.applied, false, "CLI not installed still rejects the mode switch");
    slot = slotOf();
    assert.equal(slot?.apiKey, undefined);
    assert.equal(slot?.enabled, false);
    assert.notEqual(engine.getLlmPublicConfig().mode, "openai-compatible");
    assert.equal(engine.getLlmPublicConfig().hasApiKey, false);

    // (4) Switching to a CLI must reset stale custom-only public projection fields.
    const isWin = process.platform === "win32";
    const fakeCli = path.join(tmp, isWin ? "fake-claude.cmd" : "fake-claude");
    fs.writeFileSync(
      fakeCli,
      isWin ? "@echo off\r\necho 1.0.0\r\nexit /b 0\r\n" : "#!/bin/sh\necho 1.0.0\nexit 0\n",
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;
    await configure("sk-cli-switch", "https://api.clear4.example/v1");
    res = await engine.updateLlmConfig({ mode: "claude-cli" });
    assert.equal(res.applied, true);
    const cliPub = engine.getLlmPublicConfig();
    assert.equal(cliPub.mode, "claude-cli");
    assert.equal(cliPub.apiVersion, undefined);
    assert.equal(cliPub.clientCompatibility, undefined);
    assert.equal(cliPub.modelMetadata, undefined);
    assert.deepEqual(cliPub.headerNames, []);
  } finally {
    if (savedClaudeBin === undefined) delete process.env.CLAUDE_CLI_BIN;
    else process.env.CLAUDE_CLI_BIN = savedClaudeBin;
    cleanupDir(tmp);
  }
});

test("engine: custom header secrets are cleared on origin/protocol change unless re-supplied in the same patch", async () => {
  const tmp = makeTempDataDir("tedcub-gw-header-scope-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const slotOf = () => engine.getPersistedModulesSnapshot()["openai-compatible"];

    let res = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "m",
      baseUrl: "https://origin-a.example/v1",
      apiKey: "sk-h-1",
      apiProtocol: "openai-completions",
      headers: { "X-Auth-Token": "old-origin-secret", "X-Safe": "v1" },
    });
    assert.equal(res.applied, true);

    // Same-origin path change keeps headers (scoped to the same endpoint origin/protocol).
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://origin-a.example/v2",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers?.["X-Auth-Token"], "old-origin-secret");

    // Origin change with a new key but no headers in the patch → saved headers dropped.
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://origin-b.example/v1",
      apiKey: "sk-h-2",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers, undefined);
    let runtime = await engine.resolveTurnLlmConfig();
    assert.equal(runtime.headers, undefined);
    let model = buildPiModel(runtime) as any;
    assert.equal(model.headers["X-Auth-Token"], undefined);
    assert.equal(model.headers["X-Safe"], undefined);

    // Protocol change with a new key but no headers → saved headers dropped.
    await engine.updateProviderModule("openai-compatible", {
      headers: { "X-Auth-Token": "proto-secret" },
    });
    assert.equal(slotOf()?.headers?.["X-Auth-Token"], "proto-secret");
    res = await engine.updateProviderModule("openai-compatible", {
      apiProtocol: "anthropic-messages",
      apiKey: "sk-h-3",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers, undefined);

    // Headers explicitly supplied in the same origin-change patch are kept.
    res = await engine.updateProviderModule("openai-compatible", {
      baseUrl: "https://origin-c.example/v1",
      apiKey: "sk-h-4",
      headers: { "X-Auth-Token": "new-origin-token" },
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers?.["X-Auth-Token"], "new-origin-token");

    // Same rules through updateLlmConfig.
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://origin-d.example/v1",
      apiKey: "sk-h-5",
      model: "m2",
      apiProtocol: "openai-responses",
      headers: { "X-Auth-Token": "llm-old-secret" },
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers?.["X-Auth-Token"], "llm-old-secret");
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://origin-e.example/v1",
      apiKey: "sk-h-6",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers, undefined);

    await engine.updateLlmConfig({
      mode: "openai-compatible",
      headers: { "X-Auth-Token": "llm-keep-secret" },
    });
    res = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://origin-e.example/v2",
    });
    assert.equal(res.applied, true);
    assert.equal(slotOf()?.headers?.["X-Auth-Token"], "llm-keep-secret");
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: discovery reuses saved custom headers only for the unchanged connection", async () => {
  const tmp = makeTempDataDir("tedcub-gw-disc-headers-");
  const serverA = await startMockServer((_req, res) => {
    sendJson(res, 200, { data: [{ id: "model-a" }] });
  });
  const serverB = await startMockServer((_req, res) => {
    sendJson(res, 200, { data: [{ id: "model-b" }] });
  });
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const applied = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "model-a",
      baseUrl: `${serverA.baseUrl}/v1`,
      apiKey: "sk-disc-1",
      apiProtocol: "openai-completions",
      headers: { "X-Auth-Token": "saved-header-secret" },
    });
    assert.equal(applied.applied, true);

    // Unchanged connection: saved key + saved header are reused.
    await engine.discoverModels({});
    assert.equal(serverA.requests[0].headers["x-auth-token"], "saved-header-secret");
    assert.equal(serverA.requests[0].headers.authorization, "Bearer sk-disc-1");

    // Changed origin, explicit new key, but headers omitted: refuse & send nothing to new origin.
    const beforeB = serverB.requests.length;
    const err = await expectDiscoveryError(
      engine.discoverModels({ baseUrl: `${serverB.baseUrl}/v1`, apiKey: "sk-disc-2" }),
      "invalid_response",
    );
    assert.match(err.message, /请求头/);
    assert.equal(err.message.includes("saved-header-secret"), false);
    assert.equal(serverB.requests.length, beforeB, "must not reuse/send the old header secret to a new origin");

    // Changed protocol on the same origin with headers omitted: refused too.
    const errProtocol = await expectDiscoveryError(
      engine.discoverModels({ apiProtocol: "openai-responses", apiKey: "sk-disc-3" }),
      "invalid_response",
    );
    assert.match(errProtocol.message, /请求头/);

    // Explicitly supplying headers (even {}) allows discovery; old header is never forwarded.
    const result = await engine.discoverModels({
      baseUrl: `${serverB.baseUrl}/v1`,
      apiKey: "sk-disc-2",
      headers: {},
    });
    assert.deepEqual(
      result.models.map((m) => m.id),
      ["model-b"],
    );
    const reqB = serverB.requests[serverB.requests.length - 1];
    assert.equal(reqB.headers["x-auth-token"], undefined);
    assert.equal(reqB.headers.authorization, "Bearer sk-disc-2");

    // Explicit replacement headers supplied in the same request are sent instead.
    await engine.discoverModels({
      baseUrl: `${serverB.baseUrl}/v1`,
      apiKey: "sk-disc-2",
      headers: { "X-Auth-Token": "new-origin-header" },
    });
    const reqB2 = serverB.requests[serverB.requests.length - 1];
    assert.equal(reqB2.headers["x-auth-token"], "new-origin-header");
    assert.equal(reqB2.headers.authorization, "Bearer sk-disc-2");
  } finally {
    await serverA.close();
    await serverB.close();
    cleanupDir(tmp);
  }
});

test("channel-health: standalone Model API probes use protocol-correct endpoints/auth/UA/custom headers", async () => {
  const server = await startMockServer((_req, res) => {
    sendJson(res, 200, { data: [], models: [] });
  });
  try {
    const monitor = new ChannelHealthMonitor();
    const base = { mode: "openai-compatible" as const, enabled: true, available: true };
    const r1 = await monitor.probeChannel({
      ...base,
      baseUrl: server.baseUrl,
      apiKey: "sk-probe-openai",
      apiProtocol: "openai-completions",
      clientCompatibility: "codex-cli",
      headers: { "X-Probe": "probe-secret" },
    });
    const r2 = await monitor.probeChannel({
      ...base,
      baseUrl: `${server.baseUrl}/v1/`,
      apiKey: "sk-probe-responses",
      apiProtocol: "openai-responses",
    });
    const r3 = await monitor.probeChannel({
      ...base,
      baseUrl: `${server.baseUrl}/v1/`,
      apiKey: "sk-probe-anthropic",
      apiProtocol: "anthropic-messages",
      apiVersion: "2024-10-22",
      clientCompatibility: "claude-code",
      headers: { "X-Probe": "probe-secret" },
    });
    const r4 = await monitor.probeChannel({
      ...base,
      baseUrl: server.baseUrl,
      apiKey: "sk-probe-gemini",
      apiProtocol: "google-generative-ai",
      clientCompatibility: "gemini-cli",
    });
    for (const r of [r1, r2, r3, r4]) {
      assert.equal(r.ok, true);
      assert.equal(r.stage, "http_status");
    }
    const reqs = server.requests;
    assert.equal(reqs.length, 4);
    assert.equal(reqs[0].url, "/v1/models");
    assert.equal(reqs[0].headers.authorization, "Bearer sk-probe-openai");
    assert.equal(reqs[0].headers["user-agent"], "codex_cli_rs/0.98.0");
    assert.equal(reqs[0].headers["x-probe"], "probe-secret");
    assert.equal(reqs[0].headers["x-api-key"], undefined);

    assert.equal(reqs[1].url, "/v1/models");
    assert.equal(reqs[1].headers.authorization, "Bearer sk-probe-responses");
    assert.match(String(reqs[1].headers["user-agent"]), /^Tedcub\//);

    assert.equal(reqs[2].url, "/v1/models");
    assert.equal(reqs[2].headers["x-api-key"], "sk-probe-anthropic");
    assert.equal(reqs[2].headers["anthropic-version"], "2024-10-22");
    assert.equal(reqs[2].headers.authorization, undefined);
    assert.equal(reqs[2].headers["user-agent"], "claude-cli/2.1.0 (external, cli)");
    assert.equal(reqs[2].headers["x-probe"], "probe-secret");

    assert.equal(reqs[3].url, "/v1beta/models");
    assert.equal(reqs[3].headers["x-goog-api-key"], "sk-probe-gemini");
    assert.equal(reqs[3].headers.authorization, undefined);
    assert.equal(reqs[3].headers["user-agent"], "GeminiCLI/0.1.0");

    // Anthropic default version is used when apiVersion is not supplied.
    await monitor.probeChannel({
      ...base,
      baseUrl: server.baseUrl,
      apiKey: "sk-probe-anthropic",
      apiProtocol: "anthropic-messages",
    });
    assert.equal(server.requests[server.requests.length - 1].headers["anthropic-version"], "2023-06-01");

    // Built-in gateway + Ollama probes keep their existing endpoints/behavior.
    const zengate = await monitor.probeChannel({
      mode: "zengate",
      enabled: true,
      available: true,
      baseUrl: server.baseUrl,
      apiKey: "zg-key",
      apiProtocol: "anthropic-messages",
    });
    assert.equal(zengate.ok, true);
    const zgReq = server.requests[server.requests.length - 1];
    assert.equal(zgReq.headers["x-api-key"], "zg-key");
    const ninerouter = await monitor.probeChannel({
      mode: "ninerouter",
      enabled: true,
      available: true,
      baseUrl: server.baseUrl,
      apiKey: "nr-key",
      apiProtocol: "openai-completions",
    });
    assert.equal(ninerouter.ok, true);
    // Built-in gateways still probe the legacy endpoint shape (not /v1/models or /v1beta).
    const gatewayReqs = server.requests.slice(-2);
    assert.deepEqual(
      gatewayReqs.map((r) => r.url),
      ["/models", "/models"],
    );
    const ollama = await monitor.probeChannel({
      mode: "ollama",
      enabled: true,
      available: true,
      baseUrl: `${server.baseUrl}/v1`,
      apiKey: "local-no-key",
      apiProtocol: "openai-completions",
    });
    assert.equal(ollama.ok, true);
    assert.equal(server.requests[server.requests.length - 1].url, "/api/tags");
  } finally {
    await server.close();
  }
});

test("channel-health: auth hard-failure comes only from the protocol-correct endpoint; invalid URL is rejected", async () => {
  const server = await startMockServer((req, res) => {
    if (req.url === "/v1/models") sendJson(res, 401, { error: "unauthorized" });
    else sendJson(res, 404, { error: "not found" });
  });
  try {
    const monitor = new ChannelHealthMonitor();
    const authFail = await monitor.probeChannel({
      mode: "openai-compatible",
      enabled: true,
      available: true,
      baseUrl: server.baseUrl,
      apiKey: "wrong-key",
      apiProtocol: "anthropic-messages",
    });
    assert.equal(server.requests[server.requests.length - 1].url, "/v1/models");
    assert.equal(authFail.ok, false);
    assert.equal(authFail.stage, "auth");
    assert.equal(authFail.httpStatus, 401);
    assert.equal(authFail.retryable, false);
    assert.match(authFail.targetUrl || "", /\/v1\/models$/);

    // 404/405 from the correct endpoint remains "reachable" (compatible relays may not list models).
    const notFoundServer = await startMockServer((_req, res) => {
      sendJson(res, 404, { error: "not found" });
    });
    try {
      const reachable = await monitor.probeChannel({
        mode: "openai-compatible",
        enabled: true,
        available: true,
        baseUrl: notFoundServer.baseUrl,
        apiKey: "some-key",
        apiProtocol: "google-generative-ai",
      });
      assert.equal(notFoundServer.requests[notFoundServer.requests.length - 1].url, "/v1beta/models");
      assert.equal(reachable.ok, true);
      assert.equal(reachable.stage, "http_status");
    } finally {
      await notFoundServer.close();
    }

    const invalid = await monitor.probeChannel({
      mode: "openai-compatible",
      enabled: true,
      available: true,
      baseUrl: "ftp://evil.example/v1",
      apiKey: "sk-invalid-probe",
      apiProtocol: "openai-completions",
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.stage, "protocol");
    assert.equal(invalid.retryable, false);
    assert.match(invalid.error || "", /Base URL/);
  } finally {
    await server.close();
  }
});

test("engine: fresh custom slot projects no fabricated gpt-4.1 and enabling without a model is rejected", async () => {
  const tmp = makeTempDataDir("tedcub-gw-fresh-nomodel-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const fresh = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(fresh);
    assert.deepEqual(fresh.models, []);
    assert.equal(fresh.defaultModel, "");
    assert.equal(fresh.enabled, false);
    assert.equal(fresh.available, false);
    assert.equal(JSON.stringify(fresh).includes("gpt-4.1"), false);

    // baseUrl + key but no model/defaultModel: must not enable and must not persist gpt-4.1.
    const rejected = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "https://api.nomodel.example/v1",
      apiKey: "sk-nomodel-1",
    });
    assert.equal(rejected.applied, false);
    assert.match(rejected.warning || "", /模型/);
    assert.equal(rejected.module?.enabled, false);
    assert.deepEqual(rejected.module?.models, []);
    assert.equal(rejected.module?.defaultModel, "");
    assert.equal(JSON.stringify(engine.getPersistedModulesSnapshot()).includes("gpt-4.1"), false);

    // POST /api/config/llm (updateLlmConfig) must not borrow the previous provider's model either.
    const rejectedPost = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://api.nomodel.example/v1",
      apiKey: "sk-nomodel-1",
    });
    assert.equal(rejectedPost.applied, false);
    assert.match(rejectedPost.warning || "", /模型/);
    assert.equal(engine.getLlmPublicConfig().mode, "demo");
    assert.equal(JSON.stringify(engine.getPersistedModulesSnapshot()).includes("gpt-4.1"), false);

    // models only (no explicit defaultModel) still works: the default is a real listed model.
    const okModels = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "https://api.nomodel.example/v1",
      apiKey: "sk-nomodel-1",
      models: ["real-a", "real-b"],
    });
    assert.equal(okModels.applied, true);
    assert.equal(okModels.module?.defaultModel, "real-a");
    assert.deepEqual(okModels.module?.models, ["real-a", "real-b"]);
  } finally {
    cleanupDir(tmp);
  }
});

// Type-level sanity: the exported update patch accepts clearApiKey while persisted config does not carry it.
const _patch: ProviderModuleUpdatePatch = { clearApiKey: true, apiProtocol: "openai-responses" };
const _persisted: ProviderModuleConfig = { enabled: false, apiProtocol: "google-generative-ai" };
void _patch;
void _persisted;

test("api-key safety: CR/LF keys are rejected before fetch and never echoed by discovery or probe", async () => {
  const malformedKey = "sk-smoke-secret-123\r\nX-Injected: 1";
  let fetchCalls = 0;
  const injectedFetch = (async () => {
    fetchCalls += 1;
    throw new TypeError("discovery fetch must not be reached with an invalid API key");
  }) as unknown as typeof fetch;

  const discoveryErr = await expectDiscoveryError(
    discoverModels({
      apiProtocol: "openai-completions",
      baseUrl: "https://api.example/v1",
      apiKey: malformedKey,
      fetchImpl: injectedFetch,
    }),
    "invalid_response",
  );
  assert.equal(fetchCalls, 0, "invalid key must be rejected before any HTTP request");
  assert.equal(discoveryErr.message.includes("sk-smoke-secret-123"), false);
  assert.equal(discoveryErr.message.includes("X-Injected"), false);

  const monitor = new ChannelHealthMonitor();
  const base = { mode: "openai-compatible" as const, enabled: true, available: true };
  const probe = await monitor.probeChannel({
    ...base,
    baseUrl: "https://api.example/v1",
    apiKey: malformedKey,
    apiProtocol: "openai-completions",
  });
  assert.equal(probe.ok, false);
  assert.equal(probe.reachable, false);
  assert.equal(probe.stage, "auth");
  assert.equal(probe.retryable, false);
  assert.equal((probe.error || "").includes("sk-smoke-secret-123"), false);
  assert.equal((probe.error || "").includes("X-Injected"), false);

  // Built-in gateway modes put the raw key into legacy headers as well; same guard applies.
  for (const mode of ["zengate", "ninerouter"] as const) {
    const legacyProbe = await monitor.probeChannel({
      mode,
      enabled: true,
      available: true,
      baseUrl: "https://api.example/v1",
      apiKey: malformedKey,
    });
    assert.equal(legacyProbe.ok, false);
    assert.equal(legacyProbe.stage, "auth");
    assert.equal((legacyProbe.error || "").includes("sk-smoke-secret-123"), false);
  }
});

test("api-key safety: fetch TypeErrors echoing a key are redacted before channel-health stores/returns them", async () => {
  const malformedKey = "sk-leak-secret-789\r\nX-Injected: 1";
  // Actual Node/undici message shape observed for an invalid Authorization header value.
  const fetchMessage = `Headers.append: "Bearer ${malformedKey}" is an invalid header value.`;

  const sanitized = sanitizeErrorMessage(fetchMessage, [malformedKey]);
  assert.equal(sanitized.includes("sk-leak-secret-789"), false);
  assert.equal(sanitized.includes("X-Injected"), false);
  assert.match(sanitized, /Bearer \[REDACTED\]/);
  assert.match(sanitized, /invalid header value/);
  assert.equal(sanitized, sanitizeErrorMessage(sanitized, [malformedKey]));

  // A discovery fetch that still manages to throw with an echoed key is replaced by a
  // generic network error (never the underlying message).
  const echoingFetch = (async () => {
    throw new TypeError(fetchMessage);
  }) as unknown as typeof fetch;
  const discoveryErr = await expectDiscoveryError(
    discoverModels({
      apiProtocol: "openai-completions",
      baseUrl: "https://api.example/v1",
      apiKey: "sk-valid-looking-secret",
      fetchImpl: echoingFetch,
    }),
    "network",
  );
  assert.equal(discoveryErr.message.includes("sk-valid-looking-secret"), false);
  assert.equal(discoveryErr.message.includes("Headers.append"), false);

  const monitor = new ChannelHealthMonitor({ failureThreshold: 2 });
  monitor.recordFailure("openai-compatible", "hard_unavailable", fetchMessage, 5, {
    secrets: [malformedKey],
  });
  const status = monitor.getStatus("openai-compatible", true);
  assert.equal((status.lastErrorMessage || "").includes("sk-leak-secret-789"), false);
  assert.equal((status.lastErrorMessage || "").includes("X-Injected"), false);
  assert.match(status.lastErrorMessage || "", /Bearer \[REDACTED\]/);
  assert.equal(JSON.stringify(status).includes("sk-leak-secret-789"), false);

  // Defense in depth: even when no explicit secret is supplied to recordFailure, generic
  // Bearer tokens / sk-* key shapes are scrubbed before public status is produced.
  monitor.recordFailure("openai-compatible", "hard_unavailable", fetchMessage, 5);
  const statusWithoutSecret = monitor.getStatus("openai-compatible", true);
  assert.equal((statusWithoutSecret.lastErrorMessage || "").includes("sk-leak-secret-789"), false);
  assert.equal(JSON.stringify(statusWithoutSecret).includes("sk-leak-secret-789"), false);
});

test("engine: live Agent error carrying a CR/LF API key is redacted from returned and persisted main-turn content", async () => {
  const tmp = makeTempDataDir("tedcub-gw-redact-main-");
  const server = await startMockServer((_req, res) => {
    sendJson(res, 500, { error: { message: "unexpected live endpoint response" } });
  });
  const malformedKey = "sk-leak-secret-789\r\nX-Injected: 1";
  const leaks = (value: unknown): boolean => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.includes("sk-leak-secret-789") || text.includes("X-Injected");
  };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const applied = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: `${server.baseUrl}/v1`,
      apiKey: malformedKey,
      apiProtocol: "openai-completions",
    });
    assert.equal(applied.applied, true);
    const room = kernel.createRoom({ name: "MainLeakRoom", kind: "direct" });

    // Real pi-agent-core Agent -> real pi-ai fetch with the stored key. fetch rejects the
    // CR/LF Authorization header locally with a TypeError that echoes the key.
    const result = await engine.sendMessage(room.id, "hello");
    assert.equal(server.requests.length, 0, "malformed Authorization header never reaches the local endpoint");
    assert.equal(leaks(result.assistantMessage.content), false, "returned assistant content must not contain key or injected line");
    assert.match(result.assistantMessage.content, /模型接口返回错误/);
    assert.match(result.assistantMessage.content, /\[REDACTED\]/);
    assert.equal(leaks(result.error || ""), false, "result.error must not contain key");
    assert.equal(leaks(JSON.stringify(result)), false, "whole sendMessage result (steps/trace/room) must not contain key");

    const persisted = kernel.getSegmentMessages(room.id).messages;
    const persistedAssistant = persisted.find((m) => m.id === result.assistantMessage.id);
    assert.ok(persistedAssistant, "assistant failure message is persisted in room history");
    assert.equal(leaks(persistedAssistant.content), false, "persisted assistant content must not contain key");
    assert.equal(leaks(JSON.stringify(persisted)), false, "persisted room history must not contain key");
    assert.equal(leaks(JSON.stringify(engine.channelHealth.getStatus("openai-compatible", true))), false);
  } finally {
    await server.close();
    cleanupDir(tmp);
  }
});

test("buildPiModel & inferKnownModelDefaults: DeepSeek & standalone relays get safe maxTokens, text-only input, and max_tokens compat", () => {
  const dsReasoner = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-reasoner",
  }) as any;
  assert.equal(dsReasoner.contextWindow, 128000);
  assert.equal(dsReasoner.maxTokens, 32768);
  assert.deepEqual(dsReasoner.input, ["text"]);
  assert.equal(dsReasoner.compat?.maxTokensField, "max_tokens");
  assert.equal(dsReasoner.compat?.supportsStore, false);
  assert.equal(dsReasoner.compat?.supportsDeveloperRole, false);

  const dsChat = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  }) as any;
  assert.equal(dsChat.maxTokens, 8192);
  assert.deepEqual(dsChat.input, ["text"]);
  assert.equal(dsChat.compat?.maxTokensField, "max_tokens");

  // Third-party relay (e.g. SiliconFlow) must also use max_tokens instead of max_completion_tokens
  const relayR1 = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-R1",
  }) as any;
  assert.equal(relayR1.maxTokens, 32768);
  assert.deepEqual(relayR1.input, ["text"]);
  assert.equal(relayR1.compat?.maxTokensField, "max_tokens");

  // Explicit user metadata override always wins over inferred defaults
  const dsCustom = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-reasoner",
    modelMetadata: { "deepseek-reasoner": { maxTokens: 65536 } },
  }) as any;
  assert.equal(dsCustom.maxTokens, 65536);

  // Official OpenAI host leaves compat unset so pi-ai native OpenAI compat applies
  const openaiGpt5 = buildPiModel({
    apiProtocol: "openai-completions",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5",
  }) as any;
  assert.equal(openaiGpt5.maxTokens, 32768);
  assert.equal(openaiGpt5.compat, undefined);

  assert.equal(inferKnownModelDefaults("deepseek-v4-pro").contextWindow, 1_000_000);
});

test("engine: stopReason=length seamlessly auto-continues in-turn and stitches chunks without error", async () => {
  const tmp = makeTempDataDir("tedcub-gw-len-cont-");
  const originalPrompt = Agent.prototype.prompt;
  let calls = 0;
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      calls += 1;
      const isFirst = calls === 1;
      const assistant = {
        role: "assistant",
        content: [{ type: "text", text: isFirst ? "FIRST_HALF_" : "SECOND_HALF_COMPLETE" }],
        api: "openai-completions",
        provider: "openai",
        model: "deepseek-chat",
        usage: {
          input: 100,
          output: isFirst ? 8192 : 420,
          cacheRead: isFirst ? 0 : 8000,
          cacheWrite: 0,
          totalTokens: isFirst ? 8292 : 8520,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: isFirst ? "length" : "stop",
        timestamp: Date.now(),
      };
      this.state.messages = [...this.state.messages, assistant as any];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "deepseek-chat",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-ds-test",
      apiProtocol: "openai-completions",
    });
    const room = kernel.createRoom({ name: "ContinueRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "Write a long report");
    assert.equal(calls, 2);
    assert.equal(result.error, undefined);
    assert.equal(result.assistantMessage.content, "FIRST_HALF_SECOND_HALF_COMPLETE");
    assert.equal(/max_tokens/.test(result.assistantMessage.content), false);
    assert.ok(result.steps.some((s) => s.id === "pi_length_continue_1"));
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("engine: stopReason=length during truncated toolCall strips orphan toolCall before continuation", async () => {
  const tmp = makeTempDataDir("tedcub-gw-len-tool-");
  const originalPrompt = Agent.prototype.prompt;
  let calls = 0;
  let sawOrphanToolCallOnContinuation = false;
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      calls += 1;
      if (calls === 2) {
        const prevAsst = [...this.state.messages].reverse().find((m) => m.role === "assistant") as any;
        sawOrphanToolCallOnContinuation = Boolean(
          prevAsst?.content?.some((c: any) => c.type === "toolCall"),
        );
      }
      const assistant = calls === 1
        ? {
            role: "assistant",
            content: [
              { type: "text", text: "Preparing file write..." },
              { type: "toolCall", id: "call_trunc_1", name: "write_file", arguments: { path: "a.ts", content: "half..." } },
            ],
            api: "openai-completions",
            provider: "openai",
            model: "deepseek-chat",
            usage: { input: 50, output: 8192, cacheRead: 0, cacheWrite: 0, totalTokens: 8242, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "length",
            timestamp: Date.now(),
          }
        : {
            role: "assistant",
            content: [{ type: "text", text: " Split write completed." }],
            api: "openai-completions",
            provider: "openai",
            model: "deepseek-chat",
            usage: { input: 60, output: 300, cacheRead: 0, cacheWrite: 0, totalTokens: 360, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "stop",
            timestamp: Date.now(),
          };
      this.state.messages = [...this.state.messages, assistant as any];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "deepseek-chat",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-ds-test",
      apiProtocol: "openai-completions",
    });
    const room = kernel.createRoom({ name: "TruncToolRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "Write a big file");
    assert.equal(calls, 2);
    assert.equal(sawOrphanToolCallOnContinuation, false, "truncated toolCall must be stripped before follow-up prompt");
    assert.equal(result.error, undefined);
    assert.match(result.assistantMessage.content, /Split write completed/);
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("engine: stopReason=length preserves truncated tool name in sanitized marker and prompt", async () => {
  const tmp = makeTempDataDir("tedcub-gw-len-toolname-");
  const originalPrompt = Agent.prototype.prompt;
  let calls = 0;
  let followUpPrompt = "";
  let sanitizedText = "";
  (Agent.prototype as unknown as { prompt: (msg: string) => Promise<void> }).prompt =
    async function (this: Agent, msg: string) {
      calls += 1;
      if (calls === 2) {
        followUpPrompt = String(msg || "");
        const prevAsst = [...this.state.messages].reverse().find((m) => m.role === "assistant") as any;
        sanitizedText = (prevAsst?.content || []).map((c: any) => c.text || "").join("\n");
      }
      const assistant = calls === 1
        ? {
            role: "assistant",
            content: [
              { type: "toolCall", id: "call_trunc_2", name: "write_file", arguments: { path: "big.ts" } },
            ],
            api: "openai-completions",
            provider: "openai",
            model: "deepseek-chat",
            usage: { input: 200, output: 8192, cacheRead: 0, cacheWrite: 0, totalTokens: 8392, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "length",
            timestamp: Date.now(),
          }
        : {
            role: "assistant",
            content: [{ type: "text", text: "OK split" }],
            api: "openai-completions",
            provider: "openai",
            model: "deepseek-chat",
            usage: { input: 200, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 300, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "stop",
            timestamp: Date.now(),
          };
      this.state.messages = [...this.state.messages, assistant as any];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "deepseek-chat",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-ds-test",
      apiProtocol: "openai-completions",
    });
    const room = kernel.createRoom({ name: "TruncToolNameRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "Write big.ts");
    assert.equal(calls, 2);
    assert.equal(result.error, undefined);
    assert.match(sanitizedText, /write_file/);
    assert.match(followUpPrompt, /write_file/);
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("tools: read_file supports startLine/endLine surgical reads to save tokens", async () => {
  const tmp = makeTempDataDir("tedcub-read-range-");
  try {
    const kernel = makeKernel(tmp);
    const room = kernel.createRoom({ name: "ReadRangeRoom", kind: "direct" });
    const sampleFile = path.join(tmp, "sample.txt");
    fs.writeFileSync(sampleFile, ["L1", "L2", "L3", "L4", "L5", "L6"].join("\n"), "utf8");
    const tools = createNativeSopTools(kernel, room.id, { profile: "work" });
    const readTool = tools.find((t) => t.name === "read_file");
    assert.ok(readTool);
    const res = await readTool.execute("tc1", { path: sampleFile, startLine: 2, endLine: 4 } as any);
    const text = (res.content[0] as { text: string }).text;
    assert.match(text, /行 2-4\/6/);
    assert.match(text, /2: L2\n3: L3\n4: L4/);
    assert.equal(text.includes("1: L1"), false);
    assert.equal(text.includes("5: L5"), false);
  } finally {
    cleanupDir(tmp);
  }
});

test("engine: enforces bucketed auto-continuation cap (thinking=1, total=2) and stops cold-cache high-input replays", async () => {
  assert.equal(inferKnownModelDefaults("gpt-6.1-sol").maxTokens, 32_768);
  const tmp = makeTempDataDir("tedcub-gw-len-multi-");
  const originalPrompt = Agent.prototype.prompt;
  let calls = 0;
  const receivedPrompts: string[] = [];
  (Agent.prototype as unknown as { prompt: (msg: string) => Promise<void> }).prompt =
    async function (this: Agent, msg: string) {
      calls += 1;
      receivedPrompts.push(String(msg || ""));
      // Call 1 & 2: thinking-only truncation -> must stop after 1 retry (2 total API calls)
      const assistant = {
        role: "assistant",
        content: [{ type: "thinking", thinking: `deep thought ${calls}` }],
        api: "openai-responses",
        provider: "openai",
        model: "deepseek-flash",
        usage: { input: 100, output: 8192, cacheRead: 0, cacheWrite: 0, totalTokens: 8292, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "length",
        timestamp: Date.now(),
      };
      this.state.messages = [...this.state.messages, assistant as any];
    };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "deepseek-flash",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-ds-test",
      apiProtocol: "openai-responses",
    });
    const room = kernel.createRoom({ name: "MultiContinueRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "Generate a comprehensive guide");
    assert.equal(calls, 2, "thinking-only truncation must stop after 1 auto-continuation retry");
    assert.ok(result.error, "should surface truncation error after stopping");
    assert.match(result.error || "", /纯推理思考|thinking-only/i);
    assert.match(receivedPrompts[1] || "", /精简思考|Keep reasoning minimal/i);
    assert.ok(result.steps.some((s) => s.id === "pi_length_continue_1"));
    assert.equal(result.steps.some((s) => s.id === "pi_length_continue_2"), false);

    // Cold cache with >= 48K input must stop immediately (0 retries)
    calls = 0;
    (Agent.prototype as unknown as { prompt: () => Promise<void> }).prompt =
      async function (this: Agent) {
        calls += 1;
        this.state.messages = [
          ...this.state.messages,
          {
            role: "assistant",
            content: [{ type: "text", text: "PARTIAL_LARGE" }],
            api: "openai-responses",
            provider: "openai",
            model: "deepseek-flash",
            usage: { input: 52_000, output: 8192, cacheRead: 0, cacheWrite: 0, totalTokens: 60_192, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: "length",
            timestamp: Date.now(),
          } as any,
        ];
      };
    const coldRes = await engine.sendMessage(room.id, "Huge uncached prompt");
    assert.equal(calls, 1, "cold-cache >= 48K input must not auto-continue");
    assert.match(coldRes.error || "", /KV 缓存|cold KV cache/i);
    assert.match(coldRes.assistantMessage.content, /PARTIAL_LARGE/);
  } finally {
    Agent.prototype.prompt = originalPrompt;
    cleanupDir(tmp);
  }
});

test("group review: live Agent error carrying a CR/LF API key is redacted from returned, emitted and persisted opinions", async () => {
  const tmp = makeTempDataDir("tedcub-gw-redact-review-");
  const server = await startMockServer((_req, res) => {
    sendJson(res, 500, { error: { message: "unexpected live endpoint response" } });
  });
  const malformedKey = "sk-leak-secret-789\r\nX-Injected: 1";
  const leaks = (value: unknown): boolean => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return text.includes("sk-leak-secret-789") || text.includes("X-Injected");
  };
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);
    const applied = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: `${server.baseUrl}/v1`,
      apiKey: malformedKey,
      apiProtocol: "openai-completions",
    });
    assert.equal(applied.applied, true);
    const group = kernel.createRoom({ name: "ReviewLeakGroup", kind: "group" });
    const events: unknown[] = [];
    const result = await engine.runGroupReview(group.id, "Review the launch plan", (ev) => {
      events.push(ev);
    });
    assert.equal(server.requests.length, 0, "malformed Authorization header never reaches the local endpoint");
    assert.ok(result.opinions.length > 0, "review should still persist error opinions");
    for (const opinion of result.opinions) {
      assert.equal(leaks(opinion.content), false, "returned opinion content must not contain key");
      assert.match(opinion.content, /评审生成失败/);
      assert.match(opinion.content, /\[REDACTED\]/);
    }
    assert.equal(leaks(events), false, "review_member_done error/message events must not contain key");
    assert.ok((events as Array<{ type?: string }>).some((ev) => ev.type === "review_member_done"));
    assert.equal(leaks(JSON.stringify(result)), false, "whole runGroupReview result must not contain key");

    const persisted = kernel.getSegmentMessages(group.id).messages;
    const opinionIds = new Set(result.opinions.map((m) => m.id));
    const persistedOpinions = persisted.filter((m) => opinionIds.has(m.id));
    assert.equal(persistedOpinions.length, result.opinions.length, "review opinions are persisted in group history");
    assert.equal(leaks(JSON.stringify(persisted)), false, "persisted group history must not contain key");
    assert.equal(leaks(JSON.stringify(engine.channelHealth.getStatus("openai-compatible", true))), false);
  } finally {
    await server.close();
    cleanupDir(tmp);
  }
});

test("resolveKnownModelContextWindow: covers preset CLI models and returns null for unknown custom models", () => {
  assert.equal(resolveKnownModelContextWindow("deepseek-account/deepseek-flash"), 1_000_000);
  assert.equal(resolveKnownModelContextWindow("deepseek-official/deepseek-v4-pro"), 1_000_000);
  assert.equal(resolveKnownModelContextWindow("oc/deepseek-v4.1-flash-free"), 1_000_000);
  assert.equal(resolveKnownModelContextWindow("gemini-4-neon-low"), 1_000_000);
  assert.equal(resolveKnownModelContextWindow("gemini-pro-orchestrator-neon"), 1_000_000);
  assert.equal(resolveKnownModelContextWindow("claude-opus-5-5-high"), 200_000);
  assert.equal(resolveKnownModelContextWindow("claude-sonnet-5-5-low"), 200_000);
  assert.equal(resolveKnownModelContextWindow("anthropic/claude-sonnet-4-5"), 200_000);
  assert.equal(resolveKnownModelContextWindow("gpt-5.3-codex"), 200_000);
  assert.equal(resolveKnownModelContextWindow("gpt-4.1"), 128_000);
  // Unknown custom model must return null instead of fabricating a 128K guess
  assert.equal(resolveKnownModelContextWindow("my-private-relay-model-x"), null);
  assert.equal(resolveKnownModelContextWindow("custom-v1", "https://my-relay.example/v1"), null);
});

test("engine.resolveModelContextWindow: strictly follows runtime > metadata > known > null priority", async () => {
  const tmp = makeTempDataDir("tedcub-gw-ctx-window-");
  try {
    const kernel = makeKernel(tmp);
    const engine = makeEngine(kernel);

    // Tier 3: known model default (DSH preset without runtime telemetry yet)
    assert.deepEqual(
      engine.resolveModelContextWindow("deepseek-harness", "deepseek-account/deepseek-flash"),
      { window: 1_000_000, source: "known" },
    );
    assert.deepEqual(
      engine.resolveModelContextWindow("gemini-cli", "gemini-4-neon-low"),
      { window: 1_000_000, source: "known" },
    );
    assert.deepEqual(
      engine.resolveModelContextWindow("claude-cli", "claude-opus-5-5-high"),
      { window: 200_000, source: "known" },
    );

    // Unknown custom model with no metadata -> null (never fabricated 128K)
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "my-custom-relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-test-window",
      apiProtocol: "openai-completions",
    });
    assert.deepEqual(
      engine.resolveModelContextWindow("openai-compatible", "my-custom-relay"),
      { window: null, source: null },
    );

    // Tier 2: explicit user modelMetadata overrides known / unknown
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "my-custom-relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-test-window",
      apiProtocol: "openai-completions",
      modelMetadata: { "my-custom-relay": { contextWindow: 262_144 } },
    });
    assert.deepEqual(
      engine.resolveModelContextWindow("openai-compatible", "my-custom-relay"),
      { window: 262_144, source: "metadata" },
    );

    // Tier 1: runtime-observed window beats metadata & known defaults
    engine.recordRuntimeModelContextWindow("deepseek-harness", "deepseek-account/deepseek-flash", 1_048_576);
    assert.deepEqual(
      engine.resolveModelContextWindow("deepseek-harness", "deepseek-account/deepseek-flash"),
      { window: 1_048_576, source: "runtime" },
    );
  } finally {
    cleanupDir(tmp);
  }
});
