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

test("TurnProgressMonitor: repeated read of same file with zero writes trips read_only_spin_loop", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  let tripped = null;
  for (let i = 0; i < 4; i++) {
    tripped = m.recordToolResult({
      toolName: "read_file",
      detail: "src/engine.ts",
      outputPreview: "line 1..200",
      isError: false,
    });
  }
  assert.ok(tripped, "should trip on 4th repeated read of same target");
  assert.equal(tripped!.kind, "read_only_spin_loop");
  assert.equal(tripped!.count, 4);
});

test("TurnProgressMonitor: write_file resets read-only streak", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  for (let i = 0; i < 3; i++) {
    m.recordToolResult({ toolName: "read_file", detail: "src/engine.ts", isError: false });
  }
  m.recordToolResult({ toolName: "edit_file", detail: "src/engine.ts", isError: false });
  const trip = m.recordToolResult({ toolName: "read_file", detail: "src/engine.ts", isError: false });
  assert.equal(trip, null);
});

test("TurnProgressMonitor: reading distinct files does not falsely trip read_only_spin_loop", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  let tripped = null;
  for (let i = 0; i < 20; i++) {
    tripped = m.recordToolResult({
      toolName: "read_file",
      detail: `src/module_${i}.ts`,
      outputPreview: `content ${i}`,
      isError: false,
    });
    assert.equal(tripped, null);
  }
});

test("TurnProgressMonitor: stagnant read-only window with heavy repeats trips read_only_spin_loop", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 5, readOnlySpinWindow: 10 });
  let tripped = null;
  for (let i = 0; i < 10 && !tripped; i++) {
    tripped = m.recordToolResult({
      toolName: "read_file",
      detail: `src/file_${i % 4}.ts`,
      outputPreview: "content",
      isError: false,
    });
  }
  assert.ok(tripped, "should trip when 10 reads cover only 4 unique files");
  assert.equal(tripped!.kind, "read_only_spin_loop");
});
