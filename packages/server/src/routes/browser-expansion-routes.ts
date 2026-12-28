import type { Context, Hono } from "hono";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import type { BrowserAdblockStore } from "../browser-adblock.js";
import type { BrowserUserscriptsStore } from "../browser-userscripts.js";
import type { BrowserPageWatchStore } from "../browser-page-watch.js";
import type { BrowserArchiveStore } from "../browser-archive-store.js";
import {
  BrowserNetworkMockStore,
  buildPageNetworkHookScript,
  exportNetworkEntriesToHar,
  generateCurlFromEntry,
  generateTypeScriptFromJson,
  type CapturedNetworkEntry,
} from "../browser-network-mock.js";
import { handleBrowserMcpRpc, type JsonRpcRequest } from "../browser-mcp-server.js";

export interface BrowserExpansionRouteDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  adblockStore: BrowserAdblockStore;
  userscriptsStore: BrowserUserscriptsStore;
  pageWatchStore: BrowserPageWatchStore;
  archiveStore: BrowserArchiveStore;
  networkMockStore: BrowserNetworkMockStore;
  isLocalDesktopRequest: (c: Context) => boolean;
}

export interface MultiTabComparisonRow {
  tabId: string;
  title: string;
  url: string;
  domain: string;
  wordCount: number;
  headings: string[];
  keyMetrics: string[];
  excerpt: string;
}

/** Deterministic structured comparison matrix builder across extracted multi-tab pages. */
export function buildMultiTabComparisonMatrix(
  pages: Array<{ tabId: string; title: string; url: string; text: string }>,
  question?: string,
): {
  question: string;
  generatedAt: number;
  rows: MultiTabComparisonRow[];
  markdownTable: string;
} {
  const rows: MultiTabComparisonRow[] = pages.map((p) => {
    let domain = "";
    try {
      domain = new URL(p.url).hostname.replace(/^www\./i, "");
    } catch {
      domain = p.url.slice(0, 32);
    }
    const cleanText = String(p.text || "").replace(/\r\n/g, "\n");
    const lines = cleanText.split("\n").map((l) => l.trim()).filter(Boolean);
    const headings = lines
      .filter((l) => /^#{1,3}\s+/.test(l) || (l.length >= 6 && l.length <= 72 && !/[。.!?]$/.test(l)))
      .map((l) => l.replace(/^#{1,3}\s+/, ""))
      .slice(0, 5);
    const metricMatches = cleanText.match(/(?:\$|¥|€|£)?\d+(?:[.,]\d+)?(?:\s*(?:%|ms|s|GB|MB|TB|USD|CNY|元|万|亿|x|X|fps|Hz|k|K|M|B))?/g) ?? [];
    const keyMetrics = Array.from(new Set(metricMatches)).slice(0, 6);
    const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
    const excerpt = cleanText.replace(/\s+/g, " ").trim().slice(0, 260);
    return {
      tabId: p.tabId,
      title: p.title || domain || p.url,
      url: p.url,
      domain,
      wordCount,
      headings,
      keyMetrics,
      excerpt,
    };
  });

  const mdLines = [
    `### 多标签对比矩阵${question ? `：${question}` : ""}`,
    "",
    "| 来源站点 | 标题 | 核心要点 / 标题结构 | 关键数值/指标 | 摘要 |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map((r) => {
      const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
      return `| ${esc(r.domain)} | [${esc(r.title.slice(0, 40))}](${r.url}) | ${esc(r.headings.slice(0, 3).join(" / ") || "-")} | ${esc(r.keyMetrics.slice(0, 4).join(", ") || "-")} | ${esc(r.excerpt.slice(0, 120))} |`;
    }),
  ];

  return {
    question: (question || "").trim(),
    generatedAt: Date.now(),
    rows,
    markdownTable: mdLines.join("\n"),
  };
}

/**
 * Built-in Browser 100x Expansion routes:
 * - SE-B2: Adblock & Tracker Blocker (`/api/builtin-browser/adblock/*`)
 * - SE-B3: Userscripts Engine (`/api/builtin-browser/userscripts/*`)
 * - NS-B1: Bilingual Translate (`/api/builtin-browser/translate`)
 * - NS-B2: Multi-Tab Research Synthesis (`/api/builtin-browser/research/synthesize`)
 * - NS-B3: Network Mocks, cURL, TS Types & HAR (`/api/builtin-browser/network/*`)
 * - NS-B4: Visual Page Watch & Diff (`/api/builtin-browser/watches/*`)
 * - NS-B5: Offline Read-Later Archive FTS5 (`/api/builtin-browser/archive/*`)
 * - NS-B6: External Browser MCP JSON-RPC Server (`/api/builtin-browser/mcp`)
 */
export function registerBrowserExpansionRoutes(app: Hono, deps: BrowserExpansionRouteDeps): void {
  const {
    builtinBrowserHub,
    adblockStore,
    userscriptsStore,
    pageWatchStore,
    archiveStore,
    networkMockStore,
    isLocalDesktopRequest,
  } = deps;

  const guardLocal = (c: Context) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Forbidden: localhost desktop only" }, 403);
    }
    return null;
  };

  // --- SE-B2: Adblock ---
  app.get("/api/builtin-browser/adblock", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    return c.json({
      ok: true,
      config: adblockStore.getConfig(),
      stats: adblockStore.getStats(),
      nativePayload: adblockStore.getNativeFilterPayload(),
    });
  });

  app.put("/api/builtin-browser/adblock", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => ({}));
    const config = adblockStore.updateConfig(body);
    return c.json({ ok: true, config, nativePayload: adblockStore.getNativeFilterPayload() });
  });

  app.post("/api/builtin-browser/adblock/allowlist-toggle", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { site?: string };
    const result = adblockStore.toggleSiteAllowlist(String(body.site || ""));
    return c.json({ ok: true, ...result, nativePayload: adblockStore.getNativeFilterPayload() });
  });

  app.post("/api/builtin-browser/adblock/record-blocked", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { domain?: string; count?: number };
    const stats = adblockStore.recordBlocked(String(body.domain || "unknown"), Number(body.count || 1));
    return c.json({ ok: true, stats });
  });

  // --- SE-B3: Userscripts ---
  app.get("/api/builtin-browser/userscripts", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    return c.json({ ok: true, scripts: userscriptsStore.list() });
  });

  app.get("/api/builtin-browser/userscripts/match", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const url = c.req.query("url") || "";
    return c.json({ ok: true, payloads: userscriptsStore.getMatchingPayloads(url) });
  });

  app.post("/api/builtin-browser/userscripts", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    try {
      const body = (await c.req.json().catch(() => ({}))) as { id?: string; code?: string; enabled?: boolean };
      const script = userscriptsStore.upsert({
        id: body.id,
        code: String(body.code || ""),
        enabled: body.enabled,
      });
      return c.json({ ok: true, script });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.patch("/api/builtin-browser/userscripts/:id/toggle", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    const updated = userscriptsStore.setEnabled(c.req.param("id"), Boolean(body.enabled));
    if (!updated) return c.json({ ok: false, error: "Userscript not found" }, 404);
    return c.json({ ok: true, script: updated });
  });

  app.delete("/api/builtin-browser/userscripts/:id", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const ok = userscriptsStore.remove(c.req.param("id"));
    return c.json({ ok });
  });

  // --- NS-B1: Bilingual Immersive Translation ---
  app.post("/api/builtin-browser/translate", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      segments?: string[];
      targetLang?: string;
    };
    const segments = Array.isArray(body.segments)
      ? body.segments.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 30)
      : [];
    const targetLang = String(body.targetLang || "zh-CN").trim();
    if (segments.length === 0) {
      return c.json({ ok: true, translations: [] });
    }
    // Use free public Google Translate GTX endpoint as fast zero-key fallback, returning deterministic per-segment output
    const translations: string[] = [];
    for (const seg of segments) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(seg.slice(0, 1200))}`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const data = (await res.json()) as unknown[];
          const chunks = Array.isArray(data?.[0]) ? (data[0] as unknown[][]) : [];
          const translated = chunks.map((ch) => String(ch?.[0] ?? "")).join("").trim();
          translations.push(translated || seg);
        } else {
          translations.push(`[${targetLang}] ${seg}`);
        }
      } catch {
        translations.push(`[${targetLang}] ${seg}`);
      }
    }
    return c.json({ ok: true, targetLang, translations });
  });

  // --- NS-B2: Multi-Tab Research Synthesis ---
  app.post("/api/builtin-browser/research/synthesize", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      pages?: Array<{ tabId: string; title: string; url: string; text: string }>;
      question?: string;
    };
    const pages = Array.isArray(body.pages) ? body.pages.slice(0, 12) : [];
    const matrix = buildMultiTabComparisonMatrix(pages, body.question);
    return c.json({ ok: true, matrix });
  });

  // --- NS-B3: Network Inspector Mocks, cURL, TS & HAR ---
  app.get("/api/builtin-browser/network/mocks", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const rules = networkMockStore.list();
    return c.json({
      ok: true,
      rules,
      hookScript: buildPageNetworkHookScript(rules),
    });
  });

  app.post("/api/builtin-browser/network/mocks", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    try {
      const body = (await c.req.json().catch(() => ({}))) as Parameters<BrowserNetworkMockStore["upsert"]>[0];
      const rule = networkMockStore.upsert(body);
      return c.json({ ok: true, rule, hookScript: buildPageNetworkHookScript(networkMockStore.list()) });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/builtin-browser/network/mocks/:id", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const ok = networkMockStore.remove(c.req.param("id"));
    return c.json({ ok, hookScript: buildPageNetworkHookScript(networkMockStore.list()) });
  });

  app.post("/api/builtin-browser/network/codegen", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      entry?: CapturedNetworkEntry;
      entries?: CapturedNetworkEntry[];
      rootName?: string;
    };
    const entry = body.entry;
    return c.json({
      ok: true,
      curl: entry ? generateCurlFromEntry(entry) : "",
      typescript: entry ? generateTypeScriptFromJson(entry.responseBody || "", body.rootName || "ApiResponse") : "",
      har: Array.isArray(body.entries) ? exportNetworkEntriesToHar(body.entries) : undefined,
    });
  });

  // --- NS-B4: Visual Page Watch & Diff ---
  app.get("/api/builtin-browser/watches", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    return c.json({ ok: true, watches: pageWatchStore.list() });
  });

  app.post("/api/builtin-browser/watches", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    try {
      const body = (await c.req.json().catch(() => ({}))) as Parameters<BrowserPageWatchStore["create"]>[0];
      const watch = pageWatchStore.create(body);
      return c.json({ ok: true, watch });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.patch("/api/builtin-browser/watches/:id", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const watch = pageWatchStore.update(c.req.param("id"), body);
    if (!watch) return c.json({ ok: false, error: "Watch not found" }, 404);
    return c.json({ ok: true, watch });
  });

  app.post("/api/builtin-browser/watches/:id/check", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const id = c.req.param("id");
    const watch = pageWatchStore.get(id);
    if (!watch) return c.json({ ok: false, error: "Watch not found" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { text?: string };
    let text = typeof body.text === "string" ? body.text : "";
    if (!text) {
      // Fallback server-side fetch & strip HTML when caller didn't pass live DOM text
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(watch.url, { signal: controller.signal });
        clearTimeout(timer);
        const html = await res.text();
        text = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, "\n");
      } catch (err) {
        return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
      }
    }
    const result = pageWatchStore.recordSnapshot(id, text);
    return c.json({ ok: true, ...result });
  });

  app.delete("/api/builtin-browser/watches/:id", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    return c.json({ ok: pageWatchStore.remove(c.req.param("id")) });
  });

  // --- NS-B5: Offline Read-Later Archive (SQLite FTS5) ---
  app.get("/api/builtin-browser/archive", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const q = c.req.query("q") || "";
    const limit = Number(c.req.query("limit") || 40);
    const items = q.trim() ? archiveStore.search(q, limit) : archiveStore.list(limit);
    return c.json({ ok: true, items });
  });

  app.get("/api/builtin-browser/archive/:id", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const item = archiveStore.getById(c.req.param("id"));
    if (!item) return c.json({ ok: false, error: "Archive item not found" }, 404);
    return c.json({ ok: true, item });
  });

  app.post("/api/builtin-browser/archive", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    try {
      const body = (await c.req.json().catch(() => ({}))) as Parameters<BrowserArchiveStore["saveSnapshot"]>[0];
      const item = archiveStore.saveSnapshot(body);
      return c.json({ ok: true, item });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.delete("/api/builtin-browser/archive/:id", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    return c.json({ ok: archiveStore.remove(c.req.param("id")) });
  });

  // --- NS-B6: Standard External Browser MCP JSON-RPC Server ---
  app.post("/api/builtin-browser/mcp", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const payload = (await c.req.json().catch(() => ({}))) as JsonRpcRequest;
    const response = await handleBrowserMcpRpc(payload, { builtinBrowserHub, archiveStore });
    return c.json(response);
  });
}
