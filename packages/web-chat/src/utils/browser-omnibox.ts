import { extractDomainFromUrl, isNewTabUrl, type BrowserTabRecord } from "./browser-tabs";
import type { BrowserBookmarkRecord } from "./browser-bookmarks";
import type { BrowserHistoryEntry } from "./browser-history";

export type OmniboxSuggestionKind = "tab" | "bookmark" | "history" | "navigate" | "search";

export interface OmniboxSuggestion {
  id: string;
  kind: OmniboxSuggestionKind;
  title: string;
  url: string;
  /** Present when kind === "tab" so selecting focuses the existing tab instead of opening a new one. */
  tabId?: string;
  subtitle?: string;
}

/** Rank and deduplicate Omnibox suggestions across open tabs, bookmarks, and history. */
export function buildOmniboxSuggestions(params: {
  query: string;
  tabs: BrowserTabRecord[];
  bookmarks: BrowserBookmarkRecord[];
  history: BrowserHistoryEntry[];
  limit?: number;
}): OmniboxSuggestion[] {
  const { query, tabs, bookmarks, history, limit = 8 } = params;
  const q = (query || "").trim().toLowerCase();
  const results: OmniboxSuggestion[] = [];
  const seenUrls = new Set<string>();

  const matches = (title: string, url: string): boolean => {
    if (!q) return true;
    return title.toLowerCase().includes(q) || url.toLowerCase().includes(q);
  };

  // 1. Open tabs (highest priority — prevents duplicate tabs)
  for (const t of tabs) {
    if (isNewTabUrl(t.url)) continue;
    const title = t.title || extractDomainFromUrl(t.url) || t.url;
    if (!matches(title, t.url)) continue;
    seenUrls.add(t.url);
    results.push({
      id: `tab:${t.id}`,
      kind: "tab",
      title,
      url: t.url,
      tabId: t.id,
      subtitle: extractDomainFromUrl(t.url) || undefined,
    });
    if (results.length >= limit) return results;
  }

  // 2. Bookmarks
  for (const b of bookmarks) {
    if (!b.url || seenUrls.has(b.url)) continue;
    const title = b.title || b.url;
    if (!matches(title, b.url)) continue;
    seenUrls.add(b.url);
    results.push({
      id: `bm:${b.id}`,
      kind: "bookmark",
      title,
      url: b.url,
      subtitle: b.folder || extractDomainFromUrl(b.url) || undefined,
    });
    if (results.length >= limit) return results;
  }

  // 3. History (sorted by recency/frequency as stored)
  for (const h of history) {
    if (!h.url || seenUrls.has(h.url)) continue;
    const title = h.title || h.url;
    if (!matches(title, h.url)) continue;
    seenUrls.add(h.url);
    results.push({
      id: `hist:${h.url}`,
      kind: "history",
      title,
      url: h.url,
      subtitle: extractDomainFromUrl(h.url) || undefined,
    });
    if (results.length >= limit) return results;
  }

  return results;
}
