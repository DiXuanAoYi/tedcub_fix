import crypto from "node:crypto";
import type { Context, Hono } from "hono";
import type { Persona, SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { AuditTrailStore } from "../audit-webhooks.js";
import type { TemplateStore } from "../template-store.js";
import {
  buildConflictPayload,
  checkConcurrencyPrecondition,
  computeEntityEtag,
  setConcurrencyHeaders,
} from "../concurrency.js";
import {
  buildBrowserRecorderStartScript,
  buildBrowserRecorderStopScript,
  compileRecordedActionsToWorkflow,
  type RecordedBrowserAction,
} from "../browser-sop-recorder.js";
import { WorkflowDebugger } from "../workflow-debugger.js";
import {
  autoLayoutWorkflow,
  buildKickoffPromptFromWorkflow,
  buildWorkflowReplayReport,
  validateWorkflowGraph,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowPlaybook,
  type WorkflowStudioStore,
} from "../workflow-studio-store.js";

export interface WorkflowStudioRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  templateStore: TemplateStore;
  workflowStore: WorkflowStudioStore;
  auditStore?: AuditTrailStore;
  isLocalDesktopRequest: (c: Context) => boolean;
  emitRoomUpdated: (room: VirtualRoom) => void;
}

const DEFAULT_PERSONA_COLORS = ["#2563eb", "#059669", "#7c3aed", "#d97706", "#0891b2", "#dc2626"];

function buildPersonasFromWorkflow(wf: WorkflowPlaybook): Persona[] {
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const personas: Persona[] = [];

  for (const node of wf.nodes) {
    if (node.kind !== "persona_step") continue;
    const rawName = (node.personaName || node.title || "").trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    personas.push({
      id: `persona_wf_${crypto.randomBytes(4).toString("hex")}_${personas.length}`,
      name: rawName.slice(0, 60),
      avatar: node.personaAvatar || "🤖",
      role: (node.subtitle || node.title || "协作执行").slice(0, 80),
      systemPrompt:
        node.prompt?.trim() ||
        `你是「${rawName}」，负责可视化剧本「${wf.name}」中的「${node.title}」节点，请输出清晰可验证的结果。`,
      accentColor: node.accentColor || DEFAULT_PERSONA_COLORS[personas.length % DEFAULT_PERSONA_COLORS.length],
      profileInitialized: true,
      inContacts: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (personas.length === 0) {
    personas.push({
      id: `persona_wf_${crypto.randomBytes(4).toString("hex")}_0`,
      name: "协作搭档",
      avatar: "🤖",
      role: "剧本主责执行",
      systemPrompt: `按可视化剧本「${wf.name}」逐步推进任务并汇总可验证结果。`,
      accentColor: DEFAULT_PERSONA_COLORS[0],
      profileInitialized: true,
      inContacts: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  return personas;
}

/**
 * Live Workflow Studio routes:
 * - GET    /api/workflows
 * - POST   /api/workflows
 * - POST   /api/workflows/validate
 * - POST   /api/workflows/auto-layout
 * - POST   /api/workflows/from-template/:templateId
 * - POST   /api/workflows/from-room/:roomId
 * - GET    /api/workflows/:id
 * - PUT    /api/workflows/:id
 * - DELETE /api/workflows/:id
 * - POST   /api/workflows/:id/duplicate
 * - GET    /api/workflows/:id/replay
 * - POST   /api/workflows/:id/instantiate
 */
export function registerWorkflowStudioRoutes(app: Hono, deps: WorkflowStudioRouteDeps): void {
  const {
    kernel,
    engine,
    templateStore,
    workflowStore,
    auditStore,
    isLocalDesktopRequest,
    emitRoomUpdated,
  } = deps;
  const workflowDebugger = new WorkflowDebugger();

  app.get("/api/workflows", (c) => {
    c.header("Cache-Control", "no-store");
    const category = c.req.query("category") || undefined;
    const q = c.req.query("q") || undefined;
    const workflows = workflowStore.list({ category, q });
    const all = workflowStore.list();
    return c.json({
      workflows,
      summary: {
        total: all.length,
        builtin: all.filter((w) => w.builtin).length,
        custom: all.filter((w) => !w.builtin).length,
      },
    });
  });

  app.post("/api/workflows/validate", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
    };
    const nodes = Array.isArray(body.nodes) ? body.nodes : [];
    const edges = Array.isArray(body.edges) ? body.edges : [];
    return c.json({ validation: validateWorkflowGraph(nodes, edges) });
  });

  app.post("/api/workflows/auto-layout", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
    };
    const nodes = Array.isArray(body.nodes) ? body.nodes : [];
    const edges = Array.isArray(body.edges) ? body.edges : [];
    const layoutNodes = autoLayoutWorkflow(nodes, edges);
    return c.json({ nodes: layoutNodes });
  });

  app.post("/api/workflows", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端创建或修改工作流剧本" }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    try {
      const workflow = workflowStore.create({
        name: String(body.name || ""),
        nameEn: typeof body.nameEn === "string" ? body.nameEn : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        descriptionEn: typeof body.descriptionEn === "string" ? body.descriptionEn : undefined,
        category: body.category as any,
        icon: typeof body.icon === "string" ? body.icon : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        sopName: typeof body.sopName === "string" ? body.sopName : undefined,
        sopGoal: typeof body.sopGoal === "string" ? body.sopGoal : undefined,
        sourceTemplateId: typeof body.sourceTemplateId === "string" ? body.sourceTemplateId : undefined,
        linkedRoomIds: Array.isArray(body.linkedRoomIds) ? body.linkedRoomIds.map(String) : undefined,
        nodes: Array.isArray(body.nodes) ? (body.nodes as WorkflowNode[]) : undefined,
        edges: Array.isArray(body.edges) ? (body.edges as WorkflowEdge[]) : undefined,
      });
      const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
      auditStore?.record({
        category: "workflow",
        action: "workflow.created",
        outcome: "ok",
        title: `新建可视化剧本：${workflow.name}`,
        detail: `${workflow.nodes.length} 节点 · ${workflow.edges.length} 连线`,
        meta: { workflowId: workflow.id, valid: validation.ok },
      });
      return c.json({ workflow, validation }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/workflows/from-template/:templateId", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端创建工作流剧本" }, 403);
    }
    const tpl = templateStore.getById(c.req.param("templateId"));
    if (!tpl) return c.json({ error: "模板不存在" }, 404);
    try {
      const workflow = workflowStore.createFromTemplate(tpl);
      const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
      auditStore?.record({
        category: "workflow",
        action: "workflow.from_template",
        outcome: "ok",
        title: `从模板生成剧本：${workflow.name}`,
        detail: `源模板：${tpl.name}`,
        meta: { workflowId: workflow.id, templateId: tpl.id },
      });
      return c.json({ workflow, validation }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/workflows/from-room/:roomId", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端创建工作流剧本" }, 403);
    }
    const room = kernel.getRoom(c.req.param("roomId"));
    if (!room) return c.json({ error: "会话不存在" }, 404);
    try {
      const workflow = workflowStore.createFromRoom(room);
      const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
      auditStore?.record({
        category: "workflow",
        action: "workflow.from_room",
        outcome: "ok",
        roomId: room.id,
        roomName: room.name,
        title: `从会话提取剧本：${workflow.name}`,
        detail: `${workflow.nodes.length} 节点 · 已关联会话`,
        meta: { workflowId: workflow.id },
      });
      return c.json({ workflow, validation }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.get("/api/workflows/:id", (c) => {
    const wf = workflowStore.getById(c.req.param("id"));
    if (!wf) return c.json({ error: "剧本不存在" }, 404);
    const etag = computeEntityEtag(wf.id, wf.updatedAt, wf);
    setConcurrencyHeaders(c, etag, wf.updatedAt);
    return c.json({
      workflow: wf,
      validation: validateWorkflowGraph(wf.nodes, wf.edges),
      etag,
    });
  });

  app.put("/api/workflows/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端修改工作流剧本" }, 403);
    }
    const id = c.req.param("id");
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }
    const existing = workflowStore.getById(id);
    if (existing && !existing.builtin) {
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
          buildConflictPayload({ entityLabel: "剧本", check, extra: { workflow: existing } }),
          409,
        );
      }
    }
    try {
      const workflow = workflowStore.update(id, {
        name: typeof body.name === "string" ? body.name : undefined,
        nameEn: typeof body.nameEn === "string" ? body.nameEn : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        descriptionEn: typeof body.descriptionEn === "string" ? body.descriptionEn : undefined,
        category: body.category as any,
        icon: typeof body.icon === "string" ? body.icon : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        sopName: typeof body.sopName === "string" ? body.sopName : undefined,
        sopGoal: typeof body.sopGoal === "string" ? body.sopGoal : undefined,
        linkedRoomIds: Array.isArray(body.linkedRoomIds) ? body.linkedRoomIds.map(String) : undefined,
        nodes: Array.isArray(body.nodes) ? (body.nodes as WorkflowNode[]) : undefined,
        edges: Array.isArray(body.edges) ? (body.edges as WorkflowEdge[]) : undefined,
      });
      const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
      auditStore?.record({
        category: "workflow",
        action: "workflow.updated",
        outcome: validation.ok ? "ok" : "info",
        title: `保存可视化剧本：${workflow.name}`,
        detail: `${workflow.nodes.length} 节点 · ${workflow.edges.length} 连线${validation.ok ? "" : ` · ${validation.issues.filter((i) => i.level === "error").length} 个错误`}`,
        meta: { workflowId: workflow.id, valid: validation.ok },
      });
      const etag = computeEntityEtag(workflow.id, workflow.updatedAt, workflow);
      setConcurrencyHeaders(c, etag, workflow.updatedAt);
      return c.json({ workflow, validation, etag });
    } catch (err) {
      const msg = (err as Error).message;
      const status = msg.includes("不存在") ? 404 : msg.includes("内置") ? 403 : 400;
      return c.json({ error: msg }, status);
    }
  });

  app.delete("/api/workflows/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端删除工作流剧本" }, 403);
    }
    const id = c.req.param("id");
    try {
      const deleted = workflowStore.delete(id);
      if (!deleted) return c.json({ error: "剧本不存在" }, 404);
      auditStore?.record({
        category: "workflow",
        action: "workflow.deleted",
        outcome: "ok",
        title: `删除可视化剧本：${id}`,
        meta: { workflowId: id },
      });
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 403);
    }
  });

  app.post("/api/workflows/:id/duplicate", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端复制工作流剧本" }, 403);
    }
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    try {
      const workflow = workflowStore.duplicate(id, typeof body.name === "string" ? body.name : undefined);
      const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
      auditStore?.record({
        category: "workflow",
        action: "workflow.duplicated",
        outcome: "ok",
        title: `复制可视化剧本：${workflow.name}`,
        detail: `源剧本：${id}`,
        meta: { workflowId: workflow.id, sourceId: id },
      });
      return c.json({ workflow, validation }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.get("/api/workflows/:id/replay", (c) => {
    c.header("Cache-Control", "no-store");
    const wf = workflowStore.getById(c.req.param("id"));
    if (!wf) return c.json({ error: "剧本不存在" }, 404);

    const rawScope = (c.req.query("scope") || "auto").trim().toLowerCase();
    const scope: "linked" | "room" | "all" | "auto" =
      rawScope === "room" || rawScope === "all" || rawScope === "linked" ? rawScope : "auto";
    const roomId = c.req.query("roomId")?.trim() || undefined;
    const rawDays = Number(c.req.query("days"));
    const days = Number.isFinite(rawDays) && rawDays >= 0 ? Math.min(365, Math.floor(rawDays)) : 30;
    const rawMaxSteps = Number(c.req.query("maxSteps"));
    const maxSteps =
      Number.isFinite(rawMaxSteps) && rawMaxSteps >= 10 ? Math.min(200, Math.floor(rawMaxSteps)) : 120;

    const traces = kernel.listAllTraces();
    const rooms = kernel.listRooms();
    const report = buildWorkflowReplayReport(wf, traces, rooms, {
      scope,
      roomId,
      days,
      maxSteps,
    });
    return c.json({ report });
  });

  app.post("/api/workflows/:id/instantiate", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端从剧本启动会话" }, 403);
    }
    const wf = workflowStore.getById(c.req.param("id"));
    if (!wf) return c.json({ error: "剧本不存在" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as { name?: string; goal?: string };
    const customName = typeof body.name === "string" && body.name.trim() ? body.name.trim() : wf.name;
    const customGoal = typeof body.goal === "string" && body.goal.trim() ? body.goal.trim() : wf.sopGoal;

    const personas = buildPersonasFromWorkflow(wf);
    const room = kernel.createRoom({
      name: customName.slice(0, 80),
      kind: personas.length > 1 ? "group" : "direct",
      description: wf.description || `由可视化剧本「${wf.name}」启动`,
      icon: wf.icon,
      goal: customGoal,
      activeSopName: wf.sopName || "general-semantic-flow.sop",
      personas,
      authState: {
        preset: engine.authManager.getPolicy().preset,
        autoBindFocusDir: true,
        updatedAt: new Date().toISOString(),
      },
    });
    emitRoomUpdated(room);

    if (!wf.builtin) {
      try {
        const nextLinked = Array.from(new Set([...(wf.linkedRoomIds || []), room.id])).slice(0, 20);
        workflowStore.update(wf.id, { linkedRoomIds: nextLinked });
      } catch {
        // non-fatal link back
      }
    }

    const kickoffPrompt = buildKickoffPromptFromWorkflow(wf);
    auditStore?.record({
      category: "workflow",
      action: "workflow.instantiated",
      outcome: "ok",
      roomId: room.id,
      roomName: room.name,
      title: `从剧本启动会话：${wf.name}`,
      detail: `已创建${room.kind === "group" ? "群聊小队" : "专属会话"}「${room.name}」`,
      meta: { workflowId: wf.id, memberCount: personas.length },
    });

    return c.json(
      {
        room,
        kickoffPrompt,
        rooms: kernel.listRooms(),
      },
      201,
    );
  });

  app.get("/api/workflows/:id/schedules", (c) => {
    const wf = workflowStore.getById(c.req.param("id"));
    if (!wf) return c.json({ error: "剧本不存在" }, 404);
    const linked = new Set(wf.linkedRoomIds || []);
    const all = kernel.listScheduledTasks();
    const tasks = all.filter(
      (t) =>
        linked.has(t.roomId) ||
        (t.title && t.title.includes(wf.name)) ||
        (t.prompt && t.prompt.includes(`[workflow:${wf.id}]`)),
    );
    return c.json({ tasks });
  });

  app.post("/api/workflows/:id/schedule", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端为剧本创建定时任务" }, 403);
    }
    const wf = workflowStore.getById(c.req.param("id"));
    if (!wf) return c.json({ error: "剧本不存在" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      kind?: "once" | "interval" | "cron";
      cronExpr?: string;
      intervalSeconds?: number;
      runAt?: string;
      delaySeconds?: number;
      title?: string;
      roomId?: string;
    };

    const kind: "once" | "interval" | "cron" =
      body.kind === "once" || body.kind === "interval" || body.kind === "cron" ? body.kind : "cron";

    let targetRoom = body.roomId ? kernel.getRoom(body.roomId) : undefined;
    if (!targetRoom) {
      const personas = buildPersonasFromWorkflow(wf);
      targetRoom = kernel.createRoom({
        name: `${wf.name} · 定时巡检`.slice(0, 80),
        kind: personas.length > 1 ? "group" : "direct",
        description: wf.description || `由可视化剧本「${wf.name}」自动定时执行`,
        icon: wf.icon,
        goal: wf.sopGoal,
        activeSopName: wf.sopName || "general-semantic-flow.sop",
        personas,
        authState: {
          preset: engine.authManager.getPolicy().preset,
          autoBindFocusDir: true,
          updatedAt: new Date().toISOString(),
        },
      });
      emitRoomUpdated(targetRoom);
      if (!wf.builtin) {
        try {
          const nextLinked = Array.from(new Set([...(wf.linkedRoomIds || []), targetRoom.id])).slice(0, 20);
          workflowStore.update(wf.id, { linkedRoomIds: nextLinked });
        } catch {
          // non-fatal
        }
      }
    }

    const kickoffPrompt = `[workflow:${wf.id}]\n${buildKickoffPromptFromWorkflow(wf)}`;
    try {
      const task = kernel.createScheduledTask({
        title: (body.title?.trim() || `定时剧本：${wf.name}`).slice(0, 80),
        mode: "execute",
        roomId: targetRoom.id,
        prompt: kickoffPrompt,
        kind,
        cronExpr: kind === "cron" ? (body.cronExpr?.trim() || "0 9 * * *") : undefined,
        intervalSeconds: kind === "interval" ? (Number(body.intervalSeconds) || 3600) : undefined,
        runAt: kind === "once" ? body.runAt : undefined,
        delaySeconds: kind === "once" && !body.runAt ? (Number(body.delaySeconds) || 300) : undefined,
        createdBy: "user",
      });
      auditStore?.record({
        category: "workflow",
        action: "workflow.scheduled",
        outcome: "ok",
        roomId: targetRoom.id,
        roomName: targetRoom.name,
        title: `为剧本创建定时任务：${wf.name}`,
        detail: `${kind === "cron" ? task.cronExpr : kind === "interval" ? `每 ${task.intervalSeconds}s` : task.nextRunAt || "单次"}`,
        meta: { workflowId: wf.id, taskId: task.id, kind },
      });
    return c.json({ task, room: targetRoom }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  // NS-1: Compile recorded browser demonstration actions directly into a Workflow Studio playbook
  app.post("/api/workflows/from-browser-recording", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端保存录制剧本" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      actions?: RecordedBrowserAction[];
    } | null;
    const actions = Array.isArray(body?.actions) ? body!.actions : [];
    if (actions.length === 0) {
      return c.json({ error: "录制动作列表为空" }, 400);
    }
    const compiled = compileRecordedActionsToWorkflow(String(body?.name || "浏览器录制剧本"), actions);
    const workflow = workflowStore.create({
      name: compiled.name,
      description: compiled.description,
      category: compiled.category,
      icon: compiled.icon,
      tags: compiled.tags,
      sopName: compiled.sopName,
      sopGoal: compiled.sopGoal,
      nodes: compiled.nodes,
      edges: compiled.edges,
    });
    const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
    auditStore?.record({
      category: "workflow",
      action: "workflow.recorded_from_browser",
      outcome: "ok",
      title: `从浏览器示范录制生成剧本：${workflow.name}`,
      detail: `共 ${actions.length} 步，自动插入 ${compiled.coDrivingGateCount} 个半自动人机共驾确认门禁`,
      meta: { workflowId: workflow.id, coDrivingGateCount: compiled.coDrivingGateCount },
    });
    return c.json(
      {
        workflow,
        validation,
        coDrivingGateCount: compiled.coDrivingGateCount,
        recorderScripts: {
          start: buildBrowserRecorderStartScript(),
          stop: buildBrowserRecorderStopScript(),
        },
      },
      201,
    );
  });

  // SE-2: Interactive Node-Level Workflow Debugger routes
  app.post("/api/workflows/:id/debug/start", async (c) => {
    const id = c.req.param("id");
    const wf = workflowStore.getById(id);
    if (!wf) return c.json({ error: "工作流剧本不存在" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as {
      breakpoints?: string[];
      mockInputs?: Record<string, unknown>;
    };
    const session = workflowDebugger.startSession(wf, {
      breakpoints: Array.isArray(body.breakpoints) ? body.breakpoints.map(String) : undefined,
      mockInputs: body.mockInputs && typeof body.mockInputs === "object" ? body.mockInputs : undefined,
    });
    return c.json({ session }, 201);
  });

  app.get("/api/workflows/debug/:sessionId", (c) => {
    const session = workflowDebugger.getSession(c.req.param("sessionId"));
    if (!session) return c.json({ error: "调试会话不存在" }, 404);
    return c.json({ session });
  });

  app.post("/api/workflows/debug/:sessionId/step", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      approve?: boolean;
      overrideInput?: unknown;
      simulateFailure?: string;
    };
    try {
      const session = workflowDebugger.stepNext(c.req.param("sessionId"), body);
      return c.json({ session });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.post("/api/workflows/debug/:sessionId/resume-from", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      nodeId?: string;
      overrideInput?: unknown;
    };
    if (!body.nodeId) return c.json({ error: "nodeId is required" }, 400);
    try {
      const session = workflowDebugger.resumeFromNode(c.req.param("sessionId"), body.nodeId, body.overrideInput);
      return c.json({ session });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.post("/api/workflows/debug/:sessionId/breakpoint", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      nodeId?: string;
      enabled?: boolean;
    };
    if (!body.nodeId) return c.json({ error: "nodeId is required" }, 400);
    try {
      const session = workflowDebugger.toggleBreakpoint(c.req.param("sessionId"), body.nodeId, body.enabled);
      return c.json({ session });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.post("/api/workflows/debug/:sessionId/mock", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      nodeId?: string;
      payload?: unknown;
    };
    if (!body.nodeId) return c.json({ error: "nodeId is required" }, 400);
    try {
      const session = workflowDebugger.injectMockInput(c.req.param("sessionId"), body.nodeId, body.payload);
      return c.json({ session });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });
}
