import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  EvolutionStore,
  attributeEvolutionRootCause,
  distillDefensivePatch,
  evaluateSandboxParetoGate,
} from "./evolution-store.js";

test("attributeEvolutionRootCause classifies 5 harness failure dimensions accurately", () => {
  const toolErr = attributeEvolutionRootCause({
    fingerprint: "tool:register_asset",
    category: "agent",
    source: "frustration",
    title: "Tool tedcub_register_asset failed 5x",
    evidence: "invalid_args: tool tedcub_register_asset is not enabled",
  });
  assert.equal(toolErr.dimension, "tool_schema");
  assert.ok(toolErr.confidence >= 0.7);

  const perfErr = attributeEvolutionRootCause({
    fingerprint: "perf:cold-boot",
    category: "perf",
    source: "frontend_probe",
    title: "应用冷启动长任务 (1044ms)",
    evidence: "duration=1044ms, phase=cold-boot, longtask",
  });
  assert.equal(perfErr.dimension, "context_overload");

  const memErr = attributeEvolutionRootCause({
    fingerprint: "dream:conflict:1",
    category: "memory",
    source: "dream",
    title: "Dream 记忆冲突",
    evidence: "SOP rule conflict detected in AGENTS.md",
  });
  assert.equal(memErr.dimension, "prompt_conflict");

  const bridgeErr = attributeEvolutionRootCause({
    fingerprint: "backend:500",
    category: "backend",
    source: "backend_runtime",
    title: "Internal server error 500",
    evidence: "EACCES read-only file permission timeout",
  });
  assert.equal(bridgeErr.dimension, "bridge_runtime");
});

test("EvolutionStore auto-distills patch on recurrence and co-evolves regression guard on verified", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-evo-p2-"));
  try {
    const store = new EvolutionStore({ dataDir: tmpDir });
    const first = store.record({
      fingerprint: "tool:schema:mismatch",
      source: "frustration",
      category: "agent",
      severity: "P1",
      title: "工具参数校验失败",
      evidence: "invalid_args: missing required property path",
      recommendation: "调用前校验必填参数",
      promptForAi: "修复工具参数校验",
    });
    assert.ok(first);
    assert.equal(first.rootCause?.dimension, "tool_schema");
    assert.equal(first.distilledPatch, undefined);

    // 2nd occurrence auto-distills a defensive patch draft
    const second = store.record({
      fingerprint: "tool:schema:mismatch",
      source: "frustration",
      category: "agent",
      severity: "P1",
      title: "工具参数校验失败",
      evidence: "invalid_args: missing required property path",
      recommendation: "调用前校验必填参数",
      promptForAi: "修复工具参数校验",
    });
    assert.ok(second?.distilledPatch);
    assert.equal(second.distilledPatch?.target, "SKILL_GUARD");
    assert.equal(second.distilledPatch?.status, "draft");

    // Verifying the proposal auto-mints a regression guard
    const verified = store.updateProposal(second.id, { status: "verified" }, "user");
    assert.equal(verified?.status, "verified");
    const guards = store.getRegressionGuards();
    assert.equal(guards.length, 1);
    assert.equal(guards[0].fingerprint, "tool:schema:mismatch");
    assert.equal(guards[0].hitCount, 0);

    // Clearing proposals does NOT erase the regression guard; recurrence trips it immediately!
    store.clearAll("user");
    const recurred = store.record({
      fingerprint: "tool:schema:mismatch",
      source: "frustration",
      category: "agent",
      severity: "P2",
      title: "工具参数校验失败",
      evidence: "invalid_args again",
      recommendation: "调用前校验必填参数",
      promptForAi: "修复工具参数校验",
    });
    assert.equal(recurred?.status, "regressed");
    assert.equal(recurred?.severity, "P1");
    assert.equal(store.getRegressionGuards()[0].hitCount, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("evaluateSandboxParetoGate blocks prompt bloat, conflicts, and tripped regression guards", () => {
  const pass = evaluateSandboxParetoGate({
    typecheckPassed: true,
    hasConflicts: false,
    changedFiles: ["packages/server/src/evolution-store.ts"],
    proposalFingerprint: "perf:cold-boot",
    activeGuards: [],
  });
  assert.equal(pass.admitted, true);
  assert.equal(pass.score, 100);

  const blocked = evaluateSandboxParetoGate({
    typecheckPassed: true,
    hasConflicts: false,
    changedFiles: ["AGENTS.md", "CLAUDE.md", "SKILL.md", "a.sop.md"],
    proposalFingerprint: "perf:cold-boot",
    activeGuards: [
      {
        id: "grd_1",
        proposalId: "evo_1",
        fingerprint: "perf:cold-boot",
        rootCause: "context_overload",
        title: "Cold boot",
        enabled: true,
        hitCount: 1,
        createdAt: new Date().toISOString(),
      },
    ],
  });
  assert.equal(blocked.admitted, false);
  assert.equal(blocked.checks.regressionGuardsClear, false);
  assert.equal(blocked.checks.promptBloatWithinBudget, false);
});

test("distillDefensivePatch produces deterministic unified diff preview with token estimate", () => {
  const patch = distillDefensivePatch({
    id: "evo_test",
    fingerprint: "perf:longtask:severe",
    category: "perf",
    severity: "P1",
    title: "主线程严重卡顿 (533ms)",
    evidence: "duration=592ms, route=/",
    recommendation: "使用 requestIdleCallback 延迟非关键初始化",
    occurrences: 3,
  });
  assert.equal(patch.target, "RUNTIME_GUARD");
  assert.ok(patch.diffPreview.includes("--- a/RUNTIME_GUARD"));
  assert.ok(patch.estimatedTokenDelta > 10);
});
