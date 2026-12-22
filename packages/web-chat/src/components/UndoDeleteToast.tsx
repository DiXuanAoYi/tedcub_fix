import React, { useEffect, useState } from "react";
import { Loader2, RotateCcw, Trash2, X } from "lucide-react";

export interface UndoDeletePayload {
  roomId: string;
  roomName: string;
  deletedAtMs: number;
  durationMs?: number;
}

/**
 * Floating 5-second Undo toast shown right after deleting a single conversation.
 * Reuses the existing `/api/archive/rooms/:id/restore` endpoint on Undo.
 */
export function UndoDeleteToast({
  payload,
  isEn = false,
  restoring = false,
  onUndo,
  onDismiss,
}: {
  payload: UndoDeletePayload | null;
  isEn?: boolean;
  restoring?: boolean;
  onUndo: (roomId: string) => void;
  onDismiss: () => void;
}) {
  const durationMs = payload?.durationMs ?? 5500;
  const [remainingSec, setRemainingSec] = useState(Math.ceil(durationMs / 1000));

  useEffect(() => {
    if (!payload) return;
    const tick = () => {
      const elapsed = Date.now() - payload.deletedAtMs;
      const left = Math.max(0, durationMs - elapsed);
      setRemainingSec(Math.ceil(left / 1000));
      if (left <= 0 && !restoring) {
        onDismiss();
      }
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [payload, durationMs, restoring, onDismiss]);

  if (!payload) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 left-1/2 z-[135] flex max-w-[92vw] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-slate-700/80 bg-slate-900/95 px-3.5 py-2 text-[12px] text-white shadow-xl backdrop-blur-md"
    >
      <Trash2 className="h-3.5 w-3.5 shrink-0 text-slate-300" />
      <span className="max-w-[240px] truncate">
        {isEn ? `Moved "${payload.roomName}" to Trash` : `已将「${payload.roomName}」移至回收站`}
      </span>
      <button
        type="button"
        disabled={restoring}
        onClick={() => onUndo(payload.roomId)}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11.5px] font-medium text-sky-200 transition hover:bg-white/25 hover:text-white disabled:opacity-60"
      >
        {restoring ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <RotateCcw className="h-3 w-3" />
        )}
        <span>{isEn ? `Undo (${remainingSec}s)` : `撤销 (${remainingSec}s)`}</span>
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={isEn ? "Dismiss" : "关闭"}
        className="shrink-0 rounded p-0.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
