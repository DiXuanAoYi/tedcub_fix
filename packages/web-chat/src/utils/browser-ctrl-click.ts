/**
 * Pure link-resolution helpers mirroring the native WebView2 / WKWebView
 * capture-phase Ctrl/Cmd+Click & Middle-Click interceptor.
 */

export interface LinkLikeElement {
  nodeType?: number;
  tagName?: string;
  href?: string | { baseVal?: string };
  isContentEditable?: boolean;
  shadowRoot?: { querySelectorAll?: (sel: string) => LinkLikeElement[] } | null;
  getAttribute?: (name: string) => string | null;
  closest?: (sel: string) => LinkLikeElement | null;
  matches?: (sel: string) => boolean;
  querySelectorAll?: (sel: string) => LinkLikeElement[];
  getBoundingClientRect?: () => { width: number; height: number };
}

export interface ClickEventLike {
  type?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  button?: number;
  clientX?: number;
  clientY?: number;
  target?: LinkLikeElement | null;
  composedPath?: () => LinkLikeElement[];
}

export const CARD_CONTAINER_SELECTOR =
  '[data-video-id],[data-vkey],.videoBox,.phimage,.videoblock,.pcVideoListItem,' +
  'ytd-reel-item-renderer,ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,' +
  'ytd-rich-item-renderer,ytd-compact-video-renderer,ytd-video-renderer,[role="link"]';

export function resolveNavigableHttpUrl(raw: string | null | undefined, baseHref: string): string {
  if (!raw || typeof raw !== "string") return "";
  const s = raw.trim();
  if (
    !s ||
    s === "#" ||
    /^javascript:/i.test(s) ||
    /^mailto:/i.test(s) ||
    /^tel:/i.test(s) ||
    /^data:/i.test(s) ||
    /^blob:/i.test(s)
  ) {
    return "";
  }
  try {
    const base = new URL(baseHref);
    const u = new URL(s, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (u.hash && u.origin === base.origin && u.pathname === base.pathname && u.search === base.search) {
      return "";
    }
    return u.href;
  } catch {
    return "";
  }
}

export function extractHrefFromElement(el: LinkLikeElement | null | undefined, baseHref: string): string {
  if (!el || (el.nodeType !== undefined && el.nodeType !== 1)) return "";
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "A" || tag === "AREA") {
    const raw = el.getAttribute?.("href");
    if (raw) {
      const u = resolveNavigableHttpUrl(raw, baseHref);
      if (u) return u;
    }
    if (typeof el.href === "string") {
      const u2 = resolveNavigableHttpUrl(el.href, baseHref);
      if (u2) return u2;
    } else if (el.href && typeof el.href.baseVal === "string") {
      const u3 = resolveNavigableHttpUrl(el.href.baseVal, baseHref);
      if (u3) return u3;
    }
  }
  if (el.getAttribute) {
    const attrs = ["data-href", "data-url", "data-link", "data-target-url", "xlink:href"];
    for (const attr of attrs) {
      const v = el.getAttribute(attr);
      if (v) {
        const u4 = resolveNavigableHttpUrl(v, baseHref);
        if (u4) return u4;
      }
    }
  }
  return "";
}

export function isNonLinkInteractiveControl(el: LinkLikeElement | null | undefined): boolean {
  if (!el || (el.nodeType !== undefined && el.nodeType !== 1)) return false;
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "BUTTON" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "OPTION") {
    return true;
  }
  if (el.isContentEditable) return true;
  const role = (el.getAttribute?.("role") || "").toLowerCase();
  return role === "button" || role === "menuitem" || role === "checkbox" || role === "switch" || role === "slider";
}

export function extractCtrlClickLinkUrl(
  e: ClickEventLike,
  opts: {
    baseHref: string;
    elementsFromPoint?: (x: number, y: number) => LinkLikeElement[];
    viewport?: { width: number; height: number };
  },
): string {
  const path: LinkLikeElement[] = typeof e.composedPath === "function" ? e.composedPath() : e.target ? [e.target] : [];
  let hitControlBeforeLink = false;
  for (const node of path) {
    if (!node || (node.nodeType !== undefined && node.nodeType !== 1)) continue;
    const direct = extractHrefFromElement(node, opts.baseHref);
    if (direct) return direct;
    if (isNonLinkInteractiveControl(node)) {
      hitControlBeforeLink = true;
      break;
    }
  }
  if (hitControlBeforeLink) return "";

  if (typeof e.clientX === "number" && typeof e.clientY === "number" && opts.elementsFromPoint) {
    const stacked = opts.elementsFromPoint(e.clientX, e.clientY) || [];
    for (let i = 0; i < stacked.length && i < 16; i++) {
      const su = extractHrefFromElement(stacked[i], opts.baseHref);
      if (su) return su;
      const sa = stacked[i]?.closest?.("a[href]");
      if (sa) {
        const sau = extractHrefFromElement(sa, opts.baseHref);
        if (sau) return sau;
      }
    }
  }

  const vw = opts.viewport?.width ?? 1280;
  const vh = opts.viewport?.height ?? 800;
  for (let i = 0; i < path.length && i < 10; i++) {
    const cn = path[i];
    if (!cn || (cn.nodeType !== undefined && cn.nodeType !== 1)) continue;
    const tag = (cn.tagName || "").toUpperCase();
    if (tag === "BODY" || tag === "HTML") break;
    if (cn.matches?.(CARD_CONTAINER_SELECTOR)) {
      const rect = cn.getBoundingClientRect?.();
      if (rect && vw > 0 && vh > 0 && rect.width * rect.height > vw * vh * 0.65) {
        continue;
      }
      const roots = [cn, ...(cn.shadowRoot ? [cn.shadowRoot] : [])];
      for (const root of roots) {
        const links = root.querySelectorAll?.("a[href]") || [];
        for (let li = 0; li < links.length && li < 12; li++) {
          const u = extractHrefFromElement(links[li], opts.baseHref);
          if (u) return u;
        }
      }
    }
  }
  return "";
}
