import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Code2,
  Cookie,
  ExternalLink,
  EyeOff,
  Globe,
  Info,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  shellBridge,
  type NativeBrowserCookieDomainItem,
  type NativeBrowserEventDetail,
} from "../shell-bridge";
import {
  BROWSER_NEW_TAB_URL,
  BROWSER_TABS_STORAGE_KEY,
  applyNativeBrowserEvent,
  closeBrowserTab,
  closeOtherBrowserTabs,
  deserializeBrowserTabsState,
  extractBrowserHostLabel,
  extractDomainFromUrl,
  isGitHubRepoLikeUrl,
  isLocalOriginUrl,
  isNewTabUrl,
  isTedcubSelfOriginUrl,
  navigateBrowserTab,
  normalizeBrowserInput,
  openOrFocusBrowserTab,
  selectBrowserTab,
  serializeBrowserTabsState,
  setBrowserTabLoading,
  shouldKeepIframeTabWarm,
  stepBrowserTabHistory,
  togglePinBrowserTab,
  type BrowserTabRecord,
  type BrowserTabsState,
} from "../utils/browser-tabs";

const BROWSER_LAYOUT_STORAGE_KEY = "tedcub.builtinBrowser.layout.v1";
const BROWSER_VTAB_COLLAPSED_KEY = "tedcub.builtinBrowser.vtabCollapsed.v1";

type BrowserTabLayoutMode = "vertical" | "horizontal";

export interface BrowserPaneTabProps {
  initialUrl?: string;
  openRequestKey?: string;
  isEn?: boolean;
  occluded?: boolean;
  onUrlChange?: (url: string, title?: string) => void;
}

const DEFAULT_SHORTCUTS = [
  { label: "GitHub 仓库", labelEn: "GitHub Repo", url: "https://github.com/DiXuanAoYi/tedcub_fix" },
  { label: "GitHub Actions", labelEn: "GitHub Actions", url: "https://github.com/DiXuanAoYi/tedcub_fix/actions" },
  { label: "MDN Web Docs", labelEn: "MDN Web Docs", url: "https://developer.mozilla.org" },
  { label: "本地开发服务", labelEn: "Localhost :5173", url: "http://localhost:5173" },
];

function hasVisibleModalOverlay(): boolean {
  if (typeof document === "undefined") return false;
  const dialogs = document.querySelectorAll('[role="dialog"], [aria-modal="true"]');
  for (const el of Array.from(dialogs)) {
    const html = el as HTMLElement;
    if (html.closest('[aria-hidden="true"]')) continue;
    const style = window.getComputedStyle(html);
    if (style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0") {
      const rect = html.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }
  }
  return false;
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
  // Vertical tabs are the default layout.
  return "vertical";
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
  onUrlChange,
}: BrowserPaneTabProps) {
  const isNativeEngine = useMemo(() => shellBridge.hasNativeBrowser?.() ?? false, []);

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
  const [useProxy, setUseProxy] = useState(true);
  const [reloadNonces, setReloadNonces] = useState<Record<string, number>>({});
  const [sitePopoverOpen, setSitePopoverOpen] = useState(false);
  const [cookieDomains, setCookieDomains] = useState<NativeBrowserCookieDomainItem[]>([]);
  const [cookieFilter, setCookieFilter] = useState("");
  const [cookieBusy, setCookieBusy] = useState(false);
  const [cookieFeedback, setCookieFeedback] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [docHidden, setDocHidden] = useState(
    () => typeof document !== "undefined" && document.visibilityState === "hidden",
  );

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const ensuredNativeTabsRef = useRef<Set<string>>(new Set());
  const lastHandledReqKeyRef = useRef<string | undefined>(openRequestKey);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activeTabIdRef = useRef(activeTab.id);
  activeTabIdRef.current = activeTab.id;
  const stateRef = useRef(state);
  stateRef.current = state;

  // Persist tab layout preferences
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

  // Persist non-incognito tabs & recently closed list
  useEffect(() => {
    try {
      window.localStorage.setItem(BROWSER_TABS_STORAGE_KEY, serializeBrowserTabsState(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state.tabs, state.activeTabId, state.recentlyClosed]);

  // Keep address bar synced with active tab URL
  useEffect(() => {
    setInputVal(isNewTabUrl(activeTab.url) ? "" : activeTab.url);
    onUrlChange?.(activeTab.url, activeTab.title);
  }, [activeTab.id, activeTab.url]);

  // Handle external link clicks from chat / right pane without overwriting existing tabs
  useEffect(() => {
    if (!openRequestKey || openRequestKey === lastHandledReqKeyRef.current) return;
    lastHandledReqKeyRef.current = openRequestKey;
    if (!initialUrl || isNewTabUrl(initialUrl)) return;
    setState((prev) => openOrFocusBrowserTab(prev, initialUrl, undefined, isEn).state);
  }, [openRequestKey, initialUrl, isEn]);

  // Close popovers/menus on outside click or Escape
  useEffect(() => {
    if (!sitePopoverOpen && !contextMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (sitePopoverOpen && popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSitePopoverOpen(false);
      }
      if (contextMenu) {
        setContextMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSitePopoverOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [sitePopoverOpen, contextMenu]);

  // Detect modal overlays & tab visibility so native WebView2 yields cleanly (no airspace overlap)
  useEffect(() => {
    if (!isNativeEngine) return;
    const checkModal = () => setModalOpen(hasVisibleModalOverlay());
    checkModal();
    const mo = new MutationObserver(checkModal);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "aria-hidden", "role", "style", "class"],
    });
    const onVis = () => setDocHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onVis);
    return () => {
      mo.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [isNativeEngine]);

  // Listen to native WebView2/WKWebView events
  useEffect(() => {
    if (!isNativeEngine) return;
    const onNativeEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeBrowserEventDetail>).detail;
      if (!detail || !detail.tabId) return;
      setState((prev) => applyNativeBrowserEvent(prev, detail, isEn));
    };
    window.addEventListener("tedcub:native-browser-event", onNativeEvent);
    return () => window.removeEventListener("tedcub:native-browser-event", onNativeEvent);
  }, [isNativeEngine, isEn]);

  // Ensure active native tab exists & navigate when needed
  useEffect(() => {
    if (!isNativeEngine) return;
    if (isNewTabUrl(activeTab.url)) return;
    const tabId = activeTab.id;
    if (!ensuredNativeTabsRef.current.has(tabId)) {
      ensuredNativeTabsRef.current.add(tabId);
      void shellBridge.browserEnsureTab?.({
        tabId,
        url: activeTab.url,
        incognito: Boolean(activeTab.incognito),
      });
    }
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.incognito]);

  // Sync native WebView2/WKWebView bounds & visibility
  const nativeShouldShow =
    isNativeEngine &&
    !occluded &&
    !modalOpen &&
    !docHidden &&
    !sitePopoverOpen &&
    !contextMenu &&
    !isNewTabUrl(activeTab.url);

  const syncNativeViewport = useCallback(() => {
    if (!isNativeEngine) return;
    const el = viewportRef.current;
    if (!el || !nativeShouldShow) {
      void shellBridge.browserSyncState?.({
        visible: false,
        activeTabId: null,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
      });
      return;
    }
    const rect = el.getBoundingClientRect();
    const visible = rect.width >= 20 && rect.height >= 20;
    void shellBridge.browserSyncState?.({
      visible,
      activeTabId: visible ? activeTabIdRef.current : null,
      bounds: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
    });
  }, [isNativeEngine, nativeShouldShow]);

  useEffect(() => {
    if (!isNativeEngine) return;
    let rafId = 0;
    const scheduleSync = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncNativeViewport);
    };
    scheduleSync();
    const el = viewportRef.current;
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleSync) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", scheduleSync);
    window.addEventListener("scroll", scheduleSync, true);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", scheduleSync);
      window.removeEventListener("scroll", scheduleSync, true);
    };
  }, [isNativeEngine, syncNativeViewport, activeTab.id, activeTab.url, layoutMode, verticalCollapsed]);

  // Always hide native child WebView when component unmounts
  useEffect(() => {
    if (!isNativeEngine) return;
    return () => {
      void shellBridge.browserSetVisible?.(false);
    };
  }, [isNativeEngine]);

  // Handle iframe navigation postMessage in fallback proxy mode
  useEffect(() => {
    if (isNativeEngine) return;
    const onMessage = (ev: MessageEvent) => {
      const entries = Object.entries(iframeRefs.current);
      const matched = entries.find(
        ([, frame]) => frame?.contentWindow && ev.source === frame.contentWindow,
      );
      if (!matched) return;
      const [sourceTabId] = matched;
      if (ev.data && ev.data.type === "tedcub:browser-navigate" && typeof ev.data.url === "string") {
        try {
          const parsed = new URL(ev.data.url);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
          if (isLocalOriginUrl(ev.data.url) || isTedcubSelfOriginUrl(ev.data.url)) return;
        } catch {
          return;
        }
        setState((prev) => navigateBrowserTab(prev, sourceTabId, ev.data.url, isEn));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [isNativeEngine, isEn]);

  const navigateActiveTab = useCallback(
    (rawUrl: string) => {
      const normalized = normalizeBrowserInput(rawUrl);
      const tabId = activeTab.id;
      setInputVal(isNewTabUrl(normalized) ? "" : normalized);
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
      }
    },
    [activeTab.id, activeTab.incognito, isEn, isNativeEngine],
  );

  const handleOpenNewTab = useCallback(
    (rawUrl?: string, opts?: { incognito?: boolean; background?: boolean; forceNew?: boolean }) => {
      const { state: next, tabId } = openOrFocusBrowserTab(
        stateRef.current,
        rawUrl || BROWSER_NEW_TAB_URL,
        {
          forceNew: !rawUrl || Boolean(opts?.forceNew),
          incognito: opts?.incognito,
          background: opts?.background,
        },
        isEn,
      );
      setState(next);
      const targetTab = next.tabs.find((t) => t.id === tabId);
      if (
        isNativeEngine &&
        targetTab &&
        !isNewTabUrl(targetTab.url) &&
        !ensuredNativeTabsRef.current.has(tabId)
      ) {
        ensuredNativeTabsRef.current.add(tabId);
        void shellBridge.browserEnsureTab?.({
          tabId,
          url: targetTab.url,
          incognito: Boolean(targetTab.incognito),
        });
      }
    },
    [isEn, isNativeEngine],
  );

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const { state: next, closedTab } = closeBrowserTab(stateRef.current, tabId, isEn);
      setState(next);
      if (closedTab && isNativeEngine && ensuredNativeTabsRef.current.has(tabId)) {
        ensuredNativeTabsRef.current.delete(tabId);
        void shellBridge.browserCloseTab?.(tabId);
      }
      if (iframeRefs.current[tabId]) delete iframeRefs.current[tabId];
    },
    [isEn, isNativeEngine],
  );

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const { state: next, closedIds } = closeOtherBrowserTabs(stateRef.current, keepTabId);
      setState(next);
      for (const id of closedIds) {
        if (isNativeEngine && ensuredNativeTabsRef.current.has(id)) {
          ensuredNativeTabsRef.current.delete(id);
          void shellBridge.browserCloseTab?.(id);
        }
        if (iframeRefs.current[id]) delete iframeRefs.current[id];
      }
    },
    [isNativeEngine],
  );

  const handleBack = () => {
    if (isNativeEngine && !isNewTabUrl(activeTab.url)) {
      void shellBridge.browserAction?.({ tabId: activeTab.id, action: "back" });
      return;
    }
    const { state: next } = stepBrowserTabHistory(state, activeTab.id, -1, isEn);
    setState(next);
  };

  const handleForward = () => {
    if (isNativeEngine && !isNewTabUrl(activeTab.url)) {
      void shellBridge.browserAction?.({ tabId: activeTab.id, action: "forward" });
      return;
    }
    const { state: next } = stepBrowserTabHistory(state, activeTab.id, 1, isEn);
    setState(next);
  };

  const handleReloadOrStop = () => {
    if (isNewTabUrl(activeTab.url)) return;
    if (isNativeEngine) {
      void shellBridge.browserAction?.({
        tabId: activeTab.id,
        action: activeTab.isLoading ? "stop" : "reload",
      });
      return;
    }
    setReloadNonces((prev) => ({ ...prev, [activeTab.id]: (prev[activeTab.id] || 0) + 1 }));
    setState((prev) => setBrowserTabLoading(prev, activeTab.id, true));
  };

  const loadCookieDomains = useCallback(
    async (incognito?: boolean) => {
      if (!isNativeEngine) return;
      setCookieBusy(true);
      try {
        const list = (await shellBridge.browserListCookieDomains?.({ incognito })) || [];
        setCookieDomains(list);
      } finally {
        setCookieBusy(false);
      }
    },
    [isNativeEngine],
  );

  const toggleSitePopover = () => {
    const next = !sitePopoverOpen;
    setSitePopoverOpen(next);
    setCookieFeedback(null);
    if (next && isNativeEngine) {
      void loadCookieDomains(Boolean(activeTab.incognito));
    }
  };

  const handleClearDomain = async (domain: string) => {
    if (!isNativeEngine || !domain) return;
    setCookieBusy(true);
    try {
      const removed =
        (await shellBridge.browserClearDomainData?.({
          domain,
          incognito: Boolean(activeTab.incognito),
        })) ?? 0;
      setCookieFeedback(
        isEn
          ? `Cleared ${removed} cookie(s) for ${domain}`
          : `已清除 ${domain} 的 ${removed} 条 Cookie`,
      );
      await loadCookieDomains(Boolean(activeTab.incognito));
      if (extractDomainFromUrl(activeTab.url)?.endsWith(domain.replace(/^\./, ""))) {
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
      setCookieFeedback(isEn ? "Cleared all cookies & site data" : "已清除全部站点 Cookie 与缓存");
      await loadCookieDomains(Boolean(activeTab.incognito));
      if (!isNewTabUrl(activeTab.url)) {
        void shellBridge.browserAction?.({ tabId: activeTab.id, action: "reload" });
      }
    } finally {
      setCookieBusy(false);
    }
  };

  const currentDomain = extractDomainFromUrl(activeTab.url);
  const filteredCookieDomains = useMemo(() => {
    const q = cookieFilter.trim().toLowerCase();
    if (!q) return cookieDomains;
    return cookieDomains.filter((d) => d.domain.toLowerCase().includes(q));
  }, [cookieDomains, cookieFilter]);

  const currentDomainCookieCount = useMemo(() => {
    if (!currentDomain) return 0;
    return cookieDomains
      .filter((d) => {
        const clean = d.domain.replace(/^\./, "").toLowerCase();
        return currentDomain === clean || currentDomain.endsWith(`.${clean}`);
      })
      .reduce((sum, item) => sum + item.cookieCount, 0);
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
    if (contextMenu) {
      return isEn ? "Paused while tab menu is open" : "标签菜单打开期间已暂停显示原生视图";
    }
    if (modalOpen) {
      return isEn ? "Paused while modal dialog is open" : "弹窗打开期间已自动隐藏原生视图";
    }
    if (occluded) {
      return isEn ? "Right pane hidden" : "右侧栏已收起";
    }
    return isEn ? "Native view paused" : "原生视图已暂停";
  }, [nativeShouldShow, sitePopoverOpen, contextMenu, modalOpen, occluded, isEn]);

  const renderTabIcon = (tab: BrowserTabRecord, isActive: boolean) => {
    const isIncog = Boolean(tab.incognito);
    if (tab.isLoading && !isNewTabUrl(tab.url)) {
      return (
        <RefreshCw
          className={`h-3.5 w-3.5 shrink-0 animate-spin ${
            isIncog && isActive ? "text-amber-300" : "text-emerald-600"
          }`}
        />
      );
    }
    if (isIncog) {
      return (
        <EyeOff
          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-amber-300" : "text-slate-500"}`}
        />
      );
    }
    return (
      <Globe
        className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-blue-600" : "text-slate-400"}`}
      />
    );
  };

  const renderHorizontalTabStrip = () => (
    <div className="flex shrink-0 items-center gap-1 border-b border-slate-200/80 bg-slate-100/90 px-2 pt-1.5">
      <div
        role="tablist"
        aria-label={isEn ? "Browser tabs" : "内置浏览器标签页"}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.currentTarget.scrollLeft += e.deltaY;
          }
        }}
        className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {state.tabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          const isPinned = Boolean(tab.pinned);
          const isIncog = Boolean(tab.incognito);
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              title={isNewTabUrl(tab.url) ? label : `${label}\n${tab.url}`}
              onClick={() => setState((prev) => selectBrowserTab(prev, tab.id))}
              onMouseDown={(e) => {
                if (e.button === 1 && !isPinned) {
                  e.preventDefault();
                  e.stopPropagation();
                  handleCloseTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
              }}
              className={`group flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-x border-t px-2 text-[11px] transition select-none ${
                isPinned ? "max-w-[110px]" : "min-w-[82px] max-w-[168px]"
              } ${
                isActive
                  ? isIncog
                    ? "border-slate-700 bg-slate-800 font-medium text-slate-100"
                    : "border-slate-200/90 bg-white font-medium text-slate-900"
                  : isIncog
                    ? "border-transparent bg-slate-700/15 text-slate-700 hover:bg-slate-700/25"
                    : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
              }`}
            >
              {renderTabIcon(tab, isActive)}
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {isPinned && (
                <Pin
                  className={`h-2.5 w-2.5 shrink-0 ${
                    isActive && isIncog ? "text-amber-300" : "text-slate-400"
                  }`}
                />
              )}
              {!isPinned && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(tab.id);
                  }}
                  title={isEn ? "Close tab" : "关闭标签"}
                  aria-label={isEn ? `Close ${label}` : `关闭 ${label}`}
                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded transition ${
                    isActive && isIncog
                      ? "text-slate-300 hover:bg-slate-600 hover:text-white"
                      : "text-slate-400 hover:bg-slate-200/80 hover:text-slate-800"
                  } ${isActive ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="mb-1 flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => handleOpenNewTab()}
          title={isEn ? "New tab" : "新建标签页"}
          aria-label={isEn ? "New tab" : "新建标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-600 transition hover:bg-white hover:text-slate-900"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            handleOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true })
          }
          title={isEn ? "New incognito tab (isolated session)" : "新建无痕标签页（独立临时会话）"}
          aria-label={isEn ? "New incognito tab" : "新建无痕标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-amber-300"
        >
          <EyeOff className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => setLayoutMode("vertical")}
          title={isEn ? "Switch to vertical tabs" : "切换为垂直标签页"}
          aria-label={isEn ? "Switch to vertical tabs" : "切换为垂直标签页"}
          className="flex h-6 w-6 items-center justify-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          <PanelLeftOpen className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );

  const renderVerticalTabSidebar = () => (
    <aside
      aria-label={isEn ? "Vertical browser tabs" : "垂直标签栏"}
      className={`flex shrink-0 flex-col border-r border-slate-200/80 bg-slate-100/85 select-none transition-[width] duration-150 ${
        verticalCollapsed ? "w-[42px]" : "w-[172px]"
      }`}
    >
      {/* Sidebar header actions */}
      <div
        className={`flex shrink-0 items-center border-b border-slate-200/70 px-1.5 py-1.5 ${
          verticalCollapsed ? "flex-col gap-1" : "justify-between gap-1"
        }`}
      >
        <button
          type="button"
          onClick={() => handleOpenNewTab()}
          title={isEn ? "New tab" : "新建标签页"}
          aria-label={isEn ? "New tab" : "新建标签页"}
          className={`flex items-center justify-center gap-1 rounded-md border border-slate-200/80 bg-white text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-950 ${
            verticalCollapsed ? "h-7 w-7 p-0" : "h-7 flex-1 px-2"
          }`}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" />
          {!verticalCollapsed && <span className="truncate">{isEn ? "New Tab" : "新标签"}</span>}
        </button>
        <button
          type="button"
          onClick={() =>
            handleOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true })
          }
          title={isEn ? "New incognito tab" : "新建无痕标签页"}
          aria-label={isEn ? "New incognito tab" : "新建无痕标签页"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-amber-300"
        >
          <EyeOff className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setVerticalCollapsed((v) => !v)}
          title={
            verticalCollapsed
              ? isEn
                ? "Expand vertical tabs"
                : "展开垂直标签栏"
              : isEn
                ? "Collapse to icon rail"
                : "折叠为图标栏"
          }
          aria-label={
            verticalCollapsed
              ? isEn
                ? "Expand vertical tabs"
                : "展开垂直标签栏"
              : isEn
                ? "Collapse vertical tabs"
                : "折叠垂直标签栏"
          }
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          {verticalCollapsed ? (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftClose className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Scrollable vertical tab list */}
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={isEn ? "Browser tabs" : "内置浏览器标签页"}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1.5 py-1.5 [scrollbar-width:thin]"
      >
        {pinnedTabs.length > 0 && (
          <div
            className={`mb-0.5 border-b border-slate-200/70 pb-1.5 ${
              verticalCollapsed ? "flex flex-col items-center gap-1" : "grid grid-cols-2 gap-1"
            }`}
          >
            {pinnedTabs.map((tab) => {
              const isActive = tab.id === activeTab.id;
              const isIncog = Boolean(tab.incognito);
              const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={isNewTabUrl(tab.url) ? label : `${label}\n${tab.url}`}
                  onClick={() => setState((prev) => selectBrowserTab(prev, tab.id))}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
                  }}
                  className={`flex items-center justify-center gap-1 rounded-lg border px-1.5 text-[10.5px] transition ${
                    verticalCollapsed ? "h-7 w-7" : "h-8 min-w-0"
                  } ${
                    isActive
                      ? isIncog
                        ? "border-amber-400/50 bg-slate-800 font-medium text-slate-100 shadow-2xs"
                        : "border-blue-200 bg-white font-medium text-slate-900 shadow-2xs"
                      : "border-transparent bg-white/50 text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  {renderTabIcon(tab, isActive)}
                  {!verticalCollapsed && <span className="truncate">{label}</span>}
                </button>
              );
            })}
          </div>
        )}

        {regularTabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          const isIncog = Boolean(tab.incognito);
          const label = tab.title || extractBrowserHostLabel(tab.url, isEn);
          const hostSub = isNewTabUrl(tab.url) ? "" : extractBrowserHostLabel(tab.url, isEn);
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              title={isNewTabUrl(tab.url) ? label : `${label}\n${tab.url}`}
              onClick={() => setState((prev) => selectBrowserTab(prev, tab.id))}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  handleCloseTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY });
              }}
              className={`group relative flex cursor-pointer items-center rounded-lg border transition ${
                verticalCollapsed
                  ? "mx-auto h-8 w-8 justify-center"
                  : "gap-2 px-2 py-1.5"
              } ${
                isActive
                  ? isIncog
                    ? "border-slate-700 bg-slate-800 text-slate-100 shadow-2xs"
                    : "border-slate-200/90 bg-white text-slate-900 shadow-2xs"
                  : isIncog
                    ? "border-transparent bg-slate-700/10 text-slate-700 hover:bg-slate-700/20"
                    : "border-transparent text-slate-600 hover:bg-white/65 hover:text-slate-900"
              }`}
            >
              {isActive && !verticalCollapsed && (
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 bottom-1.5 left-0.5 w-[2.5px] rounded-full ${
                    isIncog ? "bg-amber-400" : "bg-blue-500"
                  }`}
                />
              )}
              {renderTabIcon(tab, isActive)}
              {!verticalCollapsed && (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] leading-tight font-medium">{label}</div>
                    {hostSub && hostSub !== label && (
                      <div
                        className={`mt-0.5 truncate font-mono text-[9.5px] leading-tight ${
                          isActive && isIncog ? "text-slate-400" : "text-slate-400"
                        }`}
                      >
                        {hostSub}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    title={isEn ? "Close tab" : "关闭标签"}
                    aria-label={isEn ? `Close ${label}` : `关闭 ${label}`}
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded transition ${
                      isActive && isIncog
                        ? "text-slate-300 hover:bg-slate-600 hover:text-white"
                        : "text-slate-400 hover:bg-slate-200/80 hover:text-slate-800"
                    } ${isActive ? "opacity-80 hover:opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer status & layout toggle */}
      <div
        className={`flex shrink-0 items-center border-t border-slate-200/70 px-2 py-1.5 text-[10px] text-slate-400 ${
          verticalCollapsed ? "justify-center" : "justify-between"
        }`}
      >
        {!verticalCollapsed && (
          <span className="truncate">
            {state.tabs.length} {isEn ? "tabs" : "个标签"} ·{" "}
            {isNativeEngine ? (isEn ? "Native" : "原生") : isEn ? "Proxy" : "代理"}
          </span>
        )}
        <button
          type="button"
          onClick={() => setLayoutMode("horizontal")}
          title={isEn ? "Switch to horizontal top tabs" : "切换为顶部横向标签"}
          aria-label={isEn ? "Switch to horizontal top tabs" : "切换为顶部横向标签"}
          className="flex h-5 w-5 items-center justify-center rounded text-slate-500 transition hover:bg-white hover:text-slate-900"
        >
          <PanelTop className="h-3 w-3" />
        </button>
      </div>
    </aside>
  );

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-slate-100/75">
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

        {/* Shield / Cookie & Site Data Popover Trigger */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={toggleSitePopover}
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
              activeTab.incognito
                ? "border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : isNativeEngine
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  : shouldUseProxy
                    ? "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            {activeTab.incognito ? (
              <EyeOff className="h-3 w-3" />
            ) : isNativeEngine ? (
              <Lock className="h-3 w-3" />
            ) : (
              <Shield className="h-3 w-3" />
            )}
            <span className="hidden sm:inline">
              {activeTab.incognito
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

          {sitePopoverOpen && (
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
                      ? activeTab.incognito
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
                  onClick={() => setSitePopoverOpen(false)}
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
                      {activeTab.incognito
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
                        onClick={() => void handleClearDomain(currentDomain)}
                        className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10.5px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>
                          {isEn ? `Clear ${currentDomain} & reload` : `清除当前站点数据并刷新`}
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
                        onClick={() => void loadCookieDomains(Boolean(activeTab.incognito))}
                        className="text-[10.5px] text-blue-600 hover:underline"
                      >
                        {isEn ? "Refresh" : "刷新"}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={cookieFilter}
                      onChange={(e) => setCookieFilter(e.target.value)}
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
                              onClick={() => void handleClearDomain(item.domain)}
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
                        setSitePopoverOpen(false);
                        handleOpenNewTab(BROWSER_NEW_TAB_URL, { incognito: true, forceNew: true });
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <EyeOff className="h-3 w-3" />
                      <span>{isEn ? "Incognito Tab" : "新建无痕"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={cookieBusy}
                      onClick={() => void handleClearAllSiteData()}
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

        {/* URL / Search Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigateActiveTab(inputVal);
          }}
          className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2 py-1 ${
            activeTab.incognito
              ? "border-slate-600 bg-slate-900/60 focus-within:border-amber-400/70"
              : "border-slate-200 bg-slate-50/80 focus-within:border-slate-400 focus-within:bg-white"
          }`}
        >
          <input
            type="text"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            placeholder={
              isEn
                ? "Enter URL, localhost:5173, or search…"
                : "输入网址、localhost:5173 或关键词回车…"
            }
            className={`min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none ${
              activeTab.incognito ? "text-slate-100 placeholder:text-slate-400" : "text-slate-800"
            }`}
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
      </div>

      {/* Horizontal tab strip (optional; vertical sidebar is default) */}
      {layoutMode === "horizontal" && renderHorizontalTabStrip()}

      {/* Subtle GitHub proxy-mode hint (only shown in iframe fallback) */}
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

      {/* Main content area: default vertical tab sidebar + viewport */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {layoutMode === "vertical" && renderVerticalTabSidebar()}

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
            <div
              className={`flex h-full w-full flex-col items-center overflow-y-auto rounded-lg border px-6 py-10 ${
                activeTab.incognito
                  ? "border-slate-700 bg-slate-900 text-slate-100"
                  : "border-slate-200/80 bg-white text-slate-800"
              }`}
            >
              <div className="w-full max-w-md space-y-6">
                <div className="text-center">
                  <div
                    className={`mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl ${
                      activeTab.incognito
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-blue-50 text-blue-600"
                    }`}
                  >
                    {activeTab.incognito ? (
                      <EyeOff className="h-5 w-5" />
                    ) : (
                      <Globe className="h-5 w-5" />
                    )}
                  </div>
                  <h2 className="text-[15px] font-semibold">
                    {activeTab.incognito
                      ? isEn
                        ? "New Incognito Tab"
                        : "无痕标签页"
                      : isEn
                        ? "Built-in Browser"
                        : "Tedcub 内置浏览器"}
                  </h2>
                  <p
                    className={`mt-1 text-[11.5px] ${
                      activeTab.incognito ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    {isNativeEngine
                      ? activeTab.incognito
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
                    if (!newTabQuery.trim()) return;
                    navigateActiveTab(newTabQuery);
                    setNewTabQuery("");
                  }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 shadow-xs ${
                    activeTab.incognito
                      ? "border-slate-700 bg-slate-800 focus-within:border-amber-400/70"
                      : "border-slate-200 bg-slate-50 focus-within:border-slate-400 focus-within:bg-white"
                  }`}
                >
                  <Search className="h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    autoFocus
                    value={newTabQuery}
                    onChange={(e) => setNewTabQuery(e.target.value)}
                    placeholder={isEn ? "Search the web or enter URL…" : "输入网址或搜索关键词…"}
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
                  />
                </form>

                <div>
                  <div
                    className={`mb-2 text-[11px] font-medium ${
                      activeTab.incognito ? "text-slate-400" : "text-slate-500"
                    }`}
                  >
                    {isEn ? "Quick shortcuts" : "快捷入口"}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {DEFAULT_SHORTCUTS.map((sc) => (
                      <button
                        key={sc.url}
                        type="button"
                        onClick={() => navigateActiveTab(sc.url)}
                        className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
                          activeTab.incognito
                            ? "border-slate-700 bg-slate-800/80 hover:border-slate-500"
                            : "border-slate-200/80 bg-slate-50/70 hover:border-slate-300 hover:bg-white"
                        }`}
                      >
                        <span className="text-[12px] font-medium">
                          {isEn ? sc.labelEn : sc.label}
                        </span>
                        <span className="mt-0.5 w-full truncate font-mono text-[10px] text-slate-400">
                          {sc.url.replace(/^https?:\/\//, "")}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {state.recentlyClosed.length > 0 && !activeTab.incognito && (
                  <div>
                    <div className="mb-2 flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <RotateCcw className="h-3 w-3" />
                      <span>{isEn ? "Recently closed" : "最近关闭的标签"}</span>
                    </div>
                    <div className="space-y-1">
                      {state.recentlyClosed.slice(0, 5).map((entry) => (
                        <button
                          key={entry.url}
                          type="button"
                          onClick={() => navigateActiveTab(entry.url)}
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
                <span className="text-[11px] text-slate-400">{pausedReasonText}</span>
              )}
            </div>
          ) : (
            /* Fallback Iframe Engine with LRU hibernation */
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

      {/* Tab Context Menu */}
      {contextMenu && contextMenuTab && (
        <div
          style={{
            left: Math.min(contextMenu.x, window.innerWidth - 180),
            top: Math.min(contextMenu.y, window.innerHeight - 180),
          }}
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed z-[100] w-44 rounded-lg border border-slate-200 bg-white py-1 text-[11.5px] text-slate-700 shadow-lg"
        >
          <button
            type="button"
            onClick={() => {
              setContextMenu(null);
              handleOpenNewTab();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <Plus className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "New Tab" : "新建标签页"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setState((prev) => togglePinBrowserTab(prev, contextMenuTab.id));
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            {contextMenuTab.pinned ? (
              <>
                <PinOff className="h-3.5 w-3.5 text-slate-400" />
                <span>{isEn ? "Unpin Tab" : "取消固定"}</span>
              </>
            ) : (
              <>
                <Pin className="h-3.5 w-3.5 text-slate-400" />
                <span>{isEn ? "Pin Tab" : "固定标签"}</span>
              </>
            )}
          </button>
          {!isNewTabUrl(contextMenuTab.url) && (
            <a
              href={contextMenuTab.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setContextMenu(null)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
            >
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
              <span>{isEn ? "Open Externally" : "在外部浏览器打开"}</span>
            </a>
          )}
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={() => {
              handleCloseOtherTabs(contextMenuTab.id);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-100"
          >
            <X className="h-3.5 w-3.5 text-slate-400" />
            <span>{isEn ? "Close Other Tabs" : "关闭其他标签"}</span>
          </button>
          {!contextMenuTab.pinned && (
            <button
              type="button"
              onClick={() => {
                handleCloseTab(contextMenuTab.id);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isEn ? "Close Tab" : "关闭此标签"}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
