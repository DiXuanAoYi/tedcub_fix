import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Puzzle,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { shellBridge } from "../../shell-bridge";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

export type ExtensionPlatform = "chrome" | "edge" | "github" | "local";

export interface BrowserExtensionItem {
  id: string;
  serverId?: string;
  nativeId?: string;
  name: string;
  version?: string;
  platform?: string;
  storeId?: string;
  homepageUrl?: string;
  unpackedPath?: string;
  description?: string;
  enabled: boolean;
  installedAt?: number;
}

export interface BrowserExtensionSearchResult {
  id?: string;
  name: string;
  version?: string;
  description?: string;
  platform?: string;
  storeId?: string;
  homepageUrl?: string;
  author?: string;
}

interface ExtendedExtensionBridge {
  browserListExtensions?: () => Promise<BrowserExtensionItem[]>;
  browserInstallExtension?: (payload: {
    unpackedPath?: string;
    source?: string;
    storeId?: string;
  }) => Promise<{ ok: boolean; extension?: BrowserExtensionItem; error?: string }>;
  browserSetExtensionEnabled?: (payload: { id: string; enabled: boolean }) => Promise<boolean>;
  browserRemoveExtension?: (payload: { id: string }) => Promise<boolean>;
}

function getExtensionBridge(): ExtendedExtensionBridge {
  const sb = shellBridge as unknown as ExtendedExtensionBridge;
  const raw =
    typeof window !== "undefined"
      ? (window as unknown as { TedcubNativeShell?: ExtendedExtensionBridge }).TedcubNativeShell
      : undefined;
  return {
    browserListExtensions: sb.browserListExtensions ?? raw?.browserListExtensions,
    browserInstallExtension: sb.browserInstallExtension ?? raw?.browserInstallExtension,
    browserSetExtensionEnabled: sb.browserSetExtensionEnabled ?? raw?.browserSetExtensionEnabled,
    browserRemoveExtension: sb.browserRemoveExtension ?? raw?.browserRemoveExtension,
  };
}

function extractStoreIdFromInput(raw: string, platform: ExtensionPlatform): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (platform === "chrome") {
    const m = trimmed.match(/([a-p]{32})/i);
    if (m) return m[1].toLowerCase();
  }
  if (platform === "edge") {
    const m = trimmed.match(/([a-p]{32})/i);
    if (m) return m[1].toLowerCase();
  }
  return undefined;
}

function unwrapExtensionList(raw: unknown): BrowserExtensionItem[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { extensions?: unknown[]; results?: unknown[]; items?: unknown[] }).extensions ??
        (raw as { results?: unknown[] }).results ??
        (raw as { items?: unknown[] }).items ??
        [])
      : [];
  return arr
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => {
      const pathVal =
        typeof x.unpackedPath === "string"
          ? x.unpackedPath
          : typeof x.installPath === "string"
            ? x.installPath
            : undefined;
      return {
        id: String(x.id || x.storeId || x.name || ""),
        name: String(x.name || x.id || "Extension"),
        version: typeof x.version === "string" ? x.version : undefined,
        platform:
          typeof x.platform === "string"
            ? x.platform
            : typeof x.source === "string"
              ? x.source
              : undefined,
        storeId: typeof x.storeId === "string" ? x.storeId : undefined,
        homepageUrl: typeof x.homepageUrl === "string" ? x.homepageUrl : undefined,
        unpackedPath: pathVal,
        description: typeof x.description === "string" ? x.description : undefined,
        enabled: typeof x.enabled === "boolean" ? x.enabled : true,
        installedAt: typeof x.installedAt === "number" ? x.installedAt : undefined,
      };
    })
    .filter((x) => Boolean(x.id));
}

function unwrapSearchResults(raw: unknown): BrowserExtensionSearchResult[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { results?: unknown[]; extensions?: unknown[]; items?: unknown[] }).results ??
        (raw as { extensions?: unknown[] }).extensions ??
        (raw as { items?: unknown[] }).items ??
        [])
      : [];
  return arr
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      id: typeof x.id === "string" ? x.id : undefined,
      name: String(x.name || x.title || x.storeId || x.id || "Extension"),
      version: typeof x.version === "string" ? x.version : undefined,
      description: typeof x.description === "string" ? x.description : undefined,
      platform: typeof x.platform === "string" ? x.platform : undefined,
      storeId: typeof x.storeId === "string" ? x.storeId : undefined,
      homepageUrl: typeof x.homepageUrl === "string" ? x.homepageUrl : typeof x.url === "string" ? x.url : undefined,
      author: typeof x.author === "string" ? x.author : undefined,
    }));
}

export interface BrowserExtensionsPopoverProps {
  open: boolean;
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  installedCount: number;
  popoverRef: React.RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onInstalledCountChange?: (count: number) => void;
}

const PLATFORMS: Array<{ id: ExtensionPlatform; zh: string; en: string }> = [
  { id: "chrome", zh: "Chrome 商店", en: "Chrome Store" },
  { id: "edge", zh: "Edge 外接程序", en: "Edge Add-ons" },
  { id: "github", zh: "GitHub", en: "GitHub" },
  { id: "local", zh: "本地导入", en: "Local" },
];

export function BrowserExtensionsPopover({
  open,
  isEn,
  isNativeEngine,
  incognito,
  installedCount,
  popoverRef,
  onToggle,
  onClose,
  onInstalledCountChange,
}: BrowserExtensionsPopoverProps) {
  const [platform, setPlatform] = useState<ExtensionPlatform>("chrome");
  const [osPlatform, setOsPlatform] = useState<"macos" | "windows" | "linux" | "web">("web");
  const [queryOrSource, setQueryOrSource] = useState("");
  const [searchResults, setSearchResults] = useState<BrowserExtensionSearchResult[]>([]);
  const [installed, setInstalled] = useState<BrowserExtensionItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [searching, setSearching] = useState(false);
  const [installingKey, setInstallingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  const isWindowsNative = isNativeEngine && osPlatform === "windows";
  const isMacOsNative = isNativeEngine && osPlatform === "macos";

  useEffect(() => {
    void shellBridge.getShellInfo().then((info) => {
      setOsPlatform(info.platform);
    });
  }, []);

  const refreshInstalled = useCallback(async () => {
    setLoadingList(true);
    try {
      const extBridge = getExtensionBridge();
      const [serverResp, nativeList] = await Promise.all([
        fetch("/api/browser/extensions/installed")
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
        extBridge.browserListExtensions?.().catch(() => []) ?? Promise.resolve([]),
      ]);

      const serverItems = unwrapExtensionList(serverResp);
      const nativeItems = unwrapExtensionList(nativeList);
      const normalizeExtPath = (p?: string) => (p ? p.replace(/[\\/]+$/, "").toLowerCase() : "");
      const mergedList: BrowserExtensionItem[] = serverItems.map((item) => ({
        ...item,
        serverId: item.id,
      }));
      for (const nat of nativeItems) {
        const natPath = normalizeExtPath(nat.unpackedPath);
        const natName = nat.name.trim().toLowerCase();
        const matchIdx = mergedList.findIndex(
          (item) =>
            item.id === nat.id ||
            (nat.storeId && item.storeId === nat.storeId) ||
            (natPath && normalizeExtPath(item.unpackedPath) === natPath) ||
            (natName && item.name.trim().toLowerCase() === natName),
        );
        if (matchIdx >= 0) {
          const existing = mergedList[matchIdx];
          mergedList[matchIdx] = {
            ...existing,
            version: existing.version || nat.version,
            platform: existing.platform || nat.platform,
            storeId: existing.storeId || nat.storeId,
            homepageUrl: existing.homepageUrl || nat.homepageUrl,
            unpackedPath: existing.unpackedPath || nat.unpackedPath,
            description: existing.description || nat.description,
            enabled: nat.enabled,
            nativeId: nat.id,
          };
        } else {
          mergedList.push({
            ...nat,
            nativeId: nat.id,
          });
        }
      }
      setInstalled(mergedList);
      onInstalledCountChange?.(mergedList.length);
    } finally {
      setLoadingList(false);
    }
  }, [onInstalledCountChange]);

  useEffect(() => {
    if (open) {
      void refreshInstalled();
    }
  }, [open, refreshInstalled]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = queryOrSource.trim();
    if (!q || platform === "local") return;
    setSearching(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/browser/extensions/search?platform=${encodeURIComponent(platform)}&q=${encodeURIComponent(q)}`,
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setFeedback({
          tone: "error",
          text: err.error || (isEn ? `Search failed (${res.status})` : `搜索失败 (${res.status})`),
        });
        setSearchResults([]);
        return;
      }
      const data = await res.json();
      const list = unwrapSearchResults(data);
      setSearchResults(list);
      if (list.length === 0) {
        setFeedback({
          tone: "error",
          text: isEn
            ? "No matching extensions found; try pasting store URL or ID to install directly."
            : "未搜到结果，可直接粘贴商店链接或扩展 ID 点击安装。",
        });
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSearching(false);
    }
  };

  const handleInstall = async (opts: {
    source: string;
    storeId?: string;
    url?: string;
    unpackedPath?: string;
    key: string;
  }) => {
    if (installingKey) return;
    setInstallingKey(opts.key);
    setFeedback(null);
    try {
      const res = await fetch("/api/browser/extensions/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          source: opts.source,
          queryOrUrl: opts.source,
          storeId: opts.storeId,
          url: opts.url,
          unpackedPath: opts.unpackedPath,
          unpackedDirPath: opts.unpackedPath,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        extension?: BrowserExtensionItem;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.extension) {
        setFeedback({
          tone: "error",
          text:
            data.error ||
            (isEn ? `Install failed (${res.status})` : `安装扩展失败 (${res.status})`),
        });
        return;
      }
      const ext = data.extension;
      const extBridge = getExtensionBridge();
      if (isWindowsNative && extBridge.browserInstallExtension && ext.unpackedPath) {
        const nativeRes = await extBridge.browserInstallExtension({
          unpackedPath: ext.unpackedPath,
          source: ext.platform || platform,
          storeId: ext.storeId || ext.id,
        });
        if (!nativeRes?.ok) {
          setFeedback({
            tone: "error",
            text:
              nativeRes?.error ||
              (isEn
                ? `Unpacked on server, but WebView2 mount failed`
                : `服务端解包成功，但原生内核加载失败`),
          });
          await refreshInstalled();
          return;
        }
      }
      setFeedback({
        tone: "ok",
        text: isWindowsNative
          ? isEn
            ? `Installed & activated: ${ext.name}`
            : `已安装并挂载扩展：${ext.name}`
          : isEn
            ? `Downloaded & unpacked: ${ext.name}`
            : `已下载并解包扩展：${ext.name}`,
      });
      setQueryOrSource("");
      await refreshInstalled();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInstallingKey(null);
    }
  };

  const handlePickLocalExtension = async () => {
    const dir = await shellBridge.pickDirectory(
      isEn ? "Select unpacked browser extension folder" : "选择已解压的浏览器扩展目录 (含 manifest.json)",
    );
    if (!dir) return;
    setQueryOrSource(dir);
    await handleInstall({
      source: dir,
      unpackedPath: dir,
      key: `local:${dir}`,
    });
  };

  const handleToggleEnabled = async (item: BrowserExtensionItem) => {
    const nextEnabled = !item.enabled;
    const extBridge = getExtensionBridge();
    const targetNativeId = item.nativeId || item.id;
    if (isWindowsNative && extBridge.browserSetExtensionEnabled) {
      const ok = await extBridge.browserSetExtensionEnabled({
        id: targetNativeId,
        enabled: nextEnabled,
      });
      if (!ok) {
        setFeedback({
          tone: "error",
          text: isEn ? "Failed to update extension state" : "切换扩展启用状态失败",
        });
        return;
      }
    }
    setInstalled((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, enabled: nextEnabled } : x)),
    );
  };

  const handleRemove = async (item: BrowserExtensionItem) => {
    setFeedback(null);
    const extBridge = getExtensionBridge();
    try {
      if (item.serverId || !item.nativeId) {
        await fetch(`/api/browser/extensions/${encodeURIComponent(item.serverId || item.id)}`, {
          method: "DELETE",
        });
      }
      if (isWindowsNative && extBridge.browserRemoveExtension) {
        await extBridge.browserRemoveExtension({ id: item.nativeId || item.id });
      }
      setFeedback({
        tone: "ok",
        text: isEn ? `Removed ${item.name}` : `已卸载 ${item.name}`,
      });
      await refreshInstalled();
    } catch (err) {
      setFeedback({
        tone: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const hoverIntent = useHoverIntentPopover(open, onClose);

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
        title={isEn ? "Browser Extensions" : "浏览器扩展插件管理"}
        aria-label={isEn ? "Browser Extensions" : "扩展插件"}
        className={`relative inline-flex h-[26px] w-[26px] items-center justify-center rounded-md border transition ${
          open
            ? incognito
              ? "border-amber-400/70 bg-slate-700 text-amber-200"
              : "border-violet-300 bg-violet-50 text-violet-700"
            : incognito
              ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700 hover:text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        <Puzzle className="h-3.5 w-3.5" />
        {installedCount > 0 && (
          <span className="pointer-events-none absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-violet-600 px-1 text-[9px] font-semibold leading-none text-white">
            {installedCount > 9 ? "9+" : installedCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-[95] pt-1.5">
        <div
          role="dialog"
          aria-label={isEn ? "Browser Extensions Manager" : "浏览器扩展插件管理"}
          className="flex max-h-[74vh] w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Puzzle className="h-3.5 w-3.5 text-violet-600" />
              <span>{isEn ? "Browser Extensions" : "扩展插件管理"}</span>
              {installed.length > 0 && (
                <span className="rounded-full bg-violet-100 px-1.5 text-[10px] font-medium text-violet-700">
                  {installed.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void refreshInstalled()}
                title={isEn ? "Refresh" : "刷新列表"}
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                title={isEn ? "Close" : "关闭"}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Compatibility Notice */}
          <div
            className={`flex items-start gap-2 border-b px-3 py-2 text-[10.5px] leading-snug ${
              isWindowsNative
                ? "border-emerald-100 bg-emerald-50/80 text-emerald-800"
                : "border-amber-100 bg-amber-50/85 text-amber-800"
            }`}
          >
            {isWindowsNative ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            )}
            <span>
              {isWindowsNative
                ? isEn
                  ? "Windows WebView2 native extension runtime ready — installed extensions activate directly in this browser."
                  : "Windows WebView2 原生扩展引擎已就绪，安装后将直接挂载到内置浏览器生效。"
                : isMacOsNative
                  ? isEn
                    ? "macOS WKWebView does not execute Chromium unpacked extensions natively yet. Extensions installed here are unpacked & synced on the server for Windows."
                    : "当前为 macOS WKWebView 内核：暂不支持直接运行 Chromium 解包扩展；此处安装会解包保存在服务端以供同步与管理。"
                  : isEn
                    ? "Web / iframe fallback mode: runtime execution requires Tedcub Windows Desktop (WebView2). You can still search & manage packages on the server."
                    : "当前为纯网页降级模式：扩展实时执行需在 Tedcub Windows 桌面原生端（WebView2）下使用，此处仍可搜索并管理服务端扩展包。"}
            </span>
          </div>

          {/* Platform tabs */}
          <div className="grid grid-cols-4 gap-1 border-b border-slate-100 bg-slate-50/60 p-1.5 text-[10.5px]">
            {PLATFORMS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPlatform(p.id);
                  setSearchResults([]);
                  setFeedback(null);
                }}
                className={`rounded-md py-1 font-medium transition ${
                  platform === p.id
                    ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {isEn ? p.en : p.zh}
              </button>
            ))}
          </div>

          {/* Search / Install input */}
          <div className="space-y-2 border-b border-slate-100 px-3 py-2.5">
            {platform === "local" ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={queryOrSource}
                    onChange={(e) => setQueryOrSource(e.target.value)}
                    placeholder={
                      isEn
                        ? "Paste unpacked folder / .crx / .zip path…"
                        : "输入本地扩展目录路径（含 manifest.json）或 .crx/.zip…"
                    }
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[10.5px] outline-none focus:border-violet-400 focus:bg-white"
                  />
                  {isNativeEngine && (
                    <button
                      type="button"
                      onClick={() => void handlePickLocalExtension()}
                      title={isEn ? "Browse folder" : "选择目录"}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{isEn ? "Pick" : "选择"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!queryOrSource.trim() || installingKey !== null}
                    onClick={() =>
                      void handleInstall({
                        source: queryOrSource.trim(),
                        unpackedPath: queryOrSource.trim(),
                        key: `local:${queryOrSource.trim()}`,
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-[10.5px] font-medium text-white hover:bg-violet-700 disabled:opacity-45"
                  >
                    {installingKey ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{isEn ? "Install" : "导入"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSearch(e)} className="flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 focus-within:border-violet-400 focus-within:bg-white">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={queryOrSource}
                    onChange={(e) => setQueryOrSource(e.target.value)}
                    placeholder={
                      platform === "github"
                        ? isEn
                          ? "Search or paste GitHub repo / release URL…"
                          : "搜索关键词，或粘贴 GitHub 仓库/Release 链接…"
                        : isEn
                          ? "Search keywords or paste store URL / ID…"
                          : "搜索关键词，或粘贴商店 URL / 扩展 ID…"
                    }
                    className="min-w-0 flex-1 bg-transparent text-[11px] outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!queryOrSource.trim() || searching}
                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                >
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isEn ? (
                    "Search"
                  ) : (
                    "搜索"
                  )}
                </button>
                <button
                  type="button"
                  disabled={!queryOrSource.trim() || installingKey !== null}
                  onClick={() => {
                    const trimmed = queryOrSource.trim();
                    const storeId = extractStoreIdFromInput(trimmed, platform);
                    void handleInstall({
                      source: trimmed,
                      storeId,
                      url: /^https?:\/\//i.test(trimmed) ? trimmed : undefined,
                      key: `direct:${trimmed}`,
                    });
                  }}
                  title={isEn ? "Download & install directly from URL/ID" : "按链接/ID 一键下载安装"}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-[10.5px] font-medium text-white hover:bg-violet-700 disabled:opacity-45"
                >
                  {installingKey?.startsWith("direct:") ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  <span>{isEn ? "Install" : "安装"}</span>
                </button>
              </form>
            )}

            {feedback && (
              <div
                className={`rounded-md px-2 py-1 text-[10.5px] leading-snug ${
                  feedback.tone === "error"
                    ? "bg-rose-50 text-rose-700"
                    : "bg-emerald-50 text-emerald-700"
                }`}
              >
                {feedback.text}
              </div>
            )}
          </div>

          {/* Results + Installed list */}
          <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
            {searchResults.length > 0 && (
              <div className="p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase text-slate-400">
                  <span>
                    {isEn
                      ? `Search Results (${searchResults.length})`
                      : `搜索结果 (${searchResults.length})`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSearchResults([])}
                    className="text-slate-400 hover:text-slate-700"
                  >
                    {isEn ? "Clear" : "清空"}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {searchResults.map((r, i) => {
                    const key = `sr:${r.storeId || r.id || r.homepageUrl || i}`;
                    const busy = installingKey === key;
                    return (
                      <div
                        key={key}
                        className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[11.5px] font-medium text-slate-800">
                              {r.name}
                            </span>
                            {r.version && (
                              <span className="rounded bg-slate-200/70 px-1 text-[9.5px] font-mono text-slate-600">
                                v{r.version}
                              </span>
                            )}
                          </div>
                          {r.description && (
                            <div className="mt-0.5 line-clamp-2 text-[10.5px] text-slate-500">
                              {r.description}
                            </div>
                          )}
                          {(r.storeId || r.homepageUrl) && (
                            <div className="mt-0.5 truncate font-mono text-[9.5px] text-slate-400">
                              {r.storeId || r.homepageUrl}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={installingKey !== null}
                          onClick={() =>
                            void handleInstall({
                              source: r.homepageUrl || r.storeId || r.name,
                              storeId: r.storeId || r.id,
                              url: r.homepageUrl,
                              key,
                            })
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-violet-600 px-2 py-1 text-[10.5px] font-medium text-white hover:bg-violet-700 disabled:opacity-45"
                        >
                          {busy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          <span>{isEn ? "Install" : "安装"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="p-2.5">
              <div className="mb-1.5 text-[10px] font-semibold uppercase text-slate-400">
                {isEn
                  ? `Installed Extensions (${installed.length})`
                  : `已安装扩展 (${installed.length})`}
              </div>
              {loadingList && installed.length === 0 ? (
                <div className="py-6 text-center text-[11px] text-slate-400">
                  {isEn ? "Loading…" : "正在加载已安装扩展…"}
                </div>
              ) : installed.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 px-3 py-6 text-center text-[11px] text-slate-400">
                  {isEn
                    ? "No extensions installed yet. Search or paste a Chrome/Edge/GitHub extension above."
                    : "暂未安装扩展。可在上方切换平台搜索，或直接粘贴扩展链接/ID 安装。"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {installed.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/80 bg-white p-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[11.5px] font-medium text-slate-800">
                            {item.name}
                          </span>
                          {item.version && (
                            <span className="rounded bg-slate-100 px-1 font-mono text-[9.5px] text-slate-500">
                              v{item.version}
                            </span>
                          )}
                          {item.platform && (
                            <span className="rounded bg-violet-50 px-1.5 text-[9.5px] font-medium text-violet-700">
                              {item.platform}
                            </span>
                          )}
                        </div>
                        {item.unpackedPath && (
                          <div
                            title={item.unpackedPath}
                            className="mt-0.5 truncate font-mono text-[9.5px] text-slate-400"
                          >
                            {item.unpackedPath}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.homepageUrl && (
                          <a
                            href={item.homepageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={isEn ? "Open homepage" : "打开主页"}
                            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.enabled}
                          onClick={() => void handleToggleEnabled(item)}
                          title={
                            item.enabled
                              ? isEn
                                ? "Disable extension"
                                : "禁用扩展"
                              : isEn
                                ? "Enable extension"
                                : "启用扩展"
                          }
                          className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full transition ${
                            item.enabled ? "bg-emerald-500" : "bg-slate-300"
                          }`}
                        >
                          <span
                            className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-2xs transition ${
                              item.enabled ? "translate-x-3.5" : "translate-x-0.5"
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemove(item)}
                          title={isEn ? "Uninstall" : "卸载删除"}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        </div>
      )}
    </div>
  );
}
