import assert from "node:assert/strict";
import test from "node:test";
import type { InteractiveQuestion } from "../api";
import { optionLetterAt, resolveReferencedOptions } from "./InteractivePromptTray";

const question: InteractiveQuestion = {
  id: "q1",
  question: "选择哪个方案？",
  kind: "single",
  options: [
    { id: "a", label: "保留默认端口" },
    { id: "b", label: "改为 8080 端口" },
    { id: "c", label: "取消本次操作" },
    { id: "d", label: "先查看当前配置" },
  ],
};

const letters = (text: string) => resolveReferencedOptions(question, text).map((r) => r.letter);

test("option letters map to their option labels in display order", () => {
  assert.equal(optionLetterAt(0), "A");
  assert.equal(optionLetterAt(25), "Z");
  assert.deepEqual(resolveReferencedOptions(question, "A"), [{ letter: "A", label: "保留默认端口" }]);
});

test("custom replies recognize single, Chinese-prefixed, combined and annotated letter references", () => {
  assert.deepEqual(letters("选B"), ["B"]);
  assert.deepEqual(letters("A和C"), ["A", "C"]);
  assert.deepEqual(letters("选择方案 A、C"), ["A", "C"]);
  assert.deepEqual(letters("B，但把端口改成 8080"), ["B"]);
  assert.deepEqual(letters("选b和d"), ["B", "D"], "lowercase references are accepted");
  assert.deepEqual(letters("B / C"), ["B", "C"]);
  assert.deepEqual(
    resolveReferencedOptions(question, "B，但把端口改成 8080"),
    [{ letter: "B", label: "改为 8080 端口" }],
  );
});

test("letter references are de-duplicated, bounded to real options, and ignore ordinary words", () => {
  assert.deepEqual(letters("A 和 A 和 B"), ["A", "B"]);
  assert.deepEqual(letters("E、F"), [], "letters beyond the option count are not mapped");
  assert.deepEqual(letters("我要AC结合，A为主"), ["A", "C"], "compact option combinations are mapped");
  assert.deepEqual(letters("about"), [], "letters inside an English word are not mapped");
  assert.deepEqual(letters("all good"), [], "ordinary English words do not produce references");
  assert.deepEqual(letters(""), []);
  assert.deepEqual(letters("   "), []);
  assert.deepEqual(resolveReferencedOptions({ ...question, options: [] }, "A"), []);
});
