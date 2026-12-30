import React, { useEffect, useState } from "react";
import { appConfirm } from "../utils/app-dialog";
import {
  Download,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Smartphone,
  Trash2,
} from "lucide-react";

interface AndroidEmulatorStatus {
  installed: boolean;
  enabled: boolean;
  pluginDir: string;
  scrcpyPath: string | null;
  adbPath: string | null;
  emulatorPath: string | null;
  avds: string[];
  connectedDevices: Array<{ serial: string; state: string }>;
  installedVersion: string | null;
  platform: string;
  arch: string;
}

export function AndroidEmulatorCard({ isZh }: { isZh: boolean }) {
  const [status, setStatus] = useState<AndroidEmulatorStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressMsg, setProgressMsg] = useState("");
  const [selectedAvd, setSelectedAvd] = useState("");
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadStatus = async () => {
    try {
      const res = await fetch("/api/plugins/android-emulator/status");
      if (!res.ok) return;
      const data = await res.json();
      if (data.status) {
        setStatus(data.status);
        if (data.status.avds?.length > 0 && !selectedAvd) {
          setSelectedAvd(data.status.avds[0]);
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleInstall = async () => {
    setBusy(true);
    setProgressPct(2);
    setProgressMsg(isZh ? "正在通过全局 GitHub 镜像源获取安卓模拟器引擎…" : "Fetching Android runtime via GitHub mirrors…");
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/android-emulator/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split(/\r?\n\r?\n/);
        buf = chunks.pop() || "";
        for (const chunk of chunks) {
          const line = chunk.split(/\r?\n/).find((l) => l.startsWith("data:"))?.slice(5).trim();
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (typeof ev.percent === "number") setProgressPct(ev.percent);
            if (ev.message) setProgressMsg(ev.message);
            if (ev.status) setStatus(ev.status);
            if (ev.stage === "done") {
              setNotice({ kind: "ok", text: ev.message || (isZh ? "安装完成！" : "Installed!") });
            } else if (ev.stage === "error") {
              setNotice({ kind: "err", text: ev.message || "安装失败" });
            }
          } catch {
            // ignore
          }
        }
      }
      await loadStatus();
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "下载失败" });
    } finally {
      setBusy(false);
    }
  };

  const handleLaunch = async (mode: "avd" | "scrcpy") => {
    setNotice(null);
    try {
      const res = await fetch("/api/plugins/android-emulator/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          avdName: mode === "avd" ? selectedAvd : undefined,
          serial: status?.connectedDevices?.[0]?.serial,
        }),
      });
      const data = await res.json();
      setNotice({ kind: data.ok ? "ok" : "err", text: data.message || (data.ok ? "已启动" : "启动失败") });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "启动失败" });
    }
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/plugins/android-emulator", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (data.status) setStatus(data.status);
    } finally {
      setBusy(false);
    }
  };

  const handleUninstall = async () => {
    if (!(await appConfirm(isZh ? "确认卸载已下载的安卓模拟器按需组件吗？" : "Uninstall Android emulator runtime?", { danger: true }))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/plugins/android-emulator", { method: "DELETE" });
      const data = await res.json();
      if (data.status) setStatus(data.status);
      setNotice({ kind: "ok", text: isZh ? "已卸载并清理按需运行时目录" : "Uninstalled" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-slate-900">
              <Smartphone className="h-4 w-4 text-emerald-600" />
              <span>{isZh ? "安卓模拟器（按需下载）" : "Android Emulator (On-Demand)"}</span>
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                status?.installed
                  ? status.enabled
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {status?.installed
                ? status.installedVersion
                  ? `${isZh ? "已安装" : "Installed"} ${status.installedVersion}`
                  : isZh ? "已就绪" : "Ready"
                : isZh ? "未安装" : "Not Installed"}
            </span>
            {status && status.connectedDevices.length > 0 && (
              <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-medium text-sky-700">
                {isZh ? `在线设备 ${status.connectedDevices.length}` : `${status.connectedDevices.length} device(s)`}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] text-slate-500">
            {isZh
              ? "全平台支持（Windows / macOS / Linux）。按需通过全局 GitHub 加速镜像下载轻量 ADB + scrcpy 安卓投屏控制引擎，自动发现本机 AVD 虚拟设备、雷电/MuMu 模拟器与 USB 真机。"
              : "Cross-platform on-demand ADB + scrcpy engine via global GitHub mirrors. Detects local Android AVDs, third-party emulators, and USB devices."}
          </p>
        </div>

        {status?.installed && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleToggleEnabled(!status.enabled)}
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              status.enabled
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            {status.enabled ? (isZh ? "已启用" : "On") : isZh ? "已关闭" : "Off"}
          </button>
        )}
      </div>

      {notice && (
        <div
          className={`mt-2.5 rounded-lg px-2.5 py-1.5 text-[11.5px] ${
            notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </div>
      )}

      {busy && progressMsg && (
        <div className="mt-2.5 space-y-1">
          <div className="flex items-center justify-between text-[10.5px] text-slate-500">
            <span className="truncate">{progressMsg}</span>
            <span className="font-mono">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${Math.max(4, progressPct)}%` }} />
          </div>
        </div>
      )}

      {status?.installed && status.avds.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px]">
          <span className="text-slate-500">{isZh ? "检测到本机 AVD：" : "Local AVDs:"}</span>
          <select
            value={selectedAvd}
            onChange={(e) => setSelectedAvd(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px]"
          >
            {status.avds.map((avd) => (
              <option key={avd} value={avd}>
                {avd}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleLaunch("avd")}
            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            <Play className="h-2.5 w-2.5 fill-current" />
            <span>{isZh ? "启动 AVD" : "Start AVD"}</span>
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="https://github.com/Genymobile/scrcpy"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <ExternalLink className="h-3 w-3" />
            <span>GitHub (scrcpy)</span>
          </a>
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{isZh ? "刷新设备" : "Refresh"}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {!status?.installed ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInstall()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
              <span>{busy ? (isZh ? "下载安装中…" : "Installing…") : isZh ? "按需下载安装" : "Download & Install"}</span>
            </button>
          ) : (
            <>
              {status.enabled && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLaunch("scrcpy")}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                >
                  <Play className="h-3 w-3 fill-current" />
                  <span>{isZh ? "打开投屏控制" : "Open Screen"}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInstall()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
              >
                <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
                <span>{isZh ? "更新" : "Update"}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUninstall()}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
