import React, { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, RotateCcw, Save, Search, Sparkles, Trash2 } from "lucide-react";
import { useAppPreferences } from "../preferences";

type WebSearchProviderId = "none" | "xai" | "tavily" | "exa" | "searxng";

interface WebSearchConfig {
  provider: WebSearchProviderId;
  hasApiKey: boolean;
  apiKeyMasked: string;
  baseUrl: string;
  model: string;
  maxResults: number;
  available: boolean;
}

const PROVIDER_OPTIONS: Array<{
  id: WebSearchProviderId;
  zh: string;
  en: string;
  hintZh: string;
  hintEn: string;
  defaultBaseUrl: string;
  signupUrl: string;
  signupLabelZh: string;
  signupLabelEn: string;
}> = [
  {
    id: "none",
    zh: "关闭（仅用模型自带检索 / 内置浏览器）",
    en: "Off (model search / built-in browser only)",
    hintZh: "不启用额外外置搜索源。",
    hintEn: "Do not register an extra external search fallback.",
    defaultBaseUrl: "",
    signupUrl: "",
    signupLabelZh: "",
    signupLabelEn: "",
  },
  {
    id: "xai",
    zh: "xAI Grok Search（推荐搜 X + 全网）",
    en: "xAI Grok Search (best for X + web)",
    hintZh: "支持原生 x / web 实时来源与引用链接，无浏览器也能搜 X。",
    hintEn: "Supports native X and web live sources with citations.",
    defaultBaseUrl: "https://api.x.ai/v1",
    signupUrl: "https://console.x.ai/",
    signupLabelZh: "前往 xAI Console 注册 / 获取 Key",
    signupLabelEn: "Open xAI Console for API Key",
  },
  {
    id: "tavily",
    zh: "Tavily Search",
    en: "Tavily Search",
    hintZh: "专为 Agent 优化的摘要与结构化网页检索，稳定无布尔空摘要。",
    hintEn: "Agent-focused web search with reliable summaries.",
    defaultBaseUrl: "https://api.tavily.com",
    signupUrl: "https://app.tavily.com/",
    signupLabelZh: "前往 Tavily Dashboard 注册 / 获取 Key",
    signupLabelEn: "Open Tavily Dashboard for API Key",
  },
  {
    id: "exa",
    zh: "Exa Search",
    en: "Exa Search",
    hintZh: "语义检索强，适合技术博客、GitHub 与长文挖掘。",
    hintEn: "Neural semantic search ideal for technical docs and articles.",
    defaultBaseUrl: "https://api.exa.ai",
    signupUrl: "https://dashboard.exa.ai/",
    signupLabelZh: "前往 Exa Dashboard 注册 / 获取 Key",
    signupLabelEn: "Open Exa Dashboard for API Key",
  },
  {
    id: "searxng",
    zh: "SearXNG（自建免 Key）",
    en: "SearXNG (self-hosted)",
    hintZh: "填写自建 SearXNG 实例 URL（需开启 JSON 输出）。",
    hintEn: "Enter your SearXNG base URL with JSON format enabled.",
    defaultBaseUrl: "http://127.0.0.1:8080",
    signupUrl: "https://docs.searxng.org/",
    signupLabelZh: "查看 SearXNG 官方部署文档",
    signupLabelEn: "Open SearXNG Docs",
  },
];

const DEFAULT_BASE_URLS = new Set(
  PROVIDER_OPTIONS.map((p) => p.defaultBaseUrl).filter(Boolean),
);

export function WebSearchSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";

  const [cfg, setCfg] = useState<WebSearchConfig | null>(null);
  const [provider, setProvider] = useState<WebSearchProviderId>("none");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("grok-3-mini");
  const [maxResults, setMaxResults] = useState(8);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings/web-search")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; config?: WebSearchConfig } | null) => {
        if (!data?.config) return;
        const meta = PROVIDER_OPTIONS.find((p) => p.id === data.config!.provider);
        setCfg(data.config);
        setProvider(data.config.provider);
        setBaseUrl(data.config.baseUrl || meta?.defaultBaseUrl || "");
        setModel(data.config.model || "grok-3-mini");
        setMaxResults(data.config.maxResults || 8);
      })
      .catch(() => {});
  }, []);

  const currentMeta = PROVIDER_OPTIONS.find((p) => p.id === provider) || PROVIDER_OPTIONS[0];

  const handleSave = async (clearApiKey = false) => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/settings/web-search", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey: clearApiKey ? "" : apiKeyInput.trim() || undefined,
          clearApiKey,
          baseUrl: baseUrl.trim(),
          model: model.trim() || "grok-3-mini",
          maxResults,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; config?: WebSearchConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || `HTTP ${res.status}`);
      setCfg(data.config);
      setApiKeyInput("");
      setNotice({
        kind: "ok",
        text: isZh
          ? clearApiKey
            ? "已清除 API Key 并保存设置。"
            : "已保存增强联网检索配置，所有搭档即时共用 tedcub_web_search。"
          : clearApiKey
            ? "API key cleared and saved."
            : "Saved. All partners now share tedcub_web_search.",
      });
    } catch (err) {
      setNotice({
        kind: "err",
        text: isZh ? `保存失败：${(err as Error).message}` : `Save failed: ${(err as Error).message}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/settings/web-search/test", { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; message?: string; latencyMs?: number };
      setNotice({
        kind: data.ok ? "ok" : "err",
        text: data.message || (data.ok ? "OK" : "Test failed"),
      });
    } catch (err) {
      setNotice({
        kind: "err",
        text: isZh ? `测试失败：${(err as Error).message}` : `Test failed: ${(err as Error).message}`,
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Search className="h-4 w-4 text-slate-500" />
            {isZh ? "增强联网检索兜底（tedcub_web_search）" : "Enhanced Web Search Fallback"}
          </h3>
          <p className="text-[11.5px] text-slate-500">
            {isZh
              ? "配置后所有模型共用统一的 tedcub_web_search 工具，解决复杂 OR + site: 检索空摘要与离线搜 X 的问题。"
              : "Share one reliable external search provider across all models and partners."}
          </p>
        </div>
        {cfg?.available && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
            <Sparkles className="h-3 w-3" />
            {isZh ? "已就绪" : "Ready"}
          </span>
        )}
      </div>

      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">
              {isZh ? "搜索源" : "Provider"}
            </span>
            <select
              value={provider}
              onChange={(e) => {
                const next = e.target.value as WebSearchProviderId;
                setProvider(next);
                setNotice(null);
                const nextMeta = PROVIDER_OPTIONS.find((p) => p.id === next);
                const trimmedCur = baseUrl.trim();
                if (nextMeta && (!trimmedCur || DEFAULT_BASE_URLS.has(trimmedCur))) {
                  setBaseUrl(nextMeta.defaultBaseUrl);
                }
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-800 outline-none focus:border-slate-400"
            >
              {PROVIDER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {isZh ? opt.zh : opt.en}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">
              {isZh ? "默认返回条数" : "Max Results"}
            </span>
            <input
              type="number"
              min={1}
              max={20}
              value={maxResults}
              onChange={(e) => setMaxResults(Math.max(1, Math.min(20, Number(e.target.value) || 8)))}
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[12px] text-slate-800 outline-none focus:border-slate-400"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>{isZh ? currentMeta.hintZh : currentMeta.hintEn}</span>
          {currentMeta.signupUrl && (
            <a
              href={currentMeta.signupUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-blue-200 bg-blue-50/80 px-2 py-0.5 font-medium text-blue-700 transition hover:bg-blue-100"
            >
              <ExternalLink className="h-3 w-3" />
              <span>{isZh ? currentMeta.signupLabelZh : currentMeta.signupLabelEn}</span>
            </a>
          )}
        </div>

        {/* All-provider quick signup directory */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200/70 pt-2 text-[10.5px] text-slate-500">
          <span className="font-medium text-slate-600">{isZh ? "各源注册入口：" : "Signup Links:"}</span>
          {PROVIDER_OPTIONS.filter((opt) => opt.signupUrl).map((opt) => (
            <a
              key={opt.id}
              href={opt.signupUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 transition ${
                provider === opt.id
                  ? "border-blue-300 bg-blue-50 font-medium text-blue-700"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900"
              }`}
            >
              <span>
                {opt.id === "xai"
                  ? "xAI"
                  : opt.id === "tavily"
                    ? "Tavily"
                    : opt.id === "exa"
                      ? "Exa"
                      : "SearXNG"}
              </span>
              <ExternalLink className="h-2.5 w-2.5 opacity-75" />
            </a>
          ))}
        </div>

        {provider !== "none" && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-slate-600">
                {provider === "searxng"
                  ? isZh
                    ? "API Key（可选）"
                    : "API Key (optional)"
                  : isZh
                    ? "API Key"
                    : "API Key"}
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    cfg?.hasApiKey
                      ? isZh
                        ? `已保存 (${cfg.apiKeyMasked})，留空保持不变`
                        : `Saved (${cfg.apiKeyMasked}), leave blank to keep`
                      : isZh
                        ? "粘贴 API Key…"
                        : "Paste API key…"
                  }
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
                />
                {cfg?.hasApiKey && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(true)}
                    title={isZh ? "清除已保存的 API Key" : "Clear saved API key"}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </label>

            <label className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-600">
                  {isZh ? "Base URL（默认已预填，可改自定义代理）" : "Base URL (prefilled, editable for proxy)"}
                </span>
                {currentMeta.defaultBaseUrl && baseUrl.trim() !== currentMeta.defaultBaseUrl && (
                  <button
                    type="button"
                    onClick={() => setBaseUrl(currentMeta.defaultBaseUrl)}
                    className="inline-flex items-center gap-0.5 text-[10px] font-medium text-blue-600 hover:underline"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    {isZh ? "恢复默认" : "Reset"}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={currentMeta.defaultBaseUrl || "https://..."}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
              />
            </label>

            {provider === "xai" && (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] font-medium text-slate-600">
                  {isZh ? "xAI 模型名" : "xAI Model"}
                </span>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="grok-3-mini"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-800 outline-none focus:border-slate-400"
                />
              </label>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {isZh ? "保存配置" : "Save"}
          </button>
          {provider !== "none" && (
            <button
              type="button"
              disabled={testing || saving}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {isZh ? "测试连通性" : "Test Connection"}
            </button>
          )}
          {notice && (
            <span
              className={`text-[11px] font-medium ${
                notice.kind === "ok" ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {notice.text}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
