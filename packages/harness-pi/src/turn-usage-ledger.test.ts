import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildUsageTraceFields,
  createDiscardedUsageLedger,
  DiscardedUsageLedger,
  foldDiscardedUsage,
} from "./turn-usage-ledger.js";

test("empty ledger emits only cacheWriteTokens (no failed* keys)", () => {
  const ledger = createDiscardedUsageLedger();
  const fields = buildUsageTraceFields(ledger, 1234);
  assert.deepEqual(fields, { cacheWriteTokens: 1234 });
  assert.equal("failedAttempts" in fields, false);
});

test("foldDiscardedUsage accumulates each field and bumps failedAttempts", () => {
  const ledger = createDiscardedUsageLedger();
  foldDiscardedUsage(ledger, { inputTokens: 100, outputTokens: 20, cacheReadTokens: 7, cacheWriteTokens: 3 });
  foldDiscardedUsage(ledger, { inputTokens: 50 });
  assert.deepEqual(ledger, {
    failedAttempts: 2,
    inputTokens: 150,
    outputTokens: 20,
    cacheReadTokens: 7,
    cacheWriteTokens: 3,
  });
});

test("missing or zero usage fields count as 0 but still record one failed attempt", () => {
  const ledger = createDiscardedUsageLedger();
  foldDiscardedUsage(ledger, {});
  foldDiscardedUsage(ledger, { inputTokens: 0, outputTokens: 0 });
  assert.deepEqual(ledger, {
    failedAttempts: 2,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
});

test("buildUsageTraceFields echoes full failed ledger once attempts exist", () => {
  const ledger = createDiscardedUsageLedger();
  foldDiscardedUsage(ledger, { inputTokens: 10, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 4 });
  assert.deepEqual(buildUsageTraceFields(ledger, 99), {
    cacheWriteTokens: 99,
    failedAttempts: 1,
    failedInputTokens: 10,
    failedOutputTokens: 2,
    failedCacheReadTokens: 1,
    failedCacheWriteTokens: 4,
  });
});

test("DiscardedUsageLedger facade records and snapshots independently", () => {
  const a = new DiscardedUsageLedger();
  const b = new DiscardedUsageLedger();
  a.record({ inputTokens: 5, cacheWriteTokens: 2 });
  a.record({ outputTokens: 8 });
  assert.deepEqual(a.buildTraceFields(11), {
    cacheWriteTokens: 11,
    failedAttempts: 2,
    failedInputTokens: 5,
    failedOutputTokens: 8,
    failedCacheReadTokens: 0,
    failedCacheWriteTokens: 2,
  });
  // snapshot is a copy: mutating it must not affect the ledger
  const snap = a.snapshot();
  snap.inputTokens = 999;
  assert.equal(a.snapshot().inputTokens, 5);
  // separate instances do not share state
  assert.deepEqual(b.buildTraceFields(0), { cacheWriteTokens: 0 });
});
