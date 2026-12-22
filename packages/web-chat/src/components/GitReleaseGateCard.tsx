import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileBarChart2,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  XCircle,
} from "lucide-react";
import { BUILTIN_PROMPT_PRESETS, getPresetText } from "../utils/prompt-presets";

interface BenchSummary {
  filePath: string;
  mode: string;
  passed: boolean;
  startedAt: string;
  finishedAt: string;
  rps: number | null;
  errorRate: number | null;
  readP95Ms: number | null;
  nextStepsP95Ms: number | null;
  rssFinalMb: number | null;
  logicProbes: {
    malformedRejected: number | null;
    malformedTotal: number | null;
    roomIsolated: boolean | null;
    langIsolated: boolean | null;
    faultNotCached: boolean | null;
    ok: boolean;
  } | null;
  hasRegression: boolean | null;
  regressionCount: number;
  checksSummary: {
    passed: number;
    failed: number;
    skipped: number;
  };
}

interface GateStepState {
  id: string;
  label: string;
  status: "pending" | "running" | "pass" | "fail" | "cancelled";
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  outputTail: string;
}

interface GateRunState {
  runId: string;
  repoRoot: string;
  mode: "quick" | "full";
  status: "running" | "pass" | "fail" | "cancelled";
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  steps: GateStepState[];
  error?: string;
}

interface GateStatusSnapshot {
  dir: string;
  repoRoot: string;
  capabilities: {
    hasPackageJson: boolean;
    scripts: string[];
    hasLoadBenchScript: boolean;
    hasServerDist: boolean;
    canRunQuick: boolean;
    canRunFull: boolean;
    quickSteps: string[];
    fullSteps: string[];
  };
  baseline: BenchSummary | null;
  latest: BenchSummary | null;
  reports: {
    latestHtmlPath: string | null;
    baselineHtmlPath: string | null;
  };
  run: GateRunState | null;
  activeOtherRepo: string | null;
}

export interface GateHealthSignal {
  failed: boolean;
  hasRegression: boolean;
  running: boolean;
}

interface GitReleaseGateCardProps {
  dir: string;
  branch?: string;
  roomId?: string;
  isEn?: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
  onNotice?: (notice: { kind: "ok" | "err" | "warn"; text: string }) => void;
  onHealthChange?: (signal: GateHealthSignal) => void;
}

function fmtDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function fmtMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  return `${Math.round(ms)}ms`;
}

export function GitReleaseGateCard({
  dir,
  branch,
  roomId,
  isEn = false,
  onOpenArtifact,
  onNotice,
  onHealthChange,
}: GitReleaseGateCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [gate, setGate] = useState<GateStatusSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedLogStepId, setExpandedLogStepId] = useState<string | null>(null);

  const emitHealth = useCallback(
    (snap: GateStatusSnapshot | null) => {
      if (!onHealthChange) return;
      if (!snap) {
        onHealthChange({ failed: false, hasRegression: false, running: false });
        return;
      }
      const running = snap.run?.status === "running";
      const failed = snap.run?.status === "fail" || (snap.latest ? !snap.latest.passed : false);
      const hasRegression = Boolean(snap.latest?.hasRegression);
      onHealthChange({ failed, hasRegression, running });
    },
    [onHealthChange],
  );

  const fetchGateStatus = useCallback(async () => {
    if (!dir) return;
    try {
      const qs = new URLSearchParams({ dir });
      if (roomId) qs.set("roomId", roomId);
      const res = await fetch(`/api/git/gate/status?${qs.toString()}`);
      const data = await res.json();
      if (data.ok && data.gate) {
        const snap = data.gate as GateStatusSnapshot;
        setGate(snap);
        emitHealth(snap);
        const failedStep = snap.run?.steps.find((s) => s.status === "fail");
        if (failedStep) {
          setExpandedLogStepId((prev) => prev || failedStep.id);
        }
      }
    } catch {
      // ignore transient network glitches during polling
    }
  }, [dir, roomId, emitHealth]);

  useEffect(() => {
    void fetchGateStatus();
  }, [fetchGateStatus]);

  useEffect(() => {
    if (gate?.run?.status !== "running") return;
    const timer = window.setInterval(() => {
      void fetchGateStatus();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [gate?.run?.status, fetchGateStatus]);

  const handleRun = async (mode: "quick" | "full") => {
    if (!dir) return;
    setExpanded(true);
    setBusyAction(mode);
    setExpandedLogStepId(null);
    try {
      const res = await fetch("/api/git/gate/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir, mode }),
      });
      const data = await res.json();
      if (data.gate) {
        setGate(data.gate as GateStatusSnapshot);
        emitHealth(data.gate as GateStatusSnapshot);
      }
      if (!res.ok || !data.ok) {
        onNotice?.({ kind: "err", text: data.error || `HTTP ${res.status}` });
      }
    } catch (err) {
      onNotice?.({ kind: "err", text: (err as Error)?.message || "启动门禁失败" });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancel = async () => {
    setBusyAction("cancel");
    try {
      const res = await fetch("/api/git/gate/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir }),
      });
      const data = await res.json();
      if (data.cancelled) {
        onNotice?.({ kind: "warn", text: isEn ? "Cancellation requested." : "已发送取消信号，正在终止当前步骤…" });
      }
      await fetchGateStatus();
    } catch (err) {
      onNotice?.({ kind: "err", text: (err as Error)?.message || "取消门禁失败" });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePromoteBaseline = async () => {
    if (!dir) return;
    setBusyAction("baseline");
    try {
      const res = await fetch("/api/git/gate/baseline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        onNotice?.({ kind: "err", text: data.error || `HTTP ${res.status}` });
        return;
      }
      setGate(data.gate as GateStatusSnapshot);
      emitHealth(data.gate as GateStatusSnapshot);
      onNotice?.({
        kind: "ok",
        text: isEn ? "Latest bench report promoted as baseline." : "已将最新压测报告设为新基线。",
      });
    } catch (err) {
      onNotice?.({ kind: "err", text: (err as Error)?.message || "更新基线失败" });
    } finally {
      setBusyAction(null);
    }
  };

  const openReport = (kind: "latest" | "baseline", forceBrowserTab = false) => {
    if (!dir) return;
    const localPath = kind === "latest" ? gate?.reports.latestHtmlPath : gate?.reports.baselineHtmlPath;
    if (!forceBrowserTab && onOpenArtifact && localPath) {
      onOpenArtifact(
        localPath,
        kind === "latest"
          ? isEn
            ? "Latest Load Report"
            : "最新压测报告"
          : isEn
            ? "Baseline Load Report"
            : "基线压测报告",
      );
      return;
    }
    const qs = new URLSearchParams({ dir, kind });
    window.open(`/api/git/gate/report?${qs.toString()}`, "_blank", "noopener,noreferrer");
  };

  const insertPresetToComposer = (presetId: "gen_pre_release_blast_radius" | "gen_pre_release_go_nogo") => {
    const preset = BUILTIN_PROMPT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const lang = isEn ? "en" : "zh";
    let body = getPresetText(preset, lang);
    const contextLines = [
      isEn ? `Repo: \`${dir}\`` : `仓库：\`${dir}\``,
      branch ? (isEn ? `Branch: \`${branch}\`` : `分支：\`${branch}\``) : "",
    ].filter(Boolean);

    if (presetId === "gen_pre_release_go_nogo" && gate?.latest) {
      const lp = gate.latest.logicProbes;
      const summaryLine = isEn
        ? `Latest bench: mode=${gate.latest.mode} passed=${gate.latest.passed} rps=${gate.latest.rps ?? "n/a"} read.p95=${fmtMs(gate.latest.readP95Ms)} ns.p95=${fmtMs(gate.latest.nextStepsP95Ms)} logicProbes=${lp ? (lp.ok ? "ok" : "fail") : "n/a"} regression=${gate.latest.hasRegression === null ? "no-baseline" : gate.latest.hasRegression ? `yes(${gate.latest.regressionCount})` : "no"}`
        : `最近压测摘要：mode=${gate.latest.mode} passed=${gate.latest.passed} rps=${gate.latest.rps ?? "n/a"} read.p95=${fmtMs(gate.latest.readP95Ms)} ns.p95=${fmtMs(gate.latest.nextStepsP95Ms)} logicProbes=${lp ? (lp.ok ? "ok" : "fail") : "n/a"} 基线对比=${gate.latest.hasRegression === null ? "暂无基线" : gate.latest.hasRegression ? `回归(${gate.latest.regressionCount}项)` : "无回归"}`;
      contextLines.push(summaryLine);
    }

    if (presetId === "gen_pre_release_blast_radius") {
      body = body.replace(
        isEn
          ? "[git tag/commit, default HEAD~1..HEAD or working diff]"
          : "[填写 git tag/commit 或默认 HEAD~1..HEAD / 当前未提交 diff]",
        isEn ? `working diff & HEAD on ${branch || "current branch"}` : `${branch || "当前分支"} 的未提交 diff / HEAD`,
      );
    }

    const text = `[Git Gate Context] ${contextLines.join(" | ")}\n\n${body}`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text } }));
    onNotice?.({
      kind: "ok",
      text: isEn
        ? "Template inserted into chat composer. Review and send manually."
        : "已填入聊天输入框，核对后手动发送即可。",
    });
  };

  const isRunning = gate?.run?.status === "running";
  const latest = gate?.latest ?? null;
  const caps = gate?.capabilities;
  const noScripts = caps && !caps.canRunQuick && !caps.canRunFull;

  const badge = (() => {
    if (isRunning) {
      return {
        cls: "bg-blue-50 text-blue-700",
        label: isEn ? "Running…" : "运行中…",
        icon: <Loader2 className="h-3 w-3 animate-spin" />,
      };
    }
    if (gate?.run?.status === "fail" || (latest && !latest.passed)) {
      return {
        cls: "bg-rose-50 text-rose-700",
        label: isEn ? "Failed" : "未通过",
        icon: <ShieldAlert className="h-3 w-3" />,
      };
    }
    if (latest?.hasRegression) {
      return {
        cls: "bg-amber-50 text-amber-800",
        label: isEn ? `Regression (${latest.regressionCount})` : `回归 ${latest.regressionCount}项`,
        icon: <AlertTriangle className="h-3 w-3" />,
      };
    }
    if (gate?.run?.status === "pass" || latest?.passed) {
      return {
        cls: "bg-emerald-50 text-emerald-700",
        label: isEn ? "Passed" : "已通过",
        icon: <ShieldCheck className="h-3 w-3" />,
      };
    }
    if (noScripts) {
      return {
        cls: "bg-slate-100 text-slate-500",
        label: isEn ? "No scripts" : "仅模板联动",
        icon: null,
      };
    }
    return {
      cls: "bg-slate-100 text-slate-500",
      label: isEn ? "Idle" : "未运行",
      icon: null,
    };
  })();

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white">
      <button
        type="button"
        onClick={() => {
          const next = !expanded;
          setExpanded(next);
          if (next) void fetchGateStatus();
        }}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[11px]"
      >
        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-700">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span className="truncate">{isEn ? "Release Gate" : "发版门禁"}</span>
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-medium ${badge.cls}`}>
            {badge.icon}
            {badge.label}
          </span>
        </span>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        )}
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-slate-100 p-2.5 text-[11px]">
          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {!isRunning ? (
              <>
                <button
                  type="button"
                  disabled={!caps?.canRunQuick || Boolean(busyAction) || Boolean(gate?.activeOtherRepo)}
                  onClick={() => void handleRun("quick")}
                  title={caps?.quickSteps.length ? caps.quickSteps.join(" → ") : undefined}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-slate-900 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-45"
                >
                  {busyAction === "quick" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  <span>{isEn ? "Quick Gate" : "快检"}</span>
                </button>
                <button
                  type="button"
                  disabled={!caps?.canRunFull || Boolean(busyAction) || Boolean(gate?.activeOtherRepo)}
                  onClick={() => void handleRun("full")}
                  title={caps?.fullSteps.length ? caps.fullSteps.join(" → ") : undefined}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-45"
                >
                  {busyAction === "full" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3 w-3" />
                  )}
                  <span>{isEn ? "Full Release Gate" : "全量发版检"}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busyAction === "cancel"}
                onClick={() => void handleCancel()}
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-rose-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Square className="h-3 w-3" />
                <span>{isEn ? "Cancel Running Gate" : "取消当前门禁"}</span>
              </button>
            )}
          </div>

          {gate?.activeOtherRepo && (
            <div className="rounded-lg bg-amber-50 px-2 py-1 text-[10.5px] text-amber-800">
              {isEn
                ? `Another repo is running a gate: ${gate.activeOtherRepo}`
                : `另一仓库正在执行门禁：${gate.activeOtherRepo}`}
            </div>
          )}

          {noScripts && (
            <div className="rounded-lg bg-slate-50 px-2 py-1.5 text-[10.5px] text-slate-500">
              {isEn
                ? "No whitelisted scripts (typecheck / test / build / load-bench) detected in this repo. You can still trigger AI audit templates below."
                : "当前仓库未检测到白名单门禁脚本（typecheck / test / build / load-bench），仍可直接联动下方 AI 审计模板。"}
            </div>
          )}

          {/* Step progress list */}
          {gate?.run && gate.run.steps.length > 0 && (
            <div className="space-y-1 rounded-lg bg-slate-50/80 p-2">
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>
                  {isEn ? `Mode: ${gate.run.mode}` : `模式：${gate.run.mode === "full" ? "全量" : "快检"}`}
                </span>
                <span>{fmtDuration(gate.run.durationMs)}</span>
              </div>
              {gate.run.steps.map((step) => {
                const isLogOpen = expandedLogStepId === step.id;
                return (
                  <div key={step.id} className="rounded-md bg-white px-2 py-1">
                    <button
                      type="button"
                      onClick={() => setExpandedLogStepId(isLogOpen ? null : step.id)}
                      className="flex w-full items-center justify-between gap-2 text-left text-[10.5px]"
                    >
                      <span className="flex min-w-0 items-center gap-1.5 font-mono text-slate-700">
                        {step.status === "pass" && <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600" />}
                        {step.status === "fail" && <XCircle className="h-3 w-3 shrink-0 text-rose-600" />}
                        {step.status === "running" && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-blue-600" />}
                        {step.status === "pending" && <span className="h-2 w-2 shrink-0 rounded-full bg-slate-300" />}
                        {step.status === "cancelled" && <AlertTriangle className="h-3 w-3 shrink-0 text-amber-500" />}
                        <span className="truncate">{step.label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {step.durationMs !== null ? fmtDuration(step.durationMs) : step.status}
                      </span>
                    </button>
                    {isLogOpen && step.outputTail && (
                      <pre className="mt-1.5 max-h-32 overflow-auto rounded bg-slate-900 p-2 font-mono text-[9.5px] leading-relaxed text-slate-100 whitespace-pre-wrap break-all">
                        {step.outputTail}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Latest bench metrics summary */}
          {latest && (
            <div className="space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/50 p-2">
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">RPS</span>
                  <span className="font-mono font-medium text-slate-800">{latest.rps ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{isEn ? "Error" : "错误率"}</span>
                  <span className="font-mono font-medium text-slate-800">
                    {latest.errorRate !== null ? `${(latest.errorRate * 100).toFixed(2)}%` : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Read P95</span>
                  <span className="font-mono font-medium text-slate-800">{fmtMs(latest.readP95Ms)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">NS P95</span>
                  <span className="font-mono font-medium text-slate-800">{fmtMs(latest.nextStepsP95Ms)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{isEn ? "Probes" : "逻辑探针"}</span>
                  <span
                    className={`font-mono font-medium ${
                      latest.logicProbes?.ok
                        ? "text-emerald-700"
                        : latest.logicProbes
                          ? "text-rose-600"
                          : "text-slate-400"
                    }`}
                  >
                    {latest.logicProbes ? (latest.logicProbes.ok ? "OK" : "FAIL") : "—"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{isEn ? "Baseline" : "基线对比"}</span>
                  <span
                    className={`font-mono font-medium ${
                      latest.hasRegression === null
                        ? "text-slate-400"
                        : latest.hasRegression
                          ? "text-amber-700"
                          : "text-emerald-700"
                    }`}
                  >
                    {latest.hasRegression === null
                      ? isEn
                        ? "None"
                        : "未设置"
                      : latest.hasRegression
                        ? isEn
                          ? `-${latest.regressionCount}`
                          : `回归(${latest.regressionCount})`
                        : isEn
                          ? "Clean"
                          : "无回归"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={!latest.passed || isRunning || busyAction === "baseline"}
                  onClick={() => void handlePromoteBaseline()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                >
                  <BookmarkCheck className="h-3 w-3 text-emerald-600" />
                  <span>{isEn ? "Set Baseline" : "设为基线"}</span>
                </button>
                {gate?.reports.latestHtmlPath && (
                  <div className="inline-flex overflow-hidden rounded-md border border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => openReport("latest", false)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-blue-700 hover:bg-blue-50"
                    >
                      <FileBarChart2 className="h-3 w-3" />
                      <span>{isEn ? "Latest Report" : "最新报告"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openReport("latest", true)}
                      title={isEn ? "Open in browser tab" : "在浏览器标签页打开"}
                      className="border-l border-slate-200 px-1.5 py-1 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                    >
                      <ExternalLink className="h-2.5 w-2.5" />
                    </button>
                  </div>
                )}
                {gate?.reports.baselineHtmlPath && (
                  <button
                    type="button"
                    onClick={() => openReport("baseline", false)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <FileBarChart2 className="h-3 w-3" />
                    <span>{isEn ? "Baseline" : "基线报告"}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Template A / C quick links */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => insertPresetToComposer("gen_pre_release_blast_radius")}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-violet-200 bg-violet-50/70 px-2 py-1 text-[10.5px] font-medium text-violet-800 hover:bg-violet-100"
            >
              <span>{isEn ? "Audit Diff (A)" : "审计改动（模板A）"}</span>
            </button>
            <button
              type="button"
              onClick={() => insertPresetToComposer("gen_pre_release_go_nogo")}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2 py-1 text-[10.5px] font-medium text-blue-800 hover:bg-blue-100"
            >
              <span>{isEn ? "Go/No-Go (C)" : "综合验真（模板C）"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
