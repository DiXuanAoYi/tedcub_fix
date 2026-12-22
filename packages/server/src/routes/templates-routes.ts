import type { Hono } from "hono";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { AuditTrailStore, WebhookAndHookManager } from "../audit-webhooks.js";
import type { TemplateStore, WorkflowTemplateCategory } from "../template-store.js";
import {
  buildConflictPayload,
  checkConcurrencyPrecondition,
  computeEntityEtag,
  setConcurrencyHeaders,
} from "../concurrency.js";

export interface TemplatesRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  templateStore: TemplateStore;
  auditStore?: AuditTrailStore;
  webhookManager?: WebhookAndHookManager;
  emitRoomUpdated: (room: VirtualRoom) => void;
}

/**
 * SOP playbook & squad/workflow templates routes:
 * - GET    /api/templates
 * - POST   /api/templates
 * - PUT    /api/templates/:id
 * - DELETE /api/templates/:id
 * - POST   /api/templates/from-room/:roomId
 * - POST   /api/templates/:id/instantiate
 */
export function registerTemplatesRoutes(app: Hono, deps: TemplatesRouteDeps): void {
  const { kernel, engine, templateStore, auditStore, webhookManager, emitRoomUpdated } = deps;

  app.get("/api/templates", (c) => {
    const category = c.req.query("category") || undefined;
    const q = c.req.query("q") || undefined;
    const templates = templateStore.list({ category, q });
    return c.json({ templates });
  });

  app.get("/api/templates/:id", (c) => {
    const tpl = templateStore.getById(c.req.param("id"));
    if (!tpl) return c.json({ error: "模板不存在" }, 404);
    const etag = computeEntityEtag(tpl.id, tpl.updatedAt, tpl);
    setConcurrencyHeaders(c, etag, tpl.updatedAt);
    return c.json({ template: tpl, etag });
  });

  app.post("/api/templates", async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const template = templateStore.create({
        name: String(body.name || ""),
        nameEn: typeof body.nameEn === "string" ? body.nameEn : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        descriptionEn: typeof body.descriptionEn === "string" ? body.descriptionEn : undefined,
        category: body.category as WorkflowTemplateCategory | undefined,
        kind: body.kind === "group" ? "group" : body.kind === "direct" ? "direct" : undefined,
        icon: typeof body.icon === "string" ? body.icon : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        sopName: typeof body.sopName === "string" ? body.sopName : undefined,
        sopGoal: typeof body.sopGoal === "string" ? body.sopGoal : undefined,
        kickoffPrompt: typeof body.kickoffPrompt === "string" ? body.kickoffPrompt : undefined,
        personas: Array.isArray(body.personas) ? (body.personas as any) : [],
      });
      auditStore?.record({
        category: "template",
        action: "template.created",
        outcome: "info",
        title: `新建剧本模板：${template.name}`,
        detail: `${template.kind === "group" ? "群聊小队" : "专属会话"} · ${template.personas.length} 位成员`,
      });
      return c.json({ template }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.put("/api/templates/:id", async (c) => {
    const id = c.req.param("id");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    const existing = templateStore.getById(id);
    if (existing) {
      const currentEtag = computeEntityEtag(existing.id, existing.updatedAt, existing);
      const check = checkConcurrencyPrecondition({
        ifMatchHeader: c.req.header("if-match"),
        body,
        currentEtag,
        currentUpdatedAt: existing.updatedAt,
      });
      if (!check.ok) {
        setConcurrencyHeaders(c, currentEtag, existing.updatedAt);
        return c.json(
          buildConflictPayload({ entityLabel: "模板", check, extra: { template: existing } }),
          409,
        );
      }
    }
    try {
      const template = templateStore.update(id, {
        name: typeof body.name === "string" ? body.name : undefined,
        nameEn: typeof body.nameEn === "string" ? body.nameEn : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        descriptionEn: typeof body.descriptionEn === "string" ? body.descriptionEn : undefined,
        category: body.category as WorkflowTemplateCategory | undefined,
        kind: body.kind === "group" ? "group" : body.kind === "direct" ? "direct" : undefined,
        icon: typeof body.icon === "string" ? body.icon : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        sopName: typeof body.sopName === "string" ? body.sopName : undefined,
        sopGoal: typeof body.sopGoal === "string" ? body.sopGoal : undefined,
        kickoffPrompt: typeof body.kickoffPrompt === "string" ? body.kickoffPrompt : undefined,
        personas: Array.isArray(body.personas) ? (body.personas as any) : undefined,
      });
      const etag = computeEntityEtag(template.id, template.updatedAt, template);
      setConcurrencyHeaders(c, etag, template.updatedAt);
      return c.json({ template, etag });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/templates/:id", (c) => {
    const id = c.req.param("id");
    try {
      const deleted = templateStore.delete(id);
      if (!deleted) return c.json({ error: "模板不存在" }, 404);
      auditStore?.record({
        category: "template",
        action: "template.deleted",
        outcome: "info",
        title: `删除剧本模板：${id}`,
      });
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/templates/from-room/:roomId", async (c) => {
    const roomId = c.req.param("roomId");
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ error: "会话不存在" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    try {
      const template = templateStore.createFromRoom(room, {
        name: typeof body.name === "string" ? body.name : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        category: body.category as WorkflowTemplateCategory | undefined,
        kickoffPrompt: typeof body.kickoffPrompt === "string" ? body.kickoffPrompt : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      });
      auditStore?.record({
        category: "template",
        action: "template.saved_from_room",
        outcome: "ok",
        roomId: room.id,
        roomName: room.name,
        title: `从会话另存为模板：${template.name}`,
      });
      return c.json({ template }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/templates/:id/instantiate", async (c) => {
    const id = c.req.param("id");
    const tpl = templateStore.getById(id);
    if (!tpl) return c.json({ error: "模板不存在" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const customName = typeof body.name === "string" && body.name.trim() ? body.name.trim() : tpl.name;
    const customGoal = typeof body.goal === "string" && body.goal.trim() ? body.goal.trim() : tpl.sopGoal;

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
    auditStore?.record({
      category: "template",
      action: "template.instantiated",
      outcome: "ok",
      roomId: room.id,
      roomName: room.name,
      title: `实例化剧本模板：${tpl.name}`,
      detail: `已创建${room.kind === "group" ? "群聊小队" : "专属会话"}「${room.name}」`,
      meta: { templateId: tpl.id, builtin: tpl.builtin, memberCount: personas.length },
    });
    webhookManager?.dispatchEvent({
      event: "template.instantiated",
      roomId: room.id,
      roomName: room.name,
      status: "ok",
      textPreview: `Instantiated template ${tpl.name} (${room.kind})`,
      meta: { templateId: tpl.id, builtin: tpl.builtin, memberCount: personas.length },
    });
    return c.json(
      {
        room,
        kickoffPrompt: tpl.kickoffPrompt || "",
        rooms: kernel.listRooms(),
      },
      201,
    );
  });
}
