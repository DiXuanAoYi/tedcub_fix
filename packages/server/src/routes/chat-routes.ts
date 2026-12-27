import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  normalizeAppLocale,
  type ChatAttachment,
  type SopKernel,
} from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import type { ActiveTurnHub, ActiveTurnRun } from "../active-turns.js";
import type { SquadPipelineRunner } from "../squad-runner.js";

export interface ChatRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  squadRunner: SquadPipelineRunner;
  streamAttachedRunResponse: (
    c: Context,
    run: ActiveTurnRun,
    options?: { emitSnapshotFirst?: boolean; kickoff?: () => void },
  ) => Response | Promise<Response>;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

const AUTH_PRESET_RANK: Record<"readonly" | "workspace" | "full-auto", number> = {
  readonly: 0,
  workspace: 1,
  "full-auto": 2,
};

/** Draft & room streaming chat, stop / rewind / undo rewind */
export function registerChatRoutes(app: Hono, deps: ChatRouteDeps): void {
  const { kernel, engine, activeTurnHub, squadRunner, streamAttachedRunResponse } = deps;
  const isLocalDesktopRequest = deps.isLocalDesktopRequest ?? (() => true);

// ==================== Draft Mode & Streaming Chat ====================

function normalizeIncomingAttachments(raw: unknown): ChatAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: ChatAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    if (!obj.id || !obj.name) continue;
    const rawKind = String(obj.kind || "file");
    const kind: ChatAttachment["kind"] =
      rawKind === "image" ? "image" : rawKind === "folder" ? "folder" : "file";
    const localPath =
      typeof obj.localPath === "string" && obj.localPath.trim()
        ? obj.localPath.trim()
        : undefined;
    out.push({
      id: String(obj.id),
      name: String(obj.name),
      mimeType: String(obj.mimeType || (kind === "folder" ? "inode/directory" : "application/octet-stream")),
      size: Number(obj.size || 0),
      kind,
      url: typeof obj.url === "string" ? obj.url : undefined,
      storageName: typeof obj.storageName === "string" ? obj.storageName : undefined,
      localPath,
      textExcerpt: typeof obj.textExcerpt === "string" ? obj.textExcerpt : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}

app.post("/api/chats/draft/messages/stream", async (c) => {
  const body = await c.req.json();
  const attachments = normalizeIncomingAttachments(body.attachments);
  const locale = normalizeAppLocale(body.locale ?? body.language);
  const clientRunId = typeof body.runId === "string" ? body.runId : undefined;
  const disabledContextPlugins = Array.isArray(body.disabledContextPlugins)
    ? body.disabledContextPlugins.filter((x: unknown): x is string => typeof x === "string")
    : undefined;
  const requestedPreset: "readonly" | "workspace" | "full-auto" | undefined =
    body.authPreset === "readonly" ||
    body.authPreset === "workspace" ||
    body.authPreset === "full-auto"
      ? (body.authPreset as "readonly" | "workspace" | "full-auto")
      : undefined;
  const globalPreset = engine.authManager.getPolicy().preset;
  let initialAuthPreset: "readonly" | "workspace" | "full-auto" | undefined = requestedPreset;
  if (requestedPreset) {
    if (!isLocalDesktopRequest(c) && AUTH_PRESET_RANK[requestedPreset] > AUTH_PRESET_RANK[globalPreset]) {
      return c.json({ error: "局域网客户端不可提权至高于全局策略的权限预设" }, 403);
    }
    if (AUTH_PRESET_RANK[requestedPreset] > AUTH_PRESET_RANK[globalPreset]) {
      initialAuthPreset = globalPreset;
    }
  }
  const rawText = String(body.text || "").trim();
  const text =
    rawText ||
    (attachments
      ? locale === "zh-CN"
        ? `发送了 ${attachments.length} 个附件`
        : `Sent ${attachments.length} attachment(s)`
      : "");
  if (!text) return c.json({ error: "Message text or attachment is required" }, 400);

  const activeModel = engine.getActiveModelInfo().model;
  const run = activeTurnHub.createRun(null, text, attachments, activeModel, {
    runId: clientRunId,
  });
  return streamAttachedRunResponse(c, run, {
    kickoff: () => {
      void engine
        .sendDraftMessage(text, (ev) => activeTurnHub.pushEvent(run, ev), {
          attachments,
          locale,
          disabledContextPlugins,
          initialAuthPreset,
          signal: run.abortController.signal,
        })
        .catch((err) => {
          activeTurnHub.failRun(run, (err as Error).message || "Failed to send message");
        })
        .finally(() => {
          activeTurnHub.markRunSettled(run);
        });
    },
  });
});

app.get("/api/rooms/:id/active-turn/stream", (c) => {
  const roomId = c.req.param("id");
  const run = activeTurnHub.getRunningRun(roomId);
  if (!run) {
    const recent = activeTurnHub.getRecentFinishedRun(roomId);
    c.header("Content-Type", "text/event-stream; charset=utf-8");
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "turn_idle",
        data: JSON.stringify({
          type: "turn_idle",
          roomId,
          recentlyFinishedAt: recent?.finishedAt ?? null,
          lastStatus: recent?.status ?? null,
        }),
      });
    });
  }
  return streamAttachedRunResponse(c, run, { emitSnapshotFirst: true });
});

app.post("/api/rooms/:id/summary", async (c) => {
  const roomId = c.req.param("id");
  let scope: "room_only" | "group_with_members" | undefined;
  let memberPersonaIds: string[] | undefined;
  let forceRefresh = false;
  let mode: "auto" | "fast" | undefined;

  try {
    const raw = await c.req.text();
    if (raw.trim()) {
      const body = JSON.parse(raw) as Record<string, unknown>;
      if (body.scope === "group_with_members" || body.scope === "room_only") {
        scope = body.scope;
      }
      if (Array.isArray(body.memberPersonaIds)) {
        memberPersonaIds = body.memberPersonaIds.map(String).filter(Boolean);
      }
      if (typeof body.forceRefresh === "boolean") {
        forceRefresh = body.forceRefresh;
      }
      if (body.mode === "fast" || body.mode === "auto") {
        mode = body.mode;
      }
    }
  } catch {
    // Allow empty or non-JSON body for backward compatibility
  }

  try {
    const summary = await engine.generateSummaryBaton(roomId, {
      scope,
      memberPersonaIds,
      forceRefresh,
      mode,
      signal: c.req.raw.signal,
    });
    return c.json({ summary });
  } catch (err) {
    if (c.req.raw.signal?.aborted || (err as Error)?.name === "AbortError") {
      return c.json({ error: "摘要生成已取消" }, 408);
    }
    const msg = (err as Error).message || "生成摘要失败";
    const status = /not found/i.test(msg) ? 404 : 500;
    return c.json({ error: msg }, status);
  }
});

app.get("/api/rooms/:id/messages", (c) => {
  c.header("Cache-Control", "no-store");
  const roomId = c.req.param("id");
  const segmentId = c.req.query("segmentId") || undefined;
  const beforeTsRaw = c.req.query("beforeTs");
  const beforeId = c.req.query("beforeId") || undefined;
  const limitRaw = c.req.query("limit");
  const windowHoursRaw = c.req.query("windowHours");
  try {
    if (segmentId) {
      return c.json(kernel.getSegmentMessages(roomId, segmentId));
    }
    const beforeTs = beforeTsRaw !== undefined && beforeTsRaw !== "" ? Number(beforeTsRaw) : undefined;
    const limit = limitRaw !== undefined && limitRaw !== "" ? Number(limitRaw) : 50;
    const windowHours =
      windowHoursRaw !== undefined && windowHoursRaw !== "" ? Number(windowHoursRaw) : undefined;
    return c.json(
      kernel.getRoomMessagesWindow(roomId, {
        beforeTs: beforeTs !== undefined && Number.isFinite(beforeTs) ? beforeTs : undefined,
        beforeId,
        limit: Number.isFinite(limit) ? limit : 50,
        windowHours:
          windowHours !== undefined && Number.isFinite(windowHours) && windowHours > 0
            ? windowHours
            : undefined,
      }),
    );
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/rooms/:id/messages/record", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  const role = body.role === "user" || body.role === "assistant" || body.role === "system" ? body.role : null;
  const content = String(body.content || "").trim();
  const personaId = typeof body.personaId === "string" ? body.personaId : undefined;
  const meta = body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : undefined;
  if (!role || !content) {
    return c.json({ error: "Valid role and content are required" }, 400);
  }
  try {
    const res = kernel.recordRoomMessage(roomId, { role, content, personaId, meta });
    return c.json({ ...res, rooms: kernel.listRooms() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.post("/api/rooms/:id/messages", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  const attachments = normalizeIncomingAttachments(body.attachments);
  const locale = normalizeAppLocale(body.locale ?? body.language);
  const rawText = String(body.text || "").trim();
  const text =
    rawText ||
    (attachments
      ? locale === "zh-CN"
        ? `发送了 ${attachments.length} 个附件`
        : `Sent ${attachments.length} attachment(s)`
      : "");
  const personaId = typeof body.personaId === "string" ? body.personaId : undefined;
  const groupContextId = typeof body.groupContextId === "string" ? body.groupContextId : undefined;
  const autoHostIfUnspecified = Boolean(body.autoHostIfUnspecified);
  const skipPersistUserMessage = Boolean(body.skipPersistUserMessage);
  if (!text) return c.json({ error: "Message text or attachment is required" }, 400);
  try {
    const result = await engine.sendMessage(roomId, text, undefined, {
      personaId,
      groupContextId,
      attachments,
      autoHostIfUnspecified,
      locale,
      skipPersistUserMessage,
      origin: "user",
    });
    return c.json(result);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 500);
  }
});

app.post("/api/rooms/:id/messages/stream", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  const attachments = normalizeIncomingAttachments(body.attachments);
  const locale = normalizeAppLocale(body.locale ?? body.language);
  const rawText = String(body.text || "").trim();
  const text =
    rawText ||
    (attachments
      ? locale === "zh-CN"
        ? `发送了 ${attachments.length} 个附件`
        : `Sent ${attachments.length} attachment(s)`
      : "");
  const personaId = typeof body.personaId === "string" ? body.personaId : undefined;
  const groupContextId = typeof body.groupContextId === "string" ? body.groupContextId : undefined;
  const autoHostIfUnspecified = Boolean(body.autoHostIfUnspecified);
  const skipPersistUserMessage = Boolean(body.skipPersistUserMessage);
  const steerContinuation = Boolean(body.steerContinuation);
  const steerMode: "steer_and_continue" | "pause_and_answer" | undefined =
    body.steerMode === "pause_and_answer" || body.steerMode === "steer_and_continue"
      ? body.steerMode
      : undefined;
  if (!text) return c.json({ error: "Message text or attachment is required" }, 400);

  const existingRun = activeTurnHub.getRunningRun(roomId);
  if (
    existingRun &&
    existingRun.kind === "chat" &&
    existingRun.userText === text &&
    !attachments?.length &&
    !steerContinuation &&
    Date.now() - existingRun.startedAt < 8_000
  ) {
    // Deduplicate accidental rapid double-submit / retry by re-attaching to the active in-flight turn
    return streamAttachedRunResponse(c, existingRun, { emitSnapshotFirst: true });
  }
  if (existingRun) {
    // Superseded by a new message in the same room: cleanly abort the previous run and await
    // checkpoint persistence so Turn 2 never races with Turn 1 cleanup.
    const abortReason = steerContinuation ? "user_append_steer" : "superseded_by_new_turn";
    engine.abortRoomTurn(roomId, abortReason, { keepUserMessage: steerContinuation });
    activeTurnHub.abortRun(existingRun.runId, abortReason);
    const settled = await activeTurnHub.waitForRoomSettlement(roomId, 4000);
    if (!settled) {
      activeTurnHub.forceAbortRoom(roomId);
    }
  }

  const clientRunId = typeof body.runId === "string" ? body.runId : undefined;
  const disabledContextPlugins = Array.isArray(body.disabledContextPlugins)
    ? body.disabledContextPlugins.filter((x: unknown): x is string => typeof x === "string")
    : undefined;
  const requestedPreset: "readonly" | "workspace" | "full-auto" | undefined =
    body.authPreset === "readonly" ||
    body.authPreset === "workspace" ||
    body.authPreset === "full-auto"
      ? (body.authPreset as "readonly" | "workspace" | "full-auto")
      : undefined;
  const globalPreset = engine.authManager.getPolicy().preset;
  let initialAuthPreset: "readonly" | "workspace" | "full-auto" | undefined = requestedPreset;
  if (requestedPreset) {
    if (!isLocalDesktopRequest(c) && AUTH_PRESET_RANK[requestedPreset] > AUTH_PRESET_RANK[globalPreset]) {
      return c.json({ error: "局域网客户端不可提权至高于全局策略的权限预设" }, 403);
    }
    if (AUTH_PRESET_RANK[requestedPreset] > AUTH_PRESET_RANK[globalPreset]) {
      initialAuthPreset = globalPreset;
    }
  }
  const activeModel = engine.getRoomActiveModelInfo(roomId).model;
  const run = activeTurnHub.createRun(roomId, text, attachments, activeModel, {
    runId: clientRunId,
  });
  return streamAttachedRunResponse(c, run, {
    kickoff: () => {
      void engine
        .sendMessage(roomId, text, (ev) => activeTurnHub.pushEvent(run, ev), {
          personaId,
          groupContextId,
          attachments,
          autoHostIfUnspecified,
          locale,
          disabledContextPlugins,
          skipPersistUserMessage,
          steerContinuation,
          steerMode,
          origin: "user",
          signal: run.abortController.signal,
        })
        .catch((err) => {
          activeTurnHub.failRun(run, (err as Error).message || "Failed to send message");
        })
        .finally(() => {
          activeTurnHub.markRunSettled(run);
        });
    },
  });
});

// ==================== AI Execution Control: Stop / Rewind / Undo Rewind ====================

app.post("/api/runs/:runId/abort", (c) => {
  const runId = c.req.param("runId");
  const hubRes = activeTurnHub.abortRun(runId, "user_aborted");
  const roomAborted = hubRes.roomId ? engine.abortRoomTurn(hubRes.roomId, "user_aborted") : false;
  return c.json({
    ok: true,
    aborted: hubRes.aborted || roomAborted,
    runId,
    roomId: hubRes.roomId,
  });
});

app.post("/api/rooms/:id/abort", async (c) => {
  const roomId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    reason?: unknown;
    keepUserMessage?: unknown;
    wait?: unknown;
  };
  const reason =
    typeof body?.reason === "string" && body.reason.trim()
      ? body.reason.trim()
      : "user_aborted";
  const keepUserMessage = Boolean(body?.keepUserMessage || reason === "user_append_steer");
  const wait = Boolean(body?.wait);
  const activeRun = activeTurnHub.getRunningRun(roomId);
  // Register keepUserMessage option in engine BEFORE activeTurnHub fires run.abortController.abort()
  const engineAborted = engine.abortRoomTurn(roomId, reason, { keepUserMessage });
  const runAborted = activeRun ? activeTurnHub.abortRun(activeRun.runId, reason).aborted : false;
  const aborted = engineAborted || runAborted;
  let settled = true;
  if (wait && activeRun) {
    settled = await activeTurnHub.waitForRoomSettlement(roomId, 4000);
  }
  return c.json({ ok: true, aborted, settled, roomId });
});

app.get("/api/rooms/:id/rewind/preview", (c) => {
  const roomId = c.req.param("id");
  const messageId = String(c.req.query("messageId") || "").trim();
  const mode = c.req.query("mode") === "before" ? "before" : "after";
  if (!messageId) {
    return c.json({ error: "messageId is required" }, 400);
  }
  try {
    const preview = kernel.previewRewindToMessage(roomId, messageId, mode);
    return c.json({ preview });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.post("/api/rooms/:id/rewind", async (c) => {
  const roomId = c.req.param("id");
  const body = await c.req.json();
  const messageId = String(body.messageId || "").trim();
  const mode = body.mode === "before" ? "before" : "after";
  const revertPaths = Array.isArray(body.revertPaths)
    ? body.revertPaths.filter((p: unknown): p is string => typeof p === "string" && p.trim().length > 0)
    : undefined;
  if (!messageId) {
    return c.json({ error: "messageId is required" }, 400);
  }
  // Halt and clear any active/paused squad flow & foreground turn before rewinding
  // so stale future steps or breakpoint confirmation trays never linger over rewound history.
  await squadRunner.abandonFlow(roomId).catch(() => {});
  engine.abortRoomTurn(roomId, "room_rewound");
  activeTurnHub.forceAbortRoom(roomId);
  try {
    const rewind = kernel.rewindRoomToMessage(
      roomId,
      messageId,
      mode,
      revertPaths && revertPaths.length > 0 ? { revertPaths } : undefined,
    );
    // Always return the continuous multi-segment window (omitting segmentId) so rewinding
    // the first message(s) after a segment rollover never wipes earlier history off screen.
    const segment = kernel.getSegmentMessages(roomId);
    return c.json({
      rewind,
      segment,
      rooms: kernel.listRooms(),
    });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

app.post("/api/rooms/:id/rewind/undo", async (c) => {
  const roomId = c.req.param("id");
  let rewindId: string | undefined;
  try {
    const body = await c.req.json();
    if (typeof body?.rewindId === "string" && body.rewindId.trim()) {
      rewindId = body.rewindId.trim();
    }
  } catch {
    // empty body allowed
  }
  await squadRunner.abandonFlow(roomId).catch(() => {});
  engine.abortRoomTurn(roomId, "room_rewind_undone");
  activeTurnHub.forceAbortRoom(roomId);
  try {
    const undo = kernel.undoLastRewind(roomId, rewindId);
    const segment = kernel.getSegmentMessages(roomId);
    return c.json({
      undo,
      segment,
      rooms: kernel.listRooms(),
    });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

}
