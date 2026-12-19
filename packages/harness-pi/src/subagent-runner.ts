import crypto from "node:crypto";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/compat";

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
  allTools: AgentTool<any>[];
  workDir: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxConcurrency?: number;
  onProgress?: (ev: SubagentProgressEvent) => void;
}): Promise<SubagentResult[]> {
  const maxConc = Math.max(1, Math.min(3, params.maxConcurrency ?? 3));
  const clampedTasks = params.tasks.slice(0, maxConc);
  const timeoutMs = Math.max(15_000, params.timeoutMs ?? 90_000);

  const runSingle = async (task: SubagentTaskSpec): Promise<SubagentResult> => {
    const id = `sub_${task.role}_${crypto.randomBytes(3).toString("hex")}`;
    const startedAt = Date.now();
    let toolCalls = 0;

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
      streamFn: streamSimple,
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
      }
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      subAgent.abort();
    }, timeoutMs);

    const onParentAbort = () => subAgent.abort();
    params.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      await subAgent.prompt(task.goal);
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onParentAbort);
      unsub();

      const summary =
        extractFinalAssistantText(subAgent.state.messages as unknown[]) ||
        (timedOut ? "子代理执行超时，未产出完整摘要。" : "子代理执行完成（无额外文本输出）。");
      const durationMs = Date.now() - startedAt;
      params.onProgress?.({
        id,
        role: task.role,
        goal: task.goal,
        state: timedOut ? "error" : "done",
        detail: `${toolCalls} 次工具调用 · ${(durationMs / 1000).toFixed(1)}s`,
        durationMs,
      });
      return {
        id,
        role: task.role,
        goal: task.goal,
        ok: !timedOut,
        summary: summary.slice(0, 2400),
        durationMs,
        toolCalls,
        ...(timedOut ? { error: "timeout" } : {}),
      };
    } catch (err) {
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onParentAbort);
      unsub();
      const durationMs = Date.now() - startedAt;
      const errMsg = err instanceof Error ? err.message : String(err ?? "subagent error");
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

  return Promise.all(clampedTasks.map(runSingle));
}
