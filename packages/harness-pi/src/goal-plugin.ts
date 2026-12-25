import crypto from "node:crypto";
import { spawn } from "node:child_process";
import type {
  GoalEvent,
  InteractivePromptPayload,
  RoomGoal,
  SopKernel,
} from "@chat-sop/sop-kernel";
import type { HostToolSpec } from "./host-tools.js";

/**
 * Modular `/goal` Durable Long-Task Plugin (Layer 2C).
 *
 * Mirrors the `@` mention plugin philosophy:
 * - Zero overhead when a room has no open goal (0 prompt tokens, 0 stop-hook work).
 * - Reuses Tedcub's existing SQLite (`room_goals` + append-only `goal_events`), `detach.mjs`,
 *   `SchedulerRunner` (`self_check`), and `InteractivePromptTray`.
 * - Removing this plugin from `host-tools.ts`, `context-plugins/registry.ts`, and `engine.ts`
 *   cleanly removes `/goal` with zero residue in trunk logic.
 */

export type ParsedGoalSlashCommand =
  | { kind: "status" }
  | { kind: "events" }
  | { kind: "pause"; reason?: string }
  | { kind: "resume" }
  | { kind: "stop"; reason?: string }
  | {
      kind: "start";
      objective: string;
      verifyCmd?: string;
      maxHops?: number;
      maxHours?: number;
    };

function maskCodeSpansPreserveOffsets(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (m) => " ".repeat(m.length))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

function parseGoalStartPayload(
  rawBody: string,
): Extract<ParsedGoalSlashCommand, { kind: "start" }> | null {
  let body = rawBody.trim();
  let verifyCmd: string | undefined;
  let maxHops: number | undefined;
  let maxHours: number | undefined;

  // Optional flags: --verify "..." / --verify '...' / --max-hops N / --max-hours H
  const verifyQuoted = body.match(/--verify\s+(?:"([^"]+)"|'([^']+)')/i);
  if (verifyQuoted) {
    verifyCmd = (verifyQuoted[1] ?? verifyQuoted[2] ?? "").trim() || undefined;
    body = body.replace(verifyQuoted[0], " ").trim();
  }
  const maxHopsMatch = body.match(/--max-hops\s+(\d+)/i);
  if (maxHopsMatch?.[1]) {
    maxHops = Math.max(1, Math.min(200, Number(maxHopsMatch[1])));
    body = body.replace(maxHopsMatch[0], " ").trim();
  }
  const maxHoursMatch = body.match(/--max-hours\s+(\d+(?:\.\d+)?)/i);
  if (maxHoursMatch?.[1]) {
    const parsed = Number(maxHoursMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      maxHours = Math.max(0.1, Math.min(168, parsed));
    }
    body = body.replace(maxHoursMatch[0], " ").trim();
  }

  const objective = body.replace(/\s+/g, " ").trim();
  if (!objective) return null;
  return {
    kind: "start",
    objective,
    ...(verifyCmd ? { verifyCmd } : {}),
    ...(maxHops ? { maxHops } : {}),
    ...(maxHours ? { maxHours } : {}),
  };
}

/**
 * Parses explicit `/goal ...` commands at the start of a message (all subcommands + start)
 * or mid-sentence after whitespace (` /goal <objective>`, outside code spans), turning
 * the trailing text after `/goal ` into the durable goal objective.
 * Returns `null` for paths (`/Users/...`), URLs (`https://.../goal`), bare `echo /goal`,
 * and code-quoted examples.
 */
export function parseGoalSlashCommand(rawText: string): ParsedGoalSlashCommand | null {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return null;

  if (/^\/goal(?:\s|$)/i.test(trimmed)) {
    const rest = trimmed.slice(5).trim();
    if (!rest || /^status$/i.test(rest)) return { kind: "status" };
    if (/^(?:events|audit|log)$/i.test(rest)) return { kind: "events" };
    if (/^resume$/i.test(rest)) return { kind: "resume" };
    const pauseMatch = rest.match(/^pause(?:\s+([\s\S]+))?$/i);
    if (pauseMatch) return { kind: "pause", reason: pauseMatch[1]?.trim() || undefined };
    const stopMatch = rest.match(/^stop(?:\s+([\s\S]+))?$/i);
    if (stopMatch) return { kind: "stop", reason: stopMatch[1]?.trim() || undefined };

    return parseGoalStartPayload(rest) || { kind: "status" };
  }

  const masked = maskCodeSpansPreserveOffsets(trimmed);
  const midMatch = masked.match(/(?:^|\s)\/goal\s+(?=\S)/i);
  if (!midMatch || typeof midMatch.index !== "number") return null;
  const trailing = trimmed.slice(midMatch.index + midMatch[0].length).trim();
  if (!trailing) return null;
  return parseGoalStartPayload(trailing);
}

function stripGoalFlagsFromSegment(segment: string): string {
  return segment
    .replace(/--verify\s+(?:"[^"]+"|'[^']+')/gi, " ")
    .replace(/--max-hops\s+\d+/gi, " ")
    .replace(/--max-hours\s+\d+(?:\.\d+)?/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Strips Tedcub's `/goal` slash command (and its Tedcub-only flags) before forwarding
 * the prompt to downstream external CLIs / models — while keeping the user's raw message
 * untouched in SQLite `chat.db` and the chat UI.
 *
 * Prevents external CLIs like `agy` from seeing a leading `/goal` and activating their own
 * competing built-in Stop Hook that ignores Tedcub's `waiting_job` + `self_check` state.
 */
export function stripGoalSlashTokenForModel(
  rawText: string,
  parsed: ParsedGoalSlashCommand | null,
  isZh = true,
): string {
  if (!parsed) return rawText;
  if (parsed.kind === "resume") {
    return isZh ? "请从断点继续执行当前长任务目标。" : "Resume the active goal from the checkpoint.";
  }
  if (parsed.kind !== "start") return rawText;

  const trimmed = String(rawText || "").trim();
  if (/^\/goal\s+/i.test(trimmed)) {
    const rest = stripGoalFlagsFromSegment(trimmed.replace(/^\/goal\s+/i, ""));
    return rest || parsed.objective;
  }

  const masked = maskCodeSpansPreserveOffsets(trimmed);
  const midMatch = masked.match(/(?:^|\s)\/goal\s+(?=\S)/i);
  if (!midMatch || typeof midMatch.index !== "number") {
    return parsed.objective;
  }
  const matchEnd = midMatch.index + midMatch[0].length;
  const leadingWhitespace = midMatch[0].match(/^\s/)?.[0] ?? "";
  const before = trimmed.slice(0, midMatch.index);
  const after = stripGoalFlagsFromSegment(trimmed.slice(matchEnd));
  const joined = `${before}${before && after ? leadingWhitespace || " " : ""}${after}`.trim();
  return joined || parsed.objective;
}

export function formatGoalSummary(goal: RoomGoal | null, isZh = true): string {
  if (!goal) {
    return isZh
      ? "当前会话没有进行中的 `/goal` 目标。发送 `/goal <一句话目标>` 即可开启长任务守护闭环（可选 `--verify \"<验收命令>\"` `--max-hops 40` `--max-hours 12`）。"
      : "No active `/goal` in this chat. Send `/goal <objective>` to start a durable long-task loop (optional `--verify \"<cmd>\"` `--max-hops 40` `--max-hours 12`).";
  }
  const stateLabelZh: Record<RoomGoal["state"], string> = {
    active: "执行中",
    waiting_job: "等待后台任务",
    paused_approval: "待授权暂停",
    paused: "已暂停",
    done: "已完成",
    stopped: "已停止",
    failed: "已安灯停线",
  };
  const lines = [
    isZh
      ? `**目标 \`${goal.id}\`** · ${stateLabelZh[goal.state]}（\`${goal.state}\`）`
      : `**Goal \`${goal.id}\`** · \`${goal.state}\``,
    isZh ? `- **目标**：${goal.objective}` : `- **Objective**: ${goal.objective}`,
    isZh
      ? `- **预算**：跳数 \`${goal.hopCount}/${goal.maxHops}\`${goal.deadlineAt ? ` · 截止 \`${goal.deadlineAt}\`` : ""}`
      : `- **Budget**: hops \`${goal.hopCount}/${goal.maxHops}\`${goal.deadlineAt ? ` · deadline \`${goal.deadlineAt}\`` : ""}`,
  ];
  if (goal.verifyCmd) {
    lines.push(isZh ? `- **验收命令**：\`${goal.verifyCmd}\`` : `- **Verify cmd**: \`${goal.verifyCmd}\``);
  }
  if (goal.activeJob?.pid || goal.activeJob?.logPath) {
    const jobParts = [
      goal.activeJob.pid ? `PID=${goal.activeJob.pid}` : "",
      goal.activeJob.step ? `step=${goal.activeJob.step}` : "",
      goal.activeJob.logPath ? `log=${goal.activeJob.logPath}` : "",
    ].filter(Boolean);
    lines.push(isZh ? `- **挂载后台任务**：${jobParts.join(" · ")}` : `- **Active job**: ${jobParts.join(" · ")}`);
  }
  if (goal.pauseReason) {
    lines.push(isZh ? `- **暂停/停线原因**：${goal.pauseReason}` : `- **Pause reason**: ${goal.pauseReason}`);
  }
  if (goal.lastEvidence) {
    lines.push(isZh ? `- **最新证据**：${goal.lastEvidence.slice(0, 220)}` : `- **Last evidence**: ${goal.lastEvidence.slice(0, 220)}`);
  }
  return lines.join("\n");
}

export function formatGoalEventsAudit(events: GoalEvent[], isZh = true): string {
  if (events.length === 0) {
    return isZh ? "暂无状态流转审计记录。" : "No goal audit events yet.";
  }
  const header = isZh ? "### 目标状态流转审计流水" : "### Goal Transition Audit Log";
  const rows = events.map((e) => {
    const fromLabel = e.fromState ?? "∅";
    const ev = e.evidence ? ` · 证据: ${e.evidence.replace(/\s+/g, " ").slice(0, 120)}` : "";
    return `- \`${e.ts}\` [${e.actor}] \`${fromLabel} → ${e.toState}\` · ${e.reason}${ev}`;
  });
  return [header, ...rows].join("\n");
}

/**
 * Shared single-source-of-truth host tool (`tedcub_goal`), automatically exposed to BOTH
 * external CLI agents (MCP) and direct model APIs (pi runtime) via `HOST_TOOLS`.
 */
export const tedcubGoalHostTool: HostToolSpec = {
  name: "tedcub_goal",
  label: "长任务目标状态机",
  description:
    "Manage the active room `/goal` state machine & immutable audit log (survives segment rollovers and restarts). Actions: `status`, `start`, `wait_job` (attach detached PID/logPath), `pause` (when human decision is required), `complete` (MUST include concrete `evidence`), `stop`, `events` (read-only audit tail). When a room has an active `/goal`, transition out of `active` explicitly instead of politely stopping and asking to continue.",
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["status", "start", "wait_job", "pause", "complete", "stop", "events"],
        description: "State operation (default: status)",
      },
      objective: { type: "string", description: "Required for `start`: concise end-state goal" },
      verifyCmd: { type: "string", description: "Optional for `start`: 0-token shell verification command" },
      maxHops: { type: "number", description: "Optional for `start`: max Stop-Hook continuation hops (default 40)" },
      maxHours: { type: "number", description: "Optional for `start`: wall-clock deadline hours (default 12)" },
      pid: { type: "number", description: "Optional for `wait_job`: detached background process PID" },
      logPath: { type: "string", description: "Optional for `wait_job`: background log path" },
      step: { type: "string", description: "Optional for `wait_job`: short step description" },
      reason: { type: "string", description: "Concise transition reason (recommended for pause/stop/complete)" },
      evidence: { type: "string", description: "Required for `complete`: concrete verification artifact, exit code, or output" },
    },
  },
  minProfile: "work",
  isAvailable: (ctx) => Boolean(ctx.roomId),
  unavailableText: "当前上下文缺少 roomId，无法操作目标状态机。",
  execute: async (ctx, args) => {
    const roomId = ctx.roomId!;
    const action = String(args.action || "status").trim().toLowerCase();
    const active = ctx.kernel.getActiveRoomGoal(roomId);

    if (action === "status") {
      return { ok: true, text: formatGoalSummary(active, true) };
    }
    if (action === "events") {
      const target = active || ctx.kernel.listRoomGoals(roomId, 1)[0] || null;
      if (!target) return { ok: true, text: "当前会话暂无目标记录。" };
      return { ok: true, text: formatGoalEventsAudit(ctx.kernel.listGoalEvents(target.id, 30), true) };
    }
    if (action === "start") {
      const objective = String(args.objective || "").trim();
      if (!objective) return { ok: false, text: "start 必须提供 objective。" };
      const goal = ctx.kernel.createRoomGoal({
        roomId,
        objective,
        verifyCmd: typeof args.verifyCmd === "string" ? args.verifyCmd : undefined,
        maxHops: typeof args.maxHops === "number" ? args.maxHops : undefined,
        maxHours: typeof args.maxHours === "number" ? args.maxHours : undefined,
        actor: "ai",
        reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "ai_started_goal",
      });
      return { ok: true, text: `已创建并激活目标：\n${formatGoalSummary(goal, true)}` };
    }

    if (!active) {
      return { ok: false, text: `当前会话没有未完结的 /goal 目标，无法执行 ${action}。` };
    }

    if (action === "wait_job") {
      const pid = typeof args.pid === "number" && Number.isInteger(args.pid) && args.pid > 0 ? args.pid : undefined;
      const logPath = typeof args.logPath === "string" && args.logPath.trim() ? args.logPath.trim() : undefined;
      const step = typeof args.step === "string" && args.step.trim() ? args.step.trim() : undefined;
      const res = ctx.kernel.transitionRoomGoal({
        goalId: active.id,
        toState: "waiting_job",
        actor: "ai",
        reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "waiting_detached_job",
        activeJob: { pid, logPath, step, startedAt: new Date().toISOString() },
        consecutiveErrors: 0,
      });
      return res.ok && res.goal
        ? { ok: true, text: `目标已切换为等待后台任务：\n${formatGoalSummary(res.goal, true)}` }
        : { ok: false, text: res.error || "状态切换失败" };
    }
    if (action === "pause") {
      const reason = typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "ai_requested_pause";
      const res = ctx.kernel.transitionRoomGoal({
        goalId: active.id,
        toState: "paused",
        actor: "ai",
        reason,
        pauseReason: reason,
        evidence: typeof args.evidence === "string" ? args.evidence.trim() : undefined,
      });
      return res.ok && res.goal
        ? { ok: true, text: `目标已暂停等待人工处理：\n${formatGoalSummary(res.goal, true)}` }
        : { ok: false, text: res.error || "状态切换失败" };
    }
    if (action === "complete") {
      const evidence = typeof args.evidence === "string" ? args.evidence.trim() : "";
      if (!evidence) {
        return { ok: false, text: "标记目标 complete 必须附带具体 evidence（产物路径、退出码或验收输出），禁止空口宣称完成。" };
      }
      const res = ctx.kernel.transitionRoomGoal({
        goalId: active.id,
        toState: "done",
        actor: "ai",
        reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "goal_completed",
        evidence,
        consecutiveErrors: 0,
      });
      return res.ok && res.goal
        ? { ok: true, text: `目标已验收关闭：\n${formatGoalSummary(res.goal, true)}` }
        : { ok: false, text: res.error || "状态切换失败" };
    }
    if (action === "stop") {
      const res = ctx.kernel.transitionRoomGoal({
        goalId: active.id,
        toState: "stopped",
        actor: "ai",
        reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "ai_stopped_goal",
        evidence: typeof args.evidence === "string" ? args.evidence.trim() : undefined,
      });
      return res.ok && res.goal
        ? { ok: true, text: `目标已停止：\n${formatGoalSummary(res.goal, true)}` }
        : { ok: false, text: res.error || "状态切换失败" };
    }
    return { ok: false, text: `不支持的 action: ${action}` };
  },
};

export interface VerifyCommandResult {
  ok: boolean;
  exitCode: number | null;
  outputTail: string;
}

/**
 * Default bounded 0-token shell runner for user-supplied `/goal --verify "..."` commands.
 */
export function runGoalVerifyCommand(
  cmd: string,
  cwd: string,
  timeoutMs = 60_000,
): Promise<VerifyCommandResult> {
  return new Promise((resolve) => {
    let settled = false;
    let output = "";
    const finish = (res: VerifyCommandResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, {
        cwd: cwd || process.cwd(),
        shell: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      finish({ ok: false, exitCode: null, outputTail: (err as Error).message || String(err) });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish({ ok: false, exitCode: null, outputTail: `${output.slice(-800)}\n[verify timeout after ${Math.round(timeoutMs / 1000)}s]` });
    }, timeoutMs);
    timer.unref?.();

    const append = (buf: Buffer) => {
      output = `${output}${buf.toString("utf8")}`.slice(-4000);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (err) => {
      clearTimeout(timer);
      finish({ ok: false, exitCode: null, outputTail: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      finish({ ok: code === 0, exitCode: code, outputTail: output.trim().slice(-1200) });
    });
  });
}

export interface GoalStopHookInput {
  kernel: SopKernel;
  roomId: string;
  personaId: string;
  personaName: string;
  personaAvatar: string;
  runError?: string;
  wasAborted: boolean;
  permissionDenied: boolean;
  permissionTimedOut: boolean;
  permissionTimeoutReason?: string;
  loopDetected: boolean;
  autoRecoveryScheduled: boolean;
  hasActiveSelfCheck: boolean;
  isZh: boolean;
  verifyCwd?: string;
  runVerify?: (cmd: string, cwd: string) => Promise<VerifyCommandResult>;
}

export interface GoalStopHookOutput {
  handled: boolean;
  notice?: string;
  interactivePrompt?: InteractivePromptPayload;
  stepTitle?: string;
  stepDetail?: string;
  scheduledFollowUp?: boolean;
}

export function buildApprovalTimeoutResumePrompt(
  goal: RoomGoal,
  reason: string,
  isZh: boolean,
): InteractivePromptPayload {
  const shortReason = String(reason || "等待用户授权超时").replace(/\s+/g, " ").trim().slice(0, 220);
  return {
    id: `goal_approval_pause:${goal.id}:${crypto.randomBytes(3).toString("hex")}`,
    source: "harness-pi",
    title: isZh ? "授权等待超时 · 目标已安全暂停" : "Approval timed out · goal paused",
    questions: [
      {
        id: "goal_resume",
        kind: "confirm",
        question: isZh
          ? `长任务「${goal.objective.slice(0, 80)}」因未收到审批已安全暂停（未丢进度）：${shortReason}。是否从断点继续？`
          : `Goal "${goal.objective.slice(0, 80)}" paused cleanly waiting for approval (no progress lost): ${shortReason}. Resume from checkpoint?`,
        options: [
          { id: "resume", label: isZh ? "继续执行" : "Resume goal", confirmValue: "yes", recommended: true },
          { id: "stop", label: isZh ? "停止目标" : "Stop goal", confirmValue: "no" },
        ],
        allowCustom: true,
      },
    ],
  };
}

/**
 * Deterministic end-of-turn Stop Hook for rooms carrying an open `/goal`.
 * - Zero overhead when no open goal exists.
 * - Prevents silent premature exit at phase boundaries (the 08:10 polite-stop failure).
 * - Converts unattended `deny_timeout` into `paused_approval` instead of terminal death (the 05:06 failure).
 * - Enforces bounded hop/deadline caps and Andon halt on loop detection.
 */
export async function evaluateGoalStopHook(input: GoalStopHookInput): Promise<GoalStopHookOutput> {
  const goal = input.kernel.getActiveRoomGoal(input.roomId);
  if (!goal) return { handled: false };
  if (goal.state === "paused" || goal.state === "paused_approval") {
    return { handled: false };
  }

  const isZh = input.isZh;

  // 1. User manually stopped the turn -> pause cleanly (never auto-resume behind user's back).
  if (input.wasAborted) {
    input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "paused",
      actor: "user",
      reason: "user_aborted_turn",
      pauseReason: isZh ? "用户手动停止了当前回合" : "User manually stopped the turn",
    });
    return {
      handled: true,
      stepTitle: isZh ? "目标已暂停（手动停止）" : "Goal paused (manual stop)",
      notice: isZh
        ? `⏸️ **目标 \`${goal.id}\` 已暂停**：可随时发送「继续」或 \`/goal resume\` 从断点接着跑。`
        : `⏸️ **Goal \`${goal.id}\` paused**: reply "continue" or \`/goal resume\` anytime.`,
    };
  }

  // 2. Approval wait timeout (user away, NOT explicit rejection) -> checkpoint into `paused_approval`.
  if (input.permissionTimedOut) {
    const reason = input.permissionTimeoutReason || input.runError || (isZh ? "等待用户授权超时" : "Approval wait timed out");
    const tr = input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "paused_approval",
      actor: "system",
      reason: "approval_timeout",
      pauseReason: reason.slice(0, 320),
      evidence: reason.slice(0, 320),
    });
    const updated = tr.goal || goal;
    return {
      handled: true,
      stepTitle: isZh ? "待授权暂停 · 已保留断点" : "Paused awaiting approval · checkpoint saved",
      stepDetail: reason.slice(0, 120),
      interactivePrompt: buildApprovalTimeoutResumePrompt(updated, reason, isZh),
      notice: isZh
        ? `⏸️ **目标 \`${goal.id}\` 已因审批超时安全暂停（未中止丢进度）**：醒来点击下方「继续执行」或直接回复「继续」即可接着推进。`
        : `⏸️ **Goal \`${goal.id}\` paused awaiting approval (progress preserved)**: click Resume below or reply "continue".`,
    };
  }

  // 3. Explicit user denial or hard policy block -> pause and respect the boundary.
  if (input.permissionDenied && !input.autoRecoveryScheduled) {
    const reason = input.runError || (isZh ? "操作未获授权或被安全策略拦截" : "Operation denied by user or policy");
    input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "paused",
      actor: "system",
      reason: "permission_denied",
      pauseReason: reason.slice(0, 320),
    });
    return {
      handled: true,
      stepTitle: isZh ? "目标已暂停（权限拦截）" : "Goal paused (permission denied)",
      notice: isZh
        ? `⏸️ **目标 \`${goal.id}\` 已暂停**：遇到授权拒绝或安全红线（未自动绕过）。处理后可发 \`/goal resume\` 继续。`
        : `⏸️ **Goal \`${goal.id}\` paused**: hit permission/policy boundary (no auto-bypass). Use \`/goal resume\` after resolving.`,
    };
  }

  // 4. Loop breaker tripped -> Andon halt (`failed`).
  if (input.loopDetected) {
    input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "failed",
      actor: "system",
      reason: "loop_breaker_tripped",
      evidence: (input.runError || "loop_detected").slice(0, 320),
      pauseReason: isZh ? "检测到重复空转死循环，已安灯停线" : "Loop breaker tripped — halted",
    });
    return {
      handled: true,
      stepTitle: isZh ? "目标已安灯停线（死循环熔断）" : "Goal halted (loop breaker)",
      notice: isZh
        ? `🛑 **目标 \`${goal.id}\` 已安灯停线**：检测到空转死循环，避免浪费额度。请查看上方卡点后再决定是否重启。`
        : `🛑 **Goal \`${goal.id}\` halted**: loop breaker tripped to avoid spinning.`,
    };
  }

  // 5. Detached job / self_check already queued -> cleanly move to `waiting_job` (no extra hop burned!).
  if (input.hasActiveSelfCheck) {
    if (goal.state === "active") {
      input.kernel.transitionRoomGoal({
        goalId: goal.id,
        toState: "waiting_job",
        actor: "system",
        reason: input.autoRecoveryScheduled ? "waiting_auto_recovery" : "waiting_self_check",
        consecutiveErrors: input.runError ? goal.consecutiveErrors : 0,
      });
    }
    return {
      handled: true,
      stepTitle: isZh ? "目标状态 → 等待后台任务" : "Goal → waiting_job",
    };
  }

  // 6. Unrecovered turn error without auto-recovery -> count consecutive errors and halt at 3.
  if (input.runError) {
    const nextErrs = goal.consecutiveErrors + 1;
    if (nextErrs >= 3) {
      input.kernel.transitionRoomGoal({
        goalId: goal.id,
        toState: "failed",
        actor: "system",
        reason: "consecutive_errors_cap",
        evidence: input.runError.slice(0, 320),
        pauseReason: isZh ? `连续失败 ${nextErrs} 次，已安灯停线` : `Failed ${nextErrs} times consecutively`,
        consecutiveErrors: nextErrs,
      });
      return {
        handled: true,
        stepTitle: isZh ? `目标已停线（连续异常 ${nextErrs} 次）` : `Goal halted (${nextErrs} errors)`,
      };
    }
    input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "active",
      actor: "system",
      reason: "turn_error_recorded",
      evidence: input.runError.slice(0, 320),
      consecutiveErrors: nextErrs,
    });
    return { handled: true };
  }

  // 7. Turn finished cleanly, NO background job attached, and AI did NOT call complete/pause/wait_job!
  //    (Exact guard against the 08:10 polite-stop failure!)
  const nowMs = Date.now();
  const deadlineMs = goal.deadlineAt ? Date.parse(goal.deadlineAt) : Infinity;
  if (goal.hopCount >= goal.maxHops || (Number.isFinite(deadlineMs) && nowMs > deadlineMs)) {
    const capReason = goal.hopCount >= goal.maxHops ? "max_hops_reached" : "deadline_exceeded";
    input.kernel.transitionRoomGoal({
      goalId: goal.id,
      toState: "failed",
      actor: "system",
      reason: capReason,
      pauseReason:
        capReason === "max_hops_reached"
          ? isZh
            ? `已达自动接力上限（${goal.hopCount}/${goal.maxHops} 跳）`
            : `Reached max hops (${goal.hopCount}/${goal.maxHops})`
          : isZh
            ? `已超目标截止时间（${goal.deadlineAt}）`
            : `Goal deadline exceeded (${goal.deadlineAt})`,
    });
    return {
      handled: true,
      stepTitle: isZh ? "目标已触顶停线（预算耗尽）" : "Goal stopped (budget exhausted)",
      notice: isZh
        ? `🛑 **目标 \`${goal.id}\` 已到达预算上限并安全停线**（\`${goal.hopCount}/${goal.maxHops}\` 跳）。如需继续请重新下达 \`/goal\`。`
        : `🛑 **Goal \`${goal.id}\` hit its safety cap and stopped** (\`${goal.hopCount}/${goal.maxHops}\` hops).`,
    };
  }

  let verifyFailureDetail = "";
  if (goal.verifyCmd && input.runVerify) {
    const verifyRes = await input.runVerify(goal.verifyCmd, input.verifyCwd || process.cwd());
    if (verifyRes.ok) {
      input.kernel.transitionRoomGoal({
        goalId: goal.id,
        toState: "done",
        actor: "verify",
        reason: "verify_cmd_passed",
        evidence: `exit=0 ${verifyRes.outputTail}`.slice(0, 500),
        consecutiveErrors: 0,
      });
      return {
        handled: true,
        stepTitle: isZh ? "目标验收通过 → done" : "Goal verified → done",
        stepDetail: goal.verifyCmd.slice(0, 100),
        notice: isZh
          ? `✅ **目标 \`${goal.id}\` 已通过验收命令自动关闭**：\`${goal.verifyCmd}\`（exit 0）。`
          : `✅ **Goal \`${goal.id}\` verified and closed**: \`${goal.verifyCmd}\` (exit 0).`,
      };
    }
    verifyFailureDetail = `exit=${verifyRes.exitCode ?? "err"} · ${verifyRes.outputTail.slice(0, 360)}`;
  }

  // Schedule bounded Stop-Hook continuation hop (15s later so the current turn settles cleanly).
  const nextHop = goal.hopCount + 1;
  input.kernel.transitionRoomGoal({
    goalId: goal.id,
    toState: "active",
    actor: "system",
    reason: verifyFailureDetail ? "verify_cmd_failed_continue" : "stop_hook_continue",
    evidence: verifyFailureDetail || (isZh ? "回合结束但目标仍为 active 且无后台任务" : "Turn ended while goal stayed active with no job"),
    incrementHop: true,
    consecutiveErrors: 0,
  });

  const prompt = isZh
    ? [
        `[Goal 续跑 #${nextHop}/${goal.maxHops} · ${goal.id}]`,
        `目标仍处于 active 状态，且未检测到活跃后台任务（请勿礼貌停手询问“要不要继续”）：`,
        `目标：${goal.objective}`,
        ...(verifyFailureDetail ? [`验收命令未通过（\`${goal.verifyCmd}\`）：${verifyFailureDetail}`] : []),
        `请立刻推进下一阶段；若有 >2 分钟长任务请用 \`$TEDCUB_DETACH_SCRIPT\` 脱离启动并调用 \`tedcub_goal(action="wait_job", pid=..., logPath=...)\` + \`tedcub_schedule(purpose="self_check")\`；若确实已全部验收完成请调用 \`tedcub_goal(action="complete", evidence="...")\`；若必须等老板拍板请调用 \`tedcub_goal(action="pause", reason="...")\`。`,
      ].join("\n")
    : [
        `[Goal Auto-Continue #${nextHop}/${goal.maxHops} · ${goal.id}]`,
        `Goal is still active with no attached background job (do not stop politely to ask whether to continue):`,
        `Objective: ${goal.objective}`,
        ...(verifyFailureDetail ? [`Verify command failed (\`${goal.verifyCmd}\`): ${verifyFailureDetail}`] : []),
        `Proceed to the next phase now; call \`tedcub_goal(action="wait_job")\` + \`tedcub_schedule(purpose="self_check")\` for >2m jobs, \`tedcub_goal(action="complete", evidence="...")\` once verified, or \`tedcub_goal(action="pause", reason="...")\` if human input is strictly required.`,
      ].join("\n");

  input.kernel.createScheduledTask({
    roomId: input.roomId,
    personaId: input.personaId,
    personaName: input.personaName,
    personaAvatar: input.personaAvatar,
    purpose: "self_check",
    mode: "execute",
    kind: "once",
    delaySeconds: 15,
    title: isZh ? `Goal 自动续跑 (${nextHop}/${goal.maxHops})` : `Goal continue (${nextHop}/${goal.maxHops})`,
    prompt,
    selfCheckMeta: {
      attempt: nextHop,
      maxAttempts: goal.maxHops,
      jobStartedAt: goal.createdAt,
      estimatedSeconds: 15,
      originObjective: goal.objective.slice(0, 220),
    },
    createdBy: "ai",
  });

  return {
    handled: true,
    scheduledFollowUp: true,
    stepTitle: isZh ? `Stop Hook · 自动续跑 (${nextHop}/${goal.maxHops})` : `Stop Hook · auto-continue (${nextHop}/${goal.maxHops})`,
    notice: isZh
      ? verifyFailureDetail
        ? `🔁 **验收尚未通过，已自动挂起续跑 (${nextHop}/${goal.maxHops})**：15 秒后继续修正并复验。`
        : `🔁 **目标 \`${goal.id}\` 尚未收口，Stop Hook 已自动挂起续跑 (${nextHop}/${goal.maxHops})**：15 秒后继续推进下一阶段（发送 \`/goal stop\` 可随时停止）。`
      : `🔁 **Goal \`${goal.id}\` still open — auto-continuing (${nextHop}/${goal.maxHops}) in 15s** (\`/goal stop\` to cancel).`,
  };
}
