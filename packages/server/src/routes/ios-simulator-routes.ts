import type { Context, Hono } from "hono";
import type { IosSimulatorPluginManager } from "@chat-sop/harness-pi";

export interface IosSimulatorRouteDeps {
  iosSimulatorPlugin: IosSimulatorPluginManager;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/**
 * External On-Demand Plugin: iOS Simulator（/api/plugins/ios-simulator/*）。
 * 逻辑与原 index.ts 内联实现逐字一致，仅把插件实例改为 deps 注入。
 */
export function registerIosSimulatorRoutes(app: Hono, deps: IosSimulatorRouteDeps): void {
  const { iosSimulatorPlugin } = deps;
  const isLocalDesktopRequest = deps.isLocalDesktopRequest ?? (() => true);

  app.get("/api/plugins/ios-simulator/status", async (c) => {
    const probeEnv = c.req.query("probe") === "1";
    const status = await iosSimulatorPlugin.getStatus({ probeEnv });
    return c.json({ ok: true, status });
  });

  app.post("/api/plugins/ios-simulator/install", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端安装 iOS 模拟器插件" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      repoUrl?: string;
      enableAfter?: boolean;
      updateIfExists?: boolean;
    };
    try {
      const status = await iosSimulatorPlugin.install({
        repoUrl: typeof body.repoUrl === "string" ? body.repoUrl : undefined,
        enableAfter: typeof body.enableAfter === "boolean" ? body.enableAfter : true,
        updateIfExists: typeof body.updateIfExists === "boolean" ? body.updateIfExists : true,
      });
      return c.json({ ok: true, status });
    } catch (err) {
      const status = await iosSimulatorPlugin.getStatus();
      return c.json({ ok: false, error: (err as Error).message, status }, 400);
    }
  });

  app.post("/api/plugins/ios-simulator/toggle", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端修改 iOS 模拟器插件开关" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      enabled?: boolean;
      autoShutdownOnTabClose?: boolean;
    };
    try {
      if (typeof body.autoShutdownOnTabClose === "boolean") {
        await iosSimulatorPlugin.setAutoShutdownOnTabClose(body.autoShutdownOnTabClose);
      }
      if (typeof body.enabled === "boolean") {
        await iosSimulatorPlugin.setEnabled(body.enabled);
      }
      const status = await iosSimulatorPlugin.getStatus();
      return c.json({ ok: true, status });
    } catch (err) {
      const status = await iosSimulatorPlugin.getStatus();
      return c.json({ ok: false, error: (err as Error).message, status }, 400);
    }
  });

  app.post("/api/plugins/ios-simulator/uninstall", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端卸载 iOS 模拟器插件" }, 403);
    }
    const status = await iosSimulatorPlugin.uninstall();
    return c.json({ ok: true, status });
  });

  app.post("/api/plugins/ios-simulator/start", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端启动 iOS 模拟器插件" }, 403);
    }
    try {
      const info = await iosSimulatorPlugin.ensureRunning();
      iosSimulatorPlugin.markViewerVisible(true);
      const status = await iosSimulatorPlugin.getStatus();
      return c.json({ ok: true, ...info, status });
    } catch (err) {
      const status = await iosSimulatorPlugin.getStatus();
      return c.json({ ok: false, error: (err as Error).message, status }, 400);
    }
  });

  app.post("/api/plugins/ios-simulator/sleep", async (c) => {
    const res = await iosSimulatorPlugin.sleepViewer();
    return c.json(res);
  });

  app.post("/api/plugins/ios-simulator/tab-closed", async (c) => {
    const res = await iosSimulatorPlugin.handleTabClosed();
    const status = await iosSimulatorPlugin.getStatus();
    return c.json({ ...res, status });
  });

  app.get("/api/plugins/ios-simulator/proxy", (c) => {
    return c.redirect("/api/plugins/ios-simulator/proxy/", 302);
  });

  app.all("/api/plugins/ios-simulator/proxy/*", async (c) => {
    try {
      const prefix = "/api/plugins/ios-simulator/proxy";
      const reqUrl = new URL(c.req.url);
      const subPath = reqUrl.pathname.slice(prefix.length) || "/";
      // Guard: while viewer is hidden, never serve frames or resurrect a reaped sidecar from stray polls.
      if (!iosSimulatorPlugin.isViewerVisible()) {
        if (subPath === "/api/frame" || subPath === "/api/stream") {
          return c.body(null, 204);
        }
        if (!iosSimulatorPlugin.isRunning()) {
          if (subPath === "/api/status" || subPath === "/api/health") {
            return c.json({ ok: true, sleeping: true, booted: false, devices: [] });
          }
          if (subPath !== "/" && !subPath.startsWith("/assets/")) {
            return c.json({ ok: false, sleeping: true, error: "Simulator viewer is hidden" }, 503);
          }
        }
        if (subPath === "/api/status" && !reqUrl.searchParams.has("passive")) {
          reqUrl.searchParams.set("passive", "1");
        }
      }
      const { port: simPort } = await iosSimulatorPlugin.ensureRunning();
      const upstreamUrl = `http://127.0.0.1:${simPort}${subPath}${reqUrl.search}`;
      const method = c.req.method.toUpperCase();
      const hasBody = method !== "GET" && method !== "HEAD";
      const bodyBuf = hasBody ? await c.req.arrayBuffer() : undefined;
      const isStreamPath = subPath === "/api/stream";

      const upstreamRes = await fetch(upstreamUrl, {
        method,
        headers: hasBody
          ? { "Content-Type": c.req.header("Content-Type") || "application/json" }
          : undefined,
        body: hasBody && bodyBuf ? bodyBuf : undefined,
        signal: isStreamPath ? c.req.raw.signal : AbortSignal.timeout(45_000),
      });

      const headers = new Headers();
      const ct = upstreamRes.headers.get("content-type");
      if (ct) headers.set("Content-Type", ct);
      const frameSeq = upstreamRes.headers.get("x-frame-seq");
      if (frameSeq) headers.set("X-Frame-Seq", frameSeq);
      headers.set("Cache-Control", "no-store");

      if (upstreamRes.status === 204) {
        return new Response(null, { status: 204, headers });
      }
      if (isStreamPath || (ct && ct.includes("multipart/x-mixed-replace"))) {
        headers.set("X-Accel-Buffering", "no");
        return new Response(upstreamRes.body, {
          status: upstreamRes.status,
          headers,
        });
      }
      const payloadBuf = await upstreamRes.arrayBuffer();
      return new Response(payloadBuf, {
        status: upstreamRes.status,
        headers,
      });
    } catch (err) {
      iosSimulatorPlugin.invalidateHealthCache();
      return c.json({ ok: false, error: (err as Error).message }, 502);
    }
  });
}
