import { isExternalCliMode, type ProviderPluginId } from "@chat-sop/provider-plugins";

/**
 * Pure provider-routing decisions shared by the engine's fallback policy.
 *
 * Everything in this module is deterministic and side-effect free: the engine passes in module
 * state / health probes and gets back eligibility decisions, ordered candidates or the effective
 * fallback status. That keeps the routing rules (which channels may serve as fallback, in which
 * priority order, and what is reported as the current effective fallback) unit-testable without
 * starting a kernel, spawning gateways or calling an LLM.
 */

export type FallbackEffectiveReason =
  | "configured"
  | "last_working"
  | "free_gateway"
  | "available_module"
  | "none";

/** Reasons a concrete candidate can be queued under (never `none`). */
export type FallbackCandidateReason = Exclude<FallbackEffectiveReason, "none">;

export interface FallbackCandidate {
  mode: ProviderPluginId;
  model?: string;
  reason: FallbackCandidateReason;
}

export interface FallbackRouteState {
  fallbackModuleId: ProviderPluginId | null;
  lastWorkingRoute: { mode: ProviderPluginId; model: string } | null;
}

export interface FallbackRouteStatus {
  configuredModuleId: ProviderPluginId | null;
  effectiveModuleId: ProviderPluginId | null;
  effectiveModel: string | null;
  effectiveReason: FallbackEffectiveReason;
  lastWorking: { mode: ProviderPluginId; model: string; updatedAt: string } | null;
}

export interface FallbackStatusModule {
  id: ProviderPluginId;
  enabled: boolean;
  available: boolean;
  defaultModel: string;
}

/**
 * Offline/demo modes are never automatic failover targets. Ollama is an explicitly selected local
 * model option, not an online safety net; demo has no model runtime to call.
 */
export const FALLBACK_NEVER_AUTO_MODES: ReadonlySet<ProviderPluginId> = new Set<ProviderPluginId>([
  "demo",
  "ollama",
]);

export interface FallbackEligibilityContext {
  /** Modes that already failed / must not be used for this turn. */
  excludedModes?: ReadonlySet<ProviderPluginId>;
  /** Modes already collected as candidates. */
  queuedModes?: ReadonlySet<ProviderPluginId>;
  /** Whether the module is explicitly enabled in runtime/persisted module config. */
  isEnabled: (mode: ProviderPluginId) => boolean;
  /** Room-level authorization probe; consulted for external CLI modes only. */
  canUseModeInRoom: (mode: ProviderPluginId) => boolean;
}

/**
 * Single eligibility gate for automatic fallback candidates. Mirrors the original engine checks:
 * - never `demo`/`ollama`;
 * - never a mode already excluded (tried/failed/cooling) or already queued (dedupe);
 * - fail closed: the module must be explicitly enabled (a configured pin, last-working route or
 *   free gateway does not bypass the enabled flag);
 * - external CLI modes must additionally be allowed in this room by the provider access policy.
 */
export function isFallbackModeEligible(
  mode: ProviderPluginId | null | undefined,
  ctx: FallbackEligibilityContext,
): mode is ProviderPluginId {
  if (!mode) return false;
  if (FALLBACK_NEVER_AUTO_MODES.has(mode)) return false;
  if (ctx.excludedModes?.has(mode)) return false;
  if (ctx.queuedModes?.has(mode)) return false;
  if (!ctx.isEnabled(mode)) return false;
  if (isExternalCliMode(mode) && !ctx.canUseModeInRoom(mode)) return false;
  return true;
}

/**
 * Builds the deduplicated fallback candidate list in priority order:
 * 1) explicit user-pinned fallback module;
 * 2) last successfully verified working route (preserving its verified model);
 * 3) free local gateways — 9Router, then ZenGate;
 * 4) other enabled online modules — custom Model API, then installed external CLIs.
 *
 * Every entry passes `isFallbackModeEligible`, so disabled/excluded/queued/unauthorized/offline
 * modes are dropped. `ctx.queuedModes` may be pre-populated to exclude already-queued modes;
 * newly collected modes are added to that exclusion set so duplicates are never emitted.
 * Ordering by live health (cooling / fluency) happens later in `rankFallbackCandidates`.
 */
export function collectFallbackCandidates(
  state: FallbackRouteState,
  ctx: FallbackEligibilityContext,
): FallbackCandidate[] {
  const candidates: FallbackCandidate[] = [];
  const excluded = new Set<ProviderPluginId>(ctx.excludedModes ?? []);
  const queued = new Set<ProviderPluginId>(ctx.queuedModes ?? []);
  const eligibilityCtx: FallbackEligibilityContext = {
    excludedModes: excluded,
    queuedModes: queued,
    isEnabled: ctx.isEnabled,
    canUseModeInRoom: ctx.canUseModeInRoom,
  };
  const enqueue = (
    mode: ProviderPluginId | null | undefined,
    reason: FallbackCandidateReason,
    model?: string,
  ) => {
    if (!isFallbackModeEligible(mode, eligibilityCtx)) return;
    queued.add(mode);
    candidates.push(model === undefined ? { mode, reason } : { mode, model, reason });
  };

  if (state.fallbackModuleId) enqueue(state.fallbackModuleId, "configured");
  if (state.lastWorkingRoute) {
    enqueue(state.lastWorkingRoute.mode, "last_working", state.lastWorkingRoute.model);
  }
  enqueue("ninerouter", "free_gateway");
  enqueue("zengate", "free_gateway");
  enqueue("openai-compatible", "available_module");
  for (const cliId of [
    "gemini-cli",
    "claude-cli",
    "codebuddy-cli",
    "codex-cli",
    "opencode-cli",
    "deepseek-harness",
  ] as const) {
    enqueue(cliId, "available_module");
  }
  return candidates;
}

/** Tier priority: lower number wins. */
export const FALLBACK_REASON_PRIORITY: Readonly<Record<FallbackCandidateReason, number>> = {
  configured: 0,
  last_working: 1,
  free_gateway: 2,
  available_module: 3,
};

export interface FallbackRankingContext {
  isCooling: (mode: ProviderPluginId) => boolean;
  /** Higher score is preferred within the same cooling state + reason tier. */
  fluencyScore: (mode: ProviderPluginId) => number;
}

/**
 * Stable ordering of fallback candidates: non-cooling channels first, then by reason tier, then by
 * descending fluency score. Ties keep their collection order (JS `Array.prototype.sort` is stable).
 */
export function rankFallbackCandidates<T extends Pick<FallbackCandidate, "mode" | "reason">>(
  candidates: readonly T[],
  ctx: FallbackRankingContext,
): T[] {
  return [...candidates].sort((a, b) => {
    const aCooling = ctx.isCooling(a.mode) ? 1 : 0;
    const bCooling = ctx.isCooling(b.mode) ? 1 : 0;
    if (aCooling !== bCooling) return aCooling - bCooling;
    const tierDiff = FALLBACK_REASON_PRIORITY[a.reason] - FALLBACK_REASON_PRIORITY[b.reason];
    if (tierDiff !== 0) return tierDiff;
    return ctx.fluencyScore(b.mode) - ctx.fluencyScore(a.mode);
  });
}

/**
 * Computes the currently effective fallback channel synchronously from known module states.
 * Priority (fail-closed on `enabled`):
 * 1) explicit user-pinned `fallbackModuleId` (if enabled & available);
 * 2) last verified working route (if enabled & available, never offline Ollama);
 * 3) free local gateway (`ninerouter` -> `zengate`, if enabled & available);
 * 4) any other enabled & available module (never Ollama);
 * 5) none.
 *
 * `configuredModuleId` reports the pinned module when it is enabled even if it is not available;
 * `lastWorking` is reported only when its module is enabled, matching `getFallbackStatus()`.
 */
export function resolveEffectiveFallback(
  modules: readonly FallbackStatusModule[],
  state: {
    fallbackModuleId: ProviderPluginId | null;
    lastWorkingRoute: { mode: ProviderPluginId; model: string; updatedAt: string } | null;
  },
): FallbackRouteStatus {
  const byId = new Map(modules.map((m) => [m.id, m]));

  // Fail closed: report and select only enabled modules. A disabled pinned fallback or
  // last-working route is neither effective nor reported.
  const reportedConfigured =
    state.fallbackModuleId && byId.get(state.fallbackModuleId)?.enabled
      ? state.fallbackModuleId
      : null;
  const reportedLastWorking =
    state.lastWorkingRoute && byId.get(state.lastWorkingRoute.mode)?.enabled
      ? { ...state.lastWorkingRoute }
      : null;

  if (reportedConfigured && !FALLBACK_NEVER_AUTO_MODES.has(reportedConfigured)) {
    const pinned = byId.get(reportedConfigured);
    if (pinned?.enabled && pinned.available) {
      return {
        configuredModuleId: reportedConfigured,
        effectiveModuleId: pinned.id,
        effectiveModel: pinned.defaultModel,
        effectiveReason: "configured",
        lastWorking: reportedLastWorking,
      };
    }
  }

  if (reportedLastWorking && !FALLBACK_NEVER_AUTO_MODES.has(reportedLastWorking.mode)) {
    const lwMod = byId.get(reportedLastWorking.mode);
    if (lwMod?.enabled && lwMod.available) {
      return {
        configuredModuleId: reportedConfigured,
        effectiveModuleId: reportedLastWorking.mode,
        effectiveModel: reportedLastWorking.model || lwMod.defaultModel,
        effectiveReason: "last_working",
        lastWorking: reportedLastWorking,
      };
    }
  }

  for (const gwId of ["ninerouter", "zengate"] as const) {
    const gw = byId.get(gwId);
    if (gw?.enabled && gw.available) {
      return {
        configuredModuleId: reportedConfigured,
        effectiveModuleId: gw.id,
        effectiveModel: gw.defaultModel,
        effectiveReason: "free_gateway",
        lastWorking: reportedLastWorking,
      };
    }
  }

  const anyReady = modules.find(
    (m) => !FALLBACK_NEVER_AUTO_MODES.has(m.id) && m.enabled && m.available,
  );
  if (anyReady) {
    return {
      configuredModuleId: reportedConfigured,
      effectiveModuleId: anyReady.id,
      effectiveModel: anyReady.defaultModel,
      effectiveReason: "available_module",
      lastWorking: reportedLastWorking,
    };
  }

  return {
    configuredModuleId: reportedConfigured,
    effectiveModuleId: null,
    effectiveModel: null,
    effectiveReason: "none",
    lastWorking: reportedLastWorking,
  };
}
