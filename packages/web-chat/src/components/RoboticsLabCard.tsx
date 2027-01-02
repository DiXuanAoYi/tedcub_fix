import React, { useCallback, useEffect, useState } from "react";
import { Bot, CheckCircle2, Copy, ExternalLink, Plug, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { RoboticsLabModal } from "./RoboticsLabModal";

interface RoboticsSlotItem {
  id: string;
  pluginId: string;
  label: string;
  taglineZh: string;
  taglineEn: string;
  requiresGpu: boolean;
  repoUrl: string;
  installCmdWin: string;
  installCmdUnix: string;
  detected: boolean;
  detectionMode: "native" | "uvx" | "remote" | "missing";
  detectedDetail: string;
  customPath: string | null;
  endpoint: string | null;
  mcpMounted: boolean;
  mcpEnabled: boolean;
}

export const RoboticsLabCard: React.FC<{ isZh?: boolean }> = ({ isZh = true }) => {
  const [slots, setSlots] = useState<RoboticsSlotItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [labOpen, setLabOpen] = useState(false);
  const [endpointDrafts, setEndpointDrafts] = useState<Record<string, string>>({});

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/robotics/status");
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; slots?: RoboticsSlotItem[] };
      if (data.ok && Array.isArray(data.slots)) {
        setSlots(data.slots);
        setEndpointDrafts((prev) => {
          const next = { ...prev };
          for (const s of data.slots!) {
            if (next[s.id] === undefined) {
              next[s.id] = s.id === "remote-sim-node" ? s.endpoint || "" : s.customPath || "";
            }
          }
          return next;
        });
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleMountAction = async (slot: RoboticsSlotItem, opts: { uninstall?: boolean; enabled?: boolean } = {}) => {
    setBusySlot(slot.id);
    try {
      const draft = endpointDrafts[slot.id]?.trim();
      const payload: Record<string, unknown> = { ...opts };
      if (slot.id === "remote-sim-node" && draft) payload.endpoint = draft;
      if (slot.id !== "remote-sim-node" && draft) payload.customPath = draft;

      const res = await fetch(`/api/robotics/slots/${encodeURIComponent(slot.id)}/mount`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { ok?: boolean; slots?: RoboticsSlotItem[]; message?: string; error?: string };
      if (!res.ok || !data.ok) {
        toast.error(data.error || `HTTP ${res.status}`);
      } else {
        if (Array.isArray(data.slots)) setSlots(data.slots);
        toast.success(data.message || (isZh ? "操作成功" : "Updated"));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusySlot(null);
    }
  };

  const handleCopyInstall = (cmd: string) => {
    void navigator.clipboard?.writeText(cmd);
    toast.success(isZh ? "已复制安装命令" : "Install command copied");
  };

  return (
    <div className="rounded-xl border border-cyan-500/25 bg-gradient-to-br from-slate-900/90 to-slate-950/90 p-4 text-xs text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              {isZh ? "具身仿真工作台 · Robotics Lab" : "Robotics & Embodied Simulation Lab"}
              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300">
                URDF · MJCF · LeRobot
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              {isZh
                ? "浏览器零 GPU 开箱即用（纯 TS FK/IK + 离线 MuJoCo WASM），并支持按需挂载本地/远程仿真 MCP 槽位。"
                : "Zero-GPU in-browser robotics sandbox + optional local/remote Python & GPU simulator MCP slots."}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {isZh ? "重新探测" : "Rescan"}
          </button>
          <button
            type="button"
            onClick={() => setLabOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-cyan-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {isZh ? "打开具身仿真工作台" : "Open Robotics Lab"}
          </button>
        </div>
      </div>

      {/* 5 Optional Simulation MCP Slots */}
      <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
        {slots.map((slot) => {
          const isBusy = busySlot === slot.id;
          return (
            <div
              key={slot.id}
              className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 p-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium text-slate-100">
                    <Plug className="h-3.5 w-3.5 text-cyan-400" />
                    <span>{slot.label}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        slot.requiresGpu
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {slot.requiresGpu ? "GPU/Remote" : "CPU OK"}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        slot.mcpMounted && slot.mcpEnabled
                          ? "bg-emerald-500/20 text-emerald-300"
                          : slot.detected
                            ? "bg-cyan-500/15 text-cyan-300"
                            : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {slot.mcpMounted && slot.mcpEnabled
                        ? isZh
                          ? "MCP 已启用"
                          : "Mounted"
                        : slot.detected
                          ? isZh
                            ? "已就绪"
                            : "Ready"
                          : isZh
                            ? "未安装"
                            : "Not found"}
                    </span>
                  </div>
                </div>

                <div className="mt-1 text-[11px] text-slate-400">
                  {isZh ? slot.taglineZh : slot.taglineEn}
                </div>
                <div className="mt-1 text-[10px] text-slate-500">{slot.detectedDetail}</div>
              </div>

              <div className="space-y-1.5">
                <input
                  type="text"
                  value={endpointDrafts[slot.id] ?? ""}
                  onChange={(e) => setEndpointDrafts((prev) => ({ ...prev, [slot.id]: e.target.value }))}
                  placeholder={
                    slot.id === "remote-sim-node"
                      ? "https://gpu-host:8765/mcp"
                      : isZh
                        ? "可选：自定义可执行文件或 .py 路径"
                        : "Optional custom binary or .py path"
                  }
                  className="w-full rounded border border-slate-700/80 bg-slate-950/90 px-2 py-1 font-mono text-[10px] text-slate-200"
                />

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleCopyInstall(slot.installCmdWin)}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
                    >
                      <Copy className="h-3 w-3" />
                      {isZh ? "复制安装命令" : "Copy install"}
                    </button>
                    <a
                      href={slot.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 rounded border border-slate-800 px-1.5 py-1 text-[10px] text-slate-400 hover:text-cyan-300"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  <div className="flex items-center gap-1">
                    {slot.mcpMounted && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleMountAction(slot, { uninstall: true })}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                        {isZh ? "卸载" : "Remove"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleMountAction(slot, { enabled: true })}
                      className="inline-flex items-center gap-1 rounded bg-cyan-600/85 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {slot.mcpMounted ? (isZh ? "更新挂载" : "Update MCP") : isZh ? "一键挂载 MCP" : "Mount MCP"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <RoboticsLabModal open={labOpen} onClose={() => setLabOpen(false)} isZh={isZh} />
    </div>
  );
};
