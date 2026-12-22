import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Sparkles, X } from "lucide-react";
import type { ChatMessage } from "../api";
import { useNextStepPrefs } from "../hooks/useNextStepPrefs";
import { hasDeliverableMutation, hasInlineVisualBlock } from "../utils/deliverable-files";

export interface SuggestionItem {
  id: string;
  label: string;
  prompt: string;
  tone?: "normal" | "recovery";
}

export interface NextStepDeriveContext {
  /** 本轮改动 / 涉及的文件名（不传则从 msg.meta.fileMutations 自动提取） */
  files?: string[];
  /** 本轮主题（不传则从回复正文首行 / 用户提问自动提取） */
  topic?: string;
}

interface NextStepSuggestionsProps {
  latestAssistantMessage: ChatMessage | null;
  visible: boolean;
  sending?: boolean;
  isEn?: boolean;
  roomId?: string;
  previousUserMessage?: string | null;
  onSendPrompt: (prompt: string) => void;
  onFillPrompt: (prompt: string) => void;
}

/** 本轮改动/涉及的文件名（basename，去重，最多 4 个）。 */
export function pickNextStepFiles(msg: ChatMessage | null): string[] {
  if (!msg) return [];
  const muts = Array.isArray(msg.meta?.fileMutations) ? msg.meta!.fileMutations! : [];
  const names: string[] = [];
  for (const mut of muts) {
    const p = String((mut as { path?: unknown } | null)?.path || "").trim();
    if (!p) continue;
    const base = p.split(/[\\/]/).pop() || p;
    if (base && !names.includes(base)) names.push(base);
    if (names.length >= 4) break;
  }
  return names;
}

/** 从回复正文里挑一句短主题（首行有效文字，去掉 markdown 记号，截到 20 字）。 */
export function extractNextStepTopic(text: string): string {
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw
      .replace(/^[\s#>*\-\d.、]+/, "")
      .replace(/[*`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line.length < 2) continue;
    if (/^[|\-:\s]+$/.test(line)) continue;
    if (line.startsWith("```")) continue;
    return line.length > 20 ? `${line.slice(0, 20)}…` : line;
  }
  return "";
}

/** 首条回复里的用户提问（用于模板主题兜底）。 */
function deriveTopic(msg: ChatMessage, ctx?: NextStepDeriveContext): string {
  if (ctx?.topic) return ctx.topic;
  const fromReply = extractNextStepTopic(msg.content || "");
  if (fromReply) return fromReply;
  return "";
}

function joinFiles(files: string[]): string {
  if (files.length === 0) return "";
  return files.slice(0, 3).join("、") + (files.length > 3 ? " 等" : "");
}

/**
 * 模板兜底推荐（零延迟、零成本）：按本轮改动的文件名 / 回复主题把措辞具体化，
 * 不再是通用话术；智能推荐（模型生成）到达后会被整体替换。
 */
export function deriveNextStepSuggestions(
  msg: ChatMessage | null,
  isEn = false,
  ctx?: NextStepDeriveContext,
): SuggestionItem[] {
  if (!msg || msg.role !== "assistant") return [];
  const text = msg.content || "";
  const isErrorOrAborted = Boolean(
    msg.meta?.aborted || msg.meta?.timedOut || msg.meta?.error,
  );
  const files = (ctx?.files ?? pickNextStepFiles(msg)).slice(0, 4);
  const filesText = joinFiles(files);
  const topic = deriveTopic(msg, ctx);

  if (isErrorOrAborted) {
    return isEn
      ? [
          { id: "resume", label: "↻ Resume from last step", prompt: "Please continue seamlessly from the last completed step without repeating already-applied edits.", tone: "recovery" },
          { id: "diagnose", label: "🩺 Diagnose root cause", prompt: "Analyze the exact root cause of the interruption/error above and propose the minimal fix.", tone: "recovery" },
          { id: "verify", label: "🧪 Run Verify check", prompt: filesText ? `Use dispatch_subagent with role=verify to check workspace health and test status for ${filesText}.` : "Use dispatch_subagent with role=verify to check current workspace health and test status.", tone: "recovery" },
        ]
      : [
          { id: "resume", label: "↻ 断点自动续跑", prompt: "请承接刚才已完成的步骤继续往下推进，不要重复已经成功落盘的改动。", tone: "recovery" },
          { id: "diagnose", label: "🩺 定位报错根因", prompt: "请直接定位上述中断或报错的根本原因，给出最精简的修复方案。", tone: "recovery" },
          { id: "verify", label: "🧪 派 Verify 检查现场", prompt: filesText ? `请调用 dispatch_subagent 派生 Verify 子代理检查当前工作区状态、${filesText} 的改动与测试结果。` : "请调用 dispatch_subagent 派生 Verify 子代理检查当前工作区状态与测试结果。", tone: "recovery" },
        ];
  }

  const hasMutations = files.length > 0;
  if (hasMutations) {
    return isEn
      ? [
          { id: "verify-code", label: "🧪 Verify & Code Review", prompt: `Use dispatch_subagent (role=verify) to run typecheck/tests and review high-confidence bugs in the changes to ${filesText}.` },
          { id: "commit-msg", label: "📦 Draft commit summary", prompt: `Summarize the changes to ${filesText} into a concise Conventional Commit message and checklist.` },
          { id: "edge-cases", label: "🔍 Check edge cases", prompt: `Inspect edge cases, concurrency races, or missing unit tests for ${filesText}.` },
        ]
      : [
          { id: "verify-code", label: "🧪 派 Verify 复查改动", prompt: `请调用 dispatch_subagent 派生 Verify 子代理，对刚改动的 ${filesText} 跑 typecheck/测试并审查高置信度 Bug。` },
          { id: "commit-msg", label: "📦 生成提交说明", prompt: `请把本次对 ${filesText} 的改动整理成精简的 Conventional Commit 说明与改动清单。` },
          { id: "edge-cases", label: "🔍 排查边界与补单测", prompt: `请排查 ${filesText} 是否存在边界条件遗漏，并补充核心单元测试。` },
        ];
  }

  // 交付成果按「落盘的 svg / html / 图片」或内联可视化代码块判定，不再看正文里手写的 ### 交付成果 标题。
  const hasVisual =
    hasInlineVisualBlock(text) ||
    hasDeliverableMutation(msg.meta?.fileMutations as Array<{ path?: unknown }> | undefined);
  if (hasVisual) {
    const subject = topic ? `「${topic}」` : "";
    return isEn
      ? [
          { id: "polish", label: "🎨 Polish visual details", prompt: topic ? `Refine the visual hierarchy, spacing, color contrast, and typography of ${subject}.` : "Refine the visual hierarchy, spacing, color contrast, and typography of the output above." },
          { id: "responsive", label: "📱 Adapt responsive layout", prompt: topic ? `Make ${subject} adapt cleanly to narrow right-pane and mobile viewports.` : "Make the visual/HTML layout adapt cleanly to narrow right-pane and mobile viewports." },
          { id: "export", label: "💾 Save as standalone file", prompt: "Write the final polished version to a standalone file in the workspace so I can inspect Diff and source." },
        ]
      : [
          { id: "polish", label: "🎨 精修配色与视觉层次", prompt: topic ? `请进一步优化${subject}的配色对比、留白节奏与细节精致度。` : "请进一步优化上面成品的配色对比、留白节奏与细节精致度。" },
          { id: "responsive", label: "📱 适配窄屏与响应式", prompt: topic ? `请优化${subject}的布局，确保在右侧栏窄屏和移动端都不溢出。` : "请优化上面 HTML/可视化布局，确保在右侧栏窄屏和移动端都不溢出。" },
          { id: "export", label: "💾 落盘为独立成品文件", prompt: "请将最终版本写入当前工作空间的独立文件中，方便右侧栏预览与查看源码。" },
        ];
  }

  return isEn
    ? [
        { id: "plan", label: "📋 Turn into action plan", prompt: topic ? `Turn the conclusions about ${topic} into a concrete step-by-step implementation checklist with risks before editing code.` : "Turn the conclusions above into a concrete step-by-step implementation checklist before editing code." },
        { id: "explore", label: "🔎 Explore codebase", prompt: topic ? `Use dispatch_subagent (role=explore) to locate the exact files and line numbers related to: ${topic}.` : "Use dispatch_subagent (role=explore) to locate the exact files and line numbers related to this topic." },
        { id: "implement", label: "⚡ Implement directly", prompt: "Go ahead and implement the recommended approach cleanly with minimal scope." },
      ]
    : [
        { id: "plan", label: "📋 拆解可执行清单", prompt: topic ? `先不动代码，请把「${topic}」的结论拆成清晰的实施步骤清单与风险点，我确认后执行。` : "先不动代码，请把上面的结论拆成清晰的实施步骤清单与风险点，我确认后执行。" },
        { id: "explore", label: "🔎 派 Explore 定位源码", prompt: topic ? `请调用 dispatch_subagent 派生只读 Explore 子代理，定位与「${topic}」相关的文件与行号。` : "请调用 dispatch_subagent 派生只读 Explore 子代理定位当前仓库中对应的文件与行号。" },
        { id: "implement", label: "⚡ 按方案直接落地", prompt: "按你推荐的方案直接实施代码修改，保持改动精简并附核心自检。" },
      ];
}

const SMART_CACHE_LIMIT = 60;
const SMART_CACHE_STORAGE_KEY = "tedcub_next_step_smart_cache_v1";
const FRESH_REPLY_WINDOW_MS = 90_000;
const AUTO_DEBOUNCE_MS = 300;
export const MIN_AUTO_SUMMARY_CHARS = 120;

const TRIVIAL_REPLY_RE =
  /^(好的|收到|明白|了解|行|可以|没问题|谢谢|不客气|已?完成|已?保存|已?更新|已?创建|已?删除|ok|okay|done|got it|sure|thanks|thank you|yes|no|yep|nope)[\s!！。.，,]*$/i;

/** 自动模式下跳过短回复或纯寒暄/确认语（手动点「智能」按钮不受限）。 */
export function shouldSkipAutoNextSteps(summary: string): boolean {
  const compact = String(summary || "").replace(/\s+/g, "").trim();
  if (!compact) return true;
  if (TRIVIAL_REPLY_RE.test(String(summary || "").trim())) return true;
  return compact.length < MIN_AUTO_SUMMARY_CHARS;
}

/** 截断回复正文：超长时保留头 400 + 尾 1100 字符，兼顾目标与收尾结论。 */
function buildSummaryForApi(msg: ChatMessage | null): string {
  const text = String(msg?.content || "").trim();
  if (!text) return "";
  if (text.length <= 1500) return text;
  return `${text.slice(0, 400).trimEnd()}\n...\n${text.slice(text.length - 1095).trimStart()}`;
}

/** 判断一条助手消息是否为「近期新回复」（默认 90s 内），用于阻止刷新/切房自动调模型。 */
export function isRecentAssistantMessage(msg: ChatMessage | null, nowMs = Date.now()): boolean {
  if (!msg?.createdAt) return false;
  const ts = Date.parse(msg.createdAt);
  if (!Number.isFinite(ts)) return false;
  return Math.abs(nowMs - ts) <= FRESH_REPLY_WINDOW_MS;
}

/** 智能推荐按「消息 id + 语言 + 副模型」缓存，内存 + localStorage 双层持久化。 */
const smartCache = new Map<string, SuggestionItem[]>();
let smartCacheHydrated = false;

function hydrateSmartCache(): void {
  if (smartCacheHydrated) return;
  smartCacheHydrated = true;
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const raw = window.localStorage.getItem(SMART_CACHE_STORAGE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw) as Array<[string, SuggestionItem[]]>;
    if (!Array.isArray(entries)) return;
    for (const entry of entries.slice(-SMART_CACHE_LIMIT)) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, items] = entry;
      if (typeof key !== "string" || !Array.isArray(items) || items.length === 0) continue;
      smartCache.set(key, items);
    }
  } catch {
    // ignore corrupt cache
  }
}

function persistSmartCache(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const entries = Array.from(smartCache.entries()).slice(-SMART_CACHE_LIMIT);
    window.localStorage.setItem(SMART_CACHE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore quota errors
  }
}

function readSmartCache(key: string): SuggestionItem[] | undefined {
  hydrateSmartCache();
  return smartCache.get(key);
}

function rememberSmart(key: string, items: SuggestionItem[]): void {
  hydrateSmartCache();
  if (smartCache.has(key)) smartCache.delete(key);
  if (smartCache.size >= SMART_CACHE_LIMIT) {
    const oldest = smartCache.keys().next().value;
    if (oldest !== undefined) smartCache.delete(oldest);
  }
  smartCache.set(key, items);
  persistSmartCache();
}

export const NextStepSuggestions = React.memo(function NextStepSuggestions({
  latestAssistantMessage,
  visible,
  sending = false,
  isEn = false,
  roomId,
  previousUserMessage,
  onSendPrompt,
  onFillPrompt,
}: NextStepSuggestionsProps) {
  const [dismissedMsgId, setDismissedMsgId] = useState<string | null>(null);
  const { enabled, mode, modelOverride, setEnabled } = useNextStepPrefs();
  const [smart, setSmart] = useState<{ key: string; items: SuggestionItem[] }>({
    key: "",
    items: [],
  });
  const [loadingKey, setLoadingKey] = useState<string>("");
  const [manualErrorKey, setManualErrorKey] = useState<string>("");

  const prevSendingRef = useRef<boolean>(sending);
  const justFinishedTurnRef = useRef<boolean>(false);
  const freshMsgIdsRef = useRef<Set<string>>(new Set());
  const manualAbortRef = useRef<AbortController | null>(null);

  const msg = latestAssistantMessage;
  const msgId = msg?.id || "";

  // 监测 sending 从 true → false，将紧随其后的最新助手消息标记为「本会话刚完成的回复」。
  useEffect(() => {
    if (prevSendingRef.current && !sending) {
      justFinishedTurnRef.current = true;
    }
    prevSendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    if (!sending && msgId && justFinishedTurnRef.current) {
      freshMsgIdsRef.current.add(msgId);
      justFinishedTurnRef.current = false;
    }
  }, [sending, msgId]);

  const modelKey = modelOverride?.mode
    ? `${modelOverride.mode}:${modelOverride.model || ""}`
    : "default";
  const cacheKey = msgId ? `${msgId}|${isEn ? "en" : "zh"}|${modelKey}` : "";
  const isRecovery = Boolean(msg?.meta?.aborted || msg?.meta?.timedOut || msg?.meta?.error);
  const summaryText = useMemo(() => buildSummaryForApi(msg), [msg]);
  const filesList = useMemo(() => pickNextStepFiles(msg), [msg]);
  const filesKey = filesList.join("|");
  const userPromptText = previousUserMessage || "";

  const templateItems = useMemo(() => deriveNextStepSuggestions(msg, isEn), [msg, isEn]);

  const fetchSmartSuggestions = useCallback(
    async (opts: { signal: AbortSignal; manual: boolean }) => {
      if (!cacheKey || !summaryText) return;
      if (!opts.manual) {
        const cached = readSmartCache(cacheKey);
        if (cached && cached.length > 0) {
          setSmart({ key: cacheKey, items: cached });
          return;
        }
      }
      setLoadingKey(cacheKey);
      setManualErrorKey((cur) => (cur === cacheKey ? "" : cur));
      try {
        const res = await fetch("/api/prompt/next-steps", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: opts.signal,
          body: JSON.stringify({
            msgId: msgId || undefined,
            summary: summaryText,
            userPrompt: userPromptText.slice(-400),
            files: filesList,
            isEn,
            roomId: roomId || undefined,
            ...(modelOverride?.mode
              ? {
                  mode: modelOverride.mode,
                  ...(modelOverride.model ? { model: modelOverride.model } : {}),
                }
              : {}),
          }),
        });
        const data = (await res.json().catch(() => null)) as
          | {
              ok?: boolean;
              items?: Array<{ id?: string; label?: string; prompt?: string }>;
            }
          | null;
        if (!res.ok || !data?.ok || !Array.isArray(data.items)) {
          throw new Error("no-items");
        }
        const items: SuggestionItem[] = data.items
          .filter(
            (it): it is { label: string; prompt: string } =>
              Boolean(
                it &&
                  typeof it.label === "string" &&
                  typeof it.prompt === "string" &&
                  it.label.trim() &&
                  it.prompt.trim(),
              ),
          )
          .slice(0, 3)
          .map((it, i) => ({
            id: `smart-${i + 1}`,
            label: it.label.trim(),
            prompt: it.prompt.trim(),
          }));
        if (items.length === 0) throw new Error("no-items");
        rememberSmart(cacheKey, items);
        setSmart({ key: cacheKey, items });
      } catch (err) {
        if (opts.signal.aborted) return;
        if (opts.manual) setManualErrorKey(cacheKey);
        // 静默回退：保留模板具体化推荐，不打扰用户
        void err;
      } finally {
        setLoadingKey((cur) => (cur === cacheKey ? "" : cur));
      }
    },
    [cacheKey, summaryText, msgId, userPromptText, filesList, isEn, roomId, modelOverride],
  );

  // 切消息时优先同步读取持久化缓存，保证零闪烁复用历史智能结果。
  useEffect(() => {
    if (!cacheKey) return;
    const cached = readSmartCache(cacheKey);
    if (cached && cached.length > 0) {
      setSmart({ key: cacheKey, items: cached });
    }
  }, [cacheKey]);

  // 自动模式：仅在「本会话刚完成 / 90s 内新回复」且非短回复/寒暄时触发，并防抖 300ms。
  useEffect(() => {
    if (!visible || !enabled || mode !== "auto" || !cacheKey || isRecovery) return;
    if (!summaryText) return;
    const cached = readSmartCache(cacheKey);
    if (cached && cached.length > 0) {
      setSmart({ key: cacheKey, items: cached });
      return;
    }
    const isFresh = freshMsgIdsRef.current.has(msgId) || isRecentAssistantMessage(msg);
    if (!isFresh) return;
    if (shouldSkipAutoNextSteps(msg?.content || "")) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchSmartSuggestions({ signal: controller.signal, manual: false });
    }, AUTO_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // filesKey / userPromptText 代表本轮上下文，变化时重取即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, enabled, mode, cacheKey, isRecovery, summaryText, userPromptText, filesKey, isEn, roomId, msgId]);

  // 卸载或切换消息时取消进行中的手动请求。
  useEffect(() => {
    return () => {
      manualAbortRef.current?.abort();
      manualAbortRef.current = null;
    };
  }, [cacheKey]);

  const handleManualSmart = useCallback(() => {
    if (!cacheKey || !summaryText) return;
    manualAbortRef.current?.abort();
    const controller = new AbortController();
    manualAbortRef.current = controller;
    void fetchSmartSuggestions({ signal: controller.signal, manual: true });
  }, [cacheKey, summaryText, fetchSmartSuggestions]);

  if (!visible || !msg) return null;

  // 开关关闭（设置里关掉，或点过气泡里的「不再提示」）：就地保留一个轻量重新开启入口
  if (!enabled) {
    return (
      <div className="flex w-full min-w-0 gap-2.5 pt-0.5">
        <div className="w-8 shrink-0" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEnabled(true)}
            title={
              isEn
                ? "Turn next-step suggestions back on (also in Settings → General)"
                : "重新开启回复后推荐（也可在 设置 → 通用 里打开）"
            }
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 text-[10.5px] font-medium text-slate-500 transition hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700"
          >
            <Sparkles className="h-3 w-3 text-blue-500" />
            <span>
              {isEn ? "Next-step suggestions are off · Re-enable" : "推荐下一步已关闭 · 重新开启"}
            </span>
          </button>
        </div>
      </div>
    );
  }

  if (dismissedMsgId === msg.id) return null;

  const smartItems = smart.key === cacheKey ? smart.items : [];
  const items = smartItems.length > 0 ? smartItems : templateItems;
  if (items.length === 0) return null;
  const isSmart = smartItems.length > 0;
  const isGenerating = loadingKey === cacheKey && !isSmart;

  return (
    <div className="flex w-full min-w-0 gap-2.5 pt-0.5">
      <div className="w-8 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-400">
          <Sparkles className="h-3 w-3 text-blue-500" />
          <span>{isEn ? "Next:" : "推荐下一步"}</span>
          {isGenerating && (
            <span className="text-[10px] text-slate-300">{isEn ? "tailoring…" : "生成中…"}</span>
          )}
          {isSmart && (
            <span
              className="rounded-full bg-blue-50 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-blue-600"
              title={
                isEn
                  ? "Generated by the model for this reply"
                  : "智能推荐：由模型按本轮回复与改动文件生成"
              }
            >
              {isEn ? "Smart" : "智能"}
            </span>
          )}
        </span>
        {items.map((item) => (
          <div
            key={item.id}
            className={`inline-flex items-center overflow-hidden rounded-full border text-[11px] transition ${
              item.tone === "recovery"
                ? "border-rose-200 bg-rose-50/75 text-rose-800 hover:border-rose-300"
                : "border-slate-200/90 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/40"
            }`}
          >
            <button
              type="button"
              onClick={() => onSendPrompt(item.prompt)}
              title={isEn ? "Click to send immediately" : "点击直接发送"}
              className="px-2.5 py-1 font-medium transition hover:text-slate-950"
            >
              {item.label}
            </button>
            <button
              type="button"
              onClick={() => onFillPrompt(item.prompt)}
              title={isEn ? "Fill into composer to edit" : "填入输入框微调后再发"}
              className="border-l border-slate-200/80 px-1.5 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-800"
            >
              <Pencil className="h-2.5 w-2.5" />
            </button>
          </div>
        ))}
        {!isSmart && !isRecovery && !isGenerating && summaryText && (
          <button
            type="button"
            onClick={handleManualSmart}
            title={
              manualErrorKey === cacheKey
                ? isEn
                  ? "Smart generation unavailable (requires API channel); click to retry"
                  : "智能生成暂不可用（需 API 通道或配置副模型），点击重试"
                : isEn
                  ? "Generate tailored next-step suggestions with AI"
                  : "按需调用 AI 生成更贴合本轮内容的推荐"
            }
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10.5px] font-medium transition ${
              manualErrorKey === cacheKey
                ? "border-amber-200 bg-amber-50/70 text-amber-700 hover:border-amber-300"
                : "border-dashed border-slate-300/90 bg-white text-slate-500 hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700"
            }`}
          >
            <Sparkles className="h-2.5 w-2.5 text-blue-500" />
            <span>
              {manualErrorKey === cacheKey
                ? isEn
                  ? "Retry AI"
                  : "重试智能"
                : isEn
                  ? "Smart"
                  : "智能"}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissedMsgId(msg.id)}
          title={isEn ? "Hide for this reply" : "收起本轮推荐"}
          className="rounded-full p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
        >
          <X className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => setEnabled(false)}
          title={
            isEn
              ? "Turn off next-step suggestions (re-enable in Settings → General or under the reply)"
              : "关闭回复后推荐（可在 设置 → 通用 重新开启）"
          }
          className="text-[10px] text-slate-300 transition hover:text-slate-500"
        >
          {isEn ? "Mute" : "不再提示"}
        </button>
      </div>
    </div>
  );
});
