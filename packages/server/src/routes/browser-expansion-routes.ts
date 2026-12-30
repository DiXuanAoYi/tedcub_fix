import type { Context, Hono } from "hono";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";
import type { BrowserAdblockStore } from "../browser-adblock.js";
import type { BrowserUserscriptsStore } from "../browser-userscripts.js";
import type { BrowserPageWatchStore } from "../browser-page-watch.js";
import type { BrowserArchiveStore } from "../browser-archive-store.js";
import type { BrowserSessionVault } from "../browser-session-vault.js";
import {
  BrowserNetworkMockStore,
  buildPageNetworkHookScript,
  exportNetworkEntriesToHar,
  generateCurlFromEntry,
  generateTypeScriptFromJson,
  type CapturedNetworkEntry,
} from "../browser-network-mock.js";
import {
  BROWSER_MCP_TOOLS,
  callBrowserTool,
  getBrowserMcpSecurityState,
  handleBrowserMcpRpc,
  updateBrowserMcpSecurityState,
  type JsonRpcRequest,
} from "../browser-mcp-server.js";

export interface BrowserExpansionRouteDeps {
  builtinBrowserHub: BuiltinBrowserHub;
  adblockStore: BrowserAdblockStore;
  userscriptsStore: BrowserUserscriptsStore;
  pageWatchStore: BrowserPageWatchStore;
  archiveStore: BrowserArchiveStore;
  networkMockStore: BrowserNetworkMockStore;
  sessionVault?: BrowserSessionVault;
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
    sessionVault,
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

  // --- NS-B1: Bilingual Immersive Translation (Multi-engine parallel/batched) ---
  let cachedEdgeToken: { token: string; expiresAt: number } | null = null;

  async function getEdgeTranslateToken(): Promise<string> {
    if (cachedEdgeToken && Date.now() < cachedEdgeToken.expiresAt) {
      return cachedEdgeToken.token;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch("https://edge.microsoft.com/translate/auth", {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
        },
      });
      if (!res.ok) throw new Error(`Edge auth HTTP ${res.status}`);
      const token = (await res.text()).trim();
      if (!token || token.length < 20) throw new Error("Invalid Edge translate token");
      cachedEdgeToken = { token, expiresAt: Date.now() + 7 * 60 * 1000 };
      return token;
    } finally {
      clearTimeout(timer);
    }
  }

  function mapEdgeLang(lang: string): string {
    const l = lang.trim();
    if (/^zh[-_]?cn$/i.test(l) || l === "zh") return "zh-Hans";
    if (/^zh[-_]?(tw|hk|hant)$/i.test(l)) return "zh-Hant";
    return l || "zh-Hans";
  }

  async function translateWithEdge(segments: string[], targetLang: string): Promise<string[]> {
    const token = await getEdgeTranslateToken();
    const to = mapEdgeLang(targetLang);
    const out: string[] = [];
    const batchSize = 20;
    for (let i = 0; i < segments.length; i += batchSize) {
      const batch = segments.slice(i, i + batchSize);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(
          `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${encodeURIComponent(to)}&api-version=3.0&includeSentenceLength=false`,
          {
            method: "POST",
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(batch.map((text) => ({ Text: text.slice(0, 1500) }))),
          },
        );
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) cachedEdgeToken = null;
          throw new Error(`Edge translate HTTP ${res.status}`);
        }
        const data = (await res.json()) as Array<{ translations?: Array<{ text?: string }> }>;
        if (!Array.isArray(data) || data.length !== batch.length) {
          throw new Error("Edge translate response length mismatch");
        }
        for (let j = 0; j < batch.length; j++) {
          const translated = String(data[j]?.translations?.[0]?.text ?? "").trim();
          out.push(translated || batch[j]);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return out;
  }

  async function translateWithGoogle(segments: string[], targetLang: string): Promise<string[]> {
    const out: string[] = new Array(segments.length);
    let succeeded = 0;
    const concurrency = 6;
    for (let i = 0; i < segments.length; i += concurrency) {
      const slice = segments.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async (seg, idx) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4500);
          try {
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(seg.slice(0, 1200))}`;
            const res = await fetch(url, { signal: controller.signal });
            if (res.ok) {
              const data = (await res.json()) as unknown[];
              const chunks = Array.isArray(data?.[0]) ? (data[0] as unknown[][]) : [];
              const translated = chunks.map((ch) => String(ch?.[0] ?? "")).join("").trim();
              if (translated) {
                out[i + idx] = translated;
                succeeded++;
                return;
              }
            }
          } catch {
            // handled below
          } finally {
            clearTimeout(timer);
          }
          out[i + idx] = seg;
        }),
      );
      // Fail fast if first batch completely failed (e.g. Google blocked on this network)
      if (i === 0 && succeeded === 0) {
        throw new Error("Google Translate unreachable");
      }
    }
    return out;
  }

  async function translateWithMyMemory(segments: string[], targetLang: string): Promise<string[]> {
    const out: string[] = new Array(segments.length);
    let succeeded = 0;
    const concurrency = 4;
    for (let i = 0; i < segments.length; i += concurrency) {
      const slice = segments.slice(i, i + concurrency);
      await Promise.all(
        slice.map(async (seg, idx) => {
          const hasCjk = /[\u4e00-\u9fff]/.test(seg);
          const srcLang = hasCjk && !/^zh/i.test(targetLang) ? "zh-CN" : "en";
          if (srcLang.toLowerCase() === targetLang.toLowerCase()) {
            out[i + idx] = seg;
            succeeded++;
            return;
          }
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          try {
            const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(seg.slice(0, 480))}&langpair=${encodeURIComponent(`${srcLang}|${targetLang}`)}`;
            const res = await fetch(url, { signal: controller.signal });
            if (res.ok) {
              const data = (await res.json()) as { responseData?: { translatedText?: string }; responseStatus?: number };
              const translated = String(data?.responseData?.translatedText ?? "").trim();
              if (translated && data?.responseStatus !== 429) {
                out[i + idx] = translated;
                succeeded++;
                return;
              }
            }
          } catch {
            // handled below
          } finally {
            clearTimeout(timer);
          }
          out[i + idx] = seg;
        }),
      );
      if (i === 0 && succeeded === 0) {
        throw new Error("MyMemory unreachable");
      }
    }
    return out;
  }

  async function translateWithCustomOpenAi(
    segments: string[],
    targetLang: string,
    customUrl: string,
    customKey: string,
    customModel: string,
  ): Promise<string[]> {
    const endpoint = customUrl.trim();
    if (!/^https?:\/\//i.test(endpoint)) {
      throw new Error("请先在设置中填写有效的自定义翻译 API 地址（以 http:// 或 https:// 开头）");
    }
    const model = customModel.trim() || "gpt-4o-mini";
    const out: string[] = [];
    const batchSize = 15;
    for (let i = 0; i < segments.length; i += batchSize) {
      const batch = segments.slice(i, i + batchSize);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (customKey.trim()) headers["Authorization"] = `Bearer ${customKey.trim()}`;
        const res = await fetch(endpoint, {
          method: "POST",
          signal: controller.signal,
          headers,
          body: JSON.stringify({
            model,
            temperature: 0.1,
            messages: [
              {
                role: "system",
                content: `You are a precise web page translator. Translate each string in the input JSON array into ${targetLang}. Preserve technical terms and formatting. Return ONLY a valid JSON array of strings with the exact same length and order, no markdown fences or explanation.`,
              },
              {
                role: "user",
                content: JSON.stringify(batch),
              },
            ],
          }),
        });
        if (!res.ok) throw new Error(`Custom API HTTP ${res.status}`);
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const raw = String(data?.choices?.[0]?.message?.content ?? "").trim();
        const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
        const parsed = JSON.parse(cleaned) as unknown;
        if (!Array.isArray(parsed) || parsed.length !== batch.length) {
          throw new Error("自定义翻译 API 返回格式不是等长 JSON 数组");
        }
        for (let j = 0; j < batch.length; j++) {
          out.push(String(parsed[j] ?? "").trim() || batch[j]);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return out;
  }

  app.post("/api/builtin-browser/translate", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      segments?: string[];
      targetLang?: string;
      engine?: string;
      customUrl?: string;
      customKey?: string;
      customModel?: string;
    };
    const segments = Array.isArray(body.segments)
      ? body.segments.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 60)
      : [];
    const targetLang = String(body.targetLang || "zh-CN").trim() || "zh-CN";
    const engine = String(body.engine || "auto").trim().toLowerCase();
    if (segments.length === 0) {
      return c.json({ ok: true, targetLang, engineUsed: engine, translations: [] });
    }

    const errors: string[] = [];
    const tryOrder: Array<"edge" | "google" | "mymemory" | "custom"> =
      engine === "custom"
        ? ["custom"]
        : engine === "edge"
          ? ["edge"]
          : engine === "google"
            ? ["google"]
            : engine === "mymemory"
              ? ["mymemory"]
              : ["edge", "google", "mymemory"];

    for (const provider of tryOrder) {
      try {
        let translations: string[];
        if (provider === "edge") {
          translations = await translateWithEdge(segments, targetLang);
        } else if (provider === "google") {
          translations = await translateWithGoogle(segments, targetLang);
        } else if (provider === "mymemory") {
          translations = await translateWithMyMemory(segments, targetLang);
        } else {
          translations = await translateWithCustomOpenAi(
            segments,
            targetLang,
            String(body.customUrl || ""),
            String(body.customKey || ""),
            String(body.customModel || ""),
          );
        }
        return c.json({ ok: true, targetLang, engineUsed: provider, translations });
      } catch (err) {
        errors.push(`${provider}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return c.json(
      {
        ok: false,
        targetLang,
        translations: [],
        error: `翻译失败（${errors.join("；")}）。请在内置浏览器设置中切换翻译引擎或配置自定义 API。`,
      },
      502,
    );
  });

  // --- NS-B1b: Server-side Video Subtitle Track Fetcher & Parser (WebVTT / SRT / YouTube json3 & XML) ---
  function parseTimestampToSeconds(ts: string): number {
    const clean = ts.trim().replace(",", ".");
    const parts = clean.split(":").map((p) => Number(p));
    if (parts.some((n) => !Number.isFinite(n))) return 0;
    if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
    if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
    return Math.round(parts[0] || 0);
  }

  function decodeHtmlEntities(str: string): string {
    return str
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseSubtitlePayload(raw: string): Array<{ start: number; end?: number; text: string }> {
    const trimmed = raw.trim();
    if (!trimmed) return [];

    // 1. YouTube json3 format
    if (trimmed.startsWith("{")) {
      try {
        const json = JSON.parse(trimmed) as {
          events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string }> }>;
        };
        if (Array.isArray(json.events)) {
          const cues: Array<{ start: number; end?: number; text: string }> = [];
          for (const ev of json.events) {
            if (!Array.isArray(ev.segs)) continue;
            const text = ev.segs.map((s) => s.utf8 || "").join("").replace(/\s+/g, " ").trim();
            if (!text) continue;
            const start = Math.round((ev.tStartMs || 0) / 1000);
            const end = ev.dDurationMs ? Math.round(((ev.tStartMs || 0) + ev.dDurationMs) / 1000) : undefined;
            cues.push({ start, end, text });
            if (cues.length >= 600) break;
          }
          return cues;
        }
      } catch {
        // fall through
      }
    }

    // 2. YouTube timedtext XML (<text start="1.2" dur="3.4">...</text>)
    if (trimmed.startsWith("<")) {
      const cues: Array<{ start: number; end?: number; text: string }> = [];
      const re = /<text\b[^>]*start="([\d.]+)"(?:[^>]*dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/gi;
      let m: RegExpExecArray | null;
      while ((m = re.exec(trimmed)) !== null && cues.length < 600) {
        const start = Math.round(Number(m[1]) || 0);
        const dur = Number(m[2]);
        const text = decodeHtmlEntities(m[3] || "");
        if (text) {
          cues.push({ start, end: Number.isFinite(dur) ? Math.round(start + dur) : undefined, text });
        }
      }
      if (cues.length > 0) return cues;
    }

    // 3. WebVTT / SRT format
    const cues: Array<{ start: number; end?: number; text: string }> = [];
    const blocks = trimmed.replace(/\r\n/g, "\n").split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx < 0) continue;
      const [startStr, endStrRaw] = lines[timeIdx].split("-->");
      const endStr = (endStrRaw || "").trim().split(/\s+/)[0] || "";
      const text = decodeHtmlEntities(lines.slice(timeIdx + 1).join(" "));
      if (!text) continue;
      cues.push({
        start: parseTimestampToSeconds(startStr),
        end: endStr ? parseTimestampToSeconds(endStr) : undefined,
        text,
      });
      if (cues.length >= 600) break;
    }
    return cues;
  }

  app.post("/api/builtin-browser/subtitles/fetch", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as { url?: string };
    const rawUrl = String(body.url || "").trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return c.json({ ok: false, cues: [], error: "Invalid subtitle URL" }, 400);
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return c.json({ ok: false, cues: [], error: "Malformed subtitle URL" }, 400);
    }
    const host = parsedUrl.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local")
    ) {
      return c.json({ ok: false, cues: [], error: "Blocked private subtitle host" }, 403);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(parsedUrl.toString(), {
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
      });
      if (!res.ok) {
        return c.json({ ok: false, cues: [], error: `Subtitle fetch HTTP ${res.status}` }, 502);
      }
      const text = await res.text();
      const cues = parseSubtitlePayload(text);
      return c.json({ ok: true, cues });
    } catch (err) {
      return c.json(
        { ok: false, cues: [], error: err instanceof Error ? err.message : String(err) },
        502,
      );
    } finally {
      clearTimeout(timer);
    }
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
    let triggeredRecipe: { sopId?: string; roomId?: string; prompt?: string; triggeredAt: number } | null = null;
    if (result.changed && (result.watch.triggerSopId || result.watch.triggerRoomId || result.watch.triggerPrompt)) {
      pageWatchStore.recordTriggerExecution(id);
      triggeredRecipe = {
        sopId: result.watch.triggerSopId,
        roomId: result.watch.triggerRoomId,
        prompt: result.watch.triggerPrompt,
        triggeredAt: Date.now(),
      };
    }
    return c.json({ ok: true, ...result, triggeredRecipe });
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

  // --- NS-B6 / NS-1: Standard External Browser MCP JSON-RPC Server + HTTP Tool RPC ---
  app.post("/api/builtin-browser/mcp", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const payload = (await c.req.json().catch(() => ({}))) as JsonRpcRequest;
    const response = await handleBrowserMcpRpc(
      payload,
      { builtinBrowserHub, archiveStore, sessionVault },
      {
        clientName: c.req.header("x-tedcub-mcp-client") || c.req.header("user-agent")?.slice(0, 40) || "external-mcp",
        bearerToken: c.req.header("authorization") || "",
      },
    );
    return c.json(response);
  });

  // AgentLimb-style direct local HTTP Tool RPC: POST /api/builtin-browser/tool
  app.post("/api/builtin-browser/tool", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      tool?: string;
      arguments?: Record<string, unknown>;
      args?: Record<string, unknown>;
      clientName?: string;
    };
    const toolName = String(body.name || body.tool || "").trim();
    if (!toolName) {
      return c.json({ ok: false, error: "Missing tool name" }, 400);
    }
    const toolArgs = (body.arguments || body.args || {}) as Record<string, unknown>;
    const res = await callBrowserTool(
      toolName,
      toolArgs,
      { builtinBrowserHub, archiveStore, sessionVault },
      {
        clientName: body.clientName || c.req.header("x-tedcub-mcp-client") || "http-rpc",
        bearerToken: c.req.header("authorization") || "",
      },
    );
    return c.json(res, (res.statusCode || (res.ok ? 200 : 400)) as 200 | 400 | 401 | 403 | 404 | 503);
  });

  app.get("/api/builtin-browser/mcp/config", (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const origin = new URL(c.req.url).origin;
    const sec = getBrowserMcpSecurityState();
    const mcpUrl = `${origin}/api/builtin-browser/mcp`;
    const toolRpcUrl = `${origin}/api/builtin-browser/tool`;
    const envBlock: Record<string, string> = {
      TEDCUB_BROWSER_MCP_URL: mcpUrl,
    };
    if (sec.requireToken) {
      envBlock.TEDCUB_BROWSER_MCP_TOKEN = sec.token;
    }
    return c.json({
      ok: true,
      mcpUrl,
      toolRpcUrl,
      toolCount: BROWSER_MCP_TOOLS.length,
      tools: BROWSER_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
      security: sec,
      activeClients: builtinBrowserHub.getActiveExternalClients(),
      snippets: {
        claudeCode: JSON.stringify(
          {
            mcpServers: {
              "tedcub-browser": {
                command: "npx",
                args: ["tsx", "packages/cli/src/browser-mcp-stdio.ts"],
                env: { ...envBlock, TEDCUB_MCP_CLIENT_NAME: "claude-code" },
              },
            },
          },
          null,
          2,
        ),
        codexCli: JSON.stringify(
          {
            mcp_servers: {
              "tedcub-browser": {
                command: "npx",
                args: ["tsx", "packages/cli/src/browser-mcp-stdio.ts"],
                env: { ...envBlock, TEDCUB_MCP_CLIENT_NAME: "codex-cli" },
              },
            },
          },
          null,
          2,
        ),
        geminiCli: JSON.stringify(
          {
            mcpServers: {
              "tedcub-browser": {
                httpUrl: mcpUrl,
                headers: sec.requireToken
                  ? { Authorization: `Bearer ${sec.token}`, "X-Tedcub-Mcp-Client": "gemini-cli" }
                  : { "X-Tedcub-Mcp-Client": "gemini-cli" },
              },
            },
          },
          null,
          2,
        ),
      },
    });
  });

  app.put("/api/builtin-browser/mcp/security", async (c) => {
    const denied = guardLocal(c);
    if (denied) return denied;
    const body = (await c.req.json().catch(() => ({}))) as {
      readOnly?: boolean;
      requireToken?: boolean;
      rotateToken?: boolean;
    };
    const next = updateBrowserMcpSecurityState(body);
    return c.json({ ok: true, security: next });
  });
}
