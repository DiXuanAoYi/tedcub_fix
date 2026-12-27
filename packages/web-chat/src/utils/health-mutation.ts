import type { HealthInfo, ProviderModulePublicState } from "../api";

export interface LlmHealthMutationPatch {
  llm?: HealthInfo["llm"];
  modules?: HealthInfo["modules"];
  providers?: HealthInfo["providers"];
  /** Fresh runtime token rule returned by the mutation (POST /api/config/llm, PATCH module, …). */
  tokenOptimization?: HealthInfo["tokenOptimization"];
  /** Fresh context strategy returned by the mutation. */
  kernelConfig?: HealthInfo["kernelConfig"];
  /**
   * When set, only these module ids are updated from `modules` (concurrent-safe merge). Used by
   * single-module PATCHes so a late response can never clobber another module's newer state.
   */
  moduleIds?: string[];
}

/**
 * Concurrent-safe module merge: replace only the module entries a mutation actually affected
 * (using that response's snapshot for those ids) and keep every other module entry as-is, so a
 * late response from an older request can never clobber a newer module state.
 *
 * Cross-card derivation: `lockedAsLastActive` is computed by the backend from the whole module
 * set, so it is refreshed for every card from the latest snapshot even when that card's own
 * state is preserved.
 */
export function mergeAffectedModules(
  previous: ProviderModulePublicState[] | undefined,
  incoming: ProviderModulePublicState[] | undefined,
  affectedIds?: readonly string[],
): ProviderModulePublicState[] | undefined {
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (!affectedIds) return incoming;
  if (affectedIds.length === 0) return previous;
  const affected = new Set(affectedIds);
  const incomingById = new Map(incoming.map((m) => [m.id as string, m]));
  let changed = false;
  const merged = previous.map((entry) => {
    const incomingEntry = incomingById.get(entry.id);
    if (affected.has(entry.id)) {
      if (!incomingEntry) return entry;
      changed = true;
      return incomingEntry;
    }
    // Unaffected card: keep its newer state, but pick up the derived cross-card lock flag.
    if (
      incomingEntry &&
      Boolean(incomingEntry.lockedAsLastActive) !== Boolean(entry.lockedAsLastActive)
    ) {
      changed = true;
      return { ...entry, lockedAsLastActive: incomingEntry.lockedAsLastActive };
    }
    return entry;
  });
  for (const entry of incoming) {
    if (!affected.has(entry.id)) continue;
    if (previous.some((p) => p.id === entry.id)) continue;
    merged.push(entry);
    changed = true;
  }
  return changed ? merged : previous;
}

/**
 * Pure health reducer used by App for mutation responses. Applies `llm` / `providers` / fresh
 * `tokenOptimization` + `kernelConfig`, and merges `modules` only for `moduleIds` when given
 * (concurrent-safe; a late response cannot clobber another module's state).
 */
export function applyHealthMutationPatch(
  health: HealthInfo,
  patch: LlmHealthMutationPatch,
): HealthInfo {
  const next: HealthInfo = { ...health };
  if (patch.llm) next.llm = patch.llm;
  if (patch.providers) next.providers = patch.providers;
  if (patch.tokenOptimization) next.tokenOptimization = patch.tokenOptimization;
  if (patch.kernelConfig) next.kernelConfig = patch.kernelConfig;
  if (patch.modules) {
    next.modules = patch.moduleIds
      ? mergeAffectedModules(health.modules, patch.modules, patch.moduleIds)
      : patch.modules;
  }
  return next;
}
