import assert from "node:assert/strict";
import test from "node:test";
import { parseGoalSlashArgs, slashCommandPlugin } from "./slash-command-plugin";

test("slashCommandPlugin includes executable /goal suggestion", () => {
  const suggestions = slashCommandPlugin.getSuggestions("goal", {} as never);
  const goal = suggestions.find((s) => s.id === "slash:/goal");
  if (!goal) {
    assert.fail("expected slash:/goal suggestion");
  }
  assert.equal(goal.label, "/goal · 长程目标自动续跑控制");
  assert.equal(goal.badge, "执行");
  assert.equal(goal.insertText, "/goal ");
});

test("parseGoalSlashArgs handles control keywords, maxHops range, and objectives", () => {
  assert.deepEqual(parseGoalSlashArgs(""), { kind: "status" });
  assert.deepEqual(parseGoalSlashArgs("  STATUS "), { kind: "status" });
  assert.deepEqual(parseGoalSlashArgs("off"), { kind: "off" });
  assert.deepEqual(parseGoalSlashArgs("stop"), { kind: "off" });
  assert.deepEqual(parseGoalSlashArgs("pause"), { kind: "pause" });
  assert.deepEqual(parseGoalSlashArgs("on"), { kind: "on" });
  assert.deepEqual(parseGoalSlashArgs("resume"), { kind: "on" });
  assert.deepEqual(parseGoalSlashArgs("reset"), { kind: "reset" });
  assert.deepEqual(parseGoalSlashArgs("10"), { kind: "maxHops", maxHops: 10 });
  assert.deepEqual(parseGoalSlashArgs("1"), { kind: "maxHops", maxHops: 1 });
  assert.deepEqual(parseGoalSlashArgs("20"), { kind: "maxHops", maxHops: 20 });
  assert.deepEqual(parseGoalSlashArgs("0"), { kind: "invalidMaxHops", value: 0 });
  assert.deepEqual(parseGoalSlashArgs("25"), { kind: "invalidMaxHops", value: 25 });
  assert.deepEqual(parseGoalSlashArgs("完成端到端回归测试并修复所有失败"), {
    kind: "objective",
    objective: "完成端到端回归测试并修复所有失败",
  });
});
