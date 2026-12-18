import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  PenLine,
  Send,
  X,
} from "lucide-react";
import type {
  InteractivePromptPayload,
  InteractiveQuestion,
  InteractiveQuestionOption,
} from "../api";
import { useAppPreferences } from "../preferences";

interface QuestionAnswerDraft {
  selectedIds: string[];
  useCustom: boolean;
  customText: string;
}

export interface InteractivePromptSubmitDetail {
  promptId: string;
  selectedOptionIds: string[];
  customText?: string;
}

interface InteractivePromptTrayProps {
  prompt: InteractivePromptPayload | null;
  disabled?: boolean;
  onSubmit: (
    formattedReply: string,
    detail?: InteractivePromptSubmitDetail,
  ) => void | Promise<void>;
  onDismiss: () => void;
}

function createInitialDrafts(
  prompt: InteractivePromptPayload | null,
): Record<string, QuestionAnswerDraft> {
  if (!prompt) return {};
  const map: Record<string, QuestionAnswerDraft> = {};
  for (const q of prompt.questions) {
    map[q.id] = {
      selectedIds: [],
      useCustom: false,
      customText: "",
    };
  }
  return map;
}

function isQuestionAnswered(
  q: InteractiveQuestion,
  draft: QuestionAnswerDraft | undefined,
): boolean {
  if (!draft) return false;
  if (draft.useCustom && draft.customText.trim().length > 0) return true;
  if (draft.selectedIds.length > 0) {
    // In single/confirm mode, if custom is selected, require non-empty custom text
    if (q.kind !== "multi" && draft.useCustom) {
      return draft.customText.trim().length > 0;
    }
    return true;
  }
  return false;
}

export function optionLetterAt(idx: number): string {
  return String.fromCharCode(65 + idx);
}

const COMMON_SHORT_EN_WORDS = new Set([
  "am", "an", "as", "at", "be", "by", "do", "go", "he", "hi", "if", "in", "is", "it",
  "me", "my", "no", "of", "ok", "on", "or", "so", "to", "up", "us", "we",
  "add", "age", "all", "and", "any", "are", "bad", "bag", "bed", "big", "but", "cab",
  "can", "dad", "day", "did", "end", "fed", "for", "get", "had", "has", "her", "his",
  "how", "not", "now", "off", "one", "out", "run", "see", "set", "the", "too", "try",
  "two", "use", "way", "who", "why", "yes", "yet", "you",
]);

export function resolveReferencedOptions(
  q: InteractiveQuestion,
  customText: string,
): Array<{ letter: string; label: string; description?: string }> {
  if (!customText.trim() || q.options.length === 0) return [];
  const maxLetterCode = 65 + Math.min(q.options.length, 26) - 1;
  const found = new Map<string, { label: string; description?: string }>();
  // Match 1-4 consecutive ASCII letters not embedded inside longer English identifiers,
  // so Chinese-mixed combos like "我要AC结合，A为主，C要某个方面" or "A+C" or "选B" all match.
  const re = /(?<![A-Za-z0-9_])([A-Za-z]{1,4})(?![A-Za-z0-9_])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(customText)) !== null) {
    const rawToken = m[1];
    const upper = rawToken.toUpperCase();
    // Skip common English words when lowercase (e.g. "add", "be", "do")
    if (rawToken.length > 1 && rawToken === rawToken.toLowerCase() && COMMON_SHORT_EN_WORDS.has(rawToken)) {
      continue;
    }
    const chars = upper.split("");
    const allValidOptionLetters = chars.every((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 65 && code <= maxLetterCode;
    });
    if (!allValidOptionLetters) continue;
    for (const letter of chars) {
      const idx = letter.charCodeAt(0) - 65;
      const opt = q.options[idx];
      if (opt && !found.has(letter)) {
        found.set(letter, { label: opt.label, description: opt.description });
      }
    }
  }
  return Array.from(found.entries()).map(([letter, info]) => ({
    letter,
    label: info.label,
    ...(info.description ? { description: info.description } : {}),
  }));
}

function buildOptionLegend(q: InteractiveQuestion, isEn: boolean): string {
  if (!q.options.length) return "";
  const lines = q.options.map((opt, idx) => {
    const lt = optionLetterAt(idx);
    return opt.description ? `${lt}. ${opt.label}（${opt.description}）` : `${lt}. ${opt.label}`;
  });
  return isEn
    ? `[Original question options:
${lines.join("\n")}
Map any referenced letters (e.g. A, C, AC) directly to the full option details above and proceed immediately without asking the user to repeat.]`
    : `【原问题完整选项对照】
${lines.join("\n")}
（请直接依据上方各选项的完整内容理解用户自定义回复中的 A/B/C 或组合引用，无需让用户复述，直接按合并后的方案执行。）`;
}

function summarizeQuestionAnswer(
  q: InteractiveQuestion,
  draft: QuestionAnswerDraft | undefined,
  isEn: boolean,
): string {
  if (!draft) return isEn ? "(Unanswered)" : "（未填写）";
  const pickedLabels = draft.selectedIds
    .map((id) => {
      const idx = q.options.findIndex((o) => o.id === id);
      if (idx < 0) return undefined;
      return `${optionLetterAt(idx)}. ${q.options[idx].label}`;
    })
    .filter((v): v is string => Boolean(v));
  const custom = draft.useCustom ? draft.customText.trim() : "";

  const formatCustomWithContext = (rawCustom: string): string => {
    const refs = resolveReferencedOptions(q, rawCustom);
    const refHint =
      refs.length > 0
        ? isEn
          ? ` (mapped: ${refs.map((r) => `${r.letter}=${r.label}`).join("; ")})`
          : `（已识别对应选项：${refs.map((r) => `${r.letter}=${r.label}`).join("；")}）`
        : "";
    const legend = buildOptionLegend(q, isEn);
    const base = isEn ? `Custom: ${rawCustom}${refHint}` : `自定义：${rawCustom}${refHint}`;
    return legend ? `${base}
${legend}` : base;
  };

  if (q.kind === "multi") {
    const parts = [...pickedLabels];
    if (custom) parts.push(formatCustomWithContext(custom));
    return parts.join(isEn ? "; " : "；") || (isEn ? "(Unanswered)" : "（未填写）");
  }
  if (custom) {
    if (pickedLabels.length > 0) {
      return `${pickedLabels[0]}；${formatCustomWithContext(custom)}`;
    }
    return formatCustomWithContext(custom);
  }
  return pickedLabels[0] || (isEn ? "(Unanswered)" : "（未填写）");
}

export function formatInteractivePromptSubmission(
  prompt: InteractivePromptPayload,
  drafts: Record<string, QuestionAnswerDraft>,
  isEn: boolean,
): string {
  if (prompt.questions.length === 1) {
    const q = prompt.questions[0];
    const ans = summarizeQuestionAnswer(q, drafts[q.id], isEn);
    if (q.kind === "confirm") {
      return isEn ? `Confirmation (${q.question}): ${ans}` : `确认「${q.question}」：${ans}`;
    }
    return isEn ? `Re: ${q.question} — ${ans}` : `关于「${q.question}」：${ans}`;
  }

  const header = isEn ? "Confirmed my choices:" : "已确认以下选择：";
  const lines = prompt.questions.map((q, idx) => {
    const ans = summarizeQuestionAnswer(q, drafts[q.id], isEn);
    return `${idx + 1}. **${q.question}**：${ans}`;
  });
  return [header, ...lines].join("\n");
}

/**
 * Layer 1 Seamless Composer Top-Drawer for Interactive Clarification & Confirmation:
 * - Docked flush above ChatComposer using the exact same visual language as TaskPlanTray.
 * - Supports 2/3/4+ options (A/B/C/D...), multi-select, binary Yes/No confirmations,
 *   inline Custom/Other input, multi-step Next -> Next -> Final Confirm & Send wizard,
 *   and seamless coexistence with freeform replies directly inside ChatComposer.
 */
export function InteractivePromptTray({
  prompt,
  disabled = false,
  onSubmit,
  onDismiss,
}: InteractivePromptTrayProps) {
  const { language } = useAppPreferences();
  const isEn = language === "en";

  const [isOpen, setIsOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, QuestionAnswerDraft>>({});
  const customInputRef = useRef<HTMLInputElement | null>(null);

  const promptId = prompt?.id ?? "";
  const questions = prompt?.questions ?? [];
  const total = questions.length;
  const isMultiStep = total > 1;
  const isReviewStep = isMultiStep && stepIdx === total;
  const currentQuestion: InteractiveQuestion | null =
    !isReviewStep && stepIdx < total ? questions[stepIdx] : null;

  // Reset wizard state whenever a new prompt arrives
  useEffect(() => {
    if (!prompt || prompt.questions.length === 0) {
      setIsOpen(false);
      return;
    }
    setDrafts(createInitialDrafts(prompt));
    setStepIdx(0);
    setCollapsed(false);
    setSubmitting(false);
    const raf = window.requestAnimationFrame(() => setIsOpen(true));
    return () => window.cancelAnimationFrame(raf);
  }, [promptId]);

  const currentDraft = currentQuestion ? drafts[currentQuestion.id] : undefined;
  const currentAnswered = currentQuestion
    ? isQuestionAnswered(currentQuestion, currentDraft)
    : true;

  const allAnswered = useMemo(() => {
    if (total === 0) return false;
    return questions.every((q) => isQuestionAnswered(q, drafts[q.id]));
  }, [questions, drafts, total]);

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q, drafts[q.id])).length,
    [questions, drafts],
  );

  // Focus inline custom input when user selects custom row
  useEffect(() => {
    if (!collapsed && currentDraft?.useCustom) {
      const t = window.setTimeout(() => customInputRef.current?.focus(), 30);
      return () => window.clearTimeout(t);
    }
  }, [collapsed, currentQuestion?.id, currentDraft?.useCustom]);

  const selectOption = (q: InteractiveQuestion, opt: InteractiveQuestionOption) => {
    if (disabled || submitting) return;
    setDrafts((prev) => {
      const cur = prev[q.id] || { selectedIds: [], useCustom: false, customText: "" };
      if (q.kind === "multi") {
        const exists = cur.selectedIds.includes(opt.id);
        return {
          ...prev,
          [q.id]: {
            ...cur,
            selectedIds: exists
              ? cur.selectedIds.filter((id) => id !== opt.id)
              : [...cur.selectedIds, opt.id],
          },
        };
      }
      return {
        ...prev,
        [q.id]: {
          ...cur,
          selectedIds: [opt.id],
          useCustom: false,
        },
      };
    });
  };

  const activateCustomMode = (q: InteractiveQuestion) => {
    if (disabled || submitting) return;
    setDrafts((prev) => {
      const cur = prev[q.id] || { selectedIds: [], useCustom: false, customText: "" };
      if (q.kind === "multi") {
        if (cur.useCustom) return prev;
        return {
          ...prev,
          [q.id]: {
            ...cur,
            useCustom: true,
          },
        };
      }
      if (cur.useCustom && cur.selectedIds.length === 0) return prev;
      return {
        ...prev,
        [q.id]: {
          ...cur,
          selectedIds: [],
          useCustom: true,
        },
      };
    });
  };

  const handleCustomBlur = (q: InteractiveQuestion) => {
    if (q.kind !== "multi") return;
    setDrafts((prev) => {
      const cur = prev[q.id];
      if (!cur || !cur.useCustom || cur.customText.trim().length > 0) return prev;
      return {
        ...prev,
        [q.id]: {
          ...cur,
          useCustom: false,
        },
      };
    });
  };

  const updateCustomText = (q: InteractiveQuestion, value: string) => {
    setDrafts((prev) => {
      const cur = prev[q.id] || { selectedIds: [], useCustom: true, customText: "" };
      return {
        ...prev,
        [q.id]: {
          ...cur,
          selectedIds: q.kind === "multi" ? cur.selectedIds : [],
          useCustom: true,
          customText: value,
        },
      };
    });
  };

  const handleConfirmSend = async () => {
    if (!prompt || disabled || submitting || !allAnswered) return;
    setSubmitting(true);
    try {
      const formatted = formatInteractivePromptSubmission(prompt, drafts, isEn);
      const firstQ = prompt.questions[0];
      const firstDraft = firstQ ? drafts[firstQ.id] : undefined;
      await onSubmit(formatted, {
        promptId: prompt.id,
        selectedOptionIds: firstDraft?.selectedIds || [],
        customText: firstDraft?.useCustom ? firstDraft.customText.trim() : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrimaryAction = () => {
    if (!prompt || disabled || submitting) return;
    if (isReviewStep || !isMultiStep) {
      void handleConfirmSend();
      return;
    }
    if (!currentAnswered) return;
    setStepIdx((prev) => Math.min(total, prev + 1));
  };

  if (!prompt || total === 0) {
    return null;
  }

  const isRestartResume = prompt.id.startsWith("inflight_resume:");

  const handleDirectRestartAction = async (choice: "continue" | "dismiss") => {
    if (!prompt || disabled || submitting) return;
    if (choice === "dismiss") {
      onDismiss();
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit("", {
        promptId: prompt.id,
        selectedOptionIds: ["continue"],
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (isRestartResume) {
    return (
      <div
        role="region"
        aria-label={isEn ? "Restart resume prompt" : "重启续做确认"}
        data-testid="interactive-prompt-tray"
        className={`relative z-0 mx-[22px] -mb-px grid transition-[grid-template-rows,opacity] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isOpen ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div
            className={`tedcub-prompt-card rounded-t-[15px] transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isOpen ? "translate-y-0" : "translate-y-2.5"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
              <span className="min-w-0 text-[12.5px] font-medium text-slate-800">
                {isEn
                  ? "Task interrupted by restart. Continue?"
                  : "任务因软件重启中断，是否继续？"}
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={disabled || submitting}
                  onClick={() => void handleDirectRestartAction("dismiss")}
                  className="tedcub-prompt-secondary inline-flex h-7 items-center rounded-lg px-3 text-[11.5px] font-medium leading-none transition-colors"
                >
                  {isEn ? "Not now" : "暂不继续"}
                </button>
                <button
                  type="button"
                  disabled={disabled || submitting}
                  onClick={() => void handleDirectRestartAction("continue")}
                  className="tedcub-prompt-primary inline-flex h-7 items-center rounded-lg px-3 text-[11.5px] font-medium leading-none transition-colors"
                >
                  {submitting
                    ? isEn
                      ? "Resuming…"
                      : "继续中…"
                    : isEn
                      ? "Continue"
                      : "继续执行"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const kindTag = (q: InteractiveQuestion) => {
    if (q.kind === "confirm") return isEn ? "Confirm" : "是否确认";
    if (q.kind === "multi") return isEn ? "Multi-select" : "可多选";
    return isEn ? "Single choice" : "单选";
  };

  return (
    <div
      role="region"
      aria-label={isEn ? "Interactive clarification drawer" : "交互确认抽屉"}
      data-testid="interactive-prompt-tray"
      className={`relative z-0 mx-[22px] -mb-px grid transition-[grid-template-rows,opacity] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isOpen ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0"
      }`}
    >
      <div className="overflow-hidden">
        <div
          className={`tedcub-prompt-card rounded-t-[15px] transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isOpen ? "translate-y-0" : "translate-y-2.5"
          }`}
        >
          {/* Compact Minimalist Top Bar (no loud icon badge, uniform 24px controls, inset border clearance) */}
          <div className="tedcub-prompt-divider flex items-center justify-between gap-2 border-b px-3.5 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {isMultiStep ? (
                <div className="-mx-0.5 -my-1 flex min-w-0 items-center gap-1.5 overflow-x-auto px-0.5 py-1">
                  {questions.map((q, idx) => {
                    const done = isQuestionAnswered(q, drafts[q.id]);
                    const active = !collapsed && stepIdx === idx;
                    const hasHeader = Boolean(q.header && q.header.trim().length > 0);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setCollapsed(false);
                          setStepIdx(idx);
                        }}
                        className={`tedcub-prompt-step inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-full text-[11px] font-medium leading-none tabular-nums transition-colors ${
                          hasHeader ? "min-w-6 px-2.5" : "w-6 p-0"
                        } ${
                          active
                            ? "tedcub-prompt-step--active"
                            : done
                              ? "tedcub-prompt-step--done"
                              : ""
                        }`}
                      >
                        {done && !active ? (
                          <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} />
                        ) : (
                          <span>{idx + 1}</span>
                        )}
                        {hasHeader && <span className="max-w-[72px] truncate">{q.header}</span>}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                  <span className="truncate text-xs font-medium text-slate-800">
                    {prompt.title ||
                      (currentQuestion?.kind === "confirm"
                        ? isEn
                          ? "Confirmation required"
                          : "需要你确认"
                        : isEn
                          ? "Quick clarification"
                          : "需要你做个选择")}
                  </span>
                  {currentQuestion && (
                    <span className="tedcub-prompt-tag inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[10px] font-medium leading-none">
                      {kindTag(currentQuestion)}
                    </span>
                  )}
                </div>
              )}
              {collapsed && (
                <span className="shrink-0 truncate text-[11px] text-slate-400 tabular-nums">
                  {isEn ? `${answeredCount}/${total} answered` : `已选 ${answeredCount}/${total}`}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setCollapsed((c) => !c)}
                title={collapsed ? (isEn ? "Expand" : "展开") : isEn ? "Collapse" : "收起"}
                className="tedcub-prompt-icon-btn flex h-6 w-6 items-center justify-center rounded-md transition-colors"
              >
                {collapsed ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.8} />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} />
                )}
              </button>
              <button
                type="button"
                onClick={onDismiss}
                title={
                  isEn
                    ? "Dismiss (you can still reply in chat box)"
                    : "收起关闭（仍可直接在聊天框回复）"
                }
                className="tedcub-prompt-icon-btn flex h-6 w-6 items-center justify-center rounded-md transition-colors"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          {/* Expandable Body */}
          {!collapsed && (
            <div className="px-3.5 pb-3 pt-2.5">
              {isReviewStep ? (
                /* Final Multi-Step Confirmation Review Screen */
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-slate-800">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span>
                      {isEn ? "Review & Confirm before sending" : "确认你的选择，无误后发送"}
                    </span>
                  </div>
                  <div className="-mx-0.5 max-h-44 space-y-1.5 overflow-y-auto px-0.5 py-0.5">
                    {questions.map((q, idx) => {
                      const answered = isQuestionAnswered(q, drafts[q.id]);
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setStepIdx(idx)}
                          className="tedcub-prompt-option flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-medium text-slate-400">
                              {idx + 1}. {q.question}
                            </div>
                            <div
                              className={`mt-0.5 text-[12.5px] font-medium ${
                                answered ? "text-slate-900" : "text-slate-400"
                              }`}
                            >
                              {summarizeQuestionAnswer(q, drafts[q.id], isEn)}
                            </div>
                          </div>
                          <span className="shrink-0 text-[10.5px] font-medium text-slate-400">
                            {answered
                              ? isEn
                                ? "Edit"
                                : "修改"
                              : isEn
                                ? "Required"
                                : "待填写"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : currentQuestion ? (
                /* Question Step View */
                <div>
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <p className="text-[13px] font-medium leading-snug text-slate-900">
                      {isMultiStep && (
                        <span className="mr-1.5 font-medium text-slate-400 tabular-nums">
                          {stepIdx + 1}/{total}
                        </span>
                      )}
                      {currentQuestion.question}
                    </p>
                    {isMultiStep && (
                      <span className="tedcub-prompt-tag inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[10px] font-medium leading-none">
                        {kindTag(currentQuestion)}
                      </span>
                    )}
                  </div>

                  {/* Option Cards */}
                  {currentQuestion.kind === "confirm" ? (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {currentQuestion.options.map((opt) => {
                        const isSelected =
                          !currentDraft?.useCustom &&
                          Boolean(currentDraft?.selectedIds.includes(opt.id));
                        const isYes = opt.confirmValue === "yes";
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={disabled || submitting}
                            onClick={() => selectOption(currentQuestion, opt)}
                            className={`tedcub-prompt-option flex items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors ${
                              isSelected ? "tedcub-prompt-option--selected" : ""
                            }`}
                          >
                            <span
                              className={`tedcub-prompt-badge flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-medium transition-colors ${
                                isSelected ? "tedcub-prompt-badge--active" : ""
                              }`}
                            >
                              {isYes ? (
                                <Check className="h-3 w-3" strokeWidth={2.2} />
                              ) : (
                                <X className="h-3 w-3" strokeWidth={2} />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium leading-snug">
                                <span className={isSelected ? "text-slate-950" : "text-slate-800"}>
                                  {opt.label}
                                </span>
                                {opt.recommended && (
                                  <span className="tedcub-prompt-rec-tag inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[9.5px] font-medium leading-none">
                                    {isEn ? "Rec" : "推荐"}
                                  </span>
                                )}
                              </div>
                              {opt.description && (
                                <p className="mt-0.5 truncate text-[11px] text-slate-400">
                                  {opt.description}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="-mx-0.5 max-h-48 space-y-1.5 overflow-y-auto px-0.5 py-0.5">
                      {currentQuestion.options.map((opt, idx) => {
                        const letter = String.fromCharCode(65 + idx);
                        const isSelected = Boolean(currentDraft?.selectedIds.includes(opt.id));
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={disabled || submitting}
                            onClick={() => selectOption(currentQuestion, opt)}
                            className={`tedcub-prompt-option flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                              isSelected ? "tedcub-prompt-option--selected" : ""
                            }`}
                          >
                            <span
                              className={`tedcub-prompt-badge mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-medium leading-none transition-colors ${
                                isSelected ? "tedcub-prompt-badge--active" : ""
                              }`}
                            >
                              {currentQuestion.kind === "multi" && isSelected ? (
                                <Check className="h-3 w-3" strokeWidth={2.2} />
                              ) : (
                                letter
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] leading-snug">
                                <span
                                  className={
                                    isSelected
                                      ? "font-medium text-slate-950"
                                      : "font-normal text-slate-800"
                                  }
                                >
                                  {opt.label}
                                </span>
                                {opt.recommended && (
                                  <span className="tedcub-prompt-rec-tag inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[9.5px] font-medium leading-none">
                                    {isEn ? "Recommended" : "推荐"}
                                  </span>
                                )}
                              </div>
                              {opt.description && (
                                <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                                  {opt.description}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Dedicated Custom / Other Row with A/B/C quick reference & live resolution */}
                  {currentQuestion.allowCustom !== false && (() => {
                    const customVal = currentDraft?.customText ?? "";
                    const matchedRefs = resolveReferencedOptions(currentQuestion, customVal);
                    return (
                      <div className="mt-1.5 space-y-1">
                        {currentDraft?.useCustom && currentQuestion.options.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 px-1 text-[10.5px] text-slate-500">
                            <span>{isEn ? "Quick ref:" : "快捷引用:"}</span>
                            {currentQuestion.options.map((opt, idx) => {
                              const lt = optionLetterAt(idx);
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    activateCustomMode(currentQuestion);
                                    const next = customVal ? `${customVal} ${lt}` : lt;
                                    updateCustomText(currentQuestion, next);
                                    customInputRef.current?.focus();
                                  }}
                                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-slate-400 hover:bg-slate-50"
                                  title={opt.label}
                                >
                                  {lt}
                                </button>
                              );
                            })}
                            <span className="text-[10px] text-slate-400">
                              {isEn ? "(Type A/B/C directly — auto-mapped)" : "（可直接写 A/B/C，提交时自动附带选项内容）"}
                            </span>
                          </div>
                        )}
                        <div
                          onClick={() => {
                            activateCustomMode(currentQuestion);
                            customInputRef.current?.focus();
                          }}
                          className={`tedcub-prompt-custom flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors ${
                            currentDraft?.useCustom
                              ? "tedcub-prompt-custom--active"
                              : "cursor-pointer"
                          }`}
                        >
                          <span
                            className={`tedcub-prompt-badge flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-colors ${
                              currentDraft?.useCustom ? "tedcub-prompt-badge--active" : ""
                            }`}
                          >
                            <PenLine className="h-3 w-3" strokeWidth={1.8} />
                          </span>
                          <input
                            ref={customInputRef}
                            type="text"
                            disabled={disabled || submitting}
                            value={customVal}
                            onClick={(e) => e.stopPropagation()}
                            onFocus={() => activateCustomMode(currentQuestion)}
                            onBlur={() => handleCustomBlur(currentQuestion)}
                            onChange={(e) => updateCustomText(currentQuestion, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                e.preventDefault();
                                handlePrimaryAction();
                              }
                            }}
                            placeholder={
                              currentQuestion.customPlaceholder ||
                              (isEn
                                ? "Other / type A, B, C or your own instructions…"
                                : "其他 / 自定义（可直接写 A、B、C 或补充修改意见）…")
                            }
                            className="w-full bg-transparent text-[12.5px] text-slate-900 outline-none placeholder:text-slate-400"
                          />
                        </div>
                        {matchedRefs.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 px-1.5 text-[10.5px] text-emerald-700">
                            <span>{isEn ? "Mapped:" : "自动识别选项："}</span>
                            {matchedRefs.map((r) => (
                              <span key={r.letter} className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium">
                                {r.letter} = {r.label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : null}

              {/* Bottom Action Bar (uniform 28px buttons, neutral gray idle -> progress green active) */}
              <div className="tedcub-prompt-divider mt-2.5 flex items-center justify-between gap-2 border-t pt-2">
                <div className="flex min-w-0 items-center gap-2">
                  {isMultiStep && stepIdx > 0 ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setStepIdx((prev) => Math.max(0, prev - 1))}
                      className="tedcub-prompt-secondary inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium leading-none transition-colors"
                    >
                      <ArrowLeft className="h-3 w-3" strokeWidth={1.9} />
                      <span>
                        {isReviewStep ? (isEn ? "Back" : "返回修改") : isEn ? "Previous" : "上一步"}
                      </span>
                    </button>
                  ) : (
                    <span className="truncate text-[11px] text-slate-400">
                      {isEn
                        ? "Or reply freely in the chat box below"
                        : "也可直接在下方聊天框输入回复"}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isMultiStep && !isReviewStep ? (
                    <button
                      type="button"
                      disabled={disabled || submitting || !currentAnswered}
                      onClick={handlePrimaryAction}
                      className="tedcub-prompt-primary inline-flex h-7 items-center gap-1 rounded-lg px-3 text-[11.5px] font-medium leading-none transition-colors"
                    >
                      <span>
                        {stepIdx === total - 1
                          ? isEn
                            ? "Next: Review"
                            : "下一步 · 确认"
                          : isEn
                            ? "Next"
                            : "下一步"}
                      </span>
                      <ArrowRight className="h-3 w-3" strokeWidth={2} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled || submitting || !allAnswered}
                      onClick={() => void handleConfirmSend()}
                      className="tedcub-prompt-primary inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-[11.5px] font-medium leading-none transition-colors"
                    >
                      <Send className="h-3 w-3" strokeWidth={1.9} />
                      <span>
                        {submitting
                          ? isEn
                            ? "Sending…"
                            : "发送中…"
                          : isEn
                            ? "Confirm & Send"
                            : "确认发送"}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
