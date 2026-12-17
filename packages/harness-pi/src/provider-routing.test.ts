import assert from "node:assert/strict";
import test from "node:test";
import type { ProviderPluginId } from "@chat-sop/provider-plugins";
import {
  collectFallbackCandidates,
  FALLBACK_REASON_PRIORITY,
  isFallbackModeEligible,
  rankFallbackCandidates,
  resolveEffectiveFallback,
  type FallbackCandidate,
  type FallbackEligibilityContext,
  type FallbackStatusModule,
} from "./provider-routing.js";

function eligibility(
  overrides: Partial<FallbackEligibilityContext> & {
    enabled?: ProviderPluginId[];
    roomAllowed?: ProviderPluginId[];
    roomDisallowed?: ProviderPluginId[];
  } = {},
): FallbackEligibilityContext & { roomCalls: ProviderPluginId[] } {
  const enabled = new Set<ProviderPluginId>(
    overrides.enabled ??
      ([
        "gemini-cli",
        "claude-cli",
        "codex-cli",
        "opencode-cli",
        "ninerouter",
        "zengate",
        "ollama",
        "openai-compatible",
      ] as ProviderPluginId[]),
  );
  const roomAllowed = new Set<ProviderPluginId>(overrides.roomAllowed ?? []);
  const roomDisallowed = new Set<ProviderPluginId>(overrides.roomDisallowed ?? []);
  const roomCalls: ProviderPluginId[] = [];
  return {
    excludedModes: overrides.excludedModes,
    queuedModes: overrides.queuedModes,
    isEnabled: overrides.isEnabled ?? ((mode) => enabled.has(mode)),
    canUseModeInRoom:
      overrides.canUseModeInRoom ??
      ((mode) => {
        roomCalls.push(mode);
        if (roomDisallowed.has(mode)) return false;
        return roomAllowed.size === 0 ? true : roomAllowed.has(mode);
      }),
    roomCalls,
  };
}

function mod(
  id: ProviderPluginId,
  opts: { enabled?: boolean; available?: boolean; defaultModel?: string } = {},
): FallbackStatusModule {
  return {
    id,
    enabled: opts.enabled ?? true,
    available: opts.available ?? true,
    defaultModel: opts.defaultModel ?? `${id}-default`,
  };
}

test("isFallbackModeEligible: demo/ollama are never automatic fallback targets", () => {
  const ctx = eligibility();
  assert.equal(isFallbackModeEligible(null, ctx), false);
  assert.equal(isFallbackModeEligible(undefined, ctx), false);
  assert.equal(isFallbackModeEligible("demo", ctx), false);
  assert.equal(isFallbackModeEligible("ollama", ctx), false);
  // Even when explicitly marked enabled and allowed by the room policy.
  assert.equal(
    isFallbackModeEligible(
      "ollama",
      eligibility({ isEnabled: () => true, canUseModeInRoom: () => true }),
    ),
    false,
  );
  assert.equal(
    isFallbackModeEligible(
      "demo",
      eligibility({ isEnabled: () => true, canUseModeInRoom: () => true }),
    ),
    false,
  );
});

test("isFallbackModeEligible: fail closed on enabled, exclusions and queued duplicates", () => {
  assert.equal(isFallbackModeEligible("openai-compatible", eligibility()), true);
  assert.equal(
    isFallbackModeEligible("openai-compatible", eligibility({ isEnabled: () => false })),
    false,
    "disabled module is not eligible",
  );
  assert.equal(
    isFallbackModeEligible(
      "ninerouter",
      eligibility({ excludedModes: new Set<ProviderPluginId>(["ninerouter"]) }),
    ),
    false,
    "already excluded/tried mode is not eligible",
  );
  assert.equal(
    isFallbackModeEligible(
      "zengate",
      eligibility({ queuedModes: new Set<ProviderPluginId>(["zengate"]) }),
    ),
    false,
    "already queued mode is not eligible",
  );
  // A duplicate in excluded/queued for a different mode does not affect this mode.
  assert.equal(
    isFallbackModeEligible(
      "zengate",
      eligibility({
        excludedModes: new Set<ProviderPluginId>(["ninerouter"]),
        queuedModes: new Set<ProviderPluginId>(["openai-compatible"]),
      }),
    ),
    true,
  );
});

test("isFallbackModeEligible: external CLIs additionally require room authorization; other modes never consult it", () => {
  const ctx = eligibility({ roomDisallowed: ["claude-cli"] });
  for (const cli of ["gemini-cli", "claude-cli", "codex-cli", "opencode-cli"] as const) {
    assert.equal(
      isFallbackModeEligible(cli, ctx),
      cli !== "claude-cli",
      `${cli} eligibility respects room policy`,
    );
  }
  assert.ok(ctx.roomCalls.includes("claude-cli"));
  assert.ok(!ctx.roomCalls.includes("openai-compatible"));
  assert.ok(!ctx.roomCalls.includes("ninerouter"));
  assert.ok(!ctx.roomCalls.includes("zengate"));

  // Non-CLI modes remain eligible even if the room policy would reject everything.
  const denyAll = eligibility({ canUseModeInRoom: () => false });
  assert.equal(isFallbackModeEligible("openai-compatible", denyAll), true);
  assert.equal(isFallbackModeEligible("ninerouter", denyAll), true);
  assert.equal(isFallbackModeEligible("gemini-cli", denyAll), false);

  // Room-allowed CLIs are eligible when enabled.
  assert.equal(isFallbackModeEligible("claude-cli", eligibility()), true);
});

test("collectFallbackCandidates: priority order configured -> last working -> free gateways -> other online modules", () => {
  const ctx = eligibility();
  const candidates = collectFallbackCandidates(
    {
      fallbackModuleId: "zengate",
      lastWorkingRoute: { mode: "openai-compatible", model: "verified-model" },
    },
    ctx,
  );

  const compact = candidates.map((c) => `${c.reason}:${c.mode}${c.model ? `:${c.model}` : ""}`);
  assert.deepEqual(compact, [
    "configured:zengate",
    "last_working:openai-compatible:verified-model",
    "free_gateway:ninerouter",
    // zengate is already queued as the configured pin -> not duplicated as free_gateway.
    // openai-compatible is already queued as last_working -> not duplicated as available_module.
    "available_module:gemini-cli",
    "available_module:claude-cli",
    "available_module:codex-cli",
    "available_module:opencode-cli",
  ]);
  assert.equal(new Set(candidates.map((c) => c.mode)).size, candidates.length, "candidates are deduped");
  assert.ok(!candidates.some((c) => c.mode === "ollama" || c.mode === "demo"));
  // Last-working keeps its verified model; other candidate kinds carry no model override.
  assert.equal(candidates.find((c) => c.mode === "openai-compatible")?.model, "verified-model");
  assert.equal(candidates.find((c) => c.mode === "zengate")?.model, undefined);
  // Only external CLI candidates consult the room policy.
  assert.deepEqual(ctx.roomCalls, ["gemini-cli", "claude-cli", "codex-cli", "opencode-cli"]);
});

test("collectFallbackCandidates: disabled, excluded, offline and room-forbidden modes are dropped", () => {
  const baseState = {
    fallbackModuleId: "openai-compatible" as const,
    lastWorkingRoute: { mode: "zengate" as const, model: "lw-model" },
  };
  const enabled = new Set<ProviderPluginId>([
    "openai-compatible",
    "zengate",
    "ninerouter",
    "gemini-cli",
    "claude-cli",
    "codex-cli",
    "opencode-cli",
  ]);

  // Configured pin disabled -> dropped entirely; last-working still comes first.
  assert.deepEqual(
    collectFallbackCandidates(baseState, {
      isEnabled: (mode) => mode !== "openai-compatible" && enabled.has(mode),
      canUseModeInRoom: () => true,
    }).map((c) => `${c.reason}:${c.mode}`),
    [
      "last_working:zengate",
      "free_gateway:ninerouter",
      "available_module:gemini-cli",
      "available_module:claude-cli",
      "available_module:codex-cli",
      "available_module:opencode-cli",
    ],
  );

  // Excluded modes (already tried this turn) are skipped and never re-queued under another reason.
  assert.deepEqual(
    collectFallbackCandidates(baseState, {
      excludedModes: new Set<ProviderPluginId>(["zengate", "ninerouter", "codex-cli"]),
      isEnabled: (mode) => enabled.has(mode),
      canUseModeInRoom: () => true,
    }).map((c) => `${c.reason}:${c.mode}`),
    [
      "configured:openai-compatible",
      "available_module:gemini-cli",
      "available_module:claude-cli",
      "available_module:opencode-cli",
    ],
  );

  // Room authorization can veto individual external CLIs even when they are enabled.
  assert.deepEqual(
    collectFallbackCandidates(baseState, {
      isEnabled: (mode) => enabled.has(mode),
      canUseModeInRoom: (mode) => mode !== "gemini-cli" && mode !== "opencode-cli",
    }).map((c) => `${c.reason}:${c.mode}`),
    [
      "configured:openai-compatible",
      "last_working:zengate",
      "free_gateway:ninerouter",
      "available_module:claude-cli",
      "available_module:codex-cli",
    ],
  );

  // Ollama / demo pins and last-working routes are skipped even if enabled/available.
  assert.deepEqual(
    collectFallbackCandidates(
      {
        fallbackModuleId: "ollama",
        lastWorkingRoute: { mode: "ollama", model: "llama" },
      },
      {
        isEnabled: (mode) => mode === "ollama" || mode === "demo",
        canUseModeInRoom: () => true,
      },
    ),
    [],
  );
  assert.deepEqual(
    collectFallbackCandidates(
      {
        fallbackModuleId: "demo",
        lastWorkingRoute: null,
      },
      { isEnabled: (mode) => mode === "demo", canUseModeInRoom: () => true },
    ),
    [],
  );

  // Nothing enabled -> no candidates.
  assert.deepEqual(
    collectFallbackCandidates(baseState, {
      isEnabled: () => false,
      canUseModeInRoom: () => true,
    }),
    [],
  );
});

test("collectFallbackCandidates: pre-populated queuedModes excludes those modes from every reason tier", () => {
  const candidates = collectFallbackCandidates(
    {
      fallbackModuleId: "openai-compatible",
      lastWorkingRoute: { mode: "zengate", model: "lw-model" },
    },
    eligibility({
      queuedModes: new Set<ProviderPluginId>(["openai-compatible", "zengate", "gemini-cli"]),
    }),
  );
  assert.deepEqual(
    candidates.map((c) => `${c.reason}:${c.mode}`),
    [
      "free_gateway:ninerouter",
      "available_module:claude-cli",
      "available_module:codex-cli",
      "available_module:opencode-cli",
    ],
    "configured/last-working/available candidates already in queuedModes must be skipped",
  );

  // The caller-owned queuedModes set is honoured and never mutated by collection.
  const queued = new Set<ProviderPluginId>(["zengate"]);
  const collected = collectFallbackCandidates(
    { fallbackModuleId: null, lastWorkingRoute: null },
    eligibility({ queuedModes: queued }),
  );
  assert.ok(!collected.some((c) => c.mode === "zengate"));
  assert.ok(collected.some((c) => c.mode === "ninerouter"));
  assert.ok(collected.some((c) => c.mode === "openai-compatible"));
  assert.deepEqual([...queued], ["zengate"], "caller-owned queuedModes is copied, not mutated");
});

test("collectFallbackCandidates: configured pin wins over the same mode as last-working (dedupe keeps first)", () => {
  const candidates = collectFallbackCandidates(
    {
      fallbackModuleId: "openai-compatible",
      lastWorkingRoute: { mode: "openai-compatible", model: "verified-model" },
    },
    { isEnabled: () => true, canUseModeInRoom: () => true },
  );
  const custom = candidates.filter((c) => c.mode === "openai-compatible");
  assert.equal(custom.length, 1);
  assert.equal(custom[0].reason, "configured");
  assert.equal(custom[0].model, undefined, "configured pin keeps the module default, not the old last-working model");
});

test("rankFallbackCandidates: non-cooling first, then reason tier, then descending fluency, stable on ties", () => {
  const candidates: Array<FallbackCandidate> = [
    { mode: "openai-compatible", reason: "available_module" },
    { mode: "zengate", reason: "free_gateway" },
    { mode: "claude-cli", reason: "available_module" },
    { mode: "ninerouter", reason: "free_gateway" },
    { mode: "gemini-cli", reason: "available_module" },
    { mode: "ollama", reason: "configured" },
  ];
  const scores: Partial<Record<ProviderPluginId, number>> = {
    "openai-compatible": 50,
    zengate: 90,
    "claude-cli": 70,
    ninerouter: 10,
    "gemini-cli": 70,
    ollama: 100,
  };
  const cooling = new Set<ProviderPluginId>();
  const ctx = {
    isCooling: (mode: ProviderPluginId) => cooling.has(mode),
    fluencyScore: (mode: ProviderPluginId) => scores[mode] ?? 0,
  };

  const ranked = rankFallbackCandidates(candidates, ctx);
  assert.deepEqual(
    ranked.map((c) => c.mode),
    ["ollama", "zengate", "ninerouter", "claude-cli", "gemini-cli", "openai-compatible"],
    "configured tier wins despite low fluency; higher fluency breaks ties inside a tier; ties keep input order",
  );

  // Ranking returns a new array and never mutates the input collection.
  assert.deepEqual(
    candidates.map((c) => c.mode),
    ["openai-compatible", "zengate", "claude-cli", "ninerouter", "gemini-cli", "ollama"],
    "input order unchanged",
  );
  assert.notEqual(ranked, candidates);

  // A cooling higher-tier candidate loses to any non-cooling candidate.
  cooling.add("ollama");
  cooling.add("zengate");
  const afterCooling = rankFallbackCandidates(candidates, ctx);
  assert.deepEqual(
    afterCooling.map((c) => c.mode),
    ["ninerouter", "claude-cli", "gemini-cli", "openai-compatible", "ollama", "zengate"],
  );

  // All cooling -> tier priority still governs among cooling candidates.
  for (const id of candidates.map((c) => c.mode)) cooling.add(id);
  assert.deepEqual(
    rankFallbackCandidates(candidates, ctx).map((c) => c.mode),
    ["ollama", "zengate", "ninerouter", "claude-cli", "gemini-cli", "openai-compatible"],
  );

  assert.deepEqual(FALLBACK_REASON_PRIORITY, {
    configured: 0,
    last_working: 1,
    free_gateway: 2,
    available_module: 3,
  });
});

test("resolveEffectiveFallback: pinned configured module is effective only when enabled AND available", () => {
  const lw = {
    mode: "openai-compatible" as const,
    model: "lw-verified-model",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const state = { fallbackModuleId: "zengate" as const, lastWorkingRoute: lw };

  const ready = resolveEffectiveFallback(
    [
      mod("zengate", { enabled: true, available: true, defaultModel: "gw-model" }),
      mod("openai-compatible", { enabled: true, available: true }),
      mod("ninerouter", { enabled: true, available: true }),
    ],
    state,
  );
  assert.deepEqual(ready, {
    configuredModuleId: "zengate",
    effectiveModuleId: "zengate",
    effectiveModel: "gw-model",
    effectiveReason: "configured",
    lastWorking: lw,
  });

  // Configured pin enabled but unavailable -> falls through to last-working (still reported as configured).
  const pinUnavailable = resolveEffectiveFallback(
    [
      mod("zengate", { enabled: true, available: false, defaultModel: "gw-model" }),
      mod("openai-compatible", { enabled: true, available: true, defaultModel: "custom-default" }),
      mod("ninerouter", { enabled: true, available: true }),
    ],
    state,
  );
  assert.deepEqual(pinUnavailable, {
    configuredModuleId: "zengate",
    effectiveModuleId: "openai-compatible",
    effectiveModel: "lw-verified-model",
    effectiveReason: "last_working",
    lastWorking: lw,
  });

  // Disabled pin is neither effective nor reported; a disabled last-working route is also hidden.
  const pinDisabled = resolveEffectiveFallback(
    [
      mod("zengate", { enabled: false, available: true }),
      mod("openai-compatible", { enabled: false, available: true }),
      mod("ninerouter", { enabled: true, available: true, defaultModel: "nine-model" }),
      mod("gemini-cli", { enabled: true, available: true }),
    ],
    state,
  );
  assert.deepEqual(pinDisabled, {
    configuredModuleId: null,
    effectiveModuleId: "ninerouter",
    effectiveModel: "nine-model",
    effectiveReason: "free_gateway",
    lastWorking: null,
  });
});

test("resolveEffectiveFallback: last-working route, gateways and other modules follow priority with ollama excluded", () => {
  const lw = {
    mode: "zengate" as const,
    model: "lw-model",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  // Last-working wins over gateways when its module is enabled+available; keeps its verified model.
  const lwWins = resolveEffectiveFallback(
    [
      mod("zengate", { enabled: true, available: true, defaultModel: "gw-default" }),
      mod("ninerouter", { enabled: true, available: true }),
    ],
    { fallbackModuleId: null, lastWorkingRoute: lw },
  );
  assert.equal(lwWins.effectiveReason, "last_working");
  assert.equal(lwWins.effectiveModuleId, "zengate");
  assert.equal(lwWins.effectiveModel, "lw-model");

  // Empty last-working model falls back to the module default model.
  const lwNoModel = resolveEffectiveFallback(
    [mod("openai-compatible", { enabled: true, available: true, defaultModel: "module-default" })],
    {
      fallbackModuleId: null,
      lastWorkingRoute: { mode: "openai-compatible", model: "", updatedAt: "t" },
    },
  );
  assert.equal(lwNoModel.effectiveReason, "last_working");
  assert.equal(lwNoModel.effectiveModel, "module-default");

  // Free gateways order: ninerouter -> zengate.
  const gateways = resolveEffectiveFallback(
    [
      mod("zengate", { enabled: true, available: true, defaultModel: "zen-model" }),
      mod("ninerouter", { enabled: true, available: true, defaultModel: "nine-model" }),
      mod("openai-compatible", { enabled: true, available: true }),
    ],
    { fallbackModuleId: null, lastWorkingRoute: null },
  );
  assert.equal(gateways.effectiveReason, "free_gateway");
  assert.equal(gateways.effectiveModuleId, "ninerouter");
  assert.equal(gateways.effectiveModel, "nine-model");

  const zengateOnly = resolveEffectiveFallback(
    [
      mod("ninerouter", { enabled: true, available: false }),
      mod("zengate", { enabled: true, available: true, defaultModel: "zen-model" }),
      mod("openai-compatible", { enabled: true, available: true }),
    ],
    { fallbackModuleId: null, lastWorkingRoute: null },
  );
  assert.equal(zengateOnly.effectiveReason, "free_gateway");
  assert.equal(zengateOnly.effectiveModuleId, "zengate");

  // Any other enabled+available module (never Ollama) -> available_module with its default model.
  const availableModule = resolveEffectiveFallback(
    [
      mod("ninerouter", { enabled: false, available: true }),
      mod("zengate", { enabled: true, available: false }),
      mod("openai-compatible", { enabled: true, available: true, defaultModel: "custom-model" }),
      mod("claude-cli", { enabled: true, available: true }),
      mod("ollama", { enabled: true, available: true }),
    ],
    {
      fallbackModuleId: null,
      lastWorkingRoute: { mode: "ollama", model: "llama3", updatedAt: "t" },
    },
  );
  assert.deepEqual(availableModule, {
    configuredModuleId: null,
    effectiveModuleId: "openai-compatible",
    effectiveModel: "custom-model",
    effectiveReason: "available_module",
    // Enabled Ollama last-working is still reported, but never selected as effective fallback.
    lastWorking: { mode: "ollama", model: "llama3", updatedAt: "t" },
  });

  // Ollama alone (enabled+available) is not an online fallback -> none.
  const ollamaOnly = resolveEffectiveFallback(
    [mod("ollama", { enabled: true, available: true })],
    { fallbackModuleId: null, lastWorkingRoute: null },
  );
  assert.deepEqual(ollamaOnly, {
    configuredModuleId: null,
    effectiveModuleId: null,
    effectiveModel: null,
    effectiveReason: "none",
    lastWorking: null,
  });

  // Enabled but unavailable modules are never effective; empty module list -> none.
  const unavailable = resolveEffectiveFallback(
    [
      mod("ninerouter", { enabled: true, available: false }),
      mod("openai-compatible", { enabled: true, available: false }),
    ],
    { fallbackModuleId: null, lastWorkingRoute: null },
  );
  assert.equal(unavailable.effectiveReason, "none");
  assert.equal(unavailable.effectiveModuleId, null);
  assert.equal(unavailable.effectiveModel, null);
  assert.deepEqual(resolveEffectiveFallback([], { fallbackModuleId: null, lastWorkingRoute: null }), {
    configuredModuleId: null,
    effectiveModuleId: null,
    effectiveModel: null,
    effectiveReason: "none",
    lastWorking: null,
  });
});
