import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Context, Hono } from "hono";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import type { WebSearchService } from "../web-search-service.js";

export interface BuiltinBrowserRouteDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  webSearchService: WebSearchService;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Local desktop routes for:
 * - Built-in native browser Agent bridge (`/api/builtin-browser/*`)
 * - External enhanced web search configuration (`/api/settings/web-search*`)
 */
export function registerBuiltinBrowserRoutes(app: Hono, deps: BuiltinBrowserRouteDeps): void {
  const { builtinBrowserHub, webSearchService, isLocalDesktopRequest } = deps;

  app.get("/api/builtin-browser/status", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can inspect built-in browser bridge" }, 403);
    }
    return c.json({
      ok: true,
      status: builtinBrowserHub.getStatus(),
      control: builtinBrowserHub.getControlSnapshot(),
    });
  });

  app.get("/api/builtin-browser/control", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can inspect built-in browser control state" }, 403);
    }
    return c.json({ ok: true, control: builtinBrowserHub.getControlSnapshot() });
  });

  app.post("/api/builtin-browser/tab-control", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can control built-in browser tabs" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      tabId?: string;
      action?: string;
    };
    const tabId = typeof body.tabId === "string" ? body.tabId.trim() : "";
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!tabId) {
      return c.json({ ok: false, error: "Missing tabId" }, 400);
    }
    let ok = false;
    if (action === "pause") ok = builtinBrowserHub.pauseTab(tabId);
    else if (action === "resume") ok = builtinBrowserHub.resumeTab(tabId);
    else if (action === "cancel_handoff") ok = builtinBrowserHub.cancelHandoff(tabId);
    else if (action === "release_owner") ok = builtinBrowserHub.releaseTabOwner(tabId);
    else return c.json({ ok: false, error: `Unsupported tab-control action: ${action}` }, 400);
    return c.json({ ok, control: builtinBrowserHub.getControlSnapshot() });
  });

  app.post("/api/builtin-browser/approval/:id", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can resolve built-in browser approvals" }, 403);
    }
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { decision?: string };
    const decision = body.decision === "allow" ? "allow" : "deny";
    const ok = builtinBrowserHub.resolveApproval(id, decision);
    return c.json({ ok, control: builtinBrowserHub.getControlSnapshot() });
  });

  app.get("/api/builtin-browser/audit", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can read built-in browser audit log" }, 403);
    }
    const limitRaw = Number(c.req.query("limit"));
    const entries = builtinBrowserHub.getAuditLog(Number.isFinite(limitRaw) ? limitRaw : 60);
    return c.json({ ok: true, entries });
  });

  app.post("/api/builtin-browser/audit/clear", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can clear built-in browser audit log" }, 403);
    }
    builtinBrowserHub.clearAuditLog();
    return c.json({ ok: true });
  });

  app.put("/api/builtin-browser/policy", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can update built-in browser policy" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { blockedDomains?: unknown };
    const list = Array.isArray(body.blockedDomains)
      ? body.blockedDomains.filter((x): x is string => typeof x === "string")
      : [];
    const saved = builtinBrowserHub.setBlockedDomains(list);
    return c.json({ ok: true, blockedDomains: saved });
  });

  app.get("/api/builtin-browser/poll", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can poll built-in browser bridge" }, 403);
    }
    const nativeEngine = c.req.query("native") === "1";
    const activeTabId = c.req.query("activeTabId") || null;
    const activeTabUrl = c.req.query("activeTabUrl") || null;
    const tabCountRaw = Number(c.req.query("tabCount"));
    builtinBrowserHub.recordClientHeartbeat({
      nativeEngine,
      activeTabId,
      activeTabUrl,
      tabCount: Number.isFinite(tabCountRaw) ? tabCountRaw : undefined,
    });
    const timeoutRaw = Number(c.req.query("timeoutMs"));
    const timeoutMs = Number.isFinite(timeoutRaw) ? timeoutRaw : 18_000;
    const command = await builtinBrowserHub.waitForCommand(timeoutMs);
    return c.json({
      ok: true,
      command,
      control: builtinBrowserHub.getControlSnapshot(),
    });
  });

  app.post("/api/builtin-browser/result", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can post built-in browser results" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      ok?: boolean;
      data?: unknown;
      error?: string;
    };
    if (!body.id || typeof body.id !== "string") {
      return c.json({ ok: false, error: "Missing command id" }, 400);
    }
    const matched = builtinBrowserHub.submitResult({
      id: body.id,
      ok: Boolean(body.ok),
      data: body.data,
      error: typeof body.error === "string" ? body.error : undefined,
    });
    return c.json({ ok: matched });
  });

  app.post("/api/builtin-browser/save-screenshot", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can save browser screenshots" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      dataUrl?: string;
      prefix?: string;
    };
    if (!body.dataUrl || typeof body.dataUrl !== "string") {
      return c.json({ ok: false, error: "Missing screenshot dataUrl" }, 400);
    }
    try {
      const saved = builtinBrowserHub.saveScreenshotDataUrl(body.dataUrl, body.prefix || "browser-shot");
      return c.json({ ok: true, ...saved });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message || "Failed to save screenshot" }, 400);
    }
  });

  // External enhanced web search settings (xAI Grok Search / Tavily / Exa / SearXNG)
  app.get("/api/settings/web-search", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can view web search settings" }, 403);
    }
    return c.json({ ok: true, config: webSearchService.getPublicConfig() });
  });

  app.put("/api/settings/web-search", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can update web search settings" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      provider?: "none" | "xai" | "tavily" | "exa" | "searxng";
      apiKey?: string;
      clearApiKey?: boolean;
      baseUrl?: string;
      model?: string;
      maxResults?: number;
    };
    const config = webSearchService.updateConfig(body);
    return c.json({ ok: true, config });
  });

  app.post("/api/settings/web-search/test", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can test web search settings" }, 403);
    }
    const result = await webSearchService.testConnection();
    return c.json(result);
  });

  // Persistent built-in browser state store (bookmarks, history, tabStash, domainZoom, shortcuts).
  const resolveBrowserStatePath = () => {
    const baseDir = process.env.TEDCUB_DATA_DIR?.trim() || path.join(os.homedir(), ".tedcub");
    return path.join(baseDir, "builtin-browser-state.json");
  };

  app.get("/api/browser/state", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can read browser state" }, 403);
    }
    const filePath = resolveBrowserStatePath();
    try {
      if (!fs.existsSync(filePath)) return c.json({ ok: true, state: null });
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = JSON.parse(raw);
      return c.json({ ok: true, state: parsed && typeof parsed === "object" ? parsed : null });
    } catch {
      return c.json({ ok: true, state: null });
    }
  });

  app.put("/api/browser/state", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can persist browser state" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const filePath = resolveBrowserStatePath();
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const serialized = JSON.stringify({
        bookmarks: Array.isArray(body.bookmarks) ? body.bookmarks.slice(0, 1000) : [],
        history: Array.isArray(body.history) ? body.history.slice(0, 500) : [],
        tabStash: body.tabStash && typeof body.tabStash === "object" ? body.tabStash : { items: [], snapshots: [] },
        domainZoom: body.domainZoom && typeof body.domainZoom === "object" ? body.domainZoom : {},
        shortcuts: Array.isArray(body.shortcuts) ? body.shortcuts.slice(0, 24) : undefined,
        updatedAt: Date.now(),
      });
      fs.writeFileSync(filePath, serialized, "utf8");
      return c.json({ ok: true, updatedAt: Date.now() });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message || "Failed to save state" }, 500);
    }
  });
}
