import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import type { TurnTrace } from "@chat-sop/sop-kernel";
import { AuditTrailStore } from "./audit-webhooks.js";
import { registerUsageDashboardRoutes } from "./routes/usage-dashboard-routes.js";
import { evaluateUsageAlerts, sanitizeUsageAlertConfig, UsageAlertStore } from "./usage-alerts.js";

function makeTrace(over: {
  status?: "ok" | "error";
  inputTokens?: number;
  outputTokens?: number;
  timestamp?: string;
}): TurnTrace {
  return {
    traceId: `tr_${Math.random().toString(36).slice(2)}`,
    timestamp: over.timestamp ?? new Date().toISOString(),
    roomId: "room-1",
    roomName: "Room 1",
    segmentId: "seg_001",
    personaName: "Partner",
    engineMode: "openai-compatible",
    model: "gpt-5",
    status: over.status ?? "ok",
    userPreview: "hello",
    timings: { preTurnMs: 1, ttftMs: 1, llmTotalMs: 1, postTurnMs: 1, totalMs: 4 },
    contextStats: {
      systemPromptChars: 100,
      windowMessagesCount: 2,
      inputTokens: over.inputTokens ?? 500_000,
      outputTokens: over.outputTokens ?? 100_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    toolEvents: [],
    rolloverTriggered: false,
    bottleneckHint: "ok",
  } as TurnTrace;
}

test("evaluateUsageAlerts stays silent by default and emits warn/danger alerts with minSamples gating", () => {
  const nowMs = Date.now();
  const traces = [
    makeTrace({ status: "error", timestamp: new Date(nowMs - 60_000).toISOString() }),
    makeTrace({ status: "ok", timestamp: new Date(nowMs - 120_000).toISOString() }),
    makeTrace({ status: "ok", timestamp: new Date(nowMs - 180_000).toISOString() }),
  ];

  const defaultCfg = sanitizeUsageAlertConfig({});
  assert.equal(evaluateUsageAlerts(traces, defaultCfg, nowMs).alerts.length, 0);

  // minSamplesForRate=5 suppresses failure_rate alert when only 3 turns exist
  const gatedCfg = sanitizeUsageAlertConfig({ failureRatePct: 20, minSamplesForRate: 5, dailyCostUsd: 0.01 });
  const gated = evaluateUsageAlerts(traces, gatedCfg, nowMs);
  assert.equal(gated.alerts.some((a) => a.kind === "failure_rate"), false);
  assert.equal(gated.alerts.some((a) => a.kind === "daily_cost" && a.severity === "danger"), true);

  // Lowering minSamplesForRate enables failure_rate danger alert (33.3% > 20%)
  const rateCfg = sanitizeUsageAlertConfig({ failureRatePct: 20, minSamplesForRate: 3 });
  const rateEval = evaluateUsageAlerts(traces, rateCfg, nowMs);
  assert.equal(rateEval.alerts.some((a) => a.kind === "failure_rate" && a.severity === "danger"), true);

  // Disabled config suppresses everything
  const disabledEval = evaluateUsageAlerts(traces, sanitizeUsageAlertConfig({ enabled: false, dailyCostUsd: 0.01, failureRatePct: 1, minSamplesForRate: 1 }), nowMs);
  assert.equal(disabledEval.alerts.length, 0);
});

test("GET/PUT /api/usage/alerts persists thresholds, enforces ETag 409 conflicts, and deduplicates audit entries", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-usage-alerts-"));
  try {
    const alertStore = new UsageAlertStore(tmpDir);
    const auditStore = new AuditTrailStore(tmpDir);
    const nowMs = Date.now();
    const traces = [
      makeTrace({ status: "error", timestamp: new Date(nowMs - 10_000).toISOString() }),
      makeTrace({ status: "error", timestamp: new Date(nowMs - 20_000).toISOString() }),
      makeTrace({ status: "ok", timestamp: new Date(nowMs - 30_000).toISOString() }),
      makeTrace({ status: "ok", timestamp: new Date(nowMs - 40_000).toISOString() }),
      makeTrace({ status: "ok", timestamp: new Date(nowMs - 50_000).toISOString() }),
    ];
    const kernel = {
      listAllTraces: () => traces,
      listRooms: () => [],
    };
    const app = new Hono();
    registerUsageDashboardRoutes(app, { kernel: kernel as never, alertStore, auditStore });

    const getRes1 = await app.request("/api/usage/alerts");
    assert.equal(getRes1.status, 200);
    const initialEtag = getRes1.headers.get("etag");
    assert.ok(initialEtag);
    const getBody1 = (await getRes1.json()) as { config: { updatedAt: string }; alerts: unknown[] };
    assert.equal(getBody1.alerts.length, 0);

    const putRes1 = await app.request("/api/usage/alerts", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": initialEtag },
      body: JSON.stringify({ failureRatePct: 25, minSamplesForRate: 3 }),
    });
    assert.equal(putRes1.status, 200);
    const updatedEtag = putRes1.headers.get("etag");
    assert.ok(updatedEtag);
    assert.notEqual(updatedEtag, initialEtag);
    const putBody1 = (await putRes1.json()) as { alerts: Array<{ kind: string; severity: string }> };
    assert.equal(putBody1.alerts.some((a) => a.kind === "failure_rate" && a.severity === "danger"), true);

    // Polling again should not duplicate usage.alert_triggered audit record within cooldown
    await app.request("/api/usage/alerts");
    const triggered = auditStore.list().filter((e) => e.action === "usage.alert_triggered");
    assert.equal(triggered.length, 1);

    // Stale ETag must be rejected with 409 CONFLICT_PRECONDITION_FAILED
    const conflictRes = await app.request("/api/usage/alerts", {
      method: "PUT",
      headers: { "content-type": "application/json", "if-match": initialEtag },
      body: JSON.stringify({ dailyCostUsd: 99 }),
    });
    assert.equal(conflictRes.status, 409);
    const conflictBody = (await conflictRes.json()) as { code: string; currentEtag: string };
    assert.equal(conflictBody.code, "CONFLICT_PRECONDITION_FAILED");
    assert.equal(conflictBody.currentEtag, updatedEtag);

    // Reloading from disk keeps the persisted threshold
    const reloaded = new UsageAlertStore(tmpDir);
    assert.equal(reloaded.getConfig().failureRatePct, 25);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
