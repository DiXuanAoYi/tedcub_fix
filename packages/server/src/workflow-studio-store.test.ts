import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import type { TurnTrace, VirtualRoom } from "@chat-sop/sop-kernel";
import { AuditTrailStore } from "./audit-webhooks.js";
import { TemplateStore } from "./template-store.js";
import {
  BUILTIN_WORKFLOW_PLAYBOOKS,
  WorkflowStudioStore,
  autoLayoutWorkflow,
  buildKickoffPromptFromWorkflow,
  buildWorkflowReplayReport,
  validateWorkflowGraph,
} from "./workflow-studio-store.js";
import { registerWorkflowStudioRoutes } from "./routes/workflow-studio-routes.js";

function withTempDir(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-workflow-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

function makeRoom(overrides: Partial<VirtualRoom> = {}): VirtualRoom {
  const now = new Date().toISOString();
  return {
    id: overrides.id || "room_test_1",
    name: overrides.name || "测试排障会话",
    kind: overrides.kind || "group",
    description: overrides.description || "测试描述",
    icon: overrides.icon || "🛠️",
    personas: overrides.personas || [
      {
        id: "p_1",
        name: "架构搭档",
        avatar: "🏗️",
        role: "方案评审",
        systemPrompt: "输出清晰架构方案。",
        accentColor: "#2563eb",
        profileInitialized: true,
        inContacts: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "p_2",
        name: "代码搭档",
        avatar: "💻",
        role: "编码修复",
        systemPrompt: "最小改动并验证。",
        accentColor: "#059669",
        profileInitialized: true,
        inContacts: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
    runState: overrides.runState || {
      goal: "修复仪表盘异常",
      activeSopName: "bugfix.sop",
      phase: "active",
      steps: [
        { id: "s1", title: "定位异常根因", status: "done" },
        { id: "s2", title: "编写修复并回归", status: "in_progress" },
      ],
      updatedAt: now,
    },
    activeSegmentId: "seg_001",
    segments: [],
    createdAt: now,
    updatedAt: now,
  } as unknown as VirtualRoom;
}

function makeTrace(overrides: Partial<TurnTrace> = {}): TurnTrace {
  return {
    traceId: overrides.traceId || `trace_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: overrides.timestamp || new Date().toISOString(),
    roomId: overrides.roomId || "room_test_1",
    roomName: overrides.roomName || "测试排障会话",
    segmentId: overrides.segmentId || "seg_001",
    personaName: overrides.personaName || "架构搭档",
    engineMode: overrides.engineMode || "pi",
    model: overrides.model || "claude-sonnet-4-5",
    status: overrides.status || "ok",
    userPreview: overrides.userPreview || "请分析根因",
    timings: overrides.timings || {
      preTurnMs: 40,
      ttftMs: 300,
      llmTotalMs: 900,
      postTurnMs: 20,
      totalMs: 1200,
    },
    contextStats: overrides.contextStats || {
      systemPromptChars: 1200,
      windowMessagesCount: 6,
      inputTokens: 2000,
      cacheReadTokens: 1000,
      cacheWriteTokens: 200,
      outputTokens: 600,
    },
    toolEvents: overrides.toolEvents || [],
    sopActivation: overrides.sopActivation,
    rolloverTriggered: overrides.rolloverTriggered ?? false,
    bottleneckHint: overrides.bottleneckHint || "正常",
    error: overrides.error,
  };
}

test("WorkflowStudioStore validates all built-in playbooks with zero errors and no cycles", () => {
  assert.ok(BUILTIN_WORKFLOW_PLAYBOOKS.length >= 9);
  const seenIds = new Set<string>();
  for (const wf of BUILTIN_WORKFLOW_PLAYBOOKS) {
    assert.ok(!seenIds.has(wf.id), `duplicate builtin workflow id: ${wf.id}`);
    seenIds.add(wf.id);
    const res = validateWorkflowGraph(wf.nodes, wf.edges);
    assert.equal(res.hasCycle, false, `builtin ${wf.id} has cycle`);
    assert.equal(res.ok, true, `builtin ${wf.id} invalid: ${JSON.stringify(res.issues)}`);
    assert.equal(res.issues.length, 0, `builtin ${wf.id} has warnings/issues: ${JSON.stringify(res.issues)}`);
    assert.equal(res.topologicalOrder.length, wf.nodes.length);
  }
});

test("validateWorkflowGraph detects cycles, missing trigger/output, and orphan nodes", () => {
  const res = validateWorkflowGraph(
    [
      { id: "a", kind: "persona_step", title: "步骤A", x: 0, y: 0 },
      { id: "b", kind: "persona_step", title: "步骤B", x: 200, y: 0 },
      { id: "c", kind: "decision", title: "孤立分支", x: 400, y: 0 },
    ],
    [
      { id: "e1", source: "a", target: "b", branch: "default" },
      { id: "e2", source: "b", target: "a", branch: "default" },
    ],
  );
  assert.equal(res.ok, false);
  assert.equal(res.hasCycle, true);
  assert.equal(res.issues.some((i) => i.code === "missing_trigger"), true);
  assert.equal(res.issues.some((i) => i.code === "missing_output"), true);
  assert.ok(res.orphanNodeIds.includes("c"));
});

test("autoLayoutWorkflow layouts DAG deterministically without collapsing layers", () => {
  const layout = autoLayoutWorkflow(
    [
      { id: "t", kind: "trigger", title: "触发", x: 0, y: 0 },
      { id: "s1", kind: "persona_step", title: "执行1", x: 0, y: 0 },
      { id: "s2", kind: "persona_step", title: "执行2", x: 0, y: 0 },
      { id: "o", kind: "output", title: "输出", x: 0, y: 0 },
    ],
    [
      { id: "e1", source: "t", target: "s1", branch: "default" },
      { id: "e2", source: "t", target: "s2", branch: "default" },
      { id: "e3", source: "s1", target: "o", branch: "default" },
      { id: "e4", source: "s2", target: "o", branch: "default" },
    ],
  );
  const byId = new Map(layout.map((n) => [n.id, n]));
  assert.ok(byId.get("s1")!.x > byId.get("t")!.x);
  assert.equal(byId.get("s1")!.x, byId.get("s2")!.x);
  assert.notEqual(byId.get("s1")!.y, byId.get("s2")!.y);
  assert.ok(byId.get("o")!.x > byId.get("s1")!.x);
});

test("WorkflowStudioStore supports CRUD, builtin protection, duplication, and conversion from template/room", async () => {
  await withTempDir((dir) => {
    const store = new WorkflowStudioStore(dir);
    const tplStore = new TemplateStore(dir);

    const builtinId = BUILTIN_WORKFLOW_PLAYBOOKS[0].id;
    assert.throws(() => store.update(builtinId, { name: "hacked" }));
    assert.throws(() => store.delete(builtinId));

    const dup = store.duplicate(builtinId, "自定义副本");
    assert.equal(dup.builtin, false);
    assert.equal(dup.name, "自定义副本");

    const updated = store.update(dup.id, { sopGoal: "新目标" });
    assert.equal(updated.sopGoal, "新目标");

    const reloaded = new WorkflowStudioStore(dir);
    assert.equal(reloaded.getById(dup.id)?.sopGoal, "新目标");

    const tpl = tplStore.list()[0];
    const fromTpl = store.createFromTemplate(tpl);
    assert.equal(fromTpl.sourceTemplateId, tpl.id);
    assert.equal(validateWorkflowGraph(fromTpl.nodes, fromTpl.edges).ok, true);

    const room = makeRoom();
    const fromRoom = store.createFromRoom(room);
    assert.ok(fromRoom.linkedRoomIds.includes(room.id));
    assert.equal(validateWorkflowGraph(fromRoom.nodes, fromRoom.edges).ok, true);

    const prompt = buildKickoffPromptFromWorkflow(fromRoom);
    assert.ok(prompt.includes(fromRoom.name));
    assert.ok(prompt.includes("定位异常根因"));

    assert.equal(store.delete(dup.id), true);
    assert.equal(store.getById(dup.id), null);
  });
});

test("buildWorkflowReplayReport builds accurate replay report from TurnTrace ledger", async () => {
  await withTempDir((dir) => {
    const store = new WorkflowStudioStore(dir);
    const room = makeRoom({ id: "room_replay" });
    const wf = store.createFromRoom(room);
    const traces: TurnTrace[] = [
      makeTrace({
        traceId: "t1",
        roomId: "room_replay",
        personaName: "架构搭档",
        status: "ok",
        timings: { preTurnMs: 20, ttftMs: 250, llmTotalMs: 700, postTurnMs: 30, totalMs: 1000 },
      }),
      makeTrace({
        traceId: "t2",
        roomId: "room_replay",
        personaName: "代码搭档",
        status: "error",
        timings: { preTurnMs: 40, ttftMs: 400, llmTotalMs: 2100, postTurnMs: 60, totalMs: 2600 },
        toolEvents: [{ name: "run_command", status: "error", durationMs: 800 }],
        error: "build failed",
      }),
    ];

    const report = buildWorkflowReplayReport(wf, traces, [room], { scope: "linked", days: 30 });
    assert.equal(report.summary.totalRuns, 2);
    assert.equal(report.summary.okCount, 1);
    assert.equal(report.summary.errorCount, 1);
    assert.equal(report.summary.successRate, 0.5);
    assert.equal(report.summary.totalToolCalls, 1);
    assert.equal(report.summary.toolErrorCount, 1);
    assert.ok(report.summary.totalUsd > 0);
    assert.equal(report.timeline.length, 2);
    assert.equal(report.nodeStats.some((s) => s.hits > 0), true);
    assert.equal(
      report.roomCandidates.some((c) => c.roomId === "room_replay" && c.linked),
      true,
    );
  });
});

test("registerWorkflowStudioRoutes enforces local desktop write protection and records workflow audit events", async () => {
  await withTempDir(async (dir) => {
    const app = new Hono();
    const workflowStore = new WorkflowStudioStore(dir);
    const templateStore = new TemplateStore(dir);
    const auditStore = new AuditTrailStore(dir);
    const room = makeRoom({ id: "room_api" });
    let allowDesktop = false;

    registerWorkflowStudioRoutes(app, {
      kernel: {
        listAllTraces: () => [makeTrace({ roomId: "room_api" })],
        listRooms: () => [room],
        getRoom: (id: string) => (id === room.id ? room : undefined),
        createRoom: (input: any) => ({ ...room, id: "room_new", name: input.name, kind: input.kind }),
      } as any,
      engine: { authManager: { getPolicy: () => ({ preset: "standard" }) } } as any,
      templateStore,
      workflowStore,
      auditStore,
      isLocalDesktopRequest: () => allowDesktop,
      emitRoomUpdated: () => {},
    });

    const listRes = await app.request("/api/workflows");
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { workflows: unknown[] };
    assert.ok(listData.workflows.length > 0);

    const deniedRes = await app.request("/api/workflows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "越权创建" }),
    });
    assert.equal(deniedRes.status, 403);

    allowDesktop = true;
    const createRes = await app.request("/api/workflows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "桌面端剧本", linkedRoomIds: ["room_api"] }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { workflow: { id: string } };

    const replayRes = await app.request(`/api/workflows/${created.workflow.id}/replay?scope=linked&days=30`);
    assert.equal(replayRes.status, 200);
    const replayJson = (await replayRes.json()) as { report: { summary: { totalRuns: number } } };
    assert.equal(replayJson.report.summary.totalRuns, 1);

    const instRes = await app.request(`/api/workflows/${created.workflow.id}/instantiate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "运行实例" }),
    });
    assert.equal(instRes.status, 201);

    const workflowAudits = auditStore.list(200).filter((e) => e.category === "workflow");
    assert.ok(workflowAudits.length >= 2);

    // Omitting scope defaults to "auto": built-in unlinked workflow falls back to "all"
    const builtinAutoRes = await app.request("/api/workflows/builtin_wf_feature_delivery/replay?days=30");
    assert.equal(builtinAutoRes.status, 200);
    const builtinAutoJson = (await builtinAutoRes.json()) as {
      report: { scope: string; summary: { totalRuns: number } };
    };
    assert.equal(builtinAutoJson.report.scope, "all");
    assert.equal(builtinAutoJson.report.summary.totalRuns, 1);

    // Explicit scope=linked stays strict and returns 0 when unlinked
    const builtinLinkedRes = await app.request(
      "/api/workflows/builtin_wf_feature_delivery/replay?scope=linked&days=30",
    );
    assert.equal(builtinLinkedRes.status, 200);
    const builtinLinkedJson = (await builtinLinkedRes.json()) as {
      report: { scope: string; summary: { totalRuns: number } };
    };
    assert.equal(builtinLinkedJson.report.scope, "linked");
    assert.equal(builtinLinkedJson.report.summary.totalRuns, 0);
  });
});

test("built-in workflow replay avoids hijacking partner turns into n_fix and routes errors to recovery node", () => {
  const wf = BUILTIN_WORKFLOW_PLAYBOOKS.find((p) => p.id === "builtin_wf_feature_delivery")!;
  const room = makeRoom({ id: "room_live" });
  const traces: TurnTrace[] = [
    makeTrace({
      traceId: "ok_1",
      roomId: "room_live",
      personaName: "高致远 · Tedcub 稳定修复",
      status: "ok",
    }),
    makeTrace({
      traceId: "err_1",
      roomId: "room_live",
      personaName: "高致远 · Tedcub 稳定修复",
      status: "error",
      error: "tsc failed",
    }),
  ];

  // Auto scope selects "all" when no room is linked to the built-in playbook
  const report = buildWorkflowReplayReport(wf, traces, [room], { scope: "auto", days: 30 });
  assert.equal(report.scope, "all");
  assert.equal(report.summary.totalRuns, 2);
  const okStep = report.timeline.find((s) => s.traceId === "ok_1")!;
  const errStep = report.timeline.find((s) => s.traceId === "err_1")!;
  assert.notEqual(okStep.mappedNodeId, "n_fix");
  assert.equal(errStep.mappedNodeId, "n_fix");

  // Also ensure none of the built-in playbooks hardcode personal partner name "高致远"
  for (const builtin of BUILTIN_WORKFLOW_PLAYBOOKS) {
    for (const node of builtin.nodes) {
      assert.notEqual(node.personaName, "高致远", `builtin ${builtin.id}/${node.id} should use role name`);
    }
  }
});

test("buildWorkflowReplayReport prefers exact personaName match over substring match and auto selects linked when available", () => {
  const room = makeRoom({ id: "room_linked_auto", runState: { goal: "g", activeSopName: "custom.sop", phase: "active", steps: [], updatedAt: new Date().toISOString() } as any });
  const otherRoom = makeRoom({ id: "room_other" });
  const now = new Date().toISOString();
  const wf = {
    ...BUILTIN_WORKFLOW_PLAYBOOKS[0],
    id: "custom_exact_match",
    builtin: false,
    sopName: "custom.sop",
    linkedRoomIds: ["room_linked_auto"],
    nodes: [
      { id: "t", kind: "trigger" as const, title: "开始", x: 0, y: 0 },
      { id: "p_short", kind: "persona_step" as const, title: "工程师", personaName: "工程师", x: 200, y: 0 },
      { id: "p_exact", kind: "persona_step" as const, title: "修复工程师", personaName: "修复工程师", x: 400, y: 0 },
      { id: "o", kind: "output" as const, title: "结束", x: 600, y: 0 },
    ],
    edges: [
      { id: "e1", source: "t", target: "p_short", branch: "default" as const },
      { id: "e2", source: "p_short", target: "p_exact", branch: "default" as const },
      { id: "e3", source: "p_exact", target: "o", branch: "default" as const },
    ],
    createdAt: now,
    updatedAt: now,
  };
  const traces: TurnTrace[] = [
    makeTrace({ traceId: "linked_1", roomId: "room_linked_auto", personaName: "修复工程师", status: "ok" }),
    makeTrace({ traceId: "other_1", roomId: "room_other", personaName: "工程师", status: "ok" }),
  ];

  const report = buildWorkflowReplayReport(wf, traces, [room, otherRoom], { scope: "auto", days: 30 });
  assert.equal(report.scope, "linked");
  assert.equal(report.summary.totalRuns, 1);
  assert.equal(report.timeline[0].mappedNodeId, "p_exact");
  assert.equal(report.timeline[0].matchReason, "persona");
});

test("property test: autoLayoutWorkflow maintains topological x(target) > x(source) on DAGs with shortcut edges & duplicate preserves nameEn/descriptionEn", async () => {
  // Explicit diamond + shortcut case: A->C alongside A->B->C->D (which previously mis-layered C onto col 1 before B/C overlap)
  const shortcutNodes = [
    { id: "A", kind: "trigger" as const, title: "A", x: 0, y: 0 },
    { id: "B", kind: "persona_step" as const, title: "B", x: 0, y: 0 },
    { id: "C", kind: "persona_step" as const, title: "C", x: 0, y: 0 },
    { id: "D", kind: "output" as const, title: "D", x: 0, y: 0 },
  ];
  const shortcutEdges = [
    { id: "e1", source: "A", target: "C", branch: "default" as const },
    { id: "e2", source: "A", target: "B", branch: "default" as const },
    { id: "e3", source: "B", target: "C", branch: "default" as const },
    { id: "e4", source: "C", target: "D", branch: "default" as const },
  ];
  const laid = autoLayoutWorkflow(shortcutNodes, shortcutEdges);
  const byId = new Map(laid.map((n) => [n.id, n]));
  for (const edge of shortcutEdges) {
    assert.ok(
      byId.get(edge.target)!.x > byId.get(edge.source)!.x,
      `expected x(${edge.target}) > x(${edge.source})`,
    );
  }

  // Deterministic PRNG property test across 40 random DAGs (including multi-root & disconnected components)
  let seed = 0x51a9d3f1;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let trial = 0; trial < 40; trial += 1) {
    const nCount = 4 + (trial % 10);
    const nodes = Array.from({ length: nCount }, (_, idx) => ({
      id: `n_${idx}`,
      kind: (idx === 0 ? "trigger" : idx === nCount - 1 ? "output" : "persona_step") as
        | "trigger"
        | "output"
        | "persona_step",
      title: `Node ${idx}`,
      x: 0,
      y: 0,
    }));
    const edges: Array<{ id: string; source: string; target: string; branch: "default" }> = [];
    for (let u = 0; u < nCount; u += 1) {
      for (let v = u + 1; v < nCount; v += 1) {
        if (nextRand() < 0.38) {
          edges.push({ id: `e_${u}_${v}`, source: `n_${u}`, target: `n_${v}`, branch: "default" });
        }
      }
    }
    const out = autoLayoutWorkflow(nodes, edges);
    assert.equal(out.length, nodes.length);
    const pos = new Map(out.map((n) => [n.id, n]));
    for (const e of edges) {
      assert.ok(
        pos.get(e.target)!.x > pos.get(e.source)!.x,
        `trial ${trial}: edge ${e.source}->${e.target} violated strict left-to-right topological x order`,
      );
    }
  }

  // duplicate() preserves nameEn and descriptionEn
  await withTempDir(async (dir) => {
    const store = new WorkflowStudioStore(dir);
    const created = store.create({
      name: "中文工作流",
      nameEn: "English Workflow",
      description: "中文描述",
      descriptionEn: "English Description",
      nodes: shortcutNodes,
      edges: shortcutEdges,
    });
    const dup = store.duplicate(created.id, "自定义副本");
    assert.ok(dup);
    assert.equal(dup!.name, "自定义副本");
    assert.equal(dup!.nameEn, "English Workflow (Copy)");
    assert.equal(dup!.descriptionEn, "English Description");
    const dupDefault = store.duplicate(created.id);
    assert.equal(dupDefault?.nameEn, "English Workflow (Copy)");
    assert.equal(dupDefault?.descriptionEn, "English Description");
  });
});
