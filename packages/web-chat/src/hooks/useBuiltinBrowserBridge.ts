import { useEffect, useRef, useState } from "react";
import { shellBridge } from "../shell-bridge";
import {
  BROWSER_TABS_STORAGE_KEY,
  closeBrowserTab,
  createInitialBrowserTabsState,
  deserializeBrowserTabsState,
  navigateBrowserTab,
  openOrFocusBrowserTab,
  serializeBrowserTabsState,
  sleepBrowserTab,
  wakeBrowserTab,
  type BrowserTabRecord,
  type BrowserTabsState,
} from "../utils/browser-tabs";
import {
  loadBrowserSettings,
  subscribeBrowserSettings,
  type BuiltinBrowserSettings,
} from "../utils/browser-settings";

export const BROWSER_TABS_UPDATED_EVENT = "tedcub:browser-tabs-updated";
export const BROWSER_CONTROL_UPDATED_EVENT = "tedcub:browser-control-updated";

export interface BrowserTabLock {
  tabId: string;
  roomId: string;
  roomName?: string;
  action: string;
  tier: "read" | "interact" | "script";
  summary: string;
  acquiredAt: number;
  expiresAt: number;
}

export interface BrowserHandoff {
  tabId: string;
  roomId?: string;
  roomName?: string;
  reason: "login" | "captcha" | "2fa" | "payment" | "draft" | "manual" | "custom";
  message: string;
  createdAt: number;
  waiting: boolean;
}

export interface BrowserApprovalRequest {
  id: string;
  tabId?: string;
  roomId?: string;
  roomName?: string;
  action: string;
  tier: "read" | "interact" | "script";
  url?: string;
  summary: string;
  createdAt: number;
  expiresAt: number;
}

export interface ExternalMcpClientActivity {
  clientName: string;
  lastAction: string;
  tabId?: string;
  profileId?: string;
  ts: number;
}

export interface BrowserControlSnapshot {
  activeLocks: BrowserTabLock[];
  pausedTabIds: string[];
  handoffs: BrowserHandoff[];
  approvals: BrowserApprovalRequest[];
  tabOwners: Record<string, { roomId: string; roomName?: string }>;
  coDrivingMode?: "semi-auto" | "full-auto";
  externalClients?: ExternalMcpClientActivity[];
}

const EMPTY_CONTROL_SNAPSHOT: BrowserControlSnapshot = {
  activeLocks: [],
  pausedTabIds: [],
  handoffs: [],
  approvals: [],
  tabOwners: {},
  coDrivingMode: "semi-auto",
  externalClients: [],
};

let latestControlSnapshot: BrowserControlSnapshot = EMPTY_CONTROL_SNAPSHOT;

function setLatestControlSnapshot(next: BrowserControlSnapshot | undefined): void {
  if (!next || typeof next !== "object") return;
  latestControlSnapshot = {
    activeLocks: Array.isArray(next.activeLocks) ? next.activeLocks : [],
    pausedTabIds: Array.isArray(next.pausedTabIds) ? next.pausedTabIds : [],
    handoffs: Array.isArray(next.handoffs) ? next.handoffs : [],
    approvals: Array.isArray(next.approvals) ? next.approvals : [],
    tabOwners: next.tabOwners && typeof next.tabOwners === "object" ? next.tabOwners : {},
    coDrivingMode: next.coDrivingMode === "full-auto" ? "full-auto" : "semi-auto",
    externalClients: Array.isArray(next.externalClients) ? next.externalClients : [],
  };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BROWSER_CONTROL_UPDATED_EVENT));
  }
}

export function getBrowserControlSnapshot(): BrowserControlSnapshot {
  return latestControlSnapshot;
}

export function useBrowserControlSnapshot(): BrowserControlSnapshot {
  const [snapshot, setSnapshot] = useState<BrowserControlSnapshot>(latestControlSnapshot);
  useEffect(() => {
    const sync = () => setSnapshot(latestControlSnapshot);
    sync();
    window.addEventListener(BROWSER_CONTROL_UPDATED_EVENT, sync);
    return () => window.removeEventListener(BROWSER_CONTROL_UPDATED_EVENT, sync);
  }, []);
  return snapshot;
}

export async function sendBrowserTabControl(
  tabId: string,
  action: "pause" | "resume" | "cancel_handoff" | "release_owner",
): Promise<boolean> {
  try {
    const res = await fetch("/api/builtin-browser/tab-control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tabId, action }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      control?: BrowserControlSnapshot;
    };
    if (data.control) setLatestControlSnapshot(data.control);
    return Boolean(res.ok && data.ok);
  } catch {
    return false;
  }
}

export async function respondBrowserApproval(
  id: string,
  decision: "allow" | "deny",
): Promise<boolean> {
  try {
    const res = await fetch(`/api/builtin-browser/approval/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      control?: BrowserControlSnapshot;
    };
    if (data.control) setLatestControlSnapshot(data.control);
    return Boolean(res.ok && data.ok);
  } catch {
    return false;
  }
}

interface BridgeCommand {
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

interface LiveBrowserBridgeHandlers {
  isNativeEngine: () => boolean;
  getTabs: () => BrowserTabRecord[];
  getActiveTabId: () => string;
  ensuredNativeTabsRef: React.MutableRefObject<Set<string>>;
  onOpenOrNavigateTab: (opts: {
    tabId?: string;
    url: string;
    incognito?: boolean;
    createNew?: boolean;
    background?: boolean;
    agentWorkspace?: boolean;
    profileId?: string;
  }) => string;
  onCloseTab?: (tabId: string) => void;
  onSleepTab?: (tabId: string, level?: "light" | "deep") => Promise<boolean>;
  onWakeTab?: (tabId: string) => Promise<boolean>;
  onFindInPage?: (query: string, forward?: boolean) => Promise<boolean>;
  onTouchAiLease?: (tabId: string, ttlMs?: number) => void;
  getSettings?: () => BuiltinBrowserSettings;
}

// Single active registration when BrowserPaneTab is mounted.
// When unmounted (e.g., right pane collapsed or showing Files/Git), the global
// poller in App.tsx keeps the bridge alive via localStorage + shellBridge fallback.
let activeLiveHandlers: LiveBrowserBridgeHandlers | null = null;
const fallbackEnsuredNativeTabs = new Set<string>();

function readFallbackTabsState(): BrowserTabsState {
  if (typeof window === "undefined") return createInitialBrowserTabsState(undefined, false);
  try {
    const raw = window.localStorage.getItem(BROWSER_TABS_STORAGE_KEY);
    if (raw) return deserializeBrowserTabsState(raw, undefined, false);
  } catch {
    // ignore storage errors
  }
  return createInitialBrowserTabsState(undefined, false);
}

function writeFallbackTabsState(state: BrowserTabsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BROWSER_TABS_STORAGE_KEY, serializeBrowserTabsState(state));
    window.dispatchEvent(new CustomEvent(BROWSER_TABS_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

async function syncBrowserPolicyToServer(settings: BuiltinBrowserSettings): Promise<void> {
  try {
    await fetch("/api/builtin-browser/policy", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blockedDomains: settings.aiBlockedDomains,
        coDrivingMode: settings.aiCoDrivingMode,
      }),
    });
  } catch {
    // ignore transient offline state
  }
}

interface UseBuiltinBrowserBridgeOptions {
  enabled: boolean;
  isNativeEngine: boolean;
  tabs: BrowserTabRecord[];
  activeTabId: string;
  ensuredNativeTabsRef: React.MutableRefObject<Set<string>>;
  onOpenOrNavigateTab: (opts: {
    tabId?: string;
    url: string;
    incognito?: boolean;
    createNew?: boolean;
    background?: boolean;
    agentWorkspace?: boolean;
    profileId?: string;
  }) => string;
  onCloseTab?: (tabId: string) => void;
  onSleepTab?: (tabId: string, level?: "light" | "deep") => Promise<boolean>;
  onWakeTab?: (tabId: string) => Promise<boolean>;
  onFindInPage?: (query: string, forward?: boolean) => Promise<boolean>;
  onTouchAiLease?: (tabId: string, ttlMs?: number) => void;
  getSettings?: () => BuiltinBrowserSettings;
}

/**
 * Registers BrowserPaneTab's live React state handlers into the global bridge singleton.
 * The actual long-poll connection lives at App root (`useGlobalBuiltinBrowserBridge`) so
 * AI agents never lose connection when the right pane is collapsed.
 */
export function useBuiltinBrowserBridge({
  enabled,
  isNativeEngine,
  tabs,
  activeTabId,
  ensuredNativeTabsRef,
  onOpenOrNavigateTab,
  onCloseTab,
  onSleepTab,
  onWakeTab,
  onFindInPage,
  onTouchAiLease,
  getSettings,
}: UseBuiltinBrowserBridgeOptions): void {
  const isNativeRef = useRef(isNativeEngine);
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const openTabRef = useRef(onOpenOrNavigateTab);
  const closeTabRef = useRef(onCloseTab);
  const sleepTabRef = useRef(onSleepTab);
  const wakeTabRef = useRef(onWakeTab);
  const findInPageRef = useRef(onFindInPage);
  const touchLeaseRef = useRef(onTouchAiLease);
  const getSettingsRef = useRef(getSettings);

  isNativeRef.current = isNativeEngine;
  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  openTabRef.current = onOpenOrNavigateTab;
  closeTabRef.current = onCloseTab;
  sleepTabRef.current = onSleepTab;
  wakeTabRef.current = onWakeTab;
  findInPageRef.current = onFindInPage;
  touchLeaseRef.current = onTouchAiLease;
  getSettingsRef.current = getSettings;

  useEffect(() => {
    if (!enabled) return;
    const registration: LiveBrowserBridgeHandlers = {
      isNativeEngine: () => isNativeRef.current,
      getTabs: () => tabsRef.current,
      getActiveTabId: () => activeTabIdRef.current,
      ensuredNativeTabsRef,
      onOpenOrNavigateTab: (opts) => openTabRef.current(opts),
      onCloseTab: (tabId) => closeTabRef.current?.(tabId),
      onSleepTab: (tabId, level) =>
        sleepTabRef.current ? sleepTabRef.current(tabId, level) : Promise.resolve(false),
      onWakeTab: (tabId) => (wakeTabRef.current ? wakeTabRef.current(tabId) : Promise.resolve(false)),
      onFindInPage: (query, forward) =>
        findInPageRef.current ? findInPageRef.current(query, forward) : Promise.resolve(false),
      onTouchAiLease: (tabId, ttlMs) => touchLeaseRef.current?.(tabId, ttlMs),
      getSettings: () => getSettingsRef.current?.() ?? loadBrowserSettings(),
    };
    activeLiveHandlers = registration;
    return () => {
      if (activeLiveHandlers === registration) {
        activeLiveHandlers = null;
      }
    };
  }, [enabled, ensuredNativeTabsRef]);
}

/**
 * Always-on global bridge mounted once in App.tsx.
 * Coordinates Server (`tedcub_builtin_browser`) <-> Renderer even when BrowserPaneTab is unmounted,
 * and keeps server-side `aiBlockedDomains` synced with `BuiltinBrowserSettings`.
 */
export function useGlobalBuiltinBrowserBridge(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let abortCtrl: AbortController | null = null;

    // Sync AI blocked domains on mount & whenever browser settings change.
    void syncBrowserPolicyToServer(loadBrowserSettings());
    const unsubSettings = subscribeBrowserSettings((next) => {
      void syncBrowserPolicyToServer(next);
    });

    // Fallback handler for CommandPalette "Sleep all background tabs" when BrowserPaneTab is unmounted.
    const onGlobalSleepBg = () => {
      if (activeLiveHandlers) return;
      void (async () => {
        const st = readFallbackTabsState();
        const isNative = shellBridge.hasNativeBrowser?.() ?? false;
        let next = st;
        let changed = false;
        for (const t of st.tabs) {
          if (t.id === st.activeTabId || t.pinned) continue;
          if ((t.sleepLevel || "awake") !== "awake") continue;
          if (!t.url || t.url === "tedcub://newtab" || t.url === "about:blank") continue;
          let scrollY = t.scrollY;
          let level: "light" | "deep" = "light";
          if (isNative && shellBridge.browserSleepTab) {
            const res = await shellBridge.browserSleepTab({ tabId: t.id, level: "light" });
            if (!res.ok) continue;
            if (res.level) level = res.level;
            if (typeof res.scrollY === "number") scrollY = res.scrollY;
          }
          next = sleepBrowserTab(next, t.id, level, scrollY);
          changed = true;
        }
        if (changed) writeFallbackTabsState(next);
      })();
    };
    window.addEventListener("tedcub:browser-sleep-background", onGlobalSleepBg);

    const getEngineFlag = () => {
      if (activeLiveHandlers) return activeLiveHandlers.isNativeEngine();
      return shellBridge.hasNativeBrowser?.() ?? false;
    };

    const getSnapshotTabs = () => {
      if (activeLiveHandlers) return activeLiveHandlers.getTabs();
      return readFallbackTabsState().tabs;
    };

    const getSnapshotActiveId = () => {
      if (activeLiveHandlers) return activeLiveHandlers.getActiveTabId();
      return readFallbackTabsState().activeTabId;
    };

    const postResult = async (id: string, ok: boolean, data?: unknown, error?: string) => {
      try {
        await fetch("/api/builtin-browser/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ok, data, error }),
        });
      } catch {
        // Ignore transient network hiccups during shutdown/reload
      }
    };

    const ensureAwakeAndLease = async (tabId: string) => {
      if (!tabId) return;
      const live = activeLiveHandlers;
      if (live) {
        live.onTouchAiLease?.(tabId, 60_000);
        const tab = live.getTabs().find((t) => t.id === tabId);
        if (tab && (tab.sleepLevel || "awake") !== "awake" && live.onWakeTab) {
          await live.onWakeTab(tabId);
        }
        return;
      }
      const st = readFallbackTabsState();
      const tab = st.tabs.find((t) => t.id === tabId);
      if (tab && (tab.sleepLevel || "awake") !== "awake") {
        if (getEngineFlag() && shellBridge.browserWakeTab) {
          await shellBridge.browserWakeTab({
            tabId,
            url: tab.url,
            scrollY: tab.scrollY,
            incognito: Boolean(tab.incognito),
          });
        }
        writeFallbackTabsState(wakeBrowserTab(st, tabId));
      }
    };

    const handleCommand = async (cmd: BridgeCommand) => {
      const live = activeLiveHandlers;
      const isNativeEngine = getEngineFlag();
      const params = cmd.params || {};
      const requestedTabId =
        typeof params.tabId === "string" && params.tabId.trim()
          ? params.tabId.trim()
          : getSnapshotActiveId();

      try {
        switch (cmd.method) {
          case "listTabs": {
            const nativeTabs = isNativeEngine ? (await shellBridge.browserListTabs?.()) || [] : [];
            const nativeMap = new Map(nativeTabs.map((t) => [t.tabId, t]));
            const curTabs = getSnapshotTabs();
            const curActiveId = getSnapshotActiveId();
            const merged = curTabs.map((t) => {
              const nt = nativeMap.get(t.id);
              return {
                tabId: t.id,
                url: nt?.url || t.url,
                title: nt?.title || t.title,
                incognito: Boolean(t.incognito),
                isActive: t.id === curActiveId,
                canGoBack: Boolean(t.canGoBack),
                canGoForward: Boolean(t.canGoForward),
                isLoading: nt?.isLoading ?? Boolean(t.isLoading),
                sleepLevel: t.sleepLevel || nt?.sleepLevel || "awake",
                scrollY: typeof t.scrollY === "number" ? t.scrollY : nt?.scrollY,
                lastActiveAt: t.lastActiveAt,
              };
            });
            await postResult(cmd.id, true, merged);
            return;
          }

          case "ensureTab": {
            const url = typeof params.url === "string" ? params.url.trim() : "";
            const incognito = Boolean(params.incognito);
            const createNew = Boolean(params.createNew);
            const profileId = typeof params.profileId === "string" ? params.profileId.trim() : "";
            const agentWorkspace = params.agentWorkspace !== false;
            const settings = live?.getSettings?.() ?? loadBrowserSettings();
            const background =
              typeof params.background === "boolean"
                ? params.background
                : Boolean(settings.aiOpenInBackground);
            if (!url) {
              await postResult(cmd.id, false, undefined, "Missing url");
              return;
            }
            let targetId: string;
            if (live) {
              targetId = live.onOpenOrNavigateTab({
                tabId: createNew ? undefined : requestedTabId,
                url,
                incognito,
                createNew,
                background,
                agentWorkspace,
                profileId: profileId || undefined,
              });
              live.onTouchAiLease?.(targetId, 60_000);
              live.ensuredNativeTabsRef.current.add(targetId);
            } else {
              const st = readFallbackTabsState();
              const res = createNew
                ? openOrFocusBrowserTab(st, url, { incognito, background })
                : {
                    state: navigateBrowserTab(st, requestedTabId || st.activeTabId, url, false),
                    tabId: requestedTabId || st.activeTabId,
                  };
              targetId = res.tabId;
              writeFallbackTabsState(res.state);
              fallbackEnsuredNativeTabs.add(targetId);
            }
            if (isNativeEngine) {
              await shellBridge.browserEnsureTab?.({
                tabId: targetId,
                url,
                incognito,
                profileId: profileId || undefined,
              });
              await shellBridge.browserNavigate?.({ tabId: targetId, url });
            }
            await postResult(cmd.id, true, { tabId: targetId, url, profileId: profileId || undefined, agentWorkspace });
            return;
          }

          case "navigate": {
            const url = typeof params.url === "string" ? params.url.trim() : "";
            if (!url) {
              await postResult(cmd.id, false, undefined, "Missing url");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            let targetId: string;
            if (live) {
              targetId = live.onOpenOrNavigateTab({ tabId: requestedTabId, url });
              live.onTouchAiLease?.(targetId, 60_000);
            } else {
              const st = readFallbackTabsState();
              targetId = requestedTabId || st.activeTabId;
              writeFallbackTabsState(navigateBrowserTab(st, targetId, url, false));
            }
            if (isNativeEngine) {
              await shellBridge.browserNavigate?.({ tabId: targetId, url });
            }
            await postResult(cmd.id, true, { tabId: targetId, url });
            return;
          }

          case "closeTab": {
            if (!requestedTabId) {
              await postResult(cmd.id, false, undefined, "Missing tabId");
              return;
            }
            if (live?.onCloseTab) {
              live.onCloseTab(requestedTabId);
            } else {
              if (isNativeEngine) {
                void shellBridge.browserCloseTab?.(requestedTabId);
              }
              writeFallbackTabsState(closeBrowserTab(readFallbackTabsState(), requestedTabId).state);
            }
            await postResult(cmd.id, true, { tabId: requestedTabId });
            return;
          }

          case "sleepTab": {
            if (!requestedTabId) {
              await postResult(cmd.id, false, undefined, "Missing tabId");
              return;
            }
            const level = params.level === "deep" ? "deep" : "light";
            let ok = false;
            if (live?.onSleepTab) {
              ok = await live.onSleepTab(requestedTabId, level);
            } else {
              const st = readFallbackTabsState();
              const tab = st.tabs.find((t) => t.id === requestedTabId);
              if (tab && tab.id !== st.activeTabId) {
                let scrollY = tab.scrollY;
                let finalLevel: "light" | "deep" = level;
                if (isNativeEngine && shellBridge.browserSleepTab) {
                  const res = await shellBridge.browserSleepTab({ tabId: requestedTabId, level });
                  if (res.level) finalLevel = res.level;
                  if (typeof res.scrollY === "number") scrollY = res.scrollY;
                  ok = res.ok;
                } else {
                  ok = true;
                }
                if (ok) {
                  writeFallbackTabsState(sleepBrowserTab(st, requestedTabId, finalLevel, scrollY));
                }
              }
            }
            await postResult(
              cmd.id,
              ok,
              { tabId: requestedTabId, level },
              ok ? undefined : "Tab cannot be slept (active or new tab)",
            );
            return;
          }

          case "wakeTab": {
            if (!requestedTabId) {
              await postResult(cmd.id, false, undefined, "Missing tabId");
              return;
            }
            let ok = false;
            if (live?.onWakeTab) {
              live.onTouchAiLease?.(requestedTabId, 60_000);
              ok = await live.onWakeTab(requestedTabId);
            } else {
              const st = readFallbackTabsState();
              const tab = st.tabs.find((t) => t.id === requestedTabId);
              if (tab) {
                if (isNativeEngine && shellBridge.browserWakeTab) {
                  const res = await shellBridge.browserWakeTab({
                    tabId: requestedTabId,
                    url: tab.url,
                    scrollY: tab.scrollY,
                    incognito: Boolean(tab.incognito),
                  });
                  ok = res.ok;
                } else {
                  ok = true;
                }
                if (ok) {
                  writeFallbackTabsState(wakeBrowserTab(st, requestedTabId));
                }
              }
            }
            await postResult(cmd.id, ok, { tabId: requestedTabId });
            return;
          }

          case "findInPage": {
            const query = typeof params.query === "string" ? params.query : "";
            const forward = params.forward !== false;
            await ensureAwakeAndLease(requestedTabId);
            if (live?.onFindInPage) {
              const found = await live.onFindInPage(query, forward);
              await postResult(cmd.id, true, { tabId: requestedTabId, query, found });
              return;
            }
            if (isNativeEngine && shellBridge.browserExecScript && query.trim()) {
              const res = await shellBridge.browserExecScript({
                tabId: requestedTabId,
                script: `window.find(${JSON.stringify(query)}, false, ${forward ? "false" : "true"}, true, false, false, false)`,
              });
              await postResult(cmd.id, true, {
                tabId: requestedTabId,
                query,
                found: Boolean(res?.result),
              });
              return;
            }
            await postResult(cmd.id, false, undefined, "findInPage handler unavailable");
            return;
          }

          case "action": {
            const action = String(params.action || "") as
              | "back"
              | "forward"
              | "reload"
              | "stop"
              | "devtools";
            if (!isNativeEngine) {
              await postResult(cmd.id, false, undefined, "Native WebView required");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const ok = Boolean(
              await shellBridge.browserAction?.({ tabId: requestedTabId, action }),
            );
            await postResult(cmd.id, ok, { tabId: requestedTabId, action });
            return;
          }

          case "execScript": {
            const script = typeof params.script === "string" ? params.script : "";
            if (!isNativeEngine || !shellBridge.browserExecScript) {
              await postResult(cmd.id, false, undefined, "Native browserExecScript unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserExecScript({ tabId: requestedTabId, script });
            if (!res) {
              await postResult(cmd.id, false, undefined, "execScript returned empty response");
              return;
            }
            await postResult(cmd.id, true, res);
            return;
          }

          case "captureScreenshot": {
            if (!isNativeEngine || !shellBridge.browserCaptureScreenshot) {
              await postResult(
                cmd.id,
                false,
                undefined,
                "Native browserCaptureScreenshot unavailable",
              );
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserCaptureScreenshot({ tabId: requestedTabId });
            if (!res?.dataUrl) {
              await postResult(cmd.id, false, undefined, "No screenshot data captured");
              return;
            }
            await postResult(cmd.id, true, res);
            return;
          }

          case "getLogs": {
            if (!isNativeEngine || !shellBridge.browserGetLogs) {
              await postResult(cmd.id, false, undefined, "Native browserGetLogs unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserGetLogs({
              tabId: requestedTabId,
              clear: Boolean(params.clear),
            });
            await postResult(cmd.id, true, res || { console: [], network: [] });
            return;
          }

          case "listCookieDomains": {
            if (!isNativeEngine || !shellBridge.browserListCookieDomains) {
              await postResult(cmd.id, true, []);
              return;
            }
            const items = await shellBridge.browserListCookieDomains({
              incognito: Boolean(params.incognito),
            });
            await postResult(cmd.id, true, items);
            return;
          }

          case "importCookies": {
            if (!isNativeEngine || !shellBridge.browserImportCookies) {
              await postResult(cmd.id, false, undefined, "Native browserImportCookies unavailable");
              return;
            }
            const cookies = Array.isArray(params.cookies) ? params.cookies : [];
            const res = await shellBridge.browserImportCookies({
              cookies: cookies as Parameters<NonNullable<typeof shellBridge.browserImportCookies>>[0]["cookies"],
              incognito: Boolean(params.incognito),
            });
            await postResult(cmd.id, true, res);
            return;
          }

          case "cdpCall": {
            const cdpMethod = typeof params.method === "string" ? params.method : "";
            if (!isNativeEngine || !shellBridge.browserCdpCall) {
              await postResult(cmd.id, false, undefined, "Native CDP bridge unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserCdpCall({
              tabId: requestedTabId,
              method: cdpMethod,
              params: params.params && typeof params.params === "object" ? (params.params as Record<string, unknown>) : undefined,
              paramsJson: typeof params.paramsJson === "string" ? params.paramsJson : undefined,
            });
            await postResult(cmd.id, Boolean(res?.ok), res, res?.error);
            return;
          }

          case "setFileInputFiles": {
            const selector = typeof params.selector === "string" ? params.selector : undefined;
            const files = Array.isArray(params.files)
              ? params.files.filter((x): x is string => typeof x === "string")
              : [];
            if (!isNativeEngine || !shellBridge.browserSetFileInputFiles) {
              await postResult(cmd.id, false, undefined, "Native CDP file upload unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserSetFileInputFiles({
              tabId: requestedTabId,
              selector,
              files,
            });
            await postResult(cmd.id, Boolean(res?.ok), res, res?.error);
            return;
          }

          case "getA11yTree": {
            if (!isNativeEngine || !shellBridge.browserGetA11yTree) {
              await postResult(cmd.id, false, undefined, "Native CDP A11y tree unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserGetA11yTree({
              tabId: requestedTabId,
              maxNodes: typeof params.maxNodes === "number" ? params.maxNodes : 200,
            });
            await postResult(cmd.id, Boolean(res?.ok), res, res?.error);
            return;
          }

          case "captureFullScreenshot": {
            if (!isNativeEngine || !shellBridge.browserCaptureFullScreenshot) {
              await postResult(cmd.id, false, undefined, "Native CDP full screenshot unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserCaptureFullScreenshot({
              tabId: requestedTabId,
              format: params.format === "jpeg" ? "jpeg" : "png",
            });
            await postResult(cmd.id, Boolean(res?.ok && res.dataUrl), res, res?.error);
            return;
          }

          case "networkCapture": {
            if (!isNativeEngine || !shellBridge.browserNetworkCapture) {
              await postResult(cmd.id, false, undefined, "Native CDP network capture unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const act = params.action;
            const action =
              act === "start" || act === "stop" || act === "clear" || act === "export_har" ? act : "list";
            const res = await shellBridge.browserNetworkCapture({
              tabId: requestedTabId,
              action,
            });
            await postResult(cmd.id, Boolean(res?.ok), res, res?.error);
            return;
          }

          case "printToPdf": {
            if (!isNativeEngine || !shellBridge.browserPrintToPdf) {
              await postResult(cmd.id, false, undefined, "Native printToPdf unavailable");
              return;
            }
            await ensureAwakeAndLease(requestedTabId);
            const res = await shellBridge.browserPrintToPdf({
              tabId: requestedTabId,
              filePath: typeof params.filePath === "string" ? params.filePath : undefined,
            });
            await postResult(cmd.id, Boolean(res?.ok), res, res?.error);
            return;
          }

          case "getCapabilities": {
            const caps = (await shellBridge.browserGetCapabilities?.()) ?? {
              engine: isNativeEngine ? "native" : "web",
              cdp: false,
            };
            await postResult(cmd.id, true, caps);
            return;
          }

          default:
            await postResult(cmd.id, false, undefined, `Unknown command method: ${cmd.method}`);
        }
      } catch (err) {
        await postResult(
          cmd.id,
          false,
          undefined,
          err instanceof Error ? err.message : String(err),
        );
      }
    };

    const seenCmdIds = new Set<string>();
    const dispatchOnce = (cmd: BridgeCommand | null | undefined) => {
      if (!cmd || !cmd.id || cancelled) return;
      if (seenCmdIds.has(cmd.id)) return;
      seenCmdIds.add(cmd.id);
      if (seenCmdIds.size > 400) {
        const first = seenCmdIds.values().next().value;
        if (first) seenCmdIds.delete(first);
      }
      void handleCommand(cmd);
    };

    let es: EventSource | null = null;
    let sseConnected = false;
    const connectStream = () => {
      if (cancelled || typeof EventSource === "undefined") return;
      try {
        const curTabs = getSnapshotTabs();
        const curActiveId = getSnapshotActiveId() || "";
        const curActiveUrl = curTabs.find((t) => t.id === curActiveId)?.url || "";
        const isNativeNow = getEngineFlag();
        const qs = new URLSearchParams({
          native: isNativeNow ? "1" : "0",
          domRuntime: isNativeNow ? "1" : "0",
          activeTabId: curActiveId,
          activeTabUrl: /^https?:\/\//i.test(curActiveUrl) ? curActiveUrl : "",
          tabCount: String(curTabs.length),
        });
        es = new EventSource(`/api/builtin-browser/stream?${qs.toString()}`);
        es.addEventListener("ready", (ev) => {
          sseConnected = true;
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as { control?: BrowserControlSnapshot };
            if (payload.control) setLatestControlSnapshot(payload.control);
          } catch {
            // ignore
          }
        });
        es.addEventListener("heartbeat", (ev) => {
          sseConnected = true;
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as { control?: BrowserControlSnapshot };
            if (payload.control) setLatestControlSnapshot(payload.control);
          } catch {
            // ignore
          }
        });
        es.addEventListener("command", (ev) => {
          try {
            const payload = JSON.parse((ev as MessageEvent).data) as { command?: BridgeCommand };
            dispatchOnce(payload.command);
          } catch {
            // ignore
          }
        });
        es.onerror = () => {
          sseConnected = false;
        };
      } catch {
        sseConnected = false;
      }
    };
    connectStream();

    const loop = async () => {
      while (!cancelled) {
        if (sseConnected) {
          // While real-time SSE stream is healthy, only send light heartbeat/fallback poll every 12s.
          await new Promise((r) => setTimeout(r, 12_000));
          if (cancelled || sseConnected) continue;
        }
        abortCtrl = new AbortController();
        try {
          const curTabs = getSnapshotTabs();
          const curActiveId = getSnapshotActiveId() || "";
          const curActiveUrl = curTabs.find((t) => t.id === curActiveId)?.url || "";
          const isNativeNow = getEngineFlag();
          const qs = new URLSearchParams({
            native: isNativeNow ? "1" : "0",
            domRuntime: isNativeNow ? "1" : "0",
            activeTabId: curActiveId,
            activeTabUrl: /^https?:\/\//i.test(curActiveUrl) ? curActiveUrl : "",
            tabCount: String(curTabs.length),
            timeoutMs: "18000",
          });
          const res = await fetch(`/api/builtin-browser/poll?${qs.toString()}`, {
            signal: abortCtrl.signal,
            cache: "no-store",
          });
          if (!res.ok) {
            await new Promise((r) => setTimeout(r, 2500));
            continue;
          }
          const data = (await res.json()) as {
            ok?: boolean;
            command?: BridgeCommand | null;
            control?: BrowserControlSnapshot;
          };
          if (data.control) {
            setLatestControlSnapshot(data.control);
          }
          dispatchOnce(data.command);
        } catch {
          if (cancelled) break;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    };

    void loop();
    return () => {
      cancelled = true;
      abortCtrl?.abort();
      try {
        es?.close();
      } catch {
        // ignore
      }
      unsubSettings();
      window.removeEventListener("tedcub:browser-sleep-background", onGlobalSleepBg);
    };
  }, [enabled]);
}
