import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { normalizeAppLocale, type SopKernel } from "@chat-sop/sop-kernel";
import type { SquadPipelineRunner } from "../squad-runner.js";

export interface SquadsRouteDeps {
  kernel: SopKernel;
  squadRunner: SquadPipelineRunner;
}

/** Squad Pipelines：/api/squads/*（state / events SSE / execute / resume / stop / abandon / follow-up） */
export function registerSquadsRoutes(app: Hono, deps: SquadsRouteDeps): void {
  const { kernel, squadRunner } = deps;

  app.get("/api/squads/state", (c) => {
    return c.json(squadRunner.getStateSnapshot());
  });

  app.get("/api/squads/events", (c) => {
    c.header("Content-Type", "text/event-stream; charset=utf-8");
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("Connection", "keep-alive");
    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      let writeChain = Promise.resolve();
      let closed = false;
      let resolveDone!: () => void;
      const donePromise = new Promise<void>((r) => {
        resolveDone = r;
      });

      let unsubscribe: (() => void) | null = null;
      const closeSubscriber = () => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        unsubscribe = null;
        resolveDone();
      };

      const enqueue = (fn: () => Promise<unknown>) => {
        writeChain = writeChain
          .then(async () => {
            if (!closed) await fn();
          })
          .catch(() => {
            closeSubscriber();
          });
      };

      stream.onAbort(closeSubscriber);
      const reqSignal = c.req.raw.signal;
      if (reqSignal) {
        if (reqSignal.aborted) {
          closeSubscriber();
        } else {
          reqSignal.addEventListener("abort", closeSubscriber, { once: true });
        }
      }

      enqueue(() => stream.write(": connected\n\n"));
      const snap = squadRunner.getStateSnapshot();
      enqueue(() =>
        stream.writeSSE({
          event: "squad_snapshot",
          data: JSON.stringify({
            type: "squad_snapshot",
            records: snap.records,
            liveFlows: snap.liveFlows,
          }),
        }),
      );

      const heartbeat = setInterval(() => {
        enqueue(() => stream.write(": ping\n\n"));
      }, 20_000);

      try {
        if (!closed) {
          unsubscribe = squadRunner.subscribe((ev) => {
            enqueue(() =>
              stream.writeSSE({
                event: ev.type,
                data: JSON.stringify(ev),
              }),
            );
          });
          await donePromise;
        }
      } finally {
        clearInterval(heartbeat);
        unsubscribe?.();
        unsubscribe = null;
        if (reqSignal) {
          reqSignal.removeEventListener("abort", closeSubscriber);
        }
        await writeChain.catch(() => {});
      }
    });
  });

  app.post("/api/squads/execute", async (c) => {
    const body = await c.req.json();
    try {
      const res = await squadRunner.executeDispatch({
        recordKey: String(body.recordKey || `squad_${Date.now().toString(36)}`),
        sourceRoomId: String(body.sourceRoomId || ""),
        originalUserMessage:
          typeof body.originalUserMessage === "string" ? body.originalUserMessage : undefined,
        hadEarlierDirectHistory: Boolean(body.hadEarlierDirectHistory),
        priorDirectExcerpts: Array.isArray(body.priorDirectExcerpts)
          ? body.priorDirectExcerpts
          : undefined,
        plan: body.plan,
        selectedDelegates: Array.isArray(body.selectedDelegates) ? body.selectedDelegates : [],
        selectedRemovals: Array.isArray(body.selectedRemovals) ? body.selectedRemovals : undefined,
        locale: normalizeAppLocale(body.locale),
      });
      return c.json(res);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/squads/resume", async (c) => {
    const body = await c.req.json();
    try {
      const res = await squadRunner.resumeFlow({
        recordKey: String(body.recordKey || ""),
        mode: body.mode === "skip_current" ? "skip_current" : "with_latest",
        locale: normalizeAppLocale(body.locale),
      });
      if (!res) {
        return c.json({ error: "Paused squad flow not found" }, 404);
      }
      return c.json(res);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  app.post("/api/squads/stop", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const roomId = String(body.roomId || "");
    const source = body.source === "member" ? "member" : "group";
    if (!roomId) return c.json({ error: "roomId is required" }, 400);
    const res = await squadRunner.stopFlowByRoom(roomId, source, {
      reason: typeof body.reason === "string" ? body.reason : undefined,
      keepUserMessage: Boolean(body.keepUserMessage),
      wait: Boolean(body.wait),
      followUpText: typeof body.followUpText === "string" ? body.followUpText : undefined,
      locale: normalizeAppLocale(body.locale),
    });
    return c.json({ ...res, rooms: kernel.listRooms() });
  });

  app.post("/api/squads/abandon", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const groupRoomId = String(body.groupRoomId || "");
    if (!groupRoomId) return c.json({ error: "groupRoomId is required" }, 400);
    await squadRunner.abandonFlow(groupRoomId, normalizeAppLocale(body.locale));
    return c.json({ ok: true, rooms: kernel.listRooms() });
  });

  app.post("/api/squads/follow-up", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const groupRoomId = String(body.groupRoomId || "");
    const text = String(body.text || "").trim();
    if (!groupRoomId || !text) {
      return c.json({ error: "groupRoomId and text are required" }, 400);
    }
    const room = squadRunner.recordFollowUp(groupRoomId, text);
    return c.json({ room, rooms: kernel.listRooms() });
  });
}
