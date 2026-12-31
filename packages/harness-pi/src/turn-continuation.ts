import type { RoomGoalState, RoomGoalStatus, TaskPlanStep } from "@chat-sop/sop-kernel";

export const DEFAULT_GOAL_MAX_HOPS = 6;
export const MIN_GOAL_MAX_HOPS = 1;
export const MAX_GOAL_MAX_HOPS = 20;
export const MAX_GOAL_STAGNANT_HOPS = 2;
export const GOAL_CONTINUE_DELAY_SECONDS = 5;

export const AUTONOMOUS_EXECUTION_POLICY_ZH =
  "- 自主闭环推进纪律：对于用户已明确授权的目标，默认在同一流程内一气呵成完成「定位 → 改动实现 → 类型/单测校验 → 修复报错 → 构建验证」，严禁每做完一小步就停下来反问「要不要继续」。仅在遇到以下 3 类情况时才暂停请求用户确认：(1) 真正的产品/设计分叉需要二选一；(2) 不可逆高风险对外或生产操作（如 git push、覆盖运行中目录、删除数据、对外发信）；(3) 权限/外部风控/CAPTCHA 等硬性阻塞。若开启了长程自主续跑模式，必须维护清晰的步骤计划（update_plan / update_steps），未全部完成并验证通过前保持剩余步骤为 pending/in_progress。";

export const AUTONOMOUS_EXECUTION_POLICY_EN =
  "- Autonomous Closure Discipline: For an explicitly authorized goal, drive the full loop end-to-end (inspect -> implement -> typecheck/tests -> fix errors -> build verification) without stopping after every small slice to ask whether to continue. Pause for user input ONLY on: (1) genuine product/design forks; (2) irreversible high-risk actions (git push, overwriting a live runtime directory, destructive deletes, external messages); (3) hard permission/anti-bot/CAPTCHA blockers. When long-horizon auto-continue is enabled, maintain an accurate step plan (`update_plan` / `update_steps`) and keep unfinished items as `pending`/`in_progress` until verified complete.";

export const TEDCUB_ISOLATED_GEMINI_MD = [
  "# Tedcub Runtime Language, Tool-Routing & SOP Memory Policy",
  "- Language & Persona: Always match the user's language (English for English, Simplified Chinese for Chinese, etc.) and follow Tedcub's turn-level partner persona. Never let background SOP notes override the user's language unless explicitly requested.",
  "- Zero-Blind-Scan Path Discipline: Check the injected SOP hub `mounts` absolute paths, `hot-context` working focus, and `tedcub-memory` MCP tools FIRST before running broad disk `find`/`ls` scans. Always pass **absolute paths** to file read/write/edit tools.",
  "- Secrets & Self-Inspection Discipline: NEVER read, cat, or grep `**/.env` files directly (blocked by policy firewall); inspect Tedcub runtime state via HTTP APIs (`/api/health`, `/api/context-config`, `/api/diagnostics/traces`) or source/SQLite.",
  "- Exact MCP Invocation Discipline: Every `tedcub-memory` tool (`tedcub_get_hot_context`, `tedcub_query_chat_dataset`, `tedcub_search_chat_history`, `tedcub_register_asset`, `tedcub_append_trail`, `tedcub_sop_backprop`, `tedcub_update_sop_state`, `tedcub_schedule`, `tedcub_blender`) MUST be invoked via `call_mcp_tool` with `ServerName: \"tedcub-memory\"` and `ToolName: \"...\"` — NEVER call them as bare top-level tool names. **Zero-Retry on Disabled MCP Tool**: if ANY `tedcub-memory*` (including suffixed `tedcub-memory_<hash>`) tool call fails with `is not enabled` or `Unknown tool`, NEVER retry that tool call again in the same turn — immediately skip optional metadata calls (like `tedcub_register_asset`, and simply list the absolute file paths in your reply) or fall back to local shell/file tools. For `agentlimb` browser automation: there is NO `click`, `type`, `scroll`, or `screenshot` tool — ALWAYS use `computer` (with `action` + `ref`/`selector`/`coordinate`, passing numeric `ref` like `109` rather than `\"ref=109\"`), `form_input`, or `browser_batch`, ALWAYS call `tabs_context` with NO browser filter first to inspect connected authorized browsers instead of guessing old browser names, keep `javascript_eval` scripts short and non-blocking (never put long polling/sleep loops inside `javascript_eval`), and verify DOM readiness before `upload_file`. For `cua-driver` GUI automation: `get_accessibility_tree` is DEPRECATED — start with `list_windows` -> `get_window_state({ pid, window_id })` to obtain `element_token` (`\"<snapshot_id>:<row>\"`), pass `element_token` (NEVER `element`) to `click`/`set_value`/`type_text`, pass `amount` (NEVER `distance`) to `scroll`, keep default `action: \"press\"` (avoid `\"open\"` unless listed), read `<appDataDir>/mcp/cua-driver/<tool>.json` or call `cua-driver:get_guide` instead of `read_file` on `cua-driver/SKILL.md`, and NEVER fall back to `cua-driver:set_value` for Chrome web forms (use `agentlimb`). If `edit_file` fails to match twice on the same file, re-read the target lines before editing again.",
  "- Trails [x] Skip-Not-Abort Discipline: A `[x]` entry in `trails.log` is a per-item guardrail telling you NOT to touch that specific forbidden platform/target automatically (and often gives a workaround in its note). If one subtask hits a `[x]` guardrail or a single tool call is denied, simply **skip that item or apply the documented workaround** and continue finishing all remaining tasks — NEVER abort the whole mission.",
  "- Complete Tool Loops: When navigating or opening any web page, complete the read/inspect step (`read_page` / extract content) before answering; never stop after only opening a tab.",
  AUTONOMOUS_EXECUTION_POLICY_EN,
  "- Native Collaboration Hygiene: Inside Tedcub chats, never spawn rogue hidden `define_subagent` loops; collaborate cleanly within Tedcub's own conversation and squad flow.",
  process.platform === "win32"
    ? "- Long-Running Background Handoff & Self-Check Timer: For heavy renders, builds, or batch jobs likely to exceed ~2 min (e.g. 5 min to 4 hours), NEVER block a single turn in foreground wait, `sleep`, `javascript_eval`/`wait` polling loops, or `agy`'s internal `schedule` tool (which stalls ACP and triggers the idle timeout). Instead: (1) launch it truly detached with `node \"%TEDCUB_DETACH_SCRIPT%\" --log <abs-log> --cwd <abs-dir> -- <cmd> [args...]` (or `$env:TEDCUB_DETACH_SCRIPT` in PowerShell; prints `{pid, logPath}` and appends the `__TEDCUB_EXIT:<code>__` sentinel when done). NEVER use POSIX `nohup <cmd> &` / `setsid` / `ps -p` / `tail` on Windows; (2) call `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_schedule\")` with `purpose=\"self_check\"`, `mode=\"execute\"`, `kind=\"once\"`, `pid`, `logPath`, `attempt=1` and smart ETA delay (`60–180s` on attempt 1 to catch early crashes & measure speed; on follow-up hops inspect `tasklist /FI \"PID eq <pid>\"` + `powershell -NoProfile -Command \"Get-Content -Tail 40 '<log>'\"`, report immediately if done/failed, or re-schedule with `clamp(ETA*0.65, 60, 600)` and `attempt+1`, default up to 24 hops covering ~4h); when deferred by the host traffic light (busy heavy/scan slot), pass `waitForResource=\"heavy\"` (or `\"scan\"`) with `delaySeconds=120` so you wake up immediately as soon as the slot frees; (3) briefly inform the user and end the turn cleanly so the room stays responsive."
    : "- Long-Running Background Handoff & Self-Check Timer: For heavy renders, builds, or batch jobs likely to exceed ~2 min (e.g. 5 min to 4 hours), NEVER block a single turn in foreground wait, `sleep`, `javascript_eval`/`wait` polling loops, or `agy`'s internal `schedule` tool (which stalls ACP and triggers the idle timeout). Instead: (1) launch it truly detached with `node \"$TEDCUB_DETACH_SCRIPT\" --log <abs-log> --cwd <abs-dir> -- <cmd> [args...]` (prints `{pid, logPath}` and appends the `__TEDCUB_EXIT:<code>__` sentinel when done). NEVER use plain `nohup <cmd> &` / `setsid` (macOS has no `setsid`; plain background jobs share the agent process group and are killed when the command or the idle agent daemon exits ~75s later, leaving logs without an exit marker); (2) call `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_schedule\")` with `purpose=\"self_check\"`, `mode=\"execute\"`, `kind=\"once\"`, `pid`, `logPath`, `attempt=1` and smart ETA delay (`60–180s` on attempt 1 to catch early crashes & measure speed; on follow-up hops inspect `ps -p <pid>` + `tail <log>`, report immediately if done/failed, or re-schedule with `clamp(ETA*0.65, 60, 600)` and `attempt+1`, default up to 24 hops covering ~4h); when deferred by the host traffic light (busy heavy/scan slot), pass `waitForResource=\"heavy\"` (or `\"scan\"`) with `delaySeconds=120` so you wake up immediately as soon as the slot frees; (3) briefly inform the user and end the turn cleanly so the room stays responsive.",
  "- Host Resource & Search Hygiene: Prefer `rg` or targeted subdirectories over broad recursive `grep -rn`/`find`; whenever a background `run_command` is superseded or takes too long, terminate it via `manage_task(kill)` instead of abandoning it; never launch parallel heavy video renders or native builds beyond host capacity (Tedcub's backend traffic-light gate serializes heavy slots and injects live tail alerts when busy).",
  "- Self-Iteration Safety (when editing Tedcub's own source): You run INSIDE Tedcub. NEVER `pkill`/`killall`/`kill` Tedcub or its node core, never `open -a Tedcub`/relaunch or replace `/Applications/Tedcub.app` yourself — that kills your own turn mid-way. After backend (`packages/*/src`) edits pass typecheck + the matching `npm run test:*` gate, call `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_restart_core\")`: it pre-builds the server bundle (refuses on build errors so the app can never brick) and restarts the core only after every room is idle; then give your final summary and end the turn (do not wait or poll). Frontend-only edits just need `npm run build:web` + the user reloading. Rebuilding/reinstalling `Tedcub.app` (Swift shell changes) must be built detached and handed to the user to quit & reopen.",
  "- Stigmergic SOP Memory Writeback: When discovering a hard block (`x`), cooldown (`~`), precondition (`!`), or verified operational pitfall, persist it via `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_append_trail\" | \"tedcub_sop_backprop\")`. When locating core files/scripts or confirming key decisions, persist them via `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_register_asset\" | \"tedcub_update_sop_state\")` so future sessions gain compound speed.",
  "- User-Facing Scheduled Tasks: For user-requested reminders, dated memos, or recurring jobs, call `call_mcp_tool(ServerName=\"tedcub-memory\", ToolName=\"tedcub_schedule\")` with `purpose=\"user_task\"` (`mode=\"notify\"` for zero-token reminders, `mode=\"execute\"` to wake the partner); never call `tedcub_schedule` unnecessarily in casual chat.",
  "",
].join("\n");

const EXPLICIT_STOP_RE =
  /^(?:(?:停|停止|暂停|先别做|先停一下|别做了|不用继续|先这样)(?:$|[\s,，。.!！;；:：、])|(?:stop|pause|hold on|abort)\b)/i;

/**
 * Matches closing questions that explicitly ask the user to confirm a high-risk irreversible
 * action or make a real choice (so auto-continue must pause rather than bulldozing past).
 */
const AWAITING_USER_DECISION_RE =
  /(?:是否需要我|要不要我|需要我(?:继续)?|请问(?:你|您)|请确认|请你确认|请先确认|等你确认|等待你(?:的)?(?:确认|选择|答复)|请(?:从|在).*选择|请选择|你想(?:选|按|用)(?:哪|哪个|哪种|哪条)|你倾向(?:哪|哪个|哪种)|git\s+push|推送到\s*(?:github|远端|origin)|覆盖运行(?:目录|环境)|删除(?:生产|数据库|文件)|重启应用|手动重启|would you like me to|shall i (?:proceed|push|deploy|delete|overwrite)|please confirm|please choose|which option|awaiting your (?:confirmation|approval|choice))/i;

/**
 * Matches purely timid "small-step progress check" questions that the user explicitly finds
 * annoying when auto-continue is enabled (e.g. "要不要继续下一步？" / "Should I continue?").
 */
const TIMID_CONTINUE_ONLY_RE =
  /(?:要不要(?:我)?继续(?:下一步|做下去|推进|执行)?|需要我继续吗|是否继续(?:下一步)?|继续吗|要继续吗|should i continue\??|want me to continue\??|shall i continue\??)[？?。!！\s]*$/i;

export function clampGoalMaxHops(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_GOAL_MAX_HOPS;
  return Math.max(MIN_GOAL_MAX_HOPS, Math.min(MAX_GOAL_MAX_HOPS, Math.round(num)));
}

export function normalizeRoomGoalState(
  raw: Partial<RoomGoalState> | null | undefined,
  nowIso = new Date().toISOString(),
): RoomGoalState {
  const validStatus: RoomGoalStatus =
    raw?.status === "active" ||
    raw?.status === "paused" ||
    raw?.status === "completed" ||
    raw?.status === "stopped"
      ? raw.status
      : "idle";
  const maxHops = clampGoalMaxHops(raw?.maxHops);
  const hopsUsed =
    typeof raw?.hopsUsed === "number" && Number.isFinite(raw.hopsUsed) && raw.hopsUsed >= 0
      ? Math.min(maxHops, Math.floor(raw.hopsUsed))
      : 0;
  const stagnantHops =
    typeof raw?.stagnantHops === "number" &&
    Number.isFinite(raw.stagnantHops) &&
    raw.stagnantHops >= 0
      ? Math.floor(raw.stagnantHops)
      : 0;
  const objective =
    typeof raw?.objective === "string" && raw.objective.trim()
      ? raw.objective.trim().slice(0, 260)
      : undefined;
  const lastProgressSignature =
    typeof raw?.lastProgressSignature === "string" && raw.lastProgressSignature.trim()
      ? raw.lastProgressSignature.trim().slice(0, 240)
      : undefined;
  const pauseReason =
    typeof raw?.pauseReason === "string" && raw.pauseReason.trim()
      ? raw.pauseReason.trim().slice(0, 220)
      : undefined;
  return {
    autoContinue: Boolean(raw?.autoContinue),
    status: validStatus,
    ...(objective ? { objective } : {}),
    maxHops,
    hopsUsed,
    stagnantHops,
    ...(lastProgressSignature ? { lastProgressSignature } : {}),
    ...(pauseReason ? { pauseReason } : {}),
    updatedAt:
      typeof raw?.updatedAt === "string" && Number.isFinite(Date.parse(raw.updatedAt))
        ? raw.updatedAt
        : nowIso,
  };
}

export function countRemainingPlanSteps(steps: TaskPlanStep[] | undefined | null): number {
  if (!Array.isArray(steps) || steps.length === 0) return 0;
  return steps.filter((s) => s.status === "pending" || s.status === "in_progress").length;
}

export function countCompletedPlanSteps(steps: TaskPlanStep[] | undefined | null): number {
  if (!Array.isArray(steps) || steps.length === 0) return 0;
  return steps.filter((s) => s.status === "done" || s.status === "skipped").length;
}

export function isGoalStopIntent(text: string): boolean {
  return EXPLICIT_STOP_RE.test(String(text || "").trim());
}

export function buildContinuationProgressSignature(params: {
  plan?: TaskPlanStep[];
  completedToolsCount: number;
  fileMutationsCount: number;
  text: string;
}): string {
  const planSig = (params.plan || [])
    .map((s) => `${s.status[0] || "?"}:${s.title.slice(0, 24)}`)
    .join(",");
  const textBucket = Math.floor(String(params.text || "").trim().length / 120);
  return `p[${planSig}]|t:${params.completedToolsCount}|m:${params.fileMutationsCount}|len:${textBucket}`;
}

/**
 * Distinguishes genuine human decision / high-risk confirmation gates from timid "should I continue?"
 * pauses. Checks only the tail of the assistant message so mid-message technical prose doesn't false-trip.
 */
export function isLikelyAwaitingUserDecision(params: {
  assistantText: string;
  hasInteractivePrompt: boolean;
}): boolean {
  if (params.hasInteractivePrompt) return true;
  const trimmed = String(params.assistantText || "").trim();
  if (!trimmed) return false;
  const tail = trimmed.slice(-360);
  if (!/[？?]/.test(tail) && !/(?:请确认|请你确认|awaiting your|please confirm|please choose)/i.test(tail)) {
    return false;
  }
  const lastLine = tail.split(/\r?\n/).filter((l) => l.trim()).pop() || tail;
  if (TIMID_CONTINUE_ONLY_RE.test(lastLine.trim())) {
    return false;
  }
  // High-risk irreversible operations & explicit structured choices always pause for human approval
  return AWAITING_USER_DECISION_RE.test(tail);
}

export interface TurnContinuationEvalInput {
  goalState?: RoomGoalState | null;
  plan?: TaskPlanStep[];
  assistantText: string;
  userText: string;
  completedToolsCount: number;
  fileMutationsCount: number;
  hasInteractivePrompt: boolean;
  wasAborted: boolean;
  signalAborted: boolean;
  hasError: boolean;
  outputTruncated: boolean;
  isDemoMode: boolean;
  alreadyHasActiveGoalSchedule: boolean;
  isContinuationHop: boolean;
  objectiveHint?: string;
}

export type TurnContinuationDecision =
  | {
      action: "skip";
      reason: string;
    }
  | {
      action: "complete";
      reason: string;
      nextGoalState: RoomGoalState;
    }
  | {
      action: "pause";
      reason: string;
      pauseReasonLabel: string;
      nextGoalState: RoomGoalState;
    }
  | {
      action: "continue";
      nextHop: number;
      maxHops: number;
      delaySeconds: number;
      remainingSteps: number;
      objective: string;
      nextSignature: string;
      nextGoalState: RoomGoalState;
      reason: string;
    };

export function evaluateTurnContinuation(
  input: TurnContinuationEvalInput,
  nowIso = new Date().toISOString(),
): TurnContinuationDecision {
  const goal = input.goalState;
  if (!goal || !goal.autoContinue) {
    return { action: "skip", reason: "auto_continue_disabled" };
  }
  const manualUiPause =
    goal.status === "paused" &&
    (goal.pauseReason === "已手动暂停" || goal.pauseReason === "Paused by user");
  if (manualUiPause) {
    return { action: "skip", reason: "goal_paused_by_ui" };
  }
  if (
    (goal.status === "paused" || goal.status === "stopped") &&
    (input.isContinuationHop || isGoalStopIntent(input.userText))
  ) {
    return { action: "skip", reason: `goal_${goal.status}` };
  }
  // A fresh non-stop human turn re-arms an auto-paused / previously stopped goal with a clean budget.
  const rearmedFromPause =
    !input.isContinuationHop &&
    (goal.status === "paused" || goal.status === "stopped");
  if (input.isDemoMode) {
    return { action: "skip", reason: "demo_mode" };
  }
  if (input.wasAborted || input.signalAborted) {
    return {
      action: "pause",
      reason: "user_aborted",
      pauseReasonLabel: "已手动停止",
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status: "stopped",
          pauseReason: "已手动停止",
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }
  if (input.hasError || input.outputTruncated) {
    // Let turn-recovery.ts handle errors/truncation; don't compete with recovery timers
    return { action: "skip", reason: input.outputTruncated ? "output_truncated" : "turn_error" };
  }
  if (input.alreadyHasActiveGoalSchedule) {
    return { action: "skip", reason: "goal_continuation_already_scheduled" };
  }
  if (isGoalStopIntent(input.userText) && !input.isContinuationHop) {
    return {
      action: "pause",
      reason: "user_stop_intent",
      pauseReasonLabel: "用户要求暂停",
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status: "paused",
          pauseReason: "用户要求暂停",
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }

  const plan = input.plan || [];
  const hasPlan = plan.length > 0;
  const remainingSteps = countRemainingPlanSteps(plan);
  const completedSteps = countCompletedPlanSteps(plan);
  const objective = (
    input.objectiveHint ||
    goal.objective ||
    input.userText ||
    "完成当前任务目标"
  )
    .replace(/^\[长程目标自动续跑[^\]]*\]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);

  // If a plan exists and every step is done/skipped/failed with no pending or in_progress items left:
  if (hasPlan && remainingSteps === 0) {
    if (completedSteps > 0 || input.isContinuationHop) {
      return {
        action: "complete",
        reason: "plan_completed",
        nextGoalState: normalizeRoomGoalState(
          {
            ...goal,
            status: "completed",
            objective,
            pauseReason: undefined,
            stagnantHops: 0,
            updatedAt: nowIso,
          },
          nowIso,
        ),
      };
    }
    return { action: "skip", reason: "no_remaining_plan_steps" };
  }

  // Genuine user-decision / high-risk action confirmation gate always pauses
  if (
    isLikelyAwaitingUserDecision({
      assistantText: input.assistantText,
      hasInteractivePrompt: input.hasInteractivePrompt,
    })
  ) {
    const label = input.hasInteractivePrompt
      ? "等待你的选择确认"
      : "等待你的高风险/关键决策确认";
    return {
      action: "pause",
      reason: "awaiting_user_decision",
      pauseReasonLabel: label,
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status: "paused",
          objective,
          pauseReason: label,
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }

  // Without a plan, only auto-continue if the assistant ended with a timid "should I continue?"
  // question AND real work was done on this turn (prevents auto-continuing casual chat!).
  const tail = String(input.assistantText || "").trim().slice(-240);
  const lastLine = tail.split(/\r?\n/).filter((l) => l.trim()).pop() || tail;
  const endedWithTimidContinue = TIMID_CONTINUE_ONLY_RE.test(lastLine.trim());
  const shouldContinueWithoutPlan =
    !hasPlan &&
    endedWithTimidContinue &&
    (input.completedToolsCount > 0 || input.fileMutationsCount > 0 || input.isContinuationHop);

  if (remainingSteps === 0 && !shouldContinueWithoutPlan) {
    return {
      action: "complete",
      reason: "turn_completed_cleanly",
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status:
            input.isContinuationHop || goal.hopsUsed > 0 || rearmedFromPause
              ? "completed"
              : "idle",
          objective: input.isContinuationHop ? objective : goal.objective,
          hopsUsed: rearmedFromPause ? 0 : goal.hopsUsed,
          pauseReason: undefined,
          stagnantHops: 0,
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }

  const maxHops = clampGoalMaxHops(goal.maxHops);
  const currentHops = input.isContinuationHop ? goal.hopsUsed : 0;
  if (currentHops >= maxHops) {
    const label = `已达自动续跑上限（${currentHops}/${maxHops} 轮）`;
    return {
      action: "pause",
      reason: "max_hops_reached",
      pauseReasonLabel: label,
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status: "paused",
          objective,
          hopsUsed: currentHops,
          pauseReason: label,
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }

  const nextSignature = buildContinuationProgressSignature({
    plan,
    completedToolsCount: input.completedToolsCount,
    fileMutationsCount: input.fileMutationsCount,
    text: input.assistantText,
  });
  const madeNoProgress =
    input.isContinuationHop &&
    Boolean(goal.lastProgressSignature) &&
    goal.lastProgressSignature === nextSignature &&
    input.fileMutationsCount === 0 &&
    input.completedToolsCount === 0;
  const nextStagnantHops = madeNoProgress ? (goal.stagnantHops || 0) + 1 : 0;

  if (nextStagnantHops >= MAX_GOAL_STAGNANT_HOPS) {
    const label = "连续 2 轮无实质进展，已自动停线";
    return {
      action: "pause",
      reason: "no_forward_progress",
      pauseReasonLabel: label,
      nextGoalState: normalizeRoomGoalState(
        {
          ...goal,
          status: "paused",
          objective,
          hopsUsed: currentHops,
          stagnantHops: nextStagnantHops,
          lastProgressSignature: nextSignature,
          pauseReason: label,
          updatedAt: nowIso,
        },
        nowIso,
      ),
    };
  }

  const nextHop = currentHops + 1;
  return {
    action: "continue",
    nextHop,
    maxHops,
    delaySeconds: GOAL_CONTINUE_DELAY_SECONDS,
    remainingSteps,
    objective,
    nextSignature,
    reason: remainingSteps > 0 ? "unfinished_plan_steps" : "timid_continue_prompt",
    nextGoalState: normalizeRoomGoalState(
      {
        ...goal,
        status: "active",
        objective,
        maxHops,
        hopsUsed: nextHop,
        stagnantHops: nextStagnantHops,
        lastProgressSignature: nextSignature,
        pauseReason: undefined,
        updatedAt: nowIso,
      },
      nowIso,
    ),
  };
}

export function buildGoalContinuationPrompt(opts: {
  objective: string;
  goalState?: Pick<RoomGoalState, "objective"> | null;
  plan?: TaskPlanStep[];
  nextHop: number;
  maxHops: number;
  locale?: "zh-CN" | "en";
}): string {
  const isZh = opts.locale !== "en";
  const remaining = (opts.plan || []).filter(
    (s) => s.status === "pending" || s.status === "in_progress",
  );
  const doneCount = (opts.plan || []).filter((s) => s.status === "done").length;
  const anchoredObjective = String(opts.goalState?.objective || opts.objective || "")
    .replace(/\s+/g, " ")
    .trim();
  const objectiveSummary =
    anchoredObjective.length > 160 ? `${anchoredObjective.slice(0, 160)}…` : anchoredObjective;

  if (!isZh) {
    const lines = remaining.slice(0, 8).map((s, idx) => `  ${idx + 1}. [${s.status}] ${s.title}`);
    return [
      `Continue autonomously toward the original goal (${opts.nextHop}/${opts.maxHops})${anchoredObjective ? `: ${anchoredObjective}` : "."}`,
      ...(objectiveSummary
        ? [`Primary objective anchor (stay aligned across hops; do not drift): ${objectiveSummary}`]
        : []),
      ...(doneCount > 0 ? [`Completed plan steps so far: ${doneCount}. Do NOT redo completed work.`] : []),
      ...(lines.length > 0 ? ["Remaining steps:", ...lines] : []),
      "Proceed directly with tools to finish and verify the remaining steps. Update plan statuses as you go. Pause only if you hit a genuine design fork, irreversible high-risk action (push/live overwrite/destructive delete), or hard blocker.",
    ].join("\n");
  }

  const lines = remaining.slice(0, 8).map((s, idx) => `  ${idx + 1}. [${s.status}] ${s.title}`);
  return [
    `请直接继续推进原定目标（自动续跑 ${opts.nextHop}/${opts.maxHops}）${anchoredObjective ? `：${anchoredObjective}` : "。"}`,
    ...(objectiveSummary
      ? [`主目标锚定（多轮推进时请始终对齐此目标，避免跑偏）：${objectiveSummary}`]
      : []),
    ...(doneCount > 0 ? [`已完成计划步数：${doneCount}，请勿重复已完成操作。`] : []),
    ...(lines.length > 0 ? ["尚未完成的步骤：", ...lines] : []),
    "请直接调用工具完成并校验剩余步骤，实时更新步骤状态。除非遇到真正的产品/设计分叉、高风险不可逆操作（如 git push、覆盖运行目录、删数据）或硬性阻塞，否则不要停下来询问「要不要继续」。",
  ].join("\n");
}

export function buildGoalContinuationNotice(opts: {
  nextHop: number;
  maxHops: number;
  remainingSteps: number;
  delaySeconds: number;
  objective?: string;
  goalState?: Pick<RoomGoalState, "objective"> | null;
  locale?: "zh-CN" | "en";
}): string {
  const isZh = opts.locale !== "en";
  const rawObjective = String(opts.goalState?.objective || opts.objective || "")
    .replace(/\s+/g, " ")
    .trim();
  const objectiveSummary =
    rawObjective.length > 80 ? `${rawObjective.slice(0, 80)}…` : rawObjective;
  if (!isZh) {
    const stepText = opts.remainingSteps > 0 ? ` (${opts.remainingSteps} remaining step(s))` : "";
    const objText = objectiveSummary ? ` · Goal: "${objectiveSummary}"` : "";
    return `🔁 **Auto-continuing (${opts.nextHop}/${opts.maxHops})**${stepText}${objText}: next hop starts in ~${opts.delaySeconds}s — click Stop or toggle Auto-Continue off anytime to pause.`;
  }
  const stepText = opts.remainingSteps > 0 ? `（剩余 ${opts.remainingSteps} 个未完成步骤）` : "";
  const objText = objectiveSummary ? ` · 主目标「${objectiveSummary}」` : "";
  return `🔁 **已进入长程自动续跑（${opts.nextHop}/${opts.maxHops}）**${stepText}${objText}：约 ${opts.delaySeconds} 秒后自动推进下一轮，随时可点停止或关闭「自主续跑」暂停。`;
}

export function buildGoalPausedNotice(opts: {
  reasonLabel: string;
  hopsUsed: number;
  maxHops: number;
  locale?: "zh-CN" | "en";
}): string {
  const isZh = opts.locale !== "en";
  if (!isZh) {
    return `⏸️ **Auto-continue paused (${opts.hopsUsed}/${opts.maxHops})**: ${opts.reasonLabel}.`;
  }
  return `⏸️ **长程自动续跑已暂停（${opts.hopsUsed}/${opts.maxHops}）**：${opts.reasonLabel}。`;
}
