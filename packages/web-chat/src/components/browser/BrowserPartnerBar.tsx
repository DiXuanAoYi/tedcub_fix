import React, { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  BookOpen,
  Bug,
  Camera,
  FileText,
  KeyRound,
  Loader2,
  Highlighter,
  Quote,
  Search,
  Sparkles,
} from "lucide-react";
import type { ChatAttachment } from "../../api";
import { shellBridge } from "../../shell-bridge";
import { detectSiteContextActions } from "../../utils/browser-site-actions";

interface BrowserPartnerBarProps {
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  tabId: string;
  url: string;
  title: string;
  isBlankTab: boolean;
  currentDomain: string | null;
  currentDomainCookieCount: number;
  onNavigate: (url: string) => void;
  onOpenCookiePanel: () => void;
  onCiteToPartner?: (opts: { text: string; attachment?: ChatAttachment }) => void;
  onQuickSearchOpenChange?: (open: boolean) => void;
  bookmarkCount?: number;
  currentBookmarked?: boolean;
  onOpenBookmarks?: () => void;
  onOpenReader?: () => void;
  onAnnotatePage?: () => void;
  onSendDebugPack?: () => void;
}

const SITE_SEARCHES = [
  {
    id: "x_live",
    labelZh: "X 最新",
    labelEn: "X Latest",
    buildUrl: (q: string) => `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query&f=live`,
  },
  {
    id: "x_top",
    labelZh: "X 热门",
    labelEn: "X Top",
    buildUrl: (q: string) => `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query`,
  },
  {
    id: "gh_repo",
    labelZh: "GitHub 仓库",
    labelEn: "GitHub Repos",
    buildUrl: (q: string) => `https://github.com/search?q=${encodeURIComponent(q)}&type=repositories`,
  },
  {
    id: "gh_code",
    labelZh: "GitHub 代码",
    labelEn: "GitHub Code",
    buildUrl: (q: string) => `https://github.com/search?q=${encodeURIComponent(q)}&type=code`,
  },
  {
    id: "hn",
    labelZh: "Hacker News",
    labelEn: "HN",
    buildUrl: (q: string) => `https://hn.algolia.com/?q=${encodeURIComponent(q)}`,
  },
  {
    id: "reddit",
    labelZh: "Reddit",
    labelEn: "Reddit",
    buildUrl: (q: string) => `https://www.reddit.com/search/?q=${encodeURIComponent(q)}`,
  },
  {
    id: "mdn",
    labelZh: "MDN 文档",
    labelEn: "MDN Docs",
    buildUrl: (q: string) => `https://developer.mozilla.org/en-US/search?q=${encodeURIComponent(q)}`,
  },
] as const;

const EXTRACT_SNIPPET_JS = `(function(){
  var main = document.querySelector('main, article, [role="main"]') || document.body;
  var txt = (main ? (main.innerText || main.textContent || '') : '').replace(/\\n{3,}/g, '\\n\\n').trim();
  return { title: document.title || '', url: location.href, excerpt: txt.slice(0, 1800) };
})()`;

export function BrowserPartnerBar({
  isEn,
  isNativeEngine,
  incognito,
  tabId,
  url,
  title,
  isBlankTab,
  currentDomain,
  currentDomainCookieCount,
  onNavigate,
  onOpenCookiePanel,
  onCiteToPartner,
  onQuickSearchOpenChange,
  bookmarkCount = 0,
  currentBookmarked = false,
  onOpenBookmarks,
  onOpenReader,
  onAnnotatePage,
  onSendDebugPack,
}: BrowserPartnerBarProps) {
  const siteActions = detectSiteContextActions(url);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [busyAction, setBusyAction] = useState<"cite" | "shot" | "sum" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const quickRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    onQuickSearchOpenChange?.(quickOpen);
  }, [quickOpen, onQuickSearchOpenChange]);

  useEffect(() => {
    return () => {
      onQuickSearchOpenChange?.(false);
    };
  }, [onQuickSearchOpenChange]);

  useEffect(() => {
    if (!quickOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (quickRef.current && !quickRef.current.contains(e.target as Node)) {
        setQuickOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [quickOpen]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const showLoginHint = (() => {
    if (!isNativeEngine || isBlankTab || !currentDomain) return null;
    if (currentDomainCookieCount > 0) return null;
    if (currentDomain === "x.com" || currentDomain.endsWith(".x.com") || currentDomain === "twitter.com") {
      return {
        labelZh: "未检测到 X 登录 Cookie",
        labelEn: "X login cookie missing",
        loginUrl: "https://x.com/i/flow/login",
      };
    }
    if (currentDomain === "github.com" || currentDomain.endsWith(".github.com")) {
      return {
        labelZh: "未检测到 GitHub 登录 Cookie",
        labelEn: "GitHub login cookie missing",
        loginUrl: "https://github.com/login",
      };
    }
    return null;
  })();

  const extractCurrentExcerpt = async () => {
    if (!isNativeEngine || !shellBridge.browserExecScript) {
      return { title, url, excerpt: "" };
    }
    try {
      const res = await shellBridge.browserExecScript({ tabId, script: EXTRACT_SNIPPET_JS });
      const r = (res?.result || {}) as { title?: string; url?: string; excerpt?: string };
      return {
        title: r.title || title || url,
        url: r.url || url,
        excerpt: typeof r.excerpt === "string" ? r.excerpt.trim() : "",
      };
    } catch {
      return { title, url, excerpt: "" };
    }
  };

  const handleCitePage = async () => {
    if (!onCiteToPartner || isBlankTab) return;
    setBusyAction("cite");
    try {
      const info = await extractCurrentExcerpt();
      const snippet = info.excerpt
        ? `参考网页：${info.title}\n${info.url}\n\n> ${info.excerpt.slice(0, 700).replace(/\n/g, "\n> ")}`
        : `参考网页：[${info.title || info.url}](${info.url})`;
      onCiteToPartner({ text: snippet });
      setToast(isEn ? "Cited to composer" : "已引用到输入框");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSummarizePage = async () => {
    if (!onCiteToPartner || isBlankTab) return;
    setBusyAction("sum");
    try {
      const info = await extractCurrentExcerpt();
      const prompt = info.excerpt
        ? `请总结以下网页的核心要点与关键结论：\n\n标题：${info.title}\n链接：${info.url}\n\n正文摘录：\n${info.excerpt}`
        : `请读取并总结这个网页的核心要点（可直接使用 tedcub_builtin_browser）：${info.url}`;
      onCiteToPartner({ text: prompt });
      setToast(isEn ? "Summary prompt ready" : "已填入总结指令");
    } finally {
      setBusyAction(null);
    }
  };

  const handleScreenshotToPartner = async () => {
    if (!onCiteToPartner || isBlankTab) return;
    if (!isNativeEngine || !shellBridge.browserCaptureScreenshot) {
      setToast(isEn ? "Requires native desktop engine" : "需桌面原生内核");
      return;
    }
    setBusyAction("shot");
    try {
      const shot = await shellBridge.browserCaptureScreenshot({ tabId });
      if (!shot?.dataUrl) {
        setToast(isEn ? "Screenshot failed" : "截图失败");
        return;
      }
      const saveRes = await fetch("/api/builtin-browser/save-screenshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: shot.dataUrl, prefix: "browser" }),
      });
      const saved = (await saveRes.json()) as {
        ok?: boolean;
        filePath?: string;
        bytes?: number;
      };
      if (!saved.ok || !saved.filePath) {
        setToast(isEn ? "Save failed" : "保存截图失败");
        return;
      }
      const fileName = saved.filePath.split(/[/\\]/).pop() || "screenshot.png";
      onCiteToPartner({
        text: `内置浏览器当前页面截图（${shot.title || title || url}，${shot.url || url}）：`,
        attachment: {
          id: `bshot_${Date.now()}`,
          name: fileName,
          mimeType: "image/png",
          size: saved.bytes || 0,
          kind: "image",
          localPath: saved.filePath,
          url: `/api/artifacts/raw?path=${encodeURIComponent(saved.filePath)}`,
        },
      });
      setToast(isEn ? "Screenshot attached" : "截图已发往输入框");
    } catch {
      setToast(isEn ? "Screenshot failed" : "截图失败");
    } finally {
      setBusyAction(null);
    }
  };

  const btnCls = incognito
    ? "border-slate-600 bg-slate-700/70 text-slate-100 hover:bg-slate-600"
    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-950";

  return (
    <div
      className={`relative z-10 flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2.5 py-1 text-[10.5px] ${
        incognito
          ? "border-slate-700 bg-slate-800/90 text-slate-200"
          : "border-slate-200/70 bg-slate-50/90 text-slate-600"
      }`}
    >
      {/* Quick Site Search Popover */}
      <div className="relative" ref={quickRef}>
        <button
          type="button"
          onClick={() => setQuickOpen((v) => !v)}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${btnCls}`}
        >
          <Search className="h-3 w-3" />
          <span>{isEn ? "Quick Search" : "快捷搜"}</span>
        </button>

        {quickOpen && (
          <div className="absolute top-full left-0 z-50 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-2.5 text-slate-800 shadow-lg">
            <input
              type="text"
              autoFocus
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && quickQuery.trim()) {
                  onNavigate(SITE_SEARCHES[0].buildUrl(quickQuery.trim()));
                  setQuickOpen(false);
                }
              }}
              placeholder={isEn ? "Keywords…" : "输入关键词后点站点…"}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11.5px] outline-none focus:border-slate-400 focus:bg-white"
            />
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {SITE_SEARCHES.map((site) => (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => {
                    const q = quickQuery.trim() || "AI agent";
                    onNavigate(site.buildUrl(q));
                    setQuickOpen(false);
                  }}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-left text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {isEn ? site.labelEn : site.labelZh}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* One-click feed to partner */}
      {onCiteToPartner && !isBlankTab && (
        <>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleCitePage()}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition disabled:opacity-50 ${btnCls}`}
            title={isEn ? "Insert page link & excerpt into chat composer" : "提取当前页标题、链接与正文摘录到输入框"}
          >
            {busyAction === "cite" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Quote className="h-3 w-3" />
            )}
            <span>{isEn ? "Cite" : "引用当前页"}</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleScreenshotToPartner()}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition disabled:opacity-50 ${btnCls}`}
            title={isEn ? "Capture native WebView screenshot and attach to chat" : "截取原生画面并作为图片附件发送到输入框"}
          >
            {busyAction === "shot" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Camera className="h-3 w-3" />
            )}
            <span>{isEn ? "Screenshot" : "截图发给搭档"}</span>
          </button>

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleSummarizePage()}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition disabled:opacity-50 ${btnCls}`}
            title={isEn ? "Prepare summarize prompt for current page" : "生成总结当前网页的提示词到输入框"}
          >
            {busyAction === "sum" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <FileText className="h-3 w-3" />
            )}
            <span>{isEn ? "Summarize" : "总结此页"}</span>
          </button>

          {onOpenBookmarks && (
            <button
              type="button"
              onClick={onOpenBookmarks}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${
                currentBookmarked
                  ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                  : btnCls
              }`}
              title={isEn ? "Open Bookmarks Manager" : "打开收藏管理"}
            >
              <Bookmark className={`h-3 w-3 ${currentBookmarked ? "fill-amber-400 text-amber-500" : ""}`} />
              <span>{isEn ? "Bookmarks" : "收藏"}</span>
              {bookmarkCount > 0 && (
                <span className="rounded-full bg-slate-200/80 px-1 text-[9.5px] font-semibold text-slate-600">
                  {bookmarkCount}
                </span>
              )}
            </button>
          )}

          {onOpenReader && (
            <button
              type="button"
              onClick={onOpenReader}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${btnCls}`}
              title={isEn ? "Reader Mode & Markdown Clipper" : "阅读模式与正文 Markdown 剪藏"}
            >
              <BookOpen className="h-3 w-3" />
              <span>{isEn ? "Reader" : "阅读"}</span>
            </button>
          )}

          {isNativeEngine && onAnnotatePage && (
            <button
              type="button"
              onClick={onAnnotatePage}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${btnCls}`}
              title={isEn ? "Screenshot & Annotate with DOM Probe" : "截取画面进入视觉标注工作室"}
            >
              <Highlighter className="h-3 w-3" />
              <span>{isEn ? "Annotate" : "标注"}</span>
            </button>
          )}

          {isNativeEngine && onSendDebugPack && (
            <button
              type="button"
              onClick={onSendDebugPack}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${btnCls}`}
              title={isEn ? "Pack page screenshot + console/network diagnostics to chat" : "打包当前页诊断信息发给搭档排查"}
            >
              <Bug className="h-3 w-3" />
              <span>{isEn ? "Debug" : "体检"}</span>
            </button>
          )}

          {siteActions.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() =>
                onCiteToPartner({
                  text: isEn ? act.promptEn(url, title) : act.promptZh(url, title),
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 transition hover:bg-indigo-100"
            >
              <Sparkles className="h-2.5 w-2.5" />
              <span>{isEn ? act.labelEn : act.labelZh}</span>
            </button>
          ))}
        </>
      )}

      {isNativeEngine && (
        <span
          className="ml-auto hidden items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 sm:inline-flex"
          title={isEn ? "Agents can inspect & control this built-in browser via tedcub_builtin_browser" : "右侧搭档可通过 tedcub_builtin_browser 直接读写与操控本浏览器"}
        >
          <Sparkles className="h-2.5 w-2.5" />
          {isEn ? "Agent Ready" : "人机共驾已就绪"}
        </span>
      )}

      {showLoginHint && (
        <div className="flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] text-amber-800">
          <KeyRound className="h-3 w-3 shrink-0 text-amber-600" />
          <span>{isEn ? showLoginHint.labelEn : showLoginHint.labelZh}</span>
          <button
            type="button"
            onClick={onOpenCookiePanel}
            className="font-semibold underline underline-offset-2 hover:text-amber-950"
          >
            {isEn ? "Import Cookie" : "导入 Cookie"}
          </button>
          <button
            type="button"
            onClick={() => onNavigate(showLoginHint.loginUrl)}
            className="font-semibold underline underline-offset-2 hover:text-amber-950"
          >
            {isEn ? "Login" : "去登录"}
          </button>
        </div>
      )}

      {toast && (
        <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-white">
          {toast}
        </span>
      )}
    </div>
  );
}
