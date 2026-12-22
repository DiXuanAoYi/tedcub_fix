import React, { useEffect, useState } from "react";
import {
  Box,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Sparkles,
  Wrench,
} from "lucide-react";

type BlenderPreset = "product_studio" | "mech_part" | "arch_room";
type ExternalProviderId = "tripo" | "hunyuan3d" | "meshy" | "custom";

interface External3DProviderStatus {
  id: ExternalProviderId;
  label: string;
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  docsUrl: string;
}

interface BlenderJobRecord {
  id: string;
  kind: string;
  title: string;
  status: "ok" | "error";
  createdAt: string;
  durationMs: number;
  renders: string[];
  blendFile?: string;
  glbFile?: string;
  error?: string;
  result?: Record<string, unknown>;
}

interface BlenderStudioStatus {
  enabled: boolean;
  installed: boolean;
  blenderPath: string | null;
  blenderPathSource: "config" | "env" | "auto" | "missing";
  configuredBlenderPath: string | null;
  detectedPaths: string[];
  version: string | null;
  majorMinor: string | null;
  defaultEngine: "CYCLES" | "EEVEE";
  cyclesDevice: "AUTO" | "OPTIX" | "CUDA" | "CPU";
  livePort: number;
  gpu: {
    name: string;
    memoryMb?: number;
    supportsOptix: boolean;
    supportsCuda: boolean;
  } | null;
  live: {
    online: boolean;
    host: string;
    port: number;
    blenderVersion?: string;
    objectCount?: number;
    error?: string;
  };
  external3dProviders: External3DProviderStatus[];
  recentJobs: BlenderJobRecord[];
}

function fileBasename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export function BlenderStudioCard({ isZh }: { isZh: boolean }) {
  const [status, setStatus] = useState<BlenderStudioStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [pathDraft, setPathDraft] = useState("");
  const [preset, setPreset] = useState<BlenderPreset>("product_studio");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<string>("");
  const [showProviders, setShowProviders] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [endpointDrafts, setEndpointDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const applyStatus = (next: BlenderStudioStatus) => {
    setStatus(next);
    setPathDraft(next.configuredBlenderPath || next.blenderPath || "");
    const nextEndpoints: Record<string, string> = {};
    for (const p of next.external3dProviders) {
      nextEndpoints[p.id] = p.endpoint || "";
    }
    setEndpointDrafts(nextEndpoints);
    const latestWithRender = next.recentJobs.find((j) => j.status === "ok" && j.renders.length > 0);
    if (latestWithRender && !previewUrl) {
      const firstImg = fileBasename(latestWithRender.renders[0]);
      setPreviewUrl(
        `/api/plugins/blender-studio/jobs/${encodeURIComponent(latestWithRender.id)}/file?name=${encodeURIComponent(firstImg)}`,
      );
      setPreviewMeta(`${latestWithRender.title} · ${(latestWithRender.durationMs / 1000).toFixed(1)}s`);
    }
  };

  const loadStatus = async (rescan = false) => {
    try {
      const res = await fetch(`/api/plugins/blender-studio/status${rescan ? "?rescan=1" : ""}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.status) applyStatus(data.status);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const patchConfig = async (payload: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/blender-studio", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setNotice({ kind: "err", text: data.error || (isZh ? "保存失败" : "Save failed") });
        return;
      }
      if (data.status) applyStatus(data.status);
      if (okMsg) setNotice({ kind: "ok", text: okMsg });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Request failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleTestRender = async () => {
    setRendering(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/blender-studio/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preset,
          samples: 32,
          width: 960,
          height: 540,
          views: ["hero"],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.job) {
        setNotice({
          kind: "err",
          text: data.error || data.job?.error || (isZh ? "测试渲染失败" : "Render failed"),
        });
        return;
      }
      const job = data.job as BlenderJobRecord;
      if (job.renders.length > 0) {
        const firstImg = fileBasename(job.renders[0]);
        setPreviewUrl(
          `/api/plugins/blender-studio/jobs/${encodeURIComponent(job.id)}/file?name=${encodeURIComponent(firstImg)}&t=${Date.now()}`,
        );
        const runtime = (job.result?.runtime as { device?: string } | undefined)?.device;
        setPreviewMeta(
          `${preset} · ${(job.durationMs / 1000).toFixed(1)}s${runtime ? ` · ${runtime}` : ""}`,
        );
      }
      setNotice({
        kind: "ok",
        text: isZh
          ? `渲染完成（${(job.durationMs / 1000).toFixed(1)}s），产物已保存在本地任务目录。`
          : `Render complete (${(job.durationMs / 1000).toFixed(1)}s).`,
      });
      await loadStatus();
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Render failed" });
    } finally {
      setRendering(false);
    }
  };

  const handleInstallAddon = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/blender-studio/live/install-addon", {
        method: "POST",
      });
      const data = await res.json();
      setNotice({
        kind: data.ok ? "ok" : "err",
        text: data.message || data.error || (data.ok ? "Installed" : "Install failed"),
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Install failed" });
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchLive = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/blender-studio/live/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      setNotice({
        kind: data.ok ? "ok" : "err",
        text: data.message || data.error || (data.ok ? "Launched" : "Launch failed"),
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Launch failed" });
    } finally {
      setBusy(false);
    }
  };

  const handlePingLive = async () => {
    setBusy(true);
    try {
      await loadStatus();
      const res = await fetch("/api/plugins/blender-studio/live/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "ping" }),
      });
      const data = await res.json();
      setNotice({
        kind: data.ok ? "ok" : "err",
        text: data.ok
          ? isZh
            ? `实时桥接已连接（Blender ${data.data?.blender_version || ""} · 物体 ${data.data?.object_count ?? 0}）`
            : `Live bridge online (${data.data?.blender_version || ""})`
          : isZh
            ? "未检测到运行中的 Blender 实时桥接（可先点击「带桥接启动」）"
            : "Live bridge offline",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProvider = async (p: External3DProviderStatus, nextEnabled?: boolean) => {
    const keyVal = keyDrafts[p.id];
    const patch: Record<string, unknown> = {
      enabled: typeof nextEnabled === "boolean" ? nextEnabled : p.enabled,
      endpoint: endpointDrafts[p.id] ?? p.endpoint,
    };
    if (keyVal && keyVal.trim()) {
      patch.apiKey = keyVal.trim();
    }
    await patchConfig(
      { external3dProviders: { [p.id]: patch } },
      isZh ? `已更新 ${p.label} 插槽配置` : `Updated ${p.label}`,
    );
    if (keyVal) {
      setKeyDrafts((prev) => ({ ...prev, [p.id]: "" }));
    }
  };

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
              <Box className="h-4 w-4 text-orange-500" />
              <span>{isZh ? "Blender AI Studio（建模与渲染）" : "Blender AI Studio"}</span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                status?.installed
                  ? status.enabled
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              {status?.installed
                ? status.version
                  ? `Blender ${status.version}`
                  : isZh
                    ? "已就绪"
                    : "Ready"
                : isZh
                  ? "未检测到 Blender"
                  : "Not Found"}
            </span>
            {status?.gpu && (
              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-medium text-sky-700">
                {status.gpu.name.replace("NVIDIA GeForce ", "")}
                {status.gpu.supportsOptix ? " · OptiX" : " · CUDA"}
              </span>
            )}
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                status?.live.online
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {status?.live.online
                ? isZh
                  ? `实时视口在线 :${status.live.port}`
                  : `Live :${status.live.port}`
                : isZh
                  ? "实时视口未连接"
                  : "Live Offline"}
            </span>
          </div>
          <p className="mt-1 text-[11.5px] text-slate-500">
            {isZh
              ? "A+C 双模：默认无头 bpy 程序化建模与 Cycles/EEVEE 渲染（自动识别便携版），可选连接正在打开的 Blender 窗口实时联动；同时预留 Tripo / Hunyuan3D / Meshy 图生 3D 插槽。"
              : "Dual-mode: headless procedural bpy + Cycles/EEVEE rendering (auto-detects portable Blender), optional live viewport bridge, and external 3D API slots."}
          </p>
        </div>

        {status && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void patchConfig({ enabled: !status.enabled })}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              status.enabled
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {status.enabled ? (isZh ? "已启用" : "On") : isZh ? "已关闭" : "Off"}
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`mt-2.5 rounded-lg px-2.5 py-1.5 text-[11.5px] ${
            notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Executable path & engine defaults */}
      <div className="mt-3 grid gap-2 rounded-lg bg-slate-50 p-2.5 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="shrink-0 text-slate-500">{isZh ? "Blender 路径：" : "Blender Path:"}</span>
          <input
            type="text"
            value={pathDraft}
            onChange={(e) => setPathDraft(e.target.value)}
            placeholder="C:\Blender\blender-5.2.2-windows-x64\blender.exe"
            className="min-w-[200px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void patchConfig(
                { blenderPath: pathDraft.trim() || null },
                isZh ? "Blender 路径已更新" : "Path saved",
              )
            }
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {isZh ? "保存" : "Save"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadStatus(true)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
            title={isZh ? "重新扫描本机便携版与安装版" : "Rescan local installations"}
          >
            <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
            <span>{isZh ? "扫描" : "Scan"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>{isZh ? "默认引擎：" : "Engine:"}</span>
            <select
              value={status?.defaultEngine || "CYCLES"}
              onChange={(e) => void patchConfig({ defaultEngine: e.target.value })}
              className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
            >
              <option value="CYCLES">Cycles</option>
              <option value="EEVEE">EEVEE</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-slate-600">
            <span>{isZh ? "计算设备：" : "Device:"}</span>
            <select
              value={status?.cyclesDevice || "AUTO"}
              onChange={(e) => void patchConfig({ cyclesDevice: e.target.value })}
              className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
            >
              <option value="AUTO">AUTO (OptiX→CUDA→CPU)</option>
              <option value="OPTIX">OPTIX</option>
              <option value="CUDA">CUDA</option>
              <option value="CPU">CPU</option>
            </select>
          </label>
          {status?.blenderPathSource === "auto" && (
            <span className="text-[10.5px] text-emerald-700">
              {isZh ? "已自动识别便携版" : "Auto-detected"}
            </span>
          )}
        </div>
      </div>

      {/* Mode C Live Bridge & Mode A Quick Test Render */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy || !status?.installed}
            onClick={() => void handleLaunchLive()}
            className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-orange-600 disabled:opacity-50"
          >
            <Play className="h-3 w-3 fill-current" />
            <span>{isZh ? "带桥接启动 Blender" : "Launch Live"}</span>
          </button>
          <button
            type="button"
            disabled={busy || !status?.installed}
            onClick={() => void handleInstallAddon()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Wrench className="h-3 w-3" />
            <span>{isZh ? "安装 Add-on" : "Install Add-on"}</span>
          </button>
          <a
            href="/api/plugins/blender-studio/live/addon"
            download="tedcub_blender_bridge.py"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
          >
            <Download className="h-3 w-3" />
            <span>.py</span>
          </a>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePingLive()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
          >
            <Plug className="h-3 w-3" />
            <span>{isZh ? "测活" : "Ping"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value as BlenderPreset)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
          >
            <option value="product_studio">{isZh ? "产品棚拍" : "Product Studio"}</option>
            <option value="mech_part">{isZh ? "机械零件" : "Mech Part"}</option>
            <option value="arch_room">{isZh ? "极简室内" : "Arch Room"}</option>
          </select>
          <button
            type="button"
            disabled={rendering || !status?.installed}
            onClick={() => void handleTestRender()}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {rendering ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>{rendering ? (isZh ? "渲染中…" : "Rendering…") : isZh ? "测试渲染" : "Test Render"}</span>
          </button>
        </div>
      </div>

      {/* Inline render preview */}
      {previewUrl && (
        <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
          <img
            src={previewUrl}
            alt="Blender preview"
            className="max-h-56 w-full object-contain"
          />
          <div className="flex items-center justify-between bg-slate-900 px-2.5 py-1 text-[10.5px] text-slate-300">
            <span className="truncate font-mono">{previewMeta}</span>
            <a
              href={previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 text-sky-300 hover:underline"
            >
              {isZh ? "查看原图" : "Open"}
            </a>
          </div>
        </div>
      )}

      {/* Mode B: External 3D API Slots (Collapsible) */}
      <div className="mt-3 border-t border-slate-100 pt-2">
        <button
          type="button"
          onClick={() => setShowProviders((v) => !v)}
          className="flex w-full items-center justify-between text-[11.5px] font-medium text-slate-600 hover:text-slate-900"
        >
          <span>
            {isZh
              ? "外部文生 3D / 图生 3D API 插槽（可选：Tripo / Hunyuan3D / Meshy）"
              : "External Text/Image-to-3D API Slots (Optional)"}
          </span>
          {showProviders ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {showProviders && status && (
          <div className="mt-2 space-y-2">
            {status.external3dProviders.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-800">{p.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                        p.configured ? "bg-emerald-50 text-emerald-700" : "bg-slate-200/70 text-slate-500"
                      }`}
                    >
                      {p.configured ? (isZh ? "已配置" : "Configured") : isZh ? "未配置" : "Empty"}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveProvider(p, !p.enabled)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      p.enabled ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {p.enabled ? (isZh ? "开启" : "On") : isZh ? "关闭" : "Off"}
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    value={endpointDrafts[p.id] ?? ""}
                    onChange={(e) => setEndpointDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder={isZh ? "API Endpoint URL" : "Endpoint URL"}
                    className="min-w-[160px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                  />
                  <input
                    type="password"
                    value={keyDrafts[p.id] ?? ""}
                    onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder={p.configured ? (isZh ? "留空保持原 Key" : "Leave blank to keep") : "API Key"}
                    className="w-40 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveProvider(p)}
                    className="rounded bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-white hover:bg-slate-700"
                  >
                    {isZh ? "保存" : "Save"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
