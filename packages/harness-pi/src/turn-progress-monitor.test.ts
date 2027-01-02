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

test("TurnProgressMonitor: 6 reads of different files under >80-char Windows prefix must NOT trip", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  const prefix =
    "C:\\Users\\13727\\AppData\\Roaming\\Tedcub\\data\\plugins\\blender-studio\\jobs\\ironman_mk3\\scripts\\";
  assert.ok(prefix.length > 85, "prefix should exceed old 80-char truncation cap");
  for (let i = 1; i <= 6; i++) {
    const tripped = m.recordToolResult({
      toolName: "read_file",
      detail: `${prefix}part_${i}_armor.py`,
      outputPreview: `def build_part_${i}(): pass`,
      isError: false,
    });
    assert.equal(tripped, null, `read #${i} of distinct file under long path must not trip`);
  }
});

test("TurnProgressMonitor: 6 paginated reads of same file (by line range OR distinct output) must NOT trip", () => {
  // Case A: distinct line ranges in detail
  const mRange = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  for (let i = 0; i < 6; i++) {
    const start = i * 200 + 1;
    const end = (i + 1) * 200;
    const tripped = mRange.recordToolResult({
      toolName: "read_file",
      detail: `…/ironman_mk3/build_v6.py (L${start}-${end})`,
      outputPreview: "",
      isError: false,
    });
    assert.equal(tripped, null, `paginated range read #${i + 1} must not trip`);
  }

  // Case B: same detail path without line range, but distinct non-empty outputPreview chunks
  const mContent = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  const chunks = [
    "L1-200: import bpy; def create_helmet(): ...",
    "L201-400: def create_chestplate(): ...",
    "L401-600: def create_pauldrons(): ...",
    "L601-800: def create_gauntlets(): ...",
    "L801-1000: def create_greaves(): ...",
    "L1001-1200: def assemble_mark3(): ...",
  ];
  for (let i = 0; i < chunks.length; i++) {
    const tripped = mContent.recordToolResult({
      toolName: "read_file",
      detail: "…/ironman_mk3/build_v6.py",
      outputPreview: chunks[i],
      isError: false,
    });
    assert.equal(tripped, null, `paginated content read #${i + 1} must not trip`);
  }
});

test("TurnProgressMonitor: bare placeholder detail ('…' / '...') does NOT trip repeat-target breaker", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  for (let i = 0; i < 5; i++) {
    const tripped = m.recordToolResult({
      toolName: "read_file",
      detail: "…",
      outputPreview: "",
      isError: false,
    });
    assert.equal(tripped, null);
  }
});

test("TurnProgressMonitor: 4 genuinely identical reads (same path, range, output) MUST still trip", () => {
  const m = new TurnProgressMonitor({ maxRepeatedReadTarget: 4, readOnlySpinWindow: 12 });
  let tripped = null;
  for (let i = 0; i < 4; i++) {
    tripped = m.recordToolResult({
      toolName: "read_file",
      detail: "…/ironman_mk3/build_v6.py (L1-200)",
      outputPreview: "import bpy\ndef build_helmet(): pass",
      isError: false,
    });
  }
  assert.ok(tripped, "4 truly identical reads must trip read_only_spin_loop");
  assert.equal(tripped!.kind, "read_only_spin_loop");
  assert.equal(tripped!.count, 4);
});
