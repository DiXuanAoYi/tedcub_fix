import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  Columns2,
  Copy,
  Globe,
  Info,
  Minus,
  Plus,
  Quote,
  RefreshCw,
  RotateCcw,
  Rows2,
  Sparkles,
  Square,
  Star,
  X,
  ZoomIn,
} from "lucide-react";
import { api } from "../api";
import { browserExpansionApi } from "../api/browser-expansion-api";
import {
  shellBridge,
  type NativeBrowserAnchorMode,
  type NativeBrowserCookieDomainItem,
  type NativeBrowserDownloadAction,
  type NativeBrowserEventDetail,
  type NativeBrowserSyncStatePayload,
} from "../shell-bridge";
import {
  clipCutoutRects,
  collectVisibleModalInfo,
  hasRelevantModalMutation,
  shouldSendBrowserSync,
  type NativeBrowserSplitPaneSync,
  type SyncPayloadWithPanes,
} from "../utils/browser-geometry";
import {
  buildClearEnhancedFindScript,
  buildEnhancedFindScript,
  type BrowserFindResult,
} from "../utils/browser-find";
import {
  computeNextTabSelection,
  prepareExternalBrowserUrls,
} from "../utils/browser-external-open";
import {
  buildSetScrollRatioScript,
  CONSUME_SELECTION_AI_ACTION_SCRIPT,
  GET_SCROLL_RATIO_SCRIPT,
  INSTALL_SELECTION_AI_BAR_SCRIPT,
} from "../utils/browser-page-scripts";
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
  clampSplitRatio,
  clearDomainZoom,
  closeBrowserTab,
  closeOtherBrowserTabs,
  closeTabsToRight,
  deserializeBrowserTabsState,
  duplicateBrowserTab,
  enterSplitView,
  extractDomainFromUrl,
  getDomainZoom,
  insertBrowserTabAt,
  isGitHubRepoLikeUrl,
  isLocalOriginUrl,
  isNewTabUrl,
  isTedcubSelfOriginUrl,
  loadDomainZoomMap,
  navigateBrowserTab,
  normalizeBrowserInput,
  openOrFocusBrowserTab,
  reconcileSplitAfterTabChange,
  reopenLastClosedBrowserTab,
  reorderBrowserTab,
  selectBrowserTab,
  selectTabsToAutoSleep,
  serializeBrowserTabsState,
  setBrowserTabLoading,
  assignTabsToGroup,
  batchCloseBrowserTabs,
  batchSleepBrowserTabs,
  BROWSER_TAB_GROUP_COLORS,
  closeAgentWorkspaceTabs,
  closeBrowserTabGroup,
  countAgentWorkspaceTabs,
  createBrowserTabGroup,
  createBrowserTabRecord,
  ensureAgentWorkspaceTab,
  restoreBrowserSpaceToState,
  saveBrowserAutoSession,
  setDomainZoom,
  setTabAudioPlaying,
  shouldKeepIframeTabWarm,
  sleepBrowserTab,
  stepBrowserTabHistory,
  stripTrackingParams,
  toggleBrowserTabGroupCollapsed,
  toggleMuteBrowserTab,
  togglePinBrowserTab,
  ungroupBrowserTabGroup,
  updateBrowserTabGroup,
  wakeBrowserTab,
  type BrowserFocusedPane,
  type BrowserSplitLayout,
  type BrowserSplitViewState,
  type BrowserTabRecord,
  type BrowserTabsState,
} from "../utils/browser-tabs";
import { computeNativeViewportVisibility } from "../utils/browser-overlay-state";
import { BrowserNewTabView } from "./browser/BrowserNewTabView";
import { BrowserHistoryPopover } from "./browser/BrowserHistoryPopover";
import {
  loadBrowserHistory,
  recordBrowserHistoryVisit,
  removeBrowserHistoryEntry,
  saveBrowserHistory,
  type BrowserHistoryEntry,
} from "../utils/browser-history";
import type { ReaderArticle } from "./browser/BrowserReaderOverlay";
import type { BrowserDomProbeResult } from "./browser/BrowserAnnotateModal";
const BrowserBookmarksPopover = lazy(() =>
  import("./browser/BrowserBookmarksPopover").then((m) => ({ default: m.BrowserBookmarksPopover })),
);
const BrowserEditBookmarkPopover = lazy(() =>
  import("./browser/BrowserEditBookmarkPopover").then((m) => ({ default: m.BrowserEditBookmarkPopover })),
);
const BrowserTabSearchModal = lazy(() =>
  import("./browser/BrowserTabSearchModal").then((m) => ({ default: m.BrowserTabSearchModal })),
);
const BrowserReaderOverlay = lazy(() =>
  import("./browser/BrowserReaderOverlay").then((m) => ({ default: m.BrowserReaderOverlay })),
);
const BrowserAnnotateModal = lazy(() =>
  import("./browser/BrowserAnnotateModal").then((m) => ({ default: m.BrowserAnnotateModal })),
);
const BrowserElementPickerModal = lazy(() =>
  import("./browser/BrowserElementPickerModal").then((m) => ({ default: m.BrowserElementPickerModal })),
);
const BrowserTabContextMenu = lazy(() =>
  import("./browser/BrowserTabContextMenu").then((m) => ({ default: m.BrowserTabContextMenu })),
);
import { useHoverIntentPopover } from "./browser/useHoverIntentPopover";
import {
  createBookmarkFolder,
  deleteBookmarkFolder,
  findBookmarkByUrl,
  isUrlBookmarked,
  loadBookmarkFolders,
  loadBrowserBookmarks,
  moveBookmarkFolder,
  moveBookmarkItem,
  removeBrowserBookmark,
  reorderBrowserBookmarks,
  saveBookmarkFolders,
  saveBrowserBookmarks,
  toggleBrowserBookmark,
  updateBrowserBookmarkMeta,
  upsertBrowserBookmark,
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
import { fetchServerBrowserState, pushServerBrowserState } from "../utils/browser-state-sync";
import type {
  BrowserCookieExportFormat,
  BrowserCookieImportActionOptions,
} from "./browser/BrowserSiteDataPopover";
import { browserSessionApi } from "../api/browser-session-api";
import type { BrowserExtensionItem } from "./browser/BrowserExtensionsPopover";
import { useBrowserWorkflowRecorder } from "../hooks/useBrowserWorkflowRecorder";
const BrowserSiteDataPopover = lazy(() =>
  import("./browser/BrowserSiteDataPopover").then((m) => ({ default: m.BrowserSiteDataPopover })),
);
const BrowserDownloadsPopover = lazy(() =>
  import("./browser/BrowserDownloadsPopover").then((m) => ({ default: m.BrowserDownloadsPopover })),
);
const BrowserMoreMenuPopover = lazy(() =>
  import("./browser/BrowserMoreMenuPopover").then((m) => ({ default: m.BrowserMoreMenuPopover })),
);
const BrowserExtensionsPopover = lazy(() =>
  import("./browser/BrowserExtensionsPopover").then((m) => ({ default: m.BrowserExtensionsPopover })),
);
import {
  clearFinishedDownloads,
  loadBrowserDownloads,
  reconcileDownloadList,
  removeDownloadRecord,
  saveBrowserDownloads,
  upsertDownloadRecord,
  type BrowserDownloadRecord,
} from "../utils/browser-downloads";
import { BrowserBookmarksBar } from "./browser/BrowserBookmarksBar";
import {
  loadBrowserExtensionPrefs,
  resolveExtensionActionUrl,
  resolveExtensionPageUrl,
  saveBrowserExtensionPrefs,
  toggleIdInList,
} from "../utils/browser-extensions-prefs";
import { BrowserPowerOverlays } from "./browser/BrowserPowerOverlays";
import {
  getExtendedNativeBridge,
  useBrowserPowerActions,
  withBridgeTimeout,
} from "../hooks/browser/useBrowserPowerActions";
import type { PowerStudioTabId } from "./browser/BrowserPowerStudioModal";
import {
  POLL_ELEMENT_PICKER_SCRIPT,
  START_ELEMENT_PICKER_SCRIPT,
  STOP_ELEMENT_PICKER_SCRIPT,
  formatPickedElementForChat,
  parseElementPickerPollResult,
  type PickedDomElement,
} from "../utils/browser-element-picker";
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
  formatAsPlaywrightStorageState,
  formatCookiesAsCurl,
  formatCookiesAsHeader,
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
import { buildMultiTabResearchPrompt } from "../utils/browser-ai-pack";

const BROWSER_LAYOUT_STORAGE_KEY = "tedcub.builtinBrowser.layout.v1";
const BROWSER_VTAB_COLLAPSED_KEY = "tedcub.builtinBrowser.vtabCollapsed.v1";

type ExtendedBrowserEventDetail =
  | NativeBrowserEventDetail
  | { type: "focus"; tabId: string }
  | { type: "focus-tab"; tabId: string }
  | { type: "close-tab"; tabId: string }
  | { type: "ext-notify"; tabId?: string; title?: string; message?: string }
  | { type: "zoom-shortcut"; tabId: string; delta: "in" | "out" | "reset" }
  | { type: "zoom-changed"; tabId: string; zoomFactor: number }
  | { type: "reopen-closed-tab"; tabId: string }
  | { type: "new-tab"; tabId: string; url?: string; fromCtrlClick?: boolean };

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
  const [splitState, setSplitState] = useState<BrowserSplitViewState>(() => ({
    layout: "none",
    ratio: 0.5,
    primaryTabId: "",
    secondaryTabId: null,
    focusedPane: "primary",
  }));
  const [layoutMode, setLayoutMode] = useState<BrowserTabLayoutMode>(() => loadLayoutMode());
  const [verticalCollapsed, setVerticalCollapsed] = useState<boolean>(() => loadVerticalCollapsed());

  const activeTab = useMemo<BrowserTabRecord>(
    () =>
      state.tabs.find((t) => t.id === state.activeTabId) ||
      state.tabs[0] ||
      createBrowserTabRecord(BROWSER_NEW_TAB_URL, undefined, isEn),
    [state.tabs, state.activeTabId, isEn],
  );
  const { isRecording: isRecordingWorkflow, recordedStepCount, toggleRecording: handleToggleWorkflowRecording } =
    useBrowserWorkflowRecorder(activeTab.url, activeTab.title || "");

  const primaryTab = useMemo<BrowserTabRecord>(() => {
    if (splitState.layout === "none") return activeTab;
    return state.tabs.find((t) => t.id === splitState.primaryTabId) || activeTab;
  }, [splitState.layout, splitState.primaryTabId, state.tabs, activeTab]);

  const secondaryTab = useMemo<BrowserTabRecord | null>(() => {
    if (splitState.layout === "none" || !splitState.secondaryTabId) return null;
    const found = state.tabs.find((t) => t.id === splitState.secondaryTabId);
    return found && found.id !== primaryTab.id ? found : null;
  }, [splitState.layout, splitState.secondaryTabId, state.tabs, primaryTab.id]);

  const [inputVal, setInputVal] = useState(() =>
    isNewTabUrl(activeTab.url) ? "" : activeTab.url,
  );
  const [newTabQuery, setNewTabQuery] = useState("");
  const [useProxy, setUseProxy] = useState(() => loadBrowserSettings().defaultUseProxy);
  const [zoomLevel, setZoomLevel] = useState(() => loadBrowserSettings().defaultZoom);
  const [zoomPopoverOpen, setZoomPopoverOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [aiReadyInfoOpen, setAiReadyInfoOpen] = useState(false);
  const [bookmarksOverflowOpen, setBookmarksOverflowOpen] = useState(false);
  const [extensionsOpen, setExtensionsOpen] = useState(false);
  const [fullExtensionsCenterOpen, setFullExtensionsCenterOpen] = useState(false);
  const [installedExtensionCount, setInstalledExtensionCount] = useState(0);
  const [installedExtensions, setInstalledExtensions] = useState<BrowserExtensionItem[]>([]);
  const [pinnedExtensionIds, setPinnedExtensionIds] = useState<string[]>(
    () => loadBrowserExtensionPrefs().pinnedIds,
  );
  const [extIconContextMenu, setExtIconContextMenu] = useState<{
    ext: BrowserExtensionItem;
    x: number;
    y: number;
  } | null>(null);
  const handleTogglePinExtension = useCallback((extId: string) => {
    setPinnedExtensionIds((prev) => {
      const nextIds = toggleIdInList(prev, extId);
      const curPrefs = loadBrowserExtensionPrefs();
      saveBrowserExtensionPrefs({ ...curPrefs, pinnedIds: nextIds });
      return nextIds;
    });
  }, []);
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [annotateLoading, setAnnotateLoading] = useState(false);
  const [annotateError, setAnnotateError] = useState<string | null>(null);
  const [annotateScreenshot, setAnnotateScreenshot] = useState<string | null>(null);
  const [annotateDomProbe, setAnnotateDomProbe] = useState<BrowserDomProbeResult | null>(null);
  const [elementPickerActive, setElementPickerActive] = useState(false);
  const [pickedElement, setPickedElement] = useState<PickedDomElement | null>(null);
  const [editBookmarkHoldOpen, setEditBookmarkHoldOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<"cite" | "shot" | "sum" | "annotate" | "debug" | null>(null);
  const [actionToast, setActionToast] = useState<{ text: string; tone: "ok" | "error" | "info" } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findRegex, setFindRegex] = useState(false);
  const [findStats, setFindStats] = useState<BrowserFindResult>({ total: 0, activeIndex: 0 });
  const [splitSyncScroll, setSplitSyncScroll] = useState(false);
  const [offlineArchiveHint, setOfflineArchiveHint] = useState<{ id: string; title: string; url: string } | null>(null);
  const [crashedBanner, setCrashedBanner] = useState<{ tabId: string; title: string } | null>(null);
  const [reloadNonces, setReloadNonces] = useState<Record<string, number>>({});
  const [sitePopoverOpen, setSitePopoverOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<BrowserHistoryEntry[]>(() =>
    loadBrowserHistory(),
  );
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [editBookmarkOpen, setEditBookmarkOpen] = useState(false);
  const [bookmarks, setBookmarks] = useState<BrowserBookmarkRecord[]>(() =>
    loadBrowserBookmarks(),
  );
  const bookmarksRef = useRef<BrowserBookmarkRecord[]>(bookmarks);
  bookmarksRef.current = bookmarks;
  const [bookmarkFolders, setBookmarkFolders] = useState<string[]>(() =>
    loadBookmarkFolders(),
  );
  const bookmarkFoldersRef = useRef<string[]>(bookmarkFolders);
  bookmarkFoldersRef.current = bookmarkFolders;
  const [tabSnapshots, setTabSnapshots] = useState<Record<string, string>>({});
  const [tabManagerOpen, setTabManagerOpen] = useState(false);
  const [stashState, setStashState] = useState<BrowserTabStashState>(() => loadTabStashState());
  const [omniboxOpen, setOmniboxOpen] = useState(false);
  const [omniboxIdx, setOmniboxIdx] = useState(-1);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [selectedTabIds, setSelectedTabIds] = useState<string[]>([]);

  // Prune selectedTabIds whenever tabs are closed
  useEffect(() => {
    setSelectedTabIds((prev) => {
      if (prev.length === 0) return prev;
      const existing = new Set(state.tabs.map((t) => t.id));
      const next = prev.filter((id) => existing.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [state.tabs]);

  // Press Escape to clear tab multi-selection
  useEffect(() => {
    if (selectedTabIds.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedTabIds([]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedTabIds.length]);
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
  const secondaryViewportRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const ensuredNativeTabsRef = useRef<Set<string>>(new Set());
  const readyNativeTabsRef = useRef<Set<string>>(new Set());
  const aiLeasesRef = useRef<Map<string, number>>(new Map());
  const lastHandledReqKeyRef = useRef<string | undefined>(openRequestKey);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
  const tabManagerPopoverRef = useRef<HTMLDivElement | null>(null);
  const downloadsPopoverRef = useRef<HTMLDivElement | null>(null);
  const zoomPopoverRef = useRef<HTMLDivElement | null>(null);
  const editBookmarkPopoverRef = useRef<HTMLDivElement | null>(null);
  const moreMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const extensionsPopoverRef = useRef<HTMLDivElement | null>(null);
  const aiReadyPopoverRef = useRef<HTMLDivElement | null>(null);
  const downloadsOpenRef = useRef(false);
  downloadsOpenRef.current = downloadsOpen;
  const downloadFeedbackTimerRef = useRef<number | null>(null);
  const actionToastTimerRef = useRef<number | null>(null);
  const lastSyncPayloadRef = useRef<SyncPayloadWithPanes | null>(null);
  const modalOpenRef = useRef(false);
  const modalAncestorsRef = useRef<Set<Element>>(new Set());
  const activeTabIdRef = useRef(activeTab.id);
  activeTabIdRef.current = activeTab.id;
  const activeTabUrlRef = useRef(activeTab.url);
  activeTabUrlRef.current = activeTab.url;
  const zoomLevelRef = useRef(zoomLevel);
  zoomLevelRef.current = zoomLevel;
  const lastNativeZoomSyncRef = useRef<{ tabId: string; zoomFactor: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const splitStateRef = useRef(splitState);
  splitStateRef.current = splitState;
  const primaryTabRef = useRef(primaryTab);
  primaryTabRef.current = primaryTab;
  const secondaryTabRef = useRef(secondaryTab);
  secondaryTabRef.current = secondaryTab;
  const browserSettingsRef = useRef(browserSettings);
  const [browserProfiles, setBrowserProfiles] = useState<
    Array<{
      profileId: string;
      label: string;
      driver: "native-webview" | "isolated-chrome" | "external-cdp";
      isDefault?: boolean;
      proxyConfigured?: boolean;
      proxyDisplay?: string;
      externalCdpUrl?: string;
    }>
  >([{ profileId: "default", label: isEn ? "Default Workspace" : "默认环境", driver: "native-webview", isDefault: true }]);
  const [activeProfileId, setActiveProfileId] = useState<string>("default");
  const activeProfileIdRef = useRef<string>("default");
  activeProfileIdRef.current = activeProfileId;
  const profileProxyMapRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!isNativeEngine) return;
    let cancelled = false;
    void api
      .getBrowserProfiles()
      .then((res) => {
        if (!cancelled && res.ok && Array.isArray(res.profiles) && res.profiles.length > 0) {
          setBrowserProfiles(res.profiles);
        }
      })
      .catch(() => {
        /* keep default profile */
      });
    return () => {
      cancelled = true;
    };
  }, [isNativeEngine]);

  const handleSelectBrowserProfile = useCallback(
    async (nextProfileId: string) => {
      setActiveProfileId(nextProfileId);
      activeProfileIdRef.current = nextProfileId;
      if (nextProfileId === "default") return;
      try {
        const res = await api.prepareBrowserProfileRelay(nextProfileId);
        if (res.ok && res.localProxyUrl) {
          profileProxyMapRef.current.set(nextProfileId, res.localProxyUrl);
        } else {
          profileProxyMapRef.current.delete(nextProfileId);
        }
      } catch {
        profileProxyMapRef.current.delete(nextProfileId);
      }
    },
    [],
  );
  browserSettingsRef.current = browserSettings;
  const syncNativeViewportRef = useRef<() => void>(() => {});
  const resyncTimerRef = useRef<number>(0);
  const resyncRafRef = useRef<number>(0);

  const zoomHover = useHoverIntentPopover(zoomPopoverOpen, () => setZoomPopoverOpen(false));
  const editBookmarkHover = useHoverIntentPopover(
    editBookmarkOpen,
    () => setEditBookmarkOpen(false),
    190,
    editBookmarkHoldOpen,
  );
  const aiReadyHover = useHoverIntentPopover(aiReadyInfoOpen, () => setAiReadyInfoOpen(false));
  const handleReopenLastClosedRef = useRef<() => void>(() => {});

  const lastSnapshotCaptureAtRef = useRef<Record<string, number>>({});
  const captureTabSnapshot = useCallback(
    async (tabId: string, force = false) => {
      if (!isNativeEngine || !tabId || !shellBridge.browserCaptureScreenshot) return;
      const tab = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!tab || isNewTabUrl(tab.url) || !readyNativeTabsRef.current.has(tabId)) return;
      const now = Date.now();
      const prevAt = lastSnapshotCaptureAtRef.current[tabId] || 0;
      if (!force && now - prevAt < 650) return;
      lastSnapshotCaptureAtRef.current[tabId] = now;
      try {
        const res = await shellBridge.browserCaptureScreenshot({ tabId });
        const dataUrl = res?.dataUrl;
        if (dataUrl) {
          setTabSnapshots((prev) => {
            if (prev[tabId] === dataUrl) return prev;
            const keys = Object.keys(prev);
            const next: Record<string, string> = { ...prev, [tabId]: dataUrl };
            if (keys.length > 10) {
              const oldest = keys.find(
                (k) => k !== tabId && k !== activeTabIdRef.current,
              );
              if (oldest) delete next[oldest];
            }
            return next;
          });
        }
      } catch {
        // ignore transient capture failures
      }
    },
    [isNativeEngine],
  );

  const prewarmActiveSnapshot = useCallback(() => {
    if (!isNativeEngine) return;
    const run = () => {
      if (primaryTabRef.current && !isNewTabUrl(primaryTabRef.current.url)) {
        void captureTabSnapshot(primaryTabRef.current.id);
      }
      if (
        splitStateRef.current.layout !== "none" &&
        secondaryTabRef.current &&
        !isNewTabUrl(secondaryTabRef.current.url)
      ) {
        void captureTabSnapshot(secondaryTabRef.current.id);
      }
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof w.requestIdleCallback === "function") {
      w.requestIdleCallback(run, { timeout: 600 });
    } else {
      window.setTimeout(run, 120);
    }
  }, [isNativeEngine, captureTabSnapshot]);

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

  const showActionToast = useCallback(
    (text: string, tone: "ok" | "error" | "info" = "ok", durationMs = 3600) => {
      setActionToast({ text, tone });
      if (actionToastTimerRef.current !== null) {
        window.clearTimeout(actionToastTimerRef.current);
      }
      actionToastTimerRef.current = window.setTimeout(() => {
        setActionToast(null);
        actionToastTimerRef.current = null;
      }, durationMs);
    },
    [],
  );

  const powerActions = useBrowserPowerActions({
    isEn,
    isNativeEngine,
    tabs: state.tabs,
    activeTab,
    onSelectTab: (tid) => setState((prev) => selectBrowserTab(prev, tid)),
    onToast: showActionToast,
  });

  const safeExecTabScript = useCallback(
    (tabId: string, script: string): Promise<void> => {
      if (
        !isNativeEngine ||
        !tabId ||
        !shellBridge.browserExecScript ||
        !readyNativeTabsRef.current.has(tabId)
      ) {
        return Promise.resolve();
      }
      return shellBridge
        .browserExecScript({ tabId, script })
        .then(() => undefined, () => undefined);
    },
    [isNativeEngine],
  );

  const syncNativeTabMuted = useCallback(
    async (tabId: string, muted: boolean) => {
      if (!isNativeEngine || !tabId) return;
      const ext = getExtendedNativeBridge();
      if (ext.browserSetTabMuted) {
        try {
          const ok = await ext.browserSetTabMuted({ tabId, muted });
          if (ok) return;
        } catch {
          // fall back to script injection
        }
      }
      if (readyNativeTabsRef.current.has(tabId)) {
        void safeExecTabScript(
          tabId,
          `document.querySelectorAll('audio,video').forEach(function(m){try{m.muted=${muted};}catch(e){}});`,
        );
      }
    },
    [isNativeEngine, safeExecTabScript],
  );

  const applyTabZoom = useCallback(
    (tabId: string, url: string, nextZoomRaw: number, isReset = false) => {
      const clamped = Math.max(0.25, Math.min(5.0, Math.round(nextZoomRaw * 100) / 100));
      const dom = extractDomainFromUrl(url);
      if (isReset) {
        clearDomainZoom(dom);
      } else {
        setDomainZoom(dom, clamped);
      }
      if (tabId === activeTabIdRef.current) {
        setZoomLevel(clamped);
      }
      if (isNativeEngine && !isNewTabUrl(url) && readyNativeTabsRef.current.has(tabId)) {
        const ext = getExtendedNativeBridge();
        if (ext.browserSetTabZoom) {
          void ext
            .browserSetTabZoom({ tabId, zoomFactor: clamped })
            .catch(() => false)
            .then((ok) => {
              if (!ok) {
                void safeExecTabScript(
                  tabId,
                  `document.documentElement.style.zoom = ${JSON.stringify(clamped === 1 ? "" : String(clamped))};`,
                );
              }
              window.setTimeout(() => void captureTabSnapshot(tabId, true), 90);
            });
        } else {
          void safeExecTabScript(
            tabId,
            `document.documentElement.style.zoom = ${JSON.stringify(clamped === 1 ? "" : String(clamped))};`,
          );
          window.setTimeout(() => void captureTabSnapshot(tabId, true), 90);
        }
      }
    },
    [isNativeEngine, captureTabSnapshot, safeExecTabScript],
  );

  const ensureNativeTab = useCallback(
    (tab: Pick<BrowserTabRecord, "id" | "url" | "incognito" | "muted">) => {
      if (!isNativeEngine || isNewTabUrl(tab.url)) return Promise.resolve(false);
      ensuredNativeTabsRef.current.add(tab.id);
      const ext = getExtendedNativeBridge();
      const domZoom = getDomainZoom(
        extractDomainFromUrl(tab.url),
        browserSettingsRef.current.defaultZoom,
      );
      const currentProfileId = activeProfileIdRef.current;
      const currentProxyServer =
        currentProfileId && currentProfileId !== "default"
          ? profileProxyMapRef.current.get(currentProfileId)
          : undefined;
      return (
        shellBridge
          .browserEnsureTab?.({
            tabId: tab.id,
            url: tab.url,
            incognito: Boolean(tab.incognito),
            ...(currentProfileId && currentProfileId !== "default" ? { profileId: currentProfileId } : {}),
            ...(currentProxyServer ? { proxyServer: currentProxyServer } : {}),
          })
          ?.then((ok) => {
            if (ok) {
              readyNativeTabsRef.current.add(tab.id);
            }
            if (ok && tab.muted) {
              void syncNativeTabMuted(tab.id, true);
            }
            if (ok && domZoom !== 1) {
              void ext.browserSetTabZoom?.({ tabId: tab.id, zoomFactor: domZoom }).catch(() => false);
            }
            return ok;
          })
          .catch(() => false) ?? Promise.resolve(false)
      );
    },
    [isNativeEngine, syncNativeTabMuted],
  );

  const wakeAndResyncNativeTab = useCallback(
    async (tabId: string, target?: Pick<BrowserTabRecord, "url" | "scrollY" | "incognito" | "muted">): Promise<void> => {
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
          if (woke) readyNativeTabsRef.current.add(tabId);
        }
      } catch {
        woke = false;
      }
      if (!woke && shellBridge.browserEnsureTab) {
        try {
          await ensureNativeTab({
            id: tabId,
            url: tab.url,
            incognito: tab.incognito,
            muted: tab.muted,
          });
        } catch {
          // ignore fallback ensure error; forced resync below will retry mount
        }
      } else if (tab.muted) {
        void syncNativeTabMuted(tabId, true);
      }
      if (
        activeTabIdRef.current === tabId ||
        primaryTabRef.current.id === tabId ||
        secondaryTabRef.current?.id === tabId
      ) {
        scheduleForcedNativeResync();
      }
    },
    [ensureNativeTab, isNativeEngine, scheduleForcedNativeResync, syncNativeTabMuted],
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
      setZoomLevel(getDomainZoom(extractDomainFromUrl(activeTabUrlRef.current), next.defaultZoom));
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
    setSplitState((prev) => reconcileSplitAfterTabChange(state.tabs, prev, state.activeTabId));
  }, [state.tabs, state.activeTabId]);

  useEffect(() => {
    return () => {
      if (downloadFeedbackTimerRef.current !== null) {
        window.clearTimeout(downloadFeedbackTimerRef.current);
      }
      if (actionToastTimerRef.current !== null) {
        window.clearTimeout(actionToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (
      !sitePopoverOpen &&
      !downloadsOpen &&
      !zoomPopoverOpen &&
      !editBookmarkOpen &&
      !moreMenuOpen &&
      !extensionsOpen &&
      !aiReadyInfoOpen &&
      !contextMenu
    ) {
      return;
    }
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (sitePopoverOpen && popoverRef.current && !popoverRef.current.contains(target)) {
        setSitePopoverOpen(false);
      }
      if (
        downloadsOpen &&
        downloadsPopoverRef.current &&
        !downloadsPopoverRef.current.contains(target)
      ) {
        setDownloadsOpen(false);
      }
      if (zoomPopoverOpen && zoomPopoverRef.current && !zoomPopoverRef.current.contains(target)) {
        setZoomPopoverOpen(false);
      }
      if (
        editBookmarkOpen &&
        editBookmarkPopoverRef.current &&
        !editBookmarkPopoverRef.current.contains(target)
      ) {
        setEditBookmarkOpen(false);
      }
      if (moreMenuOpen && moreMenuPopoverRef.current && !moreMenuPopoverRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (
        extensionsOpen &&
        extensionsPopoverRef.current &&
        !extensionsPopoverRef.current.contains(target)
      ) {
        setExtensionsOpen(false);
      }
      if (aiReadyInfoOpen && aiReadyPopoverRef.current && !aiReadyPopoverRef.current.contains(target)) {
        setAiReadyInfoOpen(false);
      }
      if (contextMenu) setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSitePopoverOpen(false);
        setDownloadsOpen(false);
        setZoomPopoverOpen(false);
        setEditBookmarkOpen(false);
        setMoreMenuOpen(false);
        setExtensionsOpen(false);
        setAiReadyInfoOpen(false);
        setContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    sitePopoverOpen,
    downloadsOpen,
    zoomPopoverOpen,
    editBookmarkOpen,
    moreMenuOpen,
    extensionsOpen,
    fullExtensionsCenterOpen,
    aiReadyInfoOpen,
    contextMenu,
  ]);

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
      // Sync live SetWindowRgn cutout rects whenever floating overlays appear, resize, or disappear
      syncNativeViewportRef.current();
    };
    rafId = requestAnimationFrame(checkModal);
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
      const detail = (ev as CustomEvent<ExtendedBrowserEventDetail>).detail;
      if (!detail) return;
      if (detail.type === "download" && detail.download) {
        const rec = detail.download;
        const isPendingConfirm = (rec.state as string) === "pending_confirm";
        if (isPendingConfirm) {
          setSitePopoverOpen(false);
          setHistoryOpen(false);
          setBookmarksOpen(false);
          setTabManagerOpen(false);
          setMoreMenuOpen(false);
          setExtensionsOpen(false);
          setZoomPopoverOpen(false);
          setDownloadsOpen(true);
          setHasUnseenCompleteDownload(true);
          showDownloadFeedback(
            isEn
              ? `Safety check required: ${rec.fileName}`
              : `下载需确认（谨慎）：${rec.fileName}`,
            "error",
          );
        }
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
      if (detail.type === "focus") {
        const focusedTabId = detail.tabId;
        const curSplit = splitStateRef.current;
        if (curSplit.layout !== "none") {
          if (focusedTabId === curSplit.secondaryTabId) {
            setSplitState((prev) => ({ ...prev, focusedPane: "secondary" }));
            setState((prev) => selectBrowserTab(prev, focusedTabId));
          } else if (focusedTabId === curSplit.primaryTabId) {
            setSplitState((prev) => ({ ...prev, focusedPane: "primary" }));
            setState((prev) => selectBrowserTab(prev, focusedTabId));
          }
        } else {
          setState((prev) => selectBrowserTab(prev, focusedTabId));
        }
        return;
      }
      if (detail.type === "reopen-closed-tab") {
        handleReopenLastClosedRef.current();
        return;
      }
      if (detail.type === "zoom-changed") {
        const rawZoom = typeof detail.zoomFactor === "number" ? detail.zoomFactor : NaN;
        if (!Number.isFinite(rawZoom) || rawZoom <= 0.05) return;
        const targetId = detail.tabId || activeTabIdRef.current;
        const normalized = Math.max(0.25, Math.min(5.0, Math.round(rawZoom * 100) / 100));
        lastNativeZoomSyncRef.current = { tabId: targetId, zoomFactor: normalized };
        const targetTab = stateRef.current.tabs.find((t) => t.id === targetId);
        if (targetTab) {
          const dom = extractDomainFromUrl(targetTab.url);
          if (Math.round(normalized * 100) === Math.round(browserSettingsRef.current.defaultZoom * 100)) {
            clearDomainZoom(dom);
          } else {
            setDomainZoom(dom, normalized);
          }
        }
        if (targetId === activeTabIdRef.current) {
          setZoomLevel(normalized);
        }
        return;
      }
      if (detail.type === "zoom-shortcut") {
        const targetId = detail.tabId || activeTabIdRef.current;
        const targetTab = stateRef.current.tabs.find((t) => t.id === targetId);
        if (!targetTab) return;
        const dom = extractDomainFromUrl(targetTab.url);
        const curZoom =
          targetId === activeTabIdRef.current
            ? zoomLevelRef.current
            : getDomainZoom(dom, browserSettingsRef.current.defaultZoom);
        if (detail.delta === "in") {
          applyTabZoom(targetId, targetTab.url, curZoom + 0.1, false);
        } else if (detail.delta === "out") {
          applyTabZoom(targetId, targetTab.url, curZoom - 0.1, false);
        } else {
          applyTabZoom(targetId, targetTab.url, browserSettingsRef.current.defaultZoom, true);
        }
        return;
      }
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
      if (detail.type === "audio") {
        setState((prev) => setTabAudioPlaying(prev, detail.tabId, Boolean(detail.playing)));
        return;
      }
      if (detail.type === "adblock") {
        powerActions.setAdblockBlockedCount((c) => c + 1);
        return;
      }
      if (detail.type === "crashed") {
        const crashedTab = stateRef.current.tabs.find((t) => t.id === detail.tabId);
        setCrashedBanner({ tabId: detail.tabId, title: crashedTab?.title || detail.tabId });
        showActionToast(isEn ? "Tab crashed — recovery ready" : "标签页内核异常，已显示恢复工具条");
        return;
      }
      if (detail.type === "focus-tab") {
        if (detail.tabId && stateRef.current.tabs.some((t) => t.id === detail.tabId)) {
          setState((prev) => selectBrowserTab(prev, detail.tabId));
        }
        return;
      }
      if (detail.type === "close-tab") {
        if (detail.tabId && stateRef.current.tabs.some((t) => t.id === detail.tabId)) {
          setState((prev) => closeBrowserTab(prev, detail.tabId, isEn).state);
          ensuredNativeTabsRef.current.delete(detail.tabId);
          readyNativeTabsRef.current.delete(detail.tabId);
          void shellBridge.browserCloseTab?.(detail.tabId);
        }
        return;
      }
      if (detail.type === "ext-notify") {
        const title = (detail.title || "").trim();
        const msgText = (detail.message || "").trim();
        const combined = title && msgText ? `${title}：${msgText}` : title || msgText;
        if (combined) showActionToast(combined);
        return;
      }
      if (detail.type === "new-tab") {
        const fromCtrlClick = Boolean((detail as { fromCtrlClick?: boolean }).fromCtrlClick);
        const ctrlBg = browserSettingsRef.current.ctrlClickOpenInBackground;
        const prevState = stateRef.current;
        const nextState = applyNativeBrowserEvent(prevState, detail, isEn, {
          ctrlClickOpenInBackground: ctrlBg,
        });
        setState(nextState);
        const existingIds = new Set(prevState.tabs.map((t) => t.id));
        const created = nextState.tabs.find((t) => !existingIds.has(t.id));
        if (created && !isNewTabUrl(created.url)) {
          // Immediately ensure background/new tab so it begins loading without waiting to focus
          void ensureNativeTab(created);
        } else if (created && fromCtrlClick && ctrlBg) {
          ensuredNativeTabsRef.current.add(created.id);
        }
        return;
      }
      setState((prev) => applyNativeBrowserEvent(prev, detail, isEn));
    };
    window.addEventListener("tedcub:native-browser-event", onNativeEvent);
    return () => window.removeEventListener("tedcub:native-browser-event", onNativeEvent);
  }, [isNativeEngine, isEn, showDownloadFeedback, applyTabZoom, ensureNativeTab]);

  useEffect(() => {
    if (!isNativeEngine) return;
    const tabsToEnsure: BrowserTabRecord[] = [primaryTab];
    if (splitState.layout !== "none" && secondaryTab && secondaryTab.id !== primaryTab.id) {
      tabsToEnsure.push(secondaryTab);
    }
    for (const tab of tabsToEnsure) {
      if (isNewTabUrl(tab.url)) continue;
      const isSleeping = (tab.sleepLevel || "awake") !== "awake";
      if (!ensuredNativeTabsRef.current.has(tab.id)) {
        lastSyncPayloadRef.current = null;
        void ensureNativeTab(tab)?.finally(() => {
          if (
            activeTabIdRef.current === tab.id ||
            primaryTabRef.current.id === tab.id ||
            secondaryTabRef.current?.id === tab.id
          ) {
            scheduleForcedNativeResync();
          }
        });
      } else if (isSleeping) {
        setState((prev) => wakeBrowserTab(prev, tab.id));
        void wakeAndResyncNativeTab(tab.id, tab);
      }
    }
  }, [
    isNativeEngine,
    primaryTab.id,
    primaryTab.url,
    primaryTab.incognito,
    primaryTab.sleepLevel,
    primaryTab.muted,
    secondaryTab?.id,
    secondaryTab?.url,
    secondaryTab?.incognito,
    secondaryTab?.sleepLevel,
    secondaryTab?.muted,
    splitState.layout,
    ensureNativeTab,
    scheduleForcedNativeResync,
    wakeAndResyncNativeTab,
  ]);

  const anyVisibleTabNonBlank =
    !isNewTabUrl(primaryTab.url) ||
    (splitState.layout !== "none" && Boolean(secondaryTab && !isNewTabUrl(secondaryTab.url)));

  const nativeVisibility = computeNativeViewportVisibility({
    isNativeEngine,
    occluded,
    paneAnimating,
    modalOpen,
    docHidden,
    anyVisibleTabNonBlank,
    overlays: {
      sitePopover: sitePopoverOpen,
      history: historyOpen,
      bookmarks: bookmarksOpen,
      tabManager: tabManagerOpen,
      tabSearch: tabSearchOpen,
      reader: readerOpen,
      omnibox: omniboxOpen,
      downloads: downloadsOpen,
      zoomPopover: zoomPopoverOpen,
      editBookmark: editBookmarkOpen,
      moreMenu: moreMenuOpen,
      extensions: extensionsOpen || fullExtensionsCenterOpen || Boolean(extIconContextMenu),
      aiReadyInfo: aiReadyInfoOpen,
      bookmarksOverflow: bookmarksOverflowOpen,
      annotate: annotateOpen,
      elementPickerModal: Boolean(pickedElement),
      contextMenu: Boolean(contextMenu),
      commandPalette: powerActions.commandPaletteOpen,
      powerStudio: powerActions.powerStudioOpen,
      videoSubtitles: Boolean(powerActions.videoSubtitlesState),
    },
  });
  const nativeShouldShow = nativeVisibility.shouldShow;
  const activeOverlaysKey = nativeVisibility.activeOverlays.join(",");

  const prevNativeShouldShowRef = useRef(false);
  const prevPaneAnimatingRef = useRef(paneAnimating);

  // Fire-and-forget sync with exact integer deduplication + native resize anchor baseline (single or split panes).
  const syncNativeViewport = useCallback(() => {
    if (!isNativeEngine) return;
    const el = viewportRef.current;
    const dpr = typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const clientWidth = typeof window !== "undefined" ? Math.round(window.innerWidth * dpr) : 0;
    const clientHeight = typeof window !== "undefined" ? Math.round(window.innerHeight * dpr) : 0;
    let payload: SyncPayloadWithPanes;

    const toBounds = (rect: DOMRect) => ({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });

    if (!el || !nativeShouldShow) {
      payload = {
        visible: false,
        activeTabId: null,
        bounds: { x: 0, y: 0, width: 0, height: 0 },
        anchorMode,
        clientWidth,
        clientHeight,
      };
    } else if (splitStateRef.current.layout !== "none" && secondaryTabRef.current) {
      const pTab = primaryTabRef.current;
      const sTab = secondaryTabRef.current;
      const rect1 = viewportRef.current?.getBoundingClientRect();
      const rect2 = secondaryViewportRef.current?.getBoundingClientRect();
      const panes: NativeBrowserSplitPaneSync[] = [];
      if (rect1 && rect1.width >= 20 && rect1.height >= 20 && !isNewTabUrl(pTab.url)) {
        panes.push({ paneId: "primary", tabId: pTab.id, bounds: toBounds(rect1) });
      }
      if (rect2 && rect2.width >= 20 && rect2.height >= 20 && !isNewTabUrl(sTab.url)) {
        panes.push({ paneId: "secondary", tabId: sTab.id, bounds: toBounds(rect2) });
      }
      if (panes.length === 0) {
        payload = {
          visible: false,
          activeTabId: null,
          bounds: { x: 0, y: 0, width: 0, height: 0 },
          anchorMode,
          clientWidth,
          clientHeight,
        };
      } else {
        const focusedPaneSpec =
          splitStateRef.current.focusedPane === "secondary"
            ? panes.find((p) => p.paneId === "secondary") || panes[0]
            : panes.find((p) => p.paneId === "primary") || panes[0];
        const minX = Math.min(...panes.map((p) => p.bounds.x));
        const minY = Math.min(...panes.map((p) => p.bounds.y));
        const maxX = Math.max(...panes.map((p) => p.bounds.x + p.bounds.width));
        const maxY = Math.max(...panes.map((p) => p.bounds.y + p.bounds.height));
        const unionViewport = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        const unionRectLike = { left: minX, top: minY, right: maxX, bottom: maxY, width: unionViewport.width, height: unionViewport.height };
        const cutouts = clipCutoutRects(unionViewport, collectVisibleModalInfo(unionRectLike).floatingCutouts);
        payload = {
          visible: true,
          activeTabId: focusedPaneSpec.tabId,
          bounds: focusedPaneSpec.bounds,
          anchorMode,
          clientWidth,
          clientHeight,
          panes,
          cutouts,
        };
      }
    } else {
      const rect = el.getBoundingClientRect();
      const visible = rect.width >= 20 && rect.height >= 20;
      const boundsObj = toBounds(rect);
      const cutouts = visible
        ? clipCutoutRects(boundsObj, collectVisibleModalInfo(rect).floatingCutouts)
        : [];
      payload = {
        visible,
        activeTabId: visible ? activeTabIdRef.current : null,
        bounds: boundsObj,
        anchorMode,
        clientWidth,
        clientHeight,
        cutouts,
      };
    }

    if (!shouldSendBrowserSync(lastSyncPayloadRef.current, payload)) return;
    lastSyncPayloadRef.current = payload;
    const ext = getExtendedNativeBridge();
    void (ext.browserSyncState ?? shellBridge.browserSyncState)?.(payload);
  }, [isNativeEngine, nativeShouldShow, anchorMode]);
  syncNativeViewportRef.current = syncNativeViewport;

  useEffect(() => {
    if (!isNativeEngine) return;
    const animJustSettled = prevPaneAnimatingRef.current && !paneAnimating;
    const justBecameVisible = !prevNativeShouldShowRef.current && nativeShouldShow;
    const justHid = prevNativeShouldShowRef.current && !nativeShouldShow;
    prevPaneAnimatingRef.current = paneAnimating;
    prevNativeShouldShowRef.current = nativeShouldShow;
    if (justHid && !occluded && !docHidden) {
      void captureTabSnapshot(activeTabIdRef.current);
    }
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
    if (animJustSettled || justBecameVisible || activeOverlaysKey.length > 0) {
      rafId = requestAnimationFrame(() => {
        if (animJustSettled || justBecameVisible) lastSyncPayloadRef.current = null;
        syncNativeViewport();
      });
      settleTimer = window.setTimeout(() => {
        if (animJustSettled || justBecameVisible) lastSyncPayloadRef.current = null;
        syncNativeViewport();
      }, 60);
    }
    const el1 = viewportRef.current;
    const el2 = secondaryViewportRef.current;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleSync) : null;
    if (el1 && ro) ro.observe(el1);
    if (el2 && ro) ro.observe(el2);
    window.addEventListener("resize", scheduleSync);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (settleTimer) window.clearTimeout(settleTimer);
      ro?.disconnect();
      window.removeEventListener("resize", scheduleSync);
    };
  }, [
    isNativeEngine,
    syncNativeViewport,
    paneAnimating,
    nativeShouldShow,
    activeTab.id,
    activeTab.url,
    primaryTab.id,
    primaryTab.url,
    secondaryTab?.id,
    secondaryTab?.url,
    splitState.layout,
    splitState.ratio,
    splitState.focusedPane,
    layoutMode,
    verticalCollapsed,
    activeOverlaysKey,
  ]);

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
            if (ev.data.ctrlClick === true) {
              const sourceTab = stateRef.current.tabs.find((t) => t.id === sourceTabId);
              const openBg = browserSettingsRef.current.ctrlClickOpenInBackground;
              setState((prev) =>
                openOrFocusBrowserTab(
                  prev,
                  parsed.href,
                  {
                    incognito: sourceTab?.incognito,
                    forceNew: true,
                    afterTabId: sourceTabId,
                    background: openBg,
                  },
                  isEn,
                ).state,
              );
            } else {
              setState((prev) => navigateBrowserTab(prev, sourceTabId, parsed.href, isEn));
            }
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

  const navigateTabById = useCallback(
    (tabId: string, rawUrl: string) => {
      const normalized = resolveInputUrl(rawUrl);
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      setState((prev) => navigateBrowserTab(prev, tabId, normalized, isEn));
      if (isNativeEngine && !isNewTabUrl(normalized)) {
        if (!ensuredNativeTabsRef.current.has(tabId)) {
          void ensureNativeTab({
            id: tabId,
            url: normalized,
            incognito: Boolean(target?.incognito),
            muted: Boolean(target?.muted),
          });
        } else {
          void shellBridge.browserNavigate?.({ tabId, url: normalized });
        }
      } else if (!isNativeEngine) {
        setReloadNonces((prev) => ({ ...prev, [tabId]: (prev[tabId] || 0) + 1 }));
      }
    },
    [ensureNativeTab, isEn, isNativeEngine, resolveInputUrl],
  );

  const navigateActiveTab = useCallback(
    (rawUrl: string) => {
      navigateTabById(activeTab.id, rawUrl);
    },
    [activeTab.id, navigateTabById],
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
    async (
      query: string,
      forward = true,
      opts?: { caseSensitive?: boolean; regex?: boolean; direction?: "next" | "prev" | "stay" },
    ): Promise<boolean> => {
      const q = query.trim();
      const tabId = activeTabIdRef.current;
      if (!isNativeEngine || !shellBridge.browserExecScript) return false;
      if (!q) {
        setFindStats({ total: 0, activeIndex: 0 });
        await shellBridge.browserExecScript({ tabId, script: buildClearEnhancedFindScript() }).catch(() => {});
        return false;
      }
      const script = buildEnhancedFindScript({
        query: q,
        caseSensitive: opts?.caseSensitive ?? findCaseSensitive,
        regex: opts?.regex ?? findRegex,
        direction: opts?.direction ?? (forward ? "next" : "prev"),
      });
      const res = await shellBridge.browserExecScript({ tabId, script });
      const data = (res?.result && typeof res.result === "object"
        ? (res.result as BrowserFindResult)
        : { total: 0, activeIndex: 0 }) as BrowserFindResult;
      setFindStats({
        total: typeof data.total === "number" ? data.total : 0,
        activeIndex: typeof data.activeIndex === "number" ? data.activeIndex : 0,
        error: data.error,
      });
      return (data.total || 0) > 0;
    },
    [isNativeEngine, findCaseSensitive, findRegex],
  );

  const handleCloseFindBar = useCallback(() => {
    setFindOpen(false);
    setFindStats({ total: 0, activeIndex: 0 });
    const tabId = activeTabIdRef.current;
    if (isNativeEngine && shellBridge.browserExecScript && tabId) {
      void shellBridge.browserExecScript({ tabId, script: buildClearEnhancedFindScript() }).catch(() => {});
    }
  }, [isNativeEngine]);

  // SE-5: Automatic crash-resilient session persistence (debounced)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      saveBrowserAutoSession(state, {
        layout: splitState.layout,
        secondaryTabId: splitState.secondaryTabId,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [state, splitState.layout, splitState.secondaryTabId]);

  // QW-4: When active tab errors, automatically check offline FTS5 archive for a local snapshot
  useEffect(() => {
    if (!activeTab.error || !/^https?:\/\//i.test(activeTab.url)) {
      setOfflineArchiveHint(null);
      return;
    }
    let cancelled = false;
    void browserExpansionApi
      .searchArchive(activeTab.url, 3)
      .then((res) => {
        if (cancelled || !res.ok || !res.items?.length) return;
        const hit = res.items[0];
        setOfflineArchiveHint({ id: hit.id, title: hit.title || hit.url, url: hit.url });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab.error, activeTab.url]);

  // SE-4: Install Selection Floating AI Bar on active native web page & consume user actions
  useEffect(() => {
    const isBlank = isNewTabUrl(activeTab.url);
    if (!isNativeEngine || isBlank || !shellBridge.browserExecScript) return;
    const tabId = activeTab.id;
    let cancelled = false;
    void shellBridge.browserExecScript({ tabId, script: INSTALL_SELECTION_AI_BAR_SCRIPT }).catch(() => {});
    const poll = window.setInterval(async () => {
      if (cancelled || document.hidden || activeTabIdRef.current !== tabId) return;
      try {
        const res = await shellBridge.browserExecScript?.({
          tabId,
          script: CONSUME_SELECTION_AI_ACTION_SCRIPT,
        });
        const act = res?.result as
          | { action?: string; text?: string; url?: string; title?: string }
          | null
          | undefined;
        if (!act || !act.text) return;
        if (act.action === "archive") {
          void browserExpansionApi
            .saveArchiveSnapshot({
              url: act.url || activeTab.url,
              title: act.title || activeTab.title || act.url || "Clip",
              markdown: `> ${act.text}\n\nSource: ${act.url || activeTab.url}`,
            })
            .then(() => {
              showActionToast(isEn ? "Selection clipped to offline archive" : "已剪藏划选内容到离线档案库", "ok");
            })
            .catch(() => {});
          return;
        }
        const prefixMap: Record<string, string> = {
          explain: isEn ? "Please explain this excerpt clearly:" : "请通俗清晰地解释下面这段网页摘录：",
          translate: isEn ? "Please translate this excerpt into natural Chinese:" : "请将下面这段网页摘录翻译为自然流畅的中文：",
          summarize: isEn ? "Please summarize the key points of this excerpt:" : "请提炼下面这段网页摘录的核心要点：",
          chat: isEn ? "Regarding this excerpt from the page:" : "关于这段网页内容：",
        };
        const prefix = prefixMap[act.action || "chat"] || prefixMap.chat;
        const msg = `${prefix}\n\n> ${act.text}\n\n（来源：${act.title || ""} ${act.url || activeTab.url}）`;
        onCiteToPartner?.({ text: msg });
        showActionToast(isEn ? "Sent selection to AI chat" : "已将划选内容发送给当前 AI 对话", "ok");
      } catch {
        // ignore transient eval errors
      }
    }, 900);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
    };
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.title, isEn, onCiteToPartner, showActionToast]);

  // QW-5: Split-view synchronized scrolling
  useEffect(() => {
    if (!splitSyncScroll || !isNativeEngine || splitState.layout === "none" || !secondaryTab) return;
    let lastRatio = -1;
    const timer = window.setInterval(async () => {
      if (document.hidden || !shellBridge.browserExecScript) return;
      const srcId = splitState.focusedPane === "secondary" ? secondaryTab.id : primaryTab.id;
      const dstId = splitState.focusedPane === "secondary" ? primaryTab.id : secondaryTab.id;
      if (!srcId || !dstId || srcId === dstId) return;
      try {
        const res = await shellBridge.browserExecScript({ tabId: srcId, script: GET_SCROLL_RATIO_SCRIPT });
        const ratio = typeof (res?.result as { ratio?: number } | undefined)?.ratio === "number"
          ? (res?.result as { ratio: number }).ratio
          : -1;
        if (ratio >= 0 && Math.abs(ratio - lastRatio) > 0.004) {
          lastRatio = ratio;
          await shellBridge.browserExecScript({ tabId: dstId, script: buildSetScrollRatioScript(ratio) });
        }
      } catch {
        // ignore
      }
    }, 320);
    return () => window.clearInterval(timer);
  }, [splitSyncScroll, isNativeEngine, splitState.layout, splitState.focusedPane, primaryTab.id, secondaryTab]);

  const handleReopenLastClosed = useCallback(() => {
    const { state: next, reopenedTabId } = reopenLastClosedBrowserTab(stateRef.current, isEn);
    if (!reopenedTabId) {
      showActionToast(
        isEn ? "No recently closed web page to restore" : "暂无可恢复的上个被关闭网页",
        "info",
        1800,
      );
      return;
    }
    setState(next);
    const target = next.tabs.find((t) => t.id === reopenedTabId);
    if (isNativeEngine && target && !isNewTabUrl(target.url)) {
      void ensureNativeTab(target)?.finally(() => {
        if (activeTabIdRef.current === reopenedTabId) {
          scheduleForcedNativeResync();
        }
      });
      scheduleForcedNativeResync();
    }
    if (target) {
      showActionToast(
        isEn
          ? `Restored tab: ${target.title || target.url}`
          : `已恢复关闭的网页：${target.title || target.url}`,
        "ok",
        2200,
      );
    }
  }, [ensureNativeTab, isEn, isNativeEngine, scheduleForcedNativeResync, showActionToast]);
  handleReopenLastClosedRef.current = handleReopenLastClosed;

  // Persist browsing history and record visits for non-incognito pages.
  useEffect(() => {
    saveBrowserHistory(historyEntries);
  }, [historyEntries]);

  useEffect(() => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) return;
    if (activeTab.isLoading) return;
    const t = window.setTimeout(() => {
      void captureTabSnapshot(activeTab.id);
    }, 240);
    return () => window.clearTimeout(t);
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.isLoading, captureTabSnapshot]);

  useEffect(() => {
    saveBrowserBookmarks(bookmarks);
  }, [bookmarks]);

  useEffect(() => {
    saveBookmarkFolders(bookmarkFolders);
  }, [bookmarkFolders]);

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
    if (!readyNativeTabsRef.current.has(activeTab.id)) return;
    const synced = lastNativeZoomSyncRef.current;
    if (synced && synced.tabId === activeTab.id && Math.abs(synced.zoomFactor - zoomLevel) < 0.001) {
      lastNativeZoomSyncRef.current = null;
      return;
    }
    const clamped = Math.max(0.25, Math.min(5.0, zoomLevel));
    const ext = getExtendedNativeBridge();
    if (ext.browserSetTabZoom) {
      void ext
        .browserSetTabZoom({ tabId: activeTab.id, zoomFactor: clamped })
        .catch(() => false)
        .then((ok) => {
          if (!ok) {
            void safeExecTabScript(
              activeTab.id,
              `document.documentElement.style.zoom = ${JSON.stringify(clamped === 1 ? "" : String(clamped))};`,
            );
          }
        });
    } else {
      void safeExecTabScript(
        activeTab.id,
        `document.documentElement.style.zoom = ${JSON.stringify(clamped === 1 ? "" : String(clamped))};`,
      );
    }
  }, [isNativeEngine, activeTab.id, activeTab.url, zoomLevel, safeExecTabScript]);

  useEffect(() => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) return;
    if (!readyNativeTabsRef.current.has(activeTab.id)) return;
    void syncNativeTabMuted(activeTab.id, Boolean(activeTab.muted));
  }, [isNativeEngine, activeTab.id, activeTab.url, activeTab.muted, syncNativeTabMuted]);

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
    (
      url?: string,
      options?: {
        incognito?: boolean;
        forceNew?: boolean;
        background?: boolean;
        afterTabId?: string;
        fromCtrlClick?: boolean;
      },
    ) => {
      const fallbackUrl = browserSettingsRef.current.newTabHomeUrl?.trim() || BROWSER_NEW_TAB_URL;
      const resolvedUrl = url ? url : fallbackUrl;
      const resolvedOptions = options?.fromCtrlClick
        ? {
            ...options,
            forceNew: true,
            background: options.background ?? browserSettingsRef.current.ctrlClickOpenInBackground,
            afterTabId: options.afterTabId ?? stateRef.current.activeTabId,
          }
        : options;
      const { state: next, tabId } = openOrFocusBrowserTab(
        stateRef.current,
        resolvedUrl,
        resolvedOptions,
        isEn,
      );
      setState(next);
      const targetTab = next.tabs.find((t) => t.id === tabId);
      if (isNativeEngine && targetTab && !isNewTabUrl(targetTab.url)) {
        if (!ensuredNativeTabsRef.current.has(tabId)) {
          ensuredNativeTabsRef.current.add(tabId);
          const pid = activeProfileIdRef.current;
          const pxy = pid && pid !== "default" ? profileProxyMapRef.current.get(pid) : undefined;
          void shellBridge
            .browserEnsureTab?.({
              tabId,
              url: targetTab.url,
              incognito: Boolean(targetTab.incognito),
              ...(pid && pid !== "default" ? { profileId: pid } : {}),
              ...(pxy ? { proxyServer: pxy } : {}),
            })
            ?.then((ok) => {
              if (ok) readyNativeTabsRef.current.add(tabId);
            })
            .catch(() => undefined);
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
        readyNativeTabsRef.current.delete(closedTab.id);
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
          readyNativeTabsRef.current.delete(id);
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
          readyNativeTabsRef.current.delete(id);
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
        const pid = activeProfileIdRef.current;
        const pxy = pid && pid !== "default" ? profileProxyMapRef.current.get(pid) : undefined;
        void shellBridge.browserEnsureTab?.({
          tabId: duplicatedTabId,
          url: target.url,
          incognito: Boolean(target.incognito),
          ...(pid && pid !== "default" ? { profileId: pid } : {}),
          ...(pxy ? { proxyServer: pxy } : {}),
        });
      }
    },
    [isEn, isNativeEngine],
  );

  const handleToggleMuteTab = useCallback(
    (tabId: string) => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      const nextMuted = !target?.muted;
      setState((prev) => toggleMuteBrowserTab(prev, tabId));
      void syncNativeTabMuted(tabId, nextMuted);
    },
    [syncNativeTabMuted],
  );

  const handleDropUrlOnTab = useCallback(
    (tabId: string, url: string) => {
      const target = stateRef.current.tabs.find((t) => t.id === tabId);
      if (!target) return;
      if ((target.sleepLevel || "awake") !== "awake") {
        setState((prev) => wakeBrowserTab(prev, tabId));
      }
      navigateTabById(tabId, url);
    },
    [navigateTabById],
  );

  const handleDropUrlInsertAt = useCallback(
    (insertIndex: number, url: string) => {
      const normalized = resolveInputUrl(url);
      const { state: next, tabId } = insertBrowserTabAt(
        stateRef.current,
        normalized,
        insertIndex,
        { background: false },
        isEn,
      );
      setState(next);
      const created = next.tabs.find((t) => t.id === tabId);
      if (isNativeEngine && created && !isNewTabUrl(created.url)) {
        void ensureNativeTab(created)?.finally(() => {
          if (activeTabIdRef.current === tabId) scheduleForcedNativeResync();
        });
      }
    },
    [ensureNativeTab, isEn, isNativeEngine, resolveInputUrl, scheduleForcedNativeResync],
  );

  const handleReorderTab = useCallback((fromTabId: string, toIndex: number) => {
    setState((prev) => reorderBrowserTab(prev, fromTabId, toIndex));
  }, []);

  const handleSetSplitLayout = useCallback(
    (layout: BrowserSplitLayout, targetSecondaryTabId?: string | null) => {
      if (layout === "none") {
        setSplitState((prev) => ({
          layout: "none",
          ratio: prev.ratio,
          primaryTabId: activeTabIdRef.current,
          secondaryTabId: null,
          focusedPane: "primary",
        }));
        scheduleForcedNativeResync();
        return;
      }
      const res = enterSplitView(
        stateRef.current,
        splitStateRef.current,
        layout,
        targetSecondaryTabId,
        isEn,
      );
      setState(res.state);
      setSplitState(res.split);
      if (res.createdTabId && isNativeEngine) {
        const created = res.state.tabs.find((t) => t.id === res.createdTabId);
        if (created && !isNewTabUrl(created.url)) {
          void ensureNativeTab(created);
        }
      }
      scheduleForcedNativeResync();
    },
    [ensureNativeTab, isEn, isNativeEngine, scheduleForcedNativeResync],
  );

  const handleFocusPane = useCallback(
    (pane: BrowserFocusedPane) => {
      const curSplit = splitStateRef.current;
      if (curSplit.layout === "none") return;
      const targetTabId = pane === "secondary" ? curSplit.secondaryTabId : curSplit.primaryTabId;
      setSplitState((prev) => ({ ...prev, focusedPane: pane }));
      if (targetTabId && stateRef.current.activeTabId !== targetTabId) {
        setState((prev) => selectBrowserTab(prev, targetTabId));
      }
    },
    [],
  );

  const handleOpenInSplit = useCallback(
    (tabId: string) => {
      const curSplit = splitStateRef.current;
      const nextLayout: Exclude<BrowserSplitLayout, "none"> =
        curSplit.layout === "none" ? "horizontal" : curSplit.layout;
      if (curSplit.layout === "none" && tabId === stateRef.current.activeTabId) {
        // Put another tab in primary if available, or just open split with a new secondary tab
        handleSetSplitLayout(nextLayout);
        return;
      }
      handleSetSplitLayout(nextLayout, tabId);
    },
    [handleSetSplitLayout],
  );

  const handleSplitDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (splitStateRef.current.layout === "none") return;
      e.preventDefault();
      const container = splitContainerRef.current;
      if (!container) return;
      const isHorizontal = splitStateRef.current.layout === "horizontal";

      const updateFromPointer = (clientX: number, clientY: number) => {
        const rect = container.getBoundingClientRect();
        const rawRatio = isHorizontal
          ? (clientX - rect.left) / Math.max(1, rect.width)
          : (clientY - rect.top) / Math.max(1, rect.height);
        const clamped = clampSplitRatio(rawRatio);
        setSplitState((prev) => ({ ...prev, ratio: clamped }));
      };

      const onMove = (moveEv: PointerEvent) => {
        updateFromPointer(moveEv.clientX, moveEv.clientY);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        scheduleForcedNativeResync();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [scheduleForcedNativeResync],
  );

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

  const currentBookmarkRecord = useMemo(
    () => findBookmarkByUrl(bookmarks, activeTab.url),
    [bookmarks, activeTab.url],
  );

  const handleCreateBookmarkFolder = useCallback(
    (rawName: string, parentFolder?: string): string | null => {
      const res = createBookmarkFolder(bookmarkFoldersRef.current, rawName, parentFolder);
      if (res.ok && res.created) {
        bookmarkFoldersRef.current = res.folders;
        setBookmarkFolders(res.folders);
        return res.created;
      }
      return null;
    },
    [],
  );

  const handleDeleteBookmarkFolder = useCallback((folderName: string) => {
    const res = deleteBookmarkFolder(bookmarksRef.current, bookmarkFoldersRef.current, folderName);
    bookmarksRef.current = res.list;
    bookmarkFoldersRef.current = res.folders;
    setBookmarks(res.list);
    setBookmarkFolders(res.folders);
  }, []);

  const handleMoveBookmark = useCallback(
    (
      dragId: string,
      target: { targetId?: string; position?: "before" | "after"; folderPath?: string },
    ) => {
      const next = moveBookmarkItem(bookmarksRef.current, dragId, target);
      if (next !== bookmarksRef.current) {
        bookmarksRef.current = next;
        setBookmarks(next);
      }
    },
    [],
  );

  const handleMoveBookmarkFolder = useCallback(
    (dragPath: string, targetPath: string, placement: "before" | "after" | "inside") => {
      const res = moveBookmarkFolder(
        bookmarksRef.current,
        bookmarkFoldersRef.current,
        dragPath,
        targetPath,
        placement,
      );
      if (res.movedPath) {
        bookmarksRef.current = res.list;
        bookmarkFoldersRef.current = res.folders;
        setBookmarks(res.list);
        setBookmarkFolders(res.folders);
      }
    },
    [],
  );

  const handleStarButtonClick = useCallback(() => {
    if (isNewTabUrl(activeTab.url)) return;
    void captureTabSnapshot(activeTab.id);
    setBookmarks((prev) => {
      if (isUrlBookmarked(prev, activeTab.url)) return prev;
      return upsertBrowserBookmark(prev, {
        url: activeTab.url,
        title: activeTab.title || activeTab.url,
      }).list;
    });
    setSitePopoverOpen(false);
    setDownloadsOpen(false);
    setMoreMenuOpen(false);
    setExtensionsOpen(false);
    setZoomPopoverOpen(false);
    setAiReadyInfoOpen(false);
    setEditBookmarkOpen(true);
  }, [activeTab.id, activeTab.url, activeTab.title, captureTabSnapshot]);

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
          readyNativeTabsRef.current.delete(id);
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

  const dispatchToPartnerOrToast = useCallback(
    (payload: { text: string; attachment?: ChatAttachment }, successMsg: string) => {
      const hasTextarea =
        typeof document !== "undefined" && Boolean(document.querySelector("textarea"));
      if (onCiteToPartnerRef.current) {
        onCiteToPartnerRef.current(payload);
        if (!hasTextarea) {
          showActionToast(
            isEn
              ? `${successMsg} (chat panel may be collapsed)`
              : `${successMsg}（若未看到输入框请展开对话区）`,
            "info",
            4200,
          );
        } else {
          showActionToast(successMsg, "ok", 3800);
        }
        return true;
      }
      window.dispatchEvent(
        new CustomEvent("tedcub:insert-composer-quote", { detail: { text: payload.text } }),
      );
      showActionToast(
        isEn
          ? `${successMsg} (dispatched to composer)`
          : `${successMsg}（已写入草稿事件）`,
        "info",
        4000,
      );
      return true;
    },
    [isEn, showActionToast],
  );

  const extractCurrentPageExcerpt = useCallback(async () => {
    const tab = activeTab;
    if (!isNativeEngine || !shellBridge.browserExecScript) {
      return { title: tab.title || tab.url, url: tab.url, excerpt: "" };
    }
    try {
      const res = await shellBridge.browserExecScript({
        tabId: tab.id,
        script: `(function(){var main=document.querySelector('main, article, [role="main"]')||document.body;var txt=(main?(main.innerText||main.textContent||''):'').replace(/\\n{3,}/g,'\\n\\n').trim();return {title:document.title||'',url:location.href,excerpt:txt.slice(0,1800)};})()`,
      });
      const r = (res?.result || {}) as { title?: string; url?: string; excerpt?: string };
      return {
        title: r.title || tab.title || tab.url,
        url: r.url || tab.url,
        excerpt: typeof r.excerpt === "string" ? r.excerpt.trim() : "",
      };
    } catch {
      return { title: tab.title || tab.url, url: tab.url, excerpt: "" };
    }
  }, [activeTab, isNativeEngine]);

  const handleCitePageWithExcerpt = useCallback(async () => {
    if (isNewTabUrl(activeTab.url)) return;
    setBusyAction("cite");
    try {
      const info = await extractCurrentPageExcerpt();
      const snippet = info.excerpt
        ? `参考网页：${info.title}\n${info.url}\n\n> ${info.excerpt.slice(0, 700).replace(/\n/g, "\n> ")}`
        : `参考网页：[${info.title || info.url}](${info.url})`;
      dispatchToPartnerOrToast(
        { text: snippet },
        isEn ? "Cited page to chat input" : "已引用当前页到输入框",
      );
    } finally {
      setBusyAction(null);
    }
  }, [activeTab.url, dispatchToPartnerOrToast, extractCurrentPageExcerpt, isEn]);

  const handleSummarizePageWithExcerpt = useCallback(async () => {
    if (isNewTabUrl(activeTab.url)) return;
    setBusyAction("sum");
    try {
      const info = await extractCurrentPageExcerpt();
      const prompt = info.excerpt
        ? `请总结以下网页的核心要点与关键结论：\n\n标题：${info.title}\n链接：${info.url}\n\n正文摘录：\n${info.excerpt}`
        : `请读取并总结这个网页的核心要点（可直接使用 tedcub_builtin_browser）：${info.url}`;
      dispatchToPartnerOrToast(
        { text: prompt },
        isEn ? "Summary prompt ready in chat input" : "已填入总结指令到输入框",
      );
    } finally {
      setBusyAction(null);
    }
  }, [activeTab.url, dispatchToPartnerOrToast, extractCurrentPageExcerpt, isEn]);

  const handleScreenshotToPartner = useCallback(async () => {
    if (isNewTabUrl(activeTab.url)) return;
    if (!isNativeEngine || !shellBridge.browserCaptureScreenshot) {
      showActionToast(isEn ? "Requires native desktop engine" : "截图功能需桌面原生内核", "error");
      return;
    }
    setMoreMenuOpen(false);
    setBusyAction("shot");
    try {
      await new Promise((r) => window.setTimeout(r, 120));
      const shot = await withBridgeTimeout(
        shellBridge.browserCaptureScreenshot({ tabId: activeTab.id }),
        6500,
      );
      if (!shot?.dataUrl) {
        showActionToast(isEn ? "Screenshot capture failed" : "截图失败，请稍后重试", "error");
        return;
      }
      const saveRes = await fetch("/api/builtin-browser/save-screenshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataUrl: shot.dataUrl, prefix: "browser" }),
      });
      const saved = (await saveRes.json()) as { ok?: boolean; filePath?: string; bytes?: number };
      if (!saved.ok || !saved.filePath) {
        showActionToast(isEn ? "Failed to save screenshot" : "保存截图失败", "error");
        return;
      }
      const fileName = saved.filePath.split(/[/\\]/).pop() || "screenshot.png";
      dispatchToPartnerOrToast(
        {
          text: `内置浏览器当前页面截图（${shot.title || activeTab.title || activeTab.url}，${shot.url || activeTab.url}）：`,
          attachment: {
            id: `bshot_${Date.now()}`,
            name: fileName,
            mimeType: "image/png",
            size: saved.bytes || 0,
            kind: "image",
            localPath: saved.filePath,
            url: `/api/artifacts/raw?path=${encodeURIComponent(saved.filePath)}`,
          },
        },
        isEn ? "Screenshot attached to chat input" : "截图已附带到对话输入框",
      );
    } catch {
      showActionToast(isEn ? "Screenshot failed" : "截图失败", "error");
    } finally {
      setBusyAction(null);
    }
  }, [activeTab.id, activeTab.title, activeTab.url, dispatchToPartnerOrToast, isEn, isNativeEngine, showActionToast]);

  const handleAnnotatePage = useCallback(async () => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) {
      showActionToast(
        isEn
          ? "Visual annotation requires native desktop engine on an open page"
          : "视觉标注需在桌面原生内核下打开网页后使用",
        "error",
      );
      return;
    }
    // Close floating menus FIRST and capture BEFORE opening the fullscreen annotation modal:
    // hiding native WebView2 (IsVisible=false) pauses Chromium compositor and stalls CapturePreviewAsync.
    setMoreMenuOpen(false);
    setEditBookmarkOpen(false);
    setBookmarksOverflowOpen(false);
    setBusyAction("annotate");
    setAnnotateError(null);
    setAnnotateScreenshot(null);
    setAnnotateDomProbe(null);
    showActionToast(
      isEn
        ? "Capturing page screenshot & DOM elements…"
        : "正在截取网页画面并探测交互元素…",
      "info",
      4000,
    );
    try {
      await new Promise((r) => window.setTimeout(r, 120));
      if (!ensuredNativeTabsRef.current.has(activeTab.id)) {
        await withBridgeTimeout(ensureNativeTab(activeTab), 3000);
      }
      const [shotVal, probeVal] = await Promise.all([
        withBridgeTimeout(
          shellBridge.browserCaptureScreenshot?.({ tabId: activeTab.id }),
          6500,
        ),
        withBridgeTimeout(
          shellBridge.browserExecScript?.({
            tabId: activeTab.id,
            script: `(function(){var seen={};var els=Array.from(document.querySelectorAll('button,a,input,select,textarea,[role="button"],[role="link"],[role="tab"],[role="menuitem"],img,svg,video,canvas,h1,h2,h3,h4,h5,label,li,td,th,p,span')).map(function(el){var st=getComputedStyle(el);if(st.display==='none'||st.visibility==='hidden'||st.opacity==='0')return null;var r=el.getBoundingClientRect();if(r.width<4||r.height<4||r.right<0||r.bottom<0||r.left>innerWidth||r.top>innerHeight)return null;var x=Math.max(0,Math.round(r.x));var y=Math.max(0,Math.round(r.y));var w=Math.min(innerWidth-x,Math.round(r.width));var h=Math.min(innerHeight-y,Math.round(r.height));if(w<4||h<4)return null;var k=x+','+y+','+w+','+h;if(seen[k])return null;seen[k]=1;var id=el.id?'#'+el.id:'';var cls=typeof el.className==='string'&&el.className.trim()?'.'+el.className.trim().split(/\\s+/).slice(0,2).join('.'):'';var txt=(el.innerText||el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.getAttribute('alt')||'').trim().slice(0,48);if(el.tagName==='SPAN'&&!txt)return null;return {tag:el.tagName.toLowerCase(),text:txt,selector:(el.tagName.toLowerCase()+id+cls).slice(0,64),x:x,y:y,w:w,h:h};}).filter(Boolean).slice(0,160);return JSON.stringify({title:document.title,url:location.href,vw:innerWidth,vh:innerHeight,elements:els});})()`,
          }),
          2500,
        ),
      ]);

      const resolvedDataUrl = shotVal?.dataUrl || tabSnapshots[activeTab.id] || null;
      if (!resolvedDataUrl) {
        setAnnotateError(
          isEn
            ? "Failed to capture webpage screenshot. Please make sure the page has finished loading."
            : "截取网页画面超时或失败，请确认网页已加载完成后重试。",
        );
      } else {
        setAnnotateScreenshot(resolvedDataUrl);
      }

      if (probeVal) {
        const rawProbe =
          typeof probeVal === "string"
            ? probeVal
            : (probeVal as { result?: unknown }).result;
        if (typeof rawProbe === "string" && rawProbe.trim()) {
          try {
            const parsed = JSON.parse(rawProbe) as BrowserDomProbeResult;
            if (parsed && Array.isArray(parsed.elements)) {
              setAnnotateDomProbe(parsed);
            }
          } catch {
            // ignore probe JSON parse error
          }
        }
      }
      setActionToast(null);
      setAnnotateLoading(false);
      setAnnotateOpen(true);
    } catch (err) {
      setAnnotateError(err instanceof Error ? err.message : String(err));
      setAnnotateLoading(false);
      setAnnotateOpen(true);
    } finally {
      setAnnotateLoading(false);
      setBusyAction(null);
    }
  }, [isNativeEngine, isEn, activeTab, ensureNativeTab, tabSnapshots, showActionToast]);

  const handleStopElementPicker = useCallback(
    async (silent = false) => {
      setElementPickerActive(false);
      if (isNativeEngine && !isNewTabUrl(activeTab.url)) {
        try {
          await withBridgeTimeout(
            shellBridge.browserExecScript?.({
              tabId: activeTab.id,
              script: STOP_ELEMENT_PICKER_SCRIPT,
            }),
            1500,
          );
        } catch {
          // ignore cleanup failure if tab closed or navigated
        }
      }
      if (!silent) {
        showActionToast(
          isEn ? "Element selection cancelled" : "已退出元素选择模式",
          "info",
          2400,
        );
      }
    },
    [activeTab.id, activeTab.url, isEn, isNativeEngine, showActionToast],
  );

  const handleStartElementPicker = useCallback(async () => {
    if (!isNativeEngine || isNewTabUrl(activeTab.url)) {
      showActionToast(
        isEn
          ? "Element picker requires native desktop engine on an open page"
          : "选择元素需在桌面原生内核下打开网页后使用",
        "error",
      );
      return;
    }
    setMoreMenuOpen(false);
    setEditBookmarkOpen(false);
    setBookmarksOverflowOpen(false);
    setPickedElement(null);
    try {
      await new Promise((r) => window.setTimeout(r, 120));
      if (!ensuredNativeTabsRef.current.has(activeTab.id)) {
        await withBridgeTimeout(ensureNativeTab(activeTab), 3000);
      }
      const res = await withBridgeTimeout(
        shellBridge.browserExecScript?.({
          tabId: activeTab.id,
          script: START_ELEMENT_PICKER_SCRIPT,
        }),
        2500,
      );
      if (!res) {
        showActionToast(
          isEn
            ? "Failed to activate element picker on this page"
            : "当前页面无法启用元素选择，请确认页面已加载完成",
          "error",
        );
        return;
      }
      setElementPickerActive(true);
      showActionToast(
        isEn
          ? "Hover and click any element on the page (Esc to cancel)"
          : "请在网页上移动鼠标并点击任意元素（按 Esc 取消）",
        "info",
        3600,
      );
    } catch {
      showActionToast(
        isEn ? "Failed to start element picker" : "启动元素选择失败",
        "error",
      );
    }
  }, [activeTab, ensureNativeTab, isEn, isNativeEngine, showActionToast]);

  useEffect(() => {
    if (!elementPickerActive || !isNativeEngine) return;
    let cancelled = false;
    const tabId = activeTab.id;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void (async () => {
        try {
          const res = await withBridgeTimeout(
            shellBridge.browserExecScript?.({
              tabId,
              script: POLL_ELEMENT_PICKER_SCRIPT,
            }),
            1200,
          );
          if (cancelled || !res) return;
          const polled = parseElementPickerPollResult(res);
          if (polled.status === "picked" && polled.element) {
            setElementPickerActive(false);
            setPickedElement(polled.element);
          } else if (polled.status === "cancelled") {
            setElementPickerActive(false);
            showActionToast(
              isEn ? "Element selection cancelled" : "已取消元素选择",
              "info",
              2200,
            );
          }
        } catch {
          // ignore transient poll errors while navigating
        }
      })();
    }, 260);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [elementPickerActive, isNativeEngine, activeTab.id, isEn, showActionToast]);

  // Exit picker mode if user switches tabs
  useEffect(() => {
    if (elementPickerActive) {
      setElementPickerActive(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab.id]);

  const handleAddPickedElementToChat = useCallback(
    (element: PickedDomElement, comment: string) => {
      const formatted = formatPickedElementForChat(element, comment, isEn);
      setPickedElement(null);
      dispatchToPartnerOrToast(
        { text: formatted },
        isEn
          ? "Selected element & comment added to chat input"
          : "已将选中元素与评论添加到对话输入框",
      );
    },
    [dispatchToPartnerOrToast, isEn],
  );

  const handleOpenExternalBrowserUrls = useCallback(
    async (rawUrls: string[]) => {
      const { urls, skippedCount, truncatedCount } = prepareExternalBrowserUrls(rawUrls);
      if (urls.length === 0) {
        showActionToast(
          isEn ? "No valid web URLs selected to open externally" : "选中的项目中没有可外部打开的网页地址",
          "info",
          2600,
        );
        return;
      }

      try {
        const res =
          urls.length === 1
            ? await api.openBuiltinBrowserExternal(urls[0])
            : await api.openBuiltinBrowserExternalBatch(urls);
        if (res?.ok) {
          const opened = res.openedCount ?? urls.length;
          if (opened === 1 && truncatedCount === 0) {
            showActionToast(
              isEn ? "Opened in system default browser" : "已在外部默认浏览器打开",
              "ok",
              2800,
            );
          } else {
            const extraNote =
              truncatedCount > 0
                ? isEn
                  ? ` (capped at ${opened})`
                  : `（单次上限 ${opened} 个）`
                : skippedCount > 0
                  ? isEn
                    ? ` (${skippedCount} blank skipped)`
                    : `（已跳过 ${skippedCount} 个空白页）`
                  : "";
            showActionToast(
              isEn
                ? `Opened ${opened} pages in external browser${extraNote}`
                : `已在外部浏览器批量打开 ${opened} 个网页${extraNote}`,
              "ok",
              3400,
            );
          }
          return;
        }
      } catch {
        // Fallback to window.open in non-desktop web mode
      }

      for (let i = 0; i < urls.length; i += 1) {
        window.open(urls[i], "_blank", "noopener,noreferrer");
      }
      showActionToast(
        urls.length === 1
          ? isEn
            ? "Opened in new browser window"
            : "已在新浏览器窗口打开"
          : isEn
            ? `Opened ${urls.length} pages in external browser`
            : `已在外部浏览器打开 ${urls.length} 个网页`,
        "info",
        3000,
      );
    },
    [isEn, showActionToast],
  );

  const handleOpenExternalBrowser = useCallback(async () => {
    if (selectedTabIds.length > 0) {
      const selectedSet = new Set(selectedTabIds);
      const urls = state.tabs.filter((t) => selectedSet.has(t.id)).map((t) => t.url);
      await handleOpenExternalBrowserUrls(urls);
      setSelectedTabIds([]);
      return;
    }
    const targetUrl = (activeTab.url || "").trim();
    if (!targetUrl || isNewTabUrl(targetUrl)) {
      showActionToast(
        isEn ? "Open a web page first" : "请先打开一个网页",
        "info",
        2400,
      );
      return;
    }
    await handleOpenExternalBrowserUrls([targetUrl]);
  }, [activeTab.url, handleOpenExternalBrowserUrls, isEn, selectedTabIds, showActionToast, state.tabs]);

  const handleSendDebugPack = useCallback(async () => {
    if (isNewTabUrl(activeTab.url)) {
      showActionToast(
        isEn ? "Open a web page first to run diagnostics" : "请先打开网页再执行页面体检",
        "error",
      );
      return;
    }
    if (!isNativeEngine) {
      const fallbackDiag = JSON.stringify(
        {
          url: activeTab.url,
          title: activeTab.title,
          mode: useProxy ? "proxy" : "direct",
          error: activeTab.error || null,
        },
        null,
        2,
      );
      dispatchToPartnerOrToast(
        {
          text: isEn
            ? `Page Health Diagnostics (${activeTab.title || activeTab.url}):\n\`\`\`json\n${fallbackDiag}\n\`\`\``
            : `内置浏览器页面体检诊断结果（${activeTab.title || activeTab.url}）：\n\`\`\`json\n${fallbackDiag}\n\`\`\``,
        },
        isEn
          ? "Page health diagnostics added to chat input — ready to send"
          : "已将页面体检诊断结果填入对话输入框，可直接发送给 AI 排查",
      );
      return;
    }
    setBusyAction("debug");
    try {
      const [scriptRes, nativeLogsRes, shotRes] = await Promise.allSettled([
        shellBridge.browserExecScript?.({
          tabId: activeTab.id,
          script: `(function(){var logs=(window.__tedcubGetLogs?window.__tedcubGetLogs():[]);var failed=(performance.getEntriesByType?performance.getEntriesByType('resource').filter(function(r){return r.responseStatus>=400}).slice(-12).map(function(r){return r.responseStatus+' '+r.name}):[]);return JSON.stringify({url:location.href,title:document.title,readyState:document.readyState,viewport:{w:innerWidth,h:innerHeight},ua:navigator.userAgent.slice(0,96),pageLogs:Array.isArray(logs)?logs.slice(-20):[],failedResources:failed});})()`,
        }),
        shellBridge.browserGetLogs?.({ tabId: activeTab.id }),
        shellBridge.browserCaptureScreenshot?.({ tabId: activeTab.id }),
      ]);

      let pageDiag: Record<string, unknown> = {
        url: activeTab.url,
        title: activeTab.title,
      };
      if (scriptRes.status === "fulfilled" && scriptRes.value) {
        const raw =
          typeof scriptRes.value === "string"
            ? scriptRes.value
            : (scriptRes.value as { result?: unknown }).result;
        if (typeof raw === "string" && raw.trim()) {
          try {
            pageDiag = JSON.parse(raw) as Record<string, unknown>;
          } catch {
            pageDiag.rawScriptResult = raw.slice(0, 600);
          }
        }
      }
      if (nativeLogsRes.status === "fulfilled" && nativeLogsRes.value) {
        pageDiag.nativeConsole = (nativeLogsRes.value.console || []).slice(-15);
        pageDiag.nativeNetwork = (nativeLogsRes.value.network || []).slice(-15);
      }

      let attachment: ChatAttachment | undefined;
      if (shotRes.status === "fulfilled" && shotRes.value?.dataUrl) {
        try {
          const saveRes = await fetch("/api/builtin-browser/save-screenshot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ dataUrl: shotRes.value.dataUrl, prefix: "health" }),
          });
          const saved = (await saveRes.json()) as {
            ok?: boolean;
            filePath?: string;
            bytes?: number;
          };
          if (saved.ok && saved.filePath) {
            const fileName = saved.filePath.split(/[/\\]/).pop() || "health.png";
            attachment = {
              id: `bhealth_${Date.now()}`,
              name: fileName,
              mimeType: "image/png",
              size: saved.bytes || 0,
              kind: "image",
              localPath: saved.filePath,
              url: `/api/artifacts/raw?path=${encodeURIComponent(saved.filePath)}`,
            };
          }
        } catch {
          // Screenshot attachment is optional; proceed with diagnostics JSON
        }
      }

      const jsonText = JSON.stringify(pageDiag, null, 2).slice(0, 3500);
      dispatchToPartnerOrToast(
        {
          text: isEn
            ? `Browser Page Health Check (${activeTab.title || activeTab.url}):\n\`\`\`json\n${jsonText}\n\`\`\``
            : `内置浏览器页面体检诊断结果（${activeTab.title || activeTab.url}）：\n\`\`\`json\n${jsonText}\n\`\`\``,
          attachment,
        },
        isEn
          ? "Page health diagnostics added to chat input — ready to send"
          : "已将页面体检诊断结果填入对话输入框，可直接发送给 AI 排查",
      );
    } catch (err) {
      showActionToast(
        isEn
          ? `Page health check failed: ${err instanceof Error ? err.message : String(err)}`
          : `页面体检执行失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setBusyAction(null);
    }
  }, [
    isNativeEngine,
    isEn,
    activeTab.id,
    activeTab.url,
    activeTab.title,
    activeTab.error,
    useProxy,
    dispatchToPartnerOrToast,
    showActionToast,
  ]);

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
      agentWorkspace?: boolean;
      profileId?: string;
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
        let finalState =
          opts.background && prevActive && prevActive !== tabId
            ? { ...next, activeTabId: prevActive }
            : next;
        if (opts.agentWorkspace !== false) {
          finalState = ensureAgentWorkspaceTab(finalState, tabId, isEn);
        }
        setState(finalState);
        return tabId;
      }
      const targetId = opts.tabId;
      setState((prev) => {
        const navigated = navigateBrowserTab(prev, targetId, normalized, isEn);
        return opts.agentWorkspace ? ensureAgentWorkspaceTab(navigated, targetId, isEn) : navigated;
      });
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
    storageOrigins,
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

      if (storageOrigins && storageOrigins.length > 0 && activeTab.id) {
        const curHost = extractDomainFromUrl(activeTab.url);
        const matchingOrigin = curHost
          ? storageOrigins.find((o) => {
              const oh = extractDomainFromUrl(o.origin);
              return oh === curHost || (oh && curHost.endsWith(`.${oh}`));
            })
          : null;
        if (matchingOrigin && matchingOrigin.localStorage.length > 0) {
          const lsScript = `(() => {
            const items = ${JSON.stringify(matchingOrigin.localStorage)};
            for (const it of items) { try { localStorage.setItem(it.name, it.value); } catch {} }
            return items.length;
          })()`;
          await shellBridge.browserExecScript?.({ tabId: activeTab.id, script: lsScript });
        }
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
    format: BrowserCookieExportFormat;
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
      let text = "";
      if (format === "json") {
        text = formatCookiesAsJson(records);
      } else if (format === "netscape") {
        text = formatCookiesAsNetscape(records);
      } else if (format === "header") {
        text = `Cookie: ${formatCookiesAsHeader(records)}`;
      } else if (format === "curl") {
        const targetUrl =
          activeTab.url && /^https?:\/\//i.test(activeTab.url)
            ? activeTab.url
            : domain
              ? `https://${domain}/`
              : "https://example.com/";
        text = formatCookiesAsCurl(records, targetUrl);
      } else if (format === "playwright") {
        let origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }> = [];
        const curHost = extractDomainFromUrl(activeTab.url);
        if (activeTab.id && curHost && (!domain || curHost === domain || curHost.endsWith(`.${domain}`))) {
          try {
            const lsRes = await shellBridge.browserExecScript?.({
              tabId: activeTab.id,
              script: `(() => { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== null) out.push({ name: k, value: String(localStorage.getItem(k) ?? '') }); } return { origin: location.origin, localStorage: out }; })()`,
            });
            const data = lsRes?.result as { origin?: string; localStorage?: Array<{ name: string; value: string }> } | undefined;
            if (data?.origin && Array.isArray(data.localStorage)) {
              origins = [{ origin: data.origin, localStorage: data.localStorage }];
            }
          } catch {
            // fallback to cookies-only storageState
          }
        }
        text = formatAsPlaywrightStorageState(records, origins);
      }
      if (mode === "copy") {
        await navigator.clipboard.writeText(text);
        setCookieFeedbackTone("ok");
        setCookieFeedback(
          isEn
            ? `Copied ${records.length} cookie(s) (${format}).`
            : `已复制 ${records.length} 条 Cookie（${format}）。`,
        );
        return true;
      }
      const isJsonLike = format === "json" || format === "playwright";
      const blob = new Blob([text], {
        type: isJsonLike ? "application/json;charset=utf-8" : "text/plain;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const label = domain ? domain.replace(/[^a-z0-9.-]/gi, "_") : "all";
      a.href = url;
      a.download =
        format === "playwright"
          ? `storageState-${label}.json`
          : format === "json"
            ? `cookies-${label}.json`
            : `cookies-${label}.txt`;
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

  const handleQuickSaveSessionSnapshot = async (domain: string): Promise<boolean> => {
    if (!isNativeEngine || !domain) return false;
    setCookieBusy(true);
    try {
      const records =
        (await shellBridge.browserExportCookies?.({
          domain,
          incognito: Boolean(activeTab.incognito),
        })) || [];
      let lsEntries: Array<{ key: string; value: string }> = [];
      const curHost = extractDomainFromUrl(activeTab.url);
      if (activeTab.id && curHost && (curHost === domain || curHost.endsWith(`.${domain}`))) {
        try {
          const lsRes = await shellBridge.browserExecScript?.({
            tabId: activeTab.id,
            script: `(() => { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== null) out.push({ key: k, value: String(localStorage.getItem(k) ?? '') }); } return out; })()`,
          });
          if (Array.isArray(lsRes?.result)) {
            lsEntries = lsRes.result as Array<{ key: string; value: string }>;
          }
        } catch {
          // ignore
        }
      }
      await browserSessionApi.saveSnapshot({
        name: `${domain} (${new Date().toLocaleTimeString()})`,
        domain,
        payload: {
          origin: `https://${domain}`,
          cookies: records,
          localStorage: lsEntries,
        },
      });
      return true;
    } catch (err) {
      setCookieFeedbackTone("error");
      setCookieFeedback(err instanceof Error ? err.message : String(err));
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
    if (zoomPopoverOpen) {
      return isEn ? "Paused while Zoom bar is open" : "缩放调节浮条打开期间已暂停显示原生视图";
    }
    if (moreMenuOpen) {
      return isEn ? "Paused while More menu is open" : "更多工具菜单打开期间已暂停显示原生视图";
    }
    if (extensionsOpen || fullExtensionsCenterOpen) {
      return isEn ? "Paused while Extensions Center is open" : "扩展插件中心打开期间已暂停显示原生视图";
    }
    if (aiReadyInfoOpen) {
      return isEn ? "Paused while AI collaboration info is open" : "人机共驾说明打开期间已暂停显示原生视图";
    }
    if (bookmarksOverflowOpen) {
      return isEn ? "Paused while Bookmarks list is open" : "收藏列表浮窗打开期间已暂停显示原生视图";
    }
    if (annotateOpen) {
      return isEn ? "Paused while Annotation Studio is open" : "视觉标注工作室打开期间已暂停显示原生视图";
    }
    if (pickedElement) {
      return isEn ? "Paused while commenting on selected element" : "正在为选中元素添加评论";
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
  }, [
    nativeShouldShow,
    sitePopoverOpen,
    historyOpen,
    bookmarksOpen,
    tabManagerOpen,
    downloadsOpen,
    zoomPopoverOpen,
    moreMenuOpen,
    extensionsOpen,
    fullExtensionsCenterOpen,
    aiReadyInfoOpen,
    bookmarksOverflowOpen,
    annotateOpen,
    pickedElement,
    contextMenu,
    modalOpen,
    paneAnimating,
    occluded,
    isEn,
  ]);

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

  const handleTabBarClick = useCallback(
    (tabId: string, modifiers: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      if (modifiers.ctrlKey || modifiers.metaKey || modifiers.shiftKey) {
        const orderedIds = state.tabs.map((t) => t.id);
        setSelectedTabIds((prev) =>
          computeNextTabSelection({
            orderedTabIds: orderedIds,
            currentSelection: prev,
            activeTabId: activeTab.id,
            clickedTabId: tabId,
            shiftKey: modifiers.shiftKey,
            toggleKey: modifiers.ctrlKey || modifiers.metaKey,
          }),
        );
        return;
      }
      if (selectedTabIds.length > 0) {
        setSelectedTabIds([]);
      }
      handleSelectTab(tabId);
    },
    [activeTab.id, handleSelectTab, selectedTabIds.length, state.tabs],
  );

  const handleToggleSelectTab = useCallback(
    (tabId: string) => {
      const orderedIds = state.tabs.map((t) => t.id);
      setSelectedTabIds((prev) => {
        const set = new Set(prev);
        if (set.has(tabId)) set.delete(tabId);
        else set.add(tabId);
        return orderedIds.filter((id) => set.has(id));
      });
    },
    [state.tabs],
  );

  // Scoped browser shortcuts when focus is inside the browser pane (and pane is visible).
  useEffect(() => {
    if (occluded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const root = rootContainerRef.current;
      if (!root) return;
      const targetEl = e.target as HTMLElement | null;
      const insideBrowser = Boolean(targetEl && root.contains(targetEl));
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // Ctrl/Cmd + Shift + T works whenever the browser pane is visible (unless user is typing in an external editable field).
      if (mod && e.shiftKey && !e.altKey && key === "t") {
        const isEditableOutside =
          !insideBrowser &&
          Boolean(
            targetEl &&
              (targetEl.tagName === "INPUT" ||
                targetEl.tagName === "TEXTAREA" ||
                targetEl.tagName === "SELECT" ||
                targetEl.isContentEditable),
          );
        if (!isEditableOutside) {
          e.preventDefault();
          handleReopenLastClosed();
          return;
        }
      }

      if (!insideBrowser) return;

      if (!mod) {
        if (e.key === "Escape" && findOpen) {
          setFindOpen(false);
        }
        return;
      }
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

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (
        e.key === "=" ||
        e.key === "+" ||
        e.code === "Equal" ||
        e.code === "NumpadAdd"
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        applyTabZoom(activeTab.id, activeTab.url, zoomLevel + 0.1, false);
      } else if (
        e.key === "-" ||
        e.key === "_" ||
        e.code === "Minus" ||
        e.code === "NumpadSubtract"
      ) {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        applyTabZoom(activeTab.id, activeTab.url, zoomLevel - 0.1, false);
      } else if (!e.shiftKey && (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")) {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        applyTabZoom(activeTab.id, activeTab.url, browserSettingsRef.current.defaultZoom, true);
      }
    },
    [activeTab.id, activeTab.url, applyTabZoom, zoomLevel],
  );

  const zoomPercent = Math.round(zoomLevel * 100);
  const splitActive = splitState.layout !== "none" && Boolean(secondaryTab);

  const renderViewportContent = (tab: BrowserTabRecord, isSecondaryPane: boolean) => {
    const tabIsBlank = isNewTabUrl(tab.url);
    if (tabIsBlank) {
      return (
        <BrowserNewTabView
          isEn={isEn}
          isNativeEngine={isNativeEngine}
          incognito={Boolean(tab.incognito)}
          query={newTabQuery}
          recentlyClosed={state.recentlyClosed}
          bookmarks={bookmarks}
          history={historyEntries}
          stashedCount={stashState.items.length}
          onChangeQuery={setNewTabQuery}
          onNavigate={(u) => navigateTabById(tab.id, u)}
          onOpenBookmarks={() => setBookmarksOpen(true)}
          onOpenTabManager={() => setTabManagerOpen(true)}
        />
      );
    }
    if (isNativeEngine) {
      const snap = tabSnapshots[tab.id];
      return (
        <div className="flex h-full w-full items-center justify-center bg-white">
          {tab.error ? (
            <div className="max-w-sm space-y-3 px-4 text-center">
              <div className="text-[13px] font-semibold text-rose-700">
                {isEn ? "Failed to load page" : "页面加载失败"}
              </div>
              <div className="rounded-md bg-rose-50 px-2.5 py-1.5 font-mono text-[11px] text-rose-600">
                {tab.error}
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => handleReloadTabById(tab.id)}
                  className="rounded-md bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800"
                >
                  {isEn ? "Retry" : "重试"}
                </button>
                <a
                  href={tab.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isEn ? "Open Externally" : "外部打开"}
                </a>
              </div>
            </div>
          ) : !nativeShouldShow && snap ? (
            <img
              src={snap}
              alt=""
              draggable={false}
              className="h-full w-full select-none object-cover object-top"
            />
          ) : nativeShouldShow ? (
            <div className="flex flex-col items-center gap-2">
              <span className="text-[11px] text-slate-400">{pausedReasonText}</span>
              <button
                type="button"
                onClick={() => void wakeAndResyncNativeTab(tab.id, tab)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 shadow-2xs transition hover:bg-slate-50 hover:text-slate-900"
              >
                {isEn ? "Wake / Reattach View" : "唤醒 / 重挂载视图"}
              </button>
            </div>
          ) : (
            <div className="h-full w-full bg-white" aria-label={pausedReasonText} />
          )}
        </div>
      );
    }

    const tabsToRender = isSecondaryPane
      ? [tab]
      : state.tabs.filter((t) => {
          if (splitActive && secondaryTab && t.id === secondaryTab.id) return false;
          return shouldKeepIframeTabWarm(
            t,
            primaryTab.id,
            state.tabs,
            undefined,
            secondaryTab?.id,
          );
        });

    return tabsToRender.map((t) => {
      const isTabLocal = isLocalOriginUrl(t.url);
      const isTabSelf = isTedcubSelfOriginUrl(t.url);
      const tabUseProxy = useProxy && !isTabLocal;
      const nonce = reloadNonces[t.id] || 0;
      const src = tabUseProxy
        ? `/api/browser/proxy?url=${encodeURIComponent(t.url)}&_r=${nonce}`
        : t.url;
      const sandbox =
        tabUseProxy || isTabSelf
          ? "allow-scripts allow-forms allow-popups"
          : "allow-scripts allow-forms allow-popups allow-same-origin";
      const tabZoom =
        t.id === activeTab.id
          ? zoomLevel
          : getDomainZoom(extractDomainFromUrl(t.url), browserSettings.defaultZoom);
      return (
        <iframe
          key={`${t.id}:${src}`}
          ref={(node) => {
            iframeRefs.current[t.id] = node;
          }}
          title={t.title || "Tedcub Built-in Browser"}
          src={src}
          sandbox={sandbox}
          style={tabZoom !== 1 ? { zoom: tabZoom } : undefined}
          onLoad={() => setState((prev) => setBrowserTabLoading(prev, t.id, false))}
          className={`h-full w-full rounded-lg border border-slate-200/80 bg-white shadow-xs ${
            t.id === tab.id ? "block" : "hidden"
          }`}
        />
      );
    });
  };

  return (
    <div
      ref={rootContainerRef}
      tabIndex={-1}
      data-browser-pane="true"
      onKeyDown={handleContainerKeyDown}
      className="relative flex h-full w-full flex-col overflow-hidden bg-slate-100/75 outline-none"
    >
      {/* Navigation & Address Bar */}
      <div
        onMouseEnter={prewarmActiveSnapshot}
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

        <Suspense fallback={<span className="inline-block h-7 w-7 shrink-0" />}>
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
          onOpenSessionStudio={() => powerActions.openPowerStudio("sessions")}
          onQuickSaveSnapshot={handleQuickSaveSessionSnapshot}
          />
        </Suspense>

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
          <div className="flex shrink-0 items-center gap-0.5">
            {/* Zoom icon + badge strictly to the left of Bookmark ★ */}
            {!isBlankTab && (
              <div
                className="relative"
                ref={zoomPopoverRef}
                onMouseEnter={zoomHover.onMouseEnter}
                onMouseLeave={zoomHover.onMouseLeave}
              >
                <button
                  type="button"
                  onClick={() => {
                    void captureTabSnapshot(activeTab.id);
                    setZoomPopoverOpen((v) => !v);
                    setSitePopoverOpen(false);
                    setDownloadsOpen(false);
                    setMoreMenuOpen(false);
                    setExtensionsOpen(false);
                    setEditBookmarkOpen(false);
                  }}
                  title={
                    isEn
                      ? `Page Zoom (${zoomPercent}%)`
                      : `页面缩放（${zoomPercent}%，Ctrl/Cmd + 滚轮 / +/-/0）`
                  }
                  aria-label={isEn ? "Page Zoom" : "页面缩放"}
                  aria-expanded={zoomPopoverOpen}
                  className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] transition ${
                    zoomPopoverOpen || zoomPercent !== 100
                      ? activeTab.incognito
                        ? "bg-slate-700 text-amber-300"
                        : "bg-[var(--tc-hover)] text-[var(--tc-accent)]"
                      : activeTab.incognito
                        ? "text-slate-400 hover:bg-slate-700 hover:text-slate-100"
                        : "text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)] hover:text-[var(--tc-ink)]"
                  }`}
                >
                  {zoomPercent === 100 ? (
                    <ZoomIn className="h-3 w-3" />
                  ) : (
                    <span className="font-mono text-[10px] font-semibold tabular-nums">
                      {zoomPercent}%
                    </span>
                  )}
                </button>

                {zoomPopoverOpen && (
                  <div className="absolute right-0 top-full z-50 pt-2">
                  <div
                    data-tedcub-cutout="true"
                    role="dialog"
                    aria-label={isEn ? "Zoom controls" : "缩放控制浮条"}
                    className={`flex items-center gap-1 whitespace-nowrap rounded-xl border px-2 py-1.5 shadow-xl ${
                      activeTab.incognito
                        ? "border-slate-600 bg-slate-800 text-slate-100"
                        : "border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)]"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={zoomLevel <= 0.25}
                      onClick={() =>
                        applyTabZoom(activeTab.id, activeTab.url, zoomLevel - 0.1, false)
                      }
                      title={isEn ? "Zoom out (-)" : "缩小 (-)"}
                      aria-label={isEn ? "Zoom out" : "缩小"}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition disabled:opacity-35 ${
                        activeTab.incognito
                          ? "border-slate-600 bg-slate-700 hover:bg-slate-600"
                          : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)]"
                      }`}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[44px] shrink-0 text-center font-mono text-[11px] font-semibold tabular-nums">
                      {zoomPercent}%
                    </span>
                    <button
                      type="button"
                      disabled={zoomLevel >= 5.0}
                      onClick={() =>
                        applyTabZoom(activeTab.id, activeTab.url, zoomLevel + 0.1, false)
                      }
                      title={isEn ? "Zoom in (+)" : "放大 (+)"}
                      aria-label={isEn ? "Zoom in" : "放大"}
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition disabled:opacity-35 ${
                        activeTab.incognito
                          ? "border-slate-600 bg-slate-700 hover:bg-slate-600"
                          : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] hover:bg-[var(--tc-hover)]"
                      }`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyTabZoom(
                          activeTab.id,
                          activeTab.url,
                          browserSettingsRef.current.defaultZoom,
                          true,
                        )
                      }
                      title={isEn ? "Reset zoom (0)" : "重置缩放 (0)"}
                      className={`inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[10.5px] font-medium transition ${
                        activeTab.incognito
                          ? "border-slate-600 bg-slate-700 text-slate-200 hover:bg-slate-600"
                          : "border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
                      }`}
                    >
                      <RotateCcw className="h-2.5 w-2.5 shrink-0" />
                      <span className="whitespace-nowrap">{isEn ? "Reset" : "重置"}</span>
                    </button>
                  </div>
                  </div>
                )}
              </div>
            )}

            {!isBlankTab && (
              <>
                <div
                  className="relative"
                  ref={editBookmarkPopoverRef}
                  onMouseEnter={editBookmarkHover.onMouseEnter}
                  onMouseLeave={editBookmarkHover.onMouseLeave}
                >
                  <button
                    type="button"
                    onClick={handleStarButtonClick}
                    title={
                      currentBookmarked
                        ? isEn
                          ? "Edit bookmark"
                          : "编辑收藏"
                        : isEn
                          ? "Bookmark this page"
                          : "收藏并编辑"
                    }
                    className={`rounded p-0.5 transition ${
                      currentBookmarked || editBookmarkOpen
                        ? "text-amber-500 hover:bg-amber-50"
                        : activeTab.incognito
                          ? "text-slate-400 hover:bg-slate-700 hover:text-amber-300"
                          : "text-slate-400 hover:bg-slate-200/70 hover:text-amber-600"
                    }`}
                  >
                    <Star className={`h-3 w-3 ${currentBookmarked ? "fill-amber-400" : ""}`} />
                  </button>

                  {editBookmarkOpen && (
                    <Suspense fallback={null}>
                      <BrowserEditBookmarkPopover
                        open={editBookmarkOpen}
                        isEn={isEn}
                        incognito={Boolean(activeTab.incognito)}
                        bookmark={currentBookmarkRecord}
                        draftUrl={activeTab.url}
                        draftTitle={activeTab.title || activeTab.url}
                        bookmarks={bookmarks}
                        folders={bookmarkFolders}
                        onCreateFolder={handleCreateBookmarkFolder}
                        onSave={(payload) => {
                          setBookmarks((prev) => upsertBrowserBookmark(prev, payload).list);
                          showActionToast(
                            isEn ? "Bookmark saved" : "已保存收藏设置",
                            "ok",
                            2200,
                          );
                        }}
                        onRemove={(id) => {
                          setBookmarks((prev) => removeBrowserBookmark(prev, id));
                          showActionToast(
                            isEn ? "Bookmark removed" : "已移除该收藏",
                            "info",
                            2000,
                          );
                        }}
                        onOpenBookmarkUrl={(u, background) => {
                          setEditBookmarkOpen(false);
                          if (background) {
                            handleOpenNewTab(u, {
                              forceNew: true,
                              background: true,
                              afterTabId: activeTab.id,
                            });
                          } else {
                            navigateActiveTab(u);
                          }
                        }}
                        onHoldOpenChange={setEditBookmarkHoldOpen}
                        onClose={() => setEditBookmarkOpen(false)}
                      />
                    </Suspense>
                  )}
                </div>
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
              </>
            )}
          </div>
          <BrowserOmniboxDropdown
            open={omniboxOpen}
            isEn={isEn}
            suggestions={omniboxSuggestions}
            activeIndex={omniboxIdx}
            onSelect={handleSelectOmniboxSuggestion}
            onHover={setOmniboxIdx}
          />
        </form>

        {/* Per-Account Session & Proxy Profile Workspace Selector */}
        {isNativeEngine && browserProfiles.length > 1 && (
          <label
            className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-full border border-teal-200 bg-teal-50/90 px-2 text-[10.5px] font-medium text-teal-800 dark:border-teal-500/40 dark:bg-teal-950/60 dark:text-teal-200"
            title={
              isEn
                ? "Switch isolated browser session & proxy workspace for new tabs (Cookie/Storage + Exit IP isolation)"
                : "为新建标签页切换独立会话与代理环境（按账号隔离 Cookie/存储与出口代理，不注入伪指纹脚本）"
            }
          >
            <Globe className="h-2.5 w-2.5 shrink-0" />
            <select
              aria-label={isEn ? "Browser profile workspace" : "浏览器隔离环境"}
              value={activeProfileId}
              onChange={(e) => void handleSelectBrowserProfile(e.target.value)}
              className="max-w-[132px] cursor-pointer truncate bg-transparent text-[10.5px] font-medium outline-none"
            >
              {browserProfiles.map((p) => (
                <option key={p.profileId} value={p.profileId} className="bg-white text-slate-800 dark:bg-slate-900 dark:text-slate-100">
                  {p.label}
                  {p.proxyConfigured ? " 🔒" : ""}
                </option>
              ))}
            </select>
          </label>
        )}

        {/* Immediately right of address input: 【人机共驾已就绪】 */}
        {isNativeEngine && (
          <div
            className="relative shrink-0"
            ref={aiReadyPopoverRef}
            onMouseEnter={aiReadyHover.onMouseEnter}
            onMouseLeave={aiReadyHover.onMouseLeave}
          >
            <button
              type="button"
              onClick={() => {
                void captureTabSnapshot(activeTab.id);
                setAiReadyInfoOpen((v) => !v);
                setSitePopoverOpen(false);
                setDownloadsOpen(false);
                setMoreMenuOpen(false);
                setExtensionsOpen(false);
                setZoomPopoverOpen(false);
                setEditBookmarkOpen(false);
              }}
              title={
                isEn
                  ? "Agents can inspect & control this built-in browser via tedcub_builtin_browser"
                  : "搭档可通过 tedcub_builtin_browser 与你人机共驾，点击查看控制说明"
              }
              className={`inline-flex h-[26px] items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium transition ${
                aiReadyInfoOpen
                  ? "border-emerald-400 bg-emerald-100 text-emerald-800"
                  : activeTab.incognito
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
              }`}
            >
              <Sparkles className="h-2.5 w-2.5 shrink-0" />
              <span className="hidden sm:inline">
                {isEn ? "Agent Ready" : "人机共驾已就绪"}
              </span>
            </button>

            {aiReadyInfoOpen && (
              <div className="absolute right-0 top-full z-50 pt-1.5">
              <div
                data-tedcub-cutout="true"
                role="dialog"
                aria-label={isEn ? "AI Collaboration Info" : "人机共驾控制说明"}
                className="w-[300px] rounded-xl border border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] p-3 text-[11px] text-[var(--tc-ink)] shadow-xl"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-700">
                    <Bot className="h-3.5 w-3.5" />
                    <span>{isEn ? "Human-AI Co-Browsing Ready" : "人机共驾已就绪"}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiReadyInfoOpen(false)}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="leading-relaxed text-slate-600">
                  {isEn
                    ? "Your AI partner can read, click, type, capture screenshots, and navigate tabs via `tedcub_builtin_browser`. Sensitive actions require your approval, and you can pause or take over anytime."
                    : "AI 搭档可通过内置浏览器工具实时读屏、点击、填表与截图；敏感交互会自动弹出审批横幅，你随时可暂停接管。"}
                </p>
                <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
                  <span className="text-[10px] text-slate-400">
                    {browserControl.activeLocks.length > 0
                      ? isEn
                        ? `${browserControl.activeLocks.length} active AI lock(s)`
                        : `${browserControl.activeLocks.length} 个标签正在由 AI 操作`
                      : isEn
                        ? "Idle · waiting for instructions"
                        : "当前空闲 · 随时协同"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAiReadyInfoOpen(false);
                      window.dispatchEvent(
                        new CustomEvent("tedcub:open-settings", { detail: { tab: "browser" } }),
                      );
                    }}
                    className="font-medium text-indigo-600 hover:underline"
                  >
                    {isEn ? "Guardrails" : "边界设置"}
                  </button>
                </div>
              </div>
              </div>
            )}
          </div>
        )}

        {/* High-frequency right toolbar buttons: Split, Stash, History, Downloads, Extensions, ... More */}
        <button
          type="button"
          onClick={() => {
            if (splitState.layout === "none") handleSetSplitLayout("horizontal");
            else if (splitState.layout === "horizontal") handleSetSplitLayout("vertical");
            else handleSetSplitLayout("none");
          }}
          title={
            splitState.layout === "none"
              ? isEn
                ? "Enable Split View (Side-by-Side)"
                : "开启双窗格分屏（左右/上下/关闭循环切换）"
              : splitState.layout === "horizontal"
                ? isEn
                  ? "Switch to Top/Bottom Split"
                  : "切换为上下分屏"
                : isEn
                  ? "Close Split View"
                  : "关闭分屏"
          }
          aria-label={isEn ? "Toggle Split View" : "切换分屏"}
          className={`inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md border transition ${
            splitState.layout !== "none"
              ? activeTab.incognito
                ? "border-amber-400/70 bg-slate-700 text-amber-200"
                : "border-indigo-300 bg-indigo-50 text-indigo-700"
              : activeTab.incognito
                ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700 hover:text-white"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          {splitState.layout === "vertical" ? (
            <Rows2 className="h-3.5 w-3.5" />
          ) : (
            <Columns2 className="h-3.5 w-3.5" />
          )}
        </button>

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
                setMoreMenuOpen(false);
                setExtensionsOpen(false);
                setZoomPopoverOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setTabManagerOpen(false)}
          onStashScope={handleStashScope}
          onRestoreUrl={(url) => handleOpenNewTab(url, { forceNew: false })}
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
                setMoreMenuOpen(false);
                setExtensionsOpen(false);
                setZoomPopoverOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setHistoryOpen(false)}
          onOpenUrl={(url) => handleOpenNewTab(url, { forceNew: false })}
          onRemoveEntry={(url) =>
            setHistoryEntries((prev) => removeBrowserHistoryEntry(prev, url))
          }
          onClearAll={() => setHistoryEntries([])}
        />

        <Suspense fallback={<span className="inline-block h-7 w-7 shrink-0" />}>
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
        </Suspense>

        {pinnedExtensionIds.length > 0 &&
          installedExtensions
            .filter((ext) => ext.enabled && pinnedExtensionIds.includes(ext.id))
            .slice(0, 6)
            .map((ext) => {
              const popupUrl = resolveExtensionPageUrl(ext.nativeId, ext.popupPage);
              const optionsUrl = resolveExtensionPageUrl(ext.nativeId, ext.optionsPage);
              const sidePanelUrl = resolveExtensionPageUrl(ext.nativeId, ext.sidePanelPage);
              const fallbackUrl = resolveExtensionActionUrl(ext, "popup");
              return (
                <button
                  key={`pinned-ext-${ext.id}`}
                  type="button"
                  onClick={(e) => {
                    setExtIconContextMenu(null);
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (popupUrl && isNativeEngine && shellBridge.browserOpenExtensionPopup) {
                      void shellBridge
                        .browserOpenExtensionPopup({
                          url: popupUrl,
                          title: ext.name,
                          anchorX: rect.right,
                          anchorY: rect.bottom,
                          width: 400,
                          height: 540,
                        })
                        .then((res) => {
                          if (!res?.ok) {
                            handleOpenNewTab(popupUrl, {
                              forceNew: true,
                              afterTabId: activeTab.id,
                            });
                          }
                        });
                      return;
                    }
                    const directTarget = popupUrl || sidePanelUrl || optionsUrl || fallbackUrl;
                    if (directTarget) {
                      handleOpenNewTab(directTarget, {
                        forceNew: true,
                        afterTabId: activeTab.id,
                      });
                    } else {
                      setExtensionsOpen(true);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setExtIconContextMenu({
                      ext,
                      x: Math.min(e.clientX, window.innerWidth - 200),
                      y: e.clientY + 6,
                    });
                  }}
                  className={`w-6.5 h-6.5 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                    activeTab.incognito
                      ? "text-purple-200 hover:bg-purple-500/20"
                      : "text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
                  }`}
                  title={
                    popupUrl
                      ? isEn
                        ? `${ext.name} — Left-click for popup, right-click for options`
                        : `${ext.name} — 左键打开工作弹窗，右键打开设置与管理`
                      : optionsUrl || fallbackUrl
                        ? isEn
                          ? `${ext.name} — Click to open, right-click for menu`
                          : `${ext.name} — 点击打开扩展页，右键更多操作`
                        : ext.name
                  }
                >
                  {ext.iconDataUrl ? (
                    <img
                      src={ext.iconDataUrl}
                      alt={ext.name}
                      className="w-4 h-4 rounded-sm object-contain"
                    />
                  ) : (
                    <span className="w-4 h-4 rounded-sm bg-[var(--tc-surface-elevated)] border border-[var(--tc-border)] text-[9.5px] font-bold flex items-center justify-center leading-none">
                      {(ext.name || "E").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </button>
              );
            })}

        {extIconContextMenu && (
          <div
            className="fixed inset-0 z-[130]"
            onClick={() => setExtIconContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setExtIconContextMenu(null);
            }}
          >
            <div
              data-tedcub-cutout="true"
              style={{ left: extIconContextMenu.x, top: extIconContextMenu.y }}
              onClick={(e) => e.stopPropagation()}
              className="fixed w-[196px] rounded-xl border border-[var(--tc-border-strong)] bg-[var(--tc-surface)] shadow-2xl p-1 text-[11.5px] text-[var(--tc-ink)] space-y-0.5"
            >
              <div className="px-2 py-1 text-[10.5px] font-semibold text-[var(--tc-ink-muted)] truncate border-b border-[var(--tc-border)] mb-1">
                {extIconContextMenu.ext.name}
              </div>
              {(() => {
                const ext = extIconContextMenu.ext;
                const popupUrl = resolveExtensionPageUrl(ext.nativeId, ext.popupPage);
                const optionsUrl = resolveExtensionPageUrl(ext.nativeId, ext.optionsPage);
                const sidePanelUrl = resolveExtensionPageUrl(ext.nativeId, ext.sidePanelPage);
                return (
                  <>
                    {popupUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          const { x, y } = extIconContextMenu;
                          setExtIconContextMenu(null);
                          if (isNativeEngine && shellBridge.browserOpenExtensionPopup) {
                            void shellBridge.browserOpenExtensionPopup({
                              url: popupUrl,
                              title: ext.name,
                              anchorX: x,
                              anchorY: y,
                              width: 400,
                              height: 540,
                            });
                          } else {
                            handleOpenNewTab(popupUrl, { forceNew: true, afterTabId: activeTab.id });
                          }
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--tc-hover)] cursor-pointer"
                      >
                        ⚡ {isEn ? "Open Popup Window" : "打开扩展工作弹窗"}
                      </button>
                    )}
                    {optionsUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setExtIconContextMenu(null);
                          handleOpenNewTab(optionsUrl, { forceNew: true, afterTabId: activeTab.id });
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--tc-hover)] cursor-pointer"
                      >
                        ⚙ {isEn ? "Extension Options" : "扩展选项 / 设置页"}
                      </button>
                    )}
                    {sidePanelUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          const { x, y } = extIconContextMenu;
                          setExtIconContextMenu(null);
                          if (isNativeEngine && shellBridge.browserOpenExtensionPopup) {
                            void shellBridge.browserOpenExtensionPopup({
                              url: sidePanelUrl,
                              title: `${ext.name} - 侧边工作台`,
                              anchorX: x,
                              anchorY: y,
                              width: 420,
                              height: 680,
                              pinned: true,
                            });
                          } else {
                            handleOpenNewTab(sidePanelUrl, { forceNew: true, afterTabId: activeTab.id });
                          }
                        }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--tc-hover)] cursor-pointer"
                      >
                        🧩 {isEn ? "Open Side Panel (Pinned)" : "打开侧边工作台（常驻）"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setExtIconContextMenu(null);
                        handleTogglePinExtension(ext.id);
                      }}
                      className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--tc-hover)] cursor-pointer"
                    >
                      📌 {isEn ? "Unpin from Toolbar" : "从地址栏取消固定"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExtIconContextMenu(null);
                        setExtensionsOpen(true);
                      }}
                      className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-[var(--tc-hover)] cursor-pointer"
                    >
                      🔧 {isEn ? "Manage Extensions" : "管理扩展程序…"}
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            const res = handleToggleWorkflowRecording();
            showActionToast(
              res.started
                ? isEn
                  ? "Recording browser steps for Workflow Studio…"
                  : "已开始录制浏览器步骤（完成后可在可视化剧本中一键导入）"
                : isEn
                  ? `Recorded ${res.stepCount} step(s). Open Workflow Studio → Import Rec.`
                  : `录制完成（共 ${res.stepCount} 步），可在「可视化剧本 → 导入录制」一键编译`,
              "ok",
            );
          }}
          title={
            isRecordingWorkflow
              ? isEn
                ? `Stop recording (${recordedStepCount} steps captured)`
                : `停止录制（已捕获 ${recordedStepCount} 步）`
              : isEn
                ? "Record browser flow to Visual Workflow"
                : "录制浏览器操作并生成可视化剧本"
          }
          className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-1.5 text-[11px] font-medium transition cursor-pointer ${
            isRecordingWorkflow
              ? "border-rose-500/60 bg-rose-500/15 text-rose-500"
              : "border-transparent text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)] hover:text-[var(--tc-ink)]"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              isRecordingWorkflow ? "animate-pulse bg-rose-500" : "bg-current opacity-65"
            }`}
          />
          {isRecordingWorkflow ? `${recordedStepCount}` : isEn ? "Rec" : "录制"}
        </button>

        <Suspense fallback={<span className="inline-block h-7 w-7 shrink-0" />}>
          <BrowserExtensionsPopover
          open={extensionsOpen}
          isEn={isEn}
          isNativeEngine={isNativeEngine}
          incognito={Boolean(activeTab.incognito)}
          installedCount={installedExtensionCount}
          popoverRef={extensionsPopoverRef}
          onToggle={() => {
            setExtensionsOpen((v) => {
              const next = !v;
              if (next) {
                setSitePopoverOpen(false);
                setHistoryOpen(false);
                setBookmarksOpen(false);
                setTabManagerOpen(false);
                setDownloadsOpen(false);
                setMoreMenuOpen(false);
                setZoomPopoverOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setExtensionsOpen(false)}
          onInstalledCountChange={setInstalledExtensionCount}
          onInstalledExtensionsChange={setInstalledExtensions}
          onOpenExtensionPage={(url) =>
            handleOpenNewTab(url, {
              forceNew: true,
              afterTabId: activeTab.id,
            })
          }
          onOpenExtensionPopup={(ext, anchor, opts) => {
            const targetUrl =
              opts?.kind === "sidepanel"
                ? resolveExtensionPageUrl(ext.nativeId, ext.sidePanelPage)
                : resolveExtensionPageUrl(ext.nativeId, ext.popupPage);
            if (!targetUrl) return;
            const isSidePanel = opts?.kind === "sidepanel";
            if (isNativeEngine && shellBridge.browserOpenExtensionPopup) {
              void shellBridge
                .browserOpenExtensionPopup({
                  url: targetUrl,
                  title: isSidePanel ? `${ext.name} - 侧边工作台` : ext.name,
                  anchorX: anchor?.x,
                  anchorY: anchor?.y,
                  width: isSidePanel ? 420 : 400,
                  height: isSidePanel ? 680 : 540,
                  pinned: isSidePanel,
                })
                .then((res) => {
                  if (!res?.ok) {
                    handleOpenNewTab(targetUrl, { forceNew: true, afterTabId: activeTab.id });
                  }
                });
            } else {
              handleOpenNewTab(targetUrl, { forceNew: true, afterTabId: activeTab.id });
            }
          }}
          onFullCenterOpenChange={setFullExtensionsCenterOpen}
          pinnedIds={pinnedExtensionIds}
          onTogglePin={handleTogglePinExtension}
          />
        </Suspense>

        <Suspense fallback={<span className="inline-block h-7 w-7 shrink-0" />}>
          <BrowserMoreMenuPopover
          open={moreMenuOpen}
          isEn={isEn}
          isNativeEngine={isNativeEngine}
          incognito={Boolean(activeTab.incognito)}
          url={activeTab.url}
          title={activeTab.title || ""}
          isBlankTab={isBlankTab}
          splitLayout={splitState.layout}
          tabCount={state.tabs.length}
          selectedTabCount={selectedTabIds.length}
          bookmarkCount={bookmarks.length}
          extensionCount={installedExtensionCount}
          useProxy={useProxy}
          busyAction={busyAction}
          canCiteToPartner={Boolean(onCiteToPartner)}
          popoverRef={moreMenuPopoverRef}
          onToggle={() => {
            setMoreMenuOpen((v) => {
              const next = !v;
              if (next) {
                setSitePopoverOpen(false);
                setHistoryOpen(false);
                setBookmarksOpen(false);
                setTabManagerOpen(false);
                setDownloadsOpen(false);
                setExtensionsOpen(false);
                setZoomPopoverOpen(false);
              }
              return next;
            });
          }}
          onClose={() => setMoreMenuOpen(false)}
          onNavigate={navigateActiveTab}
          onCitePage={() => void handleCitePageWithExcerpt()}
          onScreenshotToPartner={() => void handleScreenshotToPartner()}
          onSummarizePage={() => void handleSummarizePageWithExcerpt()}
          onOpenReader={() => void handleOpenReader()}
          onAnnotatePage={() => void handleAnnotatePage()}
          onPickElement={() => void handleStartElementPicker()}
          onSendDebugPack={() => void handleSendDebugPack()}
          onTriggerSitePrompt={(text) =>
            dispatchToPartnerOrToast(
              { text },
              isEn ? "Action prompt added to chat input" : "已填入站点智能指令",
            )
          }
          onSetSplitLayout={(layout) => handleSetSplitLayout(layout)}
          onOpenExtensions={() => setExtensionsOpen(true)}
          onSleepAllBackground={handleSleepAllBackground}
          onOpenDevTools={() =>
            void shellBridge.browserAction?.({ tabId: activeTab.id, action: "devtools" })
          }
          onOpenExternalBrowser={() => void handleOpenExternalBrowser()}
          onToggleUseProxy={() => setUseProxy((v) => !v)}
          onOpenBookmarks={() => setBookmarksOpen(true)}
          onOpenSettings={() =>
            window.dispatchEvent(
              new CustomEvent("tedcub:open-settings", { detail: { tab: "browser" } }),
            )
          }
          onOpenCommandPalette={() => powerActions.setCommandPaletteOpen(true)}
          onOpenPowerStudio={(t) => powerActions.openPowerStudio((t as PowerStudioTabId) || "adblock")}
          onToggleBilingualTranslate={() => void powerActions.handleToggleBilingualTranslate()}
          onTriggerVideoPip={() => void powerActions.handleTriggerVideoPip()}
          onExportMarkdown={() => void powerActions.handleExportMarkdown()}
          onExportPdf={() => void powerActions.handleExportPdf()}
          onSaveReadLater={() => void powerActions.handleSaveReadLater()}
          adblockBlockedCount={powerActions.adblockBlockedCount}
          />
        </Suspense>
      </div>
      {activeTab.isLoading && (
        <div className="h-[2px] w-full overflow-hidden bg-blue-500/15">
          <div className="h-full w-2/5 animate-pulse rounded-r-full bg-blue-500" />
        </div>
      )}

      <BrowserBookmarksBar
        isEn={isEn}
        isNativeEngine={isNativeEngine}
        incognito={Boolean(activeTab.incognito)}
        bookmarks={bookmarks}
        currentUrl={activeTab.url}
        isBlankTab={isBlankTab}
        currentDomain={currentDomain}
        currentDomainCookieCount={currentDomainCookieCount}
        toast={actionToast}
        onDismissToast={() => setActionToast(null)}
        onNavigate={navigateActiveTab}
        onOpenNewTab={(url) =>
          handleOpenNewTab(url, {
            forceNew: true,
            background: true,
            afterTabId: activeTab.id,
          })
        }
        onReorderBookmark={(fromId, toId) =>
          setBookmarks((prev) => reorderBrowserBookmarks(prev, fromId, toId))
        }
        onOpenBookmarksManager={() => {
          setBookmarksOpen((v) => {
            const next = !v;
            if (next) {
              setSitePopoverOpen(false);
              setHistoryOpen(false);
              setTabManagerOpen(false);
              setDownloadsOpen(false);
              setMoreMenuOpen(false);
              setExtensionsOpen(false);
            }
            return next;
          });
        }}
        onOpenCookiePanel={() => {
          setSitePopoverOpen(true);
          setCookieFeedback(null);
          if (isNativeEngine) void loadCookieDomains(Boolean(activeTab.incognito));
        }}
        onOverflowOpenChange={setBookmarksOverflowOpen}
      />

      <Suspense fallback={null}>
        {annotateOpen && (
          <BrowserAnnotateModal
            open={annotateOpen}
            isEn={isEn}
            loading={annotateLoading}
            error={annotateError}
            screenshotDataUrl={annotateScreenshot}
            pageUrl={activeTab.url}
            pageTitle={activeTab.title || ""}
            domProbe={annotateDomProbe}
            onClose={() => setAnnotateOpen(false)}
            onSendAnnotated={(payload) => {
              dispatchToPartnerOrToast(
                payload,
                isEn
                  ? "Annotated screenshot & DOM probes sent to chat input"
                  : "已将标注截图与 DOM 探针清单发送到对话输入框",
              );
            }}
          />
        )}

        {tabSearchOpen && (
          <BrowserTabSearchModal
            open={tabSearchOpen}
            isEn={isEn}
            tabs={state.tabs}
            activeTabId={activeTab.id}
            onClose={() => setTabSearchOpen(false)}
            onSelectTab={handleSelectTab}
            onCloseTab={handleCloseTab}
          />
        )}

        {readerOpen && (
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
        )}

        {bookmarksOpen && (
          <BrowserBookmarksPopover
            open={bookmarksOpen}
            isEn={isEn}
            incognito={Boolean(activeTab.incognito)}
            currentUrl={isBlankTab ? "" : activeTab.url}
            currentTitle={activeTab.title || ""}
            bookmarks={bookmarks}
            folders={bookmarkFolders}
            onCreateFolder={handleCreateBookmarkFolder}
            onDeleteFolder={handleDeleteBookmarkFolder}
            onMoveBookmark={handleMoveBookmark}
            onMoveFolder={handleMoveBookmarkFolder}
            onClose={() => setBookmarksOpen(false)}
            onOpenUrl={(url, background) => {
              if (background) {
                handleOpenNewTab(url, {
                  forceNew: true,
                  background: true,
                  afterTabId: activeTab.id,
                });
              } else {
                navigateActiveTab(url);
              }
            }}
            onOpenExternalUrls={(urls) => void handleOpenExternalBrowserUrls(urls)}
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
        )}
      </Suspense>

      {layoutMode === "horizontal" && (
        <BrowserHorizontalTabStrip
          tabs={state.tabs}
          groups={state.groups ?? []}
          activeTabId={activeTab.id}
          isEn={isEn}
          isVisible={!occluded}
          selectedTabIds={selectedTabIds}
          onSelectTab={handleSelectTab}
          onTabClick={handleTabBarClick}
          onClearSelectedTabs={() => setSelectedTabIds([])}
          onOpenSelectedExternal={() => void handleOpenExternalBrowser()}
          onPackSelectedToAi={() => {
            const picked = state.tabs.filter((t) => selectedTabIds.includes(t.id));
            const prompt = buildMultiTabResearchPrompt(
              picked.map((t) => ({ id: t.id, title: t.title || t.url, url: t.url })),
              { isEn },
            );
            if (!prompt) {
              showActionToast(isEn ? "No valid http(s) tabs selected" : "所选标签中没有有效网页地址", "info");
              return;
            }
            onCiteToPartner?.({ text: prompt });
            setSelectedTabIds([]);
            showActionToast(
              isEn
                ? `Packed ${picked.length} tabs into AI chat composer`
                : `已将 ${picked.length} 个标签页打包发送到 AI 输入框`,
              "ok",
            );
          }}
          onCloseTab={handleCloseTab}
          onOpenNewTab={handleOpenNewTab}
          onOpenContextMenu={setContextMenu}
          onChangeLayout={setLayoutMode}
          onDropUrlOnTab={handleDropUrlOnTab}
          onDropUrlInsertAt={handleDropUrlInsertAt}
          onReorderTab={handleReorderTab}
          onToggleGroupCollapsed={(gid) =>
            setState((prev) => toggleBrowserTabGroupCollapsed(prev, gid))
          }
          onUpdateGroup={(gid, patch) =>
            setState((prev) => updateBrowserTabGroup(prev, gid, patch))
          }
          onAssignTabToGroup={(tid, gid) =>
            setState((prev) => assignTabsToGroup(prev, [tid], gid))
          }
          onUngroup={(gid) => setState((prev) => ungroupBrowserTabGroup(prev, gid))}
          onCloseGroup={(gid) => setState((prev) => closeBrowserTabGroup(prev, gid, isEn).state)}
          onToggleTabMuted={handleToggleMuteTab}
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
        agentWorkspaceCount={countAgentWorkspaceTabs(state)}
        onCleanupAgentWorkspace={() => {
          const { state: next, closedTabIds } = closeAgentWorkspaceTabs(stateRef.current, isEn);
          setState(next);
          if (isNativeEngine) {
            for (const cid of closedTabIds) {
              void shellBridge.browserCloseTab?.(cid);
            }
          }
          showActionToast(
            isEn ? `Cleared ${closedTabIds.length} AI Workspace tabs` : `已清理 ${closedTabIds.length} 个 AI 工作区标签`,
            "ok",
          );
        }}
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
            groups={state.groups ?? []}
            pinnedTabs={pinnedTabs}
            regularTabs={regularTabs}
            activeTabId={activeTab.id}
            isEn={isEn}
            isVisible={!occluded}
            selectedTabIds={selectedTabIds}
            isNativeEngine={isNativeEngine}
            collapsed={verticalCollapsed}
            onToggleCollapsed={() => setVerticalCollapsed((v) => !v)}
            onSelectTab={handleSelectTab}
            onTabClick={handleTabBarClick}
            onClearSelectedTabs={() => setSelectedTabIds([])}
            onOpenSelectedExternal={() => void handleOpenExternalBrowser()}
            onPackSelectedToAi={() => {
              const picked = state.tabs.filter((t) => selectedTabIds.includes(t.id));
              const prompt = buildMultiTabResearchPrompt(
                picked.map((t) => ({ id: t.id, title: t.title || t.url, url: t.url })),
                { isEn },
              );
              if (!prompt) {
                showActionToast(isEn ? "No valid http(s) tabs selected" : "所选标签中没有有效网页地址", "info");
                return;
              }
              onCiteToPartner?.({ text: prompt });
              setSelectedTabIds([]);
              showActionToast(
                isEn
                  ? `Packed ${picked.length} tabs into AI chat composer`
                  : `已将 ${picked.length} 个标签页打包发送到 AI 输入框`,
                "ok",
              );
            }}
            onCloseTab={handleCloseTab}
            onOpenNewTab={handleOpenNewTab}
            onOpenContextMenu={setContextMenu}
            onChangeLayout={setLayoutMode}
            onDropUrlOnTab={handleDropUrlOnTab}
            onDropUrlInsertAt={handleDropUrlInsertAt}
            onReorderTab={handleReorderTab}
            onToggleGroupCollapsed={(gid) =>
              setState((prev) => toggleBrowserTabGroupCollapsed(prev, gid))
            }
            onUpdateGroup={(gid, patch) =>
              setState((prev) => updateBrowserTabGroup(prev, gid, patch))
            }
            onAssignTabToGroup={(tid, gid) =>
              setState((prev) => assignTabsToGroup(prev, [tid], gid))
            }
            onUngroup={(gid) => setState((prev) => ungroupBrowserTabGroup(prev, gid))}
            onCloseGroup={(gid) => setState((prev) => closeBrowserTabGroup(prev, gid, isEn).state)}
          onToggleTabMuted={handleToggleMuteTab}
          />
        )}

        {splitActive && secondaryTab ? (
          <div
            ref={splitContainerRef}
            className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${
              splitState.layout === "vertical" ? "flex-col" : "flex-row"
            }`}
          >
            {/* Primary Pane */}
            <div
              style={{ flexGrow: splitState.ratio, flexShrink: 1, flexBasis: 0 }}
              onMouseDown={() => handleFocusPane("primary")}
              className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${
                splitState.focusedPane === "primary"
                  ? "ring-1 ring-inset ring-indigo-400/60"
                  : ""
              }`}
            >
              <div className="flex h-6 shrink-0 items-center justify-between gap-1.5 border-b border-slate-200/80 bg-slate-50 px-2 text-[10.5px] text-slate-600">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      splitState.focusedPane === "primary" ? "bg-indigo-500" : "bg-slate-300"
                    }`}
                  />
                  <span className="shrink-0 font-medium text-slate-500">
                    {isEn ? "Pane 1" : "主窗格"}
                  </span>
                  <span className="truncate font-medium text-slate-800">
                    {primaryTab.title || primaryTab.url}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSetSplitLayout("none");
                  }}
                  title={isEn ? "Close split view" : "关闭分屏"}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div
                className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${
                  isNativeEngine && !isNewTabUrl(primaryTab.url) ? "p-0" : "p-1.5"
                }`}
                ref={viewportRef}
              >
                {primaryTab.isLoading && !isNewTabUrl(primaryTab.url) && (
                  <div
                    className={`pointer-events-none absolute z-10 h-0.5 overflow-hidden bg-emerald-100 ${
                      isNativeEngine
                        ? "top-0 right-0 left-0"
                        : "top-1.5 right-1.5 left-1.5 rounded-full"
                    }`}
                  >
                    <div className="h-full w-1/2 animate-pulse rounded-full bg-emerald-500/80" />
                  </div>
                )}
                {renderViewportContent(primaryTab, false)}
              </div>
            </div>

            {/* Draggable Split Divider */}
            <div
              role="separator"
              aria-orientation={splitState.layout === "vertical" ? "horizontal" : "vertical"}
              onPointerDown={handleSplitDividerPointerDown}
              title={isEn ? "Drag to resize split panes" : "拖拽调节分屏比例"}
              className={`shrink-0 bg-slate-200/90 transition hover:bg-indigo-400 ${
                splitState.layout === "vertical"
                  ? "h-1.5 w-full cursor-row-resize"
                  : "h-full w-1.5 cursor-col-resize"
              }`}
            />

            {/* Secondary Pane */}
            <div
              style={{ flexGrow: 1 - splitState.ratio, flexShrink: 1, flexBasis: 0 }}
              onMouseDown={() => handleFocusPane("secondary")}
              className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${
                splitState.focusedPane === "secondary"
                  ? "ring-1 ring-inset ring-indigo-400/60"
                  : ""
              }`}
            >
              <div className="flex h-6 shrink-0 items-center justify-between gap-1.5 border-b border-slate-200/80 bg-slate-50 px-2 text-[10.5px] text-slate-600">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      splitState.focusedPane === "secondary" ? "bg-indigo-500" : "bg-slate-300"
                    }`}
                  />
                  <span className="shrink-0 font-medium text-slate-500">
                    {isEn ? "Pane 2" : "副窗格"}
                  </span>
                  <span className="truncate font-medium text-slate-800">
                    {secondaryTab.title || secondaryTab.url}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSetSplitLayout("none");
                  }}
                  title={isEn ? "Close split view" : "关闭分屏"}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div
                className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${
                  isNativeEngine && !isNewTabUrl(secondaryTab.url) ? "p-0" : "p-1.5"
                }`}
                ref={secondaryViewportRef}
              >
                {secondaryTab.isLoading && !isNewTabUrl(secondaryTab.url) && (
                  <div
                    className={`pointer-events-none absolute z-10 h-0.5 overflow-hidden bg-emerald-100 ${
                      isNativeEngine
                        ? "top-0 right-0 left-0"
                        : "top-1.5 right-1.5 left-1.5 rounded-full"
                    }`}
                  >
                    <div className="h-full w-1/2 animate-pulse rounded-full bg-emerald-500/80" />
                  </div>
                )}
                {renderViewportContent(secondaryTab, true)}
              </div>
            </div>
          </div>
        ) : (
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
            {renderViewportContent(activeTab, false)}
          </div>
        )}
      </div>

      {findOpen && isNativeEngine && !isBlankTab && (
        <div className="relative z-20 flex shrink-0 items-center gap-1.5 border-b border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] px-2.5 py-1 text-[11px] text-[var(--tc-ink)]">
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => {
              const val = e.target.value;
              setFindQuery(val);
              void handleFindInPage(val, true, { direction: "stay" });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleFindInPage(findQuery, !e.shiftKey);
              } else if (e.key === "Escape") {
                handleCloseFindBar();
              }
            }}
            placeholder={isEn ? "Find in page (Enter / Shift+Enter)…" : "页内查找（Enter 下一个 / Shift+Enter 上一个）…"}
            className="min-w-0 flex-1 rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-0.5 text-[11px] text-[var(--tc-ink)] outline-none focus:border-blue-500"
          />
          <span className={`shrink-0 font-mono text-[10.5px] ${findStats.error ? "text-rose-500" : "text-[var(--tc-ink-muted)]"}`}>
            {findStats.error
              ? isEn
                ? "Regex err"
                : "正则错误"
              : findQuery.trim()
                ? `${findStats.activeIndex}/${findStats.total}`
                : ""}
          </span>
          <button
            type="button"
            onClick={() => {
              const next = !findCaseSensitive;
              setFindCaseSensitive(next);
              if (findQuery.trim()) void handleFindInPage(findQuery, true, { caseSensitive: next, direction: "stay" });
            }}
            title={isEn ? "Match Case" : "区分大小写"}
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
              findCaseSensitive
                ? "border-blue-500 bg-blue-500/15 text-blue-500"
                : "border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)]"
            }`}
          >
            Aa
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !findRegex;
              setFindRegex(next);
              if (findQuery.trim()) void handleFindInPage(findQuery, true, { regex: next, direction: "stay" });
            }}
            title={isEn ? "Regular Expression" : "正则表达式"}
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
              findRegex
                ? "border-blue-500 bg-blue-500/15 text-blue-500"
                : "border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)]"
            }`}
          >
            .*
          </button>
          <button
            type="button"
            onClick={() => void handleFindInPage(findQuery, false)}
            className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-1.5 py-0.5 text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)]"
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => void handleFindInPage(findQuery, true)}
            className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-1.5 py-0.5 text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)]"
          >
            ↓
          </button>
          <button
            type="button"
            onClick={handleCloseFindBar}
            className="rounded px-1.5 py-0.5 text-[var(--tc-ink-muted)] hover:bg-[var(--tc-hover)] hover:text-[var(--tc-ink)]"
          >
            ×
          </button>
        </div>
      )}

      {splitState.layout !== "none" && secondaryTab && isNativeEngine && (
        <div className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--tc-border)] bg-[var(--tc-surface-subtle)] px-3 py-1 text-[10.5px] text-[var(--tc-ink-muted)]">
          <span className="truncate">
            {isEn ? "Split View Controls" : "分屏联动"}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSplitSyncScroll((v) => !v)}
              className={`rounded border px-2 py-0.5 text-[10.5px] font-medium transition ${
                splitSyncScroll
                  ? "border-blue-500 bg-blue-500/15 text-blue-500"
                  : "border-[var(--tc-border)] bg-[var(--tc-surface)] text-[var(--tc-ink-muted)] hover:text-[var(--tc-ink)]"
              }`}
            >
              {splitSyncScroll
                ? isEn
                  ? "Sync Scroll: ON"
                  : "同步滚动：开"
                : isEn
                  ? "Sync Scroll: OFF"
                  : "同步滚动：关"}
            </button>
            <button
              type="button"
              onClick={() => {
                const prompt = isEn
                  ? `Please compare the two split-view pages side-by-side and highlight key differences:\n1. ${primaryTab.title} (${primaryTab.url})\n2. ${secondaryTab.title} (${secondaryTab.url})`
                  : `请对比我当前分屏打开的两个网页，提炼核心异同与差异点：\n1. ${primaryTab.title}（${primaryTab.url}）\n2. ${secondaryTab.title}（${secondaryTab.url}）`;
                onCiteToPartner?.({ text: prompt });
                showActionToast(isEn ? "Sent split-view comparison to AI" : "已发送双屏对比任务到 AI 对话", "ok");
              }}
              className="rounded border border-[var(--tc-border)] bg-[var(--tc-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--tc-ink)] hover:bg-[var(--tc-hover)]"
            >
              {isEn ? "AI Diff Panes" : "AI 对比两屏"}
            </button>
          </div>
        </div>
      )}

      {crashedBanner && (
        <div className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
          <span className="truncate">
            {isEn
              ? `Tab renderer crashed (${crashedBanner.title}). You can safely reload.`
              : `标签页渲染内核异常（${crashedBanner.title}），可一键安全重载恢复。`}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void shellBridge.browserAction?.({ tabId: crashedBanner.tabId, action: "reload" });
                setCrashedBanner(null);
              }}
              className="rounded bg-rose-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-rose-700"
            >
              {isEn ? "Reload" : "安全重载"}
            </button>
            <button
              type="button"
              onClick={() => setCrashedBanner(null)}
              className="rounded px-1.5 py-0.5 hover:bg-rose-500/20"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {offlineArchiveHint && (
        <div className="relative z-20 flex shrink-0 items-center justify-between gap-2 border-b border-sky-500/30 bg-sky-500/10 px-3 py-1 text-[11px] text-sky-800 dark:text-sky-200">
          <span className="truncate">
            {isEn
              ? `Page failed to load — found offline FTS5 snapshot: "${offlineArchiveHint.title}"`
              : `页面加载异常 — 在本地离线档案库找到该页永久快照：《${offlineArchiveHint.title}》`}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                powerActions.openPowerStudio("archive");
                setOfflineArchiveHint(null);
              }}
              className="rounded bg-sky-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-sky-700"
            >
              {isEn ? "Open Archive" : "打开离线快照"}
            </button>
            <button
              type="button"
              onClick={() => setOfflineArchiveHint(null)}
              className="rounded px-1.5 py-0.5 hover:bg-sky-500/20"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {elementPickerActive && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-[11.5px] text-[var(--tc-ink)]"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-indigo-500" />
            <span className="truncate font-medium">
              {isEn
                ? "Element Picker Active — hover and click any element on the page (press Esc to cancel)"
                : "元素选择中 — 请在网页上悬停并点击要选中的元素（按 Esc 取消）"}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void handleStopElementPicker()}
            className="shrink-0 rounded-md border border-indigo-500/40 bg-[var(--tc-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tc-ink)] transition hover:bg-indigo-500/15"
          >
            {isEn ? "Exit Picker" : "退出选择"}
          </button>
        </div>
      )}

      <Suspense fallback={null}>
        {contextMenu && contextMenuTab && (
          <BrowserTabContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            tab={contextMenuTab}
            groups={state.groups ?? []}
            isActive={contextMenuTab.id === activeTab.id}
            isEn={isEn}
            hasTabsToRight={(() => {
              const idx = state.tabs.findIndex((t) => t.id === contextMenuTab.id);
              return idx >= 0 && state.tabs.slice(idx + 1).some((t) => !t.pinned);
            })()}
            hasOtherUnpinnedTabs={state.tabs.some(
              (t) => t.id !== contextMenuTab.id && !t.pinned,
            )}
            hasSleepableBackground={state.tabs.some(
              (t) =>
                t.id !== activeTab.id &&
                !t.pinned &&
                !isNewTabUrl(t.url) &&
                (t.sleepLevel || "awake") === "awake",
            )}
            isSplitActive={splitActive}
            isMultiSelected={selectedTabIds.includes(contextMenuTab.id)}
            selectedTabCount={selectedTabIds.length}
            onCloseMenu={() => setContextMenu(null)}
            onNewTab={() => handleOpenNewTab()}
            onReloadTab={handleReloadTabById}
            onDuplicateTab={handleDuplicateTab}
            onToggleMute={handleToggleMuteTab}
            onOpenInSplit={handleOpenInSplit}
            onToggleSelectTab={handleToggleSelectTab}
            onOpenExternalBrowser={(tabId, useSelectedBatch) => {
              if (useSelectedBatch && selectedTabIds.length > 0) {
                void handleOpenExternalBrowser();
                return;
              }
              const target = state.tabs.find((t) => t.id === tabId);
              if (target) {
                void handleOpenExternalBrowserUrls([target.url]);
              }
            }}
            onCreateGroupForTab={(tid) =>
              setState((prev) => {
                const existingCount = (prev.groups ?? []).length;
                const color =
                  BROWSER_TAB_GROUP_COLORS[existingCount % BROWSER_TAB_GROUP_COLORS.length];
                const title = isEn ? `Group ${existingCount + 1}` : `分组 ${existingCount + 1}`;
                return createBrowserTabGroup(prev, [tid], title, color).state;
              })
            }
            onAssignTabToGroup={(tid, gid) =>
              setState((prev) => assignTabsToGroup(prev, [tid], gid))
            }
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
        {pickedElement && (
          <BrowserElementPickerModal
            open={Boolean(pickedElement)}
            isEn={isEn}
            element={pickedElement}
            onClose={() => setPickedElement(null)}
            onRepick={() => {
              setPickedElement(null);
              void handleStartElementPicker();
            }}
            onAddToChat={handleAddPickedElementToChat}
          />
        )}
      </Suspense>
      <BrowserPowerOverlays
        isEn={isEn}
        tabs={state.tabs}
        activeTab={activeTab}
        groups={state.groups ?? []}
        bookmarks={bookmarks}
        history={historyEntries}
        commandPaletteOpen={powerActions.commandPaletteOpen}
        powerStudioOpen={powerActions.powerStudioOpen}
        powerStudioTab={powerActions.powerStudioTab}
        onCloseCommandPalette={() => powerActions.setCommandPaletteOpen(false)}
        onClosePowerStudio={() => powerActions.setPowerStudioOpen(false)}
        onOpenPowerStudio={(t) => powerActions.openPowerStudio(t || "adblock")}
        onSelectTab={(tid) => setState((prev) => selectBrowserTab(prev, tid))}
        onOpenUrl={(u, bg) => handleOpenNewTab(u, { background: bg })}
        onNewTab={() => handleOpenNewTab()}
        onExecInTab={powerActions.execInTab}
        onSendToAi={onCiteToPartner ? (text) => onCiteToPartner({ text }) : undefined}
        onExportMarkdown={() => void powerActions.handleExportMarkdown()}
        onExportPdf={() => void powerActions.handleExportPdf()}
        onToggleBilingualTranslate={() => void powerActions.handleToggleBilingualTranslate()}
        onTriggerVideoPip={() => void powerActions.handleTriggerVideoPip()}
        videoSubtitlesState={powerActions.videoSubtitlesState}
        onCloseVideoSubtitles={() => powerActions.setVideoSubtitlesState(null)}
        onSelectSubtitleTrack={(u) => void powerActions.handleSelectSubtitleTrack(u)}
        onSeekVideo={(s) => void powerActions.handleSeekVideo(s)}
        onSaveReadLater={() => void powerActions.handleSaveReadLater()}
        onCreateGroup={(ids, title, color) => setState((prev) => createBrowserTabGroup(prev, ids, title, color).state)}
        onUngroup={(gid) => setState((prev) => ungroupBrowserTabGroup(prev, gid))}
        onRestoreSpace={(sp) => setState(restoreBrowserSpaceToState(sp, isEn))}
        onBatchSleep={(ids) => setState((prev) => batchSleepBrowserTabs(prev, ids))}
        onBatchClose={(ids) => setState((prev) => batchCloseBrowserTabs(prev, ids, isEn).state)}
        onNotify={showActionToast}
      />
    </div>
  );
}
