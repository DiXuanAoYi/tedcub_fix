import { Agent } from "@earendil-works/pi-agent-core";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { buildPiModel, isLiveModelApiConfig } from "./model-gateway.js";
import { sanitizeErrorMessage } from "./error-redaction.js";
import {
  buildNextStepPrompts,
  parseNextStepSuggestions,
  type NextStepSuggestionItem,
} from "./next-step-suggestions.js";
import type { EngineMode, LlmRuntimeConfig } from "./engine-types.js";

export interface EngineAuxTaskDeps {
  resolveTurnLlmConfig: (
    roomId?: string,
    override?: { mode?: EngineMode; model?: string },
  ) => Promise<LlmRuntimeConfig>;
  getDefaultLlmConfig: () => LlmRuntimeConfig;
}

interface SingleShotRunResult {
  last: AssistantMessage;
  text: string;
}

async function runSingleShotAgentPrompt(params: {
  sessionPrefix: string;
  llmConfig: LlmRuntimeConfig;
  systemPrompt: string;
  userPrompt: string;
  timeoutMs: number;
  signal?: AbortSignal;
  canceledMessage: string;
  timeoutMessage: string;
}): Promise<SingleShotRunResult> {
  const model = buildPiModel(params.llmConfig);
  const agent = new Agent({
    sessionId: `${params.sessionPrefix}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    initialState: {
      systemPrompt: params.systemPrompt,
      model,
      thinkingLevel: "off",
      tools: [],
      messages: [],
    },
    getApiKey: () => params.llmConfig.apiKey,
    // pi-agent-core 1.x no longer defaults to pi-ai's `streamSimple`; pass it explicitly.
    streamFn: streamSimple,
  });

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), params.timeoutMs);
  const onAbort = () => {
    try {
      agent.abort();
    } catch {
      // ignore
    }
  };
  timeoutController.signal.addEventListener("abort", onAbort, { once: true });
  params.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (params.signal?.aborted) throw new Error(params.canceledMessage);
    await agent.prompt(params.userPrompt);
    if (params.signal?.aborted) throw new Error(params.canceledMessage);
    const assistants = agent.state.messages.filter(
      (m): m is AssistantMessage => m.role === "assistant",
    );
    const last = assistants[assistants.length - 1];
    if (!last) throw new Error("模型未返回内容");
    if (last.errorMessage) {
      throw new Error(
        `模型调用失败：${sanitizeErrorMessage(last.errorMessage, [params.llmConfig.apiKey])}`,
      );
    }
    const text = last.content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
    return { last, text };
  } catch (err) {
    if (timeoutController.signal.aborted && !params.signal?.aborted) {
      throw new Error(params.timeoutMessage);
    }
    if ((err as Error)?.name === "AbortError") throw new Error(params.canceledMessage);
    throw new Error(
      sanitizeErrorMessage(err instanceof Error ? err.message : String(err), [
        params.llmConfig.apiKey,
      ]),
    );
  } finally {
    clearTimeout(timer);
    timeoutController.signal.removeEventListener("abort", onAbort);
    params.signal?.removeEventListener("abort", onAbort);
  }
}

export async function optimizePromptTextTask(
  deps: EngineAuxTaskDeps,
  options: {
    rawInput: string;
    instruction?: string;
    instructionName?: string;
    modifiers?: string[];
    roomId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{ text: string; model: string; mode: EngineMode; truncated: boolean }> {
  const rawInput = String(options.rawInput || "").trim();
  if (!rawInput) throw new Error("请先在输入框写下需求，再开始优化");
  const llmConfig = await deps.resolveTurnLlmConfig(options.roomId);
  if (!isLiveModelApiConfig(llmConfig)) {
    throw new Error("当前通道不支持在线改写（仅 API 通道可用），请改用「套模板填入」");
  }
  const instruction = String(options.instruction || "").trim();
  const instructionName = String(options.instructionName || "").trim();
  const modifiers = (options.modifiers || []).map((m) => String(m || "").trim()).filter(Boolean);
  const systemPrompt = [
    "你是一位提示词改写专家：把用户的原始输入改写成一份更清晰、更具体、可直接交给 AI 执行的提示词。",
    "硬性规则：",
    "1. 只输出改写后的提示词正文，不要任何解释、前言、结语或代码块围栏。",
    "2. 完整保留用户原意与全部关键事实（路径、文件名、命令、数字、约束条件不得改动或遗漏），绝不编造用户没提过的需求。",
    "3. 只做结构化、去歧义、补足可执行细节（目标、范围、验收标准），语言与用户原文保持一致。",
    "4. 若附带了风格预设或附加要求，把它们自然融入提示词，而不是原样粘贴。",
  ].join("\n");
  const sections: string[] = [];
  if (instruction) {
    sections.push(`【风格预设${instructionName ? `：${instructionName}` : ""}】\n${instruction}`);
  }
  if (modifiers.length > 0) {
    sections.push(`【附加要求】\n${modifiers.map((m) => `- ${m}`).join("\n")}`);
  }
  sections.push(`【用户原始输入】\n"""\n${rawInput}\n"""`);
  sections.push("请直接输出改写后的最终提示词：");

  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 60_000;

  const { last, text } = await runSingleShotAgentPrompt({
    sessionPrefix: "prompt-optimize",
    llmConfig,
    systemPrompt,
    userPrompt: sections.join("\n\n"),
    timeoutMs,
    signal: options.signal,
    canceledMessage: "优化已取消",
    timeoutMessage: "优化超时，请稍后重试或改用「套模板填入」",
  });
  if (!text) throw new Error("模型返回内容为空");
  const truncated = (last as { stopReason?: string }).stopReason === "length";
  return { text, model: llmConfig.model, mode: llmConfig.mode, truncated };
}

export async function runModelCompareSingleTask(
  deps: EngineAuxTaskDeps,
  options: {
    prompt: string;
    contextTranscript?: string;
    override?: { mode?: EngineMode; model?: string };
    roomId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{
  ok: boolean;
  mode: EngineMode;
  model: string;
  text: string;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  truncated?: boolean;
  error?: string;
}> {
  const startedAt = Date.now();
  const prompt = String(options.prompt || "").trim();
  const defaultCfg = deps.getDefaultLlmConfig();
  const fallbackMode = options.override?.mode || defaultCfg.mode;
  const fallbackModel = options.override?.model?.trim() || defaultCfg.model;
  if (!prompt) {
    return {
      ok: false,
      mode: fallbackMode,
      model: fallbackModel,
      text: "",
      durationMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      error: "对比提示词不能为空",
    };
  }

  let llmConfig: LlmRuntimeConfig;
  try {
    llmConfig = await deps.resolveTurnLlmConfig(options.roomId, options.override);
  } catch (err) {
    return {
      ok: false,
      mode: fallbackMode,
      model: fallbackModel,
      text: "",
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!isLiveModelApiConfig(llmConfig)) {
    return {
      ok: false,
      mode: llmConfig.mode,
      model: llmConfig.model,
      text: "",
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      error: `通道「${llmConfig.mode}」不支持直接 A/B API 对比，请选择已启用的 API 模型通道`,
    };
  }

  const contextTranscript = String(options.contextTranscript || "").trim();
  const systemPrompt = [
    "你是参加 A/B 多模型对比评测的助手。请直接、准确、完整地回答用户的提问。",
    "与用户保持相同语言，不要提及自己是对比评测中的 A 或 B。",
  ].join("\n");
  const fullUserPrompt = contextTranscript
    ? `【近期会话上下文（仅供参考）】\n${contextTranscript}\n\n【当前需要回答的问题】\n${prompt}`
    : prompt;

  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 90_000;

  try {
    const { last, text } = await runSingleShotAgentPrompt({
      sessionPrefix: "ab-compare",
      llmConfig,
      systemPrompt,
      userPrompt: fullUserPrompt,
      timeoutMs,
      signal: options.signal,
      canceledMessage: "对比请求已取消",
      timeoutMessage: `请求超时（>${Math.round(timeoutMs / 1000)}s）`,
    });
    const inputTokens =
      (last.usage?.input || 0) + (last.usage?.cacheRead || 0) + (last.usage?.cacheWrite || 0);
    const outputTokens = last.usage?.output || 0;
    const truncated = (last as { stopReason?: string }).stopReason === "length";
    return {
      ok: true,
      mode: llmConfig.mode,
      model: llmConfig.model,
      text,
      durationMs: Date.now() - startedAt,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      ...(truncated ? { truncated: true } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      mode: llmConfig.mode,
      model: llmConfig.model,
      text: "",
      durationMs: Date.now() - startedAt,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function suggestNextStepsTask(
  deps: EngineAuxTaskDeps,
  options: {
    summary: string;
    userPrompt?: string;
    files?: string[];
    isEn?: boolean;
    roomId?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<{ items: NextStepSuggestionItem[]; model: string; mode: EngineMode }> {
  const summary = String(options.summary || "").trim();
  if (!summary) throw new Error("缺少本轮回复内容，无法生成推荐");
  const llmConfig = await deps.resolveTurnLlmConfig(options.roomId);
  if (!isLiveModelApiConfig(llmConfig)) {
    throw new Error("当前通道不支持智能推荐（仅 API 通道可用）");
  }
  const prompts = buildNextStepPrompts({
    summary,
    userPrompt: options.userPrompt,
    files: options.files,
    isEn: options.isEn,
  });
  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : 25_000;

  const { text } = await runSingleShotAgentPrompt({
    sessionPrefix: "next-steps",
    llmConfig,
    systemPrompt: prompts.systemPrompt,
    userPrompt: prompts.userPrompt,
    timeoutMs,
    signal: options.signal,
    canceledMessage: "已取消",
    timeoutMessage: "推荐生成超时",
  });
  if (!text) throw new Error("模型返回内容为空");
  const items = parseNextStepSuggestions(text);
  if (items.length === 0) throw new Error("模型未返回可用的推荐");
  return { items, model: llmConfig.model, mode: llmConfig.mode };
}
