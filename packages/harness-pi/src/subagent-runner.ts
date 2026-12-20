import crypto from "node:crypto";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import { sanitizeErrorMessage } from "./error-redaction.js";

export type SubagentRole = "explore" | "verify" | "worker";

export interface SubagentTaskSpec {
  role: SubagentRole;
  goal: string;
  scope?: string;
}

export interface SubagentResult {
  id: string;
  role: SubagentRole;
  goal: string;
  ok: boolean;
  summary: string;
  durationMs: number;
  toolCalls: number;
  error?: string;
}

export interface SubagentProgressEvent {
  id: string;
  role: SubagentRole;
  goal: string;
  state: "started" | "running" | "done" | "error";
  detail?: string;
  durationMs?: number;
}

export type SubagentBeforeToolCall = (input: {
  toolCall: { id: string; name: string };
  args: unknown;
}) => Promise<{ block: true; reason?: string } | undefined>;

export const SUBAGENT_ROLE_PROMPTS: Record<SubagentRole, string> = {
  explore: [
    "你是 Tedcub 的轻量无状态只读探索子代理（Explore Subagent）。",
    "职责：并发检索代码库、定位文件与行号、梳理调用链或日志报错。严禁修改任何文件。",
    "输出要求：仅返回精炼的结构化结论（300–500 字以内），必须标明关键文件路径与行号，供主代理决策。",
  ].join("\n"),
  verify: [
    "你是 Tedcub 的独立审查与验证子代理（Verify Subagent）。",
    "职责：以干净上下文独立运行 typecheck / 测试 / 静态检查或做高置信度代码审查，打破主代理的自我盲区。",
    "输出要求：仅报告真实 Bug、类型错误、测试失败或安全隐患（带文件与行号）；无问题直接回复「验证通过」并附关键证据。",
  ].join("\n"),
  worker: [
    "你是 Tedcub 的隔离执行子代理（Worker Subagent）。",
    "职责：在指定模块范围内独立完成明确的子任务改动，尽量不越界触碰范围外文件。",
    "输出要求：完成后简明汇总修改的文件路径、核心改动点与自检结果。",
  ].join("\n"),
};

const EXPLORE_ALLOWED_TOOLS = new Set(["read_file", "list_dir", "sop_hub_read_node", "sop_hub_search"]);
const VERIFY_ALLOWED_TOOLS = new Set(["read_file", "list_dir", "run_command", "sop_hub_read_node"]);
const WORKER_ALLOWED_TOOLS = new Set(["read_file", "write_file", "edit_file", "list_dir", "run_command"]);

export function filterToolsForSubagentRole(
  role: SubagentRole,
  allTools: AgentTool<any>[],
): AgentTool<any>[] {
  const allow =
    role === "explore"
      ? EXPLORE_ALLOWED_TOOLS
      : role === "verify"
        ? VERIFY_ALLOWED_TOOLS
        : WORKER_ALLOWED_TOOLS;
  return allTools.filter((t) => allow.has(t.name) && t.name !== "dispatch_subagent");
}

function extractFinalAssistantText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i] as { role?: string; content?: unknown };
    if (m?.role !== "assistant") continue;
    if (typeof m.content === "string" && m.content.trim()) return m.content.trim();
    if (Array.isArray(m.content)) {
      const txt = m.content
        .filter((b: any) => b && b.type === "text" && typeof b.text === "string")
        .map((b: any) => b.text)
        .join("\n")
        .trim();
      if (txt) return txt;
    }
  }
  return "";
}

export async function runStatelessSubagents(params: {
  tasks: SubagentTaskSpec[];
  model: any;
  getApiKey?: () => string;
  streamFn?: any;
  beforeToolCall?: SubagentBeforeToolCall;
  onToolExecutionEnd?: (toolCallId: string) => void;
  allTools: AgentTool<any>[];
  workDir: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxConcurrency?: number;
  onProgress?: (ev: SubagentProgressEvent) => void;
}): Promise<SubagentResult[]> {
  const maxConc = Math.max(1, Math.min(3, params.maxConcurrency ?? 3));
  const boundedTasks = params.tasks.slice(0, 6);
  const timeoutMs = Math.max(15_000, params.timeoutMs ?? 90_000);
  const redactSecret = (raw: string): string => {
    const key = params.getApiKey?.();
    return sanitizeErrorMessage(raw, key ? [key] : []);
  };

  const runSingle = async (task: SubagentTaskSpec): Promise<SubagentResult> => {
    const id = `sub_${task.role}_${crypto.randomBytes(3).toString("hex")}`;
    const startedAt = Date.now();
    let toolCalls = 0;

    if (params.signal?.aborted) {
      return {
        id,
        role: task.role,
        goal: task.goal,
        ok: false,
        summary: "子代理启动前父回合已取消。",
        durationMs: 0,
        toolCalls: 0,
        error: "aborted",
      };
    }

    params.onProgress?.({
      id,
      role: task.role,
      goal: task.goal,
      state: "started",
      detail: task.scope ? `范围: ${task.scope}` : undefined,
    });

    const roleTools = filterToolsForSubagentRole(task.role, params.allTools);
    const systemPrompt = [
      SUBAGENT_ROLE_PROMPTS[task.role],
      `当前工作目录：${params.workDir}`,
      task.scope ? `限定范围：${task.scope}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const subAgent = new Agent({
      sessionId: `ephemeral:${id}`,
      initialState: {
        systemPrompt,
        model: params.model,
        thinkingLevel: "off",
        tools: roleTools,
        messages: [],
      },
      getApiKey: params.getApiKey,
      streamFn: params.streamFn ?? streamSimple,
      beforeToolCall: params.beforeToolCall
        ? async ({ toolCall, args }) => params.beforeToolCall!({ toolCall, args })
        : undefined,
    });

    const unsub = subAgent.subscribe((ev: any) => {
      if (ev?.type === "tool_execution_start") {
        toolCalls += 1;
        params.onProgress?.({
          id,
          role: task.role,
          goal: task.goal,
          state: "running",
          detail: `${ev.toolName || "tool"} (#${toolCalls})`,
        });
      } else if (ev?.type === "tool_execution_end" && typeof ev.toolCallId === "string") {
        params.onToolExecutionEnd?.(ev.toolCallId);
      }
    });

    let timedOut = false;
    let aborted = false;
    const timer = setTimeout(() => {
      timedOut = true;
      subAgent.abort();
    }, timeoutMs);

    const onParentAbort = () => {
      aborted = true;
      subAgent.abort();
    };
    params.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      await subAgent.prompt(task.goal);
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onParentAbort);
      unsub();

      if (params.signal?.aborted) aborted = true;
      const failed = timedOut || aborted;
      const summary =
        extractFinalAssistantText(subAgent.state.messages as unknown[]) ||
        (aborted
          ? "子代理因父回合取消而中止。"
          : timedOut
            ? "子代理执行超时，未产出完整摘要。"
            : "子代理执行完成（无额外文本输出）。");
      const durationMs = Date.now() - startedAt;
      params.onProgress?.({
        id,
        role: task.role,
        goal: task.goal,
        state: failed ? "error" : "done",
        detail: `${toolCalls} 次工具调用 · ${(durationMs / 1000).toFixed(1)}s`,
        durationMs,
      });
      return {
        id,
        role: task.role,
        goal: task.goal,
        ok: !failed,
        summary: redactSecret(summary).slice(0, 2400),
        durationMs,
        toolCalls,
        ...(aborted ? { error: "aborted" } : timedOut ? { error: "timeout" } : {}),
      };
    } catch (err) {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onParentAbort);
      unsub();
      const durationMs = Date.now() - startedAt;
      const rawErrMsg = err instanceof Error ? err.message : String(err ?? "subagent error");
      const errMsg = redactSecret(rawErrMsg);
      params.onProgress?.({
        id,
        role: task.role,
        goal: task.goal,
        state: "error",
        detail: errMsg.slice(0, 120),
        durationMs,
      });
      return {
        id,
        role: task.role,
        goal: task.goal,
        ok: false,
        summary: `子代理(${task.role})执行失败：${errMsg}`,
        durationMs,
        toolCalls,
        error: errMsg,
      };
    }
  };

  // Run all bounded tasks using a worker pool capped at maxConc (never drop tasks silently).
  const results = new Array<SubagentResult>(boundedTasks.length);
  let cursor = 0;
  const workerCount = Math.min(maxConc, boundedTasks.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= boundedTasks.length) break;
      results[idx] = await runSingle(boundedTasks[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}
