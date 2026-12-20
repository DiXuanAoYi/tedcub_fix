import test from "node:test";
import assert from "node:assert/strict";
import {
  computeDiffSignature,
  createRangeAnnotation,
  formatAnnotationBatchPayload,
  formatRangeEditInstruction,
  formatRangeQuote,
  formatSingleLineQuote,
  getAnnotationRangeLabel,
  isMultiLineAnnotation,
  matchAnnotationsForRow,
  summarizeDiffRange,
  type DiffLineItem,
} from "./diff-annotations";

const SAMPLE_LINES: DiffLineItem[] = [
  { type: "context", oldLine: 10, newLine: 10, text: "function greet(name: string) {" },
  { type: "removed", oldLine: 11, text: "  return 'hi ' + name;" },
  { type: "added", newLine: 11, text: "  const clean = name.trim();" },
  { type: "added", newLine: 12, text: "  return `hello ${clean}`;" },
  { type: "context", oldLine: 12, newLine: 13, text: "}" },
];

test("summarizeDiffRange handles mixed added/removed multi-line selection", () => {
  const summary = summarizeDiffRange(SAMPLE_LINES, { start: 1, end: 3 });
  assert.ok(summary);
  assert.equal(summary.side, "mixed");
  assert.equal(summary.startLine, 11);
  assert.equal(summary.endLine, 12);
  assert.equal(summary.lineCount, 3);
  assert.equal(summary.rangeLabel, "L11–L12");
  assert.equal(
    summary.diffSnippet,
    [
      "-   return 'hi ' + name;",
      "+   const clean = name.trim();",
      "+   return `hello ${clean}`;",
    ].join("\n"),
  );
});

test("summarizeDiffRange handles removed-only selection", () => {
  const summary = summarizeDiffRange(SAMPLE_LINES, { start: 1, end: 1 });
  assert.ok(summary);
  assert.equal(summary.side, "old");
  assert.equal(summary.rangeLabel, "OLD L11");
  assert.equal(summary.lineCount, 1);
});

test("formatRangeQuote formats multi-line diff quote cleanly", () => {
  const quoted = formatRangeQuote("src/utils/greet.ts", SAMPLE_LINES, { start: 2, end: 4 }, false);
  assert.ok(quoted);
  assert.match(quoted, /关于 `greet\.ts:L11–L13`（共 3 行）：/);
  assert.match(quoted, /```diff/);
  assert.match(quoted, /\+   const clean = name\.trim\(\);/);
});

test("formatSingleLineQuote handles removed line with OLD prefix", () => {
  const quoted = formatSingleLineQuote("src/utils/greet.ts", SAMPLE_LINES[1], false);
  assert.match(quoted, /关于 `greet\.ts:OLD L11`：/);
  assert.match(quoted, /-   return 'hi ' \+ name;/);
});

test("createRangeAnnotation builds multi-line annotation anchored at endIdx", () => {
  const sig = computeDiffSignature(SAMPLE_LINES);
  const ann = createRangeAnnotation({
    filePath: "src/utils/greet.ts",
    lines: SAMPLE_LINES,
    bounds: { start: 3, end: 1 }, // intentionally reversed
    comment: "空字符串时应 fallback 到默认值",
    diffSignature: sig,
    id: "ann_test_1",
    createdAt: 1000,
  });
  assert.ok(ann);
  assert.equal(ann.startIdx, 1);
  assert.equal(ann.endIdx, 3);
  assert.equal(ann.lineCount, 3);
  assert.equal(ann.side, "mixed");
  assert.equal(getAnnotationRangeLabel(ann), "L11–L12");
  assert.equal(isMultiLineAnnotation(ann), true);

  // Should match at endIdx (3) on new side, not on earlier rows
  assert.equal(matchAnnotationsForRow([ann], 1, "old", 11, sig).length, 0);
  assert.equal(matchAnnotationsForRow([ann], 3, "new", 12, sig).length, 1);
});

test("formatAnnotationBatchPayload outputs both single-line and multi-line comments", () => {
  const sig = computeDiffSignature(SAMPLE_LINES);
  const single = createRangeAnnotation({
    filePath: "src/utils/greet.ts",
    lines: SAMPLE_LINES,
    bounds: { start: 1, end: 1 },
    comment: "确认这里不需要兼容旧签名",
    diffSignature: sig,
    id: "ann_1",
  });
  const multi = createRangeAnnotation({
    filePath: "src/utils/greet.ts",
    lines: SAMPLE_LINES,
    bounds: { start: 2, end: 3 },
    comment: "拆成独立 helper",
    diffSignature: sig,
    id: "ann_2",
  });
  assert.ok(single && multi);
  const payload = formatAnnotationBatchPayload("src/utils/greet.ts", [single, multi], false);
  assert.match(payload, /2 条 Diff 审查批注/);
  assert.match(payload, /`greet\.ts:OLD L11`/);
  assert.match(payload, /`greet\.ts:L11–L12`（当前代码，共 2 行）/);
  assert.match(payload, /```diff/);
});

test("formatRangeEditInstruction includes scoped edit directive", () => {
  const msg = formatRangeEditInstruction(
    "src/utils/greet.ts",
    SAMPLE_LINES,
    { start: 2, end: 3 },
    "加上非空判断",
    false,
  );
  assert.ok(msg);
  assert.match(msg, /请只修改 `src\/utils\/greet\.ts` 的 L11–L12（选区共 2 行）/);
  assert.match(msg, /加上非空判断/);
});
