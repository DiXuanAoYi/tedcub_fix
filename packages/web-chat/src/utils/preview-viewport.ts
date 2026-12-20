export const HTML_STAGE_CHROME = 18;
export const MIN_HTML_SCALE = 0.15;
export const MAX_HTML_SCALE = 3;

export interface Dimensions2D {
  w: number;
  h: number;
}

export interface HtmlMeasureSnapshot {
  scrollWidth: number;
  scrollHeight: number;
  viewportWidth: number;
}

export interface HtmlViewportLayoutInput {
  containerWidth: number;
  containerHeight: number;
  scaleMode: "fit" | "manual";
  manualScale: number;
  measured: HtmlMeasureSnapshot | null;
  overflowWidth: number | null;
}

export interface HtmlViewportLayout {
  availableWidth: number;
  availableHeight: number;
  useFluidFallback: boolean;
  fitScale: number;
  effectiveScale: number;
  iframeWidth: number;
  iframeHeight: number;
  scaledWidth: number;
  scaledHeight: number;
}

function parseSvgNumericAttr(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /%|em|rem|vw|vh|vmin|vmax|ch|ex|auto/i.test(trimmed)) return null;
  const match = /^([0-9]+(?:\.[0-9]+)?)(?:px)?$/i.exec(trimmed);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function hasPercentageDimension(svgTag: string): boolean {
  return /\b(?:width|height)\s*=\s*["']\s*[0-9.]+%\s*["']/i.test(svgTag);
}

/**
 * Parse intrinsic dimensions from the root `<svg ...>` tag (explicit pixel `width`/`height`
 * and/or `viewBox`). Used to prevent 0x0 or Chromium 300x150 fallback sizing when an SVG
 * uses percentage dimensions or omits `width`/`height` attributes.
 */
export function parseSvgIntrinsicDimensions(
  svgText: string | null | undefined,
): (Dimensions2D & { hasPercentSize: boolean }) | null {
  if (!svgText) return null;
  const tagMatch = /<svg\b[^>]*>/i.exec(svgText);
  if (!tagMatch) return null;
  const tag = tagMatch[0];

  const widthMatch = /\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const heightMatch = /\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  const viewBoxMatch = /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);

  const explicitW = parseSvgNumericAttr(widthMatch?.[1] ?? widthMatch?.[2]);
  const explicitH = parseSvgNumericAttr(heightMatch?.[1] ?? heightMatch?.[2]);

  let vbW: number | null = null;
  let vbH: number | null = null;
  const vbRaw = (viewBoxMatch?.[1] ?? viewBoxMatch?.[2] ?? "").trim();
  if (vbRaw) {
    const parts = vbRaw
      .split(/[\s,]+/)
      .map((s) => Number.parseFloat(s))
      .filter((n) => Number.isFinite(n));
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      vbW = parts[2];
      vbH = parts[3];
    }
  }

  const hasPercentSize = hasPercentageDimension(tag);

  if (explicitW && explicitH) {
    return { w: Math.round(explicitW), h: Math.round(explicitH), hasPercentSize };
  }
  if (vbW && vbH) {
    if (explicitW) {
      return { w: Math.round(explicitW), h: Math.max(1, Math.round(explicitW * (vbH / vbW))), hasPercentSize };
    }
    if (explicitH) {
      return { w: Math.max(1, Math.round(explicitH * (vbW / vbH))), h: Math.round(explicitH), hasPercentSize };
    }
    return { w: Math.round(vbW), h: Math.round(vbH), hasPercentSize };
  }
  return null;
}

/**
 * Reconcile browser `<img>` `naturalWidth`/`naturalHeight` with parsed `<svg>` metadata.
 */
export function resolveSvgNaturalSize(
  imgNatural: Dimensions2D | null,
  svgText: string | null | undefined,
): Dimensions2D | null {
  const parsed = parseSvgIntrinsicDimensions(svgText);
  const validImg = imgNatural && imgNatural.w > 0 && imgNatural.h > 0 ? imgNatural : null;

  if (parsed && validImg) {
    // Chromium/WebView2 reports 300x150 (or container-dependent size) for SVGs with `width="100%"`
    // or missing explicit width/height. Prefer the authored SVG viewBox/pixel dimensions in that case.
    if (
      parsed.hasPercentSize ||
      (validImg.w === 300 && validImg.h === 150 && (parsed.w !== 300 || parsed.h !== 150))
    ) {
      return { w: parsed.w, h: parsed.h };
    }
    return { w: Math.round(validImg.w), h: Math.round(validImg.h) };
  }
  if (validImg) {
    return { w: Math.round(validImg.w), h: Math.round(validImg.h) };
  }
  if (parsed) {
    return { w: parsed.w, h: parsed.h };
  }
  return null;
}

/**
 * Inject a tiny, read-only layout measurement reporter into HTML source for opaque sandboxed
 * `srcDoc` iframes (`sandbox="allow-scripts allow-forms"`, without `allow-same-origin`).
 * Reports scrollWidth/scrollHeight/viewportWidth to parent via postMessage authenticated by a
 * per-mount random nonce token.
 */
export function injectHtmlMeasureScript(html: string, token: string): string {
  const safeToken = JSON.stringify(token);
  const script = `<script data-tedcub-measure="1">(function(){var T=${safeToken};var lw=0,lh=0,lv=0,r=0;function m(){r=0;try{var d=document.documentElement,b=document.body;var vw=Math.round(window.innerWidth||(d?d.clientWidth:0)||0);var sw=Math.max(d?(d.scrollWidth||0):0,b?(b.scrollWidth||0):0);var sh=Math.max(d?(d.scrollHeight||0):0,b?(b.scrollHeight||0):0);var w=Math.max(320,Math.min(12000,Math.round(sw)));var h=Math.max(200,Math.min(30000,Math.round(sh)));if(w!==lw||h!==lh||vw!==lv){lw=w;lh=h;lv=vw;window.parent.postMessage({__tedcubHtmlMeasure:T,scrollWidth:w,scrollHeight:h,viewportWidth:vw},"*");}}catch(_){}}function s(){if(r)return;r=window.requestAnimationFrame?window.requestAnimationFrame(m):window.setTimeout(m,16);}if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",s,{once:true});}else{s();}window.addEventListener("load",function(){s();window.setTimeout(m,120);window.setTimeout(m,450);});if(typeof ResizeObserver!=="undefined"){var ro=new ResizeObserver(s);if(document.documentElement)ro.observe(document.documentElement);if(document.body)ro.observe(document.body);}if(document.fonts&&document.fonts.ready){document.fonts.ready.then(s).catch(function(){});}window.addEventListener("message",function(e){if(e&&e.data&&e.data.__tedcubHtmlMeasureRequest===T){lw=0;lh=0;lv=0;s();}});})();</script>`;

  const lower = html.toLowerCase();
  const bodyCloseIdx = lower.lastIndexOf("</body>");
  if (bodyCloseIdx >= 0) {
    return `${html.slice(0, bodyCloseIdx)}${script}${html.slice(bodyCloseIdx)}`;
  }
  const htmlCloseIdx = lower.lastIndexOf("</html>");
  if (htmlCloseIdx >= 0) {
    return `${html.slice(0, htmlCloseIdx)}${script}${html.slice(htmlCloseIdx)}`;
  }
  return `${html}\n${script}`;
}

/**
 * Compute HTML preview iframe dimensions & scale cleanly for both responsive pages
 * (stay 100% full width) and fixed wide visualizations (scale down to fit container width).
 */
export function computeHtmlViewportLayout({
  containerWidth,
  containerHeight,
  scaleMode,
  manualScale,
  measured,
  overflowWidth,
}: HtmlViewportLayoutInput): HtmlViewportLayout {
  const availableWidth = Math.max(80, containerWidth - HTML_STAGE_CHROME);
  const availableHeight = Math.max(240, containerHeight - HTML_STAGE_CHROME);

  if (!measured) {
    const useFluidFallback = scaleMode === "fit";
    const iframeWidth = Math.max(320, availableWidth);
    const iframeHeight = Math.max(360, availableHeight);
    const effectiveScale = scaleMode === "fit" ? 1 : manualScale;
    return {
      availableWidth,
      availableHeight,
      useFluidFallback,
      fitScale: 1,
      effectiveScale,
      iframeWidth,
      iframeHeight,
      scaledWidth: Math.round(iframeWidth * effectiveScale),
      scaledHeight: Math.round(iframeHeight * effectiveScale),
    };
  }

  const naturalWidth = overflowWidth && overflowWidth > availableWidth
    ? overflowWidth
    : Math.max(320, availableWidth);
  const naturalHeight = Math.max(200, measured.scrollHeight);

  const fitScale =
    naturalWidth > 0 && containerWidth > 40
      ? Math.max(MIN_HTML_SCALE, Math.min(1, availableWidth / naturalWidth))
      : 1;
  const effectiveScale = scaleMode === "fit" ? fitScale : manualScale;

  return {
    availableWidth,
    availableHeight,
    useFluidFallback: false,
    fitScale,
    effectiveScale,
    iframeWidth: naturalWidth,
    iframeHeight: naturalHeight,
    scaledWidth: Math.round(naturalWidth * effectiveScale),
    scaledHeight: Math.round(naturalHeight * effectiveScale),
  };
}
