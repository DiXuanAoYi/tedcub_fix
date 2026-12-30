import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive,
  Code2,
  Cookie,
  Copy,
  Eye,
  FolderKanban,
  Network,
  Play,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Square,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import {
  browserExpansionApi,
  type AdblockConfigDto,
  type AdblockStatsDto,
  type BrowserArchiveHitDto,
  type CapturedNetworkEntryDto,
  type MultiTabMatrixDto,
  type NetworkMockRuleDto,
  type PageWatchRecordDto,
  type UserscriptRecordDto,
} from "../../api/browser-expansion-api";
import {
  createBrowserSpaceSnapshot,
  loadBrowserSpaces,
  saveBrowserSpaces,
  type BrowserSpaceRecord,
  type BrowserTabGroupColor,
  type BrowserTabGroupRecord,
  type BrowserTabRecord,
} from "../../utils/browser-tabs";
import {
  getBrowserSitePolicy,
  loadBrowserSettings,
  updateBrowserSitePolicy,
  type BrowserPermissionDecision,
  type BrowserSitePolicy,
} from "../../utils/browser-settings";
import {
  buildReplaySopStepScript,
  PAGE_EXPORT_MARKDOWN_SCRIPT,
  PRIVACY_LEAK_AUDIT_SCRIPT,
  START_SOP_RECORDER_SCRIPT,
  STOP_SOP_RECORDER_SCRIPT,
} from "../../utils/browser-page-scripts";
import { shellBridge } from "../../shell-bridge";
import { BrowserSessionStudioPanel } from "./BrowserSessionStudioPanel";

export type PowerStudioTabId =
  | "adblock"
  | "sessions"
  | "userscripts"
  | "network"
  | "research"
  | "watch"
  | "archive"
  | "spaces"
  | "recorder";

export interface BrowserPowerStudioModalProps {
  open: boolean;
  initialTab?: PowerStudioTabId;
  isEn: boolean;
  tabs: BrowserTabRecord[];
  activeTab: BrowserTabRecord | null;
  groups: BrowserTabGroupRecord[];
  onClose: () => void;
  onSelectTab: (tabId: string) => void;
  onOpenUrl: (url: string, background?: boolean) => void;
  onExecInTab: (tabId: string, script: string) => Promise<unknown>;
  onSendToAi?: (text: string) => void;
  onCreateGroup: (tabIds: string[], title: string, color: BrowserTabGroupColor) => void;
  onUngroup: (groupId: string) => void;
  onRestoreSpace: (space: BrowserSpaceRecord) => void;
  onBatchSleep: (tabIds: string[]) => void;
  onBatchClose: (tabIds: string[]) => void;
  onNotify?: (msg: string) => void;
}

const STUDIO_TABS: Array<{ id: PowerStudioTabId; zh: string; en: string; icon: React.ReactNode }> = [
  { id: "adblock", zh: "拦截与权限", en: "Shield & Perms", icon: <Shield className="h-3.5 w-3.5" /> },
  { id: "sessions", zh: "站点与会话", en: "Site & Vault", icon: <Cookie className="h-3.5 w-3.5" /> },
  { id: "userscripts", zh: "油猴脚本", en: "Userscripts", icon: <Code2 className="h-3.5 w-3.5" /> },
  { id: "network", zh: "网络 & Mock", en: "Network", icon: <Network className="h-3.5 w-3.5" /> },
  { id: "research", zh: "多标签矩阵", en: "AI Matrix", icon: <Table2 className="h-3.5 w-3.5" /> },
  { id: "watch", zh: "网页监控", en: "Page Watch", icon: <Eye className="h-3.5 w-3.5" /> },
  { id: "archive", zh: "稍后读库", en: "Read-Later", icon: <Archive className="h-3.5 w-3.5" /> },
  { id: "spaces", zh: "工作区 & 分组", en: "Spaces", icon: <FolderKanban className="h-3.5 w-3.5" /> },
  { id: "recorder", zh: "SOP & MCP", en: "SOP & MCP", icon: <Sparkles className="h-3.5 w-3.5" /> },
];

const PERM_KEYS: Array<{ key: keyof Pick<BrowserSitePolicy, "camera" | "microphone" | "geolocation" | "notifications" | "clipboard">; zh: string; en: string }> = [
  { key: "camera", zh: "摄像头", en: "Camera" },
  { key: "microphone", zh: "麦克风", en: "Microphone" },
  { key: "geolocation", zh: "地理位置", en: "Geolocation" },
  { key: "notifications", zh: "桌面通知", en: "Notifications" },
  { key: "clipboard", zh: "剪贴板读取", en: "Clipboard" },
];

export const BrowserPowerStudioModal: React.FC<BrowserPowerStudioModalProps> = ({
  open,
  initialTab = "adblock",
  isEn,
  tabs,
  activeTab,
  groups,
  onClose,
  onSelectTab,
  onOpenUrl,
  onExecInTab,
  onSendToAi,
  onCreateGroup,
  onUngroup,
  onRestoreSpace,
  onBatchSleep,
  onBatchClose,
  onNotify: onNotifyProp,
}) => {
  const [tab, setTab] = useState<PowerStudioTabId>(initialTab);
  const [modalToast, setModalToast] = useState<string | null>(null);
  const modalToastTimerRef = React.useRef<number | null>(null);

  const onNotify = React.useCallback(
    (msg: string) => {
      setModalToast(msg);
      if (modalToastTimerRef.current !== null) {
        window.clearTimeout(modalToastTimerRef.current);
      }
      modalToastTimerRef.current = window.setTimeout(() => {
        setModalToast(null);
        modalToastTimerRef.current = null;
      }, 4200);
      onNotifyProp?.(msg);
    },
    [onNotifyProp],
  );

  React.useEffect(() => {
    return () => {
      if (modalToastTimerRef.current !== null) {
        window.clearTimeout(modalToastTimerRef.current);
      }
    };
  }, []);

  // Adblock + Permissions state
  const [adblockCfg, setAdblockCfg] = useState<AdblockConfigDto | null>(null);
  const [adblockStats, setAdblockStats] = useState<AdblockStatsDto | null>(null);
  const [customRuleText, setCustomRuleText] = useState("");
  const [sitePolicy, setSitePolicy] = useState<BrowserSitePolicy>({});

  // Userscripts state
  const [scripts, setScripts] = useState<UserscriptRecordDto[]>([]);
  const [editingScriptId, setEditingScriptId] = useState<string | undefined>(undefined);
  const [scriptCode, setScriptCode] = useState(
    `// ==UserScript==\n// @name         My Custom Script\n// @match        *://*/*\n// @grant        GM_addStyle\n// ==/UserScript==\nconsole.log('Hello from Tedcub Userscript');`,
  );

  // Network state
  const [mocks, setMocks] = useState<NetworkMockRuleDto[]>([]);
  const [capturedNet, setCapturedNet] = useState<CapturedNetworkEntryDto[]>([]);
  const [netFilter, setNetFilter] = useState("");
  const [newMockPattern, setNewMockPattern] = useState("*/api/*");
  const [newMockStatus, setNewMockStatus] = useState("200");
  const [newMockBody, setNewMockBody] = useState('{"ok": true, "mocked": true}');
  const [codegenOutput, setCodegenOutput] = useState("");

  // Multi-tab Research state
  const [selectedResearchTabIds, setSelectedResearchTabIds] = useState<string[]>([]);
  const [researchQuestion, setResearchQuestion] = useState("");
  const [matrix, setMatrix] = useState<MultiTabMatrixDto | null>(null);
  const [researchBusy, setResearchBusy] = useState(false);

  // Page Watch state
  const [watches, setWatches] = useState<PageWatchRecordDto[]>([]);
  const [watchLabel, setWatchLabel] = useState("");
  const [watchSelector, setWatchSelector] = useState("body");
  const [watchInterval, setWatchInterval] = useState("60");

  // Archive (Read-Later) state
  const [archiveQuery, setArchiveQuery] = useState("");
  const [archiveItems, setArchiveItems] = useState<BrowserArchiveHitDto[]>([]);
  const [archiveBusy, setArchiveBusy] = useState(false);

  // Spaces & Groups state
  const [spaces, setSpaces] = useState<BrowserSpaceRecord[]>([]);
  const [spaceName, setSpaceName] = useState("");
  const [groupTitle, setGroupTitle] = useState("");
  const [groupColor, setGroupColor] = useState<BrowserTabGroupColor>("blue");
  const [batchTabIds, setBatchTabIds] = useState<string[]>([]);

  // SOP Recorder & MCP state
  const [recording, setRecording] = useState(false);
  const [recordedSteps, setRecordedSteps] = useState<Array<{ type: string; selector: string; value?: string; text?: string; url?: string }>>([]);
  const [mcpTestOutput, setMcpTestOutput] = useState("");
  const [mcpClientTarget, setMcpClientTarget] = useState<"claudeCode" | "codexCli" | "geminiCli">("claudeCode");
  const [mcpConfigInfo, setMcpConfigInfo] = useState<{
    toolCount: number;
    toolRpcUrl: string;
    security: { readOnly: boolean; requireToken: boolean; token: string };
    activeClients: Array<{ clientName: string; lastAction: string; tabId?: string; profileId?: string; ts: number }>;
    snippets: { claudeCode: string; codexCli: string; geminiCli: string };
  } | null>(null);
  const [cdpToolOutput, setCdpToolOutput] = useState("");
  const [cdpNetRunning, setCdpNetRunning] = useState(false);

  const loadMcpConfig = useCallback(async () => {
    try {
      const res = await browserExpansionApi.getMcpConfig();
      if (res.ok) {
        setMcpConfigInfo({
          toolCount: res.toolCount,
          toolRpcUrl: res.toolRpcUrl,
          security: res.security,
          activeClients: res.activeClients || [],
          snippets: res.snippets,
        });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (open && tab === "recorder") void loadMcpConfig();
  }, [open, tab, loadMcpConfig]);

  const activeHost = (() => {
    try {
      return activeTab?.url ? new URL(activeTab.url).hostname.toLowerCase() : "";
    } catch {
      return "";
    }
  })();

  const wasOpenRef = useRef(false);
  const lastInitialTabRef = useRef<PowerStudioTabId>(initialTab);

  // Only sync active tab and initial selections when the modal transitions closed -> open
  // (or when caller explicitly changes initialTab). Never reset user's chosen tab on `tabs` updates.
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    const initialTabChanged = open && lastInitialTabRef.current !== initialTab;
    wasOpenRef.current = open;
    lastInitialTabRef.current = initialTab;

    if (justOpened || initialTabChanged) {
      setTab(initialTab);
    }
    if (justOpened) {
      setSpaces(loadBrowserSpaces());
      setSelectedResearchTabIds(
        tabs.filter((t) => /^https?:\/\//i.test(t.url)).slice(0, 5).map((t) => t.id),
      );
      setWatchLabel(activeTab?.title || activeHost || "");
    }
  }, [open, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open && activeHost) {
      setSitePolicy(getBrowserSitePolicy(loadBrowserSettings(), activeHost));
    }
  }, [open, activeHost]);

  const loadAdblock = useCallback(async () => {
    const res = await browserExpansionApi.getAdblock();
    if (res.ok) {
      setAdblockCfg(res.config);
      setAdblockStats(res.stats);
      setCustomRuleText(res.config.customBlockRules.join("\n"));
      if (res.nativePayload) {
        void shellBridge.browserSetAdblockRules?.({
          enabled: res.nativePayload.enabled,
          blockDomains: res.nativePayload.blockDomains,
          allowSites: res.nativePayload.allowSites,
        });
      }
    }
  }, []);

  const loadUserscripts = useCallback(async () => {
    const res = await browserExpansionApi.listUserscripts();
    if (res.ok) setScripts(res.scripts);
  }, []);

  const loadNetwork = useCallback(async () => {
    const res = await browserExpansionApi.listNetworkMocks();
    if (res.ok) setMocks(res.rules);
    if (activeTab?.id) {
      const raw = await onExecInTab(
        activeTab.id,
        "(function(){ return Array.isArray(window.__tedcubNetLog) ? window.__tedcubNetLog.slice(0, 80) : []; })()",
      );
      if (Array.isArray(raw)) setCapturedNet(raw as CapturedNetworkEntryDto[]);
    }
  }, [activeTab?.id, onExecInTab]);

  const loadWatches = useCallback(async () => {
    const res = await browserExpansionApi.listWatches();
    if (res.ok) setWatches(res.watches);
  }, []);

  const loadArchive = useCallback(async (q = archiveQuery) => {
    const res = await browserExpansionApi.searchArchive(q, 50);
    if (res.ok) setArchiveItems(res.items);
  }, [archiveQuery]);

  useEffect(() => {
    if (!open) return;
    if (tab === "adblock") void loadAdblock();
    else if (tab === "userscripts") void loadUserscripts();
    else if (tab === "network") void loadNetwork();
    else if (tab === "watch") void loadWatches();
    else if (tab === "archive") void loadArchive();
  }, [open, tab, loadAdblock, loadUserscripts, loadNetwork, loadWatches, loadArchive]);

  if (!open) return null;

  const panelStyle: React.CSSProperties = {
    backgroundColor: "var(--tc-surface-elevated)",
    borderColor: "var(--tc-border)",
    color: "var(--tc-ink)",
  };
  const cardStyle: React.CSSProperties = {
    backgroundColor: "var(--tc-surface)",
    borderColor: "var(--tc-border)",
    color: "var(--tc-ink)",
  };

  const handlePermissionChange = (key: keyof BrowserSitePolicy, val: BrowserPermissionDecision) => {
    if (!activeHost) return;
    const updated = updateBrowserSitePolicy(activeHost, { [key]: val });
    setSitePolicy(getBrowserSitePolicy(updated, activeHost));
    void shellBridge.browserSetSitePolicies?.({
      policies: updated.sitePolicies as unknown as Record<string, Record<string, unknown>>,
    });
    onNotify?.(isEn ? `Updated ${key} policy for ${activeHost}` : `已更新 ${activeHost} 的权限策略`);
  };

  const handleInstallNetHook = async () => {
    if (!activeTab?.id) return;
    const res = await browserExpansionApi.listNetworkMocks();
    if (res.ok && res.hookScript) {
      await onExecInTab(activeTab.id, res.hookScript);
      await loadNetwork();
      onNotify?.(isEn ? "Network inspector & mock hook active on current tab" : "已在当前标签页注入网络抓包与 Mock 拦截器");
    }
  };

  const handleRunResearch = async () => {
    if (selectedResearchTabIds.length === 0) return;
    setResearchBusy(true);
    try {
      const pages = await Promise.all(
        selectedResearchTabIds.map(async (tid) => {
          const t = tabs.find((x) => x.id === tid);
          if (!t) return null;
          let text = "";
          try {
            const r = (await onExecInTab(tid, PAGE_EXPORT_MARKDOWN_SCRIPT)) as { ok?: boolean; markdown?: string } | null;
            if (r?.ok && r.markdown) text = r.markdown;
          } catch {
            // fallback to title/url
          }
          return { tabId: t.id, title: t.title || t.url, url: t.url, text: text || t.title || t.url };
        }),
      );
      const valid = pages.filter((p): p is NonNullable<typeof p> => Boolean(p));
      const res = await browserExpansionApi.synthesizeMultiTab(valid, researchQuestion);
      if (res.ok) setMatrix(res.matrix);
    } finally {
      setResearchBusy(false);
    }
  };

  const handleSaveCurrentArchive = async () => {
    if (!activeTab?.id || !/^https?:\/\//i.test(activeTab.url)) return;
    setArchiveBusy(true);
    try {
      const extracted = (await onExecInTab(activeTab.id, PAGE_EXPORT_MARKDOWN_SCRIPT)) as {
        ok?: boolean;
        title?: string;
        markdown?: string;
      } | null;
      const md = extracted?.markdown || `# ${activeTab.title}\n\n${activeTab.url}`;
      const res = await browserExpansionApi.saveArchiveSnapshot({
        url: activeTab.url,
        title: extracted?.title || activeTab.title,
        markdown: md,
      });
      if (res.ok) {
        onNotify?.(isEn ? "Saved permanent offline snapshot" : "已保存永久离线快照到知识库");
        await loadArchive();
      }
    } finally {
      setArchiveBusy(false);
    }
  };

  const mcpEndpointUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/builtin-browser/mcp`
      : "http://127.0.0.1:4321/api/builtin-browser/mcp";
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        "tedcub-browser": {
          type: "http",
          url: mcpEndpointUrl,
        },
      },
    },
    null,
    2,
  );

  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-tedcub-cutout="true"
        className="relative flex h-[min(82vh,740px)] w-[min(980px,95vw)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={panelStyle}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-2.5"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-500" />
            <span className="text-[13.5px] font-semibold">
              {isEn ? "Built-in Browser Power Studio (100x)" : "内置浏览器超级工作台 (Power Studio)"}
            </span>
            {activeHost && (
              <span className="rounded-md border border-current/15 px-1.5 py-0.5 text-[11px] opacity-70">
                {activeHost}
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation strip */}
        <div
          className="flex flex-wrap gap-1 border-b px-3 py-2"
          style={{ borderColor: "var(--tc-border)" }}
        >
          {STUDIO_TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition ${
                  active ? "bg-blue-600 text-white shadow-xs" : "border border-current/15 opacity-80 hover:opacity-100"
                }`}
              >
                {t.icon}
                <span>{isEn ? t.en : t.zh}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 text-[12.5px]">
          {/* 1. Adblock & Permissions */}
          {tab === "adblock" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border p-3.5" style={cardStyle}>
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold">{isEn ? "Ad & Tracker Shield" : "原生广告与追踪器拦截盾牌"}</span>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-500">
                    {isEn ? `Blocked: ${adblockStats?.totalBlocked ?? 0}` : `已拦截 ${adblockStats?.totalBlocked ?? 0} 次`}
                  </span>
                </div>
                {adblockCfg && (
                  <div className="space-y-2">
                    <label className="flex items-center justify-between gap-2">
                      <span>{isEn ? "Enable Adblock Engine" : "启用广告与追踪拦截"}</span>
                      <input
                        type="checkbox"
                        checked={adblockCfg.enabled}
                        onChange={async (e) => {
                          await browserExpansionApi.updateAdblock({ enabled: e.target.checked });
                          await loadAdblock();
                        }}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>{isEn ? "Block Built-in Trackers (EasyPrivacy)" : "拦截内置追踪器规则库"}</span>
                      <input
                        type="checkbox"
                        checked={adblockCfg.blockTrackers}
                        onChange={async (e) => {
                          await browserExpansionApi.updateAdblock({ blockTrackers: e.target.checked });
                          await loadAdblock();
                        }}
                      />
                    </label>
                    {activeHost && (
                      <button
                        type="button"
                        onClick={async () => {
                          await browserExpansionApi.toggleAdblockAllowlist(activeHost);
                          await loadAdblock();
                        }}
                        className="mt-1 rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px] hover:opacity-90"
                      >
                        {adblockCfg.allowlistedSites.includes(activeHost)
                          ? isEn ? `Resume blocking on ${activeHost}` : `恢复对 ${activeHost} 的拦截`
                          : isEn ? `Allowlist ${activeHost}` : `对 ${activeHost} 暂停拦截（白名单）`}
                      </button>
                    )}
                    <div className="pt-2">
                      <div className="mb-1 text-[11px] opacity-70">
                        {isEn ? "Custom Rules (one domain or ||domain^ per line)" : "自定义拦截规则（每行一个域名或 ||domain^）"}
                      </div>
                      <textarea
                        rows={5}
                        value={customRuleText}
                        onChange={(e) => setCustomRuleText(e.target.value)}
                        className="w-full rounded-lg border bg-transparent p-2 font-mono text-[11.5px] outline-none"
                        style={{ borderColor: "var(--tc-border)" }}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await browserExpansionApi.updateAdblock({
                            customBlockRules: customRuleText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
                          });
                          await loadAdblock();
                          onNotify?.(isEn ? "Saved custom adblock rules" : "自定义拦截规则已保存并同步到内核");
                        }}
                        className="mt-1.5 rounded-lg bg-blue-600 px-3 py-1 text-[11.5px] text-white"
                      >
                        {isEn ? "Save & Sync Rules" : "保存并同步规则"}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border p-3.5" style={cardStyle}>
                <div className="mb-2 font-semibold">
                  {isEn ? "Per-Domain Site Permissions" : "单域名站点权限管理"}
                </div>
                {!activeHost ? (
                  <div className="opacity-65">{isEn ? "Open an HTTP(S) page to configure permissions." : "打开任意网页后即可配置该域名的专属权限。"}</div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="text-[11.5px] opacity-75">
                      {isEn ? `Target domain: ${activeHost}` : `当前配置域名：${activeHost}`}
                    </div>
                    {PERM_KEYS.map((item) => {
                      const val = (sitePolicy[item.key] as BrowserPermissionDecision | undefined) ?? "ask";
                      return (
                        <div key={item.key} className="flex items-center justify-between gap-2">
                          <span>{isEn ? item.en : item.zh}</span>
                          <select
                            value={val}
                            onChange={(e) => handlePermissionChange(item.key, e.target.value as BrowserPermissionDecision)}
                            className="rounded-lg border bg-transparent px-2 py-1 text-[11.5px]"
                            style={{ borderColor: "var(--tc-border)" }}
                          >
                            <option value="ask">{isEn ? "Ask (Default)" : "每次询问（默认）"}</option>
                            <option value="allow">{isEn ? "Allow" : "始终允许"}</option>
                            <option value="deny">{isEn ? "Deny" : "始终拒绝"}</option>
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. Userscripts */}
          {tab === "userscripts" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{isEn ? "Installed Userscripts" : "已安装油猴脚本"}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingScriptId(undefined);
                      setScriptCode(
                        `// ==UserScript==\n// @name         New Script\n// @match        *://*/*\n// @grant        GM_addStyle\n// ==/UserScript==\n`,
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-1 text-[11px]"
                  >
                    <Plus className="h-3 w-3" /> {isEn ? "New" : "新建脚本"}
                  </button>
                </div>
                {scripts.map((s) => (
                  <div key={s.id} className="rounded-xl border p-2.5" style={cardStyle}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{s.meta.name}</div>
                        <div className="truncate text-[11px] opacity-65">
                          {s.meta.description || s.meta.matches.join(", ")}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={s.enabled}
                          onChange={async (e) => {
                            await browserExpansionApi.toggleUserscript(s.id, e.target.checked);
                            await loadUserscripts();
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setEditingScriptId(s.id);
                            setScriptCode(s.code);
                          }}
                          className="rounded border border-current/20 px-1.5 py-0.5 text-[11px]"
                        >
                          {isEn ? "Edit" : "编辑"}
                        </button>
                        {!s.builtin && (
                          <button
                            type="button"
                            onClick={async () => {
                              await browserExpansionApi.deleteUserscript(s.id);
                              await loadUserscripts();
                            }}
                            className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-col rounded-xl border p-3" style={cardStyle}>
                <div className="mb-1.5 font-semibold">
                  {isEn ? "Userscript Editor (Tampermonkey ==UserScript==)" : "脚本编辑器（兼容 Tampermonkey 元数据）"}
                </div>
                <textarea
                  rows={14}
                  value={scriptCode}
                  onChange={(e) => setScriptCode(e.target.value)}
                  className="w-full flex-1 rounded-lg border bg-transparent p-2 font-mono text-[11.5px] outline-none"
                  style={{ borderColor: "var(--tc-border)" }}
                />
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await browserExpansionApi.saveUserscript({ id: editingScriptId, code: scriptCode });
                      if (res.ok) {
                        await loadUserscripts();
                        onNotify?.(isEn ? "Userscript saved" : "油猴脚本已保存");
                      }
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] text-white"
                  >
                    {isEn ? "Save Script" : "保存脚本"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!activeTab?.id) return;
                      const matchRes = await browserExpansionApi.matchUserscripts(activeTab.url);
                      if (matchRes.ok) {
                        for (const p of matchRes.payloads) {
                          await onExecInTab(activeTab.id, p.payload);
                        }
                        onNotify?.(
                          isEn
                            ? `Injected ${matchRes.payloads.length} matching scripts`
                            : `已向当前页注入 ${matchRes.payloads.length} 个匹配脚本`,
                        );
                      }
                    }}
                    className="rounded-lg border border-current/20 px-3 py-1.5 text-[11.5px]"
                  >
                    {isEn ? "Run Matching Scripts Now" : "立即在当前页执行匹配脚本"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. Network Studio */}
          {tab === "network" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstallNetHook()}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] text-white"
                >
                  <Play className="h-3.5 w-3.5" /> {isEn ? "Attach / Sync Capture & Mocks" : "注入抓包与 Mock 拦截"}
                </button>
                <button
                  type="button"
                  onClick={() => void loadNetwork()}
                  className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2.5 py-1.5 text-[11.5px]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> {isEn ? "Refresh" : "刷新请求"}
                </button>
                <input
                  value={netFilter}
                  onChange={(e) => setNetFilter(e.target.value)}
                  placeholder={isEn ? "Filter URL / method..." : "筛选 URL / Method..."}
                  className="min-w-[180px] flex-1 rounded-lg border bg-transparent px-2.5 py-1 text-[12px] outline-none"
                  style={{ borderColor: "var(--tc-border)" }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await browserExpansionApi.generateNetworkCode({ entries: capturedNet });
                    if (res.ok && res.har) {
                      const blob = new Blob([JSON.stringify(res.har, null, 2)], { type: "application/json" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `tedcub-network-${Date.now()}.har`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }
                  }}
                  className="rounded-lg border border-current/20 px-2.5 py-1.5 text-[11.5px]"
                >
                  {isEn ? "Export HAR" : "导出 HAR 1.2"}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="max-h-[300px] space-y-1.5 overflow-y-auto rounded-xl border p-2.5" style={cardStyle}>
                  <div className="font-semibold">
                    {isEn ? `Captured Requests (${capturedNet.length})` : `已捕获请求 (${capturedNet.length})`}
                  </div>
                  {capturedNet
                    .filter((e) => !netFilter.trim() || e.url.toLowerCase().includes(netFilter.toLowerCase()) || e.method.toLowerCase().includes(netFilter.toLowerCase()))
                    .map((entry) => (
                      <div key={entry.id} className="rounded-lg border border-current/15 p-2 text-[11.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold">
                            {entry.method} · {entry.status} {entry.mocked ? "[MOCK]" : ""}
                          </span>
                          <span className="opacity-60">{entry.durationMs}ms</span>
                        </div>
                        <div className="truncate opacity-80">{entry.url}</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await browserExpansionApi.generateNetworkCode({ entry });
                              if (r.ok) {
                                setCodegenOutput(r.curl);
                                void navigator.clipboard?.writeText(r.curl);
                                onNotify?.("cURL 已生成并复制");
                              }
                            }}
                            className="rounded border border-current/20 px-1.5 py-0.5 text-[10.5px]"
                          >
                            cURL
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await browserExpansionApi.generateNetworkCode({ entry, rootName: "ApiData" });
                              if (r.ok) {
                                setCodegenOutput(r.typescript);
                                void navigator.clipboard?.writeText(r.typescript);
                                onNotify?.("TypeScript 类型已生成并复制");
                              }
                            }}
                            className="rounded border border-current/20 px-1.5 py-0.5 text-[10.5px]"
                          >
                            TS Type
                          </button>
                          {onSendToAi && (
                            <button
                              type="button"
                              onClick={() => {
                                onSendToAi(`请帮我分析这条网页 API 请求与响应结构：\n- ${entry.method} ${entry.url} (HTTP ${entry.status})\n\`\`\`json\n${(entry.responseBody || "").slice(0, 3000)}\n\`\`\``);
                                onClose();
                              }}
                              className="rounded border border-blue-500/40 px-1.5 py-0.5 text-[10.5px] text-blue-500"
                            >
                              {isEn ? "Send to AI" : "发给 AI 分析"}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>

                <div className="space-y-2 rounded-xl border p-2.5" style={cardStyle}>
                  <div className="font-semibold">{isEn ? "API Mock Rules" : "API Mock 拦截规则"}</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <input
                      value={newMockPattern}
                      onChange={(e) => setNewMockPattern(e.target.value)}
                      placeholder="URL pattern"
                      className="col-span-2 rounded border bg-transparent px-2 py-1 text-[11.5px]"
                      style={{ borderColor: "var(--tc-border)" }}
                    />
                    <input
                      value={newMockStatus}
                      onChange={(e) => setNewMockStatus(e.target.value)}
                      placeholder="200"
                      className="rounded border bg-transparent px-2 py-1 text-[11.5px]"
                      style={{ borderColor: "var(--tc-border)" }}
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={newMockBody}
                    onChange={(e) => setNewMockBody(e.target.value)}
                    className="w-full rounded border bg-transparent p-1.5 font-mono text-[11px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await browserExpansionApi.saveNetworkMock({
                        urlPattern: newMockPattern,
                        status: Number(newMockStatus) || 200,
                        responseBody: newMockBody,
                      });
                      await loadNetwork();
                    }}
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11.5px] text-white"
                  >
                    {isEn ? "Add Mock Rule" : "添加 Mock 规则"}
                  </button>
                  <div className="max-h-[120px] space-y-1 overflow-y-auto pt-1">
                    {mocks.map((m) => (
                      <div key={m.id} className="flex items-center justify-between rounded border border-current/15 px-2 py-1 text-[11px]">
                        <span className="truncate font-mono">
                          [{m.status}] {m.urlPattern}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await browserExpansionApi.deleteNetworkMock(m.id);
                            await loadNetwork();
                          }}
                          className="text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {codegenOutput && (
                <pre
                  className="max-h-[160px] overflow-auto rounded-xl border p-2.5 font-mono text-[11px]"
                  style={cardStyle}
                >
                  {codegenOutput}
                </pre>
              )}
            </div>
          )}

          {/* 4. Multi-Tab AI Research Matrix */}
          {tab === "research" && (
            <div className="space-y-3">
              <div className="rounded-xl border p-3" style={cardStyle}>
                <div className="mb-2 font-semibold">
                  {isEn ? "Select Open Tabs to Synthesize" : "选择要并行提取对比的标签页"}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tabs
                    .filter((t) => /^https?:\/\//i.test(t.url))
                    .map((t) => {
                      const checked = selectedResearchTabIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSelectedResearchTabIds((prev) =>
                              prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                            )
                          }
                          className={`rounded-lg border px-2 py-1 text-[11.5px] ${
                            checked ? "border-blue-500 bg-blue-600/15 text-blue-500" : "border-current/20 opacity-75"
                          }`}
                        >
                          {t.title || t.url}
                        </button>
                      );
                    })}
                </div>
                <div className="mt-2.5 flex gap-2">
                  <input
                    value={researchQuestion}
                    onChange={(e) => setResearchQuestion(e.target.value)}
                    placeholder={isEn ? "Optional focus question (e.g. Compare pricing & limits)..." : "可选研究焦点（如：对比定价、性能与限制）..."}
                    className="flex-1 rounded-lg border bg-transparent px-2.5 py-1.5 text-[12px] outline-none"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <button
                    type="button"
                    disabled={researchBusy || selectedResearchTabIds.length === 0}
                    onClick={() => void handleRunResearch()}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                  >
                    {researchBusy ? (isEn ? "Extracting..." : "提取中...") : isEn ? "Build Matrix" : "生成对比矩阵"}
                  </button>
                </div>
              </div>

              {matrix && (
                <div className="space-y-2 rounded-xl border p-3" style={cardStyle}>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">
                      {isEn ? `Comparison Matrix (${matrix.rows.length} sources)` : `结构化对比矩阵（${matrix.rows.length} 个来源）`}
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(matrix.markdownTable);
                          onNotify?.("Markdown 矩阵已复制");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2 py-1 text-[11px]"
                      >
                        <Copy className="h-3 w-3" /> Markdown
                      </button>
                      {onSendToAi && (
                        <button
                          type="button"
                          onClick={() => {
                            onSendToAi(`请基于以下多标签对比矩阵做深度综合研判与决策建议：\n\n${matrix.markdownTable}`);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] text-white"
                        >
                          <Send className="h-3 w-3" /> {isEn ? "Send to AI" : "发送给 AI 深度综合"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[11.5px]">
                      <thead>
                        <tr className="border-b border-current/15 opacity-75">
                          <th className="p-1.5">{isEn ? "Source" : "来源（点击跳回标签）"}</th>
                          <th className="p-1.5">{isEn ? "Key Headings" : "核心结构"}</th>
                          <th className="p-1.5">{isEn ? "Metrics" : "关键数值"}</th>
                          <th className="p-1.5">{isEn ? "Excerpt" : "摘要"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {matrix.rows.map((r) => (
                          <tr key={r.tabId} className="border-b border-current/10 align-top">
                            <td className="p-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectTab(r.tabId);
                                  onClose();
                                }}
                                className="text-left font-medium text-blue-500 hover:underline"
                              >
                                {r.title.slice(0, 36)}
                              </button>
                              <div className="text-[10.5px] opacity-60">{r.domain}</div>
                            </td>
                            <td className="p-1.5 opacity-85">{r.headings.slice(0, 3).join(" / ") || "-"}</td>
                            <td className="p-1.5 font-mono text-[11px]">{r.keyMetrics.slice(0, 4).join(", ") || "-"}</td>
                            <td className="p-1.5 opacity-80">{r.excerpt.slice(0, 140)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. Page Watch Radar */}
          {tab === "watch" && (
            <div className="space-y-3">
              <div className="rounded-xl border p-3" style={cardStyle}>
                <div className="mb-2 font-semibold">{isEn ? "Watch Current Page for Changes" : "添加当前网页区域变化监控"}</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <input
                    value={watchLabel}
                    onChange={(e) => setWatchLabel(e.target.value)}
                    placeholder={isEn ? "Watch label" : "监控名称"}
                    className="rounded-lg border bg-transparent px-2.5 py-1 text-[12px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <input
                    value={watchSelector}
                    onChange={(e) => setWatchSelector(e.target.value)}
                    placeholder="CSS selector (e.g. .price)"
                    className="rounded-lg border bg-transparent px-2.5 py-1 font-mono text-[11.5px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <input
                    value={watchInterval}
                    onChange={(e) => setWatchInterval(e.target.value)}
                    placeholder="Minutes (60)"
                    className="rounded-lg border bg-transparent px-2.5 py-1 text-[12px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <button
                    type="button"
                    disabled={!activeTab?.url || !/^https?:\/\//i.test(activeTab.url)}
                    onClick={async () => {
                      if (!activeTab?.url) return;
                      let initialText = "";
                      try {
                        const txt = await onExecInTab(
                          activeTab.id,
                          `(function(){ var el = document.querySelector(${JSON.stringify(watchSelector || "body")}); return el ? (el.innerText || '') : (document.body.innerText || ''); })()`,
                        );
                        if (typeof txt === "string") initialText = txt;
                      } catch {
                        // ignore
                      }
                      const res = await browserExpansionApi.createWatch({
                        url: activeTab.url,
                        label: watchLabel || activeTab.title,
                        selector: watchSelector || "body",
                        intervalMinutes: Number(watchInterval) || 60,
                        initialText,
                      });
                      if (res.ok) {
                        await loadWatches();
                        onNotify?.(isEn ? "Page watch added" : "已添加网页变化监控");
                      }
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1 text-[12px] text-white disabled:opacity-50"
                  >
                    {isEn ? "Add Watch" : "加入监控雷达"}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {watches.map((w) => (
                  <div key={w.id} className="rounded-xl border p-3" style={cardStyle}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-medium">
                          <span className="truncate">{w.label}</span>
                          {w.unreadChanges > 0 && (
                            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10.5px] text-amber-500">
                              +{w.unreadChanges} {isEn ? "changes" : "次变动"}
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[11px] opacity-65">
                          {w.selector} · {w.url}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            let liveText: string | undefined;
                            if (activeTab?.url === w.url) {
                              const t = await onExecInTab(
                                activeTab.id,
                                `(function(){ var el = document.querySelector(${JSON.stringify(w.selector || "body")}); return el ? (el.innerText || '') : (document.body.innerText || ''); })()`,
                              );
                              if (typeof t === "string") liveText = t;
                            }
                            const res = await browserExpansionApi.checkWatchNow(w.id, liveText);
                            await loadWatches();
                            onNotify?.(
                              res.changed
                                ? isEn ? `Change detected: ${res.event?.summary}` : `检测到变动：${res.event?.summary}`
                                : isEn ? "No changes detected" : "当前内容无变化",
                            );
                          }}
                          className="rounded-lg border border-current/20 px-2 py-1 text-[11px]"
                        >
                          {isEn ? "Check Diff" : "立即检测 Diff"}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await browserExpansionApi.deleteWatch(w.id);
                            await loadWatches();
                          }}
                          className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {w.history[0] && (
                      <div className="mt-2 rounded-lg border border-current/10 p-2 text-[11px] opacity-80">
                        <div>{w.history[0].summary}</div>
                        <div className="truncate text-emerald-500">+ {w.history[0].afterSnippet}</div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. Offline Read-Later Knowledge Base (SQLite FTS5) */}
          {tab === "archive" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={archiveQuery}
                  onChange={(e) => setArchiveQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadArchive(archiveQuery);
                  }}
                  placeholder={isEn ? "Full-text search saved offline pages (SQLite FTS5)..." : "全文检索已保存的永久离线网页快照 (SQLite FTS5)..."}
                  className="min-w-[220px] flex-1 rounded-lg border bg-transparent px-3 py-1.5 text-[12px] outline-none"
                  style={{ borderColor: "var(--tc-border)" }}
                />
                <button
                  type="button"
                  onClick={() => void loadArchive(archiveQuery)}
                  className="rounded-lg border border-current/20 px-3 py-1.5 text-[12px]"
                >
                  {isEn ? "Search" : "检索"}
                </button>
                <button
                  type="button"
                  disabled={archiveBusy || !activeTab?.url || !/^https?:\/\//i.test(activeTab.url)}
                  onClick={() => void handleSaveCurrentArchive()}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-[12px] text-white disabled:opacity-50"
                >
                  {archiveBusy ? (isEn ? "Saving..." : "保存中...") : isEn ? "Archive Current Page" : "离线永久保存当前页"}
                </button>
              </div>

              <div className="space-y-2">
                {archiveItems.length === 0 ? (
                  <div className="py-8 text-center opacity-60">
                    {isEn ? "No archived snapshots yet." : "暂无离线快照，点击右上角保存当前网页。"}
                  </div>
                ) : (
                  archiveItems.map((item) => (
                    <div key={item.id} className="rounded-xl border p-3" style={cardStyle}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => {
                              onOpenUrl(item.url, false);
                              onClose();
                            }}
                            className="text-left font-medium text-blue-500 hover:underline"
                          >
                            {item.title}
                          </button>
                          <div className="text-[11px] opacity-60">{item.domain}</div>
                          <div className="mt-1 line-clamp-2 text-[11.5px] opacity-80">{item.excerpt}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {onSendToAi && (
                            <button
                              type="button"
                              onClick={async () => {
                                const detail = await browserExpansionApi.getArchiveItem(item.id);
                                if (detail.ok && detail.item) {
                                  onSendToAi(`请基于我的离线知识库快照《${detail.item.title}》(${detail.item.url}) 回答问题：\n\n${detail.item.markdown.slice(0, 6000)}`);
                                  onClose();
                                }
                              }}
                              className="rounded-lg border border-blue-500/40 px-2 py-1 text-[11px] text-blue-500"
                            >
                              {isEn ? "Cite to AI" : "引用到对话"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await browserExpansionApi.deleteArchiveItem(item.id);
                              await loadArchive();
                            }}
                            className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 7. Spaces, Tab Groups & Multi-Select Batch */}
          {tab === "spaces" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-3 rounded-xl border p-3" style={cardStyle}>
                <div className="font-semibold">{isEn ? "Browser Workspaces (Spaces)" : "浏览器工作区快照 (Spaces)"}</div>
                <div className="flex gap-2">
                  <input
                    value={spaceName}
                    onChange={(e) => setSpaceName(e.target.value)}
                    placeholder={isEn ? "Workspace name (e.g. Research)" : "工作区名称（如：竞品调研）"}
                    className="flex-1 rounded-lg border bg-transparent px-2.5 py-1 text-[12px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const snap = createBrowserSpaceSnapshot(spaceName || `Space ${spaces.length + 1}`, {
                        tabs,
                        activeTabId: activeTab?.id || "",
                        recentlyClosed: [],
                        groups,
                      });
                      const next = [snap, ...spaces];
                      setSpaces(next);
                      saveBrowserSpaces(next);
                      setSpaceName("");
                      onNotify?.(isEn ? "Workspace saved" : "已保存当前标签集合为工作区");
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1 text-[12px] text-white"
                  >
                    {isEn ? "Save Snapshot" : "保存当前工作区"}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {spaces.map((sp) => (
                    <div key={sp.id} className="flex items-center justify-between rounded-lg border border-current/15 px-2.5 py-1.5">
                      <div>
                        <div className="font-medium">{sp.name}</div>
                        <div className="text-[11px] opacity-65">{sp.tabs.length} tabs</div>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onRestoreSpace(sp);
                            onClose();
                          }}
                          className="rounded border border-blue-500/40 px-2 py-0.5 text-[11px] text-blue-500"
                        >
                          {isEn ? "Switch" : "切换恢复"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = spaces.filter((x) => x.id !== sp.id);
                            setSpaces(next);
                            saveBrowserSpaces(next);
                          }}
                          className="text-rose-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-3 rounded-xl border p-3" style={cardStyle}>
                <div className="font-semibold">{isEn ? "Colored Tab Groups & Batch Ops" : "彩色标签分组与批量操作"}</div>
                <div className="max-h-[150px] space-y-1 overflow-y-auto">
                  {tabs.map((t) => {
                    const sel = batchTabIds.includes(t.id);
                    return (
                      <label key={t.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-current/5">
                        <input
                          type="checkbox"
                          checked={sel}
                          onChange={() =>
                            setBatchTabIds((prev) =>
                              prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                            )
                          }
                        />
                        <span className="truncate text-[11.5px]">{t.title || t.url}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={groupTitle}
                    onChange={(e) => setGroupTitle(e.target.value)}
                    placeholder={isEn ? "Group name" : "分组名"}
                    className="w-28 rounded border bg-transparent px-2 py-1 text-[11.5px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  />
                  <select
                    value={groupColor}
                    onChange={(e) => setGroupColor(e.target.value as BrowserTabGroupColor)}
                    className="rounded border bg-transparent px-1.5 py-1 text-[11.5px]"
                    style={{ borderColor: "var(--tc-border)" }}
                  >
                    <option value="blue">Blue</option>
                    <option value="emerald">Emerald</option>
                    <option value="amber">Amber</option>
                    <option value="rose">Rose</option>
                    <option value="violet">Violet</option>
                    <option value="cyan">Cyan</option>
                  </select>
                  <button
                    type="button"
                    disabled={batchTabIds.length === 0}
                    onClick={() => {
                      onCreateGroup(batchTabIds, groupTitle || "Group", groupColor);
                      setBatchTabIds([]);
                      setGroupTitle("");
                    }}
                    className="rounded bg-blue-600 px-2 py-1 text-[11px] text-white disabled:opacity-50"
                  >
                    {isEn ? "Group Selected" : "创建分组"}
                  </button>
                  <button
                    type="button"
                    disabled={batchTabIds.length === 0}
                    onClick={() => {
                      onBatchSleep(batchTabIds);
                      setBatchTabIds([]);
                    }}
                    className="rounded border border-current/20 px-2 py-1 text-[11px] disabled:opacity-50"
                  >
                    {isEn ? "Batch Sleep" : "批量休眠"}
                  </button>
                  <button
                    type="button"
                    disabled={batchTabIds.length === 0}
                    onClick={() => {
                      onBatchClose(batchTabIds);
                      setBatchTabIds([]);
                    }}
                    className="rounded border border-rose-500/40 px-2 py-1 text-[11px] text-rose-500 disabled:opacity-50"
                  >
                    {isEn ? "Batch Close" : "批量关闭"}
                  </button>
                </div>
                {groups.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {groups.map((g) => (
                      <div key={g.id} className="flex items-center justify-between rounded border border-current/15 px-2 py-1 text-[11.5px]">
                        <span>{g.title} ({g.color})</span>
                        <button type="button" onClick={() => onUngroup(g.id)} className="text-rose-500">
                          {isEn ? "Ungroup" : "解散"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 8. Live SOP Recorder & External Browser MCP */}
          {tab === "recorder" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border p-3" style={cardStyle}>
                <div className="font-semibold">{isEn ? "Live Visual SOP Recorder & Replay" : "可视化 SOP 录制与一键回放"}</div>
                <div className="flex flex-wrap gap-2">
                  {!recording ? (
                    <button
                      type="button"
                      disabled={!activeTab?.id}
                      onClick={async () => {
                        if (!activeTab?.id) return;
                        await onExecInTab(activeTab.id, START_SOP_RECORDER_SCRIPT);
                        setRecording(true);
                        onNotify?.(isEn ? "SOP recording started on active tab" : "已开始录制当前标签页交互步骤");
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-[12px] text-white"
                    >
                      <Play className="h-3.5 w-3.5" /> {isEn ? "Start Recording" : "开始录制"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!activeTab?.id) return;
                        const res = (await onExecInTab(activeTab.id, STOP_SOP_RECORDER_SCRIPT)) as {
                          steps?: Array<{ type: string; selector: string; value?: string; text?: string; url?: string }>;
                        } | null;
                        setRecording(false);
                        if (Array.isArray(res?.steps)) setRecordedSteps(res.steps);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-[12px] text-white"
                    >
                      <Square className="h-3.5 w-3.5" /> {isEn ? "Stop & Capture Steps" : "停止并提取步骤"}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={recordedSteps.length === 0 || !activeTab?.id}
                    onClick={async () => {
                      if (!activeTab?.id) return;
                      for (const st of recordedSteps) {
                        await onExecInTab(activeTab.id, buildReplaySopStepScript(st));
                        await new Promise((r) => setTimeout(r, 350));
                      }
                      onNotify?.(isEn ? `Replayed ${recordedSteps.length} steps` : `已依次回放 ${recordedSteps.length} 个步骤`);
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-[12px] text-white disabled:opacity-50"
                  >
                    {isEn ? "Replay Steps" : "一键回放"}
                  </button>
                </div>
                <div className="max-h-[240px] space-y-1 overflow-y-auto">
                  {recordedSteps.length === 0 ? (
                    <div className="py-4 text-[11.5px] opacity-65">
                      {isEn
                        ? "Click Start Recording, interact with the page, then click Stop to inspect & replay."
                        : "点击「开始录制」后去网页正常点击/输入，再点「停止并提取步骤」即可回放或沉淀为剧本。"}
                    </div>
                  ) : (
                    recordedSteps.map((st, idx) => (
                      <div key={idx} className="rounded border border-current/15 px-2 py-1 font-mono text-[11px]">
                        #{idx + 1} [{st.type}] {st.selector} {st.value ? `= "${st.value}"` : st.text ? `(${st.text})` : ""}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl border p-3" style={cardStyle}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold">
                    {isEn
                      ? `External Browser MCP & HTTP Tool RPC (${mcpConfigInfo?.toolCount ?? 19} tools)`
                      : `外部 CLI Browser MCP & HTTP RPC 生态桥（${mcpConfigInfo?.toolCount ?? 19} 个工具）`}
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="inline-flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(mcpConfigInfo?.security.readOnly)}
                        onChange={async (e) => {
                          const res = await browserExpansionApi.updateMcpSecurity({ readOnly: e.target.checked });
                          if (res.ok) {
                            setMcpConfigInfo((prev) => (prev ? { ...prev, security: res.security } : prev));
                            onNotify?.(e.target.checked ? "已开启 MCP 只读安全模式" : "已关闭 MCP 只读安全模式");
                          }
                        }}
                      />
                      <span>{isEn ? "Read-Only" : "只读模式"}</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1">
                      <input
                        type="checkbox"
                        checked={Boolean(mcpConfigInfo?.security.requireToken)}
                        onChange={async (e) => {
                          const res = await browserExpansionApi.updateMcpSecurity({ requireToken: e.target.checked });
                          if (res.ok) {
                            void loadMcpConfig();
                            onNotify?.(e.target.checked ? "已启用 Bearer Token 鉴权" : "已关闭 Token 鉴权");
                          }
                        }}
                      />
                      <span>{isEn ? "Require Token" : "Token 鉴权"}</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(["claudeCode", "codexCli", "geminiCli"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setMcpClientTarget(k)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        mcpClientTarget === k
                          ? "bg-blue-600 text-white"
                          : "border border-current/20 opacity-80 hover:opacity-100"
                      }`}
                    >
                      {k === "claudeCode" ? "Claude Code (stdio)" : k === "codexCli" ? "Codex CLI (stdio)" : "Gemini CLI (HTTP)"}
                    </button>
                  ))}
                </div>

                <pre className="max-h-[160px] overflow-auto rounded-lg border border-current/15 p-2 font-mono text-[10.5px]">
                  {mcpConfigInfo?.snippets[mcpClientTarget] || mcpConfigSnippet}
                </pre>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const text = mcpConfigInfo?.snippets[mcpClientTarget] || mcpConfigSnippet;
                      void navigator.clipboard?.writeText(text);
                      onNotify?.(isEn ? "MCP config copied" : "MCP 配置已复制到剪贴板");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px]"
                  >
                    <Copy className="h-3.5 w-3.5" /> {isEn ? "Copy Config" : "复制配置"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await browserExpansionApi.callMcpRpc("tools/list");
                      setMcpTestOutput(JSON.stringify(res, null, 2));
                    }}
                    className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11.5px] text-white"
                  >
                    {isEn ? "Test tools/list" : "探测 19 个工具"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await shellBridge.browserGetA11yTree?.({ tabId: activeTab?.id, maxNodes: 120 });
                      setCdpToolOutput(JSON.stringify(res, null, 2));
                    }}
                    className="rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px]"
                  >
                    {isEn ? "CDP A11y Tree" : "CDP 语义树预览"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await browserExpansionApi.verifyProfileIsolation();
                      setCdpToolOutput(JSON.stringify(res, null, 2));
                    }}
                    className="rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px]"
                  >
                    {isEn ? "Verify Profile Isolation" : "多账号隔离自检"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!activeTab?.id) return;
                      const res = await onExecInTab(activeTab.id, PRIVACY_LEAK_AUDIT_SCRIPT);
                      setCdpToolOutput(JSON.stringify(res, null, 2));
                    }}
                    className="rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px]"
                  >
                    {isEn ? "Privacy Leak Audit" : "指纹防泄漏体检"}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = !cdpNetRunning;
                      const res = await shellBridge.browserNetworkCapture?.({
                        tabId: activeTab?.id,
                        action: next ? "start" : "export_har",
                      });
                      setCdpNetRunning(next);
                      setCdpToolOutput(JSON.stringify(res, null, 2));
                      onNotify?.(next ? "CDP 原生网络抓包已启动" : "已导出 CDP 网络 HAR 快照");
                    }}
                    className="rounded-lg border border-current/20 px-2.5 py-1 text-[11.5px]"
                  >
                    {cdpNetRunning
                      ? isEn
                        ? "Stop & Export HAR"
                        : "停止并导出 HAR"
                      : isEn
                        ? "Start CDP HAR Capture"
                        : "启动 CDP HAR 抓包"}
                  </button>
                </div>

                {(mcpTestOutput || cdpToolOutput) && (
                  <pre className="max-h-[160px] overflow-auto rounded-lg border border-current/15 p-2 font-mono text-[10.5px]">
                    {cdpToolOutput || mcpTestOutput}
                  </pre>
                )}
              </div>
            </div>
          )}

          {tab === "sessions" && (
            <BrowserSessionStudioPanel
              isEn={isEn}
              activeTab={activeTab}
              onExecInTab={onExecInTab}
              onNotify={onNotify}
            />
          )}
        </div>

        {modalToast && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2">
            <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-[var(--tc-border)] bg-[var(--tc-surface)]/95 px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--tc-ink)] shadow-lg backdrop-blur-md">
              <span>{modalToast}</span>
              <button
                type="button"
                onClick={() => setModalToast(null)}
                className="opacity-60 hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
