import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Loader2,
  Plus,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  buildOptimizedPrompt,
  inferPromptModelFamily,
  PROMPT_MODIFIER_CHIPS,
  resetPromptPresets,
  savePromptPresets,
  type PromptModelFamily,
  type PromptPresetItem,
} from "../utils/prompt-presets";
import {
  clearSafeguardAudit,
  defaultSafeguardConfig,
  loadSafeguardAuditLog,
  SAFEGUARD_DIMENSIONS,
  saveSafeguardConfig,
  TAINTED_CLEANUP_COMMANDS,
  type SafeguardAuditEntry,
  type SafeguardConfig,
  type SafeguardScanResult,
} from "../utils/safeguard-engine";

const FAMILY_LABELS: Record<PromptModelFamily, string> = {
  deepseek: "DeepSeek",
  codex: "GPT Codex",
  claude: "Claude Code",
  gemini: "Gemini",
};

interface PromptOptimizerPopoverProps {
  rawInput: string;
  mode?: string | null;
  model?: string | null;
  roomId?: string | null;
  isZh: boolean;
  presets: PromptPresetItem[];
  onPresetsChange: (next: PromptPresetItem[]) => void;
  onApplyOptimized: (optimizedText: string) => void;
  onOpenConfigDrawer?: () => void;
}

/** 模型偶尔会把整段结果包在 ``` 围栏里，填入输入框前剥掉最外层围栏。 */
function stripOuterCodeFence(raw: string): string {
  const text = raw.trim();
  const matched = text.match(/^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/);
  return matched ? matched[1].trim() : text;
}

export function PromptOptimizerPopover({
  rawInput,
  mode,
  model,
  roomId,
  isZh,
  presets,
  onPresetsChange,
  onApplyOptimized,
  onOpenConfigDrawer,
}: PromptOptimizerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"optimize" | "presets">("optimize");
  const detectedFamily = inferPromptModelFamily(mode, model);
  const [selectedFamily, setSelectedFamily] = useState<PromptModelFamily>(detectedFamily);
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>(["conclusion-first"]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);

  const familyPresets = useMemo(
    () => presets.filter((p) => p.family === selectedFamily),
    [presets, selectedFamily],
  );
  const activePreset =
    familyPresets.find((p) => p.id === selectedPresetId) ||
    familyPresets.find((p) => p.isDefault) ||
    familyPresets[0];

  const [optStatus, setOptStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [optResult, setOptResult] = useState("");
  const [optError, setOptError] = useState("");
  const [optMeta, setOptMeta] = useState<{ model: string; truncated: boolean } | null>(null);
  const [optSig, setOptSig] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const currentSig = `${rawInput.trim()}||${selectedFamily}||${activePreset?.id || ""}||${[...selectedModifiers].sort().join(",")}`;
  const isStale = optStatus === "done" && optSig !== currentSig;

  const previewText = useMemo(() => {
    if (!activePreset) return rawInput;
    return buildOptimizedPrompt({
      rawInput,
      preset: activePreset,
      modifierIds: selectedModifiers,
    });
  }, [rawInput, activePreset, selectedModifiers]);

  useEffect(() => {
    if (!open) abortRef.current?.abort();
  }, [open]);

  const runOptimize = async () => {
    const raw = rawInput.trim();
    if (!raw) {
      setOptStatus("error");
      setOptError(isZh ? "请先在输入框写下你的需求，再点「开始优化」" : "Type your request in the composer first");
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setOptStatus("loading");
    setOptError("");
    try {
      const res = await fetch("/api/prompt/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          rawInput: raw,
          instruction: activePreset?.template || "",
          instructionName: activePreset?.name || "",
          modifiers: PROMPT_MODIFIER_CHIPS.filter((m) => selectedModifiers.includes(m.id)).map((m) => m.snippet),
          roomId: roomId || undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; text?: string; error?: string; model?: string; truncated?: boolean }
        | null;
      if (!res.ok || !data?.ok || !data?.text) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      setOptResult(stripOuterCodeFence(String(data.text)));
      setOptMeta({ model: String(data.model || model || ""), truncated: Boolean(data.truncated) });
      setOptSig(currentSig);
      setOptStatus("done");
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setOptError((err as Error)?.message || (isZh ? "优化失败，请重试" : "Optimize failed"));
      setOptStatus("error");
    }
  };

  const exportPresetsJson = () => {
    const blob = new Blob([JSON.stringify(presets, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "tedcub-prompt-presets.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const patchPresets = (next: PromptPresetItem[]) => {
    onPresetsChange(next);
    savePromptPresets(next);
  };

  const setDefaultPreset = (item: PromptPresetItem) => {
    patchPresets(
      presets.map((p) => (p.family === item.family ? { ...p, isDefault: p.id === item.id } : p)),
    );
  };

  const updatePresetTemplate = (id: string, template: string) => {
    patchPresets(presets.map((p) => (p.id === id ? { ...p, template } : p)));
  };

  const resetAllPresets = () => {
    onPresetsChange(resetPromptPresets());
  };

  const tabCls = (active: boolean) =>
    `rounded-md px-2 py-1 text-[11px] font-medium transition ${
      active ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
    }`;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setSelectedFamily(detectedFamily);
          const def = presets.find((p) => p.family === detectedFamily && p.isDefault);
          setSelectedPresetId(def?.id || "");
          if (optStatus === "error") setOptStatus("idle");
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          title={isZh ? "提示词优化（调用当前通道模型真实改写，可一键还原原文）" : "Prompt optimizer (rewrites with your current channel model)"}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 text-[11.5px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700"
        >
          <Sparkles className="h-3.5 w-3.5 text-blue-500" />
          <span>{isZh ? "优化" : "Optimize"}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          className="z-50 w-[460px] max-w-[94vw] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              <span>{isZh ? "提示词优化" : "Prompt Optimizer"}</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
                <button type="button" onClick={() => setView("optimize")} className={tabCls(view === "optimize")}>
                  {isZh ? "✨ 优化" : "✨ Optimize"}
                </button>
                <button type="button" onClick={() => setView("presets")} className={tabCls(view === "presets")}>
                  {isZh ? `预设管理 ${presets.length}` : `Presets ${presets.length}`}
                </button>
              </div>
            </div>
          </div>

          <div className="max-h-[68vh] overflow-y-auto p-3.5 text-slate-800">
            {view === "optimize" ? (
              <>
                <div className="mb-2 flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px]">
                  {(["deepseek", "codex", "claude", "gemini"] as PromptModelFamily[]).map((fam) => (
                    <button
                      key={fam}
                      type="button"
                      onClick={() => {
                        setSelectedFamily(fam);
                        const def = presets.find((p) => p.family === fam && p.isDefault);
                        setSelectedPresetId(def?.id || "");
                      }}
                      className={`flex-1 rounded-md py-1 font-medium transition ${
                        selectedFamily === fam
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {FAMILY_LABELS[fam]}
                    </button>
                  ))}
                </div>

                <div className="mb-2 flex flex-wrap gap-1">
                  {familyPresets.map((p) => {
                    const active = activePreset?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedPresetId(p.id)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                          active
                            ? "border-blue-500 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <span>{p.name}</span>
                        {p.badge && (
                          <span className="rounded bg-blue-100 px-1 text-[9.5px] text-blue-700">{p.badge}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mb-2 flex flex-wrap gap-1">
                  {PROMPT_MODIFIER_CHIPS.map((mod) => {
                    const on = selectedModifiers.includes(mod.id);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() =>
                          setSelectedModifiers((prev) =>
                            prev.includes(mod.id) ? prev.filter((x) => x !== mod.id) : [...prev, mod.id],
                          )
                        }
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                          on
                            ? "bg-blue-600 text-white"
                            : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {mod.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mb-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
                  <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold text-slate-500">
                    <span>{isZh ? "你的原始输入" : "Your draft"}</span>
                    <span className="font-normal text-slate-400">
                      {rawInput.trim().length} {isZh ? "字" : "chars"}
                    </span>
                  </div>
                  <div className="max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-600">
                    {rawInput.trim() || (isZh ? "（输入框为空，请先写下你的需求）" : "(Composer is empty)")}
                  </div>
                </div>

                {optStatus === "loading" && (
                  <div className="mb-2 flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 p-2.5 text-[11.5px] text-blue-800">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    <span>
                      {isZh ? `正在调用 ${model || "当前通道"} 改写提示词…` : "Rewriting with the current channel model…"}
                    </span>
                  </div>
                )}
                {optStatus === "error" && (
                  <div className="mb-2 rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 text-[11.5px] leading-relaxed text-rose-800">
                    {optError}
                  </div>
                )}
                {optStatus === "done" && (
                  <div className="mb-2 rounded-xl border border-blue-200 bg-blue-50/40 p-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2 text-[10.5px] font-semibold text-blue-700">
                      <span>{isZh ? "优化结果" : "Optimized"}</span>
                      <span className="truncate font-normal text-blue-600/80">{optMeta?.model}</span>
                    </div>
                    {isStale && (
                      <div className="mb-1 text-[10.5px] text-amber-700">
                        {isZh ? "草稿或选项已改动，点「重新优化」可刷新结果" : "Draft changed — re-run to refresh"}
                      </div>
                    )}
                    {optMeta?.truncated && (
                      <div className="mb-1 text-[10.5px] text-amber-700">
                        {isZh ? "模型输出触达上限被截断，建议重试或调高 maxTokens" : "Model output was truncated"}
                      </div>
                    )}
                    <div className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-slate-800">
                      {optResult}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onApplyOptimized(previewText);
                      setOpen(false);
                    }}
                    title={isZh ? "不调用模型，直接把所选预设模板拼接到原文前面填入" : "Merge the selected template without calling a model"}
                    className="text-[10.5px] font-medium text-slate-500 hover:text-slate-800 hover:underline"
                  >
                    {isZh ? "不想等？仅套模板填入" : "Skip: merge template only"}
                  </button>
                  <div className="flex items-center gap-1.5">
                    {optStatus === "done" && (
                      <button
                        type="button"
                        onClick={() => void runOptimize()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{isZh ? "重新优化" : "Re-run"}</span>
                      </button>
                    )}
                    {optStatus === "done" ? (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyOptimized(optResult);
                          setOpen(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-blue-700"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{isZh ? "填入输入框" : "Fill Composer"}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={optStatus === "loading" || !rawInput.trim()}
                        onClick={() => void runOptimize()}
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {optStatus === "loading" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {optStatus === "loading"
                            ? isZh ? "优化中…" : "Optimizing…"
                            : isZh ? "开始优化" : "Optimize"}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 text-right text-[10px] text-slate-400">
                  {isZh ? "由当前通道模型真实改写；填入后可一键「还原原文」" : "Rewritten by your current channel model; undo available"}
                </div>
              </>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-slate-700">
                    {isZh ? `共 ${presets.length} 套分模型预设（可编辑模板 / 设为默认）` : `${presets.length} model presets`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={exportPresetsJson}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                    >
                      <Download className="h-3 w-3" />
                      {isZh ? "导出 JSON" : "Export"}
                    </button>
                    <button
                      type="button"
                      onClick={resetAllPresets}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {isZh ? "恢复出厂" : "Reset"}
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {(["deepseek", "codex", "claude", "gemini"] as PromptModelFamily[]).map((fam) => {
                    const group = presets.filter((p) => p.family === fam);
                    return (
                      <div key={fam} className="space-y-1.5 rounded-xl border border-slate-200 p-2.5">
                        <div className="text-[11px] font-bold text-slate-900">
                          {FAMILY_LABELS[fam]}（{group.length} 套）
                        </div>
                        {group.map((item) => {
                          const isEditing = editingPresetId === item.id;
                          return (
                            <div key={item.id} className="rounded-lg border border-slate-100 bg-slate-50/70 p-2">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                                  <span>{item.name}</span>
                                  {item.isDefault && (
                                    <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[9.5px] text-blue-700">
                                      默认
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10.5px]">
                                  {!item.isDefault && (
                                    <button
                                      type="button"
                                      onClick={() => setDefaultPreset(item)}
                                      className="text-blue-600 hover:underline"
                                    >
                                      设为默认
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingPresetId(isEditing ? null : item.id)}
                                    className="text-slate-600 hover:text-slate-900"
                                  >
                                    {isEditing ? "收起" : "编辑"}
                                  </button>
                                </div>
                              </div>
                              {isEditing && (
                                <textarea
                                  rows={5}
                                  value={item.template}
                                  onChange={(e) => updatePresetTemplate(item.id, e.target.value)}
                                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white p-2 text-[11px] leading-relaxed outline-none focus:border-blue-400"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                {onOpenConfigDrawer && (
                  <div className="mt-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenConfigDrawer();
                      }}
                      className="text-[10.5px] font-medium text-slate-500 hover:text-slate-800 hover:underline"
                    >
                      {isZh ? "需要 Claude 防封安检配置？打开检验中心 →" : "Claude safeguard settings →"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface SafeguardInterceptModalProps {
  scan: SafeguardScanResult | null;
  isZh: boolean;
  onClose: () => void;
  onApplySanitized: (cleanText: string, dropRiskyAttachments: boolean) => void;
  onForceSend: () => void;
  onRerouteNonClaude?: () => void;
}

export function SafeguardInterceptModal({
  scan,
  isZh,
  onClose,
  onApplySanitized,
  onForceSend,
  onRerouteNonClaude,
}: SafeguardInterceptModalProps) {
  if (!scan) return null;
  const isBlocked = scan.level === "block";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-red-200 bg-white shadow-2xl">
        <div
          className={`flex items-center justify-between px-4 py-3 ${
            isBlocked ? "bg-red-600 text-white" : "bg-amber-500 text-white"
          }`}
        >
          <div className="flex items-center gap-2 text-[13.5px] font-bold">
            <ShieldAlert className="h-4 w-4" />
            <span>
              {isBlocked
                ? isZh ? "Claude Code 防封安检已拦截高危输入" : "Claude Safeguard Blocked High-Risk Input"
                : isZh ? "Claude Code 防封安检风险提醒" : "Claude Safeguard Warning"}
            </span>
          </div>
          <span className="rounded-full bg-black/20 px-2 py-0.5 font-mono text-[11px]">
            风险分 {scan.score}/100
          </span>
        </div>

        <div className="max-h-[62vh] space-y-3 overflow-y-auto p-4 text-[12px]">
          {scan.hits.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                {isZh ? `命中 ${scan.hits.length} 项安检规则：` : `${scan.hits.length} rule hit(s):`}
              </div>
              {scan.hits.map((h, i) => (
                <div
                  key={`${h.dimId}-${i}`}
                  className={`rounded-xl border p-2.5 ${
                    h.severity === "block"
                      ? "border-red-200 bg-red-50/80 text-red-950"
                      : h.severity === "warn"
                        ? "border-amber-200 bg-amber-50/80 text-amber-950"
                        : "border-sky-200 bg-sky-50/80 text-sky-950"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span>{h.label}</span>
                    <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px]">
                      {h.matchedText}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] opacity-85">{h.hint}</div>
                </div>
              ))}
            </div>
          )}

          {scan.riskyAttachments.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-2.5">
              <div className="mb-1 text-[11px] font-bold text-red-800">
                {isZh ? "高危附件拦截（建议移除）：" : "Risky Attachments:"}
              </div>
              {scan.riskyAttachments.map((a, i) => (
                <div key={i} className="text-[11px] text-red-900">
                  • <span className="font-mono font-semibold">{a.name}</span> — {a.reason}
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <div className="mb-1 text-[10.5px] font-semibold text-slate-500">
              {isZh ? "一键净化脱敏预览（已清洗零宽水印、时间指纹与高敏词）：" : "Sanitized Preview:"}
            </div>
            <div className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-700">
              {scan.sanitizedText || "（净化后为空，请改写需求）"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-600 hover:bg-slate-100"
          >
            {isZh ? "返回修改" : "Edit Input"}
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            {onRerouteNonClaude && (
              <button
                type="button"
                onClick={onRerouteNonClaude}
                className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11.5px] font-semibold text-sky-800 hover:bg-sky-100"
              >
                {isZh ? "⇄ 切换非 Claude 通道" : "Switch Non-Claude"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onApplySanitized(scan.sanitizedText, scan.riskyAttachments.length > 0)}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-emerald-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isZh ? "一键净化脱敏并填入" : "Sanitize & Fill"}</span>
            </button>
            {!isBlocked && (
              <button
                type="button"
                onClick={onForceSend}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800"
              >
                {isZh ? "仍要发送" : "Send Anyway"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface SafeguardConfigDrawerProps {
  open: boolean;
  onClose: () => void;
  isZh: boolean;
  config: SafeguardConfig;
  onConfigChange: (next: SafeguardConfig) => void;
}

const HEALTH_CHECK_ITEMS = [
  { id: "play_only", weight: 25, label: "已通过 Google Play 完成订阅支付（未使用网页端 Google Pay 直付或高风险 Apple ID）" },
  { id: "clean_ip", weight: 25, label: "使用固定干净住宅/原生节点，避免高频切换多国 IP 或多人共享节点" },
  { id: "no_tainted", weight: 20, label: "当前项目未在被封号环境中使用过，或已完成零宽水印与历史去污" },
  { id: "strip_fp", weight: 15, label: "已开启 D3 时间/中文路径指纹剥离与 E1 零宽水印清洗" },
  { id: "polite_eng", weight: 15, label: "全程使用平稳工程语言，避免情绪化辱骂与越狱试探" },
];

export function SafeguardConfigDrawer({
  open,
  onClose,
  isZh,
  config,
  onConfigChange,
}: SafeguardConfigDrawerProps) {
  const [tab, setTab] = useState<"safeguard" | "payment" | "audit">("safeguard");
  const [customWordInput, setCustomWordInput] = useState("");
  const [whitelistInput, setWhitelistInput] = useState("");
  const [taintedInput, setTaintedInput] = useState("");
  const [copiedCleanup, setCopiedCleanup] = useState(false);
  const [auditLogs, setAuditLogs] = useState<SafeguardAuditEntry[]>(() => loadSafeguardAuditLog());
  const [healthChecked, setHealthChecked] = useState<Record<string, boolean>>({
    play_only: true,
    strip_fp: true,
    polite_eng: true,
  });

  if (!open) return null;

  const updateCfg = (patch: Partial<SafeguardConfig>) => {
    const next = { ...config, ...patch };
    onConfigChange(next);
    saveSafeguardConfig(next);
  };

  const healthScore = HEALTH_CHECK_ITEMS.reduce(
    (sum, item) => sum + (healthChecked[item.id] ? item.weight : 0),
    0,
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-[460px] flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2 text-[13.5px] font-bold text-slate-900">
            <Shield className="h-4 w-4 text-emerald-600" />
            <span>{isZh ? "检验中心 · 安检 / 支付体检 / 审计" : "Inspection Hub"}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-medium">
          {[
            { id: "safeguard", label: "🛡 12维安检" },
            { id: "payment", label: "💳 支付体检" },
            { id: "audit", label: "📋 审计日志" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                if (t.id === "audit") setAuditLogs(loadSafeguardAuditLog());
              }}
              className={`rounded-lg py-1.5 transition ${
                tab === t.id
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-white hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[11.5px]">
          {tab === "safeguard" && (
            <>
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div>
                  <div className="font-semibold text-emerald-950">Claude 发送前强制 12 维安检</div>
                  <div className="text-[10.5px] text-emerald-800">
                    仅在切换至 Claude 通道时激活，拦截高危内容、零宽水印与染毒项目传染
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => updateCfg({ enabled: e.target.checked })}
                  className="h-4 w-4 accent-emerald-600"
                />
              </div>

              <div className="space-y-1.5 rounded-xl border border-slate-200 p-3">
                <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                  <span>12 维全域防封规则开关</span>
                  <button
                    type="button"
                    onClick={() => {
                      const def = defaultSafeguardConfig();
                      onConfigChange(def);
                      saveSafeguardConfig(def);
                    }}
                    className="text-[10.5px] text-blue-600 hover:underline"
                  >
                    恢复默认
                  </button>
                </div>
                {SAFEGUARD_DIMENSIONS.map((d) => (
                  <label
                    key={d.id}
                    className="flex cursor-pointer items-start justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-slate-800">
                        <span>{d.label}</span>
                        <span
                          className={`rounded px-1 text-[9.5px] font-bold ${
                            d.defaultAction === "block"
                              ? "bg-red-100 text-red-700"
                              : d.defaultAction === "warn"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-700"
                          }`}
                        >
                          {d.defaultAction === "block" ? "强拦" : d.defaultAction === "warn" ? "警示" : "清洗"}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500">{d.description}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(config.dimEnabled[d.id])}
                      onChange={(e) =>
                        updateCfg({
                          dimEnabled: { ...config.dimEnabled, [d.id]: e.target.checked },
                        })
                      }
                      className="mt-1 h-3.5 w-3.5 shrink-0 accent-slate-900"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-2 rounded-xl border border-red-200 bg-red-50/40 p-3">
                <div className="font-semibold text-red-900">☢ 染毒 / 曾封号项目隔离表（E2）</div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={taintedInput}
                    onChange={(e) => setTaintedInput(e.target.value)}
                    placeholder="输入曾触发封号的项目名或目录片段…"
                    className="min-w-0 flex-1 rounded-lg border border-red-200 bg-white px-2 py-1 font-mono text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = taintedInput.trim();
                      if (!v) return;
                      updateCfg({ taintedProjects: Array.from(new Set([...config.taintedProjects, v])) });
                      setTaintedInput("");
                    }}
                    className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    加入隔离
                  </button>
                </div>
                {config.taintedProjects.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {config.taintedProjects.map((p) => (
                      <span
                        key={p}
                        className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 font-mono text-[10.5px] text-red-800"
                      >
                        {p}
                        <button
                          type="button"
                          onClick={() =>
                            updateCfg({ taintedProjects: config.taintedProjects.filter((x) => x !== p) })
                          }
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(TAINTED_CLEANUP_COMMANDS);
                      setCopiedCleanup(true);
                      window.setTimeout(() => setCopiedCleanup(false), 1800);
                    } catch {
                      // ignore
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[10.5px] font-medium text-red-700 hover:bg-red-50"
                >
                  {copiedCleanup ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedCleanup ? "已复制 4 步去污清洗命令" : "复制封号项目 4 步去污清洗命令"}</span>
                </button>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="font-semibold text-slate-800">自定义拦截词 / 技术白名单</div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={customWordInput}
                    onChange={(e) => setCustomWordInput(e.target.value)}
                    placeholder="添加自定义强拦截词…"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = customWordInput.trim();
                      if (!v) return;
                      updateCfg({ customBlockWords: Array.from(new Set([...config.customBlockWords, v])) });
                      setCustomWordInput("");
                    }}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                {config.customBlockWords.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {config.customBlockWords.map((w) => (
                      <span key={w} className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] text-rose-700">
                        {w}
                        <button type="button" onClick={() => updateCfg({ customBlockWords: config.customBlockWords.filter((x) => x !== w) })}>
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex gap-1.5 pt-1">
                  <input
                    type="text"
                    value={whitelistInput}
                    onChange={(e) => setWhitelistInput(e.target.value)}
                    placeholder="添加技术白名单（放行正常工程词）…"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const v = whitelistInput.trim();
                      if (!v) return;
                      updateCfg({ whitelistWords: Array.from(new Set([...config.whitelistWords, v])) });
                      setWhitelistInput("");
                    }}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {config.whitelistWords.map((w) => (
                    <span key={w} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] text-emerald-700">
                      {w}
                      <button type="button" onClick={() => updateCfg({ whitelistWords: config.whitelistWords.filter((x) => x !== w) })}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === "payment" && (
            <>
              <div className="rounded-xl border-2 border-red-500 bg-red-50/90 p-3 text-red-950">
                <div className="flex items-center gap-1.5 text-[12px] font-extrabold text-red-700">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>⚠ 支付强审查红线：只能使用 Google Play 支付！</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed">
                  <strong>只能使用 Google Play 支付！</strong>严禁在网页端直接使用 Google Pay 绑卡直付（账单地址、发卡行地区与网络环境不一致极易瞬间触发强审查封号）。
                </p>
                <p className="mt-1.5 text-[11px] leading-relaxed text-red-900">
                  <strong>Apple ID 订阅暗箱风控提醒：</strong>近期大量用户反馈 Apple ID 扣款成功后仍显示未订阅甚至直接封号，风险极高，务必谨慎使用主力账号尝试。
                </p>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Claude 账号健康度自检</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                      healthScore >= 80
                        ? "bg-emerald-100 text-emerald-800"
                        : healthScore >= 50
                          ? "bg-amber-100 text-amber-800"
                          : "bg-red-100 text-red-800"
                    }`}
                  >
                    {healthScore} / 100
                  </span>
                </div>
                {HEALTH_CHECK_ITEMS.map((item) => (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-start gap-2 rounded-lg p-1.5 hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(healthChecked[item.id])}
                      onChange={(e) =>
                        setHealthChecked((prev) => ({ ...prev, [item.id]: e.target.checked }))
                      }
                      className="mt-0.5 h-3.5 w-3.5 accent-emerald-600"
                    />
                    <span className="text-[11px] text-slate-700">{item.label}</span>
                  </label>
                ))}
              </div>
            </>
          )}

          {tab === "audit" && (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">最近安检记录（{auditLogs.length}）</span>
                <button
                  type="button"
                  onClick={() => {
                    clearSafeguardAudit();
                    setAuditLogs([]);
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                  清空日志
                </button>
              </div>
              {auditLogs.length === 0 ? (
                <div className="py-10 text-center text-slate-400">暂无安检拦截或净化记录</div>
              ) : (
                <div className="space-y-1.5">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-[11px]">
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span className="font-mono">{log.ts} · {log.model}</span>
                        <span className="font-semibold uppercase">{log.decision} ({log.score})</span>
                      </div>
                      <div className="mt-0.5 text-slate-700">{log.summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function SafeguardStatusPill({
  isClaude,
  enabled,
  riskScore,
  onClick,
}: {
  isClaude: boolean;
  enabled: boolean;
  riskScore: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={
        isClaude
          ? "检验：Claude 12 维防封安检预警与配置"
          : "检验：Claude 防封安检 / 支付体检 / 审计（切换 Claude 通道自动生效）"
      }
      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-medium transition ${
        !isClaude
          ? "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800"
          : !enabled
            ? "border-amber-200 bg-amber-50 text-amber-700"
            : riskScore >= 40
              ? "border-red-300 bg-red-50 text-red-700"
              : riskScore > 0
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-emerald-200 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100/70"
      }`}
    >
      {isClaude && enabled ? (
        riskScore >= 40 ? (
          <ShieldAlert className="h-3.5 w-3.5" />
        ) : (
          <ShieldCheck className="h-3.5 w-3.5" />
        )
      ) : (
        <Shield className="h-3.5 w-3.5" />
      )}
      <span>{riskScore > 0 ? `检验:${riskScore}` : "检验"}</span>
    </button>
  );
}
