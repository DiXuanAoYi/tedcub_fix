import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cookie,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileUp,
  KeyRound,
  Lock,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  shellBridge,
  type NativeBrowserCookieDomainItem,
  type NativeBrowserCookieRecord,
} from "../../shell-bridge";
import {
  decodeJwtPreview,
  evaluateCookiesHealth,
  formatRelativeExpiry,
  maskCookieValue,
  parseExternalCookies,
  parsePlaywrightStorageStateOrigins,
  type ParsedBrowserCookie,
  type PlaywrightStorageOrigin,
} from "../../utils/browser-cookies";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

export interface BrowserCookieImportActionOptions {
  cookies: ParsedBrowserCookie[];
  autoReloadOrOpen: boolean;
  storageOrigins?: PlaywrightStorageOrigin[];
}

export type BrowserCookieExportFormat =
  | "json"
  | "netscape"
  | "playwright"
  | "header"
  | "curl";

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
    format: BrowserCookieExportFormat;
    mode: "download" | "copy";
  }) => Promise<boolean>;
  onOpenSessionStudio?: () => void;
  onQuickSaveSnapshot?: (domain: string) => Promise<boolean>;
}

const FORMAT_LABELS: Record<string, { zh: string; en: string }> = {
  json: { zh: "JSON / storageState", en: "JSON / storageState" },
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
  onOpenSessionStudio,
  onQuickSaveSnapshot,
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [undoBackupCookies, setUndoBackupCookies] = useState<NativeBrowserCookieRecord[] | null>(null);
  const [expandedDomain, setExpandedDomain] = useState<string | null>(null);
  const [expandedCookies, setExpandedCookies] = useState<NativeBrowserCookieRecord[]>([]);
  const [revealValues, setRevealValues] = useState(false);
  const [currentDomainCookies, setCurrentDomainCookies] = useState<NativeBrowserCookieRecord[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open || !isNativeEngine || !currentDomain) {
      setCurrentDomainCookies([]);
      return;
    }
    let cancelled = false;
    void shellBridge.browserExportCookies?.({ domain: currentDomain, incognito }).then((list) => {
      if (!cancelled) setCurrentDomainCookies(list || []);
    });
    return () => {
      cancelled = true;
    };
  }, [open, isNativeEngine, currentDomain, incognito, currentDomainCookieCount]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  const currentHealth = useMemo(
    () => evaluateCookiesHealth(currentDomainCookies),
    [currentDomainCookies],
  );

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
  const parsedOrigins = useMemo(() => parsePlaywrightStorageStateOrigins(rawInput), [rawInput]);

  const readCookieFile = (file: File | undefined | null) => {
    if (!file) return;
    setLocalError(null);
    if (file.size > 5 * 1024 * 1024) {
      setLocalError(isEn ? "File exceeds 5 MB limit." : "文件超过 5 MB 上限。");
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
      storageOrigins: parsedOrigins.length > 0 ? parsedOrigins : undefined,
    });
    if (ok) {
      setRawInput("");
      setLoadedFileName(null);
    }
  };

  const handleExport = async (
    format: BrowserCookieExportFormat,
    mode: "download" | "copy",
  ) => {
    setLocalError(null);
    const domain = exportScope === "current" && currentDomain ? currentDomain : undefined;
    const ok = await onExportCookies({ domain, format, mode });
    if (ok && mode === "copy") {
      const tag = `${format}:${mode}`;
      setCopiedKey(tag);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const handleToggleExpandDomain = async (domain: string) => {
    if (expandedDomain === domain) {
      setExpandedDomain(null);
      setExpandedCookies([]);
      return;
    }
    setExpandedDomain(domain);
    const list = (await shellBridge.browserExportCookies?.({ domain, incognito })) || [];
    setExpandedCookies(list);
  };

  const handleDeleteSingleCookie = async (c: NativeBrowserCookieRecord) => {
    await shellBridge.browserDeleteCookies?.({
      cookies: [{ name: c.name, domain: c.domain, path: c.path }],
      incognito,
    });
    setExpandedCookies((prev) =>
      prev.filter((x) => !(x.name === c.name && x.domain === c.domain && x.path === c.path)),
    );
    onRefreshDomains();
  };

  const handleProtectedClearAll = async () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      return;
    }
    setConfirmClearAll(false);
    const backup = (await shellBridge.browserExportCookies?.({ incognito })) || [];
    if (backup.length > 0) {
      setUndoBackupCookies(backup);
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = window.setTimeout(() => setUndoBackupCookies(null), 30_000);
    }
    onClearAllSiteData();
  };

  const handleUndoClearAll = async () => {
    if (!undoBackupCookies || undoBackupCookies.length === 0) return;
    const toRestore = undoBackupCookies;
    setUndoBackupCookies(null);
    await shellBridge.browserImportCookies?.({ cookies: toRestore, incognito });
    onRefreshDomains();
    setLocalNotice(
      isEn
        ? `Restored ${toRestore.length} cookie(s) from undo snapshot.`
        : `已撤销清空，恢复 ${toRestore.length} 条 Cookie。`,
    );
  };

  const effectiveExportScope: "current" | "all" =
    exportScope === "current" && !currentDomain ? "all" : exportScope;

  const feedbackBox = (localError || localNotice || cookieFeedback) && (
    <div
      className={`rounded-md border px-2 py-1 text-[10.5px] leading-snug ${
        localError || (!localNotice && cookieFeedbackTone === "error")
          ? "border-rose-500/30 bg-rose-500/15 text-rose-500"
          : "border-emerald-500/30 bg-emerald-500/15 text-emerald-500"
      }`}
    >
      {localError || localNotice || cookieFeedback}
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
              ? "Site data, cookies, vault & import/export"
              : "站点数据、Cookie 精细管理与加密会话库"
            : isEn
              ? "Read-only embed proxy status"
              : "防白屏代理（无痕只读模式说明）"
        }
        className={`flex h-7 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition ${
          incognito
            ? "border-amber-400/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
            : isNativeEngine
              ? currentHealth.status === "expired"
                ? "border-rose-500/40 bg-rose-500/15 text-rose-500 hover:bg-rose-500/25"
                : currentHealth.status === "expiring_soon"
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-500 hover:bg-amber-500/25"
                  : "border-emerald-500/30 bg-emerald-500/12 text-emerald-500 hover:bg-emerald-500/20"
              : shouldUseProxy
                ? "border-sky-500/30 bg-sky-500/12 text-sky-500 hover:bg-sky-500/20"
                : "border-[var(--tc-border)] bg-[var(--tc-surface-muted)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
        }`}
      >
        {incognito ? (
          <EyeOff className="h-3 w-3" />
        ) : isNativeEngine ? (
          currentHealth.status === "expired" ? (
            <ShieldAlert className="h-3 w-3" />
          ) : currentHealth.status === "expiring_soon" ? (
            <AlertTriangle className="h-3 w-3" />
          ) : (
            <Lock className="h-3 w-3" />
          )
        ) : (
          <Shield className="h-3 w-3" />
        )}
        <span className="hidden sm:inline">
          {incognito
            ? isEn ? "Incognito" : "无痕"
            : isNativeEngine
              ? isEn ? "Native" : "原生"
              : shouldUseProxy
                ? isEn ? "Proxy" : "代理"
                : isEn ? "Direct" : "直连"}
        </span>
      </button>

      {open && (
        <div className="absolute top-full left-0 z-50 pt-1.5">
          <div
            data-tedcub-cutout="true"
            className="w-[388px] max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] p-3 text-[var(--tc-ink)] shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between border-b border-[var(--tc-border)] pb-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                {isNativeEngine ? (
                  <Cookie className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Shield className="h-3.5 w-3.5 text-sky-500" />
                )}
                <span>
                  {isNativeEngine
                    ? incognito
                      ? isEn ? "Incognito Session" : "无痕临时会话"
                      : isEn ? "Site Data & Session Vault" : "站点数据与 Cookie 中枢"
                    : isEn ? "Embed Proxy (Read-only)" : "防白屏代理（无痕只读）"}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {isNativeEngine && onOpenSessionStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSessionStudio();
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--tc-ink)] hover:border-[var(--tc-accent)] hover:text-[var(--tc-accent)]"
                    title={isEn ? "Open full Site & Vault Studio" : "打开完整站点存储与会话工作台"}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>{isEn ? "Studio" : "工作台"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded p-0.5 text-[var(--tc-ink-muted)] hover:bg-[var(--tc-surface-muted)] hover:text-[var(--tc-ink)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {!isNativeEngine ? (
              <div className="space-y-2 text-[11px] leading-relaxed text-[var(--tc-ink-muted)]">
                <p>
                  {isEn
                    ? "Current environment uses sandboxed iframe fallback. No cookies or login credentials are stored in Tedcub's backend."
                    : "当前运行在浏览器沙盒降级模式：代理页为无痕只读，不在后端存储任何第三方 Cookie 或登录态。"}
                </p>
                <p>
                  {isEn
                    ? "Use Tedcub Desktop (WebView2 / WKWebView) to inspect cookies, localStorage, Playwright storageState & encrypted Session Vault."
                    : "在桌面端原生内核（WebView2 / WKWebView）下自动启用完整 Cookie/Storage 精细管理、Playwright storageState 导入导出与加密会话快照库。"}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 text-[11px]">
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--tc-surface-muted)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSection("manage");
                      setLocalError(null);
                    }}
                    className={`rounded-md py-1 text-[10.5px] font-medium transition ${
                      section === "manage"
                        ? "bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xs"
                        : "text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                    }`}
                  >
                    {isEn ? "Manage & Inspect" : "站点与明细管理"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSection("transfer");
                      setLocalError(null);
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded-md py-1 text-[10.5px] font-medium transition ${
                      section === "transfer"
                        ? "bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xs"
                        : "text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                    }`}
                  >
                    <Upload className="h-3 w-3" />
                    <span>{isEn ? "Import / Export" : "导入 / 导出"}</span>
                  </button>
                </div>

                {section === "manage" ? (
                  <>
                    <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-[var(--tc-ink)]">
                          {currentDomain || (isEn ? "New Tab" : "新标签页")}
                        </span>
                        {currentDomain && (
                          <div className="flex shrink-0 items-center gap-1">
                            {currentHealth.status === "expired" ? (
                              <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/15 px-1.5 py-0.5 text-[9.5px] text-rose-500">
                                <ShieldAlert className="h-2.5 w-2.5" />
                                {isEn ? "Expired" : "凭据过期"}
                              </span>
                            ) : currentHealth.status === "expiring_soon" ? (
                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] text-amber-500">
                                <AlertTriangle className="h-2.5 w-2.5" />
                                {isEn ? "Expiring" : "即将过期"}
                              </span>
                            ) : currentDomainCookieCount > 0 ? (
                              <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-500">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                {isEn ? "Healthy" : "健康"}
                              </span>
                            ) : null}
                            <span className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-1.5 py-0.5 text-[10px] text-[var(--tc-ink-muted)]">
                              {currentDomainCookieCount} Cookie
                            </span>
                          </div>
                        )}
                      </div>
                      <p className="mt-1 text-[10px] text-[var(--tc-ink-muted)]">
                        {incognito
                          ? isEn
                            ? "Isolated temporary profile; data is cleared on close."
                            : "独立无痕会话容器，不与普通标签共享登录态。"
                          : isEn
                            ? "Isolated native browser container with CDP deep-clear & AES-256-GCM vault."
                            : "独立原生浏览器存储容器，支持 CDP 深度清理与加密快照。"}
                      </p>
                      {currentDomain && (
                        <div className="mt-2 flex items-center gap-1.5">
                          {onQuickSaveSnapshot && (
                            <button
                              type="button"
                              disabled={cookieBusy}
                              onClick={async () => {
                                const ok = await onQuickSaveSnapshot(currentDomain);
                                if (ok) {
                                  setLocalNotice(
                                    isEn
                                      ? `Saved encrypted snapshot for ${currentDomain}`
                                      : `已将 ${currentDomain} 登录态存入加密快照库`,
                                  );
                                }
                              }}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-1 text-[10.5px] font-medium text-emerald-500 hover:bg-emerald-500/20 disabled:opacity-50"
                            >
                              <Save className="h-3 w-3" />
                              <span>{isEn ? "Save Snapshot" : "存为加密快照"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={cookieBusy}
                            onClick={() => onClearDomain(currentDomain)}
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/12 px-2 py-1 text-[10.5px] font-medium text-rose-500 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{isEn ? "Deep Clear" : "深度清理站点"}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {undoBackupCookies && (
                      <div className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[10.5px] text-amber-500">
                        <span>
                          {isEn
                            ? `Cleared ${undoBackupCookies.length} cookies.`
                            : `已清空 ${undoBackupCookies.length} 条 Cookie。`}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleUndoClearAll()}
                          className="inline-flex items-center gap-1 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-black hover:opacity-90"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>{isEn ? "Undo" : "撤销清空"}</span>
                        </button>
                      </div>
                    )}

                    {feedbackBox}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-medium text-[var(--tc-ink-muted)]">
                          {isEn
                            ? `Stored domains (${cookieDomains.length})`
                            : `已存 Cookie 域名（${cookieDomains.length}）`}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setRevealValues((v) => !v)}
                            className="inline-flex items-center gap-0.5 text-[10px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                          >
                            {revealValues ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                            <span>{revealValues ? (isEn ? "Mask" : "打码") : (isEn ? "Show" : "明文")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={onRefreshDomains}
                            className="text-[10.5px] text-[var(--tc-accent)] hover:underline"
                          >
                            {isEn ? "Refresh" : "刷新"}
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={cookieFilter}
                        onChange={(e) => onChangeFilter(e.target.value)}
                        placeholder={isEn ? "Filter domain…" : "搜索域名（点击可展开单条 Cookie）…"}
                        className="w-full rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[11px] text-[var(--tc-ink)] outline-none focus:border-[var(--tc-accent)]"
                      />
                      <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                        {cookieBusy && cookieDomains.length === 0 ? (
                          <div className="py-3 text-center text-[10.5px] text-[var(--tc-ink-muted)]">
                            {isEn ? "Loading…" : "读取中…"}
                          </div>
                        ) : filteredCookieDomains.length === 0 ? (
                          <div className="py-3 text-center text-[10.5px] text-[var(--tc-ink-muted)]">
                            {isEn ? "No stored cookies" : "暂无已存 Cookie"}
                          </div>
                        ) : (
                          filteredCookieDomains.map((item) => {
                            const isExpanded = expandedDomain === item.domain;
                            return (
                              <div
                                key={item.domain}
                                className="rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)]"
                              >
                                <div className="flex items-center justify-between gap-2 px-2 py-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleExpandDomain(item.domain)}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="h-3 w-3 shrink-0 text-[var(--tc-ink-muted)]" />
                                    ) : (
                                      <ChevronRight className="h-3 w-3 shrink-0 text-[var(--tc-ink-muted)]" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate font-mono text-[10.5px] text-[var(--tc-ink)]">
                                        {item.domain}
                                      </div>
                                      <div className="text-[9.5px] text-[var(--tc-ink-muted)]">
                                        {item.cookieCount} Cookie
                                        {item.hasSessionCookie
                                          ? isEn ? " · session" : " · 会话态"
                                          : ""}
                                      </div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={cookieBusy}
                                    onClick={() => onClearDomain(item.domain)}
                                    title={isEn ? `Clear ${item.domain}` : `深度清除 ${item.domain}`}
                                    className="rounded p-1 text-[var(--tc-ink-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>

                                {isExpanded && (
                                  <div className="space-y-1 border-t border-[var(--tc-border)] bg-[var(--tc-surface-muted)]/50 px-2 py-1.5">
                                    {expandedCookies.slice(0, 12).map((c) => {
                                      const jwt = decodeJwtPreview(c.value);
                                      return (
                                        <div
                                          key={`${c.domain}:${c.path}:${c.name}`}
                                          className="flex items-center justify-between gap-1.5 rounded bg-[var(--tc-surface)] px-1.5 py-1 text-[9.5px]"
                                        >
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1">
                                              <span className="truncate font-mono font-medium text-[var(--tc-ink)]">
                                                {c.name}
                                              </span>
                                              {c.httpOnly && (
                                                <span className="rounded bg-violet-500/15 px-1 text-[8.5px] text-violet-400">
                                                  HttpOnly
                                                </span>
                                              )}
                                              {jwt && (
                                                <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1 text-[8.5px] text-sky-400">
                                                  <KeyRound className="h-2 w-2" />
                                                  JWT
                                                </span>
                                              )}
                                            </div>
                                            <div className="truncate font-mono text-[9px] text-[var(--tc-ink-muted)]">
                                              {revealValues ? c.value : maskCookieValue(c.value)} ·{" "}
                                              {formatRelativeExpiry(c.isSession ? null : c.expires, isEn)}
                                            </div>
                                          </div>
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteSingleCookie(c)}
                                            className="rounded p-0.5 text-[var(--tc-ink-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                                            title={isEn ? "Delete cookie" : "删除此条"}
                                          >
                                            <Trash2 className="h-2.5 w-2.5" />
                                          </button>
                                        </div>
                                      );
                                    })}
                                    {expandedCookies.length > 12 && onOpenSessionStudio && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onClose();
                                          onOpenSessionStudio();
                                        }}
                                        className="w-full text-center text-[9.5px] text-[var(--tc-accent)] hover:underline"
                                      >
                                        {isEn
                                          ? `View all ${expandedCookies.length} cookies in Studio →`
                                          : `在工作台查看全部 ${expandedCookies.length} 条 Cookie →`}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 border-t border-[var(--tc-border)] pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenIncognitoTab();
                        }}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--tc-ink)] hover:bg-[var(--tc-surface-muted)]"
                      >
                        <EyeOff className="h-3 w-3" />
                        <span>{isEn ? "Incognito Tab" : "新建无痕"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={cookieBusy}
                        onClick={() => void handleProtectedClearAll()}
                        onMouseLeave={() => setConfirmClearAll(false)}
                        className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium disabled:opacity-50 ${
                          confirmClearAll
                            ? "border-rose-500 bg-rose-600 text-white"
                            : "border-rose-500/35 bg-[var(--tc-surface)] text-rose-500 hover:bg-rose-500/15"
                        }`}
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>
                          {confirmClearAll
                            ? isEn ? "Confirm Clear All?" : "再次点击确认清空"
                            : isEn ? "Clear All" : "清空全部"}
                        </span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2">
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
                          ? "border-emerald-500 bg-emerald-500/15"
                          : "border-[var(--tc-border)] bg-[var(--tc-surface)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-[var(--tc-ink-muted)]">
                          <FileUp className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {loadedFileName
                              ? loadedFileName
                              : isEn
                                ? "Drop JSON / storageState.json / cookies.txt"
                                : "拖入 JSON / Playwright storageState / cookies.txt"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="shrink-0 rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 text-[10px] font-medium text-[var(--tc-ink)] hover:border-[var(--tc-accent)]"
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
                          ? "Paste Playwright storageState.json, EditThisCookie/Cookie-Editor JSON, Netscape cookies.txt, Set-Cookie, or cURL…"
                          : "粘贴 Playwright storageState.json、Cookie-Editor JSON、Netscape cookies.txt、Set-Cookie 或 cURL…"
                      }
                      className="w-full resize-none rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2 font-mono text-[10px] leading-relaxed text-[var(--tc-ink)] outline-none focus:border-[var(--tc-accent)]"
                    />

                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={targetDomainInput}
                        onChange={(e) => setTargetDomainInput(e.target.value)}
                        placeholder={
                          currentDomain
                            ? isEn ? `Default: ${currentDomain}` : `默认域名: ${currentDomain}`
                            : isEn ? "Target domain (e.g. github.com)" : "目标域名（如 github.com）"
                        }
                        className={`rounded-md border px-2 py-1 text-[10.5px] text-[var(--tc-ink)] outline-none ${
                          parsed.needsTargetDomain
                            ? "border-amber-500 bg-amber-500/15"
                            : "border-[var(--tc-border)] bg-[var(--tc-surface)] focus:border-[var(--tc-accent)]"
                        }`}
                      />
                      <input
                        type="text"
                        value={importDomainFilter}
                        onChange={(e) => setImportDomainFilter(e.target.value)}
                        placeholder={isEn ? "Filter domains (optional)" : "按域名过滤（可选）"}
                        className="rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10.5px] text-[var(--tc-ink)] outline-none focus:border-[var(--tc-accent)]"
                      />
                    </div>

                    {parsed.format !== "empty" && (
                      <div className="rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1.5 text-[10px] leading-relaxed text-[var(--tc-ink-muted)]">
                        {parsed.format === "unknown" ? (
                          <span className="text-rose-500">
                            {isEn
                              ? "Unrecognized format. Use JSON, storageState, Netscape cookies.txt, Set-Cookie, or name=value."
                              : "未识别格式，请使用 JSON、storageState、Netscape cookies.txt、Set-Cookie 或 name=value。"}
                          </span>
                        ) : parsed.needsTargetDomain ? (
                          <span className="text-amber-500">
                            {isEn
                              ? "Header cookies have no domain. Fill in Target Domain above."
                              : "请求头格式不含域名，请先在上方填写目标域名（如 github.com）。"}
                          </span>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--tc-ink)]">
                                {isEn ? FORMAT_LABELS[parsed.format]?.en : FORMAT_LABELS[parsed.format]?.zh}
                                {" · "}
                                {parsed.cookies.length} {isEn ? "cookies" : "条 Cookie"}
                                {parsedOrigins.length > 0
                                  ? ` + ${parsedOrigins.reduce((n, o) => n + o.localStorage.length, 0)} localStorage`
                                  : ""}
                              </span>
                              {(parsed.expiredSkipped > 0 || parsed.invalidSkipped > 0) && (
                                <span>
                                  {isEn
                                    ? `skip ${parsed.expiredSkipped} exp / ${parsed.invalidSkipped} bad`
                                    : `跳过 ${parsed.expiredSkipped} 过期 / ${parsed.invalidSkipped} 无效`}
                                </span>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--tc-ink-muted)]">
                      <label className="flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          checked={autoReloadOrOpen}
                          onChange={(e) => setAutoReloadOrOpen(e.target.checked)}
                          className="h-3 w-3 rounded"
                        />
                        <span>{isEn ? "Reload/open site after" : "导入后自动打开/刷新"}</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          checked={includeExpired}
                          onChange={(e) => setIncludeExpired(e.target.checked)}
                          className="h-3 w-3 rounded"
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
                          ? isEn ? "Importing…" : "导入中…"
                          : parsed.cookies.length > 0
                            ? isEn ? `Import ${parsed.cookies.length} Cookie(s)` : `导入 ${parsed.cookies.length} 条 Cookie`
                            : isEn ? "Import Cookies" : "导入 Cookie"}
                      </span>
                    </button>

                    <div className="space-y-1.5 border-t border-[var(--tc-border)] pt-2">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-medium text-[var(--tc-ink-muted)]">
                          {isEn ? "Export & Developer Formats" : "导出与开发者格式"}
                        </span>
                        <div className="flex items-center gap-1 rounded bg-[var(--tc-surface-muted)] p-0.5 text-[9.5px]">
                          {currentDomain && (
                            <button
                              type="button"
                              onClick={() => setExportScope("current")}
                              className={`rounded px-1.5 py-0.5 ${
                                effectiveExportScope === "current"
                                  ? "bg-[var(--tc-surface-elevated)] font-medium text-[var(--tc-ink)] shadow-xs"
                                  : "text-[var(--tc-ink-muted)]"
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
                                ? "bg-[var(--tc-surface-elevated)] font-medium text-[var(--tc-ink)] shadow-xs"
                                : "text-[var(--tc-ink-muted)]"
                            }`}
                          >
                            {isEn ? "All" : "全部"}
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("playwright", "download")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10px] font-medium text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" />
                          <span>storageState</span>
                        </button>
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("json", "download")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10px] font-medium text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" />
                          <span>JSON</span>
                        </button>
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("netscape", "download")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10px] font-medium text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          <Download className="h-3 w-3" />
                          <span>cookies.txt</span>
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("header", "copy")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 text-[10px] text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          {copiedKey === "header:copy" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                          <span>Cookie Header</span>
                        </button>
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("curl", "copy")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 text-[10px] text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          {copiedKey === "curl:copy" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                          <span>cURL</span>
                        </button>
                        <button
                          type="button"
                          disabled={cookieBusy}
                          onClick={() => void handleExport("json", "copy")}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 text-[10px] text-[var(--tc-ink)] hover:border-[var(--tc-accent)] disabled:opacity-50"
                        >
                          {copiedKey === "json:copy" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                          <span>Copy JSON</span>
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
