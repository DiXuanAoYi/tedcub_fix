import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { registerMissionControlRoutes } from "./routes/mission-control-routes.js";

test("GET /api/mission-control/snapshot aggregates runs, approvals, goals, schedules, forks, and audit", async () => {
  const app = new Hono();
  const now = Date.now();
  registerMissionControlRoutes(app, {
    startedAtMs: now - 5_000,
    kernel: {
      listRooms: () => [
        {
          id: "r1",
          name: "主开发室",
          icon: "🛠️",
          kind: "direct",
          runState: { goal: "完成重构" },
          goalState: {
            autoContinue: true,
            status: "paused",
            hopsUsed: 3,
            maxHops: 10,
            pauseReason: "waiting user",
            updatedAt: "2026-12-22T03:00:00.000Z",
          },
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-22T03:00:00.000Z",
        },
        {
          id: "r2",
          name: "主开发室 · B模型",
          icon: "🛠️",
          kind: "direct",
          preferredLlm: { mode: "openai-compatible", model: "gpt-4.1" },
          forkOrigin: {
            sourceRoomId: "r1",
            sourceRoomName: "主开发室",
            sourceSegmentId: "seg_001",
            sourceMessageId: "msg_10",
            forkedAt: "2026-12-22T03:10:00.000Z",
            mode: "after",
            copiedMessageCount: 6,
            label: "B模型",
          },
          createdAt: "2026-12-22T03:10:00.000Z",
          updatedAt: "2026-12-22T03:10:00.000Z",
        },
      ],
      listScheduledTasks: () => [
        {
          id: "t1",
          title: "日报汇总",
          mode: "execute",
          kind: "cron",
          status: "active",
          roomId: "r1",
          prompt: "汇总",
          nextRunAt: new Date(now + 60_000).toISOString(),
          runCount: 2,
        },
        {
          id: "t2",
          title: "失败巡检",
          mode: "execute",
          kind: "once",
          status: "error",
          roomId: "r1",
          prompt: "巡检",
          lastError: "timeout",
          runCount: 1,
        },
      ],
    } as any,
    engine: {
      getLlmPublicConfig: () => ({ mode: "anthropic", model: "claude-sonnet" }),
      authManager: {
        listPending: () => [
          {
            id: "ap1",
            roomId: "r1",
            toolName: "run_command",
            summary: "npm test",
            createdAt: new Date(now - 2_000).toISOString(),
          },
        ],
        getAuditLog: () => [{ id: "aud1", decision: "allow", toolName: "read_file" }],
      },
    } as any,
    activeTurnHub: {
      listActiveRunDetails: () => [
        {
          roomId: "r1",
          runId: "run_1",
          kind: "chat",
          source: "chat",
          status: "waiting_approval",
          startedAt: now - 3_000,
          model: "claude-sonnet",
          personaName: "高致远",
          userTextPreview: "执行检查",
          stepCount: 4,
          pendingApprovalCount: 1,
        },
      ],
      abortRun: () => ({ aborted: true, roomId: "r1" }),
    } as any,
    getTrafficLight: () => ({ light: "yellow", heavyUsed: 1, heavyLimit: 2, scanUsed: 0, scanLimit: 2 }) as any,
  });

  const res = await app.request("/api/mission-control/snapshot");
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.summary.runningCount, 1);
  assert.equal(data.summary.waitingApprovalCount, 1);
  assert.equal(data.summary.pendingApprovalCount, 1);
  assert.equal(data.summary.goalPausedCount, 1);
  assert.equal(data.summary.scheduleActiveCount, 1);
  assert.equal(data.summary.scheduleErrorCount, 1);
  assert.equal(data.summary.scheduleDueSoonCount, 1);
  assert.equal(data.summary.forkedCount, 1);
  assert.equal(data.activeRuns[0].roomName, "主开发室");
  assert.equal(data.scheduledTasks[0].id, "t2"); // errors sorted first
  assert.equal(data.forkedRooms[0].sourceRoomId, "r1");
  assert.equal(data.recentAudit.length, 1);
});

test("POST /api/mission-control/abort-all aborts every active run and room turn", async () => {
  const app = new Hono();
  const abortedRuns: string[] = [];
  const abortedRooms: string[] = [];

  registerMissionControlRoutes(app, {
    kernel: { listRooms: () => [], listScheduledTasks: () => [] } as any,
    engine: {
      getLlmPublicConfig: () => ({ mode: "anthropic", model: "claude-sonnet" }),
      authManager: { listPending: () => [], getAuditLog: () => [] },
      abortRoomTurn: (roomId: string) => abortedRooms.push(roomId),
    } as any,
    activeTurnHub: {
      listActiveRunDetails: () => [
        { roomId: "r1", runId: "run_1" },
        { roomId: "r2", runId: "run_2" },
      ],
      abortRun: (runId: string) => {
        abortedRuns.push(runId);
        return { aborted: true, roomId: null };
      },
    } as any,
    getTrafficLight: () => ({ light: "green" }) as any,
  });

  const res = await app.request("/api/mission-control/abort-all", { method: "POST" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.abortedCount, 2);
  assert.deepEqual(abortedRuns, ["run_1", "run_2"]);
  assert.deepEqual(abortedRooms, ["r1", "r2"]);
});
