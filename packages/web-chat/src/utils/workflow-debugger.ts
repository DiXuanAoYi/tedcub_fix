export type DebugNodeStatus = "pending" | "running" | "paused" | "success" | "error" | "skipped";

export interface DebugNodeTrace {
  nodeId: string;
  status: DebugNodeStatus;
  inputSnapshot?: string;
  outputSnapshot?: string;
  error?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface NodeIoDiffLine {
  kind: "same" | "added" | "removed";
  text: string;
}

export function computeNodeIoDiff(inputText = "", outputText = ""): NodeIoDiffLine[] {
  const inLines = inputText ? inputText.split(/\r?\n/) : [];
  const outLines = outputText ? outputText.split(/\r?\n/) : [];
  const inSet = new Set(inLines);
  const outSet = new Set(outLines);
  const diff: NodeIoDiffLine[] = [];

  for (const line of inLines) {
    if (!outSet.has(line)) {
      diff.push({ kind: "removed", text: line });
    } else {
      diff.push({ kind: "same", text: line });
    }
  }
  for (const line of outLines) {
    if (!inSet.has(line)) {
      diff.push({ kind: "added", text: line });
    }
  }
  return diff;
}

export function computeRetrySubgraph(
  nodeIds: readonly string[],
  edges: ReadonlyArray<{ source: string; target: string }>,
  startNodeId: string,
): string[] {
  const valid = new Set(nodeIds);
  if (!valid.has(startNodeId)) return [];

  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (!valid.has(e.source) || !valid.has(e.target)) continue;
    const list = adj.get(e.source) || [];
    list.push(e.target);
    adj.set(e.source, list);
  }

  const visited = new Set<string>();
  const order: string[] = [];
  const queue: string[] = [startNodeId];
  visited.add(startNodeId);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    const nexts = adj.get(cur) || [];
    for (const nxt of nexts) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }
  return order;
}

export function toggleBreakpoint(current: ReadonlySet<string>, nodeId: string): Set<string> {
  const next = new Set(current);
  if (next.has(nodeId)) next.delete(nodeId);
  else next.add(nodeId);
  return next;
}
