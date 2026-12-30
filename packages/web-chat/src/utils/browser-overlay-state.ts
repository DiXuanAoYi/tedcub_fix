/**
 * Single Source of Truth (SSOT) for built-in browser overlays, zero-blocking SetWindowRgn cutouts,
 * and native WebView visibility.
 *
 * Architecture (Option B — Floating Cutout Engine):
 * - All floating popovers/menus/panels render in-place and punch pixel-exact Win32 `SetWindowRgn`
 *   cutout holes in the native WebView2 host HWND (`controller.IsVisible` stays `true`), so
 *   underlying video/audio playback NEVER pauses or blacks out.
 * - Only true fullscreen-freeze workflows (`annotate`, app-level modals, host occlusion) hide the
 *   native WebView2 HWND.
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
  | "powerStudio"
  | "videoSubtitles";

export type BrowserOverlayMode = "floating-cutout" | "fullscreen-hide";

export type BrowserOverlayFlags = Record<BrowserOverlayId, boolean>;

export const BROWSER_OVERLAY_MODE: Readonly<Record<BrowserOverlayId, BrowserOverlayMode>> = {
  sitePopover: "floating-cutout",
  history: "floating-cutout",
  bookmarks: "floating-cutout",
  tabManager: "floating-cutout",
  tabSearch: "floating-cutout",
  reader: "floating-cutout",
  omnibox: "floating-cutout",
  downloads: "floating-cutout",
  zoomPopover: "floating-cutout",
  editBookmark: "floating-cutout",
  moreMenu: "floating-cutout",
  extensions: "floating-cutout",
  aiReadyInfo: "floating-cutout",
  bookmarksOverflow: "floating-cutout",
  annotate: "fullscreen-hide",
  elementPickerModal: "floating-cutout",
  contextMenu: "floating-cutout",
  commandPalette: "floating-cutout",
  powerStudio: "floating-cutout",
  videoSubtitles: "floating-cutout",
};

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
  cutoutActive: boolean;
  activeOverlays: BrowserOverlayId[];
  floatingOverlays: BrowserOverlayId[];
  fullscreenOverlays: BrowserOverlayId[];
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
  "videoSubtitles",
] as const;

export const FLOATING_CUTOUT_OVERLAY_IDS: readonly BrowserOverlayId[] =
  ALL_BROWSER_OVERLAY_IDS.filter((id) => BROWSER_OVERLAY_MODE[id] === "floating-cutout");

export const FULLSCREEN_HIDE_OVERLAY_IDS: readonly BrowserOverlayId[] =
  ALL_BROWSER_OVERLAY_IDS.filter((id) => BROWSER_OVERLAY_MODE[id] === "fullscreen-hide");

/**
 * Deterministically compute whether the native WebView2 / WKWebView child surface should remain
 * visible and whether SetWindowRgn cutout mode is active.
 *
 * Video Continuity Invariant:
 * - Floating cutout overlays NEVER set `shouldShow = false`.
 * - Only host-level blockers (`not_native`, `occluded`, `animating`, `modal`, `doc_hidden`,
 *   `blank_tab`) or explicit `"fullscreen-hide"` overlays hide the native surface.
 */
export function computeNativeViewportVisibility(
  input: NativeViewportVisibilityInput,
): NativeViewportVisibilityResult {
  const activeOverlays = ALL_BROWSER_OVERLAY_IDS.filter((id) => Boolean(input.overlays[id]));
  const floatingOverlays = activeOverlays.filter((id) => BROWSER_OVERLAY_MODE[id] === "floating-cutout");
  const fullscreenOverlays = activeOverlays.filter((id) => BROWSER_OVERLAY_MODE[id] === "fullscreen-hide");
  const cutoutActive = floatingOverlays.length > 0;

  if (!input.isNativeEngine) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "not_native" };
  }
  if (input.occluded) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "occluded" };
  }
  if (input.paneAnimating) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "animating" };
  }
  if (input.modalOpen) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "modal" };
  }
  if (input.docHidden) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "doc_hidden" };
  }
  if (!input.anyVisibleTabNonBlank) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "blank_tab" };
  }
  if (fullscreenOverlays.length > 0) {
    return { shouldShow: false, cutoutActive: false, activeOverlays, floatingOverlays, fullscreenOverlays, blockingReason: "overlay" };
  }
  return {
    shouldShow: true,
    cutoutActive,
    activeOverlays,
    floatingOverlays,
    fullscreenOverlays: [],
    blockingReason: null,
  };
}

/**
 * Mutual-exclusion state machine for single-slot floating toolbar popovers.
 * Replaces 12+ scattered boolean setters + manual cross-closing boilerplate.
 */
export type ExclusiveToolbarPopoverId =
  | "sitePopover"
  | "history"
  | "bookmarks"
  | "tabManager"
  | "downloads"
  | "zoomPopover"
  | "editBookmark"
  | "moreMenu"
  | "extensions"
  | "aiReadyInfo"
  | "bookmarksOverflow";

export type ToolbarPopoverAction =
  | { type: "open"; id: ExclusiveToolbarPopoverId }
  | { type: "toggle"; id: ExclusiveToolbarPopoverId }
  | { type: "close"; id?: ExclusiveToolbarPopoverId };

export function reduceExclusiveToolbarPopover(
  current: ExclusiveToolbarPopoverId | null,
  action: ToolbarPopoverAction,
): ExclusiveToolbarPopoverId | null {
  switch (action.type) {
    case "open":
      return action.id;
    case "toggle":
      return current === action.id ? null : action.id;
    case "close":
      if (!action.id || current === action.id) return null;
      return current;
  }
}
