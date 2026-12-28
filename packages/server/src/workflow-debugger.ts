import crypto from "node:crypto";
import type { WorkflowPlaybook, WorkflowNode, WorkflowEdge } from "./workflow-studio-store.js";

export type DebugNodeStatus = "pending" | "paused" | "completed" | "failed" | "skipped";

export interface DebugNodeExecutionState {
  nodeId: string;
  title: string;
  kind: WorkflowNode["kind"];
  status: DebugNodeStatus;
  breakpoint: boolean;
  attempts: number;
  input?: unknown;
  output?: unknown;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
}

export interface DebugTimelineEntry {
  step: number;
  timestamp: string;
  nodeId: string;
  event: "paused_breakpoint" | "paused_approval" | "executed" | "failed" | "resumed" | "mock_injected";
  detail: string;
}

export interface WorkflowDebugSession {
  id: string;
  playbookId: string;
  playbookName: string;
  status: "running" | "paused" | "completed" | "failed";
  createdAt: string;
  updatedAt: string;
  currentNodeId: string | null;
  executionOrder: string[];
  nodes: Record<string, DebugNodeExecutionState>;
  edges: WorkflowEdge[];
  mockInputs: Record<string, unknown>;
  timeline: DebugTimelineEntry[];
}

function topologicalOrder(nodes: WorkflowNode[], edges: WorkflowEdge[]): string[] {
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!adj.has(e.source) || !inDegree.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  const order: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const next of adj.get(id) || []) {
      const d = (inDegree.get(next) || 1) - 1;
      inDegree.set(next, d);
      if (d === 0) queue.push(next);
    }
  }
  // Append any remaining cyclic nodes deterministically
  for (const n of nodes) {
    if (!order.includes(n.id)) order.push(n.id);
  }
  return order;
}

function collectDownstream(startId: string, edges: WorkflowEdge[]): Set<string> {
  const visited = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.source === cur && !visited.has(e.target)) {
        visited.add(e.target);
        queue.push(e.target);
      }
    }
  }
  return visited;
}

/**
 * Interactive node-level Workflow Studio Debugger (SE-2).
 * Supports breakpoints, step-by-step execution, mock input injection,
 * decision branch evaluation, approval pause, and resume-from-node.
 */
export class WorkflowDebugger {
  private readonly sessions = new Map<string, WorkflowDebugSession>();
  private readonly maxSessions = 50;

  startSession(
    playbook: WorkflowPlaybook,
    options?: {
      breakpoints?: string[];
      mockInputs?: Record<string, unknown>;
    },
  ): WorkflowDebugSession {
    const id = `wfdbg_${crypto.randomBytes(6).toString("hex")}`;
    const now = new Date().toISOString();
    const bpSet = new Set(options?.breakpoints || []);
    const executionOrder = topologicalOrder(playbook.nodes, playbook.edges);
    const nodes: Record<string, DebugNodeExecutionState> = {};

    for (const n of playbook.nodes) {
      nodes[n.id] = {
        nodeId: n.id,
        title: n.title || n.id,
        kind: n.kind,
        status: "pending",
        breakpoint: bpSet.has(n.id),
        attempts: 0,
      };
    }

    const session: WorkflowDebugSession = {
      id,
      playbookId: playbook.id,
      playbookName: playbook.name,
      status: executionOrder.length > 0 ? "running" : "completed",
      createdAt: now,
      updatedAt: now,
      currentNodeId: executionOrder[0] || null,
      executionOrder,
      nodes,
      edges: [...playbook.edges],
      mockInputs: { ...(options?.mockInputs || {}) },
      timeline: [],
    };

    this.sessions.set(id, session);
    if (this.sessions.size > this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest) this.sessions.delete(oldest);
    }
    return session;
  }

  getSession(sessionId: string): WorkflowDebugSession | null {
    return this.sessions.get(sessionId) || null;
  }

  listSessions(playbookId?: string): WorkflowDebugSession[] {
    const all = Array.from(this.sessions.values());
    const filtered = playbookId ? all.filter((s) => s.playbookId === playbookId) : all;
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  toggleBreakpoint(sessionId: string, nodeId: string, enabled?: boolean): WorkflowDebugSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Debug session not found: ${sessionId}`);
    const node = s.nodes[nodeId];
    if (!node) throw new Error(`Node not found in session: ${nodeId}`);
    node.breakpoint = enabled !== undefined ? enabled : !node.breakpoint;
    s.updatedAt = new Date().toISOString();
    return s;
  }

  injectMockInput(sessionId: string, nodeId: string, payload: unknown): WorkflowDebugSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Debug session not found: ${sessionId}`);
    if (!s.nodes[nodeId]) throw new Error(`Node not found in session: ${nodeId}`);
    s.mockInputs[nodeId] = payload;
    s.timeline.push({
      step: s.timeline.length + 1,
      timestamp: new Date().toISOString(),
      nodeId,
      event: "mock_injected",
      detail: `Injected mock input for ${s.nodes[nodeId].title}`,
    });
    s.updatedAt = new Date().toISOString();
    return s;
  }

  stepNext(
    sessionId: string,
    options?: {
      approve?: boolean;
      overrideInput?: unknown;
      simulateFailure?: string;
    },
  ): WorkflowDebugSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Debug session not found: ${sessionId}`);

    const nextId = s.executionOrder.find((id) => {
      const st = s.nodes[id]?.status;
      return st === "pending" || st === "paused";
    });

    if (!nextId) {
      s.currentNodeId = null;
      s.status = Object.values(s.nodes).some((n) => n.status === "failed") ? "failed" : "completed";
      s.updatedAt = new Date().toISOString();
      return s;
    }

    const node = s.nodes[nextId];
    const now = new Date().toISOString();

    // Pause on breakpoint if entering from pending
    if (node.status === "pending" && node.breakpoint && !options?.approve) {
      node.status = "paused";
      s.currentNodeId = nextId;
      s.status = "paused";
      s.timeline.push({
        step: s.timeline.length + 1,
        timestamp: now,
        nodeId: nextId,
        event: "paused_breakpoint",
        detail: `Paused at breakpoint on "${node.title}"`,
      });
      s.updatedAt = now;
      return s;
    }

    // Pause on approval gate unless explicitly approved
    if (node.status === "pending" && node.kind === "approval" && !options?.approve) {
      node.status = "paused";
      s.currentNodeId = nextId;
      s.status = "paused";
      s.timeline.push({
        step: s.timeline.length + 1,
        timestamp: now,
        nodeId: nextId,
        event: "paused_approval",
        detail: `Waiting for human approval on "${node.title}"`,
      });
      s.updatedAt = now;
      return s;
    }

    // Collect upstream outputs as default input
    const upstreamInputs: Record<string, unknown> = {};
    for (const e of s.edges) {
      if (e.target === nextId && s.nodes[e.source]?.output !== undefined) {
        upstreamInputs[e.source] = s.nodes[e.source].output;
      }
    }

    const resolvedInput =
      options?.overrideInput !== undefined
        ? options.overrideInput
        : s.mockInputs[nextId] !== undefined
          ? s.mockInputs[nextId]
          : upstreamInputs;

    const startedMs = Date.now();
    node.attempts += 1;
    node.input = resolvedInput;
    node.startedAt = now;

    if (options?.simulateFailure) {
      node.status = "failed";
      node.error = options.simulateFailure;
      node.finishedAt = new Date().toISOString();
      node.durationMs = Math.max(1, Date.now() - startedMs);
      s.currentNodeId = nextId;
      s.status = "failed";
      s.timeline.push({
        step: s.timeline.length + 1,
        timestamp: node.finishedAt,
        nodeId: nextId,
        event: "failed",
        detail: `Node "${node.title}" failed: ${options.simulateFailure}`,
      });
      s.updatedAt = node.finishedAt;
      return s;
    }

    // Deterministic node execution output
    const decisionResult =
      node.kind === "decision"
        ? typeof (resolvedInput as Record<string, unknown>)?.branch === "string"
          ? String((resolvedInput as Record<string, unknown>).branch)
          : "true"
        : undefined;

    node.output = {
      ok: true,
      nodeId: nextId,
      kind: node.kind,
      ...(decisionResult ? { branch: decisionResult } : {}),
      inputSummary: typeof resolvedInput === "object" && resolvedInput !== null
        ? Object.keys(resolvedInput as Record<string, unknown>)
        : typeof resolvedInput,
      executedAt: new Date().toISOString(),
    };
    node.error = undefined;
    node.status = "completed";
    node.finishedAt = new Date().toISOString();
    node.durationMs = Math.max(1, Date.now() - startedMs);

    // If decision node picked a branch, mark exclusive non-matching branch targets as skipped
    if (decisionResult) {
      const outgoing = s.edges.filter((e) => e.source === nextId && e.branch);
      for (const e of outgoing) {
        if (e.branch !== decisionResult && s.nodes[e.target]?.status === "pending") {
          s.nodes[e.target].status = "skipped";
        }
      }
    }

    s.timeline.push({
      step: s.timeline.length + 1,
      timestamp: node.finishedAt,
      nodeId: nextId,
      event: "executed",
      detail: `Executed "${node.title}" (${node.kind})${decisionResult ? ` -> branch=${decisionResult}` : ""}`,
    });

    const remaining = s.executionOrder.find((id) => {
      const st = s.nodes[id]?.status;
      return st === "pending" || st === "paused";
    });
    s.currentNodeId = remaining || null;
    s.status = remaining ? "running" : "completed";
    s.updatedAt = node.finishedAt;
    return s;
  }

  resumeFromNode(sessionId: string, nodeId: string, overrideInput?: unknown): WorkflowDebugSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Debug session not found: ${sessionId}`);
    if (!s.nodes[nodeId]) throw new Error(`Node not found in session: ${nodeId}`);

    const affected = collectDownstream(nodeId, s.edges);
    for (const id of affected) {
      const n = s.nodes[id];
      if (!n) continue;
      n.status = "pending";
      n.error = undefined;
      n.output = undefined;
    }
    if (overrideInput !== undefined) {
      s.mockInputs[nodeId] = overrideInput;
    }

    s.currentNodeId = nodeId;
    s.status = "running";
    const now = new Date().toISOString();
    s.timeline.push({
      step: s.timeline.length + 1,
      timestamp: now,
      nodeId,
      event: "resumed",
      detail: `Reset "${s.nodes[nodeId].title}" and ${affected.size - 1} downstream node(s) for resume`,
    });
    s.updatedAt = now;
    return s;
  }
}
