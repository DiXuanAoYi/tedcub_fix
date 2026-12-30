import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import {
  DEFAULT_DISPATCH_DAILY_BUDGET,
  drainQueuedDispatchesForRoom,
  reconcileQueuedDispatches as reconcileQueuedDispatchesCore,
  type ChatSopEngine,
  type WorkspaceHost,
} from "@chat-sop/harness-pi";
import type { ActiveTurnHub } from "./active-turns.js";

export interface WorkspaceHostDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  /** Stops background work of a room (turn controller, approvals, SSE state). */
  terminateRoomBackgroundWork: (
    roomId: string,
    reason: string,
    options?: { force?: boolean; clearSessionGrants?: boolean },
  ) => void;
  emitRoomUpdated: (room: VirtualRoom) => void;
  emitRoomDeleted?: (roomId: string) => void;
  emitRoomMessagesUpdated?: (roomId: string, room?: VirtualRoom) => void;
}

export interface WorkspaceHostController extends WorkspaceHost {
  /** Startup self-healing: drains any persisted queued dispatches left before a core restart. */
  reconcileQueuedDispatches(): number;
  /** Cancels pending drain timers and detaches ActiveTurnHub listeners. */
  dispose(): void;
}

function resolveDailyBudget(engine: ChatSopEngine): number {
  const raw = process.env.TEDCUB_DISPATCH_DAILY_BUDGET;
  if (raw !== undefined && raw.trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  const configured = engine.authManager.getPolicy().governance?.dispatchDailyBudget;
  if (typeof configured === "number" && Number.isFinite(configured) && configured >= 0) {
    return Math.floor(configured);
  }
  return DEFAULT_DISPATCH_DAILY_BUDGET;
}

const QUEUED_DISPATCH_DRAIN_DELAY_MS = 40;

/**
 * Server-side implementation of the manager's workspace host (Layer 2S glue):
 * a dispatch is just "wake a room for one turn" (same primitive as scheduled execute tasks) tagged source="dispatch".
 * When a target room is busy, dispatches persist in `room.pendingDispatches` and automatically drain
 * after the active turn settles (via ActiveTurnHub global status events) without interrupting in-flight work.
 */
export function createWorkspaceHost(deps: WorkspaceHostDeps): WorkspaceHostController {
  const { kernel, engine, activeTurnHub } = deps;
  const drainTimers = new Map<string, NodeJS.Timeout>();
  let disposed = false;

  const cancelDrainTimer = (roomId: string): void => {
    const prev = drainTimers.get(roomId);
    if (prev) {
      clearTimeout(prev);
      drainTimers.delete(roomId);
    }
  };

  const scheduleDrain = (roomId: string, delayMs = QUEUED_DISPATCH_DRAIN_DELAY_MS): void => {
    if (disposed || !roomId) return;
    cancelDrainTimer(roomId);
    const timer = setTimeout(() => {
      drainTimers.delete(roomId);
      if (disposed) return;
      try {
        drainQueuedDispatchesForRoom(kernel, roomId, host);
      } catch {
        // queued dispatch draining must never crash the server event loop
      }
    }, delayMs);
    timer.unref?.();
    drainTimers.set(roomId, timer);
  };

  const host: WorkspaceHostController = {
    dispatch(req) {
      const model =
        engine.getRoomActiveModelInfo?.(req.targetRoomId).model ??
        engine.getActiveModelInfo().model;
      const run = activeTurnHub.createRun(req.targetRoomId, req.text, undefined, model, {
        source: "dispatch",
      });
      let settled = false;
      const settle = (result: { ok: boolean; preview: string }) => {
        if (settled) return;
        settled = true;
        try {
          req.onSettled(result);
        } catch {
          // receipt bookkeeping must never throw into the turn pipeline
        }
      };
      void engine
        .sendMessage(req.targetRoomId, req.text, (ev) => activeTurnHub.pushEvent(run, ev), {
          signal: run.abortController.signal,
          userMessageMeta: req.meta,
        })
        .then((result) => {
          settle({ ok: true, preview: result.assistantMessage?.content || "" });
        })
        .catch((err) => {
          const message = (err as Error).message || String(err);
          activeTurnHub.failRun(run, message);
          settle({ ok: false, preview: message });
        })
        .finally(() => {
          activeTurnHub.markRunSettled(run);
          if (!disposed && kernel.getRoom(req.targetRoomId)?.pendingDispatches?.length) {
            scheduleDrain(req.targetRoomId);
          }
        });
    },
    isRoomBusy(roomId) {
      return activeTurnHub.listActiveTurnStatuses().some((item) => item.roomId === roomId);
    },
    async requestApproval(input) {
      const res = await engine.authManager.requestOneShotApproval({
        roomId: input.roomId,
        toolName: input.toolName,
        title: input.title,
        detail: input.detail,
        reason: input.reason,
      });
      return { allowed: res.allowed };
    },
    afterRoomMutation(roomId, kind) {
      if (kind === "archived") {
        cancelDrainTimer(roomId);
        deps.terminateRoomBackgroundWork(roomId, "room_archived", { force: true });
      } else if (kind === "cleared") {
        cancelDrainTimer(roomId);
        deps.terminateRoomBackgroundWork(roomId, "room_cleared", { force: true, clearSessionGrants: true });
      } else if (kind === "deleted") {
        cancelDrainTimer(roomId);
        deps.terminateRoomBackgroundWork(roomId, "room_deleted", { force: true, clearSessionGrants: true });
      }
      const room = kernel.getRoom(roomId);
      if (room && kind !== "deleted") {
        deps.emitRoomUpdated(room);
      } else {
        deps.emitRoomDeleted?.(roomId);
      }
    },
    afterRoomMessagesChanged(roomId, room) {
      deps.emitRoomMessagesUpdated?.(roomId, room ?? kernel.getRoom(roomId) ?? undefined);
    },
    dailyBudget: () => resolveDailyBudget(engine),
    createdEmployeeDefaultPreset: () =>
      engine.authManager.getPolicy().governance?.createdEmployeeDefaultPreset ?? "inherit",
    reconcileQueuedDispatches() {
      if (disposed) return 0;
      return reconcileQueuedDispatchesCore(kernel, host);
    },
    dispose() {
      disposed = true;
      unsubscribeGlobalStatus();
      for (const timer of drainTimers.values()) {
        clearTimeout(timer);
      }
      drainTimers.clear();
    },
  };

  const unsubscribeGlobalStatus = activeTurnHub.subscribeGlobalStatus((ev) => {
    if (disposed) return;
    if (ev.status !== "completed" && ev.status !== "aborted" && ev.status !== "error") return;
    if (ev.abortReason === "room_force_aborted") {
      cancelDrainTimer(ev.roomId);
      return;
    }
    const room = kernel.getRoom(ev.roomId);
    if (room && !room.deletedAt && !room.archived && room.pendingDispatches?.length) {
      scheduleDrain(ev.roomId);
    }
  });

  return host;
}
