import assert from "node:assert/strict";
import test from "node:test";
import { isHighNoiseObservationTool, SensoryMembraneFilter } from "./sensory-membrane.js";
import {
  buildInTurnRolloverBaton,
  dehydrateStaleObservationToolResults,
  evictStaleImageFrames,
  evictStaleImageFramesWithStats,
  InTurnWatermark,
} from "./turn-watermark.js";

type Msg = { role?: string; toolName?: string; content?: unknown };

const imgPart = (bytes: number) => ({
  type: "image",
  mimeType: "image/png",
  data: "A".repeat(bytes),
});

test("evictStaleImageFrames: keeps latest 2 images, replaces older frames with text stubs", () => {
  const messages: Msg[] = [
    { role: "user", content: [{ type: "text", text: "look" }, imgPart(400)] },
    { role: "user", content: [imgPart(400)] },
    { role: "user", content: [imgPart(400)] },
    { role: "user", content: [imgPart(400)] },
  ];
  const { messages: out, stats } = evictStaleImageFramesWithStats(messages, 2);
  assert.equal(stats.totalImagesSeen, 4);
  assert.equal(stats.evictedImages, 2);
  assert.equal(stats.retainedImages, 2);
  assert.ok(stats.bytesSaved > 0);
  assert.ok(stats.estimatedTokensSaved >= 2 * 1024);

  // first two messages' images became stubs, last two untouched
  const part0 = (out[0].content as Array<Record<string, unknown>>)[1];
  assert.equal(part0.type, "text");
  assert.match(String(part0.text), /\[Tedcub Image Frame Evicted\] #1/);
  assert.equal((out[1].content as Array<Record<string, unknown>>)[0].type, "text");
  assert.equal((out[2].content as Array<Record<string, unknown>>)[0].type, "image");
  assert.equal((out[3].content as Array<Record<string, unknown>>)[0].type, "image");
  // input messages are not mutated
  assert.equal((messages[0].content as Array<Record<string, unknown>>)[1].type, "image");
});

test("evictStaleImageFrames: no-op when at or below cap", () => {
  const messages: Msg[] = [
    { role: "user", content: [imgPart(80)] },
    { role: "user", content: [imgPart(80)] },
  ];
  const res = evictStaleImageFramesWithStats(messages, 2);
  assert.equal(res.messages, messages);
  assert.equal(res.stats.evictedImages, 0);
  assert.equal(res.stats.bytesSaved, 0);
  assert.equal(evictStaleImageFrames(messages, 2), messages);
});

test("dehydrateStaleObservationToolResults: older observation outputs → Membrane capsule, latest 2 raw", () => {
  const bigPage = JSON.stringify({
    title: "Example",
    url: "https://example.com",
    elements: Array.from({ length: 60 }, (_, i) => ({
      ref: `r${i}`,
      role: "button",
      label: `Button number ${i} with a fairly long descriptive label`,
    })),
  });
  const messages: Msg[] = [
    { role: "toolResult", toolName: "read_page", content: bigPage },
    { role: "toolResult", toolName: "read_page", content: bigPage.replace("Example", "Example 2") },
    { role: "toolResult", toolName: "read_page", content: bigPage },
    { role: "toolResult", toolName: "read_page", content: bigPage },
  ];
  const out = dehydrateStaleObservationToolResults(messages, 2);
  for (const i of [0, 1]) {
    const content = out[i].content as Array<{ type: string; text: string }>;
    assert.equal(content.length, 1);
    assert.equal(content[0].type, "text");
    assert.match(content[0].text, /^\[Membrane\] tool=read_page/);
  }
  // recent 2 untouched (same raw string)
  assert.equal(out[2].content, bigPage);
  assert.equal(out[3].content, bigPage);
  // original array untouched
  assert.equal(messages[0].content, bigPage);
});

test("dehydrateStaleObservationToolResults: never touches file reads or small outputs", () => {
  const codeBody = "x".repeat(5000);
  const messages: Msg[] = [
    { role: "toolResult", toolName: "read_file", content: codeBody },
    { role: "toolResult", toolName: "read_file", content: codeBody },
    { role: "toolResult", toolName: "read_file", content: codeBody },
    { role: "toolResult", toolName: "read_page", content: "short" },
    { role: "toolResult", toolName: "read_page", content: "short" },
    { role: "toolResult", toolName: "read_page", content: "short" },
  ];
  const out = dehydrateStaleObservationToolResults(messages, 2);
  assert.equal(out, messages);
});

test("isHighNoiseObservationTool scope boundary", () => {
  assert.equal(isHighNoiseObservationTool("read_page"), true);
  assert.equal(isHighNoiseObservationTool("agentlimb:tabs_context"), true);
  assert.equal(isHighNoiseObservationTool("cua-driver:get_window_state"), true);
  assert.equal(isHighNoiseObservationTool("read_file"), false);
  assert.equal(isHighNoiseObservationTool("bash"), false);
});

test("SensoryMembraneFilter: second identical frame reports UNCHANGED_STATE", () => {
  const filter = new SensoryMembraneFilter();
  const frame = JSON.stringify({
    title: "Panel",
    url: "https://example.com/a",
    elements: [
      { ref: "1", role: "button", label: "Save" },
      { ref: "2", role: "textbox", label: "Name", value: "abc" },
      // padding nodes so the raw snapshot is realistically verbose (capsule must be smaller)
      ...Array.from({ length: 80 }, (_, i) => ({ ref: `n${i}`, role: "generic", label: `decorative node ${i}` })),
    ],
  });
  const first = filter.dehydrate({ toolName: "read_page", rawObservation: frame, scopeKey: "tab-1" });
  assert.equal(first.delta.hasPrevious, false);
  assert.equal(first.delta.summary, "initial_frame");

  const second = filter.dehydrate({ toolName: "read_page", rawObservation: frame, scopeKey: "tab-1" });
  assert.equal(second.delta.hasPrevious, true);
  assert.equal(second.delta.unchanged, true);
  assert.match(second.capsule, /UNCHANGED_STATE/);
  assert.ok(second.metrics.dehydratedChars < second.metrics.rawChars);
});

test("SensoryMembraneFilter: value/url changes surface as delta", () => {
  const filter = new SensoryMembraneFilter();
  const mk = (url: string, value: string) =>
    JSON.stringify({
      title: "Panel",
      url,
      elements: [{ ref: "2", role: "textbox", label: "Name", value }],
    });
  filter.dehydrate({ toolName: "read_page", rawObservation: mk("https://example.com/a", "abc"), scopeKey: "tab-1" });
  const res = filter.dehydrate({
    toolName: "read_page",
    rawObservation: mk("https://example.com/b", "xyz"),
    scopeKey: "tab-1",
  });
  assert.equal(res.delta.unchanged, false);
  assert.ok(res.delta.changed.some((c) => c.includes("url:")));
  assert.ok(res.delta.changed.some((c) => c.includes('"abc" -> "xyz"')));
});

test("SensoryMembraneFilter: text-format observation (AX-like lines) extracts controls and alerts", () => {
  const filter = new SensoryMembraneFilter();
  const text = [
    'title: Settings',
    'app: com.example.app',
    '[ref=101] AXButton "Save"',
    '[ref=102] AXTextField "Search"',
    'error: request failed with 500',
  ].join("\n");
  const res = filter.dehydrate({ toolName: "get_window_state", rawObservation: text, scopeKey: "win-1" });
  assert.match(res.compactBody, /^\[Membrane\] tool=get_window_state \| app=com\.example\.app \| title="Settings"/);
  assert.match(res.compactBody, /Controls: 101 AXButton "Save" ; 102 AXTextField "Search"/);
  assert.match(res.compactBody, /Alerts: error: request failed with 500/);
});

test("InTurnWatermark: soft watermark fires once at ~75% before hard rollover", () => {
  const wm = new InTurnWatermark(1000, "", 6, 0.75);
  assert.equal(wm.softLimit, 750);
  wm.add(700 * 3.5);
  assert.equal(wm.shouldWarnSoft(0, 4), false);
  wm.add(100 * 3.5); // ~800 tokens >= 750 softLimit
  assert.equal(wm.shouldWarnSoft(0, 4), true);
  assert.equal(wm.isSoftWarned(), true);
  assert.equal(wm.shouldWarnSoft(0, 5), false, "soft warning must fire only once");
  assert.equal(wm.shouldRotate(0, 6), false, "hard rollover not reached yet");
  wm.add(250 * 3.5); // ~1050 tokens >= 1000 limit
  assert.equal(wm.shouldRotate(0, 6), true);
});

test("buildInTurnRolloverBaton: preserves line ranges, repeat counts, and write-back priority warning", () => {
  const baton = buildInTurnRolloverBaton({
    steps: [
      { kind: "tool", title: "读取文件", detail: "a.ts", outputPreview: "const x = 1;", state: "done" },
      { kind: "tool", title: "读取文件", detail: "a.ts", outputPreview: "const y = 2;", state: "done" },
      { kind: "tool", title: "读取文件", detail: "b.ts", outputPreview: "export {}", state: "done" },
      { kind: "tool", title: "读取文件", detail: "c.ts", outputPreview: "fn()", state: "done" },
    ],
    rawToolCalls: [
      { toolName: "read_file", paths: ["a.ts"], rawInput: { StartLine: 1, EndLine: 200 } },
      { toolName: "read_file", paths: ["a.ts"], rawInput: { StartLine: 201, EndLine: 400 } },
      { toolName: "read_file", paths: ["b.ts"], rawInput: { StartLine: 1, EndLine: 120 } },
      { toolName: "read_file", paths: ["c.ts"] },
    ],
    isZh: true,
    mode: "continue",
    softWatermarkReached: true,
  });
  assert.match(baton, /落盘优先提醒/);
  assert.match(baton, /a\.ts \[L1-L200, L201-L400\] ×2/);
  assert.match(baton, /b\.ts \[L1-L120\]/);
  assert.ok(baton.indexOf("a.ts") < baton.indexOf("b.ts"), "repeatedly-read files should be sorted first");
});
