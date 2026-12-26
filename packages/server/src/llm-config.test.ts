import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ChatSopEngine } from "@chat-sop/harness-pi";
import { SopKernel } from "@chat-sop/sop-kernel";
import {
  createLlmConfigStore,
  loadPersistedLlmConfigFile,
  normalizePersistedLlmConfig,
  type LlmConfigStore,
  type PersistedLlmConfig,
} from "./llm-config.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-llm-config-"));
}

function removeTempDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Windows may keep a handle briefly; best-effort cleanup.
  }
}

const silentWarn = () => {};

/** Raw `load()` typed as the documented shape for assertions on files that only contain known fields. */
function readConfig(store: LlmConfigStore): PersistedLlmConfig | null {
  return store.load() as unknown as PersistedLlmConfig | null;
}

test("llm config store round-trips and merges patches across reloads", () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "nested", "tedcub-llm-config.json");
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++));
    const store = createLlmConfigStore(filePath, { now, warn: silentWarn });

    assert.equal(store.filePath, filePath);
    assert.equal(store.load(), null, "missing file loads as null");

    const modules: NonNullable<PersistedLlmConfig["modules"]> = {
      "openai-compatible": {
        enabled: true,
        defaultModel: "claude-sonnet-4-5",
        baseUrl: "https://api.anthropic.com",
        apiKey: "sk-roundtrip",
        models: ["claude-sonnet-4-5", "claude-haiku-4-5"],
        apiProtocol: "anthropic-messages",
        apiVersion: "2023-06-01",
        clientCompatibility: "claude-code",
        headers: { "X-Trace": "trace-value" },
        modelMetadata: { "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000 } },
      },
    };
    const lastWorking = {
      mode: "openai-compatible" as const,
      model: "claude-sonnet-4-5",
      updatedAt: "2025-12-31T23:59:59.000Z",
    };
    const saved = store.save({
      mode: "openai-compatible",
      apiProtocol: "anthropic-messages",
      apiVersion: "2023-06-01",
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-roundtrip",
      model: "claude-sonnet-4-5",
      modules,
      fallbackModule: "zengate",
      lastWorking,
    });
    assert.equal(saved, true);

    const rawText = fs.readFileSync(filePath, "utf8");
    assert.ok(rawText.endsWith("\n"), "persisted file keeps the trailing newline");
    const onDisk = JSON.parse(rawText) as PersistedLlmConfig;
    assert.equal(onDisk.updatedAt, "2026-01-01T00:00:00.000Z");
    assert.equal(onDisk.fallbackModule, "zengate");
    assert.equal(onDisk.modules?.["openai-compatible"]?.apiVersion, "2023-06-01");
    assert.equal(onDisk.modules?.["openai-compatible"]?.headers?.["X-Trace"], "trace-value");

    const loaded = readConfig(store);
    assert.deepEqual(loaded, {
      mode: "openai-compatible",
      apiProtocol: "anthropic-messages",
      apiVersion: "2023-06-01",
      baseUrl: "https://api.anthropic.com",
      apiKey: "sk-roundtrip",
      model: "claude-sonnet-4-5",
      modules,
      fallbackModule: "zengate",
      lastWorking,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    // A later patch merges over (not replaces) the persisted fields and bumps updatedAt.
    assert.equal(store.save({ fallbackModule: null }), true);
    const merged = readConfig(store);
    assert.equal(merged?.updatedAt, "2026-01-01T00:00:01.000Z");
    assert.equal(merged?.fallbackModule, null);
    assert.equal(merged?.mode, "openai-compatible");
    assert.equal(merged?.apiKey, "sk-roundtrip");
    assert.deepEqual(merged?.modules, modules);
    assert.deepEqual(merged?.lastWorking, lastWorking);

    // A brand-new store instance (server restart) reads the same merged state.
    const restarted = createLlmConfigStore(filePath, { now, warn: silentWarn });
    assert.deepEqual(restarted.load(), merged);

    // Explicit clearing of the active key is persisted as "" (never resurrected on restart).
    assert.equal(restarted.save({ apiKey: "", mode: "demo" }), true);
    const cleared = readConfig(restarted);
    assert.equal(cleared?.apiKey, "");
    assert.equal(cleared?.mode, "demo");
    assert.equal(cleared?.modules?.["openai-compatible"]?.apiKey, "sk-roundtrip");
  } finally {
    removeTempDir(dir);
  }
});

test("legacy llm config files with missing fields load unchanged without invented values", () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "tedcub-llm-config.json");
    // Pre-Task-4 file: only the flat mode/baseUrl/apiKey/model fields, no modules/fallback/lastWorking.
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        mode: "openai-compatible",
        baseUrl: "https://legacy.example.com/v1",
        apiKey: "sk-legacy",
        model: "legacy-model",
      }),
      "utf8",
    );
    assert.deepEqual(loadPersistedLlmConfigFile(filePath), {
      mode: "openai-compatible",
      baseUrl: "https://legacy.example.com/v1",
      apiKey: "sk-legacy",
      model: "legacy-model",
    });

    // Older CLI-only file.
    fs.writeFileSync(filePath, JSON.stringify({ mode: "claude-cli" }), "utf8");
    assert.deepEqual(loadPersistedLlmConfigFile(filePath), { mode: "claude-cli" });

    // Empty object is a valid (empty) config, not corrupt.
    fs.writeFileSync(filePath, "{}", "utf8");
    assert.deepEqual(loadPersistedLlmConfigFile(filePath), {});

    // Partial module records are preserved; missing optional slots are not fabricated.
    const partialModules = {
      modules: { "openai-compatible": { enabled: false, defaultModel: "m" } },
      fallbackModule: null,
    };
    fs.writeFileSync(filePath, JSON.stringify(partialModules), "utf8");
    assert.deepEqual(loadPersistedLlmConfigFile(filePath), partialModules);

    // Saving a patch on top of the legacy file keeps the still-valid legacy fields.
    fs.writeFileSync(
      filePath,
      JSON.stringify({ mode: "claude-cli", fallbackModule: null, modules: partialModules.modules }),
      "utf8",
    );
    let tick = 0;
    const store = createLlmConfigStore(filePath, {
      now: () => new Date(Date.UTC(2026, 0, 2, 0, 0, tick++)),
      warn: silentWarn,
    });
    assert.equal(store.save({ model: "next-model" }), true);
    assert.equal(readConfig(store)?.model, "next-model");
    assert.equal(readConfig(store)?.mode, "claude-cli");
    assert.equal(readConfig(store)?.fallbackModule, null);
    assert.deepEqual(readConfig(store)?.modules, partialModules.modules);
  } finally {
    removeTempDir(dir);
  }
});

test("corrupt or damaged llm config files never throw and invalid fields are dropped", () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "tedcub-llm-config.json");
    for (const bad of ["", "{not json", "null", "[]", "[1,2]", "42", '"text"', "true", "undefined"]) {
      fs.writeFileSync(filePath, bad, "utf8");
      assert.equal(loadPersistedLlmConfigFile(filePath), null, `damaged content should load as null: ${bad}`);
      const storeForBadFile = createLlmConfigStore(filePath, { warn: silentWarn });
      assert.equal(storeForBadFile.load(), null);
      assert.equal(storeForBadFile.loadNormalized(), null);
    }
    assert.equal(normalizePersistedLlmConfig(null), null);
    assert.equal(normalizePersistedLlmConfig(undefined), null);
    assert.equal(normalizePersistedLlmConfig([]), null);
    assert.equal(normalizePersistedLlmConfig("demo"), null);

    // Missing file is simply null.
    assert.equal(loadPersistedLlmConfigFile(path.join(dir, "does-not-exist.json")), null);

    const slot = { enabled: true, defaultModel: "slot-model", baseUrl: "https://x/v1" };
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        mode: "not-a-real-mode",
        apiProtocol: "not-a-protocol",
        apiVersion: 42,
        baseUrl: { nested: true },
        apiKey: 123,
        model: null,
        modules: {
          "openai-compatible": slot,
          "not-a-provider": { enabled: true },
          zengate: "not-an-object",
          ollama: ["nope"],
        },
        fallbackModule: "not-a-provider",
        lastWorking: { mode: "not-a-provider", model: 7 },
        updatedAt: 9,
        unknownTopLevel: "kept on disk, ignored by the normalized view",
        __proto__: { polluted: true },
      }),
      "utf8",
    );
    // Raw load is verbatim persistence data (unknown + mistyped fields still present).
    const raw = loadPersistedLlmConfigFile(filePath);
    assert.equal(raw?.mode, "not-a-real-mode");
    assert.equal(raw?.apiKey, 123);
    assert.equal(raw?.unknownTopLevel, "kept on disk, ignored by the normalized view");
    // The sanitized view keeps only valid known fields with safe types.
    const normalized = normalizePersistedLlmConfig(raw);
    assert.deepEqual(normalized, {
      modules: { "openai-compatible": slot },
      // Legacy single-slot configs are projected into a virtual standalone provider on read.
      standaloneProviders: [
        {
          id: "legacy-standalone",
          name: "默认独立 API",
          enabled: true,
          apiProtocol: "openai-completions",
          baseUrl: "https://x/v1",
          defaultModel: "slot-model",
        },
      ],
      activeStandaloneProviderId: "legacy-standalone",
    });
    assert.equal((normalized as unknown as Record<string, unknown>)["unknownTopLevel"], undefined);
    assert.equal((normalized as unknown as Record<string, unknown>)["polluted"], undefined);

    // Valid nullable fields survive as null; a lastWorking entry without model/updatedAt is completed.
    assert.deepEqual(
      normalizePersistedLlmConfig({
        mode: "ollama",
        fallbackModule: null,
        lastWorking: null,
      }),
      { mode: "ollama", fallbackModule: null, lastWorking: null },
    );
    assert.deepEqual(
      normalizePersistedLlmConfig({ lastWorking: { mode: "zengate" } }),
      { lastWorking: { mode: "zengate", model: "", updatedAt: "" } },
    );

    // Every known provider id and API protocol is accepted.
    for (const mode of [
      "gemini-cli",
      "deepseek-harness",
      "claude-cli",
      "codebuddy-cli",
      "codex-cli",
      "opencode-cli",
      "ninerouter",
      "zengate",
      "ollama",
      "openai-compatible",
      "demo",
    ]) {
      assert.equal(normalizePersistedLlmConfig({ mode })?.mode, mode);
    }
    for (const apiProtocol of [
      "openai-completions",
      "openai-responses",
      "anthropic-messages",
      "google-generative-ai",
    ]) {
      assert.equal(normalizePersistedLlmConfig({ apiProtocol })?.apiProtocol, apiProtocol);
    }
  } finally {
    removeTempDir(dir);
  }
});

test("raw persistence preserves unknown top-level fields across save+reload; explicit clears still work", () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "tedcub-llm-config.json");
    fs.writeFileSync(filePath, "{definitely-broken", "utf8");
    const store = createLlmConfigStore(filePath, {
      now: () => new Date(Date.UTC(2026, 0, 3, 0, 0, 0)),
      warn: silentWarn,
    });
    // Corrupt JSON is treated as an empty config: saving recovers the file.
    assert.equal(store.save({ mode: "demo" }), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, "utf8")), {
      mode: "demo",
      updatedAt: "2026-01-03T00:00:00.000Z",
    });

    // Existing unknown top-level user data (objects/arrays/primitives) survives save + reload,
    // and patches merge over what is actually on disk rather than over a normalized view.
    const existing = {
      mode: "openai-compatible",
      apiProtocol: "anthropic-messages",
      baseUrl: "https://old.example/v1",
      apiKey: "sk-old",
      model: "old-model",
      modules: {
        "openai-compatible": {
          enabled: true,
          apiKey: "sk-old",
          defaultModel: "old-model",
          customNestedFlag: true,
        },
      },
      fallbackModule: "zengate",
      lastWorking: {
        mode: "openai-compatible",
        model: "old-model",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      updatedAt: "old-timestamp",
      legacyFeatureFlag: true,
      legacySettings: { theme: "dark", nested: [1, "two", { three: 3 }] },
      handEditedFutureField: "keep-me",
    };
    fs.writeFileSync(filePath, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
    assert.equal(store.save({ fallbackModule: "ninerouter", model: "new-model" }), true);

    const onDisk = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    assert.deepEqual(onDisk, {
      ...existing,
      fallbackModule: "ninerouter",
      model: "new-model",
      updatedAt: "2026-01-03T00:00:00.000Z",
    });
    // Raw load returns the same fields including every unknown top-level key.
    assert.deepEqual(store.load(), onDisk);

    // The normalized view keeps validated known fields only and ignores unknown/unknown-nested keys.
    const normalized = store.loadNormalized();
    assert.equal(normalized?.mode, "openai-compatible");
    assert.equal(normalized?.model, "new-model");
    assert.equal(normalized?.fallbackModule, "ninerouter");
    assert.deepEqual(normalized?.modules?.["openai-compatible"], {
      enabled: true,
      apiKey: "sk-old",
      defaultModel: "old-model",
    });
    assert.equal((normalized as unknown as Record<string, unknown>)["legacySettings"], undefined);
    assert.equal((normalized as unknown as Record<string, unknown>)["legacyFeatureFlag"], undefined);
    assert.equal(
      (normalized as unknown as Record<string, unknown>)["handEditedFutureField"],
      undefined,
    );

    // Explicit clears still work and do not disturb unknown fields.
    assert.equal(
      store.save({
        apiKey: "",
        fallbackModule: null,
        lastWorking: null,
        apiProtocol: undefined,
        baseUrl: undefined,
      }),
      true,
    );
    const cleared = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    assert.equal(cleared.apiKey, "");
    assert.equal(cleared.fallbackModule, null);
    assert.equal(cleared.lastWorking, null);
    assert.equal("apiProtocol" in cleared, false, "undefined patch value clears the field");
    assert.equal("baseUrl" in cleared, false);
    assert.deepEqual(cleared.legacySettings, existing.legacySettings);
    assert.equal(cleared.handEditedFutureField, "keep-me");
    assert.equal(cleared.legacyFeatureFlag, true);
    assert.equal(cleared.model, "new-model");
    const clearedNormalized = store.loadNormalized();
    assert.equal(clearedNormalized?.apiKey, "");
    assert.equal(clearedNormalized?.fallbackModule, null);
    assert.equal(clearedNormalized?.lastWorking, null);
    assert.equal(clearedNormalized?.apiProtocol, undefined);
    assert.equal(clearedNormalized?.baseUrl, undefined);

    // Unwritable target: save reports through warn and returns false; it must not throw.
    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "not a directory", "utf8");
    const failedPath = path.join(blocker, "tedcub-llm-config.json");
    const warnings: Array<{ message: string; err: unknown }> = [];
    const failingStore = createLlmConfigStore(failedPath, {
      warn: (message, err) => warnings.push({ message, err }),
    });
    assert.equal(failingStore.load(), null);
    assert.equal(failingStore.loadNormalized(), null);
    assert.equal(failingStore.save({ mode: "demo" }), false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /failed to persist tedcub-llm-config\.json/);
    assert.ok(warnings[0].err instanceof Error);
  } finally {
    removeTempDir(dir);
  }
});

test("damaged nested module fields are sanitized for boot without throwing, while the raw file stays intact", async () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "tedcub-llm-config.json");
    const damagedModules = {
      zengate: {
        enabled: false,
        defaultModel: 42,
        baseUrl: ["https://bad.example/v1"],
        apiKey: { secret: true },
        models: ["good-model", 7, null, "second-model"],
        apiProtocol: "bogus-protocol",
        apiVersion: 123,
        clientCompatibility: ["claude-code"],
        reasoningLevel: 3,
        headers: { "X-Keep": "ok", "X-Number": 42, "X-Null": null },
        modelMetadata: {
          "model-a": { contextWindow: "huge", maxTokens: 2048, reasoning: "yes" },
          "model-b": { maxTokens: 1024, reasoning: true },
          "model-c": "not-an-object",
        },
        unknownNested: { keep: "on disk only" },
      },
      "openai-compatible": {
        enabled: "yes",
        defaultModel: "custom-ok",
        baseUrl: 5,
        apiKey: null,
        models: "not-an-array",
      },
      "claude-cli": "not-an-object",
      "unknown-provider": { enabled: true },
    };
    const rawFile = {
      mode: "zengate",
      modules: damagedModules,
      updatedAt: "raw-timestamp",
      legacyTopLevel: { keep: "me" },
    };
    fs.writeFileSync(filePath, `${JSON.stringify(rawFile, null, 2)}\n`, "utf8");
    const store = createLlmConfigStore(filePath, { warn: silentWarn });

    // Raw load keeps every damaged value verbatim.
    assert.deepEqual(store.load(), rawFile);
    const rawLoaded = store.load() as { modules: typeof damagedModules };
    assert.equal(rawLoaded.modules.zengate.defaultModel, 42);

    // Normalized view drops invalid scalar/list values and keeps only safe typed fields.
    const normalized = store.loadNormalized();
    assert.deepEqual(normalized, {
      mode: "zengate",
      modules: {
        zengate: {
          enabled: false,
          models: ["good-model", "second-model"],
          headers: { "X-Keep": "ok" },
          modelMetadata: {
            "model-a": { maxTokens: 2048 },
            "model-b": { maxTokens: 1024 },
          },
        },
        "openai-compatible": { enabled: false, defaultModel: "custom-ok" },
      },
      standaloneProviders: [
        {
          id: "legacy-standalone",
          name: "默认独立 API",
          enabled: false,
          apiProtocol: "openai-completions",
          baseUrl: "",
          defaultModel: "custom-ok",
        },
      ],
      activeStandaloneProviderId: "legacy-standalone",
      updatedAt: "raw-timestamp",
    });
    assert.equal((normalized as unknown as Record<string, unknown>)["legacyTopLevel"], undefined);
    const normalizedZengate = normalized?.modules?.zengate;
    assert.equal(typeof normalizedZengate?.defaultModel, "undefined");
    assert.equal(typeof normalizedZengate?.baseUrl, "undefined");
    assert.equal(typeof normalizedZengate?.apiKey, "undefined");

    // Feed the sanitized view through the real engine bootstrap. Before sanitization,
    // `defaultModel: 42` reached `.trim()` and threw; this must resolve cleanly.
    const dataDir = path.join(dir, "data");
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 60000,
      rolloverWindowTurns: 6,
      sopHubDir: null,
    });
    const engine = new ChatSopEngine(kernel, { mode: "demo" });
    // Never probe/start real gateway services from this unit test.
    (
      engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }
    ).ensureGatewayModuleReady = async () => false;
    const result = await engine.bootstrapEnabledModules(normalized?.modules, {
      fallbackModule: normalized?.fallbackModule ?? null,
      lastWorking: normalized?.lastWorking ?? null,
    });
    const zengate = result.modules.find((m) => m.id === "zengate");
    assert.ok(zengate, "engine exposes the damaged-but-disabled module safely");
    assert.equal(zengate.enabled, false);
    assert.equal(result.modules.find((m) => m.id === "openai-compatible")?.enabled, false);

    // Loading/normalizing/bootstrapping never rewrites the raw file.
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, "utf8")), rawFile);
  } finally {
    removeTempDir(dir);
  }
});

test("normalizePersistedLlmConfig downgrades invalid isolationMode os-user without valid osUser to dir", () => {
  const norm = normalizePersistedLlmConfig({
    cliAccounts: {
      "codex-cli": {
        accounts: [
          {
            id: "acct_bad_os",
            label: "BadOsUser",
            isolationMode: "os-user",
            sandboxConfig: { osUser: "   " },
          },
          {
            id: "acct_valid_os",
            label: "GoodOsUser",
            isolationMode: "os-user",
            sandboxConfig: { osUser: "cli_worker_1" },
          },
        ],
      },
    },
  });
  const accts = norm?.cliAccounts?.["codex-cli"]?.accounts || [];
  assert.equal(accts.find((a) => a.id === "acct_bad_os")?.isolationMode, undefined);
  assert.equal(accts.find((a) => a.id === "acct_valid_os")?.isolationMode, "os-user");
});
