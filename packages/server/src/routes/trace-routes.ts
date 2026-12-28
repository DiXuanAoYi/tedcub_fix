import type { Hono } from "hono";
import {
  matchesStructuredSearch,
  parseStructuredSearchQuery,
  type SopKernel,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";
import { exportTurnTraceToOtlp, type TurnTraceStore } from "@chat-sop/harness-pi";

export interface TraceRouteDeps {
  kernel: SopKernel;
  turnTraceStore: TurnTraceStore;
  emitRoomUpdated: (room: VirtualRoom) => void;
}

/**
 * Turn Trace Flamegraph, OTLP Export, Time-Travel Fork (NS-1),
 * and Structured Power Search (QW-4) routes.
 */
export function registerTraceRoutes(app: Hono, deps: TraceRouteDeps): void {
  const { kernel, turnTraceStore, emitRoomUpdated } = deps;

  app.get("/api/archive/search-structured", (c) => {
    const q = String(c.req.query("q") || "").trim();
    const limitRaw = Number(c.req.query("limit") || 40);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : 40;
    const parsed = parseStructuredSearchQuery(q);
    const rooms = kernel.listRooms();
    const hits: Array<{
      roomId: string;
      roomName: string;
      roomModel?: string;
      messageId: string;
      role: string;
      senderName?: string;
      excerpt: string;
      createdAt: number;
    }> = [];

    for (const room of rooms) {
      if (parsed.room && !room.name.toLowerCase().includes(parsed.room)) continue;
      const roomModel = room.preferredLlm
        ? `${room.preferredLlm.mode || ""}/${room.preferredLlm.model || ""}`
        : "";
      if (parsed.model && !roomModel.toLowerCase().includes(parsed.model)) continue;

      const msgs = kernel.getRoomMessagesForExport(room.id);
      for (const m of msgs) {
        const createdAt = typeof m.createdAt === "number" ? m.createdAt : Date.parse(String(m.createdAt || "")) || 0;
        const ok = matchesStructuredSearch(
          {
            roomId: room.id,
            roomName: room.name,
            roomModel,
            messageId: m.id,
            role: m.role,
            senderName: (m as { senderName?: string }).senderName || m.role,
            content: m.content || "",
            createdAt,
            hasAttachments:
              Array.isArray((m as { attachments?: unknown[] }).attachments) &&
              ((m as { attachments?: unknown[] }).attachments?.length || 0) > 0,
          },
          parsed,
        );
        if (!ok) continue;
        hits.push({
          roomId: room.id,
          roomName: room.name,
          ...(roomModel ? { roomModel } : {}),
          messageId: m.id,
          role: m.role,
          senderName: (m as { senderName?: string }).senderName || m.role,
          excerpt: (m.content || "").slice(0, 260),
          createdAt,
        });
      }
    }

    hits.sort((a, b) => b.createdAt - a.createdAt);
    return c.json({
      query: parsed,
      total: hits.length,
      hits: hits.slice(0, limit),
    });
  });

  app.get("/api/rooms/:id/traces", (c) => {
    const roomId = c.req.param("id");
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ error: "Room not found" }, 404);
    const traces = turnTraceStore.listRoomTraces(roomId);
    return c.json({ roomId, total: traces.length, traces });
  });

  app.get("/api/rooms/:id/traces/:traceId/otlp", (c) => {
    const roomId = c.req.param("id");
    const traceId = c.req.param("traceId");
    const trace = turnTraceStore.getTrace(roomId, traceId);
    if (!trace) return c.json({ error: "Trace not found" }, 404);
    c.header(
      "Content-Disposition",
      `attachment; filename="tedcub-trace-${traceId.slice(0, 12)}.otlp.json"`,
    );
    return c.json(exportTurnTraceToOtlp(trace));
  });

  app.post("/api/rooms/:id/time-travel-fork", async (c) => {
    const roomId = c.req.param("id");
    const sourceRoom = kernel.getRoom(roomId);
    if (!sourceRoom) return c.json({ error: "Room not found" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      upToMessageId?: string;
      name?: string;
    };

    const messages = kernel.getRoomMessagesForExport(roomId);
    let targetMsgId = body.upToMessageId;
    if (!targetMsgId && messages.length > 0) {
      targetMsgId = messages[messages.length - 1].id;
    }

    if (targetMsgId) {
      const idx = messages.findIndex((m) => m.id === targetMsgId);
      if (idx < 0) {
        return c.json({ error: "Target messageId not found in room" }, 404);
      }
      const forked = kernel.forkRoomAtMessage(roomId, targetMsgId, {
        name: body.name,
      });
      if (!forked?.room) {
        return c.json({ error: "Failed to fork room" }, 500);
      }
      emitRoomUpdated(forked.room);
      return c.json(
        {
          ok: true,
          sourceRoomId: roomId,
          forkedMessageCount: idx + 1,
          room: forked.room,
        },
        201,
      );
    }

    const forked = kernel.createRoom({
      name: (body.name && body.name.trim()) || `${sourceRoom.name} (Fork)`,
      kind: sourceRoom.kind,
      personas: sourceRoom.personas,
      description: `Time-travel fork from ${sourceRoom.name}`,
    });
    emitRoomUpdated(forked);
    return c.json(
      {
        ok: true,
        sourceRoomId: roomId,
        forkedMessageCount: 0,
        room: forked,
      },
      201,
    );
  });
}
