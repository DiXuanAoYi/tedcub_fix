import type { Hono } from "hono";
import type { ChatMessage, SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import type { ChatSopEngine, EngineMode } from "@chat-sop/harness-pi";
import { normalizeReasoningEffort, type ReasoningEffort } from "@chat-sop/provider-plugins";

export interface ForkCompareRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  emitRoomUpdated: (room: VirtualRoom) => void;
  normalizeEngineMode: (raw: unknown) => EngineMode;
}

const MAX_COMPARE_PROMPT_CHARS = 16_000;
const MAX_COMPARE_CONTEXT_CHARS = 12_000;
const MAX_COMPARE_CONTEXT_MESSAGES = 12;
const MAX_COMPARE_TARGETS = 3;

function buildContextTranscript(messages: ChatMessage[]): string {
  const relevant = messages
    .filter((m) => (m.role === "user" || m.role === "assistant") && String(m.content || "").trim())
    .slice(-MAX_COMPARE_CONTEXT_MESSAGES);
  if (relevant.length === 0) return "";
  const lines: string[] = [];
  let total = 0;
  for (const m of relevant) {
    const speaker = m.role === "user" ? "用户" : m.personaName || "助手";
    const snippet = String(m.content || "").trim().slice(0, 1_800);
    const entry = `[${speaker}] ${snippet}`;
    if (total + entry.length > MAX_COMPARE_CONTEXT_CHARS) break;
    lines.push(entry);
    total += entry.length;
  }
  return lines.join("\n\n");
}

/**
 * Lossless Message Fork & A/B Multi-Model Compare routes.
 * - POST /api/rooms/:id/fork
 * - POST /api/rooms/:id/compare
 */
export function registerForkCompareRoutes(app: Hono, deps: ForkCompareRouteDeps): void {
  const { kernel, engine, emitRoomUpdated, normalizeEngineMode } = deps;

  app.post("/api/rooms/:id/fork", async (c) => {
    const sourceRoomId = c.req.param("id");
    const raw = await c.req.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return c.json({ error: "Invalid JSON object payload" }, 400);
    }
    const body = raw as Record<string, unknown>;
    const messageId = typeof body.messageId === "string" ? body.messageId.trim() : "";
    if (!messageId) {
      return c.json({ error: "messageId is required" }, 400);
    }
    const mode = body.mode === "before" ? "before" : "after";
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : undefined;
    const label =
      typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 32) : undefined;

    let preferredLlm:
      | { mode: string; model: string; accountId?: string; reasoningEffort?: ReasoningEffort; fastMode?: boolean }
      | undefined;
    if (body.preferredLlm && typeof body.preferredLlm === "object") {
      const p = body.preferredLlm as Record<string, unknown>;
      const rawModel = typeof p.model === "string" ? p.model.trim() : "";
      const rawMode = typeof p.mode === "string" ? p.mode.trim() : "";
      const rawAccountId =
        typeof p.accountId === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(p.accountId.trim())
          ? p.accountId.trim()
          : undefined;
      const reasoningEffort = normalizeReasoningEffort(p.reasoningEffort);
      if (rawMode && rawModel) {
        preferredLlm = {
          mode: normalizeEngineMode(rawMode),
          model: rawModel,
          ...(rawAccountId ? { accountId: rawAccountId } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(typeof p.fastMode === "boolean" ? { fastMode: p.fastMode } : {}),
        };
      }
    }

    try {
      const result = kernel.forkRoomAtMessage(sourceRoomId, messageId, {
        mode,
        name,
        label,
        preferredLlm,
      });
      emitRoomUpdated(result.room);
      return c.json(
        {
          room: result.room,
          copiedCount: result.copiedCount,
          sourceSegmentId: result.sourceSegmentId,
          rooms: kernel.listRooms(),
        },
        201,
      );
    } catch (err) {
      const message = (err as Error)?.message || "Failed to fork room";
      const status = /not found/i.test(message) ? 404 : 400;
      return c.json({ error: message }, status);
    }
  });

  app.post("/api/rooms/:id/compare", async (c) => {
    const roomId = c.req.param("id");
    const room = kernel.getRoom(roomId);
    if (!room) {
      return c.json({ error: `Room not found: ${roomId}` }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return c.json({ error: "Invalid JSON object payload" }, 400);
    }
    const body = raw as Record<string, unknown>;
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      return c.json({ error: "请输入需要对比的提问内容" }, 400);
    }
    if (prompt.length > MAX_COMPARE_PROMPT_CHARS) {
      return c.json({ error: `对比提问过长（上限 ${MAX_COMPARE_PROMPT_CHARS} 字符）` }, 400);
    }

    const rawTargets = Array.isArray(body.targets) ? body.targets : [];
    const targets = rawTargets
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .slice(0, MAX_COMPARE_TARGETS)
      .map((t, idx) => ({
        slot: idx === 0 ? "A" : idx === 1 ? "B" : `C${idx - 1}`,
        label: typeof t.label === "string" && t.label.trim() ? t.label.trim().slice(0, 60) : undefined,
        mode:
          typeof t.mode === "string" && t.mode.trim()
            ? normalizeEngineMode(t.mode.trim())
            : undefined,
        model: typeof t.model === "string" && t.model.trim() ? t.model.trim() : undefined,
      }));

    if (targets.length < 2) {
      return c.json({ error: "请至少选择 2 个模型进行 A/B 对比" }, 400);
    }

    let contextTranscript = "";
    const includeContext = body.includeContext !== false;
    const messageId = typeof body.messageId === "string" ? body.messageId.trim() : "";
    if (includeContext) {
      try {
        if (messageId) {
          const loaded = kernel.getRoomMessagesUpTo(roomId, messageId, {
            mode: "before",
            minCreatedTsExclusive: room.clearedTs,
          });
          if (loaded.found) {
            contextTranscript = buildContextTranscript(loaded.messages);
          }
        } else {
          const seg = kernel.getSegmentMessages(roomId);
          contextTranscript = buildContextTranscript(seg.messages || []);
        }
      } catch {
        contextTranscript = "";
      }
    }

    const results = await Promise.all(
      targets.map(async (target) => {
        const res = await engine.runModelCompareSingle({
          prompt,
          contextTranscript,
          roomId,
          override:
            target.mode || target.model
              ? { mode: target.mode, model: target.model }
              : undefined,
          signal: c.req.raw.signal,
        });
        return {
          slot: target.slot,
          label: target.label || `${res.mode} · ${res.model}`,
          ...res,
        };
      }),
    );

    return c.json({
      ok: true,
      roomId,
      prompt,
      contextIncluded: Boolean(contextTranscript),
      results,
    });
  });
}
