import type { Hono } from "hono";
import {
  resolveEffectiveSoftTokenLimit,
  type ChatMessage,
  type SopKernel,
  type TurnTrace,
} from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";

export interface ContextUsageRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
}

export interface ContextUsageBlocksChars {
  system: number;
  rules: number;
  tools: number;
  dynamic: number;
  carryover: number;
  history: number;
}

/** Provider-reported window occupancy of one turn (normalized per-step watermark). */
function traceWindowTokens(trace: TurnTrace): number {
  const cs = trace.contextStats;
  if (!cs) return 0;
  if (typeof cs.windowTokens === "number" && Number.isFinite(cs.windowTokens) && cs.windowTokens > 0) {
    return Math.round(cs.windowTokens);
  }
  // Legacy traces (recorded before windowTokens existed): contextStats held SUM-across-steps traffic.
  // Normalize by the number of steps so old segments still show a realistic per-turn occupancy.
  const steps = Math.max(1, (trace.toolEvents?.length || 0) + 1);
  const traffic =
    (cs.inputTokens || 0) + (cs.cacheReadTokens || 0) + (cs.cacheWriteTokens || 0) + (cs.outputTokens || 0);
  if (traffic <= 0) return 0;
  return Math.max(0, Math.round(traffic / steps));
}

/** True when the trace carries real provider-reported occupancy (not a zero/empty placeholder or char estimate). */
function traceHasMeasuredWindow(trace: TurnTrace): boolean {
  if (trace.contextStats?.usageSource === "estimated") return false;
  return traceWindowTokens(trace) > 0;
}

function charsOfMessages(list: ChatMessage[]): number {
  return list.reduce((sum, m) => sum + (m.content?.length || 0), 0);
}

/**
 * Context Usage report for one room's active segment.
 *
 * GET /api/rooms/:id/context-usage
 *  - series: real provider-reported window occupancy per turn in the active segment
 *  - blocks: char ledger per prompt category (measured by the engine at prompt assembly time;
 *    predicted live for a brand-new segment before its first trace exists)
 *  - thresholds: effective soft rollover limit / configured limit / mode / source
 */
export function registerContextUsageRoutes(app: Hono, deps: ContextUsageRouteDeps): void {
  const { kernel, engine } = deps;

  app.get("/api/rooms/:id/context-usage", (c) => {
    const roomId = c.req.param("id");
    const room = kernel.getRoom(roomId);
    if (!room) return c.json({ ok: false, error: "room not found" }, 404);

    const ctxCfg = kernel.getContextConfig();
    const llm = engine.getLlmPublicConfig();
    const mode: "auto" | "manual" = ctxCfg.rolloverSoftTokenMode === "manual" ? "manual" : "auto";
    const modules = engine.getModulesPublicState();
    const preferredMode = room.preferredLlm?.mode?.trim() || "";
    const provider = preferredMode || llm.mode || "";
    const roomModule = modules.find((m) => m.id === provider);
    const model =
      room.preferredLlm?.model?.trim() ||
      (preferredMode && preferredMode !== llm.mode ? roomModule?.defaultModel?.trim() || "" : "") ||
      llm.model ||
      roomModule?.defaultModel?.trim() ||
      "";
    const resolved = resolveEffectiveSoftTokenLimit({
      mode,
      configuredLimit: ctxCfg.rolloverSoftTokenLimit,
      provider,
      model,
      modelTokenOverrides: ctxCfg.modelTokenOverrides,
    });

    const resolvedWindow =
      typeof engine.resolveModelContextWindow === "function"
        ? engine.resolveModelContextWindow(provider, model)
        : {
            window:
              Number(
                (roomModule?.modelMetadata as Record<string, { contextWindow?: number } | undefined> | undefined)?.[
                  model
                ]?.contextWindow ||
                  (llm.modelMetadata as Record<string, { contextWindow?: number } | undefined> | undefined)?.[model]
                    ?.contextWindow ||
                  0,
              ) || null,
            source: null,
          };
    const windowTokens = resolvedWindow.window;
    const windowSource = resolvedWindow.source;

    const activeSegmentId = room.activeSegmentId;
    const activeSeg = room.segments.find((s) => s.segmentId === activeSegmentId);
    const activeIndex = room.segments.findIndex((s) => s.segmentId === activeSegmentId);
    const prevSeg = activeIndex > 0 ? room.segments[activeIndex - 1] : null;

    // Newest-first traces for this room (one file read), then split by segment.
    const roomTracesNewestFirst = kernel.listRoomTraces(roomId, 300);
    const segTracesNewestFirst = roomTracesNewestFirst.filter((t) => t.segmentId === activeSegmentId);
    const segAllTraces = segTracesNewestFirst.slice().reverse(); // chronological
    // Only traces with a real provider-reported occupancy feed the trend / measured peak.
    const segTraces = segAllTraces.filter(traceHasMeasuredWindow);

    const series = segTraces.map((t, i) => {
      const cs = t.contextStats;
      const window = traceWindowTokens(t);
      const inTok = Math.max(0, cs?.inputTokens || 0);
      const cacheRead = Math.max(0, cs?.cacheReadTokens || 0);
      const cacheWrite = Math.max(0, cs?.cacheWriteTokens || 0);
      // True cache hit ratio = cacheRead / total prompt tokens of this trace (never count cacheWrite as hit,
      // and always use matching cumulative denominator so multi-step cacheRead never divides single-step window).
      // Only compute when the provider actually reported cache telemetry (cacheRead > 0 or cacheWrite > 0).
      const promptTotal = inTok + cacheRead + cacheWrite;
      const cacheHit =
        promptTotal > 0 && (cacheRead > 0 || cacheWrite > 0)
          ? Math.max(0, Math.min(1, cacheRead / promptTotal))
          : null;
      return {
        turn: i + 1,
        timestamp: t.timestamp,
        windowTokens: window,
        inputTokens: inTok,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        outputTokens: cs?.outputTokens || 0,
        cacheHit,
        model: t.model || null,
      };
    });

    const latest = segTraces.length > 0 ? segTraces[segTraces.length - 1] : null;
    const latestMeasured = latest ? { tokens: traceWindowTokens(latest), timestamp: latest.timestamp, turn: segTraces.length } : null;
    const rawLive = typeof engine.getLiveTurnContextUsage === "function"
      ? engine.getLiveTurnContextUsage(roomId)
      : null;
    const liveInFlight =
      rawLive && rawLive.segmentId === activeSegmentId && rawLive.windowTokens > 0
        ? {
            tokens: rawLive.windowTokens,
            stepCount: rawLive.stepCount,
            updatedAt: rawLive.updatedAt,
          }
        : null;

    // ---- Prompt block ledger ----
    // 1) Prefer the latest trace of THIS segment (including traces without provider usage) that carries the instrumented ledger.
    let blocksChars: ContextUsageBlocksChars | null = null;
    let blocksBasis: "measured" | "predicted" = "measured";
    let blocksFromSegment: string | null = null;
    for (let i = segAllTraces.length - 1; i >= 0; i -= 1) {
      const pb = segAllTraces[i].contextStats?.promptBlocks;
      if (pb) {
        blocksChars = { ...pb };
        blocksFromSegment = activeSegmentId;
        break;
      }
    }
    // 2) No instrumented trace in this segment yet (fresh segment / legacy traces):
    //    reuse the latest ledger from the room for the stable blocks and rebuild carryover + history live.
    if (!blocksChars) {
      let reference: ContextUsageBlocksChars | null = null;
      for (const t of roomTracesNewestFirst) {
        const pb = t.contextStats?.promptBlocks;
        if (pb) {
          reference = { ...pb };
          blocksFromSegment = t.segmentId;
          break;
        }
      }
      // Live history chars of the active segment (what the next prompt will actually carry).
      let liveHistoryChars = 0;
      try {
        const segMsgs = kernel.getSegmentMessages(roomId, activeSegmentId).messages;
        liveHistoryChars = charsOfMessages(segMsgs.filter((m) => m.role !== "system"));
      } catch {
        liveHistoryChars = 0;
      }
      // Live carryover = baton text + pinned tail messages from the previous segment.
      let liveCarryoverChars = 0;
      if (activeSeg) {
        liveCarryoverChars += activeSeg.carryoverBaton?.trim().length || 0;
        const tailCount = activeSeg.carryoverTailCount ?? activeSeg.carriedWindowCount ?? 0;
        if (prevSeg && tailCount > 0) {
          try {
            const prevMsgs = kernel
              .getSegmentMessages(roomId, prevSeg.segmentId)
              .messages.filter((m) => m.role !== "system");
            liveCarryoverChars += charsOfMessages(prevMsgs.slice(-tailCount));
          } catch {
            // ignore
          }
        }
      }
      blocksChars = {
        system: reference?.system ?? 0,
        rules: reference?.rules ?? 0,
        tools: reference?.tools ?? 0,
        dynamic: reference?.dynamic ?? 0,
        carryover: liveCarryoverChars,
        history: liveHistoryChars,
      };
      blocksBasis = "predicted";
    } else {
      // Always sync live history chars (handles both new messages AND shrinking after rewind/delete)
      let liveHistoryChars = 0;
      try {
        const segMsgs = kernel.getSegmentMessages(roomId, activeSegmentId).messages;
        liveHistoryChars = charsOfMessages(segMsgs.filter((m) => m.role !== "system"));
      } catch {
        liveHistoryChars = 0;
      }
      if (liveHistoryChars !== blocksChars.history) {
        blocksChars = { ...blocksChars, history: liveHistoryChars };
      }
    }

    // ---- Self-calibration: chars per token observed in this room's latest instrumented trace ----
    let charsPerToken: number | null = null;
    for (const t of roomTracesNewestFirst) {
      if (!traceHasMeasuredWindow(t)) continue;
      const pb = t.contextStats?.promptBlocks;
      const w = traceWindowTokens(t);
      if (!pb || w <= 0) continue;
      const totalChars = pb.system + pb.rules + pb.tools + pb.dynamic + pb.carryover + pb.history;
      if (totalChars > 0) {
        const ratio = totalChars / w;
        if (ratio > 0.5 && ratio < 12) {
          charsPerToken = ratio;
          break;
        }
      }
    }

    const totalChars = blocksChars
      ? blocksChars.system + blocksChars.rules + blocksChars.tools + blocksChars.dynamic + blocksChars.carryover + blocksChars.history
      : 0;

    // Predicted total prompt size (used before the first measured turn of a segment).
    const predictedTokens =
      totalChars > 0 ? Math.round(totalChars / (charsPerToken && charsPerToken > 0 ? charsPerToken : 3.2)) : 0;

    // ---- Previous segment summary (for the "切段后回落" reference) ----
    let previousSegment: {
      segmentId: string;
      turns: number;
      peak: number;
      endedAt: string | null;
      reason: string | null;
      topic: string | null;
    } | null = null;
    if (prevSeg) {
      const prevTraces = roomTracesNewestFirst.filter(
        (t) => t.segmentId === prevSeg.segmentId && traceHasMeasuredWindow(t),
      );
      const peakFromTraces = prevTraces.reduce((max, t) => Math.max(max, traceWindowTokens(t)), 0);
      previousSegment = {
        segmentId: prevSeg.segmentId,
        turns: prevTraces.length,
        peak: peakFromTraces || Math.round(prevSeg.estimatedTokens || 0),
        endedAt: prevSeg.closedAt || null,
        reason: prevSeg.rolloverReason || null,
        topic: prevSeg.topicSummary || null,
      };
    }

    return c.json({
      ok: true,
      roomId,
      segmentId: activeSegmentId,
      segmentIndex: activeSeg?.index ?? room.segments.length,
      model,
      provider,
      window: windowTokens,
      windowSource,
      softLimit: resolved.effectiveLimit,
      configuredLimit: ctxCfg.rolloverSoftTokenLimit,
      softMode: mode,
      softSource: resolved.source,
      activeEstimatedTokens: Math.round(activeSeg?.estimatedTokens || 0),
      measured: latestMeasured,
      live: liveInFlight,
      predictedTokens,
      blocksChars,
      blocksBasis,
      blocksFromSegment,
      charsPerToken,
      totalChars,
      series,
      previousSegment,
      updatedAt: liveInFlight?.updatedAt || latest?.timestamp || null,
    });
  });
}
