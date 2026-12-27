import type { Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import {
  cliAccountManager,
  type ChatSopEngine,
  type TrafficLightSnapshot,
} from "@chat-sop/harness-pi";
import { EXTERNAL_CLI_PLUGIN_IDS } from "@chat-sop/provider-plugins";
import type { ActiveTurnHub } from "../active-turns.js";
import type { BuiltinBrowserHub } from "../builtin-browser-hub.js";

export interface MissionControlRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  builtinBrowserHub?: BuiltinBrowserHub;
  getTrafficLight: () => TrafficLightSnapshot;
  startedAtMs?: number;
}

/**
 * Mission Control global runtime console routes.
 * - GET  /api/mission-control/snapshot
 * - POST /api/mission-control/abort-all
 */
export function registerMissionControlRoutes(app: Hono, deps: MissionControlRouteDeps): void {
  const { kernel, engine, activeTurnHub, builtinBrowserHub, getTrafficLight } = deps;
  const startedAtMs = deps.startedAtMs ?? Date.now();

  app.get("/api/mission-control/snapshot", (c) => {
    c.header("Cache-Control", "no-store");
    const nowMs = Date.now();
    const rooms = kernel.listRooms();
    const roomById = new Map(rooms.map((r) => [r.id, r]));

    const activeRunDetails = activeTurnHub.listActiveRunDetails();
    const activeRuns = activeRunDetails.map((run) => {
      const room = roomById.get(run.roomId);
      return {
        ...run,
        roomName: room?.name || run.roomId,
        roomIcon: room?.icon || "",
        roomKind: room?.kind || "direct",
        elapsedMs: Math.max(0, nowMs - run.startedAt),
      };
    });

    const pendingApprovals = engine.authManager.listPending().map((item) => {
      const room = item.roomId ? roomById.get(item.roomId) : undefined;
      return {
        ...item,
        roomName: room?.name || item.roomId || "",
        ageMs: Math.max(0, nowMs - (Date.parse(item.createdAt || "") || nowMs)),
      };
    });

    const goalRooms = rooms
      .filter((r) => {
        const g = r.goalState;
        if (!g) return false;
        return Boolean(g.autoContinue || g.status === "paused" || g.status === "active");
      })
      .map((r) => ({
        roomId: r.id,
        name: r.name || r.id,
        icon: r.icon || "",
        kind: r.kind || "direct",
        goal: r.runState?.goal || "",
        status: r.goalState!.status,
        autoContinue: Boolean(r.goalState!.autoContinue),
        hopsUsed: r.goalState!.hopsUsed || 0,
        maxHops: r.goalState!.maxHops || 0,
        pauseReason: r.goalState!.pauseReason || "",
        updatedAt: r.goalState!.updatedAt || r.updatedAt,
      }))
      .sort((a, b) => {
        const rank = (s: string) => (s === "paused" ? 0 : s === "running" ? 1 : 2);
        return rank(a.status) - rank(b.status) || b.updatedAt.localeCompare(a.updatedAt);
      });

    const allTasks = kernel.listScheduledTasks();
    const dueSoonCutoff = nowMs + 24 * 60 * 60 * 1000;
    const scheduleCounts = {
      total: allTasks.length,
      active: 0,
      paused: 0,
      completed: 0,
      error: 0,
      dueSoon: 0,
    };
    for (const task of allTasks) {
      if (task.status === "active") {
        scheduleCounts.active += 1;
        const nextMs = Date.parse(task.nextRunAt || "");
        if (Number.isFinite(nextMs) && nextMs <= dueSoonCutoff) {
          scheduleCounts.dueSoon += 1;
        }
      } else if (task.status === "paused") {
        scheduleCounts.paused += 1;
      } else if (task.status === "completed") {
        scheduleCounts.completed += 1;
      } else if (task.status === "error") {
        scheduleCounts.error += 1;
      }
    }
    const scheduledTasks = allTasks
      .filter((t) => t.status === "error" || t.status === "active" || t.status === "paused")
      .sort((a, b) => {
        const rank = (s: string) => (s === "error" ? 0 : s === "active" ? 1 : 2);
        return (
          rank(a.status) - rank(b.status) ||
          (a.nextRunAt || "9999").localeCompare(b.nextRunAt || "9999")
        );
      })
      .slice(0, 15)
      .map((t) => ({
        id: t.id,
        title: t.title || t.prompt.slice(0, 40),
        mode: t.mode,
        kind: t.kind,
        status: t.status,
        roomId: t.roomId,
        roomName: roomById.get(t.roomId)?.name || t.roomId,
        nextRunAt: t.nextRunAt || null,
        lastRunAt: t.lastRunAt || null,
        lastError: t.lastError || null,
        runCount: t.runCount || 0,
      }));

    const forkedAll = rooms.filter((r) => Boolean(r.forkOrigin));
    const forkedRooms = forkedAll
      .slice()
      .sort((a, b) =>
        (b.forkOrigin?.forkedAt || b.createdAt).localeCompare(a.forkOrigin?.forkedAt || a.createdAt),
      )
      .slice(0, 10)
      .map((r) => ({
        roomId: r.id,
        name: r.name || r.id,
        icon: r.icon || "",
        sourceRoomId: r.forkOrigin!.sourceRoomId,
        sourceRoomName: r.forkOrigin!.sourceRoomName,
        sourceMessageId: r.forkOrigin!.sourceMessageId,
        copiedMessageCount: r.forkOrigin!.copiedMessageCount,
        forkedAt: r.forkOrigin!.forkedAt,
        label: r.forkOrigin!.label || "",
        preferredModel: r.preferredLlm?.model || "",
      }));

    const recentAudit = engine.authManager.getAuditLog(15);
    const trafficLight = getTrafficLight();
    const llm = engine.getLlmPublicConfig();

    const browserControl = builtinBrowserHub?.getControlSnapshot();
    const browserHandoffs = (browserControl?.handoffs || []).map((h) => ({
      ...h,
      ageMs: Math.max(0, nowMs - h.createdAt),
    }));
    const browserApprovals = (browserControl?.approvals || []).map((a) => ({
      ...a,
      ageMs: Math.max(0, nowMs - a.createdAt),
    }));

    const cliAccountAlerts: Array<{
      provider: string;
      accountId: string;
      label: string;
      healthStatus: string;
      cooldownRemainingSec: number;
      hourlyRequests: number;
      softHourlyLimit: number;
      overSoftHourlyLimit: boolean;
      lastErrorMessage?: string | null;
    }> = [];
    for (const provider of EXTERNAL_CLI_PLUGIN_IDS) {
      const pub = cliAccountManager.publicState(provider);
      const softCap = pub.softHourlyLimitPerAccount ?? 0;
      for (const acct of pub.accounts) {
        if (!acct.enabled) continue;
        const isAlert =
          acct.healthStatus === "cooling" ||
          acct.healthStatus === "blocked" ||
          acct.healthStatus === "auth_expired" ||
          Boolean(acct.overSoftHourlyLimit);
        if (!isAlert) continue;
        cliAccountAlerts.push({
          provider,
          accountId: acct.id,
          label: acct.label,
          healthStatus: acct.healthStatus,
          cooldownRemainingSec: acct.cooldownRemainingSec || 0,
          hourlyRequests: acct.hourlyRequests || 0,
          softHourlyLimit: softCap,
          overSoftHourlyLimit: Boolean(acct.overSoftHourlyLimit),
          lastErrorMessage: acct.lastErrorMessage || null,
        });
      }
    }

    const goalPausedCount = goalRooms.filter((g) => g.status === "paused").length;
    const decisionInboxCount =
      pendingApprovals.length +
      browserHandoffs.length +
      browserApprovals.length +
      goalPausedCount +
      cliAccountAlerts.length;

    return c.json({
      timestamp: new Date(nowMs).toISOString(),
      uptimeMs: Math.max(0, nowMs - startedAtMs),
      pid: process.pid,
      activeMode: llm.mode,
      activeModel: llm.model,
      trafficLight,
      summary: {
        runningCount: activeRuns.length,
        waitingApprovalCount: activeRuns.filter((r) => r.status === "waiting_approval").length,
        pendingApprovalCount: pendingApprovals.length,
        browserHandoffCount: browserHandoffs.length,
        browserApprovalCount: browserApprovals.length,
        cliAccountAlertCount: cliAccountAlerts.length,
        decisionInboxCount,
        goalActiveCount: goalRooms.filter((g) => g.status === "active" || g.autoContinue).length,
        goalPausedCount,
        scheduleActiveCount: scheduleCounts.active,
        scheduleErrorCount: scheduleCounts.error,
        scheduleDueSoonCount: scheduleCounts.dueSoon,
        forkedCount: forkedAll.length,
        totalRooms: rooms.length,
      },
      activeRuns,
      pendingApprovals,
      browserHandoffs,
      browserApprovals,
      browserCoDrivingMode: browserControl?.coDrivingMode || "semi-auto",
      cliAccountAlerts,
      goalRooms,
      scheduleCounts,
      scheduledTasks,
      forkedRooms,
      recentAudit,
    });
  });

  app.post("/api/mission-control/abort-all", (c) => {
    const active = activeTurnHub.listActiveRunDetails();
    const runIds: string[] = [];
    for (const item of active) {
      const res = activeTurnHub.abortRun(item.runId, "mission_control_abort_all");
      if (res.aborted) {
        runIds.push(item.runId);
      }
      engine.abortRoomTurn(item.roomId, "mission_control_abort_all");
    }
    return c.json({
      ok: true,
      abortedCount: runIds.length,
      runIds,
    });
  });
}
