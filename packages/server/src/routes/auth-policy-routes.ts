import type { Context, Hono } from "hono";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import {
  countDispatchesToday,
  hasDispatchDailyOverrideToday,
  isManagerRoom,
  type ChatSopEngine,
} from "@chat-sop/harness-pi";
import type {
  ApprovalDecision,
  HarnessAuthPolicy,
  PermissionProfilePreset,
} from "@chat-sop/harness-auth";

export interface AuthPolicyRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  emitRoomUpdated: (room: VirtualRoom) => void;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

/** Harness 授权策略与房间授权：/api/auth*、/api/rooms/:id/auth* */
export function registerAuthPolicyRoutes(app: Hono, deps: AuthPolicyRouteDeps): void {
  const { kernel, engine, emitRoomUpdated, isLocalDesktopRequest } = deps;
  const denyIfNotLocal = (c: Context): Response | null => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ error: "仅允许本机桌面端修改或审批授权策略" }, 403);
    }
    return null;
  };

  function buildManagersGovernanceSnapshot() {
    return kernel
      .listRooms()
      .filter((r) => isManagerRoom(r))
      .map((r) => {
        const p = r.personas.find((x) => x.id === r.primaryPersonaId) || r.personas[0];
        const orchestrate = r.authState?.capabilities?.orchestrate === "ask" ? "ask" : "allow";
        return {
          roomId: r.id,
          name: p?.name || r.name,
          role: p?.role || "",
          avatar: p?.avatar,
          orchestrate: orchestrate as "allow" | "ask",
          dispatchesToday: countDispatchesToday(kernel, r.id),
          dailyOverrideActive: hasDispatchDailyOverrideToday(kernel, r.id),
        };
      });
  }

  app.get("/api/auth/policy", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    return c.json({
      policy: engine.authManager.getPolicy(),
      managers: buildManagersGovernanceSnapshot(),
      pending: engine.authManager.listPending(),
      audit: engine.authManager.getAuditLog(30),
      platform: process.platform,
    });
  });

  app.put("/api/auth/policy", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = (await c.req.json()) as Partial<HarnessAuthPolicy> & {
      applyPresetOnly?: PermissionProfilePreset;
    };
    const policy = body.applyPresetOnly
      ? engine.authManager.applyPreset(body.applyPresetOnly)
      : engine.authManager.updatePolicy(body);
    return c.json({
      policy,
      managers: buildManagersGovernanceSnapshot(),
      pending: engine.authManager.listPending(),
      audit: engine.authManager.getAuditLog(30),
    });
  });

  app.post("/api/auth/directories", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = await c.req.json();
    const dirPath = typeof body?.path === "string" ? body.path.trim() : "";
    if (!dirPath) return c.json({ error: "path is required" }, 400);
    const policy = engine.authManager.addAllowedDirectory(dirPath);
    return c.json({ policy }, 201);
  });

  app.delete("/api/auth/directories", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => ({}));
    const dirPath =
      typeof body?.path === "string"
        ? body.path.trim()
        : (c.req.query("path") || "").trim();
    if (!dirPath) return c.json({ error: "path is required" }, 400);
    const policy = engine.authManager.removeAllowedDirectory(dirPath);
    return c.json({ policy });
  });

  app.get("/api/rooms/:id/auth", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const roomId = c.req.param("id");
    const snapshot = engine.getRoomAuthSnapshot(roomId);
    if (!snapshot) return c.json({ error: "Room not found" }, 404);
    return c.json({
      snapshot,
      pending: engine.authManager.listPending(roomId),
      audit: engine.authManager.getAuditLog(30, roomId),
      platform: process.platform,
    });
  });

  app.put("/api/rooms/:id/auth", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const roomId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    try {
      const { room, snapshot } = engine.updateRoomAuth(roomId, body);
      emitRoomUpdated(room);
      return c.json({
        room,
        snapshot,
        pending: engine.authManager.listPending(roomId),
        audit: engine.authManager.getAuditLog(30, roomId),
      });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.post("/api/rooms/:id/auth/directories", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const roomId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const dirPath = typeof body?.path === "string" ? body.path.trim() : "";
    if (!dirPath) return c.json({ error: "path is required" }, 400);
    try {
      const { room, snapshot } = engine.updateRoomAuth(roomId, { addDirectory: dirPath });
      emitRoomUpdated(room);
      return c.json({ room, snapshot }, 201);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.delete("/api/rooms/:id/auth/directories", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const roomId = c.req.param("id");
    const body = await c.req.json().catch(() => ({}));
    const dirPath =
      typeof body?.path === "string"
        ? body.path.trim()
        : (c.req.query("path") || "").trim();
    if (!dirPath) return c.json({ error: "path is required" }, 400);
    try {
      const { room, snapshot } = engine.updateRoomAuth(roomId, { removeDirectory: dirPath });
      emitRoomUpdated(room);
      return c.json({ room, snapshot });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 404);
    }
  });

  app.get("/api/auth/pending", (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const roomId = c.req.query("roomId") || undefined;
    return c.json({ pending: engine.authManager.listPending(roomId) });
  });

  app.post("/api/auth/pending/:requestId/resolve", async (c) => {
    const denied = denyIfNotLocal(c);
    if (denied) return denied;
    const requestId = c.req.param("requestId");
    const body = await c.req.json();
    const decision = String(body?.decision || "deny") as ApprovalDecision;
    if (!["allow_once", "allow_session", "allow_always", "deny"].includes(decision)) {
      return c.json({ error: "Invalid approval decision" }, 400);
    }
    const targetRoomId = engine.authManager
      .listPending()
      .find((r: { requestId: string; roomId?: string }) => r.requestId === requestId)?.roomId;
    const resolved = engine.authManager.resolveRequest(requestId, decision);
    if (!resolved) {
      return c.json({ ok: false, error: "授权请求已过期或已处理" }, 404);
    }
    const updatedRoom = targetRoomId ? kernel.getRoom(targetRoomId) : null;
    if (updatedRoom) {
      emitRoomUpdated(updatedRoom);
    }
    return c.json({
      ok: true,
      requestId,
      decision,
      policy: engine.authManager.getPolicy(),
      pending: engine.authManager.listPending(),
      ...(updatedRoom ? { room: updatedRoom } : {}),
      ...(targetRoomId ? { roomAuth: engine.getRoomAuthSnapshot(targetRoomId) ?? undefined } : {}),
    });
  });
}
