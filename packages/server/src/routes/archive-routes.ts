import crypto from "node:crypto";
import type { Hono } from "hono";
import {
  formatRoomExportHtml,
  formatRoomExportMarkdown,
  sanitizeExportFileName,
  type RoomExportFormat,
  type SopKernel,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";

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

  app.post("/api/archive/import", async (c) => {
    const body = (await c.req.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
      return c.json({ ok: false, error: "无效的归档 JSON 文件" }, 400);
    }
    try {
      const result = kernel.importChatArchive(body);
      const rooms = kernel.listRooms();
      const personas = kernel.listPersonas();
      const trashPage = kernel.listRecoverableTrashPaged({ limit: 50 });
      return c.json({
        ok: true,
        ...result,
        rooms,
        personas,
        ...trashPage,
        stats: kernel.getArchiveStats(),
      });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error)?.message || "导入归档失败" }, 400);
    }
  });

  app.get("/api/rooms/:id/export", (c) => {
    const roomId = c.req.param("id");
    const room = kernel.getRoom(roomId);
    if (!room) {
      return c.json({ error: "Room not found" }, 404);
    }
    const rawFormat = String(c.req.query("format") || "markdown").trim().toLowerCase();
    const format: RoomExportFormat | "bundle" =
      rawFormat === "bundle" ? "bundle" : rawFormat === "html" ? "html" : rawFormat === "json" ? "json" : "markdown";
    const includeSystem = c.req.query("includeSystem") === "1" || c.req.query("includeSystem") === "true";
    const locale = c.req.query("locale") === "en" ? "en" : "zh-CN";
    const messages = kernel.getRoomMessagesForExport(roomId);
    const stem = sanitizeExportFileName(room.name || room.id);
    const dateTag = new Date().toISOString().slice(0, 10);

    if (format === "bundle") {
      const payload = {
        schemaVersion: "tedcub-bundle-v1",
        exportedAt: new Date().toISOString(),
        room: {
          id: room.id,
          name: room.name,
          kind: room.kind,
          preferredLlm: room.preferredLlm,
        },
        messages: includeSystem ? messages : messages.filter((m) => m.role !== "system"),
        markdownReport: formatRoomExportMarkdown(room, messages, { includeSystem, locale }),
      };
      const sha256 = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
      const fileName = `${stem}-${dateTag}.tedcub.json`;
      c.header(
        "Content-Disposition",
        `attachment; filename="room-bundle.tedcub.json"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return c.json({ ...payload, integrity: { algorithm: "sha256", sha256 } });
    }

    if (format === "json") {
      const fileName = `${stem}-${dateTag}.json`;
      c.header(
        "Content-Disposition",
        `attachment; filename="room-export.json"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return c.json({
        schemaVersion: "tedcub-room-export-v1",
        exportedAt: new Date().toISOString(),
        room,
        messages: includeSystem ? messages : messages.filter((m) => m.role !== "system"),
      });
    }

    if (format === "html") {
      const fileName = `${stem}-${dateTag}.html`;
      const html = formatRoomExportHtml(room, messages, { includeSystem, locale });
      c.header("Content-Type", "text/html; charset=utf-8");
      c.header(
        "Content-Disposition",
        `attachment; filename="room-export.html"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      );
      return c.body(html);
    }

    const fileName = `${stem}-${dateTag}.md`;
    const md = formatRoomExportMarkdown(room, messages, { includeSystem, locale });
    c.header("Content-Type", "text/markdown; charset=utf-8");
    c.header(
      "Content-Disposition",
      `attachment; filename="room-export.md"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    return c.body(md);
  });
}
