import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  Loader2,
  Power,
  RefreshCw,
  Smartphone,
} from "lucide-react";
import { api, type IosSimulatorPluginStatus } from "../../api";
import { useAppPreferences } from "../../preferences";

/**
 * External On-Demand iOS Simulator Right-Pane Tab.
 *
 * Lifecycle discipline:
 * - Never auto-starts at app launch; boots on demand when this tab is mounted & visible.
 * - Immediately posts `tedcub-sim-visibility` + `/api/plugins/ios-simulator/sleep` whenever
 *   the right pane collapses or another tab becomes active (stops GPU IOSurface capture immediately).
 * - Actual tab close (`×`) is handled in `App.tsx` via `api.notifyIosSimulatorTabClosed()`,
 *   which shuts down the CoreSimulator VM and stops the plugin Node process cleanly to 0 processes.
 */
export function IosSimulatorTab({
  isVisible,
  onStatusChange,
}: {
  isVisible: boolean;
  onStatusChange?: (status: IosSimulatorPluginStatus) => void;
}) {
  const { language } = useAppPreferences();
  const isEn = language === "en";
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const [status, setStatus] = useState<IosSimulatorPluginStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [frameSrcKey, setFrameSrcKey] = useState(0);

  const syncStatus = useCallback(
    (next: IosSimulatorPluginStatus) => {
      setStatus(next);
      onStatusChange?.(next);
    },
    [onStatusChange],
  );

  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const wasVisibleRef = useRef(false);

  const ensureReady = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.getIosSimulatorStatus(true);
      syncStatus(res.status);
      if (res.status.installed && res.status.enabled && isVisibleRef.current) {
        const wasRunning = res.status.running;
        if (!wasRunning) setStarting(true);
        try {
          const started = await api.startIosSimulatorPlugin();
          if (started.status) syncStatus(started.status);
          if (!started.ok) {
            setErrorMsg(started.error || (isEn ? "Failed to start simulator service" : "启动模拟器服务失败"));
          } else if (!wasRunning) {
            setFrameSrcKey((k) => k + 1);
          }
        } finally {
          if (!wasRunning) setStarting(false);
        }
      }
    } catch (err) {
      setErrorMsg((err as Error).message || (isEn ? "Failed to load simulator plugin" : "无法读取模拟器插件状态"));
    } finally {
      setLoading(false);
    }
  }, [isEn, syncStatus]);

  useEffect(() => {
    void ensureReady();
  }, [ensureReady]);

  // Immediately sleep/wake IOSurface capture helpers when pane collapses or switches tab,
  // and cleanly wake/restart the sidecar if the hidden idle reaper stopped it while collapsed.
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      try {
        win.postMessage({ type: "tedcub-sim-visibility", hidden: !isVisible }, "*");
      } catch {
        // ignore cross-frame race
      }
    }
    if (!isVisible) {
      wasVisibleRef.current = false;
      if (status?.running) {
        void api.sleepIosSimulatorPlugin().catch(() => {});
      }
      return;
    }

    const becameVisible = !wasVisibleRef.current;
    wasVisibleRef.current = true;
    if (becameVisible && status?.installed && status?.enabled) {
      let cancelled = false;
      void (async () => {
        try {
          const latest = await api.getIosSimulatorStatus(false);
          if (cancelled) return;
          const wasRunning = latest.status.running;
          const started = await api.startIosSimulatorPlugin();
          if (cancelled) return;
          if (started.status) syncStatus(started.status);
          if (started.ok && !wasRunning) {
            setFrameSrcKey((k) => k + 1);
          } else if (started.ok) {
            try {
              iframeRef.current?.contentWindow?.postMessage(
                { type: "tedcub-sim-visibility", hidden: false },
                "*",
              );
            } catch {
              // ignore cross-frame race
            }
          }
        } catch {
          // ignore transient wake error; user can retry
        }
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [isVisible, status?.installed, status?.enabled, status?.running, syncStatus]);

  // Safety net: sleep helpers if tab unmounts while server is still running
  useEffect(() => {
    return () => {
      void api.sleepIosSimulatorPlugin().catch(() => {});
    };
  }, []);

  const handleInstall = async () => {
    setInstalling(true);
    setErrorMsg(null);
    try {
      const res = await api.installIosSimulatorPlugin({ enableAfter: true, updateIfExists: true });
      syncStatus(res.status);
      if (res.ok) {
        setStarting(true);
        try {
          const started = await api.startIosSimulatorPlugin();
          if (started.status) syncStatus(started.status);
          setFrameSrcKey((k) => k + 1);
        } finally {
          setStarting(false);
        }
      }
    } catch (err) {
      setErrorMsg((err as Error).message || (isEn ? "Installation failed" : "从 GitHub 安装失败"));
    } finally {
      setInstalling(false);
    }
  };

  const handleEnableAndStart = async () => {
    setStarting(true);
    setErrorMsg(null);
    try {
      const toggled = await api.toggleIosSimulatorPlugin({ enabled: true });
      syncStatus(toggled.status);
      const started = await api.startIosSimulatorPlugin();
      if (started.status) syncStatus(started.status);
      setFrameSrcKey((k) => k + 1);
    } catch (err) {
      setErrorMsg((err as Error).message || (isEn ? "Failed to enable plugin" : "启用失败"));
    } finally {
      setStarting(false);
    }
  };

  if (loading || starting || installing) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#fafbfc] px-6 text-center">
        <Loader2 className="h-5 w-5 animate-spin text-sky-600" />
        <div className="text-[13px] font-medium text-slate-800">
          {installing
            ? isEn
              ? "Cloning from GitHub & compiling native helpers…"
              : "正在从 GitHub 拉取并编译原生助手…"
            : starting
              ? isEn
                ? "Starting on-demand iOS Simulator service…"
                : "正在按需拉起 iOS 模拟器服务…"
              : isEn
                ? "Checking iOS Simulator plugin…"
                : "正在检查 iOS 模拟器插件状态…"}
        </div>
        <div className="max-w-xs text-[11px] leading-relaxed text-slate-400">
          {installing
            ? isEn
              ? "First-time install fetches hooosberg/antigravity-ios-simulator and compiles Swift/ObjC helpers (~5s)."
              : "首次安装会从 GitHub 浅克隆 hooosberg/antigravity-ios-simulator 并本机编译 3 个轻量化原生助手（约 5 秒）。"
            : isEn
              ? "Zero background processes when closed."
              : "平时零后台驻留，关闭标签页将自动关机并停服。"}
        </div>
      </div>
    );
  }

  if (status && !status.platformSupported) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#fafbfc] px-6 text-center">
        <Smartphone className="h-7 w-7 text-slate-300" />
        <div className="text-[13px] font-semibold text-slate-800">
          {isEn ? "macOS Required" : "仅支持 macOS"}
        </div>
        <p className="max-w-xs text-[11.5px] leading-relaxed text-slate-500">
          {isEn
            ? "The iOS Simulator plugin relies on Apple Xcode & CoreSimulator on macOS."
            : "iOS 模拟器外接插件依赖本机 macOS Xcode 与 CoreSimulator 框架。"}
        </p>
      </div>
    );
  }

  if (!status || !status.installed) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3.5 bg-[#fafbfc] px-6 text-center">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 ring-1 ring-sky-200/70">
          <Smartphone className="h-5 w-5" />
        </span>
        <div>
          <div className="text-[13.5px] font-semibold text-slate-900">
            {isEn ? "Install iOS Simulator Plugin" : "安装 iOS 模拟器外接插件"}
          </div>
          <p className="mt-1 max-w-xs text-[11.5px] leading-relaxed text-slate-500">
            {isEn
              ? "Fetched on demand from GitHub (hooosberg/antigravity-ios-simulator). Auto-shuts down VM and stops service when you close this tab."
              : "按需从 GitHub 拉取（hooosberg/antigravity-ios-simulator）并本机编译，不污染主干。关闭此标签页即自动关闭模拟器虚拟机并停服归零。"}
          </p>
        </div>

        {status && !status.xcodeAvailable && (
          <div className="flex max-w-xs items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-left text-[11px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
            <span>
              {isEn
                ? "Xcode / simctl not detected yet. Install Xcode first before installing."
                : "暂未检测到本机 Xcode / simctl，请先安装并打开过一次 Xcode。"}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="max-w-xs rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
            {errorMsg}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleInstall()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-[12px] font-medium text-white shadow-xs transition hover:bg-slate-800"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{isEn ? "Install from GitHub" : "从 GitHub 拉取并安装"}</span>
        </button>
      </div>
    );
  }

  if (!status.enabled) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#fafbfc] px-6 text-center">
        <Power className="h-6 w-6 text-slate-400" />
        <div className="text-[13px] font-semibold text-slate-800">
          {isEn ? "iOS Simulator Plugin Disabled" : "iOS 模拟器插件当前已关闭"}
        </div>
        <button
          type="button"
          onClick={() => void handleEnableAndStart()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-[12px] font-medium text-white transition hover:bg-slate-800"
        >
          <span>{isEn ? "Enable & Launch" : "启用并打开"}</span>
        </button>
      </div>
    );
  }

  if (errorMsg || !status.running) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#fafbfc] px-6 text-center">
        <AlertTriangle className="h-6 w-6 text-amber-500" />
        <div className="text-[13px] font-semibold text-slate-800">
          {isEn ? "Simulator Service Unavailable" : "模拟器服务暂未就绪"}
        </div>
        {errorMsg && (
          <p className="max-w-xs text-[11.5px] leading-relaxed text-slate-500">{errorMsg}</p>
        )}
        <button
          type="button"
          onClick={() => void ensureReady()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>{isEn ? "Retry" : "重试启动"}</span>
        </button>
      </div>
    );
  }

  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost");
  // Connect directly to the sidecar's ephemeral localhost port on the same machine so WebKit
  // gives it a dedicated HTTP/1.1 connection pool (no contention with main-app SSE streams)
  // and zero proxy hops. LAN clients fall back to the server proxy automatically.
  const iframeSrc =
    isLocalHost && status.port
      ? `http://127.0.0.1:${status.port}/`
      : "/api/plugins/ios-simulator/proxy/";

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#fafbfc]">
      <iframe
        key={`${frameSrcKey}-${status.port ?? "proxy"}`}
        ref={iframeRef}
        src={iframeSrc}
        title={isEn ? "iOS Simulator" : "iOS 模拟器"}
        onLoad={() => {
          const win = iframeRef.current?.contentWindow;
          if (win) {
            try {
              win.postMessage({ type: "tedcub-sim-visibility", hidden: !isVisible }, "*");
            } catch {
              // ignore
            }
          }
        }}
        className="h-full w-full flex-1 border-0 bg-[#fafbfc]"
      />
    </div>
  );
}
