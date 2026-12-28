import crypto from "node:crypto";

export type TurnSpanCategory =
  | "prompt"
  | "kv_cache"
  | "model"
  | "tool"
  | "proxy"
  | "plugin_hook"
  | "recovery";

export interface TurnTraceSpan {
  spanId: string;
  parentSpanId?: string;
  name: string;
  category: TurnSpanCategory;
  startMs: number;
  endMs: number;
  durationMs: number;
  status: "ok" | "error";
  attributes?: Record<string, string | number | boolean>;
}

export interface TurnTraceRecord {
  traceId: string;
  roomId: string;
  turnId: string;
  messageId?: string;
  provider?: string;
  model?: string;
  accountId?: string;
  startedAt: string;
  startMs: number;
  endMs: number;
  totalDurationMs: number;
  ttftMs?: number;
  kvCacheHitRate?: number;
  spans: TurnTraceSpan[];
}

export interface OtlpExportPayload {
  resourceSpans: Array<{
    resource: {
      attributes: Array<{ key: string; value: { stringValue: string } }>;
    };
    scopeSpans: Array<{
      scope: { name: string; version: string };
      spans: Array<{
        traceId: string;
        spanId: string;
        parentSpanId?: string;
        name: string;
        kind: number;
        startTimeUnixNano: string;
        endTimeUnixNano: string;
        status: { code: number };
        attributes: Array<{
          key: string;
          value: { stringValue?: string; intValue?: string; doubleValue?: number; boolValue?: boolean };
        }>;
      }>;
    }>;
  }>;
}

/**
 * OpenTelemetry-compatible Turn Trace collector & Flamegraph store (NS-1).
 */
export class TurnTraceStore {
  private readonly byRoom = new Map<string, TurnTraceRecord[]>();
  private readonly maxPerRoom: number;

  constructor(maxPerRoom: number = 40) {
    this.maxPerRoom = Math.max(5, maxPerRoom);
  }

  record(input: Omit<TurnTraceRecord, "traceId" | "totalDurationMs"> & { traceId?: string }): TurnTraceRecord {
    const traceId = input.traceId || crypto.randomBytes(16).toString("hex");
    const totalDurationMs = Math.max(0, input.endMs - input.startMs);
    const trace: TurnTraceRecord = {
      ...input,
      traceId,
      totalDurationMs,
      spans: input.spans.map((s) => ({
        ...s,
        durationMs: Math.max(0, s.endMs - s.startMs),
      })),
    };
    const list = this.byRoom.get(input.roomId) || [];
    list.push(trace);
    if (list.length > this.maxPerRoom) {
      list.splice(0, list.length - this.maxPerRoom);
    }
    this.byRoom.set(input.roomId, list);
    return trace;
  }

  listRoomTraces(roomId: string): TurnTraceRecord[] {
    return [...(this.byRoom.get(roomId) || [])].reverse();
  }

  getTrace(roomId: string, traceId: string): TurnTraceRecord | null {
    return (this.byRoom.get(roomId) || []).find((t) => t.traceId === traceId) || null;
  }

  clearRoom(roomId: string): void {
    this.byRoom.delete(roomId);
  }
}

export function exportTurnTraceToOtlp(trace: TurnTraceRecord): OtlpExportPayload {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "tedcub-agent-os" } },
            { key: "tedcub.room.id", value: { stringValue: trace.roomId } },
            { key: "tedcub.turn.id", value: { stringValue: trace.turnId } },
            ...(trace.provider ? [{ key: "llm.provider", value: { stringValue: trace.provider } }] : []),
            ...(trace.model ? [{ key: "llm.model", value: { stringValue: trace.model } }] : []),
          ],
        },
        scopeSpans: [
          {
            scope: { name: "tedcub.turn-trace", version: "1.0.0" },
            spans: trace.spans.map((span) => ({
              traceId: trace.traceId,
              spanId: span.spanId,
              ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
              name: span.name,
              kind: 1,
              startTimeUnixNano: String(BigInt(Math.floor(span.startMs)) * 1_000_000n),
              endTimeUnixNano: String(BigInt(Math.floor(span.endMs)) * 1_000_000n),
              status: { code: span.status === "ok" ? 1 : 2 },
              attributes: [
                { key: "tedcub.span.category", value: { stringValue: span.category } },
                ...Object.entries(span.attributes || {}).map(([key, val]) => {
                  if (typeof val === "boolean") return { key, value: { boolValue: val } };
                  if (typeof val === "number") {
                    return Number.isInteger(val)
                      ? { key, value: { intValue: String(val) } }
                      : { key, value: { doubleValue: val } };
                  }
                  return { key, value: { stringValue: String(val) } };
                }),
              ],
            })),
          },
        ],
      },
    ],
  };
}
