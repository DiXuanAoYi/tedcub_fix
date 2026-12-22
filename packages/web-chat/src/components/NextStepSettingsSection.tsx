import React, { useMemo } from "react";
import { Check, Sparkles } from "lucide-react";
import type { HealthInfo } from "../api";
import { useAppPreferences } from "../preferences";
import { useNextStepPrefs } from "../hooks/useNextStepPrefs";
import type { NextStepMode } from "../utils/next-step-prefs";

const API_CHANNEL_IDS = new Set(["ninerouter", "zengate", "ollama", "openai-compatible"]);

function isLoopbackUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(url));
}

function getEligibleApiModules(health?: HealthInfo | null) {
  const list = Array.isArray(health?.modules) ? health!.modules! : [];
  return list.filter(
    (m) =>
      m.enabled &&
      (API_CHANNEL_IDS.has(m.id) || String(m.id).startsWith("standalone_")) &&
      Boolean(m.baseUrl || m.id === "ollama") &&
      (m.id === "ollama" || isLoopbackUrl(m.baseUrl) || Boolean(m.hasApiKey)),
  );
}

/**
 * 设置 → 通用：「回复后推荐下一步」总开关 + 生成方式（仅模板 / 智能生成）+ 可选轻量副模型。
 * 与聊天气泡里的「不再提示 / 重新开启 / 按需智能」共用同一份 localStorage 偏好，实时同步。
 */
export function NextStepSettingsSection({ health }: { health?: HealthInfo | null } = {}) {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const { enabled, mode, modelOverride, setEnabled, setMode, setModelOverride } = useNextStepPrefs();

  const apiModules = useMemo(() => getEligibleApiModules(health), [health]);
  const selectedModule = useMemo(
    () => (modelOverride ? apiModules.find((m) => m.id === modelOverride.mode) || null : null),
    [apiModules, modelOverride],
  );

  const modeOptions: Array<{ id: NextStepMode; zh: string; en: string; zhHint: string; enHint: string }> = [
    {
      id: "template",
      zh: "仅模板（默认）",
      en: "Template only (default)",
      zhHint: "零延迟零额度消耗，按本轮改动的文件名/主题具体化；也可在回复下方点「智能」按需生成",
      enHint: "Zero latency & cost, tailored to files/topic; click Smart under any reply on demand",
    },
    {
      id: "auto",
      zh: "智能生成",
      en: "Smart",
      zhHint: "仅对新回复自动调 1 次 API（已启用缓存、头尾瘦身与 350 token 输出上限；用量记入运行轨迹）",
      enHint: "Calls API once per new reply (cached, trimmed, max 350 output tokens; logged in traces)",
    },
  ];

  const handleModeSelect = (value: string) => {
    if (!value) {
      setModelOverride(null);
      return;
    }
    const mod = apiModules.find((m) => m.id === value);
    setModelOverride({
      mode: value,
      model: mod?.defaultModel || "",
    });
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
          <Sparkles className="h-4 w-4 text-slate-500" />
          {isZh ? "回复后推荐下一步" : "Next-Step Suggestions"}
        </h3>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={isZh ? "开启或关闭回复后推荐下一步" : "Toggle next-step suggestions"}
          onClick={() => setEnabled(!enabled)}
          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
            enabled ? "border-transparent bg-slate-900" : "border-slate-300/90 bg-slate-200/90"
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
              enabled ? "translate-x-[17px]" : "translate-x-[3px]"
            }`}
          />
        </button>
      </div>
      <p className="text-[11.5px] leading-relaxed text-slate-500">
        {enabled
          ? isZh
            ? "每条助手回复下方会显示 3 条可一键发送的下一步推荐；点「不再提示」或关掉此开关即可隐藏，随时可在这里或回复下方重新开启。"
            : "Shows 3 one-click next-step actions under each assistant reply. Turn off here or via Mute under a reply; you can turn it back on anytime."
          : isZh
            ? "已关闭：助手回复下方不再显示推荐，回复下方会保留一个「重新开启」小入口。"
            : "Off: no suggestions under replies; a small Re-enable link stays under the latest reply."}
      </p>
      <div
        className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${
          enabled ? "" : "pointer-events-none opacity-50"
        }`}
        aria-disabled={!enabled}
      >
        {modeOptions.map((opt) => {
          const active = mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!enabled}
              onClick={() => setMode(opt.id)}
              className={`flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition ${
                active
                  ? "border-slate-900 bg-slate-50/90 ring-1 ring-slate-900/15"
                  : "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/50"
              }`}
            >
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-slate-900">
                  {isZh ? opt.zh : opt.en}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                  {isZh ? opt.zhHint : opt.enHint}
                </div>
              </div>
              {active && (
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white">
                  <Check className="h-2.5 w-2.5" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Optional lightweight auxiliary model override for Smart generation */}
      <div
        className={`rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-2.5 ${
          enabled ? "" : "pointer-events-none opacity-50"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[12px] font-medium text-slate-800">
              {isZh ? "智能生成副模型（可选）" : "Smart-mode auxiliary model (optional)"}
            </div>
            <div className="text-[10.5px] text-slate-500">
              {isZh
                ? "指定轻量便宜的 API 模型（如 Flash / Mini / DeepSeek-Chat），避免烧主模型额度"
                : "Route next-step generation to a cheap fast API model instead of your primary model"}
            </div>
          </div>
          {modelOverride && (
            <button
              type="button"
              onClick={() => setModelOverride(null)}
              className="text-[11px] font-medium text-slate-500 transition hover:text-slate-800"
            >
              {isZh ? "恢复跟随主模型" : "Follow primary"}
            </button>
          )}
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <select
            value={modelOverride?.mode || ""}
            disabled={!enabled}
            onChange={(e) => handleModeSelect(e.target.value)}
            aria-label={isZh ? "选择智能生成 API 通道" : "Select API channel for smart suggestions"}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] text-slate-800 outline-none focus:border-slate-400"
          >
            <option value="">
              {isZh ? "跟随当前房间主模型（默认）" : "Follow room primary model (default)"}
            </option>
            {apiModules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
                {m.defaultModel ? ` · ${m.defaultModel}` : ""}
              </option>
            ))}
            {modelOverride && !apiModules.some((m) => m.id === modelOverride.mode) && (
              <option value={modelOverride.mode}>
                {modelOverride.mode} ({isZh ? "未就绪" : "unavailable"})
              </option>
            )}
          </select>
          <input
            type="text"
            value={modelOverride?.model || ""}
            disabled={!enabled || !modelOverride?.mode}
            list="next-step-aux-models"
            onChange={(e) => {
              if (!modelOverride?.mode) return;
              setModelOverride({ mode: modelOverride.mode, model: e.target.value });
            }}
            placeholder={
              modelOverride?.mode
                ? isZh
                  ? "填写轻量模型名（留空用通道默认）"
                  : "Model ID (blank = channel default)"
                : isZh
                  ? "先在左侧选择 API 通道"
                  : "Pick an API channel first"
            }
            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[12px] text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400 disabled:bg-slate-100/70 disabled:text-slate-400"
          />
          {selectedModule && selectedModule.models.length > 0 && (
            <datalist id="next-step-aux-models">
              {selectedModule.models.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          )}
        </div>
      </div>
    </section>
  );
}
