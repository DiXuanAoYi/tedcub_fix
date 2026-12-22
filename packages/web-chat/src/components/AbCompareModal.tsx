import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Columns2, Copy, GitBranch, Loader2, Play, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import {
  api,
  type AbCompareResultItem,
  type ChatMessage,
  type HealthInfo,
  type LlmProviderMode,
  type VirtualRoom,
} from "../api";
import { useAppPreferences } from "../preferences";

interface ModelOption {
  key: string;
  mode: string;
  model: string;
  label: string;
}

interface AbCompareModalProps {
  open: boolean;
  room: VirtualRoom | null;
  targetMessage: ChatMessage | null;
  initialPrompt: string;
  health: HealthInfo | null;
  onClose: () => void;
  onSelectModelForRoom: (modelId: string, mode?: LlmProviderMode) => Promise<void>;
  onForkWithModel: (
    msg: ChatMessage | null,
    opts: { mode: "after" | "before"; label: string; preferredLlm: { mode: string; model: string } },
  ) => Promise<void>;
}

function buildModelOptions(health: HealthInfo | null): ModelOption[] {
  const seen = new Set<string>();
  const out: ModelOption[] = [];
  const push = (mode: string, model: string) => {
    const cleanMode = String(mode || "").trim();
    const cleanModel = String(model || "").trim();
    if (!cleanMode || !cleanModel) return;
    if (cleanMode === "demo") return;
    const key = `${cleanMode}::${cleanModel}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      mode: cleanMode,
      model: cleanModel,
      label: `${cleanModel} (${cleanMode})`,
    });
  };

  if (health?.llm?.mode && health.llm.model) {
    push(health.llm.mode, health.llm.model);
  }
  if (Array.isArray(health?.llm?.availableModels)) {
    for (const m of health.llm.availableModels) {
      if (m?.id) push(health.llm.mode, m.id);
    }
  }
  if (Array.isArray(health?.modules)) {
    for (const mod of health.modules) {
      if (!mod.enabled) continue;
      if (mod.defaultModel) push(mod.id, mod.defaultModel);
      if (Array.isArray(mod.models)) {
        for (const m of mod.models) {
          push(mod.id, m);
        }
      }
    }
  }
  return out;
}

export function AbCompareModal({
  open,
  room,
  targetMessage,
  initialPrompt,
  health,
  onClose,
  onSelectModelForRoom,
  onForkWithModel,
}: AbCompareModalProps) {
  const { language } = useAppPreferences();
  const isEn = language === "en";
  const modelOptions = useMemo(() => buildModelOptions(health), [health]);

  const [prompt, setPrompt] = useState(initialPrompt);
  const [includeContext, setIncludeContext] = useState(true);
  const [modelAKey, setModelAKey] = useState("");
  const [modelBKey, setModelBKey] = useState("");
  const [customBModel, setCustomBModel] = useState("");
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<AbCompareResultItem[] | null>(null);
  const [copiedSlot, setCopiedSlot] = useState<string | null>(null);
  const [forkingSlot, setForkingSlot] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      return;
    }
    setPrompt(initialPrompt);
    setResults(null);
    setCopiedSlot(null);
    setForkingSlot(null);
    const defaultA =
      (room?.preferredLlm?.mode && room?.preferredLlm?.model
        ? modelOptions.find(
            (o) => o.mode === room.preferredLlm!.mode && o.model === room.preferredLlm!.model,
          )?.key
        : "") ||
      modelOptions[0]?.key ||
      "";
    const defaultB = modelOptions.find((o) => o.key !== defaultA)?.key || defaultA;
    setModelAKey(defaultA);
    setModelBKey(defaultB);
    setCustomBModel("");
  }, [open, initialPrompt, room?.id, modelOptions]);

  if (!open || !room) return null;

  const resolveOption = (key: string, customOverride?: string) => {
    const base = modelOptions.find((o) => o.key === key) || modelOptions[0];
    const mode = base?.mode || health?.llm?.mode || "openai-compatible";
    const model = customOverride?.trim() || base?.model || health?.llm?.model || "";
    return { mode, model };
  };

  const handleRun = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      toast.error(isEn ? "Please enter a prompt to compare" : "请输入要对比的提问内容");
      return;
    }
    const targetA = resolveOption(modelAKey);
    const targetB = resolveOption(modelBKey, customBModel);
    if (!targetA.model || !targetB.model) {
      toast.error(isEn ? "Please select two models" : "请先选择两个对比模型");
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setResults(null);
    try {
      const res = await api.compareModelsInRoom(
        room.id,
        {
          prompt: cleanPrompt,
          messageId: targetMessage?.id,
          includeContext,
          targets: [
            { mode: targetA.mode, model: targetA.model, label: `A · ${targetA.model}` },
            { mode: targetB.mode, model: targetB.model, label: `B · ${targetB.model}` },
          ],
        },
        ctrl.signal,
      );
      setResults(res.results);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        toast.error((err as Error)?.message || (isEn ? "Compare failed" : "对比失败"));
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setRunning(false);
    }
  };

  const handleCopy = async (item: AbCompareResultItem) => {
    try {
      await navigator.clipboard.writeText(item.text);
      setCopiedSlot(item.slot);
      setTimeout(() => setCopiedSlot((cur) => (cur === item.slot ? null : cur)), 1500);
    } catch {
      toast.error(isEn ? "Copy failed" : "复制失败");
    }
  };

  const handleAdoptDefault = async (item: AbCompareResultItem) => {
    try {
      await onSelectModelForRoom(item.model, item.mode as LlmProviderMode);
      toast.success(
        isEn
          ? `Switched this chat to ${item.model}`
          : `已将当前会话默认模型切换为 ${item.model}`,
      );
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Switch failed" : "切换失败"));
    }
  };

  const handleForkWinner = async (item: AbCompareResultItem) => {
    setForkingSlot(item.slot);
    try {
      await onForkWithModel(targetMessage, {
        mode: "after",
        label: item.model.slice(0, 24),
        preferredLlm: { mode: item.mode, model: item.model },
      });
      onClose();
    } finally {
      setForkingSlot(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Columns2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-slate-900">
                {isEn ? "A/B Multi-Model Compare" : "A/B 多模型对比模式"}
              </h2>
              <p className="text-[11.5px] text-slate-500">
                {isEn
                  ? "Evaluate two models side by side without mutating current history"
                  : "并行对比两个模型的输出、耗时与 Token，不污染当前会话历史"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label={isEn ? "Close" : "关闭"}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-3.5 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11.5px] font-medium text-indigo-700">
                {isEn ? "Model A" : "模型 A（对照）"}
              </span>
              <select
                value={modelAKey}
                onChange={(e) => setModelAKey(e.target.value)}
                disabled={running}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] text-slate-800 outline-none focus:border-indigo-400"
              >
                {modelOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-emerald-700">
                  {isEn ? "Model B" : "模型 B（候选）"}
                </span>
                <input
                  type="text"
                  value={customBModel}
                  onChange={(e) => setCustomBModel(e.target.value)}
                  disabled={running}
                  placeholder={isEn ? "Or custom model ID…" : "或手动输入模型 ID…"}
                  className="w-44 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 outline-none focus:border-emerald-400"
                />
              </div>
              <select
                value={modelBKey}
                onChange={(e) => setModelBKey(e.target.value)}
                disabled={running}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] text-slate-800 outline-none focus:border-emerald-400"
              >
                {modelOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            disabled={running}
            placeholder={isEn ? "Enter prompt to evaluate on both models…" : "输入要在两个模型上并行评测的提示词…"}
            className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] leading-relaxed text-slate-800 outline-none focus:border-indigo-400"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-slate-600">
              <input
                type="checkbox"
                checked={includeContext}
                onChange={(e) => setIncludeContext(e.target.checked)}
                disabled={running}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                {isEn ? "Include recent chat context" : "附带当前节点之前的近期会话上下文"}
              </span>
            </label>
            <div className="flex items-center gap-2">
              {running && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[12px] font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  {isEn ? "Cancel" : "取消"}
                </button>
              )}
              <button
                type="button"
                disabled={running || !prompt.trim()}
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                <span>{running ? (isEn ? "Comparing…" : "并行评测中…") : isEn ? "Run A/B Compare" : "开始并行对比"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="min-h-[220px] flex-1 overflow-y-auto p-5">
          {!results && !running && (
            <div className="flex h-48 flex-col items-center justify-center gap-2 text-center text-slate-400">
              <Sparkles className="h-6 w-6 text-slate-300" />
              <p className="text-[12.5px]">
                {isEn
                  ? "Pick two models above and click Run A/B Compare to inspect responses side by side."
                  : "选好模型 A / B 后点击「开始并行对比」，即可同屏比较回答质量、耗时与 Token 消耗。"}
              </p>
            </div>
          )}

          {running && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {["A", "B"].map((slot) => (
                <div
                  key={slot}
                  className="flex h-52 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-slate-500"
                >
                  <Loader2 className="h-5 w-5 animate-spin text-indigo-500" />
                  <span className="text-[12px]">
                    {isEn ? `Waiting for Model ${slot}…` : `正在等待模型 ${slot} 返回…`}
                  </span>
                </div>
              ))}
            </div>
          )}

          {results && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {results.map((item) => {
                const isA = item.slot === "A";
                return (
                  <div
                    key={item.slot}
                    className={`flex flex-col overflow-hidden rounded-xl border ${
                      isA ? "border-indigo-200/80" : "border-emerald-200/80"
                    } bg-white shadow-sm`}
                  >
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 ${
                        isA
                          ? "border-indigo-100 bg-indigo-50/60"
                          : "border-emerald-100 bg-emerald-50/60"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10.5px] font-bold ${
                              isA
                                ? "bg-indigo-600 text-white"
                                : "bg-emerald-600 text-white"
                            }`}
                          >
                            {item.slot}
                          </span>
                          <span className="truncate text-[12.5px] font-semibold text-slate-900">
                            {item.model}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10.5px] text-slate-500">
                          {item.mode} · {(item.durationMs / 1000).toFixed(2)}s
                          {item.ok ? ` · ${item.totalTokens.toLocaleString()} tok` : ""}
                        </div>
                      </div>
                      {item.ok && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopy(item)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50"
                          >
                            {copiedSlot === item.slot ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedSlot === item.slot ? (isEn ? "Copied" : "已复制") : isEn ? "Copy" : "复制"}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="max-h-72 min-h-[140px] flex-1 overflow-y-auto px-3.5 py-3 text-[12.5px] leading-relaxed text-slate-800 whitespace-pre-wrap break-words">
                      {item.ok ? (
                        item.text || (isEn ? "(Empty response)" : "（返回内容为空）")
                      ) : (
                        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">
                          {item.error || (isEn ? "Request failed" : "请求失败")}
                        </div>
                      )}
                    </div>

                    {item.ok && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 bg-slate-50/50 px-3 py-2">
                        <button
                          type="button"
                          onClick={() => handleAdoptDefault(item)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
                        >
                          {isEn ? "Set as room model" : "设为本会话模型"}
                        </button>
                        <button
                          type="button"
                          disabled={forkingSlot === item.slot}
                          onClick={() => handleForkWinner(item)}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
                        >
                          {forkingSlot === item.slot ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <GitBranch className="h-3 w-3" />
                          )}
                          <span>{isEn ? "Fork with this model" : "以此模型分叉新会话"}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
