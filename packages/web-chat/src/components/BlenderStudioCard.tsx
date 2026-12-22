import React, { useEffect, useState } from "react";
import {
  Activity,
  Box,
  ChevronDown,
  ChevronUp,
  Download,
  Layers,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Rotate3d,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from "lucide-react";
import { GlbPreviewViewport } from "./GlbPreviewViewport";

type BlenderPreset = "product_studio" | "mech_part" | "arch_room";
type ExternalProviderId = "tripo" | "hunyuan3d" | "meshy" | "comfyui" | "custom";

interface BlenderParamFieldSchema {
  key: string;
  label: string;
  type: "number" | "boolean" | "color" | "select" | "text";
  min?: number;
  max?: number;
  step?: number;
  default?: number | boolean | string;
  options?: Array<{ label: string; value: string }>;
}

interface BlenderParamsSchemaPayload {
  schema: BlenderParamFieldSchema[];
  values: Record<string, number | boolean | string>;
}

interface PresetMeta {
  id: string;
  label: string;
  labelEn: string;
  description?: string;
}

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
  videoFile?: string;
  paramsSchema?: BlenderParamsSchemaPayload;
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
  ffmpegAvailable?: boolean;
  lightingPresets?: PresetMeta[];
  materialPresets?: PresetMeta[];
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
  const [previewMode, setPreviewMode] = useState<"image" | "glb">("image");
  const [activeJob, setActiveJob] = useState<BlenderJobRecord | null>(null);
  const [paramDrafts, setParamDrafts] = useState<Record<string, number | boolean | string>>({});
  const [lightingPreset, setLightingPreset] = useState("apple_soft");
  const [showProviders, setShowProviders] = useState(false);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [endpointDrafts, setEndpointDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const selectJobForPreview = (job: BlenderJobRecord) => {
    setActiveJob(job);
    if (job.paramsSchema) {
      const defaults: Record<string, number | boolean | string> = {};
      for (const field of job.paramsSchema.schema) {
        defaults[field.key] =
          job.paramsSchema.values[field.key] ??
          field.default ??
          (field.type === "boolean" ? false : field.type === "number" ? field.min ?? 0 : "");
      }
      setParamDrafts(defaults);
    }
    if (job.renders.length > 0) {
      const firstImg = fileBasename(job.renders[0]);
      setPreviewUrl(
        `/api/plugins/blender-studio/jobs/${encodeURIComponent(job.id)}/file?name=${encodeURIComponent(firstImg)}&t=${Date.now()}`,
      );
      setPreviewMeta(`${job.title} · ${(job.durationMs / 1000).toFixed(1)}s`);
    }
  };

  const applyStatus = (next: BlenderStudioStatus) => {
    setStatus(next);
    setPathDraft(next.configuredBlenderPath || next.blenderPath || "");
    const nextEndpoints: Record<string, string> = {};
    for (const p of next.external3dProviders) {
      nextEndpoints[p.id] = p.endpoint || "";
    }
    setEndpointDrafts(nextEndpoints);
    const latestWithRender = next.recentJobs.find((j) => j.status === "ok" && (j.renders.length > 0 || j.glbFile));
    if (latestWithRender && !activeJob) {
      selectJobForPreview(latestWithRender);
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
      selectJobForPreview(job);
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

  const runJobAction = async (
    endpoint: string,
    payload: Record<string, unknown>,
    okLabel: string,
  ) => {
    setRendering(true);
    setNotice(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.job) {
        setNotice({ kind: "err", text: data.error || data.job?.error || (isZh ? "任务失败" : "Action failed") });
        return;
      }
      selectJobForPreview(data.job as BlenderJobRecord);
      setNotice({ kind: "ok", text: okLabel });
      await loadStatus();
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Action failed" });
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

      {/* Inline render / 3D GLB preview */}
      {(previewUrl || activeJob?.glbFile) && (
        <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
          {previewMode === "glb" && activeJob?.glbFile ? (
            <div className="h-64 w-full">
              <GlbPreviewViewport
                src={`/api/plugins/blender-studio/jobs/${encodeURIComponent(activeJob.id)}/file?name=${encodeURIComponent(fileBasename(activeJob.glbFile))}`}
                name={fileBasename(activeJob.glbFile)}
                isEn={!isZh}
              />
            </div>
          ) : (
            previewUrl && (
              <img
                src={previewUrl}
                alt="Blender preview"
                className="max-h-56 w-full object-contain"
              />
            )
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-2.5 py-1 text-[10.5px] text-slate-300">
            <span className="truncate font-mono">{previewMeta}</span>
            <div className="flex items-center gap-2">
              {activeJob?.glbFile && (
                <button
                  type="button"
                  onClick={() => setPreviewMode((m) => (m === "glb" ? "image" : "glb"))}
                  className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-orange-300 hover:bg-white/20"
                >
                  {previewMode === "glb" ? (isZh ? "看渲染图" : "Image") : isZh ? "交互 3D" : "3D GLB"}
                </button>
              )}
              {previewUrl && (
                <a
                  href={previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 text-sky-300 hover:underline"
                >
                  {isZh ? "查看原图" : "Open"}
                </a>
              )}
            </div>
          </div>
          {activeJob?.blendFile && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 bg-slate-900/90 px-2.5 py-1.5 text-[10.5px]">
              <button
                type="button"
                disabled={rendering}
                onClick={() =>
                  void runJobAction(
                    "/api/plugins/blender-studio/audit",
                    { blendPath: activeJob.blendFile, groundSnap: true },
                    isZh ? "几何体检与自动清洗完成" : "Audit complete",
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-slate-100 hover:bg-white/20 disabled:opacity-50"
              >
                <Activity className="h-3 w-3 text-emerald-400" />
                <span>{isZh ? "体检清洗" : "Audit"}</span>
              </button>
              <button
                type="button"
                disabled={rendering}
                onClick={() =>
                  void runJobAction(
                    "/api/plugins/blender-studio/turntable",
                    { blendPath: activeJob.blendFile, frames: 12, lightingPreset },
                    isZh ? "360° 转盘渲染完成" : "Turntable complete",
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-slate-100 hover:bg-white/20 disabled:opacity-50"
              >
                <Rotate3d className="h-3 w-3 text-sky-400" />
                <span>{isZh ? "360° 转盘" : "Turntable"}</span>
              </button>
              <button
                type="button"
                disabled={rendering}
                onClick={() =>
                  void runJobAction(
                    "/api/plugins/blender-studio/diagnostics",
                    { blendPath: activeJob.blendFile, passes: ["clay", "wireframe", "ao", "normal"] },
                    isZh ? "四通道诊断图已生成" : "Diagnostics ready",
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-slate-100 hover:bg-white/20 disabled:opacity-50"
              >
                <Layers className="h-3 w-3 text-violet-400" />
                <span>{isZh ? "诊断四通道" : "Diagnostics"}</span>
              </button>
              <button
                type="button"
                disabled={rendering}
                onClick={() =>
                  void runJobAction(
                    "/api/plugins/blender-studio/optimize",
                    { blendPath: activeJob.blendFile, targetTris: 15000, applySmartUv: true },
                    isZh ? "自动减面与 UV 导出完成" : "Optimize complete",
                  )
                }
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-slate-100 hover:bg-white/20 disabled:opacity-50"
              >
                <Wrench className="h-3 w-3 text-amber-400" />
                <span>{isZh ? "减面优化" : "Optimize"}</span>
              </button>
              {status?.lightingPresets && status.lightingPresets.length > 0 && (
                <select
                  value={lightingPreset}
                  onChange={(e) => setLightingPreset(e.target.value)}
                  className="ml-auto rounded border border-white/15 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-100"
                >
                  {status.lightingPresets.map((lp) => (
                    <option key={lp.id} value={lp.id}>
                      {isZh ? lp.label : lp.labelEn}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      )}

      {/* Parametric Asset Tweak Card (North Star 9) */}
      {activeJob?.paramsSchema && activeJob.paramsSchema.schema.length > 0 && (
        <div className="mt-3 rounded-lg border border-orange-200/80 bg-orange-50/40 p-2.5 text-[11px]">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
              <SlidersHorizontal className="h-3.5 w-3.5 text-orange-500" />
              <span>{isZh ? "参数化资产微调" : "Parametric Tweaks"}</span>
            </span>
            <button
              type="button"
              disabled={rendering}
              onClick={() =>
                void runJobAction(
                  `/api/plugins/blender-studio/jobs/${encodeURIComponent(activeJob.id)}/rerun-params`,
                  { params: paramDrafts },
                  isZh ? "已按新参数完成重渲" : "Re-rendered with new params",
                )
              }
              className="rounded-md bg-orange-500 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {isZh ? "按参数重渲" : "Re-render"}
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {activeJob.paramsSchema.schema.map((field) => (
              <label key={field.key} className="flex flex-col gap-0.5 text-slate-700">
                <div className="flex items-center justify-between">
                  <span>{field.label}</span>
                  <span className="font-mono text-[10px] text-slate-500">{String(paramDrafts[field.key] ?? "")}</span>
                </div>
                {field.type === "number" ? (
                  <input
                    type="range"
                    min={field.min ?? 0}
                    max={field.max ?? 100}
                    step={field.step ?? 0.1}
                    value={Number(paramDrafts[field.key] ?? field.default ?? 0)}
                    onChange={(e) =>
                      setParamDrafts((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                    }
                    className="accent-orange-500"
                  />
                ) : field.type === "boolean" ? (
                  <input
                    type="checkbox"
                    checked={Boolean(paramDrafts[field.key])}
                    onChange={(e) =>
                      setParamDrafts((prev) => ({ ...prev, [field.key]: e.target.checked }))
                    }
                    className="h-3.5 w-3.5 accent-orange-500"
                  />
                ) : field.type === "color" ? (
                  <input
                    type="color"
                    value={String(paramDrafts[field.key] || "#3b82f6")}
                    onChange={(e) =>
                      setParamDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="h-6 w-12 rounded border border-slate-200"
                  />
                ) : (
                  <input
                    type="text"
                    value={String(paramDrafts[field.key] ?? "")}
                    onChange={(e) =>
                      setParamDrafts((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px]"
                  />
                )}
              </label>
            ))}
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
              ? "外部文生 3D / 图生 3D API 插槽（Tripo / Hunyuan3D / Meshy / 本地 ComfyUI 3D）"
              : "External & Local ComfyUI 3D Slots (Optional)"}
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
