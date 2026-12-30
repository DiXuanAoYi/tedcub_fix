import React, { useEffect, useState } from "react";
import { Bot, Download, FolderOpen, Globe, Languages, Moon, RotateCcw, Sparkles } from "lucide-react";
import { useAppPreferences } from "../preferences";
import { shellBridge } from "../shell-bridge";
import {
  DEFAULT_BROWSER_SETTINGS,
  loadBrowserSettings,
  parseDomainList,
  resetBrowserSettings,
  saveBrowserSettings,
  subscribeBrowserSettings,
  type BilingualTranslateEngine,
  type BilingualTranslateMode,
  type BilingualTranslateStyle,
  type BrowserDefaultLayoutMode,
  type BrowserSearchEngine,
  type BrowserUserAgentPreset,
  type BuiltinBrowserSettings,
} from "../utils/browser-settings";

const SLEEP_TIMEOUT_PRESETS = [5, 10, 15, 30, 60];
const DEEP_UNLOAD_PRESETS = [15, 30, 60, 120];
const WARM_TAB_PRESETS = [2, 3, 4, 6, 8];
const EXTRACT_CHAR_PRESETS = [6000, 12000, 20000, 32000];

export function BrowserSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";

  const [settings, setSettings] = useState<BuiltinBrowserSettings>(() => loadBrowserSettings());
  const [neverSleepText, setNeverSleepText] = useState(() =>
    loadBrowserSettings().neverSleepDomains.join("\n"),
  );
  const [aiBlockedText, setAiBlockedText] = useState(() =>
    loadBrowserSettings().aiBlockedDomains.join("\n"),
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    return subscribeBrowserSettings((next) => {
      setSettings(next);
      setNeverSleepText(next.neverSleepDomains.join("\n"));
      setAiBlockedText(next.aiBlockedDomains.join("\n"));
    });
  }, []);

  const flashNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => {
      setNotice((prev) => (prev === text ? null : prev));
    }, 2200);
  };

  const applyPatch = (patch: Partial<BuiltinBrowserSettings>, hint?: string) => {
    const next = saveBrowserSettings({ ...settings, ...patch });
    setSettings(next);
    if (hint) flashNotice(hint);
  };

  const handleSaveNeverSleep = () => {
    const parsed = parseDomainList(neverSleepText);
    setNeverSleepText(parsed.join("\n"));
    applyPatch(
      { neverSleepDomains: parsed },
      isZh ? `已更新永不休眠名单（${parsed.length} 个域名）` : `Updated never-sleep list (${parsed.length})`,
    );
  };

  const handleSaveAiBlocked = () => {
    const parsed = parseDomainList(aiBlockedText);
    setAiBlockedText(parsed.join("\n"));
    applyPatch(
      { aiBlockedDomains: parsed },
      isZh ? `已更新 AI 禁访域名（${parsed.length} 个）` : `Updated AI blocked domains (${parsed.length})`,
    );
  };

  const handleReset = () => {
    const next = resetBrowserSettings();
    setSettings(next);
    setNeverSleepText("");
    setAiBlockedText("");
    flashNotice(isZh ? "已恢复默认内置浏览器设置" : "Reset built-in browser settings to defaults");
  };

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Globe className="h-4 w-4 text-slate-500" />
            {isZh ? "内置浏览器与标签页休眠" : "Built-in Browser & Tab Sleep"}
          </h3>
          <p className="text-[11.5px] text-slate-500">
            {isZh
              ? "控制后台标签页两级休眠（轻挂起 / 深度卸载释放内存）、默认浏览行为与 AI 协作边界。"
              : "Configure two-level background tab sleep, browsing defaults, and AI-friendly guardrails."}
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900"
        >
          <RotateCcw className="h-3 w-3" />
          <span>{isZh ? "恢复默认" : "Reset"}</span>
        </button>
      </div>

      {notice && (
        <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11.5px] font-medium text-emerald-700">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Card 1: Tab Sleep & Memory */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Moon className="h-3.5 w-3.5 text-indigo-500" />
            <div>
              <div className="text-[12.5px] font-semibold text-slate-900">
                {isZh ? "启用后台标签页自动休眠" : "Enable Automatic Background Tab Sleep"}
              </div>
              <div className="text-[11px] text-slate-500">
                {isZh
                  ? "Windows 先轻挂起（保留 DOM 与滚动位置），超时更久自动深度卸载释放进程内存；macOS 卸载 WKWebView 并保留 Cookie。"
                  : "Suspends idle tabs on Windows and deeply unloads expired tabs to free memory."}
              </div>
            </div>
          </div>
          <label className="relative inline-flex shrink-0 cursor-pointer items-center">
            <input
              type="checkbox"
              checked={settings.sleepEnabled}
              onChange={(e) => applyPatch({ sleepEnabled: e.target.checked })}
              className="peer sr-only"
            />
            <span className="h-5 w-9 rounded-full bg-slate-300 transition peer-checked:bg-slate-900 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-4" />
          </label>
        </div>

        <div className={`space-y-3 border-t border-slate-200/70 pt-3 ${settings.sleepEnabled ? "" : "opacity-55"}`}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">
                {isZh ? "轻休眠超时（分钟）" : "Light sleep after (min)"}
              </span>
              <select
                value={settings.sleepTimeoutMinutes}
                onChange={(e) => {
                  const nextLight = Number(e.target.value);
                  const nextDeep = Math.max(nextLight + 1, settings.deepUnloadAfterMinutes);
                  applyPatch({
                    sleepTimeoutMinutes: nextLight,
                    deepUnloadAfterMinutes: nextDeep,
                  });
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
              >
                {Array.from(new Set([...SLEEP_TIMEOUT_PRESETS, settings.sleepTimeoutMinutes]))
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {isZh ? `${m} 分钟` : `${m} min`}
                    </option>
                  ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">
                {isZh ? "深度卸载超时（分钟）" : "Deep unload after (min)"}
              </span>
              <select
                value={settings.deepUnloadAfterMinutes}
                onChange={(e) => applyPatch({ deepUnloadAfterMinutes: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
              >
                {Array.from(
                  new Set([
                    ...DEEP_UNLOAD_PRESETS.filter((m) => m > settings.sleepTimeoutMinutes),
                    settings.deepUnloadAfterMinutes,
                  ]),
                )
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {isZh ? `${m} 分钟` : `${m} min`}
                    </option>
                  ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-700">
                {isZh ? "最大常驻热标签数" : "Max warm active tabs"}
              </span>
              <select
                value={settings.maxWarmTabs}
                onChange={(e) => applyPatch({ maxWarmTabs: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
              >
                {Array.from(new Set([...WARM_TAB_PRESETS, settings.maxWarmTabs]))
                  .sort((a, b) => a - b)
                  .map((n) => (
                    <option key={n} value={n}>
                      {isZh ? `${n} 个` : `${n} tabs`}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
              <input
                type="checkbox"
                checked={settings.exemptPinned}
                onChange={(e) => applyPatch({ exemptPinned: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>{isZh ? "固定标签页永不自动休眠" : "Never sleep pinned tabs"}</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
              <input
                type="checkbox"
                checked={settings.exemptLocalhost}
                onChange={(e) => applyPatch({ exemptLocalhost: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>{isZh ? "豁免 localhost / 127.0.0.1 开发页" : "Exempt localhost / 127.0.0.1"}</span>
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-700">
                {isZh ? "永不休眠域名白名单（每行一个或逗号分隔）" : "Never-sleep domains"}
              </span>
              <button
                type="button"
                onClick={handleSaveNeverSleep}
                className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
              >
                {isZh ? "应用名单" : "Apply"}
              </button>
            </div>
            <textarea
              rows={2}
              value={neverSleepText}
              onChange={(e) => setNeverSleepText(e.target.value)}
              onBlur={handleSaveNeverSleep}
              placeholder={isZh ? "例如：github.com\nnotion.so" : "e.g. github.com\nnotion.so"}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400"
            />
          </div>
        </div>
      </div>

      {/* Card 2: General Defaults */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
        <div className="text-[12.5px] font-semibold text-slate-900">
          {isZh ? "常规浏览默认值" : "General Browsing Defaults"}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "默认搜索引擎" : "Default search engine"}
            </span>
            <select
              value={settings.defaultSearchEngine}
              onChange={(e) =>
                applyPatch({ defaultSearchEngine: e.target.value as BrowserSearchEngine })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="bing">Bing</option>
              <option value="google">Google</option>
              <option value="duckduckgo">DuckDuckGo</option>
              <option value="github">{isZh ? "GitHub 仓库搜索" : "GitHub Repositories"}</option>
              <option value="custom">{isZh ? "自定义 URL 模板" : "Custom URL template"}</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "默认标签栏布局" : "Default tab bar layout"}
            </span>
            <select
              value={settings.defaultLayoutMode}
              onChange={(e) =>
                applyPatch({ defaultLayoutMode: e.target.value as BrowserDefaultLayoutMode })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="vertical">{isZh ? "左侧垂直标签栏" : "Vertical sidebar"}</option>
              <option value="horizontal">{isZh ? "顶部横向标签栏" : "Horizontal top strip"}</option>
            </select>
          </label>
        </div>

        {settings.defaultSearchEngine === "custom" && (
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "自定义搜索 URL（用 %s 表示关键词）" : "Custom search URL (%s for query)"}
            </span>
            <input
              type="text"
              value={settings.customSearchUrl}
              onChange={(e) => setSettings((s) => ({ ...s, customSearchUrl: e.target.value }))}
              onBlur={(e) => applyPatch({ customSearchUrl: e.target.value.trim() })}
              placeholder="https://example.com/search?q=%s"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "新标签页快捷首页（选填）" : "New tab default home URL (optional)"}
            </span>
            <input
              type="text"
              value={settings.newTabHomeUrl}
              onChange={(e) => setSettings((s) => ({ ...s, newTabHomeUrl: e.target.value }))}
              onBlur={(e) => applyPatch({ newTabHomeUrl: e.target.value.trim() })}
              placeholder={isZh ? "留空则打开内置新标签工作台" : "Leave blank for built-in New Tab"}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? `默认页面缩放（${Math.round(settings.defaultZoom * 100)}%）` : `Default zoom (${Math.round(settings.defaultZoom * 100)}%)`}
            </span>
            <input
              type="range"
              min={50}
              max={200}
              step={10}
              value={Math.round(settings.defaultZoom * 100)}
              onChange={(e) => applyPatch({ defaultZoom: Number(e.target.value) / 100 })}
              className="tedcub-sound-slider mt-2 w-full"
            />
          </label>
        </div>

        <div className="flex flex-col gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
            <input
              type="checkbox"
              checked={settings.ctrlClickOpenInBackground}
              onChange={(e) => applyPatch({ ctrlClickOpenInBackground: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
            />
            <span>
              {isZh
                ? "Ctrl/Cmd + 点击链接默认保持当前标签页选中（在下一位置后台打开）"
                : "Ctrl/Cmd + Click keeps current tab active (open next tab in background)"}
            </span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
            <input
              type="checkbox"
              checked={settings.defaultUseProxy}
              onChange={(e) => applyPatch({ defaultUseProxy: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
            />
            <span>
              {isZh
                ? "降级 iframe 模式下默认开启防白屏代理"
                : "Enable embed proxy by default in iframe fallback mode"}
            </span>
          </label>
        </div>
      </div>

      {/* Card 3: AI-Friendly Controls */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
          <Bot className="h-3.5 w-3.5 text-emerald-600" />
          <span>{isZh ? "AI 协作友好设置" : "AI-Friendly Controls"}</span>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
          <input
            type="checkbox"
            checked={settings.aiOpenInBackground}
            onChange={(e) => applyPatch({ aiOpenInBackground: e.target.checked })}
            className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
          />
          <span>
            {isZh
              ? "AI 调用内置浏览器开新页时默认后台静默打开（不抢当前焦点）"
              : "Open AI-triggered tabs silently in the background by default"}
          </span>
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "AI 提取正文上限（字符）" : "AI content extract limit (chars)"}
            </span>
            <select
              value={settings.aiExtractMaxChars}
              onChange={(e) => applyPatch({ aiExtractMaxChars: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              {Array.from(new Set([...EXTRACT_CHAR_PRESETS, settings.aiExtractMaxChars]))
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()} {isZh ? "字符" : "chars"}
                  </option>
                ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "AI 浏览器 UA 预设" : "User-Agent preset"}
            </span>
            <select
              value={settings.aiUserAgentPreset}
              onChange={(e) =>
                applyPatch({ aiUserAgentPreset: e.target.value as BrowserUserAgentPreset })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="default">{isZh ? "系统默认内核 UA" : "System default"}</option>
              <option value="chrome-desktop">{isZh ? "桌面 Chrome（兼容更多站点）" : "Desktop Chrome"}</option>
              <option value="safari-mobile">{isZh ? "移动 Safari（精简排版）" : "Mobile Safari"}</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-slate-700">
            {isZh ? "人机共驾交互模式" : "Human-AI Co-Driving Mode"}
          </span>
          <select
            value={settings.aiCoDrivingMode}
            onChange={(e) =>
              applyPatch({ aiCoDrivingMode: e.target.value === "full-auto" ? "full-auto" : "semi-auto" })
            }
            className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
          >
            <option value="semi-auto">
              {isZh
                ? "半自动人机共驾（推荐：登录/支付/验证码自动交接，高影响点击与提交降级为草稿高亮待确认）"
                : "Semi-auto co-driving (Recommended: hand off login/payment/CAPTCHA; draft-highlight high-impact submits)"}
            </option>
            <option value="full-auto">
              {isZh
                ? "全自动模式（仍强制拦截登录/支付/验证码/2FA，但放行普通提交与点击）"
                : "Full-auto (still blocks login/payment/CAPTCHA/2FA; allows normal submits & clicks)"}
            </option>
          </select>
        </label>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "AI 禁止自动访问的敏感域名（每行一个或逗号分隔）" : "AI blocked sensitive domains"}
            </span>
            <button
              type="button"
              onClick={handleSaveAiBlocked}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
            >
              {isZh ? "应用名单" : "Apply"}
            </button>
          </div>
          <textarea
            rows={2}
            value={aiBlockedText}
            onChange={(e) => setAiBlockedText(e.target.value)}
            onBlur={handleSaveAiBlocked}
            placeholder={
              isZh
                ? "例如：bank.example.com\nadmin.internal"
                : "e.g. bank.example.com\nadmin.internal"
            }
            className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
          />
          <div className="text-[10.5px] text-slate-400">
            {isZh
              ? `当前默认值：轻休眠 ${DEFAULT_BROWSER_SETTINGS.sleepTimeoutMinutes}m / 深度卸载 ${DEFAULT_BROWSER_SETTINGS.deepUnloadAfterMinutes}m / 热标签 ${DEFAULT_BROWSER_SETTINGS.maxWarmTabs} 个。`
              : `Defaults: light sleep ${DEFAULT_BROWSER_SETTINGS.sleepTimeoutMinutes}m / deep unload ${DEFAULT_BROWSER_SETTINGS.deepUnloadAfterMinutes}m / ${DEFAULT_BROWSER_SETTINGS.maxWarmTabs} warm tabs.`}
          </div>
        </div>
      </div>

      {/* Card 4: Downloads */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
          <Download className="h-3.5 w-3.5 text-sky-600" />
          <span>{isZh ? "下载管理" : "Downloads"}</span>
        </div>

        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-slate-700">
            {isZh ? "默认下载目录（留空则使用系统「下载」文件夹）" : "Default download directory"}
          </span>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={settings.downloadDir}
              onChange={(e) => applyPatch({ downloadDir: e.target.value })}
              placeholder={isZh ? "系统默认 Downloads 目录" : "System default Downloads folder"}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 outline-none placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
            />
            <button
              type="button"
              onClick={async () => {
                const picked = await shellBridge.pickDirectory(
                  isZh ? "选择内置浏览器默认下载目录" : "Choose default download directory",
                );
                if (picked) {
                  applyPatch(
                    { downloadDir: picked },
                    isZh ? `已设置下载目录：${picked}` : `Download directory updated: ${picked}`,
                  );
                }
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{isZh ? "浏览" : "Browse"}</span>
            </button>
            {settings.downloadDir && (
              <button
                type="button"
                onClick={() =>
                  applyPatch(
                    { downloadDir: "" },
                    isZh ? "已恢复为系统默认下载目录" : "Reset to system default Downloads folder",
                  )
                }
                className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-500 transition hover:bg-slate-50 hover:text-slate-800"
              >
                {isZh ? "默认" : "Default"}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
            <input
              type="checkbox"
              checked={settings.downloadAskWhereToSave}
              onChange={(e) => applyPatch({ downloadAskWhereToSave: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
            />
            <span>{isZh ? "每次下载前询问保存位置" : "Ask where to save each file before downloading"}</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11.5px] text-slate-700">
            <input
              type="checkbox"
              checked={settings.downloadNotifyOnComplete}
              onChange={(e) => applyPatch({ downloadNotifyOnComplete: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
            />
            <span>{isZh ? "下载完成后在浏览器右下角显示提示" : "Show completion toast inside browser pane"}</span>
          </label>
        </div>
      </div>

      {/* Card 5: Immersive Bilingual Translation */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5">
        <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
          <Languages className="h-3.5 w-3.5 text-sky-600" />
          <span>{isZh ? "沉浸式双语对照翻译" : "Immersive Bilingual Translation"}</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "目标语言" : "Target Language"}
            </span>
            <select
              value={settings.bilingualTranslateTargetLang}
              onChange={(e) => applyPatch({ bilingualTranslateTargetLang: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="zh-CN">简体中文 (zh-CN)</option>
              <option value="zh-TW">繁體中文 (zh-TW)</option>
              <option value="en">English (en)</option>
              <option value="ja">日本語 (ja)</option>
              <option value="ko">한국어 (ko)</option>
              <option value="fr">Français (fr)</option>
              <option value="de">Deutsch (de)</option>
              <option value="es">Español (es)</option>
              <option value="ru">Русский (ru)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "翻译引擎" : "Translation Engine"}
            </span>
            <select
              value={settings.bilingualTranslateEngine}
              onChange={(e) =>
                applyPatch({ bilingualTranslateEngine: e.target.value as BilingualTranslateEngine })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="auto">
                {isZh ? "智能自动（Edge/Bing 优先，自动降级）" : "Auto (Edge/Bing → Google → MyMemory)"}
              </option>
              <option value="edge">
                {isZh ? "Microsoft Edge 免费翻译（国内直连）" : "Microsoft Edge Translate"}
              </option>
              <option value="google">{isZh ? "Google 翻译" : "Google Translate"}</option>
              <option value="mymemory">{isZh ? "MyMemory 免费翻译" : "MyMemory Free"}</option>
              <option value="custom">
                {isZh ? "自定义 OpenAI 兼容 API（大模型精翻）" : "Custom OpenAI-Compatible API"}
              </option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "显示模式" : "Display Mode"}
            </span>
            <select
              value={settings.bilingualTranslateMode}
              onChange={(e) =>
                applyPatch({ bilingualTranslateMode: e.target.value as BilingualTranslateMode })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="bilingual">
                {isZh ? "双语对照（原文下方插入译文）" : "Bilingual (insert translation below original)"}
              </option>
              <option value="replace">
                {isZh ? "仅译文替换（再次点击可还原原文）" : "Replace text (click again to restore)"}
              </option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-700">
              {isZh ? "双语译文样式" : "Bilingual Style"}
            </span>
            <select
              value={settings.bilingualTranslateStyle}
              onChange={(e) =>
                applyPatch({ bilingualTranslateStyle: e.target.value as BilingualTranslateStyle })
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
            >
              <option value="card">{isZh ? "柔和卡片（左蓝条高亮）" : "Soft Card (blue accent)"}</option>
              <option value="underline">{isZh ? "虚线下划线" : "Dashed Underline"}</option>
              <option value="subtle">{isZh ? "极简淡色" : "Subtle Minimal"}</option>
            </select>
          </label>
        </div>

        {settings.bilingualTranslateEngine === "custom" && (
          <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-3">
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[10.5px] font-medium text-slate-600">
                {isZh ? "Chat Completions API 地址" : "Chat Completions Endpoint URL"}
              </span>
              <input
                type="text"
                value={settings.bilingualTranslateCustomUrl}
                onChange={(e) => applyPatch({ bilingualTranslateCustomUrl: e.target.value })}
                placeholder="https://api.openai.com/v1/chat/completions"
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10.5px] font-medium text-slate-600">
                {isZh ? "模型名称" : "Model"}
              </span>
              <input
                type="text"
                value={settings.bilingualTranslateCustomModel}
                onChange={(e) => applyPatch({ bilingualTranslateCustomModel: e.target.value })}
                placeholder="gpt-4o-mini"
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400"
              />
            </label>
            <label className="space-y-1 sm:col-span-3">
              <span className="text-[10.5px] font-medium text-slate-600">
                {isZh ? "API Key（可选）" : "API Key (optional)"}
              </span>
              <input
                type="password"
                value={settings.bilingualTranslateCustomKey}
                onChange={(e) => applyPatch({ bilingualTranslateCustomKey: e.target.value })}
                placeholder="sk-..."
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 outline-none focus:border-slate-400"
              />
            </label>
          </div>
        )}
      </div>
    </section>
  );
}
