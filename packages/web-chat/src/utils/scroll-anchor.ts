export type ReadingAnchor =
  | { pinnedBottom: true }
  | {
      pinnedBottom: false;
      messageId: string;
      mode: "top" | "ratio";
      viewportOffsetPx: number;
      ratioInMessage: number;
    };

export interface SavedRoomScrollState {
  anchor: ReadingAnchor;
  scrollTop: number;
  isNearBottom: boolean;
}

export interface MessageRectSample {
  messageId: string;
  top: number;
  bottom: number;
  height: number;
}

export interface RoomScrollStore {
  get: (roomId: string) => SavedRoomScrollState | undefined;
  save: (roomId: string, state: SavedRoomScrollState) => void;
  delete: (roomId: string) => void;
  clear: () => void;
  size: () => number;
}

export function createRoomScrollStore(maxEntries = 120): RoomScrollStore {
  const store = new Map<string, SavedRoomScrollState>();
  return {
    get: (roomId: string) => store.get(roomId),
    save: (roomId: string, state: SavedRoomScrollState) => {
      store.delete(roomId);
      store.set(roomId, state);
      if (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey) store.delete(oldestKey);
      }
    },
    delete: (roomId: string) => {
      store.delete(roomId);
    },
    clear: () => {
      store.clear();
    },
    size: () => store.size,
  };
}

/**
 * Compute a message-anchored reading position from viewport geometry.
 * Returns `{ pinnedBottom: true }` when near the bottom, otherwise binds to the
 * message intersecting the upper-quarter reading line (or first visible fallback).
 */
export function computeReadingAnchorFromRects(params: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  isNearBottom: boolean;
  containerTop: number;
  containerHeight: number;
  nodes: MessageRectSample[];
  fallbackAnchor: ReadingAnchor;
}): ReadingAnchor {
  const distance = params.scrollHeight - params.scrollTop - params.clientHeight;
  if (distance < 90 || params.isNearBottom) {
    return { pinnedBottom: true };
  }
  if (params.containerHeight < 40) {
    return params.fallbackAnchor;
  }

  const readingLineOffset = Math.min(120, Math.round(params.containerHeight * 0.25));
  const readingLineY = params.containerTop + readingLineOffset;
  let fallbackNode: MessageRectSample | null = null;

  for (let i = 0; i < params.nodes.length; i += 1) {
    const node = params.nodes[i];
    if (node.height <= 0 || !node.messageId) continue;
    if (node.top <= readingLineY && node.bottom >= readingLineY) {
      const ratio = Math.max(0, Math.min(1, (readingLineY - node.top) / Math.max(1, node.height)));
      return {
        pinnedBottom: false,
        messageId: node.messageId,
        mode: "ratio",
        viewportOffsetPx: readingLineOffset,
        ratioInMessage: ratio,
      };
    }
    if (!fallbackNode && node.bottom > params.containerTop + 8) {
      fallbackNode = node;
    }
  }

  if (fallbackNode) {
    return {
      pinnedBottom: false,
      messageId: fallbackNode.messageId,
      mode: "top",
      viewportOffsetPx: fallbackNode.top - params.containerTop,
      ratioInMessage: 0,
    };
  }

  return { pinnedBottom: true };
}

/**
 * Compute the exact `scrollTop` needed to restore a saved `ReadingAnchor`.
 * Returns `nextScrollTop: null` when layout geometry is not measurable yet (e.g. collapsed/hidden)
 * or when the target node is missing and no fallback `scrollTop` is available.
 */
export function computeRestoredScrollTop(params: {
  anchor: ReadingAnchor | null;
  currentScrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  containerTop: number;
  containerHeight: number;
  targetRect: { top: number; height: number } | null;
  fallbackScrollTop: number | null;
}): { nextScrollTop: number | null; isNearBottom: boolean } {
  const { anchor } = params;
  if (!anchor) {
    return { nextScrollTop: null, isNearBottom: true };
  }
  const maxTop = Math.max(0, params.scrollHeight - params.clientHeight);
  if (anchor.pinnedBottom) {
    return { nextScrollTop: maxTop, isNearBottom: true };
  }
  if (!params.targetRect) {
    if (params.fallbackScrollTop === null) {
      return { nextScrollTop: null, isNearBottom: false };
    }
    const clampedFallback = Math.max(0, Math.min(maxTop, params.fallbackScrollTop));
    const distance = params.scrollHeight - clampedFallback - params.clientHeight;
    return { nextScrollTop: clampedFallback, isNearBottom: distance < 90 };
  }
  if (params.containerHeight < 40 || params.targetRect.height <= 0) {
    return { nextScrollTop: null, isNearBottom: false };
  }

  const targetAbsTop = params.currentScrollTop + (params.targetRect.top - params.containerTop);
  const rawNextTop =
    anchor.mode === "ratio"
      ? targetAbsTop + anchor.ratioInMessage * params.targetRect.height - anchor.viewportOffsetPx
      : targetAbsTop - anchor.viewportOffsetPx;
  const clampedTop = Math.max(0, Math.min(maxTop, rawNextTop));
  const distance = params.scrollHeight - clampedTop - params.clientHeight;
  return { nextScrollTop: clampedTop, isNearBottom: distance < 90 };
}

/**
 * Cleanup effects run AFTER React has committed the next room's DOM to the shared scroll element.
 * Only snapshot the DOM when still attached to the same room (e.g. unmount), never across room switches.
 */
export function shouldPersistRoomScrollCleanup(params: {
  cleanupRoomId: string;
  currentRoomId: string;
  settledForRoomId: string | null;
  messagesReady: boolean;
  wasViewingHistoricalSegment: boolean;
  isViewingHistoricalSegment: boolean;
  hasHighlightedMessage: boolean;
}): boolean {
  return (
    Boolean(params.cleanupRoomId) &&
    params.currentRoomId === params.cleanupRoomId &&
    params.settledForRoomId === params.cleanupRoomId &&
    params.messagesReady &&
    !params.wasViewingHistoricalSegment &&
    !params.isViewingHistoricalSegment &&
    !params.hasHighlightedMessage
  );
}

export function shouldStopAutoChaseOnWheel(deltaY: number): boolean {
  return deltaY < 0;
}

export function shouldStopAutoChaseOnScroll(scrollTop: number, lastWrittenTop: number): boolean {
  return scrollTop < lastWrittenTop - 2;
}

export function computePrependScrollTop(
  prevScrollTop: number,
  prevScrollHeight: number,
  nextScrollHeight: number,
): number | null {
  if (nextScrollHeight <= prevScrollHeight) return null;
  return prevScrollTop + (nextScrollHeight - prevScrollHeight);
}
