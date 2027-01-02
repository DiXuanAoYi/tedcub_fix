import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { normalizeAppLocale, parseChatSearchQuery, type SopKernel, type VirtualRoom } from "@chat-sop/sop-kernel";
import { normalizeReasoningEffort } from "@chat-sop/provider-plugins";
import {
  clampGoalMaxHops,
  normalizeRoomGoalState,
  resourceGate,
  type ChatSopEngine,
  type CoreHealthMonitor,
  type EngineMode,
  type IosSimulatorPluginManager,
} from "@chat-sop/harness-pi";
import {
  projectRoomForDetail,
  projectRoomForList,
  projectRoomsForList,
  projectTurnWirePayload,
} from "../room-projection.js";
import type { ActiveTurnHub, ActiveTurnRun } from "../active-turns.js";
import type { SchedulerRunner } from "../scheduler-runner.js";
import type { SleepGuard } from "../sleep-guard.js";
import {
  buildConflictPayload,
  checkConcurrencyPrecondition,
  computeEntityEtag,
  setConcurrencyHeaders,
} from "../concurrency.js";

export interface RoomsRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  schedulerRunner: SchedulerRunner;
  sleepGuard: SleepGuard;
  iosSimulatorPlugin: IosSimulatorPluginManager;
  coreHealthMonitor?: CoreHealthMonitor;
  terminateRoomBackgroundWork: (
    roomId: string,
    reason: string,
    options?: { force?: boolean; clearSessionGrants?: boolean },
  ) => unknown;
  streamAttachedRunResponse: (
    c: Context,
    run: ActiveTurnRun,
    options?: { emitSnapshotFirst?: boolean; kickoff?: () => void },
  ) => Response | Promise<Response>;
  emitRoomUpdated: (room: VirtualRoom) => void;
  emitRoomDeleted: (roomId: string) => void;
  roomUpdateListeners: Set<(room: VirtualRoom) => void>;
  roomDeleteListeners: Set<(roomId: string) => void>;
  roomMessagesUpdateListeners: Set<(ev: { roomId: string; room?: VirtualRoom }) => void>;
  normalizeEngineMode: (raw: unknown) => EngineMode;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** Room & group lifecycle, turn events stream, members, rollover and search */
export function registerRoomsRoutes(app: Hono, deps: RoomsRouteDeps): void {
  const {
    kernel,
    engine,
    activeTurnHub,
    schedulerRunner,
    sleepGuard,
    iosSimulatorPlugin,
    terminateRoomBackgroundWork,
    streamAttachedRunResponse,
    emitRoomUpdated,
    emitRoomDeleted,
    roomUpdateListeners,
    roomDeleteListeners,
    roomMessagesUpdateListeners,
    normalizeEngineMode,
  } = deps;

// ==================== Chats (Direct Persona Chats & Groups) ====================

app.get("/api/rooms", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({ rooms: projectRoomsForList(kernel.listRooms()), personas: kernel.listPersonas() });
});

app.post("/api/rooms", async (c) => {
  let body: Record<string, unknown>;
  try {
    const parsed = await c.req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return c.json({ error: "Invalid JSON object payload" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }
  const kind = body.kind === "direct" ? "direct" : body.kind === "group" ? "group" : undefined;
  const room = kernel.createRoom({
    name: String(body.name || (kind === "direct" ? "新对话" : "新建群聊")),
    kind,
    description: body.description ? String(body.description) : undefined,
    icon: body.icon ? String(body.icon) : undefined,
    goal: body.goal ? String(body.goal) : undefined,
    activeSopName: body.activeSopName ? String(body.activeSopName) : undefined,
    authState: {
      preset: engine.authManager.getPolicy().preset,
      autoBindFocusDir: true,
      updatedAt: new Date().toISOString(),
    },
  });
  emitRoomUpdated(room);
  return c.json({ room }, 201);
});

app.post("/api/groups", async (c) => {
  let body: Record<string, unknown>;
  try {
    const parsed = await c.req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return c.json({ error: "Invalid JSON object payload" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }
  const personaIds = Array.isArray(body.personaIds) ? body.personaIds.map(String) : [];
  try {
    const room = kernel.createGroupFromPersonas({
      name: typeof body.name === "string" ? body.name : undefined,
      icon: typeof body.icon === "string" ? body.icon : undefined,
      goal: typeof body.goal === "string" ? body.goal : undefined,
      leadPersonaId: typeof body.leadPersonaId === "string" ? body.leadPersonaId : undefined,
      personaIds,
      authState: {
        preset: engine.authManager.getPolicy().preset,
        autoBindFocusDir: true,
        updatedAt: new Date().toISOString(),
      },
    });
    emitRoomUpdated(room);
    return c.json({ room, rooms: kernel.listRooms() }, 201);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.get("/api/rooms/active-turns", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    runningRoomIds: activeTurnHub.listRunningRoomIds(),
    recentlyFinishedRoomIds: activeTurnHub.listRecentlyFinishedRoomIds(),
    statuses: activeTurnHub.listActiveTurnStatuses(),
  });
});

app.get("/api/rooms/turn-events", (c) => {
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
    let unsubSchedules: (() => void) | null = null;
    let unsubScheduleTriggered: (() => void) | null = null;
    let unsubPluginOpenPane: (() => void) | null = null;
    let unsubRoomUpdated: (() => void) | null = null;
    let unsubRoomDeleted: (() => void) | null = null;
    let unsubRoomMessagesUpdated: (() => void) | null = null;
    let unsubAuthEvents: (() => void) | null = null;
    let unsubTrafficLight: (() => void) | null = null;
    let unsubCoreHealth: (() => void) | null = null;
    const closeSubscriber = () => {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      unsubscribe = null;
      unsubSchedules?.();
      unsubSchedules = null;
      unsubScheduleTriggered?.();
      unsubScheduleTriggered = null;
      unsubPluginOpenPane?.();
      unsubPluginOpenPane = null;
      unsubRoomUpdated?.();
      unsubRoomUpdated = null;
      unsubRoomDeleted?.();
      unsubRoomDeleted = null;
      unsubRoomMessagesUpdated?.();
      unsubRoomMessagesUpdated = null;
      unsubAuthEvents?.();
      unsubAuthEvents = null;
      unsubTrafficLight?.();
      unsubTrafficLight = null;
      unsubCoreHealth?.();
      unsubCoreHealth = null;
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
    enqueue(() =>
      stream.writeSSE({
        event: "turn_statuses_snapshot",
        data: JSON.stringify({
          type: "turn_statuses_snapshot",
          runningRoomIds: activeTurnHub.listRunningRoomIds(),
          recentlyFinishedRoomIds: activeTurnHub.listRecentlyFinishedRoomIds(),
          statuses: activeTurnHub.listActiveTurnStatuses(),
        }),
      }),
    );
    const allowApprovalEvents = (deps.isLocalDesktopRequest ?? (() => true))(c);
    if (allowApprovalEvents) {
      enqueue(() =>
        stream.writeSSE({
          event: "pending_approvals_snapshot",
          data: JSON.stringify({
            type: "pending_approvals_snapshot",
            pending: engine.authManager.listPending(),
          }),
        }),
      );
    }
    enqueue(() =>
      stream.writeSSE({
        event: "traffic_light_updated",
        data: JSON.stringify({
          type: "traffic_light_updated",
          trafficLight: resourceGate.getSnapshot(),
        }),
      }),
    );
    if (deps.coreHealthMonitor) {
      enqueue(() =>
        stream.writeSSE({
          event: "core_health_alert",
          data: JSON.stringify({
            type: "core_health_alert",
            alert: deps.coreHealthMonitor!.getVisibleAlert(),
          }),
        }),
      );
    }

    const heartbeat = setInterval(() => {
      enqueue(() => stream.write(": ping\n\n"));
    }, 20_000);

    try {
      if (!closed) {
        unsubscribe = activeTurnHub.subscribeGlobalStatus((ev) => {
          enqueue(() =>
            stream.writeSSE({
              event: "turn_status",
              data: JSON.stringify(projectTurnWirePayload(ev)),
            }),
          );
        });
        unsubSchedules = kernel.onScheduledTasksChanged(() => {
          enqueue(() =>
            stream.writeSSE({
              event: "scheduler_updated",
              data: JSON.stringify({ type: "scheduler_updated", ts: Date.now() }),
            }),
          );
        });
        unsubScheduleTriggered = schedulerRunner.subscribeTriggered((ev) => {
          enqueue(() =>
            stream.writeSSE({
              event: "scheduler_triggered",
              data: JSON.stringify(ev),
            }),
          );
        });
        unsubPluginOpenPane = iosSimulatorPlugin.subscribeOpenPane((ev) => {
          enqueue(() =>
            stream.writeSSE({
              event: "plugin_open_pane",
              data: JSON.stringify({ type: "plugin_open_pane", ...ev, ts: Date.now() }),
            }),
          );
        });
        const onRoomUpdated = (room: VirtualRoom) => {
          enqueue(() =>
            stream.writeSSE({
              event: "room_updated",
              data: JSON.stringify({ type: "room_updated", room: projectRoomForList(room) }),
            }),
          );
        };
        roomUpdateListeners.add(onRoomUpdated);
        unsubRoomUpdated = () => {
          roomUpdateListeners.delete(onRoomUpdated);
        };
        const onRoomDeleted = (roomId: string) => {
          enqueue(() =>
            stream.writeSSE({
              event: "room_deleted",
              data: JSON.stringify({ type: "room_deleted", roomId }),
            }),
          );
        };
        roomDeleteListeners.add(onRoomDeleted);
        unsubRoomDeleted = () => {
          roomDeleteListeners.delete(onRoomDeleted);
        };
        const onRoomMessagesUpdated = (ev: { roomId: string; room?: VirtualRoom }) => {
          enqueue(() =>
            stream.writeSSE({
              event: "room_messages_updated",
              data: JSON.stringify({
                type: "room_messages_updated",
                roomId: ev.roomId,
                room: ev.room ? projectRoomForList(ev.room) : undefined,
              }),
            }),
          );
        };
        roomMessagesUpdateListeners.add(onRoomMessagesUpdated);
        unsubRoomMessagesUpdated = () => {
          roomMessagesUpdateListeners.delete(onRoomMessagesUpdated);
        };
        if (allowApprovalEvents) {
          unsubAuthEvents = engine.authManager.subscribe((ev) => {
            if (ev.type === "permission_request") {
              enqueue(() =>
                stream.writeSSE({
                  event: "permission_request",
                  data: JSON.stringify(ev),
                }),
              );
            } else if (ev.type === "permission_resolved") {
              enqueue(() =>
                stream.writeSSE({
                  event: "permission_resolved",
                  data: JSON.stringify(ev),
                }),
              );
            }
          });
        }
        unsubTrafficLight = resourceGate.subscribe((snapshot) => {
          enqueue(() =>
            stream.writeSSE({
              event: "traffic_light_updated",
              data: JSON.stringify({
                type: "traffic_light_updated",
                trafficLight: snapshot,
              }),
            }),
          );
        });
        if (deps.coreHealthMonitor) {
          unsubCoreHealth = deps.coreHealthMonitor.subscribe((alert) => {
            enqueue(() =>
              stream.writeSSE({
                event: "core_health_alert",
                data: JSON.stringify({
                  type: "core_health_alert",
                  alert,
                }),
              }),
            );
          });
        }
        await donePromise;
      }
    } finally {
      clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribe = null;
      unsubSchedules?.();
      unsubSchedules = null;
      unsubScheduleTriggered?.();
      unsubScheduleTriggered = null;
      unsubPluginOpenPane?.();
      unsubPluginOpenPane = null;
      unsubRoomUpdated?.();
      unsubRoomUpdated = null;
      unsubRoomDeleted?.();
      unsubRoomDeleted = null;
      unsubRoomMessagesUpdated?.();
      unsubRoomMessagesUpdated = null;
      unsubAuthEvents?.();
      unsubAuthEvents = null;
      unsubTrafficLight?.();
      unsubTrafficLight = null;
      unsubCoreHealth?.();
      unsubCoreHealth = null;
      if (reqSignal) {
        reqSignal.removeEventListener("abort", closeSubscriber);
      }
      await writeChain.catch(() => {});
    }
  });
});

app.get("/api/rooms/:id", (c) => {
  const room = kernel.getRoom(c.req.param("id"));
  if (!room) return c.json({ error: "Room not found" }, 404);
  const projected = projectRoomForDetail(room);
  const etag = computeEntityEtag(room.id, room.updatedAt, projected);
  setConcurrencyHeaders(c, etag, room.updatedAt);
  return c.json({ room: projected, etag });
});

app.patch("/api/rooms/:id", async (c) => {
  const roomId = c.req.param("id");
  const body = (await c.req.json()) as Record<string, unknown>;
  const existing = kernel.getRoom(roomId);
  if (!existing) return c.json({ error: "Room not found" }, 404);
  const currentEtag = computeEntityEtag(existing.id, existing.updatedAt, existing);
  const check = checkConcurrencyPrecondition({
    ifMatchHeader: c.req.header("if-match"),
    body,
    currentEtag,
    currentUpdatedAt: existing.updatedAt,
  });
  if (!check.ok) {
    setConcurrencyHeaders(c, currentEtag, existing.updatedAt);
    return c.json(buildConflictPayload({ entityLabel: "会话", check, extra: { room: existing } }), 409);
  }
  try {
    const room = kernel.updateRoom(roomId, {
      name: typeof body.name === "string" ? body.name : undefined,
      icon: typeof body.icon === "string" ? body.icon : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      goal: typeof body.goal === "string" ? body.goal : undefined,
      pinned: typeof body.pinned === "boolean" ? body.pinned : undefined,
      archived: typeof body.archived === "boolean" ? body.archived : undefined,
      preventSleep: typeof body.preventSleep === "boolean" ? body.preventSleep : undefined,
      sopMemoryMuted: typeof body.sopMemoryMuted === "boolean" ? body.sopMemoryMuted : undefined,
      sharedBrief: typeof body.sharedBrief === "string" ? body.sharedBrief : undefined,
      latestTopicSummary:
        typeof body.latestTopicSummary === "string" ? body.latestTopicSummary : undefined,
      primaryPersonaId:
        typeof body.primaryPersonaId === "string" ? body.primaryPersonaId : undefined,
      squadState:
        body.squadState === null
          ? null
          : body.squadState && typeof body.squadState === "object"
            ? (body.squadState as any)
            : undefined,
      preferredLlm:
        body.preferredLlm === null
          ? null
          : body.preferredLlm && typeof body.preferredLlm === "object"
            ? (() => {
                const pref = body.preferredLlm as Record<string, unknown>;
                const reasoningEffort = normalizeReasoningEffort(pref.reasoningEffort);
                return {
                  mode: String(pref.mode || ""),
                  model: String(pref.model || ""),
                  ...(typeof pref.accountId === "string" &&
                  /^[a-zA-Z0-9._-]{1,64}$/.test(String(pref.accountId))
                    ? { accountId: String(pref.accountId) }
                    : {}),
                  ...(reasoningEffort ? { reasoningEffort } : {}),
                  ...(typeof pref.fastMode === "boolean" ? { fastMode: pref.fastMode } : {}),
                };
              })()
            : undefined,
    });
    if (body.archived === true) {
      terminateRoomBackgroundWork(roomId, "room_archived", { force: true });
    }
    if (body.preferredLlm !== undefined) {
      if (
        body.preferredLlm &&
        typeof body.preferredLlm === "object" &&
        (body.preferredLlm as Record<string, unknown>).mode
      ) {
        engine.resetChannelCooldown(
          normalizeEngineMode(String((body.preferredLlm as Record<string, unknown>).mode)),
        );
      }
      void engine.maybeStopIdleManagedOllama();
    }
    sleepGuard.sync(
      typeof body.preventSleep === "boolean"
        ? { cancelPendingResetRoomIds: [roomId] }
        : undefined,
    );
    emitRoomUpdated(room);
    const etag = computeEntityEtag(room.id, room.updatedAt, room);
    setConcurrencyHeaders(c, etag, room.updatedAt);
    return c.json({ room, etag, rooms: kernel.listRooms(), personas: kernel.listPersonas() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.patch("/api/rooms/:id/goal", async (c) => {
  const roomId = c.req.param("id");
  let body: Record<string, unknown>;
  try {
    const parsed = await c.req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return c.json({ error: "Invalid JSON object payload" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }
  const existing = kernel.getRoom(roomId);
  if (!existing) {
    return c.json({ error: "Room not found" }, 404);
  }
  const nowIso = new Date().toISOString();
  const prev = normalizeRoomGoalState(existing.goalState, nowIso);
  const nextAutoContinue =
    typeof body.autoContinue === "boolean" ? body.autoContinue : prev.autoContinue;
  const nextMaxHops =
    body.maxHops !== undefined ? clampGoalMaxHops(body.maxHops) : prev.maxHops;
  const explicitReset = body.reset === true;
  const nextStatus =
    body.status === "idle" ||
    body.status === "active" ||
    body.status === "paused" ||
    body.status === "completed" ||
    body.status === "stopped"
      ? body.status
      : !nextAutoContinue
        ? "idle"
        : prev.status;

  const nextGoalState = normalizeRoomGoalState(
    {
      ...prev,
      autoContinue: nextAutoContinue,
      maxHops: nextMaxHops,
      status: nextStatus,
      hopsUsed: explicitReset ? 0 : prev.hopsUsed,
      stagnantHops: explicitReset ? 0 : prev.stagnantHops,
      objective:
        typeof body.objective === "string"
          ? body.objective.trim() || undefined
          : explicitReset
            ? undefined
            : prev.objective,
      lastProgressSignature: explicitReset ? undefined : prev.lastProgressSignature,
      pauseReason:
        explicitReset || !nextAutoContinue || nextStatus === "active" || nextStatus === "idle"
          ? undefined
          : typeof body.pauseReason === "string"
            ? body.pauseReason
            : prev.pauseReason,
      updatedAt: nowIso,
    },
    nowIso,
  );

  // Cancel any pending goal-continuation timer when disabling, pausing, stopping, or resetting
  if (!nextAutoContinue || nextStatus === "paused" || nextStatus === "stopped" || explicitReset) {
    try {
      const pendingGoalTasks = kernel
        .listScheduledTasks({ roomId, status: "active" })
        .filter((t) => t.purpose === "self_check" && t.selfCheckMeta?.goalContinuation === true);
      for (const t of pendingGoalTasks) {
        kernel.deleteScheduledTask(t.id);
      }
    } catch {
      // non-fatal
    }
  }

  const room = kernel.updateRoom(roomId, { goalState: nextGoalState });
  emitRoomUpdated(room);
  return c.json({ room, goalState: room.goalState, rooms: kernel.listRooms(), personas: kernel.listPersonas() });
});

app.get("/api/rooms/:id/goal", (c) => {
  const roomId = c.req.param("id");
  const room = kernel.getRoom(roomId);
  if (!room) return c.json({ error: "Room not found" }, 404);
  const goal = kernel.getActiveRoomGoal(roomId) || kernel.listRoomGoals(roomId, 1)[0] || null;
  const events = goal ? kernel.listGoalEvents(goal.id, 60) : [];
  return c.json({ goal, events });
});

app.post("/api/rooms/:id/goal/action", async (c) => {
  const roomId = c.req.param("id");
  const room = kernel.getRoom(roomId);
  if (!room) return c.json({ error: "Room not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { action?: string; reason?: string };
  const action = String(body.action || "").trim().toLowerCase();
  const active = kernel.getActiveRoomGoal(roomId);
  if (!active) return c.json({ error: "No active goal in this room" }, 404);

  if (action === "pause" || action === "stop") {
    const res = kernel.transitionRoomGoal({
      goalId: active.id,
      toState: action === "pause" ? "paused" : "stopped",
      actor: "user",
      reason: body.reason?.trim() || `api_${action}`,
      pauseReason: action === "pause" ? body.reason?.trim() || "用户在界面暂停" : undefined,
    });
    if (!res.ok) return c.json({ error: res.error }, 400);
    for (const st of kernel.listScheduledTasks({ roomId, status: "active" })) {
      if (st.purpose === "self_check") kernel.deleteScheduledTask(st.id);
    }
    if (room.goalState) {
      const updated = kernel.updateRoom(roomId, {
        goalState: normalizeRoomGoalState({
          ...room.goalState,
          autoContinue: false,
          status: action === "pause" ? "paused" : "stopped",
          ...(action === "pause" ? { pauseReason: res.goal?.pauseReason } : {}),
        }),
      });
      emitRoomUpdated(updated);
    }
    sleepGuard.sync();
    return c.json({ goal: res.goal, events: kernel.listGoalEvents(active.id, 60) });
  }
  if (action === "resume") {
    const res = kernel.transitionRoomGoal({
      goalId: active.id,
      toState: "active",
      actor: "user",
      reason: body.reason?.trim() || "api_resume",
      consecutiveErrors: 0,
    });
    if (!res.ok) return c.json({ error: res.error }, 400);
    if (room.goalState) {
      const updated = kernel.updateRoom(roomId, {
        goalState: normalizeRoomGoalState({
          ...room.goalState,
          autoContinue: true,
          status: "active",
          objective: active.objective,
        }),
      });
      emitRoomUpdated(updated);
    }
    sleepGuard.sync();
    return c.json({ goal: res.goal, events: kernel.listGoalEvents(active.id, 60) });
  }
  return c.json({ error: `Unsupported action: ${action}` }, 400);
});

app.post("/api/rooms/:id/clear-chat", (c) => {
  const roomId = c.req.param("id");
  const res = kernel.clearRoomChat(roomId);
  if (!res.cleared) {
    return c.json({ error: "Room not found" }, 404);
  }
  terminateRoomBackgroundWork(roomId, "room_cleared", {
    force: true,
    clearSessionGrants: true,
  });
  if (res.room) emitRoomUpdated(res.room);
  else emitRoomDeleted(roomId);
  return c.json(res);
});

app.delete("/api/rooms/:id", (c) => {
  const roomId = c.req.param("id");
  const res = kernel.deleteRoom(roomId);
  if (!res.deleted) {
    return c.json({ error: "Room not found" }, 404);
  }
  terminateRoomBackgroundWork(roomId, "room_deleted", {
    force: true,
    clearSessionGrants: true,
  });
  emitRoomDeleted(roomId);
  return c.json(res);
});

app.post("/api/groups/:id/dissolve", (c) => {
  const groupId = c.req.param("id");
  try {
    const res = kernel.dissolveGroup(groupId);
    terminateRoomBackgroundWork(groupId, "group_dissolved", {
      force: true,
      clearSessionGrants: true,
    });
    emitRoomDeleted(groupId);
    for (const rid of res.releasedRoomIds || []) {
      const released = res.rooms.find((r) => r.id === rid);
      if (released) emitRoomUpdated(released);
    }
    return c.json({ ...res, personas: kernel.listPersonas() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.get("/api/groups/:id/member-rooms", (c) => {
  const groupId = c.req.param("id");
  try {
    const memberRooms = kernel.getGroupMemberDirectRooms(groupId);
    return c.json({ memberRooms, rooms: kernel.listRooms() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/groups/:id/review/stream", async (c) => {
  const groupId = c.req.param("id");
  const body = await c.req.json();
  const topic = String(body.topic || "").trim();
  const locale = normalizeAppLocale(body.locale ?? body.language);
  const clientRunId = typeof body.runId === "string" ? body.runId : undefined;
  const disabledContextPlugins = Array.isArray(body.disabledContextPlugins)
    ? body.disabledContextPlugins.filter((x: unknown): x is string => typeof x === "string")
    : undefined;
  const initialAuthPreset =
    body.authPreset === "readonly" ||
    body.authPreset === "workspace" ||
    body.authPreset === "full-auto"
      ? body.authPreset
      : undefined;
  const memberPersonaIds = Array.isArray(body.memberPersonaIds)
    ? body.memberPersonaIds.map(String)
    : undefined;
  const memberFocusById =
    body.memberFocusById && typeof body.memberFocusById === "object"
      ? Object.fromEntries(
          Object.entries(body.memberFocusById as Record<string, unknown>)
            .filter(([, v]) => typeof v === "string" && v.trim())
            .map(([k, v]) => [String(k), String(v).trim()]),
        )
      : undefined;
  const leadPersonaId =
    typeof body.leadPersonaId === "string" && body.leadPersonaId.trim()
      ? body.leadPersonaId.trim()
      : undefined;
  const skipTopicMessage = Boolean(body.skipTopicMessage);
  if (!topic) return c.json({ error: "Review topic is required" }, 400);

  const group = kernel.getRoom(groupId);
  if (!group || group.kind !== "group") {
    return c.json({ error: "目标不是有效的群聊" }, 404);
  }

  const existingRun = activeTurnHub.getRunningRun(groupId);
  if (existingRun) {
    engine.abortRoomTurn(groupId, "superseded_by_new_turn");
    activeTurnHub.forceAbortRoom(groupId);
  }

  const selectedMembers =
    memberPersonaIds && memberPersonaIds.length > 0
      ? group.personas.filter((p) => memberPersonaIds.includes(p.id))
      : group.personas;

  const activeModel = engine.getRoomActiveModelInfo(groupId).model;
  const run = activeTurnHub.createRun(groupId, topic, undefined, activeModel, {
    kind: "group_review",
    runId: clientRunId,
    initialReview: {
      reviewId: `pending_${Date.now()}`,
      topic,
      members: selectedMembers.map((p) => {
        const focus = memberFocusById?.[p.id];
        return {
          personaId: p.id,
          name: p.name,
          avatar: p.avatar,
          role: p.role,
          ...(focus ? { focus } : {}),
          status: "waiting",
          text: "",
        };
      }),
    },
  });
  activeTurnHub.syncRoom(group);

  return streamAttachedRunResponse(c, run, {
    kickoff: () => {
      void engine
        .runGroupReview(groupId, topic, (ev) => activeTurnHub.pushEvent(run, ev), {
          memberPersonaIds,
          memberFocusById,
          leadPersonaId,
          skipTopicMessage,
          locale,
          signal: run.abortController.signal,
        })
        .catch((err) => {
          activeTurnHub.failRun(run, (err as Error).message || "群交叉审核失败");
        })
        .finally(() => {
          activeTurnHub.markRunSettled(run);
        });
    },
  });
});

app.get("/api/rooms/:id/segments", (c) => {
  const roomId = c.req.param("id");
  try {
    const bookmarks = kernel.listSegmentBookmarks(roomId);
    return c.json({ bookmarks });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

/**
 * Drag-and-drop or explicit add member:
 * Adds an existing Persona into a group, OR merges two direct chats into a new Group!
 */
app.post("/api/rooms/:id/members", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  const personaId = String(body.personaId || "").trim();
  if (!personaId) return c.json({ error: "personaId is required" }, 400);
  try {
    const res = kernel.addOrMergePersonaIntoRoom(roomId, personaId);
    emitRoomUpdated(res.room);
    return c.json({
      ...res,
      rooms: kernel.listRooms(),
    });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.delete("/api/rooms/:id/members/:personaId", (c) => {
  const roomId = c.req.param("id");
  const personaId = c.req.param("personaId");
  try {
    const room = kernel.removePersonaFromGroup(roomId, personaId);
    emitRoomUpdated(room);
    return c.json({ room, rooms: kernel.listRooms() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});


app.post("/api/rooms/:id/rollover", async (c) => {
  const roomId = c.req.param("id");
  let reason = "手动触发无感切段实验";
  try {
    const body = await c.req.json();
    if (body?.reason) reason = String(body.reason);
  } catch {
    // empty body allowed
  }
  try {
    const rawRollover = kernel.forceRollover(roomId, reason);
    const rollover = await engine.attachRolloverBatonIfEnabled(roomId, rawRollover);
    const room = kernel.getRoom(roomId);
    const segment = kernel.getSegmentMessages(roomId);
    return c.json({ rollover, room, segment });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/rooms/:id/personas", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  if (!body.name) return c.json({ error: "Persona name is required" }, 400);
  try {
    const persona = kernel.addPersona(roomId, {
      name: String(body.name),
      role: String(body.role || "群成员"),
      bio: body.bio ? String(body.bio) : undefined,
      systemPrompt: String(body.systemPrompt || ""),
      avatar: body.avatar ? String(body.avatar) : undefined,
      accentColor: body.accentColor ? String(body.accentColor) : undefined,
    });
    const room = kernel.getRoom(roomId);
    return c.json({ persona, room, rooms: kernel.listRooms(), personas: kernel.listPersonas() }, 201);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/rooms/:id/active-persona", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  try {
    const room = kernel.setActivePersona(roomId, String(body.personaId || ""));
    return c.json({ room });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.patch("/api/rooms/:id/sop", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  try {
    const room = kernel.updateRunState(roomId, body);
    return c.json({ room });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.post("/api/rooms/:id/assets", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  try {
    const asset = kernel.registerAsset(roomId, {
      label: String(body.label || "逻辑资产"),
      location: String(body.location || ""),
      kind: body.kind || "note",
    });
    const room = kernel.getRoom(roomId);
    return c.json({ asset, room }, 201);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.get("/api/rooms/:id/search", (c) => {
  const roomId = c.req.param("id");
  const q = c.req.query("q") || "";
  try {
    const parsed = parseChatSearchQuery(q);
    const hits = kernel.searchChatHistory(roomId, q, 30);
    return c.json({ hits, parsed });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.get("/api/search/messages", (c) => {
  const q = c.req.query("q") || "";
  const roomId = c.req.query("roomId") || undefined;
  const limitRoomsRaw = Number(c.req.query("limitRooms"));
  const maxHitsPerRoomRaw = Number(c.req.query("maxHitsPerRoom"));
  const result = kernel.searchGlobalChatHistory(q, {
    roomId,
    limitRooms: Number.isFinite(limitRoomsRaw) && limitRoomsRaw > 0 ? limitRoomsRaw : 20,
    maxHitsPerRoom:
      Number.isFinite(maxHitsPerRoomRaw) && maxHitsPerRoomRaw > 0 ? maxHitsPerRoomRaw : 8,
  });
  return c.json(result);
});

}
