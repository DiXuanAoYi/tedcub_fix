import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  Loader2,
  RefreshCw,
  ScrollText,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  api,
  type UnifiedAuditCategory,
  type UnifiedAuditOutcome,
  type UnifiedAuditResponse,
} from "../api";

interface AuditLogSubPanelProps {
  isEn: boolean;
  onJumpToRoom: (roomId: string) => void;
}

const CATEGORY_TABS: { value: UnifiedAuditCategory | "all"; zh: string; en: string }[] = [
  { value: "all", zh: "全部", en: "All" },
  { value: "auth", zh: "权限审批", en: "Auth" },
  { value: "browser", zh: "内置浏览器", en: "Browser" },
  { value: "turn", zh: "回合执行", en: "Turn" },
  { value: "webhook", zh: "Webhook", en: "Webhook" },
  { value: "hook", zh: "Hooks", en: "Hooks" },
  { value: "template", zh: "模板库", en: "Templates" },
  { value: "plugin", zh: "本地插件", en: "Plugins" },
  { value: "openapi", zh: "OpenAPI", en: "OpenAPI" },
  { value: "workflow", zh: "工作流剧本", en: "Workflows" },
  { value: "system", zh: "系统", en: "System" },
];

const OUTCOME_OPTIONS: { value: UnifiedAuditOutcome | "all"; zh: string; en: string }[] = [
  { value: "all", zh: "全部结果", en: "All outcomes" },
  { value: "allow", zh: "放行", en: "Allow" },
  { value: "deny", zh: "拦截", en: "Deny" },
  { value: "ok", zh: "成功", en: "OK" },
  { value: "error", zh: "失败", en: "Error" },
  { value: "info", zh: "信息", en: "Info" },
];

function outcomeBadgeClass(outcome: UnifiedAuditOutcome): string {
  switch (outcome) {
    case "deny":
    case "error":
      return "bg-rose-100 text-rose-700";
    case "allow":
    case "ok":
      return "bg-emerald-50 text-emerald-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

function categoryBadgeClass(category: UnifiedAuditCategory): string {
  switch (category) {
    case "auth":
      return "bg-amber-50 text-amber-700";
    case "browser":
      return "bg-sky-50 text-sky-700";
    case "webhook":
      return "bg-indigo-50 text-indigo-700";
    case "hook":
      return "bg-emerald-50 text-emerald-700";
    case "template":
      return "bg-violet-50 text-violet-700";
    case "plugin":
      return "bg-teal-50 text-teal-700";
    case "openapi":
      return "bg-cyan-50 text-cyan-700";
    case "workflow":
      return "bg-blue-50 text-blue-700";
    case "turn":
      return "bg-slate-100 text-slate-700";
    default:
      return "bg-slate-100 text-slate-500";
  }
}

function formatTime(iso: string, isEn: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(isEn ? "en-US" : "zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const AuditLogSubPanel = React.memo(function AuditLogSubPanel({
  isEn,
  onJumpToRoom,
}: AuditLogSubPanelProps) {
  const [data, setData] = useState<UnifiedAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<UnifiedAuditCategory | "all">("all");
  const [outcome, setOutcome] = useState<UnifiedAuditOutcome | "all">("all");
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getUnifiedAuditLogs({
        category: category === "all" ? undefined : category,
        outcome: outcome === "all" ? undefined : outcome,
        q: query.trim() || undefined,
        limit: 200,
      });
      setData(res);
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Failed to load audit logs" : "加载审计日志失败"));
    } finally {
      setLoading(false);
    }
  }, [category, outcome, query, isEn]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, query ? 200 : 0);
    return () => window.clearTimeout(timer);
  }, [loadLogs, query]);

  const handleClear = async () => {
    setClearing(true);
    try {
      await api.clearCustomAuditLogs();
      setConfirmClear(false);
      toast.success(isEn ? "Custom audit stream cleared" : "已清空自定义审计记录");
      await loadLogs();
    } catch (err) {
      toast.error((err as Error)?.message || (isEn ? "Clear failed" : "清空失败"));
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-xs">
        <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isEn ? "Search action, title, detail, room…" : "搜索动作、标题、详情、会话…"}
            className="w-full bg-transparent text-[12.5px] text-slate-800 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="text-slate-400 hover:text-slate-600">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as UnifiedAuditOutcome | "all")}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] text-slate-700"
          >
            {OUTCOME_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {isEn ? opt.en : opt.zh}
              </option>
            ))}
          </select>

          {confirmClear ? (
            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1">
              <span className="text-[11px] font-medium text-rose-700">
                {isEn ? "Clear custom logs?" : "确认清空?"}
              </span>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleClear()}
                className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-700"
              >
                {isEn ? "Yes" : "确认"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="text-slate-500 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-600"
              title={isEn ? "Clear custom audit log (auth/browser entries remain read-only)" : "清空自定义审计流（权限/浏览器记录不受影响）"}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{isEn ? "Clear" : "清空"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">{isEn ? "Refresh" : "刷新"}</span>
          </button>
        </div>
      </div>

      {/* Category Pills with counts */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORY_TABS.map((tab) => {
          const active = category === tab.value;
          const count =
            tab.value === "all"
              ? data?.total ?? 0
              : data?.countsByCategory?.[tab.value] ?? 0;
          return (
            <button
              key={tab.value}
              type="button"
              onClick={() => setCategory(tab.value)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition ${
                active
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              <span>{isEn ? tab.en : tab.zh}</span>
              <span className={`text-[10px] ${active ? "text-slate-300" : "text-slate-400"}`}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Log Stream */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-[11.5px] text-slate-500">
          <div className="flex items-center gap-1.5 font-medium text-slate-700">
            <ScrollText className="h-3.5 w-3.5" />
            <span>{isEn ? "Unified Audit Stream" : "统一审计日志流"}</span>
          </div>
          <span>
            {isEn ? `Showing ${data?.entries.length ?? 0} / ${data?.total ?? 0}` : `展示 ${data?.entries.length ?? 0} / 共 ${data?.total ?? 0} 条`}
          </span>
        </div>

        {loading && !data ? (
          <div className="flex h-48 items-center justify-center gap-2 text-slate-500">
            <Loader2 className="h-4.5 w-4.5 animate-spin" />
            <span className="text-[12.5px]">{isEn ? "Loading audit logs…" : "正在加载审计日志…"}</span>
          </div>
        ) : !data?.entries.length ? (
          <div className="px-4 py-12 text-center text-[12.5px] text-slate-400">
            {isEn ? "No audit entries match current filters." : "当前筛选条件下暂无审计记录"}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.entries.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-1 px-4 py-2.5 text-[12px] hover:bg-slate-50/70 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${categoryBadgeClass(entry.category)}`}>
                      {entry.category}
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${outcomeBadgeClass(entry.outcome)}`}>
                      {entry.outcome}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">{entry.action}</span>
                    {typeof entry.durationMs === "number" && (
                      <span className="text-[10.5px] text-slate-400">{entry.durationMs}ms</span>
                    )}
                  </div>
                  <div className="font-medium text-slate-900">{entry.title}</div>
                  {entry.detail && (
                    <div className="break-words text-[11.5px] text-slate-500">{entry.detail}</div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
                  <span className="font-mono text-[10.5px] text-slate-400">
                    {formatTime(entry.timestamp, isEn)}
                  </span>
                  {entry.roomId && (
                    <button
                      type="button"
                      onClick={() => onJumpToRoom(entry.roomId!)}
                      className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <span className="max-w-[140px] truncate">{entry.roomName || entry.roomId}</span>
                      <ArrowUpRight className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
