import type { Context, Hono } from "hono";
import {
  BrowserExtensionError,
  type BrowserExtensionPlatform,
  type BrowserExtensionsManager,
} from "../browser-extensions.js";

export interface BrowserExtensionsRouteDeps {
  browserExtensionsManager: BrowserExtensionsManager;
  isLocalDesktopRequest: (c: Context) => boolean;
}

function normalizeSearchPlatform(raw: string | undefined): "chrome" | "edge" | "github" | "all" {
  const val = (raw || "").trim().toLowerCase();
  if (val === "chrome" || val === "edge" || val === "github") return val;
  return "all";
}

function normalizeInstallPlatform(raw: unknown): BrowserExtensionPlatform | null {
  if (typeof raw !== "string") return null;
  const val = raw.trim().toLowerCase();
  if (val === "chrome" || val === "edge" || val === "github" || val === "local") {
    return val;
  }
  if (val === "url") return "github";
  return null;
}

/**
 * Multi-platform built-in browser extension download, unpack & registry routes:
 * - GET    /api/browser/extensions/search?platform=chrome|edge|github|all&q=...
 * - GET    /api/browser/extensions/installed
 * - POST   /api/browser/extensions/install
 * - DELETE /api/browser/extensions/:id
 */
export function registerBrowserExtensionsRoutes(
  app: Hono,
  deps: BrowserExtensionsRouteDeps,
): void {
  const { browserExtensionsManager, isLocalDesktopRequest } = deps;

  app.get("/api/browser/extensions/search", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can search browser extensions" },
        403,
      );
    }
    const platform = normalizeSearchPlatform(c.req.query("platform"));
    const q = (c.req.query("q") || "").trim();
    const category = (c.req.query("category") || "").trim();
    const results = await browserExtensionsManager.search(platform, q, category || undefined);
    return c.json({ ok: true, results });
  });

  app.get("/api/browser/extensions/installed", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can list installed browser extensions" },
        403,
      );
    }
    const extensions = browserExtensionsManager.listInstalled();
    return c.json({ ok: true, extensions });
  });

  app.post("/api/browser/extensions/install", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can install browser extensions" },
        403,
      );
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }

    const platform = normalizeInstallPlatform(body.platform ?? body.source);
    if (!platform) {
      return c.json(
        { ok: false, error: "请指定有效的扩展平台（chrome | edge | github | local）" },
        400,
      );
    }

    const candidateStrings = [
      body.queryOrUrl,
      body.url,
      body.storeUrl,
      body.storeId,
    ]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());

    const queryOrUrl =
      platform === "chrome" || platform === "edge"
        ? candidateStrings.find((v) => /^https?:\/\//i.test(v) || /^[a-p]{32}$/i.test(v)) ??
          candidateStrings[0]
        : candidateStrings[0];

    const unpackedDirPath =
      typeof body.unpackedDirPath === "string"
        ? body.unpackedDirPath
        : typeof body.unpackedPath === "string"
          ? body.unpackedPath
          : undefined;

    const fileName = typeof body.fileName === "string" ? body.fileName : undefined;
    const archiveBase64 = typeof body.archiveBase64 === "string" ? body.archiveBase64 : undefined;

    try {
      const extension = await browserExtensionsManager.install({
        platform,
        queryOrUrl,
        unpackedDirPath,
        fileName,
        archiveBase64,
      });
      return c.json({ ok: true, extension });
    } catch (err) {
      if (err instanceof BrowserExtensionError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      return c.json(
        { ok: false, error: (err as Error)?.message || "安装浏览器扩展失败" },
        500,
      );
    }
  });

  app.post("/api/browser/extensions/check-updates", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can check browser extension updates" },
        403,
      );
    }
    try {
      const updates = await browserExtensionsManager.checkUpdates();
      return c.json({ ok: true, updates });
    } catch (err) {
      return c.json(
        { ok: false, error: (err as Error)?.message || "检查扩展更新失败" },
        500,
      );
    }
  });

  app.post("/api/browser/extensions/:id/reload", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can reload browser extensions" },
        403,
      );
    }
    const id = c.req.param("id");
    try {
      const extension = browserExtensionsManager.reloadLocal(id);
      return c.json({ ok: true, extension });
    } catch (err) {
      if (err instanceof BrowserExtensionError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      return c.json(
        { ok: false, error: (err as Error)?.message || "热重载扩展失败" },
        500,
      );
    }
  });

  app.post("/api/browser/extensions/:id/compat-fix", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can patch browser extension compatibility" },
        403,
      );
    }
    const id = c.req.param("id");
    try {
      const { extension, compat } = browserExtensionsManager.applyCompatFix(id);
      return c.json({ ok: true, extension, compat });
    } catch (err) {
      if (err instanceof BrowserExtensionError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      return c.json(
        { ok: false, error: (err as Error)?.message || "应用 WebView2 权限兼容失败" },
        500,
      );
    }
  });

  app.get("/api/browser/extensions/scan-local-browsers", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can scan local browser extensions" },
        403,
      );
    }
    try {
      const candidates = browserExtensionsManager.scanLocalBrowsers();
      return c.json({ ok: true, candidates });
    } catch (err) {
      return c.json(
        { ok: false, error: (err as Error)?.message || "扫描本机浏览器扩展失败" },
        500,
      );
    }
  });

  app.post("/api/browser/extensions/import-local-browser", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can import local browser extensions" },
        403,
      );
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const storeId = typeof body.storeId === "string" ? body.storeId : "";
    const unpackedPath = typeof body.unpackedPath === "string" ? body.unpackedPath : "";
    const browser = body.browser === "edge" ? "edge" : "chrome";
    try {
      const extension = browserExtensionsManager.importFromLocalBrowser({
        storeId,
        unpackedPath,
        browser,
      });
      return c.json({ ok: true, extension });
    } catch (err) {
      if (err instanceof BrowserExtensionError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      return c.json(
        { ok: false, error: (err as Error)?.message || "迁移本地浏览器扩展失败" },
        500,
      );
    }
  });

  app.delete("/api/browser/extensions/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json(
        { ok: false, error: "Only desktop localhost can remove browser extensions" },
        403,
      );
    }
    const id = c.req.param("id");
    const removed = browserExtensionsManager.remove(id);
    if (!removed) {
      return c.json({ ok: false, error: "未找到对应的扩展记录" }, 404);
    }
    return c.json({ ok: true, id });
  });
}
