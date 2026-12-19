import type { HealthInfo } from "../api";
import {
  extractSavedCustomApiState,
  type LlmSettingsFormSnapshot,
} from "./llm-settings-form";

export type { LlmSettingsFormSnapshot } from "./llm-settings-form";

export function extractLlmSettingsFormSnapshot(health: HealthInfo): LlmSettingsFormSnapshot {
  const saved = extractSavedCustomApiState(health);
  const defaultMeta = saved.defaultModel ? saved.modelMetadata[saved.defaultModel] : undefined;
  const llmIsCustom = health.llm.mode === "openai-compatible";
  const customModelsText =
    saved.models.length > 0
      ? saved.models.join(", ")
      : llmIsCustom && health.llm.model
        ? health.llm.model
        : "";
  const softTokenLimit =
    typeof health.tokenOptimization?.effectiveLimit === "number" &&
    Number.isFinite(health.tokenOptimization.effectiveLimit)
      ? health.tokenOptimization.effectiveLimit
      : health.kernelConfig?.rolloverSoftTokenLimit || 128000;
  return {
    customBaseUrl: saved.baseUrl,
    customApiKey: "",
    customModelsText,
    customApiProtocol: saved.apiProtocol,
    customApiVersion: saved.apiVersion,
    customDefaultModel: saved.defaultModel,
    customClientCompatibility: saved.clientCompatibility,
    customReasoningLevel: saved.reasoningLevel,
    customContextWindow: defaultMeta?.contextWindow,
    customMaxOutputTokens: defaultMeta?.maxTokens,
    customModelMetadata: saved.modelMetadata,
    hasSavedCustomHeaders: saved.headerNames.length > 0,
    savedCustomHeaderNames: saved.headerNames,
    softTokenLimit,
    autoRolloverBaton: health.kernelConfig?.autoRolloverBaton !== false,
    carryoverTurns: health.kernelConfig?.rolloverCarryoverTurns ?? 2,
    sopHubDir: health.kernelConfig?.sopHubDir || "",
    workspaceRootDir: health.kernelConfig?.workspaceRootDir || "",
  };
}

/**
 * Guards dialog/panel form state against background `/api/health` refreshes
 * (e.g., `tedcub:window-focus` fired right after a native folder picker closes
 * or when the user switches windows to copy an API key).
 *
 * Seeds form fields exactly once per open session once `health` is available,
 * and resets only when the dialog closes (`open === false`).
 */
export function shouldSeedLlmSettingsForm(
  open: boolean,
  hasHealth: boolean,
  alreadySeeded: boolean,
): { shouldSeed: boolean; nextSeeded: boolean } {
  if (!open) {
    return { shouldSeed: false, nextSeeded: false };
  }
  if (!hasHealth) {
    return { shouldSeed: false, nextSeeded: alreadySeeded };
  }
  if (alreadySeeded) {
    return { shouldSeed: false, nextSeeded: true };
  }
  return { shouldSeed: true, nextSeeded: true };
}
