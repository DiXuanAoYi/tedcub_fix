import test from "node:test";
import assert from "node:assert/strict";
import {
  compileRecordedStepsToWorkflow,
  sanitizeRecordedSteps,
  type RecordedBrowserStep,
} from "./workflow-recorder";
import {
  computeNodeIoDiff,
  computeRetrySubgraph,
  toggleBreakpoint,
} from "./workflow-debugger";

test("sanitizeRecordedSteps coalesces duplicate navigations and repeated inputs on same selector", () => {
  const steps: RecordedBrowserStep[] = [
    { id: "1", kind: "navigate", timestamp: 1, url: "https://example.com" },
    { id: "2", kind: "navigate", timestamp: 2, url: "https://example.com" },
    { id: "3", kind: "input", timestamp: 3, selector: "#q", value: "a" },
    { id: "4", kind: "input", timestamp: 4, selector: "#q", value: "abc" },
    { id: "5", kind: "click", timestamp: 5, selector: "#submit" },
  ];
  const cleaned = sanitizeRecordedSteps(steps);
  assert.equal(cleaned.length, 3);
  assert.equal(cleaned[1].value, "abc");
});

test("compileRecordedStepsToWorkflow builds valid connected trigger->steps->output graph", () => {
  const draft = compileRecordedStepsToWorkflow("Price Check", [
    { id: "1", kind: "navigate", timestamp: 1, url: "https://shop.example.com" },
    { id: "2", kind: "extract", timestamp: 2, selector: ".price" },
  ]);
  assert.equal(draft.name, "Price Check");
  assert.equal(draft.nodes.length, 4); // trigger + 2 steps + output
  assert.equal(draft.edges.length, 3);
  assert.equal(draft.nodes[0].type, "trigger");
  assert.equal(draft.nodes[2].type, "agent");
  assert.equal(draft.nodes[3].type, "output");
});

test("computeRetrySubgraph returns only failed node and its downstream dependents", () => {
  const nodes = ["a", "b", "c", "d", "e"];
  const edges = [
    { source: "a", target: "b" },
    { source: "b", target: "c" },
    { source: "c", target: "d" },
    { source: "a", target: "e" },
  ];
  const retry = computeRetrySubgraph(nodes, edges, "c");
  assert.deepEqual(retry, ["c", "d"]);
});

test("computeNodeIoDiff highlights added and removed lines", () => {
  const diff = computeNodeIoDiff("line1\nold", "line1\nnew");
  assert.ok(diff.some((d) => d.kind === "removed" && d.text === "old"));
  assert.ok(diff.some((d) => d.kind === "added" && d.text === "new"));
  assert.ok(diff.some((d) => d.kind === "same" && d.text === "line1"));
});

test("toggleBreakpoint adds and removes node IDs immutably", () => {
  const s0 = new Set<string>();
  const s1 = toggleBreakpoint(s0, "n1");
  assert.equal(s0.size, 0);
  assert.equal(s1.has("n1"), true);
  const s2 = toggleBreakpoint(s1, "n1");
  assert.equal(s2.has("n1"), false);
});
