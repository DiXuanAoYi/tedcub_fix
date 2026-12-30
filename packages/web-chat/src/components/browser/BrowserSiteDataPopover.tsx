import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  Cookie,
  Copy,
  Download,
  EyeOff,
  FileUp,
  Lock,
  Shield,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { NativeBrowserCookieDomainItem } from "../../shell-bridge";
import {
  parseExternalCookies,
  type ParsedBrowserCookie,
} from "../../utils/browser-cookies";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

export interface BrowserCookieImportActionOptions {
  cookies: ParsedBrowserCookie[];
  autoReloadOrOpen: boolean;
}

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
  cookieFeedbackTone?: "ok" | "error";
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onChangeFilter: (val: string) => void;
  onRefreshDomains: () => void;
  onClearDomain: (domain: string) => void;
  onClearAllSiteData: () => void;
  onOpenIncognitoTab: () => void;
  onImportCookies: (options: BrowserCookieImportActionOptions) => Promise<boolean>;
  onExportCookies: (options: {
    domain?: string;
    format: "json" | "netscape";
    mode: "download" | "copy";
  }) => Promise<boolean>;
}

const FORMAT_LABELS: Record<string, { zh: string; en: string }> = {
  json: { zh: "JSON", en: "JSON" },
  netscape: { zh: "Netscape cookies.txt", en: "Netscape cookies.txt" },
  "set-cookie": { zh: "Set-Cookie", en: "Set-Cookie" },
  header: { zh: "Cookie 请求头", en: "Cookie Header" },
};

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
  cookieFeedbackTone = "ok",
  popoverRef,
  onToggle,
  onClose,
  onChangeFilter,
  onRefreshDomains,
  onClearDomain,
  onClearAllSiteData,
  onOpenIncognitoTab,
  onImportCookies,
  onExportCookies,
}: BrowserSiteDataPopoverProps) {
  const [section, setSection] = useState<"manage" | "transfer">("manage");
  const [rawInput, setRawInput] = useState("");
  const [targetDomainInput, setTargetDomainInput] = useState("");
  const [importDomainFilter, setImportDomainFilter] = useState("");
  const [includeExpired, setIncludeExpired] = useState(false);
  const [autoReloadOrOpen, setAutoReloadOrOpen] = useState(true);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [exportScope, setExportScope] = useState<"current" | "all">(
    currentDomain ? "current" : "all",
  );
  const [copiedFlag, setCopiedFlag] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveDefaultDomain = targetDomainInput.trim() || currentDomain;
  const parsed = useMemo(
    () =>
      parseExternalCookies(rawInput, {
        defaultDomain: effectiveDefaultDomain,
        domainFilter: importDomainFilter,
        includeExpired,
      }),
    [rawInput, effectiveDefaultDomain, importDomainFilter, includeExpired],
  );

  const readCookieFile = (file: File | undefined | null) => {
    if (!file) return;
    setLocalError(null);
    if (file.size > 5 * 1024 * 1024) {
      setLocalError(
        isEn ? "File exceeds 5 MB limit." : "文件超过 5 MB 上限。",
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setRawInput(text);
      setLoadedFileName(file.name);
      setLocalError(null);
    };
    reader.onerror = () => {
      setLocalError(isEn ? "Failed to read file." : "读取文件失败。");
    };
    reader.readAsText(file, "utf-8");
  };

  const handleImportSubmit = async () => {
    if (parsed.cookies.length === 0 || cookieBusy) return;
    setLocalError(null);
    const ok = await onImportCookies({
      cookies: parsed.cookies,
      autoReloadOrOpen,
    });
    if (ok) {
      setRawInput("");
      setLoadedFileName(null);
    }
  };

  const handleExport = async (
    format: "json" | "netscape",
    mode: "download" | "copy",
  ) => {
    setLocalError(null);
    const domain = exportScope === "current" && currentDomain ? currentDomain : undefined;
    const ok = await onExportCookies({ domain, format, mode });
    if (ok && mode === "copy") {
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 1600);
    }
  };

  const effectiveExportScope: "current" | "all" =
    exportScope === "current" && !currentDomain ? "all" : exportScope;

  const feedbackBox = (localError || cookieFeedback) && (
    <div
      className={`rounded-md px-2 py-1 text-[10.5px] leading-snug ${
        localError || cookieFeedbackTone === "error"
          ? "bg-rose-50 text-rose-700"
          : "bg-emerald-50 text-emerald-700"
      }`}
    >
      {localError || cookieFeedback}
    </div>
  );

  const hoverIntent = useHoverIntentPopover(open, onClose);

  return (
    <div
      className="relative"
      ref={popoverRef}
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
    >
      <button
        type="button"
        onClick={onToggle}
        title={
          isNativeEngine
            ? isEn
              ? "Site data, cookies & import/export"
              : "站点数据、Cookie 管理与导入导出"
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
        <div className="absolute top-full left-0 z-50 pt-1.5">
        <div data-tedcub-cutout="true" className="w-[348px] max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] p-3 text-[var(--tc-ink)] shadow-xl">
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
                  ? "Use Tedcub Desktop (WebView2 / WKWebView) to import external browser cookies (JSON / Netscape / Header) and manage per-domain sessions."
                  : "在桌面端原生内核（WebView2 / WKWebView）下自动启用完整动态渲染、外部 Cookie 导入导出（JSON / cookies.txt / 请求头）与按域名清理。"}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSection("manage");
                    setLocalError(null);
                  }}
                  className={`rounded-md py-1 text-[10.5px] font-medium transition ${
                    section === "manage"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {isEn ? "Manage" : "站点管理"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSection("transfer");
                    setLocalError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[10.5px] font-medium transition ${
                    section === "transfer"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Upload className="h-3 w-3" />
                  <span>{isEn ? "Import / Export" : "导入 / 导出"}</span>
                </button>
              </div>

              {section === "manage" ? (
                <>
                  <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                    <div className="flex items-center justify-between">
                      <span className="truncate font-medium text-slate-700">
                        {currentDomain || (isEn ? "New Tab" : "新标签页")}
                      </span>
                      {currentDomain && (
                        <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200">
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

                  {feedbackBox}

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
                </>
              ) : (
                <div className="space-y-2">
                  {/* Local file drop zone marked with data-local-file-drop="true" so native-bridge skips chat attachment hijack */}
                  <div
                    data-local-file-drop="true"
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!dragActive) setDragActive(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragActive(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setDragActive(false);
                      readCookieFile(e.dataTransfer?.files?.[0]);
                    }}
                    className={`rounded-lg border border-dashed px-2.5 py-2 transition ${
                      dragActive
                        ? "border-emerald-500 bg-emerald-50"
                        : "border-slate-300 bg-slate-50/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-slate-600">
                        <FileUp className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        <span className="truncate">
                          {loadedFileName
                            ? loadedFileName
                            : isEn
                              ? "Drop JSON / cookies.txt here"
                              : "拖入 .json / cookies.txt 文件"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {isEn ? "Browse" : "选择文件"}
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,.txt,.cookies,.cookie,application/json,text/plain"
                        className="hidden"
                        onChange={(e) => {
                          readCookieFile(e.target.files?.[0]);
                          e.currentTarget.value = "";
                        }}
                      />
                    </div>
                  </div>

                  <textarea
                    data-local-file-drop="true"
                    value={rawInput}
                    onChange={(e) => {
                      setRawInput(e.target.value);
                      setLoadedFileName(null);
                      setLocalError(null);
                    }}
                    rows={4}
                    placeholder={
                      isEn
                        ? "Paste EditThisCookie/Cookie-Editor JSON, Netscape cookies.txt, Set-Cookie headers, or document.cookie…"
                        : "粘贴 EditThisCookie / Cookie-Editor JSON、Netscape cookies.txt、Set-Cookie 或 Cookie 请求头…"
                    }
                    className="w-full resize-none rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[10px] leading-relaxed text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
                  />

                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={targetDomainInput}
                      onChange={(e) => setTargetDomainInput(e.target.value)}
                      placeholder={
                        currentDomain
                          ? isEn
                            ? `Default: ${currentDomain}`
                            : `默认域名: ${currentDomain}`
                          : isEn
                            ? "Target domain (e.g. github.com)"
                            : "目标域名（如 github.com）"
                      }
                      className={`rounded-md border px-2 py-1 text-[10.5px] outline-none focus:bg-white ${
                        parsed.needsTargetDomain
                          ? "border-amber-400 bg-amber-50 focus:border-amber-500"
                          : "border-slate-200 bg-slate-50 focus:border-slate-400"
                      }`}
                    />
                    <input
                      type="text"
                      value={importDomainFilter}
                      onChange={(e) => setImportDomainFilter(e.target.value)}
                      placeholder={isEn ? "Filter domains (optional)" : "按域名过滤（可选）"}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] outline-none focus:border-slate-400 focus:bg-white"
                    />
                  </div>

                  {parsed.format !== "empty" && (
                    <div className="rounded-md border border-slate-100 bg-slate-50 px-2 py-1.5 text-[10px] leading-relaxed text-slate-600">
                      {parsed.format === "unknown" ? (
                        <span className="text-rose-600">
                          {isEn
                            ? "Unrecognized format. Use JSON, Netscape cookies.txt, Set-Cookie, or name=value."
                            : "未识别格式，请使用 JSON、Netscape cookies.txt、Set-Cookie 或 name=value。"}
                        </span>
                      ) : parsed.needsTargetDomain ? (
                        <span className="text-amber-700">
                          {isEn
                            ? "Header cookies have no domain. Fill in Target Domain above."
                            : "请求头格式不含域名，请先在上方填写目标域名（如 github.com）。"}
                        </span>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-slate-800">
                              {isEn ? FORMAT_LABELS[parsed.format]?.en : FORMAT_LABELS[parsed.format]?.zh}
                              {" · "}
                              {parsed.cookies.length} {isEn ? "valid" : "条可导入"}
                            </span>
                            {(parsed.expiredSkipped > 0 || parsed.invalidSkipped > 0) && (
                              <span className="text-slate-400">
                                {isEn
                                  ? `skip ${parsed.expiredSkipped} exp / ${parsed.invalidSkipped} bad`
                                  : `跳过 ${parsed.expiredSkipped} 过期 / ${parsed.invalidSkipped} 无效`}
                              </span>
                            )}
                          </div>
                          {parsed.domains.length > 0 && (
                            <div className="mt-0.5 truncate font-mono text-[9.5px] text-slate-500">
                              {parsed.domains.slice(0, 4).join(", ")}
                              {parsed.domains.length > 4 ? ` +${parsed.domains.length - 4}` : ""}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600">
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={autoReloadOrOpen}
                        onChange={(e) => setAutoReloadOrOpen(e.target.checked)}
                        className="h-3 w-3 rounded border-slate-300"
                      />
                      <span>{isEn ? "Reload/open site after" : "导入后自动打开/刷新"}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={includeExpired}
                        onChange={(e) => setIncludeExpired(e.target.checked)}
                        className="h-3 w-3 rounded border-slate-300"
                      />
                      <span>{isEn ? "Keep expired" : "含过期项"}</span>
                    </label>
                  </div>

                  {feedbackBox}

                  <button
                    type="button"
                    disabled={cookieBusy || parsed.cookies.length === 0}
                    onClick={() => void handleImportSubmit()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>
                      {cookieBusy
                        ? isEn
                          ? "Importing…"
                          : "导入中…"
                        : parsed.cookies.length > 0
                          ? isEn
                            ? `Import ${parsed.cookies.length} Cookie(s)`
                            : `导入 ${parsed.cookies.length} 条 Cookie`
                          : isEn
                            ? "Import Cookies"
                            : "导入 Cookie"}
                    </span>
                  </button>

                  <div className="space-y-1.5 border-t border-slate-100 pt-2">
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-medium text-slate-600">
                        {isEn ? "Export Backup" : "导出备份"}
                      </span>
                      <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5 text-[9.5px]">
                        {currentDomain && (
                          <button
                            type="button"
                            onClick={() => setExportScope("current")}
                            className={`rounded px-1.5 py-0.5 ${
                              effectiveExportScope === "current"
                                ? "bg-white font-medium text-slate-900 shadow-xs"
                                : "text-slate-500"
                            }`}
                          >
                            {isEn ? "Current" : "当前域名"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExportScope("all")}
                          className={`rounded px-1.5 py-0.5 ${
                            effectiveExportScope === "all"
                              ? "bg-white font-medium text-slate-900 shadow-xs"
                              : "text-slate-500"
                          }`}
                        >
                          {isEn ? "All" : "全部"}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={cookieBusy}
                        onClick={() => void handleExport("json", "download")}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        <span>JSON</span>
                      </button>
                      <button
                        type="button"
                        disabled={cookieBusy}
                        onClick={() => void handleExport("netscape", "download")}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        <span>cookies.txt</span>
                      </button>
                      <button
                        type="button"
                        disabled={cookieBusy}
                        onClick={() => void handleExport("json", "copy")}
                        title={isEn ? "Copy JSON to clipboard" : "复制 JSON 到剪贴板"}
                        className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {copiedFlag ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      )}
    </div>
  );
}
