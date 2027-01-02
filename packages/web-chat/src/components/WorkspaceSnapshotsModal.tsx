import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BookmarkPlus, Globe, Layers, MessageSquare, Play, Trash2, X } from "lucide-react";
import {
  deleteWorkspaceSnapshot,
  loadWorkspaceSnapshots,
  upsertWorkspaceSnapshot,
  type WorkspaceSessionSnapshot,
  type WorkspaceSnapshotTab,
} from "../utils/workspace-snapshots";
import { useAppPreferences } from "../preferences";

export interface WorkspaceSnapshotsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentRoomId: string | null;
  currentRoomTitle?: string;
  getCurrentBrowserTabs: () => WorkspaceSnapshotTab[];
  onRestoreSnapshot: (snapshot: WorkspaceSessionSnapshot) => void;
}

export function WorkspaceSnapshotsModal({
  open,
  onOpenChange,
  currentRoomId,
  currentRoomTitle,
  getCurrentBrowserTabs,
  onRestoreSnapshot,
}: WorkspaceSnapshotsModalProps) {
  const { language } = useAppPreferences();
  const isZh = language === "zh-CN";
  const [snapshots, setSnapshots] = useState<WorkspaceSessionSnapshot[]>([]);
  const [nameInput, setNameInput] = useState("");

  useEffect(() => {
    if (!open) return;
    setSnapshots(loadWorkspaceSnapshots());
    setNameInput("");
  }, [open]);

  const handleSaveCurrent = () => {
    const tabs = getCurrentBrowserTabs();
    const label =
      nameInput.trim() ||
      (currentRoomTitle
        ? `${currentRoomTitle.slice(0, 20)} (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`
        : isZh
          ? `工作区快照 ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
          : `Workspace ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    const next = upsertWorkspaceSnapshot(snapshots, {
      name: label,
      activeRoomId: currentRoomId,
      activeRoomTitle: currentRoomTitle,
      browserTabs: tabs,
      activeBrowserUrl: tabs[0]?.url,
    });
    setSnapshots(next);
    setNameInput("");
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/45 backdrop-blur-[2px]" />
        <Dialog.Content
          data-tedcub-cutout="true"
          className="fixed left-1/2 top-1/2 z-[111] flex max-h-[82vh] w-[92vw] max-w-[640px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border shadow-2xl outline-none"
          style={{
            background: "var(--tc-surface-elevated, var(--tc-surface, #ffffff))",
            borderColor: "var(--tc-border, #e2e8f0)",
            color: "var(--tc-ink, #0f172a)",
          }}
        >
          <div
            className="flex items-center justify-between border-b px-5 py-3.5"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4" style={{ color: "var(--tc-accent, #2563eb)" }} />
              <Dialog.Title className="text-[14px] font-semibold">
                {isZh ? "工作区现场快照 (Session Workspaces)" : "Workspace Session Snapshots"}
              </Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="rounded-lg p-1 opacity-65 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          <div
            className="flex items-center gap-2 border-b px-5 py-3"
            style={{ borderColor: "var(--tc-border, #e2e8f0)" }}
          >
            <input
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveCurrent();
              }}
              placeholder={
                isZh
                  ? "输入工作区名称（如：深度调研 / 社媒矩阵 / 代码重构）…"
                  : "Snapshot name (e.g. Deep Research / Code Refactor)…"
              }
              className="min-w-0 flex-1 rounded-xl border px-3 py-1.5 text-[12px] outline-none"
              style={{
                background: "var(--tc-surface-subtle, rgba(148,163,184,0.08))",
                borderColor: "var(--tc-border, #cbd5e1)",
                color: "var(--tc-ink, #0f172a)",
              }}
            />
            <button
              type="button"
              onClick={handleSaveCurrent}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12px] font-semibold transition hover:opacity-90"
              style={{ background: "var(--tc-accent-bg, #2563eb)", color: "var(--tc-accent-ink, #ffffff)", border: "1px solid var(--tc-accent-border, transparent)" }}
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              {isZh ? "保存当前现场" : "Save Current"}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3">
            {snapshots.length === 0 ? (
              <div className="py-10 text-center text-[12px] opacity-60">
                {isZh
                  ? "暂无已保存的工作区快照。点击上方「保存当前现场」，一键固化当前对话房间 + 浏览器全部标签页。"
                  : "No saved workspace snapshots yet. Save your current room + browser tabs above."}
              </div>
            ) : (
              <div className="space-y-2">
                {snapshots.map((snap) => (
                  <div
                    key={snap.id}
                    className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                    style={{
                      borderColor: "var(--tc-border, #e2e8f0)",
                      background: "var(--tc-surface-subtle, rgba(148,163,184,0.05))",
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold">{snap.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2.5 text-[11px] opacity-65">
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare className="h-3 w-3" />
                          {snap.activeRoomTitle || snap.activeRoomId || (isZh ? "无房间" : "No room")}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Globe className="h-3 w-3" />
                          {snap.browserTabs.length} {isZh ? "个标签页" : "tabs"}
                        </span>
                        <span>{new Date(snap.updatedAt).toLocaleString()}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreSnapshot(snap);
                          onOpenChange(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition hover:opacity-90"
                        style={{ background: "var(--tc-accent-bg, #2563eb)", color: "var(--tc-accent-ink, #ffffff)", border: "1px solid var(--tc-accent-border, transparent)" }}
                      >
                        <Play className="h-3 w-3" />
                        {isZh ? "秒切恢复" : "Restore"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSnapshots(deleteWorkspaceSnapshot(snapshots, snap.id))}
                        className="rounded-lg p-1.5 opacity-60 transition hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100"
                        title={isZh ? "删除快照" : "Delete snapshot"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
