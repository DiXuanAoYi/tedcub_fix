import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createLlmConfigStore,
  loadPersistedLlmConfigFile,
  normalizePersistedLlmConfig,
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
        reasoningLevel: "high",
        modelMetadata: { "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true } },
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

    const loaded = store.load();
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
    const merged = store.load();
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
    const cleared = restarted.load();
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
    assert.equal(store.load()?.model, "next-model");
    assert.equal(store.load()?.mode, "claude-cli");
    assert.equal(store.load()?.fallbackModule, null);
    assert.deepEqual(store.load()?.modules, partialModules.modules);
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
        unknownTopLevel: "must be dropped",
        __proto__: { polluted: true },
      }),
      "utf8",
    );
    const normalized = loadPersistedLlmConfigFile(filePath);
    assert.deepEqual(normalized, { modules: { "openai-compatible": slot } });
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
      "claude-cli",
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

test("saving over a corrupt config recovers, drops unknown fields, and reports write failures without throwing", () => {
  const dir = makeTempDir();
  try {
    const filePath = path.join(dir, "tedcub-llm-config.json");
    fs.writeFileSync(filePath, "{definitely-broken", "utf8");
    const store = createLlmConfigStore(filePath, {
      now: () => new Date(Date.UTC(2026, 0, 3, 0, 0, 0)),
      warn: silentWarn,
    });
    assert.equal(store.save({ mode: "demo" }), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, "utf8")), {
      mode: "demo",
      updatedAt: "2026-01-03T00:00:00.000Z",
    });

    // Unknown legacy keys are not carried forward into the rewritten file.
    fs.writeFileSync(
      filePath,
      JSON.stringify({ mode: "demo", model: "kept", legacyKey: "dropped", updatedAt: "old" }),
      "utf8",
    );
    assert.equal(store.save({ fallbackModule: "ninerouter" }), true);
    const rewritten = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
    assert.equal(rewritten.model, "kept", "known previous fields survive the merge");
    assert.equal(rewritten.legacyKey, undefined);
    assert.equal(rewritten.updatedAt, "2026-01-03T00:00:00.000Z");

    // Unwritable target: save reports through warn and returns false; it must not throw.
    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "not a directory", "utf8");
    const failedPath = path.join(blocker, "tedcub-llm-config.json");
    const warnings: Array<{ message: string; err: unknown }> = [];
    const failingStore = createLlmConfigStore(failedPath, {
      warn: (message, err) => warnings.push({ message, err }),
    });
    assert.equal(failingStore.load(), null);
    assert.equal(failingStore.save({ mode: "demo" }), false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0].message, /failed to persist tedcub-llm-config\.json/);
    assert.ok(warnings[0].err instanceof Error);
  } finally {
    removeTempDir(dir);
  }
});
