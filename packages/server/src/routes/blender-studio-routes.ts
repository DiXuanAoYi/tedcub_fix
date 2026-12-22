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
} from "../blender-studio-plugin.js";

export interface BlenderStudioRouteDeps {
  blenderStudioPlugin: BlenderStudioPluginManager;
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
  ".blend": "application/octet-stream",
};

/** Built-in Blender AI Studio routes: /api/plugins/blender-studio* */
export function registerBlenderStudioRoutes(app: Hono, deps: BlenderStudioRouteDeps): void {
  const { blenderStudioPlugin, isLocalDesktopRequest } = deps;

  const ensureLocal = (c: Context) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端操作 Blender AI Studio" }, 403);
    }
    return null;
  };

  app.get("/api/plugins/blender-studio/status", async (c) => {
    const rescan = c.req.query("rescan") === "1";
    const status = await blenderStudioPlugin.getStatus(rescan);
    return c.json({ ok: true, status });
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
