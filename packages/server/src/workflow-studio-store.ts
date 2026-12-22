import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  resolveModelTokenProfile,
  resolveUsageCostWeights,
  weightedInputTokens,
  type TurnTrace,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";
import type { WorkflowTemplate, WorkflowTemplateCategory } from "./template-store.js";

export type WorkflowNodeKind =
  | "trigger"
  | "persona_step"
  | "decision"
  | "approval"
  | "tool_action"
  | "output";

export type WorkflowEdgeBranch = "default" | "true" | "false" | "fallback";

export interface WorkflowNode {
  id: string;
  kind: WorkflowNodeKind;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  personaName?: string;
  personaAvatar?: string;
  accentColor?: string;
  model?: string;
  prompt?: string;
  condition?: string;
  sopUnitRef?: string;
  toolHint?: string;
  budgetUsd?: number;
  estimatedInputTokens?: number;
  estimatedOutputTokens?: number;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  branch?: WorkflowEdgeBranch;
}

export interface WorkflowPlaybook {
  id: string;
  builtin: boolean;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  category: WorkflowTemplateCategory;
  icon: string;
  tags: string[];
  sopName?: string;
  sopGoal: string;
  sourceTemplateId?: string;
  linkedRoomIds: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateWorkflowInput {
  name: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  sourceTemplateId?: string;
  linkedRoomIds?: string[];
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface UpdateWorkflowInput {
  name?: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  linkedRoomIds?: string[];
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
}

export interface WorkflowValidationIssue {
  level: "error" | "warning";
  code: string;
  nodeId?: string;
  edgeId?: string;
  message: string;
  messageEn: string;
}

export interface WorkflowValidationResult {
  ok: boolean;
  nodeCount: number;
  edgeCount: number;
  hasCycle: boolean;
  topologicalOrder: string[];
  orphanNodeIds: string[];
  estimatedCostUsd: number;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  issues: WorkflowValidationIssue[];
}

export interface WorkflowNodeReplayStats {
  nodeId: string;
  hits: number;
  okCount: number;
  slowCount: number;
  errorCount: number;
  successRate: number;
  totalUsd: number;
  avgUsd: number;
  avgDurationMs: number;
  totalTokens: number;
  toolCalls: number;
  toolErrors: number;
  lastStatus: "ok" | "slow" | "error" | null;
}

export interface WorkflowEdgeFlowStats {
  edgeId: string;
  source: string;
  target: string;
  count: number;
}

export interface WorkflowReplayStep {
  stepIndex: number;
  traceId: string;
  timestamp: string;
  roomId: string;
  roomName: string;
  personaName: string;
  engineMode: string;
  model: string;
  status: "ok" | "slow" | "error";
  mappedNodeId: string | null;
  prevNodeId: string | null;
  matchReason: "persona" | "sop_unit" | "approval" | "tool" | "fallback";
  durationMs: number;
  ttftMs: number | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  costCny: number;
  toolCalls: number;
  toolErrors: number;
  userPreview: string;
  bottleneckHint: string;
  error?: string;
  sopMatched?: string;
  toolEvents: Array<{ name: string; status: string; durationMs: number }>;
}

export interface WorkflowReplayReport {
  workflowId: string;
  workflowName: string;
  scope: "linked" | "room" | "all";
  roomId: string | null;
  days: number;
  usdToCnyRate: number;
  generatedAt: string;
  summary: {
    totalRuns: number;
    okCount: number;
    slowCount: number;
    errorCount: number;
    successRate: number;
    slowRate: number;
    errorRate: number;
    totalTokens: number;
    freshInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    cacheHitRate: number;
    totalUsd: number;
    totalCny: number;
    avgUsdPerRun: number;
    avgDurationMs: number;
    avgTtftMs: number | null;
    totalToolCalls: number;
    toolErrorCount: number;
    toolErrorRate: number;
    estimatedStaticUsd: number;
  };
  nodeStats: WorkflowNodeReplayStats[];
  edgeFlow: WorkflowEdgeFlowStats[];
  timeline: WorkflowReplayStep[];
  roomCandidates: Array<{
    roomId: string;
    name: string;
    runs: number;
    errorCount: number;
    lastTimestamp: string;
    linked: boolean;
  }>;
}

const VALID_NODE_KINDS = new Set<WorkflowNodeKind>([
  "trigger",
  "persona_step",
  "decision",
  "approval",
  "tool_action",
  "output",
]);

const VALID_BRANCHES = new Set<WorkflowEdgeBranch>(["default", "true", "false", "fallback"]);

const VALID_CATEGORIES = new Set<WorkflowTemplateCategory>([
  "engineering",
  "debugging",
  "audit",
  "content",
  "research",
  "custom",
]);

const DEFAULT_USD_TO_CNY = 7.2;
const BUILTIN_TS = "2026-12-01T00:00:00.000Z";

function roundMoney(n: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round((Number(n) || 0) * f) / f;
}

function sanitizeCategory(raw: unknown): WorkflowTemplateCategory {
  const s = String(raw || "custom").trim().toLowerCase() as WorkflowTemplateCategory;
  return VALID_CATEGORIES.has(s) ? s : "custom";
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const tag = String(item || "").trim().slice(0, 32);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 12) break;
  }
  return out;
}

function sanitizeNodes(raw: unknown): WorkflowNode[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: WorkflowNode[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const idRaw = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `node_${i + 1}`;
    const id = idRaw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || `node_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const kindRaw = String(rec.kind || "persona_step").trim() as WorkflowNodeKind;
    const kind: WorkflowNodeKind = VALID_NODE_KINDS.has(kindRaw) ? kindRaw : "persona_step";
    const title = String(rec.title || id).trim().slice(0, 80) || id;
    const x = Number.isFinite(Number(rec.x)) ? Math.round(Number(rec.x)) : 60 + i * 240;
    const y = Number.isFinite(Number(rec.y)) ? Math.round(Number(rec.y)) : 140;

    const node: WorkflowNode = { id, kind, title, x, y };
    if (typeof rec.subtitle === "string" && rec.subtitle.trim()) {
      node.subtitle = rec.subtitle.trim().slice(0, 120);
    }
    if (typeof rec.personaName === "string" && rec.personaName.trim()) {
      node.personaName = rec.personaName.trim().slice(0, 80);
    }
    if (typeof rec.personaAvatar === "string" && rec.personaAvatar.trim()) {
      node.personaAvatar = rec.personaAvatar.trim().slice(0, 16);
    }
    if (typeof rec.accentColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(rec.accentColor.trim())) {
      node.accentColor = rec.accentColor.trim();
    }
    if (typeof rec.model === "string" && rec.model.trim()) {
      node.model = rec.model.trim().slice(0, 120);
    }
    if (typeof rec.prompt === "string" && rec.prompt.trim()) {
      node.prompt = rec.prompt.trim().slice(0, 4000);
    }
    if (typeof rec.condition === "string" && rec.condition.trim()) {
      node.condition = rec.condition.trim().slice(0, 300);
    }
    if (typeof rec.sopUnitRef === "string" && rec.sopUnitRef.trim()) {
      node.sopUnitRef = rec.sopUnitRef.trim().slice(0, 120);
    }
    if (typeof rec.toolHint === "string" && rec.toolHint.trim()) {
      node.toolHint = rec.toolHint.trim().slice(0, 120);
    }
    if (rec.budgetUsd !== undefined && Number.isFinite(Number(rec.budgetUsd)) && Number(rec.budgetUsd) >= 0) {
      node.budgetUsd = roundMoney(Number(rec.budgetUsd), 4);
    }
    if (
      rec.estimatedInputTokens !== undefined &&
      Number.isFinite(Number(rec.estimatedInputTokens)) &&
      Number(rec.estimatedInputTokens) >= 0
    ) {
      node.estimatedInputTokens = Math.round(Number(rec.estimatedInputTokens));
    }
    if (
      rec.estimatedOutputTokens !== undefined &&
      Number.isFinite(Number(rec.estimatedOutputTokens)) &&
      Number(rec.estimatedOutputTokens) >= 0
    ) {
      node.estimatedOutputTokens = Math.round(Number(rec.estimatedOutputTokens));
    }

    out.push(node);
    if (out.length >= 60) break;
  }
  return out;
}

function sanitizeEdges(raw: unknown, validNodeIds: Set<string>): WorkflowEdge[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const pairSeen = new Set<string>();
  const out: WorkflowEdge[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const source = String(rec.source || "").trim();
    const target = String(rec.target || "").trim();
    if (!source || !target) continue;
    // Allow dangling edges only when node validation caller wants to detect them? Keep clean on save.
    if (validNodeIds.size > 0 && (!validNodeIds.has(source) || !validNodeIds.has(target))) continue;
    const pairKey = `${source}->${target}`;
    if (pairSeen.has(pairKey)) continue;
    pairSeen.add(pairKey);

    const idRaw = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `edge_${source}_${target}`;
    const id = seen.has(idRaw) ? `${idRaw}_${i}` : idRaw;
    seen.add(id);

    const branchRaw = String(rec.branch || "default").trim() as WorkflowEdgeBranch;
    const edge: WorkflowEdge = {
      id: id.slice(0, 80),
      source,
      target,
      branch: VALID_BRANCHES.has(branchRaw) ? branchRaw : "default",
    };
    if (typeof rec.label === "string" && rec.label.trim()) {
      edge.label = rec.label.trim().slice(0, 60);
    }
    out.push(edge);
    if (out.length >= 160) break;
  }
  return out;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

/**
 * Estimates static USD cost for a single workflow node using sop-kernel's reference pricing table.
 */
export function estimateNodeStaticCost(node: WorkflowNode): {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
} {
  if (node.kind === "trigger" || node.kind === "output" || node.kind === "approval") {
    return { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  }
  const defaultIn = node.kind === "decision" ? 1800 : node.kind === "tool_action" ? 1200 : 4500;
  const defaultOut = node.kind === "decision" ? 400 : node.kind === "tool_action" ? 500 : 1200;
  const inputTokens = node.estimatedInputTokens ?? defaultIn;
  const outputTokens = node.estimatedOutputTokens ?? defaultOut;
  const profile = resolveModelTokenProfile("custom", node.model || "deepseek-chat");
  const costUsd =
    (inputTokens / 1_000_000) * profile.referenceInputUsdPer1M +
    (outputTokens / 1_000_000) * profile.referenceOutputUsdPer1M;
  return { inputTokens, outputTokens, costUsd: roundMoney(costUsd, 6) };
}

/**
 * Exact 4-bucket USD cost for a real TurnTrace, matching aggregateTokenOptimizationSummary.
 */
export function computeTraceCostUsd(trace: TurnTrace): {
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  costCny: number;
} {
  const fresh = Math.max(0, Number(trace.contextStats?.inputTokens) || 0);
  const cacheRead = Math.max(0, Number(trace.contextStats?.cacheReadTokens) || 0);
  const cacheWrite = Math.max(0, Number(trace.contextStats?.cacheWriteTokens) || 0);
  const output = Math.max(0, Number(trace.contextStats?.outputTokens) || 0);
  const totalTokens = fresh + cacheRead + cacheWrite + output;

  const profile = resolveModelTokenProfile(trace.engineMode, trace.model);
  const weights = resolveUsageCostWeights(
    trace.engineMode,
    trace.model,
    profile.referenceCacheReadMultiplier,
  );
  const costUsd =
    (weightedInputTokens({ input: fresh, cacheRead, cacheWrite }, weights) / 1_000_000) *
      profile.referenceInputUsdPer1M +
    (output / 1_000_000) * profile.referenceOutputUsdPer1M;
  return {
    freshInputTokens: fresh,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    outputTokens: output,
    totalTokens,
    costUsd: roundMoney(costUsd, 6),
    costCny: roundMoney(costUsd * DEFAULT_USD_TO_CNY, 6),
  };
}

/**
 * Validates a workflow DAG for structural errors, cycles, orphan nodes, and cost estimate.
 */
export function validateWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): WorkflowValidationResult {
  const issues: WorkflowValidationIssue[] = [];
  const nodeById = new Map<string, WorkflowNode>();
  const duplicateIds = new Set<string>();

  for (const n of nodes) {
    if (nodeById.has(n.id)) {
      duplicateIds.add(n.id);
      issues.push({
        level: "error",
        code: "duplicate_node_id",
        nodeId: n.id,
        message: `存在重复节点 ID：${n.id}`,
        messageEn: `Duplicate node ID: ${n.id}`,
      });
    } else {
      nodeById.set(n.id, n);
    }
  }

  if (nodes.length === 0) {
    issues.push({
      level: "error",
      code: "empty_graph",
      message: "剧本至少需要 1 个节点",
      messageEn: "Workflow must contain at least one node",
    });
  }

  const hasTrigger = nodes.some((n) => n.kind === "trigger");
  const hasOutput = nodes.some((n) => n.kind === "output");
  if (nodes.length > 0 && !hasTrigger) {
    issues.push({
      level: "warning",
      code: "missing_trigger",
      message: "建议添加「触发器」节点作为剧本入口",
      messageEn: "Consider adding a Trigger node as the entry point",
    });
  }
  if (nodes.length > 0 && !hasOutput) {
    issues.push({
      level: "warning",
      code: "missing_output",
      message: "建议添加「交付汇总」节点收束执行结果",
      messageEn: "Consider adding an Output node to finalize results",
    });
  }

  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  for (const id of nodeById.keys()) {
    adj.set(id, []);
    inDegree.set(id, 0);
    outDegree.set(id, 0);
  }

  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target)) {
      issues.push({
        level: "error",
        code: "dangling_edge",
        edgeId: e.id,
        message: `连线 ${e.id} 引用了不存在的节点 (${e.source} -> ${e.target})`,
        messageEn: `Edge ${e.id} references a missing node (${e.source} -> ${e.target})`,
      });
      continue;
    }
    if (e.source === e.target) {
      issues.push({
        level: "error",
        code: "self_loop",
        edgeId: e.id,
        nodeId: e.source,
        message: `节点「${nodeById.get(e.source)?.title || e.source}」存在自环连线`,
        messageEn: `Node "${nodeById.get(e.source)?.title || e.source}" has a self-loop`,
      });
    }
    adj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    outDegree.set(e.source, (outDegree.get(e.source) || 0) + 1);
  }

  // Kahn's topological sort for cycle detection + ordering
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const topoOrder: string[] = [];
  const tempDeg = new Map(inDegree);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    topoOrder.push(cur);
    for (const next of adj.get(cur) || []) {
      const nextDeg = (tempDeg.get(next) || 0) - 1;
      tempDeg.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  const hasCycle = topoOrder.length < nodeById.size;
  if (hasCycle) {
    issues.push({
      level: "error",
      code: "cycle_detected",
      message: "剧本图中存在有向环路，请检查条件分支或回环连线",
      messageEn: "Cycle detected in workflow graph; review branch edges",
    });
  }

  const orphanNodeIds: string[] = [];
  if (nodes.length > 1) {
    for (const n of nodes) {
      if ((inDegree.get(n.id) || 0) === 0 && (outDegree.get(n.id) || 0) === 0) {
        orphanNodeIds.push(n.id);
        issues.push({
          level: "warning",
          code: "orphan_node",
          nodeId: n.id,
          message: `孤立节点「${n.title}」尚未连接到任何路径`,
          messageEn: `Orphan node "${n.title}" is disconnected from the graph`,
        });
      }
    }
  }

  let estimatedInputTokens = 0;
  let estimatedOutputTokens = 0;
  let estimatedCostUsd = 0;

  for (const n of nodes) {
    if (n.kind === "persona_step" && !n.prompt?.trim()) {
      issues.push({
        level: "warning",
        code: "missing_prompt",
        nodeId: n.id,
        message: `步骤「${n.title}」尚未填写执行指令 Prompt`,
        messageEn: `Step "${n.title}" has no execution prompt yet`,
      });
    }
    if (n.kind === "decision" && (outDegree.get(n.id) || 0) < 2) {
      issues.push({
        level: "warning",
        code: "single_branch_decision",
        nodeId: n.id,
        message: `条件分支「${n.title}」建议至少连接 2 条出口路径`,
        messageEn: `Decision node "${n.title}" should have at least 2 outgoing edges`,
      });
    }
    const est = estimateNodeStaticCost(n);
    estimatedInputTokens += est.inputTokens;
    estimatedOutputTokens += est.outputTokens;
    estimatedCostUsd += est.costUsd;
  }

  const hasError = issues.some((i) => i.level === "error") || duplicateIds.size > 0;
  return {
    ok: !hasError,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    hasCycle,
    topologicalOrder: hasCycle
      ? [...topoOrder, ...nodes.map((n) => n.id).filter((id) => !topoOrder.includes(id))]
      : topoOrder,
    orphanNodeIds,
    estimatedCostUsd: roundMoney(estimatedCostUsd, 6),
    estimatedInputTokens,
    estimatedOutputTokens,
    issues,
  };
}

/**
 * Deterministic layered BFS auto-layout for visual DAG editing.
 */
export function autoLayoutWorkflow(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  if (nodes.length === 0) return [];
  const validIds = new Set(nodes.map((n) => n.id));
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, []);
    inDeg.set(n.id, 0);
  }
  for (const e of edges) {
    if (!validIds.has(e.source) || !validIds.has(e.target) || e.source === e.target) continue;
    adj.get(e.source)!.push(e.target);
    inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
  }

  const layerById = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDeg.get(n.id) || 0) === 0) {
      layerById.set(n.id, 0);
      queue.push(n.id);
    }
  }
  if (queue.length === 0) {
    layerById.set(nodes[0].id, 0);
    queue.push(nodes[0].id);
  }

  const seen = new Set<string>();
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const curLayer = layerById.get(cur) || 0;
    for (const next of adj.get(cur) || []) {
      const prevLayer = layerById.get(next);
      if (prevLayer === undefined || curLayer + 1 > prevLayer) {
        layerById.set(next, curLayer + 1);
      }
      if (!seen.has(next)) {
        queue.push(next);
      }
    }
  }

  let maxLayer = 0;
  for (const l of layerById.values()) {
    if (l > maxLayer) maxLayer = l;
  }
  for (const n of nodes) {
    if (!layerById.has(n.id)) {
      layerById.set(n.id, maxLayer + 1);
    }
  }

  const buckets = new Map<number, WorkflowNode[]>();
  for (const n of nodes) {
    const l = layerById.get(n.id) || 0;
    const arr = buckets.get(l) || [];
    arr.push(n);
    buckets.set(l, arr);
  }

  const maxRows = Math.max(...Array.from(buckets.values()).map((arr) => arr.length), 1);
  const colGap = 270;
  const rowGap = 152;
  const startX = 56;
  const centerY = 64 + ((maxRows - 1) * rowGap) / 2;

  const laidOut = new Map<string, { x: number; y: number }>();
  for (const [layer, list] of buckets.entries()) {
    const colHeight = (list.length - 1) * rowGap;
    const topY = centerY - colHeight / 2;
    list.forEach((node, rowIdx) => {
      laidOut.set(node.id, {
        x: Math.round(startX + layer * colGap),
        y: Math.round(Math.max(40, topY + rowIdx * rowGap)),
      });
    });
  }

  return nodes.map((n) => {
    const pos = laidOut.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
}

export function buildKickoffPromptFromWorkflow(wf: WorkflowPlaybook): string {
  const validation = validateWorkflowGraph(wf.nodes, wf.edges);
  const nodeMap = new Map(wf.nodes.map((n) => [n.id, n]));
  const lines: string[] = [
    `请按可视化剧本「${wf.name}」执行协作流程：`,
    wf.sopGoal ? `目标：${wf.sopGoal}` : "",
    "",
    "执行步骤拓扑：",
  ].filter((l, i) => !(i === 1 && !l));

  let idx = 1;
  for (const nodeId of validation.topologicalOrder) {
    const n = nodeMap.get(nodeId);
    if (!n) continue;
    if (n.kind === "trigger") continue;
    const roleTag = n.personaName ? ` [${n.personaName}]` : "";
    const kindTag =
      n.kind === "approval"
        ? "（人工审批门）"
        : n.kind === "decision"
          ? `（条件判断：${n.condition || "根据上一步结果分支"}）`
          : n.kind === "tool_action"
            ? `（工具动作${n.toolHint ? `：${n.toolHint}` : ""}）`
            : n.kind === "output"
              ? "（交付汇总）"
              : "";
    lines.push(`${idx}. **${n.title}**${roleTag}${kindTag}`);
    if (n.prompt) lines.push(`   - 指令：${n.prompt.replace(/\n+/g, " ").slice(0, 260)}`);
    idx += 1;
  }
  return lines.join("\n");
}

function isFailureFallbackNode(node: WorkflowNode): boolean {
  if (node.kind !== "persona_step") return false;
  const hay = `${node.id} ${node.title || ""} ${node.subtitle || ""}`;
  return /(^|[_-])fix($|[_-])|失败回退|修复报错/i.test(hay);
}

function matchTraceToNode(
  trace: TurnTrace,
  nodes: WorkflowNode[],
  stepIdx: number,
): { nodeId: string | null; reason: WorkflowReplayStep["matchReason"] } {
  if (nodes.length === 0) return { nodeId: null, reason: "fallback" };
  const personaLower = String(trace.personaName || "").trim().toLowerCase();
  const personaSteps = nodes.filter((n) => n.kind === "persona_step");

  // 1. Exact match first, then substring match on personaName
  if (personaLower) {
    const exact = nodes.find((n) => n.personaName && n.personaName.trim().toLowerCase() === personaLower);
    if (exact) return { nodeId: exact.id, reason: "persona" };
    const partial = nodes.find((n) => {
      const p = n.personaName?.trim().toLowerCase();
      return Boolean(p && (personaLower.includes(p) || p.includes(personaLower)));
    });
    if (partial) return { nodeId: partial.id, reason: "persona" };
  }

  // 2. Match SOP unit activation ref
  const activeUnitRefs = (trace.sopActivation?.units || []).map((u) => u.ref.toLowerCase());
  if (activeUnitRefs.length > 0) {
    const matched = nodes.find(
      (n) =>
        n.sopUnitRef &&
        activeUnitRefs.some(
          (ref) => ref === n.sopUnitRef!.toLowerCase() || ref.includes(n.sopUnitRef!.toLowerCase()),
        ),
    );
    if (matched) return { nodeId: matched.id, reason: "sop_unit" };
  }

  // 3. Approval gate when tool call was blocked
  const hasBlocked = (trace.toolEvents || []).some((t) => t.status === "blocked");
  if (hasBlocked) {
    const approvalNode = nodes.find((n) => n.kind === "approval");
    if (approvalNode) return { nodeId: approvalNode.id, reason: "approval" };
  }

  // 4. Route errored turns to a failure-recovery node when available
  if (trace.status === "error") {
    const recoveryNode = personaSteps.find((n) => isFailureFallbackNode(n));
    if (recoveryNode) return { nodeId: recoveryNode.id, reason: "fallback" };
  }

  // 5. Tool action node when turn is heavy on tool executions
  if ((trace.toolEvents || []).length >= 2) {
    const toolNode = nodes.find((n) => n.kind === "tool_action");
    if (toolNode) return { nodeId: toolNode.id, reason: "tool" };
  }

  // 6. Fallback round-robin across persona steps (excluding failure-fallback-only nodes for healthy turns)
  const normalPersonaSteps = personaSteps.filter((n) => !isFailureFallbackNode(n));
  const pool =
    trace.status !== "error" && normalPersonaSteps.length > 0
      ? normalPersonaSteps
      : personaSteps.length > 0
        ? personaSteps
        : nodes.filter((n) => n.kind !== "trigger" && n.kind !== "output");
  if (pool.length > 0) {
    return { nodeId: pool[stepIdx % pool.length].id, reason: "fallback" };
  }
  return { nodeId: nodes[0].id, reason: "fallback" };
}

/**
 * Builds a real cost / success-rate replay report directly from TurnTrace history.
 */
export function buildWorkflowReplayReport(
  wf: WorkflowPlaybook,
  allTraces: TurnTrace[],
  rooms: VirtualRoom[],
  options?: { scope?: "linked" | "room" | "all" | "auto"; roomId?: string; days?: number; maxSteps?: number },
): WorkflowReplayReport {
  const requestedScope = options?.scope || "linked";
  const targetRoomId = options?.roomId?.trim() || null;
  const days = options?.days !== undefined && Number.isFinite(options.days) ? Math.max(0, options.days) : 30;
  const maxSteps = Math.max(10, Math.min(200, options?.maxSteps ?? 120));
  const nowMs = Date.now();
  const cutoffMs = days > 0 ? nowMs - days * 86_400_000 : 0;

  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const linkedRoomSet = new Set(wf.linkedRoomIds || []);

  // Auto-link rooms sharing the exact activeSopName
  if (wf.sopName) {
    const targetSop = wf.sopName.trim().toLowerCase();
    for (const r of rooms) {
      if (r.runState?.activeSopName?.trim().toLowerCase() === targetSop) {
        linkedRoomSet.add(r.id);
      }
    }
  }

  const timeFiltered = allTraces.filter((t) => {
    const ts = Date.parse(t.timestamp || "");
    if (cutoffMs > 0 && Number.isFinite(ts) && ts > 0 && ts < cutoffMs) return false;
    return true;
  });

  // Collect room candidates across all time-filtered traces
  const candMap = new Map<
    string,
    { roomId: string; name: string; runs: number; errorCount: number; lastTimestamp: string; linked: boolean }
  >();
  for (const t of timeFiltered) {
    const rid = t.roomId || "unknown";
    const existing = candMap.get(rid) || {
      roomId: rid,
      name: roomById.get(rid)?.name || t.roomName || rid,
      runs: 0,
      errorCount: 0,
      lastTimestamp: "",
      linked: linkedRoomSet.has(rid),
    };
    existing.runs += 1;
    if (t.status === "error") existing.errorCount += 1;
    if (!existing.lastTimestamp || t.timestamp > existing.lastTimestamp) {
      existing.lastTimestamp = t.timestamp;
    }
    candMap.set(rid, existing);
  }
  const roomCandidates = Array.from(candMap.values()).sort(
    (a, b) => Number(b.linked) - Number(a.linked) || b.runs - a.runs,
  );

  // Resolve "auto" scope: prefer linked rooms when they actually have traces, otherwise fall back to all
  const hasLinkedTraces =
    linkedRoomSet.size > 0 && timeFiltered.some((t) => linkedRoomSet.has(t.roomId));
  const scope: "linked" | "room" | "all" =
    requestedScope === "auto" ? (hasLinkedTraces ? "linked" : "all") : requestedScope;

  // Filter traces according to scope
  const matchedTraces = timeFiltered
    .filter((t) => {
      if (scope === "room") return targetRoomId ? t.roomId === targetRoomId : true;
      if (scope === "all") return true;
      // linked
      if (linkedRoomSet.size === 0) return false;
      return linkedRoomSet.has(t.roomId);
    })
    .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")));

  const replaySlice = matchedTraces.slice(-maxSteps);

  const nodeStatsMap = new Map<
    string,
    {
      nodeId: string;
      hits: number;
      okCount: number;
      slowCount: number;
      errorCount: number;
      totalUsd: number;
      durationSum: number;
      totalTokens: number;
      toolCalls: number;
      toolErrors: number;
      lastStatus: "ok" | "slow" | "error" | null;
    }
  >();
  for (const n of wf.nodes) {
    nodeStatsMap.set(n.id, {
      nodeId: n.id,
      hits: 0,
      okCount: 0,
      slowCount: 0,
      errorCount: 0,
      totalUsd: 0,
      durationSum: 0,
      totalTokens: 0,
      toolCalls: 0,
      toolErrors: 0,
      lastStatus: null,
    });
  }

  const edgeFlowMap = new Map<string, number>();
  for (const e of wf.edges) {
    edgeFlowMap.set(e.id, 0);
  }

  let okCount = 0;
  let slowCount = 0;
  let errorCount = 0;
  let freshInputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let outputTokens = 0;
  let totalUsd = 0;
  let durationSum = 0;
  let ttftSum = 0;
  let ttftCount = 0;
  let totalToolCalls = 0;
  let toolErrorCount = 0;

  const timeline: WorkflowReplayStep[] = [];
  let prevNodeId: string | null = null;

  replaySlice.forEach((trace, idx) => {
    const cost = computeTraceCostUsd(trace);
    const durationMs = Math.max(0, Number(trace.timings?.totalMs) || 0);
    const ttftRaw = trace.timings?.ttftMs;
    const ttftMs = typeof ttftRaw === "number" && Number.isFinite(ttftRaw) ? ttftRaw : null;
    const toolEvents = (trace.toolEvents || []).map((ev) => ({
      name: ev.name,
      status: ev.status,
      durationMs: Math.max(0, Number(ev.durationMs) || 0),
    }));
    const toolErrs = toolEvents.filter((ev) => ev.status === "error").length;

    const { nodeId: mappedNodeId, reason: matchReason } = matchTraceToNode(trace, wf.nodes, idx);

    if (trace.status === "ok") okCount += 1;
    else if (trace.status === "slow") slowCount += 1;
    else errorCount += 1;

    freshInputTokens += cost.freshInputTokens;
    cacheReadTokens += cost.cacheReadTokens;
    cacheWriteTokens += cost.cacheWriteTokens;
    outputTokens += cost.outputTokens;
    totalUsd += cost.costUsd;
    durationSum += durationMs;
    if (ttftMs !== null) {
      ttftSum += ttftMs;
      ttftCount += 1;
    }
    totalToolCalls += toolEvents.length;
    toolErrorCount += toolErrs;

    if (mappedNodeId && nodeStatsMap.has(mappedNodeId)) {
      const ns = nodeStatsMap.get(mappedNodeId)!;
      ns.hits += 1;
      if (trace.status === "ok") ns.okCount += 1;
      else if (trace.status === "slow") ns.slowCount += 1;
      else ns.errorCount += 1;
      ns.totalUsd += cost.costUsd;
      ns.durationSum += durationMs;
      ns.totalTokens += cost.totalTokens;
      ns.toolCalls += toolEvents.length;
      ns.toolErrors += toolErrs;
      ns.lastStatus = trace.status;
    }

    if (prevNodeId && mappedNodeId && prevNodeId !== mappedNodeId) {
      const directEdge = wf.edges.find((e) => e.source === prevNodeId && e.target === mappedNodeId);
      if (directEdge) {
        edgeFlowMap.set(directEdge.id, (edgeFlowMap.get(directEdge.id) || 0) + 1);
      }
    }

    timeline.push({
      stepIndex: idx,
      traceId: trace.traceId,
      timestamp: trace.timestamp,
      roomId: trace.roomId,
      roomName: roomById.get(trace.roomId)?.name || trace.roomName || trace.roomId,
      personaName: trace.personaName || "",
      engineMode: trace.engineMode || "",
      model: trace.model || "",
      status: trace.status,
      mappedNodeId,
      prevNodeId,
      matchReason,
      durationMs,
      ttftMs,
      inputTokens: cost.freshInputTokens,
      cacheReadTokens: cost.cacheReadTokens,
      cacheWriteTokens: cost.cacheWriteTokens,
      outputTokens: cost.outputTokens,
      totalTokens: cost.totalTokens,
      costUsd: cost.costUsd,
      costCny: cost.costCny,
      toolCalls: toolEvents.length,
      toolErrors: toolErrs,
      userPreview: String(trace.userPreview || "").slice(0, 160),
      bottleneckHint: trace.bottleneckHint || "",
      ...(trace.error ? { error: trace.error } : {}),
      ...(trace.sopActivation?.matchedMasterId ? { sopMatched: trace.sopActivation.matchedMasterId } : {}),
      toolEvents: toolEvents.slice(0, 12),
    });

    prevNodeId = mappedNodeId;
  });

  const totalRuns = timeline.length;
  const totalPromptTokens = freshInputTokens + cacheReadTokens + cacheWriteTokens;
  const totalTokens = totalPromptTokens + outputTokens;
  const validation = validateWorkflowGraph(wf.nodes, wf.edges);

  return {
    workflowId: wf.id,
    workflowName: wf.name,
    scope,
    roomId: scope === "room" ? targetRoomId : null,
    days,
    usdToCnyRate: DEFAULT_USD_TO_CNY,
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      totalRuns,
      okCount,
      slowCount,
      errorCount,
      successRate: totalRuns > 0 ? roundMoney((okCount + slowCount) / totalRuns, 4) : 0,
      slowRate: totalRuns > 0 ? roundMoney(slowCount / totalRuns, 4) : 0,
      errorRate: totalRuns > 0 ? roundMoney(errorCount / totalRuns, 4) : 0,
      totalTokens,
      freshInputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      cacheHitRate: totalPromptTokens > 0 ? roundMoney(cacheReadTokens / totalPromptTokens, 4) : 0,
      totalUsd: roundMoney(totalUsd, 6),
      totalCny: roundMoney(totalUsd * DEFAULT_USD_TO_CNY, 4),
      avgUsdPerRun: totalRuns > 0 ? roundMoney(totalUsd / totalRuns, 6) : 0,
      avgDurationMs: totalRuns > 0 ? Math.round(durationSum / totalRuns) : 0,
      avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : null,
      totalToolCalls,
      toolErrorCount,
      toolErrorRate: totalToolCalls > 0 ? roundMoney(toolErrorCount / totalToolCalls, 4) : 0,
      estimatedStaticUsd: validation.estimatedCostUsd,
    },
    nodeStats: wf.nodes.map((n) => {
      const s = nodeStatsMap.get(n.id)!;
      return {
        nodeId: s.nodeId,
        hits: s.hits,
        okCount: s.okCount,
        slowCount: s.slowCount,
        errorCount: s.errorCount,
        successRate: s.hits > 0 ? roundMoney((s.okCount + s.slowCount) / s.hits, 4) : 0,
        totalUsd: roundMoney(s.totalUsd, 6),
        avgUsd: s.hits > 0 ? roundMoney(s.totalUsd / s.hits, 6) : 0,
        avgDurationMs: s.hits > 0 ? Math.round(s.durationSum / s.hits) : 0,
        totalTokens: s.totalTokens,
        toolCalls: s.toolCalls,
        toolErrors: s.toolErrors,
        lastStatus: s.lastStatus,
      };
    }),
    edgeFlow: wf.edges.map((e) => ({
      edgeId: e.id,
      source: e.source,
      target: e.target,
      count: edgeFlowMap.get(e.id) || 0,
    })),
    timeline,
    roomCandidates,
  };
}

export const BUILTIN_WORKFLOW_PLAYBOOKS: readonly WorkflowPlaybook[] = [
  {
    id: "builtin_wf_feature_delivery",
    builtin: true,
    name: "新功能端到端交付剧本",
    nameEn: "Feature Delivery Playbook",
    description: "触发需求 -> 架构拆解 -> 工程师实现 -> 单测与构建校验 -> 评审分支 -> 人工发布门 -> 交付总结。",
    descriptionEn: "Intake -> Architect scope -> Engineer build -> Tests -> Review gate -> Approval -> Delivery.",
    category: "engineering",
    icon: "🚀",
    tags: ["sop", "feature", "squad"],
    sopName: "feature-delivery.sop",
    sopGoal: "完成新功能设计、最小侵入实现、单测与构建验证并安全交付。",
    sourceTemplateId: "builtin_feature_delivery",
    linkedRoomIds: [],
    nodes: [
      {
        id: "n_trigger",
        kind: "trigger",
        title: "需求输入",
        subtitle: "用户指令 / Issue",
        x: 48,
        y: 200,
      },
      {
        id: "n_architect",
        kind: "persona_step",
        title: "架构师 · 方案拆解",
        subtitle: "边界摸底 & 契约设计",
        x: 310,
        y: 200,
        personaName: "架构师",
        personaAvatar: "🧭",
        accentColor: "#2563eb",
        model: "claude-sonnet-4",
        prompt: "先只读摸底相关文件与接口边界，给出最小改动范围与数据结构契约。",
        estimatedInputTokens: 6000,
        estimatedOutputTokens: 1200,
      },
      {
        id: "n_engineer",
        kind: "persona_step",
        title: "工程师 · 编码实现",
        subtitle: "前后端最小侵入改动",
        x: 575,
        y: 200,
        personaName: "工程师",
        personaAvatar: "🛠️",
        accentColor: "#059669",
        model: "deepseek-chat",
        prompt: "按确认方案修改源码，避免无关重构，并补齐关键错误处理。",
        estimatedInputTokens: 12000,
        estimatedOutputTokens: 3200,
      },
      {
        id: "n_verify",
        kind: "tool_action",
        title: "类型检查与单测构建",
        subtitle: "typecheck / test / build",
        x: 840,
        y: 200,
        toolHint: "npm run typecheck && npm test && npm run build",
        estimatedInputTokens: 3000,
        estimatedOutputTokens: 700,
      },
      {
        id: "n_gate",
        kind: "decision",
        title: "构建是否全绿?",
        subtitle: "验证门禁分支",
        x: 1105,
        y: 200,
        condition: "typecheck & test & build exit === 0",
      },
      {
        id: "n_review",
        kind: "persona_step",
        title: "评审员 · 验收守门",
        subtitle: "边界条件 & 安全审查",
        x: 1370,
        y: 115,
        personaName: "评审员",
        personaAvatar: "🔍",
        accentColor: "#7c3aed",
        model: "claude-sonnet-4",
        prompt: "重点审查竞态、越权、边界值与回归风险，输出验收结论。",
        estimatedInputTokens: 5500,
        estimatedOutputTokens: 900,
      },
      {
        id: "n_approval",
        kind: "approval",
        title: "发布前人工确认",
        subtitle: "合并 / 推送审批门",
        x: 1635,
        y: 115,
      },
      {
        id: "n_fix",
        kind: "persona_step",
        title: "修复报错与回归",
        subtitle: "失败回退路径",
        x: 1370,
        y: 305,
        personaName: "修复工程师",
        personaAvatar: "🔧",
        accentColor: "#d97706",
        model: "deepseek-chat",
        prompt: "逐项修复 typecheck、测试或构建报错，避免掩盖根因。",
        estimatedInputTokens: 5000,
        estimatedOutputTokens: 1500,
      },
      {
        id: "n_output",
        kind: "output",
        title: "交付简报",
        subtitle: "变更清单 & 验证摘要",
        x: 1895,
        y: 200,
      },
    ],
    edges: [
      { id: "e_1", source: "n_trigger", target: "n_architect", branch: "default" },
      { id: "e_2", source: "n_architect", target: "n_engineer", branch: "default" },
      { id: "e_3", source: "n_engineer", target: "n_verify", branch: "default" },
      { id: "e_4", source: "n_verify", target: "n_gate", branch: "default" },
      { id: "e_5", source: "n_gate", target: "n_review", branch: "true", label: "通过" },
      { id: "e_6", source: "n_gate", target: "n_fix", branch: "false", label: "失败修复" },
      { id: "e_7", source: "n_review", target: "n_approval", branch: "default" },
      { id: "e_8", source: "n_approval", target: "n_output", branch: "default" },
      { id: "e_9", source: "n_fix", target: "n_output", branch: "fallback", label: "复验后收束" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_bug_triage",
    builtin: true,
    name: "线上故障根因排查剧本",
    nameEn: "Bug Triage & Hotfix",
    description: "复现异常 -> 排障日志归因 -> 最小修复补丁 -> 回归验证 -> 输出根因报告。",
    descriptionEn: "Incident -> Root-cause triage -> Minimal fix -> Regression check -> Postmortem.",
    category: "debugging",
    icon: "🩺",
    tags: ["debug", "hotfix", "rca"],
    sopName: "bug-triage.sop",
    sopGoal: "锁死根因、完成最小修复并补充防回归测试。",
    sourceTemplateId: "builtin_bug_triage",
    linkedRoomIds: [],
    nodes: [
      {
        id: "b_trigger",
        kind: "trigger",
        title: "故障告警 / 复现报告",
        subtitle: "错误堆栈与日志",
        x: 56,
        y: 190,
      },
      {
        id: "b_triage",
        kind: "persona_step",
        title: "排障工程师 · 归因",
        subtitle: "定位根因证据链",
        x: 325,
        y: 190,
        personaName: "排障工程师",
        personaAvatar: "🚨",
        accentColor: "#dc2626",
        model: "claude-sonnet-4",
        prompt: "先通过日志、堆栈与源码锁死真正根因，列出假设与验证证据，不盲改表面症状。",
        estimatedInputTokens: 7000,
        estimatedOutputTokens: 1300,
      },
      {
        id: "b_tool",
        kind: "tool_action",
        title: "最小复现与日志抓取",
        subtitle: "隔离复现脚本",
        x: 595,
        y: 190,
        toolHint: "run_command / vitest / node --test",
        estimatedInputTokens: 2500,
        estimatedOutputTokens: 600,
      },
      {
        id: "b_fix",
        kind: "persona_step",
        title: "最小侵入修复",
        subtitle: "精准补丁 + 边界保护",
        x: 865,
        y: 190,
        personaName: "修复工程师",
        personaAvatar: "🛠️",
        accentColor: "#059669",
        model: "deepseek-chat",
        prompt: "仅修改根因所在位置并保持影响面最小，防止引入新副作用。",
        estimatedInputTokens: 6000,
        estimatedOutputTokens: 1600,
      },
      {
        id: "b_qa",
        kind: "persona_step",
        title: "回归验证员",
        subtitle: "补单测确认不再复发",
        x: 1135,
        y: 190,
        personaName: "回归验证员",
        personaAvatar: "🧪",
        accentColor: "#d97706",
        model: "deepseek-chat",
        prompt: "补充针对该故障边界的防回归测试并验证全量测试通过。",
        estimatedInputTokens: 4500,
        estimatedOutputTokens: 1100,
      },
      {
        id: "b_out",
        kind: "output",
        title: "根因与修复总结",
        subtitle: "RCA + 验证结果",
        x: 1405,
        y: 190,
      },
    ],
    edges: [
      { id: "be_1", source: "b_trigger", target: "b_triage", branch: "default" },
      { id: "be_2", source: "b_triage", target: "b_tool", branch: "default" },
      { id: "be_3", source: "b_tool", target: "b_fix", branch: "default" },
      { id: "be_4", source: "b_fix", target: "b_qa", branch: "default" },
      { id: "be_5", source: "b_qa", target: "b_out", branch: "default" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_security_audit",
    builtin: true,
    name: "安全与可靠性双审剧本",
    nameEn: "Security & Reliability Audit",
    description: "并行分发安全审计（注入/越权/SSRF）与可靠性审查（竞态/泄漏），汇总分级清单。",
    descriptionEn: "Parallel security & reliability review passes merged into a prioritized report.",
    category: "audit",
    icon: "🛡️",
    tags: ["security", "audit", "parallel"],
    sopName: "security-audit.sop",
    sopGoal: "输出按 P0/P1/P2 分级且带源码证据的问题清单。",
    sourceTemplateId: "builtin_code_security_audit",
    linkedRoomIds: [],
    nodes: [
      {
        id: "s_trigger",
        kind: "trigger",
        title: "待审模块 / Diff",
        subtitle: "路径或 PR 范围",
        x: 56,
        y: 200,
      },
      {
        id: "s_sec",
        kind: "persona_step",
        title: "安全审计员",
        subtitle: "越权 / 注入 / SSRF",
        x: 345,
        y: 110,
        personaName: "安全审计员",
        personaAvatar: "🔐",
        accentColor: "#dc2626",
        model: "claude-sonnet-4",
        prompt: "排查鉴权绕过、注入、XSS、SSRF、路径穿越与密钥泄漏，只报有证据的问题。",
        estimatedInputTokens: 8000,
        estimatedOutputTokens: 1400,
      },
      {
        id: "s_rel",
        kind: "persona_step",
        title: "可靠性审查员",
        subtitle: "竞态 / 泄漏 / 异常路径",
        x: 345,
        y: 290,
        personaName: "可靠性审查员",
        personaAvatar: "⚙️",
        accentColor: "#0891b2",
        model: "deepseek-chat",
        prompt: "审查异步竞态、资源释放、错误降级、边界值与大输入性能风险。",
        estimatedInputTokens: 7500,
        estimatedOutputTokens: 1200,
      },
      {
        id: "s_out",
        kind: "output",
        title: "分级审计清单",
        subtitle: "P0 / P1 / P2 + 修复建议",
        x: 645,
        y: 200,
      },
    ],
    edges: [
      { id: "se_1", source: "s_trigger", target: "s_sec", branch: "default" },
      { id: "se_2", source: "s_trigger", target: "s_rel", branch: "default" },
      { id: "se_3", source: "s_sec", target: "s_out", branch: "default" },
      { id: "se_4", source: "s_rel", target: "s_out", branch: "default" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
];

export class WorkflowStudioStore {
  readonly filePath: string;
  private customWorkflows: WorkflowPlaybook[] = [];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-workflows.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.customWorkflows = [];
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown;
      const list = Array.isArray(raw)
        ? raw
        : raw && typeof raw === "object" && Array.isArray((raw as { workflows?: unknown[] }).workflows)
          ? (raw as { workflows: unknown[] }).workflows
          : [];
      const out: WorkflowPlaybook[] = [];
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id.trim() : "";
        const name = typeof rec.name === "string" ? rec.name.trim() : "";
        if (!id || !name) continue;
        const nodes = sanitizeNodes(rec.nodes);
        const edges = sanitizeEdges(rec.edges, new Set(nodes.map((n) => n.id)));
        out.push({
          id,
          builtin: false,
          name: name.slice(0, 80),
          nameEn: typeof rec.nameEn === "string" && rec.nameEn.trim() ? rec.nameEn.trim().slice(0, 80) : name.slice(0, 80),
          description: typeof rec.description === "string" ? rec.description.trim().slice(0, 400) : "",
          descriptionEn: typeof rec.descriptionEn === "string" ? rec.descriptionEn.trim().slice(0, 400) : "",
          category: sanitizeCategory(rec.category),
          icon: typeof rec.icon === "string" && rec.icon.trim() ? rec.icon.trim().slice(0, 16) : "🔀",
          tags: sanitizeTags(rec.tags),
          ...(typeof rec.sopName === "string" && rec.sopName.trim() ? { sopName: rec.sopName.trim().slice(0, 80) } : {}),
          sopGoal: typeof rec.sopGoal === "string" ? rec.sopGoal.trim().slice(0, 400) : "",
          ...(typeof rec.sourceTemplateId === "string" && rec.sourceTemplateId.trim()
            ? { sourceTemplateId: rec.sourceTemplateId.trim().slice(0, 80) }
            : {}),
          linkedRoomIds: Array.isArray(rec.linkedRoomIds)
            ? Array.from(new Set(rec.linkedRoomIds.map(String).map((s) => s.trim()).filter(Boolean))).slice(0, 20)
            : [],
          nodes,
          edges,
          createdAt: typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString(),
          updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
        });
      }
      this.customWorkflows = out;
    } catch {
      this.customWorkflows = [];
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, {
      version: 1,
      workflows: this.customWorkflows,
    });
  }

  list(filter?: { category?: string; q?: string }): WorkflowPlaybook[] {
    const category = filter?.category?.trim().toLowerCase() || "";
    const q = filter?.q?.trim().toLowerCase() || "";
    const all = [...this.customWorkflows, ...BUILTIN_WORKFLOW_PLAYBOOKS];
    return all.filter((wf) => {
      if (category && category !== "all" && wf.category !== category) return false;
      if (q) {
        const hay = [
          wf.name,
          wf.nameEn,
          wf.description,
          wf.descriptionEn,
          wf.sopName || "",
          wf.sopGoal,
          ...wf.tags,
          ...wf.nodes.map((n) => `${n.title} ${n.personaName || ""}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  getById(id: string): WorkflowPlaybook | null {
    const clean = id.trim();
    if (!clean) return null;
    return (
      this.customWorkflows.find((w) => w.id === clean) ||
      BUILTIN_WORKFLOW_PLAYBOOKS.find((w) => w.id === clean) ||
      null
    );
  }

  create(input: CreateWorkflowInput): WorkflowPlaybook {
    const name = input.name.trim().slice(0, 80);
    if (!name) throw new Error("剧本名称不能为空");
    const defaultNodes: WorkflowNode[] = [
      { id: "n_trigger", kind: "trigger", title: "触发入口", subtitle: "用户指令", x: 56, y: 180 },
      {
        id: "n_step_1",
        kind: "persona_step",
        title: "主责执行",
        subtitle: "分析与落地",
        x: 330,
        y: 180,
        personaName: "协作搭档",
        personaAvatar: "🤖",
        accentColor: "#2563eb",
        prompt: "先确认目标与约束，给出可验证方案并执行。",
      },
      { id: "n_output", kind: "output", title: "交付汇总", subtitle: "最终结论", x: 604, y: 180 },
    ];
    const nodes = input.nodes && input.nodes.length > 0 ? sanitizeNodes(input.nodes) : defaultNodes;
    const rawEdges =
      input.edges !== undefined
        ? input.edges
        : input.nodes && input.nodes.length > 0
          ? []
          : [
              { id: "e_1", source: "n_trigger", target: "n_step_1", branch: "default" as const },
              { id: "e_2", source: "n_step_1", target: "n_output", branch: "default" as const },
            ];
    const edges = sanitizeEdges(rawEdges, new Set(nodes.map((n) => n.id)));
    const now = new Date().toISOString();

    const wf: WorkflowPlaybook = {
      id: `wf_${crypto.randomBytes(5).toString("hex")}`,
      builtin: false,
      name,
      nameEn: input.nameEn?.trim().slice(0, 80) || name,
      description: input.description?.trim().slice(0, 400) || "",
      descriptionEn: input.descriptionEn?.trim().slice(0, 400) || "",
      category: sanitizeCategory(input.category ?? "custom"),
      icon: input.icon?.trim().slice(0, 16) || "🔀",
      tags: sanitizeTags(input.tags),
      ...(input.sopName?.trim() ? { sopName: input.sopName.trim().slice(0, 80) } : {}),
      sopGoal: input.sopGoal?.trim().slice(0, 400) || "",
      ...(input.sourceTemplateId?.trim() ? { sourceTemplateId: input.sourceTemplateId.trim().slice(0, 80) } : {}),
      linkedRoomIds: Array.isArray(input.linkedRoomIds)
        ? Array.from(new Set(input.linkedRoomIds.map(String).map((s) => s.trim()).filter(Boolean))).slice(0, 20)
        : [],
      nodes,
      edges,
      createdAt: now,
      updatedAt: now,
    };
    this.customWorkflows.unshift(wf);
    this.save();
    return wf;
  }

  update(id: string, patch: UpdateWorkflowInput): WorkflowPlaybook {
    const clean = id.trim();
    const idx = this.customWorkflows.findIndex((w) => w.id === clean);
    if (idx === -1) {
      if (BUILTIN_WORKFLOW_PLAYBOOKS.some((w) => w.id === clean)) {
        throw new Error("内置剧本不支持直接修改，请先复制为自定义剧本");
      }
      throw new Error("剧本不存在");
    }
    const cur = this.customWorkflows[idx];
    const nextNodes = patch.nodes !== undefined ? sanitizeNodes(patch.nodes) : cur.nodes;
    const validIds = new Set(nextNodes.map((n) => n.id));
    const nextEdges =
      patch.edges !== undefined
        ? sanitizeEdges(patch.edges, validIds)
        : sanitizeEdges(cur.edges, validIds);
    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 80) : cur.name;
    if (!nextName) throw new Error("剧本名称不能为空");

    const updated: WorkflowPlaybook = {
      ...cur,
      name: nextName,
      nameEn: patch.nameEn !== undefined ? patch.nameEn.trim().slice(0, 80) || nextName : cur.nameEn,
      description: patch.description !== undefined ? patch.description.trim().slice(0, 400) : cur.description,
      descriptionEn:
        patch.descriptionEn !== undefined ? patch.descriptionEn.trim().slice(0, 400) : cur.descriptionEn,
      category: patch.category !== undefined ? sanitizeCategory(patch.category) : cur.category,
      icon: patch.icon !== undefined ? patch.icon.trim().slice(0, 16) || cur.icon : cur.icon,
      tags: patch.tags !== undefined ? sanitizeTags(patch.tags) : cur.tags,
      ...(patch.sopName !== undefined
        ? patch.sopName.trim()
          ? { sopName: patch.sopName.trim().slice(0, 80) }
          : { sopName: undefined }
        : {}),
      sopGoal: patch.sopGoal !== undefined ? patch.sopGoal.trim().slice(0, 400) : cur.sopGoal,
      linkedRoomIds:
        patch.linkedRoomIds !== undefined
          ? Array.from(new Set(patch.linkedRoomIds.map(String).map((s) => s.trim()).filter(Boolean))).slice(0, 20)
          : cur.linkedRoomIds,
      nodes: nextNodes,
      edges: nextEdges,
      updatedAt: new Date().toISOString(),
    };
    this.customWorkflows[idx] = updated;
    this.save();
    return updated;
  }

  delete(id: string): boolean {
    const clean = id.trim();
    if (BUILTIN_WORKFLOW_PLAYBOOKS.some((w) => w.id === clean)) {
      throw new Error("内置剧本不支持删除");
    }
    const before = this.customWorkflows.length;
    this.customWorkflows = this.customWorkflows.filter((w) => w.id !== clean);
    if (this.customWorkflows.length === before) return false;
    this.save();
    return true;
  }

  duplicate(id: string, name?: string): WorkflowPlaybook {
    const src = this.getById(id);
    if (!src) throw new Error("源剧本不存在");
    return this.create({
      name: name?.trim() || `${src.name} (副本)`,
      description: src.description,
      category: src.category,
      icon: src.icon,
      tags: src.tags,
      sopName: src.sopName,
      sopGoal: src.sopGoal,
      sourceTemplateId: src.sourceTemplateId,
      linkedRoomIds: src.linkedRoomIds,
      nodes: src.nodes.map((n) => ({ ...n })),
      edges: src.edges.map((e) => ({ ...e })),
    });
  }

  createFromTemplate(tpl: WorkflowTemplate): WorkflowPlaybook {
    const nodes: WorkflowNode[] = [
      { id: "n_trigger", kind: "trigger", title: "需求输入", subtitle: tpl.name, x: 56, y: 190 },
    ];
    const edges: WorkflowEdge[] = [];
    let prevId = "n_trigger";
    tpl.personas.forEach((p, idx) => {
      const id = `n_persona_${idx + 1}`;
      nodes.push({
        id,
        kind: "persona_step",
        title: p.name,
        subtitle: p.role,
        x: 56 + (idx + 1) * 265,
        y: 190,
        personaName: p.name,
        personaAvatar: p.avatar || "🤖",
        accentColor: p.accentColor || "#2563eb",
        prompt: p.systemPrompt,
      });
      edges.push({ id: `e_${prevId}_${id}`, source: prevId, target: id, branch: "default" });
      prevId = id;
    });
    nodes.push({
      id: "n_output",
      kind: "output",
      title: "交付汇总",
      subtitle: "完成验收",
      x: 56 + (tpl.personas.length + 1) * 265,
      y: 190,
    });
    edges.push({ id: `e_${prevId}_out`, source: prevId, target: "n_output", branch: "default" });
    return this.create({
      name: `${tpl.name} · 剧本`,
      nameEn: `${tpl.nameEn} Playbook`,
      description: tpl.description,
      category: tpl.category,
      icon: tpl.icon || "🔀",
      tags: tpl.tags,
      sopName: tpl.sopName,
      sopGoal: tpl.sopGoal,
      sourceTemplateId: tpl.id,
      nodes,
      edges,
    });
  }

  createFromRoom(room: VirtualRoom): WorkflowPlaybook {
    const nodes: WorkflowNode[] = [
      { id: "n_trigger", kind: "trigger", title: "任务起点", subtitle: room.name, x: 56, y: 190 },
    ];
    const edges: WorkflowEdge[] = [];
    let prevId = "n_trigger";

    const steps = room.runState?.steps || [];
    const personas = room.personas || [];

    if (steps.length > 0) {
      steps.slice(0, 10).forEach((step, idx) => {
        const persona = personas[idx % Math.max(1, personas.length)];
        const id = `n_step_${idx + 1}`;
        nodes.push({
          id,
          kind: "persona_step",
          title: step.title.slice(0, 80),
          subtitle: persona?.name || "执行步骤",
          x: 56 + (idx + 1) * 265,
          y: 190,
          personaName: persona?.name,
          personaAvatar: persona?.avatar || "🤖",
          accentColor: persona?.accentColor || "#2563eb",
          prompt: `推进步骤：${step.title}`,
        });
        edges.push({ id: `e_${prevId}_${id}`, source: prevId, target: id, branch: "default" });
        prevId = id;
      });
    } else {
      personas.slice(0, 6).forEach((p, idx) => {
        const id = `n_persona_${idx + 1}`;
        nodes.push({
          id,
          kind: "persona_step",
          title: p.name,
          subtitle: p.role,
          x: 56 + (idx + 1) * 265,
          y: 190,
          personaName: p.name,
          personaAvatar: p.avatar || "🤖",
          accentColor: p.accentColor || "#2563eb",
          prompt: p.systemPrompt,
        });
        edges.push({ id: `e_${prevId}_${id}`, source: prevId, target: id, branch: "default" });
        prevId = id;
      });
    }

    nodes.push({
      id: "n_output",
      kind: "output",
      title: "交付汇总",
      subtitle: "会话收束",
      x: 56 + nodes.length * 265,
      y: 190,
    });
    edges.push({ id: `e_${prevId}_out`, source: prevId, target: "n_output", branch: "default" });

    return this.create({
      name: `${room.name} · 剧本`,
      description: room.description || `由会话「${room.name}」自动提取`,
      category: "custom",
      icon: room.icon || "🔀",
      tags: room.kind ? ["room", room.kind] : ["room"],
      sopName: room.runState?.activeSopName,
      sopGoal: room.runState?.goal || "",
      linkedRoomIds: [room.id],
      nodes: autoLayoutWorkflow(nodes, edges),
      edges,
    });
  }
}
