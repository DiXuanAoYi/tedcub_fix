import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Server,
  Sparkles,
} from "lucide-react";

interface Agent2ApiCardProps {
  isZh: boolean;
  onAdapted?: () => void | Promise<void>;
}

interface DownloadedFileMeta {
  name: string;
  path: string;
  size: number;
}

interface MirrorOption {
  id: string;
  label: string;
  prefix: string;
}

export function Agent2ApiCard({ isZh, onAdapted }: Agent2ApiCardProps) {
  const [expanded, setExpanded] = useState(true);
  const [gatewayUrl, setGatewayUrl] = useState("http://127.0.0.1:3065");
  const [gatewayKey, setGatewayKey] = useState("");
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [savedModels, setSavedModels] = useState<string[]>([]);
  const [isActiveProvider, setIsActiveProvider] = useState(false);
  const [livePing, setLivePing] = useState<{ online: boolean; latencyMs?: number } | null>(null);

  const [mirrors, setMirrors] = useState<MirrorOption[]>([]);
  const [selectedMirrorId, setSelectedMirrorId] = useState<string>("direct");
  const [latestDownload, setLatestDownload] = useState<DownloadedFileMeta | null>(null);

  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState(0);
  const [downloadStatus, setDownloadStatus] = useState<string>("");
  const [adapting, setAdapting] = useState(false);
  const [activating, setActivating] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const refreshStatus = async () => {
    try {
      const res = await fetch("/api/extensions/agent2api/status");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.mirrors) && data.mirrors.length > 0) setMirrors(data.mirrors);
      if (data.preferredMirrorId) setSelectedMirrorId(data.preferredMirrorId);
      if (data.latestDownload) setLatestDownload(data.latestDownload);
      if (data.provider) {
        setHasSavedKey(Boolean(data.provider.hasApiKey));
        setSavedModels(Array.isArray(data.provider.models) ? data.provider.models : []);
        setIsActiveProvider(Boolean(data.provider.isActive));
        if (data.provider.baseUrl) {
          setGatewayUrl(String(data.provider.baseUrl).replace(/\/v1\/?$/i, ""));
        }
      }
    } catch {
      // ignore
    }
  };

  const pingGateway = async (targetUrl?: string) => {
    try {
      const u = targetUrl || gatewayUrl;
      const res = await fetch(`/api/extensions/agent2api/ping?url=${encodeURIComponent(u)}`);
      const data = await res.json();
      setLivePing({ online: Boolean(data.online), latencyMs: data.latencyMs });
    } catch {
      setLivePing({ online: false });
    }
  };

  useEffect(() => {
    void refreshStatus();
    void pingGateway("http://127.0.0.1:3065");
  }, []);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadPercent(0);
    setDownloadStatus(isZh ? "正在通过全局 GitHub 镜像源查询最新版本…" : "Resolving latest release…");
    setNotice(null);
    try {
      const res = await fetch("/api/extensions/agent2api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mirrorId: selectedMirrorId }),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split(/\r?\n\r?\n/);
        buf = chunks.pop() || "";
        for (const chunk of chunks) {
          const line = chunk
            .split(/\r?\n/)
            .find((l) => l.startsWith("data:"))
            ?.slice(5)
            .trim();
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (typeof ev.percent === "number") setDownloadPercent(ev.percent);
            if (ev.message) setDownloadStatus(ev.message);
            if (ev.stage === "done" && ev.savedPath) {
              setLatestDownload({
                name: ev.fileName || "Agent2API-Installer",
                path: ev.savedPath,
                size: ev.downloadedBytes || 0,
              });
              setNotice({
                kind: "ok",
                text: isZh
                  ? `已下载 ${ev.fileName}（${ev.mirrorLabel}），请点击「运行安装程序」由系统向导安全安装。`
                  : `Downloaded ${ev.fileName}. Click "Run Installer" to install.`,
              });
            } else if (ev.stage === "error") {
              setNotice({ kind: "err", text: ev.message || "下载失败" });
            }
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "下载失败" });
    } finally {
      setDownloading(false);
    }
  };

  const handleLaunchInstaller = async (mode: "run" | "reveal") => {
    if (!latestDownload?.path) return;
    setNotice(null);
    try {
      const res = await fetch("/api/extensions/agent2api/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: latestDownload.path, mode }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (mode === "run") {
        setNotice({
          kind: "ok",
          text: isZh
            ? "已启动系统安装向导。请在 Agent2API 安装并启动后创建 Gateway Key，再回到此处点击「检测并适配」。"
            : "Installer launched. Start Agent2API, create a Gateway Key, then click Detect & Adapt.",
        });
      }
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "操作失败" });
    }
  };

  const handleDetectAndAdapt = async () => {
    setAdapting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/extensions/agent2api/adapt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gatewayUrl: gatewayUrl.trim() || "http://127.0.0.1:3065",
          gatewayKey: gatewayKey.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSavedModels(Array.isArray(data.models) ? data.models : []);
      setHasSavedKey(true);
      setGatewayKey("");
      await onAdapted?.();
      setNotice({
        kind: "ok",
        text: isZh
          ? `适配成功！已发现 ${data.models?.length ?? 0} 个可用模型并写入「Agent2API（本地网关）」（当前主力通道保持不变）。`
          : `Adapted! Discovered ${data.models?.length ?? 0} models into "Agent2API (Local Gateway)" (current active channel preserved).`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "检测适配失败" });
    } finally {
      setAdapting(false);
    }
  };

  const handleActivateAgent2Api = async (model?: string) => {
    setActivating(true);
    setNotice(null);
    try {
      const res = await fetch("/api/config/llm/standalone/agent2api-local/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(model ? { model } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setIsActiveProvider(true);
      await onAdapted?.();
      setNotice({
        kind: "ok",
        text: isZh
          ? `已切换当前主力通道为 Agent2API（本地网关）${model ? ` · ${model}` : ""}`
          : `Switched active provider to Agent2API${model ? ` · ${model}` : ""}`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "切换失败" });
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200/90 bg-slate-50/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
      >
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-slate-700" />
          <span className="text-[12px] font-semibold text-slate-900">
            {isZh ? "本地网关 / 第三方扩展：Agent2API" : "Local Gateway / 3rd-Party Extension: Agent2API"}
          </span>
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
            {isZh ? "可选扩展" : "Optional"}
          </span>
          {livePing && (
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                livePing.online ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${livePing.online ? "bg-emerald-500" : "bg-slate-400"}`} />
              {livePing.online
                ? `${isZh ? "网关在线" : "Online"}${livePing.latencyMs ? ` · ${livePing.latencyMs}ms` : ""}`
                : isZh ? "未启动" : "Offline"}
            </span>
          )}
          {savedModels.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3 w-3" />
              {isZh ? `已适配 ${savedModels.length} 个模型` : `${savedModels.length} models`}
            </span>
          )}
        </div>
        {expanded ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
      </button>

      {expanded && (
        <div className="space-y-3 rounded-b-xl border-t border-slate-200/80 bg-white p-3">
          <div className="flex items-start gap-2.5 rounded-xl border-2 border-red-500 bg-red-50/90 px-3 py-2.5 text-[11.5px] leading-relaxed text-red-950 shadow-2xs">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white">
              <AlertTriangle className="h-3.5 w-3.5" />
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-red-600 px-2 py-0.5 text-[10.5px] font-bold tracking-wide text-white">
                  {isZh ? "⚠ 高危风险提示 · 存在封号风险" : "⚠ HIGH RISK · ACCOUNT BAN WARNING"}
                </span>
                <span className="font-bold text-red-800">
                  {isZh ? "请务必充分评估后再启用" : "Please evaluate carefully before use"}
                </span>
              </div>
              <p>
                {isZh ? (
                  <>
                    Agent2API 为独立第三方开源本地网关。通过插件复用上游平台登录态、非官方中转调用或开启自动签到，可能违反对应平台服务条款，
                    <mark className="mx-0.5 rounded bg-red-200/90 px-1 py-0.5 font-extrabold text-red-900 underline decoration-red-600 decoration-2 underline-offset-2">
                      存在触发风控限流、账号冻结甚至永久封号的风险
                    </mark>
                    。切勿绑定主力高价值账号，建议仅使用备用账号并创建<strong>有权限范围限制的 Gateway Key</strong>。Tedcub 仅通过标准本地 OpenAI 接口通信，且适配时严格保留当前主力通道不变。
                  </>
                ) : (
                  <>
                    Agent2API is an independent third-party local gateway. Reusing upstream sessions, unofficial proxying, or auto check-in may violate provider ToS and{" "}
                    <mark className="rounded bg-red-200/90 px-1 py-0.5 font-extrabold text-red-900 underline decoration-red-600 decoration-2">
                      carries a serious risk of rate-limiting, suspension, or permanent account ban
                    </mark>
                    . Never use primary/high-value accounts and always create scoped Gateway Keys. Tedcub preserves your active provider when adapting.
                  </>
                )}
              </p>
            </div>
          </div>

          {notice && (
            <div
              className={`rounded-lg px-2.5 py-1.5 text-[11.5px] ${
                notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
              }`}
            >
              {notice.text}
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-slate-200/80 bg-slate-50/60 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11.5px] font-medium text-slate-800">
                {isZh ? "第 1 步：下载并安装 Agent2API（共用全局多镜像源，失败自动切换）" : "Step 1: Download & Install Agent2API"}
              </div>
              <a
                href="https://github.com/aimod-cc/Agent2API/releases"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
              >
                <span>GitHub Releases</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedMirrorId}
                onChange={(e) => setSelectedMirrorId(e.target.value)}
                disabled={downloading}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700"
              >
                {(mirrors.length > 0
                  ? mirrors
                  : [
                      { id: "ghfast", label: "国内镜像 1 (ghfast.top)", prefix: "" },
                      { id: "gh-proxy", label: "国内镜像 2 (gh-proxy.com)", prefix: "" },
                      { id: "direct", label: "GitHub 官方直连", prefix: "" },
                    ]
                ).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {downloading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                <span>{isZh ? "下载 Agent2API 最新版" : "Download Latest Release"}</span>
              </button>

              {latestDownload && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleLaunchInstaller("run")}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11.5px] font-medium text-emerald-800 hover:bg-emerald-100"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    <span>{isZh ? "运行安装程序" : "Run Installer"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLaunchInstaller("reveal")}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                    title={latestDownload.path}
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{isZh ? "打开文件夹" : "Open Folder"}</span>
                  </button>
                </>
              )}
            </div>

            {(downloading || downloadStatus) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                  <span className="truncate">{downloadStatus}</span>
                  {downloading && <span className="font-mono">{downloadPercent}%</span>}
                </div>
                {downloading && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-slate-900 transition-all"
                      style={{ width: `${Math.max(4, downloadPercent)}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            <ol className="list-decimal space-y-0.5 pl-4 text-[10.5px] text-slate-500">
              <li>{isZh ? "下载完成后点击「运行安装程序」安全完成安装并启动 Agent2API；" : "Click Run Installer after download completes and launch Agent2API;"}</li>
              <li>{isZh ? "在 Agent2API 界面中按需安装提供商插件、登录上游账号、开启签到（可选）；" : "Install plugins, sign in, and enable check-in inside Agent2API;"}</li>
              <li>{isZh ? "在 Agent2API 创建有范围的 Gateway Key 并粘贴到下方（更多镜像源可在「设置 → 通用 → GitHub 加速镜像源」统一配置）。" : "Create a scoped Gateway Key in Agent2API and paste it below."}</li>
            </ol>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200/80 bg-white p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11.5px] font-medium text-slate-800">
                {isZh ? "第 2 步：粘贴 Gateway Key，自动检测并适配" : "Step 2: Paste Gateway Key & Auto-Adapt"}
              </div>
              <a
                href={gatewayUrl || "http://127.0.0.1:3065"}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800"
              >
                <span>{isZh ? "打开 Agent2API 面板" : "Open Agent2API UI"}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
              <input
                type="text"
                value={gatewayUrl}
                onChange={(e) => setGatewayUrl(e.target.value)}
                placeholder="http://127.0.0.1:3065"
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-slate-400"
              />
              <input
                type="password"
                value={gatewayKey}
                onChange={(e) => setGatewayKey(e.target.value)}
                placeholder={
                  hasSavedKey
                    ? isZh ? "Gateway Key 已保存（留空直接刷新模型，或粘贴新 Key）" : "Key saved (leave blank to refresh)"
                    : isZh ? "粘贴 Agent2API 的 Gateway Key" : "Paste Agent2API Gateway Key"
                }
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-slate-400"
              />
              <button
                type="button"
                disabled={adapting}
                onClick={() => void handleDetectAndAdapt()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {adapting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>{isZh ? "检测并适配" : "Detect & Adapt"}</span>
              </button>
            </div>

            {savedModels.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-100 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>
                    {isZh ? `已发现可用模型（${savedModels.length}）：点击模型可直接切换使用` : `Available models (${savedModels.length}):`}
                  </span>
                  {!isActiveProvider && (
                    <button
                      type="button"
                      disabled={activating}
                      onClick={() => void handleActivateAgent2Api(savedModels[0])}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{isZh ? "切换为当前主力通道" : "Set Active"}</span>
                    </button>
                  )}
                </div>
                <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                  {savedModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={activating}
                      onClick={() => void handleActivateAgent2Api(m)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10.5px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                      title={isZh ? "点击立即切换为该模型" : "Click to switch to this model"}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
