import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { GN_TEMPLATES, getGnTemplate, isSafeObjectName, sanitizeGnParams } from "./gn-templates-meta.js";
import {
  evaluateAssetAudit,
  summarizeQa,
  type AssetAuditReport,
  type AssetRole,
  type GamePlatform,
  type QaResult,
} from "./game-asset-qa.js";
import {
  BLENDER_BRIDGE_ADDON_FILENAME,
  BLENDER_CINEMA_LIGHTING_PRESETS,
  BLENDER_LIGHTING_PRESETS,
  BLENDER_MATERIAL_PRESETS,
  BLENDER_PBR_MATERIAL_PRESETS,
  buildBlenderBridgeAddonSource,
  buildPresetScript,
  buildTedcubPreludeSource,
  DEFAULT_BLENDER_LIVE_PORT,
  type BlenderLightingPresetId,
  type BlenderLightingPresetMeta,
  type BlenderMaterialPresetId,
  type BlenderMaterialPresetMeta,
  type BlenderPresetId,
} from "./blender-bridge-addon.js";

const execFileAsync = promisify(execFile);

export type BlenderRenderEngine = "CYCLES" | "EEVEE";
export type BlenderCyclesDevice = "AUTO" | "OPTIX" | "CUDA" | "CPU";
export type External3DProviderId = "tripo" | "hunyuan3d" | "meshy" | "comfyui" | "custom";
export type Headless3DEngineId = "sculta" | "bob";

export interface Headless3DEngineConfig {
  customPath?: string;
}

export interface Headless3DEngineStatus {
  id: Headless3DEngineId;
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
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpEnv?: Record<string, string>;
}
export type ComfyUiWorkflowId = "hunyuan3d_2_1" | "trellis_2" | "partpacker" | "hunyuan3d_paint_2_1";

export interface BlenderParamFieldSchema {
  key: string;
  label: string;
  type: "number" | "boolean" | "color" | "select" | "text";
  min?: number;
  max?: number;
  step?: number;
  default?: number | boolean | string;
  options?: Array<{ label: string; value: string }>;
}

export interface BlenderParamsSchemaPayload {
  schema: BlenderParamFieldSchema[];
  values: Record<string, number | boolean | string>;
}

export interface External3DProviderConfig {
  enabled: boolean;
  endpoint?: string;
  apiKey?: string;
}

export interface External3DProviderStatus {
  id: External3DProviderId;
  label: string;
  mode: "cloud" | "local" | "custom";
  requiresLocalGpu: boolean;
  recommended: boolean;
  supportsMultiView: boolean;
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  defaultEndpoint: string;
  docsUrl: string;
  signupUrl: string;
  freeTierHintZh: string;
  freeTierHintEn: string;
  keyPlaceholder: string;
}

export interface BlenderStudioConfig {
  enabled: boolean;
  blenderPath: string | null;
  defaultEngine: BlenderRenderEngine;
  cyclesDevice: BlenderCyclesDevice;
  livePort: number;
  assetsDir: string | null;
  external3dProviders: Partial<Record<External3DProviderId, External3DProviderConfig>>;
  headless3dEngines?: Partial<Record<Headless3DEngineId, Headless3DEngineConfig>>;
}

export interface BlenderJobRecord {
  id: string;
  kind:
    | "script"
    | "preset"
    | "render_views"
    | "turntable"
    | "diagnostics"
    | "audit"
    | "qa_gate"
    | "gn_template"
    | "optimize"
    | "rerun_params"
    | "generate_3d"
    | "paint_3d_texture"
    | "game_export"
    | "render_sequence"
    | "vfx_export"
    | "sim_dataset"
    | "sim_export_robotics"
    | "breakdown_sheet";
  title: string;
  status: "ok" | "error";
  createdAt: string;
  durationMs: number;
  jobDir: string;
  outputs: string[];
  renders: string[];
  blendFile?: string;
  glbFile?: string;
  videoFile?: string;
  paramsSchema?: BlenderParamsSchemaPayload;
  result?: Record<string, unknown>;
  error?: string;
}

export interface BlenderGpuInfo {
  name: string;
  memoryMb?: number;
  supportsOptix: boolean;
  supportsCuda: boolean;
}

export interface BlenderLiveStatus {
  online: boolean;
  host: "127.0.0.1";
  port: number;
  blenderVersion?: string;
  filepath?: string;
  scene?: string;
  objectCount?: number;
  error?: string;
}

export interface BlenderStudioStatus {
  enabled: boolean;
  installed: boolean;
  blenderPath: string | null;
  blenderPathSource: "config" | "env" | "auto" | "missing";
  configuredBlenderPath: string | null;
  detectedPaths: string[];
  version: string | null;
  majorMinor: string | null;
  pythonVersion: string | null;
  defaultEngine: BlenderRenderEngine;
  cyclesDevice: BlenderCyclesDevice;
  livePort: number;
  assetsDir: string;
  addonPath: string;
  gpu: BlenderGpuInfo | null;
  live: BlenderLiveStatus;
  ffmpegAvailable: boolean;
  lightingPresets: BlenderLightingPresetMeta[];
  materialPresets: BlenderMaterialPresetMeta[];
  external3dProviders: External3DProviderStatus[];
  headless3dEngines?: Headless3DEngineStatus[];
  recentJobs: BlenderJobRecord[];
}

export const EXTERNAL_3D_PROVIDER_META: Record<
  External3DProviderId,
  {
    label: string;
    mode: "cloud" | "local" | "custom";
    requiresLocalGpu: boolean;
    recommended: boolean;
    supportsMultiView: boolean;
    defaultEndpoint: string;
    docsUrl: string;
    signupUrl: string;
    freeTierHintZh: string;
    freeTierHintEn: string;
    keyPlaceholder: string;
  }
> = {
  tripo: {
    label: "Tripo 3D",
    mode: "cloud",
    requiresLocalGpu: false,
    recommended: true,
    supportsMultiView: true,
    defaultEndpoint: "https://api.tripo3d.ai/v2/openapi/task",
    docsUrl: "https://platform.tripo3d.ai/docs",
    signupUrl: "https://platform.tripo3d.ai/api-keys",
    freeTierHintZh: "弱显卡首选 · 注册即送免费额度 · 支持三视图/单图转高精度 .glb（云端算力，0 显存占用）",
    freeTierHintEn: "Best for low-spec PCs · Free starter credits · Cloud Image/Multi-view to .glb (0 local VRAM)",
    keyPlaceholder: "tsk_...",
  },
  meshy: {
    label: "Meshy",
    mode: "cloud",
    requiresLocalGpu: false,
    recommended: true,
    supportsMultiView: true,
    defaultEndpoint: "https://api.meshy.ai/openapi/v2/text-to-3d",
    docsUrl: "https://docs.meshy.ai/",
    signupUrl: "https://app.meshy.ai/api",
    freeTierHintZh: "云端免显卡 · 注册送免费额度 · 文生/图生 3D 与自动 PBR 贴图",
    freeTierHintEn: "Cloud (0 local GPU) · Free starter credits · Text/Image to 3D with auto PBR textures",
    keyPlaceholder: "msy_...",
  },
  hunyuan3d: {
    label: "Hunyuan3D（腾讯混元 3D）",
    mode: "cloud",
    requiresLocalGpu: false,
    recommended: false,
    supportsMultiView: true,
    defaultEndpoint: "",
    docsUrl: "https://cloud.tencent.com/product/hunyuan3d",
    signupUrl: "https://console.cloud.tencent.com/hunyuan3d",
    freeTierHintZh: "云端免显卡 · 角色/国风/机甲三视图还原度高（需填入腾讯云 API 网关或兼容转发地址）",
    freeTierHintEn: "Cloud (0 local GPU) · High fidelity for multi-view characters (requires gateway/proxy URL)",
    keyPlaceholder: "Bearer API Key",
  },
  comfyui: {
    label: "ComfyUI 3D (Local)",
    mode: "local",
    requiresLocalGpu: true,
    recommended: false,
    supportsMultiView: true,
    defaultEndpoint: "http://127.0.0.1:8188",
    docsUrl: "https://github.com/Tencent-Hunyuan/Hunyuan3D-2",
    signupUrl: "https://github.com/comfyanonymous/ComfyUI",
    freeTierHintZh: "仅限高配本机 · 需 NVIDIA 独显（最低 8GB，推荐 12–16GB+ 显存），本地免费无限生成",
    freeTierHintEn: "Local GPU required · NVIDIA 8GB min / 12-16GB+ recommended · Free unlimited local runs",
    keyPlaceholder: "本地无需 API Key",
  },
  custom: {
    label: "Custom HTTP",
    mode: "custom",
    requiresLocalGpu: false,
    recommended: false,
    supportsMultiView: true,
    defaultEndpoint: "",
    docsUrl: "",
    signupUrl: "",
    freeTierHintZh: "兼容自建或第三方中转站（POST JSON，Bearer Key 鉴权）",
    freeTierHintEn: "Any custom/proxy HTTP 3D generation endpoint (Bearer token)",
    keyPlaceholder: "API Key / Token",
  },
};

export function validatePolyHavenUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("Poly Haven 请求仅允许 HTTPS 协议");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "api.polyhaven.com" && host !== "dl.polyhaven.org") {
    throw new Error(`不允许的 Poly Haven 域名: ${host}`);
  }
  return parsed;
}

export function validateComfyUiEndpoint(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("ComfyUI Endpoint 仅允许 http/https 协议");
  }
  const host = parsed.hostname.toLowerCase();
  if (host.startsWith("169.254.") || host === "metadata.google.internal") {
    throw new Error("禁止访问云元数据地址");
  }
  return parsed;
}

export function validateAmbientCgUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:") {
    throw new Error("ambientCG 请求仅允许 HTTPS 协议");
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "ambientcg.com" && host !== "www.ambientcg.com" && !host.endsWith(".ambientcg.com")) {
    throw new Error(`不允许的 ambientCG 域名: ${host}`);
  }
  return parsed;
}

function isExecutableFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function scanSubdirBlenders(parentDir: string, exeName: string): string[] {
  const found: string[] = [];
  if (!parentDir || !fs.existsSync(parentDir)) return found;
  try {
    for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!entry.name.toLowerCase().includes("blender")) continue;
      const direct = path.join(parentDir, entry.name, exeName);
      if (isExecutableFile(direct)) found.push(direct);
    }
  } catch {
    // ignore unreadable directories
  }
  return found;
}

function findInPath(names: string[]): string[] {
  const found: string[] = [];
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = path.join(dir, name.endsWith(ext) ? name : `${name}${ext}`);
        if (isExecutableFile(candidate)) found.push(candidate);
      }
    }
  }
  return found;
}

export function detectBlenderInstallations(extraPaths: string[] = []): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (p?: string | null) => {
    if (!p) return;
    const normalized = path.resolve(p);
    const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) return;
    if (isExecutableFile(normalized)) {
      seen.add(key);
      candidates.push(normalized);
    }
  };

  for (const p of extraPaths) add(p);

  if (process.platform === "win32") {
    const drives = ["C:\\", "D:\\", "E:\\"];
    for (const drive of drives) {
      add(path.join(drive, "Blender", "blender.exe"));
      for (const hit of scanSubdirBlenders(path.join(drive, "Blender"), "blender.exe")) {
        add(hit);
      }
      for (const hit of scanSubdirBlenders(
        path.join(drive, "Program Files", "Blender Foundation"),
        "blender.exe",
      )) {
        add(hit);
      }
    }
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    for (const hit of scanSubdirBlenders(
      path.join(localAppData, "Programs", "Blender Foundation"),
      "blender.exe",
    )) {
      add(hit);
    }
    for (const hit of findInPath(["blender"])) add(hit);
  } else if (process.platform === "darwin") {
    add("/Applications/Blender.app/Contents/MacOS/Blender");
    add(path.join(os.homedir(), "Applications", "Blender.app", "Contents", "MacOS", "Blender"));
    for (const hit of findInPath(["blender"])) add(hit);
  } else {
    add("/usr/bin/blender");
    add("/usr/local/bin/blender");
    add("/snap/bin/blender");
    for (const hit of findInPath(["blender"])) add(hit);
  }

  // Sort newer versions first when folder names contain version numbers
  candidates.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return candidates;
}

export function normalizeBlenderExecutableInput(inputPath: string): string {
  const trimmed = inputPath.trim().replace(/^["']|["']$/g, "");
  if (!trimmed) return "";
  try {
    if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
      const exe =
        process.platform === "win32"
          ? "blender.exe"
          : process.platform === "darwin"
            ? path.join("Contents", "MacOS", "Blender")
            : "blender";
      const nested = path.join(trimmed, exe);
      if (isExecutableFile(nested)) return path.resolve(nested);
    }
  } catch {
    // fall through
  }
  return path.resolve(trimmed);
}

function parseBlenderVersion(stdout: string): { version: string | null; majorMinor: string | null } {
  const match = stdout.match(/Blender\s+(\d+\.\d+(?:\.\d+)?(?:\s+LTS)?)/i);
  if (!match) return { version: null, majorMinor: null };
  const version = match[1].trim();
  const mm = version.match(/^(\d+\.\d+)/);
  return { version, majorMinor: mm ? mm[1] : null };
}

function parseResultJsonMarker(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const idx = lines[i].indexOf("TEDCUB_RESULT_JSON:");
    if (idx === -1) continue;
    const raw = lines[i].slice(idx + "TEDCUB_RESULT_JSON:".length).trim();
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue looking upward
    }
  }
  return undefined;
}

function isWithinDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (process.platform === "win32") {
    const b = resolvedBase.toLowerCase();
    const t = resolvedTarget.toLowerCase();
    return t === b || t.startsWith(b.endsWith(path.sep) ? b : `${b}${path.sep}`);
  }
  return (
    resolvedTarget === resolvedBase ||
    resolvedTarget.startsWith(resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`)
  );
}

function collectJobOutputs(jobDir: string): {
  outputs: string[];
  renders: string[];
  blendFile?: string;
  glbFile?: string;
  videoFile?: string;
  paramsSchema?: BlenderParamsSchemaPayload;
} {
  const outputs: string[] = [];
  const renders: string[] = [];
  let blendFile: string | undefined;
  let glbFile: string | undefined;
  let videoFile: string | undefined;
  let paramsSchema: BlenderParamsSchemaPayload | undefined;
  if (!fs.existsSync(jobDir)) return { outputs, renders };
  for (const entry of fs.readdirSync(jobDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(jobDir, entry.name);
    const ext = path.extname(entry.name).toLowerCase();
    if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
      outputs.push(full);
      renders.push(full);
    } else if (ext === ".blend") {
      outputs.push(full);
      blendFile = full;
    } else if (ext === ".glb" || ext === ".gltf") {
      outputs.push(full);
      glbFile = full;
    } else if ([".mp4", ".webm", ".gif"].includes(ext)) {
      outputs.push(full);
      if (!videoFile || ext === ".mp4") videoFile = full;
    } else if ([".obj", ".fbx", ".stl"].includes(ext)) {
      outputs.push(full);
    } else if (entry.name === "params_schema.json") {
      outputs.push(full);
      try {
        const parsed = JSON.parse(fs.readFileSync(full, "utf8")) as Partial<BlenderParamsSchemaPayload>;
        if (Array.isArray(parsed.schema)) {
          paramsSchema = {
            schema: parsed.schema,
            values: parsed.values && typeof parsed.values === "object" ? parsed.values : {},
          };
        }
      } catch {
        // ignore invalid schema json
      }
    }
  }
  outputs.sort();
  renders.sort();
  return { outputs, renders, blendFile, glbFile, videoFile, paramsSchema };
}

function sendTcpJsonCommand(
  port: number,
  command: string,
  params: Record<string, unknown> = {},
  timeoutMs = 15_000,
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; traceback?: string }> {
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const payload = JSON.stringify({ id, command, params, timeout: Math.max(2, Math.floor(timeoutMs / 1000)) }) + "\n";
    let settled = false;
    let buf = "";

    const finish = (res: { ok: boolean; data?: Record<string, unknown>; error?: string; traceback?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    const socket = net.createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(timeoutMs, () => {
      finish({ ok: false, error: `实时桥接响应超时 (${timeoutMs}ms)` });
    });
    socket.on("error", (err) => {
      finish({ ok: false, error: err.message || "无法连接 Blender 实时桥接" });
    });
    socket.on("connect", () => {
      socket.write(payload, "utf8");
    });
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        try {
          const parsed = JSON.parse(line);
          finish({
            ok: Boolean(parsed.ok),
            data: parsed.data && typeof parsed.data === "object" ? parsed.data : undefined,
            error: typeof parsed.error === "string" ? parsed.error : undefined,
            traceback: typeof parsed.traceback === "string" ? parsed.traceback : undefined,
          });
        } catch (err) {
          finish({ ok: false, error: `桥接响应解析失败: ${(err as Error).message}` });
        }
      }
    });
    socket.on("end", () => {
      if (!settled) {
        finish({ ok: false, error: "Blender 实时桥接提前断开连接" });
      }
    });
  });
}

export class BlenderStudioPluginManager {
  public readonly pluginDir: string;
  public readonly configPath: string;
  public readonly jobsDir: string;
  public readonly addonDir: string;
  public readonly addonPath: string;
  private readonly jobsIndexPath: string;
  private readonly defaultAssetsDir: string;
  private versionCache: { path: string; version: string | null; majorMinor: string | null; ts: number } | null = null;
  private gpuCache: { info: BlenderGpuInfo | null; ts: number } | null = null;
  private detectedCache: { paths: string[]; ts: number } | null = null;

  constructor(dataDir: string) {
    this.pluginDir = path.join(dataDir, "plugins", "blender-studio");
    this.configPath = path.join(this.pluginDir, "config.json");
    this.jobsDir = path.join(this.pluginDir, "jobs");
    this.addonDir = path.join(this.pluginDir, "addon");
    this.addonPath = path.join(this.addonDir, BLENDER_BRIDGE_ADDON_FILENAME);
    this.jobsIndexPath = path.join(this.pluginDir, "jobs.json");
    this.defaultAssetsDir = path.join(os.homedir(), "Documents", "Tedcub", "blender-studio");
    this.ensureAddonFile();
  }

  private ensureAddonFile(port?: number): void {
    try {
      fs.mkdirSync(this.addonDir, { recursive: true });
      fs.writeFileSync(this.addonPath, buildBlenderBridgeAddonSource(port ?? DEFAULT_BLENDER_LIVE_PORT), "utf8");
    } catch {
      // ignore if read-only
    }
  }

  getAddonSource(): string {
    const cfg = this.readConfig();
    return buildBlenderBridgeAddonSource(cfg.livePort);
  }

  readConfig(): BlenderStudioConfig {
    const defaults: BlenderStudioConfig = {
      enabled: true,
      blenderPath: null,
      defaultEngine: "CYCLES",
      cyclesDevice: "AUTO",
      livePort: DEFAULT_BLENDER_LIVE_PORT,
      assetsDir: null,
      external3dProviders: {},
    };
    try {
      if (!fs.existsSync(this.configPath)) return defaults;
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<BlenderStudioConfig>;
      const livePort =
        typeof raw.livePort === "number" && Number.isInteger(raw.livePort) && raw.livePort > 1024 && raw.livePort < 65535
          ? raw.livePort
          : DEFAULT_BLENDER_LIVE_PORT;
      const defaultEngine: BlenderRenderEngine = raw.defaultEngine === "EEVEE" ? "EEVEE" : "CYCLES";
      const cyclesDevice: BlenderCyclesDevice =
        raw.cyclesDevice === "OPTIX" || raw.cyclesDevice === "CUDA" || raw.cyclesDevice === "CPU"
          ? raw.cyclesDevice
          : "AUTO";
      return {
        enabled: raw.enabled !== false,
        blenderPath: typeof raw.blenderPath === "string" && raw.blenderPath.trim() ? raw.blenderPath.trim() : null,
        defaultEngine,
        cyclesDevice,
        livePort,
        assetsDir: typeof raw.assetsDir === "string" && raw.assetsDir.trim() ? raw.assetsDir.trim() : null,
        external3dProviders:
          raw.external3dProviders && typeof raw.external3dProviders === "object" ? raw.external3dProviders : {},
        headless3dEngines:
          raw.headless3dEngines && typeof raw.headless3dEngines === "object" ? raw.headless3dEngines : {},
      };
    } catch {
      return defaults;
    }
  }

  updateConfig(patch: Partial<BlenderStudioConfig>): BlenderStudioConfig {
    const current = this.readConfig();
    const next: BlenderStudioConfig = { ...current };

    if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
    if (patch.blenderPath !== undefined) {
      next.blenderPath =
        typeof patch.blenderPath === "string" && patch.blenderPath.trim()
          ? normalizeBlenderExecutableInput(patch.blenderPath)
          : null;
      this.versionCache = null;
      this.detectedCache = null;
    }
    if (patch.defaultEngine === "CYCLES" || patch.defaultEngine === "EEVEE") {
      next.defaultEngine = patch.defaultEngine;
    }
    if (
      patch.cyclesDevice === "AUTO" ||
      patch.cyclesDevice === "OPTIX" ||
      patch.cyclesDevice === "CUDA" ||
      patch.cyclesDevice === "CPU"
    ) {
      next.cyclesDevice = patch.cyclesDevice;
    }
    if (
      typeof patch.livePort === "number" &&
      Number.isInteger(patch.livePort) &&
      patch.livePort > 1024 &&
      patch.livePort < 65535
    ) {
      next.livePort = patch.livePort;
    }
    if (patch.assetsDir !== undefined) {
      next.assetsDir =
        typeof patch.assetsDir === "string" && patch.assetsDir.trim() ? path.resolve(patch.assetsDir.trim()) : null;
    }
    if (patch.external3dProviders && typeof patch.external3dProviders === "object") {
      const merged: Partial<Record<External3DProviderId, External3DProviderConfig>> = {
        ...current.external3dProviders,
      };
      for (const id of ["tripo", "hunyuan3d", "meshy", "comfyui", "custom"] as External3DProviderId[]) {
        const incoming = patch.external3dProviders[id];
        if (!incoming) continue;
        const prev = merged[id] ?? { enabled: false };
        merged[id] = {
          enabled: typeof incoming.enabled === "boolean" ? incoming.enabled : prev.enabled,
          endpoint: typeof incoming.endpoint === "string" ? incoming.endpoint.trim() : prev.endpoint,
          // Keep existing key when apiKey is omitted or empty sentinel; explicit null/"" clears it only if sent.
          apiKey:
            typeof incoming.apiKey === "string"
              ? incoming.apiKey.trim() || undefined
              : incoming.apiKey === undefined
                ? prev.apiKey
                : undefined,
        };
      }
      next.external3dProviders = merged;
    }
    if (patch.headless3dEngines && typeof patch.headless3dEngines === "object") {
      const merged: Partial<Record<Headless3DEngineId, Headless3DEngineConfig>> = {
        ...(current.headless3dEngines || {}),
      };
      for (const id of ["sculta", "bob"] as Headless3DEngineId[]) {
        const incoming = patch.headless3dEngines[id];
        if (!incoming) continue;
        merged[id] = {
          customPath: typeof incoming.customPath === "string" ? incoming.customPath.trim() || undefined : merged[id]?.customPath,
        };
      }
      next.headless3dEngines = merged;
    }

    fs.mkdirSync(this.pluginDir, { recursive: true });
    fs.writeFileSync(this.configPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    this.ensureAddonFile(next.livePort);
    return next;
  }

  resolveBlender(forceRescan = false): {
    blenderPath: string | null;
    source: "config" | "env" | "auto" | "missing";
    detectedPaths: string[];
  } {
    const cfg = this.readConfig();
    if (forceRescan || !this.detectedCache || Date.now() - this.detectedCache.ts > 60_000) {
      const envCandidate = process.env.TEDCUB_BLENDER_PATH || process.env.BLENDER_PATH;
      const detectedPaths = detectBlenderInstallations([
        ...(cfg.blenderPath ? [cfg.blenderPath] : []),
        ...(envCandidate ? [normalizeBlenderExecutableInput(envCandidate)] : []),
      ]);
      this.detectedCache = { paths: detectedPaths, ts: Date.now() };
    }

    if (cfg.blenderPath && isExecutableFile(cfg.blenderPath)) {
      return { blenderPath: cfg.blenderPath, source: "config", detectedPaths: this.detectedCache.paths };
    }
    const envRaw = process.env.TEDCUB_BLENDER_PATH || process.env.BLENDER_PATH;
    if (envRaw) {
      const envNorm = normalizeBlenderExecutableInput(envRaw);
      if (isExecutableFile(envNorm)) {
        return { blenderPath: envNorm, source: "env", detectedPaths: this.detectedCache.paths };
      }
    }
    if (this.detectedCache.paths.length > 0) {
      return {
        blenderPath: this.detectedCache.paths[0],
        source: "auto",
        detectedPaths: this.detectedCache.paths,
      };
    }
    return { blenderPath: null, source: "missing", detectedPaths: [] };
  }

  isAvailable(): boolean {
    const cfg = this.readConfig();
    if (!cfg.enabled) return false;
    return Boolean(this.resolveBlender().blenderPath);
  }

  private async probeVersion(blenderPath: string): Promise<{ version: string | null; majorMinor: string | null }> {
    if (
      this.versionCache &&
      this.versionCache.path === blenderPath &&
      Date.now() - this.versionCache.ts < 300_000
    ) {
      return { version: this.versionCache.version, majorMinor: this.versionCache.majorMinor };
    }
    try {
      const { stdout } = await execFileAsync(blenderPath, ["--version"], { timeout: 15_000 });
      const parsed = parseBlenderVersion(stdout);
      this.versionCache = { path: blenderPath, ...parsed, ts: Date.now() };
      return parsed;
    } catch {
      return { version: null, majorMinor: null };
    }
  }

  private async probeGpu(force = false): Promise<BlenderGpuInfo | null> {
    if (!force && this.gpuCache && Date.now() - this.gpuCache.ts < 300_000) {
      return this.gpuCache.info;
    }
    try {
      const { stdout } = await execFileAsync(
        "nvidia-smi",
        ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
        { timeout: 6_000 },
      );
      const firstLine = stdout.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
      if (!firstLine) {
        this.gpuCache = { info: null, ts: Date.now() };
        return null;
      }
      const [nameRaw, memRaw] = firstLine.split(",").map((s) => s.trim());
      const name = nameRaw || "NVIDIA GPU";
      const memoryMb = Number.parseInt(memRaw || "", 10);
      const info: BlenderGpuInfo = {
        name,
        memoryMb: Number.isFinite(memoryMb) ? memoryMb : undefined,
        supportsOptix: /\brtx\b/i.test(name),
        supportsCuda: true,
      };
      this.gpuCache = { info, ts: Date.now() };
      return info;
    } catch {
      this.gpuCache = { info: null, ts: Date.now() };
      return null;
    }
  }

  readJobs(): BlenderJobRecord[] {
    try {
      if (!fs.existsSync(this.jobsIndexPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.jobsIndexPath, "utf8"));
      return Array.isArray(parsed) ? (parsed as BlenderJobRecord[]) : [];
    } catch {
      return [];
    }
  }

  private recordJob(job: BlenderJobRecord): void {
    const existing = this.readJobs().filter((j) => j.id !== job.id);
    const next = [job, ...existing].slice(0, 50);
    fs.mkdirSync(this.pluginDir, { recursive: true });
    fs.writeFileSync(this.jobsIndexPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  }

  resolveJobFile(jobId: string, fileName: string): string | null {
    if (!/^[a-zA-Z0-9_-]+$/.test(jobId)) return null;
    const safeBase = path.basename(fileName);
    if (!safeBase || safeBase !== fileName) return null;
    const jobDir = path.join(this.jobsDir, jobId);
    const target = path.join(jobDir, safeBase);
    if (!isWithinDir(target, jobDir)) return null;
    try {
      const realDir = fs.realpathSync(jobDir);
      const realTarget = fs.realpathSync(target);
      if (!isWithinDir(realTarget, realDir)) return null;
      return fs.statSync(realTarget).isFile() ? realTarget : null;
    } catch {
      return null;
    }
  }

  getExternal3dStatus(cfg: BlenderStudioConfig): External3DProviderStatus[] {
    return (["tripo", "meshy", "hunyuan3d", "comfyui", "custom"] as External3DProviderId[]).map((id) => {
      const meta = EXTERNAL_3D_PROVIDER_META[id];
      const entry = cfg.external3dProviders[id];
      const endpoint = entry?.endpoint || meta.defaultEndpoint;
      const configured =
        id === "comfyui" ? Boolean(endpoint) : Boolean(entry?.apiKey && (endpoint || id !== "custom"));
      return {
        id,
        label: meta.label,
        mode: meta.mode,
        requiresLocalGpu: meta.requiresLocalGpu,
        recommended: meta.recommended,
        supportsMultiView: meta.supportsMultiView,
        enabled: Boolean(entry?.enabled),
        configured,
        endpoint,
        defaultEndpoint: meta.defaultEndpoint,
        docsUrl: meta.docsUrl,
        signupUrl: meta.signupUrl,
        freeTierHintZh: meta.freeTierHintZh,
        freeTierHintEn: meta.freeTierHintEn,
        keyPlaceholder: meta.keyPlaceholder,
      };
    });
  }

  async testExternal3DProvider(input: {
    provider: External3DProviderId;
    endpoint?: string;
    apiKey?: string;
  }): Promise<{ ok: boolean; statusCode?: number; latencyMs: number; message: string; balance?: number }> {
    const started = Date.now();
    const cfg = this.readConfig();
    const meta = EXTERNAL_3D_PROVIDER_META[input.provider];
    const saved = cfg.external3dProviders[input.provider];
    const endpoint = (input.endpoint?.trim() || saved?.endpoint || meta.defaultEndpoint || "").trim();
    const apiKey = (input.apiKey?.trim() || saved?.apiKey || "").trim();

    if (input.provider === "comfyui") {
      if (!endpoint) {
        return { ok: false, latencyMs: Date.now() - started, message: "请先填写本地 ComfyUI 地址（默认 http://127.0.0.1:8188）" };
      }
      try {
        const base = validateComfyUiEndpoint(endpoint);
        const resp = await fetch(new URL("/system_stats", base).toString(), {
          signal: AbortSignal.timeout(5_000),
        });
        const latencyMs = Date.now() - started;
        if (!resp.ok) {
          return {
            ok: false,
            statusCode: resp.status,
            latencyMs,
            message: `ComfyUI 地址可达但返回 HTTP ${resp.status}，请确认 ComfyUI 服务运行正常。`,
          };
        }
        const stats = (await resp.json().catch(() => ({}))) as Record<string, any>;
        const deviceName = stats?.devices?.[0]?.name ? ` · GPU: ${stats.devices[0].name}` : "";
        const vramGb =
          typeof stats?.devices?.[0]?.vram_total === "number"
            ? ` (${(stats.devices[0].vram_total / 1024 ** 3).toFixed(1)} GB VRAM)`
            : "";
        return {
          ok: true,
          statusCode: resp.status,
          latencyMs,
          message: `本地 ComfyUI 连接成功（${latencyMs}ms${deviceName}${vramGb}）`,
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: `无法连接本地 ComfyUI（${endpoint}）：${(err as Error)?.message || "请先启动 ComfyUI"}`,
        };
      }
    }

    if (!apiKey) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: `请先粘贴 ${meta.label} 的 API Key，再点击测试连接。`,
      };
    }

    if (!endpoint) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: `请先填写 ${meta.label} 的 API Endpoint 地址。`,
      };
    }

    try {
      const parsed = validateComfyUiEndpoint(endpoint);
      if (input.provider === "tripo") {
        const balanceUrl = new URL("/v2/openapi/user/balance", parsed.origin).toString();
        const resp = await fetch(balanceUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        const latencyMs = Date.now() - started;
        const json = (await resp.json().catch(() => ({}))) as Record<string, any>;
        if (resp.ok && (json?.code === 0 || json?.data)) {
          const bal = typeof json?.data?.balance === "number" ? json.data.balance : undefined;
          return {
            ok: true,
            statusCode: resp.status,
            latencyMs,
            balance: bal,
            message:
              bal !== undefined
                ? `Tripo 3D 连接成功（${latencyMs}ms · 当前剩余点数：${bal}）`
                : `Tripo 3D 连接成功（${latencyMs}ms · Key 验证通过）`,
          };
        }
        if (resp.status === 401 || resp.status === 403) {
          return {
            ok: false,
            statusCode: resp.status,
            latencyMs,
            message: "Tripo API Key 无效或未授权（401/403），请前往 Tripo 控制台重新复制 tsk_ 开头的 Key。",
          };
        }
        return {
          ok: false,
          statusCode: resp.status,
          latencyMs,
          message: `Tripo 返回异常状态 ${resp.status}：${String(json?.message || json?.error || "请检查 Key 或网络代理")}`,
        };
      }

      if (input.provider === "meshy") {
        const probeUrl = new URL("/openapi/v2/text-to-3d?page_num=1&page_size=1", parsed.origin).toString();
        const resp = await fetch(probeUrl, {
          method: "GET",
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        const latencyMs = Date.now() - started;
        if (resp.ok) {
          return {
            ok: true,
            statusCode: resp.status,
            latencyMs,
            message: `Meshy 连接成功（${latencyMs}ms · API Key 鉴权通过）`,
          };
        }
        if (resp.status === 401 || resp.status === 403) {
          return {
            ok: false,
            statusCode: resp.status,
            latencyMs,
            message: "Meshy API Key 无效（401/403），请前往 Meshy 控制台重新复制 msy_ 开头的 Key。",
          };
        }
        if (resp.status === 402) {
          return {
            ok: false,
            statusCode: resp.status,
            latencyMs,
            message: "Meshy 账号额度不足（402），Key 有效但需在官网领取或充值额度。",
          };
        }
        return {
          ok: false,
          statusCode: resp.status,
          latencyMs,
          message: `Meshy 返回 HTTP ${resp.status}，请检查网络或代理设置。`,
        };
      }

      // hunyuan3d / custom: lightweight reachability check without consuming credits
      const resp = await fetch(parsed.toString(), {
        method: "OPTIONS",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8_000),
      });
      const latencyMs = Date.now() - started;
      if (resp.status < 500 && resp.status !== 401 && resp.status !== 403) {
        return {
          ok: true,
          statusCode: resp.status,
          latencyMs,
          message: `${meta.label} 网关可达（HTTP ${resp.status} · ${latencyMs}ms）`,
        };
      }
      return {
        ok: false,
        statusCode: resp.status,
        latencyMs,
        message: `${meta.label} 返回 HTTP ${resp.status}，请核对 Endpoint 地址与 API Key。`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: `无法连接 ${meta.label}：${(err as Error)?.message || "网络超时，国内网络可能需要代理"}`,
      };
    }
  }

  private ffmpegCache: { ok: boolean; ts: number } | null = null;

  async probeFfmpeg(force = false): Promise<boolean> {
    if (!force && this.ffmpegCache && Date.now() - this.ffmpegCache.ts < 300_000) {
      return this.ffmpegCache.ok;
    }
    try {
      await execFileAsync("ffmpeg", ["-version"], { timeout: 5_000, windowsHide: true });
      this.ffmpegCache = { ok: true, ts: Date.now() };
      return true;
    } catch {
      this.ffmpegCache = { ok: false, ts: Date.now() };
      return false;
    }
  }

  async pingLiveBridge(portOverride?: number): Promise<BlenderLiveStatus> {
    const cfg = this.readConfig();
    const port = portOverride ?? cfg.livePort;
    const res = await sendTcpJsonCommand(port, "ping", {}, 1500);
    if (!res.ok) {
      return { online: false, host: "127.0.0.1", port, error: res.error };
    }
    return {
      online: true,
      host: "127.0.0.1",
      port,
      blenderVersion: typeof res.data?.blender_version === "string" ? res.data.blender_version : undefined,
      filepath: typeof res.data?.filepath === "string" ? res.data.filepath : undefined,
      scene: typeof res.data?.scene === "string" ? res.data.scene : undefined,
      objectCount: typeof res.data?.object_count === "number" ? res.data.object_count : undefined,
    };
  }

  async sendLiveCommand(
    command: "ping" | "scene_info" | "execute_python" | "viewport_screenshot" | "import_model" | "render_current" | "raycast_screen_point" | "sculpt_stroke" | "sculpt_voxel_remesh",
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; traceback?: string }> {
    const cfg = this.readConfig();
    return sendTcpJsonCommand(cfg.livePort, command, params, timeoutMs);
  }

  private async findExecutableInPath(names: string[]): Promise<string | null> {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    for (const name of names) {
      try {
        const { stdout } = await execFileAsync(cmd, [name], { timeout: 2500, windowsHide: true });
        const first = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find((s) => s && fs.existsSync(s));
        if (first) return first;
      } catch {
        // try next
      }
    }
    return null;
  }

  async detectHeadless3DEngine(
    id: Headless3DEngineId,
    options?: {
      customPathOverride?: string;
      mountedState?: { mounted: boolean; enabled: boolean };
    },
  ): Promise<Headless3DEngineStatus> {
    const cfg = this.readConfig();
    const assetsDir = cfg.assetsDir || this.defaultAssetsDir;
    const savedCustom = cfg.headless3dEngines?.[id]?.customPath || null;
    const customPath = (options?.customPathOverride?.trim() || savedCustom || "").trim() || null;
    const home = os.homedir();
    const mounted = Boolean(options?.mountedState?.mounted);
    const enabled = Boolean(options?.mountedState?.enabled);

    if (id === "sculta") {
      const nativeCandidates = [
        ...(customPath ? [customPath] : []),
        path.join(home, ".local", "bin", process.platform === "win32" ? "sculta-mcp.exe" : "sculta-mcp"),
        path.join(home, ".cargo", "bin", process.platform === "win32" ? "sculta-mcp.exe" : "sculta-mcp"),
      ];
      let detectedPath: string | null = nativeCandidates.find((p) => p && fs.existsSync(p)) || null;
      if (!detectedPath) {
        detectedPath = await this.findExecutableInPath(
          process.platform === "win32" ? ["sculta-mcp.exe", "sculta-mcp"] : ["sculta-mcp"],
        );
      }

      if (detectedPath) {
        const args = ["--root", assetsDir];
        return {
          id: "sculta",
          pluginId: "sculta-3d-mcp",
          label: "Sculta（原 Forma）",
          taglineZh: "纯 Rust ~1.5MB 无头硬表面/CAD 引擎 · 0 显卡毫秒启动 · 直出 STEP/STL/3MF/GLB",
          taglineEn: "Pure-Rust ~1.5MB headless CAD/hard-surface engine · 0 GPU · STEP/STL/3MF/GLB",
          repoUrl: "https://github.com/wrong-nebula/sculta",
          installCmdWin: "irm https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.ps1 | iex",
          installCmdUnix: "curl -fsSL https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.sh | sh",
          detected: true,
          detectionMode: "native",
          detectedPath,
          customPath,
          mcpMounted: mounted,
          mcpEnabled: enabled,
          commandPreview: `"${detectedPath}" --root "${assetsDir}"`,
          mcpCommand: detectedPath,
          mcpArgs: args,
        };
      }

      const npxPath = await this.findExecutableInPath(process.platform === "win32" ? ["npx.cmd", "npx"] : ["npx"]);
      const npxCmd = npxPath ? (process.platform === "win32" ? "npx.cmd" : "npx") : "npx";
      const npxArgs = ["-y", "-p", "sculta-3d", "sculta-mcp", "--root", assetsDir];
      return {
        id: "sculta",
        pluginId: "sculta-3d-mcp",
        label: "Sculta（原 Forma）",
        taglineZh: "纯 Rust ~1.5MB 无头硬表面/CAD 引擎 · 0 显卡毫秒启动 · 支持免安装 npx 或原生二进制",
        taglineEn: "Pure-Rust ~1.5MB headless CAD engine · 0 GPU · Zero-install npx or native binary",
        repoUrl: "https://github.com/wrong-nebula/sculta",
        installCmdWin: "irm https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.ps1 | iex",
        installCmdUnix: "curl -fsSL https://raw.githubusercontent.com/wrong-nebula/sculta/main/scripts/install.sh | sh",
        detected: Boolean(npxPath),
        detectionMode: npxPath ? "npx" : "missing",
        detectedPath: npxPath,
        customPath,
        mcpMounted: mounted,
        mcpEnabled: enabled,
        commandPreview: `${npxCmd} -y -p sculta-3d sculta-mcp --root "${assetsDir}"`,
        mcpCommand: npxPath ? npxCmd : undefined,
        mcpArgs: npxPath ? npxArgs : undefined,
      };
    }

    // Bob (bndrwe/bob)
    const bobCandidates = [
      ...(customPath ? [customPath] : []),
      path.join(home, ".local", "bin", "bob-mcp.py"),
      path.join(home, "bob", "bob-mcp.py"),
    ];
    let bobScript = bobCandidates.find((p) => p && fs.existsSync(p)) || null;
    if (!bobScript) {
      bobScript = await this.findExecutableInPath(process.platform === "win32" ? ["bob-mcp.py", "bob.exe"] : ["bob-mcp.py", "bob"]);
    }
    const pyBin = await this.findExecutableInPath(
      process.platform === "win32" ? ["py.exe", "python.exe", "python3.exe"] : ["python3", "python"],
    );
    const isPyScript = Boolean(bobScript && bobScript.toLowerCase().endsWith(".py"));
    const ready = Boolean(bobScript && (!isPyScript || pyBin));
    const mcpCommand = !ready
      ? undefined
      : isPyScript
        ? process.platform === "win32" && pyBin?.toLowerCase().endsWith("py.exe")
          ? "py"
          : pyBin || "python3"
        : bobScript || undefined;
    const mcpArgs = !ready
      ? undefined
      : isPyScript
        ? mcpCommand === "py"
          ? ["-3", bobScript!]
          : [bobScript!]
        : [];
    const bobOutDir = path.join(assetsDir, "bob");
    return {
      id: "bob",
      pluginId: "bob-3d-mcp",
      label: "Bob 3D（自带路径追踪 + 自纠错）",
      taglineZh: "~1.2MB 单文件无头建模+路径追踪渲染器 · 0 显卡 · 自动几何流形诊断反馈给 AI 自修",
      taglineEn: "~1.2MB single-binary 3D modeling + path-tracer · 0 GPU · Auto geometry diagnostics for AI self-repair",
      repoUrl: "https://github.com/bndrwe/bob",
      installCmdWin: "git clone https://github.com/bndrwe/bob && 将 bob-mcp.py 放入 %USERPROFILE%\\.local\\bin\\",
      installCmdUnix: "git clone https://github.com/bndrwe/bob && cp bob/tools/bob-mcp.py ~/.local/bin/",
      detected: ready,
      detectionMode: ready ? "native" : "missing",
      detectedPath: bobScript,
      customPath,
      mcpMounted: mounted,
      mcpEnabled: enabled,
      commandPreview:
        ready && mcpCommand
          ? `${mcpCommand} ${(mcpArgs || []).join(" ")} (BOB_MCP_DIR="${bobOutDir}")`
          : `py -3 "${path.join(home, ".local", "bin", "bob-mcp.py")}"`,
      mcpCommand,
      mcpArgs,
      mcpEnv: { BOB_MCP_DIR: bobOutDir },
    };
  }

  buildHeadless3DMcpManifest(status: Headless3DEngineStatus): Record<string, unknown> {
    if (!status.detected || !status.mcpCommand) {
      throw new Error(
        status.id === "sculta"
          ? "未检测到 sculta-mcp 或 npx，请先安装 Node.js 或执行 Sculta 安装命令后再挂载。"
          : "未检测到 bob-mcp.py（或 Python 3），请先下载 Bob 并将 bob-mcp.py 路径填入下方输入框后再挂载。",
      );
    }
    return {
      manifestVersion: 1,
      id: status.pluginId,
      name: status.label,
      version: "1.0.0",
      description: status.taglineZh,
      author: "Tedcub 3D Slot",
      homepage: status.repoUrl,
      permissions: ["mcp:stdio"],
      capabilities: {
        mcpServers: [
          {
            id: status.id,
            label: status.label,
            description: status.taglineZh,
            transport: "stdio",
            command: status.mcpCommand,
            args: status.mcpArgs || [],
            ...(status.mcpEnv ? { env: status.mcpEnv } : {}),
          },
        ],
      },
    };
  }

  async getStatus(forceRescan = false): Promise<BlenderStudioStatus> {
    const cfg = this.readConfig();
    const resolved = this.resolveBlender(forceRescan);
    const [ver, gpu, live, ffmpegAvailable] = await Promise.all([
      resolved.blenderPath ? this.probeVersion(resolved.blenderPath) : Promise.resolve({ version: null, majorMinor: null }),
      this.probeGpu(forceRescan),
      this.pingLiveBridge(cfg.livePort),
      this.probeFfmpeg(forceRescan),
    ]);
    return {
      enabled: cfg.enabled,
      installed: Boolean(resolved.blenderPath),
      blenderPath: resolved.blenderPath,
      blenderPathSource: resolved.source,
      configuredBlenderPath: cfg.blenderPath,
      detectedPaths: resolved.detectedPaths,
      version: ver.version,
      majorMinor: ver.majorMinor,
      pythonVersion: ver.majorMinor === "5.2" ? "3.13" : null,
      defaultEngine: cfg.defaultEngine,
      cyclesDevice: cfg.cyclesDevice,
      livePort: cfg.livePort,
      assetsDir: cfg.assetsDir || this.defaultAssetsDir,
      addonPath: this.addonPath,
      gpu,
      live,
      ffmpegAvailable,
      lightingPresets: BLENDER_LIGHTING_PRESETS,
      materialPresets: BLENDER_MATERIAL_PRESETS,
      external3dProviders: this.getExternal3dStatus(cfg),
      recentJobs: this.readJobs().slice(0, 12),
    };
  }

  async executeScript(input: {
    script: string;
    title?: string;
    kind?: BlenderJobRecord["kind"];
    blendPath?: string;
    includePrelude?: boolean;
    engine?: BlenderRenderEngine;
    device?: BlenderCyclesDevice;
    factoryStartup?: boolean;
    timeoutMs?: number;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const cfg = this.readConfig();
    const resolved = this.resolveBlender();
    if (!resolved.blenderPath) {
      throw new Error("未检测到 Blender 可执行文件，请在设置中配置路径或安装便携版");
    }
    const blenderPath = resolved.blenderPath;
    const jobId = `bj_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const jobDir = path.join(this.jobsDir, jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const prelude =
      input.includePrelude === false
        ? ""
        : buildTedcubPreludeSource({
            jobDir,
            defaultEngine: input.engine || cfg.defaultEngine,
            cyclesDevice: input.device || cfg.cyclesDevice,
          });
    const scriptPath = path.join(jobDir, "script.py");
    fs.writeFileSync(scriptPath, `${prelude}\n\n${input.script}\n`, "utf8");

    const args: string[] = ["--background"];
    if (input.factoryStartup !== false && !input.blendPath) {
      args.push("--factory-startup");
    }
    if (input.blendPath) {
      const resolvedBlend = path.resolve(input.blendPath);
      if (!fs.existsSync(resolvedBlend)) {
        throw new Error(`指定的 .blend 文件不存在: ${resolvedBlend}`);
      }
      args.push(resolvedBlend);
    }
    args.push("--python-exit-code", "1", "--python", scriptPath);

    const timeoutMs = Math.max(10_000, Math.min(input.timeoutMs ?? 180_000, 600_000));
    const started = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let exitCode: number | null = null;

    await new Promise<void>((resolve) => {
      const child = spawn(blenderPath, args, {
        cwd: jobDir,
        windowsHide: true,
        env: { ...process.env, TEDCUB_BLENDER_JOB_DIR: jobDir },
      });
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, timeoutMs);
      child.stdout?.on("data", (d) => {
        if (stdout.length < 200_000) stdout += d.toString("utf8");
      });
      child.stderr?.on("data", (d) => {
        if (stderr.length < 200_000) stderr += d.toString("utf8");
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        stderr += `\nSpawn error: ${err.message}`;
        resolve();
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        exitCode = code;
        resolve();
      });
    });

    const durationMs = Date.now() - started;
    fs.writeFileSync(path.join(jobDir, "stdout.log"), stdout, "utf8");
    fs.writeFileSync(path.join(jobDir, "stderr.log"), stderr, "utf8");

    const files = collectJobOutputs(jobDir);
    const resultJson = parseResultJsonMarker(stdout);
    const ok = !timedOut && exitCode === 0;
    const errorMsg = timedOut
      ? `Blender 执行超时（${Math.round(timeoutMs / 1000)}s）`
      : exitCode !== 0
        ? (stderr.trim().split(/\r?\n/).slice(-6).join(" | ") || `Blender 退出码 ${exitCode}`)
        : undefined;

    const job: BlenderJobRecord = {
      id: jobId,
      kind: input.kind || "script",
      title: input.title || "bpy script",
      status: ok ? "ok" : "error",
      createdAt: new Date().toISOString(),
      durationMs,
      jobDir,
      outputs: files.outputs,
      renders: files.renders,
      blendFile: files.blendFile,
      glbFile: files.glbFile,
      videoFile: files.videoFile,
      paramsSchema: files.paramsSchema,
      result: resultJson,
      error: errorMsg,
    };
    this.recordJob(job);
    return { ok, job, stdout, stderr };
  }

  async runPreset(input: {
    preset: BlenderPresetId;
    engine?: BlenderRenderEngine;
    device?: BlenderCyclesDevice;
    samples?: number;
    width?: number;
    height?: number;
    views?: string[];
    modelPath?: string;
    accentColor?: [number, number, number];
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const cfg = this.readConfig();
    const script = buildPresetScript({
      preset: input.preset,
      engine: input.engine || cfg.defaultEngine,
      device: input.device || cfg.cyclesDevice,
      samples: input.samples,
      width: input.width,
      height: input.height,
      views: input.views,
      modelPath: input.modelPath,
      accentColor: input.accentColor,
    });
    return this.executeScript({
      script,
      title: `preset:${input.preset}`,
      kind: input.preset === "turntable_preview" ? "render_views" : "preset",
      engine: input.engine || cfg.defaultEngine,
      device: input.device || cfg.cyclesDevice,
    });
  }

  async renderViews(input: {
    blendPath?: string;
    modelPath?: string;
    views?: string[];
    engine?: BlenderRenderEngine;
    device?: BlenderCyclesDevice;
    samples?: number;
    width?: number;
    height?: number;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const cfg = this.readConfig();
    if (input.modelPath && !input.blendPath) {
      return this.runPreset({
        preset: "turntable_preview",
        modelPath: input.modelPath,
        views: input.views?.length ? input.views : ["hero", "front", "side", "top"],
        engine: input.engine,
        device: input.device,
        samples: input.samples ?? 40,
        width: input.width ?? 960,
        height: input.height ?? 600,
      });
    }
    if (!input.blendPath) {
      throw new Error("请提供 blendPath 或 modelPath");
    }
    const views = input.views?.length ? input.views : ["hero", "front", "side", "top"];
    const script = `
_eng = tc_set_engine(engine=${JSON.stringify(input.engine || cfg.defaultEngine)}, device=${JSON.stringify(input.device || cfg.cyclesDevice)}, samples=${input.samples ?? 40}, width=${input.width ?? 960}, height=${input.height ?? 600})
_views = tc_render_views(views=${JSON.stringify(views)}, width=${input.width ?? 960}, height=${input.height ?? 600})
tc_emit_result({"runtime": _eng, "stats": tc_scene_stats(), "renders": _views})
`;
    return this.executeScript({
      script,
      title: `render_views:${path.basename(input.blendPath)}`,
      kind: "render_views",
      blendPath: input.blendPath,
      engine: input.engine || cfg.defaultEngine,
      device: input.device || cfg.cyclesDevice,
    });
  }

  async installBridgeAddon(): Promise<{ ok: boolean; targetPath?: string; message: string }> {
    const resolved = this.resolveBlender();
    if (!resolved.blenderPath) {
      return { ok: false, message: "未检测到 Blender 安装路径" };
    }
    const ver = await this.probeVersion(resolved.blenderPath);
    const mm = ver.majorMinor || "5.2";
    const blenderDir = path.dirname(resolved.blenderPath);
    const portableAddons = path.join(blenderDir, mm, "scripts", "addons");
    const userAddons =
      process.platform === "win32"
        ? path.join(
            process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
            "Blender Foundation",
            "Blender",
            mm,
            "scripts",
            "addons",
          )
        : process.platform === "darwin"
          ? path.join(os.homedir(), "Library", "Application Support", "Blender", mm, "scripts", "addons")
          : path.join(os.homedir(), ".config", "blender", mm, "scripts", "addons");

    const targetDir = fs.existsSync(path.join(blenderDir, mm, "scripts")) ? portableAddons : userAddons;
    fs.mkdirSync(targetDir, { recursive: true });
    const targetPath = path.join(targetDir, BLENDER_BRIDGE_ADDON_FILENAME);
    fs.writeFileSync(targetPath, this.getAddonSource(), "utf8");
    return {
      ok: true,
      targetPath,
      message: `已安装桥接插件至 ${targetPath}；在 Blender 编辑 → 偏好设置 → 插件中搜索 "Tedcub" 启用即可。`,
    };
  }

  launchLiveBlender(blendPath?: string): { ok: boolean; pid?: number; port: number; message: string } {
    const cfg = this.readConfig();
    const resolved = this.resolveBlender();
    if (!resolved.blenderPath) {
      return { ok: false, port: cfg.livePort, message: "未检测到 Blender 可执行文件" };
    }
    this.ensureAddonFile(cfg.livePort);
    const args: string[] = [];
    if (blendPath) {
      const full = path.resolve(blendPath);
      if (fs.existsSync(full)) args.push(full);
    }
    args.push("--python", this.addonPath);
    const child = spawn(resolved.blenderPath, args, {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        TEDCUB_BLENDER_BRIDGE_PORT: String(cfg.livePort),
        TEDCUB_BLENDER_BRIDGE_AUTOSTART: "1",
      },
    });
    child.unref();
    return {
      ok: true,
      pid: child.pid,
      port: cfg.livePort,
      message: `已启动 Blender 实时视口（127.0.0.1:${cfg.livePort}），窗口就绪后即可通过 AI 实时操控。`,
    };
  }

  async auditScene(input: {
    blendPath?: string;
    modelPath?: string;
    normalizeScale?: boolean;
    targetSize?: number;
    groundSnap?: boolean;
    fixOrigin?: boolean;
    mergeDistance?: number;
    recalcNormals?: boolean;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const loadCode = input.modelPath && !input.blendPath
      ? `
tc_clear_scene()
_model = ${JSON.stringify(input.modelPath)}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
elif _ext == ".stl":
    bpy.ops.wm.stl_import(filepath=_model) if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")
`
      : "";
    if (!input.blendPath && !input.modelPath) {
      throw new Error("请提供 blendPath 或 modelPath");
    }
    const script = `${loadCode}
_report = tc_cleanup_and_audit(
    normalize_scale=${input.normalizeScale ? "True" : "False"},
    target_size=${typeof input.targetSize === "number" ? Number(input.targetSize) : "None"},
    ground_snap=${input.groundSnap !== false ? "True" : "False"},
    fix_origin=${input.fixOrigin ? "True" : "False"},
    merge_distance=${typeof input.mergeDistance === "number" ? Number(input.mergeDistance) : 0},
    recalc_normals=${input.recalcNormals !== false ? "True" : "False"},
)
_exports = tc_export_outputs(save_blend=True, export_glb=True, basename="audited")
tc_emit_result({"audit": _report, "exports": _exports, "stats": tc_scene_stats()})
`;
    return this.executeScript({
      script,
      title: `audit:${path.basename(input.blendPath || input.modelPath || "scene")}`,
      kind: "audit",
      blendPath: input.blendPath,
    });
  }

  /** V4 QA gate: run Blender-side tc_qa_audit_scene, then score with game-asset-qa budgets. */
  async qaGate(input: {
    blendPath?: string;
    modelPath?: string;
    platform?: GamePlatform;
    role?: AssetRole;
    onlySelected?: boolean;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; qa?: { pass: boolean; avgScore: number; blockers: number; assets: QaResult[] } }> {
    if (!input.blendPath && !input.modelPath) throw new Error("请提供 blendPath 或 modelPath");
    const loadCode = input.modelPath && !input.blendPath
      ? `
tc_clear_scene()
_model = ${JSON.stringify(input.modelPath)}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")
`
      : "";
    const script = `${loadCode}
tc_emit_result(tc_qa_audit_scene(only_selected=${input.onlySelected ? "True" : "False"}))
`;
    const res = await this.executeScript({
      script,
      title: `qa_gate:${path.basename(input.blendPath || input.modelPath || "scene")}`,
      kind: "qa_gate",
      blendPath: input.blendPath,
    });
    const assets = (res.job.result as { assets?: AssetAuditReport[] } | undefined)?.assets;
    if (!res.ok || !Array.isArray(assets)) return { ok: res.ok, job: res.job };
    const results = assets.map((a) => evaluateAssetAudit(a, input.platform ?? "pc", input.role ?? "prop"));
    const summary = summarizeQa(results);
    return { ok: res.ok, job: res.job, qa: { ...summary, assets: results } };
  }

  /** V4.3 one-shot GeoNodes template: ensure host/instances, build modifier, probe, guard, export. */
  async applyGnTemplate(input: {
    template: string;
    blendPath?: string;
    hostObject?: string;
    instanceObjects?: string[];
    params?: unknown;
    hostSize?: number;
    exportGlb?: boolean;
  }): Promise<{ ok: boolean; job?: BlenderJobRecord; error?: string }> {
    const meta = getGnTemplate(input.template);
    if (!meta) return { ok: false, error: `unknown template "${input.template}"; available: ${GN_TEMPLATES.map((t) => t.id).join(", ")}` };
    const sp = sanitizeGnParams(meta, input.params);
    if (!sp.ok) return { ok: false, error: sp.error };
    const hostName = input.hostObject ?? "TC_GN_Host";
    const instNames = input.instanceObjects ?? [];
    if (!isSafeObjectName(hostName) || !instNames.every(isSafeObjectName)) {
      return { ok: false, error: "invalid object name (letters, digits, space, _ . - only; max 63 chars)" };
    }
    if (meta.instanceRequired && instNames.length === 0) instNames.push("TC_GN_Source");
    const hostSize = Math.max(1, Math.min(Number(input.hostSize) || 10, 1000));
    const payload = JSON.stringify({
      template: meta.id,
      hostKind: meta.hostKind,
      host: hostName,
      instances: instNames,
      instanceKw: meta.instanceKw,
      params: sp.params,
      hostSize,
      exportGlb: input.exportGlb !== false,
    });
    const script = `
import json as _json
_cfg = _json.loads(${JSON.stringify(payload)})
${input.blendPath ? "" : "tc_clear_scene()"}
_placeholders = []

def _get_or_make(name, kind):
    o = bpy.data.objects.get(name)
    if o is not None:
        return o
    if kind == "curve":
        bpy.ops.curve.primitive_bezier_curve_add()
    elif kind == "surface":
        bpy.ops.mesh.primitive_plane_add(size=_cfg["hostSize"])
    elif kind == "source":
        bpy.ops.mesh.primitive_cube_add(size=0.3, location=(0, 0, 0.15))
    else:
        bpy.ops.mesh.primitive_plane_add(size=0.1)
    o = bpy.context.active_object
    o.name = name
    _placeholders.append(name)
    return o

_host = _get_or_make(_cfg["host"], _cfg["hostKind"] if _cfg["hostKind"] != "anchor" else "anchor")
_insts = [_get_or_make(n, "source") for n in _cfg["instances"]]
_kw = {}
for _k, _v in _cfg["params"].items():
    _kw[_k] = tuple(_v) if isinstance(_v, list) else _v
if _cfg["instanceKw"] and _insts:
    _kw[_cfg["instanceKw"]] = _insts if len(_insts) > 1 else _insts[0]
import inspect as _inspect
_sig = _inspect.signature(TC_GN_TEMPLATES[_cfg["template"]])
_bad = [k for k in _kw if k not in _sig.parameters]
if _bad:
    raise ValueError("unsupported kwargs for template: " + str(_bad))
_report = tc_gn_apply_template(_cfg["template"], _host, **_kw)
bpy.context.view_layer.update()
_probe = tc_probe_scene(names=[_host.name])
_guard = tc_guard_modifier_budget()
_out = {}
if _cfg["exportGlb"]:
    _glb = _tc_os.path.join(TEDCUB_JOB_DIR, "gn_template.glb")
    try:
        bpy.ops.export_scene.gltf(filepath=_glb, export_format="GLB", export_apply=True, use_visible=True)
        _out["glb"] = _glb
    except Exception as _e:
        _out["glb_error"] = str(_e)
_blend = _tc_os.path.join(TEDCUB_JOB_DIR, "gn_template.blend")
bpy.ops.wm.save_as_mainfile(filepath=_blend)
_out["blend"] = _blend
tc_emit_result({"template": _cfg["template"], "report": _report, "probe": _probe, "guard": _guard, "placeholders": _placeholders, "exports": _out})
`;
    const res = await this.executeScript({
      script,
      title: `gn_template:${meta.id}`,
      kind: "gn_template",
      blendPath: input.blendPath,
    });
    return { ok: res.ok, job: res.job, error: res.ok ? undefined : res.job.error };
  }

  async renderTurntable(input: {
    blendPath?: string;
    modelPath?: string;
    frames?: number;
    elevation?: number;
    width?: number;
    height?: number;
    samples?: number;
    engine?: BlenderRenderEngine;
    device?: BlenderCyclesDevice;
    lightingPreset?: BlenderLightingPresetId;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; videoFallback?: "frames"; stdout: string; stderr: string }> {
    const cfg = this.readConfig();
    const frames = Math.max(4, Math.min(Math.round(input.frames ?? 12), 36));
    const width = Math.max(320, Math.min(Math.round(input.width ?? 768), 1920));
    const height = Math.max(240, Math.min(Math.round(input.height ?? 512), 1080));
    const samples = input.samples ?? 24;
    const lightingCode = input.lightingPreset
      ? `tc_apply_lighting_preset(${JSON.stringify(input.lightingPreset)}, target=_center, scale=max(_radius, 1.0))`
      : input.modelPath && !input.blendPath
        ? `tc_add_studio_lighting(target=_center, scale=max(_radius, 1.0))`
        : "";
    const loadCode = input.modelPath && !input.blendPath
      ? `
tc_clear_scene()
_model = ${JSON.stringify(input.modelPath)}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
elif _ext == ".stl":
    bpy.ops.wm.stl_import(filepath=_model) if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")
`
      : "";
    if (!input.blendPath && !input.modelPath) {
      throw new Error("请提供 blendPath 或 modelPath");
    }
    const script = `${loadCode}
_eng = tc_set_engine(engine=${JSON.stringify(input.engine || cfg.defaultEngine)}, device=${JSON.stringify(input.device || cfg.cyclesDevice)}, samples=${samples}, width=${width}, height=${height})
_center, _size, _radius = tc_scene_bounds()
${lightingCode}
_frames = tc_render_turntable(frames=${frames}, elevation=${typeof input.elevation === "number" ? input.elevation : 0.22}, target=_center, width=${width}, height=${height})
tc_emit_result({"runtime": _eng, "frames": _frames, "frameCount": len(_frames), "stats": tc_scene_stats()})
`;
    const res = await this.executeScript({
      script,
      title: `turntable:${path.basename(input.blendPath || input.modelPath || "scene")}`,
      kind: "turntable",
      blendPath: input.blendPath,
      engine: input.engine || cfg.defaultEngine,
      device: input.device || cfg.cyclesDevice,
    });
    if (!res.ok) return res;

    const hasFfmpeg = await this.probeFfmpeg();
    if (!hasFfmpeg) {
      return { ...res, videoFallback: "frames" };
    }
    const mp4Path = path.join(res.job.jobDir, "turntable.mp4");
    const framePattern = path.join(res.job.jobDir, "turn_%03d.png");
    try {
      await execFileAsync(
        "ffmpeg",
        ["-y", "-framerate", "8", "-i", framePattern, "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4Path],
        { timeout: 60_000, windowsHide: true },
      );
      if (fs.existsSync(mp4Path)) {
        res.job.videoFile = mp4Path;
        res.job.outputs.push(mp4Path);
        this.recordJob(res.job);
      }
    } catch {
      return { ...res, videoFallback: "frames" };
    }
    return res;
  }

  async renderDiagnostics(input: {
    blendPath?: string;
    modelPath?: string;
    passes?: Array<"clay" | "wireframe" | "ao" | "normal">;
    view?: string;
    width?: number;
    height?: number;
    samples?: number;
    engine?: BlenderRenderEngine;
    device?: BlenderCyclesDevice;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const cfg = this.readConfig();
    if (!input.blendPath && !input.modelPath) {
      throw new Error("请提供 blendPath 或 modelPath");
    }
    const passes = input.passes?.length ? input.passes : ["clay", "wireframe", "ao", "normal"];
    const loadCode = input.modelPath && !input.blendPath
      ? `
tc_clear_scene()
_model = ${JSON.stringify(input.modelPath)}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
elif _ext == ".stl":
    bpy.ops.wm.stl_import(filepath=_model) if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")
_c, _s, _r = tc_scene_bounds()
tc_add_studio_lighting(target=_c, scale=max(_r, 1.0))
`
      : "";
    const script = `${loadCode}
_eng = tc_set_engine(engine=${JSON.stringify(input.engine || cfg.defaultEngine)}, device=${JSON.stringify(input.device || cfg.cyclesDevice)}, samples=${input.samples ?? 24}, width=${input.width ?? 960}, height=${input.height ?? 540})
_diag = tc_render_diagnostics(passes=${JSON.stringify(passes)}, view=${JSON.stringify(input.view || "hero")}, width=${input.width ?? 960}, height=${input.height ?? 540})
tc_emit_result({"runtime": _eng, "diagnostics": _diag, "stats": tc_scene_stats()})
`;
    return this.executeScript({
      script,
      title: `diagnostics:${path.basename(input.blendPath || input.modelPath || "scene")}`,
      kind: "diagnostics",
      blendPath: input.blendPath,
      engine: input.engine || cfg.defaultEngine,
      device: input.device || cfg.cyclesDevice,
    });
  }

  async optimizeAsset(input: {
    blendPath?: string;
    modelPath?: string;
    targetTris?: number;
    applySmartUv?: boolean;
    exportName?: string;
  }): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    if (!input.blendPath && !input.modelPath) {
      throw new Error("请提供 blendPath 或 modelPath");
    }
    const targetTris = Math.max(500, Math.min(Math.round(input.targetTris ?? 20_000), 2_000_000));
    const loadCode = input.modelPath && !input.blendPath
      ? `
tc_clear_scene()
_model = ${JSON.stringify(input.modelPath)}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
elif _ext == ".stl":
    bpy.ops.wm.stl_import(filepath=_model) if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")
`
      : "";
    const script = `${loadCode}
_opt = tc_optimize_asset(target_tris=${targetTris}, apply_smart_uv=${input.applySmartUv !== false ? "True" : "False"}, export_name=${JSON.stringify(input.exportName || "optimized")})
tc_emit_result({"optimize": _opt, "stats": tc_scene_stats()})
`;
    return this.executeScript({
      script,
      title: `optimize:${path.basename(input.blendPath || input.modelPath || "asset")}`,
      kind: "optimize",
      blendPath: input.blendPath,
    });
  }

  async fetchPolyHavenAsset(input: {
    mode?: "search" | "fetch";
    type?: "hdris" | "textures";
    query?: string;
    assetId?: string;
    resolution?: "1k" | "2k" | "4k";
  }): Promise<{ ok: boolean; items?: unknown[]; localPath?: string; cached?: boolean; error?: string }> {
    const assetType = input.type === "textures" ? "textures" : "hdris";
    const resolution = input.resolution === "4k" ? "4k" : input.resolution === "2k" ? "2k" : "1k";
    if (input.mode === "search" || !input.assetId) {
      const apiUrl = validatePolyHavenUrl(`https://api.polyhaven.com/assets?t=${assetType}`);
      const resp = await fetch(apiUrl.toString(), {
        headers: { "User-Agent": "Tedcub-Blender-Studio/1.2" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        return { ok: false, error: `Poly Haven API 请求失败 (${resp.status})` };
      }
      const catalog = (await resp.json()) as Record<string, { name?: string; tags?: string[]; categories?: string[] }>;
      const q = (input.query || "").trim().toLowerCase();
      const items = Object.entries(catalog)
        .filter(([id, meta]) => {
          if (!q) return true;
          const hay = `${id} ${meta.name || ""} ${(meta.tags || []).join(" ")} ${(meta.categories || []).join(" ")}`.toLowerCase();
          return hay.includes(q);
        })
        .slice(0, 20)
        .map(([id, meta]) => ({
          id,
          name: meta.name || id,
          categories: meta.categories || [],
          tags: (meta.tags || []).slice(0, 6),
        }));
      return { ok: true, items };
    }

    const safeId = input.assetId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeId) return { ok: false, error: "无效的 Poly Haven assetId" };
    const cacheDir = path.join(this.pluginDir, "polyhaven_cache", assetType, safeId);
    fs.mkdirSync(cacheDir, { recursive: true });
    const filesUrl = validatePolyHavenUrl(`https://api.polyhaven.com/files/${encodeURIComponent(safeId)}`);
    const filesResp = await fetch(filesUrl.toString(), {
      headers: { "User-Agent": "Tedcub-Blender-Studio/1.2" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!filesResp.ok) {
      return { ok: false, error: `获取 Poly Haven 资源清单失败 (${filesResp.status})` };
    }
    const manifest = (await filesResp.json()) as Record<string, any>;
    let downloadUrl: string | undefined;
    let fileName: string | undefined;
    if (assetType === "hdris") {
      const entry = manifest?.hdri?.[resolution]?.hdr || manifest?.hdri?.["1k"]?.hdr;
      downloadUrl = entry?.url;
      fileName = `${safeId}_${resolution}.hdr`;
    } else {
      const diff = manifest?.Diffuse?.[resolution]?.png || manifest?.Diffuse?.[resolution]?.jpg;
      downloadUrl = diff?.url;
      fileName = `${safeId}_diffuse_${resolution}${diff?.url?.endsWith(".jpg") ? ".jpg" : ".png"}`;
    }
    if (!downloadUrl || !fileName) {
      return { ok: false, error: `未找到 ${safeId} 的 ${resolution} 下载地址` };
    }
    const validatedDl = validatePolyHavenUrl(downloadUrl);
    const localPath = path.join(cacheDir, fileName);
    if (fs.existsSync(localPath) && fs.statSync(localPath).size > 0) {
      return { ok: true, localPath, cached: true };
    }
    const dlResp = await fetch(validatedDl.toString(), {
      headers: { "User-Agent": "Tedcub-Blender-Studio/1.2" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!dlResp.ok) {
      return { ok: false, error: `下载 Poly Haven 资源失败 (${dlResp.status})` };
    }
    const buf = Buffer.from(await dlResp.arrayBuffer());
    fs.writeFileSync(localPath, buf);
    return { ok: true, localPath, cached: false };
  }

  async rerunJobWithParams(
    jobId: string,
    params: Record<string, number | boolean | string>,
  ): Promise<{ ok: boolean; job: BlenderJobRecord; stdout: string; stderr: string }> {
    const prev = this.readJobs().find((j) => j.id === jobId);
    if (!prev) {
      throw new Error(`找不到任务 ${jobId}`);
    }
    const scriptPath = path.join(prev.jobDir, "script.py");
    if (!fs.existsSync(scriptPath)) {
      throw new Error(`任务 ${jobId} 缺少原始 script.py`);
    }
    const origScript = fs.readFileSync(scriptPath, "utf8");
    const overrideHeader = `import json as _tc_pjson\nTEDCUB_PARAMS = _tc_pjson.loads(${JSON.stringify(JSON.stringify(params))})\n`;
    return this.executeScript({
      script: `${overrideHeader}\n${origScript}`,
      title: `rerun:${prev.title}`,
      kind: "rerun_params",
      includePrelude: false,
    });
  }

  async raycastAnnotation(input: {
    u: number;
    v: number;
  }): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
    const u = Math.max(0, Math.min(1, Number(input.u)));
    const v = Math.max(0, Math.min(1, Number(input.v)));
    return this.sendLiveCommand("raycast_screen_point", { u, v }, 10_000);
  }

  async generateExternal3D(input: {
    provider: External3DProviderId;
    mode: "text" | "image";
    prompt?: string;
    imagePath?: string;
    workflow?: ComfyUiWorkflowId;
  }): Promise<{ ok: boolean; configured: boolean; message: string; endpoint?: string; taskId?: string; glbFile?: string; job?: BlenderJobRecord }> {
    const cfg = this.readConfig();
    const meta = EXTERNAL_3D_PROVIDER_META[input.provider];
    const pCfg = cfg.external3dProviders[input.provider];
    const endpoint = pCfg?.endpoint || meta.defaultEndpoint;

    if (input.provider === "comfyui") {
      if (!pCfg?.enabled || !endpoint) {
        return {
          ok: false,
          configured: false,
          endpoint,
          message:
            "ComfyUI 3D 本地适配器尚未启用。请在「设置 → 插件与扩展 → Blender AI Studio → 外部 3D 插槽 → ComfyUI 3D (Local)」填入地址（默认 http://127.0.0.1:8188）并启用。",
        };
      }
      const base = validateComfyUiEndpoint(endpoint);
      try {
        const statsResp = await fetch(new URL("/system_stats", base).toString(), {
          signal: AbortSignal.timeout(6_000),
        });
        if (!statsResp.ok) {
          return {
            ok: false,
            configured: true,
            endpoint,
            message: `ComfyUI 服务可达但返回异常状态 ${statsResp.status}，请确认本地 ComfyUI 已启动。`,
          };
        }
        const workflowId: ComfyUiWorkflowId =
          input.workflow === "trellis_2" || input.workflow === "partpacker" || input.workflow === "hunyuan3d_paint_2_1"
            ? input.workflow
            : "hunyuan3d_2_1";
        return {
          ok: true,
          configured: true,
          endpoint,
          message: `已连通本地 ComfyUI（${endpoint}），工作流预设：${workflowId}（支持 TRELLIS.2 / Hunyuan3D-2.1 / PartPacker / Hunyuan3D-Paint-2.1）。可将导出的 .glb/.ply 通过 live_import / import_and_render / game_export 直接拉回 Blender 体检、QuadriFlow 重拓扑与精修烘焙。`,
        };
      } catch (err) {
        return {
          ok: false,
          configured: true,
          endpoint,
          message: `无法连接本地 ComfyUI（${endpoint}）：${(err as Error)?.message || "connection failed"}`,
        };
      }
    }

    if (!pCfg?.enabled || !pCfg.apiKey || !endpoint) {
      return {
        ok: false,
        configured: false,
        endpoint,
        message: `${meta.label} 尚未配置启用。请在「设置 → 插件与扩展 → Blender AI Studio → 外部 3D 生成插槽」填入 API Key 与 Endpoint 后重试，或先使用纯 bpy 程序化建模/雕刻模式。`,
      };
    }

    // Real async submission for Tripo v2 / Meshy v2 / Custom HTTP API
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${pCfg.apiKey}`,
      };
      const payload =
        input.provider === "tripo"
          ? input.mode === "image"
            ? { type: "image_to_model", file: { type: "png", url: input.imagePath } }
            : { type: "text_to_model", prompt: input.prompt || "detailed 3d game asset" }
          : input.provider === "meshy"
            ? { mode: "preview", prompt: input.prompt || "detailed 3d game asset", art_style: "realistic" }
            : { mode: input.mode, prompt: input.prompt, imagePath: input.imagePath };

      const submitResp = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20_000),
      });
      const submitJson = (await submitResp.json().catch(() => ({}))) as Record<string, any>;
      if (!submitResp.ok) {
        return {
          ok: false,
          configured: true,
          endpoint,
          message: `${meta.label} 任务提交失败 (${submitResp.status}): ${JSON.stringify(submitJson).slice(0, 300)}`,
        };
      }
      const taskId = String(submitJson?.data?.task_id || submitJson?.result || submitJson?.task_id || submitJson?.id || "");
      return {
        ok: true,
        configured: true,
        endpoint,
        taskId: taskId || undefined,
        message: taskId
          ? `已向 ${meta.label} 提交异步 3D 生成任务（taskId=${taskId}）。完成后下载 .glb 并调用 game_export / audit 回流 Blender。`
          : `已向 ${meta.label} 提交任务，响应：${JSON.stringify(submitJson).slice(0, 240)}`,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        endpoint,
        message: `${meta.label} 异步提交请求异常：${(err as Error)?.message || "request failed"}`,
      };
    }
  }

  async paint3DTexture(input: {
    modelPath: string;
    prompt?: string;
    referenceImagePath?: string;
  }): Promise<{ ok: boolean; message: string; endpoint?: string }> {
    return this.generateExternal3D({
      provider: "comfyui",
      mode: input.referenceImagePath ? "image" : "text",
      prompt: input.prompt || `PBR texture paint for ${path.basename(input.modelPath || "mesh.glb")}`,
      imagePath: input.referenceImagePath,
      workflow: "hunyuan3d_paint_2_1",
    });
  }

  async fetchAmbientCgAsset(input: {
    query?: string;
    limit?: number;
  }): Promise<{ ok: boolean; items?: Array<{ id: string; category: string; downloadUrl?: string }>; error?: string }> {
    const q = encodeURIComponent(String(input.query || "metal").trim());
    const limit = Math.max(1, Math.min(20, Number(input.limit || 8)));
    const url = validateAmbientCgUrl(`https://ambientcg.com/api/v2/full_json?q=${q}&limit=${limit}&include=downloadData`);
    try {
      const resp = await fetch(url.toString(), {
        headers: { "User-Agent": "Tedcub-Blender-Studio/1.7" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) {
        return { ok: false, error: `ambientCG 返回 HTTP ${resp.status}` };
      }
      const data = (await resp.json()) as { foundAssets?: Array<{ assetId: string; category?: string }> };
      const items = (data.foundAssets || []).map((a) => ({
        id: a.assetId,
        category: a.category || "Material",
        downloadUrl: `https://ambientcg.com/get?file=${encodeURIComponent(a.assetId)}_2K-PNG.zip`,
      }));
      return { ok: true, items };
    } catch (err) {
      return { ok: false, error: (err as Error)?.message || "ambientCG 请求失败" };
    }
  }

  async gameExport(input: {
    blendPath?: string;
    modelPath?: string;
    basename?: string;
    targetEngine?: "gltf" | "ue5" | "unity" | "godot";
    texSize?: number;
    explodeDistance?: number;
    generateLods?: boolean;
    generateCollision?: boolean;
    quadRetopoFaces?: number;
  }) {
    const targetEngine = input.targetEngine || "gltf";
    const basename = input.basename || "game_asset";
    const texSize = Math.max(256, Math.min(4096, Number(input.texSize || 1024)));
    const explodeDistance = typeof input.explodeDistance === "number" ? input.explodeDistance : 2.0;
    const quadFaces = Math.max(0, Number(input.quadRetopoFaces || 0));
    const importSnippet = input.modelPath
      ? `tc_clear_scene()\n_ext = _tc_os.path.splitext(${JSON.stringify(input.modelPath)})[1].lower()\nif _ext in (".glb", ".gltf"):\n    bpy.ops.import_scene.gltf(filepath=${JSON.stringify(input.modelPath)})\nelif _ext == ".fbx":\n    bpy.ops.import_scene.fbx(filepath=${JSON.stringify(input.modelPath)})\nelif _ext == ".obj":\n    bpy.ops.wm.obj_import(filepath=${JSON.stringify(input.modelPath)})\n`
      : "";
    const script = `${importSnippet}
tc_compat_set_metric_scene()
_res = tc_bake_and_export_game_asset(
    basename=${JSON.stringify(basename)},
    target_engine=${JSON.stringify(targetEngine)},
    tex_size=${texSize},
    explode_distance=${explodeDistance},
    generate_lods=${input.generateLods !== false ? "True" : "False"},
    generate_collision=${input.generateCollision !== false ? "True" : "False"},
    quad_retopo_faces=${quadFaces},
)
tc_emit_result({"game_export": _res, "stats": tc_scene_stats()})
`;
    return this.executeScript({
      script,
      title: `game_export_${targetEngine}`,
      blendPath: input.blendPath,
      kind: "game_export",
      engine: "CYCLES",
    });
  }

  async renderSequence(input: {
    blendPath?: string;
    frameStart?: number;
    frameEnd?: number;
    fps?: number;
    width?: number;
    height?: number;
    samples?: number;
    animatic?: boolean;
    audioPath?: string;
  }) {
    const fsFrame = Math.max(1, Number(input.frameStart || 1));
    const feFrame = Math.max(fsFrame, Number(input.frameEnd || 24));
    const fps = Math.max(12, Math.min(60, Number(input.fps || 24)));
    const width = Math.max(320, Math.min(3840, Number(input.width || 1280)));
    const height = Math.max(240, Math.min(2160, Number(input.height || 720)));
    const samples = Math.max(8, Math.min(256, Number(input.samples || 24)));
    const script = `
_seq = tc_cine_render_sequence(
    frame_start=${fsFrame},
    frame_end=${feFrame},
    fps=${fps},
    width=${width},
    height=${height},
    samples=${samples},
    animatic=${input.animatic ? "True" : "False"},
    audio_path=${input.audioPath ? JSON.stringify(input.audioPath) : "None"},
)
tc_emit_result({"sequence": _seq})
`;
    return this.executeScript({
      script,
      title: input.animatic ? "animatic_sequence" : "cinema_sequence",
      blendPath: input.blendPath,
      kind: "render_sequence",
      engine: input.animatic ? "EEVEE" : "CYCLES",
    });
  }

  async vfxExport(input: {
    blendPath?: string;
    mode?: "vat" | "flipbook";
    objectName?: string;
    frameStart?: number;
    frameEnd?: number;
    cols?: number;
    rows?: number;
    cellSize?: number;
    basename?: string;
  }) {
    const mode = input.mode === "flipbook" ? "flipbook" : "vat";
    const fsFrame = Math.max(1, Number(input.frameStart || 1));
    const feFrame = Math.max(fsFrame, Number(input.frameEnd || 16));
    const basename = input.basename || `vfx_${mode}`;
    const script =
      mode === "flipbook"
        ? `
_fb = tc_vfx_export_flipbook(frame_start=${fsFrame}, frame_end=${feFrame}, cols=${Number(input.cols || 4)}, rows=${Number(input.rows || 4)}, cell_size=${Number(input.cellSize || 256)}, basename=${JSON.stringify(basename)})
tc_emit_result({"vfx_export": _fb})
`
        : `
_obj = bpy.data.objects.get(${JSON.stringify(input.objectName || "")}) or next((o for o in bpy.data.objects if o.type == "MESH"), None)
if _obj is None:
    raise ValueError("No mesh object found for VAT export")
_vat = tc_vfx_export_vat(_obj, frame_start=${fsFrame}, frame_end=${feFrame}, basename=${JSON.stringify(basename)})
tc_emit_result({"vfx_export": _vat})
`;
    return this.executeScript({
      script,
      title: `vfx_export_${mode}`,
      blendPath: input.blendPath,
      kind: "vfx_export",
    });
  }

  async simGenerateDataset(input: {
    blendPath?: string;
    numSamples?: number;
    width?: number;
    height?: number;
    samples?: number;
    seed?: number;
  }) {
    const script = `
_sdg = tc_sim_generate_dataset(
    num_samples=${Math.max(1, Math.min(200, Number(input.numSamples || 8)))},
    width=${Math.max(128, Math.min(2048, Number(input.width || 512)))},
    height=${Math.max(128, Math.min(2048, Number(input.height || 512)))},
    samples=${Math.max(4, Math.min(128, Number(input.samples || 16)))},
    seed=${Number(input.seed || 42)},
)
tc_emit_result({"sim_dataset": _sdg})
`;
    return this.executeScript({
      script,
      title: "sim_dataset_sdg",
      blendPath: input.blendPath,
      kind: "sim_dataset",
    });
  }

  async simExportRobotics(input: {
    blendPath?: string;
    robotName?: string;
    densityKgM3?: number;
    formats?: Array<"urdf" | "mjcf" | "usd">;
  }) {
    const fmts = input.formats?.length ? input.formats : ["urdf", "mjcf", "usd"];
    const script = `
_rob = tc_sim_export_robotics(
    robot_name=${JSON.stringify(input.robotName || "tedcub_robot")},
    density_kg_m3=${Number(input.densityKgM3 || 1200.0)},
    formats=${JSON.stringify(fmts)},
)
tc_emit_result({"sim_robotics": _rob})
`;
    return this.executeScript({
      script,
      title: "sim_export_robotics",
      blendPath: input.blendPath,
      kind: "sim_export_robotics",
    });
  }

  async renderBreakdownSheet(input: {
    blendPath?: string;
    heroPath?: string;
    width?: number;
    height?: number;
    samples?: number;
  }) {
    const script = `
_sheet = tc_render_breakdown_sheet(
    hero_path=${input.heroPath ? JSON.stringify(input.heroPath) : "None"},
    width=${Math.max(512, Math.min(4096, Number(input.width || 1280)))},
    height=${Math.max(320, Math.min(2160, Number(input.height || 720)))},
    samples=${Math.max(8, Math.min(128, Number(input.samples || 24)))},
)
tc_emit_result({"breakdown_sheet": _sheet})
`;
    return this.executeScript({
      script,
      title: "artstation_breakdown_sheet",
      blendPath: input.blendPath,
      kind: "breakdown_sheet",
    });
  }

  /** Unified handler for Tedcub host tool `tedcub_blender` (both in-process model API and MCP bridge). */
  async executeTool(args: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
    const action = String(args.action || "status").trim();
    try {
      if (action === "status") {
        const status = await this.getStatus();
        return {
          ok: true,
          text: JSON.stringify(
            {
              installed: status.installed,
              blenderPath: status.blenderPath,
              version: status.version,
              gpu: status.gpu,
              defaultEngine: status.defaultEngine,
              cyclesDevice: status.cyclesDevice,
              ffmpegAvailable: status.ffmpegAvailable,
              live: status.live,
              lightingPresets: status.lightingPresets.map((p) => p.id),
              materialPresets: status.materialPresets.map((p) => p.id),
              external3dProviders: status.external3dProviders.map((p) => ({
                id: p.id,
                enabled: p.enabled,
                configured: p.configured,
              })),
            },
            null,
            2,
          ),
        };
      }
      if (action === "list_presets") {
        return {
          ok: true,
          text: JSON.stringify(
            {
              lightingPresets: BLENDER_LIGHTING_PRESETS,
              materialPresets: BLENDER_MATERIAL_PRESETS,
              cinemaLightingPresets: BLENDER_CINEMA_LIGHTING_PRESETS,
              pbrMaterialPresets: BLENDER_PBR_MATERIAL_PRESETS,
            },
            null,
            2,
          ),
        };
      }
      if (action === "list_jobs") {
        return { ok: true, text: JSON.stringify(this.readJobs().slice(0, 15), null, 2) };
      }
      if (action === "audit") {
        const res = await this.auditScene({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          normalizeScale: Boolean(args.normalizeScale),
          targetSize: typeof args.targetSize === "number" ? args.targetSize : undefined,
          groundSnap: args.groundSnap !== false,
          fixOrigin: Boolean(args.fixOrigin),
          mergeDistance: typeof args.mergeDistance === "number" ? args.mergeDistance : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            { ok: res.ok, jobId: res.job.id, result: res.job.result, blendFile: res.job.blendFile, glbFile: res.job.glbFile, error: res.job.error },
            null,
            2,
          ),
        };
      }
      if (action === "qa_gate") {
        const platforms = ["mobile", "web", "pc", "console"];
        const roles = ["prop", "hero_character", "environment_piece", "weapon", "vehicle"];
        const res = await this.qaGate({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          platform: platforms.includes(String(args.platform)) ? (args.platform as GamePlatform) : undefined,
          role: roles.includes(String(args.role)) ? (args.role as AssetRole) : undefined,
          onlySelected: Boolean(args.onlySelected),
        });
        return {
          ok: res.ok,
          text: JSON.stringify({ ok: res.ok, jobId: res.job.id, qa: res.qa, error: res.job.error }, null, 2),
        };
      }
      if (action === "gn_template") {
        if (args.template === "list" || args.template === undefined) {
          return { ok: true, text: JSON.stringify({ templates: GN_TEMPLATES }, null, 2) };
        }
        const res = await this.applyGnTemplate({
          template: String(args.template),
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          hostObject: typeof args.hostObject === "string" ? args.hostObject : undefined,
          instanceObjects: Array.isArray(args.instanceObjects) ? args.instanceObjects.map(String) : undefined,
          params: args.params,
          hostSize: typeof args.hostSize === "number" ? args.hostSize : undefined,
          exportGlb: args.exportGlb === false ? false : undefined,
        });
        if (!res.job) return { ok: false, text: JSON.stringify({ ok: false, error: res.error }, null, 2) };
        return {
          ok: res.ok,
          text: JSON.stringify(
            { ok: res.ok, jobId: res.job.id, result: res.job.result, blendFile: res.job.blendFile, glbFile: res.job.glbFile, error: res.error },
            null,
            2,
          ),
        };
      }
      if (action === "turntable") {
        const res = await this.renderTurntable({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          frames: typeof args.frames === "number" ? args.frames : undefined,
          elevation: typeof args.elevation === "number" ? args.elevation : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
          engine: args.engine === "EEVEE" || args.engine === "CYCLES" ? args.engine : undefined,
          lightingPreset: typeof args.lightingPreset === "string" ? (args.lightingPreset as BlenderLightingPresetId) : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            {
              ok: res.ok,
              jobId: res.job.id,
              videoFile: res.job.videoFile,
              videoFallback: res.videoFallback,
              renders: res.job.renders,
              result: res.job.result,
              error: res.job.error,
            },
            null,
            2,
          ),
        };
      }
      if (action === "diagnostics") {
        const passes = Array.isArray(args.passes)
          ? (args.passes.map(String) as Array<"clay" | "wireframe" | "ao" | "normal">)
          : undefined;
        const res = await this.renderDiagnostics({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          passes,
          view: typeof args.view === "string" ? args.view : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            { ok: res.ok, jobId: res.job.id, renders: res.job.renders, result: res.job.result, error: res.job.error },
            null,
            2,
          ),
        };
      }
      if (action === "optimize_asset") {
        const res = await this.optimizeAsset({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          targetTris: typeof args.targetTris === "number" ? args.targetTris : undefined,
          applySmartUv: args.applySmartUv !== false,
          exportName: typeof args.exportName === "string" ? args.exportName : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            { ok: res.ok, jobId: res.job.id, blendFile: res.job.blendFile, glbFile: res.job.glbFile, result: res.job.result, error: res.job.error },
            null,
            2,
          ),
        };
      }
      if (action === "fetch_polyhaven") {
        const res = await this.fetchPolyHavenAsset({
          mode: args.mode === "fetch" || typeof args.assetId === "string" ? "fetch" : "search",
          type: args.type === "textures" ? "textures" : "hdris",
          query: typeof args.query === "string" ? args.query : undefined,
          assetId: typeof args.assetId === "string" ? args.assetId : undefined,
          resolution: args.resolution === "4k" ? "4k" : args.resolution === "2k" ? "2k" : "1k",
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "annotation_raycast") {
        const res = await this.raycastAnnotation({
          u: typeof args.u === "number" ? args.u : 0.5,
          v: typeof args.v === "number" ? args.v : 0.5,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "run_script") {
        const script = String(args.script || "").trim();
        if (!script) return { ok: false, text: "缺少 script 参数" };
        const res = await this.executeScript({
          script,
          title: typeof args.title === "string" ? args.title : "ai_bpy_script",
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          engine: args.engine === "EEVEE" || args.engine === "CYCLES" ? args.engine : undefined,
          device:
            args.device === "OPTIX" || args.device === "CUDA" || args.device === "CPU" || args.device === "AUTO"
              ? args.device
              : undefined,
          timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            {
              ok: res.ok,
              jobId: res.job.id,
              durationMs: res.job.durationMs,
              renders: res.job.renders,
              blendFile: res.job.blendFile,
              glbFile: res.job.glbFile,
              paramsSchema: res.job.paramsSchema,
              result: res.job.result,
              error: res.job.error,
              stdoutTail: res.stdout.slice(-1500),
            },
            null,
            2,
          ),
        };
      }
      if (action === "preset") {
        const preset = String(args.preset || "product_studio") as BlenderPresetId;
        const res = await this.runPreset({
          preset,
          engine: args.engine === "EEVEE" || args.engine === "CYCLES" ? args.engine : undefined,
          device:
            args.device === "OPTIX" || args.device === "CUDA" || args.device === "CPU" || args.device === "AUTO"
              ? args.device
              : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          views: Array.isArray(args.views) ? args.views.map(String) : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            {
              ok: res.ok,
              jobId: res.job.id,
              durationMs: res.job.durationMs,
              renders: res.job.renders,
              blendFile: res.job.blendFile,
              glbFile: res.job.glbFile,
              result: res.job.result,
              error: res.job.error,
            },
            null,
            2,
          ),
        };
      }
      if (action === "render_views" || action === "import_and_render") {
        const res = await this.renderViews({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          views: Array.isArray(args.views) ? args.views.map(String) : undefined,
          engine: args.engine === "EEVEE" || args.engine === "CYCLES" ? args.engine : undefined,
          device:
            args.device === "OPTIX" || args.device === "CUDA" || args.device === "CPU" || args.device === "AUTO"
              ? args.device
              : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
        });
        return {
          ok: res.ok,
          text: JSON.stringify(
            {
              ok: res.ok,
              jobId: res.job.id,
              durationMs: res.job.durationMs,
              renders: res.job.renders,
              blendFile: res.job.blendFile,
              result: res.job.result,
              error: res.job.error,
            },
            null,
            2,
          ),
        };
      }
      if (action === "live_ping") {
        const live = await this.pingLiveBridge();
        return { ok: live.online, text: JSON.stringify(live, null, 2) };
      }
      if (action === "live_scene_info") {
        const res = await this.sendLiveCommand("scene_info", {});
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "live_exec") {
        const code = String(args.script || args.code || "");
        const res = await this.sendLiveCommand("execute_python", { code });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "live_screenshot") {
        const outDir = path.join(this.jobsDir, "live_captures");
        fs.mkdirSync(outDir, { recursive: true });
        const outputPath =
          typeof args.outputPath === "string" && args.outputPath.trim()
            ? path.resolve(args.outputPath.trim())
            : path.join(outDir, `viewport_${Date.now()}.png`);
        const res = await this.sendLiveCommand("viewport_screenshot", {
          output_path: outputPath,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "live_import") {
        const filepath = String(args.modelPath || args.filepath || "");
        const res = await this.sendLiveCommand("import_model", { filepath });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "generate_3d") {
        const provider = (args.provider || "tripo") as External3DProviderId;
        const mode = args.mode === "image" ? "image" : "text";
        const workflow = (
          args.workflow === "trellis_2" || args.workflow === "partpacker" || args.workflow === "hunyuan3d_paint_2_1"
            ? args.workflow
            : "hunyuan3d_2_1"
        ) as ComfyUiWorkflowId;
        const res = await this.generateExternal3D({
          provider,
          mode,
          prompt: typeof args.prompt === "string" ? args.prompt : undefined,
          imagePath: typeof args.imagePath === "string" ? args.imagePath : undefined,
          workflow,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "paint_3d_texture") {
        const res = await this.paint3DTexture({
          modelPath: String(args.modelPath || ""),
          prompt: typeof args.prompt === "string" ? args.prompt : undefined,
          referenceImagePath: typeof args.imagePath === "string" ? args.imagePath : undefined,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "fetch_ambientcg") {
        const res = await this.fetchAmbientCgAsset({
          query: typeof args.query === "string" ? args.query : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "game_export") {
        const res = await this.gameExport({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          modelPath: typeof args.modelPath === "string" ? args.modelPath : undefined,
          basename: typeof args.exportName === "string" ? args.exportName : undefined,
          targetEngine:
            args.targetEngine === "ue5" || args.targetEngine === "unity" || args.targetEngine === "godot"
              ? args.targetEngine
              : "gltf",
          texSize: typeof args.texSize === "number" ? args.texSize : undefined,
          explodeDistance: typeof args.explodeDistance === "number" ? args.explodeDistance : undefined,
          generateLods: args.generateLods !== false,
          generateCollision: args.generateCollision !== false,
          quadRetopoFaces: typeof args.quadRetopoFaces === "number" ? args.quadRetopoFaces : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, glbFile: res.job.glbFile, error: res.job.error }, null, 2) };
      }
      if (action === "render_sequence") {
        const res = await this.renderSequence({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          frameStart: typeof args.frameStart === "number" ? args.frameStart : undefined,
          frameEnd: typeof args.frameEnd === "number" ? args.frameEnd : undefined,
          fps: typeof args.fps === "number" ? args.fps : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
          animatic: Boolean(args.animatic),
          audioPath: typeof args.audioPath === "string" ? args.audioPath : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, error: res.job.error }, null, 2) };
      }
      if (action === "vfx_export") {
        const res = await this.vfxExport({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          mode: args.mode === "flipbook" ? "flipbook" : "vat",
          objectName: typeof args.objectName === "string" ? args.objectName : undefined,
          frameStart: typeof args.frameStart === "number" ? args.frameStart : undefined,
          frameEnd: typeof args.frameEnd === "number" ? args.frameEnd : undefined,
          basename: typeof args.exportName === "string" ? args.exportName : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, error: res.job.error }, null, 2) };
      }
      if (action === "sim_dataset") {
        const res = await this.simGenerateDataset({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          numSamples: typeof args.numSamples === "number" ? args.numSamples : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, error: res.job.error }, null, 2) };
      }
      if (action === "sim_export_robotics") {
        const res = await this.simExportRobotics({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          robotName: typeof args.robotName === "string" ? args.robotName : undefined,
          densityKgM3: typeof args.densityKgM3 === "number" ? args.densityKgM3 : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, error: res.job.error }, null, 2) };
      }
      if (action === "breakdown_sheet") {
        const res = await this.renderBreakdownSheet({
          blendPath: typeof args.blendPath === "string" ? args.blendPath : undefined,
          heroPath: typeof args.heroPath === "string" ? args.heroPath : undefined,
          width: typeof args.width === "number" ? args.width : undefined,
          height: typeof args.height === "number" ? args.height : undefined,
          samples: typeof args.samples === "number" ? args.samples : undefined,
        });
        return { ok: res.ok, text: JSON.stringify({ ok: res.ok, jobId: res.job.id, result: res.job.result, error: res.job.error }, null, 2) };
      }
      if (action === "live_sculpt_stroke") {
        const res = await this.sendLiveCommand("sculpt_stroke", {
          object_name: typeof args.objectName === "string" ? args.objectName : "",
          brush: typeof args.brush === "string" ? args.brush : "CLAY_STRIPS",
          points: Array.isArray(args.points) ? args.points : [],
          radius: typeof args.radius === "number" ? args.radius : 35,
          strength: typeof args.strength === "number" ? args.strength : 0.45,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      if (action === "live_sculpt_voxel_remesh") {
        const res = await this.sendLiveCommand("sculpt_voxel_remesh", {
          object_name: typeof args.objectName === "string" ? args.objectName : "",
          voxel_size: typeof args.voxelSize === "number" ? args.voxelSize : 0.02,
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      return { ok: false, text: `未知 blender action: ${action}` };
    } catch (err) {
      return { ok: false, text: (err as Error)?.message || "Blender 工具执行失败" };
    }
  }
}
