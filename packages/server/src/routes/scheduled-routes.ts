import type { Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { SchedulerRunner } from "../scheduler-runner.js";

export interface ScheduleRouteDeps {
  kernel: SopKernel;
  schedulerRunner: SchedulerRunner;
}

/** Scheduled Tasks (Timers & Cron)：/api/schedules/* */
export function registerScheduleRoutes(app: Hono, deps: ScheduleRouteDeps): void {
  const { kernel, schedulerRunner } = deps;

  app.get("/api/schedules", (c) => {
    const roomId = c.req.query("roomId") || undefined;
    const statusParam = c.req.query("status") || undefined;
    const status =
      statusParam && ["active", "paused", "completed", "error"].includes(statusParam)
        ? (statusParam as "active" | "paused" | "completed" | "error")
        : undefined;
    return c.json({ tasks: kernel.listScheduledTasks({ roomId, status }) });
  });

  app.post("/api/schedules", async (c) => {
    try {
      const body = await c.req.json();
      const kindRaw = String(body.kind || "once").trim();
      const kind = (["once", "interval", "cron"].includes(kindRaw) ? kindRaw : "once") as
        | "once"
        | "interval"
        | "cron";
      const task = kernel.createScheduledTask({
        title: typeof body.title === "string" ? body.title : undefined,
        mode: body.mode === "notify" ? "notify" : "execute",
        roomId: String(body.roomId || ""),
        personaId: typeof body.personaId === "string" ? body.personaId : undefined,
        personaName: typeof body.personaName === "string" ? body.personaName : undefined,
        personaAvatar: typeof body.personaAvatar === "string" ? body.personaAvatar : undefined,
        prompt: String(body.prompt || ""),
        kind,
        runAt: typeof body.runAt === "string" ? body.runAt : undefined,
        delaySeconds:
          typeof body.delaySeconds === "number" && Number.isFinite(body.delaySeconds)
            ? body.delaySeconds
            : undefined,
        intervalSeconds:
          typeof body.intervalSeconds === "number" && Number.isFinite(body.intervalSeconds)
            ? body.intervalSeconds
            : undefined,
        cronExpr: typeof body.cronExpr === "string" ? body.cronExpr : undefined,
        maxRuns:
          typeof body.maxRuns === "number" && Number.isFinite(body.maxRuns)
            ? body.maxRuns
            : body.maxRuns === null
              ? null
              : undefined,
        createdBy: body.createdBy === "ai" ? "ai" : "user",
      });
      return c.json({ task }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.patch("/api/schedules/:id", async (c) => {
    const id = c.req.param("id");
    try {
      const body = await c.req.json();
      const task = kernel.updateScheduledTask(id, {
        title: typeof body.title === "string" ? body.title : undefined,
        mode:
          body.mode === "notify" || body.mode === "execute"
            ? (body.mode as "notify" | "execute")
            : undefined,
        roomId: typeof body.roomId === "string" ? body.roomId : undefined,
        personaId: typeof body.personaId === "string" ? body.personaId : undefined,
        personaName: typeof body.personaName === "string" ? body.personaName : undefined,
        personaAvatar: typeof body.personaAvatar === "string" ? body.personaAvatar : undefined,
        prompt: typeof body.prompt === "string" ? body.prompt : undefined,
        kind:
          typeof body.kind === "string" && ["once", "interval", "cron"].includes(body.kind)
            ? (body.kind as "once" | "interval" | "cron")
            : undefined,
        runAt: typeof body.runAt === "string" ? body.runAt : undefined,
        delaySeconds:
          typeof body.delaySeconds === "number" && Number.isFinite(body.delaySeconds)
            ? body.delaySeconds
            : undefined,
        intervalSeconds:
          typeof body.intervalSeconds === "number" && Number.isFinite(body.intervalSeconds)
            ? body.intervalSeconds
            : undefined,
        cronExpr: typeof body.cronExpr === "string" ? body.cronExpr : undefined,
        status:
          typeof body.status === "string" &&
          ["active", "paused", "completed", "error"].includes(body.status)
            ? (body.status as "active" | "paused" | "completed" | "error")
            : undefined,
        maxRuns:
          typeof body.maxRuns === "number" && Number.isFinite(body.maxRuns)
            ? body.maxRuns
            : body.maxRuns === null
              ? null
              : undefined,
        viewed: typeof body.viewed === "boolean" ? body.viewed : undefined,
        viewedAt:
          typeof body.viewedAt === "string" || body.viewedAt === null
            ? body.viewedAt
            : undefined,
      });
      return c.json({ task });
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("not found") ? 404 : 400);
    }
  });

  app.post("/api/schedules/:id/run", async (c) => {
    const id = c.req.param("id");
    try {
      const res = await schedulerRunner.runTaskNow(id);
      return c.json(res);
    } catch (err) {
      const msg = (err as Error).message;
      return c.json({ error: msg }, msg.includes("not found") ? 404 : 400);
    }
  });

  app.delete("/api/schedules/completed", (c) => {
    const modeParam = c.req.query("mode");
    const mode =
      modeParam === "notify" || modeParam === "execute" ? modeParam : undefined;
    const removed = kernel.clearCompletedScheduledTasks(mode);
    return c.json({ ok: true, removed });
  });

  app.delete("/api/schedules/:id", (c) => {
    const id = c.req.param("id");
    schedulerRunner.cancelTask(id);
    const deleted = kernel.deleteScheduledTask(id);
    if (!deleted) return c.json({ error: "Scheduled task not found" }, 404);
    return c.json({ ok: true, id });
  });
}
