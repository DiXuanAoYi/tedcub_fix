import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createLlmConfigStore } from "./llm-config.js";
import { StandaloneProviderManager, toPublicStandaloneProvider } from "./standalone-providers.js";

function makeTempFile(): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-standalone-"));
  return { dir, file: path.join(dir, "tedcub-llm-config.json") };
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Windows may keep a handle briefly; best-effort cleanup.
  }
}

test("legacy single-slot config is migrated to a multi-provider entry with secrets redacted publicly", () => {
  const { dir, file } = makeTempFile();
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({
        mode: "openai-compatible",
        modules: {
          "openai-compatible": {
            enabled: true,
            apiProtocol: "openai-responses",
            baseUrl: "https://api.example.com/v1",
            apiKey: "sk-legacy-secret",
            defaultModel: "legacy-model",
            models: ["legacy-model", "legacy-model-2"],
            headers: { "X-Private": "header-secret" },
            reasoningLevel: "high",
          },
        },
      }),
      "utf8",
    );
    const store = createLlmConfigStore(file, { warn: () => {} });
    const manager = new StandaloneProviderManager(store);
    const listed = manager.list();
    assert.equal(listed.activeStandaloneProviderId, "legacy-standalone");
    assert.equal(listed.providers.length, 1);
    const migrated = listed.providers[0];
    assert.equal(migrated.name, "默认独立 API");
    assert.equal(migrated.apiProtocol, "openai-responses");
    assert.equal(migrated.baseUrl, "https://api.example.com/v1");
    assert.equal(migrated.apiKey, "sk-legacy-secret");
    assert.equal(migrated.defaultModel, "legacy-model");
    assert.deepEqual(migrated.models, ["legacy-model", "legacy-model-2"]);
    assert.equal("reasoningLevel" in migrated, false);

    const publicState = toPublicStandaloneProvider(migrated, listed.activeStandaloneProviderId);
    assert.equal(publicState.isActive, true);
    assert.equal(publicState.hasApiKey, true);
    assert.deepEqual(publicState.headerNames, ["X-Private"]);
    assert.equal("apiKey" in publicState, false);
    assert.equal("headers" in publicState, false);
    assert.equal(JSON.stringify(publicState).includes("sk-legacy-secret"), false);
    assert.equal(JSON.stringify(publicState).includes("header-secret"), false);
  } finally {
    removeDir(dir);
  }
});

test("standalone providers support multiple instances, active switching, secret-preserving edits and removal", () => {
  const { dir, file } = makeTempFile();
  try {
    const store = createLlmConfigStore(file, { warn: () => {} });
    const manager = new StandaloneProviderManager(store);
    assert.deepEqual(manager.list(), { providers: [], activeStandaloneProviderId: null });

    const first = manager.upsert({
      name: "主通道",
      apiProtocol: "openai-completions",
      baseUrl: "https://api.example.com/v1/chat/completions/",
      apiKey: "sk-first-secret",
      defaultModel: "model-a",
      models: ["model-a", "model-b"],
      headers: { "X-Title": "Tedcub" },
    });
    assert.equal(first.error, undefined);
    assert.equal(first.activeStandaloneProviderId, first.provider.id);
    assert.equal(first.provider.baseUrl, "https://api.example.com/v1");
    const firstId = first.provider.id;

    // Blank and masked secrets on edit never overwrite the stored key.
    const blankEdit = manager.upsert({ id: firstId, name: "主通道（改）", apiKey: "" });
    assert.equal(blankEdit.provider.apiKey, "sk-first-secret");
    const maskedEdit = manager.upsert({ id: firstId, apiKey: "••••••••" });
    assert.equal(maskedEdit.provider.apiKey, "sk-first-secret");
    assert.equal(maskedEdit.provider.name, "主通道（改）");

    const second = manager.upsert({
      name: "备用通道",
      apiProtocol: "anthropic-messages",
      baseUrl: "https://api.anthropic.com/v1/messages",
      apiKey: "sk-second-secret",
      defaultModel: "model-claude",
      models: ["model-claude"],
    });
    const secondId = second.provider.id;
    assert.notEqual(secondId, firstId);
    assert.equal(second.activeStandaloneProviderId, firstId);
    assert.equal(second.provider.baseUrl, "https://api.anthropic.com");
    let listed = manager.listPublic();
    assert.equal(listed.providers.length, 2);
    assert.deepEqual(
      listed.providers.map((p) => [p.id, p.isActive, p.hasApiKey]),
      [
        [firstId, true, true],
        [secondId, false, true],
      ],
    );
    assert.equal(JSON.stringify(listed).includes("sk-first-secret"), false);
    assert.equal(JSON.stringify(listed).includes("sk-second-secret"), false);

    manager.setActive(secondId);
    assert.equal(manager.list().activeStandaloneProviderId, secondId);

    // A stale mirrored module slot must not override the authoritative active provider on boot.
    store.save({
      modules: {
        "openai-compatible": {
          enabled: true,
          baseUrl: "https://stale.example/v1",
          apiKey: "sk-stale-secret",
          defaultModel: "stale-model",
        },
      },
    });
    const normalized = store.loadNormalized();
    assert.equal(normalized?.activeStandaloneProviderId, secondId);
    const mirror = normalized?.modules?.["openai-compatible"];
    assert.equal(mirror?.baseUrl, "https://api.anthropic.com");
    assert.equal(mirror?.apiKey, "sk-second-secret");
    assert.equal(mirror?.defaultModel, "model-claude");
    assert.equal(mirror?.apiProtocol, "anthropic-messages");
    assert.equal(mirror?.enabled, true);

    // Removing the active provider promotes the remaining enabled one.
    const removedActive = manager.remove(secondId);
    assert.deepEqual(removedActive, { removed: true, activeStandaloneProviderId: firstId });
    assert.deepEqual(
      manager.listPublic().providers.map((p) => p.isActive),
      [true],
    );

    // Removing the last provider leaves no standalone mirror for the boot path to resurrect.
    const removedLast = manager.remove(firstId);
    assert.deepEqual(removedLast, { removed: true, activeStandaloneProviderId: null });
    const emptyNormalized = store.loadNormalized();
    assert.deepEqual(emptyNormalized?.standaloneProviders, []);
    assert.equal(emptyNormalized?.activeStandaloneProviderId, null);
    assert.equal(emptyNormalized?.modules?.["openai-compatible"], undefined);

    // Unknown ids are rejected without mutating the list.
    assert.deepEqual(manager.remove("missing-id"), {
      removed: false,
      activeStandaloneProviderId: null,
    });
    assert.equal(manager.setActive("missing-id"), null);
  } finally {
    removeDir(dir);
  }
});

test("invalid base URLs and unsafe headers are rejected by the standalone manager", () => {
  const { dir, file } = makeTempFile();
  try {
    const manager = new StandaloneProviderManager(createLlmConfigStore(file, { warn: () => {} }));
    const badUrl = manager.upsert({ name: "bad", baseUrl: "ftp://example.com/v1" });
    assert.match(badUrl.error ?? "", /Base URL/);
    assert.deepEqual(manager.list().providers, []);

    const badHeader = manager.upsert({
      name: "bad-header",
      baseUrl: "https://api.example.com/v1",
      headers: { Host: "evil.example" },
    });
    assert.ok(badHeader.error);
    assert.deepEqual(manager.list().providers, []);
  } finally {
    removeDir(dir);
  }
});
