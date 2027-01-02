import React, { useEffect, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Loader2, Minimize2 } from "lucide-react";
import {
  formatContextUsagePercent,
  formatTokenCount,
  type ContextUsageInfo,
} from "../utils/composer-assists";
import {
  CONTEXT_USAGE_BLOCK_META,
  CONTEXT_USAGE_BLOCK_ORDER,
  type ContextUsageBlockKey,
  type ContextUsageDetail,
} from "../utils/context-usage";

const SCALE_STORAGE_KEY = "tedcub.contextUsage.scaleMode.v2";

function loadScaleMode(): "soft" | "window" {
  try {
    const v = window.localStorage.getItem(SCALE_STORAGE_KEY);
    return v === "soft" ? "soft" : "window";
  } catch {
    return "window";
  }
}

interface BlockTip {
  key: ContextUsageBlockKey;
  label: string;
  tokens: number;
  share: number;
}

/** Stacked bar: each prompt block is a segment; optional amber tick marks the soft rollover limit. */
function StackedBar({
  blocks,
  totalTokens,
  scaleMax,
  tickValue,
  height = 10,
  dimmed = false,
  measured = false,
  onHover,
}: {
  blocks: BlockTip[];
  totalTokens: number;
  scaleMax: number;
  tickValue?: number | null;
  height?: number;
  dimmed?: boolean;
  measured?: boolean;
  onHover?: (tip: BlockTip | null, centerPercent?: number) => void;
}) {
  const safeMax = Math.max(1, scaleMax, totalTokens);
  const hasVisibleBlocks = blocks.some((b) => b.tokens > 0);
  let acc = 0;
  return (
    <div
      className="relative w-full overflow-hidden rounded-full bg-slate-100"
      style={{ height, opacity: dimmed ? 0.55 : 1 }}
    >
      {hasVisibleBlocks ? (
        blocks.map((b) => {
          if (b.tokens <= 0) return null;
          const left = (acc / safeMax) * 100;
          const width = (b.tokens / safeMax) * 100;
          acc += b.tokens;
          return (
            <span
              key={b.key}
              className="absolute inset-y-0 cursor-default"
              style={{
                left: `${left.toFixed(3)}%`,
                width: `${Math.max(width, 0.4).toFixed(3)}%`,
                background: CONTEXT_USAGE_BLOCK_META[b.key].color,
              }}
              onMouseEnter={() => onHover?.(b, left + width / 2)}
              onMouseLeave={() => onHover?.(null)}
            />
          );
        })
      ) : measured && totalTokens > 0 ? (
        <span
          className="absolute inset-y-0 left-0 rounded-full bg-blue-500"
          style={{
            width: `${Math.min(100, Math.max(0.8, (totalTokens / safeMax) * 100)).toFixed(3)}%`,
          }}
        />
      ) : null}
      {typeof tickValue === "number" && tickValue > 0 && tickValue < safeMax && (
        <span
          className="pointer-events-none absolute -top-px -bottom-px w-px bg-amber-500"
          style={{ left: `${((tickValue / safeMax) * 100).toFixed(3)}%` }}
        />
      )}
    </div>
  );
}

function Sparkline({ detail, isZh }: { detail: ContextUsageDetail; isZh: boolean }) {
  const series = detail.series.map((s) => s.windowTokens);
  const limit = detail.softLimit;
  if (series.length === 0) {
    return (
      <div className="py-3 text-[11px] text-slate-400">
        {isZh
          ? "新段还没跑过回合 —— 下一轮结束后这里出现第一条实测占用。"
          : "No measured turns in this segment yet — the first point will appear after the next turn."}
      </div>
    );
  }
  const w = 360;
  const h = 48;
  const padX = 3;
  const padY = 6;
  const maxY = Math.max(limit, ...series) * 1.04 || 1;
  const n = series.length;
  const pts: [number, number][] = series.map((v, i) => [
    padX + (n === 1 ? (w - 2 * padX) / 2 : (i * (w - 2 * padX)) / (n - 1)),
    h - padY - (v / maxY) * (h - 2 * padY),
  ]);
  const line = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area =
    `M${pts[0][0].toFixed(1)},${(h - padY).toFixed(1)} ` +
    pts.map((p) => `L${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ") +
    ` L${pts[n - 1][0].toFixed(1)},${(h - padY).toFixed(1)} Z`;
  const ySoft = h - padY - (Math.min(limit, maxY) / maxY) * (h - 2 * padY);
  const last = pts[n - 1];
  return (
    <div className="relative mt-1 h-12">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true" className="block h-12 w-full">
        <path d={area} fill="rgba(37,99,235,.08)" />
        <line
          x1="0"
          x2={w}
          y1={ySoft.toFixed(1)}
          y2={ySoft.toFixed(1)}
          stroke="#f59e0b"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        {n > 1 && (
          <polyline
            points={line}
            fill="none"
            stroke="#2563eb"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        <circle cx={last[0].toFixed(1)} cy={last[1].toFixed(1)} r="2.8" fill="#2563eb" />
      </svg>
      <span className="absolute right-0 top-0 text-[9.5px] text-amber-700">
        {isZh ? "切段" : "Soft"} {formatTokenCount(limit)}
      </span>
    </div>
  );
}

function DetailFallback({ usage, isZh }: { usage: ContextUsageInfo; isZh: boolean }) {
  // API unreachable / old server: keep the previous estimated readout so the pill never dead-ends.
  const pctLabel = formatContextUsagePercent(usage.ratio);
  const remaining = Math.max(0, usage.limit - usage.used);
  return (
    <>
      <div className="mt-2 text-[11px] leading-snug text-slate-500">
        {isZh
          ? "暂时拿不到实测数据（接口未响应），当前显示的是按本段消息估算的值。"
          : "Live measurement unavailable (API did not respond). Showing estimates from the segment's messages."}
      </div>
      <dl className="mt-2.5 space-y-1 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-slate-500">{isZh ? "本段估算" : "Current segment"}</dt>
          <dd className="font-medium tabular-nums text-slate-800">{formatTokenCount(usage.used)} tokens</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-slate-500">{isZh ? "软上限（自动接力阈值）" : "Soft limit"}</dt>
          <dd className="font-medium tabular-nums text-slate-800">{formatTokenCount(usage.limit)} tokens</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-slate-500">{isZh ? "本段剩余" : "Remaining"}</dt>
          <dd className="font-medium tabular-nums text-slate-800">{formatTokenCount(remaining)} tokens</dd>
        </div>
      </dl>
      <div className="mt-2 text-[10px] text-slate-400">{isZh ? "当前占比" : "Usage"} {pctLabel}</div>
    </>
  );
}

export function ContextUsagePill({
  usage,
  isZh,
  open,
  onOpenChange,
  onCompact,
  compacting = false,
  compactDisabled = false,
  sending = false,
  onOpenDetail,
}: {
  usage: ContextUsageInfo | null;
  isZh: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompact?: () => void;
  compacting?: boolean;
  compactDisabled?: boolean;
  /** A turn is currently running (streaming): shows the pulse and disables compact. */
  sending?: boolean;
  /** Open the full right-side drawer (details: threshold slider, per-turn table, previous segment). */
  onOpenDetail?: () => void;
}) {
  const [scaleMode, setScaleMode] = useState<"soft" | "window">(() => loadScaleMode());
  const [expanded, setExpanded] = useState<Set<ContextUsageBlockKey>>(() => new Set());
  const [copied, setCopied] = useState(false);
  const [hover, setHover] = useState<{ tip: BlockTip; percent: number } | null>(null);
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SCALE_STORAGE_KEY, scaleMode);
    } catch {
      // ignore
    }
  }, [scaleMode]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    };
  }, []);

  const detail = usage?.detail;
  const pctLabel = usage ? formatContextUsagePercent(usage.ratio) : "";

  const view = useMemo(() => {
    if (!usage || !detail) return null;
    const windowSize = detail.window || 0;
    const used = usage.used;
    const effectiveScale: "soft" | "window" = scaleMode === "window" && windowSize > 0 ? "window" : "soft";
    const scaleMax = effectiveScale === "window" ? Math.max(windowSize, used) : Math.max(detail.softLimit, used);
    const blocks: BlockTip[] = detail.blocks.map((b) => ({
      key: b.key,
      label: isZh ? CONTEXT_USAGE_BLOCK_META[b.key].nameZh : CONTEXT_USAGE_BLOCK_META[b.key].nameEn,
      tokens: b.tokens,
      share: b.share,
    }));
    const toneColor =
      usage.tone === "danger" ? "text-rose-700" : usage.tone === "warn" ? "text-amber-700" : "text-slate-900";
    const remainingSoft = Math.max(0, detail.softLimit - used);
    const remainingWin = windowSize > 0 ? Math.max(0, windowSize - used) : null;
    return { effectiveScale, scaleMax, blocks, toneColor, remainingSoft, remainingWin };
  }, [usage, detail, scaleMode, isZh]);

  // ---- health line (cache hit / pace / fresh / live) ----
  const health = useMemo(() => {
    if (!usage || !detail) return null;
    const remain = Math.max(0, detail.softLimit - usage.used);
    if (sending) {
      return {
        color: "#2563eb",
        text: isZh
          ? "本轮流式中：真实占用随步骤上升，本轮结束前不能开新段。"
          : "A turn is running: real occupancy climbs with each step and a new segment cannot start until it finishes.",
      };
    }
    if (!detail.measured) {
      return {
        color: "#64748b",
        text: isZh
          ? "本段尚无实测用量：不按字数猜数，下一轮模型返回后自动显示真实上下文占用。"
          : "No provider measurement yet: showing actual usage only — will populate after the next turn.",
      };
    }
    const hit = detail.cacheHit !== null ? Math.round(detail.cacheHit * 100) : null;
    const hitPrefixZh = hit !== null ? `缓存命中 ${hit}% · ` : "";
    const hitPrefixEn = hit !== null ? `Cache hit ${hit}% · ` : "";
    if (detail.pacePerTurn && detail.pacePerTurn > 0 && detail.remainingTurns !== null) {
      if (detail.remainingTurns <= 2) {
        return {
          color: "#e11d48",
          text: isZh
            ? `${hitPrefixZh}近 4 轮 +${formatTokenCount(detail.pacePerTurn)}/轮，约 ${Math.max(1, detail.remainingTurns)} 轮后触发自动切段；在任务间隙手动开新段最省。`
            : `${hitPrefixEn}+${formatTokenCount(detail.pacePerTurn)}/turn over the last 4 turns — auto rollover in ~${Math.max(1, detail.remainingTurns)} turns. Start a new segment between tasks while it costs nothing.`,
        };
      }
      return {
        color: "#10b981",
        text: isZh
          ? `${hit !== null ? `KV 前缀稳定 · ${hitPrefixZh}` : ""}近 4 轮 +${formatTokenCount(detail.pacePerTurn)}/轮，按此节奏还能聊约 ${detail.remainingTurns} 轮。`
          : `${hit !== null ? `KV prefix stable · ${hitPrefixEn}` : ""}+${formatTokenCount(detail.pacePerTurn)}/turn over the last 4 turns — about ${detail.remainingTurns} turns left at this pace.`,
      };
    }
    if (hit !== null) {
      return {
        color: "#10b981",
        text: isZh
          ? `KV 前缀稳定 · 缓存命中 ${hit}%。`
          : `KV prefix stable · cache hit ${hit}%.`,
      };
    }
    return null;
  }, [usage, detail, sending, isZh]);

  if (!usage) return null;

  const compactBusy = compacting || compactDisabled || sending;

  const handleCopy = () => {
    const payload = {
      roomId: detail?.roomId,
      segmentId: detail?.segmentId,
      model: detail?.model || usage.model,
      used: usage.used,
      measured: detail?.measured ?? false,
      softLimit: usage.limit,
      window: usage.window ?? null,
      ratio: Number(usage.ratio.toFixed(4)),
      blocks: detail?.blocks.map((b) => ({
        key: b.key,
        chars: b.chars,
        tokens: b.tokens,
        share: Number(b.share.toFixed(4)),
        predicted: b.predicted,
      })),
      series: detail?.series.map((s) => ({
        turn: s.turn,
        timestamp: s.timestamp,
        windowTokens: s.windowTokens,
        deltaTokens: s.deltaTokens,
        cacheHit: s.cacheHit,
        outputTokens: s.outputTokens,
      })),
      previousSegment: detail?.previousSegment ?? null,
      charsPerToken: detail?.charsPerToken ?? null,
      capturedAt: new Date().toISOString(),
    };
    try {
      void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    } catch {
      // ignore
    }
    setCopied(true);
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={
            detail && !detail.measured
              ? isZh
                ? `上下文用量：尚无实测${usage.window ? ` · 模型窗口 ${formatTokenCount(usage.window)}` : ""}（点击查看详情）`
                : `Context usage: not measured yet${usage.window ? ` · window ${formatTokenCount(usage.window)}` : ""} (click for details)`
              : isZh
                ? `上下文实测 ${formatTokenCount(usage.used)}${usage.window ? ` / ${formatTokenCount(usage.window)} (${pctLabel})` : ""} · 切段软上限 ${formatTokenCount(usage.limit)}（点击看构成与趋势）`
                : `Context measured ${formatTokenCount(usage.used)}${usage.window ? ` / ${formatTokenCount(usage.window)} (${pctLabel})` : ""} · soft limit ${formatTokenCount(usage.limit)} (click for details)`
          }
          aria-label={isZh ? "上下文用量" : "Context usage"}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11.5px] font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          {detail ? (
            <span className="inline-block w-14 shrink-0" style={{ opacity: detail.measured ? 1 : 0.55 }}>
              <StackedBar
                blocks={view?.blocks ?? []}
                totalTokens={usage.used}
                scaleMax={view?.scaleMax ?? Math.max(usage.limit, usage.used)}
                tickValue={
                  view?.effectiveScale === "window" && detail.window && detail.softLimit < detail.window
                    ? detail.softLimit
                    : null
                }
                height={6}
                measured={detail.measured}
              />
            </span>
          ) : (
            <span className="relative inline-block h-1.5 w-10 overflow-hidden rounded-full bg-slate-200/80">
              <span
                className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ${
                  usage.tone === "danger" ? "bg-rose-500" : usage.tone === "warn" ? "bg-amber-500" : "bg-emerald-500"
                }`}
                style={{ width: `${Math.max(4, Math.min(100, Math.round(usage.ratio * 100)))}%` }}
              />
            </span>
          )}
          <span
            className={`tabular-nums ${
              detail && !detail.measured
                ? "text-slate-400"
                : usage.tone === "danger"
                  ? "text-rose-700"
                  : usage.tone === "warn"
                    ? "text-amber-700"
                    : "text-slate-600"
            }`}
          >
            {detail && !detail.measured ? "—" : formatTokenCount(usage.used)}
            {usage.window ? (
              <span className="font-normal text-slate-400"> / {formatTokenCount(usage.window)}</span>
            ) : null}
          </span>
          {sending && (
            <span
              title={
                detail?.live
                  ? isZh
                    ? `回合进行中 · 实时第 ${detail.liveStepCount ?? 1} 步水位`
                    : `In-flight turn · live step ${detail.liveStepCount ?? 1}`
                  : undefined
              }
              className={`h-1.5 w-1.5 animate-pulse rounded-full ${
                detail?.live ? "bg-emerald-500" : "bg-blue-600"
              }`}
            />
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 max-h-[min(78vh,680px)] w-[392px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[18px] border border-slate-200 bg-white p-3.5 pb-3 text-xs text-slate-700 shadow-[0_26px_64px_-22px_rgba(15,23,42,0.38)]"
        >
          {/* header */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-slate-900">
                {isZh ? "上下文用量" : "Context usage"}
              </div>
              <div className="mt-0.5 truncate text-[10.5px] text-slate-400">
                {(detail?.model || usage.model || (isZh ? "未知模型" : "Unknown model")) +
                  (detail
                    ? ` · ${isZh ? "窗口" : "window"} ${detail.window ? formatTokenCount(detail.window) : "—"} · ${
                        isZh ? "切段软上限" : "soft limit"
                      } ${formatTokenCount(detail.softLimit)}`
                    : "")}
              </div>
            </div>
            {detail && onOpenDetail && (
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false);
                  onOpenDetail();
                }}
                className="shrink-0 rounded-[10px] border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700"
              >
                {isZh ? "详情面板 ↗" : "Details ↗"}
              </button>
            )}
          </div>

          {detail && view ? (
            <>
              {/* hero */}
              <div className="mt-2.5 flex items-end justify-between gap-2">
                <div className="min-w-0">
                  <div className={`text-[23px] font-bold leading-none tracking-tight tabular-nums ${view.toneColor}`}>
                    {detail.measured ? formatTokenCount(usage.used) : "—"}
                    <span className="ml-1 text-[12px] font-semibold text-slate-400">
                      {detail.window ? `/ ${formatTokenCount(detail.window)} tokens` : "tokens"}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[10.5px] leading-snug text-slate-500">
                    {detail.live && (
                      <span className="mr-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                        {isZh ? `实时 · 第 ${detail.liveStepCount ?? 1} 步` : `Live · step ${detail.liveStepCount ?? 1}`}
                      </span>
                    )}
                    {detail.live
                      ? isZh
                        ? `本轮进行中 · 占窗口 ${
                            detail.window ? Math.round((usage.used / detail.window) * 100) : "—"
                          }% · 占切段阈值 ${Math.round((usage.used / detail.softLimit) * 100)}%`
                        : `Current turn · ${
                            detail.window ? Math.round((usage.used / detail.window) * 100) : "—"
                          }% of window · ${Math.round((usage.used / detail.softLimit) * 100)}% of soft limit`
                      : detail.measured
                        ? isZh
                          ? `实测 · ${detail.measuredAt ? new Date(detail.measuredAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "刚刚"} 第 ${detail.measuredTurn ?? detail.turnCount} 轮峰值 · 占窗口 ${
                              detail.window ? Math.round((usage.used / detail.window) * 100) : "—"
                            }% · 占切段阈值 ${Math.round((usage.used / detail.softLimit) * 100)}%`
                          : `Measured · peak of turn ${detail.measuredTurn ?? detail.turnCount} · ${detail.window ? Math.round((usage.used / detail.window) * 100) : "—"}% of window · ${Math.round((usage.used / detail.softLimit) * 100)}% of soft limit`
                        : isZh
                          ? "尚无实测 · 不使用字数估算，下一轮模型返回后自动更新"
                          : "Not measured yet · actual usage will appear after the next model turn"}
                  </div>
                </div>
                <div className="inline-flex shrink-0 rounded-full bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setScaleMode("soft")}
                    className={`rounded-full px-2.5 py-[3px] text-[10.5px] transition ${
                      view.effectiveScale === "soft"
                        ? "bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.14)]"
                        : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {isZh ? "按切段阈值" : "Soft limit"}
                  </button>
                  <button
                    type="button"
                    disabled={!detail.window}
                    title={
                      !detail.window
                        ? isZh
                          ? "当前自定义模型未声明上下文窗口，请前往模型设置中填写窗口大小"
                          : "Current custom model has no declared context window. Set its context window in Model Settings."
                        : undefined
                    }
                    onClick={() => setScaleMode("window")}
                    className={`rounded-full px-2.5 py-[3px] text-[10.5px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      view.effectiveScale === "window"
                        ? "bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.14)]"
                        : "text-slate-500 hover:text-slate-700"
                    }`}
                  >
                    {isZh ? "按模型窗口" : "Model window"}
                  </button>
                </div>
              </div>

              {/* stacked bar (relative so tooltip can anchor) */}
              <div className="relative mt-2.5">
                <StackedBar
                  blocks={view.blocks}
                  totalTokens={usage.used}
                  scaleMax={view.scaleMax}
                  tickValue={
                    view.effectiveScale === "window" && detail.window && detail.softLimit < detail.window
                      ? detail.softLimit
                      : null
                  }
                  height={10}
                  dimmed={!detail.measured}
                  measured={detail.measured}
                  onHover={(tip, pct) => setHover(tip && typeof pct === "number" ? { tip, percent: pct } : null)}
                />
                {hover && (
                  <div
                    className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[10px] text-white shadow-lg"
                    style={{ left: `${Math.min(82, Math.max(18, hover.percent))}%` }}
                  >
                    {hover.tip.label} · {formatTokenCount(hover.tip.tokens)}（{Math.round(hover.tip.share * 100)}%）
                  </div>
                )}
              </div>
              <div className="relative mt-1 h-4">
                {view.effectiveScale === "window" ? (
                  detail.softLimit / view.scaleMax >= 0.72 ? (
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-amber-700">
                        {isZh ? "切段" : "Soft"} {formatTokenCount(detail.softLimit)}
                      </span>
                      <span className="text-slate-400">
                        {isZh ? "模型窗口" : "Window"} {formatTokenCount(detail.window || 0)}
                      </span>
                    </div>
                  ) : (
                    <>
                      <span
                        className="absolute top-0 -translate-x-1/2 text-[10px] text-amber-700"
                        style={{ left: `${Math.min(68, Math.max(10, (detail.softLimit / view.scaleMax) * 100))}%` }}
                      >
                        {isZh ? "切段" : "Soft"} {formatTokenCount(detail.softLimit)}
                      </span>
                      <span className="absolute right-0 top-0 text-[10px] text-slate-400">
                        {isZh ? "模型窗口" : "Window"} {formatTokenCount(detail.window || 0)}
                      </span>
                    </>
                  )
                ) : (
                  <>
                    <span className="absolute left-0 top-0 text-[10px] text-slate-400">0</span>
                    <span className="absolute right-0 top-0 text-[10px] text-slate-400">
                      {isZh ? "切段软上限" : "Soft limit"} {formatTokenCount(detail.softLimit)}
                    </span>
                  </>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap gap-x-3.5 gap-y-0.5 text-[11px] text-slate-500">
                <span>
                  {isZh ? "距自动切段" : "To soft limit"}{" "}
                  <b className="font-semibold text-slate-700">{formatTokenCount(view.remainingSoft)}</b>
                </span>
                {view.remainingWin !== null && (
                  <span>
                    {isZh ? "距模型窗口" : "To model window"}{" "}
                    <b className="font-semibold text-slate-700">{formatTokenCount(view.remainingWin)}</b>
                  </span>
                )}
              </div>

              {/* composition */}
              <div className="mb-1 mt-3.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                {isZh ? `构成 · ${CONTEXT_USAGE_BLOCK_ORDER.length} 项（点开看明细）` : `Composition · ${CONTEXT_USAGE_BLOCK_ORDER.length} blocks (click to expand)`}
              </div>
              {detail.blocks.length === 0 ? (
                <div className="py-1.5 text-[11px] text-slate-400">
                  {isZh
                    ? "还没有构成数据：本会话跑完一轮后，这里会出现各块的实测字符占比。"
                    : "No composition data yet — it appears after one instrumented turn in this room."}
                </div>
              ) : (
                (() => {
                  const maxTok = Math.max(1, ...detail.blocks.map((b) => b.tokens));
                  return detail.blocks.map((b) => {
                    const meta = CONTEXT_USAGE_BLOCK_META[b.key];
                    const isOpen = expanded.has(b.key);
                    return (
                      <div key={b.key} className="py-[3px]">
                        <button
                          type="button"
                          onClick={() =>
                            setExpanded((prev) => {
                              const next = new Set(prev);
                              if (next.has(b.key)) next.delete(b.key);
                              else next.add(b.key);
                              return next;
                            })
                          }
                          className="flex w-full items-center gap-1.5 text-left"
                        >
                          <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: meta.color }} />
                          <span className="flex-1 truncate text-[11.5px] text-slate-700">
                            {isZh ? meta.nameZh : meta.nameEn}
                            {b.predicted && (
                              <span className="ml-1 text-[10px] text-slate-400">{isZh ? "（预测）" : "(predicted)"}</span>
                            )}
                          </span>
                          <span className="text-[11.5px] font-semibold tabular-nums text-slate-900">
                            {formatTokenCount(b.tokens)}
                          </span>
                          <span className="w-8 text-right text-[10.5px] tabular-nums text-slate-400">
                            {Math.round(b.share * 100)}%
                          </span>
                        </button>
                        <div className="ml-[14px] mt-1 h-[3px] overflow-hidden rounded-full bg-slate-100">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.round((b.tokens / maxTok) * 100))}%`,
                              background: meta.color,
                              opacity: 0.75,
                            }}
                          />
                        </div>
                        {isOpen && (
                          <div className="ml-[14px] mt-1.5 border-l-2 border-slate-200 pl-2 text-[10.5px] leading-relaxed text-slate-500">
                            {isZh ? meta.detailZh : meta.detailEn}
                            <span className="mt-1 block text-slate-400">
                              拼 prompt 时字符数 {b.chars.toLocaleString()} · 归一后 {formatTokenCount(b.tokens)} tokens
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()
              )}
              <div className="mt-1.5 text-[10px] leading-relaxed text-slate-400">
                {isZh
                  ? "实测 = 单步 provider 回报的 input + cacheRead + cacheWrite。分项 = 拼 prompt 时各类字符按实测总量等比归一（只用来定位占比，不单独计费）。"
                  : "Measured = provider-reported input + cacheRead + cacheWrite for one step. Breakdown = char counts per prompt block normalized against the measured total (for share estimation only)."}
              </div>

              {/* trend */}
              <div className="mb-1 mt-3.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                {isZh ? "本段趋势 · 每轮真实窗口占用" : "Segment trend · real window per turn"}
              </div>
              <Sparkline detail={detail} isZh={isZh} />
              {health && (
                <div className="mt-1 flex items-start gap-1.5 text-[11px] leading-snug text-slate-600">
                  <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: health.color }} />
                  <span>{health.text}</span>
                </div>
              )}

              {/* actions */}
              <div className="mt-3 flex items-center gap-2">
                {onCompact && (
                  <button
                    type="button"
                    disabled={compactBusy}
                    onClick={onCompact}
                    className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-[11.5px] font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {compacting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Minimize2 className="h-3 w-3" />
                    )}
                    <span>
                      {sending
                        ? isZh
                          ? "本轮运行中 · 稍后可开新段"
                          : "Turn running · compact later"
                        : compacting
                          ? isZh
                            ? "正在切段…"
                            : "Compacting…"
                          : isZh
                            ? "开新段（/compact）"
                            : "New segment (/compact)"}
                    </span>
                  </button>
                )}
                {onOpenDetail && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenDetail();
                    }}
                    className="h-8 shrink-0 rounded-[10px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700"
                  >
                    {isZh ? "调整阈值" : "Threshold"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="h-8 shrink-0 rounded-[10px] border border-slate-200 bg-white px-2.5 text-[11px] text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700"
                >
                  {copied ? (isZh ? "已复制 ✓" : "Copied ✓") : isZh ? "复制诊断" : "Copy JSON"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="mt-2.5 text-[12px] font-semibold text-slate-900">{pctLabel}</div>
              <DetailFallback usage={usage} isZh={isZh} />
              {onCompact && (
                <button
                  type="button"
                  disabled={compactBusy}
                  onClick={onCompact}
                  className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {compacting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Minimize2 className="h-3 w-3" />}
                  <span>
                    {compacting
                      ? isZh
                        ? "正在压缩…"
                        : "Compacting…"
                      : isZh
                        ? "立即压缩上下文（/compact）"
                        : "Compact now (/compact)"}
                  </span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => {
              try {
                window.dispatchEvent(new CustomEvent("tedcub:open-usage-dashboard"));
              } catch {
                // ignore
              }
            }}
            className="mt-1.5 w-full px-3 py-1 text-center text-[11px] text-slate-500 transition hover:text-blue-600"
          >
            {isZh ? "打开用量与成本看板 →" : "Open usage & cost dashboard →"}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
