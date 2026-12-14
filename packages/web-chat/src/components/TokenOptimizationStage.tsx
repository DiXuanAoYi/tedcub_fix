import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  Check,
  Cpu,
  Gauge,
  Layers,
  Menu,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  api,
  type ActiveTokenOptimizationState,
  type HealthInfo,
  type TokenBenchmarkId,
  type TokenOptimizationDailyPoint,
  type TokenOptimizationSummaryResponse,
} from "../api";
import { useAppPreferences } from "../preferences";
import { handleFramelessTopbarMouseDown } from "../shell-bridge";

interface TokenOptimizationStageProps {
  health: HealthInfo | null;
  onToggleMobileSidebar?: () => void;
  onConfigUpdated?: () => Promise<void> | void;
  onOpenModelSettings?: () => void;
}

type StageViewTab = "optimization" | "usage";

const DEFAULT_PRESETS = [16000, 32000, 60000, 90000, 120000];

const BENCHMARK_OPTIONS: Array<{
  id: TokenBenchmarkId;
  shortZh: string;
  shortEn: string;
  hintZh: string;
  hintEn: string;
}> = [
  {
    id: "conservative",
    shortZh: "vs OpenCode",
    shortEn: "vs OpenCode",
    hintZh: "模拟被动压缩基线：167K 压缩线（保守）",
    hintEn: "Simulated Passive Baseline: 167K compact (Conservative)",
  },
  {
    id: "standard",
    shortZh: "vs Codex/Claude",
    shortEn: "vs Codex/Claude",
    hintZh: "模拟被动压缩基线：270K 压缩线（标准）",
    hintEn: "Simulated Passive Baseline: 270K compact (Standard)",
  },
  {
    id: "large_window",
    shortZh: "vs Gemini CLI",
    shortEn: "vs Gemini CLI",
    hintZh: "模拟被动压缩基线：700K 大窗压缩 + 200K 2× 悬崖",
    hintEn: "Simulated Passive Baseline: 700K compact + 200K 2x cliff",
  },
];

function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}

function formatPresetLabel(limit: number): string {
  return `${Math.round(limit / 1000)}K`;
}

function formatMoney(amount: number, currency: "CNY" | "USD"): string {
  const prefix = currency === "CNY" ? "¥" : "$";
  if (!Number.isFinite(amount) || amount <= 0) return `${prefix}0.00`;
  if (amount < 0.01) return `<${prefix}0.01`;
  if (amount >= 1000) return `${prefix}${Math.round(amount).toLocaleString("en-US")}`;
  if (amount >= 10) return `${prefix}${amount.toFixed(1)}`;
  return `${prefix}${amount.toFixed(2)}`;
}

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

/** Polar coordinate helper (0 deg = 12 o'clock, clockwise) */
function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/** Build smooth Catmull-Rom-like quadratic SVG path through points */
function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    if (i === 0) {
      d += ` Q ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
    } else {
      d += ` T ${midX.toFixed(1)} ${midY.toFixed(1)}`;
    }
  }
  const last = points[points.length - 1];
  d += ` T ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export const TokenOptimizationStage = React.memo(function TokenOptimizationStage({
  health,
  onToggleMobileSidebar,
  onConfigUpdated,
  onOpenModelSettings,
}: TokenOptimizationStageProps) {
  const { language } = useAppPreferences();
  const isZh = language !== "en";
  const uid = useId().replace(/:/g, "");

  const [activeTab, setActiveTab] = useState<StageViewTab>("optimization");
  const [daysWindow, setDaysWindow] = useState<7 | 30 | 0>(7);
  const [baseline, setBaseline] = useState<TokenBenchmarkId>("standard");
  const [data, setData] = useState<TokenOptimizationSummaryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [savedFlash, setSavedFlash] = useState<boolean>(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [rawHoveredIdx, setRawHoveredIdx] = useState<number | null>(null);
  const dataRef = useRef<TokenOptimizationSummaryResponse | null>(null);
  const onConfigUpdatedRef = useRef(onConfigUpdated);
  onConfigUpdatedRef.current = onConfigUpdated;
  const healthSyncRef = useRef({
    effectiveLimit: health?.tokenOptimization?.effectiveLimit,
    mode: health?.tokenOptimization?.mode,
  });
  healthSyncRef.current = {
    effectiveLimit: health?.tokenOptimization?.effectiveLimit,
    mode: health?.tokenOptimization?.mode,
  };

  const loadSummary = useCallback(
    async (days: number, bm: TokenBenchmarkId, options?: { manual?: boolean }) => {
      setLoading(true);
      const prev = dataRef.current;
      try {
        const res = await api.getTokenOptimizationSummary(days, bm);
        dataRef.current = res;
        setData(res);

        if (options?.manual) {
          const prevTurns = prev?.summary.totals.turns ?? 0;
          const nextTurns = res.summary.totals.turns ?? 0;
          const turnsDelta = nextTurns - prevTurns;
          const prevTokens = prev?.summary.rawUsage.totalTokens ?? 0;
          const nextTokens = res.summary.rawUsage.totalTokens ?? 0;
          const tokensDelta = nextTokens - prevTokens;

          if (turnsDelta > 0 || tokensDelta > 0) {
            toast.success(
              isZh
                ? turnsDelta > 0
                  ? `已刷新 · 新增 ${turnsDelta} 轮（当前共 ${nextTurns} 轮）`
                  : `已刷新 · 最新用量已同步（共 ${nextTurns} 轮）`
                : turnsDelta > 0
                  ? `Refreshed · +${turnsDelta} turns (${nextTurns} total)`
                  : `Refreshed · latest usage synced (${nextTurns} turns)`,
            );
          } else if (nextTurns === 0) {
            toast.success(
              isZh
                ? "已是最新状态 · 表盘已完成首次初始化，首轮对话后自动记录"
                : "Up to date · Dashboard initialized, awaiting your first turn",
            );
          } else {
            toast.success(
              isZh
                ? `当前已是最新数据（共 ${nextTurns} 轮）`
                : `Already up to date (${nextTurns} turns)`,
            );
          }
        }

        const prevLimit = prev?.tokenOptimization?.effectiveLimit ?? healthSyncRef.current.effectiveLimit;
        const prevMode = prev?.tokenOptimization?.mode ?? healthSyncRef.current.mode;
        if (
          res.tokenOptimization &&
          ((prevLimit !== undefined && res.tokenOptimization.effectiveLimit !== prevLimit) ||
            (prevMode !== undefined && res.tokenOptimization.mode !== prevMode))
        ) {
          void onConfigUpdatedRef.current?.();
        }
      } catch {
        if (options?.manual) {
          toast.error(isZh ? "刷新失败，请检查本地服务连接" : "Failed to refresh, please try again");
        }
        // Keep previous snapshot on transient fetch error
      } finally {
        setLoading(false);
      }
    },
    [isZh],
  );

  useEffect(() => {
    void loadSummary(daysWindow, baseline);
  }, [daysWindow, baseline, loadSummary, health?.llm?.model, health?.llm?.mode]);

  const tokenOpt: ActiveTokenOptimizationState | null =
    data?.tokenOptimization ?? health?.tokenOptimization ?? null;
  const ctx = data?.context ?? health?.kernelConfig ?? null;

  const currentMode = tokenOpt?.mode ?? (ctx?.rolloverSoftTokenMode === "manual" ? "manual" : "auto");
  const effectiveLimit = tokenOpt?.effectiveLimit ?? ctx?.rolloverSoftTokenLimit ?? 60000;
  const recommendedLimit = tokenOpt?.profile?.matched
    ? tokenOpt.profile.recommendedSoftTokenLimit
    : null;
  const presets = tokenOpt?.presets?.length ? tokenOpt.presets : DEFAULT_PRESETS;
  const autoRolloverBaton = ctx?.autoRolloverBaton !== false;
  const carryoverTurns = ctx?.rolloverCarryoverTurns ?? 2;

  const triggerSavedFlash = useCallback(() => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1600);
  }, []);

  const persistPatch = useCallback(
    async (patch: {
      rolloverSoftTokenLimit?: number;
      rolloverSoftTokenMode?: "auto" | "manual";
      autoRolloverBaton?: boolean;
      rolloverCarryoverTurns?: number;
    }) => {
      setSaving(true);
      try {
        const res = await api.updateContextConfig(patch);
        setData((prev) =>
          prev
            ? {
                ...prev,
                context: res.context,
                tokenOptimization: res.tokenOptimization ?? prev.tokenOptimization,
              }
            : prev,
        );
        triggerSavedFlash();
        await onConfigUpdated?.();
      } finally {
        setSaving(false);
      }
    },
    [onConfigUpdated, triggerSavedFlash],
  );

  const handleSelectLimit = useCallback(
    (limit: number) => {
      const nextMode: "auto" | "manual" =
        recommendedLimit && limit === recommendedLimit && currentMode === "auto"
          ? "auto"
          : "manual";
      void persistPatch({
        rolloverSoftTokenLimit: limit,
        rolloverSoftTokenMode: nextMode,
      });
    },
    [currentMode, persistPatch, recommendedLimit],
  );

  const handleRestoreAuto = useCallback(() => {
    void persistPatch({
      rolloverSoftTokenMode: "auto",
      ...(recommendedLimit ? { rolloverSoftTokenLimit: recommendedLimit } : {}),
    });
  }, [persistPatch, recommendedLimit]);

  const totals = data?.summary.totals;
  const mech = data?.summary.mechanisms;
  const rawUsage = data?.summary.rawUsage;

  const totalTurns = totals?.turns ?? 0;
  const isInitialLoading = loading && data === null;
  const isInitializedEmpty = !isInitialLoading && data !== null && totalTurns === 0;
  const activeModelLabel = tokenOpt?.profile?.matched
    ? tokenOpt.profile.familyLabel
    : tokenOpt?.model || health?.llm?.model || (isZh ? "默认策略" : "Default");

  const netSavingsRate = Math.max(0, Math.min(1, totals?.netSavingsRate ?? 0));
  const netSavingsPct = (netSavingsRate * 100).toFixed(1);
  const hitRate = Math.max(0, Math.min(1, totals?.cacheHitRate ?? 0));
  const hitRatePct = (hitRate * 100).toFixed(1);
  const safeRatePct = ((mech?.cliffShield.safeRate ?? 1) * 100).toFixed(1);
  const avoidedCliffTurns = Math.max(
    0,
    (mech?.cliffShield.baselineCliffTurns ?? 0) - (mech?.cliffShield.tedcubCliffTurns ?? 0),
  );

  // Depth bar ratio for "Why Tedcub vs Native CLI" visual comparison
  const tedcubDepth = mech?.rollover.tedcubMedianDepth ?? 0;
  const baseDepth = Math.max(tedcubDepth, mech?.rollover.baselineAvgDepth ?? 0);
  const tedcubDepthBarPct = baseDepth > 0 ? Math.max(12, Math.round((tedcubDepth / baseDepth) * 100)) : 0;

  // Speedtest-style 240-deg arc gauge geometry (-120 deg to +120 deg)
  const gaugeStart = -120;
  const gaugeSweep = 240;
  const gaugeEnd = gaugeStart + gaugeSweep;
  const activeSweep = Math.max(netSavingsRate > 0 ? 4 : 0, netSavingsRate * gaugeSweep);
  const activeEnd = gaugeStart + activeSweep;
  const cx = 140;
  const cy = 128;
  const r = 104;
  const trackArc = describeArc(cx, cy, r, gaugeStart, gaugeEnd);
  const activeArc = activeSweep > 0 ? describeArc(cx, cy, r, gaugeStart, activeEnd) : "";
  const tipPos = polarToCartesian(cx, cy, r, activeEnd);

  const ticks = useMemo(() => {
    const count = 32;
    const out: Array<{ x1: number; y1: number; x2: number; y2: number; lit: boolean; major: boolean }> = [];
    for (let i = 0; i <= count; i += 1) {
      const ratio = i / count;
      const angle = gaugeStart + ratio * gaugeSweep;
      const major = i % 8 === 0;
      const pOuter = polarToCartesian(cx, cy, r - 13, angle);
      const pInner = polarToCartesian(cx, cy, r - (major ? 22 : 18), angle);
      out.push({
        x1: pOuter.x,
        y1: pOuter.y,
        x2: pInner.x,
        y2: pInner.y,
        lit: ratio <= netSavingsRate && netSavingsRate > 0,
        major,
      });
    }
    return out;
  }, [netSavingsRate]);

  // Daily series (shared across both tabs)
  const dailySeries = useMemo(() => {
    const raw = data?.summary.dailySeries ?? [];
    return raw.length > 14 ? raw.slice(-14) : raw;
  }, [data?.summary.dailySeries]);

  // Tab 1 Chart Geometry: Native CLI vs Tedcub Billable
  const chartGeom = useMemo(() => {
    const W = 640;
    const H = 146;
    const padX = 16;
    const padTop = 14;
    const padBottom = 18;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;

    let maxVal = 0;
    for (const pt of dailySeries) {
      maxVal = Math.max(maxVal, pt.baselineBillableTokens, pt.tedcubBillableTokens);
    }

    const n = dailySeries.length;
    const stepX = n > 1 ? plotW / (n - 1) : 0;

    const basePts = dailySeries.map((pt, idx) => ({
      x: n > 1 ? padX + idx * stepX : W / 2,
      y: maxVal > 0 ? padTop + plotH * (1 - pt.baselineBillableTokens / maxVal) : padTop + plotH,
    }));
    const tedcubPts = dailySeries.map((pt, idx) => ({
      x: n > 1 ? padX + idx * stepX : W / 2,
      y: maxVal > 0 ? padTop + plotH * (1 - pt.tedcubBillableTokens / maxVal) : padTop + plotH,
    }));

    const baseY = padTop + plotH;
    const baseLine = buildSmoothPath(basePts);
    const tedcubLine = buildSmoothPath(tedcubPts);
    const tedcubArea =
      tedcubPts.length > 0
        ? `${tedcubLine} L ${tedcubPts[tedcubPts.length - 1].x.toFixed(1)} ${baseY} L ${tedcubPts[0].x.toFixed(1)} ${baseY} Z`
        : "";
    const baseArea =
      basePts.length > 0
        ? `${baseLine} L ${basePts[basePts.length - 1].x.toFixed(1)} ${baseY} L ${basePts[0].x.toFixed(1)} ${baseY} Z`
        : "";

    return { W, H, padX, padTop, baseY, maxVal, basePts, tedcubPts, baseLine, tedcubLine, tedcubArea, baseArea };
  }, [dailySeries]);

  // Tab 2 Chart Geometry: Daily Raw Total Tokens
  const rawChartGeom = useMemo(() => {
    const W = 640;
    const H = 146;
    const padX = 16;
    const padTop = 14;
    const padBottom = 18;
    const plotW = W - padX * 2;
    const plotH = H - padTop - padBottom;

    let maxVal = 0;
    for (const pt of dailySeries) {
      const total = pt.rawTotalTokens ?? pt.freshInputTokens + pt.cacheReadTokens + pt.outputTokens;
      maxVal = Math.max(maxVal, total);
    }

    const n = dailySeries.length;
    const stepX = n > 1 ? plotW / (n - 1) : 0;

    const pts = dailySeries.map((pt, idx) => {
      const total = pt.rawTotalTokens ?? pt.freshInputTokens + pt.cacheReadTokens + pt.outputTokens;
      return {
        x: n > 1 ? padX + idx * stepX : W / 2,
        y: maxVal > 0 ? padTop + plotH * (1 - total / maxVal) : padTop + plotH,
      };
    });

    const baseY = padTop + plotH;
    const line = buildSmoothPath(pts);
    const area =
      pts.length > 0
        ? `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`
        : "";

    return { W, H, padX, padTop, baseY, maxVal, pts, line, area };
  }, [dailySeries]);

  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < dailySeries.length
      ? hoveredIdx
      : dailySeries.length > 0
        ? dailySeries.length - 1
        : null;
  const activeDay: TokenOptimizationDailyPoint | null =
    activeIdx !== null ? dailySeries[activeIdx] : null;

  const rawActiveIdx =
    rawHoveredIdx !== null && rawHoveredIdx >= 0 && rawHoveredIdx < dailySeries.length
      ? rawHoveredIdx
      : dailySeries.length > 0
        ? dailySeries.length - 1
        : null;
  const rawActiveDay: TokenOptimizationDailyPoint | null =
    rawActiveIdx !== null ? dailySeries[rawActiveIdx] : null;

  const modelStatusTone =
    currentMode === "manual"
      ? "manual"
      : tokenOpt?.profile?.matched
        ? "auto-matched"
        : "unknown";

  // Raw usage derived metrics
  const rawTotalTokens =
    rawUsage?.totalTokens ??
    (totals ? totals.freshInputTokens + totals.cacheReadTokens + totals.outputTokens : 0);
  const rawFreshInput = rawUsage?.freshInputTokens ?? totals?.freshInputTokens ?? 0;
  const rawCacheRead = rawUsage?.cacheReadTokens ?? totals?.cacheReadTokens ?? 0;
  const rawOutput = rawUsage?.outputTokens ?? totals?.outputTokens ?? 0;
  const rawApiUsd = rawUsage?.apiEquivalentUsd ?? 0;
  const rawByModel = rawUsage?.byModel ?? [];

  const freshSharePct = rawTotalTokens > 0 ? ((rawFreshInput / rawTotalTokens) * 100).toFixed(1) : "0.0";
  const cacheSharePct = rawTotalTokens > 0 ? ((rawCacheRead / rawTotalTokens) * 100).toFixed(1) : "0.0";
  const outputSharePct = rawTotalTokens > 0 ? ((rawOutput / rawTotalTokens) * 100).toFixed(1) : "0.0";

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-white">
      {/* Ultra-Clean Header with Primary View Switcher */}
      <header
        onMouseDown={handleFramelessTopbarMouseDown}
        className="flex h-13 shrink-0 select-none items-center justify-between gap-2 border-b border-slate-200/70 px-5 max-md:px-3"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {onToggleMobileSidebar && (
            <button
              type="button"
              onClick={onToggleMobileSidebar}
              aria-label={isZh ? "打开导航" : "Open navigation"}
              className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 max-md:inline-flex"
            >
              <Menu className="h-[18px] w-[18px]" />
            </button>
          )}

          {/* Primary Top-Level View Switcher: Token Optimization vs Usage & Value */}
          <div
            role="tablist"
            aria-label={isZh ? "视图切换" : "View mode"}
            className="inline-flex items-center rounded-xl border border-slate-200/90 bg-slate-50 p-0.5 text-[12px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "optimization"}
              onClick={() => setActiveTab("optimization")}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 py-1 font-semibold transition max-md:px-2 max-md:text-[11px] ${
                activeTab === "optimization"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              <span className="max-md:hidden">{isZh ? "Token 优化" : "Optimization"}</span>
              <span className="hidden max-md:inline">{isZh ? "优化" : "Optimize"}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "usage"}
              onClick={() => setActiveTab("usage")}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 py-1 font-semibold transition max-md:px-2 max-md:text-[11px] ${
                activeTab === "usage"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Activity className="h-3.5 w-3.5 shrink-0 text-sky-500" />
              <span className="max-md:hidden">{isZh ? "用量账单" : "Usage & Value"}</span>
              <span className="hidden max-md:inline">{isZh ? "账单" : "Usage"}</span>
            </button>
          </div>

          {/* Quiet Active Model Status Pill (Desktop) */}
          <button
            type="button"
            onClick={onOpenModelSettings}
            title={tokenOpt?.profile ? (isZh ? tokenOpt.profile.reasonZh : tokenOpt.profile.reasonEn) : undefined}
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-slate-200/90 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 transition hover:border-slate-300 hover:text-slate-900 max-md:hidden"
          >
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                modelStatusTone === "auto-matched"
                  ? "bg-emerald-500"
                  : modelStatusTone === "manual"
                    ? "bg-blue-500"
                    : "bg-slate-400"
              }`}
            />
            <span className="max-w-[150px] truncate font-medium">
              {tokenOpt?.profile?.matched
                ? tokenOpt.profile.familyLabel
                : tokenOpt?.model || health?.llm?.model || (isZh ? "未连接" : "Offline")}
            </span>
            <span className="text-slate-400">·</span>
            <span className="tabular-nums text-slate-500">
              {formatPresetLabel(effectiveLimit)}
              {modelStatusTone === "auto-matched"
                ? isZh
                  ? " 自动"
                  : " Auto"
                : modelStatusTone === "manual"
                  ? isZh
                    ? " 手动"
                    : " Manual"
                  : ""}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label={isZh ? "统计周期" : "Time window"}
            className="inline-flex items-center rounded-lg border border-slate-200/90 bg-slate-50 p-0.5 text-[11px]"
          >
            {(
              [
                { value: 7 as const, zh: "7天", en: "7D" },
                { value: 30 as const, zh: "30天", en: "30D" },
                { value: 0 as const, zh: "全部", en: "All" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={daysWindow === opt.value}
                onClick={() => setDaysWindow(opt.value)}
                className={`whitespace-nowrap rounded-md px-2.5 py-0.5 font-medium transition max-md:px-1.5 ${
                  daysWindow === opt.value
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {isZh ? opt.zh : opt.en}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadSummary(daysWindow, baseline, { manual: true })}
            disabled={loading}
            title={isZh ? "刷新" : "Refresh"}
            aria-label={isZh ? "刷新" : "Refresh"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Main Centered Dashboard */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 max-md:px-4 max-md:py-4">
        {activeTab === "optimization" ? (
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
            {/* 1. VISUAL CENTER (5-Second Rule): Clean Net Savings Gauge + Baseline Switcher */}
            <section className="flex flex-col items-center">
              <div
                role="tablist"
                aria-label={isZh ? "对比基准" : "Comparison baseline"}
                className="mb-1 inline-flex flex-wrap items-center justify-center rounded-full border border-slate-200/90 bg-slate-50/90 p-0.5 text-[11px]"
              >
                {BENCHMARK_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={baseline === opt.id}
                    title={isZh ? opt.hintZh : opt.hintEn}
                    onClick={() => setBaseline(opt.id)}
                    className={`rounded-full px-3 py-1 font-medium transition ${
                      baseline === opt.id
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {isZh ? opt.shortZh : opt.shortEn}
                  </button>
                ))}
              </div>

              <div className="relative flex w-full max-w-[288px] flex-col items-center">
                <svg
                  viewBox="0 0 280 214"
                  className="w-full overflow-visible select-none"
                  role="img"
                  aria-label={
                    isZh
                      ? `比官方客户端净省 ${netSavingsPct}%，净省 ${formatCompactTokens(totals?.estimatedSavedTokens ?? 0)} 等效计费 Token`
                      : `Net ${netSavingsPct}% saved vs official clients (${formatCompactTokens(totals?.estimatedSavedTokens ?? 0)} billable tokens)`
                  }
                >
                  <defs>
                    <linearGradient id={`gauge-grad-${uid}`} x1="0%" y1="100%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="55%" stopColor="#14b8a6" />
                      <stop offset="100%" stopColor="#0ea5e9" />
                    </linearGradient>
                    <filter id={`gauge-glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="3.5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Subtle Inner Scale Ticks */}
                  {ticks.map((tk, idx) => (
                    <line
                      key={idx}
                      x1={tk.x1}
                      y1={tk.y1}
                      x2={tk.x2}
                      y2={tk.y2}
                      stroke={tk.lit ? "#10b981" : "currentColor"}
                      strokeWidth={tk.major ? 1.8 : 1.1}
                      strokeLinecap="round"
                      className={tk.lit ? "opacity-75" : "text-slate-300 opacity-65"}
                    />
                  ))}

                  {/* Base Track Arc */}
                  <path
                    d={trackArc}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="12"
                    strokeLinecap="round"
                    className="text-slate-100"
                  />

                  {/* Active Gradient Arc */}
                  {activeArc && (
                    <path
                      d={activeArc}
                      fill="none"
                      stroke={`url(#gauge-grad-${uid})`}
                      strokeWidth="12"
                      strokeLinecap="round"
                      style={{ transition: "all 450ms cubic-bezier(0.22, 1, 0.36, 1)" }}
                    />
                  )}

                  {/* Glowing Tip Indicator */}
                  {netSavingsRate > 0 && (
                    <circle
                      cx={tipPos.x}
                      cy={tipPos.y}
                      r="5.5"
                      fill="#ffffff"
                      stroke="#0ea5e9"
                      strokeWidth="3"
                      filter={`url(#gauge-glow-${uid})`}
                    />
                  )}

                  {/* Scale Endpoints */}
                  <text
                    x="44"
                    y="202"
                    textAnchor="middle"
                    fill="currentColor"
                    className="text-slate-400 text-[10px] font-medium tabular-nums"
                  >
                    0%
                  </text>
                  <text
                    x="236"
                    y="202"
                    textAnchor="middle"
                    fill="currentColor"
                    className="text-slate-400 text-[10px] font-medium tabular-nums"
                  >
                    100%
                  </text>
                </svg>

                {/* Center Readout Overlay: Single fixed-width percentage line anchored at widest arc chord */}
                <div className="pointer-events-none absolute inset-x-0 top-[61%] flex -translate-y-1/2 items-center justify-center">
                  <span
                    className={`text-[48px] leading-none font-semibold tracking-tight tabular-nums ${
                      isInitialLoading
                        ? "animate-pulse text-slate-400"
                        : isInitializedEmpty
                          ? "text-slate-400"
                          : "text-slate-900"
                    }`}
                  >
                    {isInitialLoading || isInitializedEmpty ? "--%" : `${netSavingsPct}%`}
                  </span>
                </div>
              </div>

              {/* Below-Gauge Summary: Unbounded width so billion-scale tokens & currency never clip */}
              {isInitialLoading ? (
                <div className="-mt-2 flex flex-wrap items-center justify-center gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-0.5 font-medium text-slate-500">
                    {isZh ? "正在初始化表盘与模型策略..." : "Initializing dashboard & model profile..."}
                  </span>
                </div>
              ) : isInitializedEmpty ? (
                <div className="-mt-2 flex flex-col items-center gap-1.5 text-center">
                  <div className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-3 py-0.5 text-[11.5px] font-medium text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>
                      {isZh
                        ? "表盘已完成首次初始化 · 等待首轮对话"
                        : "Dashboard initialized · Awaiting first turn"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-slate-500">
                    <span>
                      {isZh
                        ? `已按「${activeModelLabel}」自动匹配软切 ${formatPresetLabel(effectiveLimit)}，悬崖防护与缓存锁已就绪`
                        : `Calibrated for ${activeModelLabel}: ${formatPresetLabel(effectiveLimit)} rollover, cliff shield & KV lock ready`}
                    </span>
                    {!tokenOpt?.model && !health?.llm?.model && onOpenModelSettings && (
                      <button
                        type="button"
                        onClick={onOpenModelSettings}
                        className="font-medium text-emerald-600 underline-offset-2 hover:underline"
                      >
                        {isZh ? "去配置模型" : "Configure model"}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="-mt-2 flex flex-wrap items-center justify-center gap-2 text-[12px] tabular-nums">
                  <span className="font-medium text-slate-500">
                    {isZh ? "比官方客户端净省" : "Net saved vs official clients"}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-0.5 font-semibold text-emerald-700">
                    <span>{formatCompactTokens(totals?.estimatedSavedTokens ?? 0)}</span>
                    <span className="text-emerald-400">·</span>
                    <span>≈ {formatMoney(totals?.estimatedSavedUsd ?? 0, "USD")}</span>
                  </span>
                </div>
              )}

              {/* 2. Tedcub's 3 Unique Savings Engines */}
              <div className="mt-4 grid w-full grid-cols-3 gap-3 max-md:grid-cols-1 max-md:gap-2.5">
                {/* Engine 1: Silent Rollover */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-emerald-600" />
                      {isZh ? "静默切段减负" : "Silent Rollover"}
                    </span>
                    <span className="text-[10.5px] font-medium text-emerald-600 tabular-nums">
                      {isInitializedEmpty
                        ? isZh
                          ? "已就绪"
                          : "Ready"
                        : isZh
                          ? `${mech?.rollover.count ?? 0} 次`
                          : `${mech?.rollover.count ?? 0}x`}
                    </span>
                  </div>

                  <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-[20px] font-semibold tracking-tight text-slate-900">
                      {isInitializedEmpty
                        ? formatPresetLabel(effectiveLimit)
                        : formatCompactTokens(tedcubDepth)}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isInitializedEmpty
                        ? isZh
                          ? "软切阈值已预设"
                          : "Soft limit armed"
                        : `vs ${formatCompactTokens(baseDepth)}`}
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      style={{ width: `${tedcubDepthBarPct}%` }}
                      className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    />
                  </div>
                  <div className="mt-2 text-[10.5px] text-slate-500">
                    {isZh ? "单次轻装上阵 · 不背长历史雪球" : "Light per-call context, no snowball"}
                  </div>
                </div>

                {/* Engine 2: >200K 2x Cliff Shield */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-sky-600" />
                      {isZh ? "200K 悬崖防护" : "200K Cliff Shield"}
                    </span>
                    <span className="text-[10.5px] font-medium text-sky-600 tabular-nums">
                      {isInitializedEmpty
                        ? isZh
                          ? "已布防"
                          : "Armed"
                        : avoidedCliffTurns > 0
                          ? isZh
                            ? `挡 ${avoidedCliffTurns} 次`
                            : `-${avoidedCliffTurns} hits`
                          : isZh
                            ? "零撞线"
                            : "0 hits"}
                    </span>
                  </div>

                  <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-[20px] font-semibold tracking-tight text-slate-900">
                      {isInitializedEmpty ? "200K" : `${safeRatePct}%`}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isInitializedEmpty
                        ? isZh
                          ? "警戒线已就绪"
                          : "Cliff guard ready"
                        : isZh
                          ? "稳压低价区"
                          : "in base tier"}
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      style={{
                        width: `${
                          isInitializedEmpty || isInitialLoading
                            ? 0
                            : Math.min(100, Math.round((mech?.cliffShield.safeRate ?? 1) * 100))
                        }%`,
                      }}
                      className="h-full rounded-full bg-sky-500 transition-all duration-500"
                    />
                  </div>
                  <div className="mt-2 text-[10.5px] text-slate-500">
                    {isZh ? "避开超 200K 长文 2× 翻倍计费" : "Avoids >200K 2x long-context cliff"}
                  </div>
                </div>

                {/* Engine 3: Sparse External SOP + Frozen Prefix KV Lock */}
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-teal-600" />
                      {isZh ? "SOP 外置 + 前缀锁" : "SOP & Prefix Lock"}
                    </span>
                    <span className="text-[10.5px] font-medium text-teal-600 tabular-nums">
                      {isInitializedEmpty
                        ? isZh
                          ? "已锁定"
                          : "Locked"
                        : isZh
                          ? `${totals?.turns ?? 0} 轮`
                          : `${totals?.turns ?? 0}t`}
                    </span>
                  </div>

                  <div className="mt-2 flex items-baseline gap-1.5 tabular-nums">
                    <span className="text-[20px] font-semibold tracking-tight text-slate-900">
                      {isInitializedEmpty ? (isZh ? "就绪" : "Ready") : `${hitRatePct}%`}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isInitializedEmpty
                        ? isZh
                          ? "首轮起记录命中"
                          : "KV cache ready"
                        : isZh
                          ? "KV 命中"
                          : "KV hit"}
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      style={{
                        width: `${isInitializedEmpty || isInitialLoading ? 0 : Math.min(100, Math.round(hitRate * 100))}%`,
                      }}
                      className="h-full rounded-full bg-teal-500 transition-all duration-500"
                    />
                  </div>
                  <div className="mt-2 text-[10.5px] text-slate-500">
                    {isZh ? "记忆按需唤起 · 护航厂商缓存命中" : "On-demand SOP · Preserves KV prefix"}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Native CLI vs Tedcub Billable Consumption Comparison Chart */}
            <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 max-md:px-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className="text-[12.5px] font-semibold text-slate-900">
                    {isZh ? "每日消耗对照" : "Daily Billable Comparison"}
                  </span>
                  <div className="flex items-center gap-2.5 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-400" />
                      {isZh ? "官方客户端预计" : "Official Client"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      {isZh ? "Tedcub 实际" : "Tedcub Actual"}
                    </span>
                  </div>
                </div>

                {activeDay && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 tabular-nums">
                    <span className="font-medium text-slate-800">{formatShortDate(activeDay.date)}</span>
                    <span className="text-slate-400">
                      {formatCompactTokens(activeDay.baselineBillableTokens)} →{" "}
                      <span className="font-medium text-slate-800">
                        {formatCompactTokens(activeDay.tedcubBillableTokens)}
                      </span>
                    </span>
                    <span className="font-medium text-emerald-600">
                      {isZh
                        ? `净省 ${formatCompactTokens(activeDay.estimatedSavedTokens)}`
                        : `-${formatCompactTokens(activeDay.estimatedSavedTokens)}`}
                    </span>
                  </div>
                )}
              </div>

              {dailySeries.length === 0 || chartGeom.maxVal === 0 ? (
                <div className="mt-3 flex h-32 items-center justify-center rounded-xl bg-slate-50/60 text-xs text-slate-400">
                  {isZh ? "开始对话后自动生成对照曲线" : "Comparison chart will appear after your first turns"}
                </div>
              ) : (
                <div className="mt-3">
                  <svg
                    viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                    className="h-[136px] w-full overflow-visible select-none"
                    onMouseLeave={() => setHoveredIdx(null)}
                  >
                    <defs>
                      <linearGradient id={`base-gap-${uid}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.01" />
                      </linearGradient>
                      <linearGradient id={`tedcub-area-${uid}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10b981" stopOpacity="0.26" />
                        <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {[0, 0.5, 1].map((ratio, idx) => {
                      const y = chartGeom.padTop + (chartGeom.baseY - chartGeom.padTop) * ratio;
                      return (
                        <line
                          key={idx}
                          x1={chartGeom.padX}
                          y1={y}
                          x2={chartGeom.W - chartGeom.padX}
                          y2={y}
                          stroke="currentColor"
                          strokeDasharray={ratio === 1 ? undefined : "3 4"}
                          strokeWidth="1"
                          className="text-slate-200/80"
                        />
                      );
                    })}

                    {chartGeom.baseArea && (
                      <path d={chartGeom.baseArea} fill={`url(#base-gap-${uid})`} />
                    )}
                    {chartGeom.baseLine && (
                      <path
                        d={chartGeom.baseLine}
                        fill="none"
                        stroke="#94a3b8"
                        strokeWidth="1.8"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                      />
                    )}

                    {chartGeom.tedcubArea && (
                      <path d={chartGeom.tedcubArea} fill={`url(#tedcub-area-${uid})`} />
                    )}
                    {chartGeom.tedcubLine && (
                      <path
                        d={chartGeom.tedcubLine}
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                      />
                    )}

                    {activeIdx !== null && chartGeom.tedcubPts[activeIdx] && (
                      <g>
                        <line
                          x1={chartGeom.tedcubPts[activeIdx].x}
                          y1={chartGeom.padTop}
                          x2={chartGeom.tedcubPts[activeIdx].x}
                          y2={chartGeom.baseY}
                          stroke="#10b981"
                          strokeWidth="1"
                          strokeDasharray="2 3"
                          className="opacity-50"
                        />
                        <circle
                          cx={chartGeom.basePts[activeIdx].x}
                          cy={chartGeom.basePts[activeIdx].y}
                          r="3.5"
                          fill="#ffffff"
                          stroke="#94a3b8"
                          strokeWidth="2"
                        />
                        <circle
                          cx={chartGeom.tedcubPts[activeIdx].x}
                          cy={chartGeom.tedcubPts[activeIdx].y}
                          r="4.5"
                          fill="#ffffff"
                          stroke="#10b981"
                          strokeWidth="2.5"
                        />
                      </g>
                    )}

                    {dailySeries.map((pt, idx) => {
                      const x = chartGeom.tedcubPts[idx].x;
                      const colW =
                        dailySeries.length > 1
                          ? (chartGeom.W - chartGeom.padX * 2) / dailySeries.length
                          : chartGeom.W;
                      const showLabel =
                        dailySeries.length <= 8 ||
                        idx === 0 ||
                        idx === dailySeries.length - 1 ||
                        idx % 2 === 0;
                      return (
                        <g key={pt.date}>
                          <rect
                            x={x - colW / 2}
                            y={0}
                            width={colW}
                            height={chartGeom.H}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredIdx(idx)}
                            onClick={() => setHoveredIdx(idx)}
                          />
                          {showLabel && (
                            <text
                              x={x}
                              y={chartGeom.H - 2}
                              textAnchor="middle"
                              fill="currentColor"
                              className={`text-[10px] tabular-nums ${
                                activeIdx === idx
                                  ? "text-slate-900 font-semibold"
                                  : "text-slate-400"
                              }`}
                            >
                              {formatShortDate(pt.date)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </section>

            {/* 4. Compact Strategy Bar */}
            <section className="rounded-2xl border border-slate-200/80 bg-slate-50/50 px-5 py-4 max-md:px-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-900">
                  <span>{isZh ? "分段甜点区" : "Segment Sweet Spot"}</span>
                  <span className="text-[11px] font-normal text-slate-400 tabular-nums">
                    {isZh
                      ? `软切 ${formatPresetLabel(effectiveLimit)} · 硬切 ${formatPresetLabel(Math.ceil(effectiveLimit * 1.5))}`
                      : `Soft ${formatPresetLabel(effectiveLimit)} · Hard ${formatPresetLabel(Math.ceil(effectiveLimit * 1.5))}`}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {savedFlash && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                      <Check className="h-3.5 w-3.5" />
                      {isZh ? "已生效" : "Saved"}
                    </span>
                  )}
                  {currentMode === "manual" && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleRestoreAuto}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:text-slate-900 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {isZh ? "恢复自动" : "Auto"}
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-5 gap-1.5">
                {presets.map((limit) => {
                  const isSelected = effectiveLimit === limit;
                  const isRec = recommendedLimit === limit;
                  return (
                    <button
                      key={limit}
                      type="button"
                      disabled={saving}
                      onClick={() => handleSelectLimit(limit)}
                      className={`flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-medium transition disabled:opacity-60 ${
                        isSelected
                          ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                          : "border-slate-200/90 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      <span className="tabular-nums">{formatPresetLabel(limit)}</span>
                      {isRec && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isSelected ? "bg-emerald-400" : "bg-emerald-500"
                          }`}
                          title={isZh ? "当前模型推荐" : "Recommended for active model"}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/70 pt-3 text-[12px]">
                <label className="flex cursor-pointer items-center gap-2.5 text-slate-700">
                  <span className="font-medium">{isZh ? "自动接力摘要" : "Auto Baton"}</span>
                  <button
                    type="button"
                    role="switch"
                    disabled={saving}
                    aria-checked={autoRolloverBaton}
                    onClick={() =>
                      void persistPatch({ autoRolloverBaton: !autoRolloverBaton })
                    }
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50 ${
                      autoRolloverBaton ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                        autoRolloverBaton ? "translate-x-4.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </label>

                <div className="flex items-center gap-2 text-slate-700">
                  <span className="font-medium">{isZh ? "衔接原话" : "Carryover"}</span>
                  <select
                    value={carryoverTurns}
                    disabled={saving}
                    onChange={(e) =>
                      void persistPatch({ rolloverCarryoverTurns: Number(e.target.value) })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-slate-400 disabled:opacity-50"
                  >
                    <option value={0}>{isZh ? "0 轮" : "0 turns"}</option>
                    <option value={1}>{isZh ? "1 轮" : "1 turn"}</option>
                    <option value={2}>{isZh ? "2 轮（推荐）" : "2 turns (Rec)"}</option>
                    <option value={4}>{isZh ? "4 轮" : "4 turns"}</option>
                  </select>
                </div>
              </div>
            </section>

            {/* Single, Non-Repetitive Transparent Footnote */}
            <p className="pb-2 text-center text-[10.5px] text-slate-400">
              {isZh
                ? `* 同等厂商缓存折扣下与${data?.summary.benchmark.labelZh ?? "模拟被动压缩基线（167K / 270K / 700K）"}反事实对照（间隔 >24h 归零、已扣切段冷启），金额按公开 API 参考价估算`
                : `* Counterfactual vs ${data?.summary.benchmark.labelEn ?? "Simulated Passive Baseline (167K / 270K / 700K)"} under equal provider cache discount (24h reset, net of rollover cold-start)`}
            </p>
          </div>
        ) : (
          /* TAB 2: RAW USAGE & API VALUE MONITOR */
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
            {/* 1. 5-Second Hero: Total API Equivalent Value + Subscription ROI */}
            <section className="rounded-2xl border border-slate-200/80 bg-slate-50/60 px-6 py-5 max-md:px-4">
              <div className="flex flex-col items-center text-center">
                <span className="text-[11px] font-medium tracking-wide text-slate-400">
                  {isZh ? "官方 API 等价市值" : "ESTIMATED API EQUIVALENT VALUE"}
                </span>

                <div className="mt-1.5 flex items-baseline justify-center tabular-nums">
                  <span className="text-[44px] leading-none font-semibold tracking-tight text-slate-900">
                    {formatMoney(rawApiUsd, "USD")}
                  </span>
                </div>

                {isInitialLoading ? (
                  <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1 text-[11.5px] font-medium text-slate-500 shadow-2xs ring-1 ring-slate-200/80">
                    {isZh ? "正在同步账单统计..." : "Syncing usage metrics..."}
                  </div>
                ) : isInitializedEmpty ? (
                  <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-3.5 py-1 text-[11.5px] font-medium text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>
                      {isZh
                        ? "已完成首次初始化 · 首轮对话后自动记录真实用量与账单"
                        : "Initialized · Usage & API value will populate after your first turn"}
                    </span>
                  </div>
                ) : (
                  <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-2 rounded-full bg-white px-3.5 py-1 text-[11.5px] font-medium text-slate-600 shadow-2xs ring-1 ring-slate-200/80 tabular-nums">
                    <span>
                      {isZh
                        ? `原始总计 ${formatCompactTokens(rawTotalTokens)} Token`
                        : `${formatCompactTokens(rawTotalTokens)} Raw Tokens`}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span>
                      {isZh ? `${rawUsage?.turns ?? totals?.turns ?? 0} 轮` : `${rawUsage?.turns ?? totals?.turns ?? 0} turns`}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span>
                      {isZh
                        ? `${formatCompactTokens(rawUsage?.toolCalls ?? 0)} 次工具调用`
                        : `${formatCompactTokens(rawUsage?.toolCalls ?? 0)} tool calls`}
                    </span>
                  </div>
                )}
              </div>
            </section>

            {/* 2. Raw Token Composition (3 clean cards) */}
            <section className="grid grid-cols-3 gap-3 max-md:grid-cols-1 max-md:gap-2.5">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>{isZh ? "新鲜输入 Input" : "Fresh Input"}</span>
                  <span className="text-[10.5px] font-medium text-sky-600 tabular-nums">
                    {freshSharePct}%
                  </span>
                </div>
                <div className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900 tabular-nums">
                  {formatCompactTokens(rawFreshInput)}
                </div>
                <div className="mt-1.5 text-[10.5px] text-slate-500">
                  {isZh ? "按官方全价计费的新增上下文" : "Uncached prompt tokens at full rate"}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>{isZh ? "缓存读取 Cache" : "Cache Read"}</span>
                  <span className="text-[10.5px] font-medium text-emerald-600 tabular-nums">
                    {cacheSharePct}%
                  </span>
                </div>
                <div className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900 tabular-nums">
                  {formatCompactTokens(rawCacheRead)}
                </div>
                <div className="mt-1.5 text-[10.5px] text-slate-500">
                  {isZh ? "命中厂商缓存 · 按官方缓存折扣计价" : "Provider KV cache at official discount"}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>{isZh ? "模型输出 Output" : "Output"}</span>
                  <span className="text-[10.5px] font-medium text-violet-600 tabular-nums">
                    {outputSharePct}%
                  </span>
                </div>
                <div className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900 tabular-nums">
                  {formatCompactTokens(rawOutput)}
                </div>
                <div className="mt-1.5 text-[10.5px] text-slate-500">
                  {isZh ? "回复文本与工具调用参数生成" : "Generated replies & tool calls"}
                </div>
              </div>
            </section>

            {/* 3. Per-Model / Per-Engine Breakdown */}
            <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 max-md:px-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
                  <Cpu className="h-3.5 w-3.5 text-sky-500" />
                  {isZh ? "按模型与引擎明细" : "Breakdown by Model & Provider"}
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {isZh ? `${rawByModel.length} 个通道` : `${rawByModel.length} models`}
                </span>
              </div>

              {rawByModel.length === 0 ? (
                <div className="mt-3 flex h-24 items-center justify-center rounded-xl bg-slate-50/60 text-xs text-slate-400">
                  {isZh ? "当前周期暂无调用记录" : "No model calls recorded in this window"}
                </div>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {rawByModel.map((item) => {
                    const share = rawTotalTokens > 0 ? Math.max(2, Math.round((item.totalTokens / rawTotalTokens) * 100)) : 0;
                    return (
                      <div key={`${item.provider}::${item.model}`} className="py-2.5 first:pt-1 last:pb-1">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[12.5px] font-medium text-slate-900">
                              {item.model}
                            </span>
                            <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                              {item.provider}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
                            <span className="text-[11.5px] text-slate-500">
                              {formatCompactTokens(item.totalTokens)}
                            </span>
                            <span className="min-w-[58px] text-right text-[12.5px] font-semibold text-slate-900">
                              {formatMoney(item.apiEquivalentUsd, "USD")}
                            </span>
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between gap-3 text-[10.5px] text-slate-400 tabular-nums">
                          <span>
                            {isZh
                              ? `${item.turns} 轮 · 输入 ${formatCompactTokens(item.freshInputTokens)} · 缓存 ${formatCompactTokens(item.cacheReadTokens)} · 输出 ${formatCompactTokens(item.outputTokens)}`
                              : `${item.turns}t · In ${formatCompactTokens(item.freshInputTokens)} · Cache ${formatCompactTokens(item.cacheReadTokens)} · Out ${formatCompactTokens(item.outputTokens)}`}
                          </span>
                        </div>

                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            style={{ width: `${share}%` }}
                            className="h-full rounded-full bg-sky-500/80 transition-all duration-500"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 4. Daily Raw Token Trend */}
            <section className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 max-md:px-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12.5px] font-semibold text-slate-900">
                  {isZh ? "每日原始用量" : "Daily Raw Token Volume"}
                </span>

                {rawActiveDay && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-600 tabular-nums">
                    <span className="font-medium text-slate-800">{formatShortDate(rawActiveDay.date)}</span>
                    <span className="font-medium text-sky-600">
                      {formatCompactTokens(
                        rawActiveDay.rawTotalTokens ??
                          rawActiveDay.freshInputTokens + rawActiveDay.cacheReadTokens + rawActiveDay.outputTokens,
                      )}
                    </span>
                    <span className="text-slate-400">
                      ≈ {formatMoney(rawActiveDay.rawApiEquivalentUsd ?? 0, "USD")}
                    </span>
                  </div>
                )}
              </div>

              {dailySeries.length === 0 || rawChartGeom.maxVal === 0 ? (
                <div className="mt-3 flex h-32 items-center justify-center rounded-xl bg-slate-50/60 text-xs text-slate-400">
                  {isZh ? "开始对话后自动记录每日原始用量" : "Daily raw usage will appear after your first turns"}
                </div>
              ) : (
                <div className="mt-3">
                  <svg
                    viewBox={`0 0 ${rawChartGeom.W} ${rawChartGeom.H}`}
                    className="h-[136px] w-full overflow-visible select-none"
                    onMouseLeave={() => setRawHoveredIdx(null)}
                  >
                    <defs>
                      <linearGradient id={`raw-area-${uid}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.25" />
                        <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {[0, 0.5, 1].map((ratio, idx) => {
                      const y = rawChartGeom.padTop + (rawChartGeom.baseY - rawChartGeom.padTop) * ratio;
                      return (
                        <line
                          key={idx}
                          x1={rawChartGeom.padX}
                          y1={y}
                          x2={rawChartGeom.W - rawChartGeom.padX}
                          y2={y}
                          stroke="currentColor"
                          strokeDasharray={ratio === 1 ? undefined : "3 4"}
                          strokeWidth="1"
                          className="text-slate-200/80"
                        />
                      );
                    })}

                    {rawChartGeom.area && (
                      <path d={rawChartGeom.area} fill={`url(#raw-area-${uid})`} />
                    )}
                    {rawChartGeom.line && (
                      <path
                        d={rawChartGeom.line}
                        fill="none"
                        stroke="#0ea5e9"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                      />
                    )}

                    {rawActiveIdx !== null && rawChartGeom.pts[rawActiveIdx] && (
                      <g>
                        <line
                          x1={rawChartGeom.pts[rawActiveIdx].x}
                          y1={rawChartGeom.padTop}
                          x2={rawChartGeom.pts[rawActiveIdx].x}
                          y2={rawChartGeom.baseY}
                          stroke="#0ea5e9"
                          strokeWidth="1"
                          strokeDasharray="2 3"
                          className="opacity-50"
                        />
                        <circle
                          cx={rawChartGeom.pts[rawActiveIdx].x}
                          cy={rawChartGeom.pts[rawActiveIdx].y}
                          r="4.5"
                          fill="#ffffff"
                          stroke="#0ea5e9"
                          strokeWidth="2.5"
                        />
                      </g>
                    )}

                    {dailySeries.map((pt, idx) => {
                      const x = rawChartGeom.pts[idx].x;
                      const colW =
                        dailySeries.length > 1
                          ? (rawChartGeom.W - rawChartGeom.padX * 2) / dailySeries.length
                          : rawChartGeom.W;
                      const showLabel =
                        dailySeries.length <= 8 ||
                        idx === 0 ||
                        idx === dailySeries.length - 1 ||
                        idx % 2 === 0;
                      return (
                        <g key={pt.date}>
                          <rect
                            x={x - colW / 2}
                            y={0}
                            width={colW}
                            height={rawChartGeom.H}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setRawHoveredIdx(idx)}
                            onClick={() => setRawHoveredIdx(idx)}
                          />
                          {showLabel && (
                            <text
                              x={x}
                              y={rawChartGeom.H - 2}
                              textAnchor="middle"
                              fill="currentColor"
                              className={`text-[10px] tabular-nums ${
                                rawActiveIdx === idx
                                  ? "text-slate-900 font-semibold"
                                  : "text-slate-400"
                              }`}
                            >
                              {formatShortDate(pt.date)}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </section>

            {/* Transparent Billing Footnote */}
            <p className="pb-2 text-center text-[10.5px] text-slate-400">
              {isZh
                ? "* 按各模型子代及免费/本地模型对应的云端公开 API 美元参考价估算等价市值（含缓存折扣 + 输出单价 + >200K 悬崖）"
                : "* Market-equivalent USD value estimated via per-model public cloud API rates (incl. cache discount, output rate & >200K cliff; free & local models valued at cloud equivalents)"}
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
