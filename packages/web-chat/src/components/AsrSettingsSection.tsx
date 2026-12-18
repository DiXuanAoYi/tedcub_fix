import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Mic,
  Save,
  Zap,
} from "lucide-react";
import { useAppPreferences } from "../preferences";
import type { AsrProviderId } from "../audio/asr-recorder";

interface AsrSignupInfo {
  id: AsrProviderId;
  nameZh: string;
  nameEn: string;
  signupUrl: string;
  keyManageUrl?: string;
  stepsZh: string[];
  stepsEn: string[];
}

interface PublicAsrConfig {
  activeProvider: AsrProviderId;
  triggerMode?: "toggle" | "hold";
  hotwords?: string[];
  autoStopSilenceSec: number;
  autoSendOnFinish: boolean;
  providers: {
    tencent: {
      appId: string;
      secretId: string;
      hasSecretKey: boolean;
      engineModelType: string;
      configured: boolean;
    };
    xfyun: {
      appId: string;
      hasApiKey: boolean;
      configured: boolean;
    };
    doubao: {
      appId: string;
      hasAccessToken: boolean;
      resourceId: string;
      configured: boolean;
    };
  };
  signupInfo: AsrSignupInfo[];
}

export function AsrSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";

  const [config, setConfig] = useState<PublicAsrConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [testingProvider, setTestingProvider] = useState<AsrProviderId | null>(null);
  const [expandedGuide, setExpandedGuide] = useState<AsrProviderId | null>(null);

  // Editable drafts
  const [activeProvider, setActiveProvider] = useState<AsrProviderId>("browser");
  const [triggerMode, setTriggerMode] = useState<"toggle" | "hold">("toggle");
  const [hotwordsText, setHotwordsText] = useState("PySide6, FastAPI, WebView2, CodeBuddy, Agent2API, TypeScript, React, Ollama, FFmpeg");
  const [autoStopSilenceSec, setAutoStopSilenceSec] = useState(5);
  const [autoSendOnFinish, setAutoSendOnFinish] = useState(false);

  const [tencentAppId, setTencentAppId] = useState("");
  const [tencentSecretId, setTencentSecretId] = useState("");
  const [tencentSecretKey, setTencentSecretKey] = useState("");
  const [tencentModel, setTencentModel] = useState("16k_zh");

  const [xfyunAppId, setXfyunAppId] = useState("");
  const [xfyunApiKey, setXfyunApiKey] = useState("");

  const [doubaoAppId, setDoubaoAppId] = useState("");
  const [doubaoAccessToken, setDoubaoAccessToken] = useState("");
  const [doubaoResourceId, setDoubaoResourceId] = useState("volc.bigasr.sauc.duration");

  const applyServerConfig = (data: PublicAsrConfig) => {
    setConfig(data);
    setActiveProvider(data.activeProvider);
    setTriggerMode(data.triggerMode === "hold" ? "hold" : "toggle");
    if (Array.isArray(data.hotwords)) setHotwordsText(data.hotwords.join(", "));
    setAutoStopSilenceSec(data.autoStopSilenceSec);
    setAutoSendOnFinish(data.autoSendOnFinish);
    setTencentAppId(data.providers.tencent.appId);
    setTencentSecretId(data.providers.tencent.secretId);
    setTencentSecretKey("");
    setTencentModel(data.providers.tencent.engineModelType || "16k_zh");
    setXfyunAppId(data.providers.xfyun.appId);
    setXfyunApiKey("");
    setDoubaoAppId(data.providers.doubao.appId);
    setDoubaoAccessToken("");
    setDoubaoResourceId(data.providers.doubao.resourceId || "volc.bigasr.sauc.duration");
  };

  useEffect(() => {
    let active = true;
    fetch("/api/settings/asr")
      .then((r) => r.json())
      .then((data: PublicAsrConfig) => {
        if (active) applyServerConfig(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/settings/asr", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activeProvider,
          triggerMode,
          hotwords: hotwordsText.split(/[,，\n]+/).map((s) => s.trim()).filter(Boolean),
          autoStopSilenceSec,
          autoSendOnFinish,
          tencent: {
            appId: tencentAppId.trim(),
            secretId: tencentSecretId.trim(),
            ...(tencentSecretKey.trim() ? { secretKey: tencentSecretKey.trim() } : {}),
            engineModelType: tencentModel.trim() || "16k_zh",
          },
          xfyun: {
            appId: xfyunAppId.trim(),
            ...(xfyunApiKey.trim() ? { apiKey: xfyunApiKey.trim() } : {}),
          },
          doubao: {
            appId: doubaoAppId.trim(),
            ...(doubaoAccessToken.trim() ? { accessToken: doubaoAccessToken.trim() } : {}),
            resourceId: doubaoResourceId.trim() || "volc.bigasr.sauc.duration",
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.config) applyServerConfig(data.config);
      setNotice({ kind: "ok", text: isZh ? "语音识别配置已保存" : "Voice recognition settings saved" });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "保存失败" });
    } finally {
      setSaving(false);
    }
  };

  const handleTestProvider = async (providerId: AsrProviderId) => {
    setTestingProvider(providerId);
    setNotice(null);
    try {
      await handleSave();
      const res = await fetch("/api/settings/asr/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId }),
      });
      const data = await res.json();
      setNotice({
        kind: data.ok ? "ok" : "err",
        text: `${data.message || (data.ok ? "连接成功" : "连接失败")}${typeof data.latencyMs === "number" ? ` (${data.latencyMs}ms)` : ""}`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "测试请求失败" });
    } finally {
      setTestingProvider(null);
    }
  };

  if (loading || !config) {
    return (
      <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {isZh ? "正在加载语音识别配置…" : "Loading voice input settings…"}
      </div>
    );
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
            <Mic className="h-4 w-4 text-slate-500" />
            {isZh ? "实时语音识别输入（腾讯 / 讯飞 / 豆包）" : "Real-time Voice Input (ASR)"}
          </h3>
          <p className="mt-0.5 text-[11.5px] text-slate-500">
            {isZh
              ? "在聊天框点击麦克风或按 Alt+V 即可语音输入。支持免配置试用，或接入国内三大云厂商实时流式识别。"
              : "Click the mic icon or press Alt+V in the chat composer. Supports zero-setup browser mode or Tencent / iFLYTEK / Doubao."}
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          {isZh ? "保存语音设置" : "Save Voice Settings"}
        </button>
      </div>

      {notice && (
        <div
          className={`rounded-lg px-3 py-2 text-[11.5px] ${
            notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* General Voice Behavior (Trigger Mode + Silence + Hotwords) */}
      <div className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-[11.5px] text-slate-700">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5">
            <span>{isZh ? "快捷键 Alt+V 模式" : "Alt+V Mode"}</span>
            <select
              value={triggerMode}
              onChange={(e) => setTriggerMode(e.target.value === "hold" ? "hold" : "toggle")}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11.5px]"
            >
              <option value="toggle">{isZh ? "点击开关录音" : "Click / Toggle"}</option>
              <option value="hold">{isZh ? "按住 Alt+V 说话、松手结束" : "Hold Alt+V to Talk"}</option>
            </select>
          </label>
        <label className="flex items-center gap-2">
          <span>{isZh ? "静音自动结束（秒）" : "Silence auto-stop (sec)"}</span>
          <input
            type="number"
            min={2}
            max={30}
            value={autoStopSilenceSec}
            onChange={(e) => setAutoStopSilenceSec(Number(e.target.value) || 5)}
            className="w-16 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-center font-mono text-[11.5px]"
          />
        </label>
        <label className="flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={autoSendOnFinish}
            onChange={(e) => setAutoSendOnFinish(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>{isZh ? "语音结束后自动发送（建议关闭以便核对）" : "Auto-send after speech ends"}</span>
        </label>
        </div>
        <div className="border-t border-slate-200/60 pt-2">
          <div className="mb-1 text-[11px] font-medium text-slate-500">
            {isZh ? "专业热词纠偏表（逗号分隔，自动纠正中英混说专有名词大小写/拼写）" : "Developer Hotwords (comma-separated)"}
          </div>
          <input
            type="text"
            value={hotwordsText}
            onChange={(e) => setHotwordsText(e.target.value)}
            placeholder="PySide6, FastAPI, WebView2, CodeBuddy, Agent2API"
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px]"
          />
        </div>
      </div>

      {/* 4 Provider Cards */}
      <div className="space-y-2.5">
        {config.signupInfo.map((info) => {
          const isSelected = activeProvider === info.id;
          const isGuideOpen = expandedGuide === info.id;
          const isConfigured =
            info.id === "browser"
              ? true
              : info.id === "tencent"
                ? config.providers.tencent.configured
                : info.id === "xfyun"
                  ? config.providers.xfyun.configured
                  : config.providers.doubao.configured;

          return (
            <div
              key={info.id}
              className={`rounded-xl border p-3 transition ${
                isSelected
                  ? "border-slate-900 bg-white ring-1 ring-slate-900/10"
                  : "border-slate-200/80 bg-white/80 hover:border-slate-300"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setActiveProvider(info.id)}
                  className="flex items-center gap-2 text-left"
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      isSelected ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300"
                    }`}
                  >
                    {isSelected && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <span className="text-[12.5px] font-semibold text-slate-900">
                    {isZh ? info.nameZh : info.nameEn}
                  </span>
                  {isConfigured && info.id !== "browser" && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                      {isZh ? "已配置" : "Configured"}
                    </span>
                  )}
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  {info.id !== "browser" && (
                    <button
                      type="button"
                      disabled={testingProvider === info.id || saving}
                      onClick={() => void handleTestProvider(info.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {testingProvider === info.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Zap className="h-3 w-3" />
                      )}
                      <span>{isZh ? "测试连接" : "Test"}</span>
                    </button>
                  )}
                  {info.signupUrl && (
                    <a
                      href={info.signupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                    >
                      <span>{isZh ? "去注册 / 开通服务" : "Sign Up / Console"}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {info.keyManageUrl && (
                    <a
                      href={info.keyManageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      <span>{isZh ? "获取密钥" : "Get Keys"}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedGuide(isGuideOpen ? null : info.id)}
                    className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 hover:text-slate-700"
                  >
                    {isGuideOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    {isZh ? "教程" : "Guide"}
                  </button>
                </div>
              </div>

              {isGuideOpen && (
                <ol className="mt-2 list-decimal space-y-1 rounded-lg bg-slate-50 py-2 pl-6 pr-3 text-[11px] text-slate-600">
                  {(isZh ? info.stepsZh : info.stepsEn).map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              )}

              {info.id === "tencent" && (isSelected || config.providers.tencent.configured) && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={tencentAppId}
                    onChange={(e) => setTencentAppId(e.target.value)}
                    placeholder="AppId（纯数字，如 1300000000）"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="text"
                    value={tencentModel}
                    onChange={(e) => setTencentModel(e.target.value)}
                    placeholder="引擎模型（默认 16k_zh）"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="text"
                    value={tencentSecretId}
                    onChange={(e) => setTencentSecretId(e.target.value)}
                    placeholder="SecretId"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="password"
                    value={tencentSecretKey}
                    onChange={(e) => setTencentSecretKey(e.target.value)}
                    placeholder={
                      config.providers.tencent.hasSecretKey
                        ? "SecretKey 已保存（留空保持不变）"
                        : "SecretKey"
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                </div>
              )}

              {info.id === "xfyun" && (isSelected || config.providers.xfyun.configured) && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={xfyunAppId}
                    onChange={(e) => setXfyunAppId(e.target.value)}
                    placeholder="APPID"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="password"
                    value={xfyunApiKey}
                    onChange={(e) => setXfyunApiKey(e.target.value)}
                    placeholder={
                      config.providers.xfyun.hasApiKey
                        ? "APIKey 已保存（留空保持不变）"
                        : "RTASR APIKey"
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                </div>
              )}

              {info.id === "doubao" && (isSelected || config.providers.doubao.configured) && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    value={doubaoAppId}
                    onChange={(e) => setDoubaoAppId(e.target.value)}
                    placeholder="App ID"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="password"
                    value={doubaoAccessToken}
                    onChange={(e) => setDoubaoAccessToken(e.target.value)}
                    placeholder={
                      config.providers.doubao.hasAccessToken
                        ? "Access Token 已保存（留空不变）"
                        : "Access Token"
                    }
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                  <input
                    type="text"
                    value={doubaoResourceId}
                    onChange={(e) => setDoubaoResourceId(e.target.value)}
                    placeholder="volc.bigasr.sauc.duration"
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
