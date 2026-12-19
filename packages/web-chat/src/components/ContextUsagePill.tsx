import React from "react";
import * as Popover from "@radix-ui/react-popover";
import { Loader2, Minimize2 } from "lucide-react";
import {
  formatContextUsagePercent,
  formatTokenCount,
  type ContextUsageInfo,
} from "../utils/composer-assists";

/**
 * Compact「上下文用量」meter that sits next to the model picker in the composer bar.
 * - Always visible once usage data is available: mini bar + percentage
 * - Click → popover with the exact numbers (本段估算 / 软上限 / 模型窗口) + 一键压缩
 */
export function ContextUsagePill({
  usage,
  isZh,
  open,
  onOpenChange,
  onCompact,
  compacting = false,
  compactDisabled = false,
}: {
  usage: ContextUsageInfo | null;
  isZh: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompact?: () => void;
  compacting?: boolean;
  compactDisabled?: boolean;
}) {
  if (!usage) return null;
  const pctLabel = formatContextUsagePercent(usage.ratio);
  const barClass =
    usage.tone === "danger" ? "bg-rose-500" : usage.tone === "warn" ? "bg-amber-500" : "bg-emerald-500";
  const textClass =
    usage.tone === "danger"
      ? "text-rose-600"
      : usage.tone === "warn"
        ? "text-amber-600"
        : "text-slate-500";
  const widthPct = Math.max(4, Math.min(100, Math.round(usage.ratio * 100)));
  const remaining = Math.max(0, usage.limit - usage.used);
  const toneHint =
    usage.tone === "danger"
      ? isZh
        ? "已接近软上限：下一轮可能触发自动压缩，建议现在手动压缩。"
        : "Near the soft limit — expect auto-compaction soon; compact now if you want control."
      : usage.tone === "warn"
        ? isZh
          ? "已用掉六成以上：留意长回复，必要时提前压缩。"
          : "Over 60% used — keep an eye on long replies."
        : isZh
          ? "空间充足，无需处理。"
          : "Plenty of headroom.";

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={
            isZh
              ? `上下文用量 ${pctLabel} · 本段约 ${formatTokenCount(usage.used)} / 软上限 ${formatTokenCount(usage.limit)} tokens（点击查看详情）`
              : `Context usage ${pctLabel} · ~${formatTokenCount(usage.used)} / soft limit ${formatTokenCount(usage.limit)} tokens (click for details)`
          }
          aria-label={isZh ? "上下文用量" : "Context usage"}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <span className="relative h-1.5 w-10 overflow-hidden rounded-full bg-slate-200/80">
            <span
              className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ${barClass}`}
              style={{ width: `${widthPct}%` }}
            />
          </span>
          <span className={`tabular-nums ${textClass}`}>{pctLabel}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          className="z-50 w-72 rounded-2xl border border-slate-200/90 bg-white p-3 text-xs text-slate-700 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-slate-900">
              {isZh ? "上下文用量" : "Context usage"}
            </span>
            <span className={`tabular-nums text-[12px] font-semibold ${textClass}`}>{pctLabel}</span>
          </div>
          {usage.model && (
            <div className="mt-0.5 truncate text-[10.5px] text-slate-400">
              {isZh ? "当前模型" : "Model"} · {usage.model}
            </div>
          )}

          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${barClass}`}
              style={{ width: `${widthPct}%` }}
            />
          </div>

          <dl className="mt-2.5 space-y-1 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">{isZh ? "本段估算" : "Current segment"}</dt>
              <dd className="font-medium tabular-nums text-slate-800">
                {formatTokenCount(usage.used)} tokens
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">{isZh ? "软上限（自动接力阈值）" : "Soft limit"}</dt>
              <dd className="font-medium tabular-nums text-slate-800">
                {formatTokenCount(usage.limit)} tokens
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">{isZh ? "本段剩余" : "Remaining"}</dt>
              <dd className="font-medium tabular-nums text-slate-800">
                {formatTokenCount(remaining)} tokens
              </dd>
            </div>
            {usage.window && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">{isZh ? "模型上下文窗口" : "Model window"}</dt>
                <dd className="font-medium tabular-nums text-slate-800">
                  {formatTokenCount(usage.window)} tokens
                </dd>
              </div>
            )}
          </dl>

          <div
            className={`mt-2 rounded-lg px-2 py-1.5 text-[10.5px] leading-snug ${
              usage.tone === "danger"
                ? "bg-rose-50 text-rose-700"
                : usage.tone === "warn"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-slate-50 text-slate-500"
            }`}
          >
            {toneHint}
          </div>

          {onCompact && (
            <button
              type="button"
              disabled={compacting || compactDisabled}
              onClick={onCompact}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-[11.5px] font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {compacting ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Minimize2 className="h-3 w-3" />
              )}
              <span>
                {compacting
                  ? isZh
                    ? "正在压缩…"
                    : "Compacting…"
                  : isZh
                    ? "立即压缩上下文（/compact）"
                    : "Compact now (/compact)"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              try {
                window.dispatchEvent(new CustomEvent("tedcub:open-usage-dashboard"));
              } catch {
                // ignore
              }
            }}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[11px] font-medium text-slate-600 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700"
          >
            <span>{isZh ? "打开用量与成本看板 →" : "Open usage & cost dashboard →"}</span>
          </button>

          <div className="mt-1.5 text-[10px] leading-snug text-slate-400">
            {isZh
              ? "按本段消息的估算 token 统计，随每轮回复刷新；压缩在安全子任务边界执行。"
              : "Estimated from this segment's messages; compacting runs at the next safe boundary."}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
