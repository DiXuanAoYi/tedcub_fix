import type { Hono } from "hono";
import { readResponseBytesCapped, safeFetchPublicUrl, UrlValidationError } from "../ssrf-guard.js";

/**
 * Web page text extraction for the composer `@网页 URL` context reference.
 *
 * GET /api/fetch-url?url=https://…&maxChars=8000
 * - Public http/https only (SSRF-guarded with DNS & redirect checks), 10s timeout, 2MB streamed byte cap
 * - text/html or text/plain only
 * - Removes script/style/noscript scaffolding, decodes common entities, collapses whitespace
 * - Returns { ok, url, title, text, truncated }
 */
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const code = parseInt(n, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

export function extractReadableText(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()).slice(0, 200) : "";
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|pre|blockquote|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  body = decodeEntities(body);
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((l) => l.length > 0);
  // Collapse consecutive duplicate lines (common in nav-heavy pages)
  const out: string[] = [];
  for (const l of lines) {
    if (out[out.length - 1] !== l) out.push(l);
  }
  return { title, text: out.join("\n") };
}

export function registerUrlFetchRoutes(app: Hono): void {
  app.get("/api/fetch-url", async (c) => {
    const rawUrl = (c.req.query("url") || "").trim();
    const maxParam = c.req.query("maxChars");
    const maxRaw = maxParam && maxParam.trim() ? Number(maxParam) : NaN;
    const maxChars = Number.isFinite(maxRaw) ? Math.max(500, Math.min(40000, Math.floor(maxRaw))) : 8000;
    if (!rawUrl) return c.json({ ok: false, error: "缺少 url 参数" }, 400);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const { response: res, finalUrl } = await safeFetchPublicUrl(rawUrl, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; TedcubFetch/1.0; +https://github.com/DiXuanAoYi/tedcub_fix)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
      });
      if (!res.ok) {
        try {
          await res.body?.cancel();
        } catch {
          // ignore
        }
        return c.json({ ok: false, error: `抓取失败：HTTP ${res.status}` }, 502);
      }
      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      const isHtml = ctype.includes("text/html") || ctype.includes("application/xhtml");
      const isText = ctype.includes("text/plain");
      if (!isHtml && !isText) {
        try {
          await res.body?.cancel();
        } catch {
          // ignore
        }
        return c.json({ ok: false, error: `暂不支持该内容类型：${ctype || "未知"}` }, 415);
      }
      const { buffer, truncated: bodyTruncated } = await readResponseBytesCapped(res, MAX_BODY_BYTES);
      const raw = buffer.toString("utf8");
      const extracted = isHtml ? extractReadableText(raw) : { title: "", text: raw };
      const fullText = extracted.text.trim();
      const truncated = bodyTruncated || fullText.length > maxChars;
      const finalHost = (() => {
        try {
          return new URL(finalUrl).hostname;
        } catch {
          return rawUrl;
        }
      })();
      return c.json({
        ok: true,
        url: finalUrl,
        title: extracted.title || finalHost,
        text: fullText.length > maxChars ? fullText.slice(0, maxChars) : fullText,
        truncated,
      });
    } catch (err) {
      if (err instanceof UrlValidationError) {
        return c.json({ ok: false, error: err.message }, err.status);
      }
      if ((err as Error)?.name === "TypeError" && /Invalid URL/i.test((err as Error)?.message || "")) {
        return c.json({ ok: false, error: "URL 格式无效" }, 400);
      }
      const msg = (err as Error)?.name === "AbortError" ? "抓取超时（10 秒）" : (err as Error)?.message || "抓取失败";
      return c.json({ ok: false, error: msg }, 502);
    } finally {
      clearTimeout(timer);
    }
  });
}
