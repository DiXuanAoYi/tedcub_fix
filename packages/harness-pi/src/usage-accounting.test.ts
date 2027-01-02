import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import {
  SopKernel,
  aggregateTokenOptimizationSummary,
  computeEffectiveWindowWatermark,
  resolveCacheWriteInputWeight,
  resolveUsageCostWeights,
  shouldTriggerRollover,
  summarizeModelTraceTelemetry,
  type TurnTrace,
} from "@chat-sop/sop-kernel";
import {
  ANTHROPIC_CACHE_WRITE_INPUT_WEIGHT,
  DEFAULT_CACHE_WRITE_INPUT_WEIGHT,
  extractCacheWriteTokens,
  normalizeCodexUsage,
  sumTurnUsage,
  weightedInputTokens,
  windowInputTokens,
  type StepUsage,
} from "./usage-accounting.js";
import { ChatSopEngine } from "./engine.js";
import { ChannelHealthMonitor } from "./channel-health.js";
import { createAcpUsageTracker } from "./agy-acp-client.js";
import { extractModelUsageContextWindow } from "./external-cli.js";

// ---------------------------------------------------------------------------
// Codex cached-input normalization
// ---------------------------------------------------------------------------

test("normalizeCodexUsage: cached_input_tokens is a subset of input_tokens (210 total, 100 cached -> 110 fresh)", () => {
  const usage = normalizeCodexUsage(210, 100);
  assert.equal(usage.fresh, 110);
  assert.equal(usage.cache, 100);
  assert.equal(usage.input, 110);
  assert.equal(usage.cacheRead, 100);
  assert.equal(usage.cacheWrite, 0);
  assert.equal(usage.output, 0);
  // input/cacheRead are authoritative; fresh/cache are plain enumerable aliases that survive cloning.
  assert.deepEqual(usage, {
    input: 110,
    output: 0,
    cacheRead: 100,
    cacheWrite: 0,
    fresh: 110,
    cache: 100,
  });
  assert.deepEqual(structuredClone(usage), usage);
  assert.equal(structuredClone(usage).fresh, 110);
  assert.equal(structuredClone(usage).cache, 100);
});

test("normalizeCodexUsage: accepts the raw turn.completed usage frame and clamps invalid subsets", () => {
  const fromFrame = normalizeCodexUsage({
    input_tokens: 210,
    cached_input_tokens: 100,
    output_tokens: 60,
  });
  assert.deepEqual(fromFrame, {
    input: 110,
    output: 60,
    cacheRead: 100,
    cacheWrite: 0,
    fresh: 110,
    cache: 100,
  });
  assert.equal(fromFrame.fresh, 110);
  assert.equal(fromFrame.cache, 100);

  // A cached count larger than the reported input can never produce negative fresh input.
  const clamped = normalizeCodexUsage(80, 120);
  assert.equal(clamped.input, 0);
  assert.equal(clamped.fresh, 0);
  assert.equal(clamped.cacheRead, 120);
  // Missing / invalid values degrade to zero instead of NaN.
  assert.deepEqual(normalizeCodexUsage(undefined), {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    fresh: 0,
    cache: 0,
  });
  assert.deepEqual(normalizeCodexUsage({ input_tokens: -50, cached_input_tokens: 20 }), {
    input: 0,
    output: 0,
    cacheRead: 20,
    cacheWrite: 0,
    fresh: 0,
    cache: 20,
  });
});

test("extractCacheWriteTokens: Claude / OpenCode / ACP schema variants", () => {
  // Anthropic Claude Code stream-json result frame.
  assert.equal(
    extractCacheWriteTokens({ cache_creation_input_tokens: 321, input_tokens: 10 }),
    321,
  );
  assert.equal(extractCacheWriteTokens({ cacheCreationInputTokens: 123 }), 123);
  // OpenCode step_finish nested part.tokens.cache.write.
  assert.equal(extractCacheWriteTokens({ read: 40, write: 77 }), 77);
  // ACP usage variants (camelCase + snake_case).
  assert.equal(extractCacheWriteTokens({ cacheWriteTokens: 55 }), 55);
  assert.equal(extractCacheWriteTokens({ cache_write_tokens: 66 }), 66);
  assert.equal(extractCacheWriteTokens({ cache_write_input_tokens: 88 }), 88);
  assert.equal(extractCacheWriteTokens({ cacheWrite: 99 }), 99);
  // Missing / invalid / zero values.
  assert.equal(extractCacheWriteTokens(undefined), 0);
  assert.equal(extractCacheWriteTokens({ input_tokens: 10, cache_creation_input_tokens: 0 }), 0);
  assert.equal(extractCacheWriteTokens({ write: "not-a-number" }), 0);
});

test("Codex normalization does not double-count cached tokens in turn totals", () => {
  const usage = normalizeCodexUsage({ input_tokens: 210, cached_input_tokens: 100, output_tokens: 60 });
  const summary = sumTurnUsage([usage]);
  // Real prompt size is 110 fresh + 100 cached = 210 (the provider's input_tokens), not 310.
  assert.equal(windowInputTokens(summary.total), 210);
  assert.equal(summary.total.input, 110);
  assert.equal(summary.total.cacheRead, 100);
  assert.equal(summary.total.output, 60);
});

// ---------------------------------------------------------------------------
// sumTurnUsage: totals accumulate over all steps, peak window includes cacheWrite
// ---------------------------------------------------------------------------

test("sumTurnUsage: totals sum across all steps and peak window picks max input+cacheRead+cacheWrite", () => {
  const steps: StepUsage[] = [
    { input: 100, output: 20, cacheRead: 50, cacheWrite: 200 }, // window 350
    { input: 30, output: 400, cacheRead: 10, cacheWrite: 5 }, // window 45, largest output (other step)
    { input: 10, output: 5, cacheRead: 120, cacheWrite: 30 }, // window 160
  ];
  const { total, peakWindow } = sumTurnUsage(steps);

  assert.deepEqual(total, {
    input: 140,
    output: 425,
    cacheRead: 180,
    cacheWrite: 235,
  });
  // Peak is step 1 because cacheWrite is part of the input window.
  assert.equal(peakWindow.input, 100);
  assert.equal(peakWindow.cacheRead, 50);
  assert.equal(peakWindow.cacheWrite, 200);
  assert.equal(windowInputTokens(peakWindow), 350);
  // The peak window is a complete single step: its output comes from the SAME (window 350) step.
  assert.equal(peakWindow.output, 20);
});

test("sumTurnUsage: cacheWrite alone can define the peak window; empty/missing steps are zero-safe", () => {
  const summary = sumTurnUsage([
    { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 },
    { input: 0, output: 2, cacheRead: 0, cacheWrite: 900 },
    null,
    undefined,
    {},
  ]);
  assert.deepEqual(summary.total, { input: 10, output: 3, cacheRead: 0, cacheWrite: 900 });
  assert.equal(windowInputTokens(summary.peakWindow), 900);
  assert.equal(summary.peakWindow.cacheWrite, 900);
  assert.equal(summary.peakWindow.output, 2);

  assert.deepEqual(sumTurnUsage([]), {
    total: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    peakWindow: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
});

test("sumTurnUsage: negative / non-finite fields are ignored", () => {
  const summary = sumTurnUsage([
    { input: -10, output: Number.NaN, cacheRead: 20, cacheWrite: Number.POSITIVE_INFINITY },
    { input: 5, output: 3, cacheRead: 2, cacheWrite: 1 },
  ]);
  assert.deepEqual(summary.total, { input: 5, output: 3, cacheRead: 22, cacheWrite: 1 });
  // Peak is the first step: its valid cacheRead (20) beats the second step's 5 + 2 + 1 = 8.
  assert.equal(windowInputTokens(summary.peakWindow), 20);
  assert.equal(summary.peakWindow.output, 0);
});

// ---------------------------------------------------------------------------
// Usage cost weights (Anthropic cache write >= 1.25x input)
// ---------------------------------------------------------------------------

test("usage cost weights: Anthropic cacheWrite is 1.25x input, other protocols stay at 1x", () => {
  assert.equal(ANTHROPIC_CACHE_WRITE_INPUT_WEIGHT, 1.25);
  assert.equal(DEFAULT_CACHE_WRITE_INPUT_WEIGHT, 1);
  assert.equal(resolveCacheWriteInputWeight("claude-cli", "claude-sonnet-4-5"), 1.25);
  assert.equal(resolveCacheWriteInputWeight("anthropic-messages", "some-model"), 1.25);
  assert.equal(resolveCacheWriteInputWeight("openai-compatible", "claude-sonnet-4-5"), 1.25);
  assert.equal(resolveCacheWriteInputWeight("openai-compatible", "gpt-5"), 1);
  assert.equal(resolveCacheWriteInputWeight("gemini-cli", "gemini-2.5-pro"), 1);
  assert.equal(resolveCacheWriteInputWeight("ollama", "qwen3"), 1);

  const claudeWeights = resolveUsageCostWeights("claude-cli", "claude-sonnet-4-5", 0.1);
  assert.deepEqual(claudeWeights, { input: 1, cacheRead: 0.1, cacheWrite: 1.25 });
  assert.equal(
    weightedInputTokens({ input: 100, cacheRead: 50, cacheWrite: 200 }, claudeWeights),
    100 + 5 + 250,
  );
  const otherWeights = resolveUsageCostWeights("openai-compatible", "gpt-5", 0.1);
  assert.equal(
    weightedInputTokens({ input: 100, cacheRead: 50, cacheWrite: 200 }, otherWeights),
    100 + 5 + 200,
  );
});

// ---------------------------------------------------------------------------
// Watermark / rollover: cacheWrite occupies the input window
// ---------------------------------------------------------------------------

test("computeEffectiveWindowWatermark: per-step window includes cacheWrite", () => {
  assert.equal(
    computeEffectiveWindowWatermark({
      inputTokens: 1_000,
      cacheReadTokens: 500,
      cacheWriteTokens: 2_000,
      outputTokens: 300,
      usageSemantics: "per-step",
    }),
    3_800,
  );
  // cacheWrite alone is still a real usage signal (previously returned 0).
  assert.equal(
    computeEffectiveWindowWatermark({
      cacheWriteTokens: 2_000,
      usageSemantics: "per-step",
    }),
    2_000,
  );
  // Legacy callers without cacheWrite keep the old arithmetic.
  assert.equal(
    computeEffectiveWindowWatermark({
      inputTokens: 1_000,
      cacheReadTokens: 500,
      outputTokens: 300,
      usageSemantics: "per-step",
    }),
    1_800,
  );
});

test("computeEffectiveWindowWatermark: turn-cumulative normalization also counts cacheWrite", () => {
  // steps = tools + 1 = 2; avgAll = (1200 + 300 + 500) / 2 = 1000; avgCached = (300 + 500) / 1 = 800.
  assert.equal(
    computeEffectiveWindowWatermark({
      inputTokens: 1_200,
      cacheReadTokens: 300,
      cacheWriteTokens: 500,
      outputTokens: 100,
      toolCount: 1,
      usageSemantics: "turn-cumulative",
    }),
    1_000,
  );
  // cacheWrite-only cumulative traffic still yields a normalized watermark.
  assert.equal(
    computeEffectiveWindowWatermark({
      cacheWriteTokens: 600,
      toolCount: 2,
      usageSemantics: "turn-cumulative",
    }),
    300,
  );
});

function makeTempDataDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("kernel.postTurn: forwards cacheWriteTokens into the segment watermark and triggers rollover", () => {
  const dataDir = makeTempDataDir("tedcub-usage-rollover-");
  const kernel = new SopKernel({
    dataDir,
    rolloverSoftTokenLimit: 4000,
    rolloverWindowTurns: 12,
    sopHubDir: null,
    workspaceRootDir: path.join(dataDir, "..", "workspaces"),
    fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
  });
  try {
    // Control room: real usage without cacheWrite stays under the hard limit (6000).
    const control = kernel.createRoom({ name: "UsageControl", kind: "direct" });
    kernel.recordRoomMessage(control.id, { role: "user", content: "hello" });
    const controlRes = kernel.postTurn(control.id, "short reply", {
      inputTokens: 100,
      cacheReadTokens: 0,
      outputTokens: 50,
      usageSemantics: "per-step",
      toolCount: 0,
    });
    assert.equal(controlRes.rollover.triggered, false);
    const controlSeg = kernel.getActiveSegmentMeta(control.id);
    assert.ok(controlSeg.estimatedTokens < 6000);

    // Cache-write room: cacheWrite alone pushes the window over the hard limit -> rollover.
    const room = kernel.createRoom({ name: "UsageCacheWrite", kind: "direct" });
    kernel.recordRoomMessage(room.id, { role: "user", content: "hello" });
    const res = kernel.postTurn(room.id, "short reply", {
      inputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 9_900,
      outputTokens: 50,
      usageSemantics: "per-step",
      toolCount: 0,
    });
    assert.equal(res.rollover.triggered, true);
    assert.equal(res.room.segments.length, 2);
    const closed = res.room.segments[0];
    // Watermark = input 100 + cacheRead 0 + cacheWrite 9900 + output 50 = 10050.
    assert.equal(closed.estimatedTokens, 10_050);
    assert.equal(
      shouldTriggerRollover(closed, { rolloverSoftTokenLimit: 4000 } as never, true).trigger,
      true,
    );
  } finally {
    kernel.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows may keep the SQLite handle briefly; best-effort cleanup.
    }
  }
});

// ---------------------------------------------------------------------------
// model-token-profile: cacheWrite is real input and is cost weighted
// ---------------------------------------------------------------------------

function makeTrace(overrides: {
  engineMode: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}): TurnTrace {
  return {
    traceId: `trace-${Math.random().toString(36).slice(2)}`,
    timestamp: new Date().toISOString(),
    roomId: "room-1",
    roomName: "Usage Room",
    segmentId: "seg_001",
    personaName: "Partner",
    engineMode: overrides.engineMode,
    model: overrides.model,
    status: "ok",
    userPreview: "hello",
    timings: { preTurnMs: 1, ttftMs: 1, llmTotalMs: 1, postTurnMs: 1, totalMs: 4 },
    contextStats: {
      systemPromptChars: 100,
      windowMessagesCount: 2,
      inputTokens: overrides.inputTokens,
      outputTokens: overrides.outputTokens,
      cacheReadTokens: overrides.cacheReadTokens ?? 0,
      cacheWriteTokens: overrides.cacheWriteTokens ?? 0,
    },
    toolEvents: [],
    rolloverTriggered: false,
    bottleneckHint: "ok",
  };
}

test("model-token-profile: cacheWrite is included in real prompt totals and billable cost", () => {
  const anthropicTrace = makeTrace({
    engineMode: "claude-cli",
    model: "claude-sonnet-4-5",
    inputTokens: 100,
    cacheReadTokens: 50,
    cacheWriteTokens: 200,
    outputTokens: 10,
  });
  const summary = aggregateTokenOptimizationSummary([anthropicTrace], { days: 0 });
  assert.equal(summary.totals.freshInputTokens, 100);
  assert.equal(summary.totals.cacheReadTokens, 50);
  assert.equal(summary.totals.cacheWriteTokens, 200);
  assert.equal(summary.totals.totalPromptTokens, 350);
  assert.equal(summary.rawUsage.cacheWriteTokens, 200);
  assert.equal(summary.rawUsage.totalTokens, 360);
  // Billable input = fresh 100 + 0.10 * cacheRead 50 + 1.25 * cacheWrite 200 = 355 (no cliff).
  assert.equal(summary.totals.tedcubBillableTokens, 355);
  assert.equal(summary.rawUsage.byModel[0].cacheWriteTokens, 200);
  assert.equal(summary.dailySeries[0].cacheWriteTokens, 200);

  // Same usage on a non-Anthropic protocol: cacheWrite weight stays 1x -> 305 billable.
  const otherTrace = makeTrace({
    engineMode: "openai-compatible",
    model: "gpt-5",
    inputTokens: 100,
    cacheReadTokens: 50,
    cacheWriteTokens: 200,
    outputTokens: 10,
  });
  const otherSummary = aggregateTokenOptimizationSummary([otherTrace], { days: 0 });
  assert.equal(otherSummary.totals.cacheWriteTokens, 200);
  assert.equal(otherSummary.totals.totalPromptTokens, 350);
  assert.equal(otherSummary.totals.tedcubBillableTokens, 305);
});

test("model-token-profile: legacy traces without cacheWrite are unchanged", () => {
  const legacy = makeTrace({
    engineMode: "claude-cli",
    model: "claude-sonnet-4-5",
    inputTokens: 100,
    cacheReadTokens: 50,
    outputTokens: 10,
  });
  delete (legacy.contextStats as { cacheWriteTokens?: number }).cacheWriteTokens;
  const summary = aggregateTokenOptimizationSummary([legacy], { days: 0 });
  assert.equal(summary.totals.cacheWriteTokens, 0);
  assert.equal(summary.totals.totalPromptTokens, 150);
  assert.equal(summary.rawUsage.totalTokens, 160);
  assert.equal(summary.totals.tedcubBillableTokens, 105);
});

test("model-token-profile telemetry: prompt depth and hit rate include cacheWrite", () => {
  const trace = makeTrace({
    engineMode: "openai-compatible",
    model: "claude-sonnet-4-5",
    inputTokens: 100,
    cacheReadTokens: 50,
    cacheWriteTokens: 200,
    outputTokens: 10,
  });
  const telemetry = summarizeModelTraceTelemetry([trace], "openai-compatible", "claude-sonnet-4-5");
  assert.equal(telemetry.sampleTurns, 1);
  assert.equal(telemetry.medianDepthTokens, 350);
  assert.equal(telemetry.cacheHitRate, Number((50 / 350).toFixed(4)));
});

// ---------------------------------------------------------------------------
// Engine Agent loop: multi-step totals + cacheWrite-aware per-step peak watermark
// ---------------------------------------------------------------------------

test("engine Agent loop: sums every step, records cacheWrite, and uses cacheWrite in the peak watermark", async () => {
  const dataDir = makeTempDataDir("tedcub-usage-engine-");
  const originalPrompt = Agent.prototype.prompt;
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      const base = {
        role: "assistant",
        content: [{ type: "text", text: "ok" }],
        api: "openai-completions",
        provider: "openai",
        model: "test-model",
        stopReason: "stop",
        timestamp: Date.now(),
      };
      const step1 = {
        ...base,
        usage: {
          input: 100,
          output: 10,
          cacheRead: 20,
          cacheWrite: 300,
          totalTokens: 430,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      const step2 = {
        ...base,
        usage: {
          input: 50,
          output: 200,
          cacheRead: 10,
          cacheWrite: 20,
          totalTokens: 280,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      this.state.messages = [...this.state.messages, step1 as never, step2 as never];
    };

  let kernel: SopKernel | null = null;
  try {
    kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(dataDir, "..", "workspaces"),
      fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
    });
    const engine = new ChatSopEngine(kernel, { mode: "demo" });
    (
      engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }
    ).ensureGatewayModuleReady = async () => false;
    const updated = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: "https://api.usage.example/v1",
      apiKey: "sk-usage-test",
      apiProtocol: "openai-completions",
    });
    assert.equal(updated.applied, true);

    const room = kernel.createRoom({ name: "UsageEngine", kind: "direct" });
    const result = await engine.sendMessage(room.id, "hello");
    const cs = result.trace.contextStats;
    // Totals sum all steps.
    assert.equal(cs.inputTokens, 150);
    assert.equal(cs.outputTokens, 210);
    assert.equal(cs.cacheReadTokens, 30);
    assert.equal(cs.cacheWriteTokens, 320);
    assert.equal(cs.failedAttempts, undefined);
    // Peak window = step 1 input 100 + cacheRead 20 + cacheWrite 300 + its own output 10 = 430.
    // Step 2's larger output (200) belongs to a smaller window and must NOT inflate the watermark.
    assert.equal(kernel.getActiveSegmentMeta(room.id).estimatedTokens, 430);
  } finally {
    Agent.prototype.prompt = originalPrompt;
    kernel?.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows may keep the SQLite handle briefly; best-effort cleanup.
    }
  }
});

test("engine outer retry: failed-attempt usage is preserved separately from final totals", async () => {
  const dataDir = makeTempDataDir("tedcub-usage-retry-");
  const originalPrompt = Agent.prototype.prompt;
  let promptCalls = 0;
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      promptCalls += 1;
      const base = {
        role: "assistant",
        api: "openai-completions",
        provider: "openai",
        model: "test-model",
        timestamp: Date.now(),
        content: [{ type: "text", text: "ok" }],
      };
      if (promptCalls === 1) {
        const failed = {
          ...base,
          stopReason: "error",
          errorMessage: "temporary upstream 503 blip",
          usage: {
            input: 111,
            output: 22,
            cacheRead: 33,
            cacheWrite: 44,
            totalTokens: 210,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        this.state.messages = [...this.state.messages, failed as never];
        return;
      }
      const recovered = {
        ...base,
        content: [{ type: "text", text: "RECOVERED_ANSWER" }],
        stopReason: "stop",
        usage: {
          input: 10,
          output: 20,
          cacheRead: 30,
          cacheWrite: 40,
          totalTokens: 100,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      this.state.messages = [...this.state.messages, recovered as never];
    };

  let kernel: SopKernel | null = null;
  try {
    kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(dataDir, "..", "workspaces"),
      fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
    });
    const channelHealth = new ChannelHealthMonitor({
      maxSameChannelRetries: 1,
      customProbe: async () => ({
        ok: true,
        latencyMs: 1,
        reachable: true,
        retryable: true,
        probedAt: new Date().toISOString(),
      }),
    });
    const engine = new ChatSopEngine(kernel, { mode: "demo" }, { channelHealth, retryBackoffMs: 1 });
    (
      engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }
    ).ensureGatewayModuleReady = async () => false;
    const updated = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "test-model",
      baseUrl: "https://api.usage-retry.example/v1",
      apiKey: "sk-usage-retry-test",
      apiProtocol: "openai-completions",
    });
    assert.equal(updated.applied, true);

    const room = kernel.createRoom({ name: "UsageRetry", kind: "direct" });
    const result = await engine.sendMessage(room.id, "hello retry");
    assert.equal(promptCalls, 2, "the failed first attempt must be retried on the same channel");
    assert.match(result.assistantMessage.content, /RECOVERED_ANSWER/);
    assert.equal(result.error, undefined);

    const cs = result.trace.contextStats;
    // Final totals describe only the successful second attempt.
    assert.equal(cs.inputTokens, 10);
    assert.equal(cs.outputTokens, 20);
    assert.equal(cs.cacheReadTokens, 30);
    assert.equal(cs.cacheWriteTokens, 40);
    // The discarded first attempt survives in separate failed-* ledgers.
    assert.equal(cs.failedAttempts, 1);
    assert.equal(cs.failedInputTokens, 111);
    assert.equal(cs.failedOutputTokens, 22);
    assert.equal(cs.failedCacheReadTokens, 33);
    assert.equal(cs.failedCacheWriteTokens, 44);
    // Final watermark = 10 + 30 + 40 + 20 = 100; the discarded attempt must not inflate it.
    assert.equal(kernel.getActiveSegmentMeta(room.id).estimatedTokens, 100);
  } finally {
    Agent.prototype.prompt = originalPrompt;
    kernel?.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows may keep the SQLite handle briefly; best-effort cleanup.
    }
  }
});

test("computeEffectiveWindowWatermark: turn-cumulative prefers llmStepCount on parallel tool bursts", () => {
  // Real seg_049 regression: 99 parallel tools across ~20 LLM waves.
  // Legacy toolCount + 1 denominator severely underestimated the live window as 12,566.
  const legacy = computeEffectiveWindowWatermark({
    inputTokens: 122_533,
    cacheReadTokens: 1_134_101,
    outputTokens: 27_089,
    toolCount: 99,
    usageSemantics: "turn-cumulative",
  });
  assert.equal(legacy, 12_566);

  const accurate = computeEffectiveWindowWatermark({
    inputTokens: 122_533,
    cacheReadTokens: 1_134_101,
    outputTokens: 27_089,
    toolCount: 99,
    llmStepCount: 20,
    usageSemantics: "turn-cumulative",
  });
  // avgAll = round((122533 + 1134101) / 20) = 62832; avgCached = round(1134101 / 19) = 59690
  assert.equal(accurate, 62_832);

  // llmStepCount above toolCount + 1 is clamped to toolCount + 1 so it never underestimates worse than legacy.
  assert.equal(
    computeEffectiveWindowWatermark({
      inputTokens: 1_200,
      cacheReadTokens: 300,
      cacheWriteTokens: 500,
      toolCount: 1,
      llmStepCount: 10,
      usageSemantics: "turn-cumulative",
    }),
    1_000,
  );

  // Single LLM step with no cache reads keeps full input + capped output.
  assert.equal(
    computeEffectiveWindowWatermark({
      inputTokens: 9_000,
      outputTokens: 2_000,
      toolCount: 0,
      llmStepCount: 1,
      usageSemantics: "turn-cumulative",
    }),
    11_000,
  );
});

test("kernel.postTurn: forwards llmStepCount and triggers rollover on parallel tool burst", () => {
  const dataDir = makeTempDataDir("tedcub-llm-steps-rollover-");
  const kernel = new SopKernel({
    dataDir,
    rolloverSoftTokenLimit: 32_000,
    rolloverWindowTurns: 12,
    sopHubDir: null,
    workspaceRootDir: path.join(dataDir, "..", "workspaces"),
    fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
  });
  try {
    const room = kernel.createRoom({ name: "ParallelTools", kind: "direct" });
    kernel.recordRoomMessage(room.id, { role: "user", content: "turn 1" });
    kernel.postTurn(room.id, "ack 1", {
      inputTokens: 5_000,
      outputTokens: 500,
      usageSemantics: "turn-cumulative",
      toolCount: 0,
      llmStepCount: 1,
    });
    kernel.recordRoomMessage(room.id, { role: "user", content: "turn 2 with many parallel tools" });
    const res = kernel.postTurn(room.id, "done", {
      inputTokens: 122_533,
      cacheReadTokens: 1_134_101,
      outputTokens: 27_089,
      usageSemantics: "turn-cumulative",
      toolCount: 99,
      llmStepCount: 20,
    });
    assert.equal(res.rollover.triggered, true);
    assert.equal(res.room.segments.length, 2);
    assert.equal(res.room.segments[0].estimatedTokens, 62_832);
  } finally {
    kernel.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore cleanup lock
    }
  }
});

test("kernel.recordRoomMessage: group room auto-rollovers on assistant reply over soft limit", () => {
  const dataDir = makeTempDataDir("tedcub-group-rollover-");
  const kernel = new SopKernel({
    dataDir,
    rolloverSoftTokenLimit: 10_000,
    rolloverWindowTurns: 12,
    sopHubDir: null,
    workspaceRootDir: path.join(dataDir, "..", "workspaces"),
    fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
  });
  try {
    const group = kernel.createRoom({ name: "TechGroup", kind: "group" });
    const bigText = "a".repeat(20_000);
    kernel.recordRoomMessage(group.id, { role: "user", content: bigText });
    const r1 = kernel.recordRoomMessage(group.id, { role: "assistant", content: bigText });
    assert.equal(r1.room.segments.length, 1);

    const r2User = kernel.recordRoomMessage(group.id, { role: "user", content: "follow up" });
    assert.equal(r2User.room.segments.length, 1);

    const r2Skip = kernel.recordRoomMessage(group.id, {
      role: "assistant",
      content: "partial",
      meta: { skipAutoRollover: true },
    });
    assert.equal(r2Skip.room.segments.length, 1);

    const r2Asst = kernel.recordRoomMessage(group.id, { role: "assistant", content: "final reply" });
    assert.equal(r2Asst.room.segments.length, 2);
    assert.equal(r2Asst.room.activeSegmentId, "seg_002");
  } finally {
    kernel.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore cleanup lock
    }
  }
});

test("createAcpUsageTracker: DSH usage_update captures size, skips char-estimated outputTokens, and marks provider source", () => {
  const liveEvents: Array<{ windowTokens: number; outputTokens: number; contextWindow?: number }> = [];
  const tracker = createAcpUsageTracker({
    onLiveContextUsage: (u) => {
      liveEvents.push({
        windowTokens: u.windowTokens,
        outputTokens: u.outputTokens,
        contextWindow: u.contextWindow,
      });
    },
  });

  tracker.applyDshUsageUpdate({ sessionUpdate: "usage_update", used: 42_500, size: 1_000_000 });
  // Turn ends with a long reply; fallback char estimation MUST be skipped because provider reported `used`.
  tracker.applyFallbackEstimates({
    promptText: "x".repeat(12_000),
    toolOutputText: "y".repeat(8_000),
    completedCount: 3,
    effectiveReplyText: "z".repeat(4_000),
    thoughtDump: "t".repeat(2_000),
  });

  const snap = tracker.getSnapshot();
  assert.equal(snap.usageSource, "provider");
  assert.equal(snap.contextWindow, 1_000_000);
  assert.equal(snap.inputTokens, 42_500);
  assert.equal(snap.outputTokens, 0);
  assert.deepEqual(snap.peakWindowUsage, {
    inputTokens: 42_500,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  assert.equal(liveEvents.length, 1);
  assert.deepEqual(liveEvents[0], {
    windowTokens: 42_500,
    outputTokens: 0,
    contextWindow: 1_000_000,
  });
});

test("createAcpUsageTracker: multi-step agy usage records single-step peakWindowUsage without summing independent maxes", () => {
  const tracker = createAcpUsageTracker();
  // Step 1: cold cache (50k input, 0 cacheRead) -> window 50k
  tracker.applyUsageObj({ inputTokens: 50_000, outputTokens: 800, cachedReadTokens: 0 });
  // Step 2: warm cache (6k input, 48k cacheRead) -> window 54k (true peak)
  tracker.applyUsageObj({ inputTokens: 6_000, outputTokens: 400, cachedReadTokens: 48_000 });

  const snap = tracker.getSnapshot();
  assert.equal(snap.usageSource, "provider");
  assert.deepEqual(snap.peakWindowUsage, {
    inputTokens: 6_000,
    outputTokens: 400,
    cacheReadTokens: 48_000,
    cacheWriteTokens: 0,
  });
  const peakWindow =
    (snap.peakWindowUsage?.inputTokens ?? 0) +
    (snap.peakWindowUsage?.cacheReadTokens ?? 0) +
    (snap.peakWindowUsage?.cacheWriteTokens ?? 0);
  // Must be 54k (single-step max), never 50k + 48k = 98k.
  assert.equal(peakWindow, 54_000);
});

test("createAcpUsageTracker: no provider usage falls back to estimates with usageSource=estimated", () => {
  const tracker = createAcpUsageTracker();
  tracker.applyFallbackEstimates({
    promptText: "hello world".repeat(100),
    toolOutputText: "",
    completedCount: 0,
    effectiveReplyText: "assistant reply".repeat(50),
    thoughtDump: "",
  });
  const snap = tracker.getSnapshot();
  assert.equal(snap.usageSource, "estimated");
  assert.ok(snap.inputTokens > 0);
  assert.ok(snap.outputTokens > 0);
  assert.equal(snap.peakWindowUsage, undefined);
});

test("extractModelUsageContextWindow: prefers exact match, then versioned prefix, then max positive window", () => {
  assert.equal(
    extractModelUsageContextWindow(
      {
        "claude-haiku-4-5": { contextWindow: 200_000 },
        "claude-sonnet-4-5-20250929": { contextWindow: 1_000_000 },
      },
      "claude-sonnet-4-5",
    ),
    1_000_000,
  );
  assert.equal(
    extractModelUsageContextWindow(
      {
        "claude-haiku-4-5": { contextWindow: 200_000 },
        "claude-sonnet-4-5": { contextWindow: 1_000_000 },
      },
      "claude-haiku-4-5",
    ),
    200_000,
  );
  assert.equal(
    extractModelUsageContextWindow({ "custom-model": { context_window: 262_144 } }, "other-model"),
    262_144,
  );
  assert.equal(extractModelUsageContextWindow(null, "claude-sonnet-4-5"), undefined);
});

test("engine fallback char estimation: marks TurnTrace.contextStats.usageSource as estimated when provider omits usage", async () => {
  const dataDir = makeTempDataDir("tedcub-usage-estimated-");
  const originalPrompt = Agent.prototype.prompt;
  (Agent.prototype as unknown as { prompt: (...args: unknown[]) => Promise<void> }).prompt =
    async function (this: Agent) {
      this.state.messages = [
        ...this.state.messages,
        {
          role: "assistant",
          api: "openai-completions",
          provider: "openai",
          model: "no-usage-model",
          timestamp: Date.now(),
          content: [{ type: "text", text: "Reply from a relay that omits usage metadata." }],
          stopReason: "stop",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        } as never,
      ];
    };

  let kernel: SopKernel | null = null;
  try {
    kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(dataDir, "..", "workspaces"),
      fallbackWorkspaceDir: path.join(dataDir, "..", "fallback"),
    });
    const engine = new ChatSopEngine(kernel, { mode: "demo" });
    (
      engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }
    ).ensureGatewayModuleReady = async () => false;
    await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      defaultModel: "no-usage-model",
      baseUrl: "https://api.no-usage.example/v1",
      apiKey: "sk-no-usage-test",
      apiProtocol: "openai-completions",
    });

    const room = kernel.createRoom({ name: "NoUsageRoom", kind: "direct" });
    const result = await engine.sendMessage(room.id, "hello without provider usage");
    // Internal rollover estimation still populates inputTokens/outputTokens,
    // AND usageSource MUST be tagged "estimated" so context-usage-routes never displays it as measured.
    assert.ok(result.trace.contextStats.inputTokens > 0);
    assert.ok(result.trace.contextStats.outputTokens > 0);
    assert.equal(result.trace.contextStats.usageSource, "estimated");
  } finally {
    Agent.prototype.prompt = originalPrompt;
    kernel?.dispose();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore cleanup lock
    }
  }
});
