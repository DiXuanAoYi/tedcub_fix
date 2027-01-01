import fs from "node:fs";
import path from "node:path";
import type { Context, Hono } from "hono";
import type { BlenderLightingPresetId, BlenderPresetId } from "../blender-bridge-addon.js";
import type {
  BlenderCyclesDevice,
  BlenderRenderEngine,
  BlenderStudioPluginManager,
  ComfyUiWorkflowId,
  External3DProviderConfig,
  External3DProviderId,
  Headless3DEngineId,
} from "../blender-studio-plugin.js";
import type { LocalPluginManager } from "../local-plugin-manager.js";
import { GN_TEMPLATES } from "../gn-templates-meta.js";

export interface BlenderStudioRouteDeps {
  blenderStudioPlugin: BlenderStudioPluginManager;
  localPluginManager?: LocalPluginManager;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".obj": "text/plain; charset=utf-8",
  ".stl": "model/stl",
  ".ply": "application/octet-stream",
  ".off": "text/plain; charset=utf-8",
  ".blend": "application/octet-stream",
  ".mp4": "video/mp4",
  ".exr": "image/x-exr",
  ".urdf": "application/xml; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".usd": "application/octet-stream",
  ".usda": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

/** Built-in Blender AI Studio routes: /api/plugins/blender-studio* */
export function registerBlenderStudioRoutes(app: Hono, deps: BlenderStudioRouteDeps): void {
  const { blenderStudioPlugin, localPluginManager, isLocalDesktopRequest } = deps;

  const getMountedState = (pluginId: "sculta-3d-mcp" | "bob-3d-mcp") => {
    if (!localPluginManager) return { mounted: false, enabled: false };
    const found = localPluginManager.get(pluginId);
    return { mounted: Boolean(found), enabled: Boolean(found?.enabled) };
  };

  const getAllHeadless3dStatus = async () => {
    const [sculta, bob] = await Promise.all([
      blenderStudioPlugin.detectHeadless3DEngine("sculta", {
        mountedState: getMountedState("sculta-3d-mcp"),
      }),
      blenderStudioPlugin.detectHeadless3DEngine("bob", {
        mountedState: getMountedState("bob-3d-mcp"),
      }),
    ]);
    return [sculta, bob];
  };

  const ensureLocal = (c: Context) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端操作 Blender AI Studio" }, 403);
    }
    return null;
  };

  app.get("/api/plugins/blender-studio/status", async (c) => {
    const rescan = c.req.query("rescan") === "1";
    const [status, headless3dEngines] = await Promise.all([
      blenderStudioPlugin.getStatus(rescan),
      getAllHeadless3dStatus(),
    ]);
    return c.json({ ok: true, status: { ...status, headless3dEngines } });
  });

  app.post("/api/plugins/blender-studio/headless-3d/detect", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      engine?: Headless3DEngineId;
      customPath?: string;
    };
    const engine: Headless3DEngineId = body.engine === "bob" ? "bob" : "sculta";
    if (typeof body.customPath === "string") {
      blenderStudioPlugin.updateConfig({
        headless3dEngines: { [engine]: { customPath: body.customPath.trim() } },
      });
    }
    const pluginId = engine === "bob" ? "bob-3d-mcp" : "sculta-3d-mcp";
    const detected = await blenderStudioPlugin.detectHeadless3DEngine(engine, {
      customPathOverride: body.customPath,
      mountedState: getMountedState(pluginId),
    });
    const engines = await getAllHeadless3dStatus();
    return c.json({
      ok: true,
      engine: detected,
      headless3dEngines: engines,
      message: detected.detected
        ? detected.detectionMode === "npx"
          ? `检测到本机 npx，可免安装一键挂载 ${detected.label} MCP。`
          : `已检测到 ${detected.label}（${detected.detectedPath}）。`
        : `未检测到 ${detected.label}，可先按引导安装或手动指定可执行文件/脚本路径。`,
    });
  });

  app.post("/api/plugins/blender-studio/headless-3d/mount", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    if (!localPluginManager) {
      return c.json({ ok: false, error: "当前服务实例未初始化本地插件管理器" }, 500);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      engine?: Headless3DEngineId;
      enabled?: boolean;
      customPath?: string;
      uninstall?: boolean;
    };
    const engine: Headless3DEngineId = body.engine === "bob" ? "bob" : "sculta";
    const pluginId = engine === "bob" ? "bob-3d-mcp" : "sculta-3d-mcp";

    if (typeof body.customPath === "string") {
      blenderStudioPlugin.updateConfig({
        headless3dEngines: { [engine]: { customPath: body.customPath.trim() } },
      });
    }

    if (body.uninstall) {
      localPluginManager.uninstall(pluginId);
      const engines = await getAllHeadless3dStatus();
      return c.json({
        ok: true,
        headless3dEngines: engines,
        message: `已卸载 ${engine === "bob" ? "Bob 3D" : "Sculta"} MCP 槽位`,
      });
    }

    const existing = localPluginManager.get(pluginId);
    if (typeof body.enabled === "boolean" && !body.enabled && existing) {
      localPluginManager.setEnabled(pluginId, false);
      const engines = await getAllHeadless3dStatus();
      return c.json({
        ok: true,
        headless3dEngines: engines,
        message: `已停用 ${existing.manifest.name} MCP 槽位（按需可随时重新开启）`,
      });
    }

    try {
      const detected = await blenderStudioPlugin.detectHeadless3DEngine(engine, {
        customPathOverride: body.customPath,
        mountedState: getMountedState(pluginId),
      });
      const manifest = blenderStudioPlugin.buildHeadless3DMcpManifest(detected);
      localPluginManager.installFromManifest(manifest, { enableIfSafe: true });
      localPluginManager.setEnabled(pluginId, true);
      const engines = await getAllHeadless3dStatus();
      return c.json({
        ok: true,
        headless3dEngines: engines,
        message: `已一键挂载并启用 ${detected.label} MCP（下次对话即可直接调用）`,
      });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "挂载 MCP 失败" }, 400);
    }
  });

  app.patch("/api/plugins/blender-studio", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      enabled?: boolean;
      blenderPath?: string | null;
      defaultEngine?: BlenderRenderEngine;
      cyclesDevice?: BlenderCyclesDevice;
      livePort?: number;
      assetsDir?: string | null;
      external3dProviders?: Partial<Record<External3DProviderId, External3DProviderConfig>>;
    };
    blenderStudioPlugin.updateConfig(body);
    const status = await blenderStudioPlugin.getStatus();
    return c.json({ ok: true, status });
  });

  app.post("/api/plugins/blender-studio/detect", async (c) => {
    const status = await blenderStudioPlugin.getStatus(true);
    return c.json({ ok: true, status });
  });

  app.post("/api/plugins/blender-studio/execute", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      script?: string;
      preset?: BlenderPresetId;
      title?: string;
      blendPath?: string;
      modelPath?: string;
      engine?: BlenderRenderEngine;
      device?: BlenderCyclesDevice;
      samples?: number;
      width?: number;
      height?: number;
      views?: string[];
      accentColor?: [number, number, number];
      timeoutMs?: number;
      includePrelude?: boolean;
    };
    try {
      const result = body.preset
        ? await blenderStudioPlugin.runPreset({
            preset: body.preset,
            engine: body.engine,
            device: body.device,
            samples: body.samples,
            width: body.width,
            height: body.height,
            views: body.views,
            modelPath: body.modelPath,
            accentColor: body.accentColor,
          })
        : (() => {
            if (!body.script || !body.script.trim()) {
              throw new Error("请提供 script 或 preset 参数");
            }
            return blenderStudioPlugin.executeScript({
              script: body.script,
              title: body.title,
              blendPath: body.blendPath,
              engine: body.engine,
              device: body.device,
              timeoutMs: body.timeoutMs,
              includePrelude: body.includePrelude,
            });
          })();
      const resolved = await result;
      return c.json(
        {
          ok: resolved.ok,
          job: resolved.job,
          stdoutTail: resolved.stdout.slice(-2000),
          stderrTail: resolved.stderr.slice(-2000),
        },
        resolved.ok ? 200 : 400,
      );
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Blender 执行失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/render-views", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      blendPath?: string;
      modelPath?: string;
      views?: string[];
      engine?: BlenderRenderEngine;
      device?: BlenderCyclesDevice;
      samples?: number;
      width?: number;
      height?: number;
    };
    try {
      const res = await blenderStudioPlugin.renderViews(body);
      return c.json(
        {
          ok: res.ok,
          job: res.job,
          stderrTail: res.stderr.slice(-1500),
        },
        res.ok ? 200 : 400,
      );
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "多视角渲染失败" }, 400);
    }
  });

  app.get("/api/plugins/blender-studio/live/addon", (c) => {
    const source = blenderStudioPlugin.getAddonSource();
    return new Response(source, {
      status: 200,
      headers: {
        "Content-Type": "text/x-python; charset=utf-8",
        "Content-Disposition": 'attachment; filename="tedcub_blender_bridge.py"',
        "Cache-Control": "no-store",
      },
    });
  });

  app.post("/api/plugins/blender-studio/live/install-addon", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const res = await blenderStudioPlugin.installBridgeAddon();
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/live/launch", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { blendPath?: string };
    const res = blenderStudioPlugin.launchLiveBlender(body.blendPath);
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/live/command", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      command?:
        | "ping"
        | "scene_info"
        | "execute_python"
        | "viewport_screenshot"
        | "import_model"
        | "render_current";
      params?: Record<string, unknown>;
      timeoutMs?: number;
    };
    const allowed = new Set([
      "ping",
      "scene_info",
      "execute_python",
      "viewport_screenshot",
      "import_model",
      "render_current",
      "sculpt_stroke",
      "sculpt_voxel_remesh",
    ]);
    if (!body.command || !allowed.has(body.command)) {
      return c.json({ ok: false, error: "不支持的实时桥接命令" }, 400);
    }
    const res = await blenderStudioPlugin.sendLiveCommand(
      body.command,
      body.params || {},
      typeof body.timeoutMs === "number" ? body.timeoutMs : 30_000,
    );
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/external-3d/test", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: External3DProviderId;
      endpoint?: string;
      apiKey?: string;
    };
    const provider: External3DProviderId =
      body.provider === "hunyuan3d" ||
      body.provider === "meshy" ||
      body.provider === "comfyui" ||
      body.provider === "custom"
        ? body.provider
        : "tripo";
    const res = await blenderStudioPlugin.testExternal3DProvider({
      provider,
      endpoint: body.endpoint,
      apiKey: body.apiKey,
    });
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/generate-3d", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: External3DProviderId;
      mode?: "text" | "image";
      prompt?: string;
      imagePath?: string;
      workflow?: ComfyUiWorkflowId;
    };
    const provider: External3DProviderId =
      body.provider === "hunyuan3d" ||
      body.provider === "meshy" ||
      body.provider === "comfyui" ||
      body.provider === "custom"
        ? body.provider
        : "tripo";
    const res = await blenderStudioPlugin.generateExternal3D({
      provider,
      mode: body.mode === "image" ? "image" : "text",
      prompt: body.prompt,
      imagePath: body.imagePath,
      workflow: body.workflow,
    });
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/audit", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      blendPath?: string;
      modelPath?: string;
      normalizeScale?: boolean;
      targetSize?: number;
      groundSnap?: boolean;
      fixOrigin?: boolean;
      mergeDistance?: number;
      recalcNormals?: boolean;
    };
    try {
      const res = await blenderStudioPlugin.auditScene(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "模型体检失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/qa-gate", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      blendPath?: string;
      modelPath?: string;
      platform?: "mobile" | "web" | "pc" | "console";
      role?: "prop" | "hero_character" | "environment_piece" | "weapon" | "vehicle";
      onlySelected?: boolean;
    };
    try {
      const res = await blenderStudioPlugin.qaGate(body);
      return c.json({ ok: res.ok, job: res.job, qa: res.qa }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "QA 闸门失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/gn-template", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      template?: string;
      blendPath?: string;
      hostObject?: string;
      instanceObjects?: string[];
      params?: unknown;
      hostSize?: number;
      exportGlb?: boolean;
    };
    try {
      if (!body.template || body.template === "list") return c.json({ ok: true, templates: GN_TEMPLATES });
      const res = await blenderStudioPlugin.applyGnTemplate({ ...body, template: body.template });
      return c.json({ ok: res.ok, job: res.job, error: res.error }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "GeoNodes 模板失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/turntable", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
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
    };
    try {
      const res = await blenderStudioPlugin.renderTurntable(body);
      return c.json(
        { ok: res.ok, job: res.job, videoFallback: res.videoFallback, stderrTail: res.stderr.slice(-1500) },
        res.ok ? 200 : 400,
      );
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "转盘渲染失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/diagnostics", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      blendPath?: string;
      modelPath?: string;
      passes?: Array<"clay" | "wireframe" | "ao" | "normal">;
      view?: string;
      width?: number;
      height?: number;
      samples?: number;
      engine?: BlenderRenderEngine;
      device?: BlenderCyclesDevice;
    };
    try {
      const res = await blenderStudioPlugin.renderDiagnostics(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "诊断通道渲染失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/optimize", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      blendPath?: string;
      modelPath?: string;
      targetTris?: number;
      applySmartUv?: boolean;
      exportName?: string;
    };
    try {
      const res = await blenderStudioPlugin.optimizeAsset(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "减面与 UV 优化失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/polyhaven", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      mode?: "search" | "fetch";
      type?: "hdris" | "textures";
      query?: string;
      assetId?: string;
      resolution?: "1k" | "2k" | "4k";
    };
    try {
      const res = await blenderStudioPlugin.fetchPolyHavenAsset(body);
      return c.json(res, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "Poly Haven 拉取失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/ambientcg", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { query?: string; limit?: number };
    const res = await blenderStudioPlugin.fetchAmbientCgAsset(body);
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/game-export", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.gameExport(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "游戏资产导出失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/render-sequence", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.renderSequence(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "序列帧渲染失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/vfx-export", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.vfxExport(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "VFX 导出失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/sim-dataset", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.simGenerateDataset(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "合成数据集生成失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/sim-export-robotics", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.simExportRobotics(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "机器人物理导出失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/breakdown-sheet", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, any>;
    try {
      const res = await blenderStudioPlugin.renderBreakdownSheet(body);
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "作品集拆解图生成失败" }, 400);
    }
  });

  app.post("/api/plugins/blender-studio/annotation-raycast", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { u?: number; v?: number };
    const res = await blenderStudioPlugin.raycastAnnotation({
      u: typeof body.u === "number" ? body.u : 0.5,
      v: typeof body.v === "number" ? body.v : 0.5,
    });
    return c.json(res, res.ok ? 200 : 400);
  });

  app.post("/api/plugins/blender-studio/jobs/:jobId/rerun-params", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const jobId = c.req.param("jobId");
    const body = (await c.req.json().catch(() => ({}))) as {
      params?: Record<string, number | boolean | string>;
    };
    try {
      const res = await blenderStudioPlugin.rerunJobWithParams(jobId, body.params || {});
      return c.json({ ok: res.ok, job: res.job, stderrTail: res.stderr.slice(-1500) }, res.ok ? 200 : 400);
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "按参数重渲失败" }, 400);
    }
  });

  app.get("/api/plugins/blender-studio/jobs", (c) => {
    return c.json({ ok: true, jobs: blenderStudioPlugin.readJobs() });
  });

  app.get("/api/plugins/blender-studio/jobs/:jobId/file", (c) => {
    const jobId = c.req.param("jobId");
    const name = c.req.query("name") || "";
    const resolved = blenderStudioPlugin.resolveJobFile(jobId, name);
    if (!resolved) {
      return c.json({ ok: false, error: "产物文件不存在或路径非法" }, 404);
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
    const buf = fs.readFileSync(resolved);
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
      },
    });
  });
}
