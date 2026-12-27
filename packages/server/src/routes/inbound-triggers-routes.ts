import type { Context, Hono } from "hono";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { AuditTrailStore } from "../audit-webhooks.js";
import {
  renderInboundPromptTemplate,
  verifyInboundSignature,
  type InboundTriggerStore,
  type InboundTriggerTargetKind,
} from "../inbound-triggers.js";
import {
  buildKickoffPromptFromWorkflow,
  type WorkflowStudioStore,
} from "../workflow-studio-store.js";

export interface InboundTriggerRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  triggerStore: InboundTriggerStore;
  workflowStore: WorkflowStudioStore;
  auditStore?: AuditTrailStore;
  isLocalDesktopRequest: (c: Context) => boolean;
  emitRoomUpdated: (room: VirtualRoom) => void;
}

const MAX_INBOUND_BODY_BYTES = 256 * 1024;
const INBOUND_RATE_WINDOW_MS = 60_000;
const INBOUND_RATE_MAX_PER_WINDOW = 60;
const INBOUND_REPLAY_WINDOW_MS = 5 * 60_000;

/**
 * Inbound Webhook Trigger Gateway:
 * - GET    /api/inbound-triggers
 * - POST   /api/inbound-triggers
 * - PUT    /api/inbound-triggers/:id
 * - DELETE /api/inbound-triggers/:id
 * - POST   /api/hooks/in/:id   (HMAC-SHA256 verified external trigger endpoint)
 */
export function registerInboundTriggerRoutes(app: Hono, deps: InboundTriggerRouteDeps): void {
  const {
    kernel,
    engine,
    triggerStore,
    workflowStore,
    auditStore,
    isLocalDesktopRequest,
    emitRoomUpdated,
  } = deps;

  app.get("/api/inbound-triggers", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端查看入站触发器" }, 403);
    }
    return c.json({ triggers: triggerStore.list() });
  });

  app.post("/api/inbound-triggers", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端创建入站触发器" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Invalid JSON payload" }, 400);
    try {
      const created = triggerStore.create({
        name: String(body.name || ""),
        targetKind: (body.targetKind === "workflow" ? "workflow" : "room") as InboundTriggerTargetKind,
        roomId: typeof body.roomId === "string" ? body.roomId : undefined,
        workflowId: typeof body.workflowId === "string" ? body.workflowId : undefined,
        promptTemplate: typeof body.promptTemplate === "string" ? body.promptTemplate : undefined,
        secret: typeof body.secret === "string" ? body.secret : undefined,
        enabled: body.enabled !== false,
        exposeToNetwork: body.exposeToNetwork === true,
      });
      auditStore?.record({
        category: "webhook",
        action: "inbound_trigger.created",
        outcome: "info",
        title: `新建入站触发器：${created.trigger.name}`,
        detail: `目标类型：${created.trigger.targetKind}`,
      });
      return c.json(created, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.put("/api/inbound-triggers/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端修改入站触发器" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Invalid JSON payload" }, 400);
    try {
      const trigger = triggerStore.update(c.req.param("id"), {
        name: typeof body.name === "string" ? body.name : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        exposeToNetwork:
          typeof body.exposeToNetwork === "boolean" ? body.exposeToNetwork : undefined,
        targetKind:
          body.targetKind === "workflow" || body.targetKind === "room"
            ? (body.targetKind as InboundTriggerTargetKind)
            : undefined,
        roomId: typeof body.roomId === "string" ? body.roomId : undefined,
        workflowId: typeof body.workflowId === "string" ? body.workflowId : undefined,
        promptTemplate: typeof body.promptTemplate === "string" ? body.promptTemplate : undefined,
      });
      return c.json({ trigger });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("不存在") ? 404 : 400);
    }
  });

  app.delete("/api/inbound-triggers/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端删除入站触发器" }, 403);
    }
    const deleted = triggerStore.delete(c.req.param("id"));
    if (!deleted) return c.json({ error: "入站触发器不存在" }, 404);
    return c.json({ ok: true });
  });

  const rateWindows = new Map<string, number[]>();
  const seenReplayKeys = new Map<string, number>();

  // Public HMAC-verified inbound trigger webhook endpoint
  app.post("/api/hooks/in/:id", async (c) => {
    const id = c.req.param("id");
    const rule = triggerStore.getById(id);
    if (!rule) return c.json({ error: "Trigger not found" }, 404);
    if (!rule.enabled) return c.json({ error: "Trigger is disabled" }, 403);
    if (!isLocalDesktopRequest(c) && rule.exposeToNetwork !== true) {
      return c.json({ error: "Trigger is restricted to localhost (enable exposeToNetwork to allow external calls)" }, 403);
    }

    // Per-trigger sliding-window rate limit (60 req/min)
    const nowMs = Date.now();
    const recent = (rateWindows.get(rule.id) || []).filter((ts) => nowMs - ts < INBOUND_RATE_WINDOW_MS);
    if (recent.length >= INBOUND_RATE_MAX_PER_WINDOW) {
      return c.json({ error: "Inbound trigger rate limit exceeded" }, 429);
    }
    recent.push(nowMs);
    rateWindows.set(rule.id, recent);

    const contentLengthHeader = Number(c.req.header("content-length"));
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_INBOUND_BODY_BYTES) {
      return c.json({ error: "Payload exceeds 256KB limit" }, 413);
    }

    const rawBody = await c.req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_INBOUND_BODY_BYTES) {
      return c.json({ error: "Payload exceeds 256KB limit" }, 413);
    }

    const sig =
      c.req.header("x-tedcub-signature-256") ||
      c.req.header("x-hub-signature-256") ||
      undefined;
    if (!verifyInboundSignature(rule.secret, rawBody, sig)) {
      auditStore?.record({
        category: "webhook",
        action: "inbound_trigger.rejected",
        outcome: "deny",
        title: `入站触发器签名校验失败：${rule.name}`,
        detail: `triggerId=${rule.id}`,
      });
      return c.json({ error: "Invalid HMAC signature" }, 401);
    }

    // Optional timestamp + signature replay window protection
    const tsHeader = c.req.header("x-tedcub-timestamp");
    if (tsHeader) {
      const parsedTs = /^\d+$/.test(tsHeader.trim())
        ? Number(tsHeader.trim()) * (tsHeader.trim().length <= 10 ? 1000 : 1)
        : Date.parse(tsHeader);
      if (!Number.isFinite(parsedTs) || Math.abs(nowMs - parsedTs) > INBOUND_REPLAY_WINDOW_MS) {
        return c.json({ error: "Webhook timestamp outside allowed replay window" }, 401);
      }
      // Prune expired replay keys lazily
      if (seenReplayKeys.size > 512) {
        for (const [k, exp] of seenReplayKeys.entries()) {
          if (exp <= nowMs) seenReplayKeys.delete(k);
        }
      }
      const replayKey = `${rule.id}:${tsHeader.trim()}:${sig!.trim()}`;
      if (seenReplayKeys.has(replayKey)) {
        return c.json({ error: "Replay detected" }, 401);
      }
      seenReplayKeys.set(replayKey, nowMs + INBOUND_REPLAY_WINDOW_MS);
    }

    const event =
      c.req.header("x-github-event") ||
      c.req.header("x-tedcub-event") ||
      "webhook";
    const source = c.req.header("user-agent")?.slice(0, 80) || "external";
    const prompt = renderInboundPromptTemplate(rule.promptTemplate, {
      event,
      source,
      payloadText: rawBody || "{}",
    });

    let targetRoomId: string | undefined;
    if (rule.targetKind === "workflow" && rule.workflowId) {
      const wf = workflowStore.getById(rule.workflowId);
      if (!wf) return c.json({ error: "Target workflow not found" }, 404);
      const room = kernel.createRoom({
        name: `${wf.name} · ${event}`.slice(0, 80),
        kind: "direct",
        description: `由入站触发器「${rule.name}」自动拉起`,
        icon: wf.icon,
        goal: wf.sopGoal,
        activeSopName: wf.sopName || "general-semantic-flow.sop",
        authState: {
          preset: engine.authManager.getPolicy().preset,
          autoBindFocusDir: true,
          updatedAt: new Date().toISOString(),
        },
      });
      emitRoomUpdated(room);
      targetRoomId = room.id;
      const fullPrompt = `${buildKickoffPromptFromWorkflow(wf)}\n\n---\n${prompt}`;
      kernel.createScheduledTask({
        title: `入站触发：${rule.name}`,
        mode: "execute",
        roomId: room.id,
        prompt: fullPrompt,
        kind: "once",
        delaySeconds: 1,
        createdBy: "ai",
      });
    } else if (rule.roomId) {
      const room = kernel.getRoom(rule.roomId);
      if (!room) return c.json({ error: "Target room not found" }, 404);
      targetRoomId = room.id;
      kernel.createScheduledTask({
        title: `入站触发：${rule.name}`,
        mode: "execute",
        roomId: room.id,
        prompt,
        kind: "once",
        delaySeconds: 1,
        createdBy: "ai",
      });
    } else {
      return c.json({ error: "Trigger target misconfigured" }, 400);
    }

    triggerStore.recordTriggered(rule.id);
    auditStore?.record({
      category: "webhook",
      action: "inbound_trigger.accepted",
      outcome: "ok",
      roomId: targetRoomId,
      title: `入站触发器已受理：${rule.name}`,
      detail: `event=${event} -> room=${targetRoomId}`,
    });

    return c.json({ ok: true, accepted: true, triggerId: rule.id, roomId: targetRoomId }, 202);
  });
}
