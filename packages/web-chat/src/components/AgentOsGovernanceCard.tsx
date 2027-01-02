import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Check,
  GitBranch,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

interface BudgetSnapshot {
  dateKey: string;
  dailyBudgetTokens: number;
  usedTokens: number;
  remainingTokens: number;
  deterministicOnly: boolean;
  exhausted: boolean;
}

interface GuardianConfig {
  autoAllowL1WithSnapshot: boolean;
  enableScopedLeases: boolean;
  enableMicroTokenExplainer: boolean;
}

interface VaultRule {
  id: string;
  domain: string;
  label: string;
  pattern: string;
  onRead: string;
  onWrite: string;
  kernelBaseline: boolean;
}

interface DreamPatch {
  id: string;
  kind: string;
  deterministic: boolean;
  confidence: number;
  summary: string;
  evidence: string;
  status: string;
}

interface DreamSnapshot {
  id: string;
  createdAt: string;
  appliedPatchIds: string[];
  rolledBackAt?: string;
}

interface KairosSensor {
  id: string;
  name: string;
  kind: "git_status" | "fs_hash" | "port_health";
  target: string;
  enabled: boolean;
  lastStatusSummary?: string;
}

interface WorktreeRecord {
  id: string;
  runId: string;
  member: string;
  branchName: string;
  status: string;
  nodeModulesLinked: boolean;
}

const BUDGET_PRESETS = [
  { labelZh: "纯 0-Token (0)", labelEn: "0-Token Only", value: 0 },
  { labelZh: "20k / 天", labelEn: "20k / day", value: 20_000 },
  { labelZh: "50k / 天（推荐）", labelEn: "50k (Rec)", value: 50_000 },
  { labelZh: "150k / 天", labelEn: "150k / day", value: 150_000 },
];

export const AgentOsGovernanceCard: React.FC<{ isZh: boolean }> = ({ isZh }) => {
  const [tab, setTab] = useState<"guardian" | "dream" | "kairos" | "worktrees">("guardian");
  const [loading, setLoading] = useState(false);

  const [budget, setBudget] = useState<BudgetSnapshot | null>(null);
  const [guardianCfg, setGuardianCfg] = useState<GuardianConfig | null>(null);
  const [kernelRules, setKernelRules] = useState<VaultRule[]>([]);
  const [customRules, setCustomRules] = useState<VaultRule[]>([]);
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleLabel, setNewRuleLabel] = useState("");

  const [dreamPending, setDreamPending] = useState<DreamPatch[]>([]);
  const [dreamSnapshots, setDreamSnapshots] = useState<DreamSnapshot[]>([]);
  const [dreamSummary, setDreamSummary] = useState<string>("");
  const [dreamAutoDet, setDreamAutoDet] = useState(true);
  const [dreamRunning, setDreamRunning] = useState(false);

  const [sensors, setSensors] = useState<KairosSensor[]>([]);
  const [newSensorName, setNewSensorName] = useState("");
  const [newSensorKind, setNewSensorKind] = useState<"git_status" | "fs_hash" | "port_health">("port_health");
  const [newSensorTarget, setNewSensorTarget] = useState("127.0.0.1:3000");

  const [worktrees, setWorktrees] = useState<WorktreeRecord[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, dRes, kRes, wRes] = await Promise.all([
        fetch("/api/agent-os/guardian").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/agent-os/dream").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/agent-os/kairos").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/agent-os/worktrees").then((r) => (r.ok ? r.json() : null)),
      ]);
      if (gRes) {
        setGuardianCfg(gRes.config);
        setBudget(gRes.budget);
        setKernelRules(gRes.vault?.kernelRules || []);
        setCustomRules(gRes.vault?.customRules || []);
      }
      if (dRes) {
        setDreamPending(dRes.pendingPatches || []);
        setDreamSnapshots(dRes.snapshots || []);
        setDreamAutoDet(Boolean(dRes.config?.autoApplyDeterministic ?? true));
        setDreamSummary(dRes.lastRun?.summary || "");
      }
      if (kRes) {
        setSensors(kRes.sensors || []);
      }
      if (wRes) {
        setWorktrees(wRes.worktrees || []);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateBudget = async (dailyBudgetTokens: number) => {
    const res = await fetch("/api/agent-os/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dailyBudgetTokens }),
    });
    if (res.ok) {
      setBudget(await res.json());
      toast.success(isZh ? "后台微预算已更新" : "Sidecar budget updated");
    }
  };

  const toggleGuardianL1 = async () => {
    if (!guardianCfg) return;
    const next = !guardianCfg.autoAllowL1WithSnapshot;
    const res = await fetch("/api/agent-os/guardian/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoAllowL1WithSnapshot: next }),
    });
    if (res.ok) {
      setGuardianCfg(await res.json());
      toast.success(
        next
          ? isZh
            ? "已开启 L1 工作区源码编辑自动放行（前置快照可撤回）"
            : "L1 auto-allow with snapshot enabled"
          : isZh
            ? "已切回 L1 每次弹窗确认"
            : "L1 set to ask every time",
      );
    }
  };

  const addCustomVaultRule = async () => {
    if (!newRulePattern.trim()) return;
    const res = await fetch("/api/agent-os/vault/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: newRuleLabel.trim() || newRulePattern.trim(),
        pattern: newRulePattern.trim(),
        onRead: "hard_gate",
        onWrite: "deny",
      }),
    });
    if (res.ok) {
      setNewRulePattern("");
      setNewRuleLabel("");
      toast.success(isZh ? "已追加自定义金库规则" : "Custom vault rule added");
      void loadAll();
    }
  };

  const removeCustomVaultRule = async (id: string) => {
    await fetch(`/api/agent-os/vault/rules/${encodeURIComponent(id)}`, { method: "DELETE" });
    void loadAll();
  };

  const runDreamNow = async () => {
    if (dreamRunning) return;
    setDreamRunning(true);
    try {
      const res = await fetch("/api/agent-os/dream/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.summary) setDreamSummary(String(data.summary));
        toast.success(data.summary || (isZh ? "记忆整理完成" : "Dream consolidation complete"));
        void loadAll();
      } else {
        toast.error(data.error || (isZh ? "整理失败" : "Dream run failed"));
      }
    } catch (e) {
      toast.error((e as Error)?.message || (isZh ? "整理失败" : "Dream run failed"));
    } finally {
      setDreamRunning(false);
    }
  };

  const handleDreamPatch = async (id: string, action: "accept" | "reject" | "pin") => {
    const url =
      action === "accept"
        ? `/api/agent-os/dream/patches/${encodeURIComponent(id)}/accept`
        : `/api/agent-os/dream/patches/${encodeURIComponent(id)}/reject`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === "pin" ? { pin: true } : {}),
    });
    if (res.ok) {
      toast.success(isZh ? "已处理 Dream Diff 条目" : "Dream patch resolved");
      void loadAll();
    }
  };

  const rollbackDreamSnapshot = async (id: string) => {
    const res = await fetch(`/api/agent-os/dream/snapshots/${encodeURIComponent(id)}/rollback`, {
      method: "POST",
    });
    if (res.ok) {
      toast.success(isZh ? "已原子回滚至整理前快照" : "Rolled back snapshot");
      void loadAll();
    }
  };

  const addSensor = async () => {
    if (!newSensorTarget.trim()) return;
    const res = await fetch("/api/agent-os/kairos/sensors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newSensorName.trim() || newSensorTarget.trim(),
        kind: newSensorKind,
        target: newSensorTarget.trim(),
      }),
    });
    if (res.ok) {
      setNewSensorName("");
      toast.success(isZh ? "已添加零 Token 传感器" : "Zero-token sensor added");
      void loadAll();
    }
  };

  const pollKairos = async () => {
    const res = await fetch("/api/agent-os/kairos/poll", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      toast.success(
        isZh
          ? `巡检完成：检查 ${data.checked} 个传感器，发现 ${data.deltas?.length || 0} 条真实变动`
          : `Polled ${data.checked} sensors, ${data.deltas?.length || 0} deltas`,
      );
      void loadAll();
    }
  };

  const pruneWorktrees = async () => {
    const res = await fetch("/api/agent-os/worktrees/prune", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = await res.json();
      toast.success(isZh ? `已清理 ${data.pruned} 个孤儿 Worktree` : `Pruned ${data.pruned} worktrees`);
      void loadAll();
    }
  };

  return (
    <section
      className="mt-4 rounded-2xl border p-4"
      style={{
        backgroundColor: "var(--tc-surface-elevated)",
        borderColor: "var(--tc-border)",
        color: "var(--tc-ink)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--tc-border)" }}>
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-amber-500" />
          <h3 className="text-[13.5px] font-semibold">
            {isZh ? "Agent OS 100X 内核治理中心" : "Agent OS 100X Kernel Governance"}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] opacity-80 hover:opacity-100"
          style={{ borderColor: "var(--tc-border)" }}
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          {isZh ? "刷新" : "Refresh"}
        </button>
      </div>

      {/* Tabs */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {(
          [
            { id: "guardian", icon: Shield, zh: "Guardian & 金库", en: "Guardian & Vault" },
            { id: "dream", icon: Sparkles, zh: `Dream 记忆 (${dreamPending.length})`, en: `Dream (${dreamPending.length})` },
            { id: "kairos", icon: Activity, zh: `KAIROS 传感 (${sensors.length})`, en: `KAIROS (${sensors.length})` },
            { id: "worktrees", icon: GitBranch, zh: `Worktree 沙箱 (${worktrees.filter((w) => w.status === "active").length})`, en: `Worktrees` },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                active ? "bg-blue-500/15 text-blue-500" : "opacity-75 hover:opacity-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {isZh ? item.zh : item.en}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Guardian & Vault & Sidecar Budget */}
      {tab === "guardian" && (
        <div className="mt-3 space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: "var(--tc-border)" }}>
            <div>
              <div className="font-medium">
                {isZh ? "L1 工作区普通源码编辑自动放行（前置自动快照）" : "Auto-allow L1 workspace edits with snapshot"}
              </div>
              <div className="text-[11px] opacity-70">
                {isZh
                  ? "推荐开启：修改工作区内源码前自动落盘 file-rewind 快照，零弹窗打扰且随时一键撤回。"
                  : "Recommended: captures pre-image snapshot before edits; one-click undoable."}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void toggleGuardianL1()}
              className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ${
                guardianCfg?.autoAllowL1WithSnapshot
                  ? "bg-emerald-500/15 text-emerald-500"
                  : "bg-slate-500/15 opacity-80"
              }`}
            >
              {guardianCfg?.autoAllowL1WithSnapshot ? (isZh ? "已开启" : "Enabled") : (isZh ? "已关闭" : "Off")}
            </button>
          </div>

          {/* Sidecar Micro-Budget */}
          <div className="rounded-xl border p-3" style={{ borderColor: "var(--tc-border)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium">
                {isZh ? "后台微预算护栏（Sidecar Token Cap）" : "Daily Sidecar Token Budget"}
              </div>
              {budget && (
                <span className="text-[11px] opacity-75">
                  {isZh
                    ? `今日已用 ${budget.usedTokens.toLocaleString()} / ${budget.dailyBudgetTokens.toLocaleString()} tokens`
                    : `${budget.usedTokens.toLocaleString()} / ${budget.dailyBudgetTokens.toLocaleString()} tokens used`}
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {BUDGET_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => void updateBudget(p.value)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                    budget?.dailyBudgetTokens === p.value
                      ? "border-blue-500 bg-blue-500/15 text-blue-500 font-medium"
                      : "opacity-75 hover:opacity-100"
                  }`}
                  style={{ borderColor: budget?.dailyBudgetTokens === p.value ? undefined : "var(--tc-border)" }}
                >
                  {isZh ? p.labelZh : p.labelEn}
                </button>
              ))}
            </div>
          </div>

          {/* Protected Host Vault */}
          <div className="rounded-xl border p-3" style={{ borderColor: "var(--tc-border)" }}>
            <div className="flex items-center gap-1.5 font-medium">
              <Lock className="h-3.5 w-3.5 text-rose-500" />
              {isZh
                ? `宿主硬保护金库（${kernelRules.length} 条内核不可降级红线 + ${customRules.length} 条自定义）`
                : `Protected Host Vault (${kernelRules.length} kernel + ${customRules.length} custom)`}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <input
                value={newRulePattern}
                onChange={(e) => setNewRulePattern(e.target.value)}
                placeholder={isZh ? "追加保护模式，如 **/secrets/*.yaml" : "Glob pattern e.g. **/secrets/*.yaml"}
                className="min-w-[180px] flex-1 rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
                style={{ borderColor: "var(--tc-border)" }}
              />
              <input
                value={newRuleLabel}
                onChange={(e) => setNewRuleLabel(e.target.value)}
                placeholder={isZh ? "说明（可选）" : "Label (optional)"}
                className="w-[140px] rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
                style={{ borderColor: "var(--tc-border)" }}
              />
              <button
                type="button"
                onClick={() => void addCustomVaultRule()}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-500 px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-blue-600"
              >
                <Plus className="h-3 w-3" />
                {isZh ? "追加" : "Add"}
              </button>
            </div>
            {customRules.length > 0 && (
              <div className="mt-2 space-y-1">
                {customRules.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-lg border px-2.5 py-1 text-[11px]" style={{ borderColor: "var(--tc-border)" }}>
                    <span>
                      <b>{r.label}</b> <code className="opacity-70">{r.pattern}</code>
                    </span>
                    <button type="button" onClick={() => void removeCustomVaultRule(r.id)} className="text-rose-500 hover:opacity-80">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: DreamEngine Diff Inbox */}
      {tab === "dream" && (
        <div className="mt-3 space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11.5px] opacity-80">
              {dreamSummary ||
                (isZh
                  ? `半自动人机共驾：纯确定性清理自动执行并保留快照（${dreamAutoDet ? "开" : "关"}），语义改写进收件箱确认。`
                  : "Semi-auto co-driving: deterministic cleanups auto-apply with snapshot; semantic diffs await review.")}
            </div>
            <button
              type="button"
              disabled={dreamRunning}
              onClick={() => void runDreamNow()}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-500 px-3 py-1.5 text-[11.5px] font-medium text-white hover:bg-blue-600 disabled:opacity-60"
            >
              <Sparkles className={`h-3.5 w-3.5 ${dreamRunning ? "animate-pulse" : ""}`} />
              {dreamRunning ? (isZh ? "自愈中…" : "Running…") : isZh ? "立即执行记忆自愈" : "Run Dream Now"}
            </button>
          </div>

          {dreamPending.length === 0 ? (
            <div className="rounded-xl border p-3 text-center text-[11.5px] opacity-70" style={{ borderColor: "var(--tc-border)" }}>
              {isZh ? "Dream Diff 收件箱暂无待确认的语义改写条目。" : "No pending semantic patches in Dream Diff Inbox."}
            </div>
          ) : (
            <div className="space-y-2">
              {dreamPending.map((p) => (
                <div key={p.id} className="rounded-xl border p-3" style={{ borderColor: "var(--tc-border)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium">{p.summary}</div>
                      <div className="mt-0.5 text-[11px] opacity-70">{p.evidence}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleDreamPatch(p.id, "accept")}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-500"
                      >
                        <Check className="h-3 w-3" /> {isZh ? "采纳" : "Accept"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDreamPatch(p.id, "pin")}
                        className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[11px] text-amber-500"
                      >
                        {isZh ? "拒绝并锁定" : "Pin"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDreamPatch(p.id, "reject")}
                        className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-1 text-[11px] text-rose-500"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {dreamSnapshots.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium opacity-75">{isZh ? "最近原子快照（支持一键回滚）" : "Recent Atomic Snapshots"}</div>
              {dreamSnapshots.slice(-3).reverse().map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px]" style={{ borderColor: "var(--tc-border)" }}>
                  <span>
                    <code>{s.id}</code> · {s.appliedPatchIds.length} patches
                    {s.rolledBackAt ? (isZh ? "（已回滚）" : " (rolled back)") : ""}
                  </span>
                  {!s.rolledBackAt && (
                    <button
                      type="button"
                      onClick={() => void rollbackDreamSnapshot(s.id)}
                      className="inline-flex items-center gap-1 text-blue-500 hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" /> {isZh ? "时光倒流" : "Rollback"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: KAIROS Zero-Token Sensors */}
      {tab === "kairos" && (
        <div className="mt-3 space-y-3 text-[12px]">
          <div className="flex flex-wrap gap-1.5">
            <select
              value={newSensorKind}
              onChange={(e) => setNewSensorKind(e.target.value as KairosSensor["kind"])}
              className="rounded-lg border bg-transparent px-2 py-1 text-[11.5px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              <option value="port_health">{isZh ? "本地端口健康" : "Port Health"}</option>
              <option value="git_status">{isZh ? "Git 仓库状态" : "Git Status"}</option>
              <option value="fs_hash">{isZh ? "文件/目录哈希" : "FS Hash"}</option>
            </select>
            <input
              value={newSensorTarget}
              onChange={(e) => setNewSensorTarget(e.target.value)}
              placeholder="127.0.0.1:3000 or path"
              className="min-w-[160px] flex-1 rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
              style={{ borderColor: "var(--tc-border)" }}
            />
            <input
              value={newSensorName}
              onChange={(e) => setNewSensorName(e.target.value)}
              placeholder={isZh ? "名称" : "Name"}
              className="w-[120px] rounded-lg border bg-transparent px-2.5 py-1 text-[11.5px]"
              style={{ borderColor: "var(--tc-border)" }}
            />
            <button
              type="button"
              onClick={() => void addSensor()}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-500 px-2.5 py-1 text-[11.5px] font-medium text-white"
            >
              <Plus className="h-3 w-3" /> {isZh ? "添加" : "Add"}
            </button>
            <button
              type="button"
              onClick={() => void pollKairos()}
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              <Activity className="h-3 w-3" /> {isZh ? "立即巡检 (0-Token)" : "Poll Now"}
            </button>
          </div>
          {sensors.length > 0 && (
            <div className="space-y-1">
              {sensors.map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px]" style={{ borderColor: "var(--tc-border)" }}>
                  <span>
                    <b>{s.name}</b> <span className="opacity-65">[{s.kind}] {s.lastStatusSummary || s.target}</span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/agent-os/kairos/sensors/${encodeURIComponent(s.id)}`, { method: "DELETE" });
                      void loadAll();
                    }}
                    className="text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Worktree Swarm Sandbox */}
      {tab === "worktrees" && (
        <div className="mt-3 space-y-2 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] opacity-75">
              {isZh ? "托管隔离 Worktree 池（零冲突并行开发 + 一键合并/清理）" : "Managed Git Worktree Pool"}
            </span>
            <button
              type="button"
              onClick={() => void pruneWorktrees()}
              className="rounded-lg border px-2.5 py-1 text-[11px]"
              style={{ borderColor: "var(--tc-border)" }}
            >
              {isZh ? "清理孤儿沙箱 (GC)" : "Prune Orphans"}
            </button>
          </div>
          {worktrees.length === 0 ? (
            <div className="rounded-xl border p-3 text-center text-[11.5px] opacity-70" style={{ borderColor: "var(--tc-border)" }}>
              {isZh ? "当前无托管 Worktree 沙箱。" : "No managed worktrees."}
            </div>
          ) : (
            worktrees.map((w) => (
              <div key={w.id} className="flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px]" style={{ borderColor: "var(--tc-border)" }}>
                <span>
                  <b>{w.member}</b> · <code>{w.branchName}</code> ({w.status})
                </span>
                {w.status === "active" && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await fetch(`/api/agent-os/worktrees/${encodeURIComponent(w.id)}/apply`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ squash: false }),
                        });
                        const d = await r.json();
                        if (d.ok) toast.success(d.message);
                        else toast.error(d.message);
                        void loadAll();
                      }}
                      className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-emerald-500"
                    >
                      {isZh ? "合并" : "Merge"}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/agent-os/worktrees/${encodeURIComponent(w.id)}/discard`, { method: "POST" });
                        void loadAll();
                      }}
                      className="rounded-md bg-rose-500/15 px-2 py-0.5 text-rose-500"
                    >
                      {isZh ? "丢弃" : "Discard"}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
};
