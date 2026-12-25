import { useCallback, useEffect, useMemo, useState } from "react";

export type ProgressiveDirection = "head" | "tail";

export interface ProgressiveWindowResult {
  startIndex: number;
  endIndex: number;
  visibleCount: number;
  totalCount: number;
  hiddenCount: number;
  hasMore: boolean;
  isExpanded: boolean;
  nextStepCount: number;
}

/**
 * Pure window calculation for progressive list rendering.
 * - "head": renders items [0, visibleCount) and loads more at the bottom.
 * - "tail": renders the latest [total - visibleCount, total) items and loads earlier at the top.
 */
export function computeProgressiveWindow(
  totalCount: number,
  requestedLimit: number,
  initialCount: number,
  step: number,
  direction: ProgressiveDirection = "head",
): ProgressiveWindowResult {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  const safeInitial = Math.max(1, Math.floor(initialCount));
  const safeStep = Math.max(1, Math.floor(step));
  const clampedLimit = Math.max(safeInitial, Math.floor(requestedLimit));
  const visibleCount = Math.min(safeTotal, clampedLimit);
  const hiddenCount = Math.max(0, safeTotal - visibleCount);
  const startIndex = direction === "tail" ? Math.max(0, safeTotal - visibleCount) : 0;
  const endIndex = direction === "tail" ? safeTotal : visibleCount;

  return {
    startIndex,
    endIndex,
    visibleCount,
    totalCount: safeTotal,
    hiddenCount,
    hasMore: hiddenCount > 0,
    isExpanded: visibleCount > safeInitial,
    nextStepCount: Math.min(hiddenCount, safeStep),
  };
}

export interface UseProgressiveListOptions {
  initialCount?: number;
  step?: number;
  direction?: ProgressiveDirection;
  /** Whenever this key changes (e.g. search query, filter tab, room id), window resets to initialCount. */
  resetKey?: string | number | boolean;
}

export interface ProgressiveListState<T> extends ProgressiveWindowResult {
  visibleItems: T[];
  showMore: () => void;
  showAll: () => void;
  collapse: () => void;
}

export function useProgressiveList<T>(
  items: readonly T[],
  options: UseProgressiveListOptions = {},
): ProgressiveListState<T> {
  const {
    initialCount = 20,
    step = 20,
    direction = "head",
    resetKey,
  } = options;

  const safeInitial = Math.max(1, Math.floor(initialCount));
  const safeStep = Math.max(1, Math.floor(step));
  const [limit, setLimit] = useState<number>(safeInitial);

  useEffect(() => {
    setLimit(safeInitial);
  }, [resetKey, safeInitial]);

  const windowInfo = useMemo(
    () => computeProgressiveWindow(items.length, limit, safeInitial, safeStep, direction),
    [items.length, limit, safeInitial, safeStep, direction],
  );

  const visibleItems = useMemo(
    () => items.slice(windowInfo.startIndex, windowInfo.endIndex),
    [items, windowInfo.startIndex, windowInfo.endIndex],
  );

  const showMore = useCallback(() => {
    setLimit((prev) => Math.max(safeInitial, prev) + safeStep);
  }, [safeInitial, safeStep]);

  const showAll = useCallback(() => {
    setLimit(Math.max(safeInitial, items.length));
  }, [safeInitial, items.length]);

  const collapse = useCallback(() => {
    setLimit(safeInitial);
  }, [safeInitial]);

  return {
    ...windowInfo,
    visibleItems,
    showMore,
    showAll,
    collapse,
  };
}
