import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import {
  ALL_LIFECYCLE_EVENTS,
  mergeUnifiedAuditLogs,
  type AuditTrailStore,
  type HookPhase,
  type LifecycleEventName,
  type WebhookAndHookManager,
} from "../audit-webhooks.js";

export interface AuditWebhooksRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  builtinBrowserHub: BuiltinBrowserHub;
  auditStore: AuditTrailStore;
  webhookManager: WebhookAndHookManager;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Outbound Webhooks, lightweight lifecycle Hooks & Unified Audit Log routes:
 * - GET    /api/audit-logs
 * - POST   /api/audit-logs/clear
 * - GET    /api/webhooks
 * - POST   /api/webhooks
 * - PUT    /api/webhooks/:id
 * - DELETE /api/webhooks/:id
 * - POST   /api/webhooks/:id/test
 * - GET    /api/hooks
 * - POST   /api/hooks
 * - PUT    /api/hooks/:id
 * - DELETE /api/hooks/:id
 * - POST   /api/hooks/:id/test
 */
export function registerAuditWebhooksRoutes(app: Hono, deps: AuditWebhooksRouteDeps): void {
  const { kernel, engine, builtinBrowserHub, auditStore, webhookManager, isLocalDesktopRequest } =
    deps;

  app.get("/api/audit-logs", (c) => {
    c.header("Cache-Control", "no-store");
    const limitRaw = Number(c.req.query("limit") || 120);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.round(limitRaw))) : 120;
    const roomId = c.req.query("roomId") || undefined;
    const category = c.req.query("category") || undefined;
    const outcome = c.req.query("outcome") || undefined;
    const q = c.req.query("q") || undefined;

    const rooms = kernel.listRooms();
    const roomNameMap = new Map(rooms.map((r) => [r.id, r.name || r.id]));

    const result = mergeUnifiedAuditLogs({
      customEntries: auditStore.list(Math.max(limit, 300)),
      authEntries: engine.authManager.getAuditLog(Math.max(limit, 200), roomId),
      browserEntries: builtinBrowserHub.getAuditLog(Math.max(limit, 200)),
      roomNameMap,
      query: { category, outcome, roomId, q, limit },
    });

    return c.json(result);
  });

  app.post("/api/audit-logs/clear", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端清空审计日志" }, 403);
    }
    auditStore.clear();
    return c.json({ ok: true });
  });

  // --- Outbound Webhooks ---
  app.get("/api/webhooks", (c) => {
    return c.json({
      webhooks: webhookManager.listWebhooks(),
      availableEvents: ALL_LIFECYCLE_EVENTS,
    });
  });

  app.post("/api/webhooks", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    if (body.allowLoopback && !isLocalDesktopRequest(c)) {
      return c.json({ error: "仅本机桌面端允许配置回环地址 Webhook" }, 403);
    }
    try {
      const webhook = webhookManager.createWebhook({
        name: String(body.name || ""),
        url: String(body.url || ""),
        enabled: body.enabled !== false,
        secret: typeof body.secret === "string" ? body.secret : undefined,
        events: Array.isArray(body.events) ? (body.events as LifecycleEventName[]) : undefined,
        roomIds: Array.isArray(body.roomIds) ? body.roomIds.map(String) : undefined,
        allowLoopback: Boolean(body.allowLoopback),
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
      });
      return c.json({ webhook }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.put("/api/webhooks/:id", async (c) => {
    const id = c.req.param("id");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    if (body.allowLoopback && !isLocalDesktopRequest(c)) {
      return c.json({ error: "仅本机桌面端允许配置回环地址 Webhook" }, 403);
    }
    try {
      const webhook = webhookManager.updateWebhook(id, {
        name: typeof body.name === "string" ? body.name : undefined,
        url: typeof body.url === "string" ? body.url : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        secret: typeof body.secret === "string" ? body.secret : undefined,
        events: Array.isArray(body.events) ? (body.events as LifecycleEventName[]) : undefined,
        roomIds: Array.isArray(body.roomIds) ? body.roomIds.map(String) : undefined,
        allowLoopback: typeof body.allowLoopback === "boolean" ? body.allowLoopback : undefined,
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
      });
      return c.json({ webhook });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/webhooks/:id", (c) => {
    const deleted = webhookManager.deleteWebhook(c.req.param("id"));
    if (!deleted) return c.json({ error: "Webhook 不存在" }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/webhooks/:id/test", async (c) => {
    try {
      const result = await webhookManager.testWebhook(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.get("/api/webhooks/dead-letters", (c) => {
    return c.json({ deadLetters: webhookManager.listDeadLetters() });
  });

  app.post("/api/webhooks/dead-letters/:id/replay", async (c) => {
    try {
      const result = await webhookManager.replayDeadLetter(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/webhooks/dead-letters", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端清空死信队列" }, 403);
    }
    webhookManager.clearDeadLetters();
    return c.json({ ok: true });
  });

  // --- Lifecycle Hooks (Local execFile command hooks, desktop-only writes) ---
  app.get("/api/hooks", (c) => {
    return c.json({
      hooks: webhookManager.listHooks(),
      phases: ["pre_turn", "post_turn", "pre_tool", "post_tool", "on_error", "on_abort"],
    });
  });

  app.post("/api/hooks", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "出于安全考虑，仅本机桌面端可创建本地命令 Hook" }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const hook = webhookManager.createHook({
        name: String(body.name || ""),
        phase: String(body.phase || "post_turn") as HookPhase,
        command: String(body.command || ""),
        args: Array.isArray(body.args) ? body.args.map(String) : undefined,
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        roomIds: Array.isArray(body.roomIds) ? body.roomIds.map(String) : undefined,
        enabled: body.enabled === true,
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
      });
      return c.json({ hook }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.put("/api/hooks/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "出于安全考虑，仅本机桌面端可修改本地命令 Hook" }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const hook = webhookManager.updateHook(c.req.param("id"), {
        name: typeof body.name === "string" ? body.name : undefined,
        phase: typeof body.phase === "string" ? (body.phase as HookPhase) : undefined,
        command: typeof body.command === "string" ? body.command : undefined,
        args: Array.isArray(body.args) ? body.args.map(String) : undefined,
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        roomIds: Array.isArray(body.roomIds) ? body.roomIds.map(String) : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
      });
      return c.json({ hook });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/hooks/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "出于安全考虑，仅本机桌面端可删除本地命令 Hook" }, 403);
    }
    const deleted = webhookManager.deleteHook(c.req.param("id"));
    if (!deleted) return c.json({ error: "Hook 不存在" }, 404);
    return c.json({ ok: true });
  });

  app.post("/api/hooks/:id/test", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "出于安全考虑，仅本机桌面端可测试本地命令 Hook" }, 403);
    }
    try {
      const result = await webhookManager.testHook(c.req.param("id"));
      return c.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });
}
