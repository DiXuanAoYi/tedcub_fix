import type { Context } from "hono";

const BLOCKED_HOSTS = new Set(["169.254.169.254", "metadata.google.internal"]);

function isSafeProxyTarget(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (BLOCKED_HOSTS.has(u.hostname.toLowerCase())) return null;
    return u;
  } catch {
    return null;
  }
}

/**
 * Local-only read-only proxy for Tedcub's Right-Pane Built-in Browser.
 * Strips X-Frame-Options and frame-ancestors CSP headers and injects <base href> so
 * documentation sites (MDN, GitHub, blogs, etc.) render cleanly inside the right pane
 * without spawning external OS browser windows.
 */
export async function handleBuiltInBrowserProxy(c: Context) {
  const rawUrl = (c.req.query("url") || "").trim();
  const target = isSafeProxyTarget(rawUrl);
  if (!target) {
    return c.html(
      `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:24px;color:#475569"><h3>无效的网页地址</h3><p>仅支持 http:// 或 https:// 协议。</p></body>`,
      400,
    );
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const upstream = await fetch(target.toString(), {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
      },
      signal: ctrl.signal,
    });
    clearTimeout(timer);

    const contentType = upstream.headers.get("content-type") || "text/html; charset=utf-8";
    const finalUrl = upstream.url || target.toString();

    if (/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      let html = await upstream.text();
      // Remove frame-busting meta tags if present
      html = html.replace(
        /<meta[^>]+http-equiv=["']?(?:X-Frame-Options|Content-Security-Policy)["']?[^>]*>/gi,
        "",
      );
      const baseTag = `<base href="${finalUrl.replace(/"/g, "&quot;")}" target="_self">`;
      // Intercept link clicks inside proxied page so navigation stays inside Tedcub built-in browser!
      const navBridgeScript = `<script>
        (function(){
          document.addEventListener("click", function(e){
            var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
            if (!a) return;
            var href = a.getAttribute("href") || "";
            if (!href || href.startsWith("#") || href.startsWith("javascript:")) return;
            try {
              var resolved = new URL(href, document.baseURI).href;
              if (/^https?:\\/\\//i.test(resolved)) {
                e.preventDefault();
                window.parent.postMessage({ type: "tedcub:browser-navigate", url: resolved }, "*");
              }
            } catch(_) {}
          }, true);
        })();
      </script>`;
      if (/<head[^>]*>/i.test(html)) {
        html = html.replace(/<head([^>]*)>/i, `<head$1>${baseTag}${navBridgeScript}`);
      } else {
        html = `${baseTag}${navBridgeScript}${html}`;
      }
      return new Response(html, {
        status: upstream.status,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const bytes = await upstream.arrayBuffer();
    return new Response(bytes, {
      status: upstream.status,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch (err) {
    clearTimeout(timer);
    const msg = (err as Error)?.message || "网络连接超时";
    return c.html(
      `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:28px;color:#334155;background:#f8fafc">
        <div style="max-width:520px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:20px">
          <h3 style="margin:0 0 8px;color:#0f172a;font-size:15px">内置浏览器暂时无法加载此页面</h3>
          <p style="margin:0 0 12px;font-size:12.5px;color:#64748b">目标地址：<code>${target.toString().replace(/</g, "&lt;")}</code></p>
          <p style="margin:0;font-size:12px;color:#b91c1c">原因：${msg.replace(/</g, "&lt;")}</p>
          <p style="margin:12px 0 0;font-size:12px;color:#475569">可点击右上角「↗ 新窗口打开」在系统外部浏览器中访问。</p>
        </div>
      </body>`,
      502,
    );
  }
}
