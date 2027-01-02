import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ChatMessage } from "../api";

export const VIRTUAL_SCROLL_THRESHOLD = 60;
export const VIRTUAL_OVERSCAN_COUNT = 6;
export const VIRTUAL_TAIL_PIN_COUNT = 4;

export interface VirtualRangeResult {
  isVirtualized: boolean;
  startIndex: number;
  endIndex: number;
  /** Strictly ascending, deduplicated indices to render (window + pinned). */
  visibleIndices: number[];
  /** Indices rendered outside the contiguous window (must be deduplicated). */
  pinnedOutsideWindow: number[];
  /** First index of the always-mounted tail slice (>= endIndex + 1 when split). */
  tailStartIndex: number;
  topSpacerHeight: number;
  bottomSpacerHeight: number;
  totalHeight: number;
  /** Per-item cumulative start offsets (length === itemCount). */
  offsets: number[];
  /** Per-item effective heights (length === itemCount). */
  heights: number[];
}

/**
 * Heuristic height estimator for variable-height chat messages before real DOM
 * measurement is available. Differentiates system pills, code fences, tool
 * execution timelines, attachments, and prose length to minimize scroll jumps.
 */
export function estimateMessageHeight(msg: ChatMessage): number {
  if (msg.role === "system") {
    if (msg.meta?.kind === "group_origin_context") return 180;
    const len = (msg.content || "").length;
    return Math.max(44, Math.min(140, 36 + Math.ceil(len / 80) * 18));
  }

  const content = msg.content || "";
  const lines = content.split("\n");
  const codeFences = (content.match(/```/g) || []).length / 2;
  const approxWrappedLines = lines.reduce(
    (sum, line) => sum + Math.max(1, Math.ceil(line.length / 72)),
    0,
  );

  // Base bubble chrome (avatar + header/footer timestamp + vertical padding + gap)
  let height = 76;
  height += Math.min(2200, approxWrappedLines * 22);

  if (codeFences >= 1) {
    height += Math.min(600, Math.floor(codeFences) * 44);
  }

  const stepCount = Array.isArray(msg.meta?.steps) ? msg.meta.steps.length : 0;
  if (stepCount > 0) {
    // Collapsed ExecutionTimeline pill or expanded summary
    height += 42 + Math.min(160, Math.max(0, stepCount - 1) * 10);
  }

  const attachmentCount = Array.isArray(msg.attachments) ? msg.attachments.length : 0;
  if (attachmentCount > 0) {
    height += Math.min(480, attachmentCount * 110);
  }

  const mutationCount = Array.isArray(msg.meta?.fileMutations) ? msg.meta.fileMutations.length : 0;
  if (mutationCount > 0) {
    height += 52;
  }

  if (msg.meta?.interactivePrompt) {
    height += 110;
  }

  return Math.max(64, Math.round(height));
}

/**
 * Find the first index `i` where `offsets[i] + heights[i] > targetOffset`.
 * Runs in O(log n). Returns `offsets.length` if all items end before target.
 */
export function binarySearchOffset(
  offsets: number[],
  heights: number[],
  targetOffset: number,
): number {
  const n = offsets.length;
  if (n === 0) return 0;
  if (targetOffset <= 0) return 0;
  let lo = 0;
  let hi = n - 1;
  let ans = n;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const itemBottom = offsets[mid] + heights[mid];
    if (itemBottom > targetOffset) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

export function computeVirtualRange(params: {
  messages: readonly ChatMessage[];
  scrollTop: number;
  viewportHeight: number;
  measuredHeights: ReadonlyMap<string, number>;
  threshold?: number;
  overscan?: number;
  tailPinCount?: number;
  pinnedIndices?: readonly number[];
  gapPx?: number;
}): VirtualRangeResult {
  const {
    messages,
    scrollTop,
    viewportHeight,
    measuredHeights,
    threshold = VIRTUAL_SCROLL_THRESHOLD,
    overscan = VIRTUAL_OVERSCAN_COUNT,
    tailPinCount = VIRTUAL_TAIL_PIN_COUNT,
    pinnedIndices = [],
    gapPx = 16,
  } = params;

  const count = messages.length;
  const heights = new Array<number>(count);
  const offsets = new Array<number>(count);
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const msg = messages[i];
    const measured = measuredHeights.get(msg.id);
    const h = measured !== undefined && measured > 0 ? measured : estimateMessageHeight(msg);
    heights[i] = h;
    offsets[i] = cursor;
    cursor += h + (i < count - 1 ? gapPx : 0);
  }
  const totalHeight = cursor;

  if (count === 0) {
    return {
      isVirtualized: false,
      startIndex: 0,
      endIndex: -1,
      visibleIndices: [],
      pinnedOutsideWindow: [],
      tailStartIndex: 0,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
      totalHeight: 0,
      offsets,
      heights,
    };
  }

  if (count < threshold || viewportHeight <= 0) {
    const all = Array.from({ length: count }, (_, i) => i);
    return {
      isVirtualized: false,
      startIndex: 0,
      endIndex: count - 1,
      visibleIndices: all,
      pinnedOutsideWindow: [],
      tailStartIndex: count,
      topSpacerHeight: 0,
      bottomSpacerHeight: 0,
      totalHeight,
      offsets,
      heights,
    };
  }

  const clampedTop = Math.max(0, scrollTop);
  const viewBottom = clampedTop + viewportHeight;

  const firstVisible = Math.min(count - 1, binarySearchOffset(offsets, heights, clampedTop));
  let lastVisible = binarySearchOffset(offsets, heights, viewBottom);
  if (lastVisible >= count) lastVisible = count - 1;

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(count - 1, lastVisible + overscan);

  const visibleSet = new Set<number>();
  for (let i = startIndex; i <= endIndex; i++) {
    visibleSet.add(i);
  }

  const pinnedOutsideSet = new Set<number>();
  const addPinned = (idx: number) => {
    if (idx < 0 || idx >= count) return;
    if (!visibleSet.has(idx)) {
      pinnedOutsideSet.add(idx);
      visibleSet.add(idx);
    }
  };

  for (let i = Math.max(0, count - tailPinCount); i < count; i++) {
    addPinned(i);
  }
  for (const idx of pinnedIndices) {
    addPinned(idx);
  }

  const visibleIndices = Array.from(visibleSet).sort((a, b) => a - b);
  const pinnedOutsideWindow = Array.from(pinnedOutsideSet).sort((a, b) => a - b);

  const rawTailStart = Math.max(0, count - Math.max(0, tailPinCount));
  const tailStartIndex = rawTailStart > endIndex + 1 ? rawTailStart : count;

  // Spacer heights correspond strictly to the unrendered gaps so total scroll height stays exact.
  const topSpacerHeight = startIndex > 0 ? Math.max(0, offsets[startIndex] - gapPx) : 0;
  const lastWindowBottom = offsets[endIndex] + heights[endIndex];
  const bottomSpacerHeight =
    tailStartIndex < count
      ? Math.max(0, offsets[tailStartIndex] - lastWindowBottom - gapPx)
      : endIndex < count - 1
        ? Math.max(0, totalHeight - lastWindowBottom - gapPx)
        : 0;

  return {
    isVirtualized: true,
    startIndex,
    endIndex,
    visibleIndices,
    pinnedOutsideWindow,
    tailStartIndex,
    topSpacerHeight,
    bottomSpacerHeight,
    totalHeight,
    offsets,
    heights,
  };
}

export function useVirtualMessageList(params: {
  messages: readonly ChatMessage[];
  scrollContainerRef?: RefObject<HTMLElement | null>;
  highlightedMessageId?: string | null;
  enabled?: boolean;
  threshold?: number;
  overscan?: number;
  tailPinCount?: number;
  gapPx?: number;
}) {
  const {
    messages,
    scrollContainerRef,
    highlightedMessageId = null,
    enabled = true,
    threshold = VIRTUAL_SCROLL_THRESHOLD,
    overscan = VIRTUAL_OVERSCAN_COUNT,
    tailPinCount = VIRTUAL_TAIL_PIN_COUNT,
    gapPx = 16,
  } = params;

  const measuredRef = useRef<Map<string, number>>(new Map());
  const [measureVersion, setMeasureVersion] = useState(0);
  const pendingBumpRef = useRef<number | null>(null);

  const [scrollMetrics, setScrollMetrics] = useState<{ scrollTop: number; viewportHeight: number }>(
    () => ({
      scrollTop: 0,
      viewportHeight: 800,
    }),
  );

  // Prune stale message IDs when switching rooms or truncating history.
  useEffect(() => {
    const alive = new Set(messages.map((m) => m.id));
    let removed = false;
    for (const key of measuredRef.current.keys()) {
      if (!alive.has(key)) {
        measuredRef.current.delete(key);
        removed = true;
      }
    }
    if (removed) {
      setMeasureVersion((v) => v + 1);
    }
  }, [messages]);

  useEffect(() => {
    const el = scrollContainerRef?.current;
    if (!el || !enabled) return;

    let rafId: number | null = null;
    const sync = () => {
      rafId = null;
      const nextTop = el.scrollTop;
      const nextHeight = el.clientHeight || 800;
      setScrollMetrics((prev) => {
        if (Math.abs(prev.scrollTop - nextTop) < 40 && Math.abs(prev.viewportHeight - nextHeight) < 8) {
          return prev;
        }
        return { scrollTop: nextTop, viewportHeight: nextHeight };
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(sync);
    };

    sync();
    el.addEventListener("scroll", scheduleSync, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleSync);
      ro.observe(el);
    }
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", scheduleSync);
      ro?.disconnect();
    };
  }, [scrollContainerRef, enabled]);

  useEffect(() => {
    return () => {
      if (pendingBumpRef.current !== null) {
        window.cancelAnimationFrame(pendingBumpRef.current);
      }
    };
  }, []);

  const reportHeight = useCallback((messageId: string, height: number) => {
    if (!messageId || !Number.isFinite(height) || height <= 0) return;
    const rounded = Math.round(height);
    const prev = measuredRef.current.get(messageId);
    if (prev !== undefined && Math.abs(prev - rounded) <= 2) return;
    measuredRef.current.set(messageId, rounded);
    if (pendingBumpRef.current === null && typeof window !== "undefined") {
      pendingBumpRef.current = window.requestAnimationFrame(() => {
        pendingBumpRef.current = null;
        setMeasureVersion((v) => v + 1);
      });
    }
  }, []);

  const pinnedIndices = useMemo(() => {
    const pins: number[] = [];
    if (highlightedMessageId) {
      const idx = messages.findIndex((m) => m.id === highlightedMessageId);
      if (idx >= 0) pins.push(idx);
    }
    return pins;
  }, [messages, highlightedMessageId]);

  const range = useMemo(
    () =>
      computeVirtualRange({
        messages,
        scrollTop: scrollMetrics.scrollTop,
        viewportHeight: scrollMetrics.viewportHeight,
        measuredHeights: measuredRef.current,
        threshold: enabled && scrollContainerRef ? threshold : Number.POSITIVE_INFINITY,
        overscan,
        tailPinCount,
        pinnedIndices,
        gapPx,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      messages,
      scrollMetrics.scrollTop,
      scrollMetrics.viewportHeight,
      measureVersion,
      enabled,
      scrollContainerRef,
      threshold,
      overscan,
      tailPinCount,
      pinnedIndices,
      gapPx,
    ],
  );

  return {
    ...range,
    reportHeight,
  };
}

/**
 * Computes the scrollTop adjustment needed when above-viewport measured slot
 * heights settle and shift `topSpacerHeight` while the visible window start
 * index stays unchanged (preventing sudden viewport jumps under overflow-anchor: none).
 */
export function computeTopSpacerScrollDelta(params: {
  prevVirtualized: boolean;
  nextVirtualized: boolean;
  prevTopSpacerHeight: number;
  nextTopSpacerHeight: number;
  prevStartIndex: number;
  nextStartIndex: number;
  currentScrollTop: number;
  sameRoom: boolean;
}): number {
  if (!params.sameRoom || !params.prevVirtualized || !params.nextVirtualized) {
    return 0;
  }
  if (params.prevStartIndex <= 0 || params.nextStartIndex <= 0) {
    return 0;
  }
  if (params.prevStartIndex !== params.nextStartIndex) {
    return 0;
  }
  if (params.currentScrollTop <= 0) {
    return 0;
  }
  const delta = params.nextTopSpacerHeight - params.prevTopSpacerHeight;
  return Math.abs(delta) >= 1 ? delta : 0;
}
