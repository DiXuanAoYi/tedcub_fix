import { useCallback, type Dispatch, type SetStateAction } from "react";
import { type TaskPlanStep } from "../api";
import { type LiveTaskPlanState } from "../components/TaskPlanTray";

export interface UseLiveTaskPlanFinalizerOptions {
  setLiveTaskPlan: Dispatch<SetStateAction<LiveTaskPlanState | null>>;
}

/**
 * 实时任务计划收尾（finalizeLiveTaskPlan，useCallback，自 App.tsx 整块外迁，P6-Q27）：
 * 函数体与依赖数组逐字搬移。
 */
export function useLiveTaskPlanFinalizer(options: UseLiveTaskPlanFinalizerOptions) {
  const { setLiveTaskPlan } = options;

  const finalizeLiveTaskPlan = useCallback(
    (
      roomId: string,
      phase: "completing" | "stopped",
      fallbackSteps?: TaskPlanStep[],
    ) => {
      setLiveTaskPlan((prev) => {
        const sourceSteps =
          prev && (!prev.roomId || prev.roomId === roomId) && prev.steps.length > 0
            ? prev.steps
            : fallbackSteps && fallbackSteps.length > 0
              ? fallbackSteps
              : null;
        if (!sourceSteps) return prev;
        const normalized = sourceSteps.map((s) => {
          if (s.status !== "in_progress") return s;
          return { ...s, status: phase === "completing" ? ("done" as const) : ("failed" as const) };
        });
        return {
          roomId,
          steps: normalized,
          phase,
        };
      });
    },
    [],
  );

  return { finalizeLiveTaskPlan };
}
