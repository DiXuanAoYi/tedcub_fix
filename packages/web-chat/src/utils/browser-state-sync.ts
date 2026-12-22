import type { BrowserBookmarkRecord } from "./browser-bookmarks";
import type { BrowserHistoryEntry } from "./browser-history";
import type { BrowserTabStashState } from "./browser-tab-stash";

export interface SyncedBrowserState {
  bookmarks: BrowserBookmarkRecord[];
  history: BrowserHistoryEntry[];
  tabStash: BrowserTabStashState;
  domainZoom: Record<string, number>;
  updatedAt?: number;
}

export async function fetchServerBrowserState(): Promise<SyncedBrowserState | null> {
  try {
    const res = await fetch("/api/browser/state", { credentials: "same-origin" });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; state?: SyncedBrowserState | null };
    return data?.ok && data.state ? data.state : null;
  } catch {
    return null;
  }
}

export async function pushServerBrowserState(payload: SyncedBrowserState): Promise<boolean> {
  try {
    const res = await fetch("/api/browser/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}
