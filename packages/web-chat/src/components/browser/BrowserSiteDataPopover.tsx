import React from "react";
import { Cookie, EyeOff, Lock, Shield, Trash2, X } from "lucide-react";
import type { NativeBrowserCookieDomainItem } from "../../shell-bridge";

interface BrowserSiteDataPopoverProps {
  open: boolean;
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  shouldUseProxy: boolean;
  currentDomain: string;
  currentDomainCookieCount: number;
  cookieDomains: NativeBrowserCookieDomainItem[];
  filteredCookieDomains: NativeBrowserCookieDomainItem[];
  cookieFilter: string;
  cookieBusy: boolean;
  cookieFeedback: string | null;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onChangeFilter: (val: string) => void;
  onRefreshDomains: () => void;
  onClearDomain: (domain: string) => void;
  onClearAllSiteData: () => void;
  onOpenIncognitoTab: () => void;
}

export function BrowserSiteDataPopover({
  open,
  isEn,
  isNativeEngine,
  incognito,
  shouldUseProxy,
  currentDomain,
  currentDomainCookieCount,
  cookieDomains,
  filteredCookieDomains,
  cookieFilter,
  cookieBusy,
  cookieFeedback,
  popoverRef,
  onToggle,
  onClose,
  onChangeFilter,
  onRefreshDomains,
  onClearDomain,
  onClearAllSiteData,
  onOpenIncognitoTab,
}: BrowserSiteDataPopoverProps) {
  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={onToggle}
        title={
          isNativeEngine
            ? isEn
              ? "Site data, cookies & engine status"
              : "站点数据、Cookie 管理与内核状态"
            : isEn
              ? "Read-only embed proxy status"
              : "防白屏代理（无痕只读模式说明）"
        }
        className={`flex h-7 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition ${
          incognito
            ? "border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
            : isNativeEngine
              ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
              : shouldUseProxy
                ? "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
        }`}
      >
        {incognito ? (
          <EyeOff className="h-3 w-3" />
        ) : isNativeEngine ? (
          <Lock className="h-3 w-3" />
        ) : (
          <Shield className="h-3 w-3" />
        )}
        <span className="hidden sm:inline">
          {incognito
            ? isEn
              ? "Incognito"
              : "无痕"
            : isNativeEngine
              ? isEn
                ? "Native"
                : "原生"
              : shouldUseProxy
                ? isEn
                  ? "Proxy"
                  : "代理"
                : isEn
                  ? "Direct"
                  : "直连"}
        </span>
      </button>

      {open && (
        <div className="absolute top-8 left-0 z-50 w-[300px] rounded-xl border border-slate-200 bg-white p-3 text-slate-800 shadow-xl">
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              {isNativeEngine ? (
                <Cookie className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Shield className="h-3.5 w-3.5 text-blue-600" />
              )}
              <span>
                {isNativeEngine
                  ? incognito
                    ? isEn
                      ? "Incognito Session"
                      : "无痕临时会话"
                    : isEn
                      ? "Site Data & Cookies"
                      : "站点数据与 Cookie"
                  : isEn
                    ? "Embed Proxy (Read-only)"
                    : "防白屏代理（无痕只读）"}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {!isNativeEngine ? (
            <div className="space-y-2 text-[11px] leading-relaxed text-slate-600">
              <p>
                {isEn
                  ? "Current environment uses sandboxed iframe fallback. No cookies or login credentials are stored in Tedcub's backend."
                  : "当前运行在浏览器沙盒降级模式：代理页为无痕只读，不在后端存储任何第三方 Cookie 或登录态。"}
              </p>
              <p className="text-slate-500">
                {isEn
                  ? "Use Tedcub Desktop (WebView2 / WKWebView) for full dynamic pages, cookies, and per-domain cleanup."
                  : "在桌面端原生内核（WebView2 / WKWebView）下自动启用完整动态渲染、Cookie 隔离存储与按域名一键清理。"}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 text-[11px]">
              <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">
                    {currentDomain || (isEn ? "New Tab" : "新标签页")}
                  </span>
                  {currentDomain && (
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200">
                      {currentDomainCookieCount} Cookie
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[10.5px] text-slate-500">
                  {incognito
                    ? isEn
                      ? "Isolated temporary profile; data is cleared on close."
                      : "独立无痕会话容器，不与普通标签共享登录态。"
                    : isEn
                      ? "Isolated native browser profile (never shared with Tedcub app API)."
                      : "独立原生浏览器存储容器，与 Tedcub 主程序权限严格隔离。"}
                </p>
                {currentDomain && (
                  <button
                    type="button"
                    disabled={cookieBusy}
                    onClick={() => onClearDomain(currentDomain)}
                    className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10.5px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>
                      {isEn ? `Clear ${currentDomain} & reload` : "清除当前站点数据并刷新"}
                    </span>
                  </button>
                )}
              </div>

              {cookieFeedback && (
                <div className="rounded-md bg-emerald-50 px-2 py-1 text-[10.5px] text-emerald-700">
                  {cookieFeedback}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-medium text-slate-500">
                    {isEn
                      ? `Stored domains (${cookieDomains.length})`
                      : `已存 Cookie 域名（${cookieDomains.length}）`}
                  </span>
                  <button
                    type="button"
                    onClick={onRefreshDomains}
                    className="text-[10.5px] text-blue-600 hover:underline"
                  >
                    {isEn ? "Refresh" : "刷新"}
                  </button>
                </div>
                <input
                  type="text"
                  value={cookieFilter}
                  onChange={(e) => onChangeFilter(e.target.value)}
                  placeholder={isEn ? "Filter domain…" : "搜索域名…"}
                  className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] outline-none focus:border-slate-400 focus:bg-white"
                />
                <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                  {cookieBusy && cookieDomains.length === 0 ? (
                    <div className="py-3 text-center text-[10.5px] text-slate-400">
                      {isEn ? "Loading…" : "读取中…"}
                    </div>
                  ) : filteredCookieDomains.length === 0 ? (
                    <div className="py-3 text-center text-[10.5px] text-slate-400">
                      {isEn ? "No stored cookies" : "暂无已存 Cookie"}
                    </div>
                  ) : (
                    filteredCookieDomains.map((item) => (
                      <div
                        key={item.domain}
                        className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/70 px-2 py-1"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[10.5px] text-slate-700">
                            {item.domain}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {item.cookieCount} Cookie
                            {item.hasSessionCookie
                              ? isEn
                                ? " · session"
                                : " · 会话态"
                              : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => onClearDomain(item.domain)}
                          title={isEn ? `Clear ${item.domain}` : `清除 ${item.domain}`}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenIncognitoTab();
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <EyeOff className="h-3 w-3" />
                  <span>{isEn ? "Incognito Tab" : "新建无痕"}</span>
                </button>
                <button
                  type="button"
                  disabled={cookieBusy}
                  onClick={onClearAllSiteData}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[10.5px] font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{isEn ? "Clear All" : "清空全部"}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
