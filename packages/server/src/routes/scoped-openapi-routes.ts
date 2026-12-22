import type { Context, Hono } from "hono";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import type { ChatSopEngine, TrafficLightSnapshot } from "@chat-sop/harness-pi";
import type { ActiveTurnHub } from "../active-turns.js";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import type { TemplateStore } from "../template-store.js";
import type { LocalPluginManager } from "../local-plugin-manager.js";
import {
  mergeUnifiedAuditLogs,
  type AuditTrailStore,
  type WebhookAndHookManager,
} from "../audit-webhooks.js";
import { buildScopedOpenApiSpec } from "../openapi-spec.js";
import {
  SCOPED_API_SCOPES,
  canAccessRoom,
  extractScopedApiToken,
  hasApiScope,
  type ScopedApiKeyManager,
  type ScopedApiKeyRecord,
  type ScopedApiScope,
} from "../scoped-api-keys.js";

export interface ScopedOpenApiRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  templateStore: TemplateStore;
  localPluginManager: LocalPluginManager;
  scopedApiKeyManager: ScopedApiKeyManager;
  builtinBrowserHub: BuiltinBrowserHub;
  auditStore: AuditTrailStore;
  webhookManager?: WebhookAndHookManager;
  getTrafficLight: () => TrafficLightSnapshot;
  isLocalDesktopRequest: (c: Context) => boolean;
  getClientIp?: (c: Context) => string | undefined;
  emitRoomUpdated: (room: VirtualRoom) => void;
  startedAtMs?: number;
  serverVersion?: string;
}

/**
 * Management routes (/api/openapi/*) + Scoped External OpenAPI v1 routes (/api/v1/*).
 *
 * Management routes (API keys lifecycle):
 * - GET    /api/openapi/keys
 * - POST   /api/openapi/keys
 * - PATCH  /api/openapi/keys/:id
 * - POST   /api/openapi/keys/:id/rotate
 * - DELETE /api/openapi/keys/:id
 * - GET    /api/openapi/spec
 *
 * External Scoped OpenAPI v1 routes:
 * - GET    /api/v1/openapi.json
 * - GET    /api/v1/meta
 * - GET    /api/v1/rooms
 * - GET    /api/v1/rooms/:id
 * - GET    /api/v1/rooms/:id/messages
 * - POST   /api/v1/rooms/:id/messages
 * - GET    /api/v1/schedules
 * - POST   /api/v1/schedules
 * - PATCH  /api/v1/schedules/:id
 * - DELETE /api/v1/schedules/:id
 * - GET    /api/v1/templates
 * - POST   /api/v1/templates/:id/instantiate
 * - GET    /api/v1/mission-control/snapshot
 * - GET    /api/v1/audit-logs
 * - GET    /api/v1/plugins
 */
export function registerScopedOpenApiRoutes(app: Hono, deps: ScopedOpenApiRouteDeps): void {
  const {
    kernel,
    engine,
    activeTurnHub,
    templateStore,
    localPluginManager,
    scopedApiKeyManager,
    builtinBrowserHub,
    auditStore,
    webhookManager,
    getTrafficLight,
    isLocalDesktopRequest,
    getClientIp,
    emitRoomUpdated,
  } = deps;
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const serverVersion = deps.serverVersion || "1.1.0";

  const resolveBaseUrl = (c: Context): string => {
    try {
      const url = new URL(c.req.url);
      const fwdProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
      const host = c.req.header("x-forwarded-host")?.split(",")[0]?.trim() || c.req.header("host") || url.host;
      const proto = fwdProto === "https" || fwdProto === "http" ? fwdProto : url.protocol.replace(":", "");
      return `${proto}://${host}`;
    } catch {
      return "http://127.0.0.1:4310";
    }
  };

  const authScoped = (
    c: Context,
    requiredScope?: ScopedApiScope,
  ): { ok: true; key: ScopedApiKeyRecord } | { ok: false; response: Response } => {
    const rawToken = extractScopedApiToken({
      authorization: c.req.header("authorization"),
      xApiKey: c.req.header("x-tedcub-api-key") || c.req.header("x-api-key"),
    });
    const clientIp = getClientIp?.(c);
    const verified = scopedApiKeyManager.verify(rawToken, { clientIp });
    if (!verified.ok) {
      auditStore.record({
        category: "openapi",
        action: "openapi.auth_denied",
        outcome: "deny",
        title: `OpenAPI 鉴权拒绝：${c.req.method} ${c.req.path}`,
        detail: verified.error,
        meta: { status: verified.status, ip: clientIp || null },
      });
      return {
        ok: false,
        response: c.json({ ok: false, error: verified.error }, verified.status),
      };
    }
    const key = verified.key;
    if (requiredScope && !hasApiScope(key, requiredScope)) {
      auditStore.record({
        category: "openapi",
        action: "openapi.scope_denied",
        outcome: "deny",
        title: `OpenAPI 权限不足：${key.name} (${key.prefix})`,
        detail: `${c.req.method} ${c.req.path} 需要 ${requiredScope}`,
        meta: { keyId: key.id, requiredScope },
      });
      return {
        ok: false,
        response: c.json(
          {
            ok: false,
            error: `Insufficient scope: requires "${requiredScope}"`,
            requiredScope,
          },
          403,
        ),
      };
    }
    return { ok: true, key };
  };

  const denyRoomScope = (c: Context, key: ScopedApiKeyRecord, roomId: string): Response => {
    auditStore.record({
      category: "openapi",
      action: "openapi.room_denied",
      outcome: "deny",
      roomId,
      title: `OpenAPI 会话越权拦截：${key.name} (${key.prefix})`,
      detail: `${c.req.method} ${c.req.path} 不在允许的 roomIds 范围内`,
      meta: { keyId: key.id },
    });
    return c.json(
      { ok: false, error: "API key is not authorized to access this room" },
      403,
    );
  };

  // ==================== Management Routes (/api/openapi/*) ====================

  app.get("/api/openapi/spec", (c) => {
    return c.json(
      buildScopedOpenApiSpec({ baseUrl: resolveBaseUrl(c), version: serverVersion }),
    );
  });

  app.get("/api/openapi/keys", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      scopes: [...SCOPED_API_SCOPES],
      keys: scopedApiKeyManager.listPublic(),
    });
  });

  app.post("/api/openapi/keys", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端创建 Scoped API Key" }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const created = scopedApiKeyManager.create({
        name: String(body.name || ""),
        description: typeof body.description === "string" ? body.description : undefined,
        scopes: Array.isArray(body.scopes) ? (body.scopes as ScopedApiScope[]) : [],
        roomIds: Array.isArray(body.roomIds) ? body.roomIds.map(String) : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : true,
        rateLimitPerMin:
          typeof body.rateLimitPerMin === "number" && Number.isFinite(body.rateLimitPerMin)
            ? body.rateLimitPerMin
            : undefined,
        expiresAt:
          typeof body.expiresAt === "string" || body.expiresAt === null
            ? body.expiresAt
            : undefined,
      });
      auditStore.record({
        category: "openapi",
        action: "openapi.key_created",
        outcome: "ok",
        title: `创建 OpenAPI Key：${created.key.name}`,
        detail: `prefix=${created.key.prefix} · scopes=${created.key.scopes.join(",")}`,
        meta: { keyId: created.key.id, prefix: created.key.prefix },
      });
      return c.json(created, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.patch("/api/openapi/keys/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端修改 Scoped API Key" }, 403);
    }
    const id = c.req.param("id");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const key = scopedApiKeyManager.update(id, {
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        scopes: Array.isArray(body.scopes) ? (body.scopes as ScopedApiScope[]) : undefined,
        roomIds:
          body.roomIds === null
            ? null
            : Array.isArray(body.roomIds)
              ? body.roomIds.map(String)
              : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        rateLimitPerMin:
          typeof body.rateLimitPerMin === "number" && Number.isFinite(body.rateLimitPerMin)
            ? body.rateLimitPerMin
            : undefined,
        expiresAt:
          typeof body.expiresAt === "string" || body.expiresAt === null
            ? body.expiresAt
            : undefined,
      });
      auditStore.record({
        category: "openapi",
        action: "openapi.key_updated",
        outcome: "info",
        title: `更新 OpenAPI Key：${key.name}`,
        detail: `prefix=${key.prefix} · enabled=${key.enabled} · scopes=${key.scopes.join(",")}`,
        meta: { keyId: key.id, enabled: key.enabled },
      });
      return c.json({ key });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.post("/api/openapi/keys/:id/rotate", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端轮换 Scoped API Key" }, 403);
    }
    try {
      const rotated = scopedApiKeyManager.rotate(c.req.param("id"));
      auditStore.record({
        category: "openapi",
        action: "openapi.key_rotated",
        outcome: "ok",
        title: `轮换 OpenAPI Key：${rotated.key.name}`,
        detail: `newPrefix=${rotated.key.prefix}`,
        meta: { keyId: rotated.key.id, prefix: rotated.key.prefix },
      });
      return c.json(rotated);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.delete("/api/openapi/keys/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端删除 Scoped API Key" }, 403);
    }
    const id = c.req.param("id");
    const existing = scopedApiKeyManager.getById(id);
    const removed = scopedApiKeyManager.delete(id);
    if (!removed) return c.json({ error: "API Key 不存在" }, 404);
    auditStore.record({
      category: "openapi",
      action: "openapi.key_deleted",
      outcome: "info",
      title: `删除 OpenAPI Key：${existing?.name || id}`,
      detail: existing ? `prefix=${existing.prefix}` : undefined,
      meta: { keyId: id },
    });
    return c.json({ ok: true, id });
  });

  // ==================== External Scoped OpenAPI v1 (/api/v1/*) ====================

  app.get("/api/v1/openapi.json", (c) => {
    return c.json(
      buildScopedOpenApiSpec({ baseUrl: resolveBaseUrl(c), version: serverVersion }),
    );
  });

  app.get("/api/v1/meta", (c) => {
    const auth = authScoped(c);
    if (!auth.ok) return auth.response;
    const key = auth.key;
    return c.json({
      ok: true,
      server: {
        name: "Tedcub",
        version: serverVersion,
        uptimeMs: Math.max(0, Date.now() - startedAtMs),
      },
      key: {
        id: key.id,
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        roomIds: key.roomIds ?? null,
        rateLimitPerMin: key.rateLimitPerMin,
        expiresAt: key.expiresAt,
      },
    });
  });

  app.get("/api/v1/rooms", (c) => {
    const auth = authScoped(c, "rooms:read");
    if (!auth.ok) return auth.response;
    const rooms = kernel
      .listRooms()
      .filter((r) => canAccessRoom(auth.key, r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        icon: r.icon || "",
        description: r.description || "",
        activeSegmentId: r.activeSegmentId,
        goal: r.runState?.goal || "",
        updatedAt: r.updatedAt,
      }));
    return c.json({ ok: true, rooms, total: rooms.length });
  });

  app.get("/api/v1/rooms/:id", (c) => {
    const auth = authScoped(c, "rooms:read");
    if (!auth.ok) return auth.response;
    const roomId = c.req.param("id");
    if (!canAccessRoom(auth.key, roomId)) return denyRoomScope(c, auth.key, roomId);
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ ok: false, error: "Room not found" }, 404);
    return c.json({
      ok: true,
      room: {
        id: room.id,
        name: room.name,
        kind: room.kind,
        icon: room.icon || "",
        description: room.description || "",
        activeSegmentId: room.activeSegmentId,
        personas: room.personas.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role || "",
        })),
        goal: room.runState?.goal || "",
        updatedAt: room.updatedAt,
      },
    });
  });

  app.get("/api/v1/rooms/:id/messages", (c) => {
    const auth = authScoped(c, "messages:read");
    if (!auth.ok) return auth.response;
    const roomId = c.req.param("id");
    if (!canAccessRoom(auth.key, roomId)) return denyRoomScope(c, auth.key, roomId);
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ ok: false, error: "Room not found" }, 404);
    const limitRaw = Number(c.req.query("limit") || 50);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.round(limitRaw))) : 50;
    const win = kernel.getRoomMessagesWindow(roomId, { limit });
    return c.json({ ok: true, roomId, ...win });
  });

  app.post("/api/v1/rooms/:id/messages", async (c) => {
    const auth = authScoped(c, "messages:write");
    if (!auth.ok) return auth.response;
    const roomId = c.req.param("id");
    if (!canAccessRoom(auth.key, roomId)) return denyRoomScope(c, auth.key, roomId);
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ ok: false, error: "Room not found" }, 404);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content) {
      return c.json({ ok: false, error: "content is required" }, 400);
    }
    const roleRaw = typeof body.role === "string" ? body.role : "user";
    const role: "user" | "assistant" | "system" =
      roleRaw === "assistant" || roleRaw === "system" ? roleRaw : "user";
    try {
      const result = kernel.recordRoomMessage(roomId, {
        role,
        content,
        personaId: typeof body.personaId === "string" ? body.personaId : undefined,
        meta: {
          ...(body.meta && typeof body.meta === "object" && !Array.isArray(body.meta)
            ? (body.meta as Record<string, unknown>)
            : {}),
          source: "scoped_openapi",
          apiKeyPrefix: auth.key.prefix,
        },
      });
      emitRoomUpdated(result.room);
      auditStore.record({
        category: "openapi",
        action: "openapi.message_recorded",
        outcome: "ok",
        roomId,
        roomName: result.room.name,
        title: `OpenAPI 写入消息：${auth.key.name} (${auth.key.prefix})`,
        detail: `role=${role} · len=${content.length}`,
        meta: { keyId: auth.key.id, messageId: result.message.id },
      });
      return c.json({ ok: true, message: result.message }, 201);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.get("/api/v1/schedules", (c) => {
    const auth = authScoped(c, "schedules:read");
    if (!auth.ok) return auth.response;
    const roomIdFilter = c.req.query("roomId") || undefined;
    if (roomIdFilter && !canAccessRoom(auth.key, roomIdFilter)) {
      return denyRoomScope(c, auth.key, roomIdFilter);
    }
    const statusParam = c.req.query("status") || undefined;
    const status =
      statusParam && ["active", "paused", "completed", "error"].includes(statusParam)
        ? (statusParam as "active" | "paused" | "completed" | "error")
        : undefined;
    const tasks = kernel
      .listScheduledTasks({ roomId: roomIdFilter, status })
      .filter((t) => canAccessRoom(auth.key, t.roomId));
    return c.json({ ok: true, tasks, total: tasks.length });
  });

  app.post("/api/v1/schedules", async (c) => {
    const auth = authScoped(c, "schedules:write");
    if (!auth.ok) return auth.response;
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const roomId = String(body.roomId || "").trim();
    if (!roomId) {
      return c.json({ ok: false, error: "roomId is required" }, 400);
    }
    if (!canAccessRoom(auth.key, roomId)) return denyRoomScope(c, auth.key, roomId);
    const kindRaw = String(body.kind || "once").trim();
    const kind = (["once", "interval", "cron"].includes(kindRaw) ? kindRaw : "once") as
      | "once"
      | "interval"
      | "cron";
    try {
      const task = kernel.createScheduledTask({
        title: typeof body.title === "string" ? body.title : undefined,
        mode: body.mode === "execute" ? "execute" : "notify",
        roomId,
        prompt: String(body.prompt || ""),
        kind,
        runAt: typeof body.runAt === "string" ? body.runAt : undefined,
        delaySeconds:
          typeof body.delaySeconds === "number" && Number.isFinite(body.delaySeconds)
            ? body.delaySeconds
            : undefined,
        intervalSeconds:
          typeof body.intervalSeconds === "number" && Number.isFinite(body.intervalSeconds)
            ? body.intervalSeconds
            : undefined,
        cronExpr: typeof body.cronExpr === "string" ? body.cronExpr : undefined,
        maxRuns:
          typeof body.maxRuns === "number" && Number.isFinite(body.maxRuns)
            ? body.maxRuns
            : body.maxRuns === null
              ? null
              : undefined,
        createdBy: "ai",
      });
      auditStore.record({
        category: "openapi",
        action: "openapi.schedule_created",
        outcome: "ok",
        roomId: task.roomId,
        title: `OpenAPI 创建定时任务：${task.title || task.id}`,
        detail: `key=${auth.key.name} (${auth.key.prefix}) · mode=${task.mode} · kind=${task.kind}`,
        meta: { keyId: auth.key.id, taskId: task.id },
      });
      return c.json({ ok: true, task }, 201);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.patch("/api/v1/schedules/:id", async (c) => {
    const auth = authScoped(c, "schedules:write");
    if (!auth.ok) return auth.response;
    const id = c.req.param("id");
    const existing = kernel.getScheduledTask(id);
    if (!existing) return c.json({ ok: false, error: "Task not found" }, 404);
    if (!canAccessRoom(auth.key, existing.roomId)) {
      return denyRoomScope(c, auth.key, existing.roomId);
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    if (typeof body.roomId === "string" && body.roomId.trim() && !canAccessRoom(auth.key, body.roomId.trim())) {
      return denyRoomScope(c, auth.key, body.roomId.trim());
    }
    try {
      const task = kernel.updateScheduledTask(id, {
        title: typeof body.title === "string" ? body.title : undefined,
        mode:
          body.mode === "notify" || body.mode === "execute"
            ? (body.mode as "notify" | "execute")
            : undefined,
        roomId: typeof body.roomId === "string" ? body.roomId : undefined,
        prompt: typeof body.prompt === "string" ? body.prompt : undefined,
        kind:
          typeof body.kind === "string" && ["once", "interval", "cron"].includes(body.kind)
            ? (body.kind as "once" | "interval" | "cron")
            : undefined,
        runAt: typeof body.runAt === "string" ? body.runAt : undefined,
        delaySeconds:
          typeof body.delaySeconds === "number" && Number.isFinite(body.delaySeconds)
            ? body.delaySeconds
            : undefined,
        intervalSeconds:
          typeof body.intervalSeconds === "number" && Number.isFinite(body.intervalSeconds)
            ? body.intervalSeconds
            : undefined,
        cronExpr: typeof body.cronExpr === "string" ? body.cronExpr : undefined,
        status:
          typeof body.status === "string" &&
          ["active", "paused", "completed", "error"].includes(body.status)
            ? (body.status as "active" | "paused" | "completed" | "error")
            : undefined,
        maxRuns:
          typeof body.maxRuns === "number" && Number.isFinite(body.maxRuns)
            ? body.maxRuns
            : body.maxRuns === null
              ? null
              : undefined,
      });
      auditStore.record({
        category: "openapi",
        action: "openapi.schedule_updated",
        outcome: "info",
        roomId: task.roomId,
        title: `OpenAPI 更新定时任务：${task.title || task.id}`,
        detail: `key=${auth.key.name} (${auth.key.prefix}) · status=${task.status}`,
        meta: { keyId: auth.key.id, taskId: task.id },
      });
      return c.json({ ok: true, task });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.delete("/api/v1/schedules/:id", (c) => {
    const auth = authScoped(c, "schedules:write");
    if (!auth.ok) return auth.response;
    const id = c.req.param("id");
    const existing = kernel.getScheduledTask(id);
    if (!existing) return c.json({ ok: false, error: "Task not found" }, 404);
    if (!canAccessRoom(auth.key, existing.roomId)) {
      return denyRoomScope(c, auth.key, existing.roomId);
    }
    kernel.deleteScheduledTask(id);
    auditStore.record({
      category: "openapi",
      action: "openapi.schedule_deleted",
      outcome: "info",
      roomId: existing.roomId,
      title: `OpenAPI 删除定时任务：${existing.title || id}`,
      detail: `key=${auth.key.name} (${auth.key.prefix})`,
      meta: { keyId: auth.key.id, taskId: id },
    });
    return c.json({ ok: true, id });
  });

  app.get("/api/v1/templates", (c) => {
    const auth = authScoped(c, "templates:read");
    if (!auth.ok) return auth.response;
    const category = c.req.query("category") || undefined;
    const q = c.req.query("q") || undefined;
    const templates = templateStore.list({ category, q });
    return c.json({ ok: true, templates, total: templates.length });
  });

  app.post("/api/v1/templates/:id/instantiate", async (c) => {
    const auth = authScoped(c, "templates:write");
    if (!auth.ok) return auth.response;
    const id = c.req.param("id");
    const tpl = templateStore.getById(id);
    if (!tpl) return c.json({ ok: false, error: "Template not found" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const customName =
      typeof body.name === "string" && body.name.trim() ? body.name.trim() : tpl.name;
    const customGoal =
      typeof body.goal === "string" && body.goal.trim() ? body.goal.trim() : tpl.sopGoal;
    const personas = templateStore.buildRoomPersonas(tpl);
    const room = kernel.createRoom({
      name: customName,
      kind: tpl.kind === "group" || personas.length > 1 ? "group" : "direct",
      description: tpl.description || tpl.name,
      icon: tpl.icon,
      goal: customGoal,
      activeSopName: tpl.sopName || "general-semantic-flow.sop",
      personas,
      authState: {
        preset: engine.authManager.getPolicy().preset,
        autoBindFocusDir: true,
        updatedAt: new Date().toISOString(),
      },
    });
    emitRoomUpdated(room);
    auditStore.record({
      category: "openapi",
      action: "openapi.template_instantiated",
      outcome: "ok",
      roomId: room.id,
      roomName: room.name,
      title: `OpenAPI 实例化模板：${tpl.name}`,
      detail: `key=${auth.key.name} (${auth.key.prefix}) -> room=${room.id}`,
      meta: { keyId: auth.key.id, templateId: tpl.id },
    });
    webhookManager?.dispatchEvent({
      event: "template.instantiated",
      roomId: room.id,
      roomName: room.name,
      status: "ok",
      textPreview: `Instantiated template ${tpl.name} via Scoped OpenAPI (${auth.key.prefix})`,
      meta: { templateId: tpl.id, apiKeyPrefix: auth.key.prefix },
    });
    return c.json({ ok: true, room, kickoffPrompt: tpl.kickoffPrompt || "" }, 201);
  });

  app.get("/api/v1/mission-control/snapshot", (c) => {
    const auth = authScoped(c, "mission:read");
    if (!auth.ok) return auth.response;
    c.header("Cache-Control", "no-store");
    const nowMs = Date.now();
    const rooms = kernel.listRooms().filter((r) => canAccessRoom(auth.key, r.id));
    const activeRuns = activeTurnHub
      .listActiveRunDetails()
      .filter((r) => canAccessRoom(auth.key, r.roomId));
    const pendingApprovals = engine.authManager
      .listPending()
      .filter((p) => !p.roomId || canAccessRoom(auth.key, p.roomId));
    const allTasks = kernel
      .listScheduledTasks()
      .filter((t) => canAccessRoom(auth.key, t.roomId));
    const llm = engine.getLlmPublicConfig();
    return c.json({
      ok: true,
      timestamp: new Date(nowMs).toISOString(),
      uptimeMs: Math.max(0, nowMs - startedAtMs),
      activeMode: llm.mode,
      activeModel: llm.model,
      trafficLight: getTrafficLight(),
      summary: {
        runningCount: activeRuns.length,
        waitingApprovalCount: activeRuns.filter((r) => r.status === "waiting_approval").length,
        pendingApprovalCount: pendingApprovals.length,
        scheduleActiveCount: allTasks.filter((t) => t.status === "active").length,
        scheduleErrorCount: allTasks.filter((t) => t.status === "error").length,
        totalRooms: rooms.length,
      },
    });
  });

  app.get("/api/v1/audit-logs", (c) => {
    const auth = authScoped(c, "audit:read");
    if (!auth.ok) return auth.response;
    c.header("Cache-Control", "no-store");
    const limitRaw = Number(c.req.query("limit") || 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(500, Math.round(limitRaw))) : 100;
    const roomId = c.req.query("roomId") || undefined;
    if (roomId && !canAccessRoom(auth.key, roomId)) {
      return denyRoomScope(c, auth.key, roomId);
    }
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
    const filteredEntries = result.entries.filter(
      (e) => !e.roomId || canAccessRoom(auth.key, e.roomId),
    );
    return c.json({
      ok: true,
      ...result,
      entries: filteredEntries,
      total: filteredEntries.length,
    });
  });

  app.get("/api/v1/plugins", (c) => {
    const auth = authScoped(c, "plugins:read");
    if (!auth.ok) return auth.response;
    const plugins = localPluginManager.list();
    const contributions = localPluginManager.getActiveContributions();
    return c.json({
      ok: true,
      manifestVersion: 1,
      plugins,
      summary: {
        total: plugins.length,
        enabled: plugins.filter((p) => p.enabled).length,
        activeMcpServers: contributions.mcpServers.length,
        activeSkills: contributions.skills.length,
        activeHooks: contributions.hooks.length,
        activeTemplates: contributions.templates.length,
      },
    });
  });
}
