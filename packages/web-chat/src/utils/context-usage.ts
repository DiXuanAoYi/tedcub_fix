import {
  type ContextUsageInfo,
  type ContextUsageTone,
} from "./composer-assists";

/* ------------------------------------------------------------------ */
/* Wire types — GET /api/rooms/:id/context-usage                       */
/* ------------------------------------------------------------------ */

export interface ContextUsageBlocksChars {
  system: number;
  rules: number;
  tools: number;
  dynamic: number;
  carryover: number;
  history: number;
}

export interface ContextUsageReportSeriesEntry {
  turn: number;
  timestamp: string;
  windowTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  cacheHit: number | null;
  model?: string | null;
}

export interface ContextUsageReport {
  ok: boolean;
  roomId: string;
  segmentId: string;
  segmentIndex: number;
  model: string;
  provider: string;
  window: number | null;
  windowSource?: "runtime" | "catalog" | "metadata" | "known" | null;
  softLimit: number;
  configuredLimit: number;
  softMode: "auto" | "manual";
  softSource: string;
  activeEstimatedTokens: number;
  measured: { tokens: number; timestamp: string; turn: number } | null;
  live?: { tokens: number; stepCount: number; updatedAt: string } | null;
  predictedTokens: number;
  blocksChars: ContextUsageBlocksChars | null;
  blocksBasis: "measured" | "predicted";
  blocksFromSegment: string | null;
  charsPerToken: number | null;
  totalChars: number;
  series: ContextUsageReportSeriesEntry[];
  previousSegment: {
    segmentId: string;
    turns: number;
    peak: number;
    endedAt: string | null;
    reason: string | null;
    topic: string | null;
  } | null;
  updatedAt: string | null;
}

/* ------------------------------------------------------------------ */
/* View model consumed by the pill / popover / drawer                   */
/* ------------------------------------------------------------------ */

export type ContextUsageBlockKey = keyof ContextUsageBlocksChars;

export interface ContextUsageBlockView {
  key: ContextUsageBlockKey;
  chars: number;
  tokens: number;
  /** Share of the total measured/predicted prompt (0..1). */
  share: number;
  /** True when this block is an estimate for a brand-new segment (no measured turn yet). */
  predicted: boolean;
}

export interface ContextUsageTurnView {
  turn: number;
  timestamp: string;
  windowTokens: number;
  /** Growth vs the previous turn's window occupancy (null for the first turn). */
  deltaTokens: number | null;
  cacheHit: number | null;
  outputTokens: number;
  model: string | null;
}

export interface ContextUsageDetail {
  roomId: string;
  segmentId: string;
  segmentIndex: number;
  model: string;
  provider: string;
  window?: number;
  windowSource?: "runtime" | "catalog" | "metadata" | "known" | null;
  softLimit: number;
  configuredLimit: number;
  softMode: "auto" | "manual";
  softSource: string;
  /** True when `used` is the provider-reported real window occupancy of the latest turn. */
  measured: boolean;
  /** True when `used` reflects an in-flight multi-step turn updating live per LLM step. */
  live?: boolean;
  liveStepCount?: number;
  measuredAt: string | null;
  measuredTurn: number | null;
  /** Predicted first-turn size (only meaningful while `measured` is false). */
  predictedTokens: number;
  activeEstimatedTokens: number;
  blocks: ContextUsageBlockView[];
  totalChars: number;
  charsPerToken: number | null;
  series: ContextUsageTurnView[];
  turnCount: number;
  cacheHit: number | null;
  /** Average growth per turn over the last few turns (tokens/turn). */
  pacePerTurn: number | null;
  /** Rough number of turns left before the soft limit at the current pace. */
  remainingTurns: number | null;
  previousSegment: ContextUsageReport["previousSegment"];
  updatedAt: string | null;
}

export const CONTEXT_USAGE_BLOCK_META: Record<
  ContextUsageBlockKey,
  { color: string; nameZh: string; nameEn: string; detailZh: string; detailEn: string }
> = {
  system: {
    color: "#6366f1",
    nameZh: "系统提示与 SOP",
    nameEn: "System prompt & SOP",
    detailZh: "角色设定 + 跨段静态前缀 + 当前 SOP 节点（只放索引，不展开 SKILL.md 正文）。每段开头固定不变，改它会击穿 KV 前缀缓存。",
    detailEn: "Persona, frozen cross-segment prefix and the active SOP node (index only, no SKILL.md body). Pinned at segment start — changing it breaks the KV prefix cache.",
  },
  rules: {
    color: "#0ea5e9",
    nameZh: "项目规则与技能目录",
    nameEn: "Project rules & skills catalog",
    detailZh: "AGENTS.md / CLAUDE.md 项目规则 + 内置技能索引 + 本轮输出规范。同属静态前缀。",
    detailEn: "AGENTS.md / CLAUDE.md project rules + builtin skills catalog + output hints. Part of the static prefix.",
  },
  tools: {
    color: "#8b5cf6",
    nameZh: "工具定义",
    nameEn: "Tool definitions",
    detailZh: "本轮随请求发送的工具 JSON Schema（名称 + 说明 + 参数）。工具档位（快速路径 / 全量）会显著改变这一块。",
    detailEn: "JSON schemas (name + description + parameters) of the tools sent with this request. The tool profile (fast path / full) changes this block noticeably.",
  },
  dynamic: {
    color: "#f59e0b",
    nameZh: "动态上下文",
    nameEn: "Dynamic context",
    detailZh: "热上下文（活跃项目 / 可复用脚本 / 近期拍板）+ 本轮运行环境注入。放在本轮尾部，不破坏前缀缓存。",
    detailEn: "Hot context (active projects / reusable scripts / recent decisions) + per-turn runtime injection. Appended at the tail so the prefix cache stays valid.",
  },
  carryover: {
    color: "#ec4899",
    nameZh: "接力摘要与最近原话",
    nameEn: "Carryover summary & tail",
    detailZh: "切段时生成的交接摘要 + 携带的最近 N 轮原话（rolloverCarryoverTurns）。只在切段后的头几轮存在，之后逐渐滑出。",
    detailEn: "Handoff baton generated at rollover + the pinned last-N raw turns of the previous segment. Only present right after a rollover.",
  },
  history: {
    color: "#10b981",
    nameZh: "本段对话历史",
    nameEn: "Current-segment history",
    detailZh: "当前段内的用户消息 + 助手回复 + 工具输出。真正随对话线性增长的部分，也是唯一能靠「开新段」清掉的部分。",
    detailEn: "User messages, assistant replies and tool outputs in the current segment. The only part that grows linearly with the conversation — and the only part a new segment clears.",
  },
};

export const CONTEXT_USAGE_BLOCK_ORDER: ContextUsageBlockKey[] = [
  "system",
  "rules",
  "tools",
  "dynamic",
  "carryover",
  "history",
];

export function contextUsageTone(ratio: number): ContextUsageTone {
  return ratio >= 0.85 ? "danger" : ratio >= 0.6 ? "warn" : "ok";
}

function finite(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/**
 * Turn a raw API report into both the meter summary (`ContextUsageInfo`, consumed by the pill)
 * and the rich detail snapshot (`ContextUsageDetail`, consumed by popover + drawer).
 */
export function buildContextUsageFromReport(
  report: ContextUsageReport,
  fallback: { contextWindow?: number; model?: string },
): ContextUsageInfo {
  const softLimit = Math.round(finite(report.softLimit) || 60000);
  const liveTokens = report.live && finite(report.live.tokens) > 0 ? Math.round(report.live.tokens) : 0;
  const isLive = liveTokens > 0;
  const measuredTokens = report.measured && finite(report.measured.tokens) > 0 ? Math.round(report.measured.tokens) : 0;
  const measured = isLive || measuredTokens > 0;
  const predictedTokens = Math.round(finite(report.predictedTokens) || 0);
  // Strictly report provider-measured tokens only (Claude Code / Orca / T3 Code convention):
  // never substitute character-guessed estimates when no real measurement exists yet.
  const used = isLive ? liveTokens : measuredTokens > 0 ? measuredTokens : 0;
  const winRaw =
    report.window === null
      ? 0
      : finite(report.window) || finite(fallback.contextWindow);
  const contextWindow = winRaw > 0 ? Math.round(winRaw) : undefined;
  const ratioDenom = contextWindow && contextWindow > 0 ? contextWindow : softLimit;
  const ratio = measured ? Math.max(0, Math.min(1, used / ratioDenom)) : 0;

  const bc = report.blocksChars;
  const totalChars = bc
    ? CONTEXT_USAGE_BLOCK_ORDER.reduce((sum, k) => sum + Math.max(0, finite(bc[k])), 0)
    : 0;
  const blocksArePredicted = report.blocksBasis === "predicted";
  const blocks: ContextUsageBlockView[] =
    measured && bc && totalChars > 0
      ? CONTEXT_USAGE_BLOCK_ORDER.map((key) => {
          const chars = Math.max(0, finite(bc[key]));
          const share = chars / totalChars;
          return {
            key,
            chars,
            tokens: Math.round(used * share),
            share,
            predicted: blocksArePredicted,
          };
        })
      : [];

  // Per-turn real window series (chronological), with delta vs the previous turn.
  const series: ContextUsageTurnView[] = (report.series || []).map((entry, i, arr) => {
    const prev = i > 0 ? arr[i - 1] : null;
    return {
      turn: entry.turn,
      timestamp: entry.timestamp,
      windowTokens: Math.round(finite(entry.windowTokens)),
      deltaTokens: prev ? Math.round(finite(entry.windowTokens) - finite(prev.windowTokens)) : null,
      cacheHit: typeof entry.cacheHit === "number" ? entry.cacheHit : null,
      outputTokens: Math.round(finite(entry.outputTokens)),
      model: entry.model || null,
    };
  });

  const last = series.length > 0 ? series[series.length - 1] : null;
  const cacheHit = last && typeof last.cacheHit === "number" ? last.cacheHit : null;

  let pacePerTurn: number | null = null;
  if (series.length >= 3) {
    const tail = series.slice(-5);
    const first = tail[0].windowTokens;
    const lastTok = tail[tail.length - 1].windowTokens;
    pacePerTurn = Math.round((lastTok - first) / (tail.length - 1));
  }
  const remaining = Math.max(0, softLimit - used);
  const remainingTurns =
    pacePerTurn && pacePerTurn > 0 ? Math.max(0, Math.floor(remaining / pacePerTurn)) : null;

  const detail: ContextUsageDetail = {
    roomId: report.roomId,
    segmentId: report.segmentId,
    segmentIndex: report.segmentIndex,
    model: report.model || fallback.model || "",
    provider: report.provider || "",
    window: contextWindow,
    windowSource: report.windowSource ?? null,
    softLimit,
    configuredLimit: Math.round(finite(report.configuredLimit) || softLimit),
    softMode: report.softMode === "manual" ? "manual" : "auto",
    softSource: report.softSource || "",
    measured,
    live: isLive,
    liveStepCount: isLive ? report.live?.stepCount : undefined,
    measuredAt: (isLive ? report.live?.updatedAt : report.measured?.timestamp) || null,
    measuredTurn: report.measured?.turn ?? null,
    predictedTokens,
    activeEstimatedTokens: Math.round(finite(report.activeEstimatedTokens)),
    blocks,
    totalChars,
    charsPerToken: typeof report.charsPerToken === "number" ? report.charsPerToken : null,
    series,
    turnCount: series.length,
    cacheHit,
    pacePerTurn,
    remainingTurns,
    previousSegment: report.previousSegment || null,
    updatedAt: report.updatedAt || null,
  };

  return {
    used,
    limit: softLimit,
    window: contextWindow,
    ratio,
    tone: measured ? contextUsageTone(used / softLimit) : "ok",
    model: detail.model,
    detail,
  };
}

function notifyIfLanAuthRequired(res: Response, body: unknown): void {
  if (
    res.status === 401 &&
    body &&
    typeof body === "object" &&
    (body as { lanAuthRequired?: boolean }).lanAuthRequired &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new CustomEvent("tedcub:lan-auth-required", { detail: body }));
  }
}

/** Fetch the live Context Usage report for one room. Returns null on any failure (caller keeps fallback). */
export async function fetchContextUsageReport(roomId: string): Promise<ContextUsageReport | null> {
  if (!roomId) return null;
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/context-usage`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const data = (await res.json().catch(() => null)) as (ContextUsageReport & { ok?: boolean }) | null;
    notifyIfLanAuthRequired(res, data);
    if (!res.ok || !data || data.ok === false) return null;
    return data;
  } catch {
    return null;
  }
}

/** Persist a new soft rollover threshold (switches to manual and updates/clears per-model override so it takes effect verbatim). */
export async function updateContextSoftLimit(
  limit: number,
  options?: { provider?: string; model?: string; clearModelOverride?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  try {
    const rounded = Math.round(limit);
    const body: Record<string, unknown> = {
      rolloverSoftTokenMode: "manual",
      rolloverSoftTokenLimit: rounded,
    };
    if (options?.provider || options?.model) {
      body.modelTokenOverride = {
        provider: options.provider,
        model: options.model,
        softTokenLimit: options.clearModelOverride ? null : rounded,
        source: "manual",
      };
    }
    const res = await fetch("/api/config/context", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    notifyIfLanAuthRequired(res, data);
    if (!res.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }
}

/** Restore the automatic (model-suggested) soft rollover threshold and clear any active per-model override. */
export async function resetContextSoftLimitToAuto(
  options?: { provider?: string; model?: string },
): Promise<{ ok: boolean; error?: string }> {
  try {
    const body: Record<string, unknown> = {
      rolloverSoftTokenMode: "auto",
      modelTokenOverride: {
        ...(options?.provider ? { provider: options.provider } : {}),
        ...(options?.model ? { model: options.model } : {}),
        softTokenLimit: null,
      },
    };
    const res = await fetch("/api/config/context", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    notifyIfLanAuthRequired(res, data);
    if (!res.ok || data?.ok === false) {
      return { ok: false, error: data?.error || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }
}

/** Fire a refresh signal so any listening ChatStage re-fetches the usage report. */
export function requestContextUsageRefresh(roomId?: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent("tedcub:context-usage-refresh", { detail: { roomId: roomId || null } }),
    );
  } catch {
    // ignore
  }
}
