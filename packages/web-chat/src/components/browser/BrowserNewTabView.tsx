import React from "react";
import { Bookmark, Clock, EyeOff, Globe, Layers, RotateCcw, Search } from "lucide-react";
import { extractBrowserHostLabel, type BrowserTabsState } from "../../utils/browser-tabs";
import type { BrowserBookmarkRecord } from "../../utils/browser-bookmarks";
import type { BrowserHistoryEntry } from "../../utils/browser-history";

const DEFAULT_SHORTCUTS = [
  { label: "GitHub 仓库", labelEn: "GitHub Repo", url: "https://github.com/DiXuanAoYi/tedcub_fix" },
  {
    label: "GitHub Actions",
    labelEn: "GitHub Actions",
    url: "https://github.com/DiXuanAoYi/tedcub_fix/actions",
  },
  { label: "MDN Web Docs", labelEn: "MDN Web Docs", url: "https://developer.mozilla.org" },
  { label: "本地开发服务", labelEn: "Localhost :5173", url: "http://localhost:5173" },
];

interface BrowserNewTabViewProps {
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  query: string;
  recentlyClosed: BrowserTabsState["recentlyClosed"];
  bookmarks?: BrowserBookmarkRecord[];
  history?: BrowserHistoryEntry[];
  stashedCount?: number;
  onChangeQuery: (val: string) => void;
  onNavigate: (urlOrQuery: string) => void;
  onOpenBookmarks?: () => void;
  onOpenTabManager?: () => void;
}

export function BrowserNewTabView({
  isEn,
  isNativeEngine,
  incognito,
  query,
  recentlyClosed,
  bookmarks = [],
  history = [],
  stashedCount = 0,
  onChangeQuery,
  onNavigate,
  onOpenBookmarks,
  onOpenTabManager,
}: BrowserNewTabViewProps) {
  const topBookmarks = bookmarks.slice(0, 6);
  const topHistory = [...history]
    .sort((a, b) => (b.visitCount || 1) - (a.visitCount || 1) || b.visitedAt - a.visitedAt)
    .slice(0, 4);
  return (
    <div
      className={`flex h-full w-full flex-col items-center overflow-y-auto rounded-lg border px-6 py-10 ${
        incognito
          ? "border-slate-700 bg-slate-900 text-slate-100"
          : "border-slate-200/80 bg-white text-slate-800"
      }`}
    >
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div
            className={`mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl ${
              incognito ? "bg-amber-500/20 text-amber-300" : "bg-blue-50 text-blue-600"
            }`}
          >
            {incognito ? <EyeOff className="h-5 w-5" /> : <Globe className="h-5 w-5" />}
          </div>
          <h2 className="text-[15px] font-semibold">
            {incognito
              ? isEn
                ? "New Incognito Tab"
                : "无痕标签页"
              : isEn
                ? "Built-in Browser"
                : "Tedcub 内置浏览器"}
          </h2>
          <p className={`mt-1 text-[11.5px] ${incognito ? "text-slate-400" : "text-slate-500"}`}>
            {isNativeEngine
              ? incognito
                ? isEn
                  ? "Isolated temporary session — cookies are not saved to normal tabs."
                  : "独立临时会话，登录态与 Cookie 不会混入普通标签页。"
                : isEn
                  ? "Native WebView engine active — full dynamic pages & cookies supported."
                  : "已启用桌面原生内核 — 支持完整动态渲染、垂直多标签与独立 Cookie 管理。"
              : isEn
                ? "Fallback iframe mode — open in desktop app for native full rendering."
                : "当前为降级沙盒预览模式，支持垂直多标签与防白屏只读速览。"}
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!query.trim()) return;
            onNavigate(query);
            onChangeQuery("");
          }}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2 shadow-xs ${
            incognito
              ? "border-slate-700 bg-slate-800 focus-within:border-amber-400/70"
              : "border-slate-200 bg-slate-50 focus-within:border-slate-400 focus-within:bg-white"
          }`}
        >
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => onChangeQuery(e.target.value)}
            placeholder={isEn ? "Search the web or enter URL…" : "输入网址或搜索关键词…"}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
          />
        </form>

        <div>
          <div
            className={`mb-2 text-[11px] font-medium ${
              incognito ? "text-slate-400" : "text-slate-500"
            }`}
          >
            {isEn ? "Quick shortcuts" : "快捷入口"}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {DEFAULT_SHORTCUTS.map((sc) => (
              <button
                key={sc.url}
                type="button"
                onClick={() => onNavigate(sc.url)}
                className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
                  incognito
                    ? "border-slate-700 bg-slate-800/80 hover:border-slate-500"
                    : "border-slate-200/80 bg-slate-50/70 hover:border-slate-300 hover:bg-white"
                }`}
              >
                <span className="text-[12px] font-medium">{isEn ? sc.labelEn : sc.label}</span>
                <span className="mt-0.5 w-full truncate font-mono text-[10px] text-slate-400">
                  {sc.url.replace(/^https?:\/\//, "")}
                </span>
              </button>
            ))}
          </div>
        </div>

        {(topBookmarks.length > 0 || stashedCount > 0) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-medium opacity-75">
              <span className="inline-flex items-center gap-1">
                <Bookmark className="h-3 w-3 text-amber-500" />
                {isEn ? "Bookmarks" : "收藏夹精选"}
              </span>
              <div className="flex items-center gap-2">
                {stashedCount > 0 && onOpenTabManager && (
                  <button
                    type="button"
                    onClick={onOpenTabManager}
                    className="inline-flex items-center gap-1 text-[10.5px] text-indigo-600 hover:underline"
                  >
                    <Layers className="h-3 w-3" />
                    {isEn ? `${stashedCount} stashed` : `${stashedCount} 个已收纳`}
                  </button>
                )}
                {onOpenBookmarks && (
                  <button
                    type="button"
                    onClick={onOpenBookmarks}
                    className="text-[10.5px] text-amber-600 hover:underline"
                  >
                    {isEn ? "Manage" : "管理全部"}
                  </button>
                )}
              </div>
            </div>
            {topBookmarks.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5">
                {topBookmarks.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onNavigate(b.url)}
                    className={`truncate rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                      incognito
                        ? "border-slate-700 bg-slate-800/70 hover:border-slate-500"
                        : "border-slate-200/80 bg-white hover:border-amber-300 hover:bg-amber-50/40"
                    }`}
                  >
                    <div className="truncate font-medium">{b.title || b.url}</div>
                    <div className="truncate text-[9.5px] opacity-55">
                      {extractBrowserHostLabel(b.url, isEn)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {!incognito && topHistory.length > 0 && (
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1 text-[11px] font-medium opacity-75">
              <Clock className="h-3 w-3 text-slate-400" />
              {isEn ? "Frequent sites" : "高频访问"}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {topHistory.map((h) => (
                <button
                  key={h.url}
                  type="button"
                  onClick={() => onNavigate(h.url)}
                  className="truncate rounded-lg border border-slate-200/80 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11px] transition hover:border-slate-300 hover:bg-white"
                >
                  <div className="truncate font-medium">{h.title || h.url}</div>
                  <div className="truncate text-[9.5px] opacity-55">
                    {extractBrowserHostLabel(h.url, isEn)} · {h.visitCount}×
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {recentlyClosed.length > 0 && !incognito && (
          <div>
            <div className="mb-2 flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <RotateCcw className="h-3 w-3" />
              <span>{isEn ? "Recently closed" : "最近关闭的标签"}</span>
            </div>
            <div className="space-y-1">
              {recentlyClosed.slice(0, 5).map((entry) => (
                <button
                  key={entry.url}
                  type="button"
                  onClick={() => onNavigate(entry.url)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1.5 text-left text-[11.5px] transition hover:border-slate-200 hover:bg-white"
                >
                  <span className="truncate font-medium text-slate-700">{entry.title}</span>
                  <span className="shrink-0 truncate font-mono text-[10px] text-slate-400">
                    {extractBrowserHostLabel(entry.url, isEn)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
