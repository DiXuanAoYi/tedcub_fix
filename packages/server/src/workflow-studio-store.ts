import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./json-store.js";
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
  | "output"
  | "parallel_fork"
  | "merge_join"
  | "loop_iterator"
  | "delay_timer"
  | "browser_action"
  | "mcp_tool"
  | "http_request"
  | "code_script"
  | "sub_workflow"
  | "sticky_note";

export type WorkflowEdgeBranch = "default" | "true" | "false" | "fallback";
export type WorkflowNodeErrorPolicy = "stop" | "continue" | "fallback";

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
  disabled?: boolean;
  timeoutSec?: number;
  retryCount?: number;
  onError?: WorkflowNodeErrorPolicy;
  inputMapping?: string;
  outputKey?: string;
  accountId?: string;
  httpMethod?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  httpUrl?: string;
  scriptLang?: "js" | "ts" | "python" | "powershell";
  delaySec?: number;
  loopExpr?: string;
  subWorkflowId?: string;
  browserAction?: "navigate" | "extract_markdown" | "click" | "screenshot" | "eval";
  mcpServer?: string;
  width?: number;
  height?: number;
  notes?: string;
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
  "parallel_fork",
  "merge_join",
  "loop_iterator",
  "delay_timer",
  "browser_action",
  "mcp_tool",
  "http_request",
  "code_script",
  "sub_workflow",
  "sticky_note",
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
    if (rec.disabled === true) node.disabled = true;
    if (rec.timeoutSec !== undefined && Number.isFinite(Number(rec.timeoutSec)) && Number(rec.timeoutSec) > 0) {
      node.timeoutSec = Math.min(86400, Math.round(Number(rec.timeoutSec)));
    }
    if (rec.retryCount !== undefined && Number.isFinite(Number(rec.retryCount)) && Number(rec.retryCount) >= 0) {
      node.retryCount = Math.min(10, Math.round(Number(rec.retryCount)));
    }
    if (rec.onError === "stop" || rec.onError === "continue" || rec.onError === "fallback") {
      node.onError = rec.onError;
    }
    if (typeof rec.inputMapping === "string" && rec.inputMapping.trim()) {
      node.inputMapping = rec.inputMapping.trim().slice(0, 600);
    }
    if (typeof rec.outputKey === "string" && rec.outputKey.trim()) {
      node.outputKey = rec.outputKey.trim().slice(0, 80);
    }
    if (typeof rec.accountId === "string" && rec.accountId.trim()) {
      node.accountId = rec.accountId.trim().slice(0, 80);
    }
    if (
      rec.httpMethod === "GET" ||
      rec.httpMethod === "POST" ||
      rec.httpMethod === "PUT" ||
      rec.httpMethod === "DELETE" ||
      rec.httpMethod === "PATCH"
    ) {
      node.httpMethod = rec.httpMethod;
    }
    if (typeof rec.httpUrl === "string" && rec.httpUrl.trim()) {
      node.httpUrl = rec.httpUrl.trim().slice(0, 500);
    }
    if (
      rec.scriptLang === "js" ||
      rec.scriptLang === "ts" ||
      rec.scriptLang === "python" ||
      rec.scriptLang === "powershell"
    ) {
      node.scriptLang = rec.scriptLang;
    }
    if (rec.delaySec !== undefined && Number.isFinite(Number(rec.delaySec)) && Number(rec.delaySec) >= 0) {
      node.delaySec = Math.min(604800, Math.round(Number(rec.delaySec)));
    }
    if (typeof rec.loopExpr === "string" && rec.loopExpr.trim()) {
      node.loopExpr = rec.loopExpr.trim().slice(0, 300);
    }
    if (typeof rec.subWorkflowId === "string" && rec.subWorkflowId.trim()) {
      node.subWorkflowId = rec.subWorkflowId.trim().slice(0, 80);
    }
    if (
      rec.browserAction === "navigate" ||
      rec.browserAction === "extract_markdown" ||
      rec.browserAction === "click" ||
      rec.browserAction === "screenshot" ||
      rec.browserAction === "eval"
    ) {
      node.browserAction = rec.browserAction;
    }
    if (typeof rec.mcpServer === "string" && rec.mcpServer.trim()) {
      node.mcpServer = rec.mcpServer.trim().slice(0, 120);
    }
    if (rec.width !== undefined && Number.isFinite(Number(rec.width)) && Number(rec.width) >= 120) {
      node.width = Math.min(1200, Math.round(Number(rec.width)));
    }
    if (rec.height !== undefined && Number.isFinite(Number(rec.height)) && Number(rec.height) >= 60) {
      node.height = Math.min(900, Math.round(Number(rec.height)));
    }
    if (typeof rec.notes === "string" && rec.notes.trim()) {
      node.notes = rec.notes.trim().slice(0, 1000);
    }

    out.push(node);
    if (out.length >= 160) break;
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
      if (n.kind === "sticky_note") continue;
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
 * Deterministic longest-path topological auto-layout (Kahn's algorithm) for visual DAG editing.
 * Guarantees that for every DAG edge (u -> v), layer(v) >= layer(u) + 1 (and x(v) > x(u)),
 * even when shortcut edges (e.g. A->C alongside A->B->C->D) are present.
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
  const seenEdge = new Set<string>();
  for (const e of edges) {
    if (!validIds.has(e.source) || !validIds.has(e.target) || e.source === e.target) continue;
    const edgeKey = `${e.source}->${e.target}`;
    if (seenEdge.has(edgeKey)) continue;
    seenEdge.add(edgeKey);
    adj.get(e.source)!.push(e.target);
    inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
  }

  const layerById = new Map<string, number>();
  const remInDeg = new Map(inDeg);
  const queue: string[] = [];
  for (const n of nodes) {
    if ((remInDeg.get(n.id) || 0) === 0) {
      layerById.set(n.id, 0);
      queue.push(n.id);
    }
  }

  const processed = new Set<string>();
  const runKahn = () => {
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (processed.has(cur)) continue;
      processed.add(cur);
      const curLayer = layerById.get(cur) || 0;
      for (const next of adj.get(cur) || []) {
        const prevLayer = layerById.get(next);
        if (prevLayer === undefined || curLayer + 1 > prevLayer) {
          layerById.set(next, curLayer + 1);
        }
        const nextIn = (remInDeg.get(next) || 0) - 1;
        remInDeg.set(next, nextIn);
        if (nextIn <= 0 && !processed.has(next)) {
          queue.push(next);
        }
      }
    }
  };
  runKahn();

  // Cycle fallback: break remaining cycles deterministically without disturbing acyclic layers
  if (processed.size < nodes.length) {
    for (const n of nodes) {
      if (processed.has(n.id)) continue;
      if (!layerById.has(n.id)) {
        layerById.set(n.id, 0);
      }
      queue.push(n.id);
      runKahn();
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
  {
    id: "builtin_wf_product_launch",
    builtin: true,
    name: "产品发布与全渠道宣发剧本",
    nameEn: "Product Launch Playbook",
    description: "需求输入 -> 卖点提炼 -> 并行生成(主文案 + 演示脚本) -> 人工审稿门 -> 宣发物料汇总。",
    descriptionEn: "Intake -> Positioning -> Parallel copy & demo script -> Human review gate -> Launch kit.",
    category: "content",
    icon: "📣",
    tags: ["launch", "copywriting", "marketing"],
    sopName: "product-launch.sop",
    sopGoal: "提炼差异化卖点并一次性产出发版公告、短文案与演示脚本。",
    sourceTemplateId: "builtin_product_launch_copy",
    linkedRoomIds: [],
    nodes: [
      {
        id: "pl_trigger",
        kind: "trigger",
        title: "版本特性输入",
        subtitle: "核心更新与受众",
        x: 52,
        y: 200,
      },
      {
        id: "pl_strategist",
        kind: "persona_step",
        title: "产品策划 · 卖点定调",
        subtitle: "定位对比与价值提炼",
        x: 320,
        y: 200,
        personaName: "产品策划",
        personaAvatar: "🎯",
        accentColor: "#2563eb",
        model: "claude-sonnet-4",
        prompt: "将技术改动翻译成 3 个具体用户场景卖点，明确目标读者与核心行动号召。",
        estimatedInputTokens: 4500,
        estimatedOutputTokens: 1100,
      },
      {
        id: "pl_copy",
        kind: "persona_step",
        title: "文案主笔 · 多平台文案",
        subtitle: "Release Notes / 社媒短帖",
        x: 610,
        y: 110,
        personaName: "文案主笔",
        personaAvatar: "✍️",
        accentColor: "#059669",
        model: "deepseek-chat",
        prompt: "撰写官网 Release Notes 与 X / 即刻 / 小红书适配文案，避免空洞形容词。",
        estimatedInputTokens: 5000,
        estimatedOutputTokens: 1800,
      },
      {
        id: "pl_script",
        kind: "persona_step",
        title: "分镜编导 · 30s 演示脚本",
        subtitle: "画面节奏与字幕提示",
        x: 610,
        y: 295,
        personaName: "分镜编导",
        personaAvatar: "🎬",
        accentColor: "#7c3aed",
        model: "deepseek-chat",
        prompt: "设计 30 秒产品演示分镜表：前 3 秒钩子、核心前后对比、结尾转化画面。",
        estimatedInputTokens: 4000,
        estimatedOutputTokens: 1200,
      },
      {
        id: "pl_approval",
        kind: "approval",
        title: "语气与口径人工审定",
        subtitle: "发布前最终确认",
        x: 900,
        y: 200,
      },
      {
        id: "pl_out",
        kind: "output",
        title: "全渠道宣发物料包",
        subtitle: "主稿 + 短文案 + 脚本",
        x: 1170,
        y: 200,
      },
    ],
    edges: [
      { id: "ple_1", source: "pl_trigger", target: "pl_strategist", branch: "default" },
      { id: "ple_2", source: "pl_strategist", target: "pl_copy", branch: "default" },
      { id: "ple_3", source: "pl_strategist", target: "pl_script", branch: "default" },
      { id: "ple_4", source: "pl_copy", target: "pl_approval", branch: "default" },
      { id: "ple_5", source: "pl_script", target: "pl_approval", branch: "default" },
      { id: "ple_6", source: "pl_approval", target: "pl_out", branch: "default" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_research_memo",
    builtin: true,
    name: "深度竞品与选型调研剧本",
    nameEn: "Tech Research & Selection",
    description: "选题输入 -> 资料核验 -> 横评矩阵 -> 证据门禁(充足 -> 红队反驳 / 缺漏 -> 补证清单) -> 决策简报。",
    descriptionEn: "Topic -> Evidence check -> Comparison matrix -> Sufficiency gate -> Final memo.",
    category: "research",
    icon: "📚",
    tags: ["research", "teardown", "selection"],
    sopName: "research-memo.sop",
    sopGoal: "用可验证事实与横向对比表给出明确选型结论，标出假设边界。",
    sourceTemplateId: "builtin_research_memo",
    linkedRoomIds: [],
    nodes: [
      {
        id: "rm_trigger",
        kind: "trigger",
        title: "调研命题与约束",
        subtitle: "候选清单与评判标准",
        x: 52,
        y: 200,
      },
      {
        id: "rm_explore",
        kind: "tool_action",
        title: "一手资料与源码检索",
        subtitle: "官方文档 / 仓库 / Benchmark",
        x: 315,
        y: 200,
        toolHint: "search_web / read_file / gh",
        estimatedInputTokens: 3500,
        estimatedOutputTokens: 900,
      },
      {
        id: "rm_analyst",
        kind: "persona_step",
        title: "调研分析师 · 横评建模",
        subtitle: "能力 / 成本 / 生态 / 风险矩阵",
        x: 585,
        y: 200,
        personaName: "调研分析师",
        personaAvatar: "🔬",
        accentColor: "#7c3aed",
        model: "claude-sonnet-4",
        prompt: "汇总一手证据形成多维对比矩阵，明确区分已实测事实与合理推断。",
        estimatedInputTokens: 8000,
        estimatedOutputTokens: 2000,
      },
      {
        id: "rm_gate",
        kind: "decision",
        title: "核心结论证据是否闭环?",
        subtitle: "可信度检查分支",
        x: 860,
        y: 200,
        condition: "all key claims backed by primary sources or tests",
      },
      {
        id: "rm_critique",
        kind: "persona_step",
        title: "反方挑战 · 迁移风险审视",
        subtitle: "假设压测与避坑提示",
        x: 1135,
        y: 110,
        personaName: "红队顾问",
        personaAvatar: "🥊",
        accentColor: "#0891b2",
        model: "deepseek-chat",
        prompt: "从锁定风险、维护成本与极端边界角度挑战推荐选型，补充缓解措施。",
        estimatedInputTokens: 5000,
        estimatedOutputTokens: 1100,
      },
      {
        id: "rm_fix_gap",
        kind: "persona_step",
        title: "补证待测项清单",
        subtitle: "失败回退路径",
        x: 1135,
        y: 295,
        personaName: "补证专员",
        personaAvatar: "📌",
        accentColor: "#d97706",
        model: "deepseek-chat",
        prompt: "梳理当前证据缺口，给出最短 PoC 验证实验步骤与预期判据。",
        estimatedInputTokens: 3500,
        estimatedOutputTokens: 900,
      },
      {
        id: "rm_out",
        kind: "output",
        title: "可执行选型简报",
        subtitle: "结论 + 对比表 + 行动项",
        x: 1410,
        y: 200,
      },
    ],
    edges: [
      { id: "rme_1", source: "rm_trigger", target: "rm_explore", branch: "default" },
      { id: "rme_2", source: "rm_explore", target: "rm_analyst", branch: "default" },
      { id: "rme_3", source: "rm_analyst", target: "rm_gate", branch: "default" },
      { id: "rme_4", source: "rm_gate", target: "rm_critique", branch: "true", label: "证据充分" },
      { id: "rme_5", source: "rm_gate", target: "rm_fix_gap", branch: "false", label: "需 PoC 补证" },
      { id: "rme_6", source: "rm_critique", target: "rm_out", branch: "default" },
      { id: "rme_7", source: "rm_fix_gap", target: "rm_out", branch: "fallback", label: "带验证清单收束" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_perf_tuning",
    builtin: true,
    name: "性能瓶颈压测与调优剧本",
    nameEn: "Performance Profiling & Tuning",
    description: "慢热点反馈 -> 基线压测采数 -> 性能定位 -> 调优改造 -> 同环境复测决策门 -> 实证报告。",
    descriptionEn: "Baseline benchmark -> Hotspot analysis -> Optimize -> Verification gate -> Bench report.",
    category: "debugging",
    icon: "⚡",
    tags: ["performance", "benchmark", "profiling"],
    sopName: "perf-tuning.sop",
    sopGoal: "用同环境真实压测对比数据验证性能目标达成且无行为回退。",
    sourceTemplateId: "builtin_perf_profiling",
    linkedRoomIds: [],
    nodes: [
      {
        id: "pt_trigger",
        kind: "trigger",
        title: "性能告警 / 慢请求",
        subtitle: "P95 延迟或资源阈值",
        x: 48,
        y: 200,
      },
      {
        id: "pt_bench_before",
        kind: "tool_action",
        title: "跑出基线基准数据",
        subtitle: "记录 P50 / P95 / 内存基线",
        x: 310,
        y: 200,
        toolHint: "node --cpu-prof / vitest bench / ab",
        estimatedInputTokens: 2500,
        estimatedOutputTokens: 600,
      },
      {
        id: "pt_profiler",
        kind: "persona_step",
        title: "性能诊断师 · 锁死热点",
        subtitle: "定位 CPU / IO / 分配瓶颈",
        x: 575,
        y: 200,
        personaName: "性能诊断师",
        personaAvatar: "📈",
        accentColor: "#dc2626",
        model: "claude-sonnet-4",
        prompt: "基于基线 profile 找出耗时占比最高的函数、重复扫描或锁争用，明确核心不变量。",
        estimatedInputTokens: 6500,
        estimatedOutputTokens: 1300,
      },
      {
        id: "pt_optimizer",
        kind: "persona_step",
        title: "调优工程师 · 架构/算法改造",
        subtitle: "索引 / 缓存 / 批处理 / 零拷贝",
        x: 840,
        y: 200,
        personaName: "调优工程师",
        personaAvatar: "🏎️",
        accentColor: "#059669",
        model: "deepseek-chat",
        prompt: "实施高杠杆性能优化并确保不破坏任何现有功能语义，同步执行功能单测。",
        estimatedInputTokens: 8500,
        estimatedOutputTokens: 2200,
      },
      {
        id: "pt_bench_after",
        kind: "tool_action",
        title: "同环境复测对比",
        subtitle: "A/B Benchmark + 单测",
        x: 1105,
        y: 200,
        toolHint: "run_bench && npm test",
        estimatedInputTokens: 2500,
        estimatedOutputTokens: 600,
      },
      {
        id: "pt_gate",
        kind: "decision",
        title: "收益是否达到预期?",
        subtitle: "延迟 & 测试门禁",
        x: 1370,
        y: 200,
        condition: "speedup meets target && zero test regression",
      },
      {
        id: "pt_out",
        kind: "output",
        title: "实证性能对比报告",
        subtitle: "Before vs After 真实数据",
        x: 1645,
        y: 115,
      },
      {
        id: "pt_bottleneck_note",
        kind: "persona_step",
        title: "理论极限与替代路径分析",
        subtitle: "未达目标时诚实汇报上限",
        x: 1645,
        y: 295,
        personaName: "调优顾问",
        personaAvatar: "🧭",
        accentColor: "#d97706",
        model: "claude-sonnet-4",
        prompt: "量化 IO/网络/序列化的客观上限并列出结构性替代方案（如异构、异步管线）。",
        estimatedInputTokens: 4000,
        estimatedOutputTokens: 1000,
      },
    ],
    edges: [
      { id: "pte_1", source: "pt_trigger", target: "pt_bench_before", branch: "default" },
      { id: "pte_2", source: "pt_bench_before", target: "pt_profiler", branch: "default" },
      { id: "pte_3", source: "pt_profiler", target: "pt_optimizer", branch: "default" },
      { id: "pte_4", source: "pt_optimizer", target: "pt_bench_after", branch: "default" },
      { id: "pte_5", source: "pt_bench_after", target: "pt_gate", branch: "default" },
      { id: "pte_6", source: "pt_gate", target: "pt_out", branch: "true", label: "达标交付" },
      { id: "pte_7", source: "pt_gate", target: "pt_bottleneck_note", branch: "false", label: "触及瓶颈" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_pr_review",
    builtin: true,
    name: "PR 深度评审与自动修复剧本",
    nameEn: "Deep PR Review & Gate",
    description: "Diff 输入 -> 变更解读 -> 守门评审 -> 分支(通过直接审批 / 阻塞先修复) -> 评审结案。",
    descriptionEn: "PR diff -> Impact walkthrough -> Gate review -> Fix or Approve -> Final verdict.",
    category: "audit",
    icon: "🔍",
    tags: ["pr", "review", "ci-gate"],
    sopName: "pr-review.sop",
    sopGoal: "零漏报高风险缺陷，确保合入代码具备充分回归测试。",
    sourceTemplateId: "builtin_pr_code_review",
    linkedRoomIds: [],
    nodes: [
      {
        id: "pr_trigger",
        kind: "trigger",
        title: "PR / Git Diff 范围",
        subtitle: "分支对比与改动文件",
        x: 52,
        y: 200,
      },
      {
        id: "pr_diff_analyst",
        kind: "persona_step",
        title: "变更分析员 · 影响面测绘",
        subtitle: "识别破坏性契约与隐式耦合",
        x: 320,
        y: 200,
        personaName: "变更分析员",
        personaAvatar: "🧬",
        accentColor: "#2563eb",
        model: "claude-sonnet-4",
        prompt: "逐文件梳理核心逻辑变动、公开接口签名变化与跨模块调用链影响。",
        estimatedInputTokens: 7000,
        estimatedOutputTokens: 1300,
      },
      {
        id: "pr_reviewer",
        kind: "persona_step",
        title: "守门评审员 · 缺陷与覆盖审查",
        subtitle: "P0/P1 问题与测试缺口",
        x: 590,
        y: 200,
        personaName: "守门评审员",
        personaAvatar: "⚖️",
        accentColor: "#7c3aed",
        model: "claude-sonnet-4",
        prompt: "按严重度排查竞态、越权、边界空值和异常 swallow，只报有文件行号证据的问题。",
        estimatedInputTokens: 7500,
        estimatedOutputTokens: 1400,
      },
      {
        id: "pr_gate",
        kind: "decision",
        title: "是否存在 P0/P1 阻塞缺陷?",
        subtitle: "合入风险判定",
        x: 865,
        y: 200,
        condition: "p0Count === 0 && p1Count === 0",
      },
      {
        id: "pr_approval",
        kind: "approval",
        title: "Maintainer 合入签名",
        subtitle: "人工确认 Merge",
        x: 1140,
        y: 110,
      },
      {
        id: "pr_fix",
        kind: "persona_step",
        title: "补齐缺陷与边界单测",
        subtitle: "打回修复建议补丁",
        x: 1140,
        y: 295,
        personaName: "PR 修复手",
        personaAvatar: "🛠️",
        accentColor: "#d97706",
        model: "deepseek-chat",
        prompt: "根据 P0/P1 清单完成最小修复并补上回归测试，确保验证命令全绿。",
        estimatedInputTokens: 5500,
        estimatedOutputTokens: 1400,
      },
      {
        id: "pr_out",
        kind: "output",
        title: "PR 评审结案报告",
        subtitle: "合入建议 + Diff 摘要",
        x: 1415,
        y: 200,
      },
    ],
    edges: [
      { id: "pre_1", source: "pr_trigger", target: "pr_diff_analyst", branch: "default" },
      { id: "pre_2", source: "pr_diff_analyst", target: "pr_reviewer", branch: "default" },
      { id: "pre_3", source: "pr_reviewer", target: "pr_gate", branch: "default" },
      { id: "pre_4", source: "pr_gate", target: "pr_approval", branch: "true", label: "无阻塞" },
      { id: "pre_5", source: "pr_gate", target: "pr_fix", branch: "false", label: "需先修复" },
      { id: "pre_6", source: "pr_approval", target: "pr_out", branch: "default" },
      { id: "pre_7", source: "pr_fix", target: "pr_out", branch: "fallback", label: "修复清单输出" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_api_migration",
    builtin: true,
    name: "API 兼容迁移与灰度上线剧本",
    nameEn: "API Migration & Canary Rollout",
    description: "契约设计 -> 双写/适配改造 -> 契约回归测试 -> 灰度切流人工审批 -> 迁移交付。",
    descriptionEn: "Expand schema -> Dual adapter -> Contract tests -> Canary approval -> Delivery.",
    category: "engineering",
    icon: "🔄",
    tags: ["api", "migration", "canary"],
    sopName: "api-migration.sop",
    sopGoal: "通过 Expand-Migrate-Contract 模式零停机迁移生产接口与数据。",
    sourceTemplateId: "builtin_api_migration",
    linkedRoomIds: [],
    nodes: [
      {
        id: "am_trigger",
        kind: "trigger",
        title: "旧接口淘汰需求",
        subtitle: "目标 Schema 与兼容期",
        x: 48,
        y: 200,
      },
      {
        id: "am_arch",
        kind: "persona_step",
        title: "契约架构师 · 兼容过渡",
        subtitle: "双读双写与版本协商",
        x: 315,
        y: 200,
        personaName: "契约架构师",
        personaAvatar: "📜",
        accentColor: "#2563eb",
        model: "claude-sonnet-4",
        prompt: "制定零破坏 Expand-Migrate-Contract 方案，列清所有调用端切换顺序。",
        estimatedInputTokens: 6000,
        estimatedOutputTokens: 1300,
      },
      {
        id: "am_dev",
        kind: "persona_step",
        title: "迁移工程师 · 适配实现",
        subtitle: "双写层 & 调用方迁移",
        x: 585,
        y: 200,
        personaName: "迁移工程师",
        personaAvatar: "🔧",
        accentColor: "#059669",
        model: "deepseek-chat",
        prompt: "实现兼容适配层与调用方渐进迁移代码，确保旧请求继续正常运行。",
        estimatedInputTokens: 9000,
        estimatedOutputTokens: 2500,
      },
      {
        id: "am_test",
        kind: "tool_action",
        title: "新老协议矩阵测试",
        subtitle: "老客户端 / 新客户端 / 回退",
        x: 855,
        y: 200,
        toolHint: "npm run typecheck && npm test",
        estimatedInputTokens: 2800,
        estimatedOutputTokens: 650,
      },
      {
        id: "am_approval",
        kind: "approval",
        title: "灰度切流人工批准",
        subtitle: "观察期指标达标确认",
        x: 1125,
        y: 200,
      },
      {
        id: "am_out",
        kind: "output",
        title: "迁移交付与退场清单",
        subtitle: "切流手册 + 旧字段清理排期",
        x: 1395,
        y: 200,
      },
    ],
    edges: [
      { id: "ame_1", source: "am_trigger", target: "am_arch", branch: "default" },
      { id: "ame_2", source: "am_arch", target: "am_dev", branch: "default" },
      { id: "ame_3", source: "am_dev", target: "am_test", branch: "default" },
      { id: "ame_4", source: "am_test", target: "am_approval", branch: "default" },
      { id: "ame_5", source: "am_approval", target: "am_out", branch: "default" },
    ],
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
  },
  {
    id: "builtin_wf_release_check",
    builtin: true,
    name: "发版清单与回滚预案剧本",
    nameEn: "Release Checklist & Rollback",
    description: "发布触发 -> 并行(发布经理核对 + 构建冒烟检查) -> 门禁分支(放行签字 / 触发回滚预案) -> 结案。",
    descriptionEn: "Trigger -> Parallel notes check & smoke build -> Gate (Approve / Rollback plan) -> Summary.",
    category: "audit",
    icon: "🚦",
    tags: ["release", "sre", "rollback"],
    sopName: "release-readiness.sop",
    sopGoal: "保证每次发版前置验证完整，异常时有清晰回滚触发标准。",
    sourceTemplateId: "builtin_release_readiness",
    linkedRoomIds: [],
    nodes: [
      {
        id: "rc_trigger",
        kind: "trigger",
        title: "拟发布版本号 / Tag",
        subtitle: "Release Candidate",
        x: 52,
        y: 200,
      },
      {
        id: "rc_manager",
        kind: "persona_step",
        title: "发布经理 · 清单与 Notes",
        subtitle: "配置 / 迁移 / 破坏性声明",
        x: 330,
        y: 110,
        personaName: "发布经理",
        personaAvatar: "📋",
        accentColor: "#2563eb",
        model: "claude-sonnet-4",
        prompt: "核查版本变更日志、环境变量新增项、数据迁移可逆性与外部兼容性说明。",
        estimatedInputTokens: 5500,
        estimatedOutputTokens: 1200,
      },
      {
        id: "rc_smoke",
        kind: "tool_action",
        title: "全量构建与冒烟命令",
        subtitle: "typecheck / test / dist build",
        x: 330,
        y: 295,
        toolHint: "npm run typecheck && npm test && npm run build",
        estimatedInputTokens: 2500,
        estimatedOutputTokens: 600,
      },
      {
        id: "rc_gate",
        kind: "decision",
        title: "上线前置检查全过?",
        subtitle: "发布放行门禁",
        x: 615,
        y: 200,
        condition: "smoke checks pass && migration reversible",
      },
      {
        id: "rc_approve",
        kind: "approval",
        title: "生产发布最终授权",
        subtitle: "打标 / 推包人工确认",
        x: 895,
        y: 110,
      },
      {
        id: "rc_rollback",
        kind: "persona_step",
        title: "SRE · 紧急止损与回滚剧本",
        subtitle: "失败回退或止损预案",
        x: 895,
        y: 295,
        personaName: "SRE 守门员",
        personaAvatar: "🛟",
        accentColor: "#d97706",
        model: "deepseek-chat",
        prompt: "制定明确告警阈值、暂缓上线原因以及一键回退/数据库恢复命令。",
        estimatedInputTokens: 4500,
        estimatedOutputTokens: 1100,
      },
      {
        id: "rc_out",
        kind: "output",
        title: "发版 Go/No-Go 档案",
        subtitle: "发布公告 + 监控与回滚卡",
        x: 1175,
        y: 200,
      },
    ],
    edges: [
      { id: "rce_1", source: "rc_trigger", target: "rc_manager", branch: "default" },
      { id: "rce_2", source: "rc_trigger", target: "rc_smoke", branch: "default" },
      { id: "rce_3", source: "rc_manager", target: "rc_gate", branch: "default" },
      { id: "rce_4", source: "rc_smoke", target: "rc_gate", branch: "default" },
      { id: "rce_5", source: "rc_gate", target: "rc_approve", branch: "true", label: "允许发版" },
      { id: "rce_6", source: "rc_gate", target: "rc_rollback", branch: "false", label: "暂缓/备回滚" },
      { id: "rce_7", source: "rc_approve", target: "rc_out", branch: "default" },
      { id: "rce_8", source: "rc_rollback", target: "rc_out", branch: "fallback", label: "归档风险预案" },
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

  duplicate(id: string, name?: string, nameEn?: string): WorkflowPlaybook {
    const src = this.getById(id);
    if (!src) throw new Error("源剧本不存在");
    return this.create({
      name: name?.trim() || `${src.name} (副本)`,
      nameEn: nameEn?.trim() || (src.nameEn ? `${src.nameEn} (Copy)` : undefined),
      description: src.description,
      descriptionEn: src.descriptionEn,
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
