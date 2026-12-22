import type { Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine, TrafficLightSnapshot } from "@chat-sop/harness-pi";
import type { ActiveTurnHub } from "../active-turns.js";

export interface MissionControlRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  getTrafficLight: () => TrafficLightSnapshot;
  startedAtMs?: number;
}

/**
 * Mission Control global runtime console routes.
 * - GET  /api/mission-control/snapshot
 * - POST /api/mission-control/abort-all
 */
export function registerMissionControlRoutes(app: Hono, deps: MissionControlRouteDeps): void {
  const { kernel, engine, activeTurnHub, getTrafficLight } = deps;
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
        goalActiveCount: goalRooms.filter((g) => g.status === "active" || g.autoContinue).length,
        goalPausedCount: goalRooms.filter((g) => g.status === "paused").length,
        scheduleActiveCount: scheduleCounts.active,
        scheduleErrorCount: scheduleCounts.error,
        scheduleDueSoonCount: scheduleCounts.dueSoon,
        forkedCount: forkedAll.length,
        totalRooms: rooms.length,
      },
      activeRuns,
      pendingApprovals,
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
