import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  EyeOff,
  GitBranch,
  History,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  evolutionProbes,
  type EvolutionAuditEntry,
  type EvolutionCategory,
  type EvolutionDailyBucket,
  type EvolutionMuteRule,
  type EvolutionProbeConfig,
  type EvolutionProposal,
  type EvolutionRegressionGuard,
  type EvolutionRootCauseDimension,
  type EvolutionSeverity,
  type EvolutionStatus,
  type SandboxVerifyResult,
} from "../utils/evolution-probes";

const ROOT_CAUSE_LABELS: Record<EvolutionRootCauseDimension, { zh: string; en: string; cls: string }> = {
  tool_schema: { zh: "工具契约", en: "Tool Schema", cls: "bg-indigo-500/15 text-indigo-400" },
  context_overload: { zh: "上下文/性能过载", en: "Context/Perf", cls: "bg-amber-500/15 text-amber-400" },
  prompt_conflict: { zh: "规则/记忆冲突", en: "Prompt/Rule", cls: "bg-fuchsia-500/15 text-fuchsia-400" },
  bridge_runtime: { zh: "运行时桥接", en: "Runtime Bridge", cls: "bg-rose-500/15 text-rose-400" },
  model_capability: { zh: "模型边界/循环", en: "Model Loop", cls: "bg-cyan-500/15 text-cyan-400" },
};

export interface EvolutionInboxModalProps {
  open: boolean;
  isEn: boolean;
  activeRoomId?: string;
  onClose: () => void;
  onSendToAi?: (prompt: string) => void;
}

type ModalTab = "inbox" | "probes" | "audit";
type SortMode = "severity" | "recent" | "occurrences";

const CAT_LABELS: Array<{ id: EvolutionCategory | "all"; zh: string; en: string }> = [
  { id: "all", zh: "全部", en: "All" },
  { id: "error", zh: "运行异常", en: "Errors" },
  { id: "backend", zh: "后端接口", en: "Backend" },
  { id: "agent", zh: "熔断/Agent", en: "Agent" },
  { id: "memory", zh: "记忆自愈", en: "Memory" },
  { id: "perf", zh: "性能卡顿", en: "Perf" },
  { id: "theme", zh: "主题视觉", en: "Theme" },
  { id: "ux", zh: "交互摩擦", en: "UX" },
];

const STATUS_LABELS: Array<{ id: EvolutionStatus | "active" | "all"; zh: string; en: string }> = [
  { id: "active", zh: "待处理/复发", en: "Active" },
  { id: "dispatched", zh: "已派发", en: "Dispatched" },
  { id: "resolved", zh: "已修复", en: "Resolved" },
  { id: "verified", zh: "已验证", en: "Verified" },
  { id: "regressed", zh: "回归复发", en: "Regressed" },
  { id: "ignored", zh: "已忽略", en: "Ignored" },
  { id: "all", zh: "全部状态", en: "All Status" },
];

const SEV_RANK: Record<EvolutionSeverity, number> = { P0: 0, P1: 1, P2: 2 };

class EvolutionErrorBoundary extends React.Component<
  { isEn: boolean; children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { isEn: boolean; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }
  static getDerivedStateFromError(err: Error) {
    return { hasError: true, message: err?.message || "Render error" };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertTriangle className="h-8 w-8 text-rose-500" />
          <div className="text-[13px] font-semibold">
            {this.props.isEn ? "Evolution Toolbox encountered an error" : "自进化工具箱渲染异常"}
          </div>
          <div className="max-w-md font-mono text-[11px] opacity-70">{this.state.message}</div>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11.5px] font-medium text-white"
          >
            {this.props.isEn ? "Recover" : "立即恢复"}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function HealthSparkline({ buckets }: { buckets: EvolutionDailyBucket[] }) {
  if (!buckets || buckets.length < 2) return null;
  const w = 78;
  const h = 22;
  const pts = buckets.map((b, i) => {
    const x = (i / Math.max(1, buckets.length - 1)) * (w - 4) + 2;
    const y = h - 2 - (Math.max(0, Math.min(100, b.healthScore)) / 100) * (h - 4);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 opacity-85" aria-hidden="true">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(" ")}
        className="text-emerald-500"
      />
    </svg>
  );
}

const EvolutionInboxInner: React.FC<EvolutionInboxModalProps> = ({
  open,
  isEn,
  activeRoomId,
  onClose,
  onSendToAi,
}) => {
  const [tab, setTab] = useState<ModalTab>("inbox");
  const [proposals, setProposals] = useState<EvolutionProposal[]>(() => evolutionProbes.list());
  const [config, setConfig] = useState<EvolutionProbeConfig>(() => evolutionProbes.getConfig());
  const [muteRules, setMuteRules] = useState<EvolutionMuteRule[]>(() => evolutionProbes.getMuteRules());
  const [regressionGuards, setRegressionGuards] = useState<EvolutionRegressionGuard[]>(() =>
    evolutionProbes.getRegressionGuards(),
  );
  const [auditLog, setAuditLog] = useState<EvolutionAuditEntry[]>(() => evolutionProbes.getAuditLog());
  const [trend7d, setTrend7d] = useState<EvolutionDailyBucket[]>(() => evolutionProbes.getTrend7d());
  const [canUndoClear, setCanUndoClear] = useState<boolean>(() => evolutionProbes.getCanUndoClear());

  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<EvolutionCategory | "all">("all");
  const [sevFilter, setSevFilter] = useState<EvolutionSeverity | "all">("all");
  const [statusFilter, setStatusFilter] = useState<EvolutionStatus | "active" | "all">("active");
  const [sortMode, setSortMode] = useState<SortMode>("severity");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [focusedIdx, setFocusedIdx] = useState<number>(0);

  const [scanningPct, setScanningPct] = useState<number | null>(null);
  const [dreamRunning, setDreamRunning] = useState(false);
  const [dreamFeedback, setDreamFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [sandboxBusyId, setSandboxBusyId] = useState<string | null>(null);
  const [sandboxVerifyMap, setSandboxVerifyMap] = useState<Record<string, SandboxVerifyResult>>({});

  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleField, setNewRuleField] = useState<EvolutionMuteRule["field"]>("any");
  const [newRuleNote, setNewRuleNote] = useState("");

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const refreshMetadata = () => {
    setConfig(evolutionProbes.getConfig());
    setMuteRules(evolutionProbes.getMuteRules());
    setRegressionGuards(evolutionProbes.getRegressionGuards());
    setAuditLog(evolutionProbes.getAuditLog());
    setTrend7d(evolutionProbes.getTrend7d());
    setCanUndoClear(evolutionProbes.getCanUndoClear());
  };

  useEffect(() => {
    return evolutionProbes.subscribe((next) => {
      setProposals(next);
      refreshMetadata();
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    void evolutionProbes.syncFromBackend().then(() => {
      setProposals(evolutionProbes.list());
      refreshMetadata();
    });
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = proposals.filter((p) => {
      if (statusFilter === "active") {
        if (p.status !== "open" && p.status !== "regressed" && p.status !== "dispatched") return false;
      } else if (statusFilter !== "all" && p.status !== statusFilter) {
        return false;
      }
      if (catFilter !== "all" && p.category !== catFilter) return false;
      if (sevFilter !== "all" && p.severity !== sevFilter) return false;
      if (q) {
        const hit =
          p.title.toLowerCase().includes(q) ||
          p.titleEn.toLowerCase().includes(q) ||
          p.evidence.toLowerCase().includes(q) ||
          p.fingerprint.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return list.sort((a, b) => {
      if (sortMode === "severity") {
        // Regressed always surfaces first
        if (a.status === "regressed" && b.status !== "regressed") return -1;
        if (b.status === "regressed" && a.status !== "regressed") return 1;
        const diff = SEV_RANK[a.severity] - SEV_RANK[b.severity];
        if (diff !== 0) return diff;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
      if (sortMode === "occurrences") {
        return b.occurrences - a.occurrences;
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [proposals, statusFilter, catFilter, sevFilter, search, sortMode]);

  // Keyboard shortcuts: Esc close, / focus search, j/k navigate, Enter expand
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        e.preventDefault();
        if (confirmClear) {
          setConfirmClear(false);
        } else if (exportMenuOpen) {
          setExportMenuOpen(false);
        } else {
          onClose();
        }
        return;
      }
      if (inInput) return;
      if (e.key === "/") {
        e.preventDefault();
        setTab("inbox");
        searchInputRef.current?.focus();
      } else if (tab === "inbox" && filtered.length > 0) {
        if (e.key === "j" || e.key === "ArrowDown") {
          e.preventDefault();
          setFocusedIdx((idx) => Math.min(filtered.length - 1, idx + 1));
        } else if (e.key === "k" || e.key === "ArrowUp") {
          e.preventDefault();
          setFocusedIdx((idx) => Math.max(0, idx - 1));
        } else if (e.key === "Enter") {
          const cur = filtered[focusedIdx];
          if (cur) {
            e.preventDefault();
            setExpandedIds((prev) => {
              const next = new Set(prev);
              if (next.has(cur.id)) next.delete(cur.id);
              else next.add(cur.id);
              return next;
            });
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, tab, filtered, focusedIdx, confirmClear, exportMenuOpen, onClose]);

  const healthScore = useMemo(() => evolutionProbes.getHealthScore(), [proposals]);
  const counts = useMemo(() => {
    let openN = 0;
    let regressedN = 0;
    let resolvedN = 0;
    for (const p of proposals) {
      if (p.status === "open") openN += 1;
      else if (p.status === "regressed") regressedN += 1;
      else if (p.status === "resolved" || p.status === "verified") resolvedN += 1;
    }
    return { openN, regressedN, resolvedN };
  }, [proposals]);

  if (!open) return null;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleScanNow = async () => {
    if (scanningPct !== null) return;
    setScanningPct(5);
    const found = await evolutionProbes.scanCurrentPageThemeAndLayoutAsync((pct) => setScanningPct(pct));
    setScanningPct(null);
    toast.success(
      found > 0
        ? isEn
          ? `Found ${found} UI/theme issue(s)`
          : `异步体检完成：发现 ${found} 项视觉/对比度建议`
        : isEn
          ? "Current view passed self-check"
          : "当前视图通过视觉与对比度自检",
    );
  };

  const handleDreamSync = async () => {
    if (dreamRunning) return;
    setDreamRunning(true);
    setDreamFeedback(null);
    try {
      const res = await evolutionProbes.syncDream(true);
      if (res.ok) {
        const msg =
          res.summary ||
          (isEn
            ? `DreamEngine synced (${res.syncedCount || 0} pending)`
            : `记忆自愈完成，同步 ${res.syncedCount || 0} 条待确认冲突`);
        setDreamFeedback({ kind: "ok", text: msg });
        toast.success(msg);
      } else {
        const errMsg = res.error || (isEn ? "DreamEngine sync failed" : "记忆自愈运行失败");
        setDreamFeedback({ kind: "err", text: errMsg });
        toast.error(errMsg);
      }
    } catch (e) {
      const errMsg = (e as Error)?.message || (isEn ? "DreamEngine sync failed" : "记忆自愈运行失败");
      setDreamFeedback({ kind: "err", text: errMsg });
      toast.error(errMsg);
    } finally {
      setDreamRunning(false);
    }
  };

  const handleConfirmedClear = async () => {
    setConfirmClear(false);
    const res = await evolutionProbes.clearAllWithUndo();
    setSelectedIds(new Set());
    toast(
      isEn ? `Cleared ${res.clearedCount} proposal(s)` : `已清空 ${res.clearedCount} 条建议`,
      {
        duration: 12000,
        action: {
          label: isEn ? "Undo" : "撤销清空",
          onClick: () => {
            void evolutionProbes.undoClear(res.undoToken).then((n) => {
              toast.success(isEn ? `Restored ${n} proposal(s)` : `已撤销清空并恢复 ${n} 条建议`);
            });
          },
        },
      },
    );
  };

  const handleBatch = async (action: "ignore" | "restore" | "resolve" | "verify" | "delete") => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const n = await evolutionProbes.batchAction(ids, action);
    setSelectedIds(new Set());
    toast.success(isEn ? `Updated ${n} item(s)` : `已批量处理 ${n} 条建议`);
  };

  const handleBatchSendToAi = () => {
    if (!onSendToAi || selectedIds.size === 0) return;
    const chosen = proposals.filter((p) => selectedIds.has(p.id));
    if (chosen.length === 0) return;
    const combined = [
      `【自进化工具箱 · 批量综合修复单（共 ${chosen.length} 项）】`,
      ...chosen.map(
        (p, i) =>
          `\n${i + 1}. [${p.severity}/${p.category}] ${p.title} (id=${p.id})\n- 证据：${p.evidence}\n- 指令：${p.promptForAi}`,
      ),
      `\n请逐项定位根因并修复，完成后可调用 tedcub_evolution(action="resolve", id="...") 回写状态。`,
    ].join("\n");
    for (const p of chosen) {
      evolutionProbes.setStatus(p.id, "dispatched", { dispatchedRoomId: activeRoomId });
    }
    setSelectedIds(new Set());
    onSendToAi(combined);
    onClose();
    toast.success(isEn ? `Bundled ${chosen.length} items to AI` : `已合并 ${chosen.length} 条诊断单发送到 AI 输入框`);
  };

  const handleExport = async (format: "json" | "markdown" | "github_issue") => {
    setExportMenuOpen(false);
    const ids = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    const bundle = await evolutionProbes.exportReport(format, ids);
    if (format === "github_issue") {
      try {
        await navigator.clipboard.writeText(bundle.content);
        toast.success(isEn ? `Copied GitHub Issue (${bundle.count} items)` : `已复制 GitHub Issue 模板（${bundle.count} 条，已脱敏）`);
        return;
      } catch {
        // fall through to download
      }
    }
    const blob = new Blob([bundle.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = bundle.filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(isEn ? `Exported ${bundle.filename}` : `已导出脱敏报告：${bundle.filename}`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const res = await evolutionProbes.importReport(text);
      toast.success(
        isEn
          ? `Imported ${res.imported} proposal(s), skipped ${res.skipped}`
          : `导入完成：成功 ${res.imported} 条，跳过 ${res.skipped} 条`,
      );
    } catch {
      toast.error(isEn ? "Invalid JSON diagnostic bundle" : "诊断包 JSON 格式无效");
    }
  };

  const handleSandboxCreate = async (item: EvolutionProposal) => {
    setSandboxBusyId(item.id);
    const res = await evolutionProbes.createSandbox(item.id);
    setSandboxBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "创建沙箱失败");
      return;
    }
    if (res.promptForSandbox && onSendToAi) {
      onSendToAi(res.promptForSandbox);
      toast.success(
        isEn
          ? "Worktree sandbox ready & fix prompt sent to composer"
          : "已创建隔离 Worktree 沙箱并将修复指令填入 AI 输入框",
      );
    } else {
      toast.success(isEn ? "Worktree sandbox created" : "隔离 Worktree 沙箱已就绪");
    }
  };

  const handleSandboxVerify = async (item: EvolutionProposal) => {
    setSandboxBusyId(item.id);
    const res = await evolutionProbes.verifySandbox(item.id);
    setSandboxBusyId(null);
    if (!res.ok || !res.result) {
      toast.error(res.error || "沙箱自检失败");
      return;
    }
    setSandboxVerifyMap((prev) => ({ ...prev, [item.id]: res.result! }));
    if (res.result.typecheckPassed && !res.result.preview.hasConflicts) {
      toast.success(isEn ? "Sandbox typecheck & merge check PASSED" : "沙箱自检通过（类型检查 + 无冲突），可一键合并");
    } else {
      toast.warning(isEn ? "Sandbox check found issues — inspect diff below" : "沙箱自检发现错误或冲突，请展开查看详情");
    }
  };

  const handleSandboxApply = async (item: EvolutionProposal) => {
    setSandboxBusyId(item.id);
    const res = await evolutionProbes.applySandbox(item.id);
    setSandboxBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "合并失败");
      return;
    }
    toast.success(res.message || (isEn ? "Sandbox merged to main" : "已将沙箱修复合并至主分支并标记已修"));
  };

  const handleSandboxDiscard = async (item: EvolutionProposal) => {
    setSandboxBusyId(item.id);
    const res = await evolutionProbes.discardSandbox(item.id);
    setSandboxBusyId(null);
    if (!res.ok) {
      toast.error(res.error || "丢弃失败");
      return;
    }
    toast.info(isEn ? "Sandbox discarded" : "已安全丢弃隔离沙箱");
  };

  const healthColor =
    healthScore >= 85
      ? "text-emerald-500 bg-emerald-500/15"
      : healthScore >= 60
        ? "text-amber-500 bg-amber-500/15"
        : "text-rose-500 bg-rose-500/15";

  const sourceBadge = (src?: string) => {
    const map: Record<string, { zh: string; en: string; cls: string }> = {
      frontend_probe: { zh: "前端探针", en: "UI Probe", cls: "bg-sky-500/12 text-sky-500" },
      backend_runtime: { zh: "后端内核", en: "Backend", cls: "bg-rose-500/12 text-rose-500" },
      frustration: { zh: "受挫熔断", en: "Circuit Breaker", cls: "bg-orange-500/12 text-orange-500" },
      dream: { zh: "Dream记忆", en: "DreamEngine", cls: "bg-violet-500/12 text-violet-500" },
      mcp: { zh: "Agent上报", en: "Agent MCP", cls: "bg-indigo-500/12 text-indigo-500" },
      plugin: { zh: "插件探针", en: "Plugin", cls: "bg-teal-500/12 text-teal-500" },
      manual: { zh: "导入/手动", en: "Manual", cls: "bg-slate-500/12 text-slate-400" },
    };
    return map[src || "frontend_probe"] || map.frontend_probe;
  };

  const statusBadge = (st: EvolutionStatus) => {
    const map: Record<EvolutionStatus, { zh: string; en: string; cls: string }> = {
      open: { zh: "待处理", en: "Open", cls: "bg-blue-500/12 text-blue-500" },
      dispatched: { zh: "已派发", en: "Dispatched", cls: "bg-amber-500/12 text-amber-500" },
      resolved: { zh: "已修复", en: "Resolved", cls: "bg-emerald-500/12 text-emerald-500" },
      verified: { zh: "已验证", en: "Verified", cls: "bg-teal-500/15 text-teal-500" },
      regressed: { zh: "回归复发", en: "Regressed", cls: "bg-rose-500/20 text-rose-500 font-bold" },
      ignored: { zh: "已忽略", en: "Ignored", cls: "bg-slate-500/15 text-slate-400" },
    };
    return map[st] || map.open;
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header + Live Health Strip */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: "var(--tc-border)" }}
      >
        <div className="flex items-center gap-3">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl font-mono text-[13px] font-bold ${healthColor}`}>
            {healthScore}
          </span>
          <div>
            <div className="flex items-center gap-2 text-[14px] font-semibold">
              <span>{isEn ? "Self-Evolution Command Center" : "自进化工具箱"}</span>
              <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-blue-500">
                {counts.openN} {isEn ? "open" : "待处理"}
              </span>
              {counts.regressedN > 0 && (
                <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-rose-500">
                  {counts.regressedN} {isEn ? "regressed" : "回归复发"}
                </span>
              )}
              <HealthSparkline buckets={trend7d} />
            </div>
            <div className="text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
              {isEn
                ? "Unified frontend probes · backend 5xx · Frustration breaker · DreamEngine · Worktree sandbox healing"
                : "四路合流（前端探针 · 后端内核 · 受挫熔断 · Dream记忆自愈）· 自动脱敏 · 沙箱自愈与防回归闭环"}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={scanningPct !== null}
            onClick={() => void handleScanNow()}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanningPct !== null ? "animate-spin" : ""}`} />
            {scanningPct !== null
              ? `${scanningPct}%`
              : isEn
                ? "Scan View"
                : "体检当前页"}
          </button>

          <button
            type="button"
            disabled={dreamRunning}
            onClick={() => void handleDreamSync()}
            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium hover:bg-violet-500/10 disabled:opacity-60"
            style={{ borderColor: "var(--tc-border)" }}
            title={isEn ? "Run DreamEngine memory consolidation" : "运行 DreamEngine 记忆自愈并同步冲突"}
          >
            <Brain className={`h-3.5 w-3.5 text-violet-500 ${dreamRunning ? "animate-pulse" : ""}`} />
            {dreamRunning ? (isEn ? "Running…" : "自愈中…") : isEn ? "Dream" : "记忆自愈"}
          </button>

          {/* Export / Import dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11.5px]"
              style={{ borderColor: "var(--tc-border)" }}
              title={isEn ? "Export / Import" : "导出 / 导入诊断报告"}
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            {exportMenuOpen && (
              <div
                className="absolute right-0 top-9 z-20 w-44 rounded-xl border p-1 shadow-xl"
                style={{ backgroundColor: "var(--tc-surface-elevated)", borderColor: "var(--tc-border)" }}
              >
                <button
                  type="button"
                  onClick={() => void handleExport("markdown")}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] hover:bg-blue-500/10"
                >
                  <Download className="h-3.5 w-3.5" /> {isEn ? "Export Markdown" : "导出 Markdown 报告"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("json")}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] hover:bg-blue-500/10"
                >
                  <Archive className="h-3.5 w-3.5" /> {isEn ? "Export JSON Bundle" : "导出 JSON 诊断包"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("github_issue")}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] hover:bg-blue-500/10"
                >
                  <Copy className="h-3.5 w-3.5" /> {isEn ? "Copy GitHub Issue" : "复制 GitHub Issue"}
                </button>
                <div className="my-1 border-t" style={{ borderColor: "var(--tc-border)" }} />
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false);
                    importInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] hover:bg-blue-500/10"
                >
                  <Upload className="h-3.5 w-3.5" /> {isEn ? "Import JSON Bundle" : "导入 JSON 诊断包"}
                </button>
              </div>
            )}
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
          </div>

          {canUndoClear && (
            <button
              type="button"
              onClick={() =>
                void evolutionProbes.undoClear().then((n) => {
                  toast.success(isEn ? `Restored ${n} items` : `已恢复 ${n} 条建议`);
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] font-medium text-amber-500"
            >
              <RotateCcw className="h-3 w-3" />
              {isEn ? "Undo Clear" : "撤销清空"}
            </button>
          )}

          {confirmClear ? (
            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/10 px-2 py-1 text-[11px]">
              <span className="text-rose-500">{isEn ? "Clear all?" : "确认清空？"}</span>
              <button
                type="button"
                onClick={() => void handleConfirmedClear()}
                className="rounded bg-rose-600 px-1.5 py-0.5 text-[10.5px] font-medium text-white"
              >
                {isEn ? "Yes" : "清空"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded px-1.5 py-0.5 text-[10.5px] opacity-80"
              >
                {isEn ? "No" : "取消"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="rounded-lg border p-1.5 hover:bg-rose-500/10 hover:text-rose-500"
              style={{ borderColor: "var(--tc-border)" }}
              title={isEn ? "Clear all (with undo)" : "清空记录（支持撤销）"}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 opacity-70 hover:opacity-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {dreamFeedback && (
        <div
          className={`flex items-center justify-between gap-2 border-b px-4 py-2 text-[11.5px] ${
            dreamFeedback.kind === "ok"
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
              : "bg-rose-500/10 text-rose-600 dark:text-rose-300"
          }`}
          style={{ borderColor: "var(--tc-border)" }}
        >
          <span className="flex items-center gap-1.5">
            <Brain className="h-3.5 w-3.5 shrink-0" />
            <span>{dreamFeedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setDreamFeedback(null)}
            className="rounded p-0.5 opacity-70 hover:opacity-100"
            aria-label={isEn ? "Dismiss" : "关闭提示"}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Primary Sub-Tabs */}
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-1.5 text-[11.5px]"
        style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface-subtle)" }}
      >
        <div className="flex items-center gap-1">
          {[
            { id: "inbox" as const, icon: Sparkles, zh: `诊断工单 (${proposals.length})`, en: `Inbox (${proposals.length})` },
            { id: "probes" as const, icon: SlidersHorizontal, zh: "探针与静音规则", en: "Probes & Rules" },
            { id: "audit" as const, icon: History, zh: `审计账本 (${auditLog.length})`, en: `Audit (${auditLog.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition"
              style={{
                backgroundColor: tab === t.id ? "var(--tc-accent-bg)" : "transparent",
                color: tab === t.id ? "var(--tc-accent-ink)" : "var(--tc-ink-muted)",
                border: tab === t.id ? "1px solid var(--tc-accent-border)" : "1px solid transparent",
              }}
            >
              <t.icon className="h-3.5 w-3.5" />
              {isEn ? t.en : t.zh}
            </button>
          ))}
        </div>
        <div className="hidden items-center gap-2 text-[10.5px] sm:flex" style={{ color: "var(--tc-ink-muted)" }}>
          <span><code>/</code> {isEn ? "Search" : "搜索"}</span>
          <span><code>j/k</code> {isEn ? "Nav" : "切换"}</span>
          <span><code>Enter</code> {isEn ? "Details" : "详情"}</span>
          <span><code>Esc</code> {isEn ? "Close" : "关闭"}</span>
        </div>
      </div>

      {/* TAB 1: INBOX */}
      {tab === "inbox" && (
        <>
          {/* Filter + Search Toolbar */}
          <div
            className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-[11.5px]"
            style={{ borderColor: "var(--tc-border)" }}
          >
            <div
              className="flex min-w-[180px] flex-1 items-center gap-1.5 rounded-lg border px-2 py-1"
              style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
            >
              <Search className="h-3.5 w-3.5 opacity-60" />
              <input
                ref={searchInputRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isEn ? "Search title, evidence, fingerprint…" : "搜索标题、证据或指纹…"}
                className="w-full bg-transparent text-[11.5px] outline-none"
              />
              {search && (
                <button type="button" onClick={() => setSearch("")} className="opacity-60 hover:opacity-100">
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as EvolutionStatus | "active" | "all")}
              className="rounded-lg border bg-transparent px-2 py-1 text-[11px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              {STATUS_LABELS.map((s) => (
                <option key={s.id} value={s.id} style={{ backgroundColor: "var(--tc-surface-elevated)" }}>
                  {isEn ? s.en : s.zh}
                </option>
              ))}
            </select>

            <select
              value={sevFilter}
              onChange={(e) => setSevFilter(e.target.value as EvolutionSeverity | "all")}
              className="rounded-lg border bg-transparent px-2 py-1 text-[11px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              <option value="all" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>
                {isEn ? "All Sev" : "全部级别"}
              </option>
              <option value="P0" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>P0</option>
              <option value="P1" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>P1</option>
              <option value="P2" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>P2</option>
            </select>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="rounded-lg border bg-transparent px-2 py-1 text-[11px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              <option value="severity" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>
                {isEn ? "Sort: Priority" : "按严重度"}
              </option>
              <option value="recent" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>
                {isEn ? "Sort: Recent" : "按最新时间"}
              </option>
              <option value="occurrences" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>
                {isEn ? "Sort: Frequency" : "按频次"}
              </option>
            </select>
          </div>

          {/* Category Pills + Batch Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-1.5 border-b px-4 py-1.5 text-[11px]"
            style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface-subtle)" }}
          >
            <div className="flex flex-wrap items-center gap-1">
              {CAT_LABELS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCatFilter(c.id)}
                  className="rounded-md px-2 py-0.5 font-medium transition"
                  style={{
                    backgroundColor: catFilter === c.id ? "var(--tc-accent-bg)" : "transparent",
                    color: catFilter === c.id ? "var(--tc-accent-ink)" : "var(--tc-ink-muted)",
                    border: catFilter === c.id ? "1px solid var(--tc-accent-border)" : "1px solid transparent",
                  }}
                >
                  {isEn ? c.en : c.zh}
                </button>
              ))}
            </div>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-blue-500">
                  {isEn ? `${selectedIds.size} selected` : `已选 ${selectedIds.size} 项`}
                </span>
                {onSendToAi && (
                  <button
                    type="button"
                    onClick={handleBatchSendToAi}
                    className="rounded-md bg-blue-600 px-2 py-0.5 text-[10.5px] font-medium text-white"
                  >
                    {isEn ? "Bundle to AI" : "合并派发 AI"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleBatch("resolve")}
                  className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-500"
                >
                  {isEn ? "Resolve" : "批量已修"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatch("ignore")}
                  className="rounded-md border px-2 py-0.5 text-[10.5px]"
                  style={{ borderColor: "var(--tc-border)" }}
                >
                  {isEn ? "Ignore" : "批量忽略"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatch("delete")}
                  className="rounded-md bg-rose-500/15 px-2 py-0.5 text-[10.5px] text-rose-500"
                >
                  {isEn ? "Delete" : "删除"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-[10.5px] opacity-60 hover:opacity-100"
                >
                  {isEn ? "Clear" : "取消"}
                </button>
              </div>
            )}
          </div>

          {/* Proposal List */}
          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4">
            {filtered.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center">
                <CheckCircle2 className="h-9 w-9 text-emerald-500/80" />
                <div className="text-[13px] font-medium">
                  {isEn ? "System healthy — no matching proposals" : "系统运行健康，当前筛选下暂无待处理建议"}
                </div>
                <div className="max-w-md text-[11.5px]" style={{ color: "var(--tc-ink-muted)" }}>
                  {isEn
                    ? "All 6 built-in probes + backend 5xx + Frustration breaker + DreamEngine are standing guard."
                    : "前端 6 路探针、后端 500 守卫、受挫熔断器与 DreamEngine 均在静默守护中。"}
                </div>
              </div>
            ) : (
              filtered.map((item, idx) => {
                const isExpanded = expandedIds.has(item.id);
                const isSelected = selectedIds.has(item.id);
                const isFocused = idx === focusedIdx;
                const srcInfo = sourceBadge(item.source);
                const stInfo = statusBadge(item.status);
                const verifyInfo = sandboxVerifyMap[item.id];
                const isSandboxBusy = sandboxBusyId === item.id;

                return (
                  <div
                    key={item.id}
                    onClick={() => setFocusedIdx(idx)}
                    className={`rounded-xl border p-3.5 transition ${
                      isFocused ? "ring-1 ring-blue-500/50" : ""
                    }`}
                    style={{
                      backgroundColor: "var(--tc-surface)",
                      borderColor: item.status === "regressed" ? "rgba(244,63,94,0.55)" : "var(--tc-border)",
                      opacity: item.status === "ignored" ? 0.58 : 1,
                    }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(item.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label="Select proposal"
                        />
                        <span
                          className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            item.severity === "P0"
                              ? "bg-rose-500/15 text-rose-500"
                              : item.severity === "P1"
                                ? "bg-amber-500/15 text-amber-500"
                                : "bg-sky-500/15 text-sky-500"
                          }`}
                        >
                          {item.severity}
                        </span>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${srcInfo.cls}`}>
                          {isEn ? srcInfo.en : srcInfo.zh}
                        </span>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] ${stInfo.cls}`}>
                          {isEn ? stInfo.en : stInfo.zh}
                          {item.regressionCount && item.regressionCount > 0 ? ` (${item.regressionCount}x)` : ""}
                        </span>
                        {item.rootCause && (
                          <span
                            title={isEn ? item.rootCause.summaryEn : item.rootCause.summaryZh}
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                              ROOT_CAUSE_LABELS[item.rootCause.dimension]?.cls || "bg-slate-500/15 text-slate-400"
                            }`}
                          >
                            {isEn
                              ? ROOT_CAUSE_LABELS[item.rootCause.dimension]?.en
                              : ROOT_CAUSE_LABELS[item.rootCause.dimension]?.zh}{" "}
                            {Math.round(item.rootCause.confidence * 100)}%
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
                          {item.category === "theme" ? (
                            <Palette className="h-3 w-3" />
                          ) : item.category === "perf" ? (
                            <Zap className="h-3 w-3" />
                          ) : item.category === "backend" ? (
                            <Server className="h-3 w-3" />
                          ) : item.category === "memory" ? (
                            <Brain className="h-3 w-3" />
                          ) : item.category === "agent" ? (
                            <ShieldAlert className="h-3 w-3" />
                          ) : item.category === "error" ? (
                            <AlertTriangle className="h-3 w-3" />
                          ) : (
                            <Activity className="h-3 w-3" />
                          )}
                          {item.occurrences}x
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleExpand(item.id)}
                          className="inline-flex items-center gap-1 text-left text-[12.5px] font-semibold hover:underline"
                        >
                          {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          <span>{isEn ? item.titleEn : item.title}</span>
                        </button>
                      </div>
                      <span className="font-mono text-[10px]" style={{ color: "var(--tc-ink-muted)" }}>
                        {new Date(item.updatedAt).toLocaleTimeString()}
                      </span>
                    </div>

                    <div
                      className="mt-2 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] break-all whitespace-pre-wrap"
                      style={{
                        backgroundColor: "var(--tc-surface-subtle)",
                        borderColor: "var(--tc-border)",
                        color: "var(--tc-ink-muted)",
                      }}
                    >
                      {item.evidence}
                    </div>

                    {isExpanded && (
                      <div className="mt-2 space-y-2 text-[11px]">
                        {item.stack && (
                          <div
                            className="max-h-36 overflow-auto rounded-lg border p-2 font-mono text-[10.5px] whitespace-pre-wrap"
                            style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface-subtle)" }}
                          >
                            <div className="mb-1 font-sans text-[10px] font-semibold opacity-70">
                              {isEn ? "Stack Trace (Redacted)" : "调用堆栈（已脱敏）"}
                            </div>
                            {item.stack}
                          </div>
                        )}
                        {item.breadcrumbs && item.breadcrumbs.length > 0 && (
                          <div
                            className="rounded-lg border p-2"
                            style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface-subtle)" }}
                          >
                            <div className="mb-1 text-[10px] font-semibold opacity-70">
                              {isEn ? "Recent User Breadcrumbs" : "最近操作轨迹"}
                            </div>
                            <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                              {item.breadcrumbs.map((b, bi) => (
                                <span key={bi} className="rounded bg-black/10 px-1.5 py-0.5">
                                  {b}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {item.env && (
                          <div className="flex flex-wrap gap-2 font-mono text-[10px] opacity-75">
                            {item.env.skin && <span>skin={item.env.skin}</span>}
                            {item.env.viewport && <span>viewport={item.env.viewport}</span>}
                            {item.env.route && <span>route={item.env.route}</span>}
                            <span>fp={item.fingerprint}</span>
                          </div>
                        )}
                        {item.resolutionNote && (
                          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-500">
                            <strong>{isEn ? "Resolution Note: " : "修复记录："}</strong>
                            {item.resolutionNote}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mt-2 text-[11.5px] leading-relaxed">
                      <span className="font-semibold">{isEn ? "Suggested Fix: " : "优化建议："}</span>
                      {isEn ? item.recommendationEn : item.recommendation}
                    </div>

                    {/* Phase 2: Distilled Defensive Rule / Skill Patch Draft */}
                    {item.distilledPatch && item.distilledPatch.status !== "dismissed" && (
                      <div className="mt-2.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 p-2.5 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium text-cyan-400">
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px]">
                              {item.distilledPatch.target}
                            </span>
                            <span>{item.distilledPatch.title}</span>
                            <span className="font-mono text-[10px] opacity-75">
                              ~+{item.distilledPatch.estimatedTokenDelta} tok
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {item.distilledPatch.status === "draft" ? (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(item.distilledPatch!.diffPreview);
                                    } catch {
                                      // ignore clipboard failure
                                    }
                                    await evolutionProbes.setDistilledPatchStatus(item.id, "applied");
                                    toast.success(
                                      isEn
                                        ? "Patch diff copied & marked applied"
                                        : "已复制防御规则 Diff 并标记为已采纳",
                                    );
                                  }}
                                  className="rounded-md bg-cyan-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-cyan-700"
                                >
                                  {isEn ? "Copy & Apply" : "复制并采纳"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void evolutionProbes.setDistilledPatchStatus(item.id, "dismissed")
                                  }
                                  className="rounded-md border border-cyan-500/30 px-2 py-0.5 text-[10.5px] text-cyan-300 hover:bg-cyan-500/10"
                                >
                                  {isEn ? "Dismiss" : "放弃草案"}
                                </button>
                              </>
                            ) : (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-400">
                                {isEn ? "Applied" : "已采纳"}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="mt-1 text-[10.5px] opacity-80">{item.distilledPatch.rationale}</div>
                        <pre className="mt-1.5 max-h-28 overflow-auto rounded bg-black/25 p-2 font-mono text-[10px] leading-relaxed">
                          {item.distilledPatch.diffPreview}
                        </pre>
                      </div>
                    )}

                    {/* NS-2: Active Worktree Sandbox Bar */}
                    {item.sandboxWorktreeId && (
                      <div
                        className="mt-2.5 rounded-lg border border-violet-500/40 bg-violet-500/10 p-2.5 text-[11px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-violet-400">
                            <GitBranch className="h-3.5 w-3.5" />
                            <span>{item.sandboxBranch || item.sandboxWorktreeId}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSandboxBusy}
                              onClick={() => void handleSandboxVerify(item)}
                              className="inline-flex items-center gap-1 rounded-md bg-violet-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                            >
                              <Play className="h-3 w-3" />
                              {isEn ? "Verify (Typecheck + Diff)" : "沙箱自检"}
                            </button>
                            <button
                              type="button"
                              disabled={isSandboxBusy}
                              onClick={() => void handleSandboxApply(item)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              {isEn ? "Merge & Apply" : "一键合并应用"}
                            </button>
                            <button
                              type="button"
                              disabled={isSandboxBusy}
                              onClick={() => void handleSandboxDiscard(item)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2 py-0.5 text-[10.5px] text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              {isEn ? "Discard" : "丢弃回滚"}
                            </button>
                          </div>
                        </div>
                        {verifyInfo && (
                          <div className="mt-2 space-y-1 font-mono text-[10.5px]">
                            <div className="flex flex-wrap gap-2">
                              <span className={verifyInfo.typecheckPassed ? "text-emerald-400" : "text-rose-400"}>
                                typecheck: {verifyInfo.typecheckPassed ? "PASS" : "FAIL"}
                              </span>
                              <span>
                                files: {verifyInfo.preview.changedFiles.length} · commits: {verifyInfo.preview.aheadCommits}
                              </span>
                              <span className={verifyInfo.preview.hasConflicts ? "text-rose-400" : "text-emerald-400"}>
                                conflicts: {verifyInfo.preview.hasConflicts ? "YES" : "NO"}
                              </span>
                            </div>
                            {verifyInfo.paretoGate && (
                              <div
                                className={`rounded px-2 py-1 text-[10.5px] font-medium ${
                                  verifyInfo.paretoGate.admitted
                                    ? "bg-emerald-500/15 text-emerald-400"
                                    : "bg-rose-500/15 text-rose-400"
                                }`}
                              >
                                {isEn ? verifyInfo.paretoGate.verdictEn : verifyInfo.paretoGate.verdictZh}
                              </div>
                            )}
                            {verifyInfo.preview.diffStat && (
                              <pre className="max-h-24 overflow-auto rounded bg-black/20 p-1.5 text-[10px]">
                                {verifyInfo.preview.diffStat}
                              </pre>
                            )}
                            {!verifyInfo.typecheckPassed && verifyInfo.outputTail && (
                              <pre className="max-h-28 overflow-auto rounded bg-rose-950/40 p-1.5 text-[10px] text-rose-300">
                                {verifyInfo.outputTail}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Action Row */}
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {onSendToAi && (
                        <button
                          type="button"
                          onClick={() => {
                            evolutionProbes.setStatus(item.id, "dispatched", { dispatchedRoomId: activeRoomId });
                            onSendToAi(item.promptForAi);
                            onClose();
                            toast.success(isEn ? "Dispatched fix brief to AI composer" : "已将诊断与修复指令发送到 AI 输入框");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
                        >
                          <Send className="h-3 w-3" />
                          {isEn ? "Send to AI" : "一键交给 AI 修复"}
                        </button>
                      )}

                      {!item.sandboxWorktreeId && (
                        <button
                          type="button"
                          disabled={isSandboxBusy}
                          onClick={() => void handleSandboxCreate(item)}
                          className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-400 hover:bg-violet-500/20 disabled:opacity-50"
                          title={isEn ? "Isolate fix inside a Git worktree sandbox" : "在隔离 Git Worktree 沙箱中安全修复并自检"}
                        >
                          <GitBranch className="h-3 w-3" />
                          {isEn ? "Sandbox Heal" : "沙箱自愈"}
                        </button>
                      )}

                      {(!item.distilledPatch || item.distilledPatch.status === "dismissed") && (
                        <button
                          type="button"
                          onClick={() =>
                            void evolutionProbes.distillProposal(item.id).then((res) => {
                              if (res.ok) toast.success(isEn ? "Defensive rule draft distilled" : "已提炼防御规则草案");
                              else toast.error(res.error || "提炼失败");
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-400 hover:bg-cyan-500/20"
                        >
                          <Sparkles className="h-3 w-3" />
                          {isEn ? "Distill Rule" : "提炼防御规则"}
                        </button>
                      )}

                      {(item.status === "dispatched" || item.status === "resolved" || item.status === "open") && (
                        <button
                          type="button"
                          onClick={() =>
                            void evolutionProbes.verifyProposal(item.id).then((res) => {
                              if (res.passed) toast.success(res.message);
                              else toast.warning(res.message);
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-500 hover:bg-emerald-500/20"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {isEn ? "Verify Fix" : "复检验证"}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(item.promptForAi);
                            toast.success(isEn ? "Copied diagnostic prompt" : "已复制脱敏诊断单");
                          } catch {
                            toast.error(isEn ? "Copy failed" : "复制失败");
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                        style={{ borderColor: "var(--tc-border)" }}
                      >
                        <Copy className="h-3 w-3" />
                        {isEn ? "Copy" : "复制"}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          evolutionProbes.setStatus(item.id, item.status === "ignored" ? "open" : "ignored")
                        }
                        className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px]"
                        style={{ borderColor: "var(--tc-border)", color: "var(--tc-ink-muted)" }}
                      >
                        <EyeOff className="h-3 w-3" />
                        {item.status === "ignored"
                          ? isEn ? "Restore" : "恢复"
                          : isEn ? "Ignore" : "忽略"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {/* TAB 2: PROBES & MUTE RULES */}
      {tab === "probes" && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[12px]">
          <div>
            <div className="mb-2 text-[12.5px] font-semibold">
              {isEn ? "Registered Probe Plugins" : "已注册探针插件开关"}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {evolutionProbes.listProbes().map((probe) => {
                const enabled = config.enabledProbes[probe.id] !== false;
                return (
                  <label
                    key={probe.id}
                    className="flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3"
                    style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
                  >
                    <div>
                      <div className="font-medium">{isEn ? probe.nameEn : probe.name}</div>
                      <div className="mt-0.5 text-[11px]" style={{ color: "var(--tc-ink-muted)" }}>
                        {isEn ? probe.descriptionEn : probe.description}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        void evolutionProbes
                          .updateConfig({
                            enabledProbes: { ...config.enabledProbes, [probe.id]: e.target.checked },
                          })
                          .then(setConfig);
                      }}
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div
            className="grid grid-cols-1 gap-3 rounded-xl border p-3.5 sm:grid-cols-2"
            style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
          >
            <label className="space-y-1">
              <div className="flex justify-between text-[11.5px] font-medium">
                <span>{isEn ? "Long-task Threshold" : "主线程卡顿告警阈值"}</span>
                <span className="font-mono">{config.longTaskThresholdMs}ms</span>
              </div>
              <input
                type="range"
                min={100}
                max={800}
                step={20}
                value={config.longTaskThresholdMs}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((prev) => ({ ...prev, longTaskThresholdMs: val }));
                }}
                onMouseUp={() => void evolutionProbes.updateConfig({ longTaskThresholdMs: config.longTaskThresholdMs })}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-[11.5px] font-medium">
                <span>{isEn ? "Rage-click Threshold" : "狂点触发次数阈值"}</span>
                <span className="font-mono">{config.rageClickThreshold}x</span>
              </div>
              <input
                type="range"
                min={2}
                max={8}
                step={1}
                value={config.rageClickThreshold}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((prev) => ({ ...prev, rageClickThreshold: val }));
                }}
                onMouseUp={() => void evolutionProbes.updateConfig({ rageClickThreshold: config.rageClickThreshold })}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-[11.5px] font-medium">
                <span>{isEn ? "Auto-Dream Idle Interval" : "空闲自动记忆自愈周期（0=关闭）"}</span>
                <span className="font-mono">{config.autoDreamIdleMinutes} min</span>
              </div>
              <input
                type="range"
                min={0}
                max={120}
                step={10}
                value={config.autoDreamIdleMinutes}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setConfig((prev) => ({ ...prev, autoDreamIdleMinutes: val }));
                }}
                onMouseUp={() =>
                  void evolutionProbes.updateConfig({ autoDreamIdleMinutes: config.autoDreamIdleMinutes })
                }
                className="w-full"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11.5px]">
              <span>{isEn ? "Pause perf probes during video/audio playback" : "视频/音频播放期间自动暂停性能探针"}</span>
              <input
                type="checkbox"
                checked={config.pauseDuringMedia}
                onChange={(e) => {
                  void evolutionProbes.updateConfig({ pauseDuringMedia: e.target.checked }).then(setConfig);
                }}
              />
            </label>
          </div>

          {/* Mute Rules */}
          <div className="space-y-2">
            <div className="text-[12.5px] font-semibold">
              {isEn ? "Regex Mute Rules" : "正则静音规则（匹配后自动忽略不上报）"}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <select
                value={newRuleField}
                onChange={(e) => setNewRuleField(e.target.value as EvolutionMuteRule["field"])}
                className="rounded-lg border bg-transparent px-2 py-1 text-[11.5px]"
                style={{ borderColor: "var(--tc-border)" }}
              >
                <option value="any" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>Any</option>
                <option value="fingerprint" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>Fingerprint</option>
                <option value="title" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>Title</option>
                <option value="evidence" style={{ backgroundColor: "var(--tc-surface-elevated)" }}>Evidence</option>
              </select>
              <input
                value={newRulePattern}
                onChange={(e) => setNewRulePattern(e.target.value)}
                placeholder={isEn ? "Regex or keyword (e.g. ResizeObserver)" : "正则或关键词（如 ResizeObserver）"}
                className="min-w-[180px] flex-1 rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
                style={{ borderColor: "var(--tc-border)" }}
              />
              <input
                value={newRuleNote}
                onChange={(e) => setNewRuleNote(e.target.value)}
                placeholder={isEn ? "Note (optional)" : "备注（可选）"}
                className="w-36 rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
                style={{ borderColor: "var(--tc-border)" }}
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newRulePattern.trim()) return;
                  await evolutionProbes.addMuteRule({
                    pattern: newRulePattern.trim(),
                    field: newRuleField,
                    note: newRuleNote.trim() || undefined,
                  });
                  setNewRulePattern("");
                  setNewRuleNote("");
                  setMuteRules(evolutionProbes.getMuteRules());
                  toast.success(isEn ? "Mute rule added" : "已添加静音规则");
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 text-[11.5px] font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" /> {isEn ? "Add" : "添加"}
              </button>
            </div>

            {muteRules.length === 0 ? (
              <div className="rounded-xl border p-3 text-center text-[11px] opacity-65" style={{ borderColor: "var(--tc-border)" }}>
                {isEn ? "No mute rules configured." : "暂无静音规则。"}
              </div>
            ) : (
              <div className="space-y-1.5">
                {muteRules.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border px-3 py-2 text-[11.5px]"
                    style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] text-blue-500">
                        {r.field}
                      </span>
                      <code className="font-mono">{r.pattern}</code>
                      {r.note && <span className="opacity-65">· {r.note}</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void evolutionProbes.removeMuteRule(r.id).then(() => {
                          setMuteRules(evolutionProbes.getMuteRules());
                        })
                      }
                      className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Phase 2: Co-Evolved Regression Guards */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[12.5px] font-semibold">
                {isEn
                  ? `Co-Evolved Regression Guards (${regressionGuards.length})`
                  : `已沉淀回归守卫 (${regressionGuards.length})`}
              </div>
              <span className="text-[10.5px] opacity-65">
                {isEn
                  ? "Auto-minted when proposals are verified; trips immediately on recurrence."
                  : "建议验证通过后自动沉淀；一旦复发立即触发回归告警。"}
              </span>
            </div>
            {regressionGuards.length === 0 ? (
              <div className="rounded-xl border p-3 text-center text-[11px] opacity-65" style={{ borderColor: "var(--tc-border)" }}>
                {isEn
                  ? "No regression guards yet — verify a fixed proposal to auto-mint one."
                  : "暂无回归守卫——在建议箱点击「复检验证」通过后将自动沉淀。"}
              </div>
            ) : (
              <div className="space-y-1.5">
                {regressionGuards.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px]"
                    style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            ROOT_CAUSE_LABELS[g.rootCause]?.cls || "bg-slate-500/15 text-slate-400"
                          }`}
                        >
                          {isEn ? ROOT_CAUSE_LABELS[g.rootCause]?.en : ROOT_CAUSE_LABELS[g.rootCause]?.zh}
                        </span>
                        <span className="truncate font-medium">{g.title}</span>
                        {g.hitCount > 0 && (
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-400">
                            tripped {g.hitCount}x
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] opacity-60">
                        fp={g.fingerprint}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={g.enabled}
                        onChange={(e) => void evolutionProbes.toggleRegressionGuard(g.id, e.target.checked)}
                      />
                      <button
                        type="button"
                        onClick={() => void evolutionProbes.removeRegressionGuard(g.id)}
                        className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT LOG */}
      {tab === "audit" && (
        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-4 text-[11.5px]">
          {auditLog.length === 0 ? (
            <div className="py-12 text-center opacity-65">
              {isEn ? "No self-evolution audit events yet." : "暂无自进化审计记录。"}
            </div>
          ) : (
            auditLog.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                style={{ borderColor: "var(--tc-border)", backgroundColor: "var(--tc-surface)" }}
              >
                <div className="flex items-center gap-2">
                  <span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-500">
                    {entry.action}
                  </span>
                  <span>{entry.detail}</span>
                </div>
                <span className="font-mono text-[10px] opacity-65">
                  {entry.actor} · {new Date(entry.at).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export const EvolutionInboxModal: React.FC<EvolutionInboxModalProps> = (props) => {
  if (!props.open) return null;
  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <div
        className="flex h-[min(86vh,780px)] w-[min(960px,96vw)] flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: "var(--tc-surface-elevated)",
          borderColor: "var(--tc-border)",
          color: "var(--tc-ink)",
        }}
      >
        <EvolutionErrorBoundary isEn={props.isEn}>
          <EvolutionInboxInner {...props} />
        </EvolutionErrorBoundary>
      </div>
    </div>
  );
};
