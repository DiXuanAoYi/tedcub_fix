import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import {
  AuditTrailStore,
  mapEventToHookPhase,
  mergeUnifiedAuditLogs,
  signWebhookPayload,
  WebhookAndHookManager,
} from "./audit-webhooks.js";
import { registerAuditWebhooksRoutes } from "./routes/audit-webhooks-routes.js";

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-audit-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test("signWebhookPayload and mapEventToHookPhase behave deterministically", () => {
  const sig = signWebhookPayload("top-secret", '{"ok":true}');
  assert.ok(sig.startsWith("sha256="));
  assert.equal(sig, signWebhookPayload("top-secret", '{"ok":true}'));
  assert.notEqual(sig, signWebhookPayload("other-secret", '{"ok":true}'));

  assert.equal(mapEventToHookPhase("turn.started"), "pre_turn");
  assert.equal(mapEventToHookPhase("turn.completed"), "post_turn");
  assert.equal(mapEventToHookPhase("turn.failed"), "on_error");
  assert.equal(mapEventToHookPhase("turn.aborted"), "on_abort");
  assert.equal(mapEventToHookPhase("approval.requested"), null);
  assert.equal(mapEventToHookPhase("template.instantiated"), null);
});

test("mergeUnifiedAuditLogs merges auth, browser, and custom entries with filtering", () => {
  const merged = mergeUnifiedAuditLogs({
    customEntries: [
      {
        id: "aud_1",
        timestamp: "2026-12-22T03:03:00.000Z",
        category: "webhook",
        action: "webhook.sent",
        outcome: "ok",
        roomId: "r1",
        roomName: "开发室",
        title: "Webhook · Feishu",
        detail: "HTTP 200",
      },
    ],
    authEntries: [
      {
        id: "a1",
        timestamp: "2026-12-22T03:02:00.000Z",
        source: "tool_guard",
        capability: "shell",
        toolName: "run_command",
        decision: "deny",
        allowed: false,
        roomId: "r1",
        title: "阻断命令",
        reason: "policy",
      } as any,
    ],
    browserEntries: [
      {
        id: "b1",
        ts: "2026-12-22T03:01:00.000Z",
        action: "navigate",
        url: "https://example.com",
        tier: "read",
        ok: true,
        blocked: false,
        summary: "open page",
      } as any,
    ],
    roomNameMap: new Map([["r1", "开发室"]]),
  });

  assert.equal(merged.total, 3);
  assert.equal(merged.entries[0]?.category, "webhook");
  assert.equal(merged.entries[1]?.category, "auth");
  assert.equal(merged.entries[1]?.outcome, "deny");
  assert.equal(merged.entries[2]?.category, "browser");
  assert.equal(merged.countsByCategory.auth, 1);
  assert.equal(merged.countsByOutcome.deny, 1);

  const filtered = mergeUnifiedAuditLogs({
    customEntries: merged.entries.filter((e) => e.category === "webhook"),
    authEntries: [],
    browserEntries: [],
    roomNameMap: new Map(),
    query: { q: "feishu", outcome: "ok" },
  });
  assert.equal(filtered.entries.length, 1);
});

test("audit/webhooks routes enforce secret masking and local desktop guard on hooks/clear", async () => {
  await withTempDir(async (dir) => {
    const auditStore = new AuditTrailStore(dir);
    const webhookManager = new WebhookAndHookManager(dir, auditStore, (id) =>
      id === "r1" ? "测试房" : undefined,
    );

    const makeApp = (isLocal: boolean) => {
      const app = new Hono();
      registerAuditWebhooksRoutes(app, {
        auditStore,
        webhookManager,
        kernel: { listRooms: () => [{ id: "r1", name: "测试房" }] } as any,
        engine: { authManager: { getAuditLog: () => [] } } as any,
        builtinBrowserHub: { getAuditLog: () => [] } as any,
        isLocalDesktopRequest: () => isLocal,
      });
      return app;
    };

    const remoteApp = makeApp(false);
    const localApp = makeApp(true);

    // Remote cannot create hook or clear audit logs or allow loopback webhook
    const deniedHook = await remoteApp.request("/api/hooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "h1", phase: "post_turn", command: "node" }),
    });
    assert.equal(deniedHook.status, 403);

    const deniedClear = await remoteApp.request("/api/audit-logs/clear", { method: "POST" });
    assert.equal(deniedClear.status, 403);

    const deniedLoopback = await remoteApp.request("/api/webhooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "local",
        url: "http://127.0.0.1:9999/hook",
        events: ["turn.completed"],
        allowLoopback: true,
      }),
    });
    assert.equal(deniedLoopback.status, 403);

    // Local can create webhook and secret is masked via hasSecret
    const createWh = await localApp.request("/api/webhooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bot",
        url: "https://example.com/hook",
        secret: "super-secret",
        events: ["turn.completed"],
      }),
    });
    assert.equal(createWh.status, 201);
    const whData = (await createWh.json()) as any;
    assert.equal(whData.webhook.hasSecret, true);
    assert.equal("secret" in whData.webhook, false);

    // Local can create hook (disabled by default) and run audit clear
    const createHook = await localApp.request("/api/hooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Echo",
        phase: "post_turn",
        command: process.execPath,
        args: ["-e", "console.log('hook-ok')"],
        enabled: false,
      }),
    });
    assert.equal(createHook.status, 201);
    const hookData = (await createHook.json()) as any;
    const testHookRes = await localApp.request(`/api/hooks/${hookData.hook.id}/test`, {
      method: "POST",
    });
    assert.equal(testHookRes.status, 200);
    const testResult = (await testHookRes.json()) as any;
    assert.equal(testResult.ok, true);
    assert.ok(testResult.output.includes("hook-ok"));

    const auditRes = await localApp.request("/api/audit-logs?category=hook");
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as any;
    assert.equal(auditJson.entries.length, 2);
    const hookActions = auditJson.entries.map((e: any) => e.action).sort();
    assert.deepEqual(hookActions, ["hook.created", "hook.test"]);

    const clearRes = await localApp.request("/api/audit-logs/clear", { method: "POST" });
    assert.equal(clearRes.status, 200);
    assert.equal(auditStore.list(10).length, 0);
  });
});
