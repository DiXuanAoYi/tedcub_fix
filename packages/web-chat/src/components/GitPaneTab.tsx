import React, { useCallback, useEffect, useState } from "react";
import { appConfirm } from "../utils/app-dialog";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommit,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { DiffViewerPane } from "./DiffViewerPane";
import { GitReleaseGateCard, type GateHealthSignal } from "./GitReleaseGateCard";

interface GitFileChange {
  path: string;
  indexStatus: string;
  workTreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  sensitive: boolean;
}

interface GitStatusSnapshot {
  gitAvailable: boolean;
  dir: string;
  isRepo: boolean;
  repoRoot: string | null;
  branch: string;
  branches: string[];
  remoteUrl: string;
  ahead: number;
  behind: number;
  files: GitFileChange[];
  stagedSensitiveFiles: string[];
  recentCommits: Array<{ hash: string; subject: string; date: string }>;
  error?: string;
}

interface DiffLineItem {
  type: "context" | "added" | "removed";
  oldLine?: number;
  newLine?: number;
  text: string;
}

interface GitPaneTabProps {
  dir?: string;
  roomId?: string;
  isEn?: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}

export function GitPaneTab({ dir, roomId, isEn = false, onOpenArtifact }: GitPaneTabProps) {
  const [targetDir, setTargetDir] = useState(dir || "");
  const [status, setStatus] = useState<GitStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyOp, setBusyOp] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "warn"; text: string } | null>(null);

  // Init form
  const [initBranch, setInitBranch] = useState("main");
  const [initRemoteUrl, setInitRemoteUrl] = useState("");
  const [initGitignore, setInitGitignore] = useState(true);

  // Branch create / remote edit
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [editingRemote, setEditingRemote] = useState(false);
  const [remoteDraft, setRemoteDraft] = useState("");

  // Commit & Diff
  const [commitMsg, setCommitMsg] = useState("");
  const [pendingSecretConfirm, setPendingSecretConfirm] = useState<string[] | null>(null);
  const [activeDiffFile, setActiveDiffFile] = useState<{ path: string; staged: boolean } | null>(null);
  const [diffData, setDiffData] = useState<{ added: number; removed: number; lines: DiffLineItem[] } | null>(null);
  const [showCommits, setShowCommits] = useState(false);
  const [gateHealth, setGateHealth] = useState<GateHealthSignal>({
    failed: false,
    hasRegression: false,
    running: false,
  });

  const loadStatus = useCallback(
    async (explicitDir?: string) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        const useDir = explicitDir !== undefined ? explicitDir : targetDir;
        if (useDir) qs.set("dir", useDir);
        else if (roomId) qs.set("roomId", roomId);
        const res = await fetch(`/api/git/status?${qs.toString()}`);
        const data = await res.json();
        if (data.status) {
          setStatus(data.status);
          if (!useDir && data.status.dir) setTargetDir(data.status.dir);
          setRemoteDraft(data.status.remoteUrl || "");
        }
      } catch (err) {
        setNotice({ kind: "err", text: (err as Error)?.message || "读取 Git 状态失败" });
      } finally {
        setLoading(false);
      }
    },
    [targetDir, roomId],
  );

  useEffect(() => {
    if (dir && dir !== targetDir) {
      setTargetDir(dir);
      void loadStatus(dir);
    } else {
      void loadStatus();
    }
  }, [dir]);

  // Auto-follow room workspace switches!
  useEffect(() => {
    const onWsChange = (ev: Event) => {
      const nextDir = (ev as CustomEvent<{ dir?: string }>).detail?.dir;
      if (nextDir) {
        setTargetDir(nextDir);
        setActiveDiffFile(null);
        setDiffData(null);
        void loadStatus(nextDir);
      }
    };
    window.addEventListener("tedcub:workspace-changed", onWsChange);
    return () => window.removeEventListener("tedcub:workspace-changed", onWsChange);
  }, [loadStatus]);

  const effectiveDir = status?.repoRoot || status?.dir || targetDir;

  const openFileDiff = async (filePath: string, staged: boolean) => {
    if (activeDiffFile?.path === filePath && activeDiffFile?.staged === staged) {
      setActiveDiffFile(null);
      setDiffData(null);
      return;
    }
    setActiveDiffFile({ path: filePath, staged });
    setDiffData(null);
    try {
      const qs = new URLSearchParams({ dir: effectiveDir, file: filePath, staged: staged ? "1" : "0" });
      const res = await fetch(`/api/git/diff?${qs.toString()}`);
      const data = await res.json();
      if (data.ok) {
        setDiffData({ added: data.added || 0, removed: data.removed || 0, lines: data.lines || [] });
      }
    } catch {
      // ignore
    }
  };

  const handleInitRepo = async () => {
    setBusyOp("init");
    setNotice(null);
    try {
      const res = await fetch("/api/git/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dir: effectiveDir,
          branch: initBranch.trim() || "main",
          remoteUrl: initRemoteUrl.trim(),
          createGitignore: initGitignore,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setNotice({ kind: "ok", text: data.message });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "初始化失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const handleSwitchBranch = async (branch: string, create = false) => {
    if (!branch.trim()) return;
    setBusyOp("branch");
    setNotice(null);
    try {
      const res = await fetch("/api/git/branch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, branch: branch.trim(), create }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setCreatingBranch(false);
      setNewBranchName("");
      setNotice({ kind: "ok", text: data.message });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "切换分支失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const handleSaveRemote = async () => {
    setBusyOp("remote");
    setNotice(null);
    try {
      const res = await fetch("/api/git/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, remoteUrl: remoteDraft.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setEditingRemote(false);
      setNotice({ kind: "ok", text: data.message });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "更新远程失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const handleStage = async (files: string[] | "all") => {
    setBusyOp("stage");
    try {
      const res = await fetch("/api/git/stage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, files }),
      });
      const data = await res.json();
      if (data.status) setStatus(data.status);
    } finally {
      setBusyOp(null);
    }
  };

  const handleUnstage = async (files: string[] | "all") => {
    setBusyOp("unstage");
    try {
      const res = await fetch("/api/git/unstage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, files }),
      });
      const data = await res.json();
      if (data.status) setStatus(data.status);
    } finally {
      setBusyOp(null);
    }
  };

  const handleDiscard = async (file: GitFileChange) => {
    if (!(await appConfirm(isEn ? `Discard local changes in ${file.path}?` : `确认撤销 ${file.path} 的未提交修改吗？（不可恢复）`, { danger: true }))) return;
    setBusyOp("discard");
    try {
      const res = await fetch("/api/git/discard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, file: file.path, untracked: file.untracked }),
      });
      const data = await res.json();
      if (data.status) setStatus(data.status);
      if (activeDiffFile?.path === file.path) {
        setActiveDiffFile(null);
        setDiffData(null);
      }
    } finally {
      setBusyOp(null);
    }
  };

  const handleSuggestCommit = async () => {
    setBusyOp("suggest");
    try {
      const res = await fetch("/api/git/suggest-commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir }),
      });
      const data = await res.json();
      if (data.message) setCommitMsg(data.message);
    } finally {
      setBusyOp(null);
    }
  };

  const handleCommit = async (confirmSecrets = false) => {
    setBusyOp("commit");
    setNotice(null);
    setPendingSecretConfirm(null);
    try {
      const res = await fetch("/api/git/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir, message: commitMsg.trim(), confirmSecrets }),
      });
      const data = await res.json();
      if (data.needsSecretConfirm) {
        setPendingSecretConfirm(data.sensitiveFiles || []);
        setNotice({
          kind: "warn",
          text: isEn
            ? "Sensitive files detected in staging area! Review before confirming."
            : "检测到敏感文件（.env / 密钥等）已暂存，请确认是否真的要提交！",
        });
        return;
      }
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setCommitMsg("");
      setActiveDiffFile(null);
      setDiffData(null);
      setNotice({ kind: "ok", text: isEn ? "Committed successfully!" : `提交成功：${data.output || "OK"}` });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "提交失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const handlePull = async () => {
    setBusyOp("pull");
    setNotice(null);
    try {
      const res = await fetch("/api/git/pull", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setNotice({ kind: "ok", text: data.output || (isEn ? "Pulled latest" : "已拉取最新代码") });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Pull 失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const handlePush = async () => {
    setBusyOp("push");
    setNotice(null);
    try {
      const res = await fetch("/api/git/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: effectiveDir }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setStatus(data.status);
      setNotice({ kind: "ok", text: data.output || (isEn ? "Pushed to GitHub" : "已成功推送到 GitHub！") });
    } catch (err) {
      setNotice({ kind: "err", text: (err as Error)?.message || "Push 失败" });
    } finally {
      setBusyOp(null);
    }
  };

  const stagedFiles = status?.files.filter((f) => f.staged) ?? [];
  const unstagedFiles = status?.files.filter((f) => f.unstaged) ?? [];

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-50/70 text-slate-800">
      {/* Top Bar: Directory & Refresh */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 py-2 text-[11.5px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <GitBranch className="h-3.5 w-3.5 shrink-0 text-orange-600" />
          <span className="truncate font-mono text-[11px] font-semibold text-slate-900" title={effectiveDir}>
            {effectiveDir ? effectiveDir.split(/[\\/]/).filter(Boolean).pop() : "Git"}
          </span>
          {status?.isRepo && (
            <span className="truncate font-mono text-[10px] text-slate-400">
              ({status.branch})
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadStatus()}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          <span>{isEn ? "Refresh" : "刷新"}</span>
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {notice && (
          <div
            className={`rounded-lg px-2.5 py-2 text-[11.5px] ${
              notice.kind === "ok"
                ? "bg-emerald-50 text-emerald-800"
                : notice.kind === "warn"
                  ? "border border-red-300 bg-red-50 text-red-800"
                  : "bg-rose-50 text-rose-700"
            }`}
          >
            {notice.text}
          </div>
        )}

        {loading && !status ? (
          <div className="flex items-center justify-center py-10 text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {isEn ? "Inspecting Git repository…" : "正在检测 Git 仓库状态…"}
          </div>
        ) : !status?.gitAvailable ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            {status?.error || "本机未检测到 git，请先安装 Git。"}
          </div>
        ) : !status.isRepo ? (
          /* Non-Git Directory -> One-Click GitHub / Git Init Card */
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div>
              <h4 className="text-[13px] font-semibold text-slate-900">
                {isEn ? "Initialize Git / GitHub Repository" : "一键初始化 Git / GitHub 仓库"}
              </h4>
              <p className="mt-1 font-mono text-[10.5px] text-slate-500 break-all">{effectiveDir}</p>
            </div>
            <div className="space-y-2 text-[11.5px]">
              <label className="block space-y-1">
                <span className="text-slate-600">{isEn ? "Default Branch" : "默认分支名"}</span>
                <input
                  type="text"
                  value={initBranch}
                  onChange={(e) => setInitBranch(e.target.value)}
                  placeholder="main"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-600">
                  {isEn ? "GitHub Remote URL (optional)" : "绑定 GitHub 远程仓库地址（可选）"}
                </span>
                <input
                  type="text"
                  value={initRemoteUrl}
                  onChange={(e) => setInitRemoteUrl(e.target.value)}
                  placeholder="https://github.com/username/repo.git"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-[11.5px]"
                />
              </label>
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  checked={initGitignore}
                  onChange={(e) => setInitGitignore(e.target.checked)}
                />
                <span>
                  {isEn
                    ? "Auto-create .gitignore (excludes .env, node_modules, .venv)"
                    : "自动生成安全 .gitignore（屏蔽 .env 密钥、node_modules、.venv）"}
                </span>
              </label>
            </div>
            <button
              type="button"
              disabled={busyOp === "init"}
              onClick={() => void handleInitRepo()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 py-2 text-[12px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busyOp === "init" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitBranch className="h-3.5 w-3.5" />}
              <span>{isEn ? "Initialize Git Repository" : "一键初始化 Git 仓库"}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Branch & Remote Control Card */}
            <div className="space-y-2 rounded-xl border border-slate-200/90 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <select
                    value={status.branch}
                    disabled={busyOp === "branch"}
                    onChange={(e) => void handleSwitchBranch(e.target.value, false)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11.5px] font-semibold text-slate-900"
                  >
                    {status.branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setCreatingBranch((v) => !v)}
                    className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10.5px] text-slate-600 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isEn ? "New Branch" : "新分支"}</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  {status.behind > 0 && (
                    <span className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">
                      <ArrowDown className="h-2.5 w-2.5" />
                      {status.behind}
                    </span>
                  )}
                  {status.ahead > 0 && (
                    <span className="inline-flex items-center rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                      <ArrowUp className="h-2.5 w-2.5" />
                      {status.ahead}
                    </span>
                  )}
                </div>
              </div>

              {creatingBranch && (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleSwitchBranch(newBranchName, true);
                    }}
                    placeholder="feat/new-feature"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 font-mono text-[11px]"
                  />
                  <button
                    type="button"
                    disabled={!newBranchName.trim() || busyOp === "branch"}
                    onClick={() => void handleSwitchBranch(newBranchName, true)}
                    className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    {isEn ? "Create" : "创建并切换"}
                  </button>
                </div>
              )}

              {/* Remote Origin URL */}
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[10.5px]">
                {editingRemote ? (
                  <div className="flex w-full items-center gap-1.5">
                    <input
                      type="text"
                      value={remoteDraft}
                      onChange={(e) => setRemoteDraft(e.target.value)}
                      placeholder="https://github.com/user/repo.git"
                      className="min-w-0 flex-1 rounded border border-slate-200 px-2 py-1 font-mono text-[10.5px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveRemote()}
                      className="rounded bg-blue-600 px-2 py-1 text-white"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="truncate font-mono text-slate-500">
                      origin: {status.remoteUrl || (isEn ? "(Not configured)" : "（未绑定 GitHub 远程地址）")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingRemote(true)}
                      className="shrink-0 text-blue-600 hover:underline"
                    >
                      {status.remoteUrl ? (isEn ? "Edit" : "修改") : isEn ? "Bind GitHub" : "绑定远程"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Secret Leak Warning Banner */}
            {(status.stagedSensitiveFiles.length > 0 || pendingSecretConfirm) && (
              <div className="space-y-2 rounded-xl border-2 border-red-400 bg-red-50 p-2.5 text-[11px] text-red-900">
                <div className="flex items-center gap-1.5 font-bold text-red-700">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{isEn ? "Secret Leak Guard" : "防密钥泄漏警告：暂存区包含敏感文件"}</span>
                </div>
                <div className="font-mono text-[10.5px]">
                  {(pendingSecretConfirm || status.stagedSensitiveFiles).join(", ")}
                </div>
                {pendingSecretConfirm && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleUnstage(pendingSecretConfirm)}
                      className="rounded-md bg-white px-2 py-1 font-medium text-slate-800 ring-1 ring-slate-300"
                    >
                      {isEn ? "Unstage Sensitive Files" : "立即取消暂存"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCommit(true)}
                      className="rounded-md bg-red-600 px-2 py-1 font-medium text-white"
                    >
                      {isEn ? "Force Commit Anyway" : "确认无风险，仍要提交"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Staged Changes */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                <span>
                  {isEn ? `Staged Changes (${stagedFiles.length})` : `已暂存 (${stagedFiles.length})`}
                </span>
                {stagedFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleUnstage("all")}
                    className="text-[10.5px] font-medium text-slate-500 hover:text-slate-900"
                  >
                    {isEn ? "Unstage All" : "全部取消"}
                  </button>
                )}
              </div>
              {stagedFiles.length === 0 ? (
                <div className="py-1.5 text-[11px] text-slate-400">
                  {isEn ? "No staged files" : "暂无已暂存改动"}
                </div>
              ) : (
                <div className="space-y-1">
                  {stagedFiles.map((f) => (
                    <div
                      key={`st:${f.path}`}
                      className="flex items-center justify-between gap-1.5 rounded-lg bg-emerald-50/50 px-2 py-1 text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => void openFileDiff(f.path, true)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-slate-800 hover:text-blue-700"
                      >
                        <span className="shrink-0 rounded bg-emerald-100 px-1 text-[9.5px] font-bold text-emerald-700">
                          {f.indexStatus}
                        </span>
                        <span className="truncate">{f.path}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUnstage([f.path])}
                        title={isEn ? "Unstage" : "取消暂存"}
                        className="rounded p-0.5 text-slate-500 hover:bg-white hover:text-slate-900"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Unstaged / Untracked Changes */}
            <div className="rounded-xl border border-slate-200/90 bg-white p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                <span>
                  {isEn ? `Changes (${unstagedFiles.length})` : `未暂存改动 (${unstagedFiles.length})`}
                </span>
                {unstagedFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleStage("all")}
                    className="text-[10.5px] font-medium text-blue-600 hover:underline"
                  >
                    {isEn ? "Stage All" : "全部暂存"}
                  </button>
                )}
              </div>
              {unstagedFiles.length === 0 ? (
                <div className="py-1.5 text-[11px] text-slate-400">
                  {isEn ? "Working tree clean" : "工作区干净，无未暂存文件"}
                </div>
              ) : (
                <div className="space-y-1">
                  {unstagedFiles.map((f) => (
                    <div
                      key={`un:${f.path}`}
                      className="flex items-center justify-between gap-1.5 rounded-lg bg-slate-50 px-2 py-1 text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => void openFileDiff(f.path, false)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-slate-800 hover:text-blue-700"
                      >
                        <span
                          className={`shrink-0 rounded px-1 text-[9.5px] font-bold ${
                            f.untracked ? "bg-sky-100 text-sky-700" : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {f.untracked ? "U" : f.workTreeStatus}
                        </span>
                        <span className="truncate">{f.path}</span>
                        {f.sensitive && (
                          <span className="shrink-0 rounded bg-red-100 px-1 text-[9px] font-bold text-red-700">
                            敏感
                          </span>
                        )}
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => void handleStage([f.path])}
                          title={isEn ? "Stage" : "暂存"}
                          className="rounded p-0.5 text-slate-500 hover:bg-white hover:text-emerald-700"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDiscard(f)}
                          title={isEn ? "Discard" : "撤销修改"}
                          className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-rose-600"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Inline File Diff Viewer */}
            {activeDiffFile && (
              <div className="overflow-hidden rounded-xl border border-blue-200 bg-white">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-blue-50/50 px-2.5 py-1.5 text-[10.5px]">
                  <span className="truncate font-mono font-semibold text-blue-900">
                    Diff · {activeDiffFile.path}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDiffFile(null);
                      setDiffData(null);
                    }}
                    title={isEn ? "Close diff" : "关闭 Diff"}
                    className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {!diffData ? (
                  <div className="py-5 text-center text-[11px] text-slate-400">
                    {isEn ? "Loading diff…" : "正在加载 Diff…"}
                  </div>
                ) : (
                  <DiffViewerPane
                    filePath={activeDiffFile.path}
                    initialDiff={diffData}
                    compact
                    isEn={isEn}
                  />
                )}
              </div>
            )}

            {/* Release Gate Collapsible Card */}
            <GitReleaseGateCard
              dir={effectiveDir}
              branch={status.branch}
              roomId={roomId}
              isEn={isEn}
              onOpenArtifact={onOpenArtifact}
              onNotice={setNotice}
              onHealthChange={setGateHealth}
            />

            {/* Commit & Push Box */}
            <div className="space-y-2 rounded-xl border border-slate-200/90 bg-white p-3">
              {(gateHealth.failed || gateHealth.hasRegression) && (
                <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10.5px] text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>
                    {gateHealth.failed
                      ? isEn
                        ? "Release gate failed. You can still push if this is an urgent hotfix."
                        : "发版门禁未通过（如为紧急热修仍可直接 Push）。"
                      : isEn
                        ? "Load benchmark detected regression vs. baseline."
                        : "压测发现相对基线的性能回归（建议排查后再 Push）。"}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700">
                  {isEn ? "Commit & Sync GitHub" : "提交并同步至 GitHub"}
                </span>
                <button
                  type="button"
                  disabled={busyOp === "suggest"}
                  onClick={() => void handleSuggestCommit()}
                  className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[10.5px] font-medium text-violet-700 hover:bg-violet-100"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{isEn ? "Auto Message" : "智能生成说明"}</span>
                </button>
              </div>
              <textarea
                rows={2}
                value={commitMsg}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder={isEn ? "feat: describe your changes…" : "输入 Commit 说明（如：feat: 新增工作空间与 Git 面板）…"}
                className="w-full resize-none rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11.5px] outline-none focus:border-slate-400"
              />
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(busyOp) || !commitMsg.trim() || stagedFiles.length === 0}
                  onClick={() => void handleCommit(false)}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-45"
                >
                  {busyOp === "commit" ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitCommit className="h-3.5 w-3.5" />}
                  <span>{isEn ? "Commit" : "提交"}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyOp)}
                  onClick={() => void handlePull()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                >
                  {busyOp === "pull" ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowDown className="h-3.5 w-3.5" />}
                  <span>Pull</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyOp)}
                  onClick={() => void handlePush()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 py-1.5 text-[11.5px] font-medium text-white hover:bg-emerald-700 disabled:opacity-45"
                >
                  {busyOp === "push" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  <span>Push</span>
                </button>
              </div>
            </div>

            {/* Recent Commits Collapsible */}
            {status.recentCommits.length > 0 && (
              <div className="rounded-xl border border-slate-200/80 bg-white">
                <button
                  type="button"
                  onClick={() => setShowCommits((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-medium text-slate-600"
                >
                  <span>{isEn ? `Recent Commits (${status.recentCommits.length})` : `最近提交记录 (${status.recentCommits.length})`}</span>
                  {showCommits ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                {showCommits && (
                  <div className="divide-y divide-slate-100 border-t border-slate-100 px-3 py-1.5 text-[11px]">
                    {status.recentCommits.map((c) => (
                      <div key={c.hash} className="flex items-center justify-between gap-2 py-1">
                        <span className="min-w-0 truncate text-slate-700">
                          <span className="mr-1.5 font-mono text-[10px] text-blue-600">{c.hash}</span>
                          {c.subject}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">{c.date}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
