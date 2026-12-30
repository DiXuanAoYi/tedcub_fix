import type { SidecarBudgetManager } from "./sidecar-budget.js";

/**
 * Pillar 6B: Frustration Circuit Breaker (100X beyond Claude Code backend-only frustration telemetry).
 *
 * Strictly 0-Token real-time per-room telemetry that actively helps the user escape loops:
 *   - Level 1 (score >= 40): injects a calm reflection directive into the next system prompt.
 *   - Level 2 (score >= 70): surfaces a non-intrusive UI recovery capsule (rewind snapshot /
 *     switch stronger model / baton clean handoff) + optional micro-token recovery hypotheses.
 *   - Level 3 (score >= 90): trips circuit breaker on repeated failing tool calls and generates
 *     a structured candidate for the Runtime Self-Evolution Inbox.
 */

export type FrustrationLevel = 0 | 1 | 2 | 3;

export type FrustrationRecoveryAction =
  | "rewind_snapshot"
  | "switch_stronger_model"
  | "baton_clean_handoff";

export interface FrustrationSignalEvent {
  kind: "user_correction" | "user_undo" | "tool_error" | "line_thrash" | "success_reset";
  detail: string;
  weight: number;
  at: number;
}

export interface FrustrationSnapshot {
  roomId: string;
  score: number;
  level: FrustrationLevel;
  circuitOpen: boolean;
  recentSignals: FrustrationSignalEvent[];
  reflectionDirective?: string;
  recoveryActions: FrustrationRecoveryAction[];
  recoveryHypotheses?: string[];
  evolutionCandidate?: {
    title: string;
    summary: string;
    evidence: string[];
  };
  updatedAt: string;
}

export type SidecarRecoveryHypothesisFn = (params: {
  signals: string[];
  maxTokens: number;
}) => Promise<{ hypotheses: string[]; tokensUsed: number } | null>;

interface RoomFrustrationState {
  score: number;
  lastUpdatedMs: number;
  recentSignals: FrustrationSignalEvent[];
  lastToolErrorSig: string;
  consecutiveSameToolError: number;
  fileEditCounts: Map<string, number>;
  recoveryHypotheses?: string[];
}

const USER_CORRECTION_RE =
  /(?:不对|错了|还是不行|又错了|别这样|不要这样|重来|撤回|回滚|不是让你|没生效|还是报错|死循环|卡住了|wrong|still broken|doesn't work|revert|undo|stop doing|same error|stuck)/i;

const DECAY_HALF_LIFE_MS = 10 * 60_000;

export class FrustrationCircuitBreaker {
  private readonly rooms = new Map<string, RoomFrustrationState>();
  private readonly budget?: SidecarBudgetManager;

  constructor(options?: { budget?: SidecarBudgetManager }) {
    this.budget = options?.budget;
  }

  private getOrCreate(roomId: string, nowMs = Date.now()): RoomFrustrationState {
    let st = this.rooms.get(roomId);
    if (!st) {
      st = {
        score: 0,
        lastUpdatedMs: nowMs,
        recentSignals: [],
        lastToolErrorSig: "",
        consecutiveSameToolError: 0,
        fileEditCounts: new Map(),
      };
      this.rooms.set(roomId, st);
    } else {
      const elapsed = Math.max(0, nowMs - st.lastUpdatedMs);
      if (elapsed > 30_000 && st.score > 0) {
        const decayFactor = Math.pow(0.5, elapsed / DECAY_HALF_LIFE_MS);
        st.score = Math.round(st.score * decayFactor);
        st.lastUpdatedMs = nowMs;
      }
    }
    return st;
  }

  private pushSignal(
    st: RoomFrustrationState,
    kind: FrustrationSignalEvent["kind"],
    detail: string,
    weight: number,
    nowMs: number,
  ): void {
    st.score = Math.max(0, Math.min(100, st.score + weight));
    st.lastUpdatedMs = nowMs;
    st.recentSignals.push({ kind, detail: detail.slice(0, 160), weight, at: nowMs });
    if (st.recentSignals.length > 12) {
      st.recentSignals.splice(0, st.recentSignals.length - 12);
    }
  }

  /** Record a user message and detect short corrective / frustration cues (0 Token). */
  recordUserMessage(roomId: string, text: string, nowMs = Date.now()): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    const trimmed = text.trim();
    if (trimmed.length > 0 && trimmed.length <= 220 && USER_CORRECTION_RE.test(trimmed)) {
      this.pushSignal(st, "user_correction", `用户纠正反馈：${trimmed.slice(0, 80)}`, 22, nowMs);
    }
    return this.buildSnapshot(roomId, st, nowMs);
  }

  /** Record an explicit user undo / file-rewind action. */
  recordUserUndo(roomId: string, detail = "用户撤销了上一轮改动", nowMs = Date.now()): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    this.pushSignal(st, "user_undo", detail, 28, nowMs);
    return this.buildSnapshot(roomId, st, nowMs);
  }

  /** Record a tool execution outcome (errors escalate fast on repeated identical signatures). */
  recordToolResult(
    roomId: string,
    toolName: string,
    ok: boolean,
    errorSignature?: string,
    nowMs = Date.now(),
  ): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    if (ok) {
      st.consecutiveSameToolError = 0;
      st.lastToolErrorSig = "";
      if (st.score > 0) {
        st.score = Math.max(0, st.score - 12);
        st.lastUpdatedMs = nowMs;
      }
      return this.buildSnapshot(roomId, st, nowMs);
    }

    const sig = `${toolName}::${(errorSignature || "error").trim().slice(0, 100)}`;
    if (sig === st.lastToolErrorSig) {
      st.consecutiveSameToolError += 1;
    } else {
      st.lastToolErrorSig = sig;
      st.consecutiveSameToolError = 1;
    }
    const weight = st.consecutiveSameToolError >= 3 ? 35 : st.consecutiveSameToolError === 2 ? 25 : 14;
    this.pushSignal(
      st,
      "tool_error",
      `工具 ${toolName} 连续失败 ${st.consecutiveSameToolError} 次：${(errorSignature || "").slice(0, 80)}`,
      weight,
      nowMs,
    );
    return this.buildSnapshot(roomId, st, nowMs);
  }

  /** Record repeated edits to the same file/region (detects thrashing). */
  recordFileEdit(roomId: string, filePath: string, nowMs = Date.now()): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    const key = filePath.replace(/\\/g, "/").toLowerCase();
    const count = (st.fileEditCounts.get(key) || 0) + 1;
    st.fileEditCounts.set(key, count);
    if (count >= 4) {
      this.pushSignal(st, "line_thrash", `同一文件反复修改第 ${count} 次：${filePath}`, 20, nowMs);
    }
    return this.buildSnapshot(roomId, st, nowMs);
  }

  /** Reset frustration state after user accepts recovery or starts a clean segment. */
  resetRoom(roomId: string, nowMs = Date.now()): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    st.score = 0;
    st.consecutiveSameToolError = 0;
    st.lastToolErrorSig = "";
    st.fileEditCounts.clear();
    st.recoveryHypotheses = undefined;
    this.pushSignal(st, "success_reset", "会话已重置并脱离卡壳状态", 0, nowMs);
    return this.buildSnapshot(roomId, st, nowMs);
  }

  getSnapshot(roomId: string, nowMs = Date.now()): FrustrationSnapshot {
    const st = this.getOrCreate(roomId, nowMs);
    return this.buildSnapshot(roomId, st, nowMs);
  }

  /**
   * Optional micro-token enrichment when score >= 70 to generate 2 inverse root-cause hypotheses.
   */
  async enrichRecoveryHypotheses(
    roomId: string,
    generator?: SidecarRecoveryHypothesisFn,
  ): Promise<FrustrationSnapshot> {
    const st = this.getOrCreate(roomId);
    if (st.score < 70 || !generator) {
      return this.buildSnapshot(roomId, st, Date.now());
    }
    if (this.budget) {
      const check = this.budget.canSpend("frustration", 500);
      if (!check.allowed) {
        this.budget.recordDowngrade("frustration");
        return this.buildSnapshot(roomId, st, Date.now());
      }
      try {
        const res = await generator({
          signals: st.recentSignals.map((s) => s.detail),
          maxTokens: check.grantedTokens,
        });
        if (res && Array.isArray(res.hypotheses) && res.hypotheses.length > 0) {
          st.recoveryHypotheses = res.hypotheses.slice(0, 3);
          this.budget.recordUsage("frustration", res.tokensUsed || 350);
        }
      } catch {
        this.budget.recordDowngrade("frustration");
      }
    }
    return this.buildSnapshot(roomId, st, Date.now());
  }

  private buildSnapshot(
    roomId: string,
    st: RoomFrustrationState,
    nowMs: number,
  ): FrustrationSnapshot {
    const level: FrustrationLevel =
      st.score >= 90 ? 3 : st.score >= 70 ? 2 : st.score >= 40 ? 1 : 0;

    const reflectionDirective =
      level >= 1
        ? "【系统冷静反思指令】检测到当前任务存在重复试错或用户纠正。禁止继续沿用刚才失败的改法：请先暂停写入，列出 2 个不同的根因假设，并通过只读日志/类型诊断实证验证后再动手。"
        : undefined;

    const recoveryActions: FrustrationRecoveryAction[] =
      level >= 2 ? ["rewind_snapshot", "switch_stronger_model", "baton_clean_handoff"] : [];

    const evolutionCandidate =
      level === 3
        ? {
            title: `房间 ${roomId} 触发死循环熔断（分数 ${st.score}）`,
            summary: `连续出现重复失败或高频纠正，已自动熔断防止继续空耗 Token。`,
            evidence: st.recentSignals.slice(-5).map((s) => s.detail),
          }
        : undefined;

    return {
      roomId,
      score: st.score,
      level,
      circuitOpen: level === 3,
      recentSignals: st.recentSignals.map((s) => ({ ...s })),
      ...(reflectionDirective ? { reflectionDirective } : {}),
      recoveryActions,
      ...(st.recoveryHypotheses ? { recoveryHypotheses: [...st.recoveryHypotheses] } : {}),
      ...(evolutionCandidate ? { evolutionCandidate } : {}),
      updatedAt: new Date(nowMs).toISOString(),
    };
  }
}
