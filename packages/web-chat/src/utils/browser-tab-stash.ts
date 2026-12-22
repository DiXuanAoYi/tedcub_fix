import { isNewTabUrl, stripTrackingParams } from "./browser-tabs";

export const BROWSER_TAB_STASH_STORAGE_KEY = "tedcub.builtinBrowser.tabStash.v1";
export const MAX_STASHED_TABS = 500;
export const MAX_TAB_SNAPSHOTS = 30;
export const DEFAULT_STASH_CATEGORY = "收件箱";

export interface StashedTabItem {
  id: string;
  url: string;
  title: string;
  category: string;
  stashedAt: number;
}

export interface TabSnapshotEntry {
  url: string;
  title: string;
  pinned?: boolean;
}

export interface TabSnapshotRecord {
  id: string;
  label: string;
  createdAt: number;
  tabs: TabSnapshotEntry[];
}

export interface BrowserTabStashState {
  items: StashedTabItem[];
  snapshots: TabSnapshotRecord[];
}

let stashCounter = 0;

function nextStashId(prefix: string): string {
  stashCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${stashCounter.toString(36)}`;
}

export function createEmptyTabStashState(): BrowserTabStashState {
  return { items: [], snapshots: [] };
}

export function loadTabStashState(): BrowserTabStashState {
  if (typeof window === "undefined") return createEmptyTabStashState();
  try {
    const raw = window.localStorage.getItem(BROWSER_TAB_STASH_STORAGE_KEY);
    if (!raw) return createEmptyTabStashState();
    const parsed = JSON.parse(raw) as Partial<BrowserTabStashState>;
    const items = Array.isArray(parsed.items)
      ? parsed.items.filter((x) => x && typeof x.url === "string" && x.url.trim()).slice(0, MAX_STASHED_TABS)
      : [];
    const snapshots = Array.isArray(parsed.snapshots)
      ? parsed.snapshots.filter((s) => s && Array.isArray(s.tabs)).slice(0, MAX_TAB_SNAPSHOTS)
      : [];
    return { items, snapshots };
  } catch {
    return createEmptyTabStashState();
  }
}

export function saveTabStashState(state: BrowserTabStashState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BROWSER_TAB_STASH_STORAGE_KEY,
      JSON.stringify({
        items: state.items.slice(0, MAX_STASHED_TABS),
        snapshots: state.snapshots.slice(0, MAX_TAB_SNAPSHOTS),
      }),
    );
  } catch {
    // ignore storage quota errors
  }
}

/** Rough RAM saved estimate matching ClearClip Tab Stash (~115MB per tab). */
export function estimateSavedMemoryLabel(tabCount: number): string {
  const mb = Math.max(0, tabCount) * 115;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb} MB`;
}

function canonicalStashUrl(rawUrl: string): string {
  const clean = stripTrackingParams(rawUrl);
  try {
    return new URL(clean).toString();
  } catch {
    return clean;
  }
}

export function stashTabsIntoCategory(
  state: BrowserTabStashState,
  tabs: Array<{ url: string; title?: string }>,
  category = DEFAULT_STASH_CATEGORY,
  now = Date.now(),
): { state: BrowserTabStashState; added: number; skippedDuplicates: number } {
  const cat = (category || "").trim() || DEFAULT_STASH_CATEGORY;
  const seen = new Set(state.items.map((it) => canonicalStashUrl(it.url)));
  const newlyAdded: StashedTabItem[] = [];
  let skippedDuplicates = 0;

  for (const t of tabs) {
    if (!t.url || isNewTabUrl(t.url) || !/^https?:\/\//i.test(t.url)) continue;
    const clean = canonicalStashUrl(t.url);
    if (seen.has(clean)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(clean);
    newlyAdded.push({
      id: nextStashId("st"),
      url: clean,
      title: (t.title || "").trim() || clean,
      category: cat,
      stashedAt: now,
    });
  }

  return {
    state: {
      ...state,
      items: [...newlyAdded, ...state.items].slice(0, MAX_STASHED_TABS),
    },
    added: newlyAdded.length,
    skippedDuplicates,
  };
}

export function removeStashedTab(
  state: BrowserTabStashState,
  id: string,
): BrowserTabStashState {
  return {
    ...state,
    items: state.items.filter((it) => it.id !== id),
  };
}

export function clearStashedCategory(
  state: BrowserTabStashState,
  category?: string,
): BrowserTabStashState {
  if (!category) return { ...state, items: [] };
  return {
    ...state,
    items: state.items.filter((it) => (it.category || DEFAULT_STASH_CATEGORY) !== category),
  };
}

export function listStashCategories(state: BrowserTabStashState): string[] {
  const set = new Set<string>();
  for (const it of state.items) {
    set.add((it.category || "").trim() || DEFAULT_STASH_CATEGORY);
  }
  return Array.from(set);
}

export function filterStashedTabs(
  items: StashedTabItem[],
  query: string,
  category?: string,
): StashedTabItem[] {
  const q = (query || "").trim().toLowerCase();
  const cat = (category || "").trim();
  return items.filter((it) => {
    if (cat && (it.category || DEFAULT_STASH_CATEGORY) !== cat) return false;
    if (!q) return true;
    return it.url.toLowerCase().includes(q) || (it.title || "").toLowerCase().includes(q);
  });
}

export function takeTabSnapshot(
  state: BrowserTabStashState,
  tabs: Array<{ url: string; title?: string; pinned?: boolean }>,
  label?: string,
  now = Date.now(),
): { state: BrowserTabStashState; snapshot: TabSnapshotRecord | null } {
  const cleanTabs: TabSnapshotEntry[] = tabs
    .filter((t) => t.url && !isNewTabUrl(t.url) && /^https?:\/\//i.test(t.url))
    .map((t) => ({
      url: stripTrackingParams(t.url),
      title: (t.title || "").trim() || t.url,
      pinned: Boolean(t.pinned),
    }));
  if (cleanTabs.length === 0) return { state, snapshot: null };
  const snapshot: TabSnapshotRecord = {
    id: nextStashId("snap"),
    label: (label || "").trim() || `会话快照 (${cleanTabs.length} 页)`,
    createdAt: now,
    tabs: cleanTabs,
  };
  return {
    state: {
      ...state,
      snapshots: [snapshot, ...state.snapshots].slice(0, MAX_TAB_SNAPSHOTS),
    },
    snapshot,
  };
}

export function removeTabSnapshot(
  state: BrowserTabStashState,
  id: string,
): BrowserTabStashState {
  return {
    ...state,
    snapshots: state.snapshots.filter((s) => s.id !== id),
  };
}

export function tabStashToMarkdown(items: StashedTabItem[]): string {
  const byCat = new Map<string, StashedTabItem[]>();
  for (const it of items) {
    const cat = it.category || DEFAULT_STASH_CATEGORY;
    const arr = byCat.get(cat) ?? [];
    arr.push(it);
    byCat.set(cat, arr);
  }
  const lines: string[] = ["# 内置浏览器标签收纳", ""];
  for (const [cat, list] of byCat.entries()) {
    lines.push(`## ${cat} (${list.length})`);
    for (const it of list) {
      lines.push(`- [${it.title || it.url}](${it.url})`);
    }
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}
