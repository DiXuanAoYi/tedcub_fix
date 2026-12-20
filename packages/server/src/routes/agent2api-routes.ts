import fs from "node:fs";
import path from "node:path";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { GithubMirrorConfigStore } from "@chat-sop/harness-pi";
import {
  AGENT2API_DEFAULT_URL,
  AGENT2API_REPO,
  AGENT2API_STANDALONE_ID,
  detectAndAdaptAgent2Api,
  downloadAgent2ApiWithMirrors,
  fetchAgent2ApiLatestRelease,
  launchDownloadedInstaller,
} from "../agent2api.js";
import {
  toPublicStandaloneProvider,
  type StandaloneProviderManager,
} from "../standalone-providers.js";
import { safeFetchPublicUrl } from "../ssrf-guard.js";

export interface Agent2ApiRouteDeps {
  standaloneProviders: StandaloneProviderManager;
  githubMirrorStore: GithubMirrorConfigStore;
  downloadDir: string;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** Agent2API 扩展：/api/extensions/agent2api/* */
export function registerAgent2ApiRoutes(app: Hono, deps: Agent2ApiRouteDeps): void {
  const { standaloneProviders, githubMirrorStore, downloadDir, isLocalDesktopRequest } = deps;

  app.get("/api/extensions/agent2api/ping", async (c) => {
    const saved = standaloneProviders.getById(AGENT2API_STANDALONE_ID);
    const rawUrl = (c.req.query("url") || saved?.baseUrl || AGENT2API_DEFAULT_URL)
      .replace(/\/v1\/?$/i, "")
      .replace(/\/+$/, "");
    const t0 = Date.now();
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return c.json({ ok: false, online: false, error: "仅支持 http/https 地址", latencyMs: 0, url: rawUrl }, 400);
      }
      const host = parsed.hostname.toLowerCase();
      const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1800);
      try {
        const { response: res } = await safeFetchPublicUrl(`${rawUrl}/health`, {
          allowLoopback: isLoopback,
          maxRedirects: 0,
          signal: ctrl.signal,
        });
        try {
          await res.body?.cancel();
        } catch {
          // ignore
        }
        return c.json({ ok: res.ok, online: res.ok, status: res.status, latencyMs: Date.now() - t0, url: rawUrl });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const msg = (err as Error)?.message || "";
      if (/禁止访问|安全策略/.test(msg)) {
        return c.json({ ok: false, online: false, error: msg, latencyMs: Date.now() - t0, url: rawUrl }, 403);
      }
      return c.json({ ok: false, online: false, latencyMs: Date.now() - t0, url: rawUrl });
    }
  });

  app.get("/api/extensions/agent2api/status", (c) => {
    const saved = standaloneProviders.getById(AGENT2API_STANDALONE_ID);
    const { activeStandaloneProviderId } = standaloneProviders.list();
    const mirrorCfg = githubMirrorStore.load();
    let downloadedFiles: Array<{ name: string; path: string; size: number; mtimeMs: number }> = [];
    try {
      if (fs.existsSync(downloadDir)) {
        downloadedFiles = fs
          .readdirSync(downloadDir)
          .filter((f) => !f.endsWith(".downloading"))
          .map((name) => {
            const full = path.join(downloadDir, name);
            const st = fs.statSync(full);
            return { name, path: full, size: st.size, mtimeMs: st.mtimeMs };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
      }
    } catch {
      // ignore
    }
    return c.json({
      repo: AGENT2API_REPO,
      defaultGatewayUrl: AGENT2API_DEFAULT_URL,
      preferredMirrorId: mirrorCfg.preferredMirrorId,
      mirrors: [
        ...(mirrorCfg.customPrefix
          ? [{ id: "custom", label: `自定义镜像 (${mirrorCfg.customPrefix})`, prefix: mirrorCfg.customPrefix }]
          : []),
        ...mirrorCfg.mirrors.filter((m) => m.enabled),
      ],
      provider: saved ? toPublicStandaloneProvider(saved, activeStandaloneProviderId) : null,
      latestDownload: downloadedFiles[0] || null,
    });
  });

  app.get("/api/extensions/agent2api/latest", async (c) => {
    try {
      const release = await fetchAgent2ApiLatestRelease();
      return c.json({ ok: true, release });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "获取版本失败" }, 502);
    }
  });

  app.post("/api/extensions/agent2api/download", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { mirrorId?: string };
    c.header("Content-Type", "text/event-stream; charset=utf-8");
    c.header("Cache-Control", "no-cache, no-transform");
    return streamSSE(c, async (stream) => {
      try {
        await downloadAgent2ApiWithMirrors(
          downloadDir,
          (ev) => {
            void stream.writeSSE({ event: "progress", data: JSON.stringify(ev) });
          },
          body.mirrorId,
        );
      } catch (err) {
        await stream.writeSSE({
          event: "progress",
          data: JSON.stringify({ stage: "error", message: (err as Error)?.message || "下载失败" }),
        });
      }
    });
  });

  app.post("/api/extensions/agent2api/install", async (c) => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端启动安装程序" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      filePath?: string;
      mode?: "run" | "reveal";
    };
    if (!body.filePath) return c.json({ ok: false, error: "缺少 filePath 参数" }, 400);
    try {
      launchDownloadedInstaller(body.filePath, downloadDir, body.mode === "reveal" ? "reveal" : "run");
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "启动安装程序失败" }, 400);
    }
  });

  app.post("/api/extensions/agent2api/adapt", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      gatewayUrl?: string;
      gatewayKey?: string;
    };
    const result = await detectAndAdaptAgent2Api({
      gatewayUrl: body.gatewayUrl,
      gatewayKey: typeof body.gatewayKey === "string" ? body.gatewayKey : "",
      standaloneProviders,
    });
    return c.json(
      {
        ...result,
        standalone: standaloneProviders.listPublic(),
      },
      result.ok ? 200 : 400,
    );
  });
}
