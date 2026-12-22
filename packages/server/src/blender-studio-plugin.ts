import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  BLENDER_BRIDGE_ADDON_FILENAME,
  BLENDER_LIGHTING_PRESETS,
  BLENDER_MATERIAL_PRESETS,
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
export type ComfyUiWorkflowId = "hunyuan3d_2_1" | "trellis_2";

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
  enabled: boolean;
  configured: boolean;
  endpoint: string;
  docsUrl: string;
}

export interface BlenderStudioConfig {
  enabled: boolean;
  blenderPath: string | null;
  defaultEngine: BlenderRenderEngine;
  cyclesDevice: BlenderCyclesDevice;
  livePort: number;
  assetsDir: string | null;
  external3dProviders: Partial<Record<External3DProviderId, External3DProviderConfig>>;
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
    | "optimize"
    | "rerun_params"
    | "generate_3d";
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
  recentJobs: BlenderJobRecord[];
}

export const EXTERNAL_3D_PROVIDER_META: Record<
  External3DProviderId,
  { label: string; defaultEndpoint: string; docsUrl: string }
> = {
  tripo: {
    label: "Tripo 3D",
    defaultEndpoint: "https://api.tripo3d.ai/v2/openapi/task",
    docsUrl: "https://platform.tripo3d.ai/docs",
  },
  hunyuan3d: {
    label: "Hunyuan3D",
    defaultEndpoint: "",
    docsUrl: "https://cloud.tencent.com/product/hunyuan3d",
  },
  meshy: {
    label: "Meshy",
    defaultEndpoint: "https://api.meshy.ai/openapi/v2/text-to-3d",
    docsUrl: "https://docs.meshy.ai/",
  },
  comfyui: {
    label: "ComfyUI 3D (Local)",
    defaultEndpoint: "http://127.0.0.1:8188",
    docsUrl: "https://github.com/Tencent-Hunyuan/Hunyuan3D-2",
  },
  custom: {
    label: "Custom HTTP",
    defaultEndpoint: "",
    docsUrl: "",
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
    return (["tripo", "hunyuan3d", "meshy", "comfyui", "custom"] as External3DProviderId[]).map((id) => {
      const meta = EXTERNAL_3D_PROVIDER_META[id];
      const entry = cfg.external3dProviders[id];
      const endpoint = entry?.endpoint || meta.defaultEndpoint;
      const configured =
        id === "comfyui" ? Boolean(endpoint) : Boolean(entry?.apiKey && (endpoint || id !== "custom"));
      return {
        id,
        label: meta.label,
        enabled: Boolean(entry?.enabled),
        configured,
        endpoint,
        docsUrl: meta.docsUrl,
      };
    });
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
    command: "ping" | "scene_info" | "execute_python" | "viewport_screenshot" | "import_model" | "render_current" | "raycast_screen_point",
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string; traceback?: string }> {
    const cfg = this.readConfig();
    return sendTcpJsonCommand(cfg.livePort, command, params, timeoutMs);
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
  }): Promise<{ ok: boolean; configured: boolean; message: string; endpoint?: string; job?: BlenderJobRecord }> {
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
        const workflowId: ComfyUiWorkflowId = input.workflow === "trellis_2" ? "trellis_2" : "hunyuan3d_2_1";
        return {
          ok: true,
          configured: true,
          endpoint,
          message: `已连通本地 ComfyUI（${endpoint}），工作流预设：${workflowId}。可将导出的 .glb 通过 live_import / import_and_render 直接拉回 Blender 体检与精修渲染。`,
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
        message: `${meta.label} 尚未配置启用。请在「设置 → 插件与扩展 → Blender AI Studio → 外部 3D 生成插槽」填入 API Key 与 Endpoint 后重试，或先使用纯 bpy 程序化建模模式。`,
      };
    }
    return {
      ok: false,
      configured: true,
      endpoint,
      message: `已检测到 ${meta.label} 凭据与端点（${endpoint}）。外部异步任务轮询适配器已预留，当前可先用 bpy 程序化建模或直接导入已有 .glb/.fbx 进 Blender 精修渲染。`,
    };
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
        const res = await this.generateExternal3D({
          provider,
          mode,
          prompt: typeof args.prompt === "string" ? args.prompt : undefined,
          imagePath: typeof args.imagePath === "string" ? args.imagePath : undefined,
          workflow: args.workflow === "trellis_2" ? "trellis_2" : "hunyuan3d_2_1",
        });
        return { ok: res.ok, text: JSON.stringify(res, null, 2) };
      }
      return { ok: false, text: `未知 blender action: ${action}` };
    } catch (err) {
      return { ok: false, text: (err as Error)?.message || "Blender 工具执行失败" };
    }
  }
}
