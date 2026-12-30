import assert from "node:assert/strict";
import test from "node:test";
import type { WorkflowEdge, WorkflowNode } from "../api";
import {
  alignSelectedNodes,
  autoLayoutWorkflowGraph,
  buildDryRunTrace,
  copySubgraph,
  invertNodeSelection,
  normalizeRect,
  pasteSubgraph,
  selectNodesInMarquee,
} from "./workflow-canvas-ops";

const sampleNodes: WorkflowNode[] = [
  { id: "n1", kind: "trigger", title: "Start", x: 50, y: 100 },
  { id: "n2", kind: "decision", title: "Check", x: 320, y: 80, condition: "score > 80" },
  { id: "n3", kind: "browser_action", title: "Fetch", x: 600, y: 40, browserAction: "extract_markdown" },
  { id: "n4", kind: "output", title: "Done", x: 620, y: 240, disabled: true },
  { id: "note1", kind: "sticky_note", title: "Group", x: 40, y: 360 },
];

const sampleEdges: WorkflowEdge[] = [
  { id: "e1", source: "n1", target: "n2" },
  { id: "e2", source: "n2", target: "n3", branch: "true" },
  { id: "e3", source: "n2", target: "n4", branch: "false" },
];

test("marquee selection and invert selection work accurately", () => {
  const rect = normalizeRect({ x: 300, y: 20 }, { x: 40, y: 200 });
  const hits = selectNodesInMarquee(sampleNodes, rect);
  assert.deepEqual(hits, ["n1"]);

  const inverted = invertNodeSelection(sampleNodes, hits);
  assert.deepEqual(inverted, ["n2", "n3", "n4", "note1"]);
});

test("alignSelectedNodes aligns left and distributes evenly", () => {
  const aligned = alignSelectedNodes(sampleNodes, ["n1", "n2", "n3"], "left");
  assert.equal(aligned.find((n) => n.id === "n2")?.x, 50);
  assert.equal(aligned.find((n) => n.id === "n3")?.x, 50);
});

test("autoLayoutWorkflowGraph layers DAG without moving sticky notes", () => {
  const laid = autoLayoutWorkflowGraph(sampleNodes, sampleEdges, "LR");
  const n1 = laid.find((n) => n.id === "n1")!;
  const n2 = laid.find((n) => n.id === "n2")!;
  const n3 = laid.find((n) => n.id === "n3")!;
  const note = laid.find((n) => n.id === "note1")!;
  assert.ok(n1.x < n2.x && n2.x < n3.x);
  assert.equal(note.x, 40);
  assert.equal(note.y, 360);
});

test("copySubgraph and pasteSubgraph preserve internal edges with unique IDs", () => {
  const clip = copySubgraph(sampleNodes, sampleEdges, ["n1", "n2"]);
  assert.equal(clip.nodes.length, 2);
  assert.equal(clip.edges.length, 1);
  const pasted = pasteSubgraph(clip, new Set(sampleNodes.map((n) => n.id)));
  assert.equal(pasted.nodes.length, 2);
  assert.equal(pasted.edges.length, 1);
  assert.notEqual(pasted.nodes[0].id, "n1");
  assert.equal(pasted.edges[0].source, pasted.nodes[0].id);
  assert.equal(pasted.edges[0].target, pasted.nodes[1].id);
});

test("buildDryRunTrace follows chosen decision branch and marks disabled nodes", () => {
  const traceTrue = buildDryRunTrace(sampleNodes, sampleEdges, { n2: "true" });
  assert.deepEqual(traceTrue.map((s) => s.nodeId), ["n1", "n2", "n3"]);

  const traceFalse = buildDryRunTrace(sampleNodes, sampleEdges, { n2: "false" });
  assert.deepEqual(traceFalse.map((s) => s.nodeId), ["n1", "n2", "n4"]);
  assert.equal(traceFalse[2].skipped, true);
});
