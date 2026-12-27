import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlarmClock,
  AlertTriangle,
  ArrowUpRight,
  Check,
  GitBranch,
  KeyRound,
  LayoutTemplate,
  Loader2,
  Menu,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  Sparkles,
  Square,
  Webhook,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  type ApprovalDecision,
  type MissionControlSnapshot,
  type VirtualRoom,
} from "../api";
import { useAppPreferences } from "../preferences";
import { AuditLogSubPanel } from "./AuditLogSubPanel";
import { ScopedOpenApiSubPanel } from "./ScopedOpenApiSubPanel";
import { TemplatesSubPanel } from "./TemplatesSubPanel";
import { WebhooksHooksSubPanel } from "./WebhooksHooksSubPanel";
import { WorkflowStudioSubPanel } from "./WorkflowStudioSubPanel";

type MissionControlTab = "overview" | "workflows" | "templates" | "automation" | "openapi" | "audit";

interface MissionControlStageProps {
  rooms?: VirtualRoom[];
  onToggleMobileSidebar: () => void;
  onJumpToRoom: (roomId: string) => void;
  onOpenScheduler: (opts?: { taskId?: string; roomId?: string }) => void;
  onRoomsChanged?: () => Promise<unknown> | void;
}

function formatDuration(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function formatTimeShort(iso: string | null | undefined, isEn: boolean): string {
  if (!iso) return isEn ? "—" : "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isEn ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const MissionControlStage = React.memo(function MissionControlStage({
  rooms = [],
  onToggleMobileSidebar,
  onJumpToRoom,
  onOpenScheduler,
  onRoomsChanged,
}: MissionControlStageProps) {
  const { language } = useAppPreferences();
  const isEn = language === "en";

  const [activeTab, setActiveTab] = useState<MissionControlTab>("overview");
  const [snapshot, setSnapshot] = useState<MissionControlSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAbortAll, setConfirmAbortAll] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSnapshot = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const data = await api.getMissionControlSnapshot();
      setSnapshot(data);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error)?.message || (isEn ? "Failed to load status" : "加载控制台状态失败"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isEn]);

  useEffect(() => {
    void loadSnapshot(true);
  }, [loadSnapshot]);

  useEffect(() => {
    if (!autoPoll) return;
    const timer = window.setInterval(() => {
      void loadSnapshot(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [autoPoll, loadSnapshot]);

  const handleAbortRun = async (runId: string) => {
    setBusyId(`abort:${runId}`);
    try {
      await api.abortRun(runId);
      toast.success(isEn ? "Abort signal sent" : "已发送中止信号");
      await loadSnapshot(true);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Abort failed" : "中止失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleAbortAll = async () => {
    setBusyId("abort-all");
    try {
      const res = await api.missionControlAbortAll();
      setConfirmAbortAll(false);
      toast.success(
        isEn
          ? `Aborted ${res.abortedCount} running turn(s)`
          : `已中止 ${res.abortedCount} 个运行中任务`,
      );
      await loadSnapshot(true);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Abort all failed" : "全部中止失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveApproval = async (requestId: string, decision: ApprovalDecision) => {
    setBusyId(`approval:${requestId}`);
    try {
      await api.resolvePendingApproval(requestId, decision);
      toast.success(
        decision === "deny"
          ? isEn ? "Denied" : "已拒绝"
          : isEn ? "Approved" : "已放行",
      );
      await loadSnapshot(true);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Approval failed" : "审批处理失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleGoal = async (roomId: string, resume: boolean) => {
    setBusyId(`goal:${roomId}`);
    try {
      await api.updateRoomGoal(roomId, {
        autoContinue: resume,
        status: resume ? "active" : "paused",
        ...(resume ? { pauseReason: "" } : { pauseReason: isEn ? "Paused from Mission Control" : "已在任务控制台手动暂停" }),
      });
      toast.success(resume ? (isEn ? "Goal resumed" : "已恢复自动续跑") : isEn ? "Goal paused" : "已暂停自动续跑");
      await Promise.all([loadSnapshot(true), onRoomsChanged?.()]);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Update failed" : "更新目标状态失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleRunTaskNow = async (taskId: string) => {
    setBusyId(`task-run:${taskId}`);
    try {
      const res = await api.runScheduleNow(taskId);
      if (res.started) toast.success(isEn ? "Triggered" : "已立即触发任务");
      else toast.message(res.reason || (isEn ? "Skipped" : "当前未触发"));
      await loadSnapshot(true);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Trigger failed" : "触发失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleTaskStatus = async (taskId: string, status: "active" | "paused") => {
    setBusyId(`task-toggle:${taskId}`);
    try {
      await api.updateSchedule(taskId, { status });
      toast.success(status === "active" ? (isEn ? "Task resumed" : "已启用任务") : isEn ? "Task paused" : "已暂停任务");
      await loadSnapshot(true);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Update failed" : "更新失败"));
    } finally {
      setBusyId(null);
    }
  };

  const s = snapshot?.summary;
  const light = snapshot?.trafficLight;
  const lightColor =
    light?.light === "red"
      ? "bg-rose-50 text-rose-700 border-rose-200"
      : light?.light === "yellow"
        ? "bg-amber-50 text-amber-700 border-amber-200"
        : "bg-emerald-50 text-emerald-700 border-emerald-200";
  const lightLabel =
    light?.light === "red"
      ? isEn ? "Busy (Red)" : "高负载 (红灯)"
      : light?.light === "yellow"
        ? isEn ? "Warm (Yellow)" : "适中 (黄灯)"
        : isEn ? "Healthy (Green)" : "空闲 (绿灯)";

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-50/40">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/70 bg-white px-4 py-3 md:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleMobileSidebar}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 md:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-4.5 w-4.5" />
          </button>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Activity className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold text-slate-900">
              {isEn ? "Mission Control" : "全局任务控制台"}
            </h1>
            <p className="truncate text-[11.5px] text-slate-500">
              {snapshot
                ? `${snapshot.activeModel || "demo"} (${snapshot.activeMode}) · PID ${snapshot.pid} · ${isEn ? "Uptime" : "运行"} ${formatDuration(snapshot.uptimeMs)}`
                : isEn ? "Real-time orchestration & supervision" : "全局实时任务调度、审批、续跑目标与分支谱系"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeTab === "overview" && s && s.runningCount > 0 && (
            confirmAbortAll ? (
              <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
                <span className="text-[11px] font-medium text-rose-700">
                  {isEn ? `Stop all ${s.runningCount}?` : `确认中止全部 ${s.runningCount} 个?`}
                </span>
                <button
                  type="button"
                  disabled={busyId === "abort-all"}
                  onClick={handleAbortAll}
                  className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700"
                >
                  {isEn ? "Confirm" : "确认"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmAbortAll(false)}
                  className="rounded px-1 py-0.5 text-[11px] text-slate-600 hover:bg-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmAbortAll(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11.5px] font-medium text-rose-700 transition hover:bg-rose-100"
              >
                <OctagonX className="h-3.5 w-3.5" />
                <span>{isEn ? "Abort All" : "全部急停"}</span>
              </button>
            )
          )}
          {activeTab === "overview" && (
            <>
              <button
                type="button"
                onClick={() => setAutoPoll((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition ${
                  autoPoll
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {autoPoll ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{autoPoll ? (isEn ? "Live 4s" : "实时 4s") : isEn ? "Paused" : "已暂停刷新"}</span>
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadSnapshot(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">{isEn ? "Refresh" : "刷新"}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Sub-navigation Tabs */}
      <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200/70 bg-white px-4 md:px-6">
        {(
          [
            {
              id: "overview" as const,
              icon: Activity,
              zh: "实时总览",
              en: "Overview",
            },
            {
              id: "workflows" as const,
              icon: GitBranch,
              zh: "可视化剧本",
              en: "Workflow Studio",
            },
            {
              id: "templates" as const,
              icon: LayoutTemplate,
              zh: "剧本与模板库",
              en: "Templates",
            },
            {
              id: "automation" as const,
              icon: Webhook,
              zh: "Webhook 与 Hooks",
              en: "Webhooks & Hooks",
            },
            {
              id: "openapi" as const,
              icon: KeyRound,
              zh: "OpenAPI 出口",
              en: "OpenAPI",
            },
            {
              id: "audit" as const,
              icon: ScrollText,
              zh: "统一审计日志",
              en: "Audit Log",
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-[12.5px] font-medium transition ${
                active ? "text-slate-900" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{isEn ? tab.en : tab.zh}</span>
              {active && (
                <span className="absolute right-2 bottom-0 left-2 h-0.5 rounded-full bg-slate-900" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6 md:py-5">
        {activeTab === "workflows" ? (
          <WorkflowStudioSubPanel
            isEn={isEn}
            rooms={rooms}
            onInstantiated={async (roomId) => {
              await onRoomsChanged?.();
              onJumpToRoom(roomId);
            }}
          />
        ) : activeTab === "templates" ? (
          <TemplatesSubPanel
            isEn={isEn}
            rooms={rooms}
            onInstantiated={async (roomId) => {
              await onRoomsChanged?.();
              onJumpToRoom(roomId);
            }}
          />
        ) : activeTab === "automation" ? (
          <WebhooksHooksSubPanel isEn={isEn} />
        ) : activeTab === "openapi" ? (
          <ScopedOpenApiSubPanel isEn={isEn} rooms={rooms} />
        ) : activeTab === "audit" ? (
          <AuditLogSubPanel isEn={isEn} onJumpToRoom={onJumpToRoom} />
        ) : loading && !snapshot ? (
          <div className="flex h-64 items-center justify-center gap-2 text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-[13px]">{isEn ? "Loading Mission Control…" : "正在加载全局状态…"}</span>
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-5">
            {errorMsg && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[12.5px] text-rose-700">
                {errorMsg}
              </div>
            )}

            {/* KPI Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
                <div className="text-[11px] font-medium text-slate-500">
                  {isEn ? "Active Runs" : "运行中任务"}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-slate-900">{s?.runningCount ?? 0}</span>
                  {(s?.waitingApprovalCount ?? 0) > 0 && (
                    <span className="text-[11px] font-medium text-amber-600">
                      {s!.waitingApprovalCount} {isEn ? "awaiting" : "等审批"}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
                <div className="text-[11px] font-medium text-slate-500">
                  {isEn ? "Decision Inbox" : "待办决策收件箱"}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-amber-600">
                    {s?.decisionInboxCount ?? s?.pendingApprovalCount ?? 0}
                  </span>
                  {(s?.browserHandoffCount ?? 0) > 0 && (
                    <span className="text-[10.5px] font-medium text-violet-600">
                      {s!.browserHandoffCount} {isEn ? "browser" : "浏览器交接"}
                    </span>
                  )}
                  {(s?.cliAccountAlertCount ?? 0) > 0 && (
                    <span className="text-[10.5px] font-medium text-rose-600">
                      {s!.cliAccountAlertCount} {isEn ? "CLI alert" : "账号预警"}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
                <div className="text-[11px] font-medium text-slate-500">
                  {isEn ? "Goal Loops" : "长程续跑目标"}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-slate-900">{s?.goalActiveCount ?? 0}</span>
                  {(s?.goalPausedCount ?? 0) > 0 && (
                    <span className="text-[11px] font-medium text-amber-600">
                      {s!.goalPausedCount} {isEn ? "paused" : "已暂停"}
                    </span>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
                <div className="text-[11px] font-medium text-slate-500">
                  {isEn ? "Schedules" : "定时任务"}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-slate-900">{s?.scheduleActiveCount ?? 0}</span>
                  {(s?.scheduleErrorCount ?? 0) > 0 && (
                    <span className="text-[11px] font-medium text-rose-600">
                      {s!.scheduleErrorCount} {isEn ? "err" : "异常"}
                    </span>
                  )}
                </div>
              </div>

              <div className={`col-span-2 rounded-xl border p-3.5 sm:col-span-1 ${lightColor}`}>
                <div className="text-[11px] font-medium opacity-80">
                  {isEn ? "Host Load" : "宿主机算力灯"}
                </div>
                <div className="mt-1 text-[14px] font-bold">{lightLabel}</div>
                <div className="mt-0.5 text-[10.5px] opacity-80">
                  {light
                    ? `Heavy ${light.heavyUsed}/${light.heavyLimit} · Scan ${light.scanUsed}/${light.scanLimit}`
                    : "—"}
                </div>
              </div>
            </div>

            {/* Unified Decision Inbox: Browser Handoffs & CLI Multi-Account Alerts */}
            {((snapshot?.browserHandoffs?.length ?? 0) > 0 ||
              (snapshot?.cliAccountAlerts?.length ?? 0) > 0) && (
              <section className="rounded-xl border border-amber-300/80 bg-amber-50/70 shadow-xs">
                <div className="flex items-center justify-between border-b border-amber-200/80 px-4 py-2.5">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-amber-950">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                    <span>
                      {isEn
                        ? "Unified Decision Inbox (Browser Co-Driving & CLI Account Pool)"
                        : "统一决策收件箱（内置浏览器人机共驾 & 多账号风控预警）"}
                    </span>
                  </h2>
                  <span className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-900">
                    {(snapshot?.browserHandoffs?.length ?? 0) + (snapshot?.cliAccountAlerts?.length ?? 0)}
                  </span>
                </div>
                <div className="divide-y divide-amber-200/60">
                  {(snapshot?.browserHandoffs || []).map((h) => (
                    <div key={`bh:${h.tabId}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12px]">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium text-amber-950">
                          <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800">
                            {h.reason === "draft"
                              ? isEn ? "Draft Confirm" : "草稿待确认"
                              : h.reason === "payment"
                                ? isEn ? "Payment" : "支付边界"
                                : h.reason === "login"
                                  ? isEn ? "Login" : "需登录"
                                  : h.reason.toUpperCase()}
                          </span>
                          <span className="truncate">{h.roomName || h.tabId}</span>
                          <span className="text-[10.5px] text-amber-700/80">
                            · {formatDuration(h.ageMs)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-amber-900/90">{h.message}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {h.roomId && (
                          <button
                            type="button"
                            onClick={() => onJumpToRoom(h.roomId!)}
                            className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] text-amber-900 hover:bg-amber-100"
                          >
                            {isEn ? "Open Room" : "进入房间"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await fetch("/api/builtin-browser/tab-control", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ tabId: h.tabId, action: "resume" }),
                              });
                              toast.success(isEn ? "Resumed AI control on tab" : "已交还标签页控制权给 AI");
                              await loadSnapshot(true);
                            } catch {
                              toast.error(isEn ? "Resume failed" : "恢复失败");
                            }
                          }}
                          className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-700"
                        >
                          {isEn ? "Done & Resume" : "已完成，继续"}
                        </button>
                      </div>
                    </div>
                  ))}
                  {(snapshot?.cliAccountAlerts || []).map((a) => (
                    <div key={`cli:${a.provider}:${a.accountId}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12px]">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-medium text-amber-950">
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                            {a.provider}
                          </span>
                          <span>{a.label}</span>
                          <span className="text-[11px] text-amber-800">
                            {a.healthStatus === "cooling"
                              ? isEn ? `Cooling ${a.cooldownRemainingSec}s` : `冷却中 ${a.cooldownRemainingSec}s`
                              : a.overSoftHourlyLimit
                                ? isEn ? `1h soft cap (${a.hourlyRequests}/${a.softHourlyLimit})` : `近1h达软上限 (${a.hourlyRequests}/${a.softHourlyLimit})`
                                : a.healthStatus}
                          </span>
                        </div>
                        {a.lastErrorMessage && (
                          <p className="mt-0.5 truncate text-[11px] text-amber-900/80">{a.lastErrorMessage}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Active Runs & Pending Approvals */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Active Runs */}
              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                    <span>{isEn ? "Active Runs" : "活跃运行队列"}</span>
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {snapshot?.activeRuns.length ?? 0}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {!snapshot?.activeRuns.length ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      {isEn ? "No active turns right now." : "当前没有运行中的对话任务"}
                    </div>
                  ) : (
                    snapshot.activeRuns.map((run) => (
                      <div key={run.runId} className="flex items-start justify-between gap-3 px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                run.status === "waiting_approval"
                                  ? "bg-amber-500"
                                  : "animate-pulse bg-emerald-500"
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => onJumpToRoom(run.roomId)}
                              className="truncate text-[12.5px] font-semibold text-slate-900 hover:text-indigo-600"
                            >
                              {run.roomName}
                            </button>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                              {run.source}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-slate-500">
                            {run.userTextPreview || run.model || "—"}
                          </p>
                          <div className="mt-1 text-[10.5px] text-slate-400">
                            {formatDuration(run.elapsedMs)} · {run.stepCount}{" "}
                            {isEn ? "steps" : "步"}
                            {run.model ? ` · ${run.model}` : ""}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onJumpToRoom(run.roomId)}
                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                            title={isEn ? "Open chat" : "进入会话"}
                          >
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `abort:${run.runId}`}
                            onClick={() => void handleAbortRun(run.runId)}
                            className="rounded-md border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100"
                            title={isEn ? "Stop run" : "中止任务"}
                          >
                            <Square className="h-3 w-3 fill-current" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>

              {/* Pending Approvals */}
              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
                    <span>{isEn ? "Pending Approvals" : "待审批队列"}</span>
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {snapshot?.pendingApprovals.length ?? 0}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {!snapshot?.pendingApprovals.length ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      {isEn ? "All clear — no pending approvals." : "当前无待审批的高危操作"}
                    </div>
                  ) : (
                    snapshot.pendingApprovals.map((item) => (
                      <div key={item.requestId} className="space-y-2 px-4 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800">
                                {item.toolName}
                              </span>
                              {item.roomName && (
                                <button
                                  type="button"
                                  onClick={() => item.roomId && onJumpToRoom(item.roomId)}
                                  className="truncate text-[11.5px] text-slate-500 hover:text-indigo-600"
                                >
                                  {item.roomName}
                                </button>
                              )}
                            </div>
                            <p className="mt-1 line-clamp-2 font-mono text-[11px] text-slate-700">
                              {item.command || item.title || item.detail || "—"}
                            </p>
                          </div>
                          <span className="shrink-0 text-[10.5px] text-slate-400">
                            {formatDuration(item.ageMs)}
                          </span>
                        </div>
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === `approval:${item.requestId}`}
                            onClick={() => void handleResolveApproval(item.requestId, "deny")}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            {isEn ? "Deny" : "拒绝"}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `approval:${item.requestId}`}
                            onClick={() => void handleResolveApproval(item.requestId, "allow_once")}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                          >
                            <Check className="h-3 w-3" />
                            <span>{isEn ? "Allow once" : "允许一次"}</span>
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            {/* Goal Loops & Scheduled Tasks */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Autonomous Goals */}
              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <AlertTriangle className="h-3.5 w-3.5 text-indigo-600" />
                    <span>{isEn ? "Autonomous Goal Loops" : "长程自动续跑目标"}</span>
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {snapshot?.goalRooms.length ?? 0}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {!snapshot?.goalRooms.length ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      {isEn ? "No rooms with active or paused auto-continue." : "暂无开启或暂停的自动续跑目标"}
                    </div>
                  ) : (
                    snapshot.goalRooms.map((g) => {
                      const pct = g.maxHops > 0 ? Math.min(100, Math.round((g.hopsUsed / g.maxHops) * 100)) : 0;
                      const isPaused = g.status === "paused";
                      return (
                        <div key={g.roomId} className="space-y-1.5 px-4 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onJumpToRoom(g.roomId)}
                              className="truncate text-[12.5px] font-semibold text-slate-900 hover:text-indigo-600"
                            >
                              {g.name}
                            </button>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  isPaused
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {isPaused ? (isEn ? "Paused" : "已暂停") : isEn ? "Active" : "续跑中"}
                              </span>
                              <button
                                type="button"
                                disabled={busyId === `goal:${g.roomId}`}
                                onClick={() => void handleToggleGoal(g.roomId, isPaused)}
                                className="rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {isPaused ? (isEn ? "Resume" : "恢复") : isEn ? "Pause" : "暂停"}
                              </button>
                            </div>
                          </div>
                          {g.goal && (
                            <p className="truncate text-[11.5px] text-slate-500">{g.goal}</p>
                          )}
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${isPaused ? "bg-amber-500" : "bg-indigo-500"}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-[10.5px] text-slate-400">
                              {g.hopsUsed}/{g.maxHops}
                            </span>
                          </div>
                          {g.pauseReason && (
                            <p className="text-[10.5px] text-amber-700">{g.pauseReason}</p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Scheduled Tasks */}
              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <AlarmClock className="h-3.5 w-3.5 text-sky-600" />
                    <span>{isEn ? "Scheduled Tasks" : "定时任务监控"}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => onOpenScheduler()}
                    className="text-[11px] font-medium text-indigo-600 hover:underline"
                  >
                    {isEn ? "Open Scheduler" : "打开定时面板"}
                  </button>
                </div>
                <div className="divide-y divide-slate-100">
                  {!snapshot?.scheduledTasks.length ? (
                    <div className="px-4 py-8 text-center text-[12px] text-slate-400">
                      {isEn ? "No active or errored schedules." : "暂无启用或异常的定时任务"}
                    </div>
                  ) : (
                    snapshot.scheduledTasks.map((t) => (
                      <div key={t.id} className="flex items-start justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                t.status === "error"
                                  ? "bg-rose-100 text-rose-700"
                                  : t.status === "active"
                                    ? "bg-sky-100 text-sky-700"
                                    : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              {t.status}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenScheduler({ taskId: t.id, roomId: t.roomId })}
                              className="truncate text-[12px] font-medium text-slate-900 hover:text-indigo-600"
                            >
                              {t.title}
                            </button>
                          </div>
                          <div className="mt-0.5 text-[10.5px] text-slate-400">
                            {t.roomName} · {t.kind} · {isEn ? "Next" : "下次"} {formatTimeShort(t.nextRunAt, isEn)}
                          </div>
                          {t.lastError && (
                            <p className="mt-0.5 truncate text-[10.5px] text-rose-600">{t.lastError}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busyId === `task-run:${t.id}`}
                            onClick={() => void handleRunTaskNow(t.id)}
                            className="rounded-md border border-slate-200 px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {isEn ? "Run" : "触发"}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `task-toggle:${t.id}`}
                            onClick={() =>
                              void handleToggleTaskStatus(t.id, t.status === "paused" ? "active" : "paused")
                            }
                            className="rounded-md border border-slate-200 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            {t.status === "paused" ? (isEn ? "Resume" : "启用") : isEn ? "Pause" : "暂停"}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            {/* Fork Lineage & Audit Log */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                    <GitBranch className="h-3.5 w-3.5 text-violet-600" />
                    <span>{isEn ? "Recent Conversation Forks" : "最近会话分叉"}</span>
                  </h2>
                  <span className="text-[11px] text-slate-400">
                    {s?.forkedCount ?? 0}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {!snapshot?.forkedRooms.length ? (
                    <div className="px-4 py-6 text-center text-[12px] text-slate-400">
                      {isEn
                        ? "Fork any message inside a chat to explore branches side by side."
                        : "在会话任意消息悬停点「分叉」，即可无损开启独立分支"}
                    </div>
                  ) : (
                    snapshot.forkedRooms.map((f) => (
                      <div key={f.roomId} className="flex items-center justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onJumpToRoom(f.roomId)}
                            className="truncate text-[12.5px] font-medium text-slate-900 hover:text-indigo-600"
                          >
                            {f.name}
                          </button>
                          <div className="text-[10.5px] text-slate-400">
                            {isEn ? "from" : "分叉自"}{" "}
                            <button
                              type="button"
                              onClick={() => onJumpToRoom(f.sourceRoomId)}
                              className="underline decoration-slate-300 hover:text-slate-700"
                            >
                              {f.sourceRoomName}
                            </button>{" "}
                            · {f.copiedMessageCount} {isEn ? "msgs" : "条"}
                            {f.preferredModel ? ` · ${f.preferredModel}` : ""}
                          </div>
                        </div>
                        <span className="shrink-0 text-[10.5px] text-slate-400">
                          {formatTimeShort(f.forkedAt, isEn)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="rounded-xl border border-slate-200/80 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <h2 className="text-[13px] font-semibold text-slate-900">
                    {isEn ? "Recent Permission Audit" : "最近权限审计"}
                  </h2>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">
                      {snapshot?.recentAudit.length ?? 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("audit")}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
                    >
                      <span>{isEn ? "View all" : "查看全部审计"}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
                  {!snapshot?.recentAudit.length ? (
                    <div className="px-4 py-6 text-center text-[12px] text-slate-400">
                      {isEn ? "No audit entries yet." : "暂无权限审计记录"}
                    </div>
                  ) : (
                    snapshot.recentAudit.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[11.5px]">
                        <div className="min-w-0 truncate">
                          <span
                            className={`mr-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              !entry.allowed
                                ? "bg-rose-100 text-rose-700"
                                : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {entry.decision}
                          </span>
                          <span className="font-mono text-slate-700">{entry.toolName}</span>
                          {entry.title ? (
                            <span className="ml-1.5 text-slate-400">{entry.title}</span>
                          ) : null}
                        </div>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {formatTimeShort(entry.timestamp, isEn)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
