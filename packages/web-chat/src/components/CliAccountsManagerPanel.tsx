import { useCallback, useEffect, useState } from "react";
import { queueTerminalCommand } from "../terminal-bus";
import { Check, Copy, Loader2, Plus, RefreshCw, ShieldAlert, Terminal, Trash2, UserCheck } from "lucide-react";
import {
  api,
  type CliAccountPublicState,
  type CliProviderAccountsPublicState,
} from "../api";

const HEALTH_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  ready: { zh: "就绪", en: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  cooling: { zh: "冷却中", en: "Cooling", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  auth_expired: { zh: "需登录", en: "Sign-in needed", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  blocked: { zh: "风控隔离", en: "Quarantined", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

export function CliAccountsManagerPanel({ provider, isZh }: { provider: string; isZh: boolean }) {
  const [state, setState] = useState<CliProviderAccountsPublicState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.getCliAccounts(provider);
      setState(r.providers[0] ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [provider]);

  useEffect(() => {
    if (!open) return;
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [open, load]);

  const run = async (fn: () => Promise<{ state?: CliProviderAccountsPublicState } | unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = (await fn()) as { state?: CliProviderAccountsPublicState };
      if (r?.state) setState(r.state);
      else await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 1500);
    } catch {
      /* ignore */
    }
  };

  const numField = (
    label: string,
    value: number,
    key: "maxConcurrentPerAccount" | "minSwitchIntervalSec" | "minRequestGapMs",
    min: number,
    max: number,
    step: number,
  ) => (
    <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        key={`${key}:${value}`}
        disabled={busy}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n !== value) {
            void run(() => api.updateCliAccountPolicy(provider, { [key]: n }));
          }
        }}
        className="w-20 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-right text-[11px]"
      />
    </label>
  );

  const renderAccount = (a: CliAccountPublicState) => {
    const h = HEALTH_LABEL[a.healthStatus] ?? HEALTH_LABEL.ready;
    return (
      <div key={a.id} className="space-y-1.5 rounded-lg border border-slate-200/80 bg-white/90 p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] font-medium text-slate-800">{a.label}</span>
          {a.isDefaultHost && (
            <span className="rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
              {isZh ? "宿主机默认" : "Host default"}
            </span>
          )}
          {a.isActive && (
            <span className="rounded bg-indigo-50 px-1 text-[9.5px] text-indigo-600">
              {isZh ? "当前主账号" : "Active"}
            </span>
          )}
          <span className={`rounded border px-1 text-[9.5px] ${h.cls}`}>
            {isZh ? h.zh : h.en}
            {a.healthStatus === "cooling" ? ` ${a.cooldownRemainingSec}s` : ""}
          </span>
          {!a.enabled && (
            <span className="rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
              {isZh ? "已停用" : "Disabled"}
            </span>
          )}
          <span className="ml-auto text-[10px] text-slate-400">
            {isZh ? "并发" : "Running"} {a.activeRequests}
            {typeof a.totalRequests === "number" && a.totalRequests > 0
              ? ` · ${isZh ? "请求" : "Req"} ${a.totalRequests}`
              : ""}
            {typeof a.totalRateLimits === "number" && a.totalRateLimits > 0
              ? ` · 429:${a.totalRateLimits}`
              : ""}
          </span>
        </div>
        {a.healthStatus === "cooling" && typeof a.cooldownProgressPct === "number" && (
          <div className="h-1 w-full overflow-hidden rounded-full bg-amber-100">
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${Math.max(4, Math.min(100, a.cooldownProgressPct))}%` }}
            />
          </div>
        )}
        {a.authSummary && <div className="text-[10.5px] text-slate-500">{a.authSummary}</div>}
        {a.lastErrorMessage && (
          <div className="truncate text-[10.5px] text-rose-600" title={a.lastErrorMessage}>
            {a.lastErrorMessage}
          </div>
        )}
        {!a.isDefaultHost && (
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700" title={a.loginCommand}>
              {a.loginCommand}
            </code>
            <button
              type="button"
              onClick={() => void copy(a.id, a.loginCommand)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-50"
            >
              {copied === a.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {isZh ? "复制登录命令" : "Copy login"}
            </button>
            <button
              type="button"
              onClick={() => queueTerminalCommand(a.loginCommand)}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-900 px-1.5 py-0.5 text-[10.5px] text-white hover:bg-slate-800"
            >
              <Terminal className="h-3 w-3" />
              {isZh ? "在内置终端登录" : "Sign in via terminal"}
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {!a.isActive && a.enabled && (
            <button type="button" disabled={busy} onClick={() => void run(() => api.activateCliAccount(provider, a.id))}
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <UserCheck className="h-3 w-3" />
              {isZh ? "设为主账号" : "Make active"}
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void run(() => api.probeCliAccount(provider, a.id))}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className="h-3 w-3" />
            {isZh ? "探测登录态" : "Probe"}
          </button>
          {(a.healthStatus !== "ready") && (
            <button type="button" disabled={busy} onClick={() => void run(() => api.resetCliAccountHealth(provider, a.id))}
              className="inline-flex items-center gap-1 rounded border border-amber-200 px-1.5 py-0.5 text-[10.5px] text-amber-700 hover:bg-amber-50 disabled:opacity-50">
              {a.healthStatus === "blocked" ? (isZh ? "人工解除隔离" : "Clear quarantine") : (isZh ? "重置状态" : "Reset")}
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void run(() => api.updateCliAccount(provider, a.id, { enabled: !a.enabled }))}
            className="rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {a.enabled ? (isZh ? "停用" : "Disable") : (isZh ? "启用" : "Enable")}
          </button>
          {!a.isDefaultHost && (
            <button type="button" disabled={busy}
              onClick={() => {
                if (window.confirm(isZh ? `删除账号「${a.label}」？（同时清理本地隔离目录）` : `Delete "${a.label}" and wipe its isolated profile?`)) {
                  void run(() => api.deleteCliAccount(provider, a.id, true));
                }
              }}
              className="inline-flex items-center gap-1 rounded border border-rose-200 px-1.5 py-0.5 text-[10.5px] text-rose-600 hover:bg-rose-50 disabled:opacity-50">
              <Trash2 className="h-3 w-3" />
              {isZh ? "删除" : "Delete"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="mt-2 rounded-lg border border-slate-200/80 bg-slate-50/60 p-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-left text-[11.5px] font-medium text-slate-700">
        <span>{isZh ? "多账号与防封管理" : "Multi-account & anti-ban"}</span>
        <span className="text-[10px] text-slate-400">{open ? (isZh ? "收起" : "Hide") : (isZh ? "展开" : "Show")}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <div className="flex items-start gap-1.5 rounded border border-amber-200/80 bg-amber-50/70 p-1.5 text-[10.5px] leading-snug text-amber-800">
            <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              {isZh
                ? "Tedcub 绝不提取或转发 OAuth Token，仅拉起官方 CLI 并指向各账号独立配置目录。请勿对同一账号高并发或高频轮询；多房间并行请「一房一号」。"
                : "Tedcub never extracts or forwards OAuth tokens; it only launches the official CLI against per-account config dirs. Avoid high concurrency/polling on one account; bind one account per room for parallel work."}
            </span>
          </div>
          {error && <div className="text-[11px] text-rose-600">{error}</div>}
          {!state ? (
            <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
          ) : (
            <>
              <div className="space-y-1.5">{state.accounts.map(renderAccount)}</div>
              <div className="flex items-center gap-1.5">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder={isZh ? "新账号备注，如「备用工作号」" : "New account label"}
                  className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px]"
                />
                <button type="button" disabled={busy}
                  onClick={() => { const l = newLabel.trim(); setNewLabel(""); void run(() => api.addCliAccount(provider, { label: l || undefined })); }}
                  className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50">
                  <Plus className="h-3 w-3" />
                  {isZh ? "新增隔离账号" : "Add account"}
                </button>
              </div>
              <div className="space-y-1.5 rounded border border-slate-200/80 bg-white/90 p-2">
                <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>{isZh ? "调度模式" : "Routing"}</span>
                  <select
                    value={state.routingPolicy}
                    disabled={busy}
                    onChange={(e) => void run(() => api.updateCliAccountPolicy(provider, { routingPolicy: e.target.value as "sticky" | "auto-failover" }))}
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="sticky">{isZh ? "粘性主账号（推荐）" : "Sticky (recommended)"}</option>
                    <option value="auto-failover">{isZh ? "自动故障转移" : "Auto-failover"}</option>
                  </select>
                </label>
                {state.routingPolicy === "auto-failover" && (
                  <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>{isZh ? "主号恢复后自动回切（防抖）" : "Rebalance to primary after cooldown"}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(state.rebalanceToPrimary)}
                      disabled={busy}
                      onChange={(e) =>
                        void run(() =>
                          api.updateCliAccountPolicy(provider, { rebalanceToPrimary: e.target.checked }),
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                  </label>
                )}
                {numField(isZh ? "单账号并发上限 (1-3)" : "Max concurrent / account (1-3)", state.maxConcurrentPerAccount, "maxConcurrentPerAccount", 1, 3, 1)}
                {numField(isZh ? "最小切号间隔秒 (30-600)" : "Min switch interval s (30-600)", state.minSwitchIntervalSec, "minSwitchIntervalSec", 30, 600, 10)}
                {numField(isZh ? "最小请求间隔 ms (0-10000)" : "Min request gap ms (0-10000)", state.minRequestGapMs, "minRequestGapMs", 0, 10000, 100)}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
