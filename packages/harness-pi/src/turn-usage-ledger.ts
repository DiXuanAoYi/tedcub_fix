/**
 * 回合用量台账（P6-C 第 1 步 · 纯状态，无引擎依赖）
 *
 * 从 engine.ts `sendMessage` 内联闭包原样搬出，行为逐字等价：
 * - `record`：把一个失败/被丢弃子尝试的用量折进 `discardedUsage` 台账（外层重试 / 回落 /
 *   陈旧会话 CLI 重启 / 恢复失败转全新重试）。
 * - `buildTraceFields`：把台账回显进最终 trace 字段；`failedAttempts === 0` 时不输出任何 failed* 键，
 *   最终总量仍只描述最终那一次尝试。
 */

export interface DiscardedUsageSnapshot {
  failedAttempts: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface DiscardedUsageInput {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface UsageTraceFields {
  cacheWriteTokens: number;
  failedAttempts?: number;
  failedInputTokens?: number;
  failedOutputTokens?: number;
  failedCacheReadTokens?: number;
  failedCacheWriteTokens?: number;
}

export function createDiscardedUsageLedger(): DiscardedUsageSnapshot {
  return {
    failedAttempts: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}

/** 折叠一次被丢弃尝试的用量（缺省/0 视作 0，计数 +1）。 */
export function foldDiscardedUsage(ledger: DiscardedUsageSnapshot, usage: DiscardedUsageInput): DiscardedUsageSnapshot {
  ledger.failedAttempts += 1;
  ledger.inputTokens += usage.inputTokens || 0;
  ledger.outputTokens += usage.outputTokens || 0;
  ledger.cacheReadTokens += usage.cacheReadTokens || 0;
  ledger.cacheWriteTokens += usage.cacheWriteTokens || 0;
  return ledger;
}

/** 生成 trace 用量字段；有丢弃记录才带 failed* 键。 */
export function buildUsageTraceFields(
  ledger: DiscardedUsageSnapshot,
  cacheWriteTokens: number,
): UsageTraceFields {
  return {
    cacheWriteTokens,
    ...(ledger.failedAttempts > 0
      ? {
          failedAttempts: ledger.failedAttempts,
          failedInputTokens: ledger.inputTokens,
          failedOutputTokens: ledger.outputTokens,
          failedCacheReadTokens: ledger.cacheReadTokens,
          failedCacheWriteTokens: ledger.cacheWriteTokens,
        }
      : {}),
  };
}

/** 便捷门面：给 sendMessage 这类长函数用的一行式台账句柄。 */
export class DiscardedUsageLedger {
  private readonly state: DiscardedUsageSnapshot = createDiscardedUsageLedger();

  record(usage: DiscardedUsageInput): void {
    foldDiscardedUsage(this.state, usage);
  }

  buildTraceFields(cacheWriteTokens: number): UsageTraceFields {
    return buildUsageTraceFields(this.state, cacheWriteTokens);
  }

  snapshot(): DiscardedUsageSnapshot {
    return { ...this.state };
  }
}
