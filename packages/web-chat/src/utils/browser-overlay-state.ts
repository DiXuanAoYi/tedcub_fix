/**
 * Single Source of Truth (SSOT) for built-in browser overlays and native WebView visibility.
 *
 * Eliminates scattered `!popoverA && !popoverB && ...` boolean chains across the browser pane:
 * adding a new overlay only requires registering its key in `BrowserOverlayFlags`, and
 * `computeNativeViewportVisibility` guarantees deterministic WebView2 occlusion invariants.
 */

export type BrowserOverlayId =
  | "sitePopover"
  | "history"
  | "bookmarks"
  | "tabManager"
  | "tabSearch"
  | "reader"
  | "omnibox"
  | "downloads"
  | "zoomPopover"
  | "editBookmark"
  | "moreMenu"
  | "extensions"
  | "aiReadyInfo"
  | "bookmarksOverflow"
  | "annotate"
  | "elementPickerModal"
  | "contextMenu"
  | "commandPalette"
  | "powerStudio";

export type BrowserOverlayFlags = Record<BrowserOverlayId, boolean>;

export interface NativeViewportVisibilityInput {
  isNativeEngine: boolean;
  occluded: boolean;
  paneAnimating: boolean;
  modalOpen: boolean;
  docHidden: boolean;
  anyVisibleTabNonBlank: boolean;
  overlays: BrowserOverlayFlags;
}

export interface NativeViewportVisibilityResult {
  shouldShow: boolean;
  activeOverlays: BrowserOverlayId[];
  blockingReason:
    | null
    | "not_native"
    | "occluded"
    | "animating"
    | "modal"
    | "doc_hidden"
    | "blank_tab"
    | "overlay";
}

export const ALL_BROWSER_OVERLAY_IDS: readonly BrowserOverlayId[] = [
  "sitePopover",
  "history",
  "bookmarks",
  "tabManager",
  "tabSearch",
  "reader",
  "omnibox",
  "downloads",
  "zoomPopover",
  "editBookmark",
  "moreMenu",
  "extensions",
  "aiReadyInfo",
  "bookmarksOverflow",
  "annotate",
  "elementPickerModal",
  "contextMenu",
  "commandPalette",
  "powerStudio",
] as const;

/**
 * Deterministically compute whether the native WebView2 / WKWebView child surface should be visible.
 * Invariant: `shouldShow === true` iff native engine is active, no host occlusion/animation/modal/blank-tab
 * condition holds, AND zero overlays are open.
 */
export function computeNativeViewportVisibility(
  input: NativeViewportVisibilityInput,
): NativeViewportVisibilityResult {
  const activeOverlays = ALL_BROWSER_OVERLAY_IDS.filter((id) => Boolean(input.overlays[id]));
  if (!input.isNativeEngine) {
    return { shouldShow: false, activeOverlays, blockingReason: "not_native" };
  }
  if (input.occluded) {
    return { shouldShow: false, activeOverlays, blockingReason: "occluded" };
  }
  if (input.paneAnimating) {
    return { shouldShow: false, activeOverlays, blockingReason: "animating" };
  }
  if (input.modalOpen) {
    return { shouldShow: false, activeOverlays, blockingReason: "modal" };
  }
  if (input.docHidden) {
    return { shouldShow: false, activeOverlays, blockingReason: "doc_hidden" };
  }
  if (!input.anyVisibleTabNonBlank) {
    return { shouldShow: false, activeOverlays, blockingReason: "blank_tab" };
  }
  if (activeOverlays.length > 0) {
    return { shouldShow: false, activeOverlays, blockingReason: "overlay" };
  }
  return { shouldShow: true, activeOverlays: [], blockingReason: null };
}
