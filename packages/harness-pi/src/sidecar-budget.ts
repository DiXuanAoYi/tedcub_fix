import fs from "node:fs";
import path from "node:path";

/**
 * Unified Micro-Budget Sidecar Token Guardrail.
 *
 * Enforces a hard daily cap on background/auxiliary LLM calls across:
 *   - dream       (DreamEngine semantic distillation)
 *   - guardian    (Guardian L2/L3 intent-alignment risk explainer)
 *   - kairos      (KAIROS Sentinel delta summarization)
 *   - frustration (Frustration Breaker recovery hypotheses)
 *
 * Setting `dailyBudgetTokens = 0` enforces strict 0-Token deterministic mode.
 * When exhausted, callers gracefully fall back to deterministic rules with zero errors.
 */

export type SidecarChannel = "dream" | "guardian" | "kairos" | "frustration";

export interface SidecarChannelStats {
  calls: number;
  tokens: number;
  downgradedCalls: number;
  lastUsedAt?: string;
}

export interface SidecarBudgetLedger {
  dateKey: string;
  dailyBudgetTokens: number;
  usedTokens: number;
  channels: Record<SidecarChannel, SidecarChannelStats>;
  updatedAt: string;
}

export interface SidecarBudgetSnapshot extends SidecarBudgetLedger {
  remainingTokens: number;
  deterministicOnly: boolean;
  exhausted: boolean;
}

export const DEFAULT_DAILY_SIDECAR_BUDGET = 50_000;

export const SIDECAR_CHANNEL_CAPS: Record<SidecarChannel, number> = {
  dream: 1_500,
  guardian: 400,
  kairos: 800,
  frustration: 600,
};

function todayKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emptyChannels(): Record<SidecarChannel, SidecarChannelStats> {
  return {
    dream: { calls: 0, tokens: 0, downgradedCalls: 0 },
    guardian: { calls: 0, tokens: 0, downgradedCalls: 0 },
    kairos: { calls: 0, tokens: 0, downgradedCalls: 0 },
    frustration: { calls: 0, tokens: 0, downgradedCalls: 0 },
  };
}

export class SidecarBudgetManager {
  private readonly filePath: string | null;
  private ledger: SidecarBudgetLedger;

  constructor(options?: { dataDir?: string; dailyBudgetTokens?: number }) {
    this.filePath = options?.dataDir
      ? path.join(options.dataDir, "sidecar-budget.json")
      : null;
    const defaultBudget =
      typeof options?.dailyBudgetTokens === "number" && Number.isFinite(options.dailyBudgetTokens)
        ? Math.max(0, Math.floor(options.dailyBudgetTokens))
        : DEFAULT_DAILY_SIDECAR_BUDGET;
    this.ledger = this.loadOrInit(defaultBudget);
  }

  private loadOrInit(defaultBudget: number): SidecarBudgetLedger {
    const today = todayKey();
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<SidecarBudgetLedger>;
        const budget =
          typeof raw.dailyBudgetTokens === "number" && Number.isFinite(raw.dailyBudgetTokens)
            ? Math.max(0, Math.floor(raw.dailyBudgetTokens))
            : defaultBudget;
        if (raw.dateKey === today) {
          const baseChannels = emptyChannels();
          if (raw.channels && typeof raw.channels === "object") {
            for (const ch of Object.keys(baseChannels) as SidecarChannel[]) {
              const c = (raw.channels as Record<string, Partial<SidecarChannelStats>>)[ch];
              if (c) {
                baseChannels[ch] = {
                  calls: Math.max(0, Number(c.calls) || 0),
                  tokens: Math.max(0, Number(c.tokens) || 0),
                  downgradedCalls: Math.max(0, Number(c.downgradedCalls) || 0),
                  ...(c.lastUsedAt ? { lastUsedAt: String(c.lastUsedAt) } : {}),
                };
              }
            }
          }
          return {
            dateKey: today,
            dailyBudgetTokens: budget,
            usedTokens: Math.max(0, Number(raw.usedTokens) || 0),
            channels: baseChannels,
            updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
          };
        }
        // New day: preserve configured budget, reset daily counters
        return {
          dateKey: today,
          dailyBudgetTokens: budget,
          usedTokens: 0,
          channels: emptyChannels(),
          updatedAt: new Date().toISOString(),
        };
      } catch {
        // Corrupted file -> reset safely
      }
    }
    return {
      dateKey: today,
      dailyBudgetTokens: defaultBudget,
      usedTokens: 0,
      channels: emptyChannels(),
      updatedAt: new Date().toISOString(),
    };
  }

  private ensureCurrentDay(now = new Date()): void {
    const today = todayKey(now);
    if (this.ledger.dateKey !== today) {
      this.ledger = {
        dateKey: today,
        dailyBudgetTokens: this.ledger.dailyBudgetTokens,
        usedTokens: 0,
        channels: emptyChannels(),
        updatedAt: now.toISOString(),
      };
      this.persist();
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.ledger, null, 2), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal persistence failure
    }
  }

  getSnapshot(now = new Date()): SidecarBudgetSnapshot {
    this.ensureCurrentDay(now);
    const remaining = Math.max(0, this.ledger.dailyBudgetTokens - this.ledger.usedTokens);
    return {
      ...this.ledger,
      channels: {
        dream: { ...this.ledger.channels.dream },
        guardian: { ...this.ledger.channels.guardian },
        kairos: { ...this.ledger.channels.kairos },
        frustration: { ...this.ledger.channels.frustration },
      },
      remainingTokens: remaining,
      deterministicOnly: this.ledger.dailyBudgetTokens === 0,
      exhausted: this.ledger.dailyBudgetTokens === 0 || remaining === 0,
    };
  }

  setDailyBudget(dailyBudgetTokens: number): SidecarBudgetSnapshot {
    this.ensureCurrentDay();
    this.ledger.dailyBudgetTokens = Math.max(0, Math.floor(dailyBudgetTokens));
    this.ledger.updatedAt = new Date().toISOString();
    this.persist();
    return this.getSnapshot();
  }

  /**
   * Check whether a channel may spend up to `requestedTokens` (clamped by channel cap).
   * Returns `{ allowed, grantedTokens, reason }`.
   */
  canSpend(
    channel: SidecarChannel,
    requestedTokens?: number,
    now = new Date(),
  ): { allowed: boolean; grantedTokens: number; reason?: string } {
    this.ensureCurrentDay(now);
    if (this.ledger.dailyBudgetTokens === 0) {
      return { allowed: false, grantedTokens: 0, reason: "纯 0-Token 确定性模式已开启" };
    }
    const cap = SIDECAR_CHANNEL_CAPS[channel];
    const desired = Math.min(
      cap,
      Math.max(1, Math.floor(requestedTokens ?? cap)),
    );
    const remaining = Math.max(0, this.ledger.dailyBudgetTokens - this.ledger.usedTokens);
    if (remaining < Math.min(desired, 150)) {
      return {
        allowed: false,
        grantedTokens: 0,
        reason: `今日后台微预算已耗尽（${this.ledger.usedTokens}/${this.ledger.dailyBudgetTokens} tokens），已自动降级为 0-Token 规则引擎`,
      };
    }
    return { allowed: true, grantedTokens: Math.min(desired, remaining) };
  }

  /** Record actual token consumption for a sidecar call. */
  recordUsage(channel: SidecarChannel, actualTokens: number, now = new Date()): SidecarBudgetSnapshot {
    this.ensureCurrentDay(now);
    const tokens = Math.max(0, Math.floor(actualTokens));
    this.ledger.usedTokens += tokens;
    this.ledger.channels[channel].calls += 1;
    this.ledger.channels[channel].tokens += tokens;
    this.ledger.channels[channel].lastUsedAt = now.toISOString();
    this.ledger.updatedAt = now.toISOString();
    this.persist();
    return this.getSnapshot(now);
  }

  /** Record a graceful downgrade to 0-Token deterministic mode. */
  recordDowngrade(channel: SidecarChannel, now = new Date()): SidecarBudgetSnapshot {
    this.ensureCurrentDay(now);
    this.ledger.channels[channel].downgradedCalls += 1;
    this.ledger.updatedAt = now.toISOString();
    this.persist();
    return this.getSnapshot(now);
  }

  /** Reset today's consumption counters (keeping configured budget). */
  resetToday(now = new Date()): SidecarBudgetSnapshot {
    this.ledger = {
      dateKey: todayKey(now),
      dailyBudgetTokens: this.ledger.dailyBudgetTokens,
      usedTokens: 0,
      channels: emptyChannels(),
      updatedAt: now.toISOString(),
    };
    this.persist();
    return this.getSnapshot(now);
  }
}
