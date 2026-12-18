import type { TaskPlanStep } from "@chat-sop/sop-kernel";

export type SteerMode = "steer_and_continue" | "pause_and_answer";

export interface SteerCheckpoint {
  timestamp: number;
  originalGoal: string;
  summary: string;
  planSnapshot?: TaskPlanStep[];
  partialOutputTail?: string;
}

export const STEER_STOP_INTENT_RE =
  /^(?:停|停止|暂停|先别做|先停一下|别做了|只回答|先回答|不用继续|stop|pause|hold on|just answer)/i;

export function buildSteerCueBlock(params: {
  isZhTurn: boolean;
  steerMode?: SteerMode;
  checkpoint?: SteerCheckpoint;
}): string {
  const { isZhTurn, steerMode, checkpoint } = params;
  const checkpointDetail = checkpoint?.summary ?? "";
  const unfinishedPlanLines = (checkpoint?.planSnapshot ?? [])
    .filter((s) => s.status !== "done")
    .map((s, idx) => `  ${idx + 1}. [${s.status}] ${s.title}`);
  const isPauseOnly = steerMode === "pause_and_answer";

  if (isZhTurn) {
    return [
      isPauseOnly
        ? "=== 运行中插话 · 暂停并回应 ==="
        : "=== 运行中插话（Steer）· 方案调整与自动续跑协议 ===",
      ...(isPauseOnly
        ? [
            "用户在执行中途插话并要求先暂停回应。请先直接回答用户的问题，暂不继续执行后续修改类工具，等待用户下一步指示。",
          ]
        : [
            "用户在上一步执行中途进行了插话（前序目标与已完成的文件变更均完整保留）。请严格遵守以下三步协议：",
            "1. 先用 1~2 句话简短回应用户的插话或确认新的限制/情况；",
            "2. 立即结合最新情况调整剩余执行方案（作废或改写不再适用的步骤，已完成操作切勿重复）；",
            "3. **严禁在回答完插话后停下来等用户催促**——除非用户明确要求「停止 / 暂停 / 先别做」，否则必须在本轮内直接调用工具继续推进剩余目标直至全部完成。",
          ]),
      ...(checkpoint?.originalGoal ? [`原始总目标：${checkpoint.originalGoal}`] : []),
      ...(checkpointDetail ? [`中断前已完成的操作：${checkpointDetail}`] : []),
      ...(unfinishedPlanLines.length > 0
        ? ["中断前尚未完成的计划步骤：", ...unfinishedPlanLines]
        : []),
      ...(checkpoint?.partialOutputTail
        ? [`中断前已输出片段（末尾）：${checkpoint.partialOutputTail}`]
        : []),
      "=== 协议结束 ===",
    ].join("\n");
  }

  return [
    isPauseOnly
      ? "=== Mid-Flight Steer · Pause & Answer ==="
      : "=== Mid-Flight Steer · Replan & Auto-Continue Protocol ===",
    ...(isPauseOnly
      ? [
          "The user interjected and requested to pause. Answer their question directly and wait for further instructions before running additional mutating tools.",
        ]
      : [
          "The user interjected while the previous turn was in flight (earlier goal and completed edits are preserved). Follow this 3-step protocol strictly:",
          "1. Briefly answer/acknowledge the user's interjection;",
          "2. Immediately adjust the remaining plan to fit the new context without redoing completed work;",
          "3. **Do NOT stop after answering** — unless the user explicitly asked to stop/pause, immediately invoke tools in this same turn to keep driving the task to completion.",
        ]),
    ...(checkpoint?.originalGoal ? [`Original goal: ${checkpoint.originalGoal}`] : []),
    ...(checkpointDetail ? [`Completed actions before checkpoint: ${checkpointDetail}`] : []),
    ...(unfinishedPlanLines.length > 0
      ? ["Unfinished plan steps before checkpoint:", ...unfinishedPlanLines]
      : []),
    "=== End Protocol ===",
  ].join("\n");
}

export function shouldTriggerSteerAutoContinue(params: {
  steerContinuation?: boolean;
  steerMode?: SteerMode;
  aborted: boolean;
  timedOut: boolean;
  toolCallCount: number;
  checkpoint?: SteerCheckpoint;
  latestPlan: TaskPlanStep[];
  userText: string;
}): boolean {
  if (!params.steerContinuation || params.steerMode === "pause_and_answer") return false;
  if (params.aborted || params.timedOut || params.toolCallCount > 0) return false;
  if (STEER_STOP_INTENT_RE.test(params.userText.trim())) return false;
  const hadUnfinishedPlan =
    (params.checkpoint?.planSnapshot?.some((s) => s.status !== "done") ?? false) ||
    params.latestPlan.some((s) => s.status !== "done");
  const hadOriginalGoal = Boolean(params.checkpoint?.originalGoal);
  return hadUnfinishedPlan || hadOriginalGoal;
}
