import React from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, EyeOff, FolderOpen, RotateCcw, Users } from "lucide-react";
import { Toaster } from "sonner";
import type { ChatMessage, Persona, RewindFilePreviewItem, VirtualRoom } from "../api";
import type { AppLanguage } from "../i18n";
import type { ResolvedTheme } from "../preferences";
import { MANAGER_PROMOTE_HINT, primaryPersonaOf } from "../utils/manager-registry";
import { PersonaAvatar } from "./PersonaAvatar";

export type RewindConfirmState = {
  room: VirtualRoom;
  msg: ChatMessage;
  mode: "after" | "before";
  loadingPreview?: boolean;
  files?: RewindFilePreviewItem[];
  selectedPaths?: Record<string, boolean>;
};

export type BatchDeleteConfirmState = {
  rooms: VirtualRoom[];
  onDone?: () => void;
};

export type BatchCreateGroupConfirmState = {
  rooms: VirtualRoom[];
  personas: Persona[];
  onDone?: () => void;
};

export type BatchCleanContactsConfirmState = {
  rooms: VirtualRoom[];
  personas: Persona[];
  onDone?: () => void;
};

export interface AppConfirmDialogsProps {
  language: AppLanguage;
  resolvedTheme: ResolvedTheme;
  selectedRoom: VirtualRoom | null;
  applyManagerRank: (room: VirtualRoom, promote: boolean) => unknown;
  confirmPromoteRoom: VirtualRoom | null;
  setConfirmPromoteRoom: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  confirmDeleteRoom: VirtualRoom | null;
  setConfirmDeleteRoom: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  deleteRoomError: string | null;
  setDeleteRoomError: React.Dispatch<React.SetStateAction<string | null>>;
  deletingRoom: boolean;
  handleConfirmDeleteRoom: () => unknown;
  confirmRewind: RewindConfirmState | null;
  setConfirmRewind: React.Dispatch<React.SetStateAction<RewindConfirmState | null>>;
  rewinding: boolean;
  handleRevealRewindFile: (filePath: string) => unknown;
  handleConfirmRewind: () => unknown;
  confirmDissolveGroup: VirtualRoom | null;
  setConfirmDissolveGroup: React.Dispatch<React.SetStateAction<VirtualRoom | null>>;
  dissolvingGroup: boolean;
  setDissolvingGroup: React.Dispatch<React.SetStateAction<boolean>>;
  handleDissolveGroup: (group: VirtualRoom) => Promise<unknown>;
  confirmBatchDeleteRooms: BatchDeleteConfirmState | null;
  setConfirmBatchDeleteRooms: React.Dispatch<React.SetStateAction<BatchDeleteConfirmState | null>>;
  batchDeletingRooms: boolean;
  handleConfirmBatchDeleteRooms: () => unknown;
  confirmBatchCreateGroup: BatchCreateGroupConfirmState | null;
  setConfirmBatchCreateGroup: React.Dispatch<React.SetStateAction<BatchCreateGroupConfirmState | null>>;
  batchGroupNameDraft: string;
  setBatchGroupNameDraft: React.Dispatch<React.SetStateAction<string>>;
  batchCreatingGroup: boolean;
  handleConfirmBatchCreateGroup: (e?: React.FormEvent) => unknown;
  confirmBatchCleanContacts: BatchCleanContactsConfirmState | null;
  setConfirmBatchCleanContacts: React.Dispatch<React.SetStateAction<BatchCleanContactsConfirmState | null>>;
  batchCleaningContacts: boolean;
  handleConfirmBatchCleanContacts: () => unknown;
  confirmStopTask: boolean;
  setConfirmStopTask: React.Dispatch<React.SetStateAction<boolean>>;
  handleStopGeneration: () => void;
}

/**
 * P6-D 第二阶段：App() 尾部所有确认弹窗 + 全局 Toaster 的容器化抽取。
 * JSX 逐字搬运、行为零改动；所有状态/回调经 props 显式注入。
 */
export function AppConfirmDialogs({
  language,
  resolvedTheme,
  selectedRoom,
  applyManagerRank,
  confirmPromoteRoom,
  setConfirmPromoteRoom,
  confirmDeleteRoom,
  setConfirmDeleteRoom,
  deleteRoomError,
  setDeleteRoomError,
  deletingRoom,
  handleConfirmDeleteRoom,
  confirmRewind,
  setConfirmRewind,
  rewinding,
  handleRevealRewindFile,
  handleConfirmRewind,
  confirmDissolveGroup,
  setConfirmDissolveGroup,
  dissolvingGroup,
  setDissolvingGroup,
  handleDissolveGroup,
  confirmBatchDeleteRooms,
  setConfirmBatchDeleteRooms,
  batchDeletingRooms,
  handleConfirmBatchDeleteRooms,
  confirmBatchCreateGroup,
  setConfirmBatchCreateGroup,
  batchGroupNameDraft,
  setBatchGroupNameDraft,
  batchCreatingGroup,
  handleConfirmBatchCreateGroup,
  confirmBatchCleanContacts,
  setConfirmBatchCleanContacts,
  batchCleaningContacts,
  handleConfirmBatchCleanContacts,
  confirmStopTask,
  setConfirmStopTask,
  handleStopGeneration,
}: AppConfirmDialogsProps) {
  return (
    <>
      {/* Promote to manager confirmation */}
      <Dialog.Root
        open={Boolean(confirmPromoteRoom)}
        onOpenChange={(v) => {
          if (!v) setConfirmPromoteRoom(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5">
              <span
                className="h-9 w-9 shrink-0 rounded-xl border-[3px]"
                style={{ borderColor: "#ef4444" }}
              />
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {`升「${confirmPromoteRoom ? primaryPersonaOf(confirmPromoteRoom)?.name || confirmPromoteRoom.name : ""}」为主管？`}
              </Dialog.Title>
            </div>
            <Dialog.Description className="mb-5 text-xs leading-relaxed text-slate-600">
              {MANAGER_PROMOTE_HINT}
            </Dialog.Description>
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={() => {
                  const target = confirmPromoteRoom;
                  setConfirmPromoteRoom(null);
                  if (target) void applyManagerRank(target, true);
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700"
              >
                确认升职
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Delete Chat Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmDeleteRoom)}
        onOpenChange={(v) => {
          if (!v && !deletingRoom) {
            setConfirmDeleteRoom(null);
            setDeleteRoomError(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-slate-700">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                <EyeOff className="h-5 w-5" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {language === "en"
                  ? `Hide chat with "${confirmDeleteRoom?.name}"?`
                  : `隐藏与「${confirmDeleteRoom?.name}」的聊天？`}
              </Dialog.Title>
            </div>
            <p className="mb-5 text-xs leading-relaxed text-slate-600">
              {confirmDeleteRoom?.kind === "group"
                ? language === "en"
                  ? "This group chat will be hidden from the sidebar and moved to Settings → Trash. You can restore it anytime; permanent deletion is only done inside Trash."
                  : "将从左侧列表隐藏并移入「设置 → 回收站」，随时可一键恢复；如需彻底销毁请在回收站中操作。"
                : language === "en"
                  ? "This chat will be hidden from the sidebar and moved to Settings → Trash (recoverable anytime). The partner stays in Contacts; permanent deletion is only done inside Trash."
                  : "将从左侧列表隐藏并移入「设置 → 回收站」，随时可一键恢复；该搭档仍保留在通讯录中，如需彻底销毁请在回收站中操作。"}
            </p>
            {deleteRoomError && (
              <p role="status" className="mb-4 text-[11.5px] leading-relaxed text-slate-500">
                {deleteRoomError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={deletingRoom}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {language === "en" ? "Cancel" : "取消"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={deletingRoom}
                onClick={() => void handleConfirmDeleteRoom()}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {language === "en" ? "Hide Chat" : "移入回收站"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Rewind / Restore Checkpoint Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmRewind)}
        onOpenChange={(v) => {
          if (!v && !rewinding) {
            setConfirmRewind(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[92vw] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-slate-800">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                <RotateCcw className="h-4 w-4" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {language === "en"
                  ? "Rewind from this message?"
                  : "确认撤回此消息及后续对话？"}
              </Dialog.Title>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-600">
              {confirmRewind?.msg.role === "user"
                ? language === "en"
                  ? "This message and all later replies will be withdrawn, its content will return to the input box for editing, and AI context will sync to this point."
                  : "该消息及之后的对话将被撤回，原内容会退回底部输入框方便修改重发，AI 上下文也会同步回退到此处。"
                : language === "en"
                  ? "This reply and all later messages will be withdrawn, and AI context will sync back before this reply."
                  : "此条回复及之后的对话将被撤回，AI 上下文也会同步回退到此节点之前。"}
            </p>
            {confirmRewind?.msg.content && (
              <div className="mb-3 max-h-20 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11.5px] leading-relaxed text-slate-600">
                <span className="line-clamp-3 break-words">{confirmRewind.msg.content}</span>
              </div>
            )}

            {confirmRewind?.loadingPreview && (
              <div className="mb-3 rounded-xl border border-slate-200/70 bg-slate-50/70 px-3 py-2 text-[11.5px] text-slate-500">
                {language === "en" ? "Checking affected local files…" : "正在检查受影响的本地文件…"}
              </div>
            )}

            {!confirmRewind?.loadingPreview &&
              confirmRewind?.files &&
              confirmRewind.files.length > 0 && (() => {
                const files = confirmRewind.files || [];
                const reversibleFiles = files.filter((f) => f.reversible);
                const selectedMap = confirmRewind.selectedPaths || {};
                const allReversibleSelected =
                  reversibleFiles.length > 0 &&
                  reversibleFiles.every((f) => Boolean(selectedMap[f.path]));
                return (
                  <div className="mb-4 rounded-xl border border-slate-200/90 bg-slate-50/60 p-2.5">
                    <div className="mb-2 flex items-center justify-between px-0.5 text-[11.5px] font-medium text-slate-700">
                      <span>
                        {language === "en"
                          ? `Affected files (${files.length})`
                          : `涉及文件改动（${files.length} 个）`}
                      </span>
                      {reversibleFiles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextVal = !allReversibleSelected;
                            const nextMap: Record<string, boolean> = { ...selectedMap };
                            for (const rf of reversibleFiles) {
                              nextMap[rf.path] = nextVal;
                            }
                            setConfirmRewind((cur) =>
                              cur ? { ...cur, selectedPaths: nextMap } : cur,
                            );
                          }}
                          className="text-[11px] font-normal text-blue-600 hover:text-blue-700"
                        >
                          {allReversibleSelected
                            ? language === "en"
                              ? "Unselect all"
                              : "全不选"
                            : language === "en"
                              ? "Select all reversible"
                              : "全选可还原"}
                        </button>
                      )}
                    </div>
                    <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
                      {files.map((f) => {
                        const checked = Boolean(selectedMap[f.path]);
                        const parts = f.path.split(/[\\/]/).filter(Boolean);
                        const fileName = parts[parts.length - 1] || f.path;
                        const parentHint =
                          parts.length > 1
                            ? `${parts.length > 3 ? "…/" : ""}${parts.slice(-3, -1).join("/")}`
                            : "";
                        const badgeText =
                          f.action === "created"
                            ? f.reversible
                              ? language === "en"
                                ? "Created · Trash"
                                : "新建 · 移入废纸篓"
                              : language === "en"
                                ? "Created · Missing"
                                : "新建 · 已不存在"
                            : f.action === "modified" && f.reversible
                              ? language === "en"
                                ? "Modified · Restore"
                                : "修改 · 可还原"
                              : language === "en"
                                ? "External · No backup"
                                : "外部/脚本 · 未留原件";
                        const badgeCls = f.reversible
                          ? f.action === "created"
                            ? "bg-rose-50 text-rose-700 ring-rose-200/80"
                            : "bg-blue-50 text-blue-700 ring-blue-200/80"
                          : "bg-slate-100 text-slate-600 ring-slate-200/80";

                        return (
                          <div
                            key={f.path}
                            className="flex items-start gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-2"
                          >
                            {f.reversible ? (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const isChecked = e.target.checked;
                                  setConfirmRewind((cur) =>
                                    cur
                                      ? {
                                          ...cur,
                                          selectedPaths: {
                                            ...(cur.selectedPaths || {}),
                                            [f.path]: isChecked,
                                          },
                                        }
                                      : cur,
                                  );
                                }}
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-slate-900 focus:ring-slate-400"
                              />
                            ) : (
                              <span
                                className="mt-1 h-2 w-2 shrink-0 rounded-full bg-slate-300"
                                aria-hidden="true"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="truncate text-[12px] font-medium text-slate-800"
                                  title={f.path}
                                >
                                  {fileName}
                                </span>
                                <span
                                  className={`inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium ring-1 ${badgeCls}`}
                                >
                                  {badgeText}
                                </span>
                              </div>
                              {parentHint && (
                                <div
                                  className="mt-0.5 truncate font-mono text-[10.5px] text-slate-400"
                                  title={f.path}
                                >
                                  {parentHint}
                                </div>
                              )}
                              {f.conflict && (
                                <div className="mt-1 flex items-center gap-1 text-[10.5px] text-amber-700">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>
                                    {language === "en"
                                      ? "Changed manually after AI edit (unchecked by default)"
                                      : "AI 改动后文件又被变动过（默认不勾选以防覆盖）"}
                                  </span>
                                </div>
                              )}
                            </div>
                            {f.existsNow && (
                              <button
                                type="button"
                                onClick={() => void handleRevealRewindFile(f.path)}
                                title={
                                  language === "en" ? "Reveal in Finder" : "在访达中显示以核对"
                                }
                                className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                              >
                                <FolderOpen className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={rewinding}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {language === "en" ? "Cancel" : "取消"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={rewinding}
                onClick={() => void handleConfirmRewind()}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {rewinding
                  ? language === "en"
                    ? "Rewinding…"
                    : "正在撤回…"
                  : language === "en"
                    ? "Confirm Rewind"
                    : "确认撤回"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Dissolve Group Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmDissolveGroup)}
        onOpenChange={(v) => {
          if (!v && !dissolvingGroup) {
            setConfirmDissolveGroup(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-rose-600">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-50">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {language === "en"
                  ? `Dissolve group "${confirmDissolveGroup?.name}"?`
                  : `解散群聊「${confirmDissolveGroup?.name}」？`}
              </Dialog.Title>
            </div>
            <p className="mb-5 text-xs leading-relaxed text-slate-600">
              {language === "en"
                ? "The group chat and any active workflow in it will end. Saved contacts remain in your Contacts list, while temporary group roles will be cleaned up."
                : "解散后该群聊及其自动协作流程将终止；已加入通讯录的常驻搭档会继续保留，临时拉入的群成员会自动收起清理。"}
            </p>
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={dissolvingGroup}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {language === "en" ? "Cancel" : "取消"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={dissolvingGroup}
                onClick={async () => {
                  if (!confirmDissolveGroup || dissolvingGroup) return;
                  const target = confirmDissolveGroup;
                  setDissolvingGroup(true);
                  try {
                    await handleDissolveGroup(target);
                    setConfirmDissolveGroup(null);
                  } finally {
                    setDissolvingGroup(false);
                  }
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {dissolvingGroup
                  ? language === "en"
                    ? "Dissolving…"
                    : "正在解散…"
                  : language === "en"
                    ? "Dissolve Group"
                    : "确认解散"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Batch Create Group Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmBatchCreateGroup)}
        onOpenChange={(v) => {
          if (!v && !batchCreatingGroup) {
            setConfirmBatchCreateGroup(null);
            setBatchGroupNameDraft("");
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <form onSubmit={(e) => void handleConfirmBatchCreateGroup(e)}>
              <div className="mb-3 flex items-center gap-2.5 text-slate-800">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                  <Users className="h-5 w-5" />
                </span>
                <Dialog.Title className="text-base font-semibold text-slate-900">
                  {language === "en"
                    ? `Create group with ${confirmBatchCreateGroup?.personas.length || 0} members?`
                    : `确认创建 ${confirmBatchCreateGroup?.personas.length || 0} 人群聊？`}
                </Dialog.Title>
              </div>
              <p className="mb-3 text-xs leading-relaxed text-slate-600">
                {language === "en"
                  ? "Selected partners will be grouped into a new chat room (zero broadcast in daily use, parallel review on demand)."
                  : "将把所选搭档拉入同一个新群聊（平时零广播原位续聊，关键节点可随时发起群会审）。"}
              </p>
              {confirmBatchCreateGroup && confirmBatchCreateGroup.personas.length > 0 && (
                <div className="mb-3 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50 p-2.5">
                  {confirmBatchCreateGroup.personas.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2 py-1 text-[11.5px] font-medium text-slate-700"
                    >
                      <PersonaAvatar
                        avatar={p.avatar}
                        name={p.name}
                        unknown={p.profileInitialized === false}
                        className="h-4 w-4 rounded-sm"
                        emojiClassName="text-[11px]"
                      />
                      <span className="truncate">{p.name}</span>
                    </span>
                  ))}
                </div>
              )}
              <input
                type="text"
                value={batchGroupNameDraft}
                onChange={(e) => setBatchGroupNameDraft(e.target.value)}
                disabled={batchCreatingGroup}
                placeholder={
                  language === "en"
                    ? "Group name (optional, auto-generated if empty)"
                    : "群名称（可选，留空自动按成员名生成）"
                }
                className="mb-4 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-800 outline-none focus:border-slate-400 disabled:opacity-50"
              />
              <div className="flex justify-end gap-2">
                <Dialog.Close asChild>
                  <button
                    type="button"
                    disabled={batchCreatingGroup}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {language === "en" ? "Cancel" : "取消"}
                  </button>
                </Dialog.Close>
                <button
                  type="submit"
                  disabled={batchCreatingGroup}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {batchCreatingGroup
                    ? language === "en"
                      ? "Creating…"
                      : "创建中…"
                    : language === "en"
                      ? "Confirm"
                      : "确认建群"}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Batch Delete Chats Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmBatchDeleteRooms)}
        onOpenChange={(v) => {
          if (!v && !batchDeletingRooms) {
            setConfirmBatchDeleteRooms(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-slate-700">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                <EyeOff className="h-5 w-5" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {language === "en"
                  ? `Hide ${confirmBatchDeleteRooms?.rooms.length || 0} selected chats?`
                  : `批量隐藏选中的 ${confirmBatchDeleteRooms?.rooms.length || 0} 个聊天？`}
              </Dialog.Title>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-600">
              {language === "en"
                ? "These chats will be hidden from your sidebar and moved to Settings → Trash, where they can be restored anytime. Permanent deletion is only done inside Trash."
                : "这些聊天将从左侧列表隐藏并移入「设置 → 回收站」，随时可一键恢复；如需彻底销毁请在回收站中操作。"}
            </p>
            {confirmBatchDeleteRooms && confirmBatchDeleteRooms.rooms.length > 0 && (
              <div className="mb-4 max-h-24 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11.5px] leading-relaxed text-slate-600">
                {confirmBatchDeleteRooms.rooms
                  .slice(0, 5)
                  .map((r) => r.name)
                  .join("、")}
                {confirmBatchDeleteRooms.rooms.length > 5
                  ? language === "en"
                    ? ` and ${confirmBatchDeleteRooms.rooms.length - 5} more`
                    : ` 等共 ${confirmBatchDeleteRooms.rooms.length} 项`
                  : ""}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={batchDeletingRooms}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {language === "en" ? "Cancel" : "取消"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={batchDeletingRooms}
                onClick={() => void handleConfirmBatchDeleteRooms()}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {batchDeletingRooms
                  ? language === "en"
                    ? "Moving to Trash…"
                    : "正在移入回收站…"
                  : language === "en"
                    ? "Move to Trash"
                    : "移入回收站"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Batch Clean Contacts & Groups Confirmation Dialog */}
      <Dialog.Root
        open={Boolean(confirmBatchCleanContacts)}
        onOpenChange={(v) => {
          if (!v && !batchCleaningContacts) {
            setConfirmBatchCleanContacts(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-rose-600">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-50">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {(() => {
                  const pCount = confirmBatchCleanContacts?.personas.length || 0;
                  const gCount = confirmBatchCleanContacts?.rooms.length || 0;
                  if (language === "en") {
                    if (pCount > 0 && gCount > 0) {
                      return `Clean up ${pCount} contacts & ${gCount} groups?`;
                    }
                    if (pCount > 0) return `Remove ${pCount} contact${pCount > 1 ? "s" : ""}?`;
                    return `Delete ${gCount} group${gCount > 1 ? "s" : ""}?`;
                  }
                  if (pCount > 0 && gCount > 0) {
                    return `批量清理 ${pCount} 位搭档与 ${gCount} 个群聊？`;
                  }
                  if (pCount > 0) return `移出选中的 ${pCount} 位常驻搭档？`;
                  return `删除选中的 ${gCount} 个群聊？`;
                })()}
              </Dialog.Title>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-600">
              {language === "en"
                ? "Selected partners will be unfollowed from Contacts, and selected groups will be moved to Trash in Settings → Trash."
                : "选中的常驻搭档将移出通讯录，选中的群聊将移入「设置 → 回收站」，历史数据均安全保留。"}
            </p>
            {confirmBatchCleanContacts && (
              <div className="mb-4 max-h-24 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11.5px] leading-relaxed text-slate-600">
                {[
                  ...confirmBatchCleanContacts.rooms.map((r) => r.name),
                  ...confirmBatchCleanContacts.personas.map((p) => p.name),
                ]
                  .slice(0, 5)
                  .join("、")}
                {confirmBatchCleanContacts.rooms.length +
                  confirmBatchCleanContacts.personas.length >
                5
                  ? language === "en"
                    ? ` and ${confirmBatchCleanContacts.rooms.length + confirmBatchCleanContacts.personas.length - 5} more`
                    : ` 等共 ${confirmBatchCleanContacts.rooms.length + confirmBatchCleanContacts.personas.length} 项`
                  : ""}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  disabled={batchCleaningContacts}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {language === "en" ? "Cancel" : "取消"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                disabled={batchCleaningContacts}
                onClick={() => void handleConfirmBatchCleanContacts()}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {batchCleaningContacts
                  ? language === "en"
                    ? "Cleaning…"
                    : "正在清理…"
                  : language === "en"
                    ? "Confirm"
                    : "确认清理"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {/* Esc Stop Active Task Confirmation Dialog */}
      <Dialog.Root
        open={confirmStopTask}
        onOpenChange={(v) => {
          if (!v) setConfirmStopTask(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="tedcub-dialog-overlay fixed inset-0 z-50 bg-slate-900/32" />
          <Dialog.Content className="tedcub-dialog-content fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none">
            <div className="mb-3 flex items-center gap-2.5 text-amber-600">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <Dialog.Title className="text-base font-semibold text-slate-900">
                {language === "en"
                  ? "Stop the running task?"
                  : "确认中止正在进行的任务？"}
              </Dialog.Title>
            </div>
            <p className="mb-5 text-xs leading-relaxed text-slate-600">
              {language === "en"
                ? `You pressed Esc while ${selectedRoom?.name ? `"${selectedRoom.name}"` : "this chat"} is still running. Stopping now will interrupt the current generation or workflow; any output produced so far will be preserved.`
                : `检测到按下 Esc，当前「${selectedRoom?.name || "当前对话"}」仍有任务正在进行。确认中止将立即停止当前生成或协同流程；已产出内容会保留，你也可以直接取消并让任务继续运行。`}
            </p>
            <div className="flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  autoFocus
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {language === "en" ? "Keep Running" : "继续运行"}
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={() => {
                  setConfirmStopTask(false);
                  handleStopGeneration();
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700"
              >
                {language === "en" ? "Stop Task" : "确认中止"}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Toaster theme={resolvedTheme} position="top-right" richColors closeButton />
    </>
  );
}
