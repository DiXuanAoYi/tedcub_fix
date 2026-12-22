import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNextStepPrompts,
  parseNextStepSuggestions,
  shouldSkipAutoNextSteps,
  sliceHeadTail,
} from "./next-step-suggestions.js";

test("buildNextStepPrompts carries trimmed summary, user prompt and changed files into a compact request", () => {
  const { systemPrompt, userPrompt } = buildNextStepPrompts({
    summary: "已把 maxTokens 调到 32768 并验证通过。",
    userPrompt: "把 max_tokens 调高",
    files: ["styles.css", "App.tsx"],
  });
  assert.match(systemPrompt, /JSON 数组/);
  assert.ok(systemPrompt.length < 220, "compact system prompt saves input tokens");
  assert.match(userPrompt, /Q: 把 max_tokens 调高/);
  assert.match(userPrompt, /已把 maxTokens 调到 32768/);
  assert.match(userPrompt, /Files: styles\.css, App\.tsx/);
  const en = buildNextStepPrompts({ summary: "done", isEn: true });
  assert.match(en.systemPrompt, /JSON array/);
  assert.match(en.userPrompt, /JSON array:/);
});

test("sliceHeadTail keeps both beginning and ending for long summaries", () => {
  const longText = `HEAD_ANCHOR ${"中".repeat(2000)} TAIL_ANCHOR`;
  const trimmed = sliceHeadTail(longText, 400, 1100);
  assert.ok(trimmed.length <= 1500);
  assert.ok(trimmed.startsWith("HEAD_ANCHOR"));
  assert.ok(trimmed.endsWith("TAIL_ANCHOR"));
  assert.ok(trimmed.includes("\n...\n"));
  assert.equal(sliceHeadTail("short text", 400, 1100), "short text");
});

test("shouldSkipAutoNextSteps skips short or trivial replies but keeps substantive ones", () => {
  assert.equal(shouldSkipAutoNextSteps(""), true);
  assert.equal(shouldSkipAutoNextSteps("好的！"), true);
  assert.equal(shouldSkipAutoNextSteps("Done."), true);
  assert.equal(shouldSkipAutoNextSteps("已完成修改。"), true);
  assert.equal(shouldSkipAutoNextSteps("a".repeat(80)), true);
  assert.equal(shouldSkipAutoNextSteps("a".repeat(130)), false);
});

test("parseNextStepSuggestions accepts a bare JSON array and caps at 3", () => {
  const raw = JSON.stringify([
    { label: "🧪 派 Verify 复查改动", prompt: "检查 styles.css 的改动" },
    { label: "📦 生成提交说明", prompt: "整理提交说明" },
    { label: "🔍 排查边界", prompt: "补充单元测试" },
    { label: "多出来的一条", prompt: "不应保留" },
  ]);
  const items = parseNextStepSuggestions(raw);
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.map((i) => i.id),
    ["smart-1", "smart-2", "smart-3"],
  );
  assert.equal(items[0].label, "🧪 派 Verify 复查改动");
  assert.equal(items[0].prompt, "检查 styles.css 的改动");
});

test("parseNextStepSuggestions strips code fences, leading prose and object wrappers", () => {
  const fenced = [
    "```json",
    JSON.stringify([
      { label: "A", prompt: "do a" },
      { label: "B", prompt: "do b" },
      { label: "C", prompt: "do c" },
    ]),
    "```",
  ].join("\n");
  assert.equal(parseNextStepSuggestions(fenced).length, 3);

  const proseWrapped = `好的，推荐如下：\n[{"label":"A","prompt":"do a"},{"label":"B","prompt":"do b"}]\n希望有帮助`;
  const two = parseNextStepSuggestions(proseWrapped);
  assert.equal(two.length, 2);
  assert.equal(two[1].label, "B");

  const objWrapped = JSON.stringify({
    items: [{ title: "T", instruction: "do t", }, { label: "L", text: "do l" }],
  });
  const wrapped = parseNextStepSuggestions(objWrapped);
  assert.equal(wrapped.length, 2);
  assert.equal(wrapped[0].label, "T");
  assert.equal(wrapped[0].prompt, "do t");
  assert.equal(wrapped[1].prompt, "do l");
});

test("parseNextStepSuggestions drops blank / duplicate entries and survives garbage", () => {
  const messy = JSON.stringify([
    { label: "", prompt: "no label" },
    { label: "Dup", prompt: "same prompt" },
    { label: "Dup 2", prompt: "SAME PROMPT" },
    { label: "Ok", prompt: "line1\nline2" },
  ]);
  const items = parseNextStepSuggestions(messy);
  assert.equal(items.length, 2);
  assert.equal(items[1].label, "Ok");
  assert.equal(items[1].prompt, "line1 line2");

  assert.deepEqual(parseNextStepSuggestions(""), []);
  assert.deepEqual(parseNextStepSuggestions("not json at all"), []);
  assert.deepEqual(parseNextStepSuggestions("[{\"label\":1}]"), []);
});
