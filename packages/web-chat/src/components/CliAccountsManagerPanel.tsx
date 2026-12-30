import { useCallback, useEffect, useMemo, useState } from "react";
import { queueTerminalCommand } from "../terminal-bus";
import { useVisibilityInterval } from "../hooks/useVisibilityInterval";
import { evaluateAccountProfilesHealth } from "../utils/account-health";
import {
  Activity,
  AlertTriangle,
  Box,
  Check,
  Copy,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
  Wifi,
  X,
} from "lucide-react";
import {
  api,
  type CliAccountIsolationMode,
  type CliAccountPublicState,
  type CliAccountSandboxConfig,
  type CliContainerRuntime,
  type CliProviderAccountsPublicState,
} from "../api";
import { useAppPreferences } from "../preferences";
import { appConfirm } from "../utils/app-dialog";
import {
  formatAgyPct,
  formatAgyResetShort,
  getAgyQuotaBarClass,
  resolveAgyQuotaPool,
} from "../utils/agy-quota";

const HEALTH_LABEL: Record<string, { zh: string; en: string; cls: string }> = {
  ready: { zh: "就绪", en: "Ready", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  cooling: { zh: "冷却中", en: "Cooling", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  auth_expired: { zh: "需登录", en: "Sign-in needed", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  blocked: { zh: "风控隔离", en: "Quarantined", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

interface ProbeFeedback {
  accountId: string;
  at: string;
  text: string;
  tone: "ok" | "info" | "warn";
  exitHealth?: {
    target: string;
    latencyMs: number;
    exitIp?: string;
    country?: string;
    city?: string;
    timezone?: string;
    hostTimezone?: string;
    org?: string;
    timezoneMismatch?: boolean;
    collidingAccounts?: Array<{ provider: string; accountId: string; label: string }>;
    exitProbeError?: string;
  };
}

function formatClock(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toTimeString().slice(0, 8);
  return d.toTimeString().slice(0, 8);
}

function QuotaBarRow({
  label,
  bucket,
  isZh,
}: {
  label: string;
  bucket?: import("../api").AgyQuotaBucket;
  isZh: boolean;
}) {
  if (!bucket) return null;
  const pct = Math.round(Math.max(0, Math.min(1, bucket.remainingFraction)) * 100);
  const pctText = formatAgyPct(bucket) ?? `${pct}%`;
  const resetText = formatAgyResetShort(bucket.resetTime, isZh);
  const barCls = getAgyQuotaBarClass(bucket.remainingFraction);
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between text-[10px] text-slate-600">
        <span>{label}</span>
        <span className="tabular-nums text-slate-700">
          {pctText}
          {resetText ? <span className="ml-1 text-slate-400">· {resetText}</span> : null}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full transition-all ${barCls}`} style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
    </div>
  );
}

export function CliAccountsManagerPanel({ provider, isZh }: { provider: string; isZh: boolean }) {
  const { resolvedTheme } = useAppPreferences();
  const isDark = resolvedTheme === "dark";

  const [state, setState] = useState<CliProviderAccountsPublicState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newProxyUrl, setNewProxyUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [probeFeedback, setProbeFeedback] = useState<ProbeFeedback | null>(null);
  const [liveVerifyCooldowns, setLiveVerifyCooldowns] = useState<Record<string, number>>({});
  const [proxyEditorId, setProxyEditorId] = useState<string | null>(null);
  const [proxyDraft, setProxyDraft] = useState("");
  const [sandboxEditorId, setSandboxEditorId] = useState<string | null>(null);
  const [sbMode, setSbMode] = useState<CliAccountIsolationMode>("dir");
  const [sbOsUser, setSbOsUser] = useState("");
  const [sbRuntime, setSbRuntime] = useState<CliContainerRuntime>(() =>
    typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent) ? "wsl" : "docker",
  );
  const [sbImage, setSbImage] = useState("node:22-slim");
  const [sbDistro, setSbDistro] = useState("");
  const [sbNet, setSbNet] = useState("");

  const isGemini = provider === "gemini-cli";

  const amberBannerCls = isDark
    ? "border-amber-500/35 bg-amber-950/55 text-amber-100"
    : "border-amber-300 bg-amber-50 text-amber-950";
  const roseBannerCls = isDark
    ? "border-rose-500/35 bg-rose-950/55 text-rose-100"
    : "border-rose-300 bg-rose-50 text-rose-950";
  const amberIconCls = isDark ? "text-amber-300" : "text-amber-700";
  const roseIconCls = isDark ? "text-rose-300" : "text-rose-700";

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
  }, [open, load]);

  useVisibilityInterval(() => {
    void load();
  }, open ? 20_000 : null);

  const accountHealthMap = useMemo(() => {
    const accounts = state?.accounts ?? [];
    const results = evaluateAccountProfilesHealth(
      accounts.map((a) => ({
        id: a.id,
        label: a.label,
        proxyServer: a.isDefaultHost ? "host-default" : a.proxyConfigured ? (a.proxyDisplay || "configured") : undefined,
        exitIp: probeFeedback?.accountId === a.id ? probeFeedback.exitHealth?.exitIp : undefined,
        latencyMs: probeFeedback?.accountId === a.id ? probeFeedback.exitHealth?.latencyMs : null,
        timezone: probeFeedback?.accountId === a.id ? probeFeedback.exitHealth?.hostTimezone : undefined,
        expectedTimezone: probeFeedback?.accountId === a.id ? probeFeedback.exitHealth?.timezone : undefined,
        riskAlerts24h:
          (a.healthStatus === "blocked" ? 2 : a.healthStatus === "cooling" ? 1 : 0) +
          (a.totalRateLimits && a.totalRateLimits > 0 ? Math.min(2, a.totalRateLimits) : 0),
      })),
      !isZh,
    );
    return new Map(results.map((r) => [r.id, r]));
  }, [state?.accounts, probeFeedback, isZh]);

  const hasActiveLiveCooldown = Object.values(liveVerifyCooldowns).some((v) => v > 0);
  useEffect(() => {
    if (!hasActiveLiveCooldown) return;
    const t = setInterval(() => {
      setLiveVerifyCooldowns((prev) => {
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v > 1) next[k] = v - 1;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [hasActiveLiveCooldown]);

  const run = async (fn: () => Promise<{ state?: CliProviderAccountsPublicState } | unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const r = (await fn()) as { state?: CliProviderAccountsPublicState };
      if (r?.state) setState(r.state);
      else await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleLocalProbe = async (acct: CliAccountPublicState) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.probeCliAccount(provider, acct.id);
      if (res.state) setState(res.state);
      else await load();
      const latest = res.account ?? res.state?.accounts.find((x) => x.id === acct.id) ?? acct;
      const changed =
        latest.authConfigured !== acct.authConfigured ||
        latest.healthStatus !== acct.healthStatus ||
        latest.authSummary !== acct.authSummary;
      const h = HEALTH_LABEL[latest.healthStatus] ?? HEALTH_LABEL.ready;
      const at = formatClock(res.checkedAt);
      const summary = latest.authSummary || (isZh ? h.zh : h.en);
      setProbeFeedback({
        accountId: acct.id,
        at,
        tone: latest.authConfigured === false ? "warn" : "ok",
        text: isZh
          ? `本地零网络探测 (${at})：${summary} · 状态${isZh ? h.zh : h.en}${changed ? "（已更新）" : "（与上次一致，未发起任何网络请求）"}`
          : `Zero-network check (${at}): ${summary} · ${h.en}${changed ? " (updated)" : " (unchanged, no network calls)"}`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLiveVerifyAgy = async (acct: CliAccountPublicState) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.liveVerifyAgyCliAccount(acct.id);
      if (res.state) setState(res.state);
      else await load();
      if (res.cooldownRemainingSec > 0) {
        setLiveVerifyCooldowns((prev) => ({ ...prev, [acct.id]: res.cooldownRemainingSec }));
      }
      const at = formatClock(res.usage?.checkedAt);
      if (res.unsupportedReason) {
        setProbeFeedback({
          accountId: acct.id,
          at,
          tone: "info",
          text: res.unsupportedReason,
        });
        return;
      }
      if (res.usage) {
        const emailText = res.usage.email
          ? `${res.usage.email}`
          : res.usage.signedIn
            ? isZh
              ? "已登录"
              : "Signed in"
            : isZh
              ? "未登录"
              : "Not signed in";
        setProbeFeedback({
          accountId: acct.id,
          at,
          tone: res.usage.signedIn ? "ok" : "warn",
          text: isZh
            ? `${res.cached ? "命中 60s 冷却缓存" : "实网核验完成"} (${at})：${emailText}${res.usage.error ? `（${res.usage.error}）` : ""}`
            : `${res.cached ? "Cached within 60s cooldown" : "Live verified"} (${at}): ${emailText}${res.usage.error ? ` (${res.usage.error})` : ""}`,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleTestProxy = async (acct: CliAccountPublicState) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.testCliAccountProxy(provider, acct.id, { checkExitIp: true });
      const hasCollision = Boolean(res.collidingAccounts && res.collidingAccounts.length > 0);
      setProbeFeedback({
        accountId: acct.id,
        at: formatClock(),
        tone: !res.reachable || hasCollision ? "warn" : "ok",
        text: res.reachable
          ? isZh
            ? `独立代理出口体检完成：${res.target}（TCP ${res.latencyMs}ms，仅经由代理探测出口 IP，未访问任何 AI 后端）`
            : `Proxy exit health check complete: ${res.target} (${res.latencyMs}ms TCP)`
          : isZh
            ? `独立代理不可达 (${res.target})：${res.error || "连接失败"}`
            : `Proxy unreachable (${res.target}): ${res.error || "connect failed"}`,
        exitHealth: res.reachable
          ? {
              target: res.target,
              latencyMs: res.latencyMs,
              exitIp: res.exitIp,
              country: res.country,
              city: res.city,
              timezone: res.timezone,
              hostTimezone: res.hostTimezone,
              org: res.org,
              timezoneMismatch: res.timezoneMismatch,
              collidingAccounts: res.collidingAccounts,
              exitProbeError: res.exitProbeError,
            }
          : undefined,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleIsolatedBrowserLogin = async (acct: CliAccountPublicState) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.launchIsolatedCliLogin(provider, acct.id, { launchWindow: false });
      if (res.isolatedLoginCommand) {
        queueTerminalCommand(res.isolatedLoginCommand);
      }
      setProbeFeedback({
        accountId: acct.id,
        at: formatClock(),
        tone: "ok",
        text: isZh
          ? `已就绪隔离 ${res.browserName} OAuth 登录环境并发送至内置终端（独立 Profile 目录${res.maskedProxy ? ` · 经由本地中继锁定代理 ${res.maskedProxy}，本地回调自动直连` : " · 未绑定代理"}）`
          : `Isolated ${res.browserName} OAuth login prepared and sent to terminal${res.maskedProxy ? ` via ${res.maskedProxy}` : ""}`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openSandboxEditor = (acct: CliAccountPublicState) => {
    if (sandboxEditorId === acct.id) {
      setSandboxEditorId(null);
      return;
    }
    const mode = acct.isolationMode || "dir";
    const defaultRt: CliContainerRuntime =
      typeof navigator !== "undefined" && /windows/i.test(navigator.userAgent) ? "wsl" : "docker";
    setSbMode(mode);
    setSbOsUser(acct.sandboxConfig?.osUser || "");
    setSbRuntime(acct.sandboxConfig?.containerRuntime || defaultRt);
    setSbImage(acct.sandboxConfig?.containerImage || "node:22-slim");
    setSbDistro(acct.sandboxConfig?.wslDistro || "");
    setSbNet(acct.sandboxConfig?.networkMode || "");
    setSandboxEditorId(acct.id);
  };

  const buildSandboxDraftPayload = (): {
    isolationMode: CliAccountIsolationMode;
    sandboxConfig: CliAccountSandboxConfig | null;
  } => {
    if (sbMode === "dir") return { isolationMode: "dir", sandboxConfig: null };
    if (sbMode === "os-user") {
      return {
        isolationMode: "os-user",
        sandboxConfig: { ...(sbOsUser.trim() ? { osUser: sbOsUser.trim() } : {}) },
      };
    }
    return {
      isolationMode: "container",
      sandboxConfig: {
        containerRuntime: sbRuntime,
        ...(sbOsUser.trim() ? { osUser: sbOsUser.trim() } : {}),
        ...(sbRuntime !== "wsl" && sbImage.trim() ? { containerImage: sbImage.trim() } : {}),
        ...(sbRuntime === "wsl" && sbDistro.trim() ? { wslDistro: sbDistro.trim() } : {}),
        ...(sbRuntime !== "wsl" && sbNet.trim() ? { networkMode: sbNet.trim() } : {}),
      },
    };
  };

  const handleCheckSandbox = async (acct: CliAccountPublicState, useDraft = false) => {
    setBusy(true);
    setError(null);
    try {
      const payload = useDraft
        ? {
            isolationMode: sbMode,
            sandboxConfig: buildSandboxDraftPayload().sandboxConfig ?? undefined,
          }
        : undefined;
      const res = await api.checkCliAccountSandbox(provider, acct.id, payload);
      setProbeFeedback({
        accountId: acct.id,
        at: formatClock(),
        tone: res.ready ? "ok" : "warn",
        text: `${res.summary}${res.setupHint ? ` · 建议命令：${res.setupHint}` : ""}`,
      });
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
    key:
      | "maxConcurrentPerAccount"
      | "minSwitchIntervalSec"
      | "minRequestGapMs"
      | "failoverHandoffGapSec"
      | "softHourlyLimitPerAccount",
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

  const renderLiveQuota = (a: CliAccountPublicState) => {
    if (!a.liveUsage) return null;
    const geminiPool = resolveAgyQuotaPool({ usage: a.liveUsage }, "gemini-2.5-pro");
    const claudePool = resolveAgyQuotaPool({ usage: a.liveUsage }, "claude-sonnet-4");
    const hasGemini = Boolean(geminiPool.fiveHour || geminiPool.weekly);
    const hasClaude = Boolean(
      claudePool.isThirdPartyPool && (claudePool.fiveHour || claudePool.weekly),
    );
    const hasPools = hasGemini || hasClaude;
    return (
      <div className="space-y-1.5 rounded border border-slate-200/80 bg-slate-50/70 p-2">
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
          <span className="font-medium text-slate-700">
            {a.liveUsage.email
              ? `${a.liveUsage.email}`
              : a.liveUsage.signedIn
                ? isZh
                  ? "已登录 Google 账号"
                  : "Signed in"
                : isZh
                  ? "当前未登录"
                  : "Not signed in"}
          </span>
          <span className="text-[10px] text-slate-400">
            {formatClock(a.liveUsage.checkedAt)}
            {a.liveUsage.cached ? (isZh ? " · 缓存" : " · cached") : ""}
          </span>
        </div>
        {hasPools && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {hasGemini && (
              <div className="space-y-1 rounded bg-white/90 p-1.5">
                <div className="text-[10px] font-semibold text-slate-700">Gemini</div>
                <QuotaBarRow label={isZh ? "5 小时额度" : "5h"} bucket={geminiPool.fiveHour} isZh={isZh} />
                <QuotaBarRow label={isZh ? "周额度" : "Weekly"} bucket={geminiPool.weekly} isZh={isZh} />
              </div>
            )}
            {hasClaude && (
              <div className="space-y-1 rounded bg-white/90 p-1.5">
                <div className="text-[10px] font-semibold text-slate-700">Claude / GPT</div>
                <QuotaBarRow label={isZh ? "5 小时额度" : "5h"} bucket={claudePool.fiveHour} isZh={isZh} />
                <QuotaBarRow label={isZh ? "周额度" : "Weekly"} bucket={claudePool.weekly} isZh={isZh} />
              </div>
            )}
          </div>
        )}
        {a.liveUsage.error && (
          <div className={`text-[10px] ${isDark ? "text-amber-300" : "text-amber-800"}`}>
            {a.liveUsage.error}
          </div>
        )}
      </div>
    );
  };

  const renderAccount = (a: CliAccountPublicState) => {
    const h = HEALTH_LABEL[a.healthStatus] ?? HEALTH_LABEL.ready;
    const cooldownSec = liveVerifyCooldowns[a.id] ?? 0;
    const liveVerifyBlockedReason =
      a.healthStatus === "blocked"
        ? isZh
          ? "风控隔离态禁止主动探测"
          : "Blocked when quarantined"
        : a.healthStatus === "cooling"
          ? isZh
            ? "冷却期禁止主动探测"
            : "Blocked during cooldown"
          : a.activeRequests > 0
            ? isZh
              ? "并发执行中禁止探测"
              : "Blocked while busy"
            : null;
    const feedback = probeFeedback?.accountId === a.id ? probeFeedback : null;
    const editingProxy = proxyEditorId === a.id;
    const editingSandbox = sandboxEditorId === a.id;
    const acctIsolationMode: CliAccountIsolationMode = a.isolationMode || "dir";
    const sandboxBadgeText =
      acctIsolationMode === "os-user"
        ? isZh
          ? `OS 用户：${a.sandboxConfig?.osUser || "?"}`
          : `OS user: ${a.sandboxConfig?.osUser || "?"}`
        : acctIsolationMode === "container"
          ? isZh
            ? `VM/容器：${(a.sandboxConfig?.containerRuntime || "container").toUpperCase()}${a.sandboxConfig?.wslDistro ? ` (${a.sandboxConfig.wslDistro})` : ""}`
            : `Sandbox: ${(a.sandboxConfig?.containerRuntime || "container").toUpperCase()}`
          : null;

    // Detect duplicate exit proxy shared with another enabled isolated account under same provider.
    const duplicateProxyPeers =
      !a.isDefaultHost && a.enabled && a.proxyConfigured && a.proxyDisplay && state
        ? state.accounts.filter(
            (other) =>
              other.id !== a.id &&
              other.enabled &&
              !other.isDefaultHost &&
              other.proxyDisplay === a.proxyDisplay,
          )
        : [];

    const feedbackToneCls =
      feedback?.tone === "warn"
        ? amberBannerCls
        : feedback?.tone === "info"
          ? isDark
            ? "border-sky-500/35 bg-sky-950/55 text-sky-100"
            : "border-sky-300 bg-sky-50 text-sky-900"
          : isDark
            ? "border-emerald-500/35 bg-emerald-950/55 text-emerald-100"
            : "border-emerald-300 bg-emerald-50 text-emerald-900";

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
          {(() => {
            const health = accountHealthMap.get(a.id);
            if (!health) return null;
            const healthCls =
              health.status === "critical"
                ? isDark
                  ? "border-rose-500/40 bg-rose-950/60 text-rose-200"
                  : "border-rose-300 bg-rose-50 text-rose-700"
                : health.status === "warning"
                  ? isDark
                    ? "border-amber-500/40 bg-amber-950/60 text-amber-200"
                    : "border-amber-300 bg-amber-50 text-amber-800"
                  : isDark
                    ? "border-emerald-500/35 bg-emerald-950/50 text-emerald-200"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700";
            return (
              <span
                className={`inline-flex items-center gap-0.5 rounded border px-1 text-[9.5px] tabular-nums ${healthCls}`}
                title={
                  health.issues.length > 0
                    ? health.issues.join("\n")
                    : isZh
                      ? "账号隔离与风控健康度良好"
                      : "Account isolation & risk posture healthy"
                }
              >
                <Activity className="h-2.5 w-2.5" />
                {isZh ? `健康 ${health.score}` : `Health ${health.score}`}
              </span>
            );
          })()}
          {a.proxyConfigured && a.proxyDisplay && (
            <span
              className="inline-flex items-center gap-0.5 rounded bg-teal-50 px-1 text-[9.5px] text-teal-700"
              title={a.proxyDisplay}
            >
              <Globe className="h-2.5 w-2.5" />
              {a.proxyDisplay}
            </span>
          )}
          {sandboxBadgeText && (
            <span
              className={`inline-flex items-center gap-0.5 rounded px-1 text-[9.5px] ${
                isDark ? "bg-violet-950/60 text-violet-200" : "bg-violet-50 text-violet-700"
              }`}
            >
              <Box className="h-2.5 w-2.5" />
              {sandboxBadgeText}
            </span>
          )}
          {!a.enabled && (
            <span className="rounded bg-slate-100 px-1 text-[9.5px] text-slate-500">
              {isZh ? "已停用" : "Disabled"}
            </span>
          )}
          {a.overSoftHourlyLimit && (
            <span
              className={`rounded border px-1 text-[9.5px] ${
                isDark
                  ? "border-amber-500/40 bg-amber-950/60 text-amber-200"
                  : "border-amber-300 bg-amber-50 text-amber-800"
              }`}
              title={
                isZh
                  ? "该账号近 1 小时请求数已达到每小时软上限，故障转移时将优先选择其他更空闲账号"
                  : "This account reached the rolling 1h soft cap; failover will prefer cooler accounts"
              }
            >
              {isZh ? "近1h已达软上限" : "1h soft cap"}
            </span>
          )}
          <span className="ml-auto text-[10px] text-slate-400">
            {isZh ? "并发" : "Running"} {a.activeRequests}
            {typeof a.hourlyRequests === "number" && (a.hourlyRequests > 0 || (state?.softHourlyLimitPerAccount ?? 0) > 0)
              ? ` · ${isZh ? "近1h" : "1h"} ${a.hourlyRequests}${
                  (state?.softHourlyLimitPerAccount ?? 0) > 0 ? `/${state?.softHourlyLimitPerAccount}` : ""
                }`
              : ""}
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

        {/* Dedicated Clean Exit Proxy Row + OS/Container Sandbox Row for every isolated account */}
        {!a.isDefaultHost && (
          <div className="space-y-1.5 rounded border border-slate-200/80 bg-slate-50/80 px-2 py-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <Box className={`h-3 w-3 shrink-0 ${acctIsolationMode !== "dir" ? (isDark ? "text-violet-300" : "text-violet-600") : "text-slate-400"}`} />
                <span className={acctIsolationMode !== "dir" ? (isDark ? "text-violet-200" : "text-violet-800") : "text-slate-600"}>
                  {acctIsolationMode === "dir"
                    ? isZh
                      ? "隔离边界：标准目录隔离（未隔离系统凭据库与主机指纹）"
                      : "Boundary: directory isolation only"
                    : acctIsolationMode === "os-user"
                      ? isZh
                        ? `隔离边界：OS 系统用户 (${a.sandboxConfig?.osUser || "未填"}) · 独立钥匙串与 $HOME`
                        : `Boundary: OS user (${a.sandboxConfig?.osUser || ""})`
                      : isZh
                        ? `隔离边界：容器 / WSL2 VM (${a.sandboxConfig?.containerRuntime || "container"}${a.sandboxConfig?.containerRuntime === "wsl" && a.sandboxConfig?.wslDistro ? `/${a.sandboxConfig.wslDistro}` : a.sandboxConfig?.containerImage ? ` · ${a.sandboxConfig.containerImage}` : ""})`
                        : `Boundary: ${a.sandboxConfig?.containerRuntime || "container"} VM/Container`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {acctIsolationMode !== "dir" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCheckSandbox(a, false)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-2.5 w-2.5" />
                    {isZh ? "预检环境" : "Check"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openSandboxEditor(a)}
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {editingSandbox ? (isZh ? "收起" : "Close") : isZh ? "OS / 容器隔离" : "Sandbox"}
                </button>
              </div>
            </div>

            {editingSandbox && (
              <div className="space-y-2 rounded border border-slate-200/80 bg-white/90 p-2 text-[10.5px]">
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <label className="space-y-0.5 text-slate-600">
                    <span className="block text-[10px]">{isZh ? "隔离级别" : "Isolation boundary"}</span>
                    <select
                      value={sbMode}
                      onChange={(e) => setSbMode(e.target.value as CliAccountIsolationMode)}
                      className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px]"
                    >
                      <option value="dir">{isZh ? "标准目录隔离 (dir · 轻量)" : "Directory isolation (dir)"}</option>
                      <option value="container">{isZh ? "容器 / WSL2 VM 隔离 (类 Claude-Cage 推荐)" : "Container / WSL2 VM (Claude-Cage style)"}</option>
                      <option value="os-user">{isZh ? "OS 系统用户隔离 (macOS/Linux sudo -u)" : "OS multi-user (Unix sudo -u)"}</option>
                    </select>
                  </label>
                  {sbMode === "container" && (
                    <label className="space-y-0.5 text-slate-600">
                      <span className="block text-[10px]">{isZh ? "虚拟化 / 容器引擎" : "Runtime"}</span>
                      <select
                        value={sbRuntime}
                        onChange={(e) => setSbRuntime(e.target.value as CliContainerRuntime)}
                        className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-[10.5px]"
                      >
                        <option value="wsl">{isZh ? "WSL2 轻量虚拟机 (Windows 原生)" : "WSL2 VM (Windows)"}</option>
                        <option value="docker">{isZh ? "Docker 容器 (--hostname + /home/agent)" : "Docker Container"}</option>
                        <option value="podman">{isZh ? "Podman 容器 (无守护进程)" : "Podman Container"}</option>
                      </select>
                    </label>
                  )}
                </div>

                {sbMode === "os-user" && (
                  <div className="space-y-1">
                    <input
                      value={sbOsUser}
                      onChange={(e) => setSbOsUser(e.target.value)}
                      placeholder={isZh ? "目标系统用户名，如 cli_acct_1（Unix 需配无密 sudo -n -u）" : "Target OS username"}
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                    />
                    <div className="text-[10px] text-slate-500">
                      {isZh
                        ? "说明：macOS/Linux 通过 `sudo -n -u <user>` 隔离钥匙串与 $HOME（不保存任何系统密码）；Windows 请改选上方「WSL2 / Docker」容器模式。"
                        : "macOS/Linux runs via passwordless `sudo -n -u <user>` (never stores OS passwords). Windows users should pick WSL2/Docker container mode."}
                    </div>
                  </div>
                )}

                {sbMode === "container" && sbRuntime === "wsl" && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <input
                      value={sbDistro}
                      onChange={(e) => setSbDistro(e.target.value)}
                      placeholder={isZh ? "WSL 发行版名（留空用默认，如 Ubuntu-Acct2）" : "WSL distro name (optional)"}
                      className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                    />
                    <input
                      value={sbOsUser}
                      onChange={(e) => setSbOsUser(e.target.value)}
                      placeholder={isZh ? "WSL 内 Linux 用户名（可选，如 agent2）" : "Linux user inside WSL (optional)"}
                      className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                    />
                  </div>
                )}

                {sbMode === "container" && (sbRuntime === "docker" || sbRuntime === "podman") && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <input
                      value={sbImage}
                      onChange={(e) => setSbImage(e.target.value)}
                      placeholder={isZh ? "镜像名（需含目标 CLI），如 my/cli-cage:latest" : "Container image"}
                      className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                    />
                    <input
                      value={sbNet}
                      onChange={(e) => setSbNet(e.target.value)}
                      placeholder={isZh ? "网络模式/自定义 proxy 网桥（可选，如 bridge）" : "Network mode (optional)"}
                      className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const payload = buildSandboxDraftPayload();
                      const ok = await run(() =>
                        api.updateCliAccount(provider, a.id, payload),
                      );
                      if (ok) setSandboxEditorId(null);
                    }}
                    className="rounded bg-slate-900 px-2 py-1 text-[10.5px] text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {isZh ? "保存隔离方案" : "Save boundary"}
                  </button>
                  {sbMode !== "dir" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCheckSandbox(a, true)}
                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3 w-3" />
                      {isZh ? "预检环境并生成命令" : "Preflight check"}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200/70 pt-1.5 text-[10.5px]">
              <div className="flex min-w-0 items-center gap-1.5">
                <Globe
                  className={`h-3 w-3 shrink-0 ${
                    a.proxyConfigured
                      ? isDark
                        ? "text-teal-300"
                        : "text-teal-600"
                      : amberIconCls
                  }`}
                />
                {a.proxyConfigured && a.proxyDisplay ? (
                  <span className={isDark ? "truncate text-teal-200" : "truncate text-teal-800"}>
                    {isZh ? `独立干净出口代理：${a.proxyDisplay}` : `Clean exit proxy: ${a.proxyDisplay}`}
                  </span>
                ) : (
                  <span className={isDark ? "text-amber-200" : "text-amber-900"}>
                    {isZh
                      ? "未配置独立代理（当前走本机网络，多号并行共用同 IP 易关联）"
                      : "No dedicated proxy (shares host IP)"}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {a.proxyConfigured && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTestProxy(a)}
                    title={
                      isZh
                        ? "仅向该代理地址做 TCP 握手检测，不访问官方 AI 服务"
                        : "TCP socket check to your proxy only"
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Wifi className="h-2.5 w-2.5" />
                    {isZh ? "测连通" : "Ping"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setProxyDraft("");
                    setProxyEditorId((cur) => (cur === a.id ? null : a.id));
                  }}
                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {a.proxyConfigured
                    ? editingProxy
                      ? isZh
                        ? "收起"
                        : "Close"
                      : isZh
                        ? "更换代理"
                        : "Edit"
                    : isZh
                      ? "配置独立代理"
                      : "Set proxy"}
                </button>
                {a.proxyConfigured && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api.updateCliAccount(provider, a.id, { proxyUrl: null }))
                    }
                    className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[10px] text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                  >
                    {isZh ? "清除" : "Clear"}
                  </button>
                )}
              </div>
            </div>

            {duplicateProxyPeers.length > 0 && (
              <div className={`flex items-start gap-1 rounded border px-1.5 py-1 text-[10px] ${amberBannerCls}`}>
                <AlertTriangle className={`mt-0.5 h-3 w-3 shrink-0 ${amberIconCls}`} />
                <span>
                  {isZh
                    ? `与账号「${duplicateProxyPeers.map((p) => p.label).join("、")}」共用同一代理出口，建议为每个隔离账号配置不同的干净住宅/静态 IP。`
                    : `Shares the same proxy with ${duplicateProxyPeers.map((p) => p.label).join(", ")}. Assign a distinct clean IP per isolated account.`}
                </span>
              </div>
            )}

            {editingProxy && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[10px] text-slate-500">
                  {isZh
                    ? "支持 http://、https://、socks5://、socks4://（账号绑定后固定使用同一静态/住宅 IP，切勿单号频繁更换）："
                    : "Supports http(s)://, socks5://, socks4:// (bind 1 sticky static/residential IP per account):"}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={proxyDraft}
                    onChange={(e) => setProxyDraft(e.target.value)}
                    placeholder={
                      a.proxyConfigured && a.proxyDisplay
                        ? `${isZh ? "已绑定：" : "Bound: "}${a.proxyDisplay}`
                        : "socks5://user:pass@ip:port 或 http://127.0.0.1:7890"
                    }
                    className="min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                  />
                  <button
                    type="button"
                    disabled={busy || !proxyDraft.trim()}
                    onClick={async () => {
                      const val = proxyDraft.trim();
                      if (!val) return;
                      const ok = await run(() =>
                        api.updateCliAccount(provider, a.id, { proxyUrl: val }),
                      );
                      if (ok) {
                        setProxyDraft("");
                        setProxyEditorId(null);
                      }
                    }}
                    className="rounded bg-slate-900 px-2 py-1 text-[10.5px] text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {isZh ? "保存" : "Save"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {feedback && (
          <div className={`space-y-1.5 rounded border px-2 py-1.5 text-[10.5px] ${feedbackToneCls}`}>
            <div className="flex items-start justify-between gap-1.5">
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setProbeFeedback(null)}
                className="shrink-0 opacity-75 hover:opacity-100"
                aria-label={isZh ? "关闭提示" : "Dismiss"}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
            {feedback.exitHealth && (
              <div className="space-y-1 border-t border-current/15 pt-1 text-[10px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>
                    {isZh ? "真实出口 IP：" : "Exit IP: "}
                    <strong className="font-mono">
                      {feedback.exitHealth.exitIp || (isZh ? "未获取" : "N/A")}
                    </strong>
                  </span>
                  {(feedback.exitHealth.country || feedback.exitHealth.city) && (
                    <span>
                      {isZh ? "地区：" : "Geo: "}
                      {[feedback.exitHealth.country, feedback.exitHealth.city].filter(Boolean).join(" / ")}
                    </span>
                  )}
                  {feedback.exitHealth.org && (
                    <span className="truncate" title={feedback.exitHealth.org}>
                      ISP/ASN: {feedback.exitHealth.org}
                    </span>
                  )}
                  {feedback.exitHealth.timezone && (
                    <span>
                      {isZh ? "代理时区：" : "Proxy TZ: "}
                      <span className="font-mono">{feedback.exitHealth.timezone}</span>
                    </span>
                  )}
                </div>
                {feedback.exitHealth.timezoneMismatch && (
                  <div className="flex items-center gap-1 font-medium">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>
                      {isZh
                        ? `时区偏差提醒：本机时区 (${feedback.exitHealth.hostTimezone}) 与代理出口时区 (${feedback.exitHealth.timezone}) 不一致，隔离浏览器登录时会自动注入目标语言/时区线索。`
                        : `Timezone mismatch: host (${feedback.exitHealth.hostTimezone}) != proxy (${feedback.exitHealth.timezone}).`}
                    </span>
                  </div>
                )}
                {feedback.exitHealth.collidingAccounts && feedback.exitHealth.collidingAccounts.length > 0 && (
                  <div className="flex items-center gap-1 font-semibold">
                    <ShieldAlert className="h-3 w-3 shrink-0" />
                    <span>
                      {isZh
                        ? `出口 IP 碰撞警告：与账号「${feedback.exitHealth.collidingAccounts.map((x) => x.label).join("、")}」解析到相同出口 IP (${feedback.exitHealth.exitIp})，存在关联风控风险！`
                        : `Exit IP collision with ${feedback.exitHealth.collidingAccounts.map((x) => x.label).join(", ")} (${feedback.exitHealth.exitIp})!`}
                    </span>
                  </div>
                )}
                {!feedback.exitHealth.exitIp && feedback.exitHealth.exitProbeError && (
                  <div className="opacity-85">
                    {isZh
                      ? `出口 IP 探测未返回：${feedback.exitHealth.exitProbeError}（TCP 端口本身已连通）`
                      : `Exit IP probe note: ${feedback.exitHealth.exitProbeError}`}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {isGemini && renderLiveQuota(a)}
        {a.lastErrorMessage && (
          <div className="truncate text-[10.5px] text-rose-600" title={a.lastErrorMessage}>
            {a.lastErrorMessage}
          </div>
        )}
        {!a.isDefaultHost && (
          <div className="flex items-center gap-2">
            <code
              className="min-w-0 flex-1 truncate rounded bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-700"
              title={a.loginCommand}
            >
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
              className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50"
            >
              <Terminal className="h-3 w-3" />
              {isZh ? "终端登录" : "Terminal"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleIsolatedBrowserLogin(a)}
              title={
                isZh
                  ? "使用独立 Chrome/Edge Profile + 本机回环代理中继启动 OAuth 登录（不污染宿主机 Cookie，绕过 Google WebView 403 限制）"
                  : "Sign in via isolated external Chromium profile + loopback proxy relay"
              }
              className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-900 px-1.5 py-0.5 text-[10.5px] text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Globe className="h-3 w-3" />
              {isZh ? "隔离浏览器登录" : "Isolated OAuth"}
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {!a.isActive && a.enabled && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.activateCliAccount(provider, a.id))}
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <UserCheck className="h-3 w-3" />
              {isZh ? "设为主账号" : "Make active"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleLocalProbe(a)}
            title={
              isZh
                ? "仅检查本地目录结构，不发起任何网络请求"
                : "Local filesystem check only — zero network requests"
            }
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" />
            {isZh ? "探测登录态" : "Probe"}
          </button>
          {isGemini && (a.isDefaultHost || acctIsolationMode !== "dir") && (
            <button
              type="button"
              disabled={busy || Boolean(liveVerifyBlockedReason) || cooldownSec > 0 || !a.enabled}
              onClick={() => void handleLiveVerifyAgy(a)}
              title={
                liveVerifyBlockedReason ||
                (isZh
                  ? "谨慎使用：会向官方后端发起真实请求获取邮箱与配额（至少 60s 冷却）"
                  : "Manual real request to official backend for email & quota (>=60s cooldown)")
              }
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] disabled:cursor-not-allowed disabled:opacity-50 ${
                isDark
                  ? "border-amber-500/40 bg-amber-950/60 text-amber-100 hover:bg-amber-900/60"
                  : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
              }`}
            >
              <Activity className="h-3 w-3" />
              {cooldownSec > 0
                ? isZh
                  ? `实网核验 (${cooldownSec}s)`
                  : `Verify (${cooldownSec}s)`
                : isZh
                  ? "实网核验与配额"
                  : "Live quota"}
            </button>
          )}
          {a.healthStatus !== "ready" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => api.resetCliAccountHealth(provider, a.id))}
              className="inline-flex items-center gap-1 rounded border border-amber-200 px-1.5 py-0.5 text-[10.5px] text-amber-700 hover:bg-amber-50 disabled:opacity-50"
            >
              {a.healthStatus === "blocked" ? (isZh ? "人工解除隔离" : "Clear quarantine") : isZh ? "重置状态" : "Reset"}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => api.updateCliAccount(provider, a.id, { enabled: !a.enabled }))}
            className="rounded border border-slate-200 px-1.5 py-0.5 text-[10.5px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {a.enabled ? (isZh ? "停用" : "Disable") : isZh ? "启用" : "Enable"}
          </button>
          {!a.isDefaultHost && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void appConfirm(
                  isZh
                    ? `删除账号「${a.label}」？（同时清理本地隔离目录）`
                    : `Delete "${a.label}" and wipe its isolated profile?`,
                  { danger: true },
                ).then((ok) => {
                  if (ok) void run(() => api.deleteCliAccount(provider, a.id, true));
                });
              }}
              className="inline-flex items-center gap-1 rounded border border-rose-200 px-1.5 py-0.5 text-[10.5px] text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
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
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-left text-[11.5px] font-medium text-slate-700"
      >
        <span>{isZh ? "多账号与防封管理" : "Multi-account & anti-ban"}</span>
        <span className="text-[10px] text-slate-400">
          {open ? (isZh ? "收起" : "Hide") : isZh ? "展开" : "Show"}
        </span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <div className={`flex items-start gap-1.5 rounded-lg border p-2 text-[11px] leading-relaxed ${amberBannerCls}`}>
            <ShieldAlert className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${amberIconCls}`} />
            <span>
              {isZh
                ? "Tedcub 绝不提取或转发 OAuth Token，仅拉起官方 CLI 并指向各账号独立配置目录。默认「探测登录态」为 100% 零网络本地检查；请为每个隔离账号配置各自独立的干净出口代理（「一号一固定住宅/静态 IP」），勿频繁更换 IP 或高频轮询。"
                : "Tedcub never extracts or forwards OAuth tokens; it launches official CLIs against isolated directories. Default Probe is 100% zero-network. Assign one dedicated clean static/residential proxy per isolated account and avoid polling."}
            </span>
          </div>
          {isGemini && (
            <div className={`flex items-start gap-1.5 rounded-lg border p-2 text-[11px] leading-relaxed ${roseBannerCls}`}>
              <ShieldAlert className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${roseIconCls}`} />
              <span>
                {isZh
                  ? "实网核验与配额风险提示：点击「实网核验与配额」会调用本机 `agy login --status` / `agy usage --json` 向官方后端发起真实网络请求。频繁查询、冷却期内强查或同 IP 多号并发易触发 429 或风控；系统已强制禁用后台轮询并启用 ≥60s 单账号冷却，且因 agy OAuth 存于系统凭据库，仅支持对「宿主机默认账号」或已开启「OS 用户 / 容器 / WSL2 隔离」的账号发起实网核验。"
                  : "Live Verify & Quota warning: Clicking sends real requests via `agy login --status` & `agy usage --json` with your credentials. Frequent queries or shared-IP concurrency risk 429/flags; background polling is disabled and >=60s cooldown is enforced (supported only on host-default or OS-user / container / WSL2 sandboxed accounts)."}
              </span>
            </div>
          )}
          {error && (
            <div className={`rounded border px-2 py-1 text-[11px] ${roseBannerCls}`}>
              {error}
            </div>
          )}
          {!state ? (
            <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
          ) : (
            <>
              <div className="space-y-1.5">{state.accounts.map(renderAccount)}</div>
              <div className="space-y-1.5 rounded-lg border border-slate-200/80 bg-white/90 p-2">
                <div className="text-[10.5px] font-medium text-slate-700">
                  {isZh ? "新增隔离账号（建议顺便绑定独立干净出口代理）" : "Add isolated account (with optional dedicated proxy)"}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder={isZh ? "账号备注，如「备用工作号」" : "Account label"}
                    className="min-w-[140px] flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                  />
                  <input
                    value={newProxyUrl}
                    onChange={(e) => setNewProxyUrl(e.target.value)}
                    placeholder={
                      isZh
                        ? "独立干净出口代理（可选）如 socks5://user:pass@ip:port"
                        : "Clean proxy URL (optional) e.g. socks5://user:pass@ip:port"
                    }
                    className="min-w-[200px] flex-[1.4] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10.5px]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const l = newLabel.trim();
                      const p = newProxyUrl.trim();
                      const ok = await run(() =>
                        api.addCliAccount(provider, {
                          ...(l ? { label: l } : {}),
                          ...(p ? { proxyUrl: p } : {}),
                        }),
                      );
                      if (ok) {
                        setNewLabel("");
                        setNewProxyUrl("");
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                    {isZh ? "新增隔离账号" : "Add account"}
                  </button>
                </div>
              </div>
              <div className="space-y-1.5 rounded border border-slate-200/80 bg-white/90 p-2">
                <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>{isZh ? "调度模式" : "Routing"}</span>
                  <select
                    value={state.routingPolicy}
                    disabled={busy}
                    onChange={(e) =>
                      void run(() =>
                        api.updateCliAccountPolicy(provider, {
                          routingPolicy: e.target.value as "sticky" | "auto-failover",
                        }),
                      )
                    }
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
                          api.updateCliAccountPolicy(provider, {
                            rebalanceToPrimary: e.target.checked,
                          }),
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                  </label>
                )}
                {numField(
                  isZh ? "单账号并发上限 (1-3)" : "Max concurrent / account (1-3)",
                  state.maxConcurrentPerAccount,
                  "maxConcurrentPerAccount",
                  1,
                  3,
                  1,
                )}
                {numField(
                  isZh ? "最小切号间隔秒 (30-600)" : "Min switch interval s (30-600)",
                  state.minSwitchIntervalSec,
                  "minSwitchIntervalSec",
                  30,
                  600,
                  10,
                )}
                {numField(
                  isZh ? "最小请求间隔 ms (0-10000)" : "Min request gap ms (0-10000)",
                  state.minRequestGapMs,
                  "minRequestGapMs",
                  0,
                  10000,
                  100,
                )}
                {numField(
                  isZh ? "故障换手延迟中位数 s (0-180)" : "Failover handoff median s (0-180)",
                  state.failoverHandoffGapSec ?? 20,
                  "failoverHandoffGapSec",
                  0,
                  180,
                  5,
                )}
                {numField(
                  isZh ? "单号每小时软上限 (0=不限)" : "Soft hourly limit / acct (0=off)",
                  state.softHourlyLimitPerAccount ?? 0,
                  "softHourlyLimitPerAccount",
                  0,
                  500,
                  10,
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
