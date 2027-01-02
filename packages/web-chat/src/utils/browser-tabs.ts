import type { NativeBrowserEventDetail } from "../shell-bridge";
import { matchesDomainRule, type BuiltinBrowserSettings } from "./browser-settings";

export const BROWSER_NEW_TAB_URL = "tedcub://newtab";
export const DEFAULT_BROWSER_HOME_URL = "https://developer.mozilla.org";
export const BROWSER_TABS_STORAGE_KEY = "tedcub.builtinBrowser.tabs.v1";
export const MAX_RECENTLY_CLOSED_TABS = 10;
export const MAX_TAB_SELECTION_HISTORY = 64;
export const MAX_WARM_IFRAME_TABS = 4;

export type BrowserTabSleepLevel = "awake" | "light" | "deep";
export type BrowserSplitLayout = "none" | "horizontal" | "vertical";
export type BrowserFocusedPane = "primary" | "secondary";
export type BrowserTabGroupColor = "slate" | "blue" | "emerald" | "amber" | "rose" | "violet" | "cyan";

export interface BrowserTabGroupRecord {
  id: string;
  title: string;
  color: BrowserTabGroupColor;
  collapsed?: boolean;
  createdAt: number;
}

export interface BrowserSpaceRecord {
  id: string;
  name: string;
  icon?: string;
  tabs: Array<{ url: string; title: string; pinned?: boolean; groupId?: string | null }>;
  groups: BrowserTabGroupRecord[];
  updatedAt: number;
}

export const BROWSER_SPACES_STORAGE_KEY = "tedcub.builtinBrowser.spaces.v1";

export interface BrowserSplitViewState {
  layout: BrowserSplitLayout;
  ratio: number;
  primaryTabId: string;
  secondaryTabId: string | null;
  focusedPane: BrowserFocusedPane;
}

export interface BrowserTabRecord {
  id: string;
  url: string;
  title: string;
  history: string[];
  histIdx: number;
  incognito?: boolean;
  pinned?: boolean;
  muted?: boolean;
  isPlayingAudio?: boolean;
  groupId?: string | null;
  profile?: "default" | "work" | "personal" | "test";
  canGoBack?: boolean;
  canGoForward?: boolean;
  isLoading?: boolean;
  error?: string | null;
  sleepLevel?: BrowserTabSleepLevel;
  sleptAt?: number | null;
  scrollY?: number;
  createdAt: number;
  lastActiveAt: number;
}

export interface ClosedBrowserTabEntry {
  url: string;
  title: string;
  closedAt: number;
}

export interface BrowserTabsState {
  tabs: BrowserTabRecord[];
  activeTabId: string;
  recentlyClosed: ClosedBrowserTabEntry[];
  groups?: BrowserTabGroupRecord[];
  /** Bounded MRU stack of recently active tab IDs (index 0 = current active, index 1 = previous fallback). */
  selectionHistory?: string[];
}

export interface OpenBrowserTabOptions {
  incognito?: boolean;
  background?: boolean;
  forceNew?: boolean;
  pinned?: boolean;
  id?: string;
  title?: string;
  /** Insert the new tab immediately after this tab ID instead of appending at the end. */
  afterTabId?: string;
  /** Insert the new tab at this explicit index (clamped to [0, tabs.length]) before pinned-first sorting. */
  insertIndex?: number;
}

let tabIdCounter = 0;

export function generateBrowserTabId(): string {
  tabIdCounter += 1;
  return `btab-${Date.now().toString(36)}-${tabIdCounter.toString(36)}`;
}

export function isNewTabUrl(url?: string | null): boolean {
  if (!url) return true;
  const trimmed = url.trim().toLowerCase();
  return !trimmed || trimmed === BROWSER_NEW_TAB_URL || trimmed === "about:blank";
}

export function normalizeBrowserInput(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed || isNewTabUrl(trimmed)) return BROWSER_NEW_TAB_URL;
  if (/^(?:https?|chrome-extension|extension|edge):\/\//i.test(trimmed)) return trimmed;
  // Support localhost / loopback / IPv4 / IPv6 with optional port & path
  if (/^(?:localhost|127\.0\.0\.1|\[::1\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
}

export function extractDomainFromUrl(url?: string | null): string | null {
  if (!url || isNewTabUrl(url)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function extractBrowserHostLabel(url?: string | null, isEn = false): string {
  if (isNewTabUrl(url)) return isEn ? "New Tab" : "新标签页";
  try {
    const parsed = new URL(url!);
    if (parsed.protocol === "chrome-extension:" || parsed.protocol === "extension:") {
      return isEn ? "Extension" : "扩展页面";
    }
    const host = parsed.hostname.replace(/^www\./i, "");
    return parsed.port ? `${host}:${parsed.port}` : host || url!;
  } catch {
    return (url || "").slice(0, 28) || (isEn ? "New Tab" : "新标签页");
  }
}

export function isLocalOriginUrl(url?: string | null): boolean {
  if (!url || isNewTabUrl(url)) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function isTedcubSelfOriginUrl(url?: string | null): boolean {
  if (!url || isNewTabUrl(url) || typeof window === "undefined") return false;
  try {
    return new URL(url).host.toLowerCase() === window.location.host.toLowerCase();
  } catch {
    return false;
  }
}

export function isGitHubRepoLikeUrl(url?: string | null): boolean {
  if (!url || isNewTabUrl(url)) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return false;
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.length >= 2;
  } catch {
    return false;
  }
}

export function createBrowserTabRecord(
  rawUrl?: string,
  options?: OpenBrowserTabOptions,
  isEn = false,
): BrowserTabRecord {
  const now = Date.now();
  const normalized = rawUrl ? normalizeBrowserInput(rawUrl) : BROWSER_NEW_TAB_URL;
  const isNewTab = isNewTabUrl(normalized);
  return {
    id: options?.id || generateBrowserTabId(),
    url: normalized,
    title: options?.title || extractBrowserHostLabel(normalized, isEn),
    history: [normalized],
    histIdx: 0,
    incognito: Boolean(options?.incognito),
    pinned: Boolean(options?.pinned),
    canGoBack: false,
    canGoForward: false,
    isLoading: !isNewTab,
    error: null,
    sleepLevel: "awake",
    sleptAt: null,
    scrollY: 0,
    createdAt: now,
    lastActiveAt: now,
  };
}

function sortTabsPinnedFirst(tabs: BrowserTabRecord[]): BrowserTabRecord[] {
  const pinned: BrowserTabRecord[] = [];
  const regular: BrowserTabRecord[] = [];
  for (const tab of tabs) {
    if (tab.pinned) pinned.push(tab);
    else regular.push(tab);
  }
  return [...pinned, ...regular];
}

function recordTabSelectionHistory(
  prevHistory: readonly string[] | undefined,
  nextActiveId: string,
  aliveTabIds: Set<string>,
  previousActiveId?: string,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | undefined) => {
    if (!id || seen.has(id) || !aliveTabIds.has(id)) return;
    seen.add(id);
    result.push(id);
  };
  push(nextActiveId);
  if (previousActiveId && previousActiveId !== nextActiveId) {
    push(previousActiveId);
  }
  if (Array.isArray(prevHistory)) {
    for (const id of prevHistory) {
      if (result.length >= MAX_TAB_SELECTION_HISTORY) break;
      push(id);
    }
  }
  return result.slice(0, MAX_TAB_SELECTION_HISTORY);
}

function pruneTabSelectionHistory(
  prevHistory: readonly string[] | undefined,
  aliveTabIds: Set<string>,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(prevHistory)) {
    for (const id of prevHistory) {
      if (result.length >= MAX_TAB_SELECTION_HISTORY) break;
      if (!id || seen.has(id) || !aliveTabIds.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function createInitialBrowserTabsState(
  initialUrl?: string,
  isEn = false,
): BrowserTabsState {
  const startUrl = initialUrl ? normalizeBrowserInput(initialUrl) : BROWSER_NEW_TAB_URL;
  const tab = createBrowserTabRecord(startUrl, undefined, isEn);
  return {
    tabs: [tab],
    activeTabId: tab.id,
    recentlyClosed: [],
    selectionHistory: [tab.id],
  };
}

export function openOrFocusBrowserTab(
  state: BrowserTabsState,
  rawUrl?: string,
  options?: OpenBrowserTabOptions,
  isEn = false,
): { state: BrowserTabsState; tabId: string; reused: boolean } {
  const normalized = rawUrl ? normalizeBrowserInput(rawUrl) : BROWSER_NEW_TAB_URL;
  const isBlank = isNewTabUrl(normalized);
  const now = Date.now();

  if (!isBlank && !options?.forceNew && !options?.incognito) {
    const existing = state.tabs.find((t) => !t.incognito && t.url === normalized);
    if (existing) {
      const nextTabs = state.tabs.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              lastActiveAt: now,
              ...(options?.background
                ? {}
                : { sleepLevel: "awake" as const, sleptAt: null }),
            }
          : t,
      );
      const nextActiveId = options?.background ? state.activeTabId : existing.id;
      const aliveIds = new Set(nextTabs.map((t) => t.id));
      return {
        state: {
          ...state,
          tabs: nextTabs,
          activeTabId: nextActiveId,
          selectionHistory: options?.background
            ? recordTabSelectionHistory(state.selectionHistory, nextActiveId, aliveIds)
            : recordTabSelectionHistory(state.selectionHistory, nextActiveId, aliveIds, state.activeTabId),
        },
        tabId: existing.id,
        reused: true,
      };
    }
  }

  const newTab = createBrowserTabRecord(normalized, options, isEn);
  let ordered: BrowserTabRecord[];
  if (typeof options?.insertIndex === "number" && Number.isFinite(options.insertIndex)) {
    const clampedIdx = Math.max(0, Math.min(state.tabs.length, Math.round(options.insertIndex)));
    ordered = [
      ...state.tabs.slice(0, clampedIdx),
      newTab,
      ...state.tabs.slice(clampedIdx),
    ];
  } else if (options?.afterTabId) {
    const srcIdx = state.tabs.findIndex((t) => t.id === options.afterTabId);
    if (srcIdx >= 0) {
      ordered = [
        ...state.tabs.slice(0, srcIdx + 1),
        newTab,
        ...state.tabs.slice(srcIdx + 1),
      ];
    } else {
      ordered = [...state.tabs, newTab];
    }
  } else {
    ordered = [...state.tabs, newTab];
  }
  const nextTabs = sortTabsPinnedFirst(ordered);
  const nextActiveId = options?.background ? state.activeTabId : newTab.id;
  const aliveIds = new Set(nextTabs.map((t) => t.id));
  return {
    state: {
      ...state,
      tabs: nextTabs,
      activeTabId: nextActiveId,
      selectionHistory: options?.background
        ? recordTabSelectionHistory(state.selectionHistory, nextActiveId, aliveIds)
        : recordTabSelectionHistory(state.selectionHistory, nextActiveId, aliveIds, state.activeTabId),
    },
    tabId: newTab.id,
    reused: false,
  };
}

export function insertBrowserTabAt(
  state: BrowserTabsState,
  rawUrl: string,
  insertIndex: number,
  options?: Omit<OpenBrowserTabOptions, "insertIndex" | "forceNew">,
  isEn = false,
): { state: BrowserTabsState; tabId: string } {
  const { state: next, tabId } = openOrFocusBrowserTab(
    state,
    rawUrl,
    { ...options, forceNew: true, insertIndex },
    isEn,
  );
  return { state: next, tabId };
}

/**
 * Extract a navigable http(s)/localhost URL from a DragEvent DataTransfer payload.
 * Supports `text/uri-list`, HTML anchor tags (`text/html`), and bare URLs in `text/plain`.
 * Returns null if the dragged data does not look like a URL or domain.
 */
export function extractDroppedBrowserUrl(
  dt: Pick<DataTransfer, "getData"> | null | undefined,
): string | null {
  if (!dt) return null;
  const looksLikeUrlOrHost = (candidate: string): boolean => {
    const s = candidate.trim();
    if (!s || /\s/.test(s)) return false;
    if (/^https?:\/\//i.test(s)) return true;
    if (/^(?:localhost|127\.0\.0\.1|\[::1\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:\/.*)?$/i.test(s)) {
      return true;
    }
    if (/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d+)?(?:\/.*)?$/.test(s)) {
      return true;
    }
    return false;
  };

  try {
    const uriList = dt.getData("text/uri-list");
    if (uriList) {
      for (const line of uriList.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        if (looksLikeUrlOrHost(trimmed)) {
          return normalizeBrowserInput(trimmed);
        }
      }
    }
  } catch {
    // ignore inaccessible clipboard/drag types
  }

  try {
    const html = dt.getData("text/html");
    if (html) {
      const m = html.match(/href\s*=\s*["'](https?:\/\/[^"']+)["']/i);
      if (m && m[1] && looksLikeUrlOrHost(m[1])) {
        return normalizeBrowserInput(m[1]);
      }
    }
  } catch {
    // ignore
  }

  try {
    const plain = (dt.getData("text/plain") || "").trim();
    if (plain && looksLikeUrlOrHost(plain)) {
      return normalizeBrowserInput(plain);
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Check whether a DragEvent likely carries a URL (since `getData()` is restricted during `dragover`).
 */
export function hasDraggableUrlHint(
  dt: Pick<DataTransfer, "types"> | null | undefined,
): boolean {
  if (!dt || !dt.types) return false;
  const types = Array.from(dt.types);
  return (
    types.includes("text/uri-list") ||
    types.includes("text/plain") ||
    types.includes("text/html")
  );
}

export function selectBrowserTab(state: BrowserTabsState, tabId: string): BrowserTabsState {
  const target = state.tabs.find((t) => t.id === tabId);
  if (!target) return state;
  if (state.activeTabId === tabId && (target.sleepLevel || "awake") === "awake") return state;
  const now = Date.now();
  const aliveIds = new Set(state.tabs.map((t) => t.id));
  return {
    ...state,
    activeTabId: tabId,
    selectionHistory: recordTabSelectionHistory(
      state.selectionHistory,
      tabId,
      aliveIds,
      state.activeTabId,
    ),
    tabs: state.tabs.map((t) =>
      t.id === tabId
        ? { ...t, lastActiveAt: now, sleepLevel: "awake", sleptAt: null }
        : t,
    ),
  };
}

export function closeBrowserTab(
  state: BrowserTabsState,
  tabId: string,
  isEn = false,
): { state: BrowserTabsState; closedTab: BrowserTabRecord | null } {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) return { state, closedTab: null };
  const target = state.tabs[idx];
  const nextRecentlyClosed =
    !target.incognito && !isNewTabUrl(target.url)
      ? [
          { url: target.url, title: target.title, closedAt: Date.now() },
          ...state.recentlyClosed.filter((r) => r.url !== target.url),
        ].slice(0, MAX_RECENTLY_CLOSED_TABS)
      : state.recentlyClosed;

  const remaining = state.tabs.filter((t) => t.id !== tabId);
  if (remaining.length === 0) {
    const fresh = createBrowserTabRecord(BROWSER_NEW_TAB_URL, undefined, isEn);
    return {
      state: {
        ...state,
        tabs: [fresh],
        activeTabId: fresh.id,
        recentlyClosed: nextRecentlyClosed,
        selectionHistory: [fresh.id],
      },
      closedTab: target,
    };
  }

  const remainingIds = new Set(remaining.map((t) => t.id));
  const prunedHistory = pruneTabSelectionHistory(state.selectionHistory, remainingIds);

  let nextActiveId = state.activeTabId;
  if (state.activeTabId === tabId) {
    if (prunedHistory.length > 0) {
      nextActiveId = prunedHistory[0];
    } else {
      const fallback = remaining[Math.min(idx, remaining.length - 1)];
      nextActiveId = fallback.id;
    }
  }
  const nextSelectionHistory = recordTabSelectionHistory(prunedHistory, nextActiveId, remainingIds);

  return {
    state: {
      ...state,
      tabs: remaining,
      activeTabId: nextActiveId,
      recentlyClosed: nextRecentlyClosed,
      selectionHistory: nextSelectionHistory,
    },
    closedTab: target,
  };
}

export function closeOtherBrowserTabs(
  state: BrowserTabsState,
  keepTabId: string,
): { state: BrowserTabsState; closedIds: string[] } {
  const kept = state.tabs.filter((t) => t.id === keepTabId || t.pinned);
  const removed = state.tabs.filter((t) => t.id !== keepTabId && !t.pinned);
  if (removed.length === 0) return { state, closedIds: [] };

  const newRecentEntries = removed
    .filter((t) => !t.incognito && !isNewTabUrl(t.url))
    .map((t) => ({ url: t.url, title: t.title, closedAt: Date.now() }));
  const seenUrls = new Set(newRecentEntries.map((e) => e.url));
  const mergedRecent = [
    ...newRecentEntries,
    ...state.recentlyClosed.filter((r) => !seenUrls.has(r.url)),
  ].slice(0, MAX_RECENTLY_CLOSED_TABS);

  const keptIds = new Set(kept.map((t) => t.id));
  const nextActiveId = keptIds.has(keepTabId) ? keepTabId : kept[0]?.id || keepTabId;
  const prunedHistory = pruneTabSelectionHistory(state.selectionHistory, keptIds);

  return {
    state: {
      ...state,
      tabs: kept,
      activeTabId: nextActiveId,
      recentlyClosed: mergedRecent,
      selectionHistory: recordTabSelectionHistory(prunedHistory, nextActiveId, keptIds),
    },
    closedIds: removed.map((t) => t.id),
  };
}

export function togglePinBrowserTab(state: BrowserTabsState, tabId: string): BrowserTabsState {
  if (!state.tabs.some((t) => t.id === tabId)) return state;
  const updated = state.tabs.map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t));
  return {
    ...state,
    tabs: sortTabsPinnedFirst(updated),
  };
}

export function navigateBrowserTab(
  state: BrowserTabsState,
  tabId: string,
  rawUrl: string,
  isEn = false,
): BrowserTabsState {
  const normalized = normalizeBrowserInput(rawUrl);
  const isBlank = isNewTabUrl(normalized);
  return {
    ...state,
    tabs: state.tabs.map((t) => {
      if (t.id !== tabId) return t;
      const nextHistory = [...t.history.slice(0, t.histIdx + 1), normalized];
      const nextIdx = nextHistory.length - 1;
      return {
        ...t,
        url: normalized,
        title: extractBrowserHostLabel(normalized, isEn),
        history: nextHistory,
        histIdx: nextIdx,
        canGoBack: nextIdx > 0,
        canGoForward: false,
        isLoading: !isBlank,
        error: null,
        sleepLevel: "awake",
        sleptAt: null,
        scrollY: 0,
        lastActiveAt: Date.now(),
      };
    }),
  };
}

export function stepBrowserTabHistory(
  state: BrowserTabsState,
  tabId: string,
  delta: -1 | 1,
  isEn = false,
): { state: BrowserTabsState; targetUrl: string | null } {
  let targetUrl: string | null = null;
  const tabs = state.tabs.map((t) => {
    if (t.id !== tabId) return t;
    const nextIdx = t.histIdx + delta;
    if (nextIdx < 0 || nextIdx >= t.history.length) return t;
    const nextUrl = t.history[nextIdx];
    targetUrl = nextUrl;
    return {
      ...t,
      url: nextUrl,
      title: extractBrowserHostLabel(nextUrl, isEn),
      histIdx: nextIdx,
      canGoBack: nextIdx > 0,
      canGoForward: nextIdx < t.history.length - 1,
      isLoading: !isNewTabUrl(nextUrl),
      error: null,
      sleepLevel: "awake" as const,
      sleptAt: null,
      lastActiveAt: Date.now(),
    };
  });
  return { state: targetUrl ? { ...state, tabs } : state, targetUrl };
}

export function setBrowserTabLoading(
  state: BrowserTabsState,
  tabId: string,
  isLoading: boolean,
): BrowserTabsState {
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isLoading } : t)),
  };
}

export type ExtendedNativeBrowserEventParam =
  | NativeBrowserEventDetail
  | { type: "new-tab"; tabId: string; url?: string; fromCtrlClick?: boolean }
  | { type: "focus"; tabId: string }
  | { type: "focus-tab"; tabId: string }
  | { type: "close-tab"; tabId: string }
  | { type: "ext-notify"; tabId?: string; title?: string; message?: string }
  | { type: "zoom-shortcut"; tabId: string; delta: "in" | "out" | "reset" };

export function applyNativeBrowserEvent(
  state: BrowserTabsState,
  ev: ExtendedNativeBrowserEventParam,
  isEn = false,
  options?: { ctrlClickOpenInBackground?: boolean },
): BrowserTabsState {
  if (
    ev.type === "cite-selection" ||
    ev.type === "focus" ||
    ev.type === "focus-tab" ||
    ev.type === "close-tab" ||
    ev.type === "ext-notify" ||
    ev.type === "zoom-shortcut" ||
    ev.type === "download"
  ) {
    return state;
  }

  if (ev.type === "new-tab") {
    const sourceTab = state.tabs.find((t) => t.id === ev.tabId);
    const fromCtrlClick = Boolean((ev as { fromCtrlClick?: boolean }).fromCtrlClick);
    const background = fromCtrlClick ? (options?.ctrlClickOpenInBackground ?? true) : false;
    const { state: next } = openOrFocusBrowserTab(
      state,
      ev.url || BROWSER_NEW_TAB_URL,
      {
        incognito: sourceTab?.incognito,
        forceNew: true,
        afterTabId: sourceTab?.id,
        background,
      },
      isEn,
    );
    return next;
  }

  if (!state.tabs.some((t) => t.id === ev.tabId)) return state;

  if (ev.type === "error") {
    return {
      ...state,
      tabs: state.tabs.map((t) =>
        t.id === ev.tabId
          ? { ...t, isLoading: false, error: ev.error || (isEn ? "Failed to load page" : "页面加载失败") }
          : t,
      ),
    };
  }

  return {
    ...state,
    tabs: state.tabs.map((t) => {
      if (t.id !== ev.tabId) return t;
      const nextUrl =
        typeof ev.url === "string" && ev.url.trim() && ev.url !== "about:blank"
          ? ev.url.trim()
          : t.url;
      const nextTitle =
        typeof ev.title === "string" && ev.title.trim()
          ? ev.title.trim()
          : nextUrl !== t.url
            ? extractBrowserHostLabel(nextUrl, isEn)
            : t.title;
      return {
        ...t,
        url: nextUrl,
        title: nextTitle,
        canGoBack: typeof ev.canGoBack === "boolean" ? ev.canGoBack : t.canGoBack,
        canGoForward: typeof ev.canGoForward === "boolean" ? ev.canGoForward : t.canGoForward,
        isLoading: typeof ev.isLoading === "boolean" ? ev.isLoading : t.isLoading,
        error: ev.isLoading ? null : t.error,
      };
    }),
  };
}

export function shouldKeepIframeTabWarm(
  tab: BrowserTabRecord,
  activeTabId: string,
  allTabs: BrowserTabRecord[],
  maxWarmTabs = MAX_WARM_IFRAME_TABS,
  extraKeepTabId?: string | null,
): boolean {
  if (isNewTabUrl(tab.url)) return false;
  if (tab.id === activeTabId) return true;
  if (extraKeepTabId && tab.id === extraKeepTabId) return true;
  if (tab.pinned) return true;
  const candidates = allTabs
    .filter((t) => !isNewTabUrl(t.url) && t.id !== activeTabId && !t.pinned)
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
  const pinnedCount = allTabs.filter((t) => t.pinned && !isNewTabUrl(t.url) && t.id !== activeTabId).length;
  const budget = Math.max(0, maxWarmTabs - 1 - pinnedCount);
  const keepIdx = candidates.findIndex((t) => t.id === tab.id);
  return keepIdx >= 0 && keepIdx < budget;
}

export function sleepBrowserTab(
  state: BrowserTabsState,
  tabId: string,
  level: "light" | "deep" = "light",
  scrollY?: number,
): BrowserTabsState {
  const target = state.tabs.find((t) => t.id === tabId);
  if (!target || isNewTabUrl(target.url)) return state;
  const now = Date.now();
  const prevLevel = target.sleepLevel || "awake";
  const nextLevel: BrowserTabSleepLevel =
    prevLevel === "deep" && level === "light" ? "deep" : level;
  return {
    ...state,
    tabs: state.tabs.map((t) =>
      t.id === tabId
        ? {
            ...t,
            sleepLevel: nextLevel,
            sleptAt: t.sleptAt ?? now,
            isLoading: false,
            scrollY:
              typeof scrollY === "number" && Number.isFinite(scrollY)
                ? Math.max(0, Math.round(scrollY))
                : t.scrollY ?? 0,
          }
        : t,
    ),
  };
}

export function wakeBrowserTab(
  state: BrowserTabsState,
  tabId: string,
): BrowserTabsState {
  const target = state.tabs.find((t) => t.id === tabId);
  if (!target) return state;
  if ((target.sleepLevel || "awake") === "awake") return state;
  return {
    ...state,
    tabs: state.tabs.map((t) =>
      t.id === tabId
        ? {
            ...t,
            sleepLevel: "awake",
            sleptAt: null,
            lastActiveAt: Date.now(),
          }
        : t,
    ),
  };
}

export function reopenLastClosedBrowserTab(
  state: BrowserTabsState,
  isEn = false,
): { state: BrowserTabsState; reopenedTabId: string | null } {
  if (state.recentlyClosed.length === 0) {
    return { state, reopenedTabId: null };
  }
  const [latest, ...rest] = state.recentlyClosed;
  const { state: opened, tabId } = openOrFocusBrowserTab(
    { ...state, recentlyClosed: rest },
    latest.url,
    { forceNew: true, title: latest.title },
    isEn,
  );
  return { state: opened, reopenedTabId: tabId };
}

export interface BrowserTabSleepStats {
  total: number;
  awake: number;
  light: number;
  deep: number;
  sleeping: number;
}

export function getBrowserTabSleepStats(tabs: BrowserTabRecord[]): BrowserTabSleepStats {
  let awake = 0;
  let light = 0;
  let deep = 0;
  for (const t of tabs) {
    const level = t.sleepLevel || "awake";
    if (level === "deep") deep += 1;
    else if (level === "light") light += 1;
    else awake += 1;
  }
  return { total: tabs.length, awake, light, deep, sleeping: light + deep };
}

export function isBrowserTabExemptFromSleep(
  tab: BrowserTabRecord,
  activeTabId: string,
  settings: Pick<
    BuiltinBrowserSettings,
    "exemptPinned" | "exemptLocalhost" | "neverSleepDomains"
  >,
  aiLeases?: ReadonlyMap<string, number>,
  now = Date.now(),
): boolean {
  if (isNewTabUrl(tab.url)) return true;
  if (tab.id === activeTabId) return true;
  if (tab.isLoading) return true;
  if (settings.exemptPinned && tab.pinned) return true;
  if (settings.exemptLocalhost && isLocalOriginUrl(tab.url)) return true;
  if (matchesDomainRule(tab.url, settings.neverSleepDomains)) return true;
  if (aiLeases) {
    const leaseUntil = aiLeases.get(tab.id);
    if (typeof leaseUntil === "number" && leaseUntil > now) return true;
  }
  return false;
}

export function selectTabsToAutoSleep(
  state: BrowserTabsState,
  settings: Pick<
    BuiltinBrowserSettings,
    | "sleepEnabled"
    | "sleepTimeoutMinutes"
    | "deepUnloadAfterMinutes"
    | "maxWarmTabs"
    | "exemptPinned"
    | "exemptLocalhost"
    | "neverSleepDomains"
  >,
  now = Date.now(),
  aiLeases?: ReadonlyMap<string, number>,
): { toLightSleep: BrowserTabRecord[]; toDeepUnload: BrowserTabRecord[] } {
  if (!settings.sleepEnabled) {
    return { toLightSleep: [], toDeepUnload: [] };
  }
  const lightThresholdMs = Math.max(1, settings.sleepTimeoutMinutes) * 60_000;
  const deepThresholdMs =
    Math.max(settings.sleepTimeoutMinutes + 1, settings.deepUnloadAfterMinutes) * 60_000;

  const toLightSleep: BrowserTabRecord[] = [];
  const toDeepUnload: BrowserTabRecord[] = [];
  const lightIds = new Set<string>();
  const deepIds = new Set<string>();

  for (const tab of state.tabs) {
    if (isBrowserTabExemptFromSleep(tab, state.activeTabId, settings, aiLeases, now)) {
      continue;
    }
    const level = tab.sleepLevel || "awake";
    const idleMs = Math.max(0, now - tab.lastActiveAt);
    if (level !== "deep" && idleMs >= deepThresholdMs) {
      toDeepUnload.push(tab);
      deepIds.add(tab.id);
    } else if (level === "awake" && idleMs >= lightThresholdMs) {
      toLightSleep.push(tab);
      lightIds.add(tab.id);
    }
  }

  // Also enforce maxWarmTabs cap (LRU order among remaining awake non-newtab pages)
  const awakeNonBlank = state.tabs
    .filter(
      (t) =>
        !isNewTabUrl(t.url) &&
        (t.sleepLevel || "awake") === "awake" &&
        !lightIds.has(t.id) &&
        !deepIds.has(t.id),
    )
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);

  if (awakeNonBlank.length > settings.maxWarmTabs) {
    const excess = awakeNonBlank.slice(settings.maxWarmTabs);
    for (const tab of excess) {
      if (isBrowserTabExemptFromSleep(tab, state.activeTabId, settings, aiLeases, now)) {
        continue;
      }
      toLightSleep.push(tab);
      lightIds.add(tab.id);
    }
  }

  return { toLightSleep, toDeepUnload };
}

export const BROWSER_TAB_GROUP_COLORS: readonly BrowserTabGroupColor[] = [
  "blue",
  "emerald",
  "amber",
  "rose",
  "violet",
  "cyan",
  "slate",
] as const;

export function serializeBrowserTabsState(state: BrowserTabsState): string {
  const persistedTabs = state.tabs
    .filter((t) => !t.incognito)
    .map((t) => ({
      id: t.id,
      url: t.url,
      title: t.title,
      pinned: Boolean(t.pinned),
      muted: Boolean(t.muted),
      groupId: t.groupId ?? null,
      sleepLevel: t.sleepLevel || "awake",
      sleptAt: t.sleptAt ?? null,
      scrollY: typeof t.scrollY === "number" ? t.scrollY : 0,
      createdAt: t.createdAt,
      lastActiveAt: t.lastActiveAt,
    }));
  const usedGroupIds = new Set(persistedTabs.map((t) => t.groupId).filter(Boolean));
  const persistedGroups = (state.groups ?? [])
    .filter((g) => usedGroupIds.has(g.id))
    .map((g) => ({
      id: g.id,
      title: g.title,
      color: g.color,
      collapsed: Boolean(g.collapsed),
      createdAt: g.createdAt,
    }));
  const persistedIds = new Set(persistedTabs.map((t) => t.id));
  const activeId = persistedIds.has(state.activeTabId)
    ? state.activeTabId
    : persistedTabs[0]?.id || "";
  const persistedSelectionHistory = recordTabSelectionHistory(
    state.selectionHistory,
    activeId,
    persistedIds,
  );
  return JSON.stringify({
    tabs: persistedTabs,
    activeTabId: activeId,
    recentlyClosed: state.recentlyClosed.slice(0, MAX_RECENTLY_CLOSED_TABS),
    groups: persistedGroups,
    selectionHistory: persistedSelectionHistory,
  });
}

export function deserializeBrowserTabsState(
  raw: string | null,
  fallbackUrl?: string,
  isEn = false,
): BrowserTabsState {
  if (!raw) return createInitialBrowserTabsState(fallbackUrl, isEn);
  try {
    const parsed = JSON.parse(raw) as {
      tabs?: Array<{
        id?: string;
        url?: string;
        title?: string;
        pinned?: boolean;
        muted?: boolean;
        groupId?: string | null;
        sleepLevel?: BrowserTabSleepLevel;
        sleptAt?: number | null;
        scrollY?: number;
        createdAt?: number;
        lastActiveAt?: number;
      }>;
      activeTabId?: string;
      recentlyClosed?: ClosedBrowserTabEntry[];
      selectionHistory?: string[];
      groups?: Array<{
        id?: string;
        title?: string;
        color?: BrowserTabGroupColor;
        collapsed?: boolean;
        createdAt?: number;
      }>;
    };
    const now = Date.now();
    const validColorSet = new Set<string>(BROWSER_TAB_GROUP_COLORS);
    const restoredGroups: BrowserTabGroupRecord[] = Array.isArray(parsed.groups)
      ? parsed.groups
          .filter((g) => g && typeof g.id === "string" && g.id.trim().length > 0)
          .map((g) => ({
            id: g.id!,
            title: (typeof g.title === "string" ? g.title.trim() : "") || "Group",
            color: (validColorSet.has(String(g.color)) ? g.color : "blue") as BrowserTabGroupColor,
            collapsed: Boolean(g.collapsed),
            createdAt: typeof g.createdAt === "number" ? g.createdAt : now,
          }))
      : [];
    const validGroupIds = new Set(restoredGroups.map((g) => g.id));
    const rawTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
    const restored: BrowserTabRecord[] = rawTabs
      .filter((t) => t && typeof t.id === "string" && typeof t.url === "string")
      .map((t) => {
        const normalized = normalizeBrowserInput(t.url!);
        const isBlank = isNewTabUrl(normalized);
        const restoredSleep: BrowserTabSleepLevel =
          t.sleepLevel === "light" || t.sleepLevel === "deep" ? t.sleepLevel : "awake";
        const groupId =
          typeof t.groupId === "string" && validGroupIds.has(t.groupId) ? t.groupId : null;
        return {
          id: t.id!,
          url: normalized,
          title: t.title || extractBrowserHostLabel(normalized, isEn),
          history: [normalized],
          histIdx: 0,
          incognito: false,
          pinned: Boolean(t.pinned),
          muted: Boolean(t.muted),
          groupId,
          canGoBack: false,
          canGoForward: false,
          isLoading: !isBlank && restoredSleep === "awake",
          error: null,
          sleepLevel: isBlank ? "awake" : restoredSleep,
          sleptAt: isBlank || restoredSleep === "awake" ? null : t.sleptAt ?? now,
          scrollY: typeof t.scrollY === "number" && Number.isFinite(t.scrollY) ? t.scrollY : 0,
          createdAt: typeof t.createdAt === "number" ? t.createdAt : now,
          lastActiveAt: typeof t.lastActiveAt === "number" ? t.lastActiveAt : now,
        };
      });

    if (restored.length === 0) {
      return createInitialBrowserTabsState(fallbackUrl, isEn);
    }

    const sorted = sortTabsPinnedFirst(restored);
    const activeTabId = sorted.some((t) => t.id === parsed.activeTabId)
      ? parsed.activeTabId!
      : sorted[0].id;
    const recentlyClosed = Array.isArray(parsed.recentlyClosed)
      ? parsed.recentlyClosed
          .filter((r) => r && typeof r.url === "string" && !isNewTabUrl(r.url))
          .slice(0, MAX_RECENTLY_CLOSED_TABS)
      : [];
    const activeGroupIds = new Set(sorted.map((t) => t.groupId).filter(Boolean));
    const nonEmptyGroups = restoredGroups.filter((g) => activeGroupIds.has(g.id));
    const aliveIds = new Set(sorted.map((t) => t.id));
    const restoredHistorySeed = Array.isArray(parsed.selectionHistory)
      ? parsed.selectionHistory.filter((id): id is string => typeof id === "string")
      : sorted
          .slice()
          .sort((a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0))
          .map((t) => t.id);
    const selectionHistory = recordTabSelectionHistory(restoredHistorySeed, activeTabId, aliveIds);

    return { tabs: sorted, activeTabId, recentlyClosed, groups: nonEmptyGroups, selectionHistory };
  } catch {
    return createInitialBrowserTabsState(fallbackUrl, isEn);
  }
}

export function duplicateBrowserTab(
  state: BrowserTabsState,
  tabId: string,
  isEn = false,
): { state: BrowserTabsState; duplicatedTabId: string | null } {
  const src = state.tabs.find((t) => t.id === tabId);
  if (!src) return { state, duplicatedTabId: null };
  const { state: next, tabId: duplicatedTabId } = openOrFocusBrowserTab(
    state,
    src.url,
    {
      incognito: src.incognito,
      forceNew: true,
      afterTabId: src.id,
      title: src.title,
    },
    isEn,
  );
  return { state: next, duplicatedTabId };
}

export function closeTabsToRight(
  state: BrowserTabsState,
  tabId: string,
): { state: BrowserTabsState; closedIds: string[] } {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0 || idx >= state.tabs.length - 1) return { state, closedIds: [] };
  const closedIds: string[] = [];
  const nextTabs: BrowserTabRecord[] = [];
  const newlyClosed: ClosedBrowserTabEntry[] = [];
  const now = Date.now();
  for (let i = 0; i < state.tabs.length; i += 1) {
    const tab = state.tabs[i];
    if (i > idx && !tab.pinned) {
      closedIds.push(tab.id);
      if (!tab.incognito && !isNewTabUrl(tab.url)) {
        newlyClosed.push({ url: tab.url, title: tab.title, closedAt: now });
      }
    } else {
      nextTabs.push(tab);
    }
  }
  if (closedIds.length === 0) return { state, closedIds: [] };
  const nextIds = new Set(nextTabs.map((t) => t.id));
  const prunedHistory = pruneTabSelectionHistory(state.selectionHistory, nextIds);
  const nextActiveId = nextIds.has(state.activeTabId)
    ? state.activeTabId
    : prunedHistory[0] || tabId;
  return {
    state: {
      ...state,
      tabs: nextTabs,
      activeTabId: nextActiveId,
      recentlyClosed: [...newlyClosed.reverse(), ...state.recentlyClosed].slice(
        0,
        MAX_RECENTLY_CLOSED_TABS,
      ),
      selectionHistory: recordTabSelectionHistory(prunedHistory, nextActiveId, nextIds),
    },
    closedIds,
  };
}

export function toggleMuteBrowserTab(
  state: BrowserTabsState,
  tabId: string,
): BrowserTabsState {
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, muted: !t.muted } : t)),
  };
}

const TRACKING_PARAM_EXACT = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "twclid",
  "yclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "si",
  "spm",
  "ref_src",
  "ref_url",
  "mkt_tok",
  "_hsenc",
  "_hsmi",
]);

/** Remove common marketing/tracking query parameters for clean link sharing. */
export function stripTrackingParams(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const toDelete: string[] = [];
    for (const key of u.searchParams.keys()) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAM_EXACT.has(lower)) {
        toDelete.push(key);
      }
    }
    if (toDelete.length === 0) return trimmed;
    for (const key of toDelete) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return trimmed;
  }
}

export const BROWSER_DOMAIN_ZOOM_STORAGE_KEY = "tedcub.builtinBrowser.domainZoom.v1";

export function loadDomainZoomMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BROWSER_DOMAIN_ZOOM_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function getDomainZoom(domain: string | null | undefined, fallback: number): number {
  if (!domain) return fallback;
  const map = loadDomainZoomMap();
  const val = map[domain.toLowerCase()];
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.max(0.5, Math.min(2.0, Math.round(val * 100) / 100));
  }
  return fallback;
}

export function setDomainZoom(domain: string | null | undefined, zoom: number): void {
  if (!domain || typeof window === "undefined") return;
  try {
    const map = loadDomainZoomMap();
    const key = domain.toLowerCase();
    const clamped = Math.max(0.5, Math.min(2.0, Math.round(zoom * 100) / 100));
    map[key] = clamped;
    window.localStorage.setItem(BROWSER_DOMAIN_ZOOM_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function clearDomainZoom(domain: string | null | undefined): void {
  if (!domain || typeof window === "undefined") return;
  try {
    const map = loadDomainZoomMap();
    delete map[domain.toLowerCase()];
    window.localStorage.setItem(BROWSER_DOMAIN_ZOOM_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function reorderBrowserTab(
  state: BrowserTabsState,
  fromTabId: string,
  toIndex: number,
): BrowserTabsState {
  const fromIdx = state.tabs.findIndex((t) => t.id === fromTabId);
  if (fromIdx < 0) return state;
  const clamped = Math.max(0, Math.min(state.tabs.length - 1, Math.round(toIndex)));
  if (fromIdx === clamped) return state;
  const copy = state.tabs.slice();
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(clamped, 0, moved);
  return {
    ...state,
    tabs: sortTabsPinnedFirst(copy),
  };
}

export function extractFaviconUrl(url?: string | null): string | null {
  if (!url || isNewTabUrl(url)) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (isLocalOriginUrl(url)) return null;
    return `${u.origin}/favicon.ico`;
  } catch {
    return null;
  }
}

export function setBrowserTabProfile(
  state: BrowserTabsState,
  tabId: string,
  profile: "default" | "work" | "personal" | "test",
): BrowserTabsState {
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, profile } : t)),
  };
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.max(0.25, Math.min(0.75, Math.round(ratio * 1000) / 1000));
}

export function resolveSplitSecondaryTabId(
  tabs: BrowserTabRecord[],
  primaryTabId: string,
  candidateSecondaryId?: string | null,
): string | null {
  if (
    candidateSecondaryId &&
    candidateSecondaryId !== primaryTabId &&
    tabs.some((t) => t.id === candidateSecondaryId)
  ) {
    return candidateSecondaryId;
  }
  const other = tabs.find((t) => t.id !== primaryTabId);
  return other ? other.id : null;
}

export function enterSplitView(
  state: BrowserTabsState,
  prevSplit: BrowserSplitViewState,
  layout: Exclude<BrowserSplitLayout, "none">,
  targetSecondaryTabId?: string | null,
  isEn = false,
): { state: BrowserTabsState; split: BrowserSplitViewState; createdTabId: string | null } {
  let nextState = state;
  let createdTabId: string | null = null;
  const primaryId = state.tabs.some((t) => t.id === prevSplit.primaryTabId)
    ? prevSplit.primaryTabId
    : state.activeTabId;

  let secondaryId = resolveSplitSecondaryTabId(
    nextState.tabs,
    primaryId,
    targetSecondaryTabId ?? prevSplit.secondaryTabId,
  );

  if (!secondaryId) {
    const opened = openOrFocusBrowserTab(
      nextState,
      BROWSER_NEW_TAB_URL,
      { forceNew: true, afterTabId: primaryId, background: true },
      isEn,
    );
    nextState = opened.state;
    secondaryId = opened.tabId;
    createdTabId = opened.tabId;
  }

  const focusedPane: BrowserFocusedPane = targetSecondaryTabId ? "secondary" : prevSplit.focusedPane;
  const nextActiveId = focusedPane === "secondary" ? secondaryId : primaryId;
  nextState = selectBrowserTab(nextState, nextActiveId);

  return {
    state: nextState,
    split: {
      layout,
      ratio: clampSplitRatio(prevSplit.ratio),
      primaryTabId: primaryId,
      secondaryTabId: secondaryId,
      focusedPane,
    },
    createdTabId,
  };
}

export function reconcileSplitAfterTabChange(
  tabs: BrowserTabRecord[],
  prevSplit: BrowserSplitViewState,
  activeTabId: string,
): BrowserSplitViewState {
  if (prevSplit.layout === "none" || tabs.length < 2) {
    return {
      layout: "none",
      ratio: clampSplitRatio(prevSplit.ratio),
      primaryTabId: activeTabId,
      secondaryTabId: null,
      focusedPane: "primary",
    };
  }

  const hasPrimary = tabs.some((t) => t.id === prevSplit.primaryTabId);
  const hasSecondary = Boolean(
    prevSplit.secondaryTabId && tabs.some((t) => t.id === prevSplit.secondaryTabId),
  );

  let nextPrimary = hasPrimary
    ? prevSplit.primaryTabId
    : tabs.find((t) => t.id !== prevSplit.secondaryTabId)?.id || activeTabId;
  let nextSecondary = hasSecondary
    ? prevSplit.secondaryTabId!
    : resolveSplitSecondaryTabId(tabs, nextPrimary, null);

  if (!nextSecondary || nextSecondary === nextPrimary) {
    return {
      layout: "none",
      ratio: clampSplitRatio(prevSplit.ratio),
      primaryTabId: activeTabId,
      secondaryTabId: null,
      focusedPane: "primary",
    };
  }

  if (prevSplit.focusedPane === "secondary" && activeTabId !== nextSecondary) {
    // Active tab switched externally (e.g. selecting a tab in the tab bar)
    if (activeTabId === nextPrimary) {
      return {
        layout: prevSplit.layout,
        ratio: clampSplitRatio(prevSplit.ratio),
        primaryTabId: nextPrimary,
        secondaryTabId: nextSecondary,
        focusedPane: "primary",
      };
    }
    nextSecondary = activeTabId;
  } else if (prevSplit.focusedPane === "primary" && activeTabId !== nextPrimary) {
    if (activeTabId === nextSecondary) {
      return {
        layout: prevSplit.layout,
        ratio: clampSplitRatio(prevSplit.ratio),
        primaryTabId: nextPrimary,
        secondaryTabId: nextSecondary,
        focusedPane: "secondary",
      };
    }
    nextPrimary = activeTabId;
  }

  return {
    layout: prevSplit.layout,
    ratio: clampSplitRatio(prevSplit.ratio),
    primaryTabId: nextPrimary,
    secondaryTabId: nextSecondary,
    focusedPane: prevSplit.focusedPane,
  };
}

export function setTabAudioPlaying(
  state: BrowserTabsState,
  tabId: string,
  playing: boolean,
): BrowserTabsState {
  const target = state.tabs.find((t) => t.id === tabId);
  if (!target || Boolean(target.isPlayingAudio) === playing) return state;
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, isPlayingAudio: playing } : t)),
  };
}

export function createBrowserTabGroup(
  state: BrowserTabsState,
  tabIds: string[],
  title: string,
  color: BrowserTabGroupColor = "blue",
): { state: BrowserTabsState; groupId: string } {
  const groupId = `tgrp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const cleanTitle = (title || "").trim() || "Group";
  const group: BrowserTabGroupRecord = {
    id: groupId,
    title: cleanTitle,
    color,
    collapsed: false,
    createdAt: Date.now(),
  };
  const idSet = new Set(tabIds);
  return {
    groupId,
    state: {
      ...state,
      groups: [...(state.groups ?? []), group],
      tabs: state.tabs.map((t) => (idSet.has(t.id) ? { ...t, groupId } : t)),
    },
  };
}

export function updateBrowserTabGroup(
  state: BrowserTabsState,
  groupId: string,
  patch: Partial<Pick<BrowserTabGroupRecord, "title" | "color" | "collapsed">>,
): BrowserTabsState {
  const groups = state.groups ?? [];
  if (!groups.some((g) => g.id === groupId)) return state;
  return {
    ...state,
    groups: groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
  };
}

export function ungroupBrowserTabGroup(
  state: BrowserTabsState,
  groupId: string,
): BrowserTabsState {
  return {
    ...state,
    groups: (state.groups ?? []).filter((g) => g.id !== groupId),
    tabs: state.tabs.map((t) => (t.groupId === groupId ? { ...t, groupId: null } : t)),
  };
}

export function pruneEmptyBrowserTabGroups(state: BrowserTabsState): BrowserTabsState {
  const groups = state.groups ?? [];
  if (groups.length === 0) return state;
  const usedIds = new Set(state.tabs.map((t) => t.groupId).filter(Boolean));
  const nextGroups = groups.filter((g) => usedIds.has(g.id));
  if (nextGroups.length === groups.length) return state;
  return { ...state, groups: nextGroups };
}

export function toggleBrowserTabGroupCollapsed(
  state: BrowserTabsState,
  groupId: string,
): BrowserTabsState {
  const groups = state.groups ?? [];
  const target = groups.find((g) => g.id === groupId);
  if (!target) return state;
  return updateBrowserTabGroup(state, groupId, { collapsed: !target.collapsed });
}

export function assignTabsToGroup(
  state: BrowserTabsState,
  tabIds: string[],
  groupId: string | null,
): BrowserTabsState {
  const idSet = new Set(tabIds);
  const next: BrowserTabsState = {
    ...state,
    tabs: state.tabs.map((t) =>
      idSet.has(t.id) ? { ...t, groupId: t.pinned ? null : groupId } : t,
    ),
  };
  return pruneEmptyBrowserTabGroups(next);
}

export function closeBrowserTabGroup(
  state: BrowserTabsState,
  groupId: string,
  isEn = false,
): { state: BrowserTabsState; closedCount: number } {
  const memberIds = state.tabs
    .filter((t) => t.groupId === groupId && !t.pinned)
    .map((t) => t.id);
  const res = batchCloseBrowserTabs(state, memberIds, isEn);
  const cleaned = ungroupBrowserTabGroup(res.state, groupId);
  return { state: pruneEmptyBrowserTabGroups(cleaned), closedCount: res.closedCount };
}

export function batchCloseBrowserTabs(
  state: BrowserTabsState,
  tabIds: string[],
  isEn = false,
): { state: BrowserTabsState; closedCount: number } {
  const idSet = new Set(tabIds);
  let next = state;
  let closedCount = 0;
  for (const tab of state.tabs) {
    if (!idSet.has(tab.id)) continue;
    const res = closeBrowserTab(next, tab.id, isEn);
    if (res.closedTab) closedCount += 1;
    next = res.state;
  }
  return { state: next, closedCount };
}

export function batchSleepBrowserTabs(
  state: BrowserTabsState,
  tabIds: string[],
  now = Date.now(),
): BrowserTabsState {
  const idSet = new Set(tabIds);
  return {
    ...state,
    tabs: state.tabs.map((t) =>
      idSet.has(t.id) && t.id !== state.activeTabId && !isNewTabUrl(t.url)
        ? { ...t, sleepLevel: "light", sleptAt: now }
        : t,
    ),
  };
}

export function loadBrowserSpaces(): BrowserSpaceRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(BROWSER_SPACES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BrowserSpaceRecord[]).slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function saveBrowserSpaces(spaces: BrowserSpaceRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BROWSER_SPACES_STORAGE_KEY, JSON.stringify(spaces.slice(0, 24)));
  } catch {
    // ignore storage errors
  }
}

export function createBrowserSpaceSnapshot(
  name: string,
  state: BrowserTabsState,
  icon = "🗂️",
): BrowserSpaceRecord {
  return {
    id: `space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: (name || "").trim() || "Workspace",
    icon,
    tabs: state.tabs
      .filter((t) => !t.incognito && !isNewTabUrl(t.url))
      .map((t) => ({ url: t.url, title: t.title, pinned: t.pinned, groupId: t.groupId ?? null })),
    groups: (state.groups ?? []).map((g) => ({ ...g })),
    updatedAt: Date.now(),
  };
}

export function restoreBrowserSpaceToState(
  space: BrowserSpaceRecord,
  isEn = false,
): BrowserTabsState {
  if (!space.tabs.length) {
    return createInitialBrowserTabsState(undefined, isEn);
  }
  const tabs: BrowserTabRecord[] = space.tabs.map((item) => ({
    ...createBrowserTabRecord(item.url, { pinned: item.pinned, title: item.title }, isEn),
    groupId: item.groupId ?? null,
  }));
  return {
    tabs: sortTabsPinnedFirst(tabs),
    activeTabId: tabs[0].id,
    recentlyClosed: [],
    groups: space.groups.map((g) => ({ ...g })),
  };
}

/** SE-3: Dedicated amber "Agent Workspace" tab group isolating AI-driven tabs from user tabs. */
export const AGENT_WORKSPACE_GROUP_ID = "__tedcub_agent_workspace__";

export function isAgentWorkspaceGroup(groupId: string | null | undefined): boolean {
  return groupId === AGENT_WORKSPACE_GROUP_ID;
}

export function ensureAgentWorkspaceTab(
  state: BrowserTabsState,
  tabId: string,
  isEn = false,
): BrowserTabsState {
  if (!state.tabs.some((t) => t.id === tabId)) return state;
  const groups = [...(state.groups ?? [])];
  if (!groups.some((g) => g.id === AGENT_WORKSPACE_GROUP_ID)) {
    groups.push({
      id: AGENT_WORKSPACE_GROUP_ID,
      title: isEn ? "Agent Workspace" : "AI 工作区",
      color: "amber",
      collapsed: false,
      createdAt: Date.now(),
    });
  }
  return {
    ...state,
    groups,
    tabs: state.tabs.map((t) =>
      t.id === tabId ? { ...t, groupId: AGENT_WORKSPACE_GROUP_ID } : t,
    ),
  };
}

export function countAgentWorkspaceTabs(state: BrowserTabsState): number {
  return state.tabs.filter((t) => t.groupId === AGENT_WORKSPACE_GROUP_ID).length;
}

export function closeAgentWorkspaceTabs(
  state: BrowserTabsState,
  isEn = false,
): { state: BrowserTabsState; closedTabIds: string[] } {
  const closedTabIds = state.tabs
    .filter((t) => t.groupId === AGENT_WORKSPACE_GROUP_ID && !t.pinned)
    .map((t) => t.id);
  const res = closeBrowserTabGroup(state, AGENT_WORKSPACE_GROUP_ID, isEn);
  return { state: res.state, closedTabIds };
}

/** SE-5: Automatic crash/restart-resilient session recovery snapshot. */
export const BROWSER_AUTO_SESSION_STORAGE_KEY = "tedcub.builtinBrowser.autoSession.v1";

export interface BrowserAutoSessionSnapshot {
  savedAt: number;
  serializedState: string;
  splitLayout?: BrowserSplitLayout;
  splitSecondaryTabId?: string | null;
}

export function saveBrowserAutoSession(
  state: BrowserTabsState,
  split?: { layout?: BrowserSplitLayout; secondaryTabId?: string | null },
): void {
  if (typeof window === "undefined") return;
  const nonIncogCount = state.tabs.filter((t) => !t.incognito && !isNewTabUrl(t.url)).length;
  if (nonIncogCount === 0) return;
  try {
    const snap: BrowserAutoSessionSnapshot = {
      savedAt: Date.now(),
      serializedState: serializeBrowserTabsState(state),
      splitLayout: split?.layout,
      splitSecondaryTabId: split?.secondaryTabId ?? null,
    };
    window.localStorage.setItem(BROWSER_AUTO_SESSION_STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // ignore storage quota errors
  }
}

export function loadBrowserAutoSession(): BrowserAutoSessionSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(BROWSER_AUTO_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BrowserAutoSessionSnapshot;
    if (!parsed || typeof parsed.serializedState !== "string" || typeof parsed.savedAt !== "number") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
