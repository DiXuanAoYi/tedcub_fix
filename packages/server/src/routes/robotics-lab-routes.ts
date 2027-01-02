import fs from "node:fs";
import type { Context, Hono } from "hono";
import type { LocalPluginManager } from "../local-plugin-manager.js";
import type {
  RoboticsLabPluginManager,
  RoboticsSlotId,
  RoboticsTemplateId,
} from "../robotics-lab-plugin.js";

export interface RoboticsLabRouteDeps {
  roboticsLabPlugin: RoboticsLabPluginManager;
  localPluginManager?: LocalPluginManager;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

const VALID_SLOT_IDS = new Set<RoboticsSlotId>([
  "mujoco-mcp",
  "genesis-mcp",
  "lerobot-mcp",
  "ros2-mcp",
  "remote-sim-node",
]);

const VALID_TEMPLATE_IDS = new Set<RoboticsTemplateId>([
  "so101-pick-place",
  "go2-quadruped-locomotion",
  "diff-drive-lidar-nav",
  "mesh-to-robot-starter",
]);

export function registerRoboticsLabRoutes(app: Hono, deps: RoboticsLabRouteDeps): void {
  const { roboticsLabPlugin, localPluginManager, isLocalDesktopRequest } = deps;

  const ensureLocal = (c: Context) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端操作 Robotics Lab" }, 403);
    }
    return null;
  };

  const getMountedState = (pluginId: string) => {
    if (!localPluginManager) return { mounted: false, enabled: false };
    const found = localPluginManager.get(pluginId);
    return { mounted: Boolean(found), enabled: Boolean(found?.enabled) };
  };

  app.get("/api/robotics/status", async (c) => {
    const slots = await roboticsLabPlugin.getAllSlotsStatus(getMountedState);
    const config = roboticsLabPlugin.readConfig();
    return c.json({ ok: true, slots, config });
  });

  app.post("/api/robotics/config", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      slotId?: RoboticsSlotId;
      customPath?: string;
      endpoint?: string;
      apiKey?: string;
    };
    if (body.slotId && VALID_SLOT_IDS.has(body.slotId)) {
      roboticsLabPlugin.updateConfig({
        slots: {
          [body.slotId]: {
            customPath: typeof body.customPath === "string" ? body.customPath.trim() : undefined,
            endpoint: typeof body.endpoint === "string" ? body.endpoint.trim() : undefined,
            apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : undefined,
          },
        },
      });
    }
    const slots = await roboticsLabPlugin.getAllSlotsStatus(getMountedState);
    return c.json({ ok: true, slots });
  });

  app.post("/api/robotics/slots/:id/mount", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const slotId = c.req.param("id") as RoboticsSlotId;
    if (!VALID_SLOT_IDS.has(slotId)) {
      return c.json({ ok: false, error: `未知的仿真引擎槽位: ${slotId}` }, 400);
    }
    if (!localPluginManager) {
      return c.json({ ok: false, error: "当前服务实例未初始化本地插件管理器" }, 500);
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      customPath?: string;
      endpoint?: string;
      apiKey?: string;
      uninstall?: boolean;
      enabled?: boolean;
    };

    if (body.customPath !== undefined || body.endpoint !== undefined || body.apiKey !== undefined) {
      roboticsLabPlugin.updateConfig({
        slots: {
          [slotId]: {
            customPath: typeof body.customPath === "string" ? body.customPath.trim() : undefined,
            endpoint: typeof body.endpoint === "string" ? body.endpoint.trim() : undefined,
            apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : undefined,
          },
        },
      });
    }

    const detected = await roboticsLabPlugin.detectSlot(slotId, {
      mountedState: getMountedState(`tedcub-${slotId}`),
    });

    if (body.uninstall) {
      localPluginManager.uninstall(detected.pluginId);
      const slots = await roboticsLabPlugin.getAllSlotsStatus(getMountedState);
      return c.json({ ok: true, slots, message: `已卸载 ${detected.label} MCP 槽位` });
    }

    const existing = localPluginManager.get(detected.pluginId);
    if (typeof body.enabled === "boolean" && !body.enabled && existing) {
      localPluginManager.setEnabled(detected.pluginId, false);
      const slots = await roboticsLabPlugin.getAllSlotsStatus(getMountedState);
      return c.json({ ok: true, slots, message: `已停用 ${detected.label} MCP 槽位` });
    }

    try {
      const manifest = roboticsLabPlugin.buildSlotMcpManifest(detected);
      localPluginManager.installFromManifest(manifest, { enableIfSafe: true });
      localPluginManager.setEnabled(detected.pluginId, true);
      const slots = await roboticsLabPlugin.getAllSlotsStatus(getMountedState);
      return c.json({
        ok: true,
        slots,
        message: `已一键挂载并启用 ${detected.label} MCP`,
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/robotics/templates/scaffold", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      templateId?: RoboticsTemplateId;
      targetDir?: string;
    };
    const templateId: RoboticsTemplateId =
      body.templateId && VALID_TEMPLATE_IDS.has(body.templateId)
        ? body.templateId
        : "so101-pick-place";
    try {
      const result = roboticsLabPlugin.scaffoldTemplateToWorkspace(templateId, body.targetDir);
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post("/api/robotics/assemble-mesh", async (c) => {
    const denied = ensureLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      robotName?: string;
      meshUri?: string;
      scale?: number;
      massKg?: number;
      outputPath?: string;
    };
    if (!body.meshUri || !body.meshUri.trim()) {
      return c.json({ ok: false, error: "缺少 meshUri 参数" }, 400);
    }
    try {
      const res = roboticsLabPlugin.assembleMeshToUrdfFile({
        robotName: body.robotName || "tedcub_mesh_robot",
        meshUri: body.meshUri.trim(),
        scale: body.scale,
        massKg: body.massKg,
        outputPath: body.outputPath,
      });
      return c.json({ ok: true, ...res });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  app.post("/api/robotics/audit", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { xmlText?: string; filePath?: string };
    let source = body.xmlText || "";
    if (!source && body.filePath && fs.existsSync(body.filePath)) {
      source = fs.readFileSync(body.filePath, "utf8");
    }
    if (!source.trim()) {
      return c.json({ ok: false, error: "请提供 xmlText 或有效的 filePath" }, 400);
    }
    const report = roboticsLabPlugin.auditRobotXmlSource(source);
    return c.json({ ok: true, report });
  });
}
