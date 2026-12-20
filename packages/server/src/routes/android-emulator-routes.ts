import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AndroidEmulatorPluginManager } from "../android-emulator-plugin.js";

export interface AndroidEmulatorRouteDeps {
  androidEmulatorPlugin: AndroidEmulatorPluginManager;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** On-Demand Android Emulator 扩展：/api/plugins/android-emulator* */
export function registerAndroidEmulatorRoutes(app: Hono, deps: AndroidEmulatorRouteDeps): void {
  const { androidEmulatorPlugin, isLocalDesktopRequest } = deps;

  app.get("/api/plugins/android-emulator/status", async (c) => {
    const status = await androidEmulatorPlugin.getStatus();
    return c.json({ ok: true, status });
  });

  app.patch("/api/plugins/android-emulator", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    if (typeof body.enabled === "boolean") {
      androidEmulatorPlugin.setEnabled(body.enabled);
    }
    const status = await androidEmulatorPlugin.getStatus();
    return c.json({ ok: true, status });
  });

  app.post("/api/plugins/android-emulator/install", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { mirrorId?: string };
    c.header("Content-Type", "text/event-stream; charset=utf-8");
    c.header("Cache-Control", "no-cache, no-transform");
    return streamSSE(c, async (stream) => {
      try {
        const status = await androidEmulatorPlugin.installOnDemand(
          (ev) => {
            void stream.writeSSE({ event: "progress", data: JSON.stringify(ev) });
          },
          body.mirrorId,
        );
        await stream.writeSSE({ event: "status", data: JSON.stringify({ status }) });
      } catch (err) {
        await stream.writeSSE({
          event: "progress",
          data: JSON.stringify({ stage: "error", message: (err as Error)?.message || "安装失败" }),
        });
      }
    });
  });

  app.post("/api/plugins/android-emulator/launch", async (c) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端启动模拟器进程" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      avdName?: string;
      serial?: string;
      mode?: "avd" | "scrcpy";
    };
    const res = androidEmulatorPlugin.launch(body);
    return c.json(res, res.ok ? 200 : 400);
  });

  app.delete("/api/plugins/android-emulator", async (c) => {
    androidEmulatorPlugin.uninstall();
    const status = await androidEmulatorPlugin.getStatus();
    return c.json({ ok: true, status });
  });
}
