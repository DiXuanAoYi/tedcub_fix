import type { Hono } from "hono";
import {
  aggregateTokenOptimizationSummary,
  type SopKernel,
  type TurnTrace,
} from "@chat-sop/sop-kernel";
import type { AuditTrailStore } from "../audit-webhooks.js";
import type { UsageAlertConfig, UsageAlertStore } from "../usage-alerts.js";
import {
  buildConflictPayload,
  checkConcurrencyPrecondition,
  computeEntityEtag,
  setConcurrencyHeaders,
} from "../concurrency.js";

/**
 * Usage & cost dashboard (「用量与成本看板」) + server-side cost / failure-rate alerts.
 *
 * GET /api/usage/dashboard?days=30
 * - totals / daily series / per-model breakdown: reused from aggregateTokenOptimizationSummary
 * - per-room ranking: group traces by roomId -> aggregate each group (top 20 by tokens)
 * - monthToDate: calendar-month spend for client-side budget alerts
 * - alerts / alertConfig / alertMetrics: evaluated by UsageAlertStore when wired
 *
 * GET /api/usage/alerts — current threshold config + live alert evaluation (with ETag)
 * PUT /api/usage/alerts — persist threshold config (supports If-Match / expectedUpdatedAt)
 */
export interface UsageDashboardRouteDeps {
  kernel: SopKernel;
  alertStore?: UsageAlertStore;
  auditStore?: AuditTrailStore;
}

interface RoomUsageRow {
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

function startOfMonthMs(nowMs: number): number {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
}

function traceTsMs(t: TurnTrace): number {
  const ms = Date.parse(t.timestamp || "");
  return Number.isFinite(ms) ? ms : 0;
}

export function registerUsageDashboardRoutes(app: Hono, deps: UsageDashboardRouteDeps): void {
  app.get("/api/usage/dashboard", (c) => {
    const daysParam = c.req.query("days");
    const daysRaw = daysParam !== undefined && daysParam.trim() !== "" ? Number(daysParam) : NaN;
    const days = Number.isFinite(daysRaw) && daysRaw >= 0 ? Math.min(365, Math.floor(daysRaw)) : 30;
    const nowMs = Date.now();
    const traces = deps.kernel.listAllTraces();
    const summary = aggregateTokenOptimizationSummary(traces, { days, nowMs });
    const cutoffMs = days > 0 ? nowMs - days * 86_400_000 : 0;

    const roomsById = new Map<string, { name: string; kind: string; icon: string }>();
    try {
      for (const r of deps.kernel.listRooms()) {
        roomsById.set(r.id, {
          name: r.name || r.id,
          kind: r.kind || "unknown",
          icon: r.icon || "",
        });
      }
    } catch {
      // room list unavailable — fall back to raw room ids
    }

    const grouped = new Map<string, TurnTrace[]>();
    for (const t of traces) {
      const ts = traceTsMs(t);
      if (cutoffMs > 0 && ts > 0 && ts < cutoffMs) continue;
      const id = t.roomId || "unknown";
      const list = grouped.get(id);
      if (list) list.push(t);
      else grouped.set(id, [t]);
    }

    const byRoom: RoomUsageRow[] = [];
    for (const [roomId, list] of grouped) {
      const s = aggregateTokenOptimizationSummary(list, { days: 0, nowMs });
      const meta = roomsById.get(roomId);
      byRoom.push({
        roomId,
        name: meta?.name || (roomId === "unknown" ? "未归属房间" : roomId),
        kind: meta?.kind || "unknown",
        icon: meta?.icon || "",
        turns: s.rawUsage.turns,
        freshInputTokens: s.rawUsage.freshInputTokens,
        cacheReadTokens: s.rawUsage.cacheReadTokens,
        cacheWriteTokens: s.rawUsage.cacheWriteTokens,
        outputTokens: s.rawUsage.outputTokens,
        totalTokens: s.rawUsage.totalTokens,
        cacheHitRate: s.totals.cacheHitRate,
        apiEquivalentUsd: s.rawUsage.apiEquivalentUsd,
        apiEquivalentCny: s.rawUsage.apiEquivalentCny,
      });
    }
    byRoom.sort((a, b) => b.totalTokens - a.totalTokens);
    const byRoomTop = byRoom.slice(0, 20);

    const monthStart = startOfMonthMs(nowMs);
    const monthTraces = traces.filter((t) => traceTsMs(t) >= monthStart);
    const month = aggregateTokenOptimizationSummary(monthTraces, { days: 0, nowMs });

    const alertEval = deps.alertStore
      ? deps.alertStore.evaluateAndMaybeAudit(traces, deps.auditStore, nowMs)
      : null;

    return c.json({
      ok: true,
      days,
      generatedAt: new Date(nowMs).toISOString(),
      severityThresholds: { warn: 0.8, danger: 1 },
      totals: summary.totals,
      rawUsage: summary.rawUsage,
      daily: summary.dailySeries,
      mechanisms: summary.mechanisms,
      byRoom: byRoomTop,
      roomCount: byRoom.length,
      monthToDate: {
        monthStart: new Date(monthStart).toISOString(),
        turns: month.rawUsage.turns,
        totalTokens: month.rawUsage.totalTokens,
        cacheHitRate: month.totals.cacheHitRate,
        apiEquivalentUsd: month.rawUsage.apiEquivalentUsd,
        apiEquivalentCny: month.rawUsage.apiEquivalentCny,
      },
      usdToCnyRate: summary.usdToCnyRate,
      alertConfig: deps.alertStore ? deps.alertStore.getConfig() : null,
      alerts: alertEval?.alerts ?? [],
      alertMetrics: alertEval?.metrics ?? null,
    });
  });

  app.get("/api/usage/alerts", (c) => {
    if (!deps.alertStore) {
      return c.json({ ok: false, error: "Usage alert store not configured" }, 503);
    }
    const config = deps.alertStore.getConfig();
    const traces = deps.kernel.listAllTraces();
    const evaluation = deps.alertStore.evaluateAndMaybeAudit(traces, deps.auditStore);
    const etag = computeEntityEtag("usage-alerts", config.updatedAt, config);
    setConcurrencyHeaders(c, etag, config.updatedAt);
    return c.json({
      ok: true,
      config,
      etag,
      alerts: evaluation.alerts,
      metrics: evaluation.metrics,
    });
  });

  app.put("/api/usage/alerts", async (c) => {
    if (!deps.alertStore) {
      return c.json({ ok: false, error: "Usage alert store not configured" }, 503);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json({ ok: false, error: "Invalid JSON object payload" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
    }
    const current = deps.alertStore.getConfig();
    const currentEtag = computeEntityEtag("usage-alerts", current.updatedAt, current);
    const check = checkConcurrencyPrecondition({
      ifMatchHeader: c.req.header("if-match"),
      body,
      currentEtag,
      currentUpdatedAt: current.updatedAt,
    });
    if (!check.ok) {
      setConcurrencyHeaders(c, currentEtag, current.updatedAt);
      return c.json(
        buildConflictPayload({ entityLabel: "告警配置", check, extra: { config: current } }),
        409,
      );
    }
    const config = deps.alertStore.updateConfig(body as Partial<UsageAlertConfig>);
    const traces = deps.kernel.listAllTraces();
    const evaluation = deps.alertStore.evaluateAndMaybeAudit(traces, deps.auditStore);
    deps.auditStore?.record({
      category: "system",
      action: "usage.alert_config_updated",
      outcome: "ok",
      title: "更新成本与失败率告警阈值",
      detail: `日阈值 $${config.dailyCostUsd} · 月阈值 $${config.monthlyCostUsd} · 失败率 ${config.failureRatePct}%`,
      meta: {
        enabled: config.enabled,
        dailyCostUsd: config.dailyCostUsd,
        monthlyCostUsd: config.monthlyCostUsd,
        failureRatePct: config.failureRatePct,
        windowHours: config.windowHours,
      },
    });
    const etag = computeEntityEtag("usage-alerts", config.updatedAt, config);
    setConcurrencyHeaders(c, etag, config.updatedAt);
    return c.json({
      ok: true,
      config,
      etag,
      alerts: evaluation.alerts,
      metrics: evaluation.metrics,
    });
  });
}
