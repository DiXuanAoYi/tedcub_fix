import type { TurnContextContribution, TurnContextPlugin } from "./types.js";

/**
 * Modular `/goal` Turn Context Plugin (Layer 2C).
 *
 * - ZERO everyday token overhead: returns `null` immediately when the room has no open goal.
 * - Survives unlimited silent segment rollovers (`seg_001` → `seg_100`) by reading the 4-line
 *   contract directly from SQLite `room_goals` instead of copying giant check-in prompts.
 * - Removing this single file from `context-plugins/registry.ts` cleanly disables goal injection.
 */
export const goalContractContextPlugin: TurnContextPlugin = {
  id: "goal-contract",
  name: "长任务目标契约",
  collect(input): TurnContextContribution | null {
    const goal = input.kernel.getActiveRoomGoal(input.roomId);
    if (!goal) return null;
    const isZh = input.locale !== "en";
    const jobParts: string[] = [];
    if (goal.activeJob?.pid) jobParts.push(`PID=${goal.activeJob.pid}`);
    if (goal.activeJob?.logPath) jobParts.push(`log=${goal.activeJob.logPath}`);
    if (goal.activeJob?.step) jobParts.push(`step=${goal.activeJob.step}`);

    const lines = isZh
      ? [
          `=== 当前房间长任务目标契约（${goal.id} · ${goal.state} · ${goal.hopCount}/${goal.maxHops} 跳）===`,
          `目标：${goal.objective}`,
          ...(goal.verifyCmd ? [`验收命令：\`${goal.verifyCmd}\``] : []),
          ...(jobParts.length > 0 ? [`挂载后台任务：${jobParts.join(" | ")}`] : []),
          `规则：本目标在未验收前绝不要“礼貌收口并问要不要继续”。长耗时任务先用 \`$TEDCUB_DETACH_SCRIPT\` 脱离启动，再调 \`tedcub_goal(action="wait_job", pid, logPath)\` 与 \`tedcub_schedule(purpose="self_check")\`；全部完成后调 \`tedcub_goal(action="complete", evidence="...")\`；确需老板拍板才调 \`tedcub_goal(action="pause", reason="...")\`。`,
        ]
      : [
          `=== Active Room Goal Contract (${goal.id} · ${goal.state} · ${goal.hopCount}/${goal.maxHops} hops) ===`,
          `Objective: ${goal.objective}`,
          ...(goal.verifyCmd ? [`Verify command: \`${goal.verifyCmd}\``] : []),
          ...(jobParts.length > 0 ? [`Active job: ${jobParts.join(" | ")}`] : []),
          `Rule: Do NOT politely stop and ask whether to continue. Detach >2m jobs with \`$TEDCUB_DETACH_SCRIPT\`, then call \`tedcub_goal(action="wait_job")\` + \`tedcub_schedule(purpose="self_check")\`; call \`tedcub_goal(action="complete", evidence="...")\` when verified; call \`tedcub_goal(action="pause", reason="...")\` only if human input is strictly required.`,
        ];

    return {
      pluginId: "goal-contract",
      promptBlock: lines.join("\n"),
      step: {
        id: `goal_contract_${goal.id}`,
        title: isZh ? `目标契约 · ${goal.state}` : `Goal · ${goal.state}`,
        detail: isZh
          ? `续跑 ${goal.hopCount}/${goal.maxHops} · ${goal.objective.slice(0, 60)}`
          : `Hops ${goal.hopCount}/${goal.maxHops} · ${goal.objective.slice(0, 60)}`,
      },
      meta: {
        goalId: goal.id,
        state: goal.state,
        hopCount: goal.hopCount,
        maxHops: goal.maxHops,
      },
    };
  },
};
