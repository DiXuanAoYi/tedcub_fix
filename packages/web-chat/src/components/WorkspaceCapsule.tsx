import React, { useCallback, useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  FlaskConical,
  Folder,
  FolderOpen,
  GitBranch,
  Loader2,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import { shellBridge } from "../shell-bridge";
import { appConfirm } from "../utils/app-dialog";

export interface RoomWorkspaceSnapshot {
  roomId: string;
  mode: "auto" | "project" | "temp";
  projectDir: string | null;
  tempDir: string;
  effectiveDir: string;
  exists: boolean;
  isGitRepo: boolean;
  tempFileCount: number;
  rulesDisabled?: boolean;
  rulesFile?: {
    fileName: string;
    filePath: string;
    originalChars: number;
    truncated: boolean;
    preview: string;
  } | null;
  updatedAt?: string;
}

interface WorkspaceCapsuleProps {
  roomId: string;
  isEn?: boolean;
  onOpenGit?: (dir: string) => void;
  onOpenTerminal?: (dir: string) => void;
}

function shortFolderName(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = raw.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cleaned;
}

export function WorkspaceCapsule({
  roomId,
  isEn = false,
  onOpenGit,
  onOpenTerminal,
}: WorkspaceCapsuleProps) {
  const [open, setOpen] = useState(false);
  const [showRulesPreview, setShowRulesPreview] = useState(false);
  const [snap, setSnap] = useState<RoomWorkspaceSnapshot | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!roomId) return;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/workspace`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.workspace) {
        setSnap(data.workspace);
        setPathInput(data.workspace.projectDir || data.workspace.effectiveDir || "");
        window.dispatchEvent(
          new CustomEvent("tedcub:workspace-loaded", {
            detail: { roomId, workspace: data.workspace },
          }),
        );
      }
    } catch {
      // ignore
    }
  }, [roomId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const broadcastChange = (nextSnap: RoomWorkspaceSnapshot) => {
    setSnap(nextSnap);
    setPathInput(nextSnap.projectDir || nextSnap.effectiveDir || "");
    window.dispatchEvent(
      new CustomEvent("tedcub:workspace-changed", {
        detail: { roomId, dir: nextSnap.effectiveDir, workspace: nextSnap },
      }),
    );
  };

  const applyMode = async (mode: "auto" | "project" | "temp", projectDir?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/workspace`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, ...(projectDir ? { projectDir } : {}) }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      broadcastChange(data.workspace);
      setNotice({
        kind: "ok",
        text:
          mode === "temp"
            ? isEn ? "Switched to isolated temp sandbox" : "已切换至本房隔离临时空间"
            : mode === "project"
              ? isEn ? "Bound project workspace" : "已绑定正式项目工作空间"
              : isEn ? "Reset to auto-detect mode" : "已恢复自动目录识别模式",
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "操作失败" });
    } finally {
      setBusy(false);
    }
  };

  const handlePickNativeFolder = async () => {
    try {
      const picked = await shellBridge.pickDirectory(
        isEn ? "Select Project Workspace Folder" : "选择要绑定的本地项目工作空间",
      );
      if (picked && picked.trim()) {
        setPathInput(picked.trim());
        await applyMode("project", picked.trim());
      }
    } catch {
      setNotice({
        kind: "err",
        text: isEn ? "Folder picker unavailable — paste path below" : "当前浏览器不支持系统选目录，请直接在下方粘贴路径",
      });
    }
  };

  const handleClearTemp = async () => {
    if (!(await appConfirm(isEn ? "Clear all files in this room's temp sandbox?" : "确认清空当前房间的临时实验空间吗？", { danger: true }))) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/workspace/clear-temp`, {
        method: "POST",
      });
      const data = await res.json();
      if (data.workspace) broadcastChange(data.workspace);
      setNotice({
        kind: "ok",
        text: isEn
          ? `Cleared ${data.clearedCount ?? 0} item(s) in temp sandbox`
          : `已清空临时空间（清理 ${data.clearedCount ?? 0} 项）`,
      });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "清理失败" });
    } finally {
      setBusy(false);
    }
  };

  const handleReveal = async () => {
    try {
      await fetch(`/api/rooms/${encodeURIComponent(roomId)}/workspace/reveal`, { method: "POST" });
    } catch {
      // ignore
    }
  };

  const isTemp = snap?.mode === "temp";
  const isProject = snap?.mode === "project";
  const displayName = isTemp
    ? isEn ? "Temp Sandbox" : "临时空间"
    : shortFolderName(snap?.effectiveDir) || (isEn ? "Workspace" : "工作空间");

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void loadWorkspace();
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          data-no-drag="true"
          title={
            snap?.effectiveDir
              ? `${isTemp ? "隔离临时空间" : isProject ? "绑定项目工作空间" : "自动识别目录"}：${snap.effectiveDir}\n点击切换工作空间 / 临时空间 / 打开 Git`
              : isEn ? "Configure Workspace or Temp Sandbox" : "切换工作空间 / 临时空间"
          }
          className={`inline-flex h-7 max-w-[190px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition ${
            isTemp
              ? "border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100/80"
              : isProject
                ? "border-blue-200 bg-blue-50/90 text-blue-800 hover:bg-blue-100/80"
                : "border-slate-200/80 bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          }`}
        >
          {isTemp ? (
            <FlaskConical className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          ) : (
            <Folder className={`h-3.5 w-3.5 shrink-0 ${isProject ? "text-blue-600" : "text-slate-400"}`} />
          )}
          <span className="truncate font-mono text-[11px]">{displayName}</span>
          {snap?.isGitRepo && !isTemp && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" title="Git 仓库" />
          )}
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={8}
          className="z-50 w-[340px] rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[12.5px] font-semibold text-slate-900">
              {isEn ? "Workspace & Temp Sandbox" : "工作空间与临时空间"}
            </span>
            <button
              type="button"
              onClick={() => void handleReveal()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-50"
            >
              <FolderOpen className="h-3 w-3" />
              <span>{isEn ? "Open Folder" : "打开目录"}</span>
            </button>
          </div>

          {snap && (
            <div className="mb-2.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[10.5px] text-slate-600 break-all">
              {snap.effectiveDir}
            </div>
          )}

          {notice && (
            <div
              className={`mb-2.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* Mode 1: Explicit Project Workspace */}
          <div className="space-y-1.5 rounded-xl border border-slate-200/80 p-2.5">
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <Folder className="h-3.5 w-3.5 text-blue-600" />
                <span>{isEn ? "Project Workspace" : "正式项目工作空间"}</span>
              </span>
              {isProject && <Check className="h-3.5 w-3.5 text-blue-600" />}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder={isEn ? "D:\\projects\\my-app" : "输入或粘贴本地项目路径…"}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 font-mono text-[11px] outline-none focus:border-blue-400"
              />
              <button
                type="button"
                disabled={busy || !pathInput.trim()}
                onClick={() => void applyMode("project", pathInput.trim())}
                className="shrink-0 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : isEn ? "Bind" : "绑定"}
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePickNativeFolder()}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              {isEn ? "Browse Local Folder…" : "从系统选择项目文件夹…"}
            </button>
          </div>

          {/* Mode 2: Isolated Temp Sandbox */}
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/50 p-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void applyMode("temp")}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              <FlaskConical className="h-4 w-4 shrink-0 text-amber-600" />
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[11.5px] font-semibold text-amber-950">
                  <span>{isEn ? "Isolated Temp Sandbox" : "隔离临时空间"}</span>
                  {isTemp && <Check className="h-3.5 w-3.5 text-amber-700" />}
                </div>
                <div className="text-[10px] text-amber-800/80">
                  {isEn
                    ? `Safe scratchpad (${snap?.tempFileCount ?? 0} item(s))`
                    : `不污染正式项目（当前 ${snap?.tempFileCount ?? 0} 项文件）`}
                </div>
              </div>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClearTemp()}
              title={isEn ? "Clear temp sandbox" : "清空临时空间"}
              className="rounded-lg border border-amber-200 bg-white p-1.5 text-amber-700 hover:bg-amber-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Mode 3: Auto-detect */}
          {snap && snap.mode !== "auto" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void applyMode("auto")}
              className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg py-1 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              <Sparkles className="h-3 w-3" />
              <span>{isEn ? "Reset to Auto-Detect Mode" : "恢复自动目录识别（跟随对话提到的文件夹）"}</span>
            </button>
          )}

          {/* Project Conventions Auto-Load Status (TEDCUB.md / CLAUDE.md / AGENTS.md) */}
          {snap?.rulesFile && (
            <div className="mt-2 rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowRulesPreview((v) => !v)}
                  className="truncate text-left font-medium text-indigo-900 hover:underline"
                >
                  {snap.rulesDisabled
                    ? isEn ? `Paused: ${snap.rulesFile.fileName}` : `已暂停加载 ${snap.rulesFile.fileName}`
                    : isEn ? `Loaded: ${snap.rulesFile.fileName}` : `已加载项目规范 ${snap.rulesFile.fileName}`}
                  {snap.rulesFile.truncated ? " (4K上限)" : ""}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/workspace`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ rulesDisabled: !snap.rulesDisabled }),
                      });
                      const data = await res.json();
                      if (data.workspace) broadcastChange(data.workspace);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                    snap.rulesDisabled
                      ? "bg-indigo-600 text-white"
                      : "border border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-100"
                  }`}
                >
                  {snap.rulesDisabled ? (isEn ? "Enable" : "启用") : isEn ? "Disable" : "暂停"}
                </button>
              </div>
              {showRulesPreview && (
                <pre className="mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-indigo-100 bg-white p-2 font-mono text-[10px] text-slate-600">
                  {snap.rulesFile.preview}
                </pre>
              )}
            </div>
          )}

          {/* Quick Actions: Git Panel + Terminal Sync */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                if (snap?.effectiveDir) onOpenGit?.(snap.effectiveDir);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <GitBranch className="h-3.5 w-3.5 text-orange-600" />
              <span>{isEn ? "Git Panel" : "打开 Git 面板"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                if (snap?.effectiveDir) onOpenTerminal?.(snap.effectiveDir);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50"
            >
              <Terminal className="h-3.5 w-3.5 text-emerald-600" />
              <span>{isEn ? "Open Terminal" : "终端打开此目录"}</span>
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
