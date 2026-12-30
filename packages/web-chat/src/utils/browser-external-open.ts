import { isNewTabUrl } from "./browser-tabs";

export const MAX_EXTERNAL_OPEN_BATCH = 30;

export interface PreparedExternalUrls {
  urls: string[];
  skippedCount: number;
  truncatedCount: number;
}

/**
 * Filter, trim, validate (http/https only), deduplicate (preserving order),
 * and cap URLs for batch opening in the system external browser.
 */
export function prepareExternalBrowserUrls(
  rawUrls: Iterable<string | null | undefined>,
  maxBatch = MAX_EXTERNAL_OPEN_BATCH,
): PreparedExternalUrls {
  const limit = Math.max(1, Math.floor(maxBatch));
  const seen = new Set<string>();
  const validUnique: string[] = [];
  let skippedCount = 0;

  for (const raw of rawUrls) {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || isNewTabUrl(trimmed)) {
      skippedCount += 1;
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      skippedCount += 1;
      continue;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      skippedCount += 1;
      continue;
    }
    const normalized = parsed.toString();
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    validUnique.push(normalized);
  }

  if (validUnique.length > limit) {
    return {
      urls: validUnique.slice(0, limit),
      skippedCount,
      truncatedCount: validUnique.length - limit,
    };
  }

  return {
    urls: validUnique,
    skippedCount,
    truncatedCount: 0,
  };
}

/**
 * Pure scroll offset calculator for horizontal or vertical tab bars.
 * Returns the target scroll position (scrollLeft / scrollTop) or null if
 * no scroll adjustment is needed.
 *
 * - "center": centers the active tab inside the tab bar viewport (used on open/mount/layout change).
 * - "nearest": only scrolls when the active tab is partially or fully outside the viewport.
 */
export function computeTabBarScrollOffset(params: {
  containerSize: number;
  containerScroll: number;
  containerScrollSize: number;
  itemStartRelative: number;
  itemSize: number;
  mode: "center" | "nearest";
  edgePadding?: number;
}): number | null {
  const {
    containerSize,
    containerScroll,
    containerScrollSize,
    itemStartRelative,
    itemSize,
    mode,
    edgePadding = 8,
  } = params;

  if (containerSize <= 0 || itemSize <= 0) return null;
  const maxScroll = Math.max(0, containerScrollSize - containerSize);
  if (maxScroll <= 0) return null;

  const clamp = (v: number) => Math.max(0, Math.min(maxScroll, Math.round(v)));

  if (mode === "center") {
    const target = containerScroll + itemStartRelative - (containerSize - itemSize) / 2;
    return clamp(target);
  }

  // "nearest" mode
  const itemEndRelative = itemStartRelative + itemSize;
  if (itemStartRelative >= edgePadding && itemEndRelative <= containerSize - edgePadding) {
    return null;
  }
  if (itemStartRelative < edgePadding) {
    return clamp(containerScroll + itemStartRelative - edgePadding);
  }
  return clamp(containerScroll + itemEndRelative - containerSize + edgePadding);
}

/**
 * Compute updated multi-selected tab IDs for Ctrl/Cmd+Click or Shift+Click.
 */
export function computeNextTabSelection(params: {
  orderedTabIds: string[];
  currentSelection: string[];
  activeTabId: string;
  clickedTabId: string;
  shiftKey: boolean;
  toggleKey: boolean;
}): string[] {
  const { orderedTabIds, currentSelection, activeTabId, clickedTabId, shiftKey, toggleKey } =
    params;

  if (!orderedTabIds.includes(clickedTabId)) return currentSelection;

  if (shiftKey) {
    const anchorId =
      currentSelection.length > 0 && orderedTabIds.includes(currentSelection[0])
        ? currentSelection[0]
        : orderedTabIds.includes(activeTabId)
          ? activeTabId
          : clickedTabId;
    const startIdx = orderedTabIds.indexOf(anchorId);
    const endIdx = orderedTabIds.indexOf(clickedTabId);
    if (startIdx < 0 || endIdx < 0) return [clickedTabId];
    const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    return orderedTabIds.slice(lo, hi + 1);
  }

  if (toggleKey) {
    const set = new Set(currentSelection);
    if (set.size === 0 && activeTabId && activeTabId !== clickedTabId && orderedTabIds.includes(activeTabId)) {
      set.add(activeTabId);
      set.add(clickedTabId);
    } else if (set.has(clickedTabId)) {
      set.delete(clickedTabId);
    } else {
      set.add(clickedTabId);
    }
    // Preserve tab bar order
    return orderedTabIds.filter((id) => set.has(id));
  }

  return [];
}
