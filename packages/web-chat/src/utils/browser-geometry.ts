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

/** Exact integer deduplication so identical sync frames never cross the native bridge. */
export function shouldSendBrowserSync(
  prev: NativeBrowserSyncStatePayload | null,
  next: NativeBrowserSyncStatePayload,
): boolean {
  if (!prev) return true;
  if (prev.visible !== next.visible) return true;
  if (prev.activeTabId !== next.activeTabId) return true;
  if (prev.anchorMode !== next.anchorMode) return true;
  if (!next.visible) return false;
  return (
    prev.bounds.x !== next.bounds.x ||
    prev.bounds.y !== next.bounds.y ||
    prev.bounds.width !== next.bounds.width ||
    prev.bounds.height !== next.bounds.height ||
    prev.clientWidth !== next.clientWidth ||
    prev.clientHeight !== next.clientHeight
  );
}

const MODAL_SELECTOR = '[role="dialog"], [aria-modal="true"]';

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

function elementTouchesModal(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const el = node as ElementLike;
  if (el.nodeType !== 1) return false;
  if (el.matches?.(MODAL_SELECTOR)) return true;
  if (el.querySelector?.(MODAL_SELECTOR)) return true;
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
          if (elementTouchesModal(added[j])) return true;
        }
      }
      if (wasModalOpen) {
        const removed = rec.removedNodes;
        if (removed) {
          for (let j = 0; j < removed.length; j += 1) {
            if (elementTouchesModal(removed[j])) return true;
          }
        }
      }
    } else if (rec.type === "attributes") {
      const attr = rec.attributeName;
      if (attr === "role" || attr === "aria-modal") return true;
      const target = rec.target as ElementLike | null;
      if (!target || target.nodeType !== 1) continue;
      if (target.matches?.(MODAL_SELECTOR)) return true;
      if (wasModalOpen && activeModalAncestors && activeModalAncestors.has(target)) {
        return true;
      }
      if (wasModalOpen && target.querySelector?.(MODAL_SELECTOR)) {
        return true;
      }
    }
  }
  return false;
}

export function collectVisibleModalInfo(): {
  open: boolean;
  ancestors: Set<Element>;
} {
  const ancestors = new Set<Element>();
  if (typeof document === "undefined") return { open: false, ancestors };
  const dialogs = document.querySelectorAll(MODAL_SELECTOR);
  let open = false;
  for (let i = 0; i < dialogs.length; i += 1) {
    const html = dialogs[i] as HTMLElement;
    if (html.closest('[aria-hidden="true"]')) continue;
    const style = window.getComputedStyle(html);
    if (style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0") {
      const rect = html.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        open = true;
        let cur: Element | null = html;
        while (cur && cur !== document.documentElement) {
          ancestors.add(cur);
          cur = cur.parentElement;
        }
      }
    }
  }
  return { open, ancestors };
}
