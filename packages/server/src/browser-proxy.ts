import type { Context } from "hono";
import { readResponseBytesCapped, safeFetchPublicUrl, UrlValidationError } from "./ssrf-guard.js";

const MAX_PROXY_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB cap to prevent OOM

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function decodeHtmlBuffer(buffer: Buffer, contentType: string): string {
  const m = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType);
  const rawCharset = m ? m[1].trim().toLowerCase() : "utf-8";
  const charset = rawCharset === "gb2312" ? "gbk" : rawCharset;
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return buffer.toString("utf8");
  }
}

export function rewriteProxiedHtml(rawHtml: string, finalUrl: string, parentOrigin: string): string {
  // Remove frame-busting / CSP / auto-refresh meta tags if present
  let html = rawHtml.replace(
    /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?(?:X-Frame-Options|Content-Security-Policy|Content-Security-Policy-Report-Only|Refresh)["']?[^>]*>/gi,
    "",
  );
  const baseTag = `<base href="${escapeHtml(finalUrl)}" target="_self">`;
  // Safe opaque-origin compatibility shim + in-pane navigation bridge.
  // Prevents SPAs from blank-screening on SecurityError when reading storage/history inside a sandboxed iframe.
  const navBridgeScript = `<script>
    (function(){
      var targetOrigin = ${JSON.stringify(parentOrigin)};
      function makeMemoryStorage(){
        var map = Object.create(null);
        return {
          get length(){ return Object.keys(map).length; },
          key: function(i){ var keys = Object.keys(map); return i >= 0 && i < keys.length ? keys[i] : null; },
          getItem: function(k){ var key = String(k); return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null; },
          setItem: function(k, v){ map[String(k)] = String(v); },
          removeItem: function(k){ delete map[String(k)]; },
          clear: function(){ map = Object.create(null); }
        };
      }
      ["localStorage", "sessionStorage"].forEach(function(name){
        try {
          var s = window[name];
          var probe = "__tedcub_probe__";
          s.setItem(probe, "1");
          s.removeItem(probe);
        } catch (_) {
          try {
            Object.defineProperty(window, name, { value: makeMemoryStorage(), configurable: true });
          } catch (__) {}
        }
      });
      try {
        var origPush = history.pushState.bind(history);
        var origReplace = history.replaceState.bind(history);
        history.pushState = function(){ try { return origPush.apply(history, arguments); } catch (_) {} };
        history.replaceState = function(){ try { return origReplace.apply(history, arguments); } catch (_) {} };
      } catch (_) {}
      function requestNavigate(href, ctrlClick){
        try {
          var resolved = new URL(href, document.baseURI).href;
          if (/^https?:\\/\\//i.test(resolved)) {
            var payload = ctrlClick
              ? { type: "tedcub:browser-nav", url: resolved, ctrlClick: true }
              : { type: "tedcub:browser-nav", url: resolved };
            window.parent.postMessage(payload, targetOrigin);
            return true;
          }
        } catch (_) {}
        return false;
      }
      try {
        var origOpen = window.open;
        window.open = function(url){
          if (typeof url === "string" && requestNavigate(url, false)) return null;
          return origOpen ? origOpen.apply(window, arguments) : null;
        };
      } catch (_) {}
      document.addEventListener("click", function(e){
        if (e.shiftKey || e.altKey || e.button !== 0) return;
        var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
        if (!a || a.hasAttribute("download")) return;
        var href = a.getAttribute("href") || "";
        if (!href || href.startsWith("#") || /^javascript:/i.test(href) || /^mailto:/i.test(href) || /^tel:/i.test(href)) return;
        var isCtrlClick = !!(e.ctrlKey || e.metaKey);
        if (requestNavigate(a.href || href, isCtrlClick)) {
          e.preventDefault();
        }
      }, true);
    })();
  </script>`;
  const injection = `${baseTag}${navBridgeScript}`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, (_match, attrs) => `<head${attrs}>${injection}`);
  } else {
    html = `${injection}${html}`;
  }
  return html;
}

/**
 * Local-only read-only proxy for Tedcub's Right-Pane Built-in Browser.
 * Enforces strict SSRF protection, response body caps, and a sandboxed CSP so
 * proxied third-party pages cannot access Tedcub's local APIs or same-origin storage.
 */
export async function handleBuiltInBrowserProxy(c: Context) {
  const rawUrl = (c.req.query("url") || "").trim();
  if (!rawUrl) {
    return c.html(
      `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:24px;color:#475569"><h3>无效的网页地址</h3><p>仅支持公网 http:// 或 https:// 协议。</p></body>`,
      400,
    );
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const { response: upstream, finalUrl } = await safeFetchPublicUrl(rawUrl, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
      signal: ctrl.signal,
    });

    const contentType = upstream.headers.get("content-type") || "text/html; charset=utf-8";
    const { buffer } = await readResponseBytesCapped(upstream, MAX_PROXY_BODY_BYTES);

    if (/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      const reqHost = c.req.header("host") || "";
      const reqProto = c.req.header("x-forwarded-proto") || "http";
      const parentOrigin = reqHost ? `${reqProto}://${reqHost}` : "*";
      const html = rewriteProxiedHtml(decodeHtmlBuffer(buffer, contentType), finalUrl, parentOrigin);
      return new Response(html, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          // Opaque sandbox origin: blocks same-origin access to Tedcub APIs/cookies/localStorage
          "Content-Security-Policy": "sandbox allow-scripts allow-forms",
        },
      });
    }

    return new Response(new Uint8Array(buffer), {
      status: upstream.status,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=60",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (err) {
    const status = err instanceof UrlValidationError ? err.status : 502;
    const msg = (err as Error)?.name === "AbortError" ? "网络连接超时（15 秒）" : (err as Error)?.message || "网络连接超时";
    return c.html(
      `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:28px;color:#334155;background:#f8fafc">
        <div style="max-width:520px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px">
          <h3 style="margin:0 0 8px;color:#0f172a;font-size:15px">内置浏览器暂时无法加载此页面</h3>
          <p style="margin:0 0 12px;font-size:12.5px;color:#64748b">目标地址：<code style="word-break:break-all">${escapeHtml(rawUrl)}</code></p>
          <p style="margin:0;font-size:12px;color:#b91c1c">原因：${escapeHtml(msg)}</p>
          <p style="margin:12px 0 0;font-size:12px;color:#475569">可尝试切换顶部「防白屏代理 / 直连」或点击右上角「↗ 新窗口打开」在系统外部浏览器中访问。</p>
        </div>
      </body>`,
      status,
    );
  } finally {
    clearTimeout(timer);
  }
}
