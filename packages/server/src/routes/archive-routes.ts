import type { Hono } from "hono";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";

export interface ArchiveRouteDeps {
  kernel: SopKernel;
  emitRoomUpdated: (room: VirtualRoom) => void;
  emitRoomDeleted: (roomId: string) => void;
  terminateRoomBackgroundWork: (
    roomId: string,
    reason: string,
    options?: { force?: boolean; clearSessionGrants?: boolean },
  ) => unknown;
}

/**
 * Archive DB (`chat.db`) & Trash 域路由（/api/archive/*）。
 * 逻辑与原 index.ts 内联实现逐字一致，仅把 kernel 与广播/终止副作用改为 deps 注入。
 */
export function registerArchiveRoutes(app: Hono, deps: ArchiveRouteDeps): void {
  const { kernel, emitRoomUpdated, emitRoomDeleted, terminateRoomBackgroundWork } = deps;

  app.get("/api/archive/stats", (c) => {
    return c.json({ stats: kernel.getArchiveStats() });
  });

  app.get("/api/archive/deleted", (c) => {
    const beforeTsRaw = c.req.query("beforeTs");
    const limitRaw = Number(c.req.query("limit") || 50);
    const beforeTs = beforeTsRaw !== undefined && beforeTsRaw !== "" ? Number(beforeTsRaw) : undefined;
    const page = kernel.listRecoverableTrashPaged({
      beforeTs: beforeTs !== undefined && Number.isFinite(beforeTs) ? beforeTs : undefined,
      limit: Number.isFinite(limitRaw) ? limitRaw : 50,
    });
    return c.json(page);
  });

  app.post("/api/archive/rooms/:id/restore", (c) => {
    const roomId = c.req.param("id");
    const res = kernel.restoreRoom(roomId);
    if (!res.room) return c.json({ error: "Deleted room not found" }, 404);
    emitRoomUpdated(res.room);
    const trashPage = kernel.listRecoverableTrashPaged({ limit: 50 });
    return c.json({
      ...res,
      ...trashPage,
      stats: kernel.getArchiveStats(),
    });
  });

  app.delete("/api/archive/rooms/:id", (c) => {
    const roomId = c.req.param("id");
    terminateRoomBackgroundWork(roomId, "room_purged", { force: true, clearSessionGrants: true });
    const res = kernel.purgeRoom(roomId);
    if (!res.purged) return c.json({ error: "Room not found" }, 404);
    const trashPage = kernel.listRecoverableTrashPaged({ limit: 50 });
    return c.json({
      purged: res.purged,
      ...trashPage,
      stats: kernel.getArchiveStats(),
    });
  });

  app.post("/api/archive/trash/purge-batch", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const purgeAll = Boolean(body?.purgeAll);
    const rawIds = Array.isArray(body?.roomIds)
      ? body.roomIds.filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0)
      : [];

    let purgedCount = 0;
    if (purgeAll) {
      // Drain all recoverable trash pages cleanly (handles >50 items without client pagination limits)
      let guard = 0;
      while (guard < 200) {
        guard += 1;
        const page = kernel.listRecoverableTrashPaged({ limit: 200 });
        if (!page.deletedRooms.length) break;
        let progressed = false;
        for (const item of page.deletedRooms) {
          terminateRoomBackgroundWork(item.id, "room_purged", {
            force: true,
            clearSessionGrants: true,
          });
          const res = kernel.purgeRoom(item.id);
          if (res.purged) {
            purgedCount += 1;
            progressed = true;
          }
        }
        if (!progressed) break;
      }
    } else {
      for (const roomId of rawIds) {
        terminateRoomBackgroundWork(roomId, "room_purged", {
          force: true,
          clearSessionGrants: true,
        });
        const res = kernel.purgeRoom(roomId);
        if (res.purged) purgedCount += 1;
      }
    }

    const trashPage = kernel.listRecoverableTrashPaged({ limit: 50 });
    return c.json({
      purgedCount,
      ...trashPage,
      stats: kernel.getArchiveStats(),
    });
  });

  app.post("/api/archive/clear-all-chats", (c) => {
    let clearedCount = 0;

    // 1. Clear active group chats first so packed temporary squad sub-rooms are safely unlinked/archived
    const activeGroups = kernel.listRooms().filter((r) => r.kind === "group" && !r.archived);
    for (const room of activeGroups) {
      terminateRoomBackgroundWork(room.id, "room_cleared", {
        force: true,
        clearSessionGrants: true,
      });
      const res = kernel.clearRoomChat(room.id);
      if (res.cleared) {
        clearedCount += 1;
        if (res.room) emitRoomUpdated(res.room);
        else emitRoomDeleted(room.id);
      }
    }

    // 2. Clear remaining active direct chats (preserves saved Contacts & moves history to Trash)
    const activeDirects = kernel.listRooms().filter((r) => r.kind === "direct" && !r.archived);
    for (const room of activeDirects) {
      terminateRoomBackgroundWork(room.id, "room_cleared", {
        force: true,
        clearSessionGrants: true,
      });
      const res = kernel.clearRoomChat(room.id);
      if (res.cleared) {
        clearedCount += 1;
        if (res.room) emitRoomUpdated(res.room);
        else emitRoomDeleted(room.id);
      }
    }

    const trashPage = kernel.listRecoverableTrashPaged({ limit: 50 });
    return c.json({
      clearedCount,
      rooms: kernel.listRooms(),
      personas: kernel.listPersonas(),
      ...trashPage,
      stats: kernel.getArchiveStats(),
    });
  });

  app.get("/api/archive/export", (c) => {
    const snapshot = kernel.exportChatArchive();
    c.header("Content-Disposition", `attachment; filename="chat-archive-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json(snapshot);
  });
}
