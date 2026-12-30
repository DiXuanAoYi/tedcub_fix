import { AlertTriangle, RefreshCw, Settings2, ShieldAlert, X } from "lucide-react";
import type { CoreHealthAlert } from "../api";
import { useAppPreferences } from "../preferences";

interface CoreHealthAlertBannerProps {
  alert: CoreHealthAlert | null;
  recovering: boolean;
  onRestartCore: () => void;
  onOpenModelSettings: () => void;
  onDismiss: () => void;
}

/**
 * Floating, zero-layout-impact runtime health alert banner.
 * Renders nothing when healthy; surfaces actionable one-click recovery when the local core
 * loses its OS security/keychain session or when a model provider's authentication expires.
 */
export function CoreHealthAlertBanner({
  alert,
  recovering,
  onRestartCore,
  onOpenModelSettings,
  onDismiss,
}: CoreHealthAlertBannerProps) {
  const { language, resolvedTheme } = useAppPreferences();
  if (!alert || alert.dismissed) return null;

  const isEn = language === "en";
  const isDark = resolvedTheme === "dark";
  const isError = alert.severity === "error" || alert.kind === "security_session_stale";
  const isStaleSession = alert.kind === "security_session_stale";

  const title = isEn
    ? isStaleSession
      ? "OS security session changed — restart local core to restore model auth"
      : alert.kind === "provider_tls_broken"
        ? "HTTPS certificate verification failed"
        : "Model authentication expired — current channel unavailable"
    : alert.title;

  const subtext = isEn
    ? isStaleSession
      ? alert.autoRestartScheduled
        ? "Auto-recovery is queued once active chats finish, or restart now (~3s)."
        : alert.canRestartCore
          ? "Click Restart Core (~3s) to reattach Keychain & TLS trust without re-logging in."
          : "Restart the local core service manually to reattach Keychain & TLS trust without re-logging in."
      : "Open Model Settings to re-authenticate or switch to another available model."
    : alert.actionHint || alert.detail;

  const containerThemeCls = isError
    ? isDark
      ? "border-rose-500/40 bg-[#2a1218] text-rose-50 shadow-black/45"
      : "border-rose-200 bg-[#fff5f6] text-rose-950 shadow-rose-950/10"
    : isDark
      ? "border-amber-500/40 bg-[#281c0f] text-amber-50 shadow-black/45"
      : "border-amber-200 bg-[#fffbeb] text-amber-950 shadow-amber-950/10";

  const iconBadgeCls = isError
    ? isDark
      ? "bg-rose-500/20 text-rose-300"
      : "bg-rose-100 text-rose-600"
    : isDark
      ? "bg-amber-500/20 text-amber-300"
      : "bg-amber-100 text-amber-700";

  const subtextCls = isError
    ? isDark
      ? "text-rose-200/85"
      : "text-rose-800/90"
    : isDark
      ? "text-amber-200/85"
      : "text-amber-800/90";

  const primaryBtnCls = isError
    ? isDark
      ? "bg-rose-500 text-slate-950 hover:bg-rose-400"
      : "bg-rose-600 text-white hover:bg-rose-700"
    : isDark
      ? "bg-amber-500 text-slate-950 hover:bg-amber-400"
      : "bg-amber-600 text-white hover:bg-amber-700";

  const secondaryBtnCls = isDark
    ? "border-white/20 bg-white/10 text-inherit hover:bg-white/15"
    : "border-current/20 bg-white/80 text-inherit hover:bg-white";

  const dismissBtnCls = isDark ? "hover:bg-white/10" : "hover:bg-black/5";

  return (
    <div
      role="alert"
      data-no-drag="true"
      className={`fixed left-1/2 top-3 z-[70] flex w-[min(92vw,700px)] -translate-x-1/2 items-start gap-3 rounded-2xl border px-4 py-3 shadow-xl transition-colors max-md:top-[max(0.5rem,env(safe-area-inset-top,0px))] max-md:w-[calc(100vw-20px)] max-md:flex-col max-md:gap-2.5 max-md:px-3.5 ${containerThemeCls}`}
    >
      <span
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconBadgeCls}`}
      >
        {isStaleSession ? (
          <ShieldAlert className="h-4 w-4" />
        ) : (
          <AlertTriangle className="h-4 w-4" />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold leading-snug">{title}</div>
        <div className={`mt-0.5 text-[12px] leading-relaxed ${subtextCls}`}>
          {subtext}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 self-center max-md:w-full max-md:justify-end">
        {alert.canRestartCore && (
          <button
            type="button"
            disabled={recovering}
            onClick={onRestartCore}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium transition-colors disabled:opacity-60 ${primaryBtnCls}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recovering ? "animate-spin" : ""}`} />
            {recovering
              ? isEn
                ? "Restarting…"
                : "正在重启核心…"
              : isEn
                ? "Restart Core"
                : "立即重启核心恢复"}
          </button>
        )}

        {!isStaleSession && (
          <button
            type="button"
            onClick={onOpenModelSettings}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-colors ${secondaryBtnCls}`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            {isEn ? "Model Settings" : "前往模型设置"}
          </button>
        )}

        <button
          type="button"
          onClick={onDismiss}
          title={isEn ? "Dismiss" : "暂时关闭提醒"}
          aria-label={isEn ? "Dismiss alert" : "关闭提醒"}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg opacity-70 transition-colors hover:opacity-100 ${dismissBtnCls}`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
