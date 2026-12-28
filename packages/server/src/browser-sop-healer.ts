/**
 * Self-Healing Browser SOP Engine (NS-2).
 *
 * Stores multi-anchor element descriptors (CSS + data-testid + ARIA role/name +
 * text/tag + relative bounding box) so when a target website updates its DOM,
 * Tedcub deterministically heals the selector and produces a confidence-scored diff.
 */

export interface MultiAnchorDescriptor {
  primaryCss: string;
  testId?: string;
  ariaRole?: string;
  ariaName?: string;
  textContent?: string;
  tagName?: string;
  relativeBBox?: {
    xRatio: number;
    yRatio: number;
    wRatio: number;
    hRatio: number;
  };
}

export interface DomHealCandidate {
  css: string;
  testId?: string;
  ariaRole?: string;
  ariaName?: string;
  textContent?: string;
  tagName?: string;
  relativeBBox?: {
    xRatio: number;
    yRatio: number;
    wRatio: number;
    hRatio: number;
  };
}

export type HealTier = "primary_css" | "test_id" | "aria_semantic" | "text_tag" | "visual_bbox" | "none";

export interface HealEvaluationResult {
  healed: boolean;
  tier: HealTier;
  confidence: number;
  originalCss: string;
  resolvedCss: string | null;
  requiresUserConfirm: boolean;
  reason: string;
}

function norm(s?: string): string {
  return (s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function bboxDistance(
  a?: { xRatio: number; yRatio: number },
  b?: { xRatio: number; yRatio: number },
): number {
  if (!a || !b) return Number.POSITIVE_INFINITY;
  const dx = a.xRatio - b.xRatio;
  const dy = a.yRatio - b.yRatio;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Deterministic multi-tier selector healing evaluator.
 * Evaluates live DOM candidates against a recorded MultiAnchorDescriptor.
 */
export function evaluateSelfHealCandidates(
  anchor: MultiAnchorDescriptor,
  candidates: DomHealCandidate[],
): HealEvaluationResult {
  if (!candidates.length) {
    return {
      healed: false,
      tier: "none",
      confidence: 0,
      originalCss: anchor.primaryCss,
      resolvedCss: null,
      requiresUserConfirm: true,
      reason: "No interactive DOM candidates available on page",
    };
  }

  // Tier 1: Primary CSS exact match
  const exactCss = candidates.find((c) => c.css === anchor.primaryCss);
  if (exactCss) {
    return {
      healed: true,
      tier: "primary_css",
      confidence: 1.0,
      originalCss: anchor.primaryCss,
      resolvedCss: exactCss.css,
      requiresUserConfirm: false,
      reason: "Primary CSS selector matched directly",
    };
  }

  // Tier 2: data-testid exact match
  if (anchor.testId) {
    const tid = norm(anchor.testId);
    const byTestId = candidates.find((c) => norm(c.testId) === tid);
    if (byTestId) {
      return {
        healed: true,
        tier: "test_id",
        confidence: 0.96,
        originalCss: anchor.primaryCss,
        resolvedCss: byTestId.css,
        requiresUserConfirm: false,
        reason: `Healed via stable data-testid="${anchor.testId}"`,
      };
    }
  }

  // Tier 3: ARIA role + accessible name match
  if (anchor.ariaRole && anchor.ariaName) {
    const role = norm(anchor.ariaRole);
    const name = norm(anchor.ariaName);
    const byAria = candidates.find((c) => norm(c.ariaRole) === role && norm(c.ariaName) === name);
    if (byAria) {
      return {
        healed: true,
        tier: "aria_semantic",
        confidence: 0.9,
        originalCss: anchor.primaryCss,
        resolvedCss: byAria.css,
        requiresUserConfirm: false,
        reason: `Healed via ARIA role="${anchor.ariaRole}" name="${anchor.ariaName}"`,
      };
    }
  }

  // Tier 4: Text content + tagName semantic match
  if (anchor.textContent) {
    const targetText = norm(anchor.textContent);
    const targetTag = norm(anchor.tagName);
    const byText = candidates.find((c) => {
      const cText = norm(c.textContent);
      if (!cText) return false;
      const textOk = cText === targetText || cText.includes(targetText) || targetText.includes(cText);
      const tagOk = !targetTag || norm(c.tagName) === targetTag;
      return textOk && tagOk;
    });
    if (byText) {
      return {
        healed: true,
        tier: "text_tag",
        confidence: 0.82,
        originalCss: anchor.primaryCss,
        resolvedCss: byText.css,
        requiresUserConfirm: false,
        reason: `Healed via visible text "${anchor.textContent.slice(0, 40)}"`,
      };
    }
  }

  // Tier 5: Nearest visual bounding-box fallback (requires user confirmation if distance > 0.08)
  if (anchor.relativeBBox) {
    let best: DomHealCandidate | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const c of candidates) {
      const d = bboxDistance(anchor.relativeBBox, c.relativeBBox);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best && bestDist <= 0.18) {
      const confidence = Math.max(0.5, Number((0.8 - bestDist * 1.5).toFixed(2)));
      return {
        healed: true,
        tier: "visual_bbox",
        confidence,
        originalCss: anchor.primaryCss,
        resolvedCss: best.css,
        requiresUserConfirm: bestDist > 0.08,
        reason: `Healed via nearest visual position (distance=${bestDist.toFixed(3)})`,
      };
    }
  }

  return {
    healed: false,
    tier: "none",
    confidence: 0,
    originalCss: anchor.primaryCss,
    resolvedCss: null,
    requiresUserConfirm: true,
    reason: "Element could not be matched across CSS, testId, ARIA, text, or visual proximity",
  };
}

/**
 * Generates an idempotent browser-side script that attempts primary CSS first,
 * and falls back to multi-anchor candidate extraction for self-healing.
 */
export function buildSelfHealingResolveScript(anchor: MultiAnchorDescriptor): string {
  const payload = JSON.stringify(anchor);
  return `(() => {
    const anchor = ${payload};
    try {
      const direct = anchor.primaryCss ? document.querySelector(anchor.primaryCss) : null;
      if (direct) {
        return { found: true, tier: "primary_css", confidence: 1, resolvedCss: anchor.primaryCss };
      }
    } catch {}
    const vw = Math.max(1, window.innerWidth || 1);
    const vh = Math.max(1, window.innerHeight || 1);
    const els = Array.from(document.querySelectorAll('a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[data-testid]')).slice(0, 250);
    const candidates = els.map((el, idx) => {
      const rect = el.getBoundingClientRect();
      const testId = el.getAttribute("data-testid") || undefined;
      const ariaRole = el.getAttribute("role") || undefined;
      const ariaName = el.getAttribute("aria-label") || el.getAttribute("title") || undefined;
      const textContent = (el.textContent || "").trim().slice(0, 120) || undefined;
      const css = el.id ? "#" + CSS.escape(el.id) : (testId ? '[data-testid="' + testId + '"]' : el.tagName.toLowerCase() + ":nth-of-type(" + (idx + 1) + ")");
      return {
        css,
        testId,
        ariaRole,
        ariaName,
        textContent,
        tagName: el.tagName.toLowerCase(),
        relativeBBox: { xRatio: rect.left / vw, yRatio: rect.top / vh, wRatio: rect.width / vw, hRatio: rect.height / vh }
      };
    });
    return { found: false, tier: "needs_eval", candidates };
  })()`;
}
