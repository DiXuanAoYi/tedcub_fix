import assert from "node:assert/strict";
import test from "node:test";
import type { RoomGoalState, TaskPlanStep } from "@chat-sop/sop-kernel";
import { finalizePlanOnTurnComplete } from "./plan-parser.js";
import {
  buildGoalContinuationNotice,
  buildGoalContinuationPrompt,
  buildGoalPausedNotice,
  clampGoalMaxHops,
  DEFAULT_GOAL_MAX_HOPS,
  evaluateTurnContinuation,
  isLikelyAwaitingUserDecision,
  normalizeRoomGoalState,
  type TurnContinuationEvalInput,
} from "./turn-continuation.js";

function makeGoal(overrides: Partial<RoomGoalState> = {}): RoomGoalState {
  return normalizeRoomGoalState(
    {
      autoContinue: true,
      status: "idle",
      maxHops: 6,
      hopsUsed: 0,
      stagnantHops: 0,
      ...overrides,
    },
    "2026-12-22T00:00:00.000Z",
  );
}

function makeInput(overrides: Partial<TurnContinuationEvalInput> = {}): TurnContinuationEvalInput {
  return {
    goalState: makeGoal(),
    plan: [
      { id: "1", title: "定位根因", status: "done" },
      { id: "2", title: "实现修复", status: "in_progress" },
      { id: "3", title: "运行单测", status: "pending" },
    ],
    assistantText: "已完成第一步定位，准备继续实现。",
    userText: "帮我把 P0/P1/P2 全部修完",
    completedToolsCount: 2,
    fileMutationsCount: 1,
    hasInteractivePrompt: false,
    wasAborted: false,
    signalAborted: false,
    hasError: false,
    outputTruncated: false,
    isDemoMode: false,
    alreadyHasActiveGoalSchedule: false,
    isContinuationHop: false,
    ...overrides,
  };
}

test("clampGoalMaxHops and normalizeRoomGoalState enforce bounds and defaults", () => {
  assert.equal(clampGoalMaxHops(undefined), DEFAULT_GOAL_MAX_HOPS);
  assert.equal(clampGoalMaxHops(0), 1);
  assert.equal(clampGoalMaxHops(99), 20);
  assert.equal(clampGoalMaxHops(7.6), 8);

  const norm = normalizeRoomGoalState({
    autoContinue: true,
    status: "bogus" as RoomGoalState["status"],
    maxHops: 5,
    hopsUsed: 12,
    stagnantHops: -3,
  });
  assert.equal(norm.status, "idle");
  assert.equal(norm.maxHops, 5);
  assert.equal(norm.hopsUsed, 5);
  assert.equal(norm.stagnantHops, 0);
});

test("evaluateTurnContinuation skips when disabled, demo, errored, truncated, or already scheduled", () => {
  assert.equal(
    evaluateTurnContinuation(makeInput({ goalState: makeGoal({ autoContinue: false }) })).action,
    "skip",
  );
  assert.equal(evaluateTurnContinuation(makeInput({ isDemoMode: true })).action, "skip");
  assert.equal(evaluateTurnContinuation(makeInput({ hasError: true })).action, "skip");
  assert.equal(evaluateTurnContinuation(makeInput({ outputTruncated: true })).action, "skip");
  assert.equal(
    evaluateTurnContinuation(makeInput({ alreadyHasActiveGoalSchedule: true })).action,
    "skip",
  );
});

test("evaluateTurnContinuation continues on unfinished plan steps even if assistant asks timidly", () => {
  const decision = evaluateTurnContinuation(
    makeInput({ assistantText: "已完成第一步定位，要不要继续？" }),
  );
  assert.equal(decision.action, "continue");
  if (decision.action !== "continue") return;
  assert.equal(decision.nextHop, 1);
  assert.equal(decision.maxHops, 6);
  assert.equal(decision.remainingSteps, 2);
  assert.equal(decision.reason, "unfinished_plan_steps");
  assert.equal(decision.nextGoalState.status, "active");
  assert.equal(decision.nextGoalState.hopsUsed, 1);
});

test("evaluateTurnContinuation distinguishes genuine high-risk/decision pauses from timid continue prompts", () => {
  assert.equal(
    isLikelyAwaitingUserDecision({
      assistantText: "改动已全部通过测试，要不要继续？",
      hasInteractivePrompt: false,
    }),
    false,
  );
  assert.equal(
    isLikelyAwaitingUserDecision({
      assistantText: "单测已全部通过，是否需要我提交并 git push 到 origin/main？",
      hasInteractivePrompt: false,
    }),
    true,
  );
  assert.equal(
    isLikelyAwaitingUserDecision({
      assistantText: "请选择方案 A 或 B：你倾向哪个方案？",
      hasInteractivePrompt: false,
    }),
    true,
  );

  const decision = evaluateTurnContinuation(
    makeInput({
      assistantText: "构建已就绪，请问需要我覆盖运行目录并 git push 到 GitHub 吗？",
    }),
  );
  assert.equal(decision.action, "pause");
  if (decision.action === "pause") {
    assert.equal(decision.reason, "awaiting_user_decision");
    assert.equal(decision.nextGoalState.status, "paused");
  }

  const interactive = evaluateTurnContinuation(makeInput({ hasInteractivePrompt: true }));
  assert.equal(interactive.action, "pause");
  if (interactive.action === "pause") {
    assert.equal(interactive.reason, "awaiting_user_decision");
  }
});

test("evaluateTurnContinuation continues timid prompt without plan only when real work occurred", () => {
  const withWork = evaluateTurnContinuation(
    makeInput({
      plan: [],
      assistantText: "我刚改好了第一个文件，要不要继续下一步？",
      completedToolsCount: 2,
      fileMutationsCount: 1,
    }),
  );
  assert.equal(withWork.action, "continue");
  if (withWork.action === "continue") {
    assert.equal(withWork.reason, "timid_continue_prompt");
  }

  const casualChat = evaluateTurnContinuation(
    makeInput({
      plan: [],
      assistantText: "大概就是这样，要不要继续聊聊？",
      completedToolsCount: 0,
      fileMutationsCount: 0,
    }),
  );
  assert.equal(casualChat.action, "complete");
  if (casualChat.action === "complete") {
    assert.equal(casualChat.nextGoalState.status, "idle");
  }
});

test("evaluateTurnContinuation completes when plan has no remaining pending/in_progress steps", () => {
  const donePlan: TaskPlanStep[] = [
    { id: "1", title: "定位", status: "done" },
    { id: "2", title: "验证", status: "skipped" },
  ];
  const res = evaluateTurnContinuation(makeInput({ plan: donePlan }));
  assert.equal(res.action, "complete");
  if (res.action === "complete") {
    assert.equal(res.reason, "plan_completed");
    assert.equal(res.nextGoalState.status, "completed");
  }
});

test("evaluateTurnContinuation pauses on max hops and two consecutive stagnant hops", () => {
  const capped = evaluateTurnContinuation(
    makeInput({
      isContinuationHop: true,
      goalState: makeGoal({ status: "active", hopsUsed: 6, maxHops: 6 }),
    }),
  );
  assert.equal(capped.action, "pause");
  if (capped.action === "pause") {
    assert.equal(capped.reason, "max_hops_reached");
  }

  const firstHop = evaluateTurnContinuation(
    makeInput({
      completedToolsCount: 0,
      fileMutationsCount: 0,
      assistantText: "仍在等待下一步",
    }),
  );
  assert.equal(firstHop.action, "continue");
  if (firstHop.action !== "continue") return;

  const secondHop = evaluateTurnContinuation(
    makeInput({
      isContinuationHop: true,
      goalState: firstHop.nextGoalState,
      completedToolsCount: 0,
      fileMutationsCount: 0,
      assistantText: "仍在等待下一步",
    }),
  );
  assert.equal(secondHop.action, "continue");
  if (secondHop.action !== "continue") return;
  assert.equal(secondHop.nextGoalState.stagnantHops, 1);

  const thirdHop = evaluateTurnContinuation(
    makeInput({
      isContinuationHop: true,
      goalState: secondHop.nextGoalState,
      completedToolsCount: 0,
      fileMutationsCount: 0,
      assistantText: "仍在等待下一步",
    }),
  );
  assert.equal(thirdHop.action, "pause");
  if (thirdHop.action === "pause") {
    assert.equal(thirdHop.reason, "no_forward_progress");
  }
});

test("evaluateTurnContinuation respects manual UI pause but re-arms auto-paused goals on fresh human turn", () => {
  const uiPaused = evaluateTurnContinuation(
    makeInput({
      goalState: makeGoal({ status: "paused", pauseReason: "已手动暂停" }),
      userText: "继续吧",
    }),
  );
  assert.equal(uiPaused.action, "skip");

  const autoPaused = evaluateTurnContinuation(
    makeInput({
      goalState: makeGoal({
        status: "paused",
        hopsUsed: 6,
        maxHops: 6,
        pauseReason: "已达自动续跑上限（6/6 轮）",
      }),
      userText: "好，继续把剩下两步做完",
      isContinuationHop: false,
    }),
  );
  assert.equal(autoPaused.action, "continue");
  if (autoPaused.action === "continue") {
    assert.equal(autoPaused.nextHop, 1);
  }

  const stopIntent = evaluateTurnContinuation(
    makeInput({
      userText: "暂停，先别做了",
      isContinuationHop: false,
    }),
  );
  assert.equal(stopIntent.action, "pause");
  if (stopIntent.action === "pause") {
    assert.equal(stopIntent.reason, "user_stop_intent");
  }
});

test("finalizePlanOnTurnComplete preserves in_progress when continuing or paused", () => {
  const steps: TaskPlanStep[] = [
    { id: "1", title: "定位", status: "done" },
    { id: "2", title: "修改", status: "in_progress" },
    { id: "3", title: "测试", status: "pending" },
  ];
  const kept = finalizePlanOnTurnComplete(steps, "done", { preserveInProgress: true });
  assert.equal(kept[1].status, "in_progress");
  assert.equal(kept[2].status, "pending");

  const closed = finalizePlanOnTurnComplete(steps, "done");
  assert.equal(closed[1].status, "done");
});

test("prompt and notice builders render clean zh-CN and en strings", () => {
  const plan: TaskPlanStep[] = [
    { id: "1", title: "定位", status: "done" },
    { id: "2", title: "修代码", status: "in_progress" },
  ];
  const zhPrompt = buildGoalContinuationPrompt({
    objective: "修完仪表盘",
    plan,
    nextHop: 2,
    maxHops: 6,
    locale: "zh-CN",
  });
  assert.match(zhPrompt, /自动续跑 2\/6/);
  assert.match(zhPrompt, /修代码/);

  const enPrompt = buildGoalContinuationPrompt({
    objective: "Fix dashboard",
    plan,
    nextHop: 2,
    maxHops: 6,
    locale: "en",
  });
  assert.match(enPrompt, /2\/6/);
  assert.match(enPrompt, /Fix dashboard/);

  assert.match(
    buildGoalContinuationNotice({ nextHop: 1, maxHops: 6, remainingSteps: 2, delaySeconds: 5, locale: "zh-CN" }),
    /1\/6/,
  );
  assert.match(
    buildGoalPausedNotice({ reasonLabel: "max hops", hopsUsed: 6, maxHops: 6, locale: "en" }),
    /6\/6/,
  );
});
