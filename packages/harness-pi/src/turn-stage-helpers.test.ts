import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { FileMutationRecord, SopActivationSummary, ToolTraceEvent } from "@chat-sop/sop-kernel";
import { buildSopActivationStepView, buildSopDetail, buildSopPreviewLines } from "./turn-sop-step.js";
import { TurnStreamDeltaEmitter } from "./turn-stream-delta.js";
import { TurnFileMutationCollector } from "./turn-file-mutations.js";
import { TurnToolLedger } from "./turn-tool-ledger.js";

const activation = (patch: Partial<SopActivationSummary>): SopActivationSummary =>
  ({ mode: "catalog", inhibitedCount: 0, coolingCount: 0, ...patch }) as unknown as SopActivationSummary;

// ---------------- turn-sop-step ----------------

test("sop step view: fast_path uses basename, zh/en detail", () => {
  const a = activation({ mode: "fast_path", inhibitedCount: 3, fastPathTarget: "/repo/src/app.tsx", durationMs: 0 });
  const zh = buildSopActivationStepView(a, true);
  assert.equal(zh.title, "单文件快车道 · app.tsx");
  assert.equal(zh.detail, "单文件快车道直达（0ms · 保留 3 条 [x] 硬护栏）");
  assert.equal(zh.outputPreview, undefined);
  const en = buildSopActivationStepView(a, false);
  assert.equal(en.title, "Single-file Fast-Path · app.tsx");
  assert.equal(en.detail, "Single-file Fast-Path (0ms · 3 [x] guards active)");
  assert.equal(buildSopActivationStepView(activation({ mode: "fast_path" }), true).title, "单文件快车道 · file");
});

test("sop preview lines: all five sections, cooling/check-req capped at 4", () => {
  const a = activation({
    mode: "matched",
    matchedMasterId: "dev-core",
    matchedMasterTitle: "Dev Core",
    gate: "strict",
    matchScore: 0.87,
    unitsCount: 2,
    fieldNotesCount: 4,
    units: [{ ref: "u1" }, { ref: "u2" }] as SopActivationSummary["units"],
    inhibitedTargets: ["legacy-spam-channel"],
    coolingTargets: ["a", "b", "c", "d", "e"],
    checkReqTargets: ["r1", "r2", "r3", "r4", "r5"],
  });
  assert.deepEqual(buildSopPreviewLines(a, true), [
    "Master: Dev Core [gate=strict]",
    "Units: u1, u2",
    "硬抑制 [x]: legacy-spam-channel",
    "冷却中 [~]: a / b / c / d",
    "前置门控 [!]: r1 / r2 / r3 / r4",
  ]);
  const view = buildSopActivationStepView(a, true);
  assert.equal(view.title, "SOP 稀疏激活 · dev-core");
  assert.equal(view.detail, "命中 dev-core (score 0.87 · 2 单元 · 4 条经验)");
  assert.equal(view.outputPreview?.split("\n").length, 5);
  assert.equal(buildSopActivationStepView(a, false).detail, "Matched dev-core (score 0.87 · 2 units · 4 notes)");
  assert.equal(buildSopPreviewLines(a, false)[2], "Inhibited [x]: legacy-spam-channel");
});

test("sop detail: catalog / sandbox fallbacks + default version", () => {
  const a = activation({ mode: "catalog", inhibitedCount: 2, coolingCount: 1 });
  assert.equal(buildSopDetail(a, true), "护栏就绪（2 条硬抑制 · 1 条冷却 · v0.3）");
  assert.equal(buildSopDetail(a, false), "Guardrails ready (2 inhibited · 1 cooling · v0.3)");
  assert.equal(buildSopActivationStepView(a, true).title, "SOP 避坑护栏嗅探");
  assert.equal(buildSopActivationStepView(a, false).title, "SOP guardrail check");
  const sandbox = activation({ mode: "offline", inhibitedCount: 5 });
  assert.equal(buildSopDetail(sandbox, true), "本地沙盒护栏（5 条硬抑制）");
  assert.equal(buildSopDetail(sandbox, false), "Local sandbox guardrails (5 inhibited)");
  assert.equal(buildSopActivationStepView(activation({ mode: "matched", matchedMasterId: "m" }), true).detail.includes("score - "), true);
});

// ---------------- turn-stream-delta ----------------

test("stream delta (no persona filter): passes through and emits deferred banner once before first delta", () => {
  const out: string[] = [];
  const em = new TurnStreamDeltaEmitter({ personaNeedsInit: false, emitDelta: (t) => out.push(t) });
  assert.equal(em.hasPersonaFilter, false);
  em.push("");
  assert.deepEqual(out, []);
  em.setFallbackBanner("BANNER ");
  em.push("hello");
  em.push(" world");
  assert.deepEqual(out, ["BANNER ", "hello", " world"]);
  // re-arm for a second fallback switch
  em.setFallbackBanner("B2 ");
  em.push("again");
  assert.deepEqual(out, ["BANNER ", "hello", " world", "B2 ", "again"]);
  // a pushed empty delta never consumes the banner
  em.setFallbackBanner("B3 ");
  em.push("");
  assert.equal(out.at(-1), "again");
  em.push("x");
  assert.equal(out.at(-2), "B3 ");
  assert.deepEqual(em.flush(), { remainingText: "", extractedRaw: null });
});

test("stream delta (persona init filter): strips hidden tag across chunks and survives flush", () => {
  const out: string[] = [];
  const em = new TurnStreamDeltaEmitter({ personaNeedsInit: true, emitDelta: (t) => out.push(t) });
  assert.equal(em.hasPersonaFilter, true);
  em.push("你好<perso");
  em.push('na_init>{"name":"A"}</persona_init>，世界');
  const joined = out.join("");
  assert.equal(joined, "你好，世界");
  const flushed = em.flush();
  assert.equal(flushed.extractedRaw, '{"name":"A"}');
  assert.equal(flushed.remainingText, "");
});

test("stream delta: flush emits held partial-tag text unless suppressed (aborted turn)", () => {
  const out: string[] = [];
  const em = new TurnStreamDeltaEmitter({ personaNeedsInit: true, emitDelta: (t) => out.push(t) });
  em.push("abc<persona"); // tail held back as possible tag prefix
  assert.equal(out.join(""), "abc");
  const flushed = em.flush({ emitRemaining: false });
  assert.equal(flushed.remainingText, "<persona");
  assert.equal(out.join(""), "abc");
  // banner routed through the filter (no tag content, so passes)
  const out2: string[] = [];
  const em2 = new TurnStreamDeltaEmitter({ personaNeedsInit: true, emitDelta: (t) => out2.push(t) });
  em2.setFallbackBanner("> banner\n\n");
  em2.push("body");
  assert.equal(out2.join(""), "> banner\n\nbody");
});

// ---------------- turn-file-mutations ----------------

test("file mutation collector: record dedupes by resolved path and normalizes to absolute", () => {
  const c = new TurnFileMutationCollector();
  const rel = path.join("sub", "a.ts");
  c.record({ path: rel, action: "modify" } as unknown as FileMutationRecord);
  assert.equal(c.hasCaptured(rel), true);
  assert.equal(c.hasCaptured(path.resolve(rel)), true);
  c.record({ path: path.resolve(rel), action: "modify" } as unknown as FileMutationRecord);
  c.record(null);
  c.record(undefined);
  c.record({ path: "" } as unknown as FileMutationRecord);
  const collected = c.collect();
  assert.equal(collected.length, 1);
  assert.equal(collected[0].path, path.resolve(rel));
});

test("file mutation collector: cli fallback scan skips non-mutating tools and relative paths, dedupes captured", () => {
  const c = new TurnFileMutationCollector();
  const absA = path.resolve("x", "a.ts");
  const absB = path.resolve("x", "b.ts");
  const absC = path.resolve("x", "c.ts");
  c.record({ path: absA, action: "modify" } as unknown as FileMutationRecord);
  const touchedArgs: Array<[string, string, string]> = [];
  const merged = c.collect({
    cliSource: "agy-acp",
    rawToolCalls: [
      { toolName: "read_file", paths: [absB] },
      { toolName: "write_file", paths: ["relative/ignored.ts", absA, absB] },
      { toolName: "run_command", paths: [absC] },
    ],
    createTouched: (abs, source, toolName) => {
      touchedArgs.push([abs, source, toolName]);
      if (abs === absC) return null; // kernel refused to build a record → not merged
      return { path: abs, action: "modify", source, toolName } as unknown as FileMutationRecord;
    },
  });
  assert.deepEqual(touchedArgs, [
    [absB, "agy-acp", "write_file"],
    [absC, "agy-acp", "run_command"],
  ]);
  assert.deepEqual(merged.map((m) => m.path), [absA, absB]);
  // without cliSource or rawToolCalls, only pre-image records are returned
  assert.deepEqual(c.collect({ rawToolCalls: [{ toolName: "write_file", paths: [absB] }] }).map((m) => m.path), [absA]);
});

// ---------------- turn-tool-ledger ----------------

test("tool ledger: audit/traces accumulate, timings and blocked marks are tracked independently", () => {
  const l = new TurnToolLedger();
  assert.equal(l.toolCallCount, 0);
  assert.equal(l.hasBlocked, false);
  l.recordAudit({ name: "read_file", status: "allowed", summary: "ok" });
  l.recordAudit({ name: "write_file", status: "blocked", summary: "deny" });
  l.trace({ name: "read_file", status: "error", durationMs: 12, summary: "boom" } as unknown as ToolTraceEvent);
  assert.equal(l.toolCallCount, 2);
  assert.equal(l.audit[1].status, "blocked");
  assert.equal(l.traces.length, 1);
  // unknown id → 0ms; known id → delta
  assert.equal(l.elapsedMs("nope", 1000), 0);
  l.markToolStart("t1", 1000);
  assert.equal(l.elapsedMs("t1", 1250), 250);
  // blocked marks
  l.markBlocked("t2");
  assert.equal(l.isBlocked("t2"), true);
  assert.equal(l.isBlocked("t1"), false);
  assert.equal(l.hasBlocked, true);
  // instances are isolated
  const other = new TurnToolLedger();
  assert.equal(other.hasBlocked, false);
  assert.equal(other.toolCallCount, 0);
});
