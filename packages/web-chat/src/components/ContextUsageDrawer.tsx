import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { formatTokenCount, type ContextUsageInfo } from "../utils/composer-assists";
import {
  CONTEXT_USAGE_BLOCK_META,
  requestContextUsageRefresh,
  resetContextSoftLimitToAuto,
  updateContextSoftLimit,
} from "../utils/context-usage";

type SaveStatus = "idle" | "saving" | "saved" | "error";

function clockOf(ts: string | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function dayClockOf(ts: string | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toLocaleDateString([], { month: "2-digit", day: "2-digit" })} ${d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/**
 * Right-side drawer: full real-measurement details for the Context Usage panel
 * (threshold slider, per-turn table, previous-segment comparison).
 */
export function ContextUsageDrawer({
  open,
  onClose,
  usage,
  isZh,
  sending = false,
}: {
  open: boolean;
  onClose: () => void;
  usage: ContextUsageInfo | null;
  isZh: boolean;
  sending?: boolean;
}) {
  const detail = usage?.detail;
  const [draft, setDraft] = useState<number | null>(null);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [autoBusy, setAutoBusy] = useState(false);
  const commitTimer = useRef<number | null>(null);
  const statusTimer = useRef<number | null>(null);

  // Reset local draft & cancel pending debounced saves whenever the drawer closes or room/segment changes.
  useEffect(() => {
    if (commitTimer.current) {
      window.clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
    if (!open) return;
    setDraft(null);
    setStatus("idle");
  }, [open, detail?.roomId, detail?.segmentId]);

  useEffect(() => {
    return () => {
      if (commitTimer.current) window.clearTimeout(commitTimer.current);
      if (statusTimer.current) window.clearTimeout(statusTimer.current);
    };
  }, []);

  // Esc closes the drawer.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const softLimit = detail?.softLimit ?? 0;
  const windowSize = detail?.window ?? 0;
  const value = draft ?? softLimit;

  const { min, max, step } = useMemo(() => {
    const st = 2000;
    const lo = 8000;
    const cap = windowSize > 0 ? Math.min(windowSize, 512000) : 256000;
    const hi = Math.max(lo + st * 4, Math.ceil(Math.max(cap, value) / st) * st);
    return { min: lo, max: hi, step: st };
  }, [windowSize, value]);

  const commit = useCallback(
    (next: number) => {
      if (!detail) return;
      const targetRoomId = detail.roomId;
      const targetModel = detail.model;
      const targetProvider = detail.provider;
      setStatus("saving");
      if (commitTimer.current) window.clearTimeout(commitTimer.current);
      commitTimer.current = window.setTimeout(async () => {
        commitTimer.current = null;
        const res = await updateContextSoftLimit(next, {
          provider: targetProvider,
          model: targetModel,
        });
        if (res.ok) {
          setStatus("saved");
          requestContextUsageRefresh(targetRoomId);
          setDraft((cur) => (cur === next ? null : cur));
          if (statusTimer.current) window.clearTimeout(statusTimer.current);
          statusTimer.current = window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 1800);
        } else {
          setStatus("error");
        }
      }, 420);
    },
    [detail],
  );

  const handleSlider = (next: number) => {
    setDraft(next);
    commit(next);
  };

  const handleAuto = async () => {
    if (!detail) return;
    if (commitTimer.current) {
      window.clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
    setAutoBusy(true);
    const res = await resetContextSoftLimitToAuto({
      provider: detail.provider,
      model: detail.model,
    });
    setAutoBusy(false);
    if (res.ok) {
      setDraft(null);
      setStatus("saved");
      requestContextUsageRefresh(detail.roomId);
      if (statusTimer.current) window.clearTimeout(statusTimer.current);
      statusTimer.current = window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 1800);
    } else {
      setStatus("error");
    }
  };

  const rows = useMemo(() => {
    if (!detail) return [];
    return detail.series.slice(-40).reverse();
  }, [detail]);

  if (!open) return null;

  const content = (
    <div className="pointer-events-none fixed inset-0 z-[70]">
      <aside
        role="dialog"
        aria-label={isZh ? "上下文用量详情" : "Context usage details"}
        className="pointer-events-auto absolute bottom-0 right-0 top-0 flex w-[430px] max-w-[100vw] flex-col border-l border-slate-200 bg-white shadow-[-24px_0_60px_-30px_rgba(15,23,42,0.35)]"
        style={{ animation: "tedcubCtxDrawerIn 220ms cubic-bezier(.2,.8,.2,1)" }}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5">
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-slate-900">
              {isZh ? "上下文用量 · 详情" : "Context usage · details"}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-slate-400">
              {(detail?.model || usage?.model || "—") +
                (detail?.window ? ` · ${isZh ? "模型窗口" : "window"} ${formatTokenCount(detail.window)}` : "")}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? "关闭" : "Close"}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3.5">
          {!detail ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 text-[12px] leading-relaxed text-slate-500">
              {isZh
                ? "实时用量接口没有返回数据，详情面板暂时不可用。等接口恢复（或重启核心后）再来看看。"
                : "The live usage endpoint returned no data, so the details panel is unavailable right now."}
            </div>
          ) : (
            <div className="space-y-3">
              {/* current state */}
              <section className="rounded-2xl border border-slate-200 bg-slate-50/50 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {isZh ? "当前状态" : "Current state"}
                </div>
                <div className="mt-1.5 flex items-end gap-2">
                  <span
                    className={`text-[22px] font-bold leading-none tabular-nums ${
                      !detail.measured
                        ? "text-slate-400"
                        : usage && usage.tone === "danger"
                          ? "text-rose-700"
                          : usage && usage.tone === "warn"
                            ? "text-amber-700"
                            : "text-slate-900"
                    }`}
                  >
                    {detail.measured ? formatTokenCount(usage?.used ?? 0) : "—"}
                  </span>
                  <span className="pb-0.5 text-[11px] text-slate-400">
                    / {isZh ? "切段阈值" : "soft limit"} {formatTokenCount(detail.softLimit)} ·{" "}
                    {isZh ? "窗口" : "window"} {detail.window ? formatTokenCount(detail.window) : "—"}
                  </span>
                </div>
                <div className="mt-1.5 text-[11px] leading-snug text-slate-500">
                  {detail.live && (
                    <span className="mr-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                      {isZh ? `实时 · 第 ${detail.liveStepCount ?? 1} 步` : `Live · step ${detail.liveStepCount ?? 1}`}
                    </span>
                  )}
                  {detail.live
                    ? isZh
                      ? `本轮进行中（${clockOf(detail.measuredAt)}） · 本段已完成 ${detail.turnCount} 轮`
                      : `Current turn in progress (${clockOf(detail.measuredAt)}) · ${detail.turnCount} completed turns in this segment`
                    : detail.measured
                      ? isZh
                        ? `实测峰值 · 第 ${detail.measuredTurn ?? detail.turnCount} 轮（${clockOf(detail.measuredAt)}） · 本段共 ${detail.turnCount} 轮`
                        : `Measured peak · turn ${detail.measuredTurn ?? detail.turnCount} (${clockOf(detail.measuredAt)}) · ${detail.turnCount} turns in this segment`
                      : isZh
                        ? "尚无实测 · 不使用字数估算，下一轮模型返回后自动更新"
                        : "Not measured yet · actual usage will appear after the next model turn"}
                </div>
                {/* breakdown mini legend */}
                {detail.blocks.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-slate-500">
                    {detail.blocks.map((b) => (
                      <span key={b.key} className="inline-flex items-center gap-1">
                        <span
                          className="h-[6px] w-[6px] rounded-full"
                          style={{ background: CONTEXT_USAGE_BLOCK_META[b.key].color }}
                        />
                        {isZh ? CONTEXT_USAGE_BLOCK_META[b.key].nameZh : CONTEXT_USAGE_BLOCK_META[b.key].nameEn}{" "}
                        <b className="font-semibold tabular-nums text-slate-700">{formatTokenCount(b.tokens)}</b>
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* threshold slider */}
              <section className="rounded-2xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                    {isZh ? "切段阈值（软上限）" : "Soft rollover threshold"}
                  </div>
                  <span className="text-[10.5px] text-slate-400">
                    {detail.softMode === "manual"
                      ? isZh
                        ? "手动"
                        : "Manual"
                      : isZh
                        ? "自动（模型建议）"
                        : "Auto (model-suggested)"}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between">
                  <div className="text-[19px] font-bold tabular-nums text-slate-900">
                    {formatTokenCount(value)}
                    <span className="ml-1 text-[11px] font-medium text-slate-400">tokens</span>
                  </div>
                  <div className="text-[10.5px] text-slate-400">
                    {windowSize > 0 ? `${isZh ? "占模型窗口" : "of window"} ${Math.round((value / windowSize) * 100)}%` : ""}
                  </div>
                </div>
                <input
                  type="range"
                  aria-label={isZh ? "切段阈值" : "Soft rollover threshold"}
                  min={min}
                  max={max}
                  step={step}
                  value={Math.min(max, Math.max(min, value))}
                  onChange={(e) => handleSlider(Number(e.target.value))}
                  className="mt-2 h-1.5 w-full cursor-pointer accent-blue-600"
                  disabled={sending}
                />
                <div className="mt-0.5 flex justify-between text-[10px] tabular-nums text-slate-400">
                  <span>{formatTokenCount(min)}</span>
                  <span>{formatTokenCount(max)}</span>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] leading-snug">
                  <span className="text-slate-500">
                    {status === "saving"
                      ? isZh
                        ? "保存中…"
                        : "Saving…"
                      : status === "saved"
                        ? isZh
                          ? "已生效 ✓ 到达该值会触发自动切段"
                          : "Saved ✓ auto rollover triggers at this value"
                        : status === "error"
                          ? isZh
                            ? "保存失败，请重试"
                            : "Save failed, please retry"
                          : sending
                            ? isZh
                              ? "本轮运行中不能改阈值（引擎正在读它）"
                              : "Cannot change the threshold while a turn is running"
                            : isZh
                              ? "拖动后切为手动阈值并立即生效"
                              : "Dragging switches to a manual threshold immediately"}
                  </span>
                  {detail.softMode === "manual" && (
                    <button
                      type="button"
                      disabled={autoBusy || sending}
                      onClick={() => void handleAuto()}
                      className="shrink-0 rounded-lg border border-slate-200 px-2 py-0.5 text-[10.5px] text-slate-600 transition hover:border-blue-300 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {autoBusy ? (isZh ? "恢复中…" : "Restoring…") : isZh ? "恢复自动" : "Restore auto"}
                    </button>
                  )}
                </div>
                <div className="mt-2 rounded-xl bg-slate-50 px-2.5 py-1.5 text-[10px] leading-relaxed text-slate-400">
                  {isZh
                    ? "口径：水位条 / 自动接力读数的切段阈值。到了这个值下一轮开始前会自动把本段收尾成摘要并开新段；不会中断你正在跑的这轮。"
                    : "What it is: the soft limit that drives the meter and auto-rollover. When reached, the engine summarizes this segment and starts a new one before the next turn — it never interrupts a running turn."}
                  {detail.softSource ? ` · ${detail.softSource}` : ""}
                </div>
              </section>

              {/* per-turn table */}
              <section className="rounded-2xl border border-slate-200 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {isZh ? `本段每轮真实占用 · ${detail.turnCount} 轮` : `Real per-turn occupancy · ${detail.turnCount} turns`}
                </div>
                {rows.length === 0 ? (
                  <div className="py-2 text-[11px] text-slate-400">
                    {isZh ? "本段还没有实测回合。" : "No measured turns in this segment yet."}
                  </div>
                ) : (
                  <div className="mt-1.5 overflow-hidden rounded-xl border border-slate-100">
                    <table className="w-full text-[10.5px] tabular-nums">
                      <thead>
                        <tr className="bg-slate-50 text-left text-slate-500">
                          <th className="px-2 py-1.5 font-medium">{isZh ? "轮次" : "#"}</th>
                          <th className="px-2 py-1.5 font-medium">{isZh ? "时间" : "Time"}</th>
                          <th className="px-2 py-1.5 text-right font-medium">{isZh ? "真实窗口" : "Window"}</th>
                          <th className="px-2 py-1.5 text-right font-medium">{isZh ? "增量" : "Δ"}</th>
                          <th className="px-2 py-1.5 text-right font-medium">{isZh ? "缓存命中" : "Cache"}</th>
                          <th className="px-2 py-1.5 text-right font-medium">{isZh ? "输出" : "Out"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.turn} className="border-t border-slate-100 text-slate-700">
                            <td className="px-2 py-1.5 font-medium">{r.turn}</td>
                            <td className="px-2 py-1.5 text-slate-500">{clockOf(r.timestamp)}</td>
                            <td className="px-2 py-1.5 text-right font-semibold">{formatTokenCount(r.windowTokens)}</td>
                            <td
                              className={`px-2 py-1.5 text-right ${
                                r.deltaTokens && r.deltaTokens > 0 ? "text-amber-700" : "text-slate-500"
                              }`}
                            >
                              {r.deltaTokens === null
                                ? "—"
                                : r.deltaTokens >= 0
                                  ? `+${formatTokenCount(r.deltaTokens)}`
                                  : `-${formatTokenCount(Math.abs(r.deltaTokens))}`}
                            </td>
                            <td className="px-2 py-1.5 text-right text-slate-500">
                              {r.cacheHit === null ? "—" : `${Math.round(r.cacheHit * 100)}%`}
                            </td>
                            <td className="px-2 py-1.5 text-right text-slate-500">{formatTokenCount(r.outputTokens)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {detail.turnCount > 40 && (
                  <div className="mt-1 text-[10px] text-slate-400">
                    {isZh ? `只列出最近 40 轮（本段共 ${detail.turnCount} 轮）` : `Showing the latest 40 of ${detail.turnCount} turns`}
                  </div>
                )}
              </section>

              {/* previous segment */}
              <section className="rounded-2xl border border-slate-200 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {isZh ? "上一段对比" : "Previous segment"}
                </div>
                {detail.previousSegment ? (
                  <>
                    <div className="mt-1.5 grid grid-cols-3 gap-2">
                      <div className="rounded-xl bg-slate-50 px-2.5 py-2">
                        <div className="text-[10px] text-slate-400">{isZh ? "峰值" : "Peak"}</div>
                        <div className="text-[13px] font-bold tabular-nums text-slate-900">
                          {formatTokenCount(detail.previousSegment.peak)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-slate-50 px-2.5 py-2">
                        <div className="text-[10px] text-slate-400">{isZh ? "回合数" : "Turns"}</div>
                        <div className="text-[13px] font-bold tabular-nums text-slate-900">
                          {detail.previousSegment.turns}
                        </div>
                      </div>
                      <div className="rounded-xl bg-slate-50 px-2.5 py-2">
                        <div className="text-[10px] text-slate-400">{isZh ? "结束于" : "Ended"}</div>
                        <div className="truncate text-[11px] font-semibold text-slate-900">
                          {dayClockOf(detail.previousSegment.endedAt)}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 text-[10.5px] leading-relaxed text-slate-500">
                      {detail.previousSegment.reason
                        ? `${isZh ? "切段原因：" : "Rollover reason: "}${detail.previousSegment.reason}`
                        : ""}
                      {detail.previousSegment.topic ? ` · ${detail.previousSegment.topic}` : ""}
                    </div>
                    <div className="mt-1 text-[10px] text-slate-400">
                      {isZh
                        ? `段落 ${detail.previousSegment.segmentId} · 本段 ${detail.segmentId}`
                        : `${detail.previousSegment.segmentId} → ${detail.segmentId}`}
                    </div>
                  </>
                ) : (
                  <div className="mt-1.5 text-[11px] text-slate-400">
                    {isZh
                      ? "这是本会话的第一段，还没有上一段可以对比。"
                      : "This is the first segment of the conversation — nothing to compare yet."}
                  </div>
                )}
              </section>

              {/* methodology */}
              <section className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 text-[10.5px] leading-relaxed text-slate-500">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                  {isZh ? "口径说明" : "How numbers are produced"}
                </div>
                <div className="mt-1">
                  {isZh
                    ? "实测容量 = provider 单步回报的 input + cacheRead + cacheWrite；窗口占用再加本轮 output。分项字符由引擎在拼 prompt 时按 6 类记账，再按实测总量等比归一，用于定位占比。"
                    : "Measured occupancy = provider-reported input + cacheRead + cacheWrite for one step (plus output for the turn's window). Per-block chars are recorded by the engine at prompt assembly time (6 categories) and normalized against the measured total."}
                </div>
                {detail.charsPerToken !== null && (
                  <div className="mt-1 text-slate-400">
                    {isZh ? "本会话实测换算：" : "Calibrated ratio: "}
                    {detail.charsPerToken.toFixed(2)} {isZh ? "字符 / token" : "chars / token"}
                    {detail.updatedAt ? ` · ${dayClockOf(detail.updatedAt)}` : ""}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </aside>
      <style>{`@keyframes tedcubCtxDrawerIn{from{transform:translateX(24px);opacity:.4}to{transform:translateX(0);opacity:1}}`}</style>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
