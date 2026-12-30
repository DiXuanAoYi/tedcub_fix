import type { WorkflowEdge, WorkflowNode } from "../api";

export const WF_NODE_WIDTH = 224;
export const WF_NODE_HEIGHT = 104;

export interface RectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function normalizeRect(a: { x: number; y: number }, b: { x: number; y: number }): RectBox {
  return {
    x1: Math.min(a.x, b.x),
    y1: Math.min(a.y, b.y),
    x2: Math.max(a.x, b.x),
    y2: Math.max(a.y, b.y),
  };
}

export function getNodeDimensions(node: WorkflowNode): { width: number; height: number } {
  if (node.kind === "sticky_note") {
    return {
      width: Math.max(180, node.width || 280),
      height: Math.max(96, node.height || 160),
    };
  }
  return {
    width: node.width || WF_NODE_WIDTH,
    height: node.height || WF_NODE_HEIGHT,
  };
}

/**
 * Returns node IDs intersecting a world-space marquee selection rectangle.
 */
export function selectNodesInMarquee(nodes: WorkflowNode[], rect: RectBox): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    const { width, height } = getNodeDimensions(n);
    const nx1 = n.x;
    const ny1 = n.y;
    const nx2 = n.x + width;
    const ny2 = n.y + height;
    const intersects = nx1 <= rect.x2 && nx2 >= rect.x1 && ny1 <= rect.y2 && ny2 >= rect.y1;
    if (intersects) out.push(n.id);
  }
  return out;
}

export function invertNodeSelection(nodes: WorkflowNode[], selectedIds: Iterable<string>): string[] {
  const cur = new Set(selectedIds);
  return nodes.filter((n) => !cur.has(n.id)).map((n) => n.id);
}

export type AlignMode = "left" | "centerX" | "right" | "top" | "centerY" | "bottom" | "distributeH" | "distributeV";

export function alignSelectedNodes(
  nodes: WorkflowNode[],
  selectedIds: string[],
  mode: AlignMode,
): WorkflowNode[] {
  const set = new Set(selectedIds);
  const targets = nodes.filter((n) => set.has(n.id));
  if (targets.length < 2) return nodes;

  const updates = new Map<string, { x: number; y: number }>();

  if (mode === "left") {
    const minX = Math.min(...targets.map((n) => n.x));
    for (const n of targets) updates.set(n.id, { x: minX, y: n.y });
  } else if (mode === "right") {
    const maxR = Math.max(...targets.map((n) => n.x + getNodeDimensions(n).width));
    for (const n of targets) updates.set(n.id, { x: Math.round(maxR - getNodeDimensions(n).width), y: n.y });
  } else if (mode === "centerX") {
    const minX = Math.min(...targets.map((n) => n.x));
    const maxR = Math.max(...targets.map((n) => n.x + getNodeDimensions(n).width));
    const cx = (minX + maxR) / 2;
    for (const n of targets) updates.set(n.id, { x: Math.round(cx - getNodeDimensions(n).width / 2), y: n.y });
  } else if (mode === "top") {
    const minY = Math.min(...targets.map((n) => n.y));
    for (const n of targets) updates.set(n.id, { x: n.x, y: minY });
  } else if (mode === "bottom") {
    const maxB = Math.max(...targets.map((n) => n.y + getNodeDimensions(n).height));
    for (const n of targets) updates.set(n.id, { x: n.x, y: Math.round(maxB - getNodeDimensions(n).height) });
  } else if (mode === "centerY") {
    const minY = Math.min(...targets.map((n) => n.y));
    const maxB = Math.max(...targets.map((n) => n.y + getNodeDimensions(n).height));
    const cy = (minY + maxB) / 2;
    for (const n of targets) updates.set(n.id, { x: n.x, y: Math.round(cy - getNodeDimensions(n).height / 2) });
  } else if (mode === "distributeH" && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.x - b.x);
    const first = sorted[0].x;
    const last = sorted[sorted.length - 1].x;
    const step = (last - first) / (sorted.length - 1);
    sorted.forEach((n, idx) => {
      updates.set(n.id, { x: Math.round((first + step * idx) / 8) * 8, y: n.y });
    });
  } else if (mode === "distributeV" && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.y - b.y);
    const first = sorted[0].y;
    const last = sorted[sorted.length - 1].y;
    const step = (last - first) / (sorted.length - 1);
    sorted.forEach((n, idx) => {
      updates.set(n.id, { x: n.x, y: Math.round((first + step * idx) / 8) * 8 });
    });
  }

  return nodes.map((n) => {
    const next = updates.get(n.id);
    return next ? { ...n, x: Math.max(12, next.x), y: Math.max(12, next.y) } : n;
  });
}

/**
 * Layered topological DAG auto-layout (LR horizontal or TB vertical).
 * Sticky notes stay at their user-placed coordinates.
 */
export function autoLayoutWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  direction: "LR" | "TB" = "LR",
): WorkflowNode[] {
  const execNodes = nodes.filter((n) => n.kind !== "sticky_note");
  if (execNodes.length === 0) return nodes;

  const idSet = new Set(execNodes.map((n) => n.id));
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const n of execNodes) {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (!idSet.has(e.source) || !idSet.has(e.target) || e.source === e.target) continue;
    outgoing.get(e.source)!.push(e.target);
    incoming.get(e.target)!.push(e.source);
  }

  // Compute longest-path layer using Kahn-like relaxation (safe against cycles)
  const layer = new Map<string, number>();
  const inDeg = new Map<string, number>();
  for (const n of execNodes) {
    layer.set(n.id, 0);
    inDeg.set(n.id, incoming.get(n.id)!.length);
  }
  const queue: string[] = [];
  for (const n of execNodes) {
    if ((inDeg.get(n.id) || 0) === 0) queue.push(n.id);
  }
  const visited = new Set<string>();
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited.add(cur);
    const curLayer = layer.get(cur) || 0;
    for (const nxt of outgoing.get(cur) || []) {
      layer.set(nxt, Math.max(layer.get(nxt) || 0, curLayer + 1));
      const rem = (inDeg.get(nxt) || 1) - 1;
      inDeg.set(nxt, rem);
      if (rem === 0 && !visited.has(nxt)) queue.push(nxt);
    }
  }
  // Place any cycle members at the end
  let maxLayer = 0;
  for (const v of layer.values()) maxLayer = Math.max(maxLayer, v);
  for (const n of execNodes) {
    if (!visited.has(n.id)) {
      layer.set(n.id, maxLayer + 1);
    }
  }

  const buckets = new Map<number, WorkflowNode[]>();
  for (const n of execNodes) {
    const l = layer.get(n.id) || 0;
    const arr = buckets.get(l) || [];
    arr.push(n);
    buckets.set(l, arr);
  }

  const coords = new Map<string, { x: number; y: number }>();
  const sortedLayers = Array.from(buckets.keys()).sort((a, b) => a - b);
  const gapX = direction === "LR" ? 296 : 264;
  const gapY = direction === "LR" ? 148 : 164;

  for (const l of sortedLayers) {
    const list = buckets.get(l)!;
    // Preserve relative visual order inside each layer
    list.sort((a, b) => (direction === "LR" ? a.y - b.y : a.x - b.x));
    list.forEach((n, idx) => {
      if (direction === "LR") {
        coords.set(n.id, { x: 56 + l * gapX, y: 64 + idx * gapY });
      } else {
        coords.set(n.id, { x: 64 + idx * gapX, y: 56 + l * gapY });
      }
    });
  }

  return nodes.map((n) => {
    const c = coords.get(n.id);
    return c ? { ...n, x: c.x, y: c.y } : n;
  });
}

export interface SubgraphClipboard {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export function copySubgraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  selectedIds: string[],
): SubgraphClipboard {
  const set = new Set(selectedIds);
  return {
    nodes: nodes.filter((n) => set.has(n.id)).map((n) => ({ ...n })),
    edges: edges.filter((e) => set.has(e.source) && set.has(e.target)).map((e) => ({ ...e })),
  };
}

export function pasteSubgraph(
  clipboard: SubgraphClipboard,
  existingIds: Set<string>,
  offset = { x: 40, y: 40 },
): { nodes: WorkflowNode[]; edges: WorkflowEdge[]; newIds: string[] } {
  const idMap = new Map<string, string>();
  const newNodes: WorkflowNode[] = [];
  let seq = 1;
  for (const n of clipboard.nodes) {
    let candidate = `${n.id}_copy`;
    while (existingIds.has(candidate) || Array.from(idMap.values()).includes(candidate)) {
      seq += 1;
      candidate = `${n.id}_copy_${seq}`;
    }
    idMap.set(n.id, candidate);
    newNodes.push({
      ...n,
      id: candidate,
      x: Math.max(12, Math.round((n.x + offset.x) / 8) * 8),
      y: Math.max(12, Math.round((n.y + offset.y) / 8) * 8),
    });
  }
  const newEdges: WorkflowEdge[] = [];
  for (const e of clipboard.edges) {
    const src = idMap.get(e.source);
    const dst = idMap.get(e.target);
    if (!src || !dst) continue;
    newEdges.push({
      ...e,
      id: `edge_${src}_${dst}_${Math.random().toString(36).slice(2, 6)}`,
      source: src,
      target: dst,
    });
  }
  return {
    nodes: newNodes,
    edges: newEdges,
    newIds: newNodes.map((n) => n.id),
  };
}

export interface DryRunTraceStep {
  nodeId: string;
  title: string;
  kind: WorkflowNode["kind"];
  skipped: boolean;
  viaEdgeId?: string;
  branch?: WorkflowEdge["branch"];
  note: string;
}

/**
 * Deterministic zero-token Dry-Run simulator that traverses the playbook graph
 * from trigger/root nodes in topological order, respecting disabled flags.
 */
export function buildDryRunTrace(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  branchChoices?: Record<string, "true" | "false" | "fallback">,
): DryRunTraceStep[] {
  const execNodes = nodes.filter((n) => n.kind !== "sticky_note");
  const nodeMap = new Map(execNodes.map((n) => [n.id, n]));
  const inCount = new Map<string, number>();
  const outEdges = new Map<string, WorkflowEdge[]>();
  for (const n of execNodes) {
    inCount.set(n.id, 0);
    outEdges.set(n.id, []);
  }
  for (const e of edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    outEdges.get(e.source)!.push(e);
    inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
  }

  const roots = execNodes.filter((n) => n.kind === "trigger" || (inCount.get(n.id) || 0) === 0);
  const queue: Array<{ nodeId: string; viaEdgeId?: string; branch?: WorkflowEdge["branch"] }> =
    (roots.length > 0 ? roots : execNodes.slice(0, 1)).map((n) => ({ nodeId: n.id }));

  const visited = new Set<string>();
  const trace: DryRunTraceStep[] = [];

  while (queue.length > 0 && trace.length < 200) {
    const cur = queue.shift()!;
    if (visited.has(cur.nodeId)) continue;
    const node = nodeMap.get(cur.nodeId);
    if (!node) continue;
    visited.add(cur.nodeId);

    const skipped = Boolean(node.disabled);
    let note = skipped ? "已禁用 · 演练跳过" : `执行 ${node.kind}`;
    if (!skipped && node.kind === "http_request") {
      note = `${node.httpMethod || "GET"} ${node.httpUrl || "(未配置 URL)"}`;
    } else if (!skipped && node.kind === "browser_action") {
      note = `Browser:${node.browserAction || "navigate"} ${node.toolHint || ""}`.trim();
    } else if (!skipped && node.kind === "delay_timer") {
      note = `延时等待 ${node.delaySec || 5}s`;
    } else if (!skipped && node.kind === "decision") {
      const chosen = branchChoices?.[node.id] || "true";
      note = `条件评估 (${node.condition || "default"}) -> ${chosen.toUpperCase()}`;
    }

    trace.push({
      nodeId: node.id,
      title: node.title,
      kind: node.kind,
      skipped,
      viaEdgeId: cur.viaEdgeId,
      branch: cur.branch,
      note,
    });

    const nextEdges = outEdges.get(node.id) || [];
    if (node.kind === "decision" && nextEdges.length > 1) {
      const chosen = branchChoices?.[node.id] || "true";
      const matched = nextEdges.filter((e) => (e.branch || "default") === chosen);
      const follow = matched.length > 0 ? matched : nextEdges.slice(0, 1);
      for (const e of follow) {
        queue.push({ nodeId: e.target, viaEdgeId: e.id, branch: e.branch });
      }
    } else {
      for (const e of nextEdges) {
        queue.push({ nodeId: e.target, viaEdgeId: e.id, branch: e.branch });
      }
    }
  }

  return trace;
}
