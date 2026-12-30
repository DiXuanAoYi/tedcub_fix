import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FrustrationCircuitBreaker } from "./frustration-breaker.js";
import { SidecarBudgetManager } from "./sidecar-budget.js";

test("FrustrationCircuitBreaker escalates L1 -> L2 -> L3, respects micro-budget, and resets cleanly", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-frust-"));
  try {
    const budget = new SidecarBudgetManager({ dataDir: tmp, dailyBudgetTokens: 1000 });
    const breaker = new FrustrationCircuitBreaker({ budget });

    const s0 = breaker.getSnapshot("room-1");
    assert.equal(s0.level, 0);
    assert.equal(s0.circuitOpen, false);

    // Trigger L1 (>= 40)
    breaker.recordUserMessage("room-1", "不对，还是报错");
    const s1 = breaker.recordUserUndo("room-1");
    assert.equal(s1.level, 1);
    assert.ok(s1.reflectionDirective);

    // Trigger L2 (>= 70) with repeated tool errors
    breaker.recordToolResult("room-1", "run_command", false, "TS2304");
    const s2 = breaker.recordToolResult("room-1", "run_command", false, "TS2304");
    assert.ok(s2.level >= 2);
    assert.ok(s2.recoveryActions.includes("rewind_snapshot"));

    // Enrich with micro-token hypotheses
    const enriched = await breaker.enrichRecoveryHypotheses("room-1", async () => ({
      hypotheses: ["可能是 dist 缓存未重新构建", "可能是导出名拼写不一致"],
      tokensUsed: 300,
    }));
    assert.equal(enriched.recoveryHypotheses?.length, 2);
    assert.equal(budget.getSnapshot().usedTokens, 300);

    // Trigger L3 (>= 90)
    const s3 = breaker.recordToolResult("room-1", "run_command", false, "TS2304");
    assert.equal(s3.level, 3);
    assert.equal(s3.circuitOpen, true);
    assert.ok(s3.evolutionCandidate);

    // Reset clears circuit
    const reset = breaker.resetRoom("room-1");
    assert.equal(reset.level, 0);
    assert.equal(reset.circuitOpen, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
