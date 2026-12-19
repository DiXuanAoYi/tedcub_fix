import assert from "node:assert/strict";
import test from "node:test";
import type { HealthInfo } from "../api";
import {
  AUTH_PRESET_OPTIONS,
  MAX_TEXTAREA_HEIGHT_PX,
  formatBytes,
  getAvailableModelsForMode,
  getProviderShortLabelForMode,
} from "./composer-options";

test("formatBytes switches units at 1KB/1MB/1GB boundaries", () => {
  assert.equal(formatBytes(0), "0B");
  assert.equal(formatBytes(1023), "1023B");
  assert.equal(formatBytes(1024), "1.0KB");
  assert.equal(formatBytes(1536), "1.5KB");
  assert.equal(formatBytes(1024 * 1024), "1.0MB");
  assert.equal(formatBytes(1024 * 1024 * 1024), "1.00GB");
  assert.equal(MAX_TEXTAREA_HEIGHT_PX, 180);
});

test("getProviderShortLabelForMode: fixed labels, zh/en custom + demo, provider fallback", () => {
  assert.equal(getProviderShortLabelForMode("gemini-cli", null, true), "Antigravity");
  assert.equal(getProviderShortLabelForMode("codebuddy-cli", null, false), "CodeBuddy");
  assert.equal(getProviderShortLabelForMode("ninerouter", null, true), "9Router");
  assert.equal(getProviderShortLabelForMode("zengate", null, true), "ZenGate");
  assert.equal(getProviderShortLabelForMode("openai-compatible", null, true), "独立 API");
  assert.equal(getProviderShortLabelForMode("openai-compatible", null, false), "Custom API");
  assert.equal(getProviderShortLabelForMode("demo", null, true), "离线演示");
  assert.equal(getProviderShortLabelForMode("demo", null, false), "Demo");
  const health = {
    providers: [{ id: "my-route", shortName: "Route", shortNameZh: "路由" }],
  } as unknown as HealthInfo;
  assert.equal(getProviderShortLabelForMode("my-route", health, true), "路由");
  assert.equal(getProviderShortLabelForMode("my-route", health, false), "Route");
  assert.equal(getProviderShortLabelForMode("unknown", health, true), "模型");
  assert.equal(getProviderShortLabelForMode("unknown", undefined, false), "Model");
});

test("getAvailableModelsForMode: module list wins, then per-mode sources, dedupe + active model", () => {
  assert.deepEqual(getAvailableModelsForMode("demo", null), []);
  const health = {
    llm: {
      mode: "ollama",
      model: "llama3",
      geminiCliModels: ["g1", "g2"],
      availableModels: [{ id: "m-live" }],
    },
    modules: [
      { id: "codex-cli", models: ["cx-a", "cx-a", ""] },
      { id: "claude-cli", models: [] },
    ],
    providers: [
      { id: "claude-cli", presetModels: ["claude-1"] },
      { id: "codex-cli", presetModels: ["should-not-be-used"] },
      { id: "ninerouter", presetModels: ["nr-preset"] },
      { id: "zengate", presetModels: ["zg-preset"] },
    ],
  } as unknown as HealthInfo;
  // module list takes priority and filters empties / dupes
  assert.deepEqual(getAvailableModelsForMode("codex-cli", health), ["cx-a"]);
  // module exists but empty → provider presetModels
  assert.deepEqual(getAvailableModelsForMode("claude-cli", health), ["claude-1"]);
  // gemini uses health.llm.geminiCliModels
  assert.deepEqual(getAvailableModelsForMode("gemini-cli", health), ["g1", "g2"]);
  // ollama only reads live list when active mode matches
  assert.deepEqual(getAvailableModelsForMode("ollama", health), ["m-live"]);
  // ninerouter: live list empty (mode is ollama) → preset fallback
  assert.deepEqual(getAvailableModelsForMode("ninerouter", health), ["nr-preset"]);
  // openai-compatible only exposes current model when active
  assert.deepEqual(getAvailableModelsForMode("openai-compatible", health), []);
  // unknown mode → demo-local, active model appended once
  assert.deepEqual(getAvailableModelsForMode("demo", health, "demo-local"), ["demo-local"]);
  assert.deepEqual(getAvailableModelsForMode("claude-cli", health, "claude-1"), ["claude-1"]);
  // gemini fallback list is used when health has no explicit list
  const bare = { llm: { mode: "demo" }, providers: [] } as unknown as HealthInfo;
  const gemini = getAvailableModelsForMode("gemini-cli", bare);
  assert.equal(gemini.length > 10, true);
  assert.equal(gemini.includes("claude-sonnet-5-5-low"), true);
});

test("AUTH_PRESET_OPTIONS keeps the three permission presets in order", () => {
  assert.deepEqual(AUTH_PRESET_OPTIONS.map((o) => o.id), ["readonly", "workspace", "full-auto"]);
  assert.equal(AUTH_PRESET_OPTIONS[2].badgeZh, "免打扰");
  assert.equal(AUTH_PRESET_OPTIONS[0].badgeEn, "Default");
});
