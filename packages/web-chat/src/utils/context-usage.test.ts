import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildContextUsageFromReport, type ContextUsageReport } from "./context-usage.js";

function makeBaseReport(overrides?: Partial<ContextUsageReport>): ContextUsageReport {
  return {
    ok: true,
    roomId: "room_1",
    segmentId: "seg_001",
    segmentIndex: 0,
    model: "deepseek-account/deepseek-flash",
    provider: "deepseek-harness",
    window: 1_000_000,
    softLimit: 518_401,
    configuredLimit: 60_000,
    softMode: "auto",
    softSource: "auto",
    activeEstimatedTokens: 42_816,
    measured: null,
    live: null,
    predictedTokens: 18_500,
    blocksChars: {
      system: 2000,
      rules: 700,
      tools: 0,
      dynamic: 5000,
      carryover: 0,
      history: 8000,
    },
    blocksBasis: "predicted",
    blocksFromSegment: "seg_001",
    charsPerToken: 3.2,
    totalChars: 15_700,
    series: [],
    previousSegment: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("buildContextUsageFromReport (strict measured-only policy)", () => {
  it("never falls back to predictedTokens or activeEstimatedTokens when unmeasured", () => {
    const info = buildContextUsageFromReport(makeBaseReport(), { contextWindow: 1_000_000 });
    assert.equal(info.used, 0);
    assert.equal(info.ratio, 0);
    assert.equal(info.tone, "ok");
    assert.equal(info.detail?.measured, false);
    assert.equal(info.detail?.blocks.length, 0);
  });

  it("reports exact provider-measured occupancy against true model contextWindow", () => {
    const info = buildContextUsageFromReport(
      makeBaseReport({
        measured: { tokens: 256_228, timestamp: "2027-01-02T07:00:00.000Z", turn: 3 },
      }),
      { contextWindow: 1_000_000 },
    );
    assert.equal(info.used, 256_228);
    assert.equal(info.window, 1_000_000);
    assert.ok(Math.abs(info.ratio - 0.256228) < 1e-6);
    assert.equal(info.detail?.measured, true);
    assert.ok((info.detail?.blocks.length ?? 0) > 0);
  });

  it("prefers live in-flight step occupancy over previous turn measured value", () => {
    const info = buildContextUsageFromReport(
      makeBaseReport({
        measured: { tokens: 120_000, timestamp: "2027-01-02T07:00:00.000Z", turn: 2 },
        live: { tokens: 310_000, stepCount: 14, updatedAt: "2027-01-02T07:05:00.000Z" },
      }),
      { contextWindow: 1_000_000 },
    );
    assert.equal(info.used, 310_000);
    assert.equal(info.detail?.live, true);
    assert.equal(info.detail?.liveStepCount, 14);
  });

  it("preserves predicted flag on blocks when blocksBasis is predicted even during live turn", () => {
    const info = buildContextUsageFromReport(
      makeBaseReport({
        blocksBasis: "predicted",
        live: { tokens: 150_000, stepCount: 2, updatedAt: "2027-01-02T07:06:00.000Z" },
      }),
      { contextWindow: 1_000_000 },
    );
    assert.equal(info.detail?.measured, true);
    assert.ok((info.detail?.blocks.length ?? 0) > 0);
    assert.equal(
      info.detail?.blocks.every((b) => b.predicted === true),
      true,
    );

    const measuredInfo = buildContextUsageFromReport(
      makeBaseReport({
        blocksBasis: "measured",
        measured: { tokens: 150_000, timestamp: "2027-01-02T07:06:00.000Z", turn: 1 },
      }),
      { contextWindow: 1_000_000 },
    );
    assert.equal(
      measuredInfo.detail?.blocks.every((b) => b.predicted === false),
      true,
    );
  });

  it("keeps window undefined when server explicitly resolves unknown model window to null", () => {
    const info = buildContextUsageFromReport(
      makeBaseReport({
        model: "my-unknown-custom-model",
        provider: "openai-compatible",
        window: null,
        windowSource: null,
        measured: { tokens: 30_000, timestamp: "2027-01-02T07:10:00.000Z", turn: 1 },
        softLimit: 60_000,
      }),
      { contextWindow: 128_000 },
    );
    assert.equal(info.window, undefined);
    assert.equal(info.detail?.window, undefined);
    // Ratio falls back to softLimit when model window is unknown
    assert.ok(Math.abs(info.ratio - 0.5) < 1e-6);
  });
});
