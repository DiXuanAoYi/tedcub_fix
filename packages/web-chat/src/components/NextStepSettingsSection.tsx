import React from "react";
import { Check, Sparkles } from "lucide-react";
import { useAppPreferences } from "../preferences";
import { useNextStepPrefs } from "../hooks/useNextStepPrefs";
import type { NextStepMode } from "../utils/next-step-prefs";

/**
 * 设置 → 通用：「回复后推荐下一步」总开关 + 生成方式（智能生成 / 仅模板）。
 * 与聊天气泡里的「不再提示 / 重新开启」共用同一份 localStorage 偏好，实时同步。
 */
export function NextStepSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const { enabled, mode, setEnabled, setMode } = useNextStepPrefs();

  const modeOptions: Array<{ id: NextStepMode; zh: string; en: string; zhHint: string; enHint: string }> = [
    {
      id: "template",
      zh: "仅模板（默认）",
      en: "Template only (default)",
      zhHint: "零延迟零额度消耗，按本轮改动的文件名/主题具体化",
      enHint: "Zero latency & zero token cost, tailored to this turn's files and topic",
    },
    {
      id: "auto",
      zh: "智能生成",
      en: "Smart",
      zhHint: "额外调一次当前 API 模型生成 3 条（CLI 通道不触发；会产生未计入看板的额度消耗）",
      enHint: "Makes an extra API model call for 3 actions (skipped on CLI channels; uses extra quota)",
    },
  ];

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
    </section>
  );
}
