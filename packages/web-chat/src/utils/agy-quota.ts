import type { AgyAccountLiveUsage, AgyQuotaBucket, AgyQuotaGroup } from "../api";

export interface AgyAccountWithUsage {
  label?: string;
  email?: string;
  usage?: AgyAccountLiveUsage;
}

export const AGY_QUOTA_STALE_MS = 5 * 60_000;

export interface ResolvedAgyQuotaPool {
  groupName: string;
  isThirdPartyPool: boolean;
  fiveHour?: AgyQuotaBucket;
  weekly?: AgyQuotaBucket;
  tightest?: AgyQuotaBucket;
  otherGroupLabel?: string;
  otherFiveHour?: AgyQuotaBucket;
  otherWeekly?: AgyQuotaBucket;
}

export function isThirdPartyAgyModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  return /^(claude|gpt|o\d)/i.test(modelId.trim());
}

function findWindowBucket(group: AgyQuotaGroup | undefined, target: "5h" | "weekly"): AgyQuotaBucket | undefined {
  if (!group) return undefined;
  return group.buckets.find((b) =>
    target === "weekly"
      ? b.window === "weekly" || /weekly/i.test(b.id)
      : b.window === "5h" || /5h/i.test(b.id),
  );
}

/**
 * Picks the quota pool that matches `modelId` (Gemini vs Claude/GPT) and also
 * surfaces the sibling pool for compact secondary display.
 */
export function resolveAgyQuotaPool(
  account: AgyAccountWithUsage,
  modelId?: string | null,
): ResolvedAgyQuotaPool {
  const groups = account.usage?.groups || [];
  const preferThirdParty = isThirdPartyAgyModel(modelId);
  const geminiGroup = groups.find((g) => /gemini/i.test(g.name));
  const thirdPartyGroup = groups.find((g) => /claude|gpt|3p/i.test(g.name));

  const primaryGroup = preferThirdParty
    ? thirdPartyGroup || geminiGroup || groups[0]
    : geminiGroup || thirdPartyGroup || groups[0];
  const otherGroup = groups.find((g) => g !== primaryGroup);

  const fiveHour = findWindowBucket(primaryGroup, "5h");
  const weekly = findWindowBucket(primaryGroup, "weekly");
  const candidates = [fiveHour, weekly].filter((b): b is AgyQuotaBucket => Boolean(b));
  const tightest =
    candidates.length > 0
      ? candidates.reduce((min, cur) =>
          cur.remainingFraction < min.remainingFraction ? cur : min,
        )
      : undefined;

  const isThirdPartyPool = Boolean(
    primaryGroup && /claude|gpt|3p/i.test(primaryGroup.name),
  );
  const otherGroupLabel = otherGroup
    ? /claude|gpt|3p/i.test(otherGroup.name)
      ? "Claude / GPT"
      : /gemini/i.test(otherGroup.name)
        ? "Gemini"
        : otherGroup.name
    : undefined;

  return {
    groupName: primaryGroup?.name || (preferThirdParty ? "Claude / GPT" : "Gemini"),
    isThirdPartyPool,
    fiveHour,
    weekly,
    tightest,
    otherGroupLabel,
    otherFiveHour: findWindowBucket(otherGroup, "5h"),
    otherWeekly: findWindowBucket(otherGroup, "weekly"),
  };
}

export function formatAgyPct(bucket?: AgyQuotaBucket): string | null {
  if (!bucket) return null;
  const pct = Math.round(Math.max(0, Math.min(1, bucket.remainingFraction)) * 100);
  return `${pct}%`;
}

export function formatAgyResetShort(resetTime: string | undefined, isZh: boolean): string | null {
  if (!resetTime) return null;
  const diffMs = new Date(resetTime).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return isZh ? `${mins}m后重置` : `resets ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return isZh ? `${hours}h后重置` : `resets ${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return isZh ? `${days}d${remH}h后重置` : `resets ${days}d${remH}h`;
}

export function formatAgyCheckedTime(checkedAt: string | undefined, isZh: boolean): string | null {
  if (!checkedAt) return null;
  const ts = new Date(checkedAt).getTime();
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return isZh ? "刚刚更新" : "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return isZh ? `${hh}:${mm} 更新` : `${hh}:${mm}`;
}

export function isAgyUsageMissingOrStale(
  account: AgyAccountWithUsage,
  staleMs = AGY_QUOTA_STALE_MS,
): boolean {
  if (!account.usage || !account.usage.checkedAt) return true;
  if (account.usage.signedIn && (account.usage.groups?.length || 0) === 0) return true;
  const ts = new Date(account.usage.checkedAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts > staleMs;
}

export function getAgyQuotaBarClass(fraction: number): string {
  if (fraction <= 0.15) return "bg-rose-500";
  if (fraction <= 0.35) return "bg-amber-500";
  return "bg-emerald-500";
}

export function getAgyQuotaTextClass(fraction: number, onDark = false): string {
  if (onDark) {
    if (fraction <= 0.15) return "text-rose-200";
    if (fraction <= 0.35) return "text-amber-200";
    return "text-emerald-100";
  }
  if (fraction <= 0.15) return "text-rose-600";
  if (fraction <= 0.35) return "text-amber-700";
  return "text-emerald-700";
}

export function getAgyQuotaBadgeClass(fraction: number): string {
  if (fraction <= 0.15) return "bg-rose-50 text-rose-700";
  if (fraction <= 0.35) return "bg-amber-50 text-amber-700";
  return "bg-emerald-50 text-emerald-700";
}

export function buildAgyAccountTooltip(
  account: AgyAccountWithUsage,
  modelId: string | null | undefined,
  isZh: boolean,
): string {
  const pool = resolveAgyQuotaPool(account, modelId);
  const parts: string[] = [
    `${account.label || ""}${account.email ? ` (${account.email})` : ""}`,
  ];
  const fivePct = formatAgyPct(pool.fiveHour);
  const weekPct = formatAgyPct(pool.weekly);
  const poolLabel = pool.isThirdPartyPool ? "Claude / GPT" : "Gemini";
  if (fivePct || weekPct) {
    const items: string[] = [];
    if (fivePct) {
      const rst = formatAgyResetShort(pool.fiveHour?.resetTime, isZh);
      items.push(
        isZh
          ? `5h 剩余 ${fivePct}${rst ? `（${rst}）` : ""}`
          : `5h ${fivePct}${rst ? ` (${rst})` : ""}`,
      );
    }
    if (weekPct) {
      const rst = formatAgyResetShort(pool.weekly?.resetTime, isZh);
      items.push(
        isZh
          ? `周剩余 ${weekPct}${rst ? `（${rst}）` : ""}`
          : `Weekly ${weekPct}${rst ? ` (${rst})` : ""}`,
      );
    }
    parts.push(`${poolLabel}: ${items.join(" · ")}`);
  } else if (account.usage?.signedIn === false) {
    parts.push(isZh ? "未登录" : "Signed out");
  } else if (account.usage?.error) {
    parts.push(account.usage.error);
  }
  const checked = formatAgyCheckedTime(account.usage?.checkedAt, isZh);
  if (checked) parts.push(checked);
  return parts.join("\n");
}
