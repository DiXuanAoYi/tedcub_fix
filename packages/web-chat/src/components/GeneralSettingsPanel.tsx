import React from "react";
import {
  Check,
  Globe,
  Monitor,
  Moon,
  RotateCcw,
  Sparkles,
  Sun,
  Type,
} from "lucide-react";
import type { AppLanguage } from "../i18n";
import {
  DEFAULT_FONT_SCALE,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  formatChatBodyFontPx,
  formatFontScalePercent,
  useAppPreferences,
  type AppLanguageMode,
  type AppThemeMode,
} from "../preferences";
import type { HealthInfo } from "../api";
import { SoundSettingsSection } from "./SoundSettingsSection";
import { NextStepSettingsSection } from "./NextStepSettingsSection";
import { AsrSettingsSection } from "./AsrSettingsSection";
import { GithubMirrorsSettingsSection } from "./GithubMirrorsSettingsSection";
import { WebSearchSettingsSection } from "./WebSearchSettingsSection";

export function GeneralSettingsPanel({ health }: { health?: HealthInfo | null } = {}) {
  const [codeCollapseMode, setCodeCollapseMode] = React.useState<string>(() =>
    (typeof window !== "undefined" && window.localStorage.getItem("tedcub_code_collapse_mode")) ||
    "auto",
  );
  const {
    theme,
    resolvedTheme,
    languageMode,
    language,
    fontScale,
    setTheme,
    setLanguage,
    setFontScale,
    resetFontScale,
    t,
  } = useAppPreferences();
  const fontPercent = formatFontScalePercent(fontScale);
  const bodyFontPx = formatChatBodyFontPx(fontScale);
  const isDefaultFontScale = Math.abs(fontScale - DEFAULT_FONT_SCALE) < 0.01;
  const minFontPercent = Math.round(MIN_FONT_SCALE * 100);
  const maxFontPercent = Math.round(MAX_FONT_SCALE * 100);
  const sliderFillPercent = Math.max(
    0,
    Math.min(100, ((fontPercent - minFontPercent) / (maxFontPercent - minFontPercent)) * 100),
  );
  const sliderTrackColor =
    resolvedTheme === "dark" ? "rgba(148, 163, 184, 0.24)" : "rgba(203, 213, 225, 0.9)";
  const sliderFillColor = resolvedTheme === "dark" ? "#3b82f6" : "#0f172a";
  const fontPresets: Array<{ scale: number; label: string }> = [
    { scale: 0.9, label: t("general.fontSize.presetCompact") },
    { scale: 1, label: t("general.fontSize.presetDefault") },
    { scale: 1.15, label: t("general.fontSize.presetComfort") },
    { scale: 1.3, label: t("general.fontSize.presetLarge") },
    { scale: 1.45, label: t("general.fontSize.presetXLarge") },
  ];

  const themeOptions: {
    id: AppThemeMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: "system",
      label: t("general.appearance.system"),
      icon: Monitor,
    },
    {
      id: "light",
      label: t("general.appearance.light"),
      icon: Sun,
    },
    {
      id: "dark",
      label: t("general.appearance.dark"),
      icon: Moon,
    },
    {
      id: "obsidian",
      label: t("general.appearance.obsidian"),
      icon: Sparkles,
    },
  ];

  const languageOptions: {
    id: AppLanguageMode;
    label: string;
  }[] = [
    { id: "system", label: t("general.language.system") },
    { id: "en", label: t("general.language.en") },
    { id: "zh-CN", label: t("general.language.zh") },
  ];

  return (
    <div className="space-y-6 p-6">
      {/* Appearance / Theme Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-slate-900">
            {t("general.appearance.title")}
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {themeOptions.map((opt) => {
            const Icon = opt.icon;
            const active = theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTheme(opt.id)}
                className={`group relative flex flex-col rounded-xl border p-3 text-left transition ${
                  active
                    ? "border-slate-900 bg-slate-50/90 ring-1 ring-slate-900/15"
                    : "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                }`}
              >
                {/* Miniature visual window swatch (inline colors stay true in both themes) */}
                <div
                  className="mb-2.5 h-14 w-full overflow-hidden rounded-lg border"
                  style={{ borderColor: "rgba(148,163,184,0.35)" }}
                >
                  {opt.id === "light" && (
                    <div className="flex h-full w-full" style={{ backgroundColor: "#F5F5F7" }}>
                      <div
                        className="w-1/3 p-1.5"
                        style={{
                          backgroundColor: "#EFEFF4",
                          borderRight: "1px solid rgba(0,0,0,0.08)",
                        }}
                      >
                        <div className="flex gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FF5F57" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FEBC2E" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#28C840" }} />
                        </div>
                        <div className="mt-2 h-1.5 w-8 rounded" style={{ backgroundColor: "#C7C7CC" }} />
                        <div className="mt-1 h-1.5 w-6 rounded" style={{ backgroundColor: "#D1D1D6" }} />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-2">
                        <div
                          className="h-2.5 w-14 rounded-md"
                          style={{
                            backgroundColor: "#FFFFFF",
                            border: "1px solid rgba(0,0,0,0.08)",
                          }}
                        />
                        <div
                          className="ml-auto h-2.5 w-12 rounded-md"
                          style={{ backgroundColor: "#007AFF" }}
                        />
                      </div>
                    </div>
                  )}
                  {opt.id === "dark" && (
                    <div className="flex h-full w-full" style={{ backgroundColor: "#0A0A0D" }}>
                      <div
                        className="w-1/3 p-1.5"
                        style={{
                          backgroundColor: "#121216",
                          borderRight: "1px solid rgba(255,255,255,0.08)",
                        }}
                      >
                        <div className="flex gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FF5F57" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FEBC2E" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#28C840" }} />
                        </div>
                        <div className="mt-2 h-1.5 w-8 rounded" style={{ backgroundColor: "#3A3A44" }} />
                        <div className="mt-1 h-1.5 w-6 rounded" style={{ backgroundColor: "#25252C" }} />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-2">
                        <div
                          className="h-2.5 w-14 rounded-md"
                          style={{
                            backgroundColor: "#18181E",
                            border: "1px solid rgba(255,255,255,0.1)",
                          }}
                        />
                        <div
                          className="ml-auto h-2.5 w-12 rounded-md"
                          style={{ backgroundColor: "#0A84FF" }}
                        />
                      </div>
                    </div>
                  )}
                  {opt.id === "obsidian" && (
                    <div className="flex h-full w-full" style={{ backgroundColor: "#050507" }}>
                      <div
                        className="w-1/3 p-1.5"
                        style={{
                          backgroundColor: "#0A0A0E",
                          borderRight: "1px solid rgba(232,168,56,0.22)",
                        }}
                      >
                        <div className="flex gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#E8A838" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#38BDF8" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#34D399" }} />
                        </div>
                        <div className="mt-2 h-1.5 w-8 rounded" style={{ backgroundColor: "#2B2B35" }} />
                        <div className="mt-1 h-1.5 w-6 rounded" style={{ backgroundColor: "#191920" }} />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-2">
                        <div
                          className="h-2.5 w-14 rounded-md"
                          style={{
                            backgroundColor: "#111117",
                            border: "1px solid rgba(255,255,255,0.12)",
                          }}
                        />
                        <div
                          className="ml-auto h-2.5 w-12 rounded-md"
                          style={{ backgroundColor: "#E8A838" }}
                        />
                      </div>
                    </div>
                  )}
                  {opt.id === "system" && (
                    <div className="relative flex h-full w-full">
                      <div
                        className="flex w-1/2 flex-col justify-between p-2"
                        style={{ backgroundColor: "#F5F5F7" }}
                      >
                        <div className="flex gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FF5F57" }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "#FEBC2E" }} />
                        </div>
                        <div
                          className="h-2.5 w-10 rounded-md"
                          style={{ backgroundColor: "#FFFFFF", border: "1px solid rgba(0,0,0,0.08)" }}
                        />
                      </div>
                      <div
                        className="flex w-1/2 flex-col justify-between p-2"
                        style={{
                          backgroundColor: "#0A0A0D",
                          borderLeft: "1px solid rgba(255,255,255,0.12)",
                        }}
                      >
                        <div className="ml-auto h-1.5 w-6 rounded" style={{ backgroundColor: "#3A3A44" }} />
                        <div
                          className="ml-auto h-2.5 w-10 rounded-md"
                          style={{ backgroundColor: "#0A84FF" }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
                    <Icon className="h-3.5 w-3.5 text-slate-500" />
                    {opt.label}
                  </span>
                  {active && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-900 text-white">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* Text Size Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Type className="h-4 w-4 text-slate-500" />
            {t("general.fontSize.title")}
          </h3>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isDefaultFontScale && (
              <button
                type="button"
                onClick={resetFontScale}
                title="⌘0 / Ctrl+0"
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>{t("general.fontSize.reset")}</span>
              </button>
            )}
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-slate-600">
              {fontPercent}% · {t("general.fontSize.bodyLabel")} {bodyFontPx}px
            </span>
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
          <div className="flex items-center gap-2.5">
            <span className="shrink-0 select-none text-[11px] font-semibold text-slate-400">
              A
            </span>
            <input
              type="range"
              min={minFontPercent}
              max={maxFontPercent}
              step={5}
              value={fontPercent}
              aria-label={t("general.fontSize.title")}
              onChange={(e) => setFontScale(Number(e.target.value) / 100)}
              className="tedcub-sound-slider w-full"
              style={{
                background: `linear-gradient(to right, ${sliderFillColor} 0%, ${sliderFillColor} ${sliderFillPercent}%, ${sliderTrackColor} ${sliderFillPercent}%, ${sliderTrackColor} 100%)`,
              }}
            />
            <span className="shrink-0 select-none text-[15px] font-semibold text-slate-700">
              A
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5">
            {fontPresets.map((preset) => {
              const active = Math.abs(fontScale - preset.scale) < 0.01;
              return (
                <button
                  key={preset.scale}
                  type="button"
                  onClick={() => setFontScale(preset.scale)}
                  className={`flex flex-col items-center justify-center rounded-lg border px-2 py-1.5 text-center transition ${
                    active
                      ? "border-slate-900 bg-white font-semibold text-slate-900 ring-1 ring-slate-900/15"
                      : "border-slate-200/80 bg-white/70 text-slate-600 hover:border-slate-300 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <span className="text-[11.5px] leading-tight">{preset.label}</span>
                  <span className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                    {Math.round(preset.scale * 100)}%
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2 border-t border-slate-200/70 pt-3">
            <div className="flex items-start gap-2">
              <div className="rounded-2xl border border-slate-200/80 bg-white px-3 py-2 text-[14px] leading-relaxed text-slate-800">
                {t("general.fontSize.previewReply")}
              </div>
            </div>
            <div className="flex justify-end">
              <div className="tedcub-user-bubble rounded-2xl px-3 py-1.5 text-[14px] leading-relaxed">
                {t("general.fontSize.previewUser")}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* Interface Language Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Globe className="h-4 w-4 text-slate-500" />
            {t("general.language.title")}
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {languageOptions.map((opt) => {
            const active = languageMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLanguage(opt.id)}
                className={`flex items-center justify-between rounded-xl border px-3.5 py-3 text-left transition ${
                  active
                    ? "border-slate-900 bg-slate-50/90 ring-1 ring-slate-900/15"
                    : "border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900">{opt.label}</div>
                </div>
                {active && (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white">
                    <Check className="h-3 w-3" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* Code Output Folding Preference */}
      <section className="space-y-2">
        <h3 className="text-[13.5px] font-semibold text-slate-900">
          {language === "zh-CN" ? "代码文件输出排版" : "Code Block Display Mode"}
        </h3>
        <p className="text-[11.5px] text-slate-500">
          {language === "zh-CN"
            ? "控制对话输出中详细代码文件的呈现方式（默认折叠为文件名胶囊，点击在右侧栏查看完整源码）。"
            : "Control how code files appear in chat replies."}
        </p>
        <div className="grid grid-cols-3 gap-2">
          {[
            { id: "auto", zh: "智能折叠（推荐）", en: "Smart Fold" },
            { id: "always", zh: "全部折叠为文件名", en: "Always Fold" },
            { id: "never", zh: "始终在正文展开", en: "Always Inline" },
          ].map((opt) => {
            const active = codeCollapseMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setCodeCollapseMode(opt.id);
                  window.localStorage.setItem("tedcub_code_collapse_mode", opt.id);
                  window.dispatchEvent(new Event("storage"));
                }}
                className={`rounded-xl border px-3 py-2 text-left text-[12px] font-medium transition ${
                  active
                    ? "border-slate-900 bg-slate-50 text-slate-900"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {language === "zh-CN" ? opt.zh : opt.en}
              </button>
            );
          })}
        </div>
      </section>

      <div className="border-t border-slate-100" />

      {/* Post-Reply Next-Step Suggestions Switch & Mode */}
      <NextStepSettingsSection health={health} />

      <div className="border-t border-slate-100" />

      {/* Notification Sounds & Chimes Section */}
      <SoundSettingsSection />

      <div className="border-t border-slate-100" />

      {/* Real-time Voice Input (Tencent / iFLYTEK / Doubao) */}
      <AsrSettingsSection />

      <div className="border-t border-slate-100" />

      {/* External Enhanced Web Search Fallback */}
      <WebSearchSettingsSection />

      <div className="border-t border-slate-100" />

      {/* Global GitHub Download Mirrors */}
      <GithubMirrorsSettingsSection />
    </div>
  );
}
