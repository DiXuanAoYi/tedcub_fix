import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { DiagnosticsLogger, type TurnTrace } from "./diagnostics.js";
import { SopHubAdapter } from "./hub.js";
import { UpstreamSopCoreBridge } from "./upstream-core.js";

function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    // ignore
  }
}

function makeTrace(idx: number, overrides: Partial<TurnTrace> = {}): TurnTrace {
  return {
    traceId: `trace_${idx}`,
    roomId: overrides.roomId || `room_${idx % 3}`,
    roomName: "Room",
    segmentId: overrides.segmentId || `seg_${idx % 2}`,
    personaName: "Engineer",
    engineMode: "demo",
    model: "demo-local",
    status: "ok",
    userPreview: `msg ${idx}`,
    timings: {
      preTurnMs: 1,
      ttftMs: 5,
      llmTotalMs: 8,
      postTurnMs: 1,
      totalMs: 10 + idx,
    },
    contextStats: {
      systemPromptChars: 100,
      windowMessagesCount: 1,
      inputTokens: 10,
      outputTokens: 5,
    },
    toolEvents: [],
    rolloverTriggered: false,
    bottleneckHint: "ok",
    timestamp: new Date(1_700_000_000_000 + idx * 1000).toISOString(),
    ...overrides,
  };
}

test("DiagnosticsLogger SQLite backend migrates legacy JSONL once and preserves ordering/filter invariants", () => {
  const dir = tmpDir("tedcub-diag-test-");
  try {
    const diagDir = path.join(dir, "diagnostics");
    fs.mkdirSync(diagDir, { recursive: true });
    const legacyTraces = [
      makeTrace(1, { roomId: "r1", segmentId: "s1" }),
      makeTrace(2, { roomId: "r2", segmentId: "s1" }),
      makeTrace(3, { roomId: "r1", segmentId: "s2" }),
    ];
    fs.writeFileSync(
      path.join(diagDir, "traces.jsonl"),
      `${legacyTraces.map((t) => JSON.stringify(t)).join("\n")}\n{corrupt json line\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(diagDir, "tool-errors.jsonl"),
      `${JSON.stringify({ source: "tool", roomId: "r1", toolName: "bash", error: "fail", timestamp: "2026-01-01T00:00:00.000Z" })}\n`,
      "utf8",
    );

    const logger = new DiagnosticsLogger(dir);
    try {
      const recent = logger.listRecent(10);
      assert.equal(recent.length, 3);
      assert.deepEqual(
        recent.map((r) => r.traceId),
        ["trace_3", "trace_2", "trace_1"],
        "listRecent must return newest-first order",
      );

      assert.deepEqual(
        logger.listRecentByRoom("r1", 10).map((r) => r.traceId),
        ["trace_3", "trace_1"],
      );
      assert.deepEqual(
        logger.listRecentByRoom("r1", 10, "s1").map((r) => r.traceId),
        ["trace_1"],
      );

      const t4 = makeTrace(4, {
        roomId: "r1",
        segmentId: "s2",
        timestamp: new Date(1_700_000_010_000).toISOString(),
      });
      logger.record(t4);
      logger.recordToolError({
        source: "tool",
        roomId: "r1",
        toolName: "read_file",
        error: "missing",
        timestamp: new Date(1_700_000_010_000).toISOString(),
      });

      assert.equal(logger.listRecent(1)[0].traceId, "trace_4");
      assert.equal(logger.listAll(1_700_000_005_000).length, 1);
      assert.equal(logger.listRecentToolErrors(10).length, 2);
      assert.equal(logger.listRecentToolErrors(1)[0].toolName, "read_file");

      logger.clear();
      assert.equal(logger.listRecent(10).length, 0);
      assert.equal(logger.listRecentToolErrors(10).length, 0);
    } finally {
      logger.dispose();
    }

    const reopened = new DiagnosticsLogger(dir);
    try {
      assert.equal(reopened.listRecent(10).length, 0, "cleared state must persist without re-importing archived jsonl");
    } finally {
      reopened.dispose();
    }
  } finally {
    rmDir(dir);
  }
});

test("SopHubAdapter.getSnapshot() caches identical stat signatures and invalidates on file change", async () => {
  const hubDir = tmpDir("tedcub-hub-cache-");
  try {
    fs.writeFileSync(
      path.join(hubDir, "sop-workspace.yaml"),
      "id: test-hub\nname: Test Hub\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(hubDir, "trails.log"),
      "2026-01-01 | + | alpha/file.ts | ok\n",
      "utf8",
    );

    const adapter = new SopHubAdapter(hubDir);
    const snap1 = adapter.getSnapshot();
    const snap2 = adapter.getSnapshot();
    assert.strictEqual(snap2.trails, snap1.trails, "second call with unchanged files reuses cached trails array reference");
    assert.strictEqual(snap2.nodes, snap1.nodes, "second call with unchanged files reuses cached nodes array reference");
    assert.equal(snap1.trails.length, 1);

    await new Promise((r) => setTimeout(r, 25));
    fs.writeFileSync(
      path.join(hubDir, "trails.log"),
      "2026-01-01 | + | alpha/file.ts | ok\n2026-01-02 | ! | beta/file.ts | warning\n",
      "utf8",
    );
    const snap3 = adapter.getSnapshot();
    assert.notStrictEqual(snap3.trails, snap1.trails, "modifying trails.log invalidates cached snapshot");
    assert.equal(snap3.trails.length, 2);
  } finally {
    rmDir(hubDir);
  }
});

test("UpstreamSopCoreBridge.computeTrailsSignature detects parent trails.log mutations via extends inheritance", async () => {
  const root = tmpDir("tedcub-upstream-extends-");
  try {
    const parentWs = path.join(root, "parent-ws");
    const childWs = path.join(root, "child-ws");
    fs.mkdirSync(parentWs, { recursive: true });
    fs.mkdirSync(childWs, { recursive: true });

    fs.writeFileSync(path.join(parentWs, "sop-workspace.yaml"), "id: parent\nname: Parent\n", "utf8");
    fs.writeFileSync(path.join(parentWs, "trails.log"), "[2026-01-01 +] shared/a.ts ok\n", "utf8");
    fs.writeFileSync(
      path.join(childWs, "sop-workspace.yaml"),
      `id: child\nname: Child\nextends:\n  - ../parent-ws\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(childWs, "trails.log"), "[2026-01-01 +] child/b.ts ok\n", "utf8");

    const bridge = new UpstreamSopCoreBridge({ enableWatch: false });
    try {
      const computeSig = (bridge as unknown as { computeTrailsSignature: (ws: string) => string }).computeTrailsSignature.bind(bridge);
      const sig1 = computeSig(childWs);
      assert.equal(computeSig(childWs), sig1);

      await new Promise((r) => setTimeout(r, 25));
      fs.writeFileSync(
        path.join(parentWs, "trails.log"),
        "[2026-01-01 +] shared/a.ts ok\n[2026-01-02 x] shared/broken.ts fail\n",
        "utf8",
      );
      const sig2 = computeSig(childWs);
      assert.notEqual(sig2, sig1, "editing parent trails.log must change child trails signature");
    } finally {
      bridge.dispose();
    }
  } finally {
    rmDir(root);
  }
});
