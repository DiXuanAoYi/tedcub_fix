import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { SopActivationSummary } from "./types.js";

export interface ToolTraceEvent {
  name: string;
  status: "allowed" | "blocked" | "error";
  durationMs: number;
  summary?: string;
}

export interface ToolErrorLogEntry {
  timestamp: string;
  source: "mcp" | "tool";
  toolName: string;
  roomId?: string;
  argKeys?: string[];
  error: string;
}

export interface TurnTrace {
  traceId: string;
  /** Optional record category; omitted or "turn" means normal chat turn, "aux_next_steps" means auxiliary next-step generation. */
  kind?: "turn" | "aux_next_steps";
  timestamp: string;
  roomId: string;
  roomName: string;
  segmentId: string;
  personaName: string;
  engineMode: string;
  model: string;
  status: "ok" | "slow" | "error";
  userPreview: string;
  timings: {
    preTurnMs: number;
    ttftMs: number | null;
    llmTotalMs: number;
    postTurnMs: number;
    totalMs: number;
  };
  contextStats: {
    systemPromptChars: number;
    windowMessagesCount: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    /** Prompt-cache write tokens (part of the real input window, kept as its own ledger). */
    cacheWriteTokens?: number;
    /**
     * Provider-reported real window occupancy for this turn
     * (input + cacheRead + cacheWrite, normalized for turn-cumulative CLIs).
     */
    windowTokens?: number;
    /**
     * Provenance of the token counts recorded on this trace:
     * - `"provider"`: directly reported by the model/CLI provider
     * - `"estimated"`: fallback character/text heuristic (used only for internal rollover safety, never shown as measured)
     */
    usageSource?: "provider" | "estimated";
    /**
     * Character ledger of the prompt as assembled for this turn (6 Context Usage categories).
     * Filled by the engine when it builds the model request.
     */
    promptBlocks?: {
      system: number;
      rules: number;
      tools: number;
      dynamic: number;
      carryover: number;
      history: number;
    };
    /** Number of earlier failed/fallback attempts whose usage was discarded from the final totals. */
    failedAttempts?: number;
    /** Real usage consumed by earlier failed attempts (preserved separately, not double counted). */
    failedInputTokens?: number;
    failedOutputTokens?: number;
    failedCacheReadTokens?: number;
    failedCacheWriteTokens?: number;
  };
  toolEvents: ToolTraceEvent[];
  sopActivation?: SopActivationSummary;
  rolloverTriggered: boolean;
  bottleneckHint: string;
  error?: string;
}

export function classifyBottleneck(trace: {
  timings: TurnTrace["timings"];
  toolEvents: ToolTraceEvent[];
  error?: string;
}): { status: TurnTrace["status"]; hint: string } {
  if (trace.error) {
    return { status: "error", hint: `请求异常：${trace.error.slice(0, 100)}` };
  }
  const { preTurnMs, ttftMs, llmTotalMs, totalMs } = trace.timings;
  const toolCount = trace.toolEvents.length;
  const toolTotalMs = trace.toolEvents.reduce((sum, t) => sum + t.durationMs, 0);
  const maxSingleToolMs = trace.toolEvents.reduce((max, t) => Math.max(max, t.durationMs), 0);
  const avgToolMs = toolCount > 0 ? toolTotalMs / toolCount : 0;
  const toolErrorCount = trace.toolEvents.filter((t) => t.status === "error").length;
  const errSuffix = toolErrorCount > 0 ? ` · ${toolErrorCount} 项工具/MCP 异常` : "";

  if (preTurnMs > 800) {
    return { status: "slow", hint: `L2 SOP 内核激活偏慢 (${preTurnMs}ms)${errSuffix}` };
  }
  if (ttftMs !== null && ttftMs > 15_000) {
    return {
      status: "slow",
      hint: `上游模型首包延迟高 (TTFT ${(ttftMs / 1000).toFixed(1)}s)，可切换更轻量的模型${errSuffix}`,
    };
  }
  if (toolCount === 0 && (llmTotalMs > 45_000 || totalMs > 50_000)) {
    return {
      status: "slow",
      hint: `纯对话生成偏慢 (${(llmTotalMs / 1000).toFixed(1)}s)，本地 SOP 内核耗时仅 ${preTurnMs}ms${errSuffix}`,
    };
  }
  const nonToolMs = Math.max(0, totalMs - toolTotalMs);
  if (toolCount > 0 && toolCount < 5 && nonToolMs > 60_000) {
    return {
      status: "slow",
      hint: `长回合模型思考/等待偏慢 (${toolCount} 步工具外耗时 ${(nonToolMs / 1000).toFixed(1)}s)，本地 SOP 内核仅 ${preTurnMs}ms${errSuffix}`,
    };
  }
  if (maxSingleToolMs > 30_000 || (toolCount > 0 && avgToolMs > 15_000 && toolTotalMs > 30_000)) {
    return {
      status: "ok",
      hint: `含长耗时工具（最高 ${(maxSingleToolMs / 1000).toFixed(1)}s，${toolCount} 步工具累计 ${(toolTotalMs / 1000).toFixed(1)}s；SOP 内核 ${preTurnMs}ms · 首包 ${ttftMs ?? "-"}ms）${errSuffix}`,
    };
  }
  return {
    status: "ok",
    hint: `健康流畅（SOP 内核 ${preTurnMs}ms · 首包 ${ttftMs ?? "-"}ms · 总耗时 ${(totalMs / 1000).toFixed(1)}s）${errSuffix}`,
  };
}

export class DiagnosticsLogger {
  private readonly tracesFile: string;
  private readonly toolErrorsFile: string;
  private readonly db: DatabaseSync;
  private readonly ownsDb: boolean;

  private readonly insertTraceStmt: StatementSync;
  private readonly insertToolErrorStmt: StatementSync;
  private readonly listRecentStmt: StatementSync;
  private readonly listRecentByRoomStmt: StatementSync;
  private readonly listRecentByRoomSegStmt: StatementSync;
  private readonly listAllStmt: StatementSync;
  private readonly listSinceStmt: StatementSync;
  private readonly listToolErrorsStmt: StatementSync;

  constructor(dataDir: string, externalDb?: DatabaseSync) {
    const diagDir = path.join(dataDir, "diagnostics");
    fs.mkdirSync(diagDir, { recursive: true });
    this.tracesFile = path.join(diagDir, "traces.jsonl");
    this.toolErrorsFile = path.join(diagDir, "tool-errors.jsonl");

    if (externalDb) {
      this.db = externalDb;
      this.ownsDb = false;
    } else {
      this.db = new DatabaseSync(path.join(diagDir, "diagnostics.db"));
      this.ownsDb = true;
      this.db.exec("PRAGMA journal_mode = DELETE;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
      this.db.exec("PRAGMA cache_size = -16000;");
      this.db.exec("PRAGMA temp_store = MEMORY;");
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS turn_traces (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        trace_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'turn',
        timestamp TEXT NOT NULL,
        ts_ms INTEGER NOT NULL,
        room_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_turn_traces_room_seq
        ON turn_traces(room_id, seq DESC);
      CREATE INDEX IF NOT EXISTS idx_turn_traces_room_seg_seq
        ON turn_traces(room_id, segment_id, seq DESC);
      CREATE INDEX IF NOT EXISTS idx_turn_traces_ts
        ON turn_traces(ts_ms ASC, seq ASC);

      CREATE TABLE IF NOT EXISTS tool_errors (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        room_id TEXT,
        payload_json TEXT NOT NULL
      );
    `);

    this.insertTraceStmt = this.db.prepare(
      `INSERT INTO turn_traces (trace_id, kind, timestamp, ts_ms, room_id, segment_id, status, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.insertToolErrorStmt = this.db.prepare(
      `INSERT INTO tool_errors (timestamp, room_id, payload_json) VALUES (?, ?, ?)`,
    );
    this.listRecentStmt = this.db.prepare(
      `SELECT payload_json FROM turn_traces ORDER BY seq DESC LIMIT ?`,
    );
    this.listRecentByRoomStmt = this.db.prepare(
      `SELECT payload_json FROM turn_traces WHERE room_id = ? ORDER BY seq DESC LIMIT ?`,
    );
    this.listRecentByRoomSegStmt = this.db.prepare(
      `SELECT payload_json FROM turn_traces WHERE room_id = ? AND segment_id = ? ORDER BY seq DESC LIMIT ?`,
    );
    this.listAllStmt = this.db.prepare(
      `SELECT payload_json FROM turn_traces ORDER BY seq ASC`,
    );
    this.listSinceStmt = this.db.prepare(
      `SELECT payload_json FROM turn_traces WHERE ts_ms >= ? ORDER BY seq ASC`,
    );
    this.listToolErrorsStmt = this.db.prepare(
      `SELECT payload_json FROM tool_errors ORDER BY seq DESC LIMIT ?`,
    );

    this.migrateLegacyJsonlIfNeeded();
  }

  private migrateLegacyJsonlIfNeeded(): void {
    try {
      const traceCount = (
        this.db.prepare("SELECT COUNT(*) AS cnt FROM turn_traces").get() as { cnt: number }
      ).cnt;
      if (traceCount === 0 && fs.existsSync(this.tracesFile)) {
        const raw = fs.readFileSync(this.tracesFile, "utf8").trim();
        if (raw) {
          const lines = raw.split("\n");
          this.db.exec("BEGIN");
          try {
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line) continue;
              try {
                const t = JSON.parse(line) as TurnTrace;
                const tsMs = Date.parse(t.timestamp || "");
                this.insertTraceStmt.run(
                  String(t.traceId || ""),
                  String(t.kind || "turn"),
                  String(t.timestamp || ""),
                  Number.isFinite(tsMs) ? tsMs : 0,
                  String(t.roomId || ""),
                  String(t.segmentId || ""),
                  String(t.status || "ok"),
                  JSON.stringify(t),
                );
              } catch {
                // skip malformed line
              }
            }
            this.db.exec("COMMIT");
          } catch (err) {
            try {
              this.db.exec("ROLLBACK");
            } catch {
              // ignore
            }
            throw err;
          }
        }
      }

      const errCount = (
        this.db.prepare("SELECT COUNT(*) AS cnt FROM tool_errors").get() as { cnt: number }
      ).cnt;
      if (errCount === 0 && fs.existsSync(this.toolErrorsFile)) {
        const raw = fs.readFileSync(this.toolErrorsFile, "utf8").trim();
        if (raw) {
          const lines = raw.split("\n");
          this.db.exec("BEGIN");
          try {
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line) continue;
              try {
                const entry = JSON.parse(line) as ToolErrorLogEntry;
                this.insertToolErrorStmt.run(
                  String(entry.timestamp || ""),
                  entry.roomId ?? null,
                  JSON.stringify(entry),
                );
              } catch {
                // skip malformed line
              }
            }
            this.db.exec("COMMIT");
          } catch (err) {
            try {
              this.db.exec("ROLLBACK");
            } catch {
              // ignore
            }
            throw err;
          }
        }
      }
    } catch {
      // non-fatal migration
    }
  }

  record(trace: TurnTrace): void {
    const tsMs = Date.parse(trace.timestamp || "");
    this.insertTraceStmt.run(
      String(trace.traceId || ""),
      String(trace.kind || "turn"),
      String(trace.timestamp || ""),
      Number.isFinite(tsMs) ? tsMs : 0,
      String(trace.roomId || ""),
      String(trace.segmentId || ""),
      String(trace.status || "ok"),
      JSON.stringify(trace),
    );
  }

  recordToolError(entry: ToolErrorLogEntry): void {
    this.insertToolErrorStmt.run(
      String(entry.timestamp || ""),
      entry.roomId ?? null,
      JSON.stringify(entry),
    );
  }

  private parseRows<T>(rows: Array<{ payload_json: string }>): T[] {
    const out: T[] = [];
    for (const row of rows) {
      try {
        out.push(JSON.parse(row.payload_json) as T);
      } catch {
        // skip malformed payload
      }
    }
    return out;
  }

  listRecent(limit = 30): TurnTrace[] {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 30;
    const rows = this.listRecentStmt.all(safeLimit) as Array<{ payload_json: string }>;
    return this.parseRows<TurnTrace>(rows);
  }

  /** Most recent traces for one room (newest first), optionally narrowed to one segment. */
  listRecentByRoom(roomId: string, limit = 200, segmentId?: string): TurnTrace[] {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 200;
    const rows = (
      segmentId
        ? this.listRecentByRoomSegStmt.all(roomId, segmentId, safeLimit)
        : this.listRecentByRoomStmt.all(roomId, safeLimit)
    ) as Array<{ payload_json: string }>;
    return this.parseRows<TurnTrace>(rows);
  }

  listAll(sinceMs?: number): TurnTrace[] {
    const rows = (
      typeof sinceMs === "number" && Number.isFinite(sinceMs) && sinceMs > 0
        ? this.listSinceStmt.all(Math.floor(sinceMs))
        : this.listAllStmt.all()
    ) as Array<{ payload_json: string }>;
    return this.parseRows<TurnTrace>(rows);
  }

  listRecentToolErrors(limit = 40): ToolErrorLogEntry[] {
    const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 40;
    const rows = this.listToolErrorsStmt.all(safeLimit) as Array<{ payload_json: string }>;
    return this.parseRows<ToolErrorLogEntry>(rows);
  }

  clear(): void {
    this.db.exec("DELETE FROM turn_traces; DELETE FROM tool_errors;");
    if (fs.existsSync(this.tracesFile)) {
      fs.writeFileSync(this.tracesFile, "", "utf8");
    }
    if (fs.existsSync(this.toolErrorsFile)) {
      fs.writeFileSync(this.toolErrorsFile, "", "utf8");
    }
  }

  dispose(): void {
    if (this.ownsDb) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
    }
  }
}
