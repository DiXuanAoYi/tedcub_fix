import assert from "node:assert/strict";
import test from "node:test";
import { classifyToolFaultLayer, TurnProgressMonitor } from "./turn-progress-monitor.js";

test("classifyToolFaultLayer: agent_protocol for schema/argument errors (no andon halt)", () => {
  const a = classifyToolFaultLayer("read_file", "unknown tool: read_file");
  assert.equal(a.layer, "agent_protocol");
  assert.equal(a.requiresAndonHalt, false);
  assert.match(a.suggestion, /Schema/);
});

test("classifyToolFaultLayer: harness_runtime for stale bridge state", () => {
  const a = classifyToolFaultLayer("agentlimb:click", "stale observation: element_token expired");
  assert.equal(a.layer, "harness_runtime");
  assert.equal(a.requiresAndonHalt, false);
});

test("classifyToolFaultLayer: host_capability for permission walls (andon halt)", () => {
  const a = classifyToolFaultLayer("run_command", "permission denied: EACCES on /usr/bin/foo");
  assert.equal(a.layer, "host_capability");
  assert.equal(a.requiresAndonHalt, true);
});

test("classifyToolFaultLayer: external_target for 429 / captcha (andon halt)", () => {
  const a = classifyToolFaultLayer("read_page", "HTTP 429 Too Many Requests — captcha required");
  assert.equal(a.layer, "external_target");
  assert.equal(a.requiresAndonHalt, true);
});

test("classifyToolFaultLayer: structured [target_page] tag wins over heuristics", () => {
  const a = classifyToolFaultLayer("agentlimb:navigate", "[target_page] block page displayed");
  assert.equal(a.layer, "external_target");
  assert.equal(a.requiresAndonHalt, true);
});

test("classifyToolFaultLayer: unknown plain error falls back to harness_runtime", () => {
  const a = classifyToolFaultLayer("mystery_tool", "something odd happened");
  assert.equal(a.layer, "harness_runtime");
  assert.equal(a.requiresAndonHalt, false);
});

test("TurnProgressMonitor: repeated identical error trips with fault layer + counts", () => {
  const m = new TurnProgressMonitor({ maxConsecutiveSameError: 3, pollingSpinWindow: 10 });
  let tripped = null;
  for (let i = 0; i < 3; i++) {
    tripped = m.recordToolResult({
      toolName: "read_page",
      detail: "https://example.com/a",
      outputPreview: "HTTP 403 Forbidden",
      isError: true,
    });
  }
  assert.ok(tripped, "should trip on 3rd identical error");
  assert.equal(tripped!.kind, "repeated_error_loop");
  assert.equal(tripped!.faultLayer, "external_target");
  assert.equal(tripped!.requiresAndonHalt, true);
  assert.equal(tripped!.count, 3);
  const snap = m.getSnapshot();
  assert.equal(snap.faultLayerCounts.external_target, 3);
  assert.equal(snap.lastFaultAttribution?.layer, "external_target");
});

test("TurnProgressMonitor: success resets error streak (no trip)", () => {
  const m = new TurnProgressMonitor({ maxConsecutiveSameError: 3 });
  m.recordToolResult({ toolName: "read_page", outputPreview: "nope", isError: true });
  m.recordToolResult({ toolName: "read_page", outputPreview: "nope", isError: true });
  m.recordToolResult({ toolName: "write_file", detail: "a.txt", outputPreview: "ok", isError: false });
  const trip = m.recordToolResult({ toolName: "read_page", outputPreview: "nope", isError: true });
  assert.equal(trip, null);
});

test("TurnProgressMonitor: pure wait spin trips polling_spin_loop with andon halt", () => {
  const m = new TurnProgressMonitor({ pollingSpinWindow: 8 });
  let tripped = null;
  for (let i = 0; i < 12 && !tripped; i++) {
    tripped = m.recordToolResult({
      toolName: "wait",
      detail: "60s",
      outputPreview: "waited",
      isError: false,
    });
  }
  assert.ok(tripped, "should trip on wait-only spin");
  assert.equal(tripped!.kind, "polling_spin_loop");
  assert.equal(tripped!.faultLayer, "harness_runtime");
  assert.equal(tripped!.requiresAndonHalt, true);
});
