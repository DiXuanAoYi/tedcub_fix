import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  LAYOUT_LIMITS,
  LAYOUT_STORAGE_KEY,
  PANE_ANIMATION_MS,
  RIGHT_PANE_HIBERNATE_MS,
  loadPersistedLayout,
  type PaneMode,
  type PersistedLayout,
} from "../utils/app-shell-storage";

export interface UsePaneLayoutOptions {
  rightPaneOpen: boolean;
  initialExpanded?: boolean;
}

/**
 * P6-E 状态容器化 · 第一域：应用外壳几何与三层合成器状态机
 * （左栏宽度 / 右抽屉宽度与展开态 / 视口宽度 / 卡片宽度 / 拖动分隔条 /
 *  translate3d 三层滑动的 target→visual 状态机 / 右抽屉休眠与预热 / 布局持久化）。
 * 从 App() 中整块原样搬出，语义与副作用依赖未做任何改动。
 */
export function usePaneLayout({ rightPaneOpen, initialExpanded = false }: UsePaneLayoutOptions) {
  const isPreviewOpen = Boolean(rightPaneOpen);
  // Layout Management (Resizable middle & right widths + 3-column Right Pane expand)
  const initialLayoutRef = useRef<PersistedLayout | null>(null);
  if (!initialLayoutRef.current) {
    initialLayoutRef.current = loadPersistedLayout();
  }
  const [leftSidebarWidth, setLeftSidebarWidth] = useState<number>(
    initialLayoutRef.current.leftWidth,
  );
  const [rightDrawerWidth, setRightDrawerWidth] = useState<number>(
    initialLayoutRef.current.rightWidth,
  );
  const [rightDrawerExpanded, setRightDrawerExpanded] = useState<boolean>(initialExpanded);
  const [resizingPanel, setResizingPanel] = useState<"left" | "right" | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  const unifiedCardRef = useRef<HTMLDivElement | null>(null);
  const [cardWidth, setCardWidth] = useState<number>(0);
  const dragStartWidthRef = useRef<number>(0);
  const isRightExpanded = isPreviewOpen && (rightDrawerExpanded || viewportWidth < 680);
  const targetPaneMode: PaneMode = !isPreviewOpen
    ? "left"
    : isRightExpanded
      ? "expanded"
      : "right";

  // Pure-GPU 3-Layer Compositor Sliding State Machine (100% `transform: translate3d` + `opacity`):
  // - Zero per-frame `width` / `margin` animations (runs on macOS CoreAnimation GPU thread at 60/120fps).
  // - Pre-warms RightPaneHost silently after idle so even the very first open slides on Frame 1 (<16ms).
  // - Keeps RightPaneHost warm off-screen (`visibility: hidden`) after closing for instant 0ms re-open.
  // - Fullscreen expand/restore uses inverse-transform header pinning so tabs sweep smoothly right→left
  //   with ZERO per-frame layout reflow and rock-solid pinned top-right controls.
  const [rightPaneMounted, setRightPaneMounted] = useState<boolean>(() => isPreviewOpen);
  const rightPaneMountedRef = useRef<boolean>(rightPaneMounted);
  rightPaneMountedRef.current = rightPaneMounted;
  const [visualPaneMode, setVisualPaneMode] = useState<PaneMode>(() => targetPaneMode);
  const visualPaneModeRef = useRef<PaneMode>(visualPaneMode);
  visualPaneModeRef.current = visualPaneMode;
  const [rightFullWidth, setRightFullWidth] = useState<boolean>(() => targetPaneMode === "expanded");
  const rightFullWidthRef = useRef<boolean>(rightFullWidth);
  rightFullWidthRef.current = rightFullWidth;
  const [centerWidthMode, setCenterWidthMode] = useState<"left" | "right">(() =>
    targetPaneMode === "left" ? "left" : "right",
  );
  const [isPaneAnimating, setIsPaneAnimating] = useState<boolean>(false);
  const [rightPaneBodyHibernated, setRightPaneBodyHibernated] = useState<boolean>(false);
  const paneAnimTimerRef = useRef<number | null>(null);
  const paneRaf1Ref = useRef<number | null>(null);
  const panePrewarmTimerRef = useRef<number | null>(null);
  const prevTargetPaneModeRef = useRef<PaneMode>(targetPaneMode);

  // Idle memory guard: if Right Pane stays closed for 60s, hibernate heavy file previews (PDF/video/image/xlsx)
  // while keeping the lightweight RightPaneHost shell warm for 0ms Frame-1 slide-in on next open.
  useEffect(() => {
    if (isPreviewOpen) {
      setRightPaneBodyHibernated(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setRightPaneBodyHibernated(true);
    }, RIGHT_PANE_HIBERNATE_MS);
    return () => window.clearTimeout(timer);
  }, [isPreviewOpen]);

  // Idle pre-warm: mount RightPaneHost quietly off-screen 600ms after boot so even the 1st click is 0ms instant
  useEffect(() => {
    if (rightPaneMounted) return;
    panePrewarmTimerRef.current = window.setTimeout(() => {
      panePrewarmTimerRef.current = null;
      setRightPaneMounted(true);
    }, 600);
    return () => {
      if (panePrewarmTimerRef.current !== null) {
        window.clearTimeout(panePrewarmTimerRef.current);
        panePrewarmTimerRef.current = null;
      }
    };
  }, [rightPaneMounted]);

  useEffect(() => {
    return () => {
      if (paneAnimTimerRef.current !== null) window.clearTimeout(paneAnimTimerRef.current);
      if (paneRaf1Ref.current !== null) window.cancelAnimationFrame(paneRaf1Ref.current);
      if (panePrewarmTimerRef.current !== null) window.clearTimeout(panePrewarmTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    const el = unifiedCardRef.current;
    if (!el) return;
    const syncWidth = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) {
        setCardWidth((prev) => (prev === next ? prev : next));
      }
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const next = Math.round(entry ? entry.contentRect.width : el.clientWidth);
      if (next > 0) {
        setCardWidth((prev) => (prev === next ? prev : next));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const onWinResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onWinResize);
    return () => window.removeEventListener("resize", onWinResize);
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(
        LAYOUT_STORAGE_KEY,
        JSON.stringify({
          leftCollapsed: false,
          leftWidth: leftSidebarWidth,
          rightWidth: rightDrawerWidth,
        } satisfies PersistedLayout),
      );
    } catch {
      // ignore storage errors
    }
  }, [leftSidebarWidth, rightDrawerWidth]);
  // Two-column mutual-exclusion widths: Left only shares the unified card with Center,
  // and Right only shares the unified card with Center — maximizing breathing room for both!
  const hasDesktopLeft = viewportWidth >= 768;
  const effectiveCardWidth = useMemo(() => {
    if (cardWidth > 0) return cardWidth;
    return Math.max(
      320,
      hasDesktopLeft
        ? viewportWidth - LAYOUT_LIMITS.RAIL_WIDTH - 10
        : viewportWidth - 2,
    );
  }, [cardWidth, hasDesktopLeft, viewportWidth]);

  const effectiveLeftWidth = useMemo(() => {
    const maxByCard = Math.max(
      LAYOUT_LIMITS.LEFT_MIN,
      effectiveCardWidth - LAYOUT_LIMITS.CENTER_MIN,
    );
    return Math.round(
      Math.max(
        LAYOUT_LIMITS.LEFT_MIN,
        Math.min(LAYOUT_LIMITS.LEFT_MAX, maxByCard, leftSidebarWidth),
      ),
    );
  }, [effectiveCardWidth, leftSidebarWidth]);

  const effectiveRightWidth = useMemo(() => {
    if (viewportWidth < 680) return effectiveCardWidth;
    const maxByCard = Math.max(
      LAYOUT_LIMITS.RIGHT_MIN,
      effectiveCardWidth - LAYOUT_LIMITS.CENTER_MIN,
    );
    return Math.round(
      Math.max(
        LAYOUT_LIMITS.RIGHT_MIN,
        Math.min(LAYOUT_LIMITS.RIGHT_MAX, maxByCard, rightDrawerWidth),
      ),
    );
  }, [viewportWidth, effectiveCardWidth, rightDrawerWidth]);

  useEffect(() => {
    if (prevTargetPaneModeRef.current === targetPaneMode) return;
    const fromMode = visualPaneModeRef.current;
    prevTargetPaneModeRef.current = targetPaneMode;

    if (paneAnimTimerRef.current !== null) {
      window.clearTimeout(paneAnimTimerRef.current);
      paneAnimTimerRef.current = null;
    }
    if (paneRaf1Ref.current !== null) {
      window.cancelAnimationFrame(paneRaf1Ref.current);
      paneRaf1Ref.current = null;
    }

    if (fromMode === targetPaneMode) {
      if (targetPaneMode !== "left" && !rightPaneMountedRef.current) {
        setRightPaneMounted(true);
      }
      setIsPaneAnimating(false);
      setRightFullWidth(targetPaneMode === "expanded");
      setCenterWidthMode(targetPaneMode === "left" ? "left" : "right");
      setVisualPaneMode(targetPaneMode);
      return;
    }

    const scheduleSettle = (nextMode: PaneMode) => {
      paneAnimTimerRef.current = window.setTimeout(() => {
        paneAnimTimerRef.current = null;
        setIsPaneAnimating(false);
        setRightFullWidth(nextMode === "expanded");
        setCenterWidthMode(nextMode === "left" ? "left" : "right");
      }, PANE_ANIMATION_MS + 35);
    };

    // Phase 1 (Pre-Frame):
    // Always arm `isPaneAnimating(true)` BEFORE changing `visualPaneMode` so that:
    // - incoming layers clear `visibility: hidden` (`--idle-hidden`) while still off-screen,
    // - `--animating` (`transition` + `will-change: transform`) is committed on GPU layers first,
    // - any pre-slide width setup (`rightFullWidth` / `centerWidthMode`) settles in Frame 0.
    // This guarantees WebKit/WKWebView never drops Frame 1 or skips the CSS slide transition.
    if (targetPaneMode !== "left" && !rightPaneMountedRef.current) {
      setRightPaneMounted(true);
    }
    if (targetPaneMode === "expanded" && !rightFullWidthRef.current) {
      setRightFullWidth(true);
    }
    if (targetPaneMode === "right" && fromMode === "left") {
      if (effectiveRightWidth < effectiveLeftWidth) {
        setCenterWidthMode("right");
      }
    } else if (targetPaneMode === "left" && fromMode !== "left") {
      if (effectiveLeftWidth < effectiveRightWidth) {
        setCenterWidthMode("left");
      }
    }
    setIsPaneAnimating(true);

    // Phase 2 (Slide Frame):
    // Wait for Pre-Frame paint/compositor commit (double rAF; 120ms fallback only if tab is throttled)
    // before mutating `visualPaneMode` so only `transform`/`opacity` animate during the slide.
    let started = false;
    const startSlide = () => {
      if (started) return;
      started = true;
      if (paneRaf1Ref.current !== null) {
        window.cancelAnimationFrame(paneRaf1Ref.current);
        paneRaf1Ref.current = null;
      }
      if (paneAnimTimerRef.current !== null) {
        window.clearTimeout(paneAnimTimerRef.current);
        paneAnimTimerRef.current = null;
      }
      setVisualPaneMode(targetPaneMode);
      scheduleSettle(targetPaneMode);
    };

    paneRaf1Ref.current = window.requestAnimationFrame(() => {
      paneRaf1Ref.current = window.requestAnimationFrame(startSlide);
    });
    paneAnimTimerRef.current = window.setTimeout(startSlide, 120);
  }, [targetPaneMode, effectiveLeftWidth, effectiveRightWidth]);

  const clampLeftWidth = useCallback(
    (candidate: number, cw = effectiveCardWidth) => {
      const maxByCard = Math.max(LAYOUT_LIMITS.LEFT_MIN, cw - LAYOUT_LIMITS.CENTER_MIN);
      return Math.round(
        Math.max(LAYOUT_LIMITS.LEFT_MIN, Math.min(LAYOUT_LIMITS.LEFT_MAX, maxByCard, candidate)),
      );
    },
    [effectiveCardWidth],
  );

  const clampRightWidth = useCallback(
    (candidate: number, cw = effectiveCardWidth) => {
      const maxByCard = Math.max(LAYOUT_LIMITS.RIGHT_MIN, cw - LAYOUT_LIMITS.CENTER_MIN);
      return Math.round(
        Math.max(LAYOUT_LIMITS.RIGHT_MIN, Math.min(LAYOUT_LIMITS.RIGHT_MAX, maxByCard, candidate)),
      );
    },
    [effectiveCardWidth],
  );

  return {
    leftSidebarWidth,
    setLeftSidebarWidth,
    rightDrawerWidth,
    setRightDrawerWidth,
    rightDrawerExpanded,
    setRightDrawerExpanded,
    resizingPanel,
    setResizingPanel,
    viewportWidth,
    unifiedCardRef,
    dragStartWidthRef,
    hasDesktopLeft,
    effectiveCardWidth,
    effectiveLeftWidth,
    effectiveRightWidth,
    isRightExpanded,
    targetPaneMode,
    rightPaneMounted,
    visualPaneMode,
    rightFullWidth,
    centerWidthMode,
    isPaneAnimating,
    rightPaneBodyHibernated,
    clampLeftWidth,
    clampRightWidth,
  };
}
