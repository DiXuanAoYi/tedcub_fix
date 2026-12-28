import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, List, Star, X } from "lucide-react";
import type { ChatMessage } from "../api";
import { hasDeliverableMutation, hasInlineVisualBlock } from "../utils/deliverable-files";

export type JumpRailFilter = "all" | "mutation" | "deliverable" | "error" | "star";

interface TurnNode {
  index: number;
  messageId: string;
  anchorMessageId: string;
  title: string;
  replyPreview: string;
  hasMutation: boolean;
  hasDeliverable: boolean;
  hasError: boolean;
  starred: boolean;
  createdAt: string;
}

interface JumpRailProps {
  roomId: string;
  messages: ChatMessage[];
  scrollContainerRef: React.RefObject<HTMLElement | null>;
  isEn?: boolean;
}

function loadStarredIds(roomId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`tedcub_jump_stars_${roomId}`);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveStarredIds(roomId: string, set: Set<string>): void {
  try {
    window.localStorage.setItem(`tedcub_jump_stars_${roomId}`, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

const RAIL_COLLAPSED_KEY = "tedcub_jump_rail_collapsed";

function loadRailCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveRailCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    // ignore
  }
}

function compactText(raw: string, max = 52): string {
  const clean = (raw || "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** 在当前筛选结果里计算上一轮/下一轮的位置（-1 上一条，+1 下一条；支持首尾循环）。 */
export function computeJumpStepPos(
  filteredIndices: readonly number[],
  activeIdx: number,
  dir: -1 | 1,
): number | null {
  const count = filteredIndices.length;
  if (count === 0) return null;
  const exact = filteredIndices.indexOf(activeIdx);
  if (exact >= 0) {
    if (count === 1) return null;
    return (exact + dir + count) % count;
  }
  const firstAfter = filteredIndices.findIndex((idx) => idx > activeIdx);
  if (dir === 1) return firstAfter >= 0 ? firstAfter : 0;
  return firstAfter < 0 ? count - 1 : (firstAfter - 1 + count) % count;
}

/** 计算刻度条拖拽/点击对应的轮次索引，支持溢出滚动后的 scrollTop / scrollHeight 映射。 */
export function computeJumpScrubIndex(params: {
  clientY: number;
  rectTop: number;
  rectHeight: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  turnCount: number;
}): number {
  const { clientY, rectTop, rectHeight, scrollTop, scrollHeight, clientHeight, turnCount } = params;
  if (turnCount <= 1) return 0;
  const overflowing = scrollHeight > clientHeight + 1;
  const localY = Math.max(0, Math.min(Math.max(1, rectHeight), clientY - rectTop));
  const contentY = overflowing ? scrollTop + localY : localY;
  const totalHeight = Math.max(1, overflowing ? scrollHeight : rectHeight);
  const ratio = Math.max(0, Math.min(1, contentY / totalHeight));
  return Math.min(turnCount - 1, Math.round(ratio * (turnCount - 1)));
}

export const JumpRail = React.memo(function JumpRail({
  roomId,
  messages,
  scrollContainerRef,
  isEn = false,
}: JumpRailProps) {
  const [starredIds, setStarredIds] = useState<Set<string>>(() => loadStarredIds(roomId));
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => loadRailCollapsed());
  const [filter, setFilter] = useState<JumpRailFilter>("all");
  const trackRef = useRef<HTMLDivElement | null>(null);
  const tickRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const leaveTimerRef = useRef<number | null>(null);
  const unmountPreviewTimerRef = useRef<number | null>(null);

  const cancelLeaveClose = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const showHoverPreview = useCallback(
    (idx: number) => {
      cancelLeaveClose();
      if (unmountPreviewTimerRef.current !== null) {
        window.clearTimeout(unmountPreviewTimerRef.current);
        unmountPreviewTimerRef.current = null;
      }
      setHoverIdx(idx);
      setPreviewIdx(idx);
    },
    [cancelLeaveClose],
  );

  const closeHoverPreviewNow = useCallback(() => {
    cancelLeaveClose();
    setHoverIdx(null);
    if (unmountPreviewTimerRef.current !== null) {
      window.clearTimeout(unmountPreviewTimerRef.current);
    }
    unmountPreviewTimerRef.current = window.setTimeout(() => {
      unmountPreviewTimerRef.current = null;
      setPreviewIdx(null);
    }, 160);
  }, [cancelLeaveClose]);

  const scheduleHoverClose = useCallback(() => {
    cancelLeaveClose();
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      closeHoverPreviewNow();
    }, 180);
  }, [cancelLeaveClose, closeHoverPreviewNow]);

  const toggleCollapsed = useCallback(
    (next: boolean) => {
      setCollapsed(next);
      saveRailCollapsed(next);
      if (next) {
        closeHoverPreviewNow();
        setOutlineOpen(false);
      }
    },
    [closeHoverPreviewNow],
  );

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
      if (unmountPreviewTimerRef.current !== null) window.clearTimeout(unmountPreviewTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setStarredIds(loadStarredIds(roomId));
    setFilter("all");
  }, [roomId]);

  const turns = useMemo<TurnNode[]>(() => {
    const out: TurnNode[] = [];
    for (let i = 0; i < messages.length; i += 1) {
      const m = messages[i];
      if (m.role !== "user") continue;
      let hasMutation = false;
      let hasDeliverable = false;
      let hasError = false;
      let replyPreview = "";
      const anchorMessageId = m.id;
      for (let j = i + 1; j < messages.length && messages[j].role !== "user"; j += 1) {
        const a = messages[j];
        if (a.role !== "assistant") continue;
        if (!replyPreview && a.content) replyPreview = compactText(a.content, 64);
        if (Array.isArray(a.meta?.fileMutations) && a.meta!.fileMutations!.length > 0) {
          hasMutation = true;
          if (hasDeliverableMutation(a.meta!.fileMutations as Array<{ path?: unknown }>)) {
            hasDeliverable = true;
          }
        }
        if (hasInlineVisualBlock(a.content)) {
          hasDeliverable = true;
        }
        if (Boolean(a.meta?.aborted || a.meta?.timedOut || a.meta?.error)) {
          hasError = true;
        }
      }
      out.push({
        index: out.length,
        messageId: m.id,
        anchorMessageId,
        title: compactText(m.content || (isEn ? "(Attachment)" : "（附件消息）"), 48),
        replyPreview,
        hasMutation,
        hasDeliverable,
        hasError,
        starred: starredIds.has(m.id),
        createdAt: m.createdAt,
      });
    }
    return out;
  }, [messages, starredIds, isEn]);

  const filteredTurns = useMemo(() => {
    if (filter === "all") return turns;
    if (filter === "mutation") return turns.filter((t) => t.hasMutation);
    if (filter === "deliverable") return turns.filter((t) => t.hasDeliverable);
    if (filter === "error") return turns.filter((t) => t.hasError);
    return turns.filter((t) => t.starred);
  }, [turns, filter]);

  const scrollToTurn = useCallback(
    (turn: TurnNode, smooth = true) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const target = container.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(turn.anchorMessageId)}"]`,
      );
      if (target) {
        target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
        setActiveIdx(turn.index);
      }
    },
    [scrollContainerRef],
  );

  const toggleStar = useCallback(
    (messageId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      setStarredIds((prev) => {
        const next = new Set(prev);
        if (next.has(messageId)) next.delete(messageId);
        else next.add(messageId);
        saveStarredIds(roomId, next);
        return next;
      });
    },
    [roomId],
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || turns.length < 2) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const rect = el.getBoundingClientRect();
        const probeY = rect.top + rect.height * 0.28;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (const t of turns) {
          const node = el.querySelector<HTMLElement>(
            `[data-message-id="${CSS.escape(t.anchorMessageId)}"]`,
          );
          if (!node) continue;
          const dist = Math.abs(node.getBoundingClientRect().top - probeY);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = t.index;
          }
        }
        setActiveIdx(bestIdx);
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [scrollContainerRef, turns]);

  /** 在当前筛选结果里找上一轮/下一轮的位置（-1 上一条，+1 下一条；首尾循环）。 */
  const computeStepPos = useCallback(
    (dir: -1 | 1): number | null => {
      return computeJumpStepPos(
        filteredTurns.map((t) => t.index),
        activeIdx,
        dir,
      );
    },
    [filteredTurns, activeIdx],
  );

  const stepTurn = useCallback(
    (dir: -1 | 1) => {
      const pos = computeStepPos(dir);
      if (pos === null) return;
      scrollToTurn(filteredTurns[pos], true);
    },
    [computeStepPos, filteredTurns, scrollToTurn],
  );

  const canStepPrev = computeStepPos(-1) !== null;
  const canStepNext = computeStepPos(1) !== null;

  useEffect(() => {
    if (turns.length < 2) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      if (filteredTurns.length === 0) return;
      e.preventDefault();
      stepTurn(e.key === "ArrowUp" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [turns.length, filteredTurns.length, stepTurn]);

  useEffect(() => {
    if (collapsed || dragging) return;
    const activeTick = tickRefs.current[activeIdx];
    if (activeTick && typeof activeTick.scrollIntoView === "function") {
      activeTick.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [activeIdx, collapsed, dragging]);

  const scrubFromClientY = useCallback(
    (clientY: number) => {
      const track = trackRef.current;
      if (!track || turns.length === 0) return;
      const rect = track.getBoundingClientRect();
      if (track.scrollHeight > track.clientHeight + 1) {
        if (clientY < rect.top) {
          track.scrollTop = Math.max(0, track.scrollTop + (clientY - rect.top));
        } else if (clientY > rect.bottom) {
          track.scrollTop = Math.min(
            track.scrollHeight - track.clientHeight,
            track.scrollTop + (clientY - rect.bottom),
          );
        }
      }
      const idx = computeJumpScrubIndex({
        clientY,
        rectTop: rect.top,
        rectHeight: rect.height,
        scrollTop: track.scrollTop,
        scrollHeight: track.scrollHeight,
        clientHeight: track.clientHeight,
        turnCount: turns.length,
      });
      showHoverPreview(idx);
      scrollToTurn(turns[idx], false);
    },
    [turns, scrollToTurn, showHoverPreview],
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => scrubFromClientY(e.clientY);
    const onUp = () => setDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging, scrubFromClientY]);

  if (turns.length < 2) return null;

  const isPreviewOpen = hoverIdx !== null;
  const hoveredTurn = previewIdx !== null ? turns[previewIdx] ?? null : null;

  const filterChips: Array<{ id: JumpRailFilter; labelZh: string; labelEn: string; dotClass?: string; count: number }> = [
    { id: "all", labelZh: "全部", labelEn: "All", count: turns.length },
    { id: "mutation", labelZh: "文件改动", labelEn: "Files", dotClass: "bg-blue-500", count: turns.filter((t) => t.hasMutation).length },
    { id: "deliverable", labelZh: "交付成果", labelEn: "Outputs", dotClass: "bg-emerald-500", count: turns.filter((t) => t.hasDeliverable).length },
    { id: "error", labelZh: "报错中断", labelEn: "Errors", dotClass: "bg-rose-500", count: turns.filter((t) => t.hasError).length },
    { id: "star", labelZh: "星标", labelEn: "Starred", dotClass: "bg-amber-400", count: turns.filter((t) => t.starred).length },
  ];

  return (
    <>
      <div
        className="pointer-events-auto absolute right-2 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-end sm:flex"
        onMouseEnter={cancelLeaveClose}
        onMouseLeave={() => {
          if (!dragging && !collapsed) scheduleHoverClose();
        }}
      >
        <div className="relative flex max-h-[calc(100vh-140px)] flex-col items-center gap-1 rounded-full bg-white/80 px-1 py-1.5 shadow-2xs backdrop-blur-xs ring-1 ring-slate-200/80 select-none">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => toggleCollapsed(!collapsed)}
            title={
              collapsed
                ? isEn
                  ? "Expand jump rail"
                  : "展开刻度线"
                : isEn
                  ? "Collapse jump rail"
                  : "收起刻度线"
            }
            aria-label={
              collapsed
                ? isEn
                  ? "Expand jump rail"
                  : "展开刻度线"
                : isEn
                  ? "Collapse jump rail"
                  : "收起刻度线"
            }
            aria-expanded={!collapsed}
            className="flex h-5 w-5 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 active:scale-95"
          >
            {collapsed ? (
              <ChevronLeft className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          {!collapsed && (
            <>
              <div className="h-px w-3 bg-slate-200/80" />

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  closeHoverPreviewNow();
                  setOutlineOpen((v) => !v);
                }}
                title={isEn ? "Conversation Outline & Filters (Alt+↑/↓)" : "对话目录大纲与语义筛选（Alt+↑/↓ 快速跳转）"}
                aria-label={isEn ? "Conversation Outline" : "对话目录大纲"}
                className={`flex h-5 w-5 items-center justify-center rounded-full transition ${
                  outlineOpen
                    ? "bg-slate-900 text-white shadow-2xs"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <List className="h-3 w-3" />
              </button>

              <div className="h-px w-3 bg-slate-200/80" />

              <div
                ref={trackRef}
                data-no-scrollbar="true"
                style={{
                  maxHeight: "min(280px, 48vh)",
                  overflowY: "auto",
                  overflowX: "hidden",
                }}
                onWheel={(e) => {
                  e.stopPropagation();
                }}
                onPointerDown={(e) => {
                  setDragging(true);
                  scrubFromClientY(e.clientY);
                }}
                className={`jump-rail-track flex min-h-0 max-h-[280px] w-full cursor-ns-resize flex-col items-end gap-1 overflow-x-hidden overflow-y-auto overscroll-contain px-0.5 py-1 ${
                  turns.length > 18 ? "justify-start" : "justify-between"
                }`}
              >
                {turns.map((turn, idx) => {
                  const isActive = idx === activeIdx;
                  const dist = hoverIdx !== null ? Math.abs(idx - hoverIdx) : 99;
                  const widthPx =
                    dist === 0 ? 20 : dist === 1 ? 15 : dist === 2 ? 12 : isActive ? 15 : 9;
                  const barColor = turn.hasError
                    ? "bg-rose-500"
                    : turn.starred
                      ? "bg-amber-400"
                      : turn.hasDeliverable
                        ? "bg-emerald-500"
                        : turn.hasMutation
                          ? "bg-blue-500"
                          : isActive
                            ? "bg-slate-900"
                            : "bg-slate-300";
                  const dimmed =
                    filter !== "all" && !filteredTurns.some((f) => f.messageId === turn.messageId);
                  return (
                    <button
                      key={turn.messageId}
                      ref={(el) => {
                        tickRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => showHoverPreview(idx)}
                      onClick={(e) => {
                        e.stopPropagation();
                        scrollToTurn(turn, true);
                      }}
                      aria-label={`Jump to turn ${idx + 1}`}
                      className="flex h-2.5 shrink-0 items-center justify-end py-0.5"
                    >
                      <span
                        style={{ width: `${widthPx}px` }}
                        className={`block rounded-full transition-all duration-150 ${
                          isActive || dist === 0 ? "h-[3.5px]" : "h-[2px]"
                        } ${barColor} ${dimmed ? "opacity-25" : "opacity-90"}`}
                      />
                    </button>
                  );
                })}
              </div>

              <div className="h-px w-3 shrink-0 bg-slate-200/80" />

              <div className="flex shrink-0 flex-col items-center gap-0.5">
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => stepTurn(-1)}
                  disabled={!canStepPrev}
                  title={isEn ? "Previous turn (Alt+↑, loops)" : "上一轮（Alt+↑，首尾循环）"}
                  aria-label={isEn ? "Previous turn" : "上一轮"}
                  className={`flex h-5 w-5 items-center justify-center rounded-full transition ${
                    canStepPrev
                      ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900 active:scale-95"
                      : "cursor-not-allowed text-slate-300"
                  }`}
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => stepTurn(1)}
                  disabled={!canStepNext}
                  title={isEn ? "Next turn (Alt+↓, loops)" : "下一轮（Alt+↓，首尾循环）"}
                  aria-label={isEn ? "Next turn" : "下一轮"}
                  className={`flex h-5 w-5 items-center justify-center rounded-full transition ${
                    canStepNext
                      ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900 active:scale-95"
                      : "cursor-not-allowed text-slate-300"
                  }`}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>

              {hoveredTurn && (
                <>
                  <div
                    aria-hidden="true"
                    onMouseEnter={cancelLeaveClose}
                    className={`absolute inset-y-0 -left-3.5 w-4 ${
                      isPreviewOpen ? "pointer-events-auto" : "pointer-events-none"
                    }`}
                  />
                  <div
                    onMouseEnter={cancelLeaveClose}
                    className={`absolute right-[calc(100%-2px)] top-1/2 -translate-y-1/2 pr-2.5 transition-all duration-150 ease-out ${
                      isPreviewOpen
                        ? "pointer-events-auto translate-x-0 opacity-100"
                        : "pointer-events-none translate-x-1 opacity-0"
                    }`}
                  >
                    <div className="w-60 rounded-xl border border-slate-200 bg-white/95 p-2.5 shadow-lg backdrop-blur-xs">
                      <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400">
                        <span className="font-mono font-semibold text-slate-600">
                          #{hoveredTurn.index + 1} / {turns.length}
                        </span>
                        <div className="flex items-center gap-1">
                          {hoveredTurn.hasMutation && <span className="h-1.5 w-1.5 rounded-full bg-blue-500" title="文件改动" />}
                          {hoveredTurn.hasDeliverable && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="交付成果" />}
                          {hoveredTurn.hasError && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" title="报错中断" />}
                          <button
                            type="button"
                            onClick={(e) => toggleStar(hoveredTurn.messageId, e)}
                            className={`rounded p-0.5 ${hoveredTurn.starred ? "text-amber-500" : "text-slate-300 hover:text-amber-500"}`}
                          >
                            <Star className={`h-3 w-3 ${hoveredTurn.starred ? "fill-current" : ""}`} />
                          </button>
                        </div>
                      </div>
                      <div className="mt-1 text-[11.5px] font-semibold leading-snug text-slate-900">
                        {hoveredTurn.title}
                      </div>
                      {hoveredTurn.replyPreview && (
                        <div className="mt-1 line-clamp-2 text-[10.5px] leading-snug text-slate-500">
                          {hoveredTurn.replyPreview}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {!collapsed && outlineOpen && (
        <div className="absolute right-11 top-16 z-30 flex max-h-[70%] w-72 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <span className="text-[12px] font-semibold text-slate-900">
              {isEn ? "Conversation Outline" : "对话目录大纲"}
            </span>
            <button
              type="button"
              onClick={() => setOutlineOpen(false)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1 border-b border-slate-100 bg-slate-50/70 px-2.5 py-2">
            {filterChips.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilter(chip.id)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition ${
                    active
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {chip.dotClass && <span className={`h-1.5 w-1.5 rounded-full ${chip.dotClass}`} />}
                  <span>{isEn ? chip.labelEn : chip.labelZh}</span>
                  <span className={`font-mono text-[9.5px] ${active ? "text-slate-300" : "text-slate-400"}`}>
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {filteredTurns.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-slate-400">
                {isEn ? "No matching turns" : "当前筛选下暂无对应轮次"}
              </div>
            ) : (
              filteredTurns.map((turn) => {
                const isCurrent = turn.index === activeIdx;
                return (
                  <div
                    key={turn.messageId}
                    onClick={() => scrollToTurn(turn, true)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") scrollToTurn(turn, true);
                    }}
                    className={`flex cursor-pointer items-start justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left transition ${
                      isCurrent
                        ? "border-blue-300 bg-blue-50/70"
                        : "border-transparent hover:border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span className="font-mono font-semibold text-slate-600">#{turn.index + 1}</span>
                        {turn.hasMutation && <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />}
                        {turn.hasDeliverable && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                        {turn.hasError && <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />}
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] font-medium text-slate-800">
                        {turn.title}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => toggleStar(turn.messageId, e)}
                      className={`mt-0.5 shrink-0 rounded p-0.5 ${
                        turn.starred ? "text-amber-500" : "text-slate-300 hover:text-amber-500"
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${turn.starred ? "fill-current" : ""}`} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </>
  );
});
