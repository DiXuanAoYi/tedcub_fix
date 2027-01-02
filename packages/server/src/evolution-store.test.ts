import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  EvolutionStore,
  computeHealthScore,
  redactSensitiveText,
} from "./evolution-store.js";

test("redactSensitiveText masks API keys, bearer tokens, JWTs, cookies, emails, and user paths", () => {
  const raw =
    "Authorization: Bearer abcdef1234567890 key=sk-proj1234567890abcdef email=alice@example.com path=C:\\Users\\alice\\secret.txt jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345";
  const redacted = redactSensitiveText(raw);
  assert.doesNotMatch(redacted, /abcdef1234567890/);
  assert.doesNotMatch(redacted, /sk-proj1234567890abcdef/);
  assert.doesNotMatch(redacted, /alice@example\.com/);
  assert.doesNotMatch(redacted, /\\Users\\alice\\/);
  assert.doesNotMatch(redacted, /eyJhbGciOiJIUzI1NiJ9/);
  assert.match(redacted, /\[REDACTED_TOKEN\]/);
  assert.match(redacted, /\[REDACTED_KEY\]/);
  assert.match(redacted, /\[REDACTED_EMAIL\]/);
  assert.match(redacted, /\[REDACTED_JWT\]/);
  assert.match(redacted, /\\Users\\<user>\\/);
});

test("EvolutionStore handles lifecycle, auto-regression detection, mute rules, batch, undo-clear, and export/import", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-evo-test-"));
  try {
    const store = new EvolutionStore({ dataDir: tmp });
    assert.equal(store.getHealthScore(), 100);

    // 1. Record & redact
    const p1 = store.record({
      fingerprint: "err:api:500",
      source: "backend_runtime",
      category: "backend",
      severity: "P0",
      title: "API 500 on /api/test",
      evidence: "Token sk-1234567890abcdef12345 failed",
      recommendation: "Fix route",
      promptForAi: "Fix /api/test",
    });
    assert.ok(p1);
    assert.match(p1.evidence, /\[REDACTED_KEY\]/);
    assert.equal(store.getHealthScore(), 82); // 100 - 18

    // 2. Resolve & Verify -> health recovers to 100
    const resolved = store.updateProposal(p1.id, { status: "verified", resolutionNote: "Fixed" });
    assert.equal(resolved?.status, "verified");
    assert.equal(store.getHealthScore(), 100);

    // 3. NS-1: Auto-regression when same fingerprint recurs after verified
    const regressed = store.record({
      fingerprint: "err:api:500",
      source: "backend_runtime",
      category: "backend",
      severity: "P0",
      title: "API 500 on /api/test",
      evidence: "Happened again",
      recommendation: "Fix route",
      promptForAi: "Fix /api/test",
    });
    assert.equal(regressed?.status, "regressed");
    assert.equal(regressed?.regressionCount, 1);
    assert.equal(store.getHealthScore(), 78); // 100 - 22

    // 4. Mute rules suppress matching future records
    const rule = store.addMuteRule({ pattern: "ResizeObserver", field: "any", note: "benign" });
    const muted = store.record({
      fingerprint: "err:resize",
      category: "error",
      severity: "P2",
      title: "ResizeObserver loop limit exceeded",
      evidence: "ResizeObserver",
      recommendation: "ignore",
      promptForAi: "ignore",
    });
    assert.equal(muted, null);
    assert.equal(store.removeMuteRule(rule.id), true);

    // 5. Clear + Undo Clear
    const cleared = store.clearAll("user");
    assert.equal(cleared.clearedCount, 1);
    assert.equal(store.list().length, 0);
    const undone = store.undoClear(cleared.undoToken, "user");
    assert.equal(undone.ok, true);
    assert.equal(undone.restoredCount, 1);
    assert.equal(store.list().length, 1);

    // 6. Export JSON + Markdown + GitHub Issue & Import
    const jsonBundle = store.exportBundle("json");
    assert.equal(jsonBundle.count, 1);
    const ghBundle = store.exportBundle("github_issue");
    assert.match(ghBundle.content, /Tedcub Self-Evolution Diagnostic Report/);
    const imported = store.importBundle([
      {
        fingerprint: "imp:1",
        category: "ux",
        severity: "P2",
        title: "Imported UX issue",
        evidence: "rage click",
        recommendation: "add spinner",
        promptForAi: "add spinner",
      },
    ]);
    assert.equal(imported.imported, 1);
    assert.equal(store.list().length, 2);

    // 7. Batch action & persistence reload
    const ids = store.list().map((x) => x.id);
    const batch = store.batchAction(ids, "resolve", "user");
    assert.equal(batch.affected, 2);
    assert.equal(computeHealthScore(store.list()), 100);

    const reloaded = new EvolutionStore({ dataDir: tmp });
    assert.equal(reloaded.list().length, 2);
    assert.ok(reloaded.getState().auditLog.length >= 4);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
