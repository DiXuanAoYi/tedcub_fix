import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  RefreshCw,
  Shield,
} from "lucide-react";

interface BrowserPaneTabProps {
  initialUrl?: string;
  isEn?: boolean;
  onUrlChange?: (url: string) => void;
}

function normalizeBrowserInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "https://developer.mozilla.org";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function BrowserPaneTab({
  initialUrl,
  isEn = false,
  onUrlChange,
}: BrowserPaneTabProps) {
  const startUrl = normalizeBrowserInput(initialUrl || "https://developer.mozilla.org");
  const [history, setHistory] = useState<string[]>([startUrl]);
  const [histIdx, setHistIdx] = useState(0);
  const [inputVal, setInputVal] = useState(startUrl);
  const [useProxy, setUseProxy] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  const currentUrl = history[histIdx] || startUrl;

  useEffect(() => {
    if (!initialUrl) return;
    const normalized = normalizeBrowserInput(initialUrl);
    if (normalized === currentUrl) return;
    setHistory((prev) => [...prev.slice(0, histIdx + 1), normalized]);
    setHistIdx((i) => i + 1);
    setInputVal(normalized);
  }, [initialUrl]);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Keep link clicks inside proxied pages navigating in THIS built-in browser tab!
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || ev.source !== iframeRef.current.contentWindow) {
        return;
      }
      if (ev.data && ev.data.type === "tedcub:browser-navigate" && typeof ev.data.url === "string") {
        try {
          const parsed = new URL(ev.data.url);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
          const host = parsed.hostname.toLowerCase();
          if (
            host === "localhost" ||
            host === "127.0.0.1" ||
            host === "::1" ||
            host === "[::1]" ||
            parsed.host.toLowerCase() === window.location.host.toLowerCase()
          ) {
            return;
          }
        } catch {
          return;
        }
        navigateTo(ev.data.url);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [histIdx, history]);

  const navigateTo = (raw: string) => {
    const target = normalizeBrowserInput(raw);
    setHistory((prev) => [...prev.slice(0, histIdx + 1), target]);
    setHistIdx((i) => i + 1);
    setInputVal(target);
    onUrlChange?.(target);
  };

  const canBack = histIdx > 0;
  const canForward = histIdx < history.length - 1;

  let isLocalOrigin = false;
  let isTedcubSelfOrigin = false;
  try {
    const parsed = new URL(currentUrl);
    const host = parsed.hostname.toLowerCase();
    isLocalOrigin =
      host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
    isTedcubSelfOrigin =
      typeof window !== "undefined" &&
      parsed.host.toLowerCase() === window.location.host.toLowerCase();
  } catch {
    isLocalOrigin = false;
    isTedcubSelfOrigin = false;
  }

  const shouldUseProxy = useProxy && !isLocalOrigin;
  const iframeSrc = shouldUseProxy
    ? `/api/browser/proxy?url=${encodeURIComponent(currentUrl)}&_r=${reloadNonce}`
    : currentUrl;
  // Never grant allow-same-origin to proxied responses or Tedcub's own origin.
  const iframeSandbox =
    shouldUseProxy || isTedcubSelfOrigin
      ? "allow-scripts allow-forms allow-popups"
      : "allow-scripts allow-forms allow-popups allow-same-origin";

  useEffect(() => {
    setIsLoading(true);
  }, [iframeSrc, reloadNonce]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100/70">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200/80 bg-white px-2.5 py-2 text-[11.5px]">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!canBack}
            onClick={() => {
              if (!canBack) return;
              const next = histIdx - 1;
              setHistIdx(next);
              setInputVal(history[next]);
              onUrlChange?.(history[next]);
            }}
            className="rounded-md p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            title={isEn ? "Back" : "后退"}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canForward}
            onClick={() => {
              if (!canForward) return;
              const next = histIdx + 1;
              setHistIdx(next);
              setInputVal(history[next]);
              onUrlChange?.(history[next]);
            }}
            className="rounded-md p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
            title={isEn ? "Forward" : "前进"}
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="rounded-md p-1 text-slate-600 hover:bg-slate-100"
            title={isEn ? "Reload" : "刷新"}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin text-emerald-600" : ""}`} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigateTo(inputVal);
          }}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2 py-1 focus-within:border-slate-400 focus-within:bg-white"
        >
          <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder={isEn ? "Enter URL or search…" : "输入网址或关键词回车打开…"}
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-slate-800 outline-none"
          />
        </form>

        <button
          type="button"
          onClick={() => setUseProxy((v) => !v)}
          title={
            useProxy
              ? isEn
                ? "Embed proxy ON (strips frame-blocking headers; use New Window if a site needs full cookies/login)"
                : "防白屏代理已开启（绕过禁止嵌入头；若复杂站点需登录态/完整脚本，请点右侧「新窗口打开」）"
              : isEn
                ? "Direct mode (full origin support; switch back to Embed Proxy if blocked/blank)"
                : "当前为直连模式（支持同源脚本与登录态；如遇禁止嵌入或白屏请点此切回防白屏代理）"
          }
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
            useProxy
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
          }`}
        >
          <Shield className="h-3 w-3" />
          <span>{useProxy ? (isEn ? "Embed Proxy" : "防白屏代理") : isEn ? "Direct" : "直连"}</span>
        </button>

        {/* ONLY explicit click here opens an external browser window */}
        <a
          href={currentUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-950"
          title={isEn ? "Open in system external browser window" : "在外部独立浏览器窗口中打开"}
        >
          <ExternalLink className="h-3 w-3" />
          <span>{isEn ? "New Window" : "新窗口打开"}</span>
        </a>
      </div>

      <div className="relative flex-1 overflow-hidden p-1.5">
        {isLoading && (
          <div className="pointer-events-none absolute top-1.5 right-1.5 left-1.5 z-10 h-0.5 overflow-hidden rounded-full bg-emerald-100">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-emerald-500/80" />
          </div>
        )}
        <iframe
          ref={iframeRef}
          key={`${iframeSrc}:${reloadNonce}`}
          title="Tedcub Built-in Browser"
          src={iframeSrc}
          sandbox={iframeSandbox}
          onLoad={() => setIsLoading(false)}
          className="h-full w-full rounded-lg border border-slate-200/80 bg-white shadow-xs"
        />
      </div>
    </div>
  );
}
