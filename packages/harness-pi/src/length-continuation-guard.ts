/**
 * Guard and per-kind quota limiter for in-turn `stopReason="length"` auto-continuations
 * on the Pi / Standalone API execution path.
 *
 * Why this exists:
 * A single flat `MAX_LENGTH_CONTINUATIONS = 6` cap lets thinking-only truncations and
 * truncated tool-call JSON payloads alternate and burn up to 7× full prompt context
 * (especially painful on third-party relays without KV prefix caching).
 */

export type LengthTruncationKind = "text" | "toolCall" | "thinking" | "empty";

export type LengthContinuationStopReason =
  | "duplicate_chunk"
  | "total_cap"
  | "kind_cap"
  | "cold_cache_high_input"
  | "input_budget_exceeded";

export interface LengthContinuationUsageSample {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface LengthContinuationLimits {
  /** Global hard cap of in-turn auto-continuations across all truncation kinds. */
  maxTotal: number;
  /** Cap for pure text continuation (where each chunk makes real forward progress). */
  maxText: number;
  /** Cap for truncated tool-call argument retries (high loop risk). */
  maxToolCall: number;
  /** Cap for thinking-only truncations (no visible text emitted). */
  maxThinking: number;
  /** Cap for empty truncations (neither text, toolCall, nor thinking). */
  maxEmpty: number;
  /** Cold-cache uncached input threshold above which continuations tighten to at most 1. */
  uncachedWarnInputTokens: number;
  /** Cold-cache uncached input threshold above which auto-continuation stops immediately. */
  uncachedHardStopInputTokens: number;
  /** Minimum `cacheRead / (input + cacheRead)` ratio considered a warm KV cache hit. */
  minCacheHitRatio: number;
  /** Cumulative uncached input token budget reserved for continuations in a single turn. */
  maxCumulativeUncachedInputTokens: number;
}

export const DEFAULT_LENGTH_CONTINUATION_LIMITS: Readonly<LengthContinuationLimits> = {
  maxTotal: 2,
  maxText: 2,
  maxToolCall: 1,
  maxThinking: 1,
  maxEmpty: 1,
  uncachedWarnInputTokens: 24_000,
  uncachedHardStopInputTokens: 48_000,
  minCacheHitRatio: 0.25,
  maxCumulativeUncachedInputTokens: 64_000,
};

export interface LengthContinuationState {
  totalUsed: number;
  textUsed: number;
  toolCallUsed: number;
  thinkingUsed: number;
  emptyUsed: number;
  cumulativeUncachedInputUsed: number;
  prevChunkTrimmed: string;
}

export interface LengthContinuationCandidate {
  kind: LengthTruncationKind;
  chunkTrimmed: string;
  usage?: LengthContinuationUsageSample | null;
  toolNames?: string[];
}

export type LengthContinuationDecision =
  | {
      allow: true;
      kind: LengthTruncationKind;
      uncachedInputToAdd: number;
      effectiveMaxTotal: number;
      cacheHitRatio: number;
    }
  | {
      allow: false;
      kind: LengthTruncationKind;
      reason: LengthContinuationStopReason;
      cacheHitRatio: number;
      inputTokens: number;
      effectiveMaxTotal: number;
    };

export function createLengthContinuationState(): LengthContinuationState {
  return {
    totalUsed: 0,
    textUsed: 0,
    toolCallUsed: 0,
    thinkingUsed: 0,
    emptyUsed: 0,
    cumulativeUncachedInputUsed: 0,
    prevChunkTrimmed: "",
  };
}

/**
 * Resolves continuation limits with optional `TEDCUB_MAX_LENGTH_CONTINUATIONS` override (`0..6`).
 * Fault-prone buckets (`toolCall`, `thinking`, `empty`) always stay capped at `<= 1`
 * (or `0` when the global override is `0`).
 */
export function resolveLengthContinuationLimits(
  env: Record<string, string | undefined> = process.env,
): LengthContinuationLimits {
  const raw = env?.TEDCUB_MAX_LENGTH_CONTINUATIONS;
  if (raw === undefined || raw.trim() === "") {
    return { ...DEFAULT_LENGTH_CONTINUATION_LIMITS };
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) {
    return { ...DEFAULT_LENGTH_CONTINUATION_LIMITS };
  }
  const clamped = Math.max(0, Math.min(6, parsed));
  return {
    ...DEFAULT_LENGTH_CONTINUATION_LIMITS,
    maxTotal: clamped,
    maxText: clamped,
    maxToolCall: clamped === 0 ? 0 : 1,
    maxThinking: clamped === 0 ? 0 : 1,
    maxEmpty: clamped === 0 ? 0 : 1,
  };
}

export function classifyLengthTruncation(input: {
  hasTruncatedToolCall: boolean;
  chunkTrimmed: string;
  hasThinking: boolean;
}): LengthTruncationKind {
  if (input.hasTruncatedToolCall) return "toolCall";
  if (input.chunkTrimmed.length > 0) return "text";
  if (input.hasThinking) return "thinking";
  return "empty";
}

function getKindLimit(kind: LengthTruncationKind, limits: LengthContinuationLimits): number {
  switch (kind) {
    case "toolCall":
      return limits.maxToolCall;
    case "text":
      return limits.maxText;
    case "thinking":
      return limits.maxThinking;
    case "empty":
      return limits.maxEmpty;
  }
}

function getKindUsed(kind: LengthTruncationKind, state: LengthContinuationState): number {
  switch (kind) {
    case "toolCall":
      return state.toolCallUsed;
    case "text":
      return state.textUsed;
    case "thinking":
      return state.thinkingUsed;
    case "empty":
      return state.emptyUsed;
  }
}

export function evaluateLengthContinuation(
  state: LengthContinuationState,
  candidate: LengthContinuationCandidate,
  limits: LengthContinuationLimits = DEFAULT_LENGTH_CONTINUATION_LIMITS,
): LengthContinuationDecision {
  const inputTokens = Math.max(0, Math.floor(candidate.usage?.input || 0));
  const cacheReadTokens = Math.max(0, Math.floor(candidate.usage?.cacheRead || 0));
  const promptTokens = inputTokens + cacheReadTokens;
  const cacheHitRatio = promptTokens > 0 ? cacheReadTokens / promptTokens : 0;
  const isColdCache = cacheHitRatio < limits.minCacheHitRatio;

  let effectiveMaxTotal = limits.maxTotal;
  if (isColdCache && inputTokens >= limits.uncachedHardStopInputTokens) {
    effectiveMaxTotal = 0;
  } else if (isColdCache && inputTokens >= limits.uncachedWarnInputTokens) {
    effectiveMaxTotal = Math.min(effectiveMaxTotal, 1);
  }

  if (candidate.kind === "text" && candidate.chunkTrimmed && candidate.chunkTrimmed === state.prevChunkTrimmed) {
    return {
      allow: false,
      kind: candidate.kind,
      reason: "duplicate_chunk",
      cacheHitRatio,
      inputTokens,
      effectiveMaxTotal,
    };
  }

  if (effectiveMaxTotal === 0 && isColdCache && inputTokens >= limits.uncachedHardStopInputTokens) {
    return {
      allow: false,
      kind: candidate.kind,
      reason: "cold_cache_high_input",
      cacheHitRatio,
      inputTokens,
      effectiveMaxTotal,
    };
  }

  if (state.totalUsed >= effectiveMaxTotal) {
    return {
      allow: false,
      kind: candidate.kind,
      reason:
        effectiveMaxTotal < limits.maxTotal && isColdCache && inputTokens >= limits.uncachedWarnInputTokens
          ? "cold_cache_high_input"
          : "total_cap",
      cacheHitRatio,
      inputTokens,
      effectiveMaxTotal,
    };
  }

  if (getKindUsed(candidate.kind, state) >= getKindLimit(candidate.kind, limits)) {
    return {
      allow: false,
      kind: candidate.kind,
      reason: "kind_cap",
      cacheHitRatio,
      inputTokens,
      effectiveMaxTotal,
    };
  }

  if (
    isColdCache &&
    inputTokens > 0 &&
    state.cumulativeUncachedInputUsed + inputTokens > limits.maxCumulativeUncachedInputTokens
  ) {
    return {
      allow: false,
      kind: candidate.kind,
      reason: "input_budget_exceeded",
      cacheHitRatio,
      inputTokens,
      effectiveMaxTotal,
    };
  }

  return {
    allow: true,
    kind: candidate.kind,
    uncachedInputToAdd: inputTokens,
    effectiveMaxTotal,
    cacheHitRatio,
  };
}

export function recordLengthContinuation(
  state: LengthContinuationState,
  decision: Extract<LengthContinuationDecision, { allow: true }>,
  chunkTrimmed: string,
): void {
  state.totalUsed += 1;
  switch (decision.kind) {
    case "toolCall":
      state.toolCallUsed += 1;
      break;
    case "text":
      state.textUsed += 1;
      break;
    case "thinking":
      state.thinkingUsed += 1;
      break;
    case "empty":
      state.emptyUsed += 1;
      break;
  }
  state.cumulativeUncachedInputUsed += decision.uncachedInputToAdd;
  if (chunkTrimmed) {
    state.prevChunkTrimmed = chunkTrimmed;
  }
}

export function extractTruncatedToolNames(
  content: ReadonlyArray<{ type: string; name?: unknown }>,
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const block of content) {
    if (block.type !== "toolCall") continue;
    const name = typeof block.name === "string" ? block.name.trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

export function formatLengthContinuationStopHint(
  stop: Extract<LengthContinuationDecision, { allow: false }> | null,
  usedCount: number,
  isZh: boolean,
): string {
  if (!stop) {
    return isZh ? `已自动续写 ${usedCount} 次` : `auto-continued ${usedCount} times`;
  }
  switch (stop.reason) {
    case "cold_cache_high_input": {
      const kTokens = Math.max(1, Math.round(stop.inputTokens / 1000));
      return isZh
        ? `未命中 KV 缓存且输入约 ${kTokens}K tokens，已自动止损未继续重发（已续写 ${usedCount} 次）`
        : `stopped to save tokens: cold KV cache with ~${kTokens}K input tokens (continued ${usedCount} times)`;
    }
    case "input_budget_exceeded":
      return isZh
        ? `单轮续写未命中缓存的累计输入已达预算上限，已自动止损（已续写 ${usedCount} 次）`
        : `stopped to save tokens: continuation uncached input budget exceeded (continued ${usedCount} times)`;
    case "kind_cap":
      if (stop.kind === "toolCall") {
        return isZh
          ? `工具调用参数连续触顶，已达该类重试上限并停止（已续写 ${usedCount} 次）`
          : `stopped after reaching truncated tool-call retry cap (continued ${usedCount} times)`;
      }
      if (stop.kind === "thinking") {
        return isZh
          ? `纯推理思考耗尽输出上限，已达该类重试上限并停止（已续写 ${usedCount} 次）`
          : `stopped after reaching thinking-only truncation retry cap (continued ${usedCount} times)`;
      }
      return isZh
        ? `空输出触顶，已达该类重试上限并停止（已续写 ${usedCount} 次）`
        : `stopped after reaching empty truncation retry cap (continued ${usedCount} times)`;
    case "duplicate_chunk":
      return isZh
        ? `检测到重复截断输出，已自动停止续写（已续写 ${usedCount} 次）`
        : `stopped after duplicate truncated output (continued ${usedCount} times)`;
    case "total_cap":
    default:
      return isZh ? `已自动续写 ${usedCount} 次并达上限` : `reached auto-continuation cap (${usedCount} times)`;
  }
}
