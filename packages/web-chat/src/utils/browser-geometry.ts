import type { NativeBrowserAnchorMode, NativeBrowserSyncStatePayload } from "../shell-bridge";

export interface BrowserPixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserAnchorBaseline {
  mode: NativeBrowserAnchorMode;
  cssX: number;
  cssY: number;
  cssW: number;
  cssH: number;
  clientW: number;
  clientH: number;
}

/**
 * Computes physical pixel bounds synchronously on window resize (mirrors Windows Program.cs
 * `RecomputeBrowserBoundsFromAnchor` + `RecomputeBrowserBoundsPx`).
 * Zero JS round-trip lag while dragging right/bottom edges.
 */
export function computeAnchoredBoundsPx(
  anchor: BrowserAnchorBaseline,
  newClientW: number,
  newClientH: number,
  scale: number,
): BrowserPixelRect {
  const safeScale = scale > 0.1 ? scale : 1;
  let cssX = anchor.cssX;
  const cssY = anchor.cssY;
  let cssW = anchor.cssW;
  let cssH = anchor.cssH;

  if (anchor.clientW > 0 && anchor.clientH > 0) {
    const dwCss = (newClientW - anchor.clientW) / safeScale;
    const dhCss = (newClientH - anchor.clientH) / safeScale;
    if (anchor.mode === "expanded") {
      cssW = Math.max(0, cssW + dwCss);
      cssH = Math.max(0, cssH + dhCss);
    } else if (anchor.mode === "docked-right") {
      cssX = Math.max(0, cssX + dwCss);
      cssH = Math.max(0, cssH + dhCss);
    }
  }

  let px = Math.round(cssX * safeScale);
  let py = Math.round(cssY * safeScale);
  let pw = Math.max(0, Math.round(cssW * safeScale));
  let ph = Math.max(0, Math.round(cssH * safeScale));

  if (px < 0) {
    pw += px;
    px = 0;
  }
  if (py < 0) {
    ph += py;
    py = 0;
  }
  const maxW = Math.max(0, newClientW - px);
  const maxH = Math.max(0, newClientH - py);
  if (pw > maxW) pw = maxW;
  if (ph > maxH) ph = maxH;

  return { x: px, y: py, width: pw, height: ph };
}

export interface NativeBrowserSplitPaneSync {
  paneId: "primary" | "secondary";
  tabId: string;
  bounds: { x: number; y: number; width: number; height: number };
}

export type SyncPayloadWithPanes = NativeBrowserSyncStatePayload & {
  panes?: NativeBrowserSplitPaneSync[];
};

function panesEqual(
  a?: NativeBrowserSplitPaneSync[],
  b?: NativeBrowserSplitPaneSync[],
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    const pa = listA[i];
    const pb = listB[i];
    if (
      pa.paneId !== pb.paneId ||
      pa.tabId !== pb.tabId ||
      pa.bounds.x !== pb.bounds.x ||
      pa.bounds.y !== pb.bounds.y ||
      pa.bounds.width !== pb.bounds.width ||
      pa.bounds.height !== pb.bounds.height
    ) {
      return false;
    }
  }
  return true;
}

/** Exact integer deduplication so identical sync frames never cross the native bridge. */
export function shouldSendBrowserSync(
  prev: SyncPayloadWithPanes | null,
  next: SyncPayloadWithPanes,
): boolean {
  if (!prev) return true;
  if (prev.visible !== next.visible) return true;
  if (prev.activeTabId !== next.activeTabId) return true;
  if (prev.anchorMode !== next.anchorMode) return true;
  if (!next.visible) return false;
  if (!panesEqual(prev.panes, next.panes)) return true;
  return (
    prev.bounds.x !== next.bounds.x ||
    prev.bounds.y !== next.bounds.y ||
    prev.bounds.width !== next.bounds.width ||
    prev.bounds.height !== next.bounds.height ||
    prev.clientWidth !== next.clientWidth ||
    prev.clientHeight !== next.clientHeight
  );
}

const MODAL_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], .tedcub-dialog-overlay, [data-tedcub-overlay="true"]';

const FLOATING_OVERLAP_SELECTOR =
  '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"], [role="tooltip"], [data-tedcub-floating="true"]';

const ALL_OVERLAY_SELECTOR = `${MODAL_SELECTOR}, ${FLOATING_OVERLAP_SELECTOR}`;

interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function rectsOverlap(a: RectLike, b: RectLike): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Pure visibility predicate so animated dialogs/overlays (which start at computed `opacity: 0`
 * on frame 0 under `animation: ... both`) still hide the native WebView2 child HWND immediately
 * instead of getting stuck behind it forever when no further DOM mutations fire.
 */
export function shouldTreatOverlayElementOpen(params: {
  dataState?: string | null;
  childDataState?: string | null;
  inAriaHidden?: boolean;
  display?: string;
  visibility?: string;
  inlineOpacity?: string;
  rect: RectLike;
}): boolean {
  if (params.inAriaHidden) return false;
  if (params.dataState === "closed") return false;
  if (!params.dataState && params.childDataState === "closed") return false;
  if (params.display === "none" || params.visibility === "hidden") return false;
  if (params.inlineOpacity === "0" && params.dataState !== "open") return false;
  return params.rect.width > 0 && params.rect.height > 0;
}

interface MutationLikeRecord {
  type: string;
  target: unknown;
  attributeName?: string | null;
  addedNodes?: ArrayLike<unknown>;
  removedNodes?: ArrayLike<unknown>;
}

interface ElementLike {
  nodeType?: number;
  matches?: (selector: string) => boolean;
  querySelector?: (selector: string) => unknown;
  closest?: (selector: string) => unknown;
  contains?: (other: unknown) => boolean;
}

function elementTouchesOverlay(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const el = node as ElementLike;
  if (el.nodeType !== 1) return false;
  if (el.matches?.(ALL_OVERLAY_SELECTOR)) return true;
  if (el.querySelector?.(ALL_OVERLAY_SELECTOR)) return true;
  return false;
}

/**
 * Fast pre-filter for MutationObserver records so unrelated chat streaming, hovers,
 * and resize style mutations skip `querySelectorAll` / `getComputedStyle` / `getBoundingClientRect`.
 */
export function hasRelevantModalMutation(
  records: ReadonlyArray<MutationLikeRecord>,
  wasModalOpen: boolean,
  activeModalAncestors?: ReadonlySet<unknown> | null,
): boolean {
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec.type === "childList") {
      const added = rec.addedNodes;
      if (added) {
        for (let j = 0; j < added.length; j += 1) {
          if (elementTouchesOverlay(added[j])) return true;
        }
      }
      if (wasModalOpen) {
        const removed = rec.removedNodes;
        if (removed) {
          for (let j = 0; j < removed.length; j += 1) {
            if (elementTouchesOverlay(removed[j])) return true;
          }
        }
      }
    } else if (rec.type === "attributes") {
      const attr = rec.attributeName;
      if (attr === "role" || attr === "aria-modal" || attr === "data-state") return true;
      const target = rec.target as ElementLike | null;
      if (!target || target.nodeType !== 1) continue;
      if (target.matches?.(ALL_OVERLAY_SELECTOR)) return true;
      if (wasModalOpen && activeModalAncestors && activeModalAncestors.has(target)) {
        return true;
      }
      if (wasModalOpen && target.querySelector?.(ALL_OVERLAY_SELECTOR)) {
        return true;
      }
    }
  }
  return false;
}

function collectElementAncestors(el: Element, out: Set<Element>): void {
  let cur: Element | null = el;
  while (cur && cur !== document.documentElement) {
    out.add(cur);
    cur = cur.parentElement;
  }
}

export function collectVisibleModalInfo(browserViewportRect?: RectLike | null): {
  open: boolean;
  ancestors: Set<Element>;
} {
  const ancestors = new Set<Element>();
  if (typeof document === "undefined") return { open: false, ancestors };

  let open = false;
  const dialogs = document.querySelectorAll(MODAL_SELECTOR);
  for (let i = 0; i < dialogs.length; i += 1) {
    const html = dialogs[i] as HTMLElement;
    const style = window.getComputedStyle(html);
    const rect = html.getBoundingClientRect();
    const isVisible = shouldTreatOverlayElementOpen({
      dataState: html.getAttribute("data-state"),
      childDataState: html.firstElementChild?.getAttribute("data-state"),
      inAriaHidden: Boolean(html.closest('[aria-hidden="true"]')),
      display: style.display,
      visibility: style.visibility,
      inlineOpacity: html.style.opacity,
      rect,
    });
    if (isVisible) {
      open = true;
      collectElementAncestors(html, ancestors);
    }
  }

  // Also auto-hide the native WebView2 child HWND whenever any floating popover / dropdown /
  // menu / tooltip overlaps the browser viewport (avoids z-order punch-through for future UI).
  const floatings = document.querySelectorAll(FLOATING_OVERLAP_SELECTOR);
  for (let i = 0; i < floatings.length; i += 1) {
    const html = floatings[i] as HTMLElement;
    const style = window.getComputedStyle(html);
    const rect = html.getBoundingClientRect();
    const isVisible = shouldTreatOverlayElementOpen({
      dataState: html.getAttribute("data-state"),
      childDataState: html.firstElementChild?.getAttribute("data-state"),
      inAriaHidden: Boolean(html.closest('[aria-hidden="true"]')),
      display: style.display,
      visibility: style.visibility,
      inlineOpacity: html.style.opacity,
      rect,
    });
    if (!isVisible) continue;
    if (!browserViewportRect || rectsOverlap(rect, browserViewportRect)) {
      open = true;
      collectElementAncestors(html, ancestors);
    }
  }

  return { open, ancestors };
}
