export const BROWSER_HISTORY_STORAGE_KEY = "tedcub.builtinBrowser.history.v1";
export const MAX_BROWSER_HISTORY_ENTRIES = 500;

export interface BrowserHistoryEntry {
  url: string;
  title: string;
  visitedAt: number;
  visitCount: number;
}

export function loadBrowserHistory(): BrowserHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(BROWSER_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is BrowserHistoryEntry =>
          Boolean(item) &&
          typeof item.url === "string" &&
          item.url.trim().length > 0 &&
          typeof item.visitedAt === "number",
      )
      .slice(0, MAX_BROWSER_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

export function saveBrowserHistory(entries: BrowserHistoryEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BROWSER_HISTORY_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_BROWSER_HISTORY_ENTRIES)),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function recordBrowserHistoryVisit(
  entries: BrowserHistoryEntry[],
  url: string,
  title?: string,
  now = Date.now(),
): BrowserHistoryEntry[] {
  const cleanUrl = (url || "").trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return entries;
  const cleanTitle = (title || "").trim() || cleanUrl;
  const existingIdx = entries.findIndex((e) => e.url === cleanUrl);
  if (existingIdx >= 0) {
    const prev = entries[existingIdx];
    const updated: BrowserHistoryEntry = {
      url: cleanUrl,
      title: cleanTitle && cleanTitle !== cleanUrl ? cleanTitle : prev.title || cleanUrl,
      visitedAt: now,
      visitCount: (prev.visitCount || 1) + 1,
    };
    const next = [updated, ...entries.slice(0, existingIdx), ...entries.slice(existingIdx + 1)];
    return next.slice(0, MAX_BROWSER_HISTORY_ENTRIES);
  }
  return [{ url: cleanUrl, title: cleanTitle, visitedAt: now, visitCount: 1 }, ...entries].slice(
    0,
    MAX_BROWSER_HISTORY_ENTRIES,
  );
}

export function removeBrowserHistoryEntry(
  entries: BrowserHistoryEntry[],
  url: string,
): BrowserHistoryEntry[] {
  return entries.filter((e) => e.url !== url);
}

export function filterBrowserHistory(
  entries: BrowserHistoryEntry[],
  query: string,
): BrowserHistoryEntry[] {
  const q = (query || "").trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(
    (e) => e.url.toLowerCase().includes(q) || (e.title || "").toLowerCase().includes(q),
  );
}
