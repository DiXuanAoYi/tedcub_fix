import fs from "node:fs";
import path from "node:path";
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

  constructor(dataDir: string) {
    const diagDir = path.join(dataDir, "diagnostics");
    fs.mkdirSync(diagDir, { recursive: true });
    this.tracesFile = path.join(diagDir, "traces.jsonl");
    this.toolErrorsFile = path.join(diagDir, "tool-errors.jsonl");
  }

  record(trace: TurnTrace): void {
    const dir = path.dirname(this.tracesFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(this.tracesFile, JSON.stringify(trace) + "\n", "utf8");
  }

  recordToolError(entry: ToolErrorLogEntry): void {
    const dir = path.dirname(this.toolErrorsFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(this.toolErrorsFile, JSON.stringify(entry) + "\n", "utf8");
  }

  listRecent(limit = 30): TurnTrace[] {
    if (!fs.existsSync(this.tracesFile)) return [];
    const raw = fs.readFileSync(this.tracesFile, "utf8").trim();
    if (!raw) return [];
    const lines = raw.split("\n");
    const out: TurnTrace[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        out.push(JSON.parse(line) as TurnTrace);
      } catch {
        // skip malformed line
      }
    }
    return out;
  }

  /** Most recent traces for one room (newest first), optionally narrowed to one segment. */
  listRecentByRoom(roomId: string, limit = 200, segmentId?: string): TurnTrace[] {
    if (!fs.existsSync(this.tracesFile)) return [];
    const raw = fs.readFileSync(this.tracesFile, "utf8").trim();
    if (!raw) return [];
    const lines = raw.split("\n");
    const out: TurnTrace[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as TurnTrace;
        if (parsed.roomId !== roomId) continue;
        if (segmentId && parsed.segmentId !== segmentId) continue;
        out.push(parsed);
      } catch {
        // skip malformed line
      }
    }
    return out;
  }

  listAll(): TurnTrace[] {
    if (!fs.existsSync(this.tracesFile)) return [];
    const raw = fs.readFileSync(this.tracesFile, "utf8").trim();
    if (!raw) return [];
    const lines = raw.split("\n");
    const out: TurnTrace[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      try {
        out.push(JSON.parse(line) as TurnTrace);
      } catch {
        // skip malformed line
      }
    }
    return out;
  }

  listRecentToolErrors(limit = 40): ToolErrorLogEntry[] {
    if (!fs.existsSync(this.toolErrorsFile)) return [];
    const raw = fs.readFileSync(this.toolErrorsFile, "utf8").trim();
    if (!raw) return [];
    const lines = raw.split("\n");
    const out: ToolErrorLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        out.push(JSON.parse(line) as ToolErrorLogEntry);
      } catch {
        // skip malformed line
      }
    }
    return out;
  }

  clear(): void {
    if (fs.existsSync(this.tracesFile)) {
      fs.writeFileSync(this.tracesFile, "", "utf8");
    }
    if (fs.existsSync(this.toolErrorsFile)) {
      fs.writeFileSync(this.toolErrorsFile, "", "utf8");
    }
  }
}
