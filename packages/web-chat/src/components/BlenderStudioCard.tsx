import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plug,
  RefreshCw,
  Rotate3d,
  Settings2,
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
  mode?: "cloud" | "local" | "custom";
  requiresLocalGpu?: boolean;
  recommended?: boolean;
  supportsMultiView?: boolean;
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  defaultEndpoint?: string;
  docsUrl: string;
  signupUrl?: string;
  freeTierHintZh?: string;
  freeTierHintEn?: string;
  keyPlaceholder?: string;
}

interface Headless3DEngineStatus {
  id: "sculta" | "bob";
  pluginId: "sculta-3d-mcp" | "bob-3d-mcp";
  label: string;
  taglineZh: string;
  taglineEn: string;
  repoUrl: string;
  installCmdWin: string;
  installCmdUnix: string;
  detected: boolean;
  detectionMode: "native" | "npx" | "missing";
  detectedPath: string | null;
  customPath: string | null;
  mcpMounted: boolean;
  mcpEnabled: boolean;
  commandPreview: string;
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
  headless3dEngines?: Headless3DEngineStatus[];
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
  const [testingProvider, setTestingProvider] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [showAdvancedEndpoint, setShowAdvancedEndpoint] = useState<Record<string, boolean>>({});
  const [showHeadlessEngines, setShowHeadlessEngines] = useState(false);
  const [headlessPathDrafts, setHeadlessPathDrafts] = useState<Record<string, string>>({});
  const [headlessBusy, setHeadlessBusy] = useState<Record<string, boolean>>({});
  const [headlessFeedback, setHeadlessFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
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
    setStatus((prev) => ({
      ...next,
      headless3dEngines: next.headless3dEngines ?? prev?.headless3dEngines,
    }));
    setPathDraft(next.configuredBlenderPath || next.blenderPath || "");
    const nextEndpoints: Record<string, string> = {};
    for (const p of next.external3dProviders) {
      nextEndpoints[p.id] = p.endpoint || "";
    }
    setEndpointDrafts(nextEndpoints);
    if (next.headless3dEngines) {
      const nextHeadlessPaths: Record<string, string> = {};
      for (const e of next.headless3dEngines) {
        nextHeadlessPaths[e.id] = e.customPath || "";
      }
      setHeadlessPathDrafts(nextHeadlessPaths);
    }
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

  const runQaGate = async (blendPath: string) => {
    setRendering(true);
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/blender-studio/qa-gate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blendPath, platform: "pc", role: "prop" }),
      });
      const data = await res.json();
      if (!res.ok || !data.qa) {
        setNotice({ kind: "err", text: data.error || data.job?.error || (isZh ? "QA 闸门失败" : "QA gate failed") });
        return;
      }
      const qa = data.qa as { pass: boolean; avgScore: number; blockers: number; assets: Array<{ name: string; issues: Array<{ message: string }> }> };
      const top = qa.assets.flatMap((a) => a.issues.map((i) => `${a.name}: ${i.message}`)).slice(0, 3).join("; ");
      setNotice({
        kind: qa.pass ? "ok" : "err",
        text: `${qa.pass ? "QA PASS" : "QA FAIL"} · ${qa.avgScore}/100 · blockers ${qa.blockers}${top ? ` · ${top}` : ""}`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "QA gate failed" });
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
    const autoEnable = typeof nextEnabled === "boolean" ? nextEnabled : Boolean(keyVal?.trim() || p.id === "comfyui") ? true : p.enabled;
    const patch: Record<string, unknown> = {
      enabled: autoEnable,
      endpoint: (endpointDrafts[p.id] ?? p.endpoint ?? p.defaultEndpoint ?? "").trim(),
    };
    if (keyVal && keyVal.trim()) {
      patch.apiKey = keyVal.trim();
    }
    await patchConfig(
      { external3dProviders: { [p.id]: patch } },
      isZh ? `已保存并${autoEnable ? "启用" : "更新"} ${p.label}` : `Saved ${p.label}`,
    );
    if (keyVal) {
      setKeyDrafts((prev) => ({ ...prev, [p.id]: "" }));
    }
  };

  const handleTestProvider = async (p: External3DProviderStatus) => {
    setTestingProvider((prev) => ({ ...prev, [p.id]: true }));
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    try {
      const res = await fetch("/api/plugins/blender-studio/external-3d/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: p.id,
          endpoint: (endpointDrafts[p.id] ?? p.endpoint ?? p.defaultEndpoint ?? "").trim(),
          apiKey: keyDrafts[p.id]?.trim() || undefined,
        }),
      });
      const data = await res.json();
      setTestResults((prev) => ({
        ...prev,
        [p.id]: {
          ok: Boolean(data.ok),
          message: String(data.message || (data.ok ? "连接成功" : "连接失败")),
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [p.id]: {
          ok: false,
          message: (err as Error)?.message || (isZh ? "测试请求失败" : "Test request failed"),
        },
      }));
    } finally {
      setTestingProvider((prev) => ({ ...prev, [p.id]: false }));
    }
  };

  const handleDetectHeadlessEngine = async (engine: Headless3DEngineStatus) => {
    setHeadlessBusy((prev) => ({ ...prev, [engine.id]: true }));
    try {
      const res = await fetch("/api/plugins/blender-studio/headless-3d/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine: engine.id,
          customPath: headlessPathDrafts[engine.id] ?? "",
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.headless3dEngines)) {
        setStatus((prev) => (prev ? { ...prev, headless3dEngines: data.headless3dEngines } : prev));
      }
      setHeadlessFeedback((prev) => ({
        ...prev,
        [engine.id]: {
          ok: Boolean(data.engine?.detected),
          text: String(data.message || data.error || (isZh ? "检测完成" : "Detected")),
        },
      }));
    } catch (err) {
      setHeadlessFeedback((prev) => ({
        ...prev,
        [engine.id]: { ok: false, text: (err as Error)?.message || "Detect failed" },
      }));
    } finally {
      setHeadlessBusy((prev) => ({ ...prev, [engine.id]: false }));
    }
  };

  const handleMountHeadlessEngine = async (
    engine: Headless3DEngineStatus,
    opts: { enabled?: boolean; uninstall?: boolean },
  ) => {
    setHeadlessBusy((prev) => ({ ...prev, [engine.id]: true }));
    try {
      const res = await fetch("/api/plugins/blender-studio/headless-3d/mount", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine: engine.id,
          customPath: headlessPathDrafts[engine.id] ?? "",
          enabled: opts.enabled,
          uninstall: opts.uninstall,
        }),
      });
      const data = await res.json();
      if (Array.isArray(data.headless3dEngines)) {
        setStatus((prev) => (prev ? { ...prev, headless3dEngines: data.headless3dEngines } : prev));
      }
      setHeadlessFeedback((prev) => ({
        ...prev,
        [engine.id]: {
          ok: Boolean(res.ok && data.ok),
          text: String(data.message || data.error || (res.ok ? "操作成功" : "操作失败")),
        },
      }));
    } catch (err) {
      setHeadlessFeedback((prev) => ({
        ...prev,
        [engine.id]: { ok: false, text: (err as Error)?.message || "Request failed" },
      }));
    } finally {
      setHeadlessBusy((prev) => ({ ...prev, [engine.id]: false }));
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
                onClick={() => void runQaGate(activeJob.blendFile as string)}
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-slate-100 hover:bg-white/20 disabled:opacity-50"
              >
                <Activity className="h-3 w-3 text-amber-400" />
                <span>{isZh ? "QA 闸门" : "QA Gate"}</span>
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

      {/* Mode B: External 3D API Slots (Beginner-Friendly Guided Setup) */}
      <div className="mt-3 border-t border-slate-100 pt-2.5">
        <button
          type="button"
          onClick={() => setShowProviders((v) => !v)}
          className="flex w-full items-center justify-between text-[11.5px] font-medium text-slate-700 hover:text-slate-950"
        >
          <span className="inline-flex items-center gap-1.5">
            <Cloud className="h-3.5 w-3.5 text-sky-500" />
            <span>
              {isZh
                ? "外部文生 3D / 图生 3D API 插槽（Tripo / Meshy / 混元3D / 本地 ComfyUI）"
                : "External & Local ComfyUI 3D Slots"}
            </span>
            {status && status.external3dProviders.some((p) => p.configured && p.enabled) ? (
              <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                {isZh ? "已接入" : "Connected"}
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                {isZh ? "弱显卡推荐配置云端" : "Cloud Recommended"}
              </span>
            )}
          </span>
          {showProviders ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {showProviders && status && (
          <div className="mt-2.5 space-y-3">
            {/* Beginner 3-Step Quick Guide */}
            <div className="rounded-lg border border-sky-200/80 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-900">
              <div className="font-semibold">
                {isZh ? "新手 1 分钟上手指南（核显 / 弱显卡也能做高精度 3D）" : "Quick Setup Guide (No Local GPU Needed)"}
              </div>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[10.5px] text-sky-800/95">
                <li>
                  {isZh
                    ? "弱显卡/无独显请直接选下方「☁️ 云端免显卡」里的 Tripo 3D 或 Meshy（官方地址已自动填好）。"
                    : "For low-spec PCs, pick Tripo 3D or Meshy under Cloud (0 local VRAM, endpoints pre-filled)."}
                </li>
                <li>
                  {isZh
                    ? "点击卡片里的「去官网获取 API Key」免费注册并复制 Key（均提供新手免费体验额度）。"
                    : "Click 'Get API Key' to sign up (free starter credits included) and copy your key."}
                </li>
                <li>
                  {isZh
                    ? "粘贴 Key → 点「测试连接」确认有效 → 点「保存并启用」，之后发三视图给 AI 即可自动高精度建模。"
                    : "Paste Key -> click 'Test' -> click 'Save & Enable'. AI will auto-use it for 3-view models."}
                </li>
              </ol>
            </div>

            {(["cloud", "local"] as const).map((group) => {
              const items = status.external3dProviders.filter((p) =>
                group === "cloud" ? (p.mode ?? (p.id === "comfyui" ? "local" : p.id === "custom" ? "custom" : "cloud")) === "cloud" : (p.mode ?? (p.id === "comfyui" ? "local" : "custom")) !== "cloud",
              );
              if (items.length === 0) return null;
              return (
                <div key={group} className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                    {group === "cloud" ? (
                      <>
                        <Cloud className="h-3.5 w-3.5 text-sky-500" />
                        <span>
                          {isZh
                            ? "☁️ 云端 3D 生成（零本地显卡要求 · 弱电脑推荐）"
                            : "Cloud 3D APIs (Zero Local GPU Required)"}
                        </span>
                      </>
                    ) : (
                      <>
                        <Cpu className="h-3.5 w-3.5 text-amber-500" />
                        <span>
                          {isZh
                            ? "🖥️ 本地算力 / 自定义网关（ComfyUI 需本机 8–16GB NVIDIA 独显）"
                            : "Local GPU / Custom Gateway"}
                        </span>
                      </>
                    )}
                  </div>

                  {items.map((p) => {
                    const hasBuiltInDefault = Boolean(p.defaultEndpoint) && p.id !== "comfyui";
                    const endpointVisible = !hasBuiltInDefault || Boolean(showAdvancedEndpoint[p.id]);
                    const testing = Boolean(testingProvider[p.id]);
                    const testRes = testResults[p.id];
                    const hint = isZh ? p.freeTierHintZh : p.freeTierHintEn;

                    return (
                      <div
                        key={p.id}
                        className={`rounded-lg border p-2.5 text-[11px] transition-colors ${
                          p.recommended && !p.configured
                            ? "border-sky-200 bg-white shadow-[0_1px_2px_rgba(14,165,233,0.06)]"
                            : "border-slate-200/80 bg-slate-50/70"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-800">{p.label}</span>
                            {p.recommended && (
                              <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-700">
                                {isZh ? "新手推荐" : "Recommended"}
                              </span>
                            )}
                            {!p.requiresLocalGpu && p.mode === "cloud" && (
                              <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700">
                                {isZh ? "0 显存" : "0 VRAM"}
                              </span>
                            )}
                            {p.requiresLocalGpu && (
                              <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-700">
                                {isZh ? "需独显 ≥8GB" : "GPU ≥8GB"}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                                p.configured && p.enabled
                                  ? "bg-emerald-100 text-emerald-800 font-medium"
                                  : p.configured
                                    ? "bg-slate-200 text-slate-700"
                                    : "bg-slate-200/70 text-slate-500"
                              }`}
                            >
                              {p.configured && p.enabled
                                ? isZh
                                  ? "已就绪"
                                  : "Ready"
                                : p.configured
                                  ? isZh
                                    ? "已填 Key（未开启）"
                                    : "Configured (Off)"
                                  : isZh
                                    ? "未配置"
                                    : "Not Set"}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {p.signupUrl && (
                              <a
                                href={p.signupUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100"
                              >
                                <KeyRound className="h-3 w-3" />
                                <span>
                                  {p.id === "comfyui"
                                    ? isZh
                                      ? "部署指南"
                                      : "Install Guide"
                                    : isZh
                                      ? "去官网拿 API Key"
                                      : "Get API Key"}
                                </span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                            {p.docsUrl && (
                              <a
                                href={p.docsUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-slate-800"
                              >
                                <span>{isZh ? "文档" : "Docs"}</span>
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveProvider(p, !p.enabled)}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                p.enabled ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {p.enabled ? (isZh ? "已开启" : "On") : isZh ? "已关闭" : "Off"}
                            </button>
                          </div>
                        </div>

                        {hint && <p className="mt-1 text-[10.5px] leading-relaxed text-slate-500">{hint}</p>}

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {p.id !== "comfyui" && (
                            <input
                              type="password"
                              value={keyDrafts[p.id] ?? ""}
                              onChange={(e) => setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              placeholder={
                                p.configured
                                  ? isZh
                                    ? "已保存 Key（留空保持不变，粘贴新 Key 可覆盖）"
                                    : "Key saved (leave blank to keep)"
                                  : p.keyPlaceholder || "API Key"
                              }
                              className="min-w-[200px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                            />
                          )}

                          {endpointVisible && (
                            <input
                              type="text"
                              value={endpointDrafts[p.id] ?? ""}
                              onChange={(e) => setEndpointDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              placeholder={
                                p.defaultEndpoint ||
                                (isZh ? "API Endpoint URL（如 https://...）" : "API Endpoint URL")
                              }
                              className="min-w-[180px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                            />
                          )}

                          <button
                            type="button"
                            disabled={busy || testing}
                            onClick={() => void handleTestProvider(p)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                          >
                            {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                            <span>{isZh ? "测试连接" : "Test"}</span>
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveProvider(p)}
                            className="rounded bg-slate-900 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            {isZh ? "保存并启用" : "Save & Enable"}
                          </button>

                          {hasBuiltInDefault && (
                            <button
                              type="button"
                              onClick={() =>
                                setShowAdvancedEndpoint((prev) => ({ ...prev, [p.id]: !prev[p.id] }))
                              }
                              className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-slate-700"
                              title={isZh ? "自定义代理或网关地址" : "Custom endpoint / proxy"}
                            >
                              <Settings2 className="h-3 w-3" />
                              <span>{endpointVisible ? (isZh ? "收起地址" : "Hide URL") : isZh ? "高级地址" : "Endpoint"}</span>
                            </button>
                          )}
                        </div>

                        {testRes && (
                          <div
                            className={`mt-1.5 flex items-center gap-1.5 rounded px-2 py-1 text-[10.5px] ${
                              testRes.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
                            }`}
                          >
                            {testRes.ok ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            ) : (
                              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                            )}
                            <span>{testRes.message}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {/* Mode C: Optional Lightweight Headless 3D Engine MCP Slots (Sculta / Bob) */}
      <div className="mt-3 border-t border-slate-100 pt-2.5">
        <button
          type="button"
          onClick={() => setShowHeadlessEngines((v) => !v)}
          className="flex w-full items-center justify-between text-[11.5px] font-medium text-slate-700 hover:text-slate-950"
        >
          <span className="inline-flex items-center gap-1.5">
            <Plug className="h-3.5 w-3.5 text-violet-500" />
            <span>
              {isZh
                ? "轻量无头 3D 引擎 MCP 插槽（Sculta 原 Forma / Bob · 0 显卡毫秒级硬表面）"
                : "Headless 3D Engine MCP Slots (Sculta / Bob · 0 Local GPU)"}
            </span>
            {status?.headless3dEngines && status.headless3dEngines.some((e) => e.mcpEnabled) ? (
              <span className="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">
                {isZh
                  ? `已启用 ${status.headless3dEngines.filter((e) => e.mcpEnabled).length}/${status.headless3dEngines.length}`
                  : `${status.headless3dEngines.filter((e) => e.mcpEnabled).length} Active`}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                {isZh ? "可选按需挂载" : "Optional MCP"}
              </span>
            )}
          </span>
          {showHeadlessEngines ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>

        {showHeadlessEngines && status?.headless3dEngines && (
          <div className="mt-2.5 space-y-2">
            <div className="rounded-lg border border-violet-200/80 bg-violet-50/60 px-3 py-2 text-[10.5px] text-violet-900">
              {isZh
                ? "适用场景：硬表面 CAD、3D 打印（STEP/STL/3MF）、机械结构与毫秒级原型（不吃显卡）；挂载后自动注册到 Tedcub MCP 内核，导出的 .glb 可直接送入 Blender 精修。"
                : "Best for hard-surface CAD, 3D printing (STEP/STL/3MF), and rapid prototypes with 0 local GPU. Exported .glb feeds directly into Blender."}
            </div>

            {status.headless3dEngines.map((eng) => {
              const isEngBusy = Boolean(headlessBusy[eng.id]);
              const fb = headlessFeedback[eng.id];
              return (
                <div key={eng.id} className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-800">{eng.label}</span>
                      <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700">
                        {isZh ? "0 显存" : "0 VRAM"}
                      </span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                          eng.detectionMode === "native"
                            ? "bg-sky-100 text-sky-700"
                            : eng.detectionMode === "npx"
                              ? "bg-indigo-100 text-indigo-700"
                              : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {eng.detectionMode === "native"
                          ? isZh
                            ? "已检测到本机程序"
                            : "Native Detected"
                          : eng.detectionMode === "npx"
                            ? isZh
                              ? "支持 npx 免安装"
                              : "npx Zero-Install Ready"
                            : isZh
                              ? "未检测到本机程序"
                              : "Not Installed"}
                      </span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${
                          eng.mcpEnabled
                            ? "bg-violet-600 text-white"
                            : eng.mcpMounted
                              ? "bg-slate-200 text-slate-700"
                              : "bg-slate-200/70 text-slate-500"
                        }`}
                      >
                        {eng.mcpEnabled
                          ? isZh
                            ? "MCP 已启用"
                            : "MCP Enabled"
                          : eng.mcpMounted
                            ? isZh
                              ? "MCP 已停用"
                              : "MCP Disabled"
                            : isZh
                              ? "未挂载"
                              : "Not Mounted"}
                      </span>
                    </div>

                    <a
                      href={eng.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-slate-800"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>

                  <p className="mt-1 text-[10.5px] text-slate-500">{isZh ? eng.taglineZh : eng.taglineEn}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      value={headlessPathDrafts[eng.id] ?? ""}
                      onChange={(e) => setHeadlessPathDrafts((prev) => ({ ...prev, [eng.id]: e.target.value }))}
                      placeholder={
                        eng.id === "sculta"
                          ? isZh
                            ? "可选：自定义 sculta-mcp.exe 路径（留空自动用本机或 npx）"
                            : "Optional custom sculta-mcp path (auto/npx if blank)"
                          : isZh
                            ? "可选：手动指定 bob-mcp.py 路径（默认 ~/.local/bin/bob-mcp.py）"
                            : "Optional custom bob-mcp.py path"
                      }
                      className="min-w-[200px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10px]"
                    />

                    <button
                      type="button"
                      disabled={isEngBusy}
                      onClick={() => void handleDetectHeadlessEngine(eng)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {isEngBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      <span>{isZh ? "一键检测" : "Detect"}</span>
                    </button>

                    {!eng.mcpEnabled ? (
                      <button
                        type="button"
                        disabled={isEngBusy || !eng.detected}
                        onClick={() => void handleMountHeadlessEngine(eng, { enabled: true })}
                        className="rounded bg-violet-600 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                      >
                        {eng.mcpMounted
                          ? isZh
                            ? "重新启用 MCP"
                            : "Enable MCP"
                          : isZh
                            ? "一键挂载 MCP"
                            : "Mount MCP"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isEngBusy}
                        onClick={() => void handleMountHeadlessEngine(eng, { enabled: false })}
                        className="rounded bg-slate-200 px-2.5 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-300 disabled:opacity-50"
                      >
                        {isZh ? "停用" : "Disable"}
                      </button>
                    )}

                    {eng.mcpMounted && (
                      <button
                        type="button"
                        disabled={isEngBusy}
                        onClick={() => void handleMountHeadlessEngine(eng, { uninstall: true })}
                        className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        {isZh ? "卸载" : "Remove"}
                      </button>
                    )}
                  </div>

                  {!eng.detected && (
                    <div className="mt-1.5 rounded bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-600 select-all">
                      {isZh ? "安装参考：" : "Install: "}
                      {eng.installCmdWin}
                    </div>
                  )}

                  {eng.detected && (
                    <div className="mt-1 truncate font-mono text-[9.5px] text-slate-400" title={eng.commandPreview}>
                      MCP: {eng.commandPreview}
                    </div>
                  )}

                  {fb && (
                    <div
                      className={`mt-1.5 flex items-center gap-1.5 rounded px-2 py-1 text-[10.5px] ${
                        fb.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {fb.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <span>{fb.text}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
