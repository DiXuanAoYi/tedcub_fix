import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookMarked,
  Check,
  Edit3,
  FileCode2,
  FolderGit2,
  Loader2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api, type TrailEntry, type TrailSign } from "../api";

interface HotProjectItem {
  id: string;
  label: string;
  root: string;
  topic?: string;
  partners: string[];
  keyFiles: string[];
  hits: number;
  lastActive: string;
  pinned?: boolean;
}

interface HotScriptItem {
  label: string;
  path: string;
  purpose?: string;
  lastUsed: string;
  hits: number;
  inScratch?: boolean;
}

interface HotDecisionItem {
  decision: string;
  room: string;
  partner?: string;
  timestamp: string;
}

interface HotContextSnapshot {
  version: string;
  updatedAt: string;
  projects: HotProjectItem[];
  scripts: HotScriptItem[];
  decisions: HotDecisionItem[];
}

interface UserMemorySnapshot {
  path: string;
  content: string;
  chars: number;
  estimatedTokens: number;
  maxChars: number;
  updatedAt: string | null;
}

type SectionId = "trails" | "hot-context" | "memory";

interface MemoryRulesPaneTabProps {
  roomId?: string;
  isEn?: boolean;
}

const SIGN_META: Record<
  TrailSign,
  {
    labelZh: string;
    labelEn: string;
    descZh: string;
    descEn: string;
    badgeCls: string;
  }
> = {
  x: {
    labelZh: "硬抑制",
    labelEn: "Blocked",
    descZh: "禁止自动触碰",
    descEn: "Hard inhibited",
    badgeCls: "bg-rose-50 text-rose-700 border-rose-200",
  },
  "!": {
    labelZh: "前提",
    labelEn: "Precond",
    descZh: "执行前必须满足",
    descEn: "Precondition",
    badgeCls: "bg-amber-50 text-amber-700 border-amber-200",
  },
  "~": {
    labelZh: "冷却",
    labelEn: "Cooldown",
    descZh: "暂缓/限频",
    descEn: "Temporarily paused",
    badgeCls: "bg-sky-50 text-sky-700 border-sky-200",
  },
  "+": {
    labelZh: "推荐",
    labelEn: "Good",
    descZh: "已验证可行",
    descEn: "Verified pattern",
    badgeCls: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  "-": {
    labelZh: "慎用",
    labelEn: "Caution",
    descZh: "已知踩坑",
    descEn: "Known pitfall",
    badgeCls: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

function estimateClientTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of trimmed) {
    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return Math.max(1, Math.ceil(cjk * 0.7 + other / 3.8));
}

function formatShortTime(iso?: string | null, isEn = false): string {
  if (!iso) return isEn ? "Never" : "未保存";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 10);
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MemoryRulesPaneTab({ roomId, isEn = false }: MemoryRulesPaneTabProps) {
  const [section, setSection] = useState<SectionId>("trails");
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Trails state
  const [trails, setTrails] = useState<TrailEntry[]>([]);
  const [trailQuery, setTrailQuery] = useState("");
  const [signFilter, setSignFilter] = useState<TrailSign | "all">("all");
  const [showAddTrail, setShowAddTrail] = useState(false);
  const [newTrailSign, setNewTrailSign] = useState<TrailSign>("!");
  const [newTrailTarget, setNewTrailTarget] = useState("");
  const [newTrailNote, setNewTrailNote] = useState("");
  const [newTrailUntil, setNewTrailUntil] = useState("");
  const [editingTrailKey, setEditingTrailKey] = useState<string | null>(null);
  const [editSign, setEditSign] = useState<TrailSign>("!");
  const [editNote, setEditNote] = useState("");
  const [editUntil, setEditUntil] = useState("");

  // Hot-context state
  const [hotPath, setHotPath] = useState("");
  const [hotData, setHotData] = useState<HotContextSnapshot>({
    version: "1",
    updatedAt: "",
    projects: [],
    scripts: [],
    decisions: [],
  });
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinRoot, setPinRoot] = useState("");
  const [pinLabel, setPinLabel] = useState("");
  const [pinTopic, setPinTopic] = useState("");

  // MEMORY.md state
  const [memory, setMemory] = useState<UserMemorySnapshot>({
    path: "",
    content: "",
    chars: 0,
    estimatedTokens: 0,
    maxChars: 4000,
    updatedAt: null,
  });
  const [memoryDraft, setMemoryDraft] = useState("");

  const showToast = useCallback((kind: "ok" | "error", text: string) => {
    setBanner({ kind, text });
  }, []);

  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(null), 4200);
    return () => window.clearTimeout(t);
  }, [banner]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [trailsRes, hotRes, memRes] = await Promise.all([
        api.listTrails(),
        api.getHotContext(),
        api.getUserMemory(),
      ]);
      setTrails(trailsRes.trails || []);
      setHotPath(hotRes.path || "");
      setHotData({
        version: hotRes.hotContext?.version || "1",
        updatedAt: hotRes.hotContext?.updatedAt || "",
        projects: hotRes.hotContext?.projects || [],
        scripts: hotRes.hotContext?.scripts || [],
        decisions: hotRes.hotContext?.decisions || [],
      });
      setMemory(memRes);
      setMemoryDraft(memRes.content || "");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredTrails = useMemo(() => {
    const q = trailQuery.trim().toLowerCase();
    return trails.filter((t) => {
      if (signFilter !== "all" && t.sign !== signFilter) return false;
      if (!q) return true;
      return (
        t.target.toLowerCase().includes(q) ||
        t.note.toLowerCase().includes(q) ||
        (t.source || "").toLowerCase().includes(q)
      );
    });
  }, [trails, trailQuery, signFilter]);

  const trailCounts = useMemo(() => {
    const counts: Record<TrailSign, number> = { x: 0, "!": 0, "~": 0, "+": 0, "-": 0 };
    for (const t of trails) counts[t.sign] = (counts[t.sign] || 0) + 1;
    return counts;
  }, [trails]);

  const memoryDirty = memoryDraft !== memory.content;
  const draftChars = memoryDraft.length;
  const draftTokens = useMemo(() => estimateClientTokens(memoryDraft), [memoryDraft]);
  const maxChars = memory.maxChars || 4000;
  const charRatio = Math.min(1, draftChars / maxChars);
  const overLimit = draftChars > maxChars;

  /* ---------- Trails Actions ---------- */
  const handleAddTrail = async () => {
    const target = newTrailTarget.trim();
    const note = newTrailNote.trim();
    if (!target || !note) {
      showToast("error", isEn ? "Target and note are required" : "请填写目标标识与说明");
      return;
    }
    setBusyKey("trail:add");
    try {
      const res = await api.appendTrail({
        sign: newTrailSign,
        target,
        note,
        until: newTrailUntil.trim() || undefined,
        force: true,
      });
      setTrails(res.trails || []);
      setNewTrailTarget("");
      setNewTrailNote("");
      setNewTrailUntil("");
      setShowAddTrail(false);
      showToast("ok", isEn ? "Rule added to trails.log" : "已写入避坑痕量 trails.log");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleStartEditTrail = (t: TrailEntry, key: string) => {
    setEditingTrailKey(key);
    setEditSign(t.sign);
    setEditNote(t.note);
    setEditUntil(t.until || "");
  };

  const handleSaveEditTrail = async (t: TrailEntry) => {
    const note = editNote.trim();
    if (!note) {
      showToast("error", isEn ? "Note cannot be empty" : "说明不能为空");
      return;
    }
    setBusyKey(`trail:save:${t.target}`);
    try {
      const res = await api.updateTrail({
        target: t.target,
        matchSign: t.sign,
        timestamp: t.timestamp,
        source: t.source,
        sign: editSign,
        note,
        until: editUntil.trim(),
      });
      setTrails(res.trails || []);
      setEditingTrailKey(null);
      showToast("ok", isEn ? "Rule updated" : "已更新规则");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteTrail = async (t: TrailEntry) => {
    setBusyKey(`trail:del:${t.target}`);
    try {
      const res = await api.deleteTrail({
        target: t.target,
        sign: t.sign,
        timestamp: t.timestamp,
        source: t.source,
      });
      setTrails(res.trails || []);
      showToast(
        "ok",
        t.sign === "x"
          ? isEn
            ? `Unblocked "${t.target}"`
            : `已解除 [${t.target}] 的硬抑制`
          : isEn
            ? `Removed "${t.target}"`
            : `已删除痕量 ${t.target}`,
      );
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  /* ---------- Hot-Context Actions ---------- */
  const handlePinProject = async () => {
    const root = pinRoot.trim();
    if (!root) {
      showToast("error", isEn ? "Directory path is required" : "请输入目录绝对路径");
      return;
    }
    setBusyKey("hot:pin-new");
    try {
      await api.pinHotProject({
        root,
        label: pinLabel.trim() || undefined,
        topic: pinTopic.trim() || undefined,
      });
      const fresh = await api.getHotContext();
      setHotData(fresh.hotContext);
      setPinRoot("");
      setPinLabel("");
      setPinTopic("");
      setShowPinForm(false);
      showToast("ok", isEn ? "Project pinned" : "已置顶项目锚点");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePinProject = async (p: HotProjectItem) => {
    setBusyKey(`hot:pin:${p.root}`);
    try {
      if (p.pinned) {
        await api.unpinHotProject({ root: p.root });
      } else {
        await api.pinHotProject({ root: p.root, label: p.label, topic: p.topic });
      }
      const fresh = await api.getHotContext();
      setHotData(fresh.hotContext);
      showToast(
        "ok",
        p.pinned
          ? isEn
            ? "Unpinned project"
            : "已取消置顶"
          : isEn
            ? "Pinned project"
            : "已置顶项目",
      );
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveProject = async (p: HotProjectItem) => {
    setBusyKey(`hot:rm-proj:${p.root}`);
    try {
      await api.removeHotProject({ root: p.root });
      const fresh = await api.getHotContext();
      setHotData(fresh.hotContext);
      showToast("ok", isEn ? "Project removed" : "已移除项目焦点");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveDecision = async (d: HotDecisionItem) => {
    setBusyKey(`hot:rm-dec:${d.timestamp}:${d.decision.slice(0, 12)}`);
    try {
      await api.removeHotDecision({ decision: d.decision, timestamp: d.timestamp });
      const fresh = await api.getHotContext();
      setHotData(fresh.hotContext);
      showToast("ok", isEn ? "Decision removed" : "已删除该条过期决策");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveScript = async (s: HotScriptItem) => {
    setBusyKey(`hot:rm-scr:${s.path}`);
    try {
      await api.removeHotScript({ path: s.path });
      const fresh = await api.getHotContext();
      setHotData(fresh.hotContext);
      showToast("ok", isEn ? "Script removed" : "已移除可复用脚本");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  /* ---------- MEMORY.md Actions ---------- */
  const handleSaveMemory = async (applyNow: boolean) => {
    if (overLimit) {
      showToast(
        "error",
        isEn
          ? `Exceeds ${maxChars} char limit`
          : `超出 ${maxChars} 字上限，请精简后再保存`,
      );
      return;
    }
    setBusyKey(applyNow ? "memory:apply" : "memory:save");
    try {
      const res = await api.saveUserMemory({
        content: memoryDraft,
        applyNow,
        roomId: applyNow ? roomId : undefined,
      });
      setMemory(res.memory);
      setMemoryDraft(res.memory.content);
      showToast(
        "ok",
        res.appliedToRoom
          ? isEn
            ? "Saved & applied to current room"
            : "已保存并立即应用到当前会话"
          : isEn
            ? "Saved (effective on next segment / new chat)"
            : "已保存，将在下次切段或新会话生效（保护 KV Cache）",
      );
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const insertStarterTemplate = (snippet: string) => {
    setMemoryDraft((prev) => {
      const next = prev.trim() ? `${prev.trimEnd()}\n\n${snippet}` : snippet;
      return next.length <= maxChars ? next : prev;
    });
  };

  return (
    <div className="tedcub-memory-root flex h-full min-h-0 flex-col bg-white text-slate-900">
      {/* Header */}
      <div className="tedcub-memory-header flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <BookMarked className="h-4 w-4 shrink-0 text-indigo-500" />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">
              {isEn ? "Memory & Rules" : "记忆与规则"}
            </div>
            <div className="truncate text-[10.5px] text-slate-500">
              {isEn
                ? "Live view of injected trails, focus & MEMORY.md"
                : "直连引擎真实生效的痕量、焦点与长期偏好"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 transition hover:bg-slate-100 disabled:opacity-50"
          title={isEn ? "Refresh" : "刷新"}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Segmented switcher */}
      <div className="shrink-0 border-b border-slate-200 px-3 py-2">
        <div className="tedcub-memory-seg grid grid-cols-3 gap-1 rounded-lg p-0.5">
          {(
            [
              {
                id: "trails" as const,
                label: isEn ? "Trails" : "避坑痕量",
                count: trails.length,
                alert: trailCounts.x > 0,
              },
              {
                id: "hot-context" as const,
                label: isEn ? "Focus" : "跨房焦点",
                count: hotData.projects.length + hotData.decisions.length,
                alert: false,
              },
              {
                id: "memory" as const,
                label: "MEMORY.md",
                count: memoryDirty ? undefined : memory.chars > 0 ? `${memory.estimatedTokens}t` : undefined,
                alert: memoryDirty,
              },
            ]
          ).map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`tedcub-memory-seg-btn flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-[11.5px] font-medium transition ${
                  active ? "is-active" : ""
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.count !== undefined && (
                  <span
                    className={`rounded-full px-1.5 py-0 text-[9.5px] font-semibold ${
                      item.alert
                        ? "bg-rose-500/15 text-rose-600"
                        : active
                          ? "bg-indigo-500/15 text-indigo-600"
                          : "bg-slate-200/80 text-slate-600"
                    }`}
                  >
                    {item.count}
                  </span>
                )}
                {item.id === "memory" && memoryDirty && (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" title={isEn ? "Unsaved changes" : "有未保存修改"} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`mx-3 mt-2 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] ${
            banner.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {banner.kind === "ok" ? (
              <Check className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{banner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="shrink-0 opacity-70 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        {loading ? (
          <div className="flex h-40 items-center justify-center gap-2 text-[12px] text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{isEn ? "Loading memory & rules..." : "正在读取记忆与规则…"}</span>
          </div>
        ) : section === "trails" ? (
          <div className="space-y-2.5">
            {/* Search & Add */}
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  value={trailQuery}
                  onChange={(e) => setTrailQuery(e.target.value)}
                  placeholder={isEn ? "Filter target or note..." : "搜索目标或说明…"}
                  className="tedcub-memory-input h-8 w-full rounded-lg border border-slate-200 pl-7 pr-2 text-[12px] outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowAddTrail((v) => !v)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-[11.5px] font-medium text-white transition hover:bg-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" />
                {isEn ? "Add" : "新增"}
              </button>
            </div>

            {/* Sign filter pills */}
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSignFilter("all")}
                className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition ${
                  signFilter === "all"
                    ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {isEn ? "All" : "全部"} ({trails.length})
              </button>
              {(["x", "!", "~", "+", "-"] as TrailSign[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSignFilter(signFilter === s ? "all" : s)}
                  className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition ${
                    signFilter === s
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  [{s}] {isEn ? SIGN_META[s].labelEn : SIGN_META[s].labelZh} ({trailCounts[s]})
                </button>
              ))}
            </div>

            {/* Add Trail form */}
            {showAddTrail && (
              <div className="tedcub-memory-card space-y-2 rounded-xl border border-slate-200 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold">
                    {isEn ? "Add Trail Rule" : "新增避坑痕量"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddTrail(false)}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-[110px_1fr] gap-1.5">
                  <select
                    value={newTrailSign}
                    onChange={(e) => setNewTrailSign(e.target.value as TrailSign)}
                    className="tedcub-memory-input h-8 rounded-lg border border-slate-200 px-2 text-[11.5px] outline-none"
                  >
                    {(["!", "x", "~", "+", "-"] as TrailSign[]).map((s) => (
                      <option key={s} value={s}>
                        [{s}] {isEn ? SIGN_META[s].labelEn : SIGN_META[s].labelZh}
                      </option>
                    ))}
                  </select>
                  <input
                    value={newTrailTarget}
                    onChange={(e) => setNewTrailTarget(e.target.value)}
                    placeholder={isEn ? "target-id (e.g. legacy-api)" : "目标标识（如 legacy-api）"}
                    className="tedcub-memory-input h-8 rounded-lg border border-slate-200 px-2 text-[12px] outline-none"
                  />
                </div>
                <textarea
                  value={newTrailNote}
                  onChange={(e) => setNewTrailNote(e.target.value)}
                  rows={2}
                  placeholder={isEn ? "Reason / workaround / precondition..." : "说明原因、避坑策略或替代方案…"}
                  className="tedcub-memory-input w-full rounded-lg border border-slate-200 p-2 text-[12px] outline-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <input
                    value={newTrailUntil}
                    onChange={(e) => setNewTrailUntil(e.target.value)}
                    placeholder={isEn ? "until YYYY-MM-DD (optional)" : "有效期 YYYY-MM-DD（选填）"}
                    className="tedcub-memory-input h-7 w-44 rounded-lg border border-slate-200 px-2 text-[11px] outline-none"
                  />
                  <button
                    type="button"
                    disabled={busyKey === "trail:add"}
                    onClick={() => void handleAddTrail()}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-indigo-600 px-3 text-[11.5px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {busyKey === "trail:add" && <Loader2 className="h-3 w-3 animate-spin" />}
                    {isEn ? "Save Rule" : "写入规则"}
                  </button>
                </div>
              </div>
            )}

            {/* Trail list */}
            {filteredTrails.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-[12px] text-slate-500">
                {isEn ? "No matching trail entries." : "暂无匹配的避坑痕量。"}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredTrails.map((t, idx) => {
                  const key = `${t.source || "local"}:${t.target}:${t.timestamp}:${idx}`;
                  const meta = SIGN_META[t.sign];
                  const isEditing = editingTrailKey === key;
                  return (
                    <div
                      key={key}
                      className="tedcub-memory-card rounded-xl border border-slate-200 p-2.5"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={editSign}
                              onChange={(e) => setEditSign(e.target.value as TrailSign)}
                              className="tedcub-memory-input h-7 rounded-md border border-slate-200 px-1.5 text-[11px] outline-none"
                            >
                              {(["x", "!", "~", "+", "-"] as TrailSign[]).map((s) => (
                                <option key={s} value={s}>
                                  [{s}] {isEn ? SIGN_META[s].labelEn : SIGN_META[s].labelZh}
                                </option>
                              ))}
                            </select>
                            <span className="truncate font-mono text-[11.5px] font-semibold">
                              {t.target}
                            </span>
                          </div>
                          <textarea
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            rows={2}
                            className="tedcub-memory-input w-full rounded-md border border-slate-200 p-1.5 text-[11.5px] outline-none"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <input
                              value={editUntil}
                              onChange={(e) => setEditUntil(e.target.value)}
                              placeholder="YYYY-MM-DD"
                              className="tedcub-memory-input h-7 w-32 rounded-md border border-slate-200 px-2 text-[11px] outline-none"
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingTrailKey(null)}
                                className="h-7 rounded-md border border-slate-200 px-2 text-[11px] text-slate-600 hover:bg-slate-100"
                              >
                                {isEn ? "Cancel" : "取消"}
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `trail:save:${t.target}`}
                                onClick={() => void handleSaveEditTrail(t)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-2.5 text-[11px] font-medium text-white hover:bg-indigo-700"
                              >
                                <Check className="h-3 w-3" />
                                {isEn ? "Save" : "保存"}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeCls}`}
                              >
                                [{t.sign}] {isEn ? meta.labelEn : meta.labelZh}
                              </span>
                              <span className="truncate font-mono text-[12px] font-semibold">
                                {t.target}
                              </span>
                              {t.source && (
                                <span className="rounded bg-slate-100 px-1 py-0 text-[9.5px] uppercase text-slate-500">
                                  {t.source}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleStartEditTrail(t, key)}
                                className="rounded p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                                title={isEn ? "Edit rule" : "编辑"}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `trail:del:${t.target}`}
                                onClick={() => void handleDeleteTrail(t)}
                                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium transition ${
                                  t.sign === "x"
                                    ? "bg-rose-50 text-rose-700 hover:bg-rose-100"
                                    : "text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                }`}
                                title={
                                  t.sign === "x"
                                    ? isEn
                                      ? "Unblock"
                                      : "解除硬抑制"
                                    : isEn
                                      ? "Delete"
                                      : "删除"
                                }
                              >
                                {t.sign === "x" ? (
                                  isEn ? "Unblock" : "解除抑制"
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                          <div className="mt-1.5 break-words text-[11.5px] leading-relaxed text-slate-600">
                            {t.note}
                          </div>
                          <div className="mt-1.5 flex items-center gap-2 text-[10px] text-slate-400">
                            <span>{t.timestamp}</span>
                            {t.until && <span>until: {t.until}</span>}
                            {t.status && <span>· {t.status}</span>}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : section === "hot-context" ? (
          <div className="space-y-4">
            {/* Projects */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                  <FolderGit2 className="h-3.5 w-3.5 text-amber-500" />
                  <span>{isEn ? "Project Anchors" : "项目锚点"}</span>
                  <span className="text-[10.5px] font-normal text-slate-400">
                    ({hotData.projects.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPinForm((v) => !v)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 px-2 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100"
                >
                  <Pin className="h-3 w-3" />
                  {isEn ? "Pin Path" : "置顶目录"}
                </button>
              </div>

              {showPinForm && (
                <div className="tedcub-memory-card space-y-1.5 rounded-xl border border-slate-200 p-2.5">
                  <input
                    value={pinRoot}
                    onChange={(e) => setPinRoot(e.target.value)}
                    placeholder={isEn ? "Absolute folder path..." : "目录绝对路径（例如 C:\\repo\\my-app）"}
                    className="tedcub-memory-input h-8 w-full rounded-lg border border-slate-200 px-2 text-[11.5px] outline-none"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={pinLabel}
                      onChange={(e) => setPinLabel(e.target.value)}
                      placeholder={isEn ? "Label (optional)" : "显示名（选填）"}
                      className="tedcub-memory-input h-7 rounded-lg border border-slate-200 px-2 text-[11px] outline-none"
                    />
                    <input
                      value={pinTopic}
                      onChange={(e) => setPinTopic(e.target.value)}
                      placeholder={isEn ? "Topic (optional)" : "主题说明（选填）"}
                      className="tedcub-memory-input h-7 rounded-lg border border-slate-200 px-2 text-[11px] outline-none"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowPinForm(false)}
                      className="h-7 rounded-md border border-slate-200 px-2 text-[11px] text-slate-600"
                    >
                      {isEn ? "Cancel" : "取消"}
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === "hot:pin-new"}
                      onClick={() => void handlePinProject()}
                      className="inline-flex h-7 items-center gap-1 rounded-md bg-indigo-600 px-2.5 text-[11px] font-medium text-white hover:bg-indigo-700"
                    >
                      {isEn ? "Pin" : "置顶"}
                    </button>
                  </div>
                </div>
              )}

              {hotData.projects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[11.5px] text-slate-500">
                  {isEn ? "No active project anchors yet." : "暂无活跃项目锚点。"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {hotData.projects.map((p) => (
                    <div
                      key={p.root}
                      className="tedcub-memory-card rounded-xl border border-slate-200 p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded border px-1 py-0 text-[9.5px] font-semibold ${
                                p.pinned
                                  ? "border-amber-200 bg-amber-50 text-amber-700"
                                  : "border-slate-200 bg-slate-50 text-slate-500"
                              }`}
                            >
                              {p.pinned ? (isEn ? "PIN" : "置顶") : isEn ? "HOT" : "热"}
                            </span>
                            <span className="truncate text-[12px] font-semibold">{p.label}</span>
                            <span className="text-[10px] text-slate-400">×{p.hits}</span>
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[10.5px] text-slate-500" title={p.root}>
                            {p.root}
                          </div>
                          {p.topic && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-600">{p.topic}</div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busyKey === `hot:pin:${p.root}`}
                            onClick={() => void handleTogglePinProject(p)}
                            className={`rounded p-1 transition ${
                              p.pinned
                                ? "text-amber-600 hover:bg-amber-50"
                                : "text-slate-400 hover:bg-slate-100 hover:text-amber-600"
                            }`}
                            title={p.pinned ? (isEn ? "Unpin" : "取消置顶") : isEn ? "Pin" : "置顶"}
                          >
                            {p.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `hot:rm-proj:${p.root}`}
                            onClick={() => void handleRemoveProject(p)}
                            className="rounded p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                            title={isEn ? "Remove" : "移除"}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Decisions */}
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                <span>{isEn ? "Confirmed Decisions" : "已拍板决策"}</span>
                <span className="text-[10.5px] font-normal text-slate-400">
                  ({hotData.decisions.length})
                </span>
              </div>
              {hotData.decisions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[11.5px] text-slate-500">
                  {isEn ? "No confirmed decisions recorded." : "暂无已拍板决策。"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {hotData.decisions.map((d, idx) => (
                    <div
                      key={`${d.timestamp}:${idx}`}
                      className="tedcub-memory-card flex items-start justify-between gap-2 rounded-xl border border-slate-200 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="break-words text-[11.5px] leading-relaxed">
                          {d.decision}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
                          <span className="truncate">{d.partner || d.room}</span>
                          <span>·</span>
                          <span>{formatShortTime(d.timestamp, isEn)}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `hot:rm-dec:${d.timestamp}:${d.decision.slice(0, 12)}`}
                        onClick={() => void handleRemoveDecision(d)}
                        className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        title={isEn ? "Delete stale decision" : "删除过期决策"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Scripts */}
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold">
                <FileCode2 className="h-3.5 w-3.5 text-emerald-500" />
                <span>{isEn ? "Reusable Scripts" : "可复用脚本"}</span>
                <span className="text-[10.5px] font-normal text-slate-400">
                  ({hotData.scripts.length})
                </span>
              </div>
              {hotData.scripts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-[11.5px] text-slate-500">
                  {isEn ? "No reusable scripts tracked." : "暂无可复用脚本。"}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {hotData.scripts.map((s) => (
                    <div
                      key={s.path}
                      className="tedcub-memory-card flex items-start justify-between gap-2 rounded-xl border border-slate-200 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[11.5px] font-semibold">
                            {s.label}
                          </span>
                          <span className="text-[10px] text-slate-400">×{s.hits}</span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500" title={s.path}>
                          {s.path}
                        </div>
                        {s.purpose && (
                          <div className="mt-0.5 truncate text-[11px] text-slate-600">{s.purpose}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `hot:rm-scr:${s.path}`}
                        onClick={() => void handleRemoveScript(s)}
                        className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                        title={isEn ? "Remove script" : "移除脚本"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {hotPath && (
              <div className="truncate pt-1 font-mono text-[10px] text-slate-400" title={hotPath}>
                {hotPath}
              </div>
            )}
          </div>
        ) : (
          /* MEMORY.md editor */
          <div className="flex h-full min-h-[280px] flex-col gap-2.5">
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-indigo-800">
              {isEn
                ? "Injected into the segment prefix right after hot-context. Default save protects KV Cache and takes effect on the next segment rollover or new chat."
                : "真实参与 Prompt 段前缀注入（紧随 hot-context 之后）。默认保存在下一次切段或新会话生效，保护 KV Cache 命中率；如需当前房间立刻生效可点击「立即应用」。"}
            </div>

            {!memoryDraft.trim() && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] text-slate-500">
                  {isEn ? "Templates:" : "快速模板："}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    insertStarterTemplate(
                      isEn
                        ? "## Communication\n- Direct, concise, conclusion first.\n- Cite exact file paths and test commands."
                        : "## 沟通偏好\n- 直接给结论，少客套，回复简洁务实。\n- 涉及代码改动必须列出验证结果与未测边界。",
                    )
                  }
                  className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                >
                  {isEn ? "+ Style" : "+ 沟通风格"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    insertStarterTemplate(
                      isEn
                        ? "## Engineering Rules\n- Always adapt both light and dark themes for UI changes.\n- Prefer minimal, focused diffs over broad refactors."
                        : "## 工程红线\n- 前端 UI 改动必须同时适配亮色与暗色主题。\n- 优先最小精准改动，不做无关重构。",
                    )
                  }
                  className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
                >
                  {isEn ? "+ Engineering" : "+ 工程红线"}
                </button>
              </div>
            )}

            <textarea
              value={memoryDraft}
              onChange={(e) => setMemoryDraft(e.target.value)}
              spellCheck={false}
              placeholder={
                isEn
                  ? "Write persistent cross-session preferences, conventions, or hard rules in Markdown..."
                  : "在这里用 Markdown 写下跨会话长期生效的偏好、术语约定或工作红线…"
              }
              className="tedcub-memory-textarea min-h-[200px] flex-1 resize-none rounded-xl border border-slate-200 p-3 font-mono text-[12px] leading-relaxed outline-none"
            />

            {/* Token & char meter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                <span className="flex items-center gap-2">
                  <span className={overLimit ? "font-semibold text-rose-600" : ""}>
                    {draftChars} / {maxChars} {isEn ? "chars" : "字符"}
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                    ≈ {draftTokens} tokens
                  </span>
                </span>
                <span className="truncate">
                  {memory.updatedAt
                    ? `${isEn ? "Saved" : "上次保存"}: ${formatShortTime(memory.updatedAt, isEn)}`
                    : isEn
                      ? "Not saved yet"
                      : "尚未创建"}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    overLimit
                      ? "bg-rose-500"
                      : charRatio > 0.8
                        ? "bg-amber-500"
                        : "bg-indigo-500"
                  }`}
                  style={{ width: `${Math.min(100, charRatio * 100)}%` }}
                />
              </div>
              {memory.path && (
                <div className="truncate font-mono text-[9.5px] text-slate-400" title={memory.path}>
                  {memory.path}
                </div>
              )}
            </div>

            {/* Action bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={!memoryDirty || busyKey !== null}
                onClick={() => setMemoryDraft(memory.content)}
                className="h-8 rounded-lg border border-slate-200 px-2.5 text-[11.5px] text-slate-600 transition hover:bg-slate-100 disabled:opacity-40"
              >
                {isEn ? "Revert" : "还原"}
              </button>
              <div className="flex items-center gap-1.5">
                {roomId && (
                  <button
                    type="button"
                    disabled={overLimit || busyKey !== null}
                    onClick={() => void handleSaveMemory(true)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-[11.5px] font-medium text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-40"
                    title={isEn ? "Refresh current room segment snapshot immediately" : "立刻刷新当前会话的段前缀快照"}
                  >
                    {busyKey === "memory:apply" && <Loader2 className="h-3 w-3 animate-spin" />}
                    {isEn ? "Save & Apply Now" : "立即应用"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!memoryDirty || overLimit || busyKey !== null}
                  onClick={() => void handleSaveMemory(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-[11.5px] font-medium text-white transition hover:bg-indigo-700 disabled:opacity-40"
                >
                  {busyKey === "memory:save" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {isEn ? "Save (Next Seg)" : "保存（下段生效）"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
