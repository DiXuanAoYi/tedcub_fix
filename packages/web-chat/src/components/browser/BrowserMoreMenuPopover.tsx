import React, { useState } from "react";
import {
  Bookmark,
  BookOpen,
  Bug,
  Camera,
  Code2,
  Columns2,
  ExternalLink,
  FileText,
  Highlighter,
  Loader2,
  Moon,
  MoreHorizontal,
  Puzzle,
  Quote,
  Rows2,
  Search,
  Settings,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import { detectSiteContextActions } from "../../utils/browser-site-actions";
import type { BrowserSplitLayout } from "../../utils/browser-tabs";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

const SITE_SEARCHES = [
  {
    id: "x_live",
    labelZh: "X 最新",
    labelEn: "X Latest",
    buildUrl: (q: string) =>
      `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query&f=live`,
  },
  {
    id: "x_top",
    labelZh: "X 热门",
    labelEn: "X Top",
    buildUrl: (q: string) =>
      `https://x.com/search?q=${encodeURIComponent(q)}&src=typed_query`,
  },
  {
    id: "gh_repo",
    labelZh: "GitHub 仓库",
    labelEn: "GitHub Repos",
    buildUrl: (q: string) =>
      `https://github.com/search?q=${encodeURIComponent(q)}&type=repositories`,
  },
  {
    id: "gh_code",
    labelZh: "GitHub 代码",
    labelEn: "GitHub Code",
    buildUrl: (q: string) =>
      `https://github.com/search?q=${encodeURIComponent(q)}&type=code`,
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
    buildUrl: (q: string) =>
      `https://developer.mozilla.org/en-US/search?q=${encodeURIComponent(q)}`,
  },
] as const;

export interface BrowserMoreMenuPopoverProps {
  open: boolean;
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  url: string;
  title: string;
  isBlankTab: boolean;
  splitLayout: BrowserSplitLayout;
  tabCount: number;
  bookmarkCount: number;
  extensionCount: number;
  useProxy: boolean;
  busyAction: "cite" | "shot" | "sum" | "annotate" | "debug" | null;
  canCiteToPartner: boolean;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: (url: string) => void;
  onCitePage: () => void;
  onScreenshotToPartner: () => void;
  onSummarizePage: () => void;
  onOpenReader: () => void;
  onAnnotatePage: () => void;
  onSendDebugPack: () => void;
  onTriggerSitePrompt: (text: string) => void;
  onSetSplitLayout: (layout: BrowserSplitLayout) => void;
  onOpenExtensions: () => void;
  onSleepAllBackground: () => void;
  onOpenDevTools: () => void;
  onToggleUseProxy: () => void;
  onOpenBookmarks: () => void;
  onOpenSettings: () => void;
}

export function BrowserMoreMenuPopover({
  open,
  isEn,
  isNativeEngine,
  incognito,
  url,
  title,
  isBlankTab,
  splitLayout,
  tabCount,
  bookmarkCount,
  extensionCount,
  useProxy,
  busyAction,
  canCiteToPartner,
  popoverRef,
  onToggle,
  onClose,
  onNavigate,
  onCitePage,
  onScreenshotToPartner,
  onSummarizePage,
  onOpenReader,
  onAnnotatePage,
  onSendDebugPack,
  onTriggerSitePrompt,
  onSetSplitLayout,
  onOpenExtensions,
  onSleepAllBackground,
  onOpenDevTools,
  onToggleUseProxy,
  onOpenBookmarks,
  onOpenSettings,
}: BrowserMoreMenuPopoverProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const siteActions = detectSiteContextActions(url);
  const hoverIntent = useHoverIntentPopover(open, onClose);

  const itemCls = `flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
    incognito
      ? "text-slate-100 hover:bg-slate-700/80 disabled:hover:bg-transparent"
      : "text-slate-700 hover:bg-slate-100 disabled:hover:bg-transparent"
  }`;

  const groupLabelCls = `px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-wide uppercase ${
    incognito ? "text-slate-400" : "text-slate-400"
  }`;

  return (
    <div
      ref={popoverRef}
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
      className="relative shrink-0"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={isEn ? "More tools, AI actions & settings" : "更多工具、AI 协作与设置"}
        aria-label={isEn ? "More menu" : "更多菜单"}
        className={`inline-flex h-[26px] w-[26px] items-center justify-center rounded-md border transition ${
          open
            ? incognito
              ? "border-amber-400/70 bg-slate-700 text-amber-200"
              : "border-indigo-300 bg-indigo-50 text-indigo-700"
            : incognito
              ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700 hover:text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[95] pt-1.5">
        <div
          role="menu"
          aria-label={isEn ? "Browser more menu" : "浏览器更多菜单"}
          className={`flex max-h-[75vh] w-[308px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border shadow-xl ${
            incognito
              ? "border-slate-700 bg-slate-800 text-slate-100"
              : "border-slate-200 bg-white text-slate-800"
          }`}
        >
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {/* Group 1: AI Collaboration & Page Content */}
            <div className={groupLabelCls}>
              {isEn ? "AI & Page Content" : "AI 协作与页面内容"}
            </div>

            {/* Expandable Quick Search */}
            <button
              type="button"
              onClick={() => setQuickOpen((v) => !v)}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-indigo-500" />
                <span>{isEn ? "Quick Site Search" : "快捷搜"}</span>
              </span>
              <span className="text-[10px] text-slate-400">
                {quickOpen ? (isEn ? "Hide" : "收起") : "X / GH / MDN"}
              </span>
            </button>

            {quickOpen && (
              <div
                className={`mx-1.5 my-1 rounded-lg border p-2 ${
                  incognito
                    ? "border-slate-700 bg-slate-900/70"
                    : "border-slate-200 bg-slate-50/90"
                }`}
              >
                <input
                  type="text"
                  autoFocus
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && quickQuery.trim()) {
                      onNavigate(SITE_SEARCHES[0].buildUrl(quickQuery.trim()));
                      setQuickOpen(false);
                      onClose();
                    }
                  }}
                  placeholder={isEn ? "Keywords…" : "输入关键词后点站点…"}
                  className={`w-full rounded-md border px-2 py-1 text-[11px] outline-none ${
                    incognito
                      ? "border-slate-600 bg-slate-800 text-slate-100 focus:border-amber-400"
                      : "border-slate-200 bg-white text-slate-800 focus:border-indigo-400"
                  }`}
                />
                <div className="mt-1.5 grid grid-cols-2 gap-1">
                  {SITE_SEARCHES.map((site) => (
                    <button
                      key={site.id}
                      type="button"
                      onClick={() => {
                        const q = quickQuery.trim() || "AI agent";
                        onNavigate(site.buildUrl(q));
                        setQuickOpen(false);
                        onClose();
                      }}
                      className={`rounded border px-1.5 py-1 text-left text-[10.5px] font-medium transition ${
                        incognito
                          ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                      }`}
                    >
                      {isEn ? site.labelEn : site.labelZh}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!canCiteToPartner || isBlankTab || busyAction !== null}
              onClick={() => {
                onCitePage();
                onClose();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                {busyAction === "cite" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                ) : (
                  <Quote className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{isEn ? "Cite Page & Excerpt" : "引用当前页"}</span>
              </span>
            </button>

            <button
              type="button"
              disabled={!canCiteToPartner || isBlankTab || busyAction !== null}
              onClick={() => {
                onScreenshotToPartner();
                onClose();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                {busyAction === "shot" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                ) : (
                  <Camera className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{isEn ? "Screenshot to Chat" : "截图发给搭档"}</span>
              </span>
            </button>

            <button
              type="button"
              disabled={!canCiteToPartner || isBlankTab || busyAction !== null}
              onClick={() => {
                onSummarizePage();
                onClose();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                {busyAction === "sum" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                ) : (
                  <FileText className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{isEn ? "Summarize This Page" : "总结此页"}</span>
              </span>
            </button>

            <button
              type="button"
              disabled={isBlankTab}
              onClick={() => {
                onClose();
                onOpenReader();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <BookOpen className="h-3.5 w-3.5 text-slate-400" />
                <span>{isEn ? "Reader Mode & Clipper" : "阅读模式"}</span>
              </span>
            </button>

            <button
              type="button"
              disabled={!isNativeEngine || isBlankTab || busyAction !== null}
              title={
                !isNativeEngine
                  ? isEn
                    ? "Requires native desktop engine"
                    : "需桌面原生内核"
                  : undefined
              }
              onClick={() => {
                onClose();
                onAnnotatePage();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                {busyAction === "annotate" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
                ) : (
                  <Highlighter className="h-3.5 w-3.5 text-amber-500" />
                )}
                <span>{isEn ? "Visual Annotation Studio" : "视觉标注"}</span>
              </span>
              {!isNativeEngine && (
                <span className="text-[9.5px] text-slate-400">
                  {isEn ? "Native" : "原生"}
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={isBlankTab || busyAction !== null}
              onClick={() => {
                onSendDebugPack();
                onClose();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                {busyAction === "debug" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                ) : (
                  <Bug className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>{isEn ? "Page Health Diagnostics" : "页面体检"}</span>
              </span>
            </button>

            {canCiteToPartner &&
              siteActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => {
                    onTriggerSitePrompt(
                      isEn ? act.promptEn(url, title) : act.promptZh(url, title),
                    );
                    onClose();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-medium text-indigo-600 transition hover:bg-indigo-50"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>{isEn ? act.labelEn : act.labelZh}</span>
                </button>
              ))}

            <div
              className={`my-1.5 border-t ${incognito ? "border-slate-700" : "border-slate-100"}`}
            />

            {/* Group 2: Browser Enhancements & Debugging */}
            <div className={groupLabelCls}>
              {isEn ? "Browser & Debugging" : "浏览器增强与调试"}
            </div>

            <div className="px-2 py-1">
              <div className="mb-1 text-[10.5px] text-slate-500">
                {isEn ? "Split View Layout" : "分屏模式切换"}
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onSetSplitLayout("horizontal");
                    onClose();
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md border py-1 text-[10.5px] font-medium transition ${
                    splitLayout === "horizontal"
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                      : incognito
                        ? "border-slate-600 bg-slate-700/60 text-slate-200 hover:bg-slate-700"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  <span>{isEn ? "Side" : "左右"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSetSplitLayout("vertical");
                    onClose();
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md border py-1 text-[10.5px] font-medium transition ${
                    splitLayout === "vertical"
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                      : incognito
                        ? "border-slate-600 bg-slate-700/60 text-slate-200 hover:bg-slate-700"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <Rows2 className="h-3 w-3" />
                  <span>{isEn ? "Stack" : "上下"}</span>
                </button>
                <button
                  type="button"
                  disabled={splitLayout === "none"}
                  onClick={() => {
                    onSetSplitLayout("none");
                    onClose();
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md border py-1 text-[10.5px] font-medium transition disabled:opacity-40 ${
                    splitLayout === "none"
                      ? "border-slate-200 bg-slate-100 text-slate-500"
                      : incognito
                        ? "border-slate-600 bg-slate-700/60 text-slate-200 hover:bg-slate-700"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-rose-50 hover:text-rose-600"
                  }`}
                >
                  <X className="h-3 w-3" />
                  <span>{isEn ? "Off" : "关闭"}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenExtensions();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Puzzle className="h-3.5 w-3.5 text-violet-500" />
                <span>{isEn ? "Extensions Manager" : "插件扩展管理"}</span>
              </span>
              {extensionCount > 0 && (
                <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-500">
                  {extensionCount}
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={tabCount <= 1}
              onClick={() => {
                onSleepAllBackground();
                onClose();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Moon className="h-3.5 w-3.5 text-indigo-500" />
                <span>{isEn ? "Sleep All Background Tabs" : "休眠全部后台标签"}</span>
              </span>
            </button>

            {isNativeEngine && (
              <button
                type="button"
                disabled={isBlankTab}
                onClick={() => {
                  onOpenDevTools();
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Code2 className="h-3.5 w-3.5 text-slate-400" />
                  <span>{isEn ? "Open DevTools" : "打开开发者工具 (DevTools)"}</span>
                </span>
              </button>
            )}

            {!isBlankTab && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onClose}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  <span>{isEn ? "Open in External Window" : "新窗口打开"}</span>
                </span>
              </a>
            )}

            {!isNativeEngine && (
              <button
                type="button"
                onClick={() => {
                  onToggleUseProxy();
                  onClose();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Shield className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {useProxy
                      ? isEn
                        ? "Embed Proxy: ON (Switch Direct)"
                        : "防白屏代理：已开启（切直连）"
                      : isEn
                        ? "Direct Mode (Switch Proxy)"
                        : "直连模式（切防白屏代理）"}
                  </span>
                </span>
              </button>
            )}

            <div
              className={`my-1.5 border-t ${incognito ? "border-slate-700" : "border-slate-100"}`}
            />

            {/* Group 3: Bookmarks & Preferences */}
            <div className={groupLabelCls}>
              {isEn ? "Bookmarks & Settings" : "收藏与偏好设置"}
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenBookmarks();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Bookmark className="h-3.5 w-3.5 text-amber-500" />
                <span>{isEn ? "Bookmarks Manager" : "收藏管理器"}</span>
              </span>
              {bookmarkCount > 0 && (
                <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-500">
                  {bookmarkCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <Settings className="h-3.5 w-3.5 text-slate-500" />
                <span>{isEn ? "Built-in Browser Settings" : "内置浏览器设置"}</span>
              </span>
            </button>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
