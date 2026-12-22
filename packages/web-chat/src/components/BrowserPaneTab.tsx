import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Info,
  Moon,
  Quote,
  RefreshCw,
  Settings,
  Square,
  Star,
} from "lucide-react";
import {
  shellBridge,
  type NativeBrowserAnchorMode,
  type NativeBrowserCookieDomainItem,
  type NativeBrowserDownloadAction,
  type NativeBrowserEventDetail,
  type NativeBrowserSyncStatePayload,
} from "../shell-bridge";
import {
  collectVisibleModalInfo,
  hasRelevantModalMutation,
  shouldSendBrowserSync,
} from "../utils/browser-geometry";
import {
  buildBrowserSearchUrl,
  loadBrowserSettings,
  subscribeBrowserSettings,
  type BuiltinBrowserSettings,
} from "../utils/browser-settings";
import {
  BROWSER_NEW_TAB_URL,
  BROWSER_TABS_STORAGE_KEY,
  applyNativeBrowserEvent,
  clearDomainZoom,
  closeBrowserTab,
  closeOtherBrowserTabs,
  closeTabsToRight,
  deserializeBrowserTabsState,
  duplicateBrowserTab,
  extractDomainFromUrl,
  getDomainZoom,
  isGitHubRepoLikeUrl,
  isLocalOriginUrl,
  isNewTabUrl,
  isTedcubSelfOriginUrl,
  loadDomainZoomMap,
  navigateBrowserTab,
  normalizeBrowserInput,
  openOrFocusBrowserTab,
  reopenLastClosedBrowserTab,
  reorderBrowserTab,
  selectBrowserTab,
  selectTabsToAutoSleep,
  serializeBrowserTabsState,
  setBrowserTabLoading,
  setDomainZoom,
  shouldKeepIframeTabWarm,
  sleepBrowserTab,
  stepBrowserTabHistory,
  stripTrackingParams,
  toggleMuteBrowserTab,
  togglePinBrowserTab,
  wakeBrowserTab,
  type BrowserTabRecord,
  type BrowserTabsState,
} from "../utils/browser-tabs";
import { BrowserNewTabView } from "./browser/BrowserNewTabView";
import { BrowserHistoryPopover } from "./browser/BrowserHistoryPopover";
import {
  loadBrowserHistory,
  recordBrowserHistoryVisit,
  removeBrowserHistoryEntry,
  saveBrowserHistory,
  type BrowserHistoryEntry,
} from "../utils/browser-history";
import { BrowserBookmarksPopover } from "./browser/BrowserBookmarksPopover";
import {
  isUrlBookmarked,
  loadBrowserBookmarks,
  removeBrowserBookmark,
  saveBrowserBookmarks,
  toggleBrowserBookmark,
  updateBrowserBookmarkMeta,
  type BrowserBookmarkRecord,
} from "../utils/browser-bookmarks";
import { BrowserTabManagerPopover } from "./browser/BrowserTabManagerPopover";
import {
  clearStashedCategory,
  loadTabStashState,
  removeStashedTab,
  removeTabSnapshot,
  saveTabStashState,
  stashTabsIntoCategory,
  takeTabSnapshot,
  type BrowserTabStashState,
} from "../utils/browser-tab-stash";
import { BrowserOmniboxDropdown } from "./browser/BrowserOmniboxDropdown";
import { buildOmniboxSuggestions, type OmniboxSuggestion } from "../utils/browser-omnibox";
import { BrowserTabSearchModal } from "./browser/BrowserTabSearchModal";
import { BrowserReaderOverlay, type ReaderArticle } from "./browser/BrowserReaderOverlay";
import { fetchServerBrowserState, pushServerBrowserState } from "../utils/browser-state-sync";
import {
  BrowserSiteDataPopover,
  type BrowserCookieImportActionOptions,
} from "./browser/BrowserSiteDataPopover";
import { BrowserDownloadsPopover } from "./browser/BrowserDownloadsPopover";
import {
  clearFinishedDownloads,
  loadBrowserDownloads,
  reconcileDownloadList,
  removeDownloadRecord,
  saveBrowserDownloads,
  upsertDownloadRecord,
  type BrowserDownloadRecord,
} from "../utils/browser-downloads";
import { BrowserPartnerBar } from "./browser/BrowserPartnerBar";
import {
  BROWSER_TABS_UPDATED_EVENT,
  respondBrowserApproval,
  sendBrowserTabControl,
  useBrowserControlSnapshot,
  useBuiltinBrowserBridge,
} from "../hooks/useBuiltinBrowserBridge";
import { BrowserAiControlBanner } from "./browser/BrowserAiControlBanner";
import type { ChatAttachment } from "../api";
import {
  formatCookiesAsJson,
  formatCookiesAsNetscape,
  inferPrimaryCookieUrl,
} from "../utils/browser-cookies";
import {
  BrowserHorizontalTabStrip,
  BrowserVerticalTabSidebar,
  type BrowserTabBarContextMenuEvent,
  type BrowserTabLayoutMode,
} from "./browser/BrowserTabBars";
import { BrowserTabContextMenu } from "./browser/BrowserTabContextMenu";

const BROWSER_LAYOUT_STORAGE_KEY = "tedcub.builtinBrowser.layout.v1";
const BROWSER_VTAB_COLLAPSED_KEY = "tedcub.builtinBrowser.vtabCollapsed.v1";

export interface BrowserPaneTabProps {
  initialUrl?: string;
  openRequestKey?: string;
  isEn?: boolean;
  occluded?: boolean;
  paneAnimating?: boolean;
  anchorMode?: NativeBrowserAnchorMode;
  onUrlChange?: (url: string, title?: string) => void;
  onCiteToPartner?: (opts: { text: string; attachment?: ChatAttachment }) => void;
}

function loadInitialState(initialUrl?: string, isEn = false): BrowserTabsState {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(BROWSER_TABS_STORAGE_KEY);
  } catch {
    raw = null;
  }
  let state = deserializeBrowserTabsState(raw, initialUrl, isEn);
  if (initialUrl && !isNewTabUrl(initialUrl)) {
    state = openOrFocusBrowserTab(state, initialUrl, undefined, isEn).state;
  }
  return state;
}

function loadLayoutMode(): BrowserTabLayoutMode {
  try {
    const raw = window.localStorage.getItem(BROWSER_LAYOUT_STORAGE_KEY);
    if (raw === "horizontal" || raw === "vertical") return raw;
  } catch {
    // ignore storage errors
  }
  return loadBrowserSettings().defaultLayoutMode;
}

function loadVerticalCollapsed(): boolean {
  try {
    return window.localStorage.getItem(BROWSER_VTAB_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function BrowserPaneTab({
  initialUrl,
  openRequestKey,
  isEn = false,
  occluded = false,
  paneAnimating = false,
  anchorMode = "docked-right",
  onUrlChange,
  onCiteToPartner,
}: BrowserPaneTabProps) {
  const isNativeEngine = useMemo(() => shellBridge.hasNativeBrowser?.() ?? false, []);

  const [browserSettings, setBrowserSettings] = useState<BuiltinBrowserSettings>(() =>
    loadBrowserSettings(),
  );
  const [state, setState] = useState<BrowserTabsState>(() => loadInitialState(initialUrl, isEn));
  const [layoutMode, setLayoutMode] = useState<BrowserTabLayoutMode>(() => loadLayoutMode());
  const [verticalCollapsed, setVerticalCollapsed] = useState<boolean>(() => loadVerticalCollapsed());

  const activeTab = useMemo<BrowserTabRecord>(
    () => state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0],
    [state.tabs, state.activeTabId],
  );

  const [inputVal, setInputVal] = useState(() =>
    isNewTabUrl(activeTab.url) ? "" : activeTab.url,
  );
  const [newTabQuery, setNewTabQuery] = useState("");
  const [useProxy, setUseProxy] = useState(() => loadBrowserSettings().defaultUseProxy);
  const [zoomLevel, setZoomLevel] = useState(() => loadBrowserSettings().defaultZoom);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [reloadNonces, setReloadNonces] = useState<Record<string, number>>({});
  const [sitePopoverOpen, setSitePopoverOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<BrowserHistoryEntry[]>(() =>
    loadBrowserHistory(),
  );
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BrowserBookmarkRecord[]>(() =>
    loadBrowserBookmarks(),
  );
  const [tabManagerOpen, setTabManagerOpen] = useState(false);
  const [stashState, setStashState] = useState<BrowserTabStashState>(() => loadTabStashState());
  const [omniboxOpen, setOmniboxOpen] = useState(false);
  const [omniboxIdx, setOmniboxIdx] = useState(-1);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerArticle, setReaderArticle] = useState<ReaderArticle | null>(null);
  const [copiedCleanUrl, setCopiedCleanUrl] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [downloads, setDownloads] = useState<BrowserDownloadRecord[]>(() =>
    loadBrowserDownloads(isEn ? "Session restarted, download interrupted" : "会话已重启，下载已中断"),
  );
  const [hasUnseenCompleteDownload, setHasUnseenCompleteDownload] = useState(false);
  const [downloadFeedback, setDownloadFeedback] = useState<string | null>(null);
  const [downloadFeedbackTone, setDownloadFeedbackTone] = useState<"ok" | "error">("ok");
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [cookieDomains, setCookieDomains] = useState<NativeBrowserCookieDomainItem[]>([]);
  const [cookieFilter, setCookieFilter] = useState("");
  const [cookieBusy, setCookieBusy] = useState(false);
  const [cookieFeedback, setCookieFeedback] = useState<string | null>(null);
  const [cookieFeedbackTone, setCookieFeedbackTone] = useState<"ok" | "error">("ok");
  const [contextMenu, setContextMenu] = useState<BrowserTabBarContextMenuEvent | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [docHidden, setDocHidden] = useState(
    () => typeof document !== "undefined" && document.visibilityState === "hidden",
  );
  const browserControl = useBrowserControlSnapshot();

  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const ensuredNativeTabsRef = useRef<Set<string>>(new Set());
  const aiLeasesRef = useRef<Map<string, number>>(new Map());
  const lastHandledReqKeyRef = useRef<string | undefined>(openRequestKey);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
  const tabManagerPopoverRef = useRef<HTMLDivElement | null>(null);
  const downloadsPopoverRef = useRef<HTMLDivElement | null>(null);
  const downloadsOpenRef = useRef(false);
  downloadsOpenRef.current = downloadsOpen;
  const downloadFeedbackTimerRef = useRef<number | null>(null);
  const lastSyncPayloadRef = useRef<NativeBrowserSyncStatePayload | null>(null);
  const modalOpenRef = useRef(false);
  const modalAncestorsRef = useRef<Set<Element>>(new Set());
  const activeTabIdRef = useRef(activeTab.id);
  activeTabIdRef.current = activeTab.id;
  const stateRef = useRef(state);
  stateRef.current = state;
  const browserSettingsRef = useRef(browserSettings);
  browserSettingsRef.current = browserSettings;
  const syncNativeViewportRef = useRef<() => void>(() => {});
  const resyncTimerRef = useRef<number>(0);
  const resyncRafRef = useRef<number>(0);

  const scheduleForcedNativeResync = useCallback(() => {
    if (!isNativeEngine) return;
    lastSyncPayloadRef.current = null;
    syncNativeViewportRef.current();
    if (resyncRafRef.current) cancelAnimationFrame(resyncRafRef.current);
    resyncRafRef.current = requestAnimationFrame(() => {
      resyncRafRef.current = 0;
      lastSyncPayloadRef.current = null;
      syncNativeViewportRef.current();
    });
    if (resyncTimerRef.current) window.clearTimeout(resyncTimerRef.current);
    resyncTimerRef.current = window.setTimeout(() => {
      resyncTimerRef.current = 0;
      lastSyncPayloadRef.current = null;
      syncNativeViewportRef.current();
    }, 60);
  }, [isNativeEngine]);

  const wakeAndResyncNativeTab = useCallback(
    async (tabId: string, target?: Pick<BrowserTabRecord, "url" | "scrollY" | "incognito">): Promise<void> => {
      if (!isNativeEngine || !tabId) return;
      const tab = target || stateRef.current.tabs.find((t) => t.id === tabId);
      if (!tab || isNewTabUrl(tab.url)) return;
      ensuredNativeTabsRef.current.add(tabId);
      lastSyncPayloadRef.current = null;
      let woke = false;
      try {
        if (shellBridge.browserWakeTab) {
          const res = await shellBridge.browserWakeTab({
            tabId,
            url: tab.url,
            scrollY: tab.scrollY ?? 0,
            incognito: Boolean(tab.incognito),
          });
          woke = Boolean(res?.ok);
        }
      } catch {
        woke = false;
      }
      if (!woke && shellBridge.browserEnsureTab) {
        try {
          await shellBridge.browserEnsureTab({
            tabId,
            url: tab.url,
            incognito: Boolean(tab.incognito),
          });
        } catch {
          // ignore fallback ensure error; forced resync below will retry mount
        }
      }
      if (activeTabIdRef.current === tabId) {
        scheduleForcedNativeResync();
      }
    },
    [isNativeEngine, scheduleForcedNativeResync],
  );

  useEffect(() => {
    return () => {
      if (resyncRafRef.current) cancelAnimationFrame(resyncRafRef.current);
      if (resyncTimerRef.current) window.clearTimeout(resyncTimerRef.current);
    };
  }, []);

  useEffect(() => {
    return subscribeBrowserSettings((next) => {
      setBrowserSettings(next);
      setZoomLevel(next.defaultZoom);
    });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(BROWSER_LAYOUT_STORAGE_KEY, layoutMode);
    } catch {
      // ignore storage errors
    }
  }, [layoutMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BROWSER_VTAB_COLLAPSED_KEY, verticalCollapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [verticalCollapsed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BROWSER_TABS_STORAGE_KEY, serializeBrowserTabsState(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state.tabs, state.activeTabId, state.recentlyClosed]);

  // Sync changes made by the global fallback bridge (when BrowserPaneTab was unmounted)
  // and handle CommandPalette quick actions (sleep all background / focus specific tab).
  useEffect(() => {
    const onTabsUpdated = () => {
      try {
        const raw = window.localStorage.getItem(BROWSER_TABS_STORAGE_KEY);
        if (!raw) return;
        const parsed = deserializeBrowserTabsState(raw, undefined, isEn);
        setState(parsed);
      } catch {
        // ignore storage errors
      }
    };
    const onSleepBg = () => {
      handleSleepAllBgRef.current();
    };
    const onFocusTab = (ev: Event) => {
      const tabId = (ev as CustomEvent<{ tabId?: string }>).detail?.tabId;
      if (!tabId) return;
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!target) return;
      const wasSleeping = (target.sleepLevel || "awake") !== "awake";
      setState((prev) => selectBrowserTab(prev, tabId));
      if (isNativeEngine && !isNewTabUrl(target.url)) {
        if (wasSleeping) {
          void wakeAndResyncNativeTab(tabId, target);
        } else {
          scheduleForcedNativeResync();
        }
      }
    };
    window.addEventListener(BROWSER_TABS_UPDATED_EVENT, onTabsUpdated);
    window.addEventListener("tedcub:browser-sleep-background", onSleepBg);
    window.addEventListener("tedcub:browser-focus-tab", onFocusTab);
    return () => {
      window.removeEventListener(BROWSER_TABS_UPDATED_EVENT, onTabsUpdated);
      window.removeEventListener("tedcub:browser-sleep-background", onSleepBg);
      window.removeEventListener("tedcub:browser-focus-tab", onFocusTab);
    };
  }, [isEn, isNativeEngine, scheduleForcedNativeResync, wakeAndResyncNativeTab]);

  useEffect(() => {
    setInputVal(isNewTabUrl(activeTab.url) ? "" : activeTab.url);
    onUrlChange?.(activeTab.url, activeTab.title);
  }, [activeTab.id, activeTab.url]);

  useEffect(() => {
    if (!openRequestKey || openRequestKey === lastHandledReqKeyRef.current) return;
    lastHandledReqKeyRef.current = openRequestKey;
    if (!initialUrl || isNewTabUrl(initialUrl)) return;
    const prevTabId = stateRef.current.activeTabId;
    const result = openOrFocusBrowserTab(stateRef.current, initialUrl, undefined, isEn);
    const matched = stateRef.current.tabs.find((t) => t.id === result.tabId);
    const wasSleeping = Boolean(matched && (matched.sleepLevel || "awake") !== "awake");
    setState(result.state);
    if (isNativeEngine && result.reused && matched && !isNewTabUrl(matched.url)) {
      if (wasSleeping) {
        void wakeAndResyncNativeTab(matched.id, matched);
      } else if (result.tabId !== prevTabId) {
        scheduleForcedNativeResync();
      }
    }
  }, [openRequestKey, initialUrl, isEn, isNativeEngine, scheduleForcedNativeResync, wakeAndResyncNativeTab]);

  useEffect(() => {
    saveBrowserDownloads(downloads);
  }, [downloads]);

  useEffect(() => {
    if (!isNativeEngine) return;
    let cancelled = false;
    void shellBridge.browserListDownloads?.().then((remote) => {
      if (cancelled || !Array.isArray(remote)) return;
      setDownloads((prev) =>
        reconcileDownloadList(
          prev,
          remote,
          Date.now(),
          isEn ? "Download interrupted" : "下载已中断",
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [isNativeEngine, isEn]);

  useEffect(() => {
    if (!isNativeEngine) return;
    void shellBridge.browserConfigureDownloads?.({
      defaultDir: browserSettings.downloadDir || "",
      askWhereToSave: Boolean(browserSettings.downloadAskWhereToSave),
    });
  }, [isNativeEngine, browserSettings.downloadDir, browserSettings.downloadAskWhereToSave]);

  useEffect(() => {
    return () => {
      if (downloadFeedbackTimerRef.current !== null) {
        window.clearTimeout(downloadFeedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!sitePopoverOpen && !downloadsOpen && !contextMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (sitePopoverOpen && popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSitePopoverOpen(false);
      }
      if (
        downloadsOpen &&
        downloadsPopoverRef.current &&
        !downloadsPopoverRef.current.contains(e.target as Node)
      ) {
        setDownloadsOpen(false);
      }
      if (contextMenu) setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSitePopoverOpen(false);
        setDownloadsOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [sitePopoverOpen, downloadsOpen, contextMenu]);

  // Targeted MutationObserver with fast pre-filter + rAF batching (skips chat streaming & resize churn).
  // Automatically detects animated modals (even at frame 0 opacity: 0) and any floating popover/menu
  // overlapping the native WebView2 viewport so new overlays never render behind the browser window.
  useEffect(() => {
    if (!isNativeEngine) return;
    let rafId = 0;
    const checkModal = () => {
      rafId = 0;
      const browserRect = viewportRef.current?.getBoundingClientRect() ?? null;
      const info = collectVisibleModalInfo(browserRect);
      modalOpenRef.current = info.open;
      modalAncestorsRef.current = info.ancestors;
      setModalOpen((prev) => (prev === info.open ? prev : info.open));
    };
    checkModal();
    const mo = new MutationObserver((records) => {
      if (rafId) return;
      if (!hasRelevantModalMutation(records, modalOpenRef.current, modalAncestorsRef.current)) {
        return;
      }
      rafId = requestAnimationFrame(checkModal);
    });
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "aria-hidden", "role", "data-state", "style", "class"],
    });
    const onVis = () => setDocHidden(document.visibilityState === "hidden");
    const onResize = () => {
      if (!rafId) rafId = requestAnimationFrame(checkModal);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("resize", onResize);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("resize", onResize);
    };
  }, [isNativeEngine]);

  const onCiteToPartnerRef = useRef(onCiteToPartner);
  onCiteToPartnerRef.current = onCiteToPartner;

  const showDownloadFeedback = useCallback((msg: string, tone: "ok" | "error" = "ok") => {
    setDownloadFeedback(msg);
    setDownloadFeedbackTone(tone);
    if (downloadFeedbackTimerRef.current !== null) {
      window.clearTimeout(downloadFeedbackTimerRef.current);
    }
    downloadFeedbackTimerRef.current = window.setTimeout(() => {
      setDownloadFeedback(null);
      downloadFeedbackTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    if (!isNativeEngine) return;
    const onNativeEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeBrowserEventDetail>).detail;
      if (!detail) return;
      if (detail.type === "download" && detail.download) {
        const rec = detail.download;
        setDownloads((prev) => {
          const existing = prev.find((item) => item.id === rec.id);
          const next = upsertDownloadRecord(prev, rec);
          if (
            rec.state === "completed" &&
            existing?.state !== "completed"
          ) {
            if (!downloadsOpenRef.current) {
              setHasUnseenCompleteDownload(true);
            }
            if (browserSettingsRef.current.downloadNotifyOnComplete) {
              showDownloadFeedback(
                isEn ? `Downloaded: ${rec.fileName}` : `下载完成：${rec.fileName}`,
                "ok",
              );
              try {
                if (typeof Notification !== "undefined" && Notification.permission === "granted") {
                  new Notification(isEn ? "Download complete" : "下载完成", {
                    body: rec.fileName,
                  });
                }
              } catch {
                // ignore notification errors
              }
            }
          }
          return next;
        });
        return;
      }
      if (!detail.tabId) return;
      if (detail.type === "cite-selection") {
        const selected = (detail.selectionText || "").trim();
        if (!selected || !onCiteToPartnerRef.current) return;
        const header = detail.title?.trim() || detail.url?.trim() || (isEn ? "Web selection" : "网页划选内容");
        const urlLine = detail.url?.trim() ? `\n${detail.url.trim()}` : "";
        const quoted = selected.slice(0, 4000).replace(/\r?\n/g, "\n> ");
        onCiteToPartnerRef.current({
          text: isEn
            ? `Selected from page: ${header}${urlLine}\n\n> ${quoted}`
            : `划选网页内容：${header}${urlLine}\n\n> ${quoted}`,
        });
        return;
      }
      setState((prev) => applyNativeBrowserEvent(prev, detail, isEn));
    };
    window.addEventListener("tedcub:native-browser-event", onNativeEvent);
    return () => window.removeEventListener("tedcub:native-browser-event", onNativeEvent);
  }, [isNativeEngine, isEn, showDownloadFeedback]);

  useEffect(() => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) return;
    const tabId = activeTab.id;
    const isSleeping = (activeTab.sleepLevel || "awake") !== "awake";
    if (!ensuredNativeTabsRef.current.has(tabId)) {
      ensuredNativeTabsRef.current.add(tabId);
      lastSyncPayloadRef.current = null;
      void shellBridge
        .browserEnsureTab?.({
          tabId,
          url: activeTab.url,
          incognito: Boolean(activeTab.incognito),
        })
        ?.finally(() => {
          if (activeTabIdRef.current === tabId) {
            scheduleForcedNativeResync();
          }
        });
    } else if (isSleeping) {
      setState((prev) => wakeBrowserTab(prev, tabId));
      void wakeAndResyncNativeTab(tabId, activeTab);
    }
  }, [
    isNativeEngine,
    activeTab.id,
    activeTab.url,
    activeTab.incognito,
    activeTab.sleepLevel,
    scheduleForcedNativeResync,
    wakeAndResyncNativeTab,
  ]);

  const nativeShouldShow =
    isNativeEngine &&
    !occluded &&
    !paneAnimating &&
    !modalOpen &&
    !docHidden &&
    !sitePopoverOpen &&
    !historyOpen &&
    !bookmarksOpen &&
    !tabManagerOpen &&
    !tabSearchOpen &&
    !readerOpen &&
    !omniboxOpen &&
    !downloadsOpen &&
    !quickSearchOpen &&
    !contextMenu &&
    !isNewTabUrl(activeTab.url);

  const prevNativeShouldShowRef = useRef(false);
  const prevPaneAnimatingRef = useRef(paneAnimating);

  // Fire-and-forget sync with exact integer deduplication + native resize anchor baseline.
  const syncNativeViewport = useCallback(() => {
    if (!isNativeEngine) return;
    const el = viewportRef.current;
    const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const clientWidth = typeof window !== "undefined" ? Math.round(window.innerWidth * dpr) : 0;
    const clientHeight = typeof window !== "undefined" ? Math.round(window.innerHeight * dpr) : 0;
    let payload: NativeBrowserSyncStatePayload;

    if (!el || !nativeShouldShow) {
      payload = {
        visible: false,
        activeTabId: null,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        anchorMode,
        clientWidth,
        clientHeight,
      };
    } else {
      const rect = el.getBoundingClientRect();
      const visible = rect.width >= 20 && rect.height >= 20;
      payload = {
        visible,
        activeTabId: visible ? activeTabIdRef.current : null,
        bounds: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        anchorMode,
        clientWidth,
        clientHeight,
      };
    }

    if (!shouldSendBrowserSync(lastSyncPayloadRef.current, payload)) return;
    lastSyncPayloadRef.current = payload;
    void shellBridge.browserSyncState?.(payload);
  }, [isNativeEngine, nativeShouldShow, anchorMode]);
  syncNativeViewportRef.current = syncNativeViewport;

  useEffect(() => {
    if (!isNativeEngine) return;
    // Clear dedup cache whenever pane slide finishes or visibility flips false -> true,
    // so settled post-transform coordinates always cross the bridge (fixes stuck placeholder).
    const animJustSettled = prevPaneAnimatingRef.current && !paneAnimating;
    const justBecameVisible = !prevNativeShouldShowRef.current && nativeShouldShow;
    prevPaneAnimatingRef.current = paneAnimating;
    prevNativeShouldShowRef.current = nativeShouldShow;
    if (animJustSettled || justBecameVisible) {
      lastSyncPayloadRef.current = null;
    }

    let rafId = 0;
    let settleTimer = 0;
    const scheduleSync = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncNativeViewport);
    };
    syncNativeViewport();
    if (animJustSettled || justBecameVisible) {
      rafId = requestAnimationFrame(() => {
        lastSyncPayloadRef.current = null;
        syncNativeViewport();
      });
      settleTimer = window.setTimeout(() => {
        lastSyncPayloadRef.current = null;
        syncNativeViewport();
      }, 60);
    }
    const el = viewportRef.current;
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleSync) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", scheduleSync);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (settleTimer) window.clearTimeout(settleTimer);
      ro?.disconnect();
      window.removeEventListener("resize", scheduleSync);
    };
  }, [isNativeEngine, syncNativeViewport, paneAnimating, nativeShouldShow, activeTab.id, activeTab.url, layoutMode, verticalCollapsed]);

  useEffect(() => {
    if (!isNativeEngine) return;
    return () => {
      lastSyncPayloadRef.current = null;
      void shellBridge.browserSetVisible?.(false);
    };
  }, [isNativeEngine]);

  useEffect(() => {
    if (isNativeEngine) return;
    const onMessage = (ev: MessageEvent) => {
      const entries = Object.entries(iframeRefs.current);
      const matched = entries.find(([, iframe]) => iframe && iframe.contentWindow === ev.source);
      if (!matched) return;
      const [sourceTabId] = matched;
      if (ev.data?.type === "tedcub:browser-nav" && typeof ev.data.url === "string") {
        try {
          const parsed = new URL(ev.data.url);
          if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            setState((prev) => navigateBrowserTab(prev, sourceTabId, parsed.href, isEn));
          }
        } catch {
          // ignore invalid URL
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isNativeEngine, isEn]);

  const resolveInputUrl = useCallback((rawInput: string): string => {
    const trimmed = rawInput.trim();
    if (!trimmed) return BROWSER_NEW_TAB_URL;
    if (trimmed === BROWSER_NEW_TAB_URL || trimmed.toLowerCase() === "about:blank") {
      return BROWSER_NEW_TAB_URL;
    }
    const normalized = normalizeBrowserInput(trimmed);
    // If normalizeBrowserInput fell back to Bing search, honor user's configured search engine.
    if (
      normalized.startsWith("https://www.bing.com/search?q=") &&
      !/^https?:\/\//i.test(trimmed)
    ) {
      return buildBrowserSearchUrl(trimmed, browserSettingsRef.current);
    }
    return normalized;
  }, []);

  const navigateActiveTab = useCallback(
    (rawUrl: string) => {
      const normalized = resolveInputUrl(rawUrl);
      const tabId = activeTab.id;
      setState((prev) => navigateBrowserTab(prev, tabId, normalized, isEn));
      if (isNativeEngine && !isNewTabUrl(normalized)) {
        if (!ensuredNativeTabsRef.current.has(tabId)) {
          ensuredNativeTabsRef.current.add(tabId);
          void shellBridge.browserEnsureTab?.({
            tabId,
            url: normalized,
            incognito: Boolean(activeTab.incognito),
          });
        } else {
          void shellBridge.browserNavigate?.({ tabId, url: normalized });
        }
      } else if (!isNativeEngine) {
        setReloadNonces((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }));
      }
    },
    [activeTab.id, activeTab.incognito, isEn, isNativeEngine, resolveInputUrl],
  );

  const handleSleepTab = useCallback(
    async (tabId: string, level: "light" | "deep" = "light"): Promise<boolean> => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!target || isNewTabUrl(target.url)) return false;
      if (tabId === stateRef.current.activeTabId) return false;
      let scrollY: number | undefined;
      if (isNativeEngine && ensuredNativeTabsRef.current.has(tabId)) {
        const res = await shellBridge.browserSleepTab?.({ tabId, level });
        // Abort if the user switched back to this tab (or closed it) while sleeping was in flight.
        if (
          stateRef.current.activeTabId === tabId ||
          !stateRef.current.tabs.some((t) => t.id === tabId)
        ) {
          if (stateRef.current.activeTabId === tabId) {
            void wakeAndResyncNativeTab(tabId);
          }
          return false;
        }
        if (res && typeof res.scrollY === "number") {
          scrollY = res.scrollY;
        }
        if (level === "deep") {
          ensuredNativeTabsRef.current.delete(tabId);
        }
      }
      if (
        stateRef.current.activeTabId === tabId ||
        !stateRef.current.tabs.some((t) => t.id === tabId)
      ) {
        return false;
      }
      setState((prev) => sleepBrowserTab(prev, tabId, level, scrollY));
      return true;
    },
    [isNativeEngine, wakeAndResyncNativeTab],
  );

  const handleWakeTab = useCallback(
    async (tabId: string): Promise<boolean> => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!target) return false;
      setState((prev) => wakeBrowserTab(prev, tabId));
      if (isNativeEngine && !isNewTabUrl(target.url)) {
        await wakeAndResyncNativeTab(tabId, target);
      }
      return true;
    },
    [isNativeEngine, wakeAndResyncNativeTab],
  );

  const handleSleepAllBackground = useCallback(() => {
    const activeId = stateRef.current.activeTabId;
    const targets = stateRef.current.tabs.filter(
      (t) => t.id !== activeId && !t.pinned && !isNewTabUrl(t.url) && (t.sleepLevel || "awake") === "awake",
    );
    for (const t of targets) {
      void handleSleepTab(t.id, "light");
    }
  }, [handleSleepTab]);

  const handleSleepAllBgRef = useRef(handleSleepAllBackground);
  handleSleepAllBgRef.current = handleSleepAllBackground;

  const handleReloadTabById = useCallback(
    (tabId: string) => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!target || isNewTabUrl(target.url)) return;
      if ((target.sleepLevel || "awake") !== "awake") {
        void handleWakeTab(tabId);
      }
      if (isNativeEngine) {
        void shellBridge.browserAction?.({ tabId, action: "reload" });
      } else {
        setState((prev) => setBrowserTabLoading(prev, tabId, true));
        setReloadNonces((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }));
      }
    },
    [isNativeEngine, handleWakeTab],
  );

  const handleCopyUrl = useCallback((url: string) => {
    if (!url || isNewTabUrl(url)) return;
    void navigator.clipboard?.writeText(url).catch(() => {
      // ignore clipboard errors
    });
  }, []);

  const handleTouchAiLease = useCallback((tabId: string, ttlMs = 60_000) => {
    if (!tabId) return;
    aiLeasesRef.current.set(tabId, Date.now() + Math.max(5_000, ttlMs));
  }, []);

  const handleFindInPage = useCallback(
    async (query: string, forward = true): Promise<boolean> => {
      const q = query.trim();
      if (!q) return false;
      const tabId = activeTabIdRef.current;
      if (isNativeEngine && shellBridge.browserExecScript) {
        const script = `Boolean(window.find(${JSON.stringify(q)}, false, ${forward ? "false" : "true"}, true, false, false, false))`;
        const res = await shellBridge.browserExecScript({ tabId, script });
        return Boolean(res?.result);
      }
      return false;
    },
    [isNativeEngine],
  );

  const handleReopenLastClosed = useCallback(() => {
    const { state: next, reopenedTabId } = reopenLastClosedBrowserTab(stateRef.current, isEn);
    if (!reopenedTabId) return;
    setState(next);
    const target = next.tabs.find((t) => t.id === reopenedTabId);
    if (isNativeEngine && target && !isNewTabUrl(target.url)) {
      ensuredNativeTabsRef.current.add(reopenedTabId);
      void shellBridge.browserEnsureTab?.({
        tabId: reopenedTabId,
        url: target.url,
        incognito: Boolean(target.incognito),
      });
    }
  }, [isEn, isNativeEngine]);

  // Persist browsing history and record visits for non-incognito pages.
  useEffect(() => {
    saveBrowserHistory(historyEntries);
  }, [historyEntries]);

  useEffect(() => {
    saveBrowserBookmarks(bookmarks);
  }, [bookmarks]);

  useEffect(() => {
    saveTabStashState(stashState);
  }, [stashState]);

  // One-time hydration from server persistence (`/api/browser/state`) + debounced push.
  const serverSyncLoadedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void fetchServerBrowserState().then((remote) => {
      if (cancelled) return;
      serverSyncLoadedRef.current = true;
      if (!remote) return;
      if (Array.isArray(remote.bookmarks) && remote.bookmarks.length > 0) {
        setBookmarks((prev) => (prev.length === 0 ? remote.bookmarks : prev));
      }
      if (Array.isArray(remote.history) && remote.history.length > 0) {
        setHistoryEntries((prev) => (prev.length === 0 ? remote.history : prev));
      }
      if (remote.tabStash && Array.isArray(remote.tabStash.items)) {
        setStashState((prev) =>
          prev.items.length === 0 && prev.snapshots.length === 0 ? remote.tabStash : prev,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!serverSyncLoadedRef.current) return;
    const timer = window.setTimeout(() => {
      void pushServerBrowserState({
        bookmarks,
        history: historyEntries,
        tabStash: stashState,
        domainZoom: loadDomainZoomMap(),
      });
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [bookmarks, historyEntries, stashState]);

  useEffect(() => {
    if (activeTab.incognito || isNewTabUrl(activeTab.url)) return;
    setHistoryEntries((prev) => recordBrowserHistoryVisit(prev, activeTab.url, activeTab.title));
  }, [activeTab.url, activeTab.title, activeTab.incognito]);

  // Restore per-domain zoom level whenever active domain changes.
  useEffect(() => {
    const dom = extractDomainFromUrl(activeTab.url);
    const saved = getDomainZoom(dom, browserSettingsRef.current.defaultZoom);
    setZoomLevel(saved);
  }, [activeTab.url]);

  // Apply zoom level and mute state to native WebView2/WKWebView active tab whenever changed.
  useEffect(() => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) return;
    if (!ensuredNativeTabsRef.current.has(activeTab.id)) return;
    const clamped = Math.max(0.5, Math.min(2.0, zoomLevel));
    void shellBridge.browserExecScript?.({
      tabId: activeTab.id,
      script: `document.documentElement.style.zoom = ${JSON.stringify(clamped === 1 ? "" : String(clamped))};`,
    });
  }, [isNativeEngine, activeTab.id, activeTab.url, zoomLevel]);

  useEffect(() => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) return;
    if (!ensuredNativeTabsRef.current.has(activeTab.id)) return;
    const mutedFlag = Boolean(activeTab.muted);
    void shellBridge.browserExecScript?.({
      tabId: activeTab.id,
      script: `document.querySelectorAll('audio,video').forEach(function(m){try{m.muted=${mutedFlag};}catch(e){}});`,
    });
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.muted]);

  // Periodic automatic two-level background tab sleep timer (respects AI leases, pinned, localhost & whitelist).
  useEffect(() => {
    const timer = window.setInterval(() => {
      const cfg = browserSettingsRef.current;
      if (!cfg.sleepEnabled) return;
      const now = Date.now();
      for (const [id, exp] of aiLeasesRef.current.entries()) {
        if (exp <= now) aiLeasesRef.current.delete(id);
      }
      const { toLightSleep, toDeepUnload } = selectTabsToAutoSleep(
        stateRef.current,
        cfg,
        now,
        aiLeasesRef.current,
      );
      for (const t of toLightSleep) {
        void handleSleepTab(t.id, "light");
      }
      for (const t of toDeepUnload) {
        void handleSleepTab(t.id, "deep");
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [handleSleepTab]);

  const handleOpenNewTab = useCallback(
    (url?: string, options?: { incognito?: boolean; forceNew?: boolean }) => {
      const fallbackUrl = browserSettingsRef.current.newTabHomeUrl?.trim() || BROWSER_NEW_TAB_URL;
      const resolvedUrl = url ? url : fallbackUrl;
      const { state: next, tabId } = openOrFocusBrowserTab(
        stateRef.current,
        resolvedUrl,
        options,
        isEn,
      );
      setState(next);
      const targetTab = next.tabs.find((t) => t.id === tabId);
      if (isNativeEngine && targetTab && !isNewTabUrl(targetTab.url)) {
        if (!ensuredNativeTabsRef.current.has(tabId)) {
          ensuredNativeTabsRef.current.add(tabId);
          void shellBridge.browserEnsureTab?.({
            tabId,
            url: targetTab.url,
            incognito: Boolean(targetTab.incognito),
          });
        }
      }
    },
    [isEn, isNativeEngine],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const { state: next, closedTab } = closeBrowserTab(stateRef.current, tabId, isEn);
      setState(next);
      if (closedTab && isNativeEngine) {
        ensuredNativeTabsRef.current.delete(closedTab.id);
        void shellBridge.browserCloseTab?.(closedTab.id);
      }
    },
    [isEn, isNativeEngine],
  );

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const { state: next, closedIds } = closeOtherBrowserTabs(stateRef.current, keepTabId);
      setState(next);
      if (isNativeEngine) {
        for (const id of closedIds) {
          ensuredNativeTabsRef.current.delete(id);
          void shellBridge.browserCloseTab?.(id);
        }
      }
    },
    [isNativeEngine],
  );

  const handleCloseRightTabs = useCallback(
    (tabId: string) => {
      const { state: next, closedIds } = closeTabsToRight(stateRef.current, tabId);
      setState(next);
      if (isNativeEngine) {
        for (const id of closedIds) {
          ensuredNativeTabsRef.current.delete(id);
          void shellBridge.browserCloseTab?.(id);
        }
      }
    },
    [isNativeEngine],
  );

  const handleDuplicateTab = useCallback(
    (tabId: string) => {
      const { state: next, duplicatedTabId } = duplicateBrowserTab(stateRef.current, tabId, isEn);
      if (!duplicatedTabId) return;
      setState(next);
      const target = next.tabs.find((t) => t.id === duplicatedTabId);
      if (isNativeEngine && target && !isNewTabUrl(target.url)) {
        ensuredNativeTabsRef.current.add(duplicatedTabId);
        void shellBridge.browserEnsureTab?.({
          tabId: duplicatedTabId,
          url: target.url,
          incognito: Boolean(target.incognito),
        });
      }
    },
    [isEn, isNativeEngine],
  );

  const handleToggleMuteTab = useCallback((tabId: string) => {
    setState((prev) => toggleMuteBrowserTab(prev, tabId));
  }, []);

  const handleCopyCleanUrl = useCallback(() => {
    const clean = stripTrackingParams(activeTab.url);
    if (!clean) return;
    void navigator.clipboard?.writeText(clean).then(() => {
      setCopiedCleanUrl(true);
      window.setTimeout(() => setCopiedCleanUrl(false), 1500);
    });
  }, [activeTab.url]);

  const handleCiteCurrentPage = useCallback(() => {
    if (!onCiteToPartnerRef.current || isNewTabUrl(activeTab.url)) return;
    const clean = stripTrackingParams(activeTab.url);
    const label = (activeTab.title || clean).trim();
    onCiteToPartnerRef.current({
      text: `[${label}](${clean})`,
    });
  }, [activeTab.title, activeTab.url]);

  const currentBookmarked = useMemo(
    () => isUrlBookmarked(bookmarks, activeTab.url),
    [bookmarks, activeTab.url],
  );

  const handleToggleCurrentBookmark = useCallback(() => {
    if (isNewTabUrl(activeTab.url)) return;
    setBookmarks((prev) =>
      toggleBrowserBookmark(prev, activeTab.url, activeTab.title).list,
    );
  }, [activeTab.url, activeTab.title]);

  const handleStashScope = useCallback(
    (scope: "current" | "background" | "right", category: string) => {
      const curState = stateRef.current;
      const curIdx = curState.tabs.findIndex((t) => t.id === curState.activeTabId);
      const targets = curState.tabs.filter((t, idx) => {
        if (isNewTabUrl(t.url) || t.incognito) return false;
        if (scope === "current") return t.id === curState.activeTabId;
        if (t.pinned) return false;
        if (scope === "right") return curIdx >= 0 && idx > curIdx;
        return t.id !== curState.activeTabId;
      });
      if (targets.length === 0) return;
      setStashState((prev) =>
        stashTabsIntoCategory(
          prev,
          targets.map((t) => ({ url: t.url, title: t.title })),
          category,
        ).state,
      );
      let nextState = curState;
      const closedIds: string[] = [];
      for (const t of targets) {
        const res = closeBrowserTab(nextState, t.id, isEn);
        nextState = res.state;
        if (res.closedTab) closedIds.push(res.closedTab.id);
      }
      setState(nextState);
      if (isNativeEngine) {
        for (const id of closedIds) {
          ensuredNativeTabsRef.current.delete(id);
          void shellBridge.browserCloseTab?.(id);
        }
      }
    },
    [isEn, isNativeEngine],
  );

  const omniboxSuggestions = useMemo(
    () =>
      omniboxOpen
        ? buildOmniboxSuggestions({
            query: inputVal,
            tabs: state.tabs,
            bookmarks,
            history: historyEntries,
            limit: 8,
          })
        : [],
    [omniboxOpen, inputVal, state.tabs, bookmarks, historyEntries],
  );

  const handleSelectOmniboxSuggestion = useCallback(
    (s: OmniboxSuggestion) => {
      setOmniboxOpen(false);
      setOmniboxIdx(-1);
      if (s.kind === "tab" && s.tabId) {
        setState((prev) => selectBrowserTab(prev, s.tabId!));
      } else {
        navigateActiveTab(s.url);
      }
    },
    [navigateActiveTab],
  );

  const handleOpenReader = useCallback(async () => {
    setReaderOpen(true);
    setReaderLoading(true);
    setReaderArticle(null);
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) {
      setReaderLoading(false);
      return;
    }
    try {
      const res = await shellBridge.browserExecScript?.({
        tabId: activeTab.id,
        script: `(function(){var root=document.querySelector('article,main,[role="main"]')||document.body;var text=(root&&root.innerText||'').replace(/\\n{3,}/g,'\\n\\n').trim().slice(0,30000);var meta=document.querySelector('meta[name="author"]');return JSON.stringify({title:document.title||location.href,url:location.href,byline:meta?meta.content:'',text:text});})()`,
      });
      const raw = typeof res === "string" ? res : (res as { result?: unknown } | null)?.result;
      if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw) as { title?: string; url?: string; byline?: string; text?: string };
        const title = parsed.title || activeTab.title || activeTab.url;
        const url = parsed.url || activeTab.url;
        const text = (parsed.text || "").trim();
        const markdown = `# ${title}\n\n> 来源：${url}${parsed.byline ? ` · ${parsed.byline}` : ""}\n\n${text}\n`;
        setReaderArticle({ title, url, byline: parsed.byline, text, markdown });
      }
    } catch {
      setReaderArticle(null);
    } finally {
      setReaderLoading(false);
    }
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.title]);

  const handleAnnotatePage = useCallback(async () => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url) || !onCiteToPartnerRef.current) return;
    try {
      const probeRes = await shellBridge.browserExecScript?.({
        tabId: activeTab.id,
        script: `(function(){var els=Array.from(document.querySelectorAll('h1,h2,button,a,input,[role="button"]')).slice(0,25).map(function(el){var r=el.getBoundingClientRect();return {tag:el.tagName.toLowerCase(),text:(el.innerText||el.getAttribute('aria-label')||'').trim().slice(0,40),x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}});return JSON.stringify({title:document.title,url:location.href,vw:innerWidth,vh:innerHeight,elements:els});})()`,
      });
      const probeStr = typeof probeRes === "string" ? probeRes : (probeRes as { result?: unknown } | null)?.result;
      const summary = typeof probeStr === "string" ? probeStr.slice(0, 2000) : "";
      onCiteToPartnerRef.current({
        text: isEn
          ? `Page Annotation Context: ${activeTab.title || activeTab.url}\n${activeTab.url}\n\`\`\`json\n${summary}\n\`\`\``
          : `页面标注与 DOM 元素上下文：${activeTab.title || activeTab.url}\n${activeTab.url}\n\`\`\`json\n${summary}\n\`\`\``,
      });
    } catch {
      // ignore probe failure
    }
  }, [isNativeEngine, isEn, activeTab.id, activeTab.url, activeTab.title]);

  const handleSendDebugPack = useCallback(async () => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url) || !onCiteToPartnerRef.current) return;
    try {
      const res = await shellBridge.browserExecScript?.({
        tabId: activeTab.id,
        script: `(function(){var logs=(window.__tedcubGetLogs?window.__tedcubGetLogs():[]);var failed=(performance.getEntriesByType?performance.getEntriesByType('resource').filter(function(r){return r.responseStatus>=400}).slice(-10).map(function(r){return r.responseStatus+' '+r.name}):[]);return JSON.stringify({url:location.href,title:document.title,ua:navigator.userAgent.slice(0,80),errors:Array.isArray(logs)?logs.slice(-15):[],failedRequests:failed});})()`,
      });
      const raw = typeof res === "string" ? res : (res as { result?: unknown } | null)?.result;
      const jsonText = typeof raw === "string" ? raw : "{}";
      onCiteToPartnerRef.current({
        text: isEn
          ? `Browser Debug Pack (${activeTab.title || activeTab.url}):\n\`\`\`json\n${jsonText.slice(0, 3500)}\n\`\`\``
          : `内置浏览器诊断体检包（${activeTab.title || activeTab.url}）：\n\`\`\`json\n${jsonText.slice(0, 3500)}\n\`\`\``,
      });
    } catch {
      // ignore script failure
    }
  }, [isNativeEngine, isEn, activeTab.id, activeTab.url, activeTab.title]);

  const handleRestoreBatchTabs = useCallback(
    (tabs: Array<{ url: string; title?: string }>) => {
      let next = stateRef.current;
      for (const t of tabs) {
        if (!t.url) continue;
        next = openOrFocusBrowserTab(
          next,
          t.url,
          { forceNew: false, background: true, title: t.title },
          isEn,
        ).state;
      }
      setState(next);
    },
    [isEn],
  );

  const handleBack = () => {
    if (isNativeEngine) {
      void shellBridge.browserAction?.({ tabId: activeTab.id, action: "back" });
      return;
    }
    setState(stepBrowserTabHistory(state, activeTab.id, -1, isEn).state);
  };

  const handleForward = () => {
    if (isNativeEngine) {
      void shellBridge.browserAction?.({ tabId: activeTab.id, action: "forward" });
      return;
    }
    setState(stepBrowserTabHistory(state, activeTab.id, 1, isEn).state);
  };

  const handleReloadOrStop = () => {
    if (isNativeEngine) {
      void shellBridge.browserAction?.({
        tabId: activeTab.id,
        action: activeTab.isLoading ? "stop" : "reload",
      });
      return;
    }
    setState((prev) => setBrowserTabLoading(prev, activeTab.id, true));
    setReloadNonces((prev) => ({ ...prev, [activeTab.id]: (prev[activeTab.id] || 0) + 1 }));
  };

  const loadCookieDomains = useCallback(
    async (incognito: boolean) => {
      if (!isNativeEngine) return;
      setCookieBusy(true);
      try {
        const list = (await shellBridge.browserListCookieDomains?.({ incognito })) || [];
        setCookieDomains(list);
      } catch {
        setCookieDomains([]);
      } finally {
        setCookieBusy(false);
      }
    },
    [isNativeEngine],
  );

  const toggleSitePopover = () => {
    const next = !sitePopoverOpen;
    setSitePopoverOpen(next);
    if (next) setDownloadsOpen(false);
    setCookieFeedback(null);
    if (next && isNativeEngine) {
      void loadCookieDomains(Boolean(activeTab.incognito));
    }
  };

  const toggleDownloadsPopover = useCallback(() => {
    setDownloadsOpen((prev) => {
      const next = !prev;
      if (next) {
        setSitePopoverOpen(false);
        setHasUnseenCompleteDownload(false);
        if (isNativeEngine) {
          void shellBridge.browserListDownloads?.().then((remote) => {
            if (!Array.isArray(remote)) return;
            setDownloads((cur) =>
              reconcileDownloadList(
                cur,
                remote,
                Date.now(),
                isEn ? "Download interrupted" : "下载已中断",
              ),
            );
          });
        }
      }
      return next;
    });
  }, [isNativeEngine, isEn]);

  const handleDownloadAction = useCallback(
    (id: string, action: NativeBrowserDownloadAction) => {
      if (action === "remove") {
        setDownloads((prev) => removeDownloadRecord(prev, id));
        if (isNativeEngine) {
          void shellBridge.browserControlDownload?.({ id, action: "remove" });
        }
        return;
      }
      if (!isNativeEngine) return;
      void shellBridge.browserControlDownload?.({ id, action }).then((ok) => {
        if (!ok) {
          showDownloadFeedback(
            action === "open"
              ? isEn
                ? "Failed to open file (it may have been moved or deleted)."
                : "打开文件失败（文件可能已被移动或删除）。"
              : action === "reveal"
                ? isEn
                  ? "Failed to reveal file in folder."
                  : "定位文件失败，请确认文件仍存在。"
                : isEn
                  ? "Action failed."
                  : "操作失败，任务状态可能已变化。",
            "error",
          );
        }
      });
    },
    [isNativeEngine, isEn, showDownloadFeedback],
  );

  const handleStartDownload = useCallback(
    async (url: string): Promise<{ ok: boolean; error?: string }> => {
      if (!isNativeEngine || !shellBridge.browserStartDownload) {
        return {
          ok: false,
          error: isEn
            ? "Native download requires desktop shell."
            : "当前环境不支持原生新建下载。",
        };
      }
      const res = await shellBridge.browserStartDownload({
        tabId: activeTabIdRef.current,
        url,
        incognito: Boolean(
          stateRef.current.tabs.find((t) => t.id === activeTabIdRef.current)?.incognito,
        ),
      });
      if (res.ok) {
        showDownloadFeedback(
          isEn ? "Download started" : "已开始下载任务",
          "ok",
        );
      }
      return res;
    },
    [isNativeEngine, isEn, showDownloadFeedback],
  );

  const handleRetryDownload = useCallback(
    (item: BrowserDownloadRecord) => {
      void handleStartDownload(item.url).then((res) => {
        if (!res.ok) {
          showDownloadFeedback(
            res.error || (isEn ? "Retry failed." : "重新下载失败。"),
            "error",
          );
        }
      });
    },
    [handleStartDownload, isEn, showDownloadFeedback],
  );

  const handleClearFinishedDownloads = useCallback(() => {
    setDownloads((prev) => clearFinishedDownloads(prev));
    if (isNativeEngine) {
      void shellBridge.browserControlDownload?.({ id: "", action: "clear" });
    }
  }, [isNativeEngine]);

  const handleOpenDownloadsFolder = useCallback(() => {
    if (!isNativeEngine) return;
    void shellBridge.browserControlDownload?.({ id: "", action: "reveal" }).then(async (ok) => {
      if (ok) return;
      const configuredDir = browserSettingsRef.current.downloadDir?.trim();
      if (configuredDir && shellBridge.revealInFileManager) {
        const fallbackOk = await shellBridge.revealInFileManager(configuredDir);
        if (fallbackOk) return;
      }
      showDownloadFeedback(
        isEn ? "Failed to open downloads folder." : "打开下载目录失败。",
        "error",
      );
    });
  }, [isNativeEngine, isEn, showDownloadFeedback]);

  // Auto-refresh cookie domain stats when navigating to X/GitHub so login hints stay accurate
  useEffect(() => {
    if (!isNativeEngine) return;
    const dom = extractDomainFromUrl(activeTab.url);
    if (!dom) return;
    if (
      dom === "x.com" ||
      dom.endsWith(".x.com") ||
      dom === "twitter.com" ||
      dom === "github.com" ||
      dom.endsWith(".github.com")
    ) {
      void loadCookieDomains(Boolean(activeTab.incognito));
    }
  }, [isNativeEngine, activeTab.url, activeTab.incognito, loadCookieDomains]);

  const handleBridgeOpenOrNavigate = useCallback(
    (opts: {
      tabId?: string;
      url: string;
      incognito?: boolean;
      createNew?: boolean;
      background?: boolean;
    }): string => {
      const normalized = normalizeBrowserInput(opts.url);
      if (opts.createNew || !opts.tabId) {
        const prevActive = stateRef.current.activeTabId;
        const { state: next, tabId } = openOrFocusBrowserTab(
          stateRef.current,
          normalized,
          { incognito: opts.incognito, forceNew: opts.createNew },
          isEn,
        );
        const finalState =
          opts.background && prevActive && prevActive !== tabId
            ? { ...next, activeTabId: prevActive }
            : next;
        setState(finalState);
        return tabId;
      }
      const targetId = opts.tabId;
      setState((prev) => navigateBrowserTab(prev, targetId, normalized, isEn));
      return targetId;
    },
    [isEn],
  );

  useBuiltinBrowserBridge({
    enabled: true,
    isNativeEngine,
    tabs: state.tabs,
    activeTabId: activeTab.id,
    ensuredNativeTabsRef,
    onOpenOrNavigateTab: handleBridgeOpenOrNavigate,
    onCloseTab: handleCloseTab,
    onSleepTab: handleSleepTab,
    onWakeTab: handleWakeTab,
    onFindInPage: handleFindInPage,
    onTouchAiLease: handleTouchAiLease,
    getSettings: () => browserSettingsRef.current,
  });

  const handleClearDomain = async (domain: string) => {
    if (!isNativeEngine || !domain) return;
    setCookieBusy(true);
    try {
      const removed =
        (await shellBridge.browserClearDomainData?.({
          domain,
          incognito: Boolean(activeTab.incognito),
        })) ?? 0;
      setCookieFeedbackTone("ok");
      setCookieFeedback(
        isEn
          ? `Cleared ${removed} cookie(s) for ${domain}`
          : `已清除 ${domain} 的 ${removed} 条 Cookie`,
      );
      await loadCookieDomains(Boolean(activeTab.incognito));
      if (extractDomainFromUrl(activeTab.url) === domain.replace(/^\./, "").toLowerCase()) {
        void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
      }
    } finally {
      setCookieBusy(false);
    }
  };

  const handleClearAllSiteData = async () => {
    if (!isNativeEngine) return;
    setCookieBusy(true);
    try {
      await shellBridge.browserClearAllData?.({ incognito: Boolean(activeTab.incognito) });
      setCookieDomains([]);
      setCookieFeedbackTone("ok");
      setCookieFeedback(
        isEn ? "All site data and cookies cleared." : "已清空当前内核的全部站点数据与 Cookie。",
      );
      if (!isNewTabUrl(activeTab.url)) {
        void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
      }
    } finally {
      setCookieBusy(false);
    }
  };

  const handleImportCookies = async ({
    cookies,
    autoReloadOrOpen,
  }: BrowserCookieImportActionOptions): Promise<boolean> => {
    if (!isNativeEngine || cookies.length === 0) return false;
    const incognito = Boolean(activeTab.incognito);
    const primaryUrl = inferPrimaryCookieUrl(cookies);
    setCookieBusy(true);
    try {
      // Ensure the target profile exists before importing when user starts from a blank New Tab.
      const hasEnsuredTabForProfile = stateRef.current.tabs.some(
        (t) => Boolean(t.incognito) === incognito && ensuredNativeTabsRef.current.has(t.id),
      );
      let preflightTabNavigated = false;
      if (!hasEnsuredTabForProfile && primaryUrl) {
        ensuredNativeTabsRef.current.add(activeTab.id);
        await shellBridge.browserEnsureTab?.({
          tabId: activeTab.id,
          url: primaryUrl,
          incognito,
        });
        preflightTabNavigated = true;
      }

      const res = await shellBridge.browserImportCookies?.({
        cookies: cookies.map((c) => ({
          name: c.name,
          value: c.value,
          domain: c.domain,
          path: c.path,
          expires: c.expires,
          isSession: c.expires === null,
          secure: c.secure,
          httpOnly: c.httpOnly,
          sameSite: c.sameSite,
          hostOnly: c.hostOnly,
        })),
        incognito,
      });

      const imported = res?.imported ?? 0;
      const failed = res?.failed ?? 0;
      const errs = res?.errors || [];

      if (imported === 0 && errs.length > 0) {
        setCookieFeedbackTone("error");
        setCookieFeedback(
          isEn
            ? `Import failed: ${errs[0]}`
            : `导入失败：${errs[0]}`,
        );
        return false;
      }

      setCookieFeedbackTone(failed > 0 && imported === 0 ? "error" : "ok");
      setCookieFeedback(
        isEn
          ? `Imported ${imported} cookie(s)${failed > 0 ? `, ${failed} failed` : ""}.`
          : `已导入 ${imported} 条 Cookie${failed > 0 ? `，失败 ${failed} 条` : ""}。`,
      );
      await loadCookieDomains(incognito);

      if (autoReloadOrOpen && imported > 0) {
        const curHost = extractDomainFromUrl(activeTab.url);
        const matchesCurrent =
          curHost !== null &&
          cookies.some((c) => {
            const ch = c.domain.replace(/^\./, "").toLowerCase();
            return curHost === ch || curHost.endsWith(`.${ch}`);
          });
        if (preflightTabNavigated && primaryUrl) {
          setState((prev) => navigateBrowserTab(prev, activeTab.id, primaryUrl, isEn));
          void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
          setSitePopoverOpen(false);
        } else if (matchesCurrent) {
          void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
          setSitePopoverOpen(false);
        } else if (primaryUrl && isNewTabUrl(activeTab.url)) {
          navigateActiveTab(primaryUrl);
          setSitePopoverOpen(false);
        } else if (primaryUrl) {
          handleOpenNewTab(primaryUrl, { incognito, forceNew: false });
          setSitePopoverOpen(false);
        }
      } else if (preflightTabNavigated && primaryUrl) {
        setState((prev) => navigateBrowserTab(prev, activeTab.id, primaryUrl, isEn));
      }
      return imported > 0;
    } catch (err) {
      setCookieFeedbackTone("error");
      setCookieFeedback(
        isEn
          ? `Import error: ${err instanceof Error ? err.message : String(err)}`
          : `导入异常：${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    } finally {
      setCookieBusy(false);
    }
  };

  const handleExportCookies = async ({
    domain,
    format,
    mode,
  }: {
    domain?: string;
    format: "json" | "netscape";
    mode: "download" | "copy";
  }): Promise<boolean> => {
    if (!isNativeEngine) return false;
    setCookieBusy(true);
    try {
      const records =
        (await shellBridge.browserExportCookies?.({
          domain,
          incognito: Boolean(activeTab.incognito),
        })) || [];
      if (records.length === 0) {
        setCookieFeedbackTone("error");
        setCookieFeedback(
          isEn ? "No cookies available to export." : "当前范围内没有可导出的 Cookie。",
        );
        return false;
      }
      const text =
        format === "json"
          ? formatCookiesAsJson(records)
          : formatCookiesAsNetscape(records);
      if (mode === "copy") {
        await navigator.clipboard.writeText(text);
        setCookieFeedbackTone("ok");
        setCookieFeedback(
          isEn
            ? `Copied ${records.length} cookie(s) as JSON.`
            : `已复制 ${records.length} 条 Cookie（JSON）。`,
        );
        return true;
      }
      const blob = new Blob([text], {
        type: format === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const label = domain ? domain.replace(/[^a-z0-9.-]/gi, "_") : "all";
      a.href = url;
      a.download = format === "json" ? `cookies-${label}.json` : `cookies-${label}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setCookieFeedbackTone("ok");
      setCookieFeedback(
        isEn
          ? `Exported ${records.length} cookie(s) to ${a.download}.`
          : `已导出 ${records.length} 条 Cookie 至 ${a.download}。`,
      );
      return true;
    } catch (err) {
      setCookieFeedbackTone("error");
      setCookieFeedback(
        isEn
          ? `Export failed: ${err instanceof Error ? err.message : String(err)}`
          : `导出失败：${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    } finally {
      setCookieBusy(false);
    }
  };

  const currentDomain = extractDomainFromUrl(activeTab.url);
  const filteredCookieDomains = useMemo(() => {
    const q = cookieFilter.trim().toLowerCase();
    if (!q) return cookieDomains;
    return cookieDomains.filter((item) => item.domain.toLowerCase().includes(q));
  }, [cookieDomains, cookieFilter]);

  const currentDomainCookieCount = useMemo(() => {
    if (!currentDomain) return 0;
    return cookieDomains
      .filter((d) => {
        const clean = d.domain.replace(/^\./, "").toLowerCase();
        return currentDomain === clean || currentDomain.endsWith(`.${clean}`);
      })
      .reduce((sum, d) => sum + d.cookieCount, 0);
  }, [cookieDomains, currentDomain]);

  const pinnedTabs = useMemo(() => state.tabs.filter((t) => t.pinned), [state.tabs]);
  const regularTabs = useMemo(() => state.tabs.filter((t) => !t.pinned), [state.tabs]);

  const isBlankTab = isNewTabUrl(activeTab.url);
  const canBack = Boolean(activeTab.canGoBack);
  const canForward = Boolean(activeTab.canGoForward);
  const activeIsLocal = isLocalOriginUrl(activeTab.url);
  const shouldUseProxy = !isNativeEngine && useProxy && !activeIsLocal && !isBlankTab;
  const showGitHubProxyHint = shouldUseProxy && isGitHubRepoLikeUrl(activeTab.url);
  const contextMenuTab = contextMenu
    ? state.tabs.find((t) => t.id === contextMenu.tabId) || null
    : null;

  const pausedReasonText = useMemo(() => {
    if (nativeShouldShow) {
      return isEn ? "Native WebView attached…" : "原生浏览器视图已挂载…";
    }
    if (sitePopoverOpen) {
      return isEn ? "Paused while Site Data panel is open" : "站点数据面板打开期间已暂停显示原生视图";
    }
    if (historyOpen) {
      return isEn ? "Paused while History panel is open" : "历史记录面板打开期间已暂停显示原生视图";
    }
    if (bookmarksOpen) {
      return isEn ? "Paused while Bookmarks panel is open" : "收藏管理面板打开期间已暂停显示原生视图";
    }
    if (tabManagerOpen) {
      return isEn ? "Paused while Tab Manager is open" : "标签页管理面板打开期间已暂停显示原生视图";
    }
    if (downloadsOpen) {
      return isEn ? "Paused while Downloads panel is open" : "下载管理面板打开期间已暂停显示原生视图";
    }
    if (quickSearchOpen) {
      return isEn ? "Paused while Quick Search is open" : "快捷搜索面板打开期间已暂停显示原生视图";
    }
    if (contextMenu) {
      return isEn ? "Paused while tab menu is open" : "标签菜单打开期间已暂停显示原生视图";
    }
    if (modalOpen) {
      return isEn ? "Paused while modal dialog is open" : "弹窗打开期间已自动隐藏原生视图";
    }
    if (paneAnimating) {
      return isEn ? "Adjusting pane layout…" : "正在调整窗口布局…";
    }
    if (occluded) {
      return isEn ? "Right pane hidden" : "右侧栏已收起";
    }
    return isEn ? "Native view paused" : "原生视图已暂停";
  }, [nativeShouldShow, sitePopoverOpen, downloadsOpen, quickSearchOpen, contextMenu, modalOpen, paneAnimating, occluded, isEn]);

  const handleSelectTab = useCallback(
    (tabId: string) => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      const wasSleeping = Boolean(target && (target.sleepLevel || "awake") !== "awake");
      setState((prev) => selectBrowserTab(prev, tabId));
      if (target && isNativeEngine && !isNewTabUrl(target.url)) {
        if (wasSleeping) {
          void wakeAndResyncNativeTab(tabId, target);
        } else {
          scheduleForcedNativeResync();
        }
      }
    },
    [isNativeEngine, scheduleForcedNativeResync, wakeAndResyncNativeTab],
  );

  // Scoped browser shortcuts when focus is inside the browser pane (and pane is visible).
  useEffect(() => {
    if (occluded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootContainerRef.current;
      if (!root) return;
      const targetEl = e.target as Node | null;
      const insideBrowser = Boolean(targetEl && root.contains(targetEl));
      if (!insideBrowser) return;

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) {
        if (e.key === "Escape" && findOpen) {
          setFindOpen(false);
        }
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "a" && e.shiftKey) {
        e.preventDefault();
        setTabSearchOpen((v) => !v);
      } else if (key === "t" && e.shiftKey) {
        e.preventDefault();
        handleReopenLastClosed();
      } else if (key === "t" && !e.shiftKey) {
        e.preventDefault();
        handleOpenNewTab();
      } else if (key === "w" && !e.shiftKey) {
        if (!activeTab.pinned) {
          e.preventDefault();
          handleCloseTab(activeTab.id);
        }
      } else if (key === "l") {
        e.preventDefault();
        addressInputRef.current?.focus();
        addressInputRef.current?.select();
      } else if (key === "r" && !e.shiftKey) {
        if (!isNewTabUrl(activeTab.url)) {
          e.preventDefault();
          handleReloadTabById(activeTab.id);
        }
      } else if (key === "j" && !e.shiftKey) {
        e.preventDefault();
        toggleDownloadsPopover();
      } else if (key === "f" && !e.shiftKey) {
        if (isNativeEngine && !isNewTabUrl(activeTab.url)) {
          e.preventDefault();
          setFindOpen(true);
          window.setTimeout(() => findInputRef.current?.focus(), 0);
        }
      } else if (key === "=" || key === "+") {
        e.preventDefault();
        setZoomLevel((z) => {
          const next = Math.min(2.0, Math.round((z + 0.1) * 10) / 10);
          setDomainZoom(extractDomainFromUrl(activeTab.url), next);
          return next;
        });
      } else if (key === "-") {
        e.preventDefault();
        setZoomLevel((z) => {
          const next = Math.max(0.5, Math.round((z - 0.1) * 10) / 10);
          setDomainZoom(extractDomainFromUrl(activeTab.url), next);
          return next;
        });
      } else if (key === "0") {
        e.preventDefault();
        clearDomainZoom(extractDomainFromUrl(activeTab.url));
        setZoomLevel(browserSettingsRef.current.defaultZoom);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    occluded,
    findOpen,
    activeTab.id,
    activeTab.pinned,
    activeTab.url,
    isNativeEngine,
    handleOpenNewTab,
    handleCloseTab,
    handleReopenLastClosed,
    handleReloadTabById,
    toggleDownloadsPopover,
  ]);

  return (
    <div
      ref={rootContainerRef}
      tabIndex={-1}
      className="relative flex h-full w-full flex-col overflow-hidden bg-slate-100/75 outline-none"
    >
      {/* Navigation & Address Bar */}
      <div
        className={`relative z-20 flex shrink-0 items-center gap-1.5 border-b px-2.5 py-1.5 text-[11.5px] ${
          activeTab.incognito
            ? "border-slate-700 bg-slate-800 text-slate-100"
            : "border-slate-200/80 bg-white text-slate-700"
        }`}
      >
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!canBack}
            onClick={handleBack}
            className={`rounded-md p-1 disabled:opacity-30 ${
              activeTab.incognito ? "text-slate-200 hover:bg-slate-700" : "text-slate-600 hover:bg-slate-100"
            }`}
            title={isEn ? "Back" : "后退"}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canForward}
            onClick={handleForward}
            className={`rounded-md p-1 disabled:opacity-30 ${
              activeTab.incognito ? "text-slate-200 hover:bg-slate-700" : "text-slate-600 hover:bg-slate-100"
            }`}
            title={isEn ? "Forward" : "前进"}
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={isBlankTab}
            onClick={handleReloadOrStop}
            className={`rounded-md p-1 disabled:opacity-30 ${
              activeTab.incognito ? "text-slate-200 hover:bg-slate-700" : "text-slate-600 hover:bg-slate-100"
            }`}
            title={
              isNativeEngine && activeTab.isLoading
                ? isEn
                  ? "Stop loading"
                  : "停止加载"
                : isEn
                  ? "Reload"
                  : "刷新"
            }
          >
            {isNativeEngine && activeTab.isLoading ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  activeTab.isLoading && !isBlankTab ? "animate-spin text-emerald-500" : ""
                }`}
              />
            )}
          </button>
        </div>

        <BrowserSiteDataPopover
          open={sitePopoverOpen}
          isEn={isEn}
          isNativeEngine={isNativeEngine}
          incognito={Boolean(activeTab.incognito)}
          shouldUseProxy={shouldUseProxy}
          currentDomain={currentDomain || ""}
          currentDomainCookieCount={currentDomainCookieCount}
          cookieDomains={cookieDomains}
          filteredCookieDomains={filteredCookieDomains}
          cookieFilter={cookieFilter}
          cookieBusy={cookieBusy}
          cookieFeedback={cookieFeedback}
          cookieFeedbackTone={cookieFeedbackTone}
          popoverRef={popoverRef}
          onToggle={toggleSitePopover}
          onClose={() => setSitePopoverOpen(false)}
          onChangeFilter={setCookieFilter}
          onRefreshDomains={() => void loadCookieDomains(Boolean(activeTab.incognito))}
          onClearDomain={(domain) => void handleClearDomain(domain)}
          onClearAllSiteData={() => void handleClearAllSiteData()}
          onOpenIncognitoTab={() =>
            handleOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true })
          }
          onImportCookies={handleImportCookies}
          onExportCookies={handleExportCookies}
        />

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (omniboxOpen && omniboxIdx >= 0 && omniboxSuggestions[omniboxIdx]) {
              handleSelectOmniboxSuggestion(omniboxSuggestions[omniboxIdx]);
              return;
            }
            setOmniboxOpen(false);
            navigateActiveTab(inputVal);
          }}
          className={`relative flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1 ${
            activeTab.incognito
              ? "border-slate-600 bg-slate-900/60 focus-within:border-amber-400/70"
              : "border-slate-200 bg-slate-50/80 focus-within:border-slate-400 focus-within:bg-white"
          }`}
        >
          <input
            ref={addressInputRef}
            type="text"
            value={inputVal}
            onChange={(e) => {
              setInputVal(e.target.value);
              setOmniboxOpen(true);
              setOmniboxIdx(-1);
            }}
            onFocus={(e) => {
              e.currentTarget.select();
              setOmniboxOpen(true);
            }}
            onBlur={() => {
              window.setTimeout(() => setOmniboxOpen(false), 120);
            }}
            onKeyDown={(e) => {
              if (!omniboxOpen || omniboxSuggestions.length === 0) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOmniboxIdx((i) => Math.min(omniboxSuggestions.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setOmniboxIdx((i) => Math.max(-1, i - 1));
              } else if (e.key === "Escape") {
                setOmniboxOpen(false);
              }
            }}
            placeholder={
              isEn
                ? "Enter URL, localhost:5173, or search…"
                : "输入网址、localhost:5173 或关键词回车…"
            }
            className={`min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none ${
              activeTab.incognito ? "text-slate-100 placeholder:text-slate-400" : "text-slate-800"
            }`}
          />
          {!isBlankTab && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={handleToggleCurrentBookmark}
                title={
                  currentBookmarked
                    ? isEn
                      ? "Remove bookmark"
                      : "取消收藏当前页"
                    : isEn
                      ? "Bookmark this page"
                      : "收藏当前页"
                }
                className={`rounded p-0.5 transition ${
                  currentBookmarked
                    ? "text-amber-500 hover:bg-amber-50"
                    : activeTab.incognito
                      ? "text-slate-400 hover:bg-slate-700 hover:text-amber-300"
                      : "text-slate-400 hover:bg-slate-200/70 hover:text-amber-600"
                }`}
              >
                <Star className={`h-3 w-3 ${currentBookmarked ? "fill-amber-400" : ""}`} />
              </button>
              <button
                type="button"
                onClick={handleCopyCleanUrl}
                title={isEn ? "Copy clean URL (strip tracking params)" : "复制纯净链接（自动去除 utm_* 等追踪参数）"}
                className={`rounded p-0.5 transition ${
                  copiedCleanUrl
                    ? "text-emerald-600"
                    : activeTab.incognito
                      ? "text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                      : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                }`}
              >
                {copiedCleanUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              </button>
              {onCiteToPartner && (
                <button
                  type="button"
                  onClick={handleCiteCurrentPage}
                  title={isEn ? "Cite page title & URL to chat" : "一键引用当前页标题与链接到对话输入框"}
                  className={`rounded p-0.5 transition ${
                    activeTab.incognito
                      ? "text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                      : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
                  }`}
                >
                  <Quote className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
          <BrowserOmniboxDropdown
            open={omniboxOpen}
            isEn={isEn}
            suggestions={omniboxSuggestions}
            activeIndex={omniboxIdx}
            onSelect={handleSelectOmniboxSuggestion}
            onHover={setOmniboxIdx}
          />
        </form>

        {!isNativeEngine && (
          <button
            type="button"
            onClick={() => setUseProxy((v) => !v)}
            title={
              useProxy
                ? isEn
                  ? "Embed proxy ON (strips frame-blocking headers)"
                  : "防白屏代理已开启（绕过禁止嵌入头）"
                : isEn
                  ? "Direct mode (switch back to Embed Proxy if blocked/blank)"
                  : "直连模式（如遇禁止嵌入或白屏请切回防白屏代理）"
            }
            className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
              useProxy
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
            }`}
          >
            <span>{useProxy ? (isEn ? "Embed Proxy" : "防白屏代理") : isEn ? "Direct" : "直连"}</span>
          </button>
        )}

        {isNativeEngine && !isBlankTab && (
          <button
            type="button"
            onClick={() =>
              void shellBridge.browserAction?.({ tabId: activeTab.id, action: "devtools" })
            }
            title={isEn ? "Open DevTools" : "打开开发者工具 (DevTools)"}
            className={`rounded-md p-1 transition ${
              activeTab.incognito
                ? "text-slate-300 hover:bg-slate-700 hover:text-white"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
          </button>
        )}

        {!isBlankTab && (
          <a
            href={activeTab.url}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
              activeTab.incognito
                ? "border-slate-600 bg-slate-700/70 text-slate-100 hover:bg-slate-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-950"
            }`}
            title={isEn ? "Open in system external browser window" : "在外部系统浏览器中打开"}
          >
            <ExternalLink className="h-3 w-3" />
            <span className="hidden md:inline">{isEn ? "New Window" : "新窗口"}</span>
          </a>
        )}

        {state.tabs.length > 1 && (
          <button
            type="button"
            onClick={handleSleepAllBackground}
            title={
              isEn
                ? "Sleep all background tabs (free RAM)"
                : "休眠全部后台标签页（释放内存，保留登录态）"
            }
            aria-label={isEn ? "Sleep all background tabs" : "休眠全部后台标签页"}
            className={`rounded-md p-1 transition ${
              activeTab.incognito
                ? "text-slate-300 hover:bg-slate-700 hover:text-amber-300"
                : "text-slate-500 hover:bg-indigo-50 hover:text-indigo-600"
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
          </button>
        )}

        <BrowserTabManagerPopover
          open={tabManagerOpen}
          isEn={isEn}
          incognito={Boolean(activeTab.incognito)}
          stashState={stashState}
          popoverRef={tabManagerPopoverRef}
          onToggle={() => {
            setTabManagerOpen((v) => {
              const next = !v;
              if (next) {
                setSitePopoverOpen(false);
                setHistoryOpen(false);
                setBookmarksOpen(false);
                setDownloadsOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setTabManagerOpen(false)}
          onStashScope={handleStashScope}
          onRestoreUrl={(url, title) => handleOpenNewTab(url, { forceNew: false })}
          onRestoreBatch={handleRestoreBatchTabs}
          onRemoveStashed={(id) => setStashState((prev) => removeStashedTab(prev, id))}
          onClearCategory={(cat) => setStashState((prev) => clearStashedCategory(prev, cat))}
          onTakeSnapshot={(label) =>
            setStashState(
              (prev) =>
                takeTabSnapshot(
                  prev,
                  stateRef.current.tabs.map((t) => ({
                    url: t.url,
                    title: t.title,
                    pinned: t.pinned,
                  })),
                  label,
                ).state,
            )
          }
          onRemoveSnapshot={(id) => setStashState((prev) => removeTabSnapshot(prev, id))}
        />

        <BrowserHistoryPopover
          open={historyOpen}
          isEn={isEn}
          incognito={Boolean(activeTab.incognito)}
          entries={historyEntries}
          popoverRef={historyPopoverRef}
          onToggle={() => {
            setHistoryOpen((v) => {
              const next = !v;
              if (next) {
                setSitePopoverOpen(false);
                setDownloadsOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setHistoryOpen(false)}
          onOpenUrl={(url) =>
            handleOpenNewTab(url, { forceNew: false })
          }
          onRemoveEntry={(url) =>
            setHistoryEntries((prev) => removeBrowserHistoryEntry(prev, url))
          }
          onClearAll={() => setHistoryEntries([])}
        />

        <BrowserDownloadsPopover
          open={downloadsOpen}
          isEn={isEn}
          isNativeEngine={isNativeEngine}
          incognito={Boolean(activeTab.incognito)}
          downloads={downloads}
          hasUnseenComplete={hasUnseenCompleteDownload}
          feedback={downloadFeedback}
          feedbackTone={downloadFeedbackTone}
          popoverRef={downloadsPopoverRef}
          onToggle={toggleDownloadsPopover}
          onClose={() => setDownloadsOpen(false)}
          onAction={handleDownloadAction}
          onStartDownload={handleStartDownload}
          onRetryDownload={handleRetryDownload}
          onClearFinished={handleClearFinishedDownloads}
          onOpenDownloadsFolder={handleOpenDownloadsFolder}
          onOpenSettings={() => {
            setDownloadsOpen(false);
            window.dispatchEvent(
              new CustomEvent("tedcub:open-settings", { detail: { tab: "browser" } }),
            );
          }}
        />

        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("tedcub:open-settings", { detail: { tab: "browser" } }),
            )
          }
          title={
            isEn
              ? "Built-in Browser Settings (Tab sleep, search engine, AI guardrails)"
              : "内置浏览器设置（标签页休眠、搜索引擎、缩放与 AI 协作边界）"
          }
          aria-label={isEn ? "Built-in Browser Settings" : "内置浏览器设置"}
          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1 text-[10.5px] font-medium transition ${
            activeTab.incognito
              ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700 hover:text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{isEn ? "Settings" : "设置"}</span>
        </button>
      </div>

      <BrowserPartnerBar
        isEn={isEn}
        isNativeEngine={isNativeEngine}
        incognito={Boolean(activeTab.incognito)}
        tabId={activeTab.id}
        url={activeTab.url}
        title={activeTab.title || ""}
        isBlankTab={isBlankTab}
        currentDomain={currentDomain}
        currentDomainCookieCount={currentDomainCookieCount}
        onNavigate={navigateActiveTab}
        onOpenCookiePanel={() => {
          setSitePopoverOpen(true);
          setCookieFeedback(null);
          if (isNativeEngine) void loadCookieDomains(Boolean(activeTab.incognito));
        }}
        onCiteToPartner={onCiteToPartner}
        onQuickSearchOpenChange={setQuickSearchOpen}
        bookmarkCount={bookmarks.length}
        currentBookmarked={currentBookmarked}
        onOpenBookmarks={() => {
          setBookmarksOpen((v) => {
            const next = !v;
            if (next) {
              setSitePopoverOpen(false);
              setHistoryOpen(false);
              setTabManagerOpen(false);
              setDownloadsOpen(false);
            }
            return next;
          });
        }}
        onOpenReader={() => void handleOpenReader()}
        onAnnotatePage={() => void handleAnnotatePage()}
        onSendDebugPack={() => void handleSendDebugPack()}
      />

      <BrowserTabSearchModal
        open={tabSearchOpen}
        isEn={isEn}
        tabs={state.tabs}
        activeTabId={activeTab.id}
        onClose={() => setTabSearchOpen(false)}
        onSelectTab={handleSelectTab}
        onCloseTab={handleCloseTab}
      />

      <BrowserReaderOverlay
        open={readerOpen}
        isEn={isEn}
        article={readerArticle}
        loading={readerLoading}
        onClose={() => setReaderOpen(false)}
        onCiteMarkdown={
          onCiteToPartner
            ? (md, title) =>
                onCiteToPartner({
                  text: isEn
                    ? `Clipped article: ${title}\n\n${md.slice(0, 6000)}`
                    : `剪藏文章：${title}\n\n${md.slice(0, 6000)}`,
                })
            : undefined
        }
      />

      <BrowserBookmarksPopover
        open={bookmarksOpen}
        isEn={isEn}
        incognito={Boolean(activeTab.incognito)}
        currentUrl={isBlankTab ? "" : activeTab.url}
        currentTitle={activeTab.title || ""}
        bookmarks={bookmarks}
        onClose={() => setBookmarksOpen(false)}
        onOpenUrl={(url) => handleOpenNewTab(url, { forceNew: false })}
        onToggleCurrent={handleToggleCurrentBookmark}
        onUpdateMeta={(id, patch) =>
          setBookmarks((prev) => updateBrowserBookmarkMeta(prev, id, patch))
        }
        onRemove={(id) => setBookmarks((prev) => removeBrowserBookmark(prev, id))}
        onImportBookmarks={(nextList) => setBookmarks(nextList)}
        onCiteUrl={
          onCiteToPartner
            ? (url, title) => onCiteToPartner({ text: `[${title || url}](${url})` })
            : undefined
        }
      />

      {layoutMode === "horizontal" && (
        <BrowserHorizontalTabStrip
          tabs={state.tabs}
          activeTabId={activeTab.id}
          isEn={isEn}
          onSelectTab={handleSelectTab}
          onCloseTab={handleCloseTab}
          onOpenNewTab={handleOpenNewTab}
          onOpenContextMenu={setContextMenu}
          onChangeLayout={setLayoutMode}
        />
      )}

      {showGitHubProxyHint && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200/80 bg-amber-50/90 px-3 py-1 text-[10.5px] text-amber-800">
          <div className="flex min-w-0 items-center gap-1.5">
            <Info className="h-3 w-3 shrink-0 text-amber-600" />
            <span className="truncate">
              {isEn
                ? "Read-only proxy mode: GitHub sidebar widgets (Releases/Languages/Contributors) require native desktop engine or external browser."
                : "当前为只读防白屏代理：GitHub 右侧 Releases / Languages / Contributors 动态区块需桌面原生内核或外部浏览器加载。"}
            </span>
          </div>
          <a
            href={activeTab.url}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 font-medium text-amber-900 underline underline-offset-2 hover:text-amber-950"
          >
            {isEn ? "Open" : "外部打开"}
          </a>
        </div>
      )}

      <BrowserAiControlBanner
        activeTabId={activeTab.id}
        control={browserControl}
        isEn={isEn}
        onSelectTab={handleSelectTab}
        onTabControl={(tabId, action) => {
          void sendBrowserTabControl(tabId, action);
        }}
        onResolveApproval={(id, decision) => {
          void respondBrowserApproval(id, decision);
        }}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {layoutMode === "vertical" && (
          <BrowserVerticalTabSidebar
            tabs={state.tabs}
            pinnedTabs={pinnedTabs}
            regularTabs={regularTabs}
            activeTabId={activeTab.id}
            isEn={isEn}
            isNativeEngine={isNativeEngine}
            collapsed={verticalCollapsed}
            onToggleCollapsed={() => setVerticalCollapsed((v) => !v)}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
            onOpenNewTab={handleOpenNewTab}
            onOpenContextMenu={setContextMenu}
            onChangeLayout={setLayoutMode}
          />
        )}

        <div
          className={`relative min-w-0 flex-1 overflow-hidden ${
            isNativeEngine && !isBlankTab ? "p-0" : "p-1.5"
          }`}
          ref={viewportRef}
        >
          {activeTab.isLoading && !isBlankTab && (
            <div
              className={`pointer-events-none absolute z-10 h-0.5 overflow-hidden bg-emerald-100 ${
                isNativeEngine ? "top-0 right-0 left-0" : "top-1.5 right-1.5 left-1.5 rounded-full"
              }`}
            >
              <div className="h-full w-1/2 animate-pulse rounded-full bg-emerald-500/80" />
            </div>
          )}

          {isBlankTab ? (
            <BrowserNewTabView
              isEn={isEn}
              isNativeEngine={isNativeEngine}
              incognito={Boolean(activeTab.incognito)}
              query={newTabQuery}
              recentlyClosed={state.recentlyClosed}
              bookmarks={bookmarks}
              history={historyEntries}
              stashedCount={stashState.items.length}
              onChangeQuery={setNewTabQuery}
              onNavigate={navigateActiveTab}
              onOpenBookmarks={() => setBookmarksOpen(true)}
              onOpenTabManager={() => setTabManagerOpen(true)}
            />
          ) : isNativeEngine ? (
            <div className="flex h-full w-full items-center justify-center bg-white">
              {activeTab.error ? (
                <div className="max-w-sm space-y-3 px-4 text-center">
                  <div className="text-[13px] font-semibold text-rose-700">
                    {isEn ? "Failed to load page" : "页面加载失败"}
                  </div>
                  <div className="rounded-md bg-rose-50 px-2.5 py-1.5 font-mono text-[11px] text-rose-600">
                    {activeTab.error}
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleReloadOrStop}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800"
                    >
                      {isEn ? "Retry" : "重试"}
                    </button>
                    <a
                      href={activeTab.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {isEn ? "Open Externally" : "外部打开"}
                    </a>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <span className="text-[11px] text-slate-400">{pausedReasonText}</span>
                  {nativeShouldShow && (
                    <button
                      type="button"
                      onClick={() => void wakeAndResyncNativeTab(activeTab.id, activeTab)}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 shadow-2xs transition hover:bg-slate-50 hover:text-slate-900"
                    >
                      {isEn ? "Wake / Reattach View" : "唤醒 / 重挂载视图"}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            state.tabs.map((tab) => {
              const keepWarm = shouldKeepIframeTabWarm(tab, activeTab.id, state.tabs);
              if (!keepWarm) return null;
              const isTabLocal = isLocalOriginUrl(tab.url);
              const isTabSelf = isTedcubSelfOriginUrl(tab.url);
              const tabUseProxy = useProxy && !isTabLocal;
              const nonce = reloadNonces[tab.id] || 0;
              const src = tabUseProxy
                ? `/api/browser/proxy?url=${encodeURIComponent(tab.url)}&_r=${nonce}`
                : tab.url;
              const sandbox =
                tabUseProxy || isTabSelf
                  ? "allow-scripts allow-forms allow-popups"
                  : "allow-scripts allow-forms allow-popups allow-same-origin";
              return (
                <iframe
                  key={`${tab.id}:${src}`}
                  ref={(node) => {
                    iframeRefs.current[tab.id] = node;
                  }}
                  title={tab.title || "Tedcub Built-in Browser"}
                  src={src}
                  sandbox={sandbox}
                  onLoad={() => setState((prev) => setBrowserTabLoading(prev, tab.id, false))}
                  className={`h-full w-full rounded-lg border border-slate-200/80 bg-white shadow-xs ${
                    tab.id === activeTab.id ? "block" : "hidden"
                  }`}
                />
              );
            })
          )}
        </div>
      </div>

      {findOpen && isNativeEngine && !isBlankTab && (
        <div className="relative z-20 flex shrink-0 items-center gap-1.5 border-b border-slate-200/80 bg-indigo-50/80 px-2.5 py-1 text-[11px]">
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleFindInPage(findQuery, !e.shiftKey);
              } else if (e.key === "Escape") {
                setFindOpen(false);
              }
            }}
            placeholder={isEn ? "Find in page (Enter / Shift+Enter)…" : "页内查找（Enter 下一个 / Shift+Enter 上一个）…"}
            className="min-w-0 flex-1 rounded border border-indigo-200 bg-white px-2 py-0.5 text-[11px] outline-none focus:border-indigo-400"
          />
          <button
            type="button"
            onClick={() => void handleFindInPage(findQuery, false)}
            className="rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-slate-600 hover:bg-indigo-100"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => void handleFindInPage(findQuery, true)}
            className="rounded border border-indigo-200 bg-white px-1.5 py-0.5 text-slate-600 hover:bg-indigo-100"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={() => setFindOpen(false)}
            className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-indigo-100 hover:text-slate-800"
          >
            ×
          </button>
        </div>
      )}

      {contextMenu && contextMenuTab && (
        <BrowserTabContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          tab={contextMenuTab}
          isActive={contextMenuTab.id === activeTab.id}
          isEn={isEn}
          hasTabsToRight={
            state.tabs.findIndex((t) => t.id === contextMenuTab.id) < state.tabs.length - 1
          }
          onCloseMenu={() => setContextMenu(null)}
          onNewTab={() => handleOpenNewTab()}
          onReloadTab={handleReloadTabById}
          onDuplicateTab={handleDuplicateTab}
          onToggleMute={handleToggleMuteTab}
          onCopyUrl={handleCopyUrl}
          onTogglePin={(id) => setState((prev) => togglePinBrowserTab(prev, id))}
          onSleepTab={(id, level) => void handleSleepTab(id, level)}
          onSleepAllBackground={handleSleepAllBackground}
          onWakeTab={(id) => void handleWakeTab(id)}
          onCloseRight={handleCloseRightTabs}
          onCloseOthers={handleCloseOtherTabs}
          onCloseTab={handleCloseTab}
        />
      )}
    </div>
  );
}
