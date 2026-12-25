import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Loader2,
  MinusCircle,
  Pause,
  Play,
  RotateCw,
  Square,
  Terminal,
} from "lucide-react";
import { isOpenGoalState, type RoomGoal, type TaskPlanStep } from "../api";
import { useAppPreferences } from "../preferences";

export type TaskPlanPhase = "running" | "completing" | "stopped";

export interface LiveTaskPlanState {
  roomId: string;
  steps: TaskPlanStep[];
  phase: TaskPlanPhase;
}

interface TaskPlanTrayProps {
  plan: LiveTaskPlanState | null;
  goal?: RoomGoal | null;
  onGoalAction?: (action: "pause" | "resume" | "stop") => void | Promise<void>;
  onDismiss: () => void;
}

const COMPLETE_HOLD_MS = 1200;
const DRAWER_RETRACT_MS = 280;

function StepStatusIcon({ status }: { status: TaskPlanStep["status"] }) {
  if (status === "done") {
    return (
      <CheckCircle2
        className="plan-check-pop h-3.5 w-3.5 shrink-0 text-emerald-500"
        aria-label="已完成"
      />
    );
  }
  if (status === "in_progress") {
    return (
      <Loader2
        className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-800"
        aria-label="进行中"
      />
    );
  }
  if (status === "failed") {
    return (
      <AlertCircle
        className="h-3.5 w-3.5 shrink-0 text-rose-400"
        aria-label="已终止"
      />
    );
  }
  if (status === "skipped") {
    return (
      <MinusCircle
        className="h-3.5 w-3.5 shrink-0 text-slate-300"
        aria-label="已跳过"
      />
    );
  }
  return <Circle className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-label="待执行" />;
}

function getGoalBadgeMeta(state: RoomGoal["state"], isEn: boolean) {
  if (state === "paused_approval") {
    return {
      label: isEn ? "Awaiting approval" : "待授权暂停",
      dotClass: "bg-amber-500",
      pillClass: "border-amber-200 bg-amber-50 text-amber-700",
      borderClass: "border-amber-200/80 shadow-[0_-4px_16px_rgba(245,158,11,0.06)]",
    };
  }
  if (state === "paused") {
    return {
      label: isEn ? "Goal paused" : "目标已暂停",
      dotClass: "bg-slate-400",
      pillClass: "border-slate-200/85 bg-slate-100 text-slate-600",
      borderClass: "border-slate-200/85 shadow-[0_-4px_16px_rgba(15,23,42,0.035)]",
    };
  }
  return {
    label: isEn ? "Goal active" : "目标进行中",
    dotClass: "bg-emerald-500 animate-pulse",
    pillClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    borderClass: "border-emerald-200/80 shadow-[0_-4px_16px_rgba(16,185,129,0.06)]",
  };
}

/**
 * Ultra-minimalist composer top-drawer ("输入框上方伸出的目标/步骤抽屉"):
 * - Docked flush behind/above ChatComposer's flat top edge (no floating gap, no noisy banner).
 * - When a room has an open `/goal`, pins a slim single-line goal summary strip (status pill +
 *   truncated overall objective + chevron toggle) directly above the local turn checklist —
 *   keeping technical counters (like auto-continue hop budget) inside the expandable detail panel
 *   so the resting bar stays clean and scannable.
 * - Without an open `/goal`, behaves identically to the original numbered checklist drawer.
 */
export function TaskPlanTray({
  plan,
  goal = null,
  onGoalAction,
  onDismiss,
}: TaskPlanTrayProps) {
  const { language } = useAppPreferences();
  const isEn = language === "en";
  const [stepsOpen, setStepsOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalExpanded, setGoalExpanded] = useState(false);
  const [goalActionBusy, setGoalActionBusy] = useState<"pause" | "resume" | "stop" | null>(null);
  const [hovered, setHovered] = useState(false);
  const activeRowRef = useRef<HTMLLIElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const openGoal = goal && isOpenGoalState(goal.state) ? goal : null;
  const hasOpenGoal = Boolean(openGoal);
  const steps = plan?.steps || [];
  const phase = plan?.phase || "running";
  const total = steps.length;
  const hasSteps = Boolean(plan && total > 0);

  const activeStep = useMemo(() => {
    for (const s of steps) {
      if (s.status === "in_progress") return s;
    }
    return null;
  }, [steps]);

  const clearTimers = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (exitTimerRef.current) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  };

  // Slide UP smoothly when an open `/goal` appears, and collapse details when the goal changes.
  useEffect(() => {
    if (!openGoal) {
      setGoalOpen(false);
      setGoalExpanded(false);
      setGoalActionBusy(null);
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      setGoalOpen(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [openGoal?.id]);

  useEffect(() => {
    setGoalExpanded(false);
  }, [openGoal?.id]);

  // Slide UP smoothly out of the composer whenever a running plan appears
  useEffect(() => {
    if (!plan || total === 0) {
      setStepsOpen(false);
      return;
    }
    if (phase === "running") {
      clearTimers();
      const raf = window.requestAnimationFrame(() => {
        setStepsOpen(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [plan, total, phase, plan?.roomId]);

  // Slide DOWN smoothly back into the composer on completion or immediate user stop
  useEffect(() => {
    if (!plan || total === 0 || phase === "running") return;

    if (phase === "stopped") {
      clearTimers();
      setStepsOpen(false);
      exitTimerRef.current = window.setTimeout(() => {
        onDismissRef.current();
      }, DRAWER_RETRACT_MS);
      return () => clearTimers();
    }

    // phase === "completing": pause auto-retract if hovered so user can glance at final checks
    if (hovered) {
      clearTimers();
      return;
    }

    setStepsOpen(true);
    holdTimerRef.current = window.setTimeout(() => {
      setStepsOpen(false);
      exitTimerRef.current = window.setTimeout(() => {
        onDismissRef.current();
      }, DRAWER_RETRACT_MS);
    }, COMPLETE_HOLD_MS);

    return () => clearTimers();
  }, [plan, total, phase, hovered]);

  // Keep currently active step scrolled cleanly into view for longer checklists
  useEffect(() => {
    if (!stepsOpen || !activeRowRef.current) return;
    activeRowRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [stepsOpen, activeStep?.id, activeStep?.title]);

  if (!hasOpenGoal && !hasSteps) {
    return null;
  }

  const isCompleting = hasSteps && phase === "completing";
  const drawerOpen = (hasOpenGoal && goalOpen) || (hasSteps && stepsOpen);
  const goalMeta = openGoal ? getGoalBadgeMeta(openGoal.state, isEn) : null;
  const surfaceBorderClass = isCompleting
    ? "border-emerald-200/80 shadow-[0_-4px_16px_rgba(16,185,129,0.06)]"
    : goalMeta
      ? goalMeta.borderClass
      : "border-slate-200/85 shadow-[0_-4px_16px_rgba(15,23,42,0.035)]";

  const triggerGoalAction = async (action: "pause" | "resume" | "stop") => {
    if (!onGoalAction || goalActionBusy) return;
    setGoalActionBusy(action);
    try {
      await onGoalAction(action);
    } finally {
      setGoalActionBusy(null);
    }
  };

  const showPauseButton =
    openGoal && (openGoal.state === "active" || openGoal.state === "waiting_job");
  const showResumeButton =
    openGoal && (openGoal.state === "paused" || openGoal.state === "paused_approval");

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={isEn ? "Goal and task steps" : "长任务目标与执行步骤"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative z-0 mx-[22px] -mb-px grid transition-[grid-template-rows,opacity] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        drawerOpen ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="overflow-hidden">
        <div
          className={`rounded-t-[15px] border border-b-0 bg-[#f4f6f9] transition-[transform,border-color] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            drawerOpen ? "translate-y-0" : "translate-y-2.5"
          } ${surfaceBorderClass}`}
        >
          {openGoal && goalMeta && (
            <div>
              <button
                type="button"
                onClick={() => setGoalExpanded((prev) => !prev)}
                aria-expanded={goalExpanded}
                title={
                  goalExpanded
                    ? isEn
                      ? "Collapse goal details"
                      : "收起目标详情"
                    : `${openGoal.objective} · ${isEn ? "Click for details" : "点击展开详情"}`
                }
                className="group flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-white/60 max-md:px-2.5"
              >
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-none ${goalMeta.pillClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${goalMeta.dotClass}`} />
                  {goalMeta.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-slate-700">
                  {openGoal.objective}
                </span>
                <span className="shrink-0 text-slate-400 transition-colors group-hover:text-slate-600">
                  {goalExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>

              <div
                aria-hidden={!goalExpanded}
                className={`grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  goalExpanded
                    ? "grid-rows-[1fr] opacity-100"
                    : "pointer-events-none grid-rows-[0fr] opacity-0"
                }`}
              >
                <div className="overflow-hidden">
                  <div className="space-y-2.5 border-t border-slate-200/70 bg-white/60 px-3 py-2.5 text-[12px] leading-relaxed text-slate-600 max-md:px-2.5">
                    <p className="max-h-28 overflow-y-auto break-words text-[12.5px] font-medium leading-relaxed text-slate-800">
                      {openGoal.objective}
                    </p>

                    {openGoal.pauseReason && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-700">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="min-w-0 break-words">{openGoal.pauseReason}</span>
                      </div>
                    )}

                    {(openGoal.activeJob?.step ||
                      openGoal.activeJob?.pid ||
                      openGoal.activeJob?.logPath ||
                      openGoal.verifyCmd) && (
                      <div className="space-y-1.5 text-[11px] leading-relaxed text-slate-500">
                        {(openGoal.activeJob?.step ||
                          openGoal.activeJob?.pid ||
                          openGoal.activeJob?.logPath) && (
                          <div className="flex items-start gap-1.5">
                            {openGoal.state === "waiting_job" ? (
                              <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-emerald-600" />
                            ) : (
                              <Clock className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                            )}
                            <div className="min-w-0 break-all">
                              <span className="font-medium text-slate-600">
                                {openGoal.state === "waiting_job"
                                  ? isEn
                                    ? "Background job: "
                                    : "后台运行中："
                                  : isEn
                                    ? "Attached job: "
                                    : "挂载任务："}
                              </span>
                              {[
                                openGoal.activeJob.step || "",
                                openGoal.activeJob.pid ? `PID ${openGoal.activeJob.pid}` : "",
                                openGoal.activeJob.logPath || "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>
                        )}
                        {openGoal.verifyCmd && (
                          <div className="flex items-start gap-1.5">
                            <Terminal className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                            <div className="min-w-0 break-all">
                              <span className="font-medium text-slate-600">
                                {isEn ? "Verify: " : "验收命令："}
                              </span>
                              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700">
                                {openGoal.verifyCmd}
                              </code>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="rounded-lg border border-slate-200/70 bg-slate-50/70 px-2.5 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                          <RotateCw className="h-3 w-3 shrink-0 text-slate-400" />
                          {isEn ? "Auto-continue budget" : "自动续跑额度"}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-full border border-slate-200/80 bg-white px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-slate-600">
                          {isEn
                            ? `${openGoal.hopCount} / ${openGoal.maxHops} used`
                            : `已用 ${openGoal.hopCount} / ${openGoal.maxHops} 次`}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-[1.55] text-slate-500">
                        {isEn
                          ? "A safety limit against stopping early — not task completion progress. It increments only when an unfinished turn is auto-resumed; waiting on a background job uses 0."
                          : "这是防提前停手的自动接力安全上限，不是任务完成进度。仅在回合未验收就结束、需要系统自动唤醒续跑时 +1；等待后台任务期间不消耗。"}
                      </p>
                    </div>

                    {onGoalAction && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                        {showPauseButton && (
                          <button
                            type="button"
                            tabIndex={goalExpanded ? 0 : -1}
                            disabled={goalActionBusy !== null}
                            onClick={() => void triggerGoalAction("pause")}
                            className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                          >
                            <Pause className="h-3 w-3" />
                            {isEn ? "Pause" : "暂停"}
                          </button>
                        )}
                        {showResumeButton && (
                          <button
                            type="button"
                            tabIndex={goalExpanded ? 0 : -1}
                            disabled={goalActionBusy !== null}
                            onClick={() => void triggerGoalAction("resume")}
                            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100/70 disabled:opacity-50"
                          >
                            <Play className="h-3 w-3" />
                            {isEn ? "Resume" : "恢复目标"}
                          </button>
                        )}
                        <button
                          type="button"
                          tabIndex={goalExpanded ? 0 : -1}
                          disabled={goalActionBusy !== null}
                          onClick={() => void triggerGoalAction("stop")}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          {isEn ? "Stop goal" : "停止目标"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {hasSteps && (
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                stepsOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
              }`}
            >
              <div className="overflow-hidden">
                <ol
                  className={`max-h-40 space-y-0.5 overflow-y-auto px-3 py-2 max-md:px-2.5 ${
                    openGoal ? "border-t border-slate-200/70" : ""
                  }`}
                >
                  {steps.map((step, idx) => {
                    const isActive = step.status === "in_progress" && phase === "running";
                    const isDone =
                      step.status === "done" || (isCompleting && step.status === "in_progress");
                    const effectiveStatus: TaskPlanStep["status"] = isDone ? "done" : step.status;

                    return (
                      <li
                        key={`${step.id}_${idx}`}
                        ref={isActive ? activeRowRef : undefined}
                        className={`flex items-center gap-2 rounded-lg px-1.5 py-1 text-[12.5px] leading-snug transition-colors duration-200 ${
                          isActive ? "bg-white/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]" : ""
                        }`}
                      >
                        <StepStatusIcon status={effectiveStatus} />
                        <span
                          className={`shrink-0 text-[11.5px] tabular-nums transition-colors duration-200 ${
                            isActive
                              ? "font-medium text-slate-600"
                              : effectiveStatus === "done"
                                ? "text-slate-300"
                                : "text-slate-400"
                          }`}
                        >
                          {idx + 1}.
                        </span>
                        <span
                          className={`min-w-0 flex-1 truncate transition-colors duration-200 ${
                            isActive
                              ? "font-medium text-slate-900"
                              : effectiveStatus === "done"
                                ? "text-slate-400"
                                : effectiveStatus === "failed"
                                  ? "text-rose-500"
                                  : effectiveStatus === "skipped"
                                    ? "text-slate-400 line-through decoration-slate-300"
                                    : "text-slate-500"
                          }`}
                        >
                          {step.title}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
