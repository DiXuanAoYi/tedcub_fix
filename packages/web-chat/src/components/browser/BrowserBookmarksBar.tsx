import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Globe,
  KeyRound,
  Star,
} from "lucide-react";
import type { BrowserBookmarkRecord } from "../../utils/browser-bookmarks";
import { extractFaviconUrl } from "../../utils/browser-tabs";
import { useHoverIntentPopover } from "./useHoverIntentPopover";

export interface BrowserBookmarksBarProps {
  isEn: boolean;
  isNativeEngine: boolean;
  incognito: boolean;
  bookmarks: BrowserBookmarkRecord[];
  currentUrl: string;
  isBlankTab: boolean;
  currentDomain: string | null;
  currentDomainCookieCount: number;
  toast?: { text: string; tone?: "ok" | "error" | "info" } | null;
  onDismissToast?: () => void;
  onNavigate: (url: string) => void;
  onOpenNewTab: (url: string) => void;
  onReorderBookmark?: (fromId: string, toId: string) => void;
  onOpenBookmarksManager: () => void;
  onOpenCookiePanel: () => void;
  onOverflowOpenChange?: (open: boolean) => void;
}

function BookmarkChipFavicon({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const fav = extractFaviconUrl(url);
  if (!fav || failed) {
    return <Globe className="h-3 w-3 shrink-0 text-slate-400" />;
  }
  return (
    <img
      src={fav}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-3 w-3 shrink-0 rounded-[2px] object-contain"
    />
  );
}

export function BrowserBookmarksBar({
  isEn,
  isNativeEngine,
  incognito,
  bookmarks,
  currentUrl,
  isBlankTab,
  currentDomain,
  currentDomainCookieCount,
  toast,
  onDismissToast,
  onNavigate,
  onOpenNewTab,
  onReorderBookmark,
  onOpenBookmarksManager,
  onOpenCookiePanel,
  onOverflowOpenChange,
}: BrowserBookmarksBarProps) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hoverRafRef = useRef<number>(0);

  const [visibleCount, setVisibleCount] = useState<number>(bookmarks.length);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [showAllInPopover, setShowAllInPopover] = useState(false);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const hoverIntent = useHoverIntentPopover(
    overflowOpen,
    () => setOverflowOpen(false),
    190,
  );

  const stopHoverScroll = useCallback(() => {
    if (hoverRafRef.current) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = 0;
    }
  }, []);

  useEffect(() => {
    onOverflowOpenChange?.(overflowOpen);
    if (!overflowOpen) stopHoverScroll();
  }, [overflowOpen, onOverflowOpenChange, stopHoverScroll]);

  useEffect(() => {
    return () => {
      stopHoverScroll();
      onOverflowOpenChange?.(false);
    };
  }, [onOverflowOpenChange, stopHoverScroll]);

  useEffect(() => {
    if (!overflowOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (popoverWrapRef.current && !popoverWrapRef.current.contains(e.target as Node)) {
        setOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOverflowOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [overflowOpen]);

  // Measure how many single-line bookmark chips fit cleanly without clipping.
  const measureOverflow = useCallback(() => {
    const container = stripRef.current;
    if (!container) return;
    const maxW = container.clientWidth;
    if (maxW <= 0) {
      setVisibleCount(0);
      return;
    }
    const children = Array.from(container.children) as HTMLElement[];
    let fit = 0;
    for (let i = 0; i < children.length; i += 1) {
      const el = children[i];
      const rightEdge = el.offsetLeft - container.offsetLeft + el.offsetWidth;
      if (rightEdge <= maxW + 1) {
        fit = i + 1;
      } else {
        break;
      }
    }
    setVisibleCount(fit);
  }, []);

  useLayoutEffect(() => {
    measureOverflow();
  }, [bookmarks, measureOverflow]);

  useEffect(() => {
    const container = stripRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureOverflow());
    ro.observe(container);
    return () => ro.disconnect();
  }, [measureOverflow]);

  const overflowBookmarks = bookmarks.slice(visibleCount);
  const popoverItems =
    !showAllInPopover && overflowBookmarks.length > 0 ? overflowBookmarks : bookmarks;

  const updateScrollFlags = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      setCanScrollUp(false);
      setCanScrollDown(false);
      return;
    }
    const nextUp = el.scrollTop > 1;
    const nextDown = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setCanScrollUp((prev) => (prev === nextUp ? prev : nextUp));
    setCanScrollDown((prev) => (prev === nextDown ? prev : nextDown));
  }, []);

  useLayoutEffect(() => {
    if (!overflowOpen) return;
    updateScrollFlags();
    const raf = requestAnimationFrame(updateScrollFlags);
    return () => cancelAnimationFrame(raf);
  }, [overflowOpen, popoverItems.length, showAllInPopover, updateScrollFlags]);

  useEffect(() => {
    if (!overflowOpen) return;
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => updateScrollFlags();
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollFlags) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
  }, [overflowOpen, updateScrollFlags]);

  const startHoverScroll = useCallback(
    (direction: -1 | 1) => {
      stopHoverScroll();
      const step = () => {
        const el = scrollRef.current;
        if (!el) {
          stopHoverScroll();
          return;
        }
        el.scrollTop += direction * 7;
        updateScrollFlags();
        const atLimit =
          direction === -1
            ? el.scrollTop <= 0
            : el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        if (atLimit) {
          stopHoverScroll();
          return;
        }
        hoverRafRef.current = requestAnimationFrame(step);
      };
      hoverRafRef.current = requestAnimationFrame(step);
    },
    [stopHoverScroll, updateScrollFlags],
  );

  const showLoginHint = (() => {
    if (!isNativeEngine || isBlankTab || !currentDomain) return null;
    if (currentDomainCookieCount > 0) return null;
    if (
      currentDomain === "x.com" ||
      currentDomain.endsWith(".x.com") ||
      currentDomain === "twitter.com"
    ) {
      return {
        labelZh: "未检测到 X 登录 Cookie",
        labelEn: "X login cookie missing",
        loginUrl: "https://x.com/i/flow/login",
      };
    }
    if (currentDomain === "github.com" || currentDomain.endsWith(".github.com")) {
      return {
        labelZh: "未检测到 GitHub 登录 Cookie",
        labelEn: "GitHub login cookie missing",
        loginUrl: "https://github.com/login",
      };
    }
    return null;
  })();

  return (
    <div
      className={`relative z-15 flex h-[30px] shrink-0 items-center gap-1.5 border-b px-2.5 text-[11px] ${
        incognito
          ? "border-slate-700 bg-slate-800/95 text-slate-200"
          : "border-slate-200/75 bg-slate-50/95 text-slate-600"
      }`}
    >
      {/* Left compact Bookmarks Manager trigger */}
      <button
        type="button"
        onClick={onOpenBookmarksManager}
        title={isEn ? "Open Bookmarks Manager" : "打开收藏管理器"}
        className={`inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition ${
          incognito
            ? "text-slate-300 hover:bg-slate-700 hover:text-amber-300"
            : "text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
        }`}
      >
        <Bookmark className="h-3 w-3 text-amber-500" />
        <span className="hidden sm:inline">{isEn ? "Bookmarks" : "收藏"}</span>
      </button>

      {/* Single-line auto-overflowing bookmarks strip */}
      {bookmarks.length === 0 ? (
        <div className="flex min-w-0 flex-1 items-center gap-1 truncate text-[10.5px] text-slate-400">
          <Star className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {isEn
              ? "Click ★ in the address bar to pin bookmarks here"
              : "点击地址栏 ★ 即可将常用网页添加到收藏栏"}
          </span>
        </div>
      ) : (
        <div
          ref={stripRef}
          className="relative flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden"
        >
          {bookmarks.map((b, idx) => {
            const isOverflow = idx >= visibleCount;
            const isActiveUrl =
              !isBlankTab && currentUrl && b.url.replace(/\/$/, "") === currentUrl.replace(/\/$/, "");
            const isDragTarget = dragOverId === b.id;
            return (
              <button
                key={b.id}
                type="button"
                draggable={!isOverflow}
                tabIndex={isOverflow ? -1 : 0}
                aria-hidden={isOverflow}
                title={`${b.title || b.url}\n${b.url}\n${isEn ? "Click: open in current tab · Ctrl+Click: open in background tab · Drag to tab bar or reorder" : "点击在当前页打开 · Ctrl+点击在下一位置后台打开 · 可拖动至标签栏或调换顺序"}`}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) {
                    onOpenNewTab(b.url);
                  } else {
                    onNavigate(b.url);
                  }
                }}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenNewTab(b.url);
                  }
                }}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/uri-list", b.url);
                  e.dataTransfer.setData("text/plain", b.url);
                  e.dataTransfer.setData("application/x-tedcub-bookmark-id", b.id);
                  e.dataTransfer.effectAllowed = "copyMove";
                }}
                onDragOver={(e) => {
                  if (isOverflow) return;
                  if (e.dataTransfer.types.includes("application/x-tedcub-bookmark-id")) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverId !== b.id) setDragOverId(b.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverId === b.id) setDragOverId(null);
                }}
                onDrop={(e) => {
                  const fromId = e.dataTransfer.getData("application/x-tedcub-bookmark-id");
                  setDragOverId(null);
                  if (fromId && fromId !== b.id) {
                    e.preventDefault();
                    onReorderBookmark?.(fromId, b.id);
                  }
                }}
                className={`inline-flex h-[22px] max-w-[144px] shrink-0 items-center gap-1.5 rounded-md border px-2 text-[10.5px] transition ${
                  isOverflow ? "pointer-events-none invisible" : ""
                } ${
                  isDragTarget
                    ? "ring-2 ring-amber-400"
                    : ""
                } ${
                  isActiveUrl
                    ? incognito
                      ? "border-amber-400/50 bg-slate-700 font-medium text-amber-200"
                      : "border-amber-300 bg-amber-50 font-medium text-amber-900"
                    : incognito
                      ? "border-transparent text-slate-200 hover:border-slate-600 hover:bg-slate-700/80"
                      : "border-transparent text-slate-700 hover:border-slate-200 hover:bg-white hover:text-slate-950"
                }`}
              >
                <BookmarkChipFavicon url={b.url} />
                <span className="truncate">{b.title || b.url}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Right-aligned compact Cookie hint + Toast + `>` Overflow button */}
      <div className="flex shrink-0 items-center gap-1.5">
        {showLoginHint && (
          <div className="flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
            <KeyRound className="h-2.5 w-2.5 shrink-0 text-amber-600" />
            <span className="hidden md:inline">
              {isEn ? showLoginHint.labelEn : showLoginHint.labelZh}
            </span>
            <button
              type="button"
              onClick={onOpenCookiePanel}
              className="font-semibold underline underline-offset-2 hover:text-amber-950"
            >
              {isEn ? "Cookie" : "导入Cookie"}
            </button>
            <button
              type="button"
              onClick={() => onNavigate(showLoginHint.loginUrl)}
              className="font-semibold underline underline-offset-2 hover:text-amber-950"
            >
              {isEn ? "Login" : "登录"}
            </button>
          </div>
        )}

        {toast && (
          <button
            type="button"
            onClick={onDismissToast}
            title={toast.text}
            className={`max-w-[260px] truncate rounded-md px-2 py-0.5 text-[10px] font-medium shadow-2xs transition ${
              toast.tone === "error"
                ? "bg-rose-600 text-white"
                : toast.tone === "info"
                  ? "bg-indigo-600 text-white"
                  : "bg-emerald-600 text-white"
            }`}
          >
            {toast.text}
          </button>
        )}

        {bookmarks.length > 0 && (
          <div
            className="relative"
            ref={popoverWrapRef}
            onMouseEnter={hoverIntent.onMouseEnter}
            onMouseLeave={hoverIntent.onMouseLeave}
          >
            <button
              type="button"
              onClick={() => setOverflowOpen((v) => !v)}
              aria-expanded={overflowOpen}
              title={
                overflowBookmarks.length > 0
                  ? isEn
                    ? `Show ${overflowBookmarks.length} more bookmark(s)`
                    : `展开剩余 ${overflowBookmarks.length} 条 / 全部收藏`
                  : isEn
                    ? "Browse all bookmarks"
                    : "浏览全部收藏"
              }
              className={`inline-flex h-[22px] items-center gap-0.5 rounded-md border px-1.5 text-[10.5px] font-semibold transition ${
                overflowOpen
                  ? incognito
                    ? "border-amber-400/70 bg-slate-700 text-amber-200"
                    : "border-amber-300 bg-amber-50 text-amber-800"
                  : incognito
                    ? "border-slate-600 bg-slate-700/70 text-slate-200 hover:bg-slate-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-950"
              }`}
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform ${overflowOpen ? "rotate-90" : ""}`}
              />
              {overflowBookmarks.length > 0 && (
                <span className="font-mono text-[9.5px]">{overflowBookmarks.length}</span>
              )}
            </button>

            {overflowOpen && (
              <div className="absolute right-0 top-full z-50 pt-1.5">
              <div
                role="dialog"
                data-tedcub-cutout="true"
                aria-label={isEn ? "Overflow bookmarks" : "收藏快速列表"}
                className={`flex w-[280px] flex-col overflow-hidden rounded-xl border shadow-xl ${
                  incognito
                    ? "border-slate-700 bg-slate-800 text-slate-100"
                    : "border-[var(--tc-border)] bg-[var(--tc-surface-elevated)] text-[var(--tc-ink)]"
                }`}
              >
                <div
                  className={`flex items-center justify-between border-b px-2.5 py-1.5 text-[10.5px] ${
                    incognito ? "border-slate-700 bg-slate-900/50" : "border-slate-100 bg-slate-50/70"
                  }`}
                >
                  <span className="font-semibold">
                    {!showAllInPopover && overflowBookmarks.length > 0
                      ? isEn
                        ? `More Bookmarks (${overflowBookmarks.length})`
                        : `更多收藏 (${overflowBookmarks.length})`
                      : isEn
                        ? `All Bookmarks (${bookmarks.length})`
                        : `全部收藏 (${bookmarks.length})`}
                  </span>
                  <div className="flex items-center gap-1">
                    {overflowBookmarks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowAllInPopover((v) => !v)}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                          incognito
                            ? "bg-slate-700 text-slate-200 hover:bg-slate-600"
                            : "bg-slate-200/70 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {showAllInPopover
                          ? isEn
                            ? "Overflow"
                            : "仅溢出"
                          : isEn
                            ? "All"
                            : "全部"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setOverflowOpen(false);
                        onOpenBookmarksManager();
                      }}
                      className="text-[10px] font-medium text-amber-600 hover:underline"
                    >
                      {isEn ? "Manage" : "管理"}
                    </button>
                  </div>
                </div>

                <div className="relative flex flex-col">
                  {canScrollUp && (
                    <button
                      type="button"
                      aria-label={isEn ? "Scroll bookmarks up" : "向上快速滚动收藏"}
                      onMouseEnter={() => startHoverScroll(-1)}
                      onMouseLeave={stopHoverScroll}
                      onClick={() => {
                        if (scrollRef.current) {
                          scrollRef.current.scrollTop -= 72;
                          updateScrollFlags();
                        }
                      }}
                      className={`flex h-5 w-full shrink-0 cursor-ns-resize items-center justify-center border-b text-[10px] transition ${
                        incognito
                          ? "border-slate-700 bg-slate-900/90 text-amber-300 hover:bg-slate-700"
                          : "border-slate-100 bg-slate-50/95 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                      }`}
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                  )}

                  <div
                    ref={scrollRef}
                    onScroll={updateScrollFlags}
                    className="max-h-[240px] overflow-y-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {popoverItems.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        draggable
                        title={`${b.title || b.url}\n${b.url}\n${isEn ? "Click: open in current tab · Ctrl+Click: open in background tab" : "点击在当前页打开 · Ctrl+点击在下一位置后台打开"}`}
                        onClick={(e) => {
                          setOverflowOpen(false);
                          if (e.ctrlKey || e.metaKey) {
                            onOpenNewTab(b.url);
                          } else {
                            onNavigate(b.url);
                          }
                        }}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            setOverflowOpen(false);
                            onOpenNewTab(b.url);
                          }
                        }}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/uri-list", b.url);
                          e.dataTransfer.setData("text/plain", b.url);
                          e.dataTransfer.setData("application/x-tedcub-bookmark-id", b.id);
                          e.dataTransfer.effectAllowed = "copyMove";
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                          incognito ? "hover:bg-slate-700/80" : "hover:bg-slate-100"
                        }`}
                      >
                        <BookmarkChipFavicon url={b.url} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] font-medium">
                            {b.title || b.url}
                          </div>
                          <div className="truncate font-mono text-[9.5px] text-slate-400">
                            {b.url}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>

                  {canScrollDown && (
                    <button
                      type="button"
                      aria-label={isEn ? "Scroll bookmarks down" : "向下快速滚动收藏"}
                      onMouseEnter={() => startHoverScroll(1)}
                      onMouseLeave={stopHoverScroll}
                      onClick={() => {
                        if (scrollRef.current) {
                          scrollRef.current.scrollTop += 72;
                          updateScrollFlags();
                        }
                      }}
                      className={`flex h-5 w-full shrink-0 cursor-ns-resize items-center justify-center border-t text-[10px] transition ${
                        incognito
                          ? "border-slate-700 bg-slate-900/90 text-amber-300 hover:bg-slate-700"
                          : "border-slate-100 bg-slate-50/95 text-slate-500 hover:bg-amber-50 hover:text-amber-700"
                      }`}
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
