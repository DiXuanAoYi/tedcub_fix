import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exportTurnTraceToOtlp, TurnTraceStore } from "./turn-trace.js";

describe("TurnTraceStore & OTLP Export (NS-1)", () => {
  it("records traces with bounded ring buffer and exports valid OTLP JSON", () => {
    const store = new TurnTraceStore(5);
    for (let i = 0; i < 7; i++) {
      store.record({
        roomId: "room-1",
        turnId: `turn-${i}`,
        provider: "anthropic",
        model: "claude-sonnet",
        startedAt: new Date(1700000000000 + i * 1000).toISOString(),
        startMs: 1700000000000,
        endMs: 1700000001200,
        ttftMs: 250,
        kvCacheHitRate: 0.88,
        spans: [
          {
            spanId: `sp-prompt-${i}`,
            name: "prompt.assemble",
            category: "prompt",
            startMs: 1700000000000,
            endMs: 1700000000050,
            durationMs: 50,
            status: "ok",
            attributes: { tokens: 1200, cached: true },
          },
          {
            spanId: `sp-model-${i}`,
            name: "model.generate",
            category: "model",
            startMs: 1700000000050,
            endMs: 1700000001200,
            durationMs: 1150,
            status: "ok",
          },
        ],
      });
    }

    const list = store.listRoomTraces("room-1");
    assert.equal(list.length, 5);
    assert.equal(list[0].turnId, "turn-6");

    const otlp = exportTurnTraceToOtlp(list[0]);
    assert.equal(otlp.resourceSpans.length, 1);
    assert.equal(otlp.resourceSpans[0].scopeSpans[0].spans.length, 2);
    assert.equal(otlp.resourceSpans[0].scopeSpans[0].spans[0].traceId, list[0].traceId);
  });
});
