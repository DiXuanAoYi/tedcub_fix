import type { Hono } from "hono";
import {
  aggregateTokenOptimizationSummary,
  type SopKernel,
  type TurnTrace,
} from "@chat-sop/sop-kernel";

/**
 * Usage & cost dashboard (「用量与成本看板」).
 *
 * GET /api/usage/dashboard?days=30
 * - totals / daily series / per-model breakdown: reused from aggregateTokenOptimizationSummary
 * - per-room ranking: group traces by roomId -> aggregate each group (top 20 by tokens)
 * - monthToDate: calendar-month spend for client-side budget alerts
 *
 * Pure aggregation over the trace ledger; no new persisted state on the server
 * (budget threshold lives in localStorage on the client).
 */
export interface UsageDashboardRouteDeps {
  kernel: SopKernel;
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
    });
  });
}
