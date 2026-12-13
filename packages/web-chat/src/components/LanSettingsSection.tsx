import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { encode as encodeQr } from "uqr";
import { api, type LanAccessStatus, type LanSleepGuardMode } from "../api";
import { useAppPreferences } from "../preferences";

function QrCodeSvg({ value, size = 148 }: { value: string; size?: number }) {
  const matrix = useMemo(() => {
    try {
      return encodeQr(value, { ecc: "M", border: 2 });
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) return null;
  const count = matrix.size;

  return (
    <div
      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-slate-200/90 bg-white p-2 shadow-2xs"
      style={{ backgroundColor: "#ffffff" }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${count} ${count}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label="LAN Pairing QR Code"
      >
        <rect width={count} height={count} fill="#ffffff" />
        {matrix.data.map((row, y) =>
          row.map((dark, x) =>
            dark ? (
              <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0f172a" />
            ) : null,
          ),
        )}
      </svg>
    </div>
  );
}

function PillToggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? "border-transparent bg-slate-900"
          : "border-slate-300/90 bg-slate-200/90"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[17px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

const TAILSCALE_DOWNLOAD_URL = "https://tailscale.com/download";

function formatEndpointLabel(
  ep: { interfaceName: string; kind: "lan" | "tailscale" | "other" },
  isZh: boolean,
): string {
  if (ep.kind === "tailscale") return "Tailscale";
  if (ep.interfaceName === "en0") return "Wi-Fi";
  if (/^utun\d*$/i.test(ep.interfaceName)) {
    return isZh ? `虚拟隧道 (${ep.interfaceName})` : `VPN (${ep.interfaceName})`;
  }
  return ep.interfaceName;
}

type SleepPresetKey = "off" | "60" | "120" | "240" | "0";

const SLEEP_PRESET_OPTIONS: Array<{
  key: SleepPresetKey;
  minutes?: number;
  labelZh: string;
  labelEn: string;
}> = [
  { key: "off", labelZh: "跟随系统", labelEn: "System" },
  { key: "60", minutes: 60, labelZh: "1 小时后", labelEn: "1 hour" },
  { key: "120", minutes: 120, labelZh: "2 小时后", labelEn: "2 hours" },
  { key: "240", minutes: 240, labelZh: "4 小时后", labelEn: "4 hours" },
  { key: "0", minutes: 0, labelZh: "永不休眠", labelEn: "Never" },
];

function describeSleepPolicy(
  mode: LanSleepGuardMode,
  minutes: number,
  isZh: boolean,
): string {
  if (mode === "off") {
    return isZh
      ? "不主动阻止休眠，交由 Mac 系统设置控制（仅单对话开「防休眠」跑任务时保活）。"
      : "Follows macOS system sleep (only keeps awake during active turns with per-chat Keep Awake).";
  }
  const durationText = minutes > 0 ? formatIdleRemaining(minutes * 60_000, isZh) : "";
  if (mode === "ac-only") {
    if (minutes > 0) {
      return isZh
        ? `插电源时熄屏不断连；无任务且无操作 ${durationText}后自动休眠（拔电正常休眠）。`
        : `Stay reachable on AC power; auto-sleep after ${durationText} of inactivity (sleeps normally on battery).`;
    }
    return isZh
      ? "插电源时一直保持不断连，不会自动休眠（拔电后按系统正常休眠）。"
      : "Stay awake indefinitely while on AC power (sleeps normally on battery).";
  }
  if (minutes > 0) {
    return isZh
      ? `插电与电池供电均保持不断连；无任务且无操作 ${durationText}后自动休眠。`
      : `Stay reachable on AC and battery; auto-sleep after ${durationText} of inactivity.`;
  }
  return isZh
    ? "插电与电池供电均一直保持不断连，不会自动休眠（注意电量消耗）。"
    : "Always stay awake on AC and battery until switched off.";
}

function formatIdleRemaining(ms: number, isZh: boolean): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) {
    return isZh ? `${hours} 小时 ${mins} 分钟` : `${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return isZh ? `${hours} 小时` : `${hours}h`;
  }
  return isZh ? `${mins} 分钟` : `${mins}m`;
}

export function LanSettingsSection() {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [status, setStatus] = useState<LanAccessStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedEndpointIp, setSelectedEndpointIp] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<"url" | "code" | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const next = await api.getLanStatus();
      setStatus(next);
      setErrorMsg(null);
      if (next.endpoints && next.endpoints.length > 0) {
        setSelectedEndpointIp((cur) =>
          cur && next.endpoints?.some((ep) => ep.ip === cur)
            ? cur
            : next.endpoints![0].ip,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const onFocus = () => {
      void loadStatus();
    };
    window.addEventListener("tedcub:window-focus", onFocus);
    return () => window.removeEventListener("tedcub:window-focus", onFocus);
  }, [loadStatus]);

  const handleToggleEnabled = async (nextEnabled: boolean) => {
    if (saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const next = await api.updateLanConfig({ enabled: nextEnabled });
      setStatus(next);
      if (next.endpoints && next.endpoints.length > 0) {
        setSelectedEndpointIp((cur) =>
          cur && next.endpoints?.some((ep) => ep.ip === cur)
            ? cur
            : next.endpoints![0].ip,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSelectSleepPreset = async (presetKey: SleepPresetKey, minutes?: number) => {
    if (saving) return;
    const currentMode = status?.sleepGuardMode ?? "ac-only";
    const currentMinutes = status?.sleepGuardIdleMinutes ?? 120;
    if (presetKey === "off") {
      if (currentMode === "off") return;
      setSaving(true);
      setErrorMsg(null);
      try {
        const next = await api.updateLanConfig({ sleepGuardMode: "off" });
        setStatus(next);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
      return;
    }

    const nextMode: LanSleepGuardMode = currentMode === "always" ? "always" : "ac-only";
    const nextMinutes = minutes ?? 120;
    if (currentMode === nextMode && currentMinutes === nextMinutes) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const next = await api.updateLanConfig({
        sleepGuardMode: nextMode,
        sleepGuardIdleMinutes: nextMinutes,
      });
      setStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBatteryAwake = async (allowOnBattery: boolean) => {
    if (saving) return;
    const nextMode: LanSleepGuardMode = allowOnBattery ? "always" : "ac-only";
    if ((status?.sleepGuardMode ?? "ac-only") === nextMode) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const next = await api.updateLanConfig({ sleepGuardMode: nextMode });
      setStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRotatePasscode = async () => {
    if (saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const next = await api.rotateLanPasscode();
      setStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (text: string, key: "url" | "code") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleLogoutPhone = async () => {
    try {
      await api.logoutLan();
      window.dispatchEvent(new CustomEvent("tedcub:lan-auth-required"));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const endpoints = status?.endpoints ?? [];
  const hasTailscaleEndpoint = endpoints.some((ep) => ep.kind === "tailscale");
  const activeEndpoint =
    endpoints.find((ep) => ep.ip === selectedEndpointIp) || endpoints[0] || null;
  const listenerErrors = status?.listener?.errors ?? {};
  const sleepGuard = status?.sleepGuard;
  const effectiveSleepMode: LanSleepGuardMode = status?.sleepGuardMode ?? "ac-only";
  const effectiveIdleMinutes = status?.sleepGuardIdleMinutes ?? 120;
  const activeSleepPresetKey: SleepPresetKey | null =
    effectiveSleepMode === "off"
      ? "off"
      : effectiveIdleMinutes === 60 ||
          effectiveIdleMinutes === 120 ||
          effectiveIdleMinutes === 240 ||
          effectiveIdleMinutes === 0
        ? (String(effectiveIdleMinutes) as SleepPresetKey)
        : null;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-slate-900">
          <Smartphone className="h-4 w-4 text-slate-500" />
          {isZh ? "手机端与局域网访问" : "Mobile & LAN Access"}
        </h3>
        {status && (
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              status.enabled
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-slate-200 bg-slate-50 text-slate-500"
            }`}
          >
            {status.enabled
              ? isZh
                ? "已开启"
                : "Enabled"
              : isZh
                ? "未开启"
                : "Off"}
          </span>
        )}
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-3 text-xs text-slate-500">
          {isZh ? "正在检测本机局域网状态..." : "Checking local network status..."}
        </div>
      ) : status && !status.isLoopback ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              {isZh ? "当前正在手机 / 局域网端浏览" : "Connected via LAN"}
            </div>
            <p className="text-[11.5px] leading-relaxed text-slate-500">
              {isZh
                ? "为保障本机安全，开关局域网或重置访问码需在电脑端「常规设置」中操作。"
                : "LAN toggle and passcode rotation are restricted to the desktop host."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogoutPhone()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{isZh ? "退出当前设备" : "Lock This Device"}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
          {/* Master Toggle Row */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12.5px] font-semibold text-slate-900">
                {isZh ? "允许同局域网手机访问" : "Allow LAN Mobile Access"}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
                {isZh ? (
                  <>
                    零额外后台进程。开启后同 Wi-Fi（或{" "}
                    <a
                      href={TAILSCALE_DOWNLOAD_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-blue-600 underline decoration-blue-600/35 underline-offset-2 hover:text-blue-700"
                    >
                      Tailscale
                    </a>
                    ）下的 iPhone 可直接扫码同步对话进度与审批。
                  </>
                ) : (
                  <>
                    Zero extra daemon. Access Tedcub from your phone on the same Wi-Fi or{" "}
                    <a
                      href={TAILSCALE_DOWNLOAD_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-blue-600 underline decoration-blue-600/35 underline-offset-2 hover:text-blue-700"
                    >
                      Tailscale
                    </a>
                    .
                  </>
                )}
              </p>
            </div>
            <PillToggle
              checked={Boolean(status?.enabled)}
              onChange={(next) => void handleToggleEnabled(next)}
              disabled={saving}
              label={isZh ? "允许同局域网手机访问" : "Allow LAN Mobile Access"}
            />
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700">
              {errorMsg}
            </div>
          )}

          {status?.enabled && (
            <>
              <div className="border-t border-slate-200/70 pt-3">
                {endpoints.length === 0 ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11.5px] text-amber-800">
                    <span>
                      {isZh
                        ? "未检测到活跃的局域网 IPv4 网卡，请确认电脑已连接 Wi-Fi 或网线。"
                        : "No active LAN IPv4 interface detected. Check your Wi-Fi connection."}
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadStatus()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-50"
                    >
                      <RefreshCw className="h-3 w-3" />
                      {isZh ? "刷新" : "Refresh"}
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    {activeEndpoint && (
                      <div className="flex shrink-0 flex-col items-center gap-1.5">
                        <QrCodeSvg value={activeEndpoint.pairUrl} size={136} />
                        <span className="text-[10.5px] text-slate-400">
                          {isZh ? "iPhone 相机扫码直连" : "Scan with iPhone Camera"}
                        </span>
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-2.5">
                      {/* Interface tabs + Tailscale quick-start link */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {endpoints.map((ep) => {
                          const active = activeEndpoint?.ip === ep.ip;
                          const tag = formatEndpointLabel(ep, isZh);
                          return (
                            <button
                              key={ep.ip}
                              type="button"
                              onClick={() => setSelectedEndpointIp(ep.ip)}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                                active
                                  ? "border-slate-900 bg-white text-slate-900"
                                  : "border-slate-200/80 bg-white/60 text-slate-600 hover:bg-white"
                              }`}
                            >
                              <Wifi className="h-3 w-3" />
                              <span>{tag}</span>
                            </button>
                          );
                        })}
                        {!hasTailscaleEndpoint && (
                          <a
                            href={TAILSCALE_DOWNLOAD_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={
                              isZh
                                ? "不在同一 Wi-Fi？在电脑和手机安装 Tailscale 并登录同一账号，刷新即可支持远程直连"
                                : "Access outside local Wi-Fi: install Tailscale on both devices and refresh"
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-blue-200 bg-blue-50/50 px-2.5 py-1 text-[11px] font-medium text-blue-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                          >
                            <span>Tailscale</span>
                            <ExternalLink className="h-2.5 w-2.5 opacity-75" />
                          </a>
                        )}
                      </div>

                      {/* Direct URL */}
                      {activeEndpoint && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-slate-500">
                            {isZh ? "手机访问地址" : "Mobile URL"}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <code className="min-w-0 flex-1 truncate rounded-lg border border-slate-200/90 bg-white px-2.5 py-1.5 font-mono text-[11.5px] text-slate-800 select-all">
                              {activeEndpoint.url}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopy(activeEndpoint.url, "url")}
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
                            >
                              {copiedKey === "url" ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{copiedKey === "url" ? (isZh ? "已复制" : "Copied") : (isZh ? "复制" : "Copy")}</span>
                            </button>
                          </div>
                          {listenerErrors[activeEndpoint.ip] && (
                            <p className="text-[11px] text-amber-700">
                              {isZh ? "端口监听告警：" : "Bind notice: "}
                              {listenerErrors[activeEndpoint.ip]}
                            </p>
                          )}
                        </div>
                      )}

                      {/* 6-digit Passcode */}
                      {status.passcode && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-slate-500">
                            {isZh ? "6 位访问码（免扫码时输入）" : "6-Digit Passcode"}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="rounded-lg border border-slate-200/90 bg-white px-3 py-1 font-mono text-[13.5px] font-semibold tracking-[0.2em] text-slate-900 select-all">
                              {status.passcode}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopy(status.passcode!, "code")}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11px] font-medium text-slate-700 transition hover:border-slate-300 hover:text-slate-900"
                            >
                              {copiedKey === "code" ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{copiedKey === "code" ? (isZh ? "已复制" : "Copied") : (isZh ? "复制" : "Copy")}</span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleRotatePasscode()}
                              title={isZh ? "使已配对设备全部失效并生成新访问码" : "Invalidate sessions and issue a new passcode"}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200/90 bg-white px-2.5 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:text-slate-900 disabled:opacity-45"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>{isZh ? "重置访问码" : "Rotate"}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1 text-[11px] leading-relaxed text-slate-500">
                        <p>
                          {isZh
                            ? "Safari 打开后点击底部「分享 → 添加到主屏幕」，即可像微信一样全屏运行在手机桌面。"
                            : "In iOS Safari, tap Share → Add to Home Screen for a full-screen app experience."}
                        </p>
                        {!hasTailscaleEndpoint && (
                          <p>
                            {isZh ? (
                              <>
                                跨网远程访问：电脑与手机安装{" "}
                                <a
                                  href={TAILSCALE_DOWNLOAD_URL}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-blue-600 underline decoration-blue-600/35 underline-offset-2 hover:text-blue-700"
                                >
                                  Tailscale
                                </a>{" "}
                                并登录同一账号，刷新此处即可切换「Tailscale」入口。
                              </>
                            ) : (
                              <>
                                Remote access away from Wi-Fi: install{" "}
                                <a
                                  href={TAILSCALE_DOWNLOAD_URL}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-blue-600 underline decoration-blue-600/35 underline-offset-2 hover:text-blue-700"
                                >
                                  Tailscale
                                </a>{" "}
                                on both devices, sign in, and refresh here.
                              </>
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Mac Auto-Sleep Policy (Single unified rule) */}
              <div className="space-y-2.5 border-t border-slate-200/70 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px] font-semibold text-slate-900">
                    {isZh ? "Mac 自动休眠" : "Mac Auto-Sleep"}
                  </div>
                  {sleepGuard && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                        sleepGuard.active
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : sleepGuard.idleTimedOut
                            ? "border-amber-200 bg-amber-50 text-amber-700"
                            : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      {sleepGuard.active
                        ? effectiveSleepMode === "off"
                          ? isZh
                            ? "单对话任务保活中"
                            : "Awake (per-chat)"
                          : (sleepGuard.idleTimeoutMs ?? 0) > 0 && sleepGuard.idleRemainingMs != null
                            ? isZh
                              ? `保活中 · 约 ${formatIdleRemaining(sleepGuard.idleRemainingMs, true)}后休眠`
                              : `Awake · ~${formatIdleRemaining(sleepGuard.idleRemainingMs, false)} left`
                            : isZh
                              ? "保活中 · 永不休眠"
                              : "Awake · Never sleeps"
                        : sleepGuard.idleTimedOut
                          ? isZh
                            ? "已超时释放 · 即将休眠"
                            : "Timed out · Sleeping soon"
                          : effectiveSleepMode === "off"
                            ? isZh
                              ? "跟随系统"
                              : "System default"
                            : sleepGuard.supported
                              ? isZh
                                ? "未保活 · 跟随系统"
                                : "Idle · System sleep"
                              : isZh
                                ? "仅支持 macOS"
                                : "macOS only"}
                    </span>
                  )}
                </div>

                <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white/70 p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {SLEEP_PRESET_OPTIONS.map((opt) => {
                      const active = activeSleepPresetKey === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSelectSleepPreset(opt.key, opt.minutes)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition disabled:opacity-50 ${
                            active
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-200/85 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900"
                          }`}
                        >
                          {isZh ? opt.labelZh : opt.labelEn}
                        </button>
                      );
                    })}
                  </div>

                  <p className="text-[11px] leading-relaxed text-slate-600">
                    {describeSleepPolicy(effectiveSleepMode, effectiveIdleMinutes, isZh)}
                  </p>

                  {effectiveSleepMode !== "off" && (
                    <div className="flex items-center justify-between gap-3 border-t border-slate-200/60 pt-2.5">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-slate-800">
                          {isZh ? "使用电池时也保持唤醒" : "Keep awake on battery too"}
                        </div>
                        <p className="text-[10.5px] text-slate-500">
                          {isZh
                            ? "默认仅插电时保活；开启后拔掉电源也会按上方时间不断连。"
                            : "Off by default (AC only). Turn on to keep reachable on battery."}
                        </p>
                      </div>
                      <PillToggle
                        checked={effectiveSleepMode === "always"}
                        onChange={(checked) => void handleToggleBatteryAwake(checked)}
                        disabled={saving}
                        label={isZh ? "使用电池时也保持唤醒" : "Keep awake on battery too"}
                      />
                    </div>
                  )}
                </div>

                <p className="text-[11px] leading-relaxed text-slate-500">
                  {isZh
                    ? "注：macOS 熄屏/锁屏 ≠ 休眠（开盖仍可连）；完全合盖且未接外屏时硬件会强制休眠。"
                    : "Note: Display sleep does not disconnect LAN when open. Closing a MacBook lid without an external display triggers hardware sleep."}
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
