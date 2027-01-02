import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  Puzzle,
  RefreshCw,
  RotateCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { shellBridge } from "../../shell-bridge";
import {
  buildExtensionsBackupPayload,
  formatBytesCompact,
  isHighRiskPermission,
  loadBrowserExtensionPrefs,
  parseExtensionsBackupPayload,
  resolveExtensionActionUrl,
  resolveExtensionPageUrl,
  saveBrowserExtensionPrefs,
  toggleIdInList,
  type BrowserExtensionPrefs,
} from "../../utils/browser-extensions-prefs";
import { useHoverIntentPopover } from "./useHoverIntentPopover";
import { auditExtensionPermissions } from "../../utils/extension-audit";

export type ExtensionPlatform = "chrome" | "edge" | "github" | "local";
export type DiscoverPlatform = "all" | "chrome" | "edge" | "github";
export type ExtensionTab = "installed" | "discover" | "local" | "migrate";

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
  manifestVersion?: number;
  permissions?: string[];
  hostPermissions?: string[];
  optionsPage?: string;
  popupPage?: string;
  sidePanelPage?: string;
  sizeBytes?: number;
  iconDataUrl?: string;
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
  iconText?: string;
  category?: string;
}

interface ExtensionUpdateInfo {
  id: string;
  currentVersion: string;
  latestVersion?: string;
  hasUpdate: boolean;
  updateSourceUrl?: string;
}

interface LocalBrowserCandidate {
  storeId: string;
  name: string;
  version: string;
  description?: string;
  browser: "chrome" | "edge";
  profile: string;
  unpackedPath: string;
  alreadyInstalled: boolean;
  iconDataUrl?: string;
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
  if (platform === "chrome" || platform === "edge") {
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
        manifestVersion: typeof x.manifestVersion === "number" ? x.manifestVersion : undefined,
        permissions: Array.isArray(x.permissions)
          ? x.permissions.filter((p): p is string => typeof p === "string")
          : undefined,
        hostPermissions: Array.isArray(x.hostPermissions)
          ? x.hostPermissions.filter((p): p is string => typeof p === "string")
          : undefined,
        optionsPage: typeof x.optionsPage === "string" ? x.optionsPage : undefined,
        popupPage: typeof x.popupPage === "string" ? x.popupPage : undefined,
        sidePanelPage: typeof x.sidePanelPage === "string" ? x.sidePanelPage : undefined,
        sizeBytes: typeof x.sizeBytes === "number" ? x.sizeBytes : undefined,
        iconDataUrl: typeof x.iconDataUrl === "string" ? x.iconDataUrl : undefined,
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
    .map((x) => {
      const id = typeof x.id === "string" && x.id.trim() ? x.id.trim() : undefined;
      const storeId =
        typeof x.storeId === "string" && x.storeId.trim() ? x.storeId.trim() : id;
      const homepageUrl =
        typeof x.homepageUrl === "string" && x.homepageUrl.trim()
          ? x.homepageUrl.trim()
          : typeof x.storeUrl === "string" && x.storeUrl.trim()
            ? x.storeUrl.trim()
            : typeof x.url === "string" && x.url.trim()
              ? x.url.trim()
              : undefined;
      return {
        id,
        name: String(x.name || x.title || storeId || id || "Extension"),
        version: typeof x.version === "string" ? x.version : undefined,
        description: typeof x.description === "string" ? x.description : undefined,
        platform: typeof x.platform === "string" ? x.platform : undefined,
        storeId,
        homepageUrl,
        author:
          typeof x.author === "string"
            ? x.author
            : typeof x.publisher === "string"
              ? x.publisher
              : undefined,
        iconText: typeof x.iconText === "string" ? x.iconText : undefined,
        category: typeof x.category === "string" ? x.category : undefined,
      };
    });
}

function findInstalledForSearchResult(
  result: BrowserExtensionSearchResult,
  installed: BrowserExtensionItem[],
): BrowserExtensionItem | undefined {
  const rStoreId = (result.storeId || result.id || "").trim().toLowerCase();
  const rUrl = (result.homepageUrl || "").trim().toLowerCase().replace(/\/+$/, "");
  const rName = (result.name || "").trim().toLowerCase();
  return installed.find((item) => {
    const iStoreId = (item.storeId || "").trim().toLowerCase();
    const iId = (item.id || "").trim().toLowerCase();
    const iServerId = (item.serverId || "").trim().toLowerCase();
    const iUrl = (item.homepageUrl || "").trim().toLowerCase().replace(/\/+$/, "");
    const iName = (item.name || "").trim().toLowerCase();
    if (rStoreId) {
      if (iStoreId && iStoreId === rStoreId) return true;
      if (iId === rStoreId || iServerId === rStoreId) return true;
      if (iId.endsWith(`-${rStoreId}`) || iServerId.endsWith(`-${rStoreId}`)) return true;
    }
    if (rUrl && iUrl && iUrl === rUrl) return true;
    if (rName && iName && iName === rName) return true;
    return false;
  });
}

function mergeExtensions(
  nativeList: BrowserExtensionItem[],
  serverList: BrowserExtensionItem[],
): BrowserExtensionItem[] {
  const merged: BrowserExtensionItem[] = [];
  const usedServerIds = new Set<string>();

  for (const n of nativeList) {
    const match = serverList.find(
      (s) =>
        (n.unpackedPath &&
          s.unpackedPath &&
          n.unpackedPath.toLowerCase() === s.unpackedPath.toLowerCase()) ||
        (n.storeId && s.storeId && n.storeId.toLowerCase() === s.storeId.toLowerCase()) ||
        n.id === s.id ||
        n.name.toLowerCase() === s.name.toLowerCase(),
    );
    if (match) {
      usedServerIds.add(match.id);
      merged.push({
        ...match,
        ...n,
        id: n.id,
        nativeId: n.id,
        serverId: match.id,
        name: n.name || match.name,
        version: n.version || match.version,
        platform: match.platform || n.platform,
        storeId: match.storeId || n.storeId,
        homepageUrl: match.homepageUrl || n.homepageUrl,
        unpackedPath: n.unpackedPath || match.unpackedPath,
        description: match.description || n.description,
        manifestVersion: match.manifestVersion,
        permissions: match.permissions,
        hostPermissions: match.hostPermissions,
        optionsPage: match.optionsPage,
        popupPage: match.popupPage,
        sidePanelPage: match.sidePanelPage,
        sizeBytes: match.sizeBytes,
        iconDataUrl: match.iconDataUrl,
        enabled: n.enabled,
      });
    } else {
      merged.push({
        ...n,
        nativeId: n.id,
      });
    }
  }

  for (const s of serverList) {
    if (!usedServerIds.has(s.id)) {
      merged.push({
        ...s,
        serverId: s.id,
        enabled: true,
      });
    }
  }

  return merged;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read archive file"));
    reader.readAsDataURL(file);
  });
}

function getPlatformBadgeMeta(platform?: string): { label: string; tone: string } {
  const p = (platform || "").toLowerCase();
  if (p === "chrome") return { label: "Chrome", tone: "bg-sky-500/15 text-sky-400 border-sky-500/30" };
  if (p === "edge") return { label: "Edge", tone: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30" };
  if (p === "github") return { label: "GitHub", tone: "bg-purple-500/15 text-purple-400 border-purple-500/30" };
  return { label: "本地", tone: "bg-amber-500/15 text-amber-400 border-amber-500/30" };
}

const DISCOVER_CATEGORIES = [
  { id: "all", zh: "全部推荐", en: "All" },
  { id: "translate", zh: "翻译阅读", en: "Translate" },
  { id: "adblock", zh: "广告拦截", en: "Adblock" },
  { id: "dev", zh: "开发调试", en: "DevTools" },
  { id: "script", zh: "效率脚本", en: "Scripts" },
  { id: "theme", zh: "护眼主题", en: "Themes" },
] as const;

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
  onInstalledExtensionsChange?: (items: BrowserExtensionItem[]) => void;
  onOpenExtensionPage?: (url: string, title?: string) => void;
  onOpenExtensionPopup?: (
    ext: BrowserExtensionItem,
    anchor?: { x: number; y: number },
    opts?: { kind?: "popup" | "sidepanel" },
  ) => void;
  onFullCenterOpenChange?: (open: boolean) => void;
  pinnedIds?: string[];
  onTogglePin?: (id: string) => void;
}

export const BrowserExtensionsPopover: React.FC<BrowserExtensionsPopoverProps> = ({
  open,
  isEn,
  isNativeEngine,
  incognito,
  installedCount,
  popoverRef,
  onToggle,
  onClose,
  onInstalledCountChange,
  onInstalledExtensionsChange,
  onOpenExtensionPage,
  onOpenExtensionPopup,
  onFullCenterOpenChange,
  pinnedIds: externalPinnedIds,
  onTogglePin: externalOnTogglePin,
}) => {
  const [fullCenterOpen, setFullCenterOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ExtensionTab>("installed");
  const [discoverPlatform, setDiscoverPlatform] = useState<DiscoverPlatform>("all");
  const [discoverCategory, setDiscoverCategory] = useState<string>("all");
  const [queryInput, setQueryInput] = useState("");
  const [installedFilter, setInstalledFilter] = useState("");
  const [installedStatusFilter, setInstalledStatusFilter] = useState<"all" | "enabled" | "updates">("all");
  const [localDirInput, setLocalDirInput] = useState("");
  const [extensions, setExtensions] = useState<BrowserExtensionItem[]>([]);
  const [searchResults, setSearchResults] = useState<BrowserExtensionSearchResult[]>([]);
  const [updatesMap, setUpdatesMap] = useState<Record<string, ExtensionUpdateInfo>>({});
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [expandedDetailIds, setExpandedDetailIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<BrowserExtensionPrefs>(() => loadBrowserExtensionPrefs());
  const effectivePinnedIds = externalPinnedIds ?? prefs.pinnedIds;

  const [loadingList, setLoadingList] = useState(false);
  const [searching, setSearching] = useState(false);
  const [installingKey, setInstallingKey] = useState<string | null>(null);
  const [installStage, setInstallStage] = useState<{ step: number; label: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [dragOverArchive, setDragOverArchive] = useState(false);

  // Local browser migration state
  const [localCandidates, setLocalCandidates] = useState<LocalBrowserCandidate[]>([]);
  const [scanningLocalBrowsers, setScanningLocalBrowsers] = useState(false);
  const [selectedMigrateKeys, setSelectedMigrateKeys] = useState<Record<string, boolean>>({});
  const [migratingProgress, setMigratingProgress] = useState<{ done: number; total: number; currentName: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupImportInputRef = useRef<HTMLInputElement | null>(null);
  const hoverIntent = useHoverIntentPopover(open && !fullCenterOpen, onClose);

  const updateFullCenter = useCallback(
    (next: boolean) => {
      setFullCenterOpen(next);
      onFullCenterOpenChange?.(next);
    },
    [onFullCenterOpenChange],
  );

  const handleTogglePin = useCallback(
    (id: string) => {
      if (externalOnTogglePin) {
        externalOnTogglePin(id);
        return;
      }
      setPrefs((prev) => {
        const next: BrowserExtensionPrefs = {
          ...prev,
          pinnedIds: toggleIdInList(prev.pinnedIds, id),
        };
        saveBrowserExtensionPrefs(next);
        return next;
      });
    },
    [externalOnTogglePin],
  );

  const handleToggleIncognito = useCallback((id: string) => {
    setPrefs((prev) => {
      const next: BrowserExtensionPrefs = {
        ...prev,
        incognitoAllowedIds: toggleIdInList(prev.incognitoAllowedIds, id),
      };
      saveBrowserExtensionPrefs(next);
      return next;
    });
  }, []);

  const refreshInstalled = useCallback(async () => {
    setLoadingList(true);
    try {
      const bridge = getExtensionBridge();
      const [nativeRaw, serverRes] = await Promise.all([
        isNativeEngine && bridge.browserListExtensions
          ? bridge.browserListExtensions().catch(() => [])
          : Promise.resolve([]),
        fetch("/api/browser/extensions/installed")
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
      ]);
      const nativeList = unwrapExtensionList(nativeRaw);
      const serverList = unwrapExtensionList(serverRes);
      const merged = mergeExtensions(nativeList, serverList);
      setExtensions(merged);
      onInstalledCountChange?.(merged.length);
      onInstalledExtensionsChange?.(merged);
    } finally {
      setLoadingList(false);
    }
  }, [isNativeEngine, onInstalledCountChange, onInstalledExtensionsChange]);

  // Initial load on mount so address-bar pinned toolbar & badge stay fresh
  useEffect(() => {
    void refreshInstalled();
  }, [refreshInstalled]);

  useEffect(() => {
    if (open || fullCenterOpen) {
      setStatusMsg(null);
      void refreshInstalled();
    }
  }, [open, fullCenterOpen, refreshInstalled]);

  const mountInNative = useCallback(
    async (
      unpackedPath: string | undefined,
      source: ExtensionPlatform,
      storeId?: string,
    ): Promise<{ mounted: boolean; error?: string }> => {
      if (!unpackedPath) return { mounted: false };
      const bridge = getExtensionBridge();
      if (!isNativeEngine || !bridge.browserInstallExtension) {
        return { mounted: false };
      }
      const res = await bridge.browserInstallExtension({
        unpackedPath,
        source,
        storeId,
      });
      if (!res?.ok) {
        return { mounted: false, error: res?.error || "WebView2 mount failed" };
      }
      return { mounted: true };
    },
    [isNativeEngine],
  );

  const handleSearch = useCallback(
    async (overridePlatform?: DiscoverPlatform, overrideCategory?: string, overrideQuery?: string) => {
      const q = (overrideQuery ?? queryInput).trim();
      const plat = overridePlatform ?? discoverPlatform;
      const cat = overrideCategory ?? discoverCategory;
      setSearching(true);
      setStatusMsg(null);
      try {
        const params = new URLSearchParams({
          platform: plat,
          q,
          ...(cat && cat !== "all" ? { category: cat } : {}),
        });
        const res = await fetch(`/api/browser/extensions/search?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            (data as { error?: string }).error || `Search failed (HTTP ${res.status})`,
          );
        }
        setSearchResults(unwrapSearchResults(data));
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setSearching(false);
      }
    },
    [discoverPlatform, discoverCategory, queryInput],
  );

  // Auto-load curated results when entering discover tab
  useEffect(() => {
    if ((open || fullCenterOpen) && activeTab === "discover" && searchResults.length === 0 && !searching) {
      void handleSearch(discoverPlatform, discoverCategory, queryInput);
    }
  }, [open, fullCenterOpen, activeTab, searchResults.length, searching, discoverPlatform, discoverCategory, queryInput, handleSearch]);

  const handleScanLocalBrowsers = useCallback(async () => {
    setScanningLocalBrowsers(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/browser/extensions/scan-local-browsers");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !(data as { ok?: boolean }).ok) {
        throw new Error((data as { error?: string }).error || `Scan failed (HTTP ${res.status})`);
      }
      const list = Array.isArray((data as { candidates?: LocalBrowserCandidate[] }).candidates)
        ? (data as { candidates: LocalBrowserCandidate[] }).candidates
        : [];
      setLocalCandidates(list);
      const defaultSelected: Record<string, boolean> = {};
      for (const item of list) {
        if (!item.alreadyInstalled) {
          defaultSelected[`${item.browser}:${item.storeId}`] = true;
        }
      }
      setSelectedMigrateKeys(defaultSelected);
    } catch (err) {
      setStatusMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setScanningLocalBrowsers(false);
    }
  }, []);

  useEffect(() => {
    if ((open || fullCenterOpen) && activeTab === "migrate" && localCandidates.length === 0 && !scanningLocalBrowsers) {
      void handleScanLocalBrowsers();
    }
  }, [open, fullCenterOpen, activeTab, localCandidates.length, scanningLocalBrowsers, handleScanLocalBrowsers]);

  const handleInstallFromRemote = useCallback(
    async (
      platform: ExtensionPlatform,
      targetInput: string,
      key: string,
      storeIdHint?: string,
    ) => {
      const trimmed = targetInput.trim();
      if (!trimmed) return;
      setInstallingKey(key);
      setStatusMsg(null);
      setInstallStage({ step: 1, label: isEn ? "Connecting to source…" : "1/4 连接扩展下载源…" });

      const stageTimer1 = window.setTimeout(() => {
        setInstallStage({ step: 2, label: isEn ? "Downloading package…" : "2/4 正在下载扩展包…" });
      }, 650);
      const stageTimer2 = window.setTimeout(() => {
        setInstallStage({ step: 3, label: isEn ? "Unpacking & verifying…" : "3/4 解包与安全校验中…" });
      }, 2400);

      try {
        const storeId = storeIdHint || extractStoreIdFromInput(trimmed, platform);
        const res = await fetch("/api/browser/extensions/install", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform,
            queryOrUrl: trimmed,
            url: /^https?:\/\//i.test(trimmed) ? trimmed : undefined,
            storeId,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          extension?: BrowserExtensionItem;
          unpackedPath?: string;
        };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Install failed (HTTP ${res.status})`);
        }
        setInstallStage({ step: 4, label: isEn ? "Mounting in WebView2…" : "4/4 正在挂载到内置浏览器…" });
        const ext = data.extension;
        const unpackedPath = ext?.unpackedPath || data.unpackedPath;
        const mountRes = await mountInNative(unpackedPath, platform, ext?.storeId || storeId);
        await refreshInstalled();
        if (mountRes.error) {
          setStatusMsg({
            kind: "error",
            text: isEn
              ? `Downloaded to local cache, but native mount failed: ${mountRes.error}`
              : `已下载解包，但原生浏览器挂载失败：${mountRes.error}`,
          });
        } else {
          setStatusMsg({
            kind: "ok",
            text: isEn
              ? `Installed ${ext?.name || "extension"}`
              : `已成功安装「${ext?.name || "扩展"}」`,
          });
        }
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        window.clearTimeout(stageTimer1);
        window.clearTimeout(stageTimer2);
        setInstallingKey(null);
        setInstallStage(null);
      }
    },
    [isEn, mountInNative, refreshInstalled],
  );

  const handleInstallLocalDir = useCallback(
    async (dirPath: string) => {
      const trimmed = dirPath.trim();
      if (!trimmed) return;
      setInstallingKey("local-dir");
      setStatusMsg(null);
      try {
        const res = await fetch("/api/browser/extensions/install", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: "local",
            unpackedDirPath: trimmed,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          extension?: BrowserExtensionItem;
          unpackedPath?: string;
        };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Local install failed (HTTP ${res.status})`);
        }
        const unpackedPath = data.extension?.unpackedPath || data.unpackedPath || trimmed;
        const mountRes = await mountInNative(unpackedPath, "local", data.extension?.storeId);
        await refreshInstalled();
        setLocalDirInput("");
        setActiveTab("installed");
        setStatusMsg(
          mountRes.error
            ? { kind: "error", text: mountRes.error }
            : {
                kind: "ok",
                text: isEn
                  ? `Loaded unpacked extension: ${data.extension?.name || trimmed}`
                  : `已加载本地扩展「${data.extension?.name || trimmed}」`,
              },
        );
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setInstallingKey(null);
      }
    },
    [isEn, mountInNative, refreshInstalled],
  );

  const handlePickUnpackedDir = useCallback(async () => {
    const picked = await shellBridge.pickDirectory(
      isEn ? "Select unpacked extension folder (contains manifest.json)" : "选择已解压扩展目录（含 manifest.json）",
    );
    if (picked) {
      setLocalDirInput(picked);
      await handleInstallLocalDir(picked);
    }
  }, [handleInstallLocalDir, isEn]);

  const handleArchiveFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith(".crx") && !lower.endsWith(".zip")) {
        setStatusMsg({
          kind: "error",
          text: isEn ? "Only .crx or .zip extension archives are supported." : "仅支持 .crx 或 .zip 扩展压缩包。",
        });
        return;
      }
      setInstallingKey("local-archive");
      setStatusMsg(null);
      try {
        const archiveBase64 = await readFileAsBase64(file);
        const res = await fetch("/api/browser/extensions/install", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: "local",
            fileName: file.name,
            archiveBase64,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          extension?: BrowserExtensionItem;
          unpackedPath?: string;
        };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Archive install failed (HTTP ${res.status})`);
        }
        const unpackedPath = data.extension?.unpackedPath || data.unpackedPath;
        const mountRes = await mountInNative(unpackedPath, "local", data.extension?.storeId);
        await refreshInstalled();
        setActiveTab("installed");
        setStatusMsg(
          mountRes.error
            ? { kind: "error", text: mountRes.error }
            : {
                kind: "ok",
                text: isEn
                  ? `Installed ${data.extension?.name || file.name}`
                  : `已安装本地包「${data.extension?.name || file.name}」`,
              },
        );
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setInstallingKey(null);
      }
    },
    [isEn, mountInNative, refreshInstalled],
  );

  const handleToggleEnabled = useCallback(
    async (item: BrowserExtensionItem) => {
      const bridge = getExtensionBridge();
      const targetId = item.nativeId || item.id;
      const nextEnabled = !item.enabled;
      setBusyId(item.id);
      try {
        if (isNativeEngine && bridge.browserSetExtensionEnabled) {
          await bridge.browserSetExtensionEnabled({ id: targetId, enabled: nextEnabled });
        }
        setExtensions((prev) => {
          const next = prev.map((x) => (x.id === item.id ? { ...x, enabled: nextEnabled } : x));
          onInstalledExtensionsChange?.(next);
          return next;
        });
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusyId(null);
      }
    },
    [isNativeEngine, onInstalledExtensionsChange],
  );

  const handleReloadExtension = useCallback(
    async (item: BrowserExtensionItem) => {
      const serverId = item.serverId || item.id;
      setBusyId(item.id);
      setStatusMsg(null);
      try {
        const res = await fetch(`/api/browser/extensions/${encodeURIComponent(serverId)}/reload`, {
          method: "POST",
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          extension?: BrowserExtensionItem;
        };
        if (!res.ok || data.ok === false) {
          throw new Error(data.error || `Reload failed (HTTP ${res.status})`);
        }
        const bridge = getExtensionBridge();
        if (isNativeEngine && item.nativeId && bridge.browserRemoveExtension) {
          await bridge.browserRemoveExtension({ id: item.nativeId }).catch(() => false);
        }
        const unpackedPath = data.extension?.unpackedPath || item.unpackedPath;
        await mountInNative(
          unpackedPath,
          (item.platform as ExtensionPlatform) || "local",
          item.storeId,
        );
        await refreshInstalled();
        setStatusMsg({
          kind: "ok",
          text: isEn
            ? `Hot-reloaded ${data.extension?.name || item.name} (v${data.extension?.version || item.version || ""})`
            : `已热重载「${data.extension?.name || item.name}」(v${data.extension?.version || item.version || ""})`,
        });
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusyId(null);
      }
    },
    [isEn, isNativeEngine, mountInNative, refreshInstalled],
  );

  const handleRemove = useCallback(
    async (item: BrowserExtensionItem) => {
      const bridge = getExtensionBridge();
      setBusyId(item.id);
      setStatusMsg(null);
      try {
        if (isNativeEngine && item.nativeId && bridge.browserRemoveExtension) {
          await bridge.browserRemoveExtension({ id: item.nativeId }).catch(() => false);
        }
        if (item.serverId) {
          await fetch(`/api/browser/extensions/${encodeURIComponent(item.serverId)}`, {
            method: "DELETE",
          }).catch(() => undefined);
        }
        await refreshInstalled();
        setStatusMsg({
          kind: "ok",
          text: isEn ? `Removed ${item.name}` : `已移除扩展「${item.name}」`,
        });
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      } finally {
        setBusyId(null);
      }
    },
    [isEn, isNativeEngine, refreshInstalled],
  );

  const handleCheckUpdates = useCallback(async () => {
    setCheckingUpdates(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/browser/extensions/check-updates", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        updates?: ExtensionUpdateInfo[];
      };
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `Check updates failed (HTTP ${res.status})`);
      }
      const nextMap: Record<string, ExtensionUpdateInfo> = {};
      let availableCount = 0;
      for (const u of data.updates || []) {
        nextMap[u.id] = u;
        if (u.hasUpdate) availableCount += 1;
      }
      setUpdatesMap(nextMap);
      setStatusMsg({
        kind: "ok",
        text:
          availableCount > 0
            ? isEn
              ? `Found ${availableCount} extension update(s)`
              : `发现 ${availableCount} 个扩展有新版本可更新`
            : isEn
              ? "All extensions are up to date"
              : "所有已安装扩展均为最新版本",
      });
    } catch (err) {
      setStatusMsg({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCheckingUpdates(false);
    }
  }, [isEn]);

  const handleToggleSafeMode = useCallback(async () => {
    const bridge = getExtensionBridge();
    const isInSafeMode = prefs.safeModeBackupIds !== null;
    setBusyId("__safemode__");
    try {
      if (!isInSafeMode) {
        const enabledIds = extensions.filter((e) => e.enabled).map((e) => e.id);
        for (const ext of extensions) {
          if (ext.enabled && isNativeEngine && bridge.browserSetExtensionEnabled) {
            await bridge.browserSetExtensionEnabled({
              id: ext.nativeId || ext.id,
              enabled: false,
            });
          }
        }
        const nextPrefs: BrowserExtensionPrefs = { ...prefs, safeModeBackupIds: enabledIds };
        setPrefs(nextPrefs);
        saveBrowserExtensionPrefs(nextPrefs);
        setExtensions((prev) => {
          const next = prev.map((e) => ({ ...e, enabled: false }));
          onInstalledExtensionsChange?.(next);
          return next;
        });
        setStatusMsg({
          kind: "ok",
          text: isEn
            ? `Safe Mode enabled: paused ${enabledIds.length} extension(s)`
            : `已进入排错模式：临时禁用了 ${enabledIds.length} 个扩展，可随时一键恢复`,
        });
      } else {
        const toRestore = new Set(prefs.safeModeBackupIds || []);
        for (const ext of extensions) {
          if (toRestore.has(ext.id) && isNativeEngine && bridge.browserSetExtensionEnabled) {
            await bridge.browserSetExtensionEnabled({
              id: ext.nativeId || ext.id,
              enabled: true,
            });
          }
        }
        const nextPrefs: BrowserExtensionPrefs = { ...prefs, safeModeBackupIds: null };
        setPrefs(nextPrefs);
        saveBrowserExtensionPrefs(nextPrefs);
        setExtensions((prev) => {
          const next = prev.map((e) => (toRestore.has(e.id) ? { ...e, enabled: true } : e));
          onInstalledExtensionsChange?.(next);
          return next;
        });
        setStatusMsg({
          kind: "ok",
          text: isEn ? "Restored extensions from Safe Mode" : "已退出排错模式并恢复原启用状态",
        });
      }
    } finally {
      setBusyId(null);
    }
  }, [extensions, isEn, isNativeEngine, onInstalledExtensionsChange, prefs]);

  const handleExportBackup = useCallback(() => {
    const payload = buildExtensionsBackupPayload(extensions);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tedcub-extensions-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({
      kind: "ok",
      text: isEn
        ? `Exported ${extensions.length} extension(s) manifest`
        : `已导出 ${extensions.length} 个扩展清单 JSON`,
    });
  }, [extensions, isEn]);

  const handleImportBackupFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const items = parseExtensionsBackupPayload(text);
        if (items.length === 0) {
          throw new Error(isEn ? "Backup file has no extensions" : "备份文件中没有可恢复的扩展");
        }
        let okCount = 0;
        for (const item of items) {
          const plat = (item.platform || "").toLowerCase();
          if (plat === "chrome" || plat === "edge" || plat === "github") {
            const target = item.homepageUrl || item.storeId || "";
            if (!target) continue;
            await handleInstallFromRemote(plat, target, `backup-${item.id}`, item.storeId);
            okCount += 1;
          }
        }
        setStatusMsg({
          kind: "ok",
          text: isEn
            ? `Restored ${okCount}/${items.length} extension(s) from backup`
            : `已从备份清单恢复安装 ${okCount}/${items.length} 个扩展`,
        });
      } catch (err) {
        setStatusMsg({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [handleInstallFromRemote, isEn],
  );

  const handleBatchMigrateSelected = useCallback(async () => {
    const targets = localCandidates.filter(
      (c) => selectedMigrateKeys[`${c.browser}:${c.storeId}`] && !c.alreadyInstalled,
    );
    if (targets.length === 0) return;

    let okCount = 0;
    setStatusMsg(null);
    for (let i = 0; i < targets.length; i += 1) {
      const c = targets[i];
      setMigratingProgress({ done: i, total: targets.length, currentName: c.name });
      try {
        const res = await fetch("/api/browser/extensions/import-local-browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            storeId: c.storeId,
            unpackedPath: c.unpackedPath,
            browser: c.browser,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          extension?: BrowserExtensionItem;
        };
        if (res.ok && data.ok && data.extension) {
          await mountInNative(data.extension.unpackedPath, c.browser, c.storeId);
          okCount += 1;
        }
      } catch {
        // continue remaining items
      }
    }
    setMigratingProgress(null);
    await refreshInstalled();
    await handleScanLocalBrowsers();
    setStatusMsg({
      kind: "ok",
      text: isEn
        ? `Migrated ${okCount}/${targets.length} extension(s) from local browser`
        : `已一键迁移 ${okCount}/${targets.length} 个本机浏览器扩展到 Tedcub`,
    });
  }, [handleScanLocalBrowsers, isEn, localCandidates, mountInNative, refreshInstalled, selectedMigrateKeys]);

  const handleOpenExtensionPage = useCallback(
    (item: BrowserExtensionItem) => {
      const url = resolveExtensionActionUrl(item, "options");
      if (!url) {
        setStatusMsg({
          kind: "error",
          text: isEn
            ? "This extension has no options page or homepage URL."
            : "该扩展未提供设置页或主页链接。",
        });
        return;
      }
      if (onOpenExtensionPage) {
        onOpenExtensionPage(url, item.name);
        updateFullCenter(false);
        onClose();
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    [isEn, onClose, onOpenExtensionPage, updateFullCenter],
  );

  const handleCopyId = useCallback((id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  }, []);

  const filteredExtensions = useMemo(() => {
    const q = installedFilter.trim().toLowerCase();
    return extensions.filter((ext) => {
      if (installedStatusFilter === "enabled" && !ext.enabled) return false;
      if (installedStatusFilter === "updates") {
        const upd = updatesMap[ext.serverId || ext.id];
        if (!upd?.hasUpdate) return false;
      }
      if (!q) return true;
      return (
        ext.name.toLowerCase().includes(q) ||
        (ext.description || "").toLowerCase().includes(q) ||
        (ext.storeId || "").toLowerCase().includes(q) ||
        ext.id.toLowerCase().includes(q)
      );
    });
  }, [extensions, installedFilter, installedStatusFilter, updatesMap]);

  const updatesAvailableCount = useMemo(
    () => Object.values(updatesMap).filter((u) => u.hasUpdate).length,
    [updatesMap],
  );

  const selectedMigrateCount = useMemo(
    () =>
      localCandidates.filter(
        (c) => selectedMigrateKeys[`${c.browser}:${c.storeId}`] && !c.alreadyInstalled,
      ).length,
    [localCandidates, selectedMigrateKeys],
  );

  const badgeCount = extensions.length > 0 ? extensions.length : installedCount;
  const isSafeMode = prefs.safeModeBackupIds !== null;

  const renderInstalledCard = (ext: BrowserExtensionItem, compact: boolean) => {
    const isBusy = busyId === ext.id;
    const isPinned = effectivePinnedIds.includes(ext.id);
    const isIncognitoAllowed = prefs.incognitoAllowedIds.includes(ext.id);
    const badge = getPlatformBadgeMeta(ext.platform);
    const updateInfo = updatesMap[ext.serverId || ext.id];
    const detailsOpen = Boolean(expandedDetailIds[ext.id]);
    const popupUrl = resolveExtensionPageUrl(ext.nativeId, ext.popupPage);
    const optionsUrl = resolveExtensionPageUrl(ext.nativeId, ext.optionsPage);
    const sidePanelUrl = resolveExtensionPageUrl(ext.nativeId, ext.sidePanelPage);
    const fallbackActionUrl = resolveExtensionActionUrl(ext, "options");
    const allPerms = [...(ext.permissions || []), ...(ext.hostPermissions || [])];
    const auditReport = auditExtensionPermissions({
      id: ext.id,
      name: ext.name,
      permissions: ext.permissions,
      hostPermissions: ext.hostPermissions,
    });
    const auditByPerm = new Map(auditReport.items.map((item) => [item.permission, item]));

    return (
      <div
        key={ext.id}
        className="rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2.5 transition-colors hover:border-[var(--tc-border-strong)]"
      >
        <div className="flex items-start gap-2.5">
          {/* Icon */}
          <div className="w-8 h-8 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] flex items-center justify-center shrink-0 overflow-hidden">
            {ext.iconDataUrl ? (
              <img src={ext.iconDataUrl} alt="" className="w-5 h-5 object-contain" />
            ) : (
              <Puzzle className="w-4 h-4 text-[var(--tc-accent)]" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[12px] font-semibold text-[var(--tc-ink)] truncate max-w-[200px]">
                {ext.name}
              </span>
              {ext.version && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--tc-surface-elevated)] text-[var(--tc-ink-muted)] border border-[var(--tc-border)]">
                  v{ext.version}
                </span>
              )}
              <span className={`text-[9.5px] px-1.5 py-0.5 rounded border font-medium ${badge.tone}`}>
                {badge.label}
              </span>
              {allPerms.length > 0 && (
                <span
                  className={`inline-flex items-center gap-0.5 text-[9.5px] px-1.5 py-0.5 rounded border font-medium ${
                    auditReport.overallRisk === "high"
                      ? "bg-[var(--tc-warn-bg)] text-[var(--tc-warn-ink)] border-[var(--tc-border-strong)]"
                      : auditReport.overallRisk === "medium"
                        ? "bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] border-[var(--tc-border-strong)]"
                        : "bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] border-[var(--tc-border)]"
                  }`}
                  title={auditReport.items
                    .filter((i) => i.risk !== "low")
                    .map((i) => `${i.permission}: ${isEn ? i.reasonEn : i.reasonZh}`)
                    .join("\n") || (isEn ? "Low permission risk" : "权限风险较低")}
                >
                  {auditReport.overallRisk === "high" ? (
                    <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                  )}
                  {auditReport.overallRisk === "high"
                    ? isEn
                      ? `High Risk ${auditReport.score}`
                      : `高危 ${auditReport.score}`
                    : auditReport.overallRisk === "medium"
                      ? isEn
                        ? `Med Risk ${auditReport.score}`
                        : `中风险 ${auditReport.score}`
                      : isEn
                        ? "Safe"
                        : "低风险"}
                </span>
              )}
              {isPinned && (
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-[var(--tc-hover)] text-[var(--tc-accent)] font-medium">
                  {isEn ? "Pinned" : "已固定"}
                </span>
              )}
            </div>

            {ext.description && (
              <div className="text-[11px] text-[var(--tc-ink-muted)] line-clamp-2 mt-0.5">
                {ext.description}
              </div>
            )}

            {/* Update banner if available */}
            {updateInfo?.hasUpdate && updateInfo.latestVersion && (
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-[var(--tc-warn-bg)] px-2 py-1 text-[10.5px] text-[var(--tc-warn-ink)]">
                <span className="flex items-center gap-1 font-medium">
                  <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                  {isEn
                    ? `Update available: v${updateInfo.latestVersion}`
                    : `发现新版本：v${updateInfo.latestVersion}`}
                </span>
                <button
                  type="button"
                  disabled={Boolean(installingKey)}
                  onClick={() => {
                    const plat = (ext.platform as ExtensionPlatform) || "edge";
                    const target = updateInfo.updateSourceUrl || ext.homepageUrl || ext.storeId || "";
                    if (target) {
                      void handleInstallFromRemote(plat, target, `upd-${ext.id}`, ext.storeId);
                    }
                  }}
                  className="px-2 py-0.5 rounded bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[10px] font-medium hover:opacity-90 cursor-pointer"
                >
                  {installingKey === `upd-${ext.id}` ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : isEn ? (
                    "Update"
                  ) : (
                    "立即更新"
                  )}
                </button>
              </div>
            )}

            {/* Action bar */}
            <div className="mt-2 flex items-center justify-between gap-1.5 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleTogglePin(ext.id)}
                  className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border transition-colors cursor-pointer ${
                    isPinned
                      ? "border-[var(--tc-accent)] bg-[var(--tc-hover)] text-[var(--tc-accent)]"
                      : "border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
                  }`}
                  title={isEn ? "Pin to browser address bar" : "固定到内置浏览器地址栏"}
                >
                  {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                  {!compact && <span>{isPinned ? (isEn ? "Unpin" : "取消固定") : (isEn ? "Pin" : "固定")}</span>}
                </button>

                {popupUrl && (
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (onOpenExtensionPopup) {
                        updateFullCenter(false);
                        onClose();
                        onOpenExtensionPopup(ext, { x: rect.right, y: rect.bottom });
                      } else if (onOpenExtensionPage) {
                        onOpenExtensionPage(popupUrl, ext.name);
                        updateFullCenter(false);
                        onClose();
                      }
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-accent)] bg-[var(--tc-hover)] text-[var(--tc-accent)] hover:opacity-90 cursor-pointer font-medium"
                    title={isEn ? "Open extension popup window" : "打开扩展工作弹窗（Chrome/Edge 同款浮窗）"}
                  >
                    <Puzzle className="w-3 h-3" />
                    <span>{isEn ? "Popup" : "工作弹窗"}</span>
                  </button>
                )}

                {optionsUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenExtensionPage) {
                        onOpenExtensionPage(optionsUrl, `${ext.name} - 设置`);
                        updateFullCenter(false);
                        onClose();
                      } else {
                        window.open(optionsUrl, "_blank", "noopener,noreferrer");
                      }
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
                    title={isEn ? "Open extension options page" : "打开扩展设置页"}
                  >
                    <Settings2 className="w-3 h-3" />
                    <span>{isEn ? "Options" : "设置页"}</span>
                  </button>
                )}

                {sidePanelUrl && (
                  <button
                    type="button"
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      if (onOpenExtensionPopup) {
                        updateFullCenter(false);
                        onClose();
                        onOpenExtensionPopup(ext, { x: rect.right, y: rect.bottom }, { kind: "sidepanel" });
                      } else if (onOpenExtensionPage) {
                        onOpenExtensionPage(sidePanelUrl, `${ext.name} - 工作台`);
                        updateFullCenter(false);
                        onClose();
                      }
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
                    title={isEn ? "Open extension side panel (pinned)" : "打开扩展侧边工作台（常驻不自动关闭）"}
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{isEn ? "Side Panel" : "侧边栏"}</span>
                  </button>
                )}

                {!popupUrl && !optionsUrl && !sidePanelUrl && fallbackActionUrl && (
                  <button
                    type="button"
                    onClick={() => handleOpenExtensionPage(ext)}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
                    title={isEn ? "Open extension homepage" : "打开扩展主页"}
                  >
                    <ExternalLink className="w-3 h-3" />
                    {!compact && <span>{isEn ? "Home" : "主页"}</span>}
                  </button>
                )}

                {ext.unpackedPath && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleReloadExtension(ext)}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer disabled:opacity-40"
                    title={isEn ? "Hot-reload extension from disk" : "热重载扩展（无需卸载重装）"}
                  >
                    <RotateCw className={`w-3 h-3 ${isBusy ? "animate-spin" : ""}`} />
                    {!compact && <span>{isEn ? "Reload" : "热重载"}</span>}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setExpandedDetailIds((prev) => ({ ...prev, [ext.id]: !prev[ext.id] }))
                  }
                  className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-md text-[10.5px] border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
                  title={isEn ? "Permissions & details" : "权限审查与详情"}
                >
                  {detailsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  <span>{isEn ? "Details" : "详情"}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggleEnabled(ext)}
                  className={`relative w-8 h-4.5 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                    ext.enabled ? "bg-[var(--tc-accent)]" : "bg-[var(--tc-border-strong)]"
                  }`}
                  title={ext.enabled ? (isEn ? "Disable" : "停用") : isEn ? "Enable" : "启用"}
                >
                  <span
                    className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      ext.enabled ? "left-[16px]" : "left-0.5"
                    }`}
                  />
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRemove(ext)}
                  className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--tc-ink-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer disabled:opacity-40"
                  title={isEn ? "Remove extension" : "移除扩展"}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Expandable Details & Permissions Inspector */}
            {detailsOpen && (
              <div className="mt-2.5 pt-2.5 border-t border-[var(--tc-border)] space-y-2 text-[10.5px]">
                <div className="grid grid-cols-2 gap-1.5 text-[var(--tc-ink-muted)]">
                  <div>
                    <span className="opacity-70">{isEn ? "Manifest: " : "规范版本："}</span>
                    <span className="font-mono text-[var(--tc-ink)]">
                      {ext.manifestVersion ? `MV${ext.manifestVersion}` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="opacity-70">{isEn ? "Disk Size: " : "磁盘占用："}</span>
                    <span className="font-mono text-[var(--tc-ink)]">
                      {formatBytesCompact(ext.sizeBytes)}
                    </span>
                  </div>
                </div>

                {/* Permissions */}
                <div>
                  <div className="text-[10px] font-medium text-[var(--tc-ink-muted)] mb-1">
                    {isEn ? "Declared Permissions" : "声明权限审查"} ({allPerms.length})
                  </div>
                  {allPerms.length === 0 ? (
                    <div className="text-[10px] text-[var(--tc-ink-muted)] opacity-75">
                      {isEn ? "No special permissions declared." : "未声明特殊敏感权限。"}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {allPerms.slice(0, 14).map((p) => {
                        const auditItem = auditByPerm.get(p);
                        const risky = auditItem ? auditItem.risk === "high" : isHighRiskPermission(p);
                        return (
                          <span
                            key={p}
                            title={auditItem ? (isEn ? auditItem.reasonEn : auditItem.reasonZh) : p}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-mono text-[9.5px] border ${
                              risky
                                ? "bg-[var(--tc-warn-bg)] text-[var(--tc-warn-ink)] border-[var(--tc-border-strong)]"
                                : "bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] border-[var(--tc-border)]"
                            }`}
                          >
                            {risky && <ShieldAlert className="w-2.5 h-2.5 shrink-0" />}
                            {p}
                          </span>
                        );
                      })}
                      {allPerms.length > 14 && (
                        <span className="text-[9.5px] text-[var(--tc-ink-muted)]">
                          +{allPerms.length - 14}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Incognito toggle + Path + ID */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-[10.5px] text-[var(--tc-ink-muted)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isIncognitoAllowed}
                      onChange={() => handleToggleIncognito(ext.id)}
                      className="rounded accent-[var(--tc-accent)]"
                    />
                    {isEn ? "Allow in Incognito" : "在无痕模式中允许"}
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCopyId(ext.storeId || ext.nativeId || ext.id)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[10px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] cursor-pointer"
                    >
                      {copiedId === (ext.storeId || ext.nativeId || ext.id) ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {isEn ? "Copy ID" : "复制 ID"}
                    </button>
                    {ext.unpackedPath && (
                      <button
                        type="button"
                        onClick={() => void shellBridge.revealInFileManager(ext.unpackedPath!)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[10px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" />
                        {isEn ? "Folder" : "打开目录"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderMainBody = (isFull: boolean) => (
    <div className={isFull ? "flex-1 flex flex-col min-h-0" : "flex flex-col"}>
      {/* Status banner */}
      {statusMsg && (
        <div
          className={`mx-3 mt-2.5 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] border ${
            statusMsg.kind === "error"
              ? "bg-rose-500/10 text-rose-400 border-rose-500/25"
              : "bg-emerald-500/10 text-emerald-400 border-emerald-500/25"
          }`}
        >
          {statusMsg.kind === "error" ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="flex-1 break-words">{statusMsg.text}</span>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Live 4-stage install progress bar */}
      {installStage && (
        <div className="mx-3 mt-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2">
          <div className="flex items-center justify-between text-[10.5px] text-[var(--tc-ink)] mb-1">
            <span className="flex items-center gap-1.5 font-medium">
              <Loader2 className="w-3 h-3 animate-spin text-[var(--tc-accent)]" />
              {installStage.label}
            </span>
            <span className="font-mono text-[var(--tc-ink-muted)]">{installStage.step * 25}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--tc-surface-elevated)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--tc-accent)] transition-all duration-500"
              style={{ width: `${installStage.step * 25}%` }}
            />
          </div>
        </div>
      )}

      {/* TAB 1: INSTALLED */}
      {activeTab === "installed" && (
        <div className={`p-3 space-y-2.5 ${isFull ? "flex-1 overflow-y-auto" : "max-h-[400px] overflow-y-auto"}`}>
          {/* Maintenance & Filter Bar */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="relative flex-1 min-w-[140px]">
              <Search className="w-3.5 h-3.5 text-[var(--tc-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={installedFilter}
                onChange={(e) => setInstalledFilter(e.target.value)}
                placeholder={isEn ? "Filter installed…" : "筛选已安装扩展…"}
                className="w-full h-7 pl-7 pr-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-input-bg)] text-[11.5px] text-[var(--tc-input-text)] placeholder:text-[var(--tc-ink-muted)] focus:outline-none focus:border-[var(--tc-accent)]"
              />
            </div>

            <button
              type="button"
              disabled={checkingUpdates || extensions.length === 0}
              onClick={() => void handleCheckUpdates()}
              className="h-7 px-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)] text-[11px] text-[var(--tc-ink)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              title={isEn ? "Check for updates" : "检测所有扩展更新"}
            >
              <RefreshCw className={`w-3 h-3 ${checkingUpdates ? "animate-spin" : ""}`} />
              <span>{isEn ? "Updates" : "查更新"}</span>
              {updatesAvailableCount > 0 && (
                <span className="px-1 rounded-full bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[9.5px] font-bold">
                  {updatesAvailableCount}
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={busyId === "__safemode__" || extensions.length === 0}
              onClick={() => void handleToggleSafeMode()}
              className={`h-7 px-2 rounded-lg border text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 ${
                isSafeMode
                  ? "border-amber-500/40 bg-[var(--tc-warn-bg)] text-[var(--tc-warn-ink)]"
                  : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)] text-[var(--tc-ink)]"
              }`}
              title={isEn ? "Pause all extensions for troubleshooting" : "排错模式：一键全部禁用或恢复"}
            >
              {isSafeMode ? <ShieldCheck className="w-3 h-3" /> : <ShieldOff className="w-3 h-3" />}
              <span>{isSafeMode ? (isEn ? "Restore All" : "恢复全部") : isEn ? "Safe Mode" : "排错模式"}</span>
            </button>

            {isFull && (
              <>
                <button
                  type="button"
                  disabled={extensions.length === 0}
                  onClick={handleExportBackup}
                  className="h-7 px-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)] text-[11px] text-[var(--tc-ink)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3 h-3" />
                  <span>{isEn ? "Export JSON" : "导出清单"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => backupImportInputRef.current?.click()}
                  className="h-7 px-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)] text-[11px] text-[var(--tc-ink)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>{isEn ? "Import JSON" : "恢复清单"}</span>
                </button>
              </>
            )}
          </div>

          {/* Status filter pills */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(
                [
                  ["all", isEn ? "All" : "全部"],
                  ["enabled", isEn ? "Enabled" : "已启用"],
                  ["updates", isEn ? `Updates (${updatesAvailableCount})` : `有更新 (${updatesAvailableCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInstalledStatusFilter(key)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors cursor-pointer ${
                    installedStatusFilter === key
                      ? "bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)]"
                      : "bg-[var(--tc-surface-subtle)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {!isFull && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={extensions.length === 0}
                  onClick={handleExportBackup}
                  className="text-[10px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] px-1.5 py-0.5 rounded hover:bg-[var(--tc-hover)] cursor-pointer"
                  title={isEn ? "Export extensions JSON backup" : "导出扩展备份 JSON"}
                >
                  {isEn ? "Export" : "导出"}
                </button>
                <button
                  type="button"
                  onClick={() => backupImportInputRef.current?.click()}
                  className="text-[10px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] px-1.5 py-0.5 rounded hover:bg-[var(--tc-hover)] cursor-pointer"
                  title={isEn ? "Import extensions JSON backup" : "导入扩展备份 JSON"}
                >
                  {isEn ? "Import" : "恢复"}
                </button>
              </div>
            )}
          </div>

          {/* Extension cards */}
          {loadingList && extensions.length === 0 ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[12px] text-[var(--tc-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              {isEn ? "Loading extensions…" : "正在加载已安装扩展…"}
            </div>
          ) : filteredExtensions.length === 0 ? (
            <div className="py-8 text-center space-y-2 rounded-xl border border-dashed border-[var(--tc-border)] bg-[var(--tc-surface-subtle)]">
              <Puzzle className="w-7 h-7 mx-auto text-[var(--tc-ink-muted)] opacity-50" />
              <div className="text-[12px] text-[var(--tc-ink-muted)]">
                {extensions.length === 0
                  ? isEn
                    ? "No extensions installed yet."
                    : "暂未安装任何扩展。"
                  : isEn
                    ? "No matching extensions."
                    : "没有匹配的扩展。"}
              </div>
              {extensions.length === 0 && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab("discover")}
                    className="px-2.5 py-1 rounded-lg bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[11px] font-medium hover:opacity-90 cursor-pointer"
                  >
                    {isEn ? "Explore Store" : "探索商店"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("migrate")}
                    className="px-2.5 py-1 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink)] text-[11px] font-medium hover:bg-[var(--tc-hover)] cursor-pointer"
                  >
                    {isEn ? "Migrate from Chrome/Edge" : "从本机浏览器一键迁移"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className={isFull ? "grid grid-cols-1 md:grid-cols-2 gap-2.5" : "space-y-2"}>
              {filteredExtensions.map((ext) => renderInstalledCard(ext, !isFull))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DISCOVER & SEARCH */}
      {activeTab === "discover" && (
        <div className={`p-3 space-y-2.5 ${isFull ? "flex-1 overflow-y-auto" : "max-h-[420px] overflow-y-auto"}`}>
          {/* Platform selector */}
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                ["all", isEn ? "All" : "全部平台"],
                ["chrome", "Chrome"],
                ["edge", "Edge"],
                ["github", "GitHub"],
              ] as const
            ).map(([plat, label]) => (
              <button
                key={plat}
                type="button"
                onClick={() => {
                  setDiscoverPlatform(plat);
                  void handleSearch(plat, discoverCategory, queryInput);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                  discoverPlatform === plat
                    ? "border-[var(--tc-accent)] bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)]"
                    : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Search or direct URL/ID install bar */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--tc-ink-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSearch();
                  }
                }}
                placeholder={
                  isEn
                    ? "Search keyword, store URL, 32-char ID, or owner/repo…"
                    : "输入关键词、商店链接、32位ID 或 GitHub 仓库…"
                }
                className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-input-bg)] text-[11.5px] text-[var(--tc-input-text)] placeholder:text-[var(--tc-ink-muted)] focus:outline-none focus:border-[var(--tc-accent)]"
              />
            </div>
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
              className="h-8 px-3 rounded-lg bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[11.5px] font-medium hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              <span>{isEn ? "Search" : "搜索"}</span>
            </button>
          </div>

          {/* Curated category chips */}
          <div className="flex items-center gap-1 flex-wrap">
            {DISCOVER_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setDiscoverCategory(cat.id);
                  void handleSearch(discoverPlatform, cat.id, queryInput);
                }}
                className={`px-2 py-0.5 rounded-full text-[10.5px] border transition-colors cursor-pointer ${
                  discoverCategory === cat.id
                    ? "border-[var(--tc-accent)] bg-[var(--tc-hover)] text-[var(--tc-accent)] font-medium"
                    : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                }`}
              >
                {isEn ? cat.en : cat.zh}
              </button>
            ))}
          </div>

          {/* Results */}
          {searching ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[12px] text-[var(--tc-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              {isEn ? "Searching extensions…" : "正在搜索多平台扩展…"}
            </div>
          ) : searchResults.length === 0 ? (
            <div className="py-8 text-center text-[11.5px] text-[var(--tc-ink-muted)]">
              {isEn ? "No matching extensions found." : "未找到匹配的扩展，可尝试切换平台或直接粘贴商店链接。"}
            </div>
          ) : (
            <div className={isFull ? "grid grid-cols-1 md:grid-cols-2 gap-2.5" : "space-y-2"}>
              {searchResults.map((item, idx) => {
                const key = `sr-${item.platform || "all"}-${item.storeId || item.id || idx}`;
                const installedMatch = findInstalledForSearchResult(item, extensions);
                const plat: ExtensionPlatform =
                  item.platform === "chrome" || item.platform === "edge" || item.platform === "github"
                    ? item.platform
                    : discoverPlatform === "all"
                      ? "chrome"
                      : discoverPlatform;
                const badge = getPlatformBadgeMeta(plat);
                const installTarget = item.homepageUrl || item.storeId || item.id || "";
                const isInstallingThis = installingKey === key;

                return (
                  <div
                    key={key}
                    className="rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2.5 flex items-start gap-2.5 hover:border-[var(--tc-border-strong)] transition-colors"
                  >
                    <div className="w-8 h-8 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] flex items-center justify-center text-[15px] shrink-0">
                      {item.iconText || "🧩"}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[12px] font-semibold text-[var(--tc-ink)] truncate max-w-[180px]">
                          {item.name}
                        </span>
                        <span className={`text-[9.5px] px-1.5 py-0.5 rounded border font-medium ${badge.tone}`}>
                          {badge.label}
                        </span>
                        {installedMatch && (
                          <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-medium">
                            ✓ {isEn ? "Installed" : "已安装"}
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <div className="text-[11px] text-[var(--tc-ink-muted)] line-clamp-2 mt-0.5">
                          {item.description}
                        </div>
                      )}
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="text-[10px] text-[var(--tc-ink-muted)] truncate">
                          {item.author ? `${item.author}` : ""}
                          {item.version ? ` · v${item.version}` : ""}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {item.homepageUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onOpenExtensionPage) {
                                  onOpenExtensionPage(item.homepageUrl!, item.name);
                                  updateFullCenter(false);
                                  onClose();
                                } else {
                                  window.open(item.homepageUrl, "_blank", "noopener,noreferrer");
                                }
                              }}
                              className="p-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] cursor-pointer"
                              title={isEn ? "Open store page" : "打开商店主页"}
                            >
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )}
                          {installedMatch ? (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(installingKey)}
                                onClick={() =>
                                  void handleInstallFromRemote(plat, installTarget, key, item.storeId)
                                }
                                className="px-2 py-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[10.5px] text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                              >
                                {isInstallingThis ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3 h-3" />
                                )}
                                <span>{isEn ? "Reinstall" : "重装"}</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === installedMatch.id}
                                onClick={() => void handleRemove(installedMatch)}
                                className="px-2 py-1 rounded-md border border-rose-500/30 bg-rose-500/10 text-[10.5px] text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{isEn ? "Remove" : "移除"}</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(installingKey) || !installTarget}
                              onClick={() =>
                                void handleInstallFromRemote(plat, installTarget, key, item.storeId)
                              }
                              className="px-2.5 py-1 rounded-md bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[10.5px] font-medium hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            >
                              {isInstallingThis ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Download className="w-3 h-3" />
                              )}
                              <span>{isEn ? "Install" : "安装"}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LOCAL IMPORT & DEVELOPER */}
      {activeTab === "local" && (
        <div className={`p-3 space-y-3 ${isFull ? "flex-1 overflow-y-auto" : "max-h-[400px] overflow-y-auto"}`}>
          {/* Drag and drop zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverArchive(true);
            }}
            onDragLeave={() => setDragOverArchive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverArchive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleArchiveFile(file);
            }}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              dragOverArchive
                ? "border-[var(--tc-accent)] bg-[var(--tc-hover)]"
                : "border-[var(--tc-border-strong)] bg-[var(--tc-surface-subtle)]"
            }`}
          >
            <FileArchive className="w-8 h-8 mx-auto text-[var(--tc-accent)] mb-2" />
            <div className="text-[12.5px] font-semibold text-[var(--tc-ink)]">
              {isEn ? "Drop .crx / .zip archive here" : "拖拽 .crx / .zip 扩展包到此处直接安装"}
            </div>
            <div className="text-[11px] text-[var(--tc-ink-muted)] mt-0.5">
              {isEn
                ? "Supports CRX2, CRX3, ZIP up to 250 MiB, or modern Explorer folder selection"
                : "支持 CRX2 / CRX3 / ZIP（最大 250 MiB），或唤起现代深色资源管理器选择目录"}
            </div>

            <div className="mt-3.5 flex items-center justify-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={Boolean(installingKey)}
                onClick={() => void handlePickUnpackedDir()}
                className="px-3 py-1.5 rounded-lg bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[11.5px] font-medium hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{isEn ? "Select Unpacked Folder" : "选择已解压目录"}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(installingKey)}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg border border-[var(--tc-border-strong)] bg-[var(--tc-surface)] text-[var(--tc-ink)] text-[11.5px] font-medium hover:bg-[var(--tc-hover)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isEn ? "Select .crx / .zip" : "选择 .crx / .zip 包"}</span>
              </button>
            </div>
          </div>

          {/* Direct path paste */}
          <div className="rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-3 space-y-2">
            <div className="text-[11.5px] font-medium text-[var(--tc-ink)]">
              {isEn ? "Or paste unpacked folder path directly" : "或直接粘贴本地已解压扩展文件夹路径"}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={localDirInput}
                onChange={(e) => setLocalDirInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && localDirInput.trim()) {
                    void handleInstallLocalDir(localDirInput);
                  }
                }}
                placeholder="C:\Users\...\my-extension"
                className="flex-1 h-8 px-2.5 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-input-bg)] text-[11.5px] font-mono text-[var(--tc-input-text)] placeholder:text-[var(--tc-ink-muted)] focus:outline-none focus:border-[var(--tc-accent)]"
              />
              <button
                type="button"
                disabled={!localDirInput.trim() || Boolean(installingKey)}
                onClick={() => void handleInstallLocalDir(localDirInput)}
                className="h-8 px-3 rounded-lg bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[11.5px] font-medium hover:opacity-90 cursor-pointer disabled:opacity-40"
              >
                {installingKey === "local-dir" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isEn ? (
                  "Load"
                ) : (
                  "加载"
                )}
              </button>
            </div>
            <div className="text-[10.5px] text-[var(--tc-ink-muted)]">
              {isEn
                ? "Tip: Developer extensions loaded from a local folder support one-click Hot Reload in the Installed tab."
                : "提示：从本地目录加载的开发版扩展，修改代码后可在「已安装」页点击「热重载」即时生效。"}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ONE-CLICK MIGRATE FROM LOCAL CHROME / EDGE */}
      {activeTab === "migrate" && (
        <div className={`p-3 space-y-2.5 ${isFull ? "flex-1 overflow-y-auto" : "max-h-[400px] overflow-y-auto"}`}>
          <div className="rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="text-[11px] text-[var(--tc-ink-muted)]">
              {isEn
                ? "Read-only scan of your local Chrome & Edge extensions (never modifies source browsers)."
                : "只读扫描本机 Chrome / Edge 已安装扩展并安全复制到 Tedcub（绝不修改原浏览器文件）。"}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={scanningLocalBrowsers || Boolean(migratingProgress)}
                onClick={() => void handleScanLocalBrowsers()}
                className="h-7 px-2.5 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[11px] text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${scanningLocalBrowsers ? "animate-spin" : ""}`} />
                <span>{isEn ? "Rescan" : "重新扫描"}</span>
              </button>
              <button
                type="button"
                disabled={selectedMigrateCount === 0 || Boolean(migratingProgress)}
                onClick={() => void handleBatchMigrateSelected()}
                className="h-7 px-2.5 rounded-lg bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[11px] font-medium hover:opacity-90 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <HardDriveDownload className="w-3 h-3" />
                <span>
                  {isEn
                    ? `Migrate (${selectedMigrateCount})`
                    : `一键迁移 (${selectedMigrateCount})`}
                </span>
              </button>
            </div>
          </div>

          {migratingProgress && (
            <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2 text-[11px] text-[var(--tc-ink)] flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--tc-accent)] shrink-0" />
              <span className="truncate">
                {isEn
                  ? `Migrating ${migratingProgress.done + 1}/${migratingProgress.total}: ${migratingProgress.currentName}`
                  : `正在迁移 ${migratingProgress.done + 1}/${migratingProgress.total}：${migratingProgress.currentName}`}
              </span>
            </div>
          )}

          {scanningLocalBrowsers ? (
            <div className="py-10 flex items-center justify-center gap-2 text-[12px] text-[var(--tc-ink-muted)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              {isEn ? "Scanning local Chrome & Edge profiles…" : "正在扫描本机 Chrome 与 Edge 扩展目录…"}
            </div>
          ) : localCandidates.length === 0 ? (
            <div className="py-8 text-center text-[11.5px] text-[var(--tc-ink-muted)]">
              {isEn
                ? "No local Chrome or Edge extensions detected on this machine."
                : "未在本机 Chrome / Edge 默认配置目录检测到可迁移扩展。"}
            </div>
          ) : (
            <div className={isFull ? "grid grid-cols-1 md:grid-cols-2 gap-2" : "space-y-1.5"}>
              {localCandidates.map((cand) => {
                const key = `${cand.browser}:${cand.storeId}`;
                const checked = Boolean(selectedMigrateKeys[key]);
                const badge = getPlatformBadgeMeta(cand.browser);
                return (
                  <label
                    key={key}
                    className={`rounded-xl border p-2.5 flex items-start gap-2.5 cursor-pointer transition-colors ${
                      cand.alreadyInstalled
                        ? "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] opacity-65"
                        : checked
                          ? "border-[var(--tc-accent)] bg-[var(--tc-hover)]"
                          : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:border-[var(--tc-border-strong)]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={cand.alreadyInstalled || Boolean(migratingProgress)}
                      checked={cand.alreadyInstalled ? false : checked}
                      onChange={(e) =>
                        setSelectedMigrateKeys((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="mt-1 rounded accent-[var(--tc-accent)]"
                    />
                    <div className="w-7 h-7 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] flex items-center justify-center shrink-0 overflow-hidden">
                      {cand.iconDataUrl ? (
                        <img src={cand.iconDataUrl} alt="" className="w-4.5 h-4.5 object-contain" />
                      ) : (
                        <Puzzle className="w-3.5 h-3.5 text-[var(--tc-accent)]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11.5px] font-semibold text-[var(--tc-ink)] truncate max-w-[170px]">
                          {cand.name}
                        </span>
                        <span className="text-[9.5px] font-mono text-[var(--tc-ink-muted)]">
                          v{cand.version}
                        </span>
                        <span className={`text-[9px] px-1.5 py-0.5 rounded border font-medium ${badge.tone}`}>
                          {badge.label} · {cand.profile}
                        </span>
                        {cand.alreadyInstalled && (
                          <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-medium">
                            ✓ {isEn ? "Installed" : "已安装"}
                          </span>
                        )}
                      </div>
                      {cand.description && (
                        <div className="text-[10.5px] text-[var(--tc-ink-muted)] line-clamp-1 mt-0.5">
                          {cand.description}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const tabItems: Array<{ id: ExtensionTab; label: string; count?: number }> = [
    { id: "installed", label: isEn ? "Installed" : "已安装", count: badgeCount },
    { id: "discover", label: isEn ? "Explore" : "探索搜索" },
    { id: "local", label: isEn ? "Local" : "本地导入" },
    { id: "migrate", label: isEn ? "Migrate" : "本机迁移" },
  ];

  return (
    <div
      ref={popoverRef}
      className="relative"
      onMouseEnter={hoverIntent.onMouseEnter}
      onMouseLeave={hoverIntent.onMouseLeave}
    >
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".crx,.zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handleArchiveFile(f);
        }}
      />
      <input
        ref={backupImportInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handleImportBackupFile(f);
        }}
      />

      {/* Toolbar trigger button */}
      <button
        type="button"
        onClick={onToggle}
        className={`relative w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
          open || fullCenterOpen
            ? "bg-[var(--tc-hover)] text-[var(--tc-accent)]"
            : incognito
              ? "text-purple-200 hover:bg-purple-500/20"
              : "text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)] hover:text-[var(--tc-ink)]"
        }`}
        title={isEn ? "Browser Extensions Center" : "扩展插件中心"}
      >
        <Puzzle className="w-3.5 h-3.5" />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)] text-[9px] font-bold flex items-center justify-center leading-none">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        )}
      </button>

      {/* QUICK POPOVER MODE */}
      {open && !fullCenterOpen && (
        <div data-tedcub-cutout="true" className="absolute right-0 top-[calc(100%+6px)] z-50 w-[440px] max-w-[92vw] rounded-2xl border border-[var(--tc-border-strong)] bg-[var(--tc-surface)] shadow-2xl overflow-hidden text-[var(--tc-ink)]">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--tc-border)] bg-[var(--tc-surface-elevated)]">
            <div className="flex items-center gap-2 min-w-0">
              <Puzzle className="w-4 h-4 text-[var(--tc-accent)] shrink-0" />
              <span className="text-[12.5px] font-semibold truncate">
                {isEn ? "Extensions" : "扩展插件"}
              </span>
              {isSafeMode && (
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-[var(--tc-warn-bg)] text-[var(--tc-warn-ink)] font-medium">
                  {isEn ? "Safe Mode" : "排错模式"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  updateFullCenter(true);
                  onClose();
                }}
                className="h-6 px-2 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[10.5px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] inline-flex items-center gap-1 cursor-pointer"
                title={isEn ? "Open full Extensions Center" : "展开完整扩展中心"}
              >
                <Maximize2 className="w-3 h-3" />
                <span>{isEn ? "Full Center" : "完整中心"}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 px-3 pt-2 pb-1.5 border-b border-[var(--tc-border)] bg-[var(--tc-surface)]">
            {tabItems.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-medium transition-colors inline-flex items-center justify-center gap-1 cursor-pointer ${
                  activeTab === tab.id
                    ? "bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)]"
                    : "text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" && (
                  <span
                    className={`text-[9.5px] px-1 rounded-full ${
                      activeTab === tab.id ? "bg-white/20 text-white" : "bg-[var(--tc-surface-subtle)]"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {renderMainBody(false)}
        </div>
      )}

      {/* FULL EXTENSIONS CENTER MODAL */}
      {fullCenterOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) updateFullCenter(false);
            }}
          >
            <div data-tedcub-cutout="true" className="w-[min(1040px,94vw)] h-[min(720px,88vh)] rounded-2xl border border-[var(--tc-border-strong)] bg-[var(--tc-surface)] shadow-2xl flex flex-col overflow-hidden text-[var(--tc-ink)]">
              {/* Top Titlebar */}
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--tc-border)] bg-[var(--tc-surface-elevated)]">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-lg bg-[var(--tc-hover)] flex items-center justify-center text-[var(--tc-accent)]">
                    <Puzzle className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-semibold leading-tight">
                      {isEn ? "Built-in Browser Extensions Center" : "内置浏览器扩展中心"}
                    </div>
                    <div className="text-[10.5px] text-[var(--tc-ink-muted)]">
                      {isEn
                        ? "Multi-platform store, local hot-reload, permissions audit & one-click Chrome/Edge migration"
                        : "多平台商店 · 本地开发热重载 · 权限审查 · Chrome/Edge 一键迁移"}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      updateFullCenter(false);
                      onToggle();
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[11px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{isEn ? "Quick Popover" : "收起为浮窗"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFullCenter(false)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Left Sidebar + Content */}
              <div className="flex-1 flex min-h-0">
                <aside className="w-[196px] shrink-0 border-r border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] p-2.5 flex flex-col justify-between">
                  <div className="space-y-1">
                    {tabItems.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={`w-full px-3 py-2 rounded-xl text-[12px] font-medium flex items-center justify-between transition-colors cursor-pointer ${
                          activeTab === tab.id
                            ? "bg-[var(--tc-accent-bg)] text-[var(--tc-accent-ink)] border border-[var(--tc-accent-border)]"
                            : "text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
                        }`}
                      >
                        <span>{tab.label}</span>
                        {typeof tab.count === "number" && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                              activeTab === tab.id
                                ? "bg-white/20 text-white"
                                : "bg-[var(--tc-surface-elevated)]"
                            }`}
                          >
                            {tab.count}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>

                  <div className="rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2.5 text-[10.5px] text-[var(--tc-ink-muted)] space-y-1">
                    <div className="font-medium text-[var(--tc-ink)]">
                      {isEn ? "Address Bar Pins" : "地址栏固定"}
                    </div>
                    <div>
                      {isEn
                        ? `${effectivePinnedIds.length} pinned · Click 📌 on any extension to pin it next to the address bar.`
                        : `已固定 ${effectivePinnedIds.length} 个 · 点击扩展卡片的 📌 即可直出到地址栏右侧。`}
                    </div>
                  </div>
                </aside>

                <main className="flex-1 flex flex-col min-w-0 min-h-0">
                  {renderMainBody(true)}
                </main>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
