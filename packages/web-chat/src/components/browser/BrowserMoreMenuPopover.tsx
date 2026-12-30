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
  MousePointerClick,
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
import {
  loadBrowserSettings,
  updateBrowserSettings,
  type BilingualTranslateEngine,
  type BilingualTranslateMode,
  type BilingualTranslateStyle,
} from "../../utils/browser-settings";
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
  selectedTabCount?: number;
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
  onPickElement: () => void;
  onSendDebugPack: () => void;
  onTriggerSitePrompt: (text: string) => void;
  onSetSplitLayout: (layout: BrowserSplitLayout) => void;
  onOpenExtensions: () => void;
  onSleepAllBackground: () => void;
  onOpenDevTools: () => void;
  onOpenExternalBrowser: () => void;
  onToggleUseProxy: () => void;
  onOpenBookmarks: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette?: () => void;
  onOpenPowerStudio?: (tab?: string) => void;
  onToggleBilingualTranslate?: () => void;
  onTriggerVideoPip?: () => void;
  onExportMarkdown?: () => void;
  onExportPdf?: () => void;
  onSaveReadLater?: () => void;
  adblockBlockedCount?: number;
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
  selectedTabCount = 0,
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
  onPickElement,
  onSendDebugPack,
  onTriggerSitePrompt,
  onSetSplitLayout,
  onOpenExtensions,
  onSleepAllBackground,
  onOpenDevTools,
  onOpenExternalBrowser,
  onToggleUseProxy,
  onOpenBookmarks,
  onOpenSettings,
  onOpenCommandPalette,
  onOpenPowerStudio,
  onToggleBilingualTranslate,
  onTriggerVideoPip,
  onExportMarkdown,
  onExportPdf,
  onSaveReadLater,
  adblockBlockedCount = 0,
}: BrowserMoreMenuPopoverProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [translateCfgOpen, setTranslateCfgOpen] = useState(false);
  const [trSettings, setTrSettings] = useState(() => loadBrowserSettings());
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
          data-tedcub-cutout="true"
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
                  : isEn
                    ? "Pick any element on page, add comment and send to chat"
                    : "在页面上点选任意元素，写评论并添加到对话"
              }
              onClick={() => {
                onClose();
                onPickElement();
              }}
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <MousePointerClick className="h-3.5 w-3.5 text-indigo-500" />
                <span>{isEn ? "Select Element" : "选择元素"}</span>
              </span>
              {!isNativeEngine && (
                <span className="text-[9.5px] text-slate-400">
                  {isEn ? "Native" : "原生"}
                </span>
              )}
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

            {(!isBlankTab || selectedTabCount > 0) && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenExternalBrowser();
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    {selectedTabCount > 1
                      ? isEn
                        ? `Open ${selectedTabCount} Selected in External Browser`
                        : `在外部浏览器打开选中标签 (${selectedTabCount})`
                      : isEn
                        ? "Open in External Browser"
                        : "在外部浏览器打开"}
                  </span>
                </span>
              </button>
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

            {onOpenPowerStudio && (
              <>
                <div
                  className={`my-1.5 border-t ${incognito ? "border-slate-700" : "border-slate-100"}`}
                />
                <div className={groupLabelCls}>
                  {isEn ? "100x Power Suite" : "超级增强套件 (100x)"}
                </div>
                {onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCommandPalette();
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Search className="h-3.5 w-3.5 text-blue-500" />
                      <span>{isEn ? "Command Palette (Ctrl+Shift+K)" : "命令面板 (Ctrl+Shift+K)"}</span>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenPowerStudio("adblock");
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-violet-500" />
                    <span>{isEn ? "Power Studio (Adblock / Script / Net / MCP)" : "超级工作台（拦截 / 脚本 / 抓包 / MCP）"}</span>
                  </span>
                  {adblockBlockedCount > 0 && (
                    <span className="rounded-full bg-emerald-500/15 px-1.5 text-[10px] text-emerald-500">
                      {adblockBlockedCount}
                    </span>
                  )}
                </button>
                {!isBlankTab && onToggleBilingualTranslate && (
                  <div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onToggleBilingualTranslate();
                        }}
                        className={`${itemCls} flex-1`}
                      >
                        <span className="flex items-center gap-2">
                          <BookOpen className="h-3.5 w-3.5 text-sky-500" />
                          <span>{isEn ? "Bilingual Immersive Translate" : "沉浸式双语对照翻译"}</span>
                        </span>
                        <span className="text-[10px] opacity-60">
                          {trSettings.bilingualTranslateTargetLang}
                        </span>
                      </button>
                      <button
                        type="button"
                        title={isEn ? "Translation settings" : "翻译设置"}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTrSettings(loadBrowserSettings());
                          setTranslateCfgOpen((v) => !v);
                        }}
                        className={`shrink-0 rounded-md border px-1.5 py-1 text-[10.5px] transition ${
                          translateCfgOpen
                            ? "border-sky-500 bg-sky-500/15 text-sky-600"
                            : incognito
                              ? "border-slate-600 text-slate-300 hover:bg-slate-700"
                              : "border-slate-200 text-slate-500 hover:bg-slate-100"
                        }`}
                      >
                        <Settings className="h-3 w-3" />
                      </button>
                    </div>
                    {translateCfgOpen && (
                      <div
                        className={`mx-1.5 my-1 space-y-1.5 rounded-lg border p-2 text-[11px] ${
                          incognito
                            ? "border-slate-700 bg-slate-900/75 text-slate-200"
                            : "border-slate-200 bg-slate-50/90 text-slate-700"
                        }`}
                      >
                        <div className="grid grid-cols-2 gap-1.5">
                          <label className="space-y-0.5">
                            <span className="text-[10px] opacity-70">{isEn ? "Target" : "目标语言"}</span>
                            <select
                              value={trSettings.bilingualTranslateTargetLang}
                              onChange={(e) =>
                                setTrSettings(
                                  updateBrowserSettings({ bilingualTranslateTargetLang: e.target.value }),
                                )
                              }
                              className="w-full rounded border border-current/20 bg-transparent px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="zh-CN">简体中文</option>
                              <option value="zh-TW">繁體中文</option>
                              <option value="en">English</option>
                              <option value="ja">日本語</option>
                              <option value="ko">한국어</option>
                              <option value="fr">Français</option>
                              <option value="de">Deutsch</option>
                              <option value="es">Español</option>
                              <option value="ru">Русский</option>
                            </select>
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[10px] opacity-70">{isEn ? "Engine" : "翻译引擎"}</span>
                            <select
                              value={trSettings.bilingualTranslateEngine}
                              onChange={(e) =>
                                setTrSettings(
                                  updateBrowserSettings({
                                    bilingualTranslateEngine: e.target.value as BilingualTranslateEngine,
                                  }),
                                )
                              }
                              className="w-full rounded border border-current/20 bg-transparent px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="auto">{isEn ? "Auto (Edge→Google)" : "智能自动"}</option>
                              <option value="edge">Edge / Bing</option>
                              <option value="google">Google</option>
                              <option value="mymemory">MyMemory</option>
                              <option value="custom">{isEn ? "Custom API" : "自定义 API"}</option>
                            </select>
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[10px] opacity-70">{isEn ? "Mode" : "显示模式"}</span>
                            <select
                              value={trSettings.bilingualTranslateMode}
                              onChange={(e) =>
                                setTrSettings(
                                  updateBrowserSettings({
                                    bilingualTranslateMode: e.target.value as BilingualTranslateMode,
                                  }),
                                )
                              }
                              className="w-full rounded border border-current/20 bg-transparent px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="bilingual">{isEn ? "Bilingual" : "双语对照"}</option>
                              <option value="replace">{isEn ? "Replace" : "仅译文替换"}</option>
                            </select>
                          </label>
                          <label className="space-y-0.5">
                            <span className="text-[10px] opacity-70">{isEn ? "Style" : "译文样式"}</span>
                            <select
                              value={trSettings.bilingualTranslateStyle}
                              onChange={(e) =>
                                setTrSettings(
                                  updateBrowserSettings({
                                    bilingualTranslateStyle: e.target.value as BilingualTranslateStyle,
                                  }),
                                )
                              }
                              className="w-full rounded border border-current/20 bg-transparent px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="card">{isEn ? "Card" : "柔和卡片"}</option>
                              <option value="underline">{isEn ? "Underline" : "虚线下划线"}</option>
                              <option value="subtle">{isEn ? "Subtle" : "极简淡色"}</option>
                            </select>
                          </label>
                        </div>
                        <div className="flex items-center justify-between pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenSettings();
                            }}
                            className="text-[10px] text-sky-500 hover:underline"
                          >
                            {isEn ? "More / Custom API →" : "自定义 API / 高级设置 →"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onToggleBilingualTranslate();
                            }}
                            className="rounded bg-sky-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-sky-700"
                          >
                            {isEn ? "Translate Now" : "立即翻译"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {!isBlankTab && onTriggerVideoPip && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerVideoPip();
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Camera className="h-3.5 w-3.5 text-indigo-500" />
                      <span>{isEn ? "Video PiP & Subtitles" : "视频画中画 (PiP) 与字幕提取"}</span>
                    </span>
                  </button>
                )}
                {!isBlankTab && onExportMarkdown && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportMarkdown();
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-emerald-500" />
                      <span>{isEn ? "Export Page to Markdown (.md)" : "导出当前页为 Markdown (.md)"}</span>
                    </span>
                  </button>
                )}
                {!isBlankTab && onExportPdf && isNativeEngine && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportPdf();
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-rose-500" />
                      <span>{isEn ? "Export Page to PDF" : "导出当前页为 PDF"}</span>
                    </span>
                  </button>
                )}
                {!isBlankTab && onSaveReadLater && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSaveReadLater();
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Bookmark className="h-3.5 w-3.5 text-amber-500" />
                      <span>{isEn ? "Save Offline Snapshot (Read-Later)" : "永久离线保存到稍后读知识库"}</span>
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
