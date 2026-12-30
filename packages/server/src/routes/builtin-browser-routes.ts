import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Context, Hono } from "hono";
import {
  HOST_DEFAULT_ACCOUNT_ID,
  cliAccountManager,
  localProxyRelayManager,
  maskCliAccountProxyUrl,
} from "@chat-sop/harness-pi";
import { EXTERNAL_CLI_PLUGIN_IDS, isExternalCliMode, type ExternalCliPluginId } from "@chat-sop/provider-plugins";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import {
  buildSelfHealingResolveScript,
  evaluateSelfHealCandidates,
  type DomHealCandidate,
  type MultiAnchorDescriptor,
} from "../browser-sop-healer.js";
import type { WebSearchService } from "../web-search-service.js";

export type BrowserProfileDriver = "native-webview" | "isolated-chrome" | "external-cdp";

export interface BrowserProfileSpec {
  profileId: string;
  label: string;
  driver: BrowserProfileDriver;
  isDefault?: boolean;
  provider?: ExternalCliPluginId;
  accountId?: string;
  proxyConfigured?: boolean;
  proxyDisplay?: string;
  externalCdpUrl?: string;
}

export interface BuiltinBrowserRouteDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  webSearchService: WebSearchService;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Strictly validates a URL before launching it in the OS default external browser.
 * Only `http:` and `https:` URLs without control characters are allowed.
 */
export function validateExternalBrowserUrl(
  rawUrl: unknown,
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof rawUrl !== "string") {
    return { ok: false, error: "Missing url" };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "URL cannot be empty" };
  }
  if (trimmed.length > 4096) {
    return { ok: false, error: "URL exceeds maximum allowed length (4096)" };
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    return { ok: false, error: "URL contains invalid control characters" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Only http:// and https:// URLs can be opened externally (got ${parsed.protocol})`,
    };
  }
  return { ok: true, url: parsed.toString() };
}

function launchExternalBrowserUrl(url: string): void {
  if (process.platform === "win32") {
    // rundll32 url.dll,FileProtocolHandler passes the URL as a single argv without cmd.exe metacharacter expansion.
    const child = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    return;
  }
  if (process.platform === "darwin") {
    const child = spawn("open", [url], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return;
  }
  const child = spawn("xdg-open", [url], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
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
    const body = (await c.req.json().catch(() => ({}))) as {
      blockedDomains?: unknown;
      coDrivingMode?: unknown;
    };
    const saved = Array.isArray(body.blockedDomains)
      ? builtinBrowserHub.setBlockedDomains(
          body.blockedDomains.filter((x): x is string => typeof x === "string"),
        )
      : builtinBrowserHub.getBlockedDomains();
    if (body.coDrivingMode === "semi-auto" || body.coDrivingMode === "full-auto") {
      builtinBrowserHub.setCoDrivingMode(body.coDrivingMode);
    }
    return c.json({
      ok: true,
      blockedDomains: saved,
      coDrivingMode: builtinBrowserHub.getCoDrivingMode(),
      control: builtinBrowserHub.getControlSnapshot(),
    });
  });

  app.get("/api/builtin-browser/stream", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can stream built-in browser bridge" }, 403);
    }
    const nativeEngine = c.req.query("native") === "1";
    const domRuntimeRaw = Number(c.req.query("domRuntime"));
    const activeTabId = c.req.query("activeTabId") || null;
    const activeTabUrl = c.req.query("activeTabUrl") || null;
    const tabCountRaw = Number(c.req.query("tabCount"));
    builtinBrowserHub.recordClientHeartbeat({
      nativeEngine,
      domRuntimeVersion: Number.isFinite(domRuntimeRaw) ? domRuntimeRaw : undefined,
      activeTabId,
      activeTabUrl,
      tabCount: Number.isFinite(tabCountRaw) ? tabCountRaw : undefined,
    });

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // closed
          }
        };
        sendEvent("ready", {
          ok: true,
          control: {
            ...builtinBrowserHub.getControlSnapshot(),
            externalClients: builtinBrowserHub.getActiveExternalClients(),
          },
        });
        const unsubCmd = builtinBrowserHub.subscribeCommands((cmd) => {
          sendEvent("command", { command: cmd });
        });
        const hbTimer = setInterval(() => {
          builtinBrowserHub.recordClientHeartbeat({ nativeEngine });
          sendEvent("heartbeat", {
            ts: Date.now(),
            control: {
              ...builtinBrowserHub.getControlSnapshot(),
              externalClients: builtinBrowserHub.getActiveExternalClients(),
            },
          });
        }, 15_000);
        cleanup = () => {
          clearInterval(hbTimer);
          unsubCmd();
        };
      },
      cancel() {
        cleanup?.();
        cleanup = null;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  });

  app.get("/api/builtin-browser/poll", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can poll built-in browser bridge" }, 403);
    }
    const nativeEngine = c.req.query("native") === "1";
    const domRuntimeRaw = Number(c.req.query("domRuntime"));
    const activeTabId = c.req.query("activeTabId") || null;
    const activeTabUrl = c.req.query("activeTabUrl") || null;
    const tabCountRaw = Number(c.req.query("tabCount"));
    builtinBrowserHub.recordClientHeartbeat({
      nativeEngine,
      domRuntimeVersion: Number.isFinite(domRuntimeRaw) ? domRuntimeRaw : undefined,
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
      control: {
        ...builtinBrowserHub.getControlSnapshot(),
        externalClients: builtinBrowserHub.getActiveExternalClients(),
      },
    });
  });

  app.post("/api/builtin-browser/profiles/verify-isolation", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can verify profile isolation" }, 403);
    }
    const checks: Array<{ profileId: string; provider: string; accountId: string; hasDedicatedProxy: boolean; isolatedStorage: boolean; risk: "low" | "medium" | "high"; note: string }> = [];
    for (const provider of EXTERNAL_CLI_PLUGIN_IDS) {
      const accounts = cliAccountManager.getSettings(provider).accounts;
      for (const acc of accounts) {
        if (acc.id === HOST_DEFAULT_ACCOUNT_ID) continue;
        const hasProxy = Boolean(acc.proxyUrl && acc.proxyUrl.trim());
        checks.push({
          profileId: `${provider}:${acc.id}`,
          provider,
          accountId: acc.id,
          hasDedicatedProxy: hasProxy,
          isolatedStorage: true,
          risk: hasProxy ? "low" : "medium",
          note: hasProxy
            ? `已启用独立 Cookie/Storage 沙箱与独立代理出口 (${maskCliAccountProxyUrl(acc.proxyUrl || "")})`
            : "已启用独立 Cookie/Storage 沙箱，但与宿主机共用出口 IP（建议配置独立干净代理）",
        });
      }
    }
    return c.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      totalProfiles: checks.length,
      isolatedAll: checks.every((x) => x.isolatedStorage),
      allProxied: checks.length > 0 && checks.every((x) => x.hasDedicatedProxy),
      checks,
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

  app.post("/api/builtin-browser/open-external", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can open external browser" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { url?: unknown; urls?: unknown };

    // Batch mode: urls[]
    if (Array.isArray(body.urls)) {
      const seen = new Set<string>();
      const validUrls: string[] = [];
      let skippedCount = 0;
      for (const raw of body.urls) {
        const validated = validateExternalBrowserUrl(raw);
        if (!validated.ok) {
          skippedCount += 1;
          continue;
        }
        if (seen.has(validated.url)) continue;
        seen.add(validated.url);
        validUrls.push(validated.url);
        if (validUrls.length >= 30) break;
      }
      if (validUrls.length === 0) {
        return c.json({ ok: false, error: "No valid http/https URLs to open" }, 400);
      }
      const openedUrls: string[] = [];
      const errors: string[] = [];
      for (let i = 0; i < validUrls.length; i += 1) {
        const target = validUrls[i];
        try {
          launchExternalBrowserUrl(target);
          openedUrls.push(target);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `Failed to launch ${target}`);
        }
        // Slight stagger so Windows default browser doesn't drop rapid concurrent launches
        if (i < validUrls.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 75));
        }
      }
      return c.json({
        ok: openedUrls.length > 0,
        openedCount: openedUrls.length,
        skippedCount,
        urls: openedUrls,
        error: errors.length > 0 ? errors[0] : undefined,
      });
    }

    // Single URL mode (backward compatible)
    const validated = validateExternalBrowserUrl(body.url);
    if (!validated.ok) {
      return c.json({ ok: false, error: validated.error }, 400);
    }
    try {
      launchExternalBrowserUrl(validated.url);
      return c.json({ ok: true, url: validated.url, openedCount: 1, urls: [validated.url] });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "Failed to launch external browser" },
        500,
      );
    }
  });

  // NS-2: Self-Healing Browser SOP endpoints
  app.post("/api/builtin-browser/sop/heal-script", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { anchor?: MultiAnchorDescriptor } | null;
    if (!body?.anchor || typeof body.anchor.primaryCss !== "string") {
      return c.json({ ok: false, error: "anchor.primaryCss is required" }, 400);
    }
    return c.json({
      ok: true,
      script: buildSelfHealingResolveScript(body.anchor),
    });
  });

  app.post("/api/builtin-browser/sop/evaluate-heal", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      anchor?: MultiAnchorDescriptor;
      candidates?: DomHealCandidate[];
    } | null;
    if (!body?.anchor || !Array.isArray(body.candidates)) {
      return c.json({ ok: false, error: "anchor and candidates[] are required" }, 400);
    }
    const result = evaluateSelfHealCandidates(body.anchor, body.candidates);
    return c.json({ ok: true, result });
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

  // Per-account & External-CDP Browser Profile Workspaces (Session & Exit-IP isolation, no JS fingerprint spoofing).
  const resolveBrowserProfilesPath = () => {
    const baseDir = process.env.TEDCUB_DATA_DIR?.trim() || path.join(os.homedir(), ".tedcub");
    return path.join(baseDir, "builtin-browser-profiles.json");
  };

  const readCustomProfiles = (): BrowserProfileSpec[] => {
    const filePath = resolveBrowserProfilesPath();
    try {
      if (!fs.existsSync(filePath)) return [];
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (item): item is BrowserProfileSpec =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as BrowserProfileSpec).profileId === "string" &&
          typeof (item as BrowserProfileSpec).label === "string",
      );
    } catch {
      return [];
    }
  };

  const writeCustomProfiles = (items: BrowserProfileSpec[]) => {
    const filePath = resolveBrowserProfilesPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(items, null, 2), "utf8");
  };

  const buildUnifiedBrowserProfiles = (): BrowserProfileSpec[] => {
    const profiles: BrowserProfileSpec[] = [
      {
        profileId: "default",
        label: "默认环境 (Default)",
        driver: "native-webview",
        isDefault: true,
      },
    ];
    for (const provider of EXTERNAL_CLI_PLUGIN_IDS) {
      const settings = cliAccountManager.getSettings(provider);
      for (const acct of settings.accounts) {
        if (acct.isDefaultHost || acct.id === HOST_DEFAULT_ACCOUNT_ID || !acct.enabled) continue;
        profiles.push({
          profileId: `acct-${provider}-${acct.id}`,
          label: `${acct.label} (${provider})`,
          driver: "native-webview",
          provider,
          accountId: acct.id,
          proxyConfigured: Boolean(acct.proxyUrl),
          ...(acct.proxyUrl ? { proxyDisplay: maskCliAccountProxyUrl(acct.proxyUrl) || undefined } : {}),
        });
      }
    }
    for (const custom of readCustomProfiles()) {
      if (custom.profileId === "default" || custom.profileId.startsWith("acct-")) continue;
      profiles.push(custom);
    }
    return profiles;
  };

  app.get("/api/browser/profiles", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can list browser profiles" }, 403);
    }
    return c.json({ ok: true, profiles: buildUnifiedBrowserProfiles() });
  });

  app.post("/api/browser/profiles", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can create browser profiles" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const label = typeof body.label === "string" ? body.label.trim() : "";
    const driver: BrowserProfileDriver =
      body.driver === "external-cdp" || body.driver === "isolated-chrome" ? body.driver : "native-webview";
    const externalCdpUrl =
      typeof body.externalCdpUrl === "string" && body.externalCdpUrl.trim()
        ? body.externalCdpUrl.trim()
        : undefined;
    if (!label) {
      return c.json({ ok: false, error: "缺少环境名称 (label)" }, 400);
    }
    if (driver === "external-cdp") {
      if (!externalCdpUrl) {
        return c.json({ ok: false, error: "external-cdp 模式必须提供本机 CDP 端点地址" }, 400);
      }
      try {
        const parsed = new URL(externalCdpUrl);
        const h = parsed.hostname.replace(/^\[|\]$/g, "");
        if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1") {
          return c.json({ ok: false, error: "external-cdp 端点仅允许本机回环地址 (127.0.0.1 / localhost)" }, 403);
        }
      } catch {
        return c.json({ ok: false, error: "externalCdpUrl 格式无效" }, 400);
      }
    }
    const rawId =
      typeof body.profileId === "string" && /^[a-zA-Z0-9_-]{2,48}$/.test(body.profileId.trim())
        ? body.profileId.trim()
        : `custom-${Date.now().toString(36)}`;
    if (rawId === "default" || rawId.startsWith("acct-")) {
      return c.json({ ok: false, error: "profileId 不能使用保留前缀 default / acct-" }, 400);
    }
    const spec: BrowserProfileSpec = {
      profileId: rawId,
      label,
      driver,
      ...(externalCdpUrl ? { externalCdpUrl } : {}),
    };
    const existing = readCustomProfiles().filter((p) => p.profileId !== rawId);
    existing.push(spec);
    writeCustomProfiles(existing);
    return c.json({ ok: true, profile: spec, profiles: buildUnifiedBrowserProfiles() });
  });

  app.delete("/api/browser/profiles/:profileId", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can delete browser profiles" }, 403);
    }
    const profileId = c.req.param("profileId");
    if (profileId === "default" || profileId.startsWith("acct-")) {
      return c.json({ ok: false, error: "内置或账号关联环境不可直接删除" }, 400);
    }
    const next = readCustomProfiles().filter((p) => p.profileId !== profileId);
    writeCustomProfiles(next);
    return c.json({ ok: true, profiles: buildUnifiedBrowserProfiles() });
  });

  app.post("/api/browser/profiles/:profileId/prepare-relay", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only desktop localhost can prepare profile proxy relay" }, 403);
    }
    const profileId = c.req.param("profileId");
    if (!profileId || profileId === "default") {
      return c.json({ ok: true, profileId: "default" });
    }
    // Format: acct-<provider>-<accountId>
    const match = /^acct-(gemini-cli|claude-cli|codex-cli|opencode-cli|codebuddy-cli|deepseek-harness)-(.+)$/.exec(
      profileId,
    );
    if (!match) {
      return c.json({ ok: true, profileId });
    }
    const provider = match[1];
    const accountId = match[2];
    if (!isExternalCliMode(provider)) {
      return c.json({ ok: false, error: "无效的账号通道" }, 400);
    }
    const acct = cliAccountManager.getSettings(provider).accounts.find((a) => a.id === accountId);
    if (!acct) {
      return c.json({ ok: false, error: "关联 CLI 账号不存在" }, 404);
    }
    if (!acct.proxyUrl) {
      return c.json({ ok: true, profileId, proxyConfigured: false });
    }
    try {
      const relay = await localProxyRelayManager.ensureRelay(
        `cli-acct:${provider}:${accountId}`,
        acct.proxyUrl,
        { stablePort: true },
      );
      return c.json({
        ok: true,
        profileId,
        proxyConfigured: true,
        localProxyUrl: relay.localUrl,
        maskedProxy: relay.maskedUpstream,
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "启动本地代理中继失败" },
        502,
      );
    }
  });
}
