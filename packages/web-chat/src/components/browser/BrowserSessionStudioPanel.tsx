import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cookie,
  Copy,
  Database,
  Eye,
  EyeOff,
  GitCompare,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  Trash2,
  Unplug,
} from "lucide-react";
import {
  shellBridge,
  type NativeBrowserCookieDomainItem,
  type NativeBrowserCookieRecord,
  type NativeBrowserCookieSameSite,
} from "../../shell-bridge";
import {
  browserSessionApi,
  type ExternalCdpBrowserInfoDto,
  type PrivacyGuardConfigDto,
  type SessionAuditEntryDto,
  type SessionDiffResultDto,
  type SessionSnapshotMetaDto,
} from "../../api/browser-session-api";
import {
  decodeJwtPreview,
  evaluateCookiesHealth,
  formatRelativeExpiry,
  maskCookieValue,
} from "../../utils/browser-cookies";
import type { BrowserTabRecord } from "../../utils/browser-tabs";

export type SessionStudioSubTab = "cookies" | "storage" | "vault" | "sync_guard";

interface BrowserSessionStudioPanelProps {
  isEn: boolean;
  activeTab: BrowserTabRecord | null;
  onExecInTab: (tabId: string, script: string) => Promise<unknown>;
  onNotify?: (msg: string) => void;
  initialSubTab?: SessionStudioSubTab;
}

interface StorageInspectionState {
  origin: string;
  localStorage: Array<{ key: string; value: string }>;
  sessionStorage: Array<{ key: string; value: string }>;
  indexedDbNames: string[];
  cacheNames: string[];
}

function extractHost(url?: string): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.toLowerCase();
  } catch {
    return "";
  }
}

const INSPECT_STORAGE_SCRIPT = `(async () => {
  const ls = [];
  const ss = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null) ls.push({ key: k, value: String(localStorage.getItem(k) ?? "") });
    }
  } catch {}
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k !== null) ss.push({ key: k, value: String(sessionStorage.getItem(k) ?? "") });
    }
  } catch {}
  let idb = [];
  try {
    if (indexedDB && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      idb = (dbs || []).map((d) => String(d.name || "")).filter(Boolean);
    }
  } catch {}
  let cachesList = [];
  try {
    if (typeof caches !== "undefined" && typeof caches.keys === "function") {
      cachesList = await caches.keys();
    }
  } catch {}
  return {
    origin: location.origin,
    localStorage: ls,
    sessionStorage: ss,
    indexedDbNames: idb,
    cacheNames: cachesList,
  };
})()`;

export const BrowserSessionStudioPanel: React.FC<BrowserSessionStudioPanelProps> = ({
  isEn,
  activeTab,
  onExecInTab,
  onNotify,
  initialSubTab = "cookies",
}) => {
  const currentHost = useMemo(() => extractHost(activeTab?.url), [activeTab?.url]);
  const incognito = Boolean(activeTab?.incognito);

  const [subTab, setSubTab] = useState<SessionStudioSubTab>(initialSubTab);
  const [busy, setBusy] = useState(false);

  // --- Cookies state ---
  const [domains, setDomains] = useState<NativeBrowserCookieDomainItem[]>([]);
  const [selectedDomain, setSelectedDomain] = useState<string>(currentHost);
  const [cookies, setCookies] = useState<NativeBrowserCookieRecord[]>([]);
  const [cookieQuery, setCookieQuery] = useState("");
  const [revealValues, setRevealValues] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [jwtPreviewCookie, setJwtPreviewCookie] = useState<NativeBrowserCookieRecord | null>(null);
  const [editingCookie, setEditingCookie] = useState<{
    mode: "create" | "edit";
    name: string;
    value: string;
    domain: string;
    path: string;
    secure: boolean;
    httpOnly: boolean;
    sameSite: NativeBrowserCookieSameSite;
    expiresDays: string;
  } | null>(null);

  // --- Web Storage state ---
  const [storageData, setStorageData] = useState<StorageInspectionState | null>(null);
  const [storageKind, setStorageKind] = useState<"localStorage" | "sessionStorage">("localStorage");
  const [storageQuery, setStorageQuery] = useState("");
  const [newStorageKey, setNewStorageKey] = useState("");
  const [newStorageVal, setNewStorageVal] = useState("");

  // --- Vault state ---
  const [snapshots, setSnapshots] = useState<SessionSnapshotMetaDto[]>([]);
  const [snapName, setSnapName] = useState("");
  const [snapTags, setSnapTags] = useState("");
  const [diffBaseId, setDiffBaseId] = useState("");
  const [diffTargetId, setDiffTargetId] = useState("");
  const [diffResult, setDiffResult] = useState<SessionDiffResultDto | null>(null);

  // --- External CDP & Privacy Guard state ---
  const [cdpBrowsers, setCdpBrowsers] = useState<ExternalCdpBrowserInfoDto[]>([]);
  const [cdpCustomPort, setCdpCustomPort] = useState("9222");
  const [cdpDomainFilter, setCdpDomainFilter] = useState(currentHost);
  const [cdpProbing, setCdpProbing] = useState(false);
  const [cdpProbeStatus, setCdpProbeStatus] = useState<{
    checkedAt: string;
    scannedPorts: number[];
    found: number;
    error?: string;
  } | null>(null);
  const [privacyGuard, setPrivacyGuard] = useState<PrivacyGuardConfigDto>({
    enabled: true,
    blockAiPlaintextCookies: true,
    protectedDomains: [],
  });
  const [newProtectedDomain, setNewProtectedDomain] = useState("");
  const [auditLog, setAuditLog] = useState<SessionAuditEntryDto[]>([]);

  const cookieRowKey = (c: NativeBrowserCookieRecord) => `${c.domain}\t${c.path || "/"}\t${c.name}`;

  const loadCookiesAndDomains = useCallback(
    async (domainToLoad?: string) => {
      setBusy(true);
      try {
        const list = (await shellBridge.browserListCookieDomains?.({ incognito })) || [];
        setDomains(list);
        const target =
          domainToLoad !== undefined
            ? domainToLoad
            : selectedDomain || currentHost || list[0]?.domain || "";
        if (domainToLoad !== undefined) setSelectedDomain(domainToLoad);
        else if (!selectedDomain && target) setSelectedDomain(target);

        const records =
          (await shellBridge.browserExportCookies?.({
            domain: target || undefined,
            incognito,
          })) || [];
        setCookies(records);
        setSelectedKeys(new Set());
      } finally {
        setBusy(false);
      }
    },
    [incognito, selectedDomain, currentHost],
  );

  const loadStorage = useCallback(async () => {
    if (!activeTab?.id || !currentHost) {
      setStorageData(null);
      return;
    }
    setBusy(true);
    try {
      const raw = await onExecInTab(activeTab.id, INSPECT_STORAGE_SCRIPT);
      if (raw && typeof raw === "object") {
        const r = raw as Partial<StorageInspectionState>;
        setStorageData({
          origin: typeof r.origin === "string" ? r.origin : `https://${currentHost}`,
          localStorage: Array.isArray(r.localStorage) ? r.localStorage : [],
          sessionStorage: Array.isArray(r.sessionStorage) ? r.sessionStorage : [],
          indexedDbNames: Array.isArray(r.indexedDbNames) ? r.indexedDbNames : [],
          cacheNames: Array.isArray(r.cacheNames) ? r.cacheNames : [],
        });
      }
    } catch (err) {
      onNotify?.(isEn ? `Storage inspect failed: ${String(err)}` : `读取 Web 存储失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [activeTab?.id, currentHost, onExecInTab, onNotify, isEn]);

  const loadVault = useCallback(async () => {
    try {
      const res = await browserSessionApi.listSnapshots();
      setSnapshots(res.snapshots || []);
      if (res.privacyGuard) setPrivacyGuard(res.privacyGuard);
    } catch {
      // ignore
    }
  }, []);

  const loadPrivacyGuardAndAudit = useCallback(async () => {
    try {
      const res = await browserSessionApi.getPrivacyGuard(40);
      setPrivacyGuard(res.privacyGuard);
      setAuditLog(res.auditLog || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadCookiesAndDomains(currentHost || undefined);
    void loadVault();
    void loadPrivacyGuardAndAudit();
  }, [currentHost, incognito]);

  useEffect(() => {
    if (subTab === "storage") {
      void loadStorage();
    } else if (subTab === "vault") {
      void loadVault();
    } else if (subTab === "sync_guard") {
      void loadPrivacyGuardAndAudit();
    }
  }, [subTab]);

  const health = useMemo(() => evaluateCookiesHealth(cookies), [cookies]);

  const filteredCookies = useMemo(() => {
    const q = cookieQuery.trim().toLowerCase();
    if (!q) return cookies;
    return cookies.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.domain.toLowerCase().includes(q) ||
        c.value.toLowerCase().includes(q),
    );
  }, [cookies, cookieQuery]);

  const handleSaveCookieEdit = async () => {
    if (!editingCookie) return;
    const name = editingCookie.name.trim();
    const domain = editingCookie.domain.trim() || selectedDomain || currentHost;
    if (!name || !domain) {
      onNotify?.(isEn ? "Cookie name and domain are required." : "请填写 Cookie 名称与域名。");
      return;
    }
    const days = Number(editingCookie.expiresDays);
    const expires =
      editingCookie.expiresDays.trim() && Number.isFinite(days) && days > 0
        ? Math.floor(Date.now() / 1000 + days * 86400)
        : null;
    setBusy(true);
    try {
      const res = await shellBridge.browserUpsertCookie?.({
        cookie: {
          name,
          value: editingCookie.value,
          domain,
          path: editingCookie.path.trim() || "/",
          secure: editingCookie.secure,
          httpOnly: editingCookie.httpOnly,
          sameSite: editingCookie.sameSite,
          isSession: expires === null,
          expires,
          hostOnly: !domain.startsWith("."),
        },
        incognito,
      });
      if (res && res.imported > 0) {
        onNotify?.(isEn ? `Saved cookie ${name}` : `已保存 Cookie：${name}`);
        setEditingCookie(null);
        await loadCookiesAndDomains(selectedDomain);
      } else {
        onNotify?.(res?.errors?.[0] || (isEn ? "Failed to save cookie" : "保存 Cookie 失败"));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSelectedCookies = async (targets?: NativeBrowserCookieRecord[]) => {
    const list =
      targets || cookies.filter((c) => selectedKeys.has(cookieRowKey(c)));
    if (list.length === 0) return;
    setBusy(true);
    try {
      const removed =
        (await shellBridge.browserDeleteCookies?.({
          cookies: list.map((c) => ({ name: c.name, domain: c.domain, path: c.path })),
          incognito,
        })) ?? 0;
      onNotify?.(
        isEn ? `Deleted ${removed} cookie(s).` : `已删除 ${removed} 条 Cookie。`,
      );
      await loadCookiesAndDomains(selectedDomain);
    } finally {
      setBusy(false);
    }
  };

  const handleMutateStorage = async (
    action: "set" | "remove" | "clear",
    key?: string,
    value?: string,
  ) => {
    if (!activeTab?.id) return;
    const storeName = storageKind === "localStorage" ? "localStorage" : "sessionStorage";
    const script =
      action === "set"
        ? `(() => { ${storeName}.setItem(${JSON.stringify(key || "")}, ${JSON.stringify(value || "")}); return true; })()`
        : action === "remove"
          ? `(() => { ${storeName}.removeItem(${JSON.stringify(key || "")}); return true; })()`
          : `(() => { ${storeName}.clear(); return true; })()`;
    await onExecInTab(activeTab.id, script);
    if (action === "set") {
      setNewStorageKey("");
      setNewStorageVal("");
    }
    await loadStorage();
    onNotify?.(isEn ? `Updated ${storeName}` : `已更新 ${storeName}`);
  };

  const handleDeepClearOrigin = async () => {
    const target = selectedDomain || currentHost;
    if (!target) return;
    setBusy(true);
    try {
      await shellBridge.browserClearDomainData?.({ domain: target, incognito });
      onNotify?.(
        isEn
          ? `Deep-cleared Cookies, Storage, IndexedDB & Cache for ${target}`
          : `已深度清理 ${target} 的 Cookie、Web 存储、IndexedDB 与缓存`,
      );
      await loadCookiesAndDomains(target);
      await loadStorage();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSnapshot = async () => {
    const targetDomain = selectedDomain || currentHost;
    if (!targetDomain) {
      onNotify?.(isEn ? "Select or open a domain first." : "请先打开或选择一个域名。");
      return;
    }
    setBusy(true);
    try {
      const domainCookies =
        (await shellBridge.browserExportCookies?.({ domain: targetDomain, incognito })) || [];
      let lsEntries: Array<{ key: string; value: string }> = [];
      if (activeTab?.id && currentHost && (currentHost === targetDomain || currentHost.endsWith(`.${targetDomain}`))) {
        const raw = await onExecInTab(activeTab.id, INSPECT_STORAGE_SCRIPT);
        if (raw && typeof raw === "object" && Array.isArray((raw as StorageInspectionState).localStorage)) {
          lsEntries = (raw as StorageInspectionState).localStorage;
        }
      }
      const tags = snapTags
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await browserSessionApi.saveSnapshot({
        name: snapName.trim() || `${targetDomain} (${new Date().toLocaleDateString()})`,
        domain: targetDomain,
        tags,
        payload: {
          origin: `https://${targetDomain}`,
          cookies: domainCookies,
          localStorage: lsEntries,
        },
      });
      setSnapName("");
      setSnapTags("");
      await loadVault();
      onNotify?.(
        isEn
          ? `Saved encrypted snapshot "${res.snapshot.name}" (${res.snapshot.cookieCount} cookies)`
          : `已加密保存会话快照「${res.snapshot.name}」（${res.snapshot.cookieCount} 条 Cookie，${res.snapshot.localStorageCount} 条 localStorage）`,
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreSnapshot = async (snap: SessionSnapshotMetaDto) => {
    setBusy(true);
    try {
      const { payload } = await browserSessionApi.decryptSnapshot(snap.id);
      if (payload.cookies.length > 0) {
        await shellBridge.browserImportCookies?.({
          cookies: payload.cookies,
          incognito,
        });
      }
      if (
        activeTab?.id &&
        payload.localStorage &&
        payload.localStorage.length > 0 &&
        currentHost &&
        (currentHost === snap.domain || currentHost.endsWith(`.${snap.domain}`))
      ) {
        const script = `(() => {
          const items = ${JSON.stringify(payload.localStorage)};
          for (const it of items) { try { localStorage.setItem(it.key, it.value); } catch {} }
          return items.length;
        })()`;
        await onExecInTab(activeTab.id, script);
      }
      if (activeTab?.id && currentHost && (currentHost === snap.domain || currentHost.endsWith(`.${snap.domain}`))) {
        void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
      }
      await loadCookiesAndDomains(snap.domain);
      onNotify?.(
        isEn
          ? `Restored snapshot "${snap.name}" (${payload.cookies.length} cookies)`
          : `已一键恢复快照「${snap.name}」（${payload.cookies.length} 条 Cookie）`,
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRunDiff = async () => {
    if (!diffBaseId || !diffTargetId || diffBaseId === diffTargetId) {
      onNotify?.(isEn ? "Pick two different snapshots to compare." : "请选择两个不同的快照进行对比。");
      return;
    }
    try {
      const res = await browserSessionApi.diffSnapshots(diffBaseId, diffTargetId);
      setDiffResult(res.diff);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbeCdp = async () => {
    setCdpProbing(true);
    const custom = Number(cdpCustomPort);
    const ports = [9222, 9223, 9224, 9229];
    if (Number.isInteger(custom) && custom >= 1024 && custom <= 65535 && !ports.includes(custom)) {
      ports.unshift(custom);
    }
    const checkedAt = new Date().toLocaleTimeString();
    try {
      const res = await browserSessionApi.probeExternalCdp(ports);
      const foundList = res.browsers || [];
      setCdpBrowsers(foundList);
      setCdpProbeStatus({
        checkedAt,
        scannedPorts: ports,
        found: foundList.length,
      });
      if (foundList.length === 0) {
        onNotify?.(
          isEn
            ? `No Chrome/Edge CDP debug endpoint detected on ports ${ports.join(", ")}.`
            : `已探测端口 ${ports.join(" / ")}，未发现开启调试端口的本机 Chrome/Edge，请先按下方命令启动后重试。`,
        );
      } else {
        onNotify?.(
          isEn
            ? `Detected ${foundList.length} local CDP browser instance(s).`
            : `已探测到 ${foundList.length} 个本机浏览器调试实例，可点击「一键同步」。`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCdpProbeStatus({
        checkedAt,
        scannedPorts: ports,
        found: 0,
        error: msg,
      });
      onNotify?.(isEn ? `Probe failed: ${msg}` : `探测失败：${msg}`);
    } finally {
      setCdpProbing(false);
    }
  };

  const handleSyncFromCdp = async (port: number) => {
    setBusy(true);
    try {
      const res = await browserSessionApi.fetchExternalCdpCookies(
        port,
        cdpDomainFilter.trim() || undefined,
      );
      if (!res.cookies || res.cookies.length === 0) {
        onNotify?.(
          isEn
            ? `No matching cookies found in ${res.browser}.`
            : `在 ${res.browser} 中未找到匹配域名的 Cookie。`,
        );
        return;
      }
      const importRes = await shellBridge.browserImportCookies?.({
        cookies: res.cookies,
        incognito,
      });
      await loadCookiesAndDomains(cdpDomainFilter.trim() || selectedDomain);
      await loadPrivacyGuardAndAudit();
      if (activeTab?.id && currentHost) {
        void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
      }
      onNotify?.(
        isEn
          ? `Synced ${importRes?.imported ?? res.cookies.length} cookie(s) from ${res.browser}`
          : `已从 ${res.browser} 一键同步 ${importRes?.imported ?? res.cookies.length} 条 Cookie 并刷新页面`,
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateGuard = async (patch: Partial<PrivacyGuardConfigDto>) => {
    const res = await browserSessionApi.updatePrivacyGuard(patch);
    setPrivacyGuard(res.privacyGuard);
    onNotify?.(isEn ? "Privacy Guard updated." : "隐私护栏配置已更新。");
  };

  const activeStorageEntries = useMemo(() => {
    if (!storageData) return [];
    const list =
      storageKind === "localStorage" ? storageData.localStorage : storageData.sessionStorage;
    const q = storageQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (e) => e.key.toLowerCase().includes(q) || e.value.toLowerCase().includes(q),
    );
  }, [storageData, storageKind, storageQuery]);

  const healthBadge = (status: "healthy" | "expiring_soon" | "expired" | "empty") => {
    if (status === "healthy") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
          <CheckCircle2 className="h-3 w-3" />
          {isEn ? "Healthy" : "登录态健康"}
        </span>
      );
    }
    if (status === "expiring_soon") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-500">
          <AlertTriangle className="h-3 w-3" />
          {isEn ? "Expiring Soon" : "即将过期"}
        </span>
      );
    }
    if (status === "expired") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-500">
          <ShieldAlert className="h-3 w-3" />
          {isEn ? "Expired" : "存在过期凭据"}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 text-[10px] text-[var(--tc-ink-muted)]">
        {isEn ? "Empty" : "无数据"}
      </span>
    );
  };

  return (
    <div className="space-y-3 text-[11.5px] text-[var(--tc-ink)]">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--tc-border)] pb-2.5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--tc-surface-muted)] p-0.5">
          {(
            [
              { id: "cookies", zh: "Cookie 精细管理", en: "Cookies CRUD", icon: <Cookie className="h-3.5 w-3.5" /> },
              { id: "storage", zh: "Web 存储 & IndexedDB", en: "Web Storage", icon: <Database className="h-3.5 w-3.5" /> },
              { id: "vault", zh: "加密会话快照库", en: "Session Vault", icon: <KeyRound className="h-3.5 w-3.5" /> },
              { id: "sync_guard", zh: "Chrome/Edge 同步 & 护栏", en: "CDP Sync & Guard", icon: <Shield className="h-3.5 w-3.5" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                subTab === tab.id
                  ? "bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)] shadow-xs ring-1 ring-[var(--tc-border)]"
                  : "text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
              }`}
            >
              {tab.icon}
              <span>{isEn ? tab.en : tab.zh}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {healthBadge(health.status)}
          <button
            type="button"
            onClick={() => setRevealValues((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10.5px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
            title={isEn ? "Toggle value masking" : "切换敏感值打码/明文"}
          >
            {revealValues ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            <span>{revealValues ? (isEn ? "Hide Values" : "隐藏明文") : (isEn ? "Reveal" : "显示明文")}</span>
          </button>
        </div>
      </div>

      {/* SUBTAB 1: COOKIES CRUD */}
      {subTab === "cookies" && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedDomain}
              onChange={(e) => void loadCookiesAndDomains(e.target.value)}
              className="rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[11px] text-[var(--tc-ink)] outline-none"
            >
              <option value="">{isEn ? `All Domains (${domains.length})` : `全部域名 (${domains.length})`}</option>
              {currentHost && !domains.some((d) => d.domain === currentHost) && (
                <option value={currentHost}>{currentHost} (current)</option>
              )}
              {domains.map((d) => (
                <option key={d.domain} value={d.domain}>
                  {d.domain} ({d.cookieCount})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={cookieQuery}
              onChange={(e) => setCookieQuery(e.target.value)}
              placeholder={isEn ? "Filter by name, domain or value…" : "搜索 Cookie 名、域名或值…"}
              className="min-w-[160px] flex-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2.5 py-1 text-[11px] text-[var(--tc-ink)] outline-none focus:border-[var(--tc-accent)]"
            />
            <button
              type="button"
              onClick={() =>
                setEditingCookie({
                  mode: "create",
                  name: "",
                  value: "",
                  domain: selectedDomain || currentHost || "",
                  path: "/",
                  secure: true,
                  httpOnly: false,
                  sameSite: "lax",
                  expiresDays: "30",
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[var(--tc-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isEn ? "Add Cookie" : "新增 Cookie"}</span>
            </button>
            {selectedKeys.size > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteSelectedCookies()}
                className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-500 hover:bg-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isEn ? `Delete (${selectedKeys.size})` : `批量删除 (${selectedKeys.size})`}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadCookiesAndDomains(selectedDomain)}
              className="rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] p-1.5 text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            </button>
          </div>

          {editingCookie && (
            <div className="rounded-lg border border-[var(--tc-accent)]/40 bg-[var(--tc-surface-muted)] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11.5px] font-semibold">
                <span>
                  {editingCookie.mode === "create"
                    ? isEn ? "Create Cookie" : "新增单条 Cookie"
                    : isEn ? `Edit Cookie: ${editingCookie.name}` : `编辑 Cookie：${editingCookie.name}`}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingCookie(null)}
                  className="text-[10.5px] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
                >
                  {isEn ? "Cancel" : "取消"}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input
                  type="text"
                  value={editingCookie.name}
                  onChange={(e) => setEditingCookie({ ...editingCookie, name: e.target.value })}
                  placeholder="Name"
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[11px] text-[var(--tc-ink)]"
                />
                <input
                  type="text"
                  value={editingCookie.domain}
                  onChange={(e) => setEditingCookie({ ...editingCookie, domain: e.target.value })}
                  placeholder="Domain (e.g. github.com)"
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[11px] text-[var(--tc-ink)]"
                />
                <input
                  type="text"
                  value={editingCookie.path}
                  onChange={(e) => setEditingCookie({ ...editingCookie, path: e.target.value })}
                  placeholder="Path (/)"
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[11px] text-[var(--tc-ink)]"
                />
                <input
                  type="text"
                  value={editingCookie.expiresDays}
                  onChange={(e) => setEditingCookie({ ...editingCookie, expiresDays: e.target.value })}
                  placeholder={isEn ? "TTL days (blank=Session)" : "有效天数（留空=会话）"}
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[11px] text-[var(--tc-ink)]"
                />
              </div>
              <textarea
                rows={2}
                value={editingCookie.value}
                onChange={(e) => setEditingCookie({ ...editingCookie, value: e.target.value })}
                placeholder="Value"
                className="w-full rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2 font-mono text-[10.5px] text-[var(--tc-ink)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3 text-[10.5px]">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={editingCookie.secure}
                      onChange={(e) => setEditingCookie({ ...editingCookie, secure: e.target.checked })}
                    />
                    <span>Secure</span>
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={editingCookie.httpOnly}
                      onChange={(e) => setEditingCookie({ ...editingCookie, httpOnly: e.target.checked })}
                    />
                    <span>HttpOnly</span>
                  </label>
                  <select
                    value={editingCookie.sameSite}
                    onChange={(e) =>
                      setEditingCookie({
                        ...editingCookie,
                        sameSite: e.target.value as NativeBrowserCookieSameSite,
                      })
                    }
                    className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-1.5 py-0.5 text-[10.5px]"
                  >
                    <option value="lax">SameSite=Lax</option>
                    <option value="strict">SameSite=Strict</option>
                    <option value="none">SameSite=None</option>
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveCookieEdit()}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{isEn ? "Save Cookie" : "写入内核"}</span>
                </button>
              </div>
            </div>
          )}

          {/* Cookie Table */}
          <div className="max-h-[300px] overflow-auto rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)]">
            {filteredCookies.length === 0 ? (
              <div className="py-8 text-center text-[var(--tc-ink-muted)]">
                {isEn ? "No cookies in current filter." : "当前筛选范围内没有 Cookie。"}
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-[10.5px]">
                <thead className="sticky top-0 z-10 bg-[var(--tc-surface-muted)] text-[10px] text-[var(--tc-ink-muted)]">
                  <tr>
                    <th className="w-7 px-2 py-1.5">
                      <input
                        type="checkbox"
                        checked={
                          filteredCookies.length > 0 &&
                          filteredCookies.every((c) => selectedKeys.has(cookieRowKey(c)))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedKeys(new Set(filteredCookies.map(cookieRowKey)));
                          } else {
                            setSelectedKeys(new Set());
                          }
                        }}
                      />
                    </th>
                    <th className="px-2 py-1.5">{isEn ? "Name / Domain" : "名称 / 域名"}</th>
                    <th className="px-2 py-1.5">{isEn ? "Value" : "值"}</th>
                    <th className="px-2 py-1.5">{isEn ? "Flags & TTL" : "属性与有效期"}</th>
                    <th className="w-24 px-2 py-1.5 text-right">{isEn ? "Actions" : "操作"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tc-border)]">
                  {filteredCookies.map((c) => {
                    const key = cookieRowKey(c);
                    const jwt = decodeJwtPreview(c.value);
                    const nowSec = Math.floor(Date.now() / 1000);
                    const isExpired = !c.isSession && typeof c.expires === "number" && c.expires <= nowSec;
                    const isSoon =
                      !c.isSession &&
                      typeof c.expires === "number" &&
                      c.expires > nowSec &&
                      c.expires - nowSec <= 86400;
                    return (
                      <tr key={key} className="hover:bg-[var(--tc-surface-muted)]/60">
                        <td className="px-2 py-1.5 align-top">
                          <input
                            type="checkbox"
                            checked={selectedKeys.has(key)}
                            onChange={(e) => {
                              const next = new Set(selectedKeys);
                              if (e.target.checked) next.add(key);
                              else next.delete(key);
                              setSelectedKeys(next);
                            }}
                          />
                        </td>
                        <td className="max-w-[160px] px-2 py-1.5 align-top">
                          <div className="truncate font-mono font-medium text-[var(--tc-ink)]" title={c.name}>
                            {c.name}
                          </div>
                          <div className="truncate font-mono text-[9.5px] text-[var(--tc-ink-muted)]">
                            {c.domain}
                            {c.path && c.path !== "/" ? c.path : ""}
                          </div>
                        </td>
                        <td className="max-w-[200px] px-2 py-1.5 align-top font-mono text-[10px] text-[var(--tc-ink-muted)]">
                          <div className="truncate" title={revealValues ? c.value : "Masked"}>
                            {revealValues ? c.value : maskCookieValue(c.value)}
                          </div>
                          {jwt && (
                            <button
                              type="button"
                              onClick={() => setJwtPreviewCookie(jwtPreviewCookie === c ? null : c)}
                              className={`mt-0.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-medium ${
                                jwt.isExpired
                                  ? "bg-rose-500/15 text-rose-500"
                                  : jwt.expiringSoon
                                    ? "bg-amber-500/15 text-amber-500"
                                    : "bg-sky-500/15 text-sky-500"
                              }`}
                            >
                              <KeyRound className="h-2.5 w-2.5" />
                              <span>
                                JWT · {jwt.exp ? formatRelativeExpiry(jwt.exp, isEn) : "no exp"}
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="px-2 py-1.5 align-top">
                          <div className="flex flex-wrap gap-1">
                            {c.httpOnly && (
                              <span className="rounded bg-violet-500/15 px-1 py-0.5 text-[9px] text-violet-400">
                                HttpOnly
                              </span>
                            )}
                            {c.secure && (
                              <span className="rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] text-emerald-500">
                                Secure
                              </span>
                            )}
                            {c.sameSite && c.sameSite !== "unspecified" && (
                              <span className="rounded bg-[var(--tc-surface-muted)] px-1 py-0.5 text-[9px] text-[var(--tc-ink-muted)]">
                                {c.sameSite}
                              </span>
                            )}
                            <span
                              className={`rounded px-1 py-0.5 text-[9px] ${
                                isExpired
                                  ? "bg-rose-500/15 text-rose-500"
                                  : isSoon
                                    ? "bg-amber-500/15 text-amber-500"
                                    : "bg-[var(--tc-surface-muted)] text-[var(--tc-ink-muted)]"
                              }`}
                            >
                              {formatRelativeExpiry(c.isSession ? null : c.expires, isEn)}
                            </span>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-right align-top">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(c.value);
                                onNotify?.(isEn ? `Copied ${c.name}` : `已复制 ${c.name}`);
                              }}
                              title={isEn ? "Copy value" : "复制值"}
                              className="rounded p-1 text-[var(--tc-ink-muted)] hover:bg-[var(--tc-surface-muted)] hover:text-[var(--tc-ink)]"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCookie({
                                  mode: "edit",
                                  name: c.name,
                                  value: c.value,
                                  domain: c.domain,
                                  path: c.path || "/",
                                  secure: Boolean(c.secure),
                                  httpOnly: Boolean(c.httpOnly),
                                  sameSite: c.sameSite || "lax",
                                  expiresDays:
                                    !c.isSession && c.expires
                                      ? String(Math.max(1, Math.ceil((c.expires - nowSec) / 86400)))
                                      : "",
                                })
                              }
                              title={isEn ? "Edit" : "编辑"}
                              className="rounded px-1.5 py-0.5 text-[10px] text-[var(--tc-accent)] hover:bg-[var(--tc-surface-muted)]"
                            >
                              {isEn ? "Edit" : "改"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSelectedCookies([c])}
                              title={isEn ? "Delete" : "删除"}
                              className="rounded p-1 text-[var(--tc-ink-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {jwtPreviewCookie && (() => {
            const decoded = decodeJwtPreview(jwtPreviewCookie.value);
            if (!decoded) return null;
            return (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2.5 text-[10.5px]">
                <div className="mb-1 flex items-center justify-between font-medium text-sky-400">
                  <span>
                    JWT Decode: <code className="font-mono">{jwtPreviewCookie.name}</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => setJwtPreviewCookie(null)}
                    className="text-[10px] hover:underline"
                  >
                    {isEn ? "Close" : "关闭"}
                  </button>
                </div>
                <pre className="max-h-36 overflow-auto rounded bg-[var(--tc-surface)] p-2 font-mono text-[10px] text-[var(--tc-ink)]">
                  {JSON.stringify(decoded.payload, null, 2)}
                </pre>
              </div>
            );
          })()}
        </div>
      )}

      {/* SUBTAB 2: WEB STORAGE & INDEXEDDB */}
      {subTab === "storage" && (
        <div className="space-y-2.5">
          {!currentHost ? (
            <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-6 text-center text-[var(--tc-ink-muted)]">
              {isEn
                ? "Open an HTTP(S) page in the active tab to inspect its localStorage, sessionStorage & IndexedDB."
                : "请在当前标签页打开任意 HTTP(S) 网页，即可实时检查和编辑 localStorage、sessionStorage、IndexedDB 与 CacheStorage。"}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStorageKind("localStorage")}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      storageKind === "localStorage"
                        ? "bg-[var(--tc-accent)] text-white"
                        : "border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)]"
                    }`}
                  >
                    localStorage ({storageData?.localStorage.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStorageKind("sessionStorage")}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      storageKind === "sessionStorage"
                        ? "bg-[var(--tc-accent)] text-white"
                        : "border border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)]"
                    }`}
                  >
                    sessionStorage ({storageData?.sessionStorage.length ?? 0})
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void loadStorage()}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[10.5px]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{isEn ? "Refresh" : "刷新"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeepClearOrigin()}
                    className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[10.5px] font-medium text-rose-500 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{isEn ? "Deep Clear Origin (CDP)" : "CDP 深度清空当前站点全部存储"}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={storageQuery}
                  onChange={(e) => setStorageQuery(e.target.value)}
                  placeholder={isEn ? "Filter key or value…" : "搜索 Key 或 Value…"}
                  className="min-w-[140px] flex-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={newStorageKey}
                  onChange={(e) => setNewStorageKey(e.target.value)}
                  placeholder={isEn ? "New key" : "新增/覆盖 Key"}
                  className="w-36 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[11px]"
                />
                <input
                  type="text"
                  value={newStorageVal}
                  onChange={(e) => setNewStorageVal(e.target.value)}
                  placeholder={isEn ? "Value" : "值"}
                  className="w-44 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[11px]"
                />
                <button
                  type="button"
                  disabled={!newStorageKey.trim()}
                  onClick={() => void handleMutateStorage("set", newStorageKey.trim(), newStorageVal)}
                  className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                >
                  {isEn ? "Set" : "写入"}
                </button>
              </div>

              <div className="max-h-[220px] overflow-auto rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)]">
                {activeStorageEntries.length === 0 ? (
                  <div className="py-6 text-center text-[var(--tc-ink-muted)]">
                    {isEn ? "No entries." : "暂无存储键值。"}
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left text-[10.5px]">
                    <tbody className="divide-y divide-[var(--tc-border)]">
                      {activeStorageEntries.map((entry) => {
                        const jwt = decodeJwtPreview(entry.value);
                        return (
                          <tr key={entry.key} className="hover:bg-[var(--tc-surface-muted)]/60">
                            <td className="max-w-[180px] truncate px-2.5 py-1.5 font-mono font-medium" title={entry.key}>
                              {entry.key}
                            </td>
                            <td className="max-w-[300px] truncate px-2.5 py-1.5 font-mono text-[10px] text-[var(--tc-ink-muted)]">
                              {revealValues ? entry.value : maskCookieValue(entry.value)}
                              {jwt && (
                                <span className="ml-1.5 rounded bg-sky-500/15 px-1 py-0.5 text-[9px] text-sky-400">
                                  JWT · {jwt.exp ? formatRelativeExpiry(jwt.exp, isEn) : "no exp"}
                                </span>
                              )}
                            </td>
                            <td className="w-16 px-2 py-1.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleMutateStorage("remove", entry.key)}
                                className="rounded p-1 text-[var(--tc-ink-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2.5">
                  <div className="mb-1 text-[10.5px] font-semibold text-[var(--tc-ink-muted)]">
                    IndexedDB ({storageData?.indexedDbNames.length ?? 0})
                  </div>
                  {storageData?.indexedDbNames.length ? (
                    <div className="flex flex-wrap gap-1">
                      {storageData.indexedDbNames.map((n) => (
                        <span key={n} className="rounded bg-[var(--tc-surface-muted)] px-1.5 py-0.5 font-mono text-[10px]">
                          {n}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[10px] text-[var(--tc-ink-muted)]">{isEn ? "None" : "无数据库"}</div>
                  )}
                </div>
                <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2.5">
                  <div className="mb-1 text-[10.5px] font-semibold text-[var(--tc-ink-muted)]">
                    CacheStorage ({storageData?.cacheNames.length ?? 0})
                  </div>
                  {storageData?.cacheNames.length ? (
                    <div className="flex flex-wrap gap-1">
                      {storageData.cacheNames.map((n) => (
                        <span key={n} className="rounded bg-[var(--tc-surface-muted)] px-1.5 py-0.5 font-mono text-[10px]">
                          {n}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[10px] text-[var(--tc-ink-muted)]">{isEn ? "None" : "无缓存桶"}</div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUBTAB 3: SESSION VAULT & DIFF */}
      {subTab === "vault" && (
        <div className="space-y-3">
          <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-3 space-y-2">
            <div className="text-[11px] font-semibold">
              {isEn
                ? `Save Encrypted Snapshot (AES-256-GCM) for ${selectedDomain || currentHost || "current domain"}`
                : `保存当前域名完整登录态为加密快照（AES-256-GCM）：${selectedDomain || currentHost || "请先打开网站"}`}
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={snapName}
                onChange={(e) => setSnapName(e.target.value)}
                placeholder={isEn ? "Snapshot name (e.g. GitHub-Work)" : "快照名称（如 GitHub-主号 / X-运营A）"}
                className="min-w-[160px] flex-1 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2.5 py-1 text-[11px]"
              />
              <input
                type="text"
                value={snapTags}
                onChange={(e) => setSnapTags(e.target.value)}
                placeholder={isEn ? "Tags (comma separated)" : "标签（逗号分隔，可选）"}
                className="w-40 rounded-md border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2.5 py-1 text-[11px]"
              />
              <button
                type="button"
                disabled={busy || !(selectedDomain || currentHost)}
                onClick={() => void handleCreateSnapshot()}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{isEn ? "Save Snapshot" : "加密存档"}</span>
              </button>
            </div>
          </div>

          <div className="max-h-[210px] space-y-1.5 overflow-auto pr-0.5">
            {snapshots.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--tc-border)] py-6 text-center text-[var(--tc-ink-muted)]">
                {isEn
                  ? "No encrypted session snapshots yet. Save your active login above to switch accounts in 1 click."
                  : "暂无加密会话快照。点击上方「加密存档」，即可将当前账号的 Cookie + localStorage 打包，随时一键切换与防掉线自愈。"}
              </div>
            ) : (
              snapshots.map((snap) => (
                <div
                  key={snap.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[var(--tc-ink)]">{snap.name}</span>
                      <span className="rounded bg-[var(--tc-surface-muted)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tc-ink-muted)]">
                        {snap.domain}
                      </span>
                      {healthBadge(snap.health.status)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[var(--tc-ink-muted)]">
                      {snap.cookieCount} Cookie · {snap.localStorageCount} localStorage
                      {snap.health.earliestExpiry
                        ? ` · ${formatRelativeExpiry(snap.health.earliestExpiry, isEn)}`
                        : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestoreSnapshot(snap)}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--tc-accent)] px-2.5 py-1 text-[10.5px] font-medium text-white hover:opacity-90"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{isEn ? "Restore" : "一键切换"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await browserSessionApi.deleteSnapshot(snap.id);
                        await loadVault();
                      }}
                      className="rounded p-1 text-[var(--tc-ink-muted)] hover:bg-rose-500/15 hover:text-rose-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {snapshots.length >= 2 && (
            <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <GitCompare className="h-3.5 w-3.5 text-[var(--tc-accent)]" />
                <span className="font-medium">{isEn ? "Snapshot Diff" : "双快照差异对比"}</span>
                <select
                  value={diffBaseId}
                  onChange={(e) => setDiffBaseId(e.target.value)}
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 text-[10.5px]"
                >
                  <option value="">{isEn ? "Base…" : "基准快照…"}</option>
                  {snapshots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <span className="text-[var(--tc-ink-muted)]">→</span>
                <select
                  value={diffTargetId}
                  onChange={(e) => setDiffTargetId(e.target.value)}
                  className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 text-[10.5px]"
                >
                  <option value="">{isEn ? "Target…" : "对比快照…"}</option>
                  {snapshots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleRunDiff()}
                  className="rounded bg-[var(--tc-surface-muted)] px-2.5 py-0.5 text-[10.5px] font-medium hover:bg-[var(--tc-accent)] hover:text-white"
                >
                  {isEn ? "Compare" : "对比"}
                </button>
              </div>
              {diffResult && (
                <div className="grid grid-cols-3 gap-2 text-[10px]">
                  <div className="rounded bg-emerald-500/10 p-2 text-emerald-500">
                    +{diffResult.cookiesAdded.length} Cookie / +{diffResult.localStorageAdded.length} LS
                  </div>
                  <div className="rounded bg-amber-500/10 p-2 text-amber-500">
                    ~{diffResult.cookiesChanged.length} Cookie / ~{diffResult.localStorageChanged.length} LS
                  </div>
                  <div className="rounded bg-rose-500/10 p-2 text-rose-500">
                    -{diffResult.cookiesRemoved.length} Cookie / -{diffResult.localStorageRemoved.length} LS
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 4: EXTERNAL CHROME/EDGE CDP SYNC & PRIVACY GUARD */}
      {subTab === "sync_guard" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Left: External CDP Sync */}
          <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold">
                <Unplug className="h-3.5 w-3.5 text-[var(--tc-accent)]" />
                <span>{isEn ? "Local Chrome / Edge CDP Sync" : "本机 Chrome / Edge 登录态一键同步"}</span>
              </div>
              <button
                type="button"
                disabled={cdpProbing}
                onClick={() => void handleProbeCdp()}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--tc-accent)] px-2.5 py-1 text-[10.5px] font-medium text-white hover:opacity-90"
              >
                <RefreshCw className={`h-3 w-3 ${cdpProbing ? "animate-spin" : ""}`} />
                <span>{isEn ? "Probe Local" : "探测本机浏览器"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={cdpCustomPort}
                onChange={(e) => setCdpCustomPort(e.target.value)}
                placeholder="CDP Port (9222)"
                className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 font-mono text-[10.5px]"
              />
              <input
                type="text"
                value={cdpDomainFilter}
                onChange={(e) => setCdpDomainFilter(e.target.value)}
                placeholder={isEn ? "Domain filter (blank=all)" : "域名过滤（如 github.com）"}
                className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 font-mono text-[10.5px]"
              />
            </div>

            {cdpProbeStatus && (
              <div
                className={`rounded-md border px-2.5 py-1.5 text-[10px] leading-relaxed ${
                  cdpProbeStatus.error
                    ? "border-rose-500/35 bg-rose-500/10 text-rose-500"
                    : cdpProbeStatus.found > 0
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-500"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-500"
                }`}
              >
                {cdpProbeStatus.error
                  ? isEn
                    ? `[${cdpProbeStatus.checkedAt}] Probe failed: ${cdpProbeStatus.error}`
                    : `[${cdpProbeStatus.checkedAt}] 探测失败：${cdpProbeStatus.error}`
                  : cdpProbeStatus.found > 0
                    ? isEn
                      ? `[${cdpProbeStatus.checkedAt}] Found ${cdpProbeStatus.found} browser(s) on ports ${cdpProbeStatus.scannedPorts.join(", ")}.`
                      : `[${cdpProbeStatus.checkedAt}] 已探测到 ${cdpProbeStatus.found} 个本机浏览器实例（扫描端口：${cdpProbeStatus.scannedPorts.join(" / ")}）。`
                    : isEn
                      ? `[${cdpProbeStatus.checkedAt}] Scanned ports ${cdpProbeStatus.scannedPorts.join(", ")} — no Chrome/Edge with --remote-debugging-port found. Launch one using the command below and probe again.`
                      : `[${cdpProbeStatus.checkedAt}] 已扫描本机端口 ${cdpProbeStatus.scannedPorts.join(" / ")}，未发现开启调试端口的 Chrome / Edge。请先用下方命令启动浏览器（注意先完全关闭原 Edge/Chrome 进程），再点「探测本机浏览器」。`}
              </div>
            )}

            {cdpBrowsers.length > 0 ? (
              <div className="space-y-1.5">
                {cdpBrowsers.map((b) => (
                  <div
                    key={b.port}
                    className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-emerald-500">
                        {b.browser} · :{b.port} ({b.openTabsCount} tabs)
                      </div>
                      {b.sampleDomains.length > 0 && (
                        <div className="truncate font-mono text-[9.5px] text-[var(--tc-ink-muted)]">
                          {b.sampleDomains.slice(0, 4).join(", ")}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSyncFromCdp(b.port)}
                      className="shrink-0 rounded bg-emerald-600 px-2.5 py-1 text-[10.5px] font-medium text-white hover:bg-emerald-700"
                    >
                      {isEn ? "Sync Cookies" : "一键同步"}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md bg-[var(--tc-surface-muted)] p-2.5 text-[10px] leading-relaxed text-[var(--tc-ink-muted)]">
                <div>
                  {isEn
                    ? "Uses official localhost Chrome DevTools Protocol (no password cracking). Launch Chrome or Edge with:"
                    : "基于官方本机 CDP 调试协议安全读取（不破解加密库）。若未探测到，可用以下命令启动 Chrome / Edge 后点「探测本机浏览器」："}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-1 rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-1 font-mono text-[9.5px] text-[var(--tc-ink)]">
                  <span className="truncate">msedge.exe --remote-debugging-port=9222</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText("msedge.exe --remote-debugging-port=9222");
                      onNotify?.(isEn ? "Command copied" : "已复制启动命令");
                    }}
                    className="shrink-0 text-[var(--tc-accent)] hover:underline"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Privacy Guard & Audit Log */}
          <div className="rounded-lg border border-[var(--tc-border)] bg-[var(--tc-surface)] p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold">
                <Shield className="h-3.5 w-3.5 text-emerald-500" />
                <span>{isEn ? "MCP Privacy Guard" : "AI / MCP 敏感域名隐私护栏"}</span>
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
                <input
                  type="checkbox"
                  checked={privacyGuard.enabled}
                  onChange={(e) => void handleUpdateGuard({ enabled: e.target.checked })}
                />
                <span>{privacyGuard.enabled ? (isEn ? "Active" : "已启用") : (isEn ? "Paused" : "已暂停")}</span>
              </label>
            </div>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={newProtectedDomain}
                onChange={(e) => setNewProtectedDomain(e.target.value)}
                placeholder={isEn ? "Add protected domain (e.g. bank.com)" : "添加禁止 AI 访问的高敏域名…"}
                className="flex-1 rounded border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-1 font-mono text-[10.5px]"
              />
              <button
                type="button"
                disabled={!newProtectedDomain.trim()}
                onClick={() => {
                  const next = [...privacyGuard.protectedDomains, newProtectedDomain.trim()];
                  setNewProtectedDomain("");
                  void handleUpdateGuard({ protectedDomains: next });
                }}
                className="rounded bg-[var(--tc-accent)] px-2.5 py-1 text-[10.5px] font-medium text-white disabled:opacity-50"
              >
                {isEn ? "Add" : "加入保护"}
              </button>
            </div>

            <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
              {privacyGuard.protectedDomains.map((d) => (
                <span
                  key={d}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--tc-border)] bg-[var(--tc-surface-muted)] px-2 py-0.5 font-mono text-[9.5px]"
                >
                  <span>{d}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdateGuard({
                        protectedDomains: privacyGuard.protectedDomains.filter((x) => x !== d),
                      })
                    }
                    className="text-[var(--tc-ink-muted)] hover:text-rose-500"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            <div className="border-t border-[var(--tc-border)] pt-2">
              <div className="mb-1 text-[10px] font-semibold text-[var(--tc-ink-muted)]">
                {isEn ? `Recent Audit Log (${auditLog.length})` : `最近会话访问审计日志（${auditLog.length}）`}
              </div>
              <div className="max-h-24 space-y-1 overflow-auto text-[9.5px]">
                {auditLog.length === 0 ? (
                  <div className="text-[var(--tc-ink-muted)]">{isEn ? "No audit events yet." : "暂无审计记录。"}</div>
                ) : (
                  auditLog.slice(0, 12).map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded bg-[var(--tc-surface-muted)]/60 px-2 py-0.5"
                    >
                      <span className={a.allowed ? "text-emerald-500" : "text-rose-500"}>
                        {a.allowed ? <Check className="inline h-2.5 w-2.5" /> : <ShieldAlert className="inline h-2.5 w-2.5" />}{" "}
                        [{a.actor}] {a.action} {a.domain ? `· ${a.domain}` : ""}
                      </span>
                      <span className="shrink-0 text-[var(--tc-ink-muted)]">
                        {new Date(a.ts).toLocaleTimeString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
