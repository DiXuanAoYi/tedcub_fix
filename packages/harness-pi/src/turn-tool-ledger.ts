/**
 * P6-C: per-turn tool audit / trace ledger.
 *
 * Extracted from ChatSopEngine.sendMessage where `toolAudit`, `toolTraces`, `toolStartMap` and
 * `blockedToolCallIds` were four parallel local variables mutated from a dozen call sites.
 */
import type { ToolTraceEvent } from "@chat-sop/sop-kernel";

export interface ToolAuditEntry {
  name: string;
  status: "allowed" | "blocked";
  summary: string;
}

export class TurnToolLedger {
  readonly audit: ToolAuditEntry[] = [];
  readonly traces: ToolTraceEvent[] = [];
  private readonly starts = new Map<string, number>();
  private readonly blocked = new Set<string>();

  recordAudit(entry: ToolAuditEntry): void {
    this.audit.push(entry);
  }

  trace(ev: ToolTraceEvent): void {
    this.traces.push(ev);
  }

  markToolStart(toolCallId: string, at: number = Date.now()): void {
    this.starts.set(toolCallId, at);
  }

  elapsedMs(toolCallId: string, now: number = Date.now()): number {
    const startAt = this.starts.get(toolCallId);
    return startAt ? now - startAt : 0;
  }

  markBlocked(toolCallId: string): void {
    this.blocked.add(toolCallId);
  }

  isBlocked(toolCallId: string): boolean {
    return this.blocked.has(toolCallId);
  }

  get hasBlocked(): boolean {
    return this.blocked.size > 0;
  }

  get toolCallCount(): number {
    return this.audit.length;
  }
}
