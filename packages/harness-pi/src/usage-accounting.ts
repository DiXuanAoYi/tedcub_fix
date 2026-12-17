/**
 * Pure usage-accounting helpers shared by the engine, external CLI adapters and the
 * token-optimization profile.
 *
 * Three real input ledgers exist for a model step:
 *   - `input`: fresh, non-cached prompt tokens;
 *   - `cacheRead`: prompt tokens served from the provider prompt cache;
 *   - `cacheWrite`: prompt tokens written into the provider prompt cache.
 * Providers report these separately, but the live context window for one step is the whole
 * prompt they processed: `input + cacheRead + cacheWrite` (plus the step's output delta).
 *
 * Cost weights are owned by the SOP kernel's model-token-profile (the pricing layer) and are
 * re-exported here so every caller uses the same constants: Anthropic cache writes are billed
 * at 1.25x the base input price, other protocols default to 1x.
 */
import {
  ANTHROPIC_CACHE_WRITE_INPUT_WEIGHT,
  DEFAULT_CACHE_READ_INPUT_WEIGHT,
  DEFAULT_CACHE_WRITE_INPUT_WEIGHT,
  isAnthropicUsageRoute,
  resolveCacheWriteInputWeight,
  resolveUsageCostWeights,
  weightedInputTokens,
  type UsageCostWeights,
} from "@chat-sop/sop-kernel";

export {
  ANTHROPIC_CACHE_WRITE_INPUT_WEIGHT,
  DEFAULT_CACHE_READ_INPUT_WEIGHT,
  DEFAULT_CACHE_WRITE_INPUT_WEIGHT,
  isAnthropicUsageRoute,
  resolveCacheWriteInputWeight,
  resolveUsageCostWeights,
  weightedInputTokens,
  type UsageCostWeights,
};

/** Token usage of one model step, normalized into the three input ledgers + output. */
export interface StepUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface TurnUsageSummary {
  /** Sum over every step of the turn (all steps, not only the peak window). */
  total: StepUsage;
  /**
   * Peak live context window of the turn: the complete usage of the single step with the largest
   * `input + cacheRead + cacheWrite` (its own `output` included — never an output from another step).
   */
  peakWindow: StepUsage;
}

function toNonNegativeNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function emptyStepUsage(): StepUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
}

/** Tokens occupying a step's live input window: fresh input + cache read + cache write. */
export function windowInputTokens(usage: Pick<StepUsage, "input" | "cacheRead" | "cacheWrite">): number {
  return (
    toNonNegativeNumber(usage.input) +
    toNonNegativeNumber(usage.cacheRead) +
    toNonNegativeNumber(usage.cacheWrite)
  );
}

/**
 * Aggregate per-step usage into turn totals and the peak live window.
 * Missing fields are treated as zero. Ties on the window sum keep the latest step (matching the
 * engine's historical `>=` watermark comparison).
 */
export function sumTurnUsage(steps: readonly (Partial<StepUsage> | null | undefined)[]): TurnUsageSummary {
  const total = emptyStepUsage();
  let peakWindow = emptyStepUsage();
  let peakFound = false;

  for (const step of steps || []) {
    if (!step) continue;
    const input = toNonNegativeNumber(step.input);
    const output = toNonNegativeNumber(step.output);
    const cacheRead = toNonNegativeNumber(step.cacheRead);
    const cacheWrite = toNonNegativeNumber(step.cacheWrite);

    total.input += input;
    total.output += output;
    total.cacheRead += cacheRead;
    total.cacheWrite += cacheWrite;

    const windowTokens = input + cacheRead + cacheWrite;
    if (
      !peakFound ||
      windowTokens >=
        peakWindow.input + peakWindow.cacheRead + peakWindow.cacheWrite
    ) {
      peakFound = true;
      peakWindow = { input, output, cacheRead, cacheWrite };
    }
  }

  return { total, peakWindow };
}

/**
 * Read the prompt-cache-write ledger from any provider usage frame.
 * Covers Anthropic (`cache_creation_input_tokens` / `cacheCreationInputTokens`),
 * camelCase variants, generic `cacheWriteTokens`, and OpenCode's nested `cache.write`
 * (the caller passes the nested `cache` object for the latter). Missing/invalid → 0.
 */
const CACHE_WRITE_USAGE_KEYS = [
  "cacheWriteTokens",
  "cache_write_tokens",
  "cacheWriteInputTokens",
  "cache_write_input_tokens",
  "cacheCreationInputTokens",
  "cache_creation_input_tokens",
  "cacheCreationTokens",
  "cache_creation_tokens",
  "cachedWriteTokens",
  "cacheWrite",
  "cache_write",
  "writeTokens",
  "write_tokens",
  "write",
] as const;

export function extractCacheWriteTokens(usage: unknown): number {
  if (!usage || typeof usage !== "object") return 0;
  const record = usage as Record<string, unknown>;
  for (const key of CACHE_WRITE_USAGE_KEYS) {
    const value = Number(record[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}

/** Raw OpenAI/Codex `turn.completed` usage frame (cached input is a subset of input_tokens). */
export interface CodexUsageRaw {
  input_tokens?: number | null;
  cached_input_tokens?: number | null;
  output_tokens?: number | null;
}

/**
 * Normalized Codex usage. For Codex, `input_tokens` is inclusive of `cached_input_tokens`, so the
 * fresh input ledger is `max(0, input_tokens - cached_input_tokens)` and the cached ledger is
 * `cached_input_tokens` (no double counting in totals).
 */
export interface NormalizedCodexUsage extends StepUsage {
  /** Alias of `input` (fresh, non-cached input tokens). */
  readonly fresh: number;
  /** Alias of `cacheRead` (cached input tokens). */
  readonly cache: number;
}

/**
 * Normalize a Codex `turn.completed` usage frame (object form) or the two numeric ledgers
 * (`input_tokens`, `cached_input_tokens`). Accepts either calling convention.
 */
export function normalizeCodexUsage(
  raw: CodexUsageRaw | number | null | undefined,
  cachedInputTokens?: number | null,
): NormalizedCodexUsage {
  let inputRaw = 0;
  let cachedRaw = 0;
  let outputRaw = 0;

  if (typeof raw === "number") {
    inputRaw = toNonNegativeNumber(raw);
    cachedRaw = toNonNegativeNumber(cachedInputTokens);
  } else if (raw && typeof raw === "object") {
    inputRaw = toNonNegativeNumber(raw.input_tokens);
    cachedRaw = toNonNegativeNumber(raw.cached_input_tokens);
    outputRaw = toNonNegativeNumber(raw.output_tokens);
  }

  // cached_input_tokens is a subset of input_tokens; never let the subtraction go negative.
  const fresh = Math.max(0, inputRaw - cachedRaw);
  const cacheRead = cachedRaw;
  // `fresh` / `cache` are plain enumerable aliases (they survive structuredClone / spread);
  // `input` / `cacheRead` remain the authoritative StepUsage fields.
  return {
    input: fresh,
    output: outputRaw,
    cacheRead,
    cacheWrite: 0,
    fresh,
    cache: cacheRead,
  };
}
