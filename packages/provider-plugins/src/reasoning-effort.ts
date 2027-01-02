import type { ProviderPluginId } from "./types.js";

/**
 * Unified cross-CLI & Pi-Harness reasoning / thinking effort vocabulary.
 * - `"default"` means "do not override; let the CLI / engine / upstream provider use its native default".
 * - `"off"` explicitly disables thinking where supported.
 * - `"minimal" | "low" | "medium" | "high" | "xhigh" | "max"` request progressively deeper reasoning.
 */
export type ReasoningEffort =
  | "default"
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ReasoningEffortNonDefault = Exclude<ReasoningEffort, "default">;

export const REASONING_EFFORT_VALUES: readonly ReasoningEffort[] = [
  "default",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

const REASONING_EFFORT_SET: ReadonlySet<string> = new Set(REASONING_EFFORT_VALUES);

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && REASONING_EFFORT_SET.has(value);
}

/**
 * Sanitizes an untrusted reasoning effort value (case-insensitive trim).
 * Returns `undefined` when absent or invalid so callers can safely omit/fallback.
 */
export function normalizeReasoningEffort(value: unknown): ReasoningEffort | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  return REASONING_EFFORT_SET.has(trimmed) ? (trimmed as ReasoningEffort) : undefined;
}

export const AGY_EFFORT_SUFFIXES = ["low", "medium", "high", "xhigh"] as const;
export type AgyEffortSuffix = (typeof AGY_EFFORT_SUFFIXES)[number];

const AGY_EFFORT_SUFFIX_ORDER: Readonly<Record<AgyEffortSuffix, number>> = {
  low: 0,
  medium: 1,
  high: 2,
  xhigh: 3,
};

const AGY_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh)$/i;

export interface FoldedAgyModelEntry {
  /** Base model slug without trailing `-(low|medium|high|xhigh)` (or the raw slug if unsuffixed). */
  baseModel: string;
  /** Original raw model slugs collapsed into this entry. */
  rawModels: string[];
  /** Sorted available effort suffixes when `isSuffixed === true`; empty otherwise. */
  suffixes: AgyEffortSuffix[];
  /** True when at least one `-(low|medium|high|xhigh)` variant was folded into this entry. */
  isSuffixed: boolean;
}

/**
 * Splits an Antigravity (`agy`) model slug into `{ baseModel, suffix }` if it ends with
 * `-(low|medium|high|xhigh)`. Non-suffixed models return `{ baseModel: modelId, suffix: null }`.
 */
export function splitAgyModelEffortSuffix(modelId: string): {
  baseModel: string;
  suffix: AgyEffortSuffix | null;
} {
  const trimmed = String(modelId || "").trim();
  const match = AGY_SUFFIX_RE.exec(trimmed);
  if (!match) {
    return { baseModel: trimmed, suffix: null };
  }
  const baseModel = match[1].trim();
  const suffix = match[2].toLowerCase() as AgyEffortSuffix;
  if (!baseModel) {
    return { baseModel: trimmed, suffix: null };
  }
  return { baseModel, suffix };
}

/**
 * Collapses Antigravity `-(low|medium|high|xhigh)` variants into single base-model entries
 * while preserving first-seen base order and keeping non-suffixed models intact.
 */
export function foldAgyModels(models: readonly string[]): FoldedAgyModelEntry[] {
  const byBase = new Map<string, FoldedAgyModelEntry>();
  const order: FoldedAgyModelEntry[] = [];

  for (const raw of models) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    const { baseModel, suffix } = splitAgyModelEffortSuffix(clean);
    let entry = byBase.get(baseModel);
    if (!entry) {
      entry = {
        baseModel,
        rawModels: [],
        suffixes: [],
        isSuffixed: false,
      };
      byBase.set(baseModel, entry);
      order.push(entry);
    }
    if (!entry.rawModels.includes(clean)) {
      entry.rawModels.push(clean);
    }
    if (suffix) {
      entry.isSuffixed = true;
      if (!entry.suffixes.includes(suffix)) {
        entry.suffixes.push(suffix);
        entry.suffixes.sort((a, b) => AGY_EFFORT_SUFFIX_ORDER[a] - AGY_EFFORT_SUFFIX_ORDER[b]);
      }
    }
  }

  return order;
}

/**
 * Resolves `(baseModel, effort)` back to `<base>-<suffix>` when the Antigravity model family
 * uses suffixed slugs. Non-suffixed models are returned as-is.
 */
export function resolveAgyModelWithEffort(
  baseOrRawModel: string,
  effort: ReasoningEffort | string | undefined,
  availableSuffixes?: readonly AgyEffortSuffix[],
): string {
  const trimmed = String(baseOrRawModel || "").trim();
  if (!trimmed) return trimmed;
  if (!availableSuffixes || availableSuffixes.length === 0) {
    return trimmed;
  }
  const { baseModel } = splitAgyModelEffortSuffix(trimmed);
  const sorted = Array.from(new Set(availableSuffixes)).sort(
    (a, b) => AGY_EFFORT_SUFFIX_ORDER[a] - AGY_EFFORT_SUFFIX_ORDER[b],
  );
  const norm = normalizeReasoningEffort(effort);
  if (norm && (sorted as readonly string[]).includes(norm)) {
    return `${baseModel}-${norm}`;
  }
  if (norm === "max" || norm === "xhigh") {
    return `${baseModel}-${sorted[sorted.length - 1]}`;
  }
  if (norm === "off" || norm === "minimal" || norm === "low") {
    return `${baseModel}-${sorted[0]}`;
  }
  if (norm === "medium") {
    const pick = sorted.includes("medium")
      ? "medium"
      : sorted.includes("high")
        ? "high"
        : sorted[0];
    return `${baseModel}-${pick}`;
  }
  if (norm === "high") {
    const pick = sorted.includes("high") ? "high" : sorted[sorted.length - 1];
    return `${baseModel}-${pick}`;
  }
  // default / unspecified: prefer `high` if available, else the middle/last tier
  const fallback = sorted.includes("high")
    ? "high"
    : sorted[Math.floor(sorted.length / 2)] || sorted[0];
  return `${baseModel}-${fallback}`;
}

export const DSH_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "off",
  "low",
  "high",
  "max",
] as const;

export const CLAUDE_CLI_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const CODEBUDDY_CLI_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const CODEX_CLI_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;

export const OPENCODE_CLI_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const AGY_UNSUFFIXED_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "off",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const PI_HARNESS_SUPPORTED_EFFORTS: readonly ReasoningEffort[] = [
  "default",
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

/**
 * Returns the ordered list of selectable reasoning effort tiers for a given provider/CLI mode.
 * For Antigravity (`gemini-cli`) models with `-(low|medium|high|xhigh)` suffixes, pass
 * `options.agySuffixes` to restrict the slider to the exact suffixed variants of that family.
 */
export function getSupportedReasoningEfforts(
  mode: ProviderPluginId | string,
  options?: { agySuffixes?: readonly AgyEffortSuffix[] },
): readonly ReasoningEffort[] {
  switch (mode) {
    case "deepseek-harness":
      return DSH_SUPPORTED_EFFORTS;
    case "claude-cli":
      return CLAUDE_CLI_SUPPORTED_EFFORTS;
    case "codebuddy-cli":
      return CODEBUDDY_CLI_SUPPORTED_EFFORTS;
    case "codex-cli":
      return CODEX_CLI_SUPPORTED_EFFORTS;
    case "opencode-cli":
      return OPENCODE_CLI_SUPPORTED_EFFORTS;
    case "gemini-cli": {
      if (options?.agySuffixes && options.agySuffixes.length > 0) {
        return Array.from(new Set(options.agySuffixes)).sort(
          (a, b) => AGY_EFFORT_SUFFIX_ORDER[a] - AGY_EFFORT_SUFFIX_ORDER[b],
        );
      }
      return AGY_UNSUFFIXED_SUPPORTED_EFFORTS;
    }
    case "demo":
      return ["default"];
    case "openai-compatible":
    case "zengate":
    case "ninerouter":
    case "ollama":
    default:
      return PI_HARNESS_SUPPORTED_EFFORTS;
  }
}

/**
 * Maps unified `ReasoningEffort` onto DeepSeek Harness (`dsh`) ACP `reasoning_effort` values:
 * native `["off", "low", "high", "max"]`; degrades `minimal -> low`, `medium -> high`, `xhigh -> max`.
 * `"default"` or empty returns `undefined` (omit override).
 */
export function mapEffortForDeepSeekHarness(
  effort?: ReasoningEffort | string,
): "off" | "low" | "high" | "max" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default") return undefined;
  if (value === "off" || value === "low" || value === "high" || value === "max") return value;
  if (value === "minimal") return "low";
  if (value === "medium") return "high";
  if (value === "xhigh") return "max";
  return undefined;
}

/**
 * Maps unified `ReasoningEffort` onto Claude Code CLI `--effort <val>`:
 * supported `["low", "medium", "high", "xhigh", "max"]`.
 * `"default"` / `"off"` omit the flag (`undefined`); `"minimal"` degrades to `"low"`.
 */
export function mapEffortForClaudeCli(
  effort?: ReasoningEffort | string,
): "low" | "medium" | "high" | "xhigh" | "max" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default" || value === "off") return undefined;
  if (value === "minimal") return "low";
  return value;
}

/**
 * Maps unified `ReasoningEffort` onto CodeBuddy CLI `--effort <val>`:
 * supported `["minimal", "low", "medium", "high", "xhigh", "max"]`.
 * `"default"` / `"off"` omit the flag (`undefined`).
 */
export function mapEffortForCodeBuddyCli(
  effort?: ReasoningEffort | string,
): "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default" || value === "off") return undefined;
  return value;
}

/**
 * Maps unified `ReasoningEffort` onto Codex CLI `-c model_reasoning_effort=<val>`:
 * supported `["minimal", "low", "medium", "high", "xhigh"]`; degrades `max -> xhigh`.
 * `"default"` / `"off"` omit the flag (`undefined`).
 */
export function mapEffortForCodexCli(
  effort?: ReasoningEffort | string,
): "minimal" | "low" | "medium" | "high" | "xhigh" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default" || value === "off") return undefined;
  if (value === "max") return "xhigh";
  return value;
}

/**
 * Maps unified `ReasoningEffort` onto OpenCode CLI `--variant <val>`:
 * supported `["minimal", "low", "medium", "high", "xhigh", "max"]`.
 * `"default"` / `"off"` omit the flag (`undefined`).
 */
export function mapEffortForOpenCodeCli(
  effort?: ReasoningEffort | string,
): "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default" || value === "off") return undefined;
  return value;
}

/**
 * Maps unified `ReasoningEffort` onto Antigravity (`agy`) ACP `thought_level` / `--effort`
 * for non-suffixed AGY models. `"default"` returns `undefined` (omit override).
 */
export function mapEffortForAgyAcp(
  effort?: ReasoningEffort | string,
): "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | undefined {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default") return undefined;
  return value;
}

/**
 * Maps unified `ReasoningEffort` onto Pi Harness `ThinkingLevel`.
 * `"default"` or unset maps to `"off"` so non-reasoning relays remain 100% safe by default.
 */
export function mapEffortForPiHarness(
  effort?: ReasoningEffort | string,
): "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" {
  const value = normalizeReasoningEffort(effort);
  if (!value || value === "default") return "off";
  return value;
}

/**
 * Snaps an arbitrary `ReasoningEffort` onto the closest tier present in `supported`.
 */
export function snapReasoningEffortToSupported(
  effort: ReasoningEffort | string | undefined,
  supported: readonly ReasoningEffort[],
): ReasoningEffort {
  if (supported.length === 0) return "default";
  const norm = normalizeReasoningEffort(effort);
  if (norm && supported.includes(norm)) return norm;
  if (!norm || norm === "default") {
    return supported.includes("default") ? "default" : supported[0];
  }
  const idx = REASONING_EFFORT_VALUES.indexOf(norm);
  let best = supported[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const candidate of supported) {
    if (candidate === "default") continue;
    const cIdx = REASONING_EFFORT_VALUES.indexOf(candidate);
    const dist = Math.abs(cIdx - idx);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

/**
 * Returns `true` ONLY for CLIs with verified native Fast Mode (`codex-cli`, `claude-cli`).
 */
export function supportsFastMode(mode: ProviderPluginId | string | undefined | null): boolean {
  return mode === "codex-cli" || mode === "claude-cli";
}

/**
 * Human-readable label for UI display.
 */
export function formatReasoningEffortLabel(
  effort: ReasoningEffort | string | undefined,
  locale: "en" | "zh-CN" = "zh-CN",
): string {
  const value = normalizeReasoningEffort(effort) ?? "default";
  switch (value) {
    case "default":
      return locale === "en" ? "Default" : "默认";
    case "off":
      return "Off";
    case "minimal":
      return "Minimal";
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "xhigh":
      return "XHigh";
    case "max":
      return "Max";
  }
}
