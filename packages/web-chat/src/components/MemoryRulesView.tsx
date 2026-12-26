import React, { useDeferredValue, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import type {
  HealthInfo,
  SopHubSnapshot,
  TrailEntry,
  TrailSign,
  VirtualRoom,
} from "../api";
import { useProgressiveList } from "../utils/progressive-list";
import { ProgressiveListFooter } from "./ProgressiveListFooter";

export interface MemoryRulesViewProps {
  room: VirtualRoom | null;
  health: HealthInfo | null;
  hub: SopHubSnapshot | null;
  trails: TrailEntry[];
  isZh: boolean;
  variant?: "embedded" | "fullscreen";
  onForceRollover: () => Promise<void>;
  onNotice?: (msg: string) => void;
}

const SIGN_FILTERS: Array<{
  sign: TrailSign | "all";
  zh: string;
  en: string;
}> = [
  { sign: "all", zh: "全部", en: "All" },
  { sign: "x", zh: "x 红线", en: "x Blocked" },
  { sign: "~", zh: "~ 冷却", en: "~ Cooldown" },
  { sign: "!", zh: "! 提示", en: "! Incident" },
  { sign: "-", zh: "- 摩擦", en: "- Friction" },
  { sign: "+", zh: "+ 正向", en: "+ Positive" },
];

function signBadgeClass(sign: TrailSign): string {
  if (sign === "x") return "bg-rose-100 text-rose-700";
  if (sign === "~") return "bg-amber-100 text-amber-800";
  if (sign === "-") return "bg-orange-100 text-orange-700";
  if (sign === "!") return "bg-violet-100 text-violet-700";
  return "bg-emerald-100 text-emerald-700";
}

export function MemoryRulesView({
  room,
  health,
  hub,
  trails,
  isZh,
  variant = "embedded",
  onForceRollover,
  onNotice,
}: MemoryRulesViewProps) {
  const isFullscreen = variant === "fullscreen";
  const [sopFilter, setSopFilter] = useState("");
  const [trailFilter, setTrailFilter] = useState("");
  const deferredSopFilter = useDeferredValue(sopFilter);
  const deferredTrailFilter = useDeferredValue(trailFilter);
  const [signFilter, setSignFilter] = useState<TrailSign | "all">("all");
  const [rollingOver, setRollingOver] = useState(false);

  const activeSegment = room?.segments.find((s) => s.segmentId === room.activeSegmentId);
  const softLimit = health?.kernelConfig.rolloverSoftTokenLimit ?? 60000;
  const segTokens = activeSegment?.estimatedTokens ?? 0;
  const meterPercent = Math.min(100, Math.round((segTokens / Math.max(1, softLimit)) * 100));

  const trailCounts = useMemo(() => {
    let hard = 0;
    let cooling = 0;
    let note = 0;
    for (const t of trails) {
      if (t.sign === "x") hard += 1;
      else if (t.sign === "~") cooling += 1;
      else if (t.sign === "!" || t.sign === "-") note += 1;
    }
    return { hard, cooling, note };
  }, [trails]);

  const filteredTrails = useMemo(() => {
    const q = deferredTrailFilter.trim().toLowerCase();
    return trails.filter((t) => {
      if (signFilter !== "all" && t.sign !== signFilter) return false;
      if (!q) return true;
      return (
        t.target.toLowerCase().includes(q) ||
        t.note.toLowerCase().includes(q) ||
        (t.status || "").toLowerCase().includes(q)
      );
    });
  }, [trails, signFilter, deferredTrailFilter]);

  const filteredSopNodes = useMemo(() => {
    const nodes = hub?.nodes || [];
    const q = deferredSopFilter.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) =>
        n.id.toLowerCase().includes(q) ||
        (n.title || "").toLowerCase().includes(q) ||
        n.relPath.toLowerCase().includes(q),
    );
  }, [hub?.nodes, deferredSopFilter]);

  const progressiveTrails = useProgressiveList(filteredTrails, {
    initialCount: isFullscreen ? 20 : 12,
    step: 20,
    resetKey: `${signFilter}|${deferredTrailFilter}|${variant}`,
  });

  const progressiveSopNodes = useProgressiveList(filteredSopNodes, {
    initialCount: isFullscreen ? 20 : 10,
    step: 20,
    resetKey: `${deferredSopFilter}|${variant}`,
  });

  const handleRolloverClick = async () => {
    setRollingOver(true);
    try {
      await onForceRollover();
      onNotice?.(isZh ? "已为当前对话开启新段" : "Started new segment");
    } catch (err) {
      onNotice?.((err as Error).message || (isZh ? "切段失败" : "Rollover failed"));
    } finally {
      setRollingOver(false);
    }
  };

  return (
    <div className={isFullscreen ? "space-y-5" : "space-y-4"}>
      {/* Read-only hint */}
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-slate-600">
        {isZh
          ? "此页为只读视图。如需新增避坑规则、检索 SOP 或校验中枢图谱，直接在聊天窗口吩咐 AI 即可。"
          : "Read-only overview. To add guardrails, search SOPs, or validate your SOP hub, simply ask AI in chat."}
      </div>

      {/* Fullscreen Summary KPI Strip */}
      {isFullscreen && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-[11px] text-slate-500">
              {isZh ? "已挂载 SOP 节点" : "Mounted SOPs"}
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-[18px] font-semibold tabular-nums text-slate-900">
                {hub?.nodes.length ?? 0}
              </span>
              {hub?.connected && (
                <span className="truncate font-mono text-[10.5px] text-slate-400">
                  v{hub.workspaceVersion}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-[11px] text-slate-500">
              {isZh ? "硬红线拦截 [x]" : "Hard Blocks [x]"}
            </div>
            <div className="mt-1 text-[18px] font-semibold tabular-nums text-rose-700">
              {trailCounts.hard}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-[11px] text-slate-500">
              {isZh ? "冷却与提示 [~ / !]" : "Cooldown & Notes"}
            </div>
            <div className="mt-1 text-[18px] font-semibold tabular-nums text-amber-700">
              {trailCounts.cooling + trailCounts.note}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-[11px] text-slate-500">
              {isZh ? "活跃痕量总数" : "Total Trails"}
            </div>
            <div className="mt-1 text-[18px] font-semibold tabular-nums text-slate-900">
              {trails.length}
            </div>
          </div>
        </div>
      )}

      {/* Active Session Segment Watermark */}
      {room && (
        <section className="space-y-2 rounded-xl border border-slate-200/80 bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">
              {isZh ? "当前对话切段水位" : "Current Chat Context"} · {room.activeSegmentId}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              ~{segTokens.toLocaleString()} / {softLimit.toLocaleString()} tok ({meterPercent}%)
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-slate-900 transition-[width] duration-200"
              style={{ width: `${meterPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-500">
            <span className="min-w-0 flex-1 truncate">
              {room.runState.goal || (isZh ? "自然对话推进" : "General conversation")}
            </span>
            <button
              type="button"
              disabled={rollingOver}
              onClick={() => void handleRolloverClick()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${rollingOver ? "animate-spin" : ""}`} />
              <span>{isZh ? "手动切段" : "Rollover"}</span>
            </button>
          </div>
        </section>
      )}

      {/* Main Content: 2-Column Side-by-Side on Fullscreen Desktop, Single Column in Settings */}
      <div
        className={
          isFullscreen
            ? "grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start"
            : "space-y-5"
        }
      >
        {/* Guardrail Trails */}
        <section className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-slate-900">
              {isZh
                ? `避坑与痕量记忆 (${filteredTrails.length}/${trails.length})`
                : `Guardrail Trails (${filteredTrails.length}/${trails.length})`}
            </h3>
          </div>

          {trails.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                {SIGN_FILTERS.map((f) => {
                  const active = signFilter === f.sign;
                  return (
                    <button
                      key={f.sign}
                      type="button"
                      onClick={() => setSignFilter(f.sign)}
                      className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                        active
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                      }`}
                    >
                      {isZh ? f.zh : f.en}
                    </button>
                  );
                })}
              </div>

              {trails.length > 5 && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 focus-within:border-slate-400 focus-within:bg-white">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={trailFilter}
                    onChange={(e) => setTrailFilter(e.target.value)}
                    placeholder={isZh ? "筛选目标名称或避坑说明…" : "Filter guardrail targets…"}
                    className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                  />
                </div>
              )}
            </div>
          )}

          {filteredTrails.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-slate-400">
              {trails.length === 0
                ? isZh
                  ? "暂无避坑痕量记录"
                  : "No guardrail trails recorded"
                : isZh
                  ? "当前筛选条件下暂无匹配痕量"
                  : "No matching guardrail trails"}
            </div>
          ) : (
            <div className="space-y-2">
              {progressiveTrails.visibleItems.map((t, i) => (
                <div
                  key={`${t.target}-${i}`}
                  className="tedcub-cv-card rounded-xl border border-slate-200/80 bg-slate-50/40 px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold ${signBadgeClass(t.sign)}`}
                      >
                        {t.sign}
                      </span>
                      <span className="break-all font-semibold text-slate-900">{t.target}</span>
                    </div>
                    {t.status && (
                      <span className="max-w-full truncate rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200/70">
                        {t.status}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">
                    {t.note}
                  </div>
                </div>
              ))}
              <ProgressiveListFooter
                visibleCount={progressiveTrails.visibleCount}
                totalCount={progressiveTrails.totalCount}
                hiddenCount={progressiveTrails.hiddenCount}
                nextStepCount={progressiveTrails.nextStepCount}
                isExpanded={progressiveTrails.isExpanded}
                isZh={isZh}
                onShowMore={progressiveTrails.showMore}
                onShowAll={progressiveTrails.showAll}
                onCollapse={progressiveTrails.collapse}
                compact={!isFullscreen}
              />
            </div>
          )}
        </section>

        {/* Mounted SOP Hub Nodes */}
        <section className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-slate-900">
              {isZh
                ? `已挂载 SOP 节点 (${filteredSopNodes.length}/${hub?.nodes.length ?? 0})`
                : `Mounted SOP Nodes (${filteredSopNodes.length}/${hub?.nodes.length ?? 0})`}
            </h3>
            {hub?.connected && (
              <span className="font-mono text-[10.5px] text-slate-400">
                {hub.hubName} (v{hub.workspaceVersion})
              </span>
            )}
          </div>

          {(hub?.nodes.length ?? 0) > 6 && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-1.5 focus-within:border-slate-400 focus-within:bg-white">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={sopFilter}
                onChange={(e) => setSopFilter(e.target.value)}
                placeholder={isZh ? "筛选 SOP 节点名称或路径…" : "Filter SOP nodes…"}
                className="w-full bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
              />
            </div>
          )}

          {progressiveSopNodes.visibleItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-slate-400">
              {hub?.connected
                ? isZh
                  ? "没有匹配的 SOP 节点"
                  : "No matching SOP nodes"
                : isZh
                  ? "尚未挂载个人 SOP 中枢（可在「模型与通道 → 高级设置」配置目录）"
                  : "No SOP Hub mounted"}
            </div>
          ) : (
            <div className="space-y-1.5">
              {progressiveSopNodes.visibleItems.map((n) => (
                <div
                  key={`${n.id}-${n.relPath}`}
                  className="tedcub-cv-card rounded-xl border border-slate-200/80 bg-slate-50/40 px-3 py-2"
                >
                  <div className="break-all font-medium text-slate-800">{n.id}</div>
                  {n.title && (
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                      {n.title}
                    </div>
                  )}
                  <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                    {n.relPath}
                  </div>
                </div>
              ))}
              <ProgressiveListFooter
                visibleCount={progressiveSopNodes.visibleCount}
                totalCount={progressiveSopNodes.totalCount}
                hiddenCount={progressiveSopNodes.hiddenCount}
                nextStepCount={progressiveSopNodes.nextStepCount}
                isExpanded={progressiveSopNodes.isExpanded}
                isZh={isZh}
                onShowMore={progressiveSopNodes.showMore}
                onShowAll={progressiveSopNodes.showAll}
                onCollapse={progressiveSopNodes.collapse}
                compact={!isFullscreen}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
