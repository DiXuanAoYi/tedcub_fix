import React, { useMemo, useState } from "react";
import { Pencil, Sparkles, X } from "lucide-react";
import type { ChatMessage } from "../api";

interface SuggestionItem {
  id: string;
  label: string;
  prompt: string;
  tone?: "normal" | "recovery";
}

interface NextStepSuggestionsProps {
  latestAssistantMessage: ChatMessage | null;
  visible: boolean;
  isEn?: boolean;
  onSendPrompt: (prompt: string) => void;
  onFillPrompt: (prompt: string) => void;
}

const PREF_KEY = "tedcub_next_step_suggestions_enabled";

export function deriveNextStepSuggestions(
  msg: ChatMessage | null,
  isEn = false,
): SuggestionItem[] {
  if (!msg || msg.role !== "assistant") return [];
  const text = msg.content || "";
  const isErrorOrAborted = Boolean(
    msg.meta?.aborted || msg.meta?.timedOut || msg.meta?.error,
  );

  if (isErrorOrAborted) {
    return isEn
      ? [
          { id: "resume", label: "↻ Resume from last step", prompt: "Please continue seamlessly from the last completed step without repeating already-applied edits.", tone: "recovery" },
          { id: "diagnose", label: "🩺 Diagnose root cause", prompt: "Analyze the exact root cause of the interruption/error above and propose the minimal fix.", tone: "recovery" },
          { id: "verify", label: "🧪 Run Verify check", prompt: "Use dispatch_subagent with role=verify to check current workspace health and test status.", tone: "recovery" },
        ]
      : [
          { id: "resume", label: "↻ 断点自动续跑", prompt: "请承接刚才已完成的步骤继续往下推进，不要重复已经成功落盘的改动。", tone: "recovery" },
          { id: "diagnose", label: "🩺 定位报错根因", prompt: "请直接定位上述中断或报错的根本原因，给出最精简的修复方案。", tone: "recovery" },
          { id: "verify", label: "🧪 派 Verify 检查现场", prompt: "请调用 dispatch_subagent 派生 Verify 子代理检查当前工作区状态与测试结果。", tone: "recovery" },
        ];
  }

  const hasMutations = Array.isArray(msg.meta?.fileMutations) && msg.meta!.fileMutations!.length > 0;
  if (hasMutations) {
    return isEn
      ? [
          { id: "verify-code", label: "🧪 Verify & Code Review", prompt: "Use dispatch_subagent (role=verify) to run typecheck/tests and review high-confidence bugs in these changes." },
          { id: "commit-msg", label: "📦 Draft commit summary", prompt: "Summarize these file mutations into a concise Conventional Commit message and checklist." },
          { id: "edge-cases", label: "🔍 Check edge cases", prompt: "Inspect edge cases, concurrency races, or missing unit tests for the files just modified." },
        ]
      : [
          { id: "verify-code", label: "🧪 派 Verify 独立验证与审查", prompt: "请调用 dispatch_subagent 派生 Verify 子代理跑 typecheck/测试并审查本次改动的高置信度 Bug。" },
          { id: "commit-msg", label: "📦 生成 Git 提交说明", prompt: "请把本次文件改动整理成精简的 Conventional Commit 说明与改动清单。" },
          { id: "edge-cases", label: "🔍 排查边界与补单测", prompt: "请排查刚刚修改的代码是否存在边界条件遗漏，并补充核心单元测试。" },
        ];
  }

  const hasVisual = /```(?:svg|html|htm)\b/i.test(text) || /###\s*交付成果/i.test(text);
  if (hasVisual) {
    return isEn
      ? [
          { id: "polish", label: "🎨 Polish visual details", prompt: "Refine the visual hierarchy, spacing, color contrast, and typography of the output above." },
          { id: "responsive", label: "📱 Adapt responsive layout", prompt: "Make the visual/HTML layout adapt cleanly to narrow right-pane and mobile viewports." },
          { id: "export", label: "💾 Save as standalone file", prompt: "Write the final polished version to a standalone file in the workspace so I can inspect Diff and source." },
        ]
      : [
          { id: "polish", label: "🎨 精修配色与视觉层次", prompt: "请进一步优化上面成品的配色对比、留白节奏与细节精致度。" },
          { id: "responsive", label: "📱 适配窄屏与响应式", prompt: "请优化上面 HTML/可视化布局，确保在右侧栏窄屏和移动端都不溢出。" },
          { id: "export", label: "💾 落盘为独立成品文件", prompt: "请将最终版本写入当前工作空间的独立文件中，方便右侧栏预览与查看源码。" },
        ];
  }

  return isEn
    ? [
        { id: "plan", label: "📋 Turn into action plan", prompt: "Turn the conclusions above into a concrete step-by-step implementation checklist before editing code." },
        { id: "explore", label: "🔎 Explore codebase", prompt: "Use dispatch_subagent (role=explore) to locate the exact files and line numbers related to this topic." },
        { id: "implement", label: "⚡ Implement directly", prompt: "Go ahead and implement the recommended approach cleanly with minimal scope." },
      ]
    : [
        { id: "plan", label: "📋 拆解可执行清单", prompt: "先不动代码，请把上面的结论拆成清晰的实施步骤清单与风险点，我确认后执行。" },
        { id: "explore", label: "🔎 派 Explore 定位源码", prompt: "请调用 dispatch_subagent 派生只读 Explore 子代理定位当前仓库中对应的文件与行号。" },
        { id: "implement", label: "⚡ 按方案直接落地", prompt: "按你推荐的方案直接实施代码修改，保持改动精简并附核心自检。" },
      ];
}

export const NextStepSuggestions = React.memo(function NextStepSuggestions({
  latestAssistantMessage,
  visible,
  isEn = false,
  onSendPrompt,
  onFillPrompt,
}: NextStepSuggestionsProps) {
  const [dismissedMsgId, setDismissedMsgId] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(PREF_KEY) !== "0";
    } catch {
      return true;
    }
  });

  const items = useMemo(
    () => deriveNextStepSuggestions(latestAssistantMessage, isEn),
    [latestAssistantMessage, isEn],
  );

  if (!visible || !enabled || !latestAssistantMessage || items.length === 0) return null;
  if (dismissedMsgId === latestAssistantMessage.id) return null;

  return (
    <div className="flex w-full min-w-0 gap-2.5 pt-0.5">
      <div className="w-8 shrink-0" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-400">
          <Sparkles className="h-3 w-3 text-blue-500" />
          <span>{isEn ? "Next:" : "推荐下一步"}</span>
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
        <button
          type="button"
          onClick={() => setDismissedMsgId(latestAssistantMessage.id)}
          title={isEn ? "Hide for this reply" : "收起本轮推荐"}
          className="rounded-full p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
        >
          <X className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => {
            setEnabled(false);
            try {
              window.localStorage.setItem(PREF_KEY, "0");
            } catch {
              // ignore
            }
          }}
          title={isEn ? "Disable next-step suggestions" : "关闭回复后推荐"}
          className="text-[10px] text-slate-300 transition hover:text-slate-500"
        >
          {isEn ? "Mute" : "不再提示"}
        </button>
      </div>
    </div>
  );
});
