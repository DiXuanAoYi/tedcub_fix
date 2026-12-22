import fs from "node:fs";
import path from "node:path";
import { aggregateTokenOptimizationSummary, type TurnTrace } from "@chat-sop/sop-kernel";
import type { AuditTrailStore } from "./audit-webhooks.js";

/**
 * Cost & failure-rate alert threshold store and evaluator.
 *
 * - All thresholds default to `0` (disabled) so fresh installs produce zero false alerts.
 * - `warnRatio` (default 0.8) governs when an amber warning fires before crossing 100% (danger).
 * - Deduplicates audit log emission per `(kind, severity)` with a 30-minute cooldown so polling
 *   the usage dashboard never floods `tedcub-audit-log.jsonl`.
 */

export interface UsageAlertConfig {
  enabled: boolean;
  /** Alert when rolling window (default 24h) cost reaches this USD amount. 0 = disabled. */
  dailyCostUsd: number;
  /** Alert when calendar month-to-date cost reaches this USD amount. 0 = disabled. */
  monthlyCostUsd: number;
  /** Alert when error rate (%) over rolling window reaches this percentage (1-100). 0 = disabled. */
  failureRatePct: number;
  /** Minimum turns in window before evaluating failure-rate alerts. */
  minSamplesForRate: number;
  /** Lookback window in hours for daily cost & failure-rate evaluation. */
  windowHours: number;
  /** Ratio threshold for "warn" severity (0.1 - 0.99, default 0.8). */
  warnRatio: number;
  /** Whether threshold crossings are recorded to the unified audit log. */
  emitAuditLog: boolean;
  updatedAt: string;
}

export type UsageAlertKind = "daily_cost" | "monthly_cost" | "failure_rate";
export type UsageAlertSeverity = "warn" | "danger";

export interface UsageAlertItem {
  id: string;
  kind: UsageAlertKind;
  severity: UsageAlertSeverity;
  current: number;
  threshold: number;
  ratio: number;
  unit: "usd" | "pct";
  windowLabel: string;
  message: string;
  messageEn: string;
}

export interface UsageAlertMetrics {
  windowHours: number;
  windowTurns: number;
  windowFailedTurns: number;
  windowFailureRatePct: number;
  windowCostUsd: number;
  windowCostCny: number;
  monthCostUsd: number;
  monthCostCny: number;
  monthTurns: number;
  evaluatedAt: string;
}

export interface UsageAlertEvaluation {
  alerts: UsageAlertItem[];
  metrics: UsageAlertMetrics;
}

const DEFAULT_CONFIG: Omit<UsageAlertConfig, "updatedAt"> = {
  enabled: true,
  dailyCostUsd: 0,
  monthlyCostUsd: 0,
  failureRatePct: 0,
  minSamplesForRate: 5,
  windowHours: 24,
  warnRatio: 0.8,
  emitAuditLog: true,
};

const AUDIT_COOLDOWN_MS = 30 * 60_000;

function clampNonNegative(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, Math.round(n * 1000) / 1000);
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampRatio(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0.1, Math.min(0.99, Math.round(n * 100) / 100));
}

function startOfMonthMs(nowMs: number): number {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
}

function traceTsMs(t: TurnTrace): number {
  const ms = Date.parse(t.timestamp || "");
  return Number.isFinite(ms) ? ms : 0;
}

export function sanitizeUsageAlertConfig(
  patch: Partial<UsageAlertConfig>,
  base?: UsageAlertConfig,
): UsageAlertConfig {
  const src = base || { ...DEFAULT_CONFIG, updatedAt: new Date(0).toISOString() };
  return {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : src.enabled,
    dailyCostUsd:
      patch.dailyCostUsd !== undefined
        ? clampNonNegative(patch.dailyCostUsd, src.dailyCostUsd, 100_000)
        : src.dailyCostUsd,
    monthlyCostUsd:
      patch.monthlyCostUsd !== undefined
        ? clampNonNegative(patch.monthlyCostUsd, src.monthlyCostUsd, 1_000_000)
        : src.monthlyCostUsd,
    failureRatePct:
      patch.failureRatePct !== undefined
        ? clampNonNegative(patch.failureRatePct, src.failureRatePct, 100)
        : src.failureRatePct,
    minSamplesForRate:
      patch.minSamplesForRate !== undefined
        ? clampInt(patch.minSamplesForRate, src.minSamplesForRate, 1, 500)
        : src.minSamplesForRate,
    windowHours:
      patch.windowHours !== undefined
        ? clampInt(patch.windowHours, src.windowHours, 1, 168)
        : src.windowHours,
    warnRatio:
      patch.warnRatio !== undefined ? clampRatio(patch.warnRatio, src.warnRatio) : src.warnRatio,
    emitAuditLog:
      typeof patch.emitAuditLog === "boolean" ? patch.emitAuditLog : src.emitAuditLog,
    updatedAt: typeof patch.updatedAt === "string" && patch.updatedAt ? patch.updatedAt : src.updatedAt,
  };
}

export function evaluateUsageAlerts(
  traces: TurnTrace[],
  config: UsageAlertConfig,
  nowMs = Date.now(),
): UsageAlertEvaluation {
  const windowHours = Math.max(1, Math.min(168, config.windowHours || 24));
  const windowCutoff = nowMs - windowHours * 3_600_000;
  const windowTraces = traces.filter((t) => {
    const ts = traceTsMs(t);
    return ts > 0 && ts >= windowCutoff;
  });
  const windowSummary = aggregateTokenOptimizationSummary(windowTraces, { days: 0, nowMs });
  const windowFailedTurns = windowTraces.filter((t) => t.status === "error").length;
  const windowTurns = windowTraces.length;
  const windowFailureRatePct =
    windowTurns > 0 ? Math.round((windowFailedTurns / windowTurns) * 1000) / 10 : 0;

  const monthCutoff = startOfMonthMs(nowMs);
  const monthTraces = traces.filter((t) => traceTsMs(t) >= monthCutoff);
  const monthSummary = aggregateTokenOptimizationSummary(monthTraces, { days: 0, nowMs });

  const metrics: UsageAlertMetrics = {
    windowHours,
    windowTurns,
    windowFailedTurns,
    windowFailureRatePct,
    windowCostUsd: windowSummary.rawUsage.apiEquivalentUsd,
    windowCostCny: windowSummary.rawUsage.apiEquivalentCny,
    monthCostUsd: monthSummary.rawUsage.apiEquivalentUsd,
    monthCostCny: monthSummary.rawUsage.apiEquivalentCny,
    monthTurns: monthSummary.rawUsage.turns,
    evaluatedAt: new Date(nowMs).toISOString(),
  };

  const alerts: UsageAlertItem[] = [];
  if (!config.enabled) {
    return { alerts, metrics };
  }

  const warnRatio = clampRatio(config.warnRatio, 0.8);

  if (config.dailyCostUsd > 0) {
    const ratio = metrics.windowCostUsd / config.dailyCostUsd;
    if (ratio >= warnRatio) {
      const severity: UsageAlertSeverity = ratio >= 1 ? "danger" : "warn";
      alerts.push({
        id: `alert_daily_cost_${severity}`,
        kind: "daily_cost",
        severity,
        current: metrics.windowCostUsd,
        threshold: config.dailyCostUsd,
        ratio: Math.round(ratio * 1000) / 1000,
        unit: "usd",
        windowLabel: `${windowHours}h`,
        message:
          severity === "danger"
            ? `近 ${windowHours}h 费用 $${metrics.windowCostUsd.toFixed(2)} 已超过阈值 $${config.dailyCostUsd.toFixed(2)}`
            : `近 ${windowHours}h 费用 $${metrics.windowCostUsd.toFixed(2)} 已达阈值 $${config.dailyCostUsd.toFixed(2)} 的 ${Math.round(ratio * 100)}%`,
        messageEn:
          severity === "danger"
            ? `${windowHours}h spend $${metrics.windowCostUsd.toFixed(2)} exceeded threshold $${config.dailyCostUsd.toFixed(2)}`
            : `${windowHours}h spend $${metrics.windowCostUsd.toFixed(2)} reached ${Math.round(ratio * 100)}% of $${config.dailyCostUsd.toFixed(2)}`,
      });
    }
  }

  if (config.monthlyCostUsd > 0) {
    const ratio = metrics.monthCostUsd / config.monthlyCostUsd;
    if (ratio >= warnRatio) {
      const severity: UsageAlertSeverity = ratio >= 1 ? "danger" : "warn";
      alerts.push({
        id: `alert_monthly_cost_${severity}`,
        kind: "monthly_cost",
        severity,
        current: metrics.monthCostUsd,
        threshold: config.monthlyCostUsd,
        ratio: Math.round(ratio * 1000) / 1000,
        unit: "usd",
        windowLabel: "MTD",
        message:
          severity === "danger"
            ? `本月累计费用 $${metrics.monthCostUsd.toFixed(2)} 已超出预算 $${config.monthlyCostUsd.toFixed(2)}`
            : `本月累计费用 $${metrics.monthCostUsd.toFixed(2)} 已达预算 $${config.monthlyCostUsd.toFixed(2)} 的 ${Math.round(ratio * 100)}%`,
        messageEn:
          severity === "danger"
            ? `MTD spend $${metrics.monthCostUsd.toFixed(2)} exceeded budget $${config.monthlyCostUsd.toFixed(2)}`
            : `MTD spend $${metrics.monthCostUsd.toFixed(2)} reached ${Math.round(ratio * 100)}% of $${config.monthlyCostUsd.toFixed(2)}`,
      });
    }
  }

  if (config.failureRatePct > 0 && windowTurns >= config.minSamplesForRate) {
    const ratio = windowFailureRatePct / config.failureRatePct;
    if (ratio >= warnRatio) {
      const severity: UsageAlertSeverity = ratio >= 1 ? "danger" : "warn";
      alerts.push({
        id: `alert_failure_rate_${severity}`,
        kind: "failure_rate",
        severity,
        current: windowFailureRatePct,
        threshold: config.failureRatePct,
        ratio: Math.round(ratio * 1000) / 1000,
        unit: "pct",
        windowLabel: `${windowHours}h`,
        message:
          severity === "danger"
            ? `近 ${windowHours}h 失败率 ${windowFailureRatePct.toFixed(1)}% (${windowFailedTurns}/${windowTurns}) 已超过阈值 ${config.failureRatePct.toFixed(1)}%`
            : `近 ${windowHours}h 失败率 ${windowFailureRatePct.toFixed(1)}% (${windowFailedTurns}/${windowTurns}) 接近阈值 ${config.failureRatePct.toFixed(1)}%`,
        messageEn:
          severity === "danger"
            ? `${windowHours}h error rate ${windowFailureRatePct.toFixed(1)}% (${windowFailedTurns}/${windowTurns}) exceeded ${config.failureRatePct.toFixed(1)}%`
            : `${windowHours}h error rate ${windowFailureRatePct.toFixed(1)}% (${windowFailedTurns}/${windowTurns}) approaching ${config.failureRatePct.toFixed(1)}%`,
      });
    }
  }

  return { alerts, metrics };
}

export class UsageAlertStore {
  private readonly filePath: string | null;
  private config: UsageAlertConfig;
  private readonly lastEmittedAt = new Map<string, number>();

  constructor(dataDir?: string) {
    this.filePath = dataDir ? path.join(dataDir, "tedcub-usage-alerts.json") : null;
    this.config = {
      ...DEFAULT_CONFIG,
      updatedAt: "1970-01-01T00:00:00.000Z",
    };
    this.load();
  }

  private load(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const raw = fs.readFileSync(this.filePath, "utf8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(raw) as Partial<UsageAlertConfig>;
      this.config = sanitizeUsageAlertConfig(parsed, this.config);
    } catch {
      // keep defaults on corrupted config file
    }
  }

  private save(): void {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  getConfig(): UsageAlertConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<UsageAlertConfig>): UsageAlertConfig {
    this.config = sanitizeUsageAlertConfig(
      { ...patch, updatedAt: new Date().toISOString() },
      this.config,
    );
    this.save();
    return this.getConfig();
  }

  evaluateAndMaybeAudit(
    traces: TurnTrace[],
    auditStore?: AuditTrailStore,
    nowMs = Date.now(),
  ): UsageAlertEvaluation {
    const result = evaluateUsageAlerts(traces, this.config, nowMs);
    if (auditStore && this.config.emitAuditLog && result.alerts.length > 0) {
      for (const alert of result.alerts) {
        const key = `${alert.kind}:${alert.severity}`;
        const prev = this.lastEmittedAt.get(key) || 0;
        if (nowMs - prev < AUDIT_COOLDOWN_MS) continue;
        this.lastEmittedAt.set(key, nowMs);
        auditStore.record({
          category: "system",
          action: "usage.alert_triggered",
          outcome: alert.severity === "danger" ? "error" : "info",
          title: alert.message,
          detail: `当前 ${alert.unit === "usd" ? `$${alert.current.toFixed(2)}` : `${alert.current.toFixed(1)}%`} / 阈值 ${alert.unit === "usd" ? `$${alert.threshold.toFixed(2)}` : `${alert.threshold.toFixed(1)}%`}`,
          meta: {
            kind: alert.kind,
            severity: alert.severity,
            current: alert.current,
            threshold: alert.threshold,
            ratio: alert.ratio,
          },
        });
      }
    }
    return result;
  }
}
