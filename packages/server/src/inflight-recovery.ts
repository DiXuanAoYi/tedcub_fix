import type {
  ExecutionStep,
  InteractivePromptPayload,
  SopKernel,
  TaskPlanStep,
} from "@chat-sop/sop-kernel";
import type { ActiveTurnHubHooks, ActiveTurnRun, HubTurnEvent } from "./active-turns.js";

const CHECKPOINT_MIN_INTERVAL_MS = 2_000;
const CHECKPOINT_MIN_DELTA_CHARS = 400;

/**
 * Lightweight SQLite checkpoint tracker for 1v1 / single-room turns.
 * Persists only on turn start, phase milestones (steps/plan/speaker), and throttled text progress,
 * then deletes cleanly on normal completion or abort so steady-state overhead is near zero.
 */
export function createInflightTurnHooks(kernel: SopKernel): ActiveTurnHubHooks {
  const lastPersistAtByRoom = new Map<string, number>();
  const lastPersistLenByRoom = new Map<string, number>();

  const persistCheckpoint = (run: ActiveTurnRun): void => {
    if (run.kind !== "chat" || !run.roomId) return;
    const room = kernel.getRoom(run.roomId);
    if (!room || room.parentGroupId) return;

    const now = Date.now();
    lastPersistAtByRoom.set(run.roomId, now);
    lastPersistLenByRoom.set(run.roomId, run.text.length);

    kernel.upsertInflightTurn({
      roomId: run.roomId,
      runId: run.runId,
      segmentId: room.activeSegmentId || "seg_001",
      userText: run.userText,
      partialText: run.text || "",
      ...(run.steps.length > 0 ? { steps: run.steps.map((s) => ({ ...s })) } : {}),
      ...(run.plan && run.plan.length > 0 ? { plan: run.plan.map((p) => ({ ...p })) } : {}),
      ...(run.persona?.id ? { personaId: run.persona.id } : {}),
      status: "running",
      startedAt: run.startedAt,
      updatedAt: now,
    });
  };

  return {
    onRunBound: (run) => {
      persistCheckpoint(run);
    },
    onRunEvent: (run, ev: HubTurnEvent) => {
      if (run.kind !== "chat" || !run.roomId) return;
      if (
        ev.type === "speaker_resolved" ||
        ev.type === "persona_initialized" ||
        ev.type === "plan_update" ||
        (ev.type === "step_upsert" && (ev.step.state !== "active" || run.steps.length <= 1))
      ) {
        persistCheckpoint(run);
        return;
      }
      if (ev.type === "delta") {
        const lastAt = lastPersistAtByRoom.get(run.roomId) ?? 0;
        const lastLen = lastPersistLenByRoom.get(run.roomId) ?? 0;
        if (
          Date.now() - lastAt >= CHECKPOINT_MIN_INTERVAL_MS ||
          run.text.length - lastLen >= CHECKPOINT_MIN_DELTA_CHARS
        ) {
          persistCheckpoint(run);
        }
      }
    },
    onRunFinished: (roomId) => {
      lastPersistAtByRoom.delete(roomId);
      lastPersistLenByRoom.delete(roomId);
      kernel.deleteInflightTurn(roomId);
    },
  };
}

/**
 * Reconciles any unclosed 1v1 / single-room turns left behind by a server restart or crash.
 * Converts each interrupted checkpoint into a persisted assistant message carrying a native
 * `InteractivePromptTray` resume card so the user can continue seamlessly with one click.
 */
export function reconcileInterruptedTurns(kernel: SopKernel): number {
  const rows = kernel.listInflightTurns();
  if (rows.length === 0) return reconcileOrphanedActiveGoals(kernel);

  let recovered = 0;
  for (const row of rows) {
    if (row.status !== "running") {
      kernel.deleteInflightTurn(row.roomId);
      continue;
    }

    const room = kernel.getRoom(row.roomId);
    if (
      !room ||
      room.archived ||
      room.parentGroupId ||
      (typeof room.clearedTs === "number" && row.startedAt < room.clearedTs)
    ) {
      kernel.deleteInflightTurn(row.roomId);
      continue;
    }

    try {
      const recent = kernel.getRoomMessagesWindow(row.roomId, { limit: 6 });
      const latestNonSystem = [...recent.messages]
        .reverse()
        .find((m) => m.role !== "system");
      if (
        latestNonSystem &&
        latestNonSystem.role === "assistant" &&
        Date.parse(latestNonSystem.createdAt) >= row.startedAt
      ) {
        kernel.deleteInflightTurn(row.roomId);
        continue;
      }
    } catch {
      // fall through and recover cleanly
    }

    const isEn = !/[\u4e00-\u9fff]/.test(`${row.userText}\n${row.partialText}`);
    const finishedSteps: ExecutionStep[] = (row.steps || []).map((s) =>
      s.state === "active"
        ? {
            ...s,
            state: "done",
            detail: s.detail
              ? `${s.detail} · ${isEn ? "Interrupted" : "已中断"}`
              : isEn
                ? "Interrupted"
                : "已中断",
          }
        : s,
    );
    const finalizedPlan: TaskPlanStep[] | undefined =
      row.plan && row.plan.length > 0
        ? row.plan.map((p) =>
            p.status === "in_progress" ? { ...p, status: "pending" } : p,
          )
        : undefined;

    const partial = row.partialText.trim();
    const doneSteps = finishedSteps.filter((s) => s.state === "done").length;
    const content = partial
      ? partial
      : doneSteps > 0
        ? isEn
          ? `App restarted (${doneSteps} step(s) completed).`
          : `任务因软件重启中断（已完成 ${doneSteps} 步）。`
        : isEn
          ? "App restarted while processing."
          : "任务因软件重启中断。";

    const interactivePrompt: InteractivePromptPayload = {
      id: `inflight_resume:${row.runId}`,
      source: "harness-pi",
      title: isEn ? "Task interrupted by restart" : "任务因软件重启中断",
      questions: [
        {
          id: "resume_choice",
          kind: "confirm",
          question: isEn
            ? "Task interrupted by restart. Continue?"
            : "任务因软件重启中断，是否继续？",
          options: [
            {
              id: "continue",
              label: isEn ? "Continue" : "继续执行",
              confirmValue: "yes",
              recommended: true,
            },
            {
              id: "dismiss",
              label: isEn ? "Not now" : "暂不继续",
              confirmValue: "no",
            },
          ],
          allowCustom: false,
        },
      ],
    };

    try {
      kernel.recordRoomMessage(row.roomId, {
        role: "assistant",
        content,
        personaId: row.personaId,
        meta: {
          kind: "normal",
          aborted: true,
          ...(finishedSteps.length > 0 ? { steps: finishedSteps } : {}),
          ...(finalizedPlan ? { plan: finalizedPlan } : {}),
          interactivePrompt,
        },
      });
      // For rooms carrying an active `/goal`, automatically queue a single bounded resume hop
      // after server restart instead of stalling overnight waiting for a manual button click.
      const openGoal = kernel.getActiveRoomGoal(row.roomId);
      if (openGoal && (openGoal.state === "active" || openGoal.state === "waiting_job")) {
        const hasPendingSelfCheck = kernel
          .listScheduledTasks({ roomId: row.roomId, status: "active" })
          .some((t) => t.purpose === "self_check");
        if (!hasPendingSelfCheck) {
          const persona = row.personaId ? kernel.getPersona(row.personaId) : null;
          kernel.createScheduledTask({
            roomId: row.roomId,
            personaId: persona?.id || room.activePersonaId,
            personaName: persona?.name,
            personaAvatar: persona?.avatar,
            purpose: "self_check",
            mode: "execute",
            kind: "once",
            delaySeconds: 15,
            title: isEn
              ? `Restart auto-resume (${openGoal.id})`
              : `重启后自动续跑 (${openGoal.id})`,
            prompt: isEn
              ? `[Goal Restart Recovery · ${openGoal.id}]\nApp restarted mid-turn. Inspect existing files/logs/runtime-jobs first (do NOT repeat finished steps), then resume objective: ${openGoal.objective}`
              : `[Goal 重启自愈续跑 · ${openGoal.id}]\n软件刚重启，请先核查现有磁盘产物、日志与后台进程（切勿重复已完成步骤），再继续推进目标：${openGoal.objective}`,
            selfCheckMeta: {
              attempt: Math.max(1, openGoal.hopCount + 1),
              maxAttempts: Math.max(1, openGoal.maxHops),
              jobStartedAt: openGoal.createdAt,
              estimatedSeconds: 15,
              originObjective: openGoal.objective.slice(0, 220),
            },
            createdBy: "ai",
          });
          kernel.transitionRoomGoal({
            goalId: openGoal.id,
            toState: "waiting_job",
            actor: "system",
            reason: "restart_auto_resume_scheduled",
          });
        }
      }
      recovered += 1;
      console.log(
        `[InflightRecovery] reconciled interrupted turn room=${row.roomId} run=${row.runId}`,
      );
    } finally {
      kernel.deleteInflightTurn(row.roomId);
    }
  }
  recovered += reconcileOrphanedActiveGoals(kernel);
  return recovered;
}

/**
 * Recovers open `/goal` rows left in `active` with zero scheduled wakeup (e.g. restart happened
 * cleanly right between two Stop-Hook hops when `inflight_turns` was already empty).
 */
export function reconcileOrphanedActiveGoals(kernel: SopKernel): number {
  let scheduled = 0;
  for (const goal of kernel.listOpenRoomGoals()) {
    if (goal.state !== "active") continue;
    const room = kernel.getRoom(goal.roomId);
    if (!room || room.archived || room.parentGroupId) continue;
    const hasPendingSelfCheck = kernel
      .listScheduledTasks({ roomId: goal.roomId, status: "active" })
      .some((t) => t.purpose === "self_check");
    if (hasPendingSelfCheck) continue;
    const persona = kernel.getPersona(room.activePersonaId);
    kernel.createScheduledTask({
      roomId: goal.roomId,
      personaId: persona?.id || room.activePersonaId,
      personaName: persona?.name,
      personaAvatar: persona?.avatar,
      purpose: "self_check",
      mode: "execute",
      kind: "once",
      delaySeconds: 15,
      title: `重启后恢复目标 (${goal.id})`,
      prompt: `[Goal 重启自愈续跑 · ${goal.id}]\n检测到重启前目标仍处于 active 且无等待定时器，请先核查现有磁盘产物、日志与后台进程（勿重复已完成步骤），再继续目标：${goal.objective}`,
      selfCheckMeta: {
        attempt: Math.max(1, goal.hopCount + 1),
        maxAttempts: Math.max(1, goal.maxHops),
        jobStartedAt: goal.createdAt,
        estimatedSeconds: 15,
        originObjective: goal.objective.slice(0, 220),
      },
      createdBy: "ai",
    });
    kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "waiting_job",
      actor: "system",
      reason: "restart_orphan_goal_resumed",
    });
    scheduled += 1;
  }
  return scheduled;
}
