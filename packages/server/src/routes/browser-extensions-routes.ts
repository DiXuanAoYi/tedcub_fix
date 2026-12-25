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
    const results = await browserExtensionsManager.search(platform, q);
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

    const queryOrUrl =
      typeof body.queryOrUrl === "string"
        ? body.queryOrUrl
        : typeof body.url === "string"
          ? body.url
          : typeof body.storeId === "string"
            ? body.storeId
            : undefined;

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
