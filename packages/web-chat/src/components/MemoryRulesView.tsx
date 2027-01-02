import React, { useDeferredValue, useMemo, useState } from "react";
import { Check, Eraser, FileEdit, Pencil, RefreshCw, Search, ShieldOff, Trash2, X } from "lucide-react";
import {
  api,
  type HealthInfo,
  type SopHubSnapshot,
  type TrailEntry,
  type TrailSign,
  type VirtualRoom,
} from "../api";
import { sopHubOpsApi } from "../api/sop-ops";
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
  onRefreshAll?: () => Promise<void>;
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
  onRefreshAll,
  onNotice,
}: MemoryRulesViewProps) {
  const isFullscreen = variant === "fullscreen";
  const [sopFilter, setSopFilter] = useState("");
  const [trailFilter, setTrailFilter] = useState("");
  const deferredSopFilter = useDeferredValue(sopFilter);
  const deferredTrailFilter = useDeferredValue(trailFilter);
  const [signFilter, setSignFilter] = useState<TrailSign | "all">("all");
  const [rollingOver, setRollingOver] = useState(false);
  const [togglingCleanStart, setTogglingCleanStart] = useState(false);
  const [editingTrailKey, setEditingTrailKey] = useState<string | null>(null);
  const [editTrailSign, setEditTrailSign] = useState<TrailSign>("+");
  const [editTrailNote, setEditTrailNote] = useState("");
  const [busyTrailKey, setBusyTrailKey] = useState<string | null>(null);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [resettingNodePath, setResettingNodePath] = useState<string | null>(null);
  const [editingSopNode, setEditingSopNode] = useState<{
    id: string;
    relPath: string;
    content: string;
    loading: boolean;
    saving: boolean;
  } | null>(null);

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

  const handleToggleCleanStart = async () => {
    if (!room || togglingCleanStart) return;
    setTogglingCleanStart(true);
    const nextMuted = !room.sopMemoryMuted;
    try {
      await api.updateRoom(room.id, { sopMemoryMuted: nextMuted });
      await onRefreshAll?.();
      onNotice?.(
        nextMuted
          ? isZh
            ? "已开启纯净起步：本对话将不再注入历史 SOP 与避坑记忆"
            : "Clean-start enabled: historical SOP & trails will not be injected into this chat"
          : isZh
            ? "已恢复本对话的 SOP 经验注入"
            : "Restored SOP memory injection for this chat",
      );
    } catch (err) {
      onNotice?.((err as Error).message || (isZh ? "切换失败" : "Failed to toggle"));
    } finally {
      setTogglingCleanStart(false);
    }
  };

  const trailKeyOf = (t: TrailEntry, i: number) =>
    `${t.source || "local"}|${t.sign}|${t.target}|${t.timestamp || i}`;

  const handleStartEditTrail = (t: TrailEntry, key: string) => {
    setEditingTrailKey(key);
    setEditTrailSign(t.sign);
    setEditTrailNote(t.note);
  };

  const handleSaveTrail = async (t: TrailEntry, key: string) => {
    const trimmed = editTrailNote.trim();
    if (!trimmed) {
      onNotice?.(isZh ? "内容不能为空" : "Note cannot be empty");
      return;
    }
    setBusyTrailKey(key);
    try {
      await api.updateTrail({
        target: t.target,
        matchSign: t.sign,
        timestamp: t.timestamp,
        source: t.source,
        sign: editTrailSign,
        note: trimmed,
      });
      setEditingTrailKey(null);
      await onRefreshAll?.();
      onNotice?.(isZh ? `已更新记忆：${t.target}` : `Updated trail: ${t.target}`);
    } catch (err) {
      onNotice?.((err as Error).message || (isZh ? "保存失败" : "Save failed"));
    } finally {
      setBusyTrailKey(null);
    }
  };

  const handleForgetTrail = async (t: TrailEntry, key: string) => {
    setBusyTrailKey(key);
    try {
      await api.deleteTrail({
        target: t.target,
        sign: t.sign,
        timestamp: t.timestamp,
        source: t.source,
      });
      if (editingTrailKey === key) setEditingTrailKey(null);
      await onRefreshAll?.();
      onNotice?.(isZh ? `已遗忘：${t.target}` : `Forgotten: ${t.target}`);
    } catch (err) {
      onNotice?.((err as Error).message || (isZh ? "遗忘失败" : "Delete failed"));
    } finally {
      setBusyTrailKey(null);
    }
  };

  const handleForgetFilteredTrails = async () => {
    if (batchDeleting || filteredTrails.length === 0) return;
    const confirmed = window.confirm(
      isZh
        ? `确定要批量遗忘当前筛选出的 ${filteredTrails.length} 条避坑记忆吗？此操作不可撤销。`
        : `Forget all ${filteredTrails.length} filtered guardrail trails? This cannot be undone.`,
    );
    if (!confirmed) return;
    setBatchDeleting(true);
    let removed = 0;
    try {
      for (const t of filteredTrails) {
        try {
          await api.deleteTrail({
            target: t.target,
            sign: t.sign,
            timestamp: t.timestamp,
            source: t.source,
          });
          removed += 1;
        } catch {
          // continue deleting remaining entries
        }
      }
      await onRefreshAll?.();
      onNotice?.(
        isZh
          ? `已批量遗忘 ${removed} 条记忆`
          : `Forgotten ${removed} guardrail trails`,
      );
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleOpenSopEditor = async (id: string, relPath: string) => {
    setEditingSopNode({ id, relPath, content: "", loading: true, saving: false });
    try {
      const res = await sopHubOpsApi.readFile(relPath);
      setEditingSopNode({ id, relPath, content: res.file.content, loading: false, saving: false });
    } catch (err) {
      setEditingSopNode(null);
      onNotice?.((err as Error).message || (isZh ? "读取 SOP 文件失败" : "Failed to read SOP file"));
    }
  };

  const handleSaveSopEditor = async () => {
    if (!editingSopNode || editingSopNode.saving) return;
    setEditingSopNode((prev) => (prev ? { ...prev, saving: true } : null));
    try {
      await sopHubOpsApi.saveFile(editingSopNode.relPath, editingSopNode.content);
      setEditingSopNode(null);
      await onRefreshAll?.();
      onNotice?.(isZh ? `已保存 SOP：${editingSopNode.id}` : `Saved SOP: ${editingSopNode.id}`);
    } catch (err) {
      setEditingSopNode((prev) => (prev ? { ...prev, saving: false } : null));
      onNotice?.((err as Error).message || (isZh ? "保存 SOP 失败" : "Failed to save SOP"));
    }
  };

  const handleResetNodeFieldNotes = async (id: string, relPath: string) => {
    const confirmed = window.confirm(
      isZh
        ? `确定要清空 SOP 节点「${id}」下的全部历史实战经验（Field Notes）吗？流程步骤本身会保留。`
        : `Reset all historical Field Notes in SOP node "${id}"? Workflow steps will be preserved.`,
    );
    if (!confirmed) return;
    setResettingNodePath(relPath);
    try {
      const res = await sopHubOpsApi.resetFieldNotes(relPath);
      await onRefreshAll?.();
      onNotice?.(
        isZh
          ? `已清空 ${id} 的 ${res.removedEntries} 条历史经验`
          : `Cleared ${res.removedEntries} Field Notes from ${id}`,
      );
    } catch (err) {
      onNotice?.((err as Error).message || (isZh ? "清空失败" : "Reset failed"));
    } finally {
      setResettingNodePath(null);
    }
  };

  return (
    <div className={isFullscreen ? "space-y-5" : "space-y-4"}>
      {/* Management hint */}
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-slate-600">
        {isZh
          ? "支持直接编辑或一键遗忘跑偏的避坑记忆、清空 SOP 节点的历史实战经验（Field Notes），也可为当前对话开启「纯净起步」跳过旧 SOP 注入。"
          : "Edit or forget outdated guardrail trails, reset SOP node Field Notes, or enable Clean-Start on the current chat to skip historical SOP injection."}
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
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={togglingCleanStart}
                onClick={() => void handleToggleCleanStart()}
                title={
                  isZh
                    ? "开启后，本对话新轮次不注入历史 SOP 与避坑记忆，避免在早期错误经验上继续跑偏"
                    : "When enabled, skips injecting historical SOP & trails into this chat"
                }
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                  room.sopMemoryMuted
                    ? "bg-amber-100 text-amber-800 ring-1 ring-amber-300/80 hover:bg-amber-200/70"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <ShieldOff className="h-3 w-3" />
                <span>
                  {room.sopMemoryMuted
                    ? isZh
                      ? "已纯净起步"
                      : "Clean-Start On"
                    : isZh
                      ? "纯净起步"
                      : "Clean-Start"}
                </span>
              </button>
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
            {filteredTrails.length > 0 && (
              <button
                type="button"
                disabled={batchDeleting}
                onClick={() => void handleForgetFilteredTrails()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2 py-1 text-[10.5px] font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                <span>
                  {batchDeleting
                    ? isZh
                      ? "遗忘中…"
                      : "Forgetting…"
                    : isZh
                      ? `批量遗忘 (${filteredTrails.length})`
                      : `Forget (${filteredTrails.length})`}
                </span>
              </button>
            )}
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
              {progressiveTrails.visibleItems.map((t, i) => {
                const key = trailKeyOf(t, i);
                const isEditing = editingTrailKey === key;
                const isBusy = busyTrailKey === key;
                return (
                  <div
                    key={key}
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
                      <div className="flex items-center gap-1">
                        {t.status && (
                          <span className="max-w-full truncate rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200/70">
                            {t.status}
                          </span>
                        )}
                        {!isEditing && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStartEditTrail(t, key)}
                              title={isZh ? "编辑此条记忆" : "Edit trail"}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleForgetTrail(t, key)}
                              title={isZh ? "遗忘（删除）此条记忆" : "Forget (delete) trail"}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition hover:bg-rose-100 hover:text-rose-700 disabled:opacity-40"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {isEditing ? (
                      <div className="mt-2 space-y-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {(["+", "-", "x", "~", "!"] as TrailSign[]).map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setEditTrailSign(s)}
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-bold transition ${
                                editTrailSign === s
                                  ? "ring-2 ring-slate-900 " + signBadgeClass(s)
                                  : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                        <textarea
                          value={editTrailNote}
                          onChange={(e) => setEditTrailNote(e.target.value)}
                          rows={2}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11.5px] text-slate-800 outline-none focus:border-slate-500"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setEditingTrailKey(null)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200"
                          >
                            <X className="h-3 w-3" />
                            <span>{isZh ? "取消" : "Cancel"}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveTrail(t, key)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            <span>{isZh ? "保存" : "Save"}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">
                        {t.note}
                      </div>
                    )}
                  </div>
                );
              })}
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
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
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
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenSopEditor(n.id, n.relPath)}
                        title={isZh ? "手动编辑 SOP 内容" : "Edit SOP file"}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                      >
                        <FileEdit className="h-3 w-3" />
                        <span>{isZh ? "编辑" : "Edit"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={resettingNodePath === n.relPath}
                        onClick={() => void handleResetNodeFieldNotes(n.id, n.relPath)}
                        title={isZh ? "清空此节点积累的历史经验（Field Notes），保留流程步骤" : "Clear Field Notes in this SOP node"}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50/80 px-2 py-1 text-[10.5px] font-medium text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                      >
                        <Eraser className="h-3 w-3" />
                        <span>{isZh ? "清经验" : "Reset Notes"}</span>
                      </button>
                    </div>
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

      {/* Inline SOP Markdown Editor Modal */}
      {editingSopNode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-slate-900">
                  {isZh ? "手动编辑 SOP" : "Edit SOP"} · {editingSopNode.id}
                </div>
                <div className="truncate font-mono text-[10.5px] text-slate-400">
                  {editingSopNode.relPath}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingSopNode(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 p-4">
              {editingSopNode.loading ? (
                <div className="flex h-64 items-center justify-center text-xs text-slate-400">
                  {isZh ? "正在读取 SOP 文件…" : "Loading SOP file…"}
                </div>
              ) : (
                <textarea
                  value={editingSopNode.content}
                  onChange={(e) =>
                    setEditingSopNode((prev) =>
                      prev ? { ...prev, content: e.target.value } : null,
                    )
                  }
                  className="h-[52vh] w-full resize-none rounded-xl border border-slate-200 bg-slate-50/50 p-3 font-mono text-[12px] leading-relaxed text-slate-800 outline-none focus:border-slate-400 focus:bg-white"
                />
              )}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
              <button
                type="button"
                disabled={editingSopNode.saving}
                onClick={() => setEditingSopNode(null)}
                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={editingSopNode.loading || editingSopNode.saving}
                onClick={() => void handleSaveSopEditor()}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {editingSopNode.saving
                  ? isZh
                    ? "保存中…"
                    : "Saving…"
                  : isZh
                    ? "保存修改"
                    : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
