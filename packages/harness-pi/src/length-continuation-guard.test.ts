import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LENGTH_CONTINUATION_LIMITS,
  classifyLengthTruncation,
  createLengthContinuationState,
  evaluateLengthContinuation,
  extractTruncatedToolNames,
  formatLengthContinuationStopHint,
  recordLengthContinuation,
  resolveLengthContinuationLimits,
} from "./length-continuation-guard.js";

test("length-continuation-guard: classifies truncation kinds with toolCall > text > thinking > empty", () => {
  assert.equal(
    classifyLengthTruncation({ hasTruncatedToolCall: true, chunkTrimmed: "hi", hasThinking: true }),
    "toolCall",
  );
  assert.equal(
    classifyLengthTruncation({ hasTruncatedToolCall: false, chunkTrimmed: "partial", hasThinking: true }),
    "text",
  );
  assert.equal(
    classifyLengthTruncation({ hasTruncatedToolCall: false, chunkTrimmed: "", hasThinking: true }),
    "thinking",
  );
  assert.equal(
    classifyLengthTruncation({ hasTruncatedToolCall: false, chunkTrimmed: "", hasThinking: false }),
    "empty",
  );
});

test("length-continuation-guard: prevents thinking and toolCall alternations from bypassing per-kind caps", () => {
  const state = createLengthContinuationState();

  const d1 = evaluateLengthContinuation(state, {
    kind: "thinking",
    chunkTrimmed: "",
    usage: { input: 200, cacheRead: 0 },
  });
  assert.equal(d1.allow, true);
  if (d1.allow) recordLengthContinuation(state, d1, "");

  // Second thinking truncation must stop immediately on kind_cap
  const d2 = evaluateLengthContinuation(state, {
    kind: "thinking",
    chunkTrimmed: "",
    usage: { input: 200, cacheRead: 0 },
  });
  assert.equal(d2.allow, false);
  if (!d2.allow) assert.equal(d2.reason, "kind_cap");

  // One toolCall truncation is allowed (total 2/2)
  const d3 = evaluateLengthContinuation(state, {
    kind: "toolCall",
    chunkTrimmed: "prep",
    usage: { input: 200, cacheRead: 0 },
  });
  assert.equal(d3.allow, true);
  if (d3.allow) recordLengthContinuation(state, d3, "prep");

  // Any third continuation is hard-blocked by total_cap (even on text)
  const d4 = evaluateLengthContinuation(state, {
    kind: "text",
    chunkTrimmed: "more",
    usage: { input: 200, cacheRead: 0 },
  });
  assert.equal(d4.allow, false);
  if (!d4.allow) assert.equal(d4.reason, "total_cap");
});

test("length-continuation-guard: stops on cold KV cache with high input, allows warm cache", () => {
  // Cold cache + >= 48K input -> immediate hard stop (0 continuations)
  const stateHard = createLengthContinuationState();
  const hardStop = evaluateLengthContinuation(stateHard, {
    kind: "text",
    chunkTrimmed: "part 1",
    usage: { input: 52_000, cacheRead: 0 },
  });
  assert.equal(hardStop.allow, false);
  if (!hardStop.allow) {
    assert.equal(hardStop.reason, "cold_cache_high_input");
    assert.equal(hardStop.effectiveMaxTotal, 0);
  }
  assert.match(formatLengthContinuationStopHint(!hardStop.allow ? hardStop : null, 0, true), /KV 缓存/);

  // Cold cache + 30K input -> allows at most 1 continuation, stops on 2nd
  const stateWarn = createLengthContinuationState();
  const w1 = evaluateLengthContinuation(stateWarn, {
    kind: "text",
    chunkTrimmed: "part 1",
    usage: { input: 30_000, cacheRead: 0 },
  });
  assert.equal(w1.allow, true);
  if (w1.allow) {
    assert.equal(w1.effectiveMaxTotal, 1);
    recordLengthContinuation(stateWarn, w1, "part 1");
  }
  const w2 = evaluateLengthContinuation(stateWarn, {
    kind: "text",
    chunkTrimmed: "part 2",
    usage: { input: 30_000, cacheRead: 0 },
  });
  assert.equal(w2.allow, false);
  if (!w2.allow) assert.equal(w2.reason, "cold_cache_high_input");

  // Warm cache (80K cacheRead, 5K uncached input) -> full default cap (2 continuations)
  const stateWarm = createLengthContinuationState();
  const warm1 = evaluateLengthContinuation(stateWarm, {
    kind: "text",
    chunkTrimmed: "chunk A",
    usage: { input: 5_000, cacheRead: 80_000 },
  });
  assert.equal(warm1.allow, true);
  if (warm1.allow) {
    assert.equal(warm1.effectiveMaxTotal, DEFAULT_LENGTH_CONTINUATION_LIMITS.maxTotal);
    recordLengthContinuation(stateWarm, warm1, "chunk A");
  }
  const warm2 = evaluateLengthContinuation(stateWarm, {
    kind: "text",
    chunkTrimmed: "chunk B",
    usage: { input: 5_000, cacheRead: 85_000 },
  });
  assert.equal(warm2.allow, true);
});

test("length-continuation-guard: enforces env override and clamps fault buckets", () => {
  assert.equal(resolveLengthContinuationLimits({}).maxTotal, 2);

  const zero = resolveLengthContinuationLimits({ TEDCUB_MAX_LENGTH_CONTINUATIONS: "0" });
  assert.equal(zero.maxTotal, 0);
  assert.equal(zero.maxText, 0);
  assert.equal(zero.maxToolCall, 0);
  assert.equal(zero.maxThinking, 0);

  const high = resolveLengthContinuationLimits({ TEDCUB_MAX_LENGTH_CONTINUATIONS: "99" });
  assert.equal(high.maxTotal, 6);
  assert.equal(high.maxText, 6);
  assert.equal(high.maxToolCall, 1);
  assert.equal(high.maxThinking, 1);
});

test("length-continuation-guard: extracts unique truncated tool names", () => {
  const names = extractTruncatedToolNames([
    { type: "text" },
    { type: "toolCall", name: "write_file" },
    { type: "toolCall", name: "write_file" },
    { type: "toolCall", name: "edit_file" },
    { type: "toolCall", name: "  " },
  ]);
  assert.deepEqual(names, ["write_file", "edit_file"]);
});
