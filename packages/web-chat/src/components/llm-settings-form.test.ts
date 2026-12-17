import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProviderModulePublicState } from "@chat-sop/provider-plugins";
import { OpenAiApiSettingsFields } from "./openai-api-settings-fields";
import {
  API_PROTOCOL_DESCRIPTORS,
  CLIENT_COMPATIBILITY_CAVEAT_EN,
  CLIENT_COMPATIBILITY_CAVEAT_ZH,
  DEFAULT_CONTEXT_WINDOW,
  applyCustomFormPatch,
  applyHealthMutationPatch,
  buildContextSavePayload,
  buildCustomApiSavePayload,
  buildEndpointPreview,
  buildModelDiscoveryPayload,
  buildModelMetadataFromDrafts,
  contextTokenStateFromHealth,
  createInitialLlmSettingsFormState,
  createLlmSettingsFormState,
  discoveryConnectionSignature,
  extractSavedCustomApiState,
  formatLlmFieldError,
  mergeAffectedModules,
  normalizeBaseUrlForProtocolClient,
  parseCustomHeadersText,
  parseModelIds,
  rebaseCustomApiFormAfterSave,
  resolveContextEffectiveLimit,
  withMetadataDraft,
  type CustomApiValidationContext,
  type LlmSettingsFormState,
} from "./llm-settings-form";
import type { HealthInfo } from "../api";

const BASE_CTX: CustomApiValidationContext = {
  enableAfterSave: true,
  hasSavedApiKey: false,
  savedBaseUrl: "",
  savedApiProtocol: "openai-completions",
  savedDefaultModel: "",
};

function formState(patch: Partial<LlmSettingsFormState> = {}): LlmSettingsFormState {
  return {
    ...createInitialLlmSettingsFormState(),
    baseUrl: "https://api.example.com/v1",
    apiKey: "sk-test",
    modelsText: "model-a, model-b",
    defaultModel: "model-b",
    ...patch,
  };
}

test("defaultModel save keeps the explicitly selected model and never falls back to the first item", () => {
  const result = buildCustomApiSavePayload(
    formState({ modelsText: "model-a, model-b, model-c", defaultModel: "model-c" }),
    BASE_CTX,
  );
  assert.deepEqual(result.errors, {});
  assert.ok(result.payload);
  assert.equal(result.payload.defaultModel, "model-c");
  assert.deepEqual(result.payload.models, ["model-a", "model-b", "model-c"]);
  assert.equal(result.payload.enabled, true);
  assert.equal(result.payload.apiProtocol, "openai-completions");
  assert.equal(result.payload.apiKey, "sk-test");
  assert.equal(result.payload.baseUrl, "https://api.example.com/v1");
  // No clear flag unless the user explicitly clicked clear.
  assert.equal("clearApiKey" in (result.payload as object), false);
  // Header text is empty -> omit headers so previously saved headers stay untouched.
  assert.equal("headers" in (result.payload as object), false);
  // reasoningLevel is unset -> an explicit null clears any previously saved level (backend accepts null).
  assert.equal(result.payload.reasoningLevel, null);
});

test("empty model list is invalid and never fabricates gpt-4.1", () => {
  const result = buildCustomApiSavePayload(
    formState({ modelsText: " , \n , ", defaultModel: "" }),
    BASE_CTX,
  );
  assert.equal(result.payload, null);
  assert.equal(result.errors.models?.code, "models.empty");
  assert.equal(result.errors.defaultModel?.code, "defaultModel.required");
  assert.equal(JSON.stringify(result).includes("gpt-4.1"), false);
});

test("defaultModel must be the preserved saved default or one of the listed models", () => {
  const unknownDefault = buildCustomApiSavePayload(
    formState({ defaultModel: "not-listed" }),
    { ...BASE_CTX, savedDefaultModel: "saved-default" },
  );
  assert.equal(unknownDefault.payload, null);
  assert.equal(unknownDefault.errors.defaultModel?.code, "defaultModel.notInList");

  const missingDefault = buildCustomApiSavePayload(
    formState({ defaultModel: "" }),
    BASE_CTX,
  );
  assert.equal(missingDefault.payload, null);
  assert.equal(missingDefault.errors.defaultModel?.code, "defaultModel.required");

  // Saved stale default not present in the list: shown + preserved, not silently replaced.
  const preserved = buildCustomApiSavePayload(
    formState({ modelsText: "model-a", defaultModel: "saved-default" }),
    { ...BASE_CTX, savedDefaultModel: "saved-default" },
  );
  assert.deepEqual(preserved.errors, {});
  assert.equal(preserved.payload?.defaultModel, "saved-default");
  assert.deepEqual(preserved.payload?.models, ["model-a"]);
});

test("base URL validation rejects empty / non-URL / non-http(s) endpoints", () => {
  assert.equal(
    buildCustomApiSavePayload(formState({ baseUrl: "" }), BASE_CTX).errors.baseUrl?.code,
    "baseUrl.required",
  );
  assert.equal(
    buildCustomApiSavePayload(formState({ baseUrl: "not a url" }), BASE_CTX).errors.baseUrl?.code,
    "baseUrl.invalid",
  );
  assert.equal(
    buildCustomApiSavePayload(formState({ baseUrl: "ftp://example.com/v1" }), BASE_CTX).errors
      .baseUrl?.code,
    "baseUrl.protocol",
  );
  const http = buildCustomApiSavePayload(
    formState({ baseUrl: "http://127.0.0.1:11434/v1" }),
    BASE_CTX,
  );
  assert.equal(http.errors.baseUrl, undefined);
  assert.equal(http.payload?.baseUrl, "http://127.0.0.1:11434/v1");
});

test("apiVersion is validated as a bounded token", () => {
  const ok = buildCustomApiSavePayload(formState({ apiVersion: " 2023-06-01 " }), BASE_CTX);
  assert.equal(ok.errors.apiVersion, undefined);
  assert.equal(ok.payload?.apiVersion, "2023-06-01");

  for (const bad of ["bad/version", "x".repeat(33), "with space", "token;drop"]) {
    const res = buildCustomApiSavePayload(formState({ apiVersion: bad }), BASE_CTX);
    assert.equal(res.payload, null, `apiVersion ${bad} must be rejected`);
    assert.equal(res.errors.apiVersion?.code, "apiVersion.invalid");
  }
});

test("custom headers text parser accepts valid lines, keeps colons in values, rejects unsafe input", () => {
  const ok = parseCustomHeadersText(
    "X-Title: Tedcub\nX-Custom: a:b:c\n\n  X-Trace-Id :  abc123  \n",
  );
  assert.equal(ok.error, null);
  assert.deepEqual(ok.headers, {
    "X-Title": "Tedcub",
    "X-Custom": "a:b:c",
    "X-Trace-Id": "abc123",
  });

  const missingColon = parseCustomHeadersText("X-Title Tedcub");
  assert.equal(missingColon.error?.code, "headers.syntax");
  assert.equal(missingColon.error?.line, 1);

  const invalidName = parseCustomHeadersText("Bad Header: x");
  assert.equal(invalidName.error?.code, "headers.invalidName");

  for (const reserved of ["Authorization", "x-api-key", "X-Goog-Api-Key", "Host", "Cookie"]) {
    const res = parseCustomHeadersText(`${reserved}: value`);
    assert.equal(res.error?.code, "headers.reservedName", `${reserved} must be rejected`);
  }

  const nonLatin = parseCustomHeadersText("X-Note: 中文值");
  assert.equal(nonLatin.error?.code, "headers.invalidValue");

  const control = parseCustomHeadersText("X-Note: bad\u0001value");
  assert.equal(control.error?.code, "headers.invalidValue");

  const duplicate = parseCustomHeadersText("X-Title: a\nx-title: b");
  assert.equal(duplicate.error?.code, "headers.duplicate");
  assert.equal(duplicate.error?.line, 2);

  const tooMany = parseCustomHeadersText(
    Array.from({ length: 33 }, (_, i) => `X-H${i}: v`).join("\n"),
  );
  assert.equal(tooMany.error?.code, "headers.tooMany");

  // Error objects never echo the (potentially secret) header value.
  const secretValue = "super-secret-value-123";
  const invalidValue = parseCustomHeadersText(`X-Title: ${secretValue}\u0000`);
  assert.equal(JSON.stringify(invalidValue.error).includes(secretValue), false);
});

test("save payload sends parsed headers only when text is non-empty, or clears with {}", () => {
  const withInput = buildCustomApiSavePayload(
    formState({ headersText: "X-Title: Tedcub\nX-Trace: abc" }),
    BASE_CTX,
  );
  assert.deepEqual(withInput.payload?.headers, { "X-Title": "Tedcub", "X-Trace": "abc" });

  const cleared = buildCustomApiSavePayload(formState({ headersCleared: true }), BASE_CTX);
  assert.deepEqual(cleared.payload?.headers, {});

  const kept = buildCustomApiSavePayload(formState({}), BASE_CTX);
  assert.equal(kept.payload && "headers" in kept.payload, false);

  const invalid = buildCustomApiSavePayload(
    formState({ headersText: "Authorization: Bearer nope" }),
    BASE_CTX,
  );
  assert.equal(invalid.payload, null);
  assert.equal(invalid.errors.headers?.code, "headers.reservedName");
});

test("model metadata overrides are validated and sent as numbers; invalid numbers block the save", () => {
  let state = formState();
  state = withMetadataDraft(state, "model-b", {
    contextWindow: " 200000 ",
    maxTokens: "16000",
    reasoning: "true",
  });
  const ok = buildCustomApiSavePayload(state, BASE_CTX);
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.payload?.modelMetadata, {
    "model-b": { contextWindow: 200000, maxTokens: 16000, reasoning: true },
  });

  const badNumber = withMetadataDraft(formState(), "model-b", { contextWindow: "12abc" });
  const badRes = buildCustomApiSavePayload(badNumber, BASE_CTX);
  assert.equal(badRes.payload, null);
  assert.equal(badRes.errors.metadata?.["model-b"]?.contextWindow?.code, "metadata.contextWindow.invalid");

  const zero = withMetadataDraft(formState(), "model-b", { maxTokens: "0" });
  assert.equal(
    buildCustomApiSavePayload(zero, BASE_CTX).errors.metadata?.["model-b"]?.maxOutputTokens?.code,
    "metadata.maxTokens.invalid",
  );

  const exceeds = withMetadataDraft(
    withMetadataDraft(formState(), "model-b", { contextWindow: "8000" }),
    "model-b",
    { maxTokens: "9000" },
  );
  assert.equal(
    buildCustomApiSavePayload(exceeds, BASE_CTX).errors.metadata?.["model-b"]?.maxOutputTokens
      ?.code,
    "metadata.maxTokens.exceedsContextWindow",
  );

  const unsupported = withMetadataDraft(formState(), "model-b", { reasoning: "false" });
  assert.deepEqual(buildCustomApiSavePayload(unsupported, BASE_CTX).payload?.modelMetadata, {
    "model-b": { reasoning: false },
  });

  // Empty drafts produce an empty map (explicitly clearing all overrides).
  const empty = buildCustomApiSavePayload(formState(), BASE_CTX);
  assert.deepEqual(empty.payload?.modelMetadata, {});
});

test("buildModelMetadataFromDrafts ignores cleared entries and prototype-polluting keys", () => {
  const result = buildModelMetadataFromDrafts({
    " model-a ": { contextWindow: "", maxTokens: "", reasoning: "" },
    ["__proto__"]: { contextWindow: "1", maxTokens: "", reasoning: "" },
    "model-c": { contextWindow: "", maxTokens: "4096", reasoning: "" },
  });
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.metadata, { "model-c": { maxTokens: 4096 } });
});

test("api key rules: required for remote, saved key reuse, re-entry after protocol/origin change, loopback exempt", () => {
  const missing = buildCustomApiSavePayload(formState({ apiKey: "" }), BASE_CTX);
  assert.equal(missing.payload, null);
  assert.equal(missing.errors.apiKey?.code, "apiKey.required");

  // Same origin + protocol with a saved key: leave apiKey out (blank input keeps it), no error.
  const reuse = buildCustomApiSavePayload(
    formState({ apiKey: "", baseUrl: "https://api.example.com/v1/other" }),
    {
      ...BASE_CTX,
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
    },
  );
  assert.equal(reuse.errors.apiKey, undefined);
  assert.equal(reuse.payload && "apiKey" in reuse.payload, false);

  const originChanged = buildCustomApiSavePayload(
    formState({ apiKey: "", baseUrl: "https://other.example.com/v1" }),
    {
      ...BASE_CTX,
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
    },
  );
  assert.equal(originChanged.payload, null);
  assert.equal(originChanged.errors.apiKey?.code, "apiKey.requiredAfterConnectionChange");

  const protocolChanged = buildCustomApiSavePayload(
    formState({ apiKey: "", apiProtocol: "anthropic-messages" }),
    {
      ...BASE_CTX,
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
    },
  );
  assert.equal(protocolChanged.payload, null);
  assert.equal(protocolChanged.errors.apiKey?.code, "apiKey.requiredAfterConnectionChange");

  const loopback = buildCustomApiSavePayload(
    formState({ apiKey: "", baseUrl: "http://127.0.0.1:11434/v1" }),
    BASE_CTX,
  );
  assert.deepEqual(loopback.errors, {});
  assert.ok(loopback.payload);
  assert.equal("apiKey" in (loopback.payload as object), false);

  const localhost = buildCustomApiSavePayload(
    formState({ apiKey: "", baseUrl: "http://localhost:8080/v1" }),
    BASE_CTX,
  );
  assert.deepEqual(localhost.errors, {});

  // loopback with a saved key does not require re-entry after a protocol change either.
  const loopbackSaved = buildCustomApiSavePayload(
    formState({
      apiKey: "",
      baseUrl: "http://127.0.0.1:11434/v1",
      apiProtocol: "openai-responses",
    }),
    {
      ...BASE_CTX,
      hasSavedApiKey: true,
      savedBaseUrl: "http://127.0.0.1:11434/v1",
      savedApiProtocol: "openai-completions",
    },
  );
  assert.deepEqual(loopbackSaved.errors, {});
});

test("clearApiKey is sent only after the user clicks clear; new key wins over a pending clear", () => {
  const clearing = buildCustomApiSavePayload(
    formState({
      apiKey: "",
      clearApiKey: true,
      modelsText: "model-a, model-b",
      defaultModel: "model-b",
    }),
    { ...BASE_CTX, hasSavedApiKey: true, savedBaseUrl: "https://api.example.com/v1" },
  );
  assert.deepEqual(clearing.errors, {});
  assert.equal(clearing.payload?.clearApiKey, true);
  assert.equal("apiKey" in (clearing.payload as object), false);
  assert.equal(clearing.payload?.enabled, true);

  const replaced = buildCustomApiSavePayload(
    formState({ apiKey: "sk-new", clearApiKey: true }),
    { ...BASE_CTX, hasSavedApiKey: true, savedBaseUrl: "https://api.example.com/v1" },
  );
  assert.equal(replaced.payload?.apiKey, "sk-new");
  assert.equal("clearApiKey" in (replaced.payload as object), false);
});

test("discovery payload: typed key only when present, connection change drops saved headers, never changes defaultModel", () => {
  const state = formState({ apiKey: "sk-typed", headersText: "X-Title: Tedcub" });
  const res = buildModelDiscoveryPayload(state, {
    hasSavedApiKey: true,
    savedBaseUrl: "https://api.example.com/v1",
    savedApiProtocol: "openai-completions",
    hasSavedHeaders: true,
  });
  assert.ok(res.payload);
  assert.equal(res.payload.apiKey, "sk-typed");
  assert.equal(res.payload.baseUrl, "https://api.example.com/v1");
  assert.equal(res.payload.apiProtocol, "openai-completions");
  assert.equal(res.payload.apiVersion, "");
  assert.equal(res.payload.clientCompatibility, "default");
  assert.deepEqual(res.payload.headers, { "X-Title": "Tedcub" });
  assert.equal("defaultModel" in (res.payload as object), false);
  assert.equal("models" in (res.payload as object), false);
  // pure helper: original state untouched (no defaultModel mutation side effect)
  assert.equal(state.defaultModel, "model-b");

  const savedKey = buildModelDiscoveryPayload(formState({ apiKey: "" }), {
    hasSavedApiKey: true,
    savedBaseUrl: "https://api.example.com/v1",
    savedApiProtocol: "openai-completions",
    hasSavedHeaders: true,
  });
  assert.equal(savedKey.errors.apiKey, undefined);
  assert.equal("apiKey" in (savedKey.payload as object), false);

  const changed = buildModelDiscoveryPayload(
    formState({ apiKey: "", baseUrl: "https://new.example.com/v1" }),
    {
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
      hasSavedHeaders: true,
    },
  );
  assert.equal(changed.payload, null);
  assert.equal(changed.errors.apiKey?.code, "apiKey.requiredAfterConnectionChange");

  // A typed key on a new origin is fine, and old scoped headers are not reused by default.
  const newOriginTyped = buildModelDiscoveryPayload(
    formState({ apiKey: "sk-new", baseUrl: "https://new.example.com/v1" }),
    {
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
      hasSavedHeaders: true,
    },
  );
  assert.deepEqual(newOriginTyped.errors, {});
  assert.equal(newOriginTyped.payload?.apiKey, "sk-new");
  assert.deepEqual(newOriginTyped.payload?.headers, {});

  const missing = buildModelDiscoveryPayload(formState({ apiKey: "" }), {
    hasSavedApiKey: false,
    savedBaseUrl: "",
    savedApiProtocol: "openai-completions",
    hasSavedHeaders: false,
  });
  assert.equal(missing.payload, null);
  assert.equal(missing.errors.apiKey?.code, "apiKey.required");

  const loopback = buildModelDiscoveryPayload(
    formState({ apiKey: "", baseUrl: "http://127.0.0.1:11434/v1" }),
    {
      hasSavedApiKey: false,
      savedBaseUrl: "",
      savedApiProtocol: "openai-completions",
      hasSavedHeaders: false,
    },
  );
  assert.deepEqual(loopback.errors, {});

  const invalidHeaders = buildModelDiscoveryPayload(
    formState({ headersText: "Bad Header: x" }),
    {
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
      savedApiProtocol: "openai-completions",
      hasSavedHeaders: false,
    },
  );
  assert.equal(invalidHeaders.payload, null);
  assert.equal(invalidHeaders.errors.headers?.code, "headers.invalidName");
});

test("rebaseCustomApiFormAfterSave mirrors the saved module and clears secret drafts", () => {
  const prev = formState({
    apiKey: "sk-typed",
    clearApiKey: true,
    headersCleared: true,
    headersText: "X-Title: Tedcub",
    modelsText: "model-a",
    defaultModel: "stale-default",
  });
  const module = {
    id: "openai-compatible",
    enabled: true,
    available: true,
    defaultModel: "stale-default",
    baseUrl: "https://saved.example.com/v1",
    models: ["model-a", "stale-default"],
    apiProtocol: "anthropic-messages",
    apiVersion: "2023-06-01",
    clientCompatibility: "codex-cli",
    reasoningLevel: "medium",
    modelMetadata: { "stale-default": { contextWindow: 200000, maxTokens: 16000, reasoning: true } },
    hasApiKey: true,
  } as ProviderModulePublicState;
  const next = rebaseCustomApiFormAfterSave(prev, module);
  assert.equal(next.apiKey, "");
  assert.equal(next.clearApiKey, false);
  assert.equal(next.headersCleared, false);
  // Header values are write-only: after a save the draft text is cleared.
  assert.equal(next.headersText, "");
  assert.equal(next.modelsText, "model-a, stale-default");
  assert.equal(next.defaultModel, "stale-default");
  assert.equal(next.apiProtocol, "anthropic-messages");
  assert.equal(next.apiVersion, "2023-06-01");
  assert.equal(next.clientCompatibility, "codex-cli");
  assert.equal(next.reasoningLevel, "medium");
  assert.deepEqual(next.modelMetadataDrafts, {
    "stale-default": { contextWindow: "200000", maxTokens: "16000", reasoning: "true" },
  });
});

test("parseModelIds trims, de-duplicates and splits on commas or newlines", () => {
  assert.deepEqual(parseModelIds(" a, b\nc ,, a \n "), ["a", "b", "c"]);
  assert.deepEqual(parseModelIds("   "), []);
});

test("endpoint preview follows per-protocol base URL normalization", () => {
  assert.equal(
    buildEndpointPreview("https://api.openai.com", "openai-completions"),
    "https://api.openai.com/v1/chat/completions",
  );
  assert.equal(
    buildEndpointPreview("https://api.openai.com/v1/", "openai-responses"),
    "https://api.openai.com/v1/responses",
  );
  assert.equal(
    buildEndpointPreview("https://api.anthropic.com/v1", "anthropic-messages"),
    "https://api.anthropic.com/v1/messages",
  );
  assert.equal(
    buildEndpointPreview("https://generativelanguage.googleapis.com", "google-generative-ai", "", "gemini-2.5-flash"),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
  );
  assert.equal(
    buildEndpointPreview("https://generativelanguage.googleapis.com", "google-generative-ai", "v1", ""),
    "https://generativelanguage.googleapis.com/v1/models/{model}:generateContent",
  );
  assert.equal(buildEndpointPreview("not a url", "openai-completions"), "");
  assert.equal(buildEndpointPreview("", "openai-completions"), "");
});

test("context save: auto mode with a matched profile switches to manual when the chosen limit differs", () => {
  const payload = buildContextSavePayload(
    { softTokenLimit: 90000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: " /tmp/hub ", workspaceRootDir: "" },
    { mode: "auto", effectiveLimit: 60000, recommendedLimit: 60000, profileMatched: true, activeOverrideLimit: null },
  );
  assert.equal(payload.rolloverSoftTokenLimit, 90000);
  assert.equal(payload.rolloverSoftTokenMode, "manual");
  assert.equal(payload.modelTokenOverride, undefined);
  assert.equal(payload.sopHubDir, "/tmp/hub");
  assert.equal(payload.workspaceRootDir, null);

  const effective = resolveContextEffectiveLimit(
    {
      context: {
        rolloverSoftTokenLimit: 90000,
        rolloverSoftTokenMode: "manual",
        rolloverWindowTurns: 6,
        autoRolloverBaton: true,
        rolloverCarryoverTurns: 2,
      },
      tokenOptimization: {
        mode: "manual",
        configuredLimit: 90000,
        effectiveLimit: 90000,
        presets: [16000, 32000, 60000, 90000, 120000],
        provider: "openai-compatible",
        model: "model-b",
        profile: { matched: true, familyLabel: "", recommendedSoftTokenLimit: 60000, recommendedHardTokenLimit: null, contextTier: "mid-64k-128k", referenceInputUsdPer1M: 0, reasonZh: "", reasonEn: "" },
      },
    },
    60000,
  );
  assert.equal(effective, 90000);
});

test("context save: auto mode keeps auto when the chosen limit equals the auto-resolved effective limit", () => {
  const payload = buildContextSavePayload(
    { softTokenLimit: 60000, autoRolloverBaton: false, carryoverTurns: 4, sopHubDir: "", workspaceRootDir: "" },
    { mode: "auto", effectiveLimit: 60000, recommendedLimit: 60000, profileMatched: true, activeOverrideLimit: null },
  );
  assert.equal(payload.rolloverSoftTokenMode, undefined);
  assert.equal(payload.modelTokenOverride, undefined);
  assert.equal(payload.rolloverSoftTokenLimit, 60000);
  assert.equal(payload.autoRolloverBaton, false);
  assert.equal(payload.rolloverCarryoverTurns, 4);
  assert.equal(payload.sopHubDir, null);
  assert.equal(payload.workspaceRootDir, null);
});

test("context save: an unmatched model in auto mode needs no mode switch", () => {
  const payload = buildContextSavePayload(
    { softTokenLimit: 32000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: "", workspaceRootDir: "" },
    { mode: "auto", effectiveLimit: 60000, recommendedLimit: null, profileMatched: false, activeOverrideLimit: null },
  );
  assert.equal(payload.rolloverSoftTokenMode, undefined);
  assert.equal(payload.rolloverSoftTokenLimit, 32000);
});

test("context save: an active per-model override is pinned to the chosen value (even in manual mode)", () => {
  const autoWithOverride = buildContextSavePayload(
    { softTokenLimit: 90000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: "", workspaceRootDir: "" },
    { mode: "auto", effectiveLimit: 120000, recommendedLimit: 60000, profileMatched: true, activeOverrideLimit: 120000 },
  );
  assert.equal(autoWithOverride.rolloverSoftTokenMode, "manual");
  assert.deepEqual(autoWithOverride.modelTokenOverride, { softTokenLimit: 90000, source: "manual" });

  const manualWithOverride = buildContextSavePayload(
    { softTokenLimit: 32000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: "", workspaceRootDir: "" },
    { mode: "manual", effectiveLimit: 120000, recommendedLimit: 60000, profileMatched: true, activeOverrideLimit: 120000 },
  );
  assert.equal(manualWithOverride.rolloverSoftTokenMode, undefined);
  assert.deepEqual(manualWithOverride.modelTokenOverride, { softTokenLimit: 32000, source: "manual" });

  const sameAsOverride = buildContextSavePayload(
    { softTokenLimit: 120000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: "", workspaceRootDir: "" },
    { mode: "auto", effectiveLimit: 120000, recommendedLimit: 60000, profileMatched: true, activeOverrideLimit: 120000 },
  );
  assert.equal(sameAsOverride.rolloverSoftTokenMode, undefined);
  assert.equal(sameAsOverride.modelTokenOverride, undefined);
});

test("contextTokenStateFromHealth reads runtime token optimization and falls back to kernel config", () => {
  const health = {
    kernelConfig: { rolloverSoftTokenLimit: 32000, rolloverSoftTokenMode: "manual" },
    tokenOptimization: undefined,
  } as unknown as HealthInfo;
  const fallback = contextTokenStateFromHealth(health);
  assert.equal(fallback.mode, "manual");
  assert.equal(fallback.effectiveLimit, 32000);
  assert.equal(fallback.profileMatched, false);
  assert.equal(fallback.activeOverrideLimit, null);

  const withOpt = {
    kernelConfig: { rolloverSoftTokenLimit: 60000 },
    tokenOptimization: {
      mode: "auto",
      effectiveLimit: 90000,
      profile: { matched: true, recommendedSoftTokenLimit: 90000 },
      activeOverride: { softTokenLimit: 120000, source: "manual" },
    },
  } as unknown as HealthInfo;
  const state = contextTokenStateFromHealth(withOpt);
  assert.equal(state.mode, "auto");
  assert.equal(state.effectiveLimit, 90000);
  assert.equal(state.profileMatched, true);
  assert.equal(state.recommendedLimit, 90000);
  assert.equal(state.activeOverrideLimit, 120000);
});

test("resolveContextEffectiveLimit prefers tokenOptimization.effectiveLimit, then context, then fallback", () => {
  assert.equal(resolveContextEffectiveLimit(undefined, 60000), 60000);
  assert.equal(
    resolveContextEffectiveLimit(
      { context: { rolloverSoftTokenLimit: 90000 } as never },
      60000,
    ),
    90000,
  );
  assert.equal(
    resolveContextEffectiveLimit(
      {
        context: { rolloverSoftTokenLimit: 90000 } as never,
        tokenOptimization: { effectiveLimit: 60000 } as never,
      },
      60000,
    ),
    60000,
  );
});

test("snapshot -> form state round-trips all standalone API fields (write-only secrets start empty)", () => {
  const snapshot = {
    customBaseUrl: "https://api.anthropic.com",
    customApiKey: "",
    customModelsText: "claude-sonnet-4-5, claude-haiku-4-5",
    customApiProtocol: "anthropic-messages" as const,
    customApiVersion: "2023-06-01",
    customDefaultModel: "claude-sonnet-4-5",
    customClientCompatibility: "claude-code" as const,
    customReasoningLevel: "high" as const,
    customContextWindow: 200000,
    customMaxOutputTokens: 16000,
    customModelMetadata: {
      "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true },
    },
    hasSavedCustomHeaders: true,
    savedCustomHeaderNames: ["X-Trace"],
    softTokenLimit: 90000,
    autoRolloverBaton: false,
    carryoverTurns: 4,
    sopHubDir: "/hub",
    workspaceRootDir: "/work",
  };
  const state = createLlmSettingsFormState(snapshot);
  assert.equal(state.baseUrl, snapshot.customBaseUrl);
  assert.equal(state.apiProtocol, "anthropic-messages");
  assert.equal(state.apiVersion, "2023-06-01");
  assert.equal(state.modelsText, snapshot.customModelsText);
  assert.equal(state.defaultModel, "claude-sonnet-4-5");
  assert.equal(state.clientCompatibility, "claude-code");
  assert.equal(state.reasoningLevel, "high");
  assert.deepEqual(state.modelMetadataDrafts["claude-sonnet-4-5"], {
    contextWindow: "200000",
    maxTokens: "16000",
    reasoning: "true",
  });
  assert.equal(state.apiKey, "");
  assert.equal(state.clearApiKey, false);
  assert.equal(state.headersText, "");
  assert.equal(state.headersCleared, false);

  const saved = extractSavedCustomApiState({
    llm: {
      mode: "openai-compatible",
      apiProtocol: "anthropic-messages",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-5",
      hasApiKey: true,
      headerNames: ["X-Trace"],
    },
    modules: [
      {
        id: "openai-compatible",
        enabled: true,
        available: true,
        defaultModel: "claude-sonnet-4-5",
        baseUrl: "https://api.anthropic.com",
        models: ["claude-sonnet-4-5", "claude-haiku-4-5"],
        apiProtocol: "anthropic-messages",
        apiVersion: "2023-06-01",
        clientCompatibility: "claude-code",
        headerNames: ["X-Trace"],
        reasoningLevel: "high",
        modelMetadata: { "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true } },
        hasApiKey: true,
      },
    ],
    kernelConfig: { rolloverSoftTokenLimit: 90000 },
  } as unknown as HealthInfo);
  assert.equal(saved.apiProtocol, "anthropic-messages");
  assert.equal(saved.apiVersion, "2023-06-01");
  assert.equal(saved.baseUrl, "https://api.anthropic.com");
  assert.equal(saved.defaultModel, "claude-sonnet-4-5");
  assert.deepEqual(saved.models, ["claude-sonnet-4-5", "claude-haiku-4-5"]);
  assert.equal(saved.apiKeySaved, true);
  assert.equal(saved.clientCompatibility, "claude-code");
  assert.equal(saved.reasoningLevel, "high");
  assert.deepEqual(saved.headerNames, ["X-Trace"]);
  assert.deepEqual(saved.modelMetadata, {
    "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true },
  });
});

test("extractSavedCustomApiState never invents a hardcoded model when no module exists", () => {
  const demo = extractSavedCustomApiState({
    llm: {
      mode: "demo",
      apiProtocol: "openai-completions",
      baseUrl: "",
      model: "demo-local",
      hasApiKey: false,
    },
    modules: [],
  } as unknown as HealthInfo);
  assert.equal(demo.defaultModel, "");
  assert.deepEqual(demo.models, []);
  assert.equal(demo.baseUrl, "");
  assert.equal(demo.apiProtocol, "openai-completions");
  assert.equal(demo.clientCompatibility, "default");
  assert.equal(demo.reasoningLevel, "");

  // Only when the active mode is the standalone custom API and no module slot exists may the
  // live runtime model be used as the default model text.
  const liveCustom = extractSavedCustomApiState({
    llm: {
      mode: "openai-compatible",
      apiProtocol: "openai-responses",
      apiVersion: "v2",
      baseUrl: "https://live.example.com/v1",
      model: "live-model",
      hasApiKey: true,
      headerNames: ["X-Live"],
      clientCompatibility: "codex-cli",
      reasoningLevel: "low",
      modelMetadata: { "live-model": { contextWindow: 64000 } },
    },
    modules: [],
  } as unknown as HealthInfo);
  assert.equal(liveCustom.defaultModel, "live-model");
  assert.deepEqual(liveCustom.models, ["live-model"]);
  assert.equal(liveCustom.apiProtocol, "openai-responses");
  assert.equal(liveCustom.apiVersion, "v2");
  assert.equal(liveCustom.baseUrl, "https://live.example.com/v1");
  assert.equal(liveCustom.clientCompatibility, "codex-cli");
  assert.equal(liveCustom.reasoningLevel, "low");
  assert.deepEqual(liveCustom.headerNames, ["X-Live"]);
  assert.equal(liveCustom.apiKeySaved, true);
});

test("compatibility caveat is present verbatim in Chinese and mentions the OAuth/CLI limitation in English", () => {
  assert.ok(CLIENT_COMPATIBILITY_CAVEAT_ZH.includes("仅更改请求头，不是 OAuth/CLI 登录，不提供官方 CLI 专属权益"));
  assert.ok(/not an OAuth\/CLI login/i.test(CLIENT_COMPATIBILITY_CAVEAT_EN));
  assert.ok(/request headers/i.test(CLIENT_COMPATIBILITY_CAVEAT_EN));
});

test("shared protocol descriptors describe all four wire protocols", () => {
  assert.deepEqual(
    API_PROTOCOL_DESCRIPTORS.map((descriptor) => descriptor.id),
    ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai"],
  );
  for (const descriptor of API_PROTOCOL_DESCRIPTORS) {
    assert.ok(descriptor.label.length > 0);
    assert.ok(descriptor.labelZh.length > 0);
    assert.ok(descriptor.defaultBaseUrl.startsWith("https://"));
  }
  assert.equal(
    API_PROTOCOL_DESCRIPTORS.find((d) => d.id === "anthropic-messages")?.defaultApiVersion,
    "2023-06-01",
  );
});

test("rendered fields expose accessible labels, four protocols, saved-key controls, caveat and error alerts", () => {
  const baseProps = {
    isZh: true,
    state: formState({
      apiKey: "",
      modelsText: "model-a",
      defaultModel: "saved-default",
      apiVersion: "2023-06-01",
    }),
    errors: { baseUrl: { code: "baseUrl.invalid" as const } },
    discovery: {
      status: "error" as const,
      models: [{ id: "discovered-one" }],
      error: "401 Unauthorized",
    },
    hasSavedApiKey: true,
    savedHeaderNames: ["X-Trace"],
    savedDefaultModel: "saved-default",
    available: true,
    isFallback: false,
    isBusy: false,
    isDiscovering: false,
    initialAdvancedOpen: true,
    onChange: () => {},
    onMetadataChange: () => {},
    onClearMetadataDraft: () => {},
    onSave: () => {},
    onToggleFallback: () => {},
    onDiscover: () => {},
    onAddDiscoveredModel: () => {},
  };
  const html = renderToStaticMarkup(React.createElement(OpenAiApiSettingsFields, baseProps));

  // Every editable field has a label linked via htmlFor/id.
  for (const id of [
    "llm-custom-protocol",
    "llm-custom-base-url",
    "llm-custom-api-key",
    "llm-custom-api-version",
    "llm-custom-models",
    "llm-custom-default-model",
    "llm-custom-reasoning-level",
    "llm-custom-model-reasoning",
    "llm-custom-client-compat",
    "llm-custom-context-window",
    "llm-custom-max-output",
    "llm-custom-headers",
  ]) {
    assert.ok(html.includes(`for="${id}"`), `label for ${id}`);
    assert.ok(html.includes(`id="${id}"`), `control id ${id}`);
  }

  // Four protocol descriptors from the shared module.
  for (const id of [
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
  ]) {
    assert.ok(html.includes(`value="${id}"`), `protocol option ${id}`);
  }

  // Disclosure reports its state and the advanced group is rendered when open.
  assert.ok(html.includes('aria-expanded="true"'));
  assert.ok(html.includes('id="llm-custom-advanced"'));
  assert.ok(html.includes(CLIENT_COMPATIBILITY_CAVEAT_ZH));
  assert.ok(html.includes("Claude Code CLI (UA)"));
  assert.ok(html.includes("仅更改请求头"));

  // Saved key controls + saved header names (values never rendered).
  assert.ok(html.includes("清除已保存 Key"));
  assert.ok(html.includes("X-Trace"));
  assert.equal(html.includes("X-Trace-value"), false);

  // Stale saved default is still selectable + warned about.
  assert.ok(html.includes('value="saved-default"'));
  assert.ok(html.includes("已保存的默认模型不在当前模型列表中"));

  // Field error / discovery error are live alerts; old candidates remain available for adding.
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes("Base URL 必须是有效的 http(s) 地址"));
  assert.ok(html.includes("401 Unauthorized"));
  assert.ok(html.includes("+ discovered-one"));
  assert.ok(html.includes('aria-invalid="true"'));

  // Capability-override errors for a non-selected model are visible (alert) even with the
  // advanced panel collapsed, and offer a clear button so the blocked save is fixable.
  const metadataErrorsHtml = renderToStaticMarkup(
    React.createElement(OpenAiApiSettingsFields, {
      ...baseProps,
      initialAdvancedOpen: false,
      errors: { metadata: { "model-a": { contextWindow: { code: "metadata.contextWindow.invalid" } } } },
      state: formState({ apiKey: "", modelsText: "model-a, model-b", defaultModel: "model-b" }),
    }),
  );
  assert.ok(metadataErrorsHtml.includes("model-a"));
  assert.ok(metadataErrorsHtml.includes("清除覆盖"));
  assert.ok(metadataErrorsHtml.includes("上下文窗口必须为正整数"));
  assert.ok(metadataErrorsHtml.includes('role="alert"'));
  assert.ok(metadataErrorsHtml.includes("能力覆盖无效"));
});

test("reasoningLevel: explicit null clears an unset level; a saved level is sent; rebase to a cleared module stays empty", () => {
  const unset = buildCustomApiSavePayload(formState({ reasoningLevel: "" }), BASE_CTX);
  assert.equal(unset.payload?.reasoningLevel, null);
  const set = buildCustomApiSavePayload(formState({ reasoningLevel: "high" }), BASE_CTX);
  assert.equal(set.payload?.reasoningLevel, "high");
  const clearing = buildCustomApiSavePayload(formState({ reasoningLevel: "" }), BASE_CTX);
  assert.equal(clearing.payload?.reasoningLevel, null);

  // The backend projection after a clear omits reasoningLevel; rebase must not snap to the old value.
  const prev = formState({ reasoningLevel: "high" });
  const module = {
    id: "openai-compatible",
    enabled: true,
    available: true,
    defaultModel: "model-b",
    models: ["model-a", "model-b"],
    apiProtocol: "openai-completions",
    hasApiKey: true,
  } as ProviderModulePublicState;
  const next = rebaseCustomApiFormAfterSave(prev, module);
  assert.equal(next.reasoningLevel, "");
  // The next save explicitly clears the server-side value instead of omitting the field.
  assert.equal(
    buildCustomApiSavePayload(next, {
      ...BASE_CTX,
      hasSavedApiKey: true,
      savedBaseUrl: "https://api.example.com/v1",
    }).payload?.reasoningLevel,
    null,
  );
});

test("maxTokens without a context override is validated only against the 128000 backend default", () => {
  assert.equal(DEFAULT_CONTEXT_WINDOW, 128_000);
  const noContext = withMetadataDraft(formState(), "model-b", { maxTokens: "200000" });
  const res = buildCustomApiSavePayload(noContext, BASE_CTX);
  assert.equal(res.payload, null);
  assert.equal(
    res.errors.metadata?.["model-b"]?.maxOutputTokens?.code,
    "metadata.maxTokens.exceedsContextWindow",
  );
  const ok = withMetadataDraft(formState(), "model-b", { maxTokens: "100000" });
  assert.equal(buildCustomApiSavePayload(ok, BASE_CTX).errors.metadata, undefined);
  // 100000 passes the default-128000 check because the context override is *omitted* — nothing
  // discovered/unpersisted is allowed to narrow this validation.
  assert.deepEqual(buildCustomApiSavePayload(ok, BASE_CTX).payload?.modelMetadata, {
    "model-b": { maxTokens: 100000 },
  });
  // Validation context deliberately has no discovered/known context window input.
  assert.equal("knownContextWindows" in BASE_CTX, false);

  // An explicit larger context-window override allows the same maxTokens.
  const explicit = withMetadataDraft(
    withMetadataDraft(formState(), "model-b", { contextWindow: "200000" }),
    "model-b",
    { maxTokens: "200000" },
  );
  assert.equal(buildCustomApiSavePayload(explicit, BASE_CTX).errors.metadata, undefined);
});

test("applyCustomFormPatch clears typed header secrets on origin/protocol change and prunes removed-model metadata drafts", () => {
  const draft: LlmSettingsFormState = {
    ...formState({ headersText: "X-Secret: abc" }),
    modelMetadataDrafts: {
      "model-a": { contextWindow: "32000", maxTokens: "", reasoning: "" },
      "model-b": { contextWindow: "64000", maxTokens: "", reasoning: "" },
      "removed-model": { contextWindow: "bad", maxTokens: "", reasoning: "" },
    },
  };

  // Same-origin path edit keeps typed header text but is a new discovery endpoint (signature changes).
  const sameOrigin = applyCustomFormPatch(draft, { baseUrl: "https://api.example.com/v2" });
  assert.equal(sameOrigin.state.headersText, "X-Secret: abc");
  assert.equal(sameOrigin.clearedHeaders, false);
  assert.notEqual(
    discoveryConnectionSignature(sameOrigin.state),
    discoveryConnectionSignature(draft),
  );
  // Non-connection edits (models) do not invalidate discovery candidates.
  assert.equal(
    discoveryConnectionSignature(applyCustomFormPatch(draft, { modelsText: "model-a" }).state),
    discoveryConnectionSignature(draft),
  );

  // Transient invalid / empty Base URL edits must never wipe typed header secrets.
  const invalidUrl = applyCustomFormPatch(draft, { baseUrl: "https://" });
  assert.equal(invalidUrl.state.headersText, "X-Secret: abc");
  assert.equal(invalidUrl.clearedHeaders, false);
  const emptiedUrl = applyCustomFormPatch(draft, { baseUrl: "" });
  assert.equal(emptiedUrl.state.headersText, "X-Secret: abc");
  assert.equal(emptiedUrl.clearedHeaders, false);
  // Deleting the URL then typing a valid different origin still clears (compared to baseline).
  const retyped = applyCustomFormPatch(
    emptiedUrl.state,
    { baseUrl: "https://other.example.com/v1" },
    { baseUrl: "https://api.example.com/v1" },
  );
  assert.equal(retyped.state.headersText, "");
  assert.equal(retyped.clearedHeaders, true);
  // Deleting then retyping the same origin (even a different path) does not clear.
  const retypedSame = applyCustomFormPatch(
    emptiedUrl.state,
    { baseUrl: "https://api.example.com/v2" },
    { baseUrl: "https://api.example.com/v1" },
  );
  assert.equal(retypedSame.state.headersText, "X-Secret: abc");
  assert.equal(retypedSame.clearedHeaders, false);

  // Different origin clears header secrets and flags discovery invalidation.
  const otherOrigin = applyCustomFormPatch(draft, { baseUrl: "https://other.example.com/v1" });
  assert.equal(otherOrigin.state.headersText, "");
  assert.equal(otherOrigin.state.headersCleared, false);
  assert.equal(otherOrigin.clearedHeaders, true);
  assert.equal(otherOrigin.discoveryConnectionChanged, true);
  assert.notEqual(
    discoveryConnectionSignature(otherOrigin.state),
    discoveryConnectionSignature(draft),
  );

  // Protocol change clears header secrets too.
  const protocol = applyCustomFormPatch(draft, { apiProtocol: "anthropic-messages" });
  assert.equal(protocol.state.headersText, "");
  assert.equal(protocol.clearedHeaders, true);
  assert.equal(protocol.discoveryConnectionChanged, true);

  // Pending "clear saved headers" is dropped (saved headers are already scoped to old origin).
  const pendingClear = applyCustomFormPatch(
    formState({ headersText: "", headersCleared: true }),
    { apiProtocol: "openai-responses" },
  );
  assert.equal(pendingClear.state.headersCleared, false);
  assert.equal(pendingClear.clearedHeaders, true);

  // Removing a model from the id list prunes its capability draft (no silent blocking errors).
  const removed = applyCustomFormPatch(draft, {
    modelsText: "model-a, model-b",
    defaultModel: "model-b",
  });
  assert.deepEqual(removed.prunedMetadataModels, ["removed-model"]);
  assert.equal("removed-model" in removed.state.modelMetadataDrafts, false);
  assert.ok("model-a" in removed.state.modelMetadataDrafts);
  assert.ok("model-b" in removed.state.modelMetadataDrafts);
});

test("metadata drafts for models no longer listed are ignored/dropped; listed non-selected errors still surface", () => {
  const state: LlmSettingsFormState = {
    ...formState({ modelsText: "model-a, model-b", defaultModel: "model-b" }),
    modelMetadataDrafts: {
      "removed-model": { contextWindow: "oops", maxTokens: "", reasoning: "" },
      "model-a": { contextWindow: "12abc", maxTokens: "", reasoning: "" },
    },
  };
  const blocked = buildCustomApiSavePayload(state, BASE_CTX);
  assert.equal(blocked.payload, null);
  assert.equal(
    blocked.errors.metadata?.["model-a"]?.contextWindow?.code,
    "metadata.contextWindow.invalid",
  );
  assert.equal(blocked.errors.metadata?.["removed-model"], undefined);

  // Stale draft for an unlisted model alone cannot block the save and is dropped from the payload.
  const onlyRemoved: LlmSettingsFormState = {
    ...state,
    modelMetadataDrafts: {
      "removed-model": { contextWindow: "oops", maxTokens: "", reasoning: "" },
    },
  };
  const ok = buildCustomApiSavePayload(onlyRemoved, BASE_CTX);
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.payload?.modelMetadata, {});
});

test("discovery key/header reuse compares the full normalized endpoint (same-origin path and Gemini version changes require re-entry)", () => {
  const saved = {
    hasSavedApiKey: true,
    savedBaseUrl: "https://api.example.com/v1",
    savedApiProtocol: "openai-completions" as const,
    savedApiVersion: "",
    hasSavedHeaders: true,
  };
  const same = buildModelDiscoveryPayload(formState({ apiKey: "" }), saved);
  assert.equal(same.errors.apiKey, undefined);
  assert.ok(same.payload);
  assert.equal("headers" in same.payload, false);

  // Trailing slash only is not a connection change.
  const trailing = buildModelDiscoveryPayload(
    formState({ apiKey: "", baseUrl: "https://api.example.com/v1/" }),
    saved,
  );
  assert.equal(trailing.errors.apiKey, undefined);

  // Same-origin path change changes the normalized endpoint -> saved key cannot be reused.
  const pathChanged = buildModelDiscoveryPayload(
    formState({ apiKey: "", baseUrl: "https://api.example.com/v2" }),
    saved,
  );
  assert.equal(pathChanged.payload, null);
  assert.equal(pathChanged.errors.apiKey?.code, "apiKey.requiredAfterConnectionChange");

  // Saved headers are not sent to the new path either.
  const withHeaders = buildModelDiscoveryPayload(
    formState({ apiKey: "sk-new", baseUrl: "https://api.example.com/v2" }),
    saved,
  );
  assert.deepEqual(withHeaders.payload?.headers, {});

  // Host-only Gemini: the API version selects /v1beta vs /v1, so it is part of the endpoint.
  const gemSaved = {
    hasSavedApiKey: true,
    savedBaseUrl: "https://generativelanguage.googleapis.com",
    savedApiProtocol: "google-generative-ai" as const,
    savedApiVersion: "v1beta",
    hasSavedHeaders: false,
  };
  const gemChanged = buildModelDiscoveryPayload(
    formState({
      apiKey: "",
      apiProtocol: "google-generative-ai",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiVersion: "v1",
    }),
    gemSaved,
  );
  assert.equal(gemChanged.payload, null);
  assert.equal(gemChanged.errors.apiKey?.code, "apiKey.requiredAfterConnectionChange");
  const gemSame = buildModelDiscoveryPayload(
    formState({
      apiKey: "",
      apiProtocol: "google-generative-ai",
      baseUrl: "https://generativelanguage.googleapis.com",
      apiVersion: "v1beta",
    }),
    gemSaved,
  );
  assert.equal(gemSame.errors.apiKey, undefined);

  // Client normalization mirrors the backend helper.
  assert.equal(
    normalizeBaseUrlForProtocolClient("https://api.openai.com", "openai-completions"),
    "https://api.openai.com/v1",
  );
  assert.equal(
    normalizeBaseUrlForProtocolClient("https://api.anthropic.com/v1", "anthropic-messages"),
    "https://api.anthropic.com",
  );
  assert.equal(
    normalizeBaseUrlForProtocolClient(
      "https://generativelanguage.googleapis.com",
      "google-generative-ai",
      "v1",
    ),
    "https://generativelanguage.googleapis.com/v1",
  );
  assert.equal(normalizeBaseUrlForProtocolClient("ftp://bad", "openai-completions"), "");
});

test("applyHealthMutationPatch merges only affected modules and consumes fresh tokenOptimization after a model switch", () => {
  const modA = {
    id: "openai-compatible",
    enabled: true,
    available: true,
    defaultModel: "old-a",
    models: ["old-a"],
    apiProtocol: "openai-completions",
  } as unknown as ProviderModulePublicState;
  const modB = {
    id: "ollama",
    enabled: true,
    available: true,
    defaultModel: "b",
    models: ["b"],
    apiProtocol: "openai-completions",
  } as unknown as ProviderModulePublicState;

  // Concurrent responses: a stale snapshot must not overwrite the newer ollama entry.
  const newerB = { ...modB, defaultModel: "newer-b" } as ProviderModulePublicState;
  const staleSnapshot = [
    { ...modA, defaultModel: "new-a" } as ProviderModulePublicState,
    modB,
  ];
  const merged = mergeAffectedModules([modA, newerB], staleSnapshot, ["openai-compatible"]);
  assert.equal(merged?.find((m) => m.id === "openai-compatible")?.defaultModel, "new-a");
  assert.equal(merged?.find((m) => m.id === "ollama")?.defaultModel, "newer-b");
  // Without affected ids the incoming snapshot is used as-is (full snapshot semantics).
  assert.equal(mergeAffectedModules([modA, newerB], staleSnapshot), staleSnapshot);

  // Cross-card derived lock flag is refreshed from the latest snapshot even for preserved entries.
  const lockedA = { ...modA, lockedAsLastActive: true } as ProviderModulePublicState;
  const snapshotUnlocksA = [{ ...modA } as ProviderModulePublicState, modB];
  const mergedUnlocked = mergeAffectedModules([lockedA, newerB], snapshotUnlocksA, ["ollama"]);
  assert.equal(
    Boolean(mergedUnlocked?.find((m) => m.id === "openai-compatible")?.lockedAsLastActive),
    false,
  );
  const snapshotLocksB = [modA, { ...modB, lockedAsLastActive: true } as ProviderModulePublicState];
  const mergedLockedB = mergeAffectedModules([lockedA, newerB], snapshotLocksB, ["openai-compatible"]);
  assert.equal(mergedLockedB?.find((m) => m.id === "ollama")?.lockedAsLastActive, true);

  const oldHealth = {
    llm: {
      mode: "openai-compatible",
      apiProtocol: "openai-completions",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4.1",
      hasApiKey: true,
      availableModels: [],
    },
    kernelConfig: {
      rolloverSoftTokenLimit: 90000,
      rolloverSoftTokenMode: "auto",
      rolloverWindowTurns: 6,
      autoRolloverBaton: true,
      rolloverCarryoverTurns: 2,
    },
    tokenOptimization: {
      mode: "auto",
      configuredLimit: 90000,
      effectiveLimit: 60000,
      presets: [16000, 32000, 60000, 90000, 120000],
      provider: "openai-compatible",
      model: "gpt-4.1",
      profile: {
        matched: true,
        familyLabel: "OpenAI GPT / Codex",
        recommendedSoftTokenLimit: 60000,
        recommendedHardTokenLimit: 90000,
        contextTier: "large-200k+",
        referenceInputUsdPer1M: 0,
        reasonZh: "",
        reasonEn: "",
      },
    },
    modules: [modA, newerB],
  } as unknown as HealthInfo;

  // Server response after switching to a model with a different auto rule (DeepSeek -> 32000).
  const patch = {
    llm: { ...oldHealth.llm, model: "deepseek-chat" },
    kernelConfig: oldHealth.kernelConfig,
    tokenOptimization: {
      ...oldHealth.tokenOptimization!,
      effectiveLimit: 32000,
      model: "deepseek-chat",
      profile: { ...oldHealth.tokenOptimization!.profile, familyLabel: "DeepSeek", recommendedSoftTokenLimit: 32000 },
    },
    modules: [{ ...modA, defaultModel: "deepseek-chat" } as ProviderModulePublicState, modB],
    moduleIds: ["openai-compatible"],
  };
  const nextHealth = applyHealthMutationPatch(oldHealth, patch);
  assert.equal(nextHealth.llm.model, "deepseek-chat");
  assert.equal(nextHealth.tokenOptimization?.effectiveLimit, 32000);
  assert.equal(contextTokenStateFromHealth(nextHealth).effectiveLimit, 32000);
  // ollama was not affected by this response -> newer local value is preserved.
  assert.equal(nextHealth.modules?.find((m) => m.id === "ollama")?.defaultModel, "newer-b");
  // With the fresh rule, choosing the old 90000 threshold under auto explicitly switches to manual.
  const payload = buildContextSavePayload(
    { softTokenLimit: 90000, autoRolloverBaton: true, carryoverTurns: 2, sopHubDir: "", workspaceRootDir: "" },
    contextTokenStateFromHealth(nextHealth),
  );
  assert.equal(payload.rolloverSoftTokenMode, "manual");
});

test("fallback-pin response (PUT /api/config/llm/fallback) that activates a module refreshes the token rule and lock flags", () => {
  const demoHealth = {
    llm: {
      mode: "demo",
      apiProtocol: "openai-completions",
      baseUrl: "",
      model: "oc/muse-ember-1.1-free",
      hasApiKey: false,
      availableModels: [],
    },
    kernelConfig: {
      rolloverSoftTokenLimit: 60000,
      rolloverSoftTokenMode: "auto",
      rolloverWindowTurns: 6,
      autoRolloverBaton: true,
      rolloverCarryoverTurns: 2,
    },
    tokenOptimization: {
      mode: "auto",
      configuredLimit: 60000,
      effectiveLimit: 60000,
      effectiveSource: "fallback",
      presets: [16000, 32000, 60000, 90000, 120000],
      provider: "demo",
      model: "oc/muse-ember-1.1-free",
      profile: {
        matched: false,
        familyLabel: "",
        recommendedSoftTokenLimit: null,
        recommendedHardTokenLimit: null,
        contextTier: "unknown",
        referenceInputUsdPer1M: 0,
        reasonZh: "",
        reasonEn: "",
      },
    },
    modules: [
      {
        id: "ninerouter",
        enabled: false,
        available: false,
        defaultModel: "",
        models: [],
        apiProtocol: "openai-completions",
      } as unknown as ProviderModulePublicState,
      {
        id: "openai-compatible",
        enabled: false,
        available: true,
        defaultModel: "old-model",
        models: ["old-model"],
        apiProtocol: "openai-completions",
        lockedAsLastActive: true,
      } as unknown as ProviderModulePublicState,
    ],
  } as unknown as HealthInfo;

  // Server-shaped response for pinning ninerouter while the engine was in demo mode: the module
  // is enabled AND activated as the default route, so the fresh token rule must be consumed.
  const fallbackPatch = {
    llm: { ...demoHealth.llm, mode: "ninerouter" as const, model: "oc/muse-ember-1.1-free" },
    kernelConfig: demoHealth.kernelConfig,
    tokenOptimization: {
      ...demoHealth.tokenOptimization!,
      provider: "ninerouter",
      profile: { ...demoHealth.tokenOptimization!.profile, matched: true, recommendedSoftTokenLimit: 60000 },
      effectiveSource: "builtin" as const,
      effectiveLimit: 60000,
    },
    modules: [
      {
        id: "ninerouter",
        enabled: true,
        available: true,
        defaultModel: "oc/muse-ember-1.1-free",
        models: ["oc/muse-ember-1.1-free"],
        apiProtocol: "openai-completions",
      } as unknown as ProviderModulePublicState,
      {
        id: "openai-compatible",
        enabled: false,
        available: true,
        defaultModel: "old-model",
        models: ["old-model"],
        apiProtocol: "openai-completions",
      } as unknown as ProviderModulePublicState,
    ],
    moduleIds: ["ninerouter"],
  };
  const next = applyHealthMutationPatch(demoHealth, fallbackPatch);
  assert.equal(next.llm.mode, "ninerouter");
  assert.equal(next.tokenOptimization?.provider, "ninerouter");
  assert.equal(next.tokenOptimization?.effectiveLimit, 60000);
  assert.equal(next.tokenOptimization?.effectiveSource, "builtin");
  assert.equal(contextTokenStateFromHealth(next).mode, "auto");
  assert.equal(contextTokenStateFromHealth(next).profileMatched, true);
  assert.equal(next.modules?.find((m) => m.id === "ninerouter")?.enabled, true);
  // Unaffected custom card keeps its newer data but loses the derived stale lock flag.
  assert.equal(next.modules?.find((m) => m.id === "openai-compatible")?.defaultModel, "old-model");
  assert.equal(
    Boolean(next.modules?.find((m) => m.id === "openai-compatible")?.lockedAsLastActive),
    false,
  );
});

test("every field error code formats to a non-empty localized message", () => {
  const codes = [
    "baseUrl.required",
    "baseUrl.invalid",
    "baseUrl.protocol",
    "apiKey.required",
    "apiKey.requiredAfterClear",
    "apiKey.requiredAfterConnectionChange",
    "apiVersion.invalid",
    "models.empty",
    "defaultModel.required",
    "defaultModel.notInList",
    "headers.syntax",
    "headers.invalidName",
    "headers.reservedName",
    "headers.duplicate",
    "headers.valueTooLong",
    "headers.invalidValue",
    "headers.tooMany",
    "headers.tooLarge",
    "metadata.contextWindow.invalid",
    "metadata.contextWindow.tooLarge",
    "metadata.maxTokens.invalid",
    "metadata.maxTokens.tooLarge",
    "metadata.maxTokens.exceedsContextWindow",
  ] as const;
  for (const code of codes) {
    const zh = formatLlmFieldError({ code, line: 1, name: "X-Test", max: 32 }, true);
    const en = formatLlmFieldError({ code, line: 1, name: "X-Test", max: 32 }, false);
    assert.ok(zh.length > 0, `zh message for ${code}`);
    assert.ok(en.length > 0, `en message for ${code}`);
    assert.notEqual(zh, en, `zh/en messages differ for ${code}`);
  }
});

