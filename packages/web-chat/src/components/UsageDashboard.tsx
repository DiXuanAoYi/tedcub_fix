import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, BarChart3, Coins, Gauge, Loader2, RefreshCw, ShieldAlert, Wallet, X } from "lucide-react";
import {
  api,
  isConflictError,
  type UsageAlertConfig,
  type UsageAlertItem,
  type UsageAlertMetrics,
} from "../api";
import { formatTokenCount } from "../utils/composer-assists";

/**
 * 用量与成本看板 (Usage & cost dashboard).
 * Data: GET /api/usage/dashboard?days=N (trace ledger aggregation, USD list-price equivalent).
 * - Daily trend (stacked bars: fresh input / cache read / output)
 * - Per-room ranking
 * - Cache hit rate
 * - Monthly budget alert (threshold kept in localStorage)
 */
interface UsageDashboardProps {
  open: boolean;
  onClose: () => void;
  isZh: boolean;
}

interface DailyPoint {
  date: string;
  turns: number;
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  rawTotalTokens: number;
  rawApiEquivalentUsd: number;
}

interface RoomRow {
  roomId: string;
  name: string;
  kind: string;
  icon: string;
  turns: number;
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheHitRate: number;
  apiEquivalentUsd: number;
  apiEquivalentCny: number;
}

interface DashboardPayload {
  ok: boolean;
  days: number;
  totals: {
    turns: number;
    freshInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    totalPromptTokens: number;
    cacheHitRate: number;
  };
  rawUsage: {
    turns: number;
    toolCalls: number;
    freshInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
    totalTokens: number;
    apiEquivalentUsd: number;
    apiEquivalentCny: number;
  };
  daily: DailyPoint[];
  byRoom: RoomRow[];
  roomCount: number;
  monthToDate: {
    monthStart: string;
    turns: number;
    totalTokens: number;
    cacheHitRate: number;
    apiEquivalentUsd: number;
    apiEquivalentCny: number;
  };
  usdToCnyRate: number;
  alertConfig?: UsageAlertConfig | null;
  alerts?: UsageAlertItem[];
  alertMetrics?: UsageAlertMetrics | null;
  error?: string;
}

const BUDGET_KEY = "tedcub_usage_budget_v1";

function loadBudgetUsd(): number {
  try {
    const raw = window.localStorage.getItem(BUDGET_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { monthlyUsd?: number };
    const v = Number(parsed?.monthlyUsd);
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function saveBudgetUsd(v: number): void {
  try {
    window.localStorage.setItem(BUDGET_KEY, JSON.stringify({ monthlyUsd: v }));
  } catch {
    // ignore quota errors
  }
}

function formatUsd(v: number): string {
  const n = Number(v) || 0;
  if (n === 0) return "$0";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

function formatPct(ratio: number): string {
  const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
  if (pct > 0 && pct < 1) return "<1%";
  return `${pct.toFixed(pct >= 99 ? 1 : 0)}%`;
}

export function UsageDashboard({ open, onClose, isZh }: UsageDashboardProps) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [budgetUsd, setBudgetUsd] = useState<number>(() => loadBudgetUsd());
  const [budgetDraft, setBudgetDraft] = useState<string>(() => {
    const v = loadBudgetUsd();
    return v > 0 ? String(v) : "";
  });
  const [alertConfig, setAlertConfig] = useState<UsageAlertConfig | null>(null);
  const [alerts, setAlerts] = useState<UsageAlertItem[]>([]);
  const [alertMetrics, setAlertMetrics] = useState<UsageAlertMetrics | null>(null);
  const [dailyDraft, setDailyDraft] = useState("");
  const [failRateDraft, setFailRateDraft] = useState("");
  const [alertsEnabledDraft, setAlertsEnabledDraft] = useState(true);
  const [alertSaving, setAlertSaving] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);

  const syncAlertState = useCallback((cfg: UsageAlertConfig | null | undefined, items?: UsageAlertItem[], metrics?: UsageAlertMetrics | null) => {
    if (cfg) {
      setAlertConfig(cfg);
      setAlertsEnabledDraft(cfg.enabled);
      setBudgetUsd(cfg.monthlyCostUsd);
      setBudgetDraft(cfg.monthlyCostUsd > 0 ? String(cfg.monthlyCostUsd) : "");
      setDailyDraft(cfg.dailyCostUsd > 0 ? String(cfg.dailyCostUsd) : "");
      setFailRateDraft(cfg.failureRatePct > 0 ? String(cfg.failureRatePct) : "");
    }
    if (Array.isArray(items)) setAlerts(items);
    if (metrics !== undefined) setAlertMetrics(metrics);
  }, []);

  const load = useCallback(async (rangeDays: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/usage/dashboard?days=${encodeURIComponent(String(rangeDays))}`);
      const json = (await res.json()) as DashboardPayload;
      if (!json?.ok) throw new Error(json?.error || (isZh ? "加载失败" : "Failed to load"));
      setData(json);
      syncAlertState(json.alertConfig, json.alerts, json.alertMetrics);
    } catch (err) {
      setError((err as Error)?.message || (isZh ? "加载失败" : "Failed to load"));
    } finally {
      setLoading(false);
    }
  }, [isZh, syncAlertState]);

  useEffect(() => {
    if (!open) return;
    void load(days);
  }, [open, days, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const daily = data?.daily || [];
  const maxDaily = useMemo(
    () => Math.max(1, ...daily.map((d) => Math.max(d.rawTotalTokens || 0, 0))),
    [daily],
  );
  const rooms = data?.byRoom || [];
  const maxRoom = Math.max(1, ...rooms.map((r) => r.totalTokens || 0));

  const monthUsd = data?.monthToDate?.apiEquivalentUsd || 0;
  const monthCny = data?.monthToDate?.apiEquivalentCny || 0;
  const budgetRatio = budgetUsd > 0 ? monthUsd / budgetUsd : 0;
  const budgetTone =
    budgetUsd <= 0 ? "idle" : budgetRatio >= 1 ? "danger" : budgetRatio >= 0.8 ? "warn" : "ok";

  const applyBudget = async () => {
    const parseThreshold = (raw: string, max: number) => {
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0;
    };
    const nextMonthly = parseThreshold(budgetDraft, 100000);
    const nextDaily = parseThreshold(dailyDraft, 100000);
    const nextFailRate = parseThreshold(failRateDraft, 100);
    setBudgetUsd(nextMonthly);
    saveBudgetUsd(nextMonthly);

    if (!alertConfig) {
      setAlertMsg(isZh ? "已保存本地月度预算" : "Saved local monthly budget");
      return;
    }
    setAlertSaving(true);
    setAlertMsg(null);
    try {
      const res = await api.updateUsageAlerts({
        enabled: alertsEnabledDraft,
        monthlyCostUsd: nextMonthly,
        dailyCostUsd: nextDaily,
        failureRatePct: nextFailRate,
        expectedUpdatedAt: alertConfig.updatedAt,
      });
      syncAlertState(res.config, res.alerts, res.metrics);
      setAlertMsg(isZh ? "告警阈值已保存到服务端" : "Alert thresholds saved");
    } catch (err) {
      if (isConflictError(err)) {
        setAlertMsg(
          isZh
            ? "告警配置已被其他窗口更新，已刷新最新值"
            : "Alert config changed elsewhere; reloaded latest",
        );
        void load(days);
      } else {
        setAlertMsg((err as Error).message || (isZh ? "保存失败" : "Save failed"));
      }
    } finally {
      setAlertSaving(false);
    }
  };

  if (!open) return null;

  const rangeBtn = (d: number, label: string) => (
    <button
      key={d}
      type="button"
      onClick={() => setDays(d)}
      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
        days === d ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-600" />
            <span className="text-[13.5px] font-semibold text-slate-900">
              {isZh ? "用量与成本看板" : "Usage & cost dashboard"}
            </span>
            {data && (
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                {days === 0 ? (isZh ? "全部时间" : "All time") : isZh ? `近 ${days} 天` : `Last ${days} days`}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5">
              {rangeBtn(7, isZh ? "7 天" : "7d")}
              {rangeBtn(30, isZh ? "30 天" : "30d")}
              {rangeBtn(0, isZh ? "全部" : "All")}
            </div>
            <button
              type="button"
              onClick={() => void load(days)}
              title={isZh ? "刷新" : "Refresh"}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title={isZh ? "关闭" : "Close"}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
              {error}
            </div>
          )}
          {!data && loading && (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              {isZh ? "正在汇总用量…" : "Aggregating usage…"}
            </div>
          )}

          {data && (
            <>
              {/* Stat cards */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500">
                    <Gauge className="h-3 w-3" />
                    {isZh ? "模型调用" : "Model calls"}
                  </div>
                  <div className="mt-1 text-[19px] font-semibold tabular-nums text-slate-900">
                    {data.rawUsage.turns}
                  </div>
                  <div className="text-[10.5px] text-slate-400">
                    {isZh ? `工具调用 ${data.rawUsage.toolCalls}` : `Tool calls ${data.rawUsage.toolCalls}`}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500">
                    <Coins className="h-3 w-3" />
                    {isZh ? "总 tokens" : "Total tokens"}
                  </div>
                  <div className="mt-1 text-[19px] font-semibold tabular-nums text-slate-900">
                    {formatTokenCount(data.rawUsage.totalTokens)}
                  </div>
                  <div className="truncate text-[10.5px] text-slate-400">
                    {isZh
                      ? `新输入 ${formatTokenCount(data.rawUsage.freshInputTokens)} · 缓存读 ${formatTokenCount(data.rawUsage.cacheReadTokens)} · 输出 ${formatTokenCount(data.rawUsage.outputTokens)}`
                      : `fresh ${formatTokenCount(data.rawUsage.freshInputTokens)} · cache ${formatTokenCount(data.rawUsage.cacheReadTokens)} · out ${formatTokenCount(data.rawUsage.outputTokens)}`}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500">
                    <BarChart3 className="h-3 w-3" />
                    {isZh ? "缓存命中率" : "Cache hit rate"}
                  </div>
                  <div className="mt-1 text-[19px] font-semibold tabular-nums text-slate-900">
                    {formatPct(data.totals.cacheHitRate || 0)}
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.max(0, Math.min(100, (data.totals.cacheHitRate || 0) * 100))}%` }}
                    />
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-slate-500">
                    <Wallet className="h-3 w-3" />
                    {isZh ? "估算费用（API 等价）" : "Est. cost (API equiv.)"}
                  </div>
                  <div className="mt-1 text-[19px] font-semibold tabular-nums text-slate-900">
                    {formatUsd(data.rawUsage.apiEquivalentUsd)}
                  </div>
                  <div className="text-[10.5px] text-slate-400">
                    ≈ ¥{data.rawUsage.apiEquivalentCny.toFixed(2)} · {isZh ? "按参考价" : "list-price"}
                  </div>
                </div>
              </div>

              {/* Daily trend */}
              <div className="mt-4 rounded-xl border border-slate-200/80 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-slate-800">
                    {isZh ? "每日用量趋势" : "Daily token trend"}
                  </span>
                  <span className="flex items-center gap-2.5 text-[10px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2 w-2 rounded-sm bg-blue-500" />
                      {isZh ? "新输入" : "fresh"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2 w-2 rounded-sm bg-slate-300" />
                      {isZh ? "缓存读" : "cache"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2 w-2 rounded-sm bg-emerald-500" />
                      {isZh ? "输出" : "output"}
                    </span>
                  </span>
                </div>
                {daily.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">
                    {isZh ? "该时间范围内暂无用量记录" : "No usage recorded in this range"}
                  </div>
                ) : (
                  <div className="flex h-32 items-end gap-[3px]">
                    {daily.map((d) => {
                      const total = Math.max(1, d.rawTotalTokens || 0);
                      const h = Math.max(2, Math.round((total / maxDaily) * 112));
                      const freshH = Math.round((Math.max(0, d.freshInputTokens) / total) * h);
                      const cacheH = Math.round((Math.max(0, d.cacheReadTokens) / total) * h);
                      const outH = Math.max(0, h - freshH - cacheH);
                      return (
                        <div
                          key={d.date}
                          className="flex min-w-0 flex-1 flex-col items-center justify-end"
                          title={`${d.date}\n${isZh ? "合计" : "total"} ${formatTokenCount(d.rawTotalTokens)} · ${isZh ? "调用" : "calls"} ${d.turns} · ${formatUsd(d.rawApiEquivalentUsd)}`}
                        >
                          <div className="flex w-full max-w-[26px] flex-col-reverse overflow-hidden rounded-t-sm">
                            <div style={{ height: `${freshH}px` }} className="w-full bg-blue-500/85" />
                            <div style={{ height: `${cacheH}px` }} className="w-full bg-slate-300" />
                            <div style={{ height: `${outH}px` }} className="w-full bg-emerald-500/85" />
                          </div>
                          <div className="mt-1 w-full truncate text-center text-[8.5px] tabular-nums text-slate-400">
                            {d.date.slice(5)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Per-room ranking */}
              <div className="mt-3 rounded-xl border border-slate-200/80 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-slate-800">
                    {isZh ? "按房间用量排行" : "Usage by room"}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {isZh ? `共 ${data.roomCount} 个房间` : `${data.roomCount} rooms`}
                  </span>
                </div>
                {rooms.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-slate-400">
                    {isZh ? "暂无房间用量" : "No room usage yet"}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {rooms.slice(0, 10).map((r) => (
                      <div key={r.roomId} className="flex items-center gap-2 text-[11px]">
                        <span className="w-[30%] min-w-0 truncate text-slate-700" title={`${r.name} · ${r.roomId}`}>
                          {r.icon ? `${r.icon} ` : ""}
                          {r.name}
                        </span>
                        <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-blue-400/80"
                            style={{ width: `${Math.max(2, Math.round((r.totalTokens / maxRoom) * 100))}%` }}
                          />
                        </div>
                        <span className="w-16 shrink-0 text-right tabular-nums text-slate-600">
                          {formatTokenCount(r.totalTokens)}
                        </span>
                        <span className="w-14 shrink-0 text-right tabular-nums text-slate-400">
                          {formatUsd(r.apiEquivalentUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Active server-side alerts banner */}
              {alerts.length > 0 && (
                <div className="mb-3 space-y-1.5">
                  {alerts.map((al) => (
                    <div
                      key={al.id}
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] ${
                        al.severity === "danger"
                          ? "border-rose-200 bg-rose-50 text-rose-800"
                          : "border-amber-200 bg-amber-50 text-amber-800"
                      }`}
                    >
                      {al.severity === "danger" ? (
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      )}
                      <div className="flex-1">
                        <span className="font-semibold">
                          {isZh ? al.message : al.messageEn}
                        </span>
                      </div>
                      <span className="shrink-0 rounded bg-white/70 px-1.5 py-0.5 text-[10px] font-medium tabular-nums">
                        {al.windowLabel}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Month-to-date budget & alert thresholds */}
              <div
                className={`mt-3 rounded-xl border p-3 ${
                  budgetTone === "danger" || alerts.some((a) => a.severity === "danger")
                    ? "border-rose-200 bg-rose-50/70"
                    : budgetTone === "warn" || alerts.length > 0
                      ? "border-amber-200 bg-amber-50/70"
                      : "border-slate-200/80"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-800">
                    <Wallet className="h-3.5 w-3.5" />
                    {isZh ? "成本与失败率告警阈值" : "Cost & error-rate alert thresholds"}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <label className="inline-flex cursor-pointer items-center gap-1 text-slate-600">
                      <input
                        type="checkbox"
                        checked={alertsEnabledDraft}
                        onChange={(e) => setAlertsEnabledDraft(e.target.checked)}
                        className="h-3 w-3 accent-slate-900"
                      />
                      {isZh ? "启用" : "On"}
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-500">
                      <span>{isZh ? "24h $" : "24h $"}</span>
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        value={dailyDraft}
                        onChange={(e) => setDailyDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void applyBudget();
                        }}
                        placeholder={isZh ? "关闭" : "off"}
                        className="w-16 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right text-[11px] text-slate-900 outline-none focus:border-blue-400"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-500">
                      <span>{isZh ? "月 $" : "Mo $"}</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={budgetDraft}
                        onChange={(e) => setBudgetDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void applyBudget();
                        }}
                        placeholder={isZh ? "关闭" : "off"}
                        className="w-16 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right text-[11px] text-slate-900 outline-none focus:border-blue-400"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-500">
                      <span>{isZh ? "失败率 %" : "Err %"}</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={failRateDraft}
                        onChange={(e) => setFailRateDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void applyBudget();
                        }}
                        placeholder={isZh ? "关闭" : "off"}
                        className="w-14 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-right text-[11px] text-slate-900 outline-none focus:border-blue-400"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={alertSaving}
                      onClick={() => void applyBudget()}
                      className="rounded-md bg-slate-900 px-2.5 py-1 text-[10.5px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-60"
                    >
                      {alertSaving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save"}
                    </button>
                  </div>
                </div>
                {alertMetrics && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
                    <span>
                      {isZh
                        ? `近 ${alertMetrics.windowHours}h：${formatUsd(alertMetrics.windowCostUsd)} · ${alertMetrics.windowTurns} 轮`
                        : `${alertMetrics.windowHours}h: ${formatUsd(alertMetrics.windowCostUsd)} · ${alertMetrics.windowTurns} turns`}
                    </span>
                    <span
                      className={
                        alertConfig &&
                        alertConfig.failureRatePct > 0 &&
                        alertMetrics.windowTurns >= alertConfig.minSamplesForRate &&
                        alertMetrics.windowFailureRatePct >= alertConfig.failureRatePct
                          ? "font-semibold text-rose-600"
                          : ""
                      }
                    >
                      {isZh
                        ? `失败率 ${alertMetrics.windowFailureRatePct.toFixed(1)}% (${alertMetrics.windowFailedTurns}/${alertMetrics.windowTurns})`
                        : `Error rate ${alertMetrics.windowFailureRatePct.toFixed(1)}% (${alertMetrics.windowFailedTurns}/${alertMetrics.windowTurns})`}
                    </span>
                    {alertMsg && <span className="font-medium text-blue-700">{alertMsg}</span>}
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>
                    {isZh ? "本月已用 " : "Spent this month "}
                    <b className="tabular-nums text-slate-900">{formatUsd(monthUsd)}</b>
                    <span className="text-slate-400"> (≈ ¥{monthCny.toFixed(2)})</span>
                    {budgetUsd > 0 && (
                      <>
                        {isZh ? " / 预算 " : " / budget "}
                        <b className="tabular-nums text-slate-900">{formatUsd(budgetUsd)}</b>
                      </>
                    )}
                  </span>
                  <span className="tabular-nums text-slate-500">
                    {isZh ? `累计 ${data.monthToDate.turns} 轮 · ${formatTokenCount(data.monthToDate.totalTokens)} tokens` : `${data.monthToDate.turns} turns · ${formatTokenCount(data.monthToDate.totalTokens)} tokens`}
                  </span>
                </div>
                {budgetUsd > 0 && (
                  <>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/80 ring-1 ring-slate-200">
                      <div
                        className={`h-full rounded-full transition-[width] ${
                          budgetTone === "danger"
                            ? "bg-rose-500"
                            : budgetTone === "warn"
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                        }`}
                        style={{ width: `${Math.min(100, Math.round(budgetRatio * 100))}%` }}
                      />
                    </div>
                    <div
                      className={`mt-1.5 text-[10.5px] ${
                        budgetTone === "danger"
                          ? "font-medium text-rose-700"
                          : budgetTone === "warn"
                            ? "font-medium text-amber-700"
                            : "text-slate-500"
                      }`}
                    >
                      {budgetTone === "danger"
                        ? isZh
                          ? `已超出本月预算 ${formatPct(budgetRatio)} — 建议降低思考档位、缩短上下文或压缩对话。`
                          : `Over budget (${formatPct(budgetRatio)} of the monthly cap).`
                        : budgetTone === "warn"
                          ? isZh
                            ? `已用掉本月预算的 ${formatPct(budgetRatio)}，留意后续用量。`
                            : `${formatPct(budgetRatio)} of the monthly budget used.`
                          : isZh
                            ? `已用 ${formatPct(budgetRatio)}，预算充足。`
                            : `${formatPct(budgetRatio)} of the budget used.`}
                    </div>
                  </>
                )}
                {budgetUsd <= 0 && (
                  <div className="mt-1.5 text-[10.5px] text-slate-400">
                    {isZh
                      ? "填一个美元月预算并保存（例如 5），超过 80% 变黄、超过 100% 变红提醒。"
                      : "Set a monthly USD budget (e.g. 5); amber at 80%, red over 100%."}
                  </div>
                )}
              </div>

              <div className="mt-3 text-[10px] leading-snug text-slate-400">
                {isZh
                  ? "数据来源：本机每轮对话的用量轨迹；费用是按参考 API 价折算的估算值（缓存读取按 10% 计），仅用于趋势与预算提醒。"
                  : "Source: local per-turn usage traces; costs are list-price estimates (cache reads billed at 10%)."}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
