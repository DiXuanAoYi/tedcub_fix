import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Loader2, Send, Trash2, Wifi, WifiOff, X } from "lucide-react";
import {
  clearOfflineQueue,
  loadOfflineQueue,
  moveOfflineMessage,
  removeOfflineMessage,
  subscribeOfflineQueue,
  type OfflineQueuedMessage,
} from "../utils/offline-send-queue";

/**
 * Slim top banner surfacing real browser offline/reconnect transitions
 * plus expandable Offline Send Queue drawer (view, reorder, delete, flush).
 * Never blocks reading or typing drafts while offline.
 */
export function NetworkStatusBanner({
  isEn = false,
  onFlushQueue,
}: {
  isEn?: boolean;
  onFlushQueue?: () => Promise<void> | void;
}) {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  const [showRecovered, setShowRecovered] = useState(false);
  const [queued, setQueued] = useState<OfflineQueuedMessage[]>(() => loadOfflineQueue());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const flushingRef = useRef(false);
  const onFlushRef = useRef(onFlushQueue);
  onFlushRef.current = onFlushQueue;

  const triggerFlush = useCallback(async () => {
    if (!onFlushRef.current || flushingRef.current) return;
    if (loadOfflineQueue().length === 0) return;
    flushingRef.current = true;
    setFlushing(true);
    try {
      await onFlushRef.current();
    } finally {
      flushingRef.current = false;
      setFlushing(false);
      setQueued(loadOfflineQueue());
    }
  }, []);

  useEffect(() => subscribeOfflineQueue(setQueued), []);

  useEffect(() => {
    if (queued.length === 0 && drawerOpen) {
      setDrawerOpen(false);
    }
  }, [queued.length, drawerOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let recoverTimer: number | null = null;

    const handleOffline = () => {
      if (recoverTimer !== null) {
        window.clearTimeout(recoverTimer);
        recoverTimer = null;
      }
      setShowRecovered(false);
      setOnline(false);
    };

    const handleOnline = () => {
      setOnline(true);
      setShowRecovered(true);
      if (recoverTimer !== null) window.clearTimeout(recoverTimer);
      recoverTimer = window.setTimeout(() => {
        setShowRecovered(false);
        recoverTimer = null;
      }, 3600);
      void triggerFlush();
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (recoverTimer !== null) window.clearTimeout(recoverTimer);
    };
  }, [triggerFlush]);

  const queueCount = queued.length;
  if (online && !showRecovered && queueCount === 0) return null;

  const toneClass = !online
    ? "border-amber-500/40 bg-amber-500/15 text-[var(--text-primary)]"
    : queueCount > 0
      ? "border-blue-500/40 bg-blue-500/15 text-[var(--text-primary)]"
      : "border-emerald-500/40 bg-emerald-500/15 text-[var(--text-primary)]";

  return (
    <div className="fixed left-1/2 top-2.5 z-[140] flex -translate-x-1/2 flex-col items-center gap-1.5">
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11.5px] font-medium shadow-md backdrop-blur-md transition ${toneClass}`}
        style={{ backgroundColor: "var(--bg-surface)" }}
      >
        {online ? (
          <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
        ) : (
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        )}
        <span>
          {!online
            ? queueCount > 0
              ? isEn
                ? `Offline — ${queueCount} draft(s) queued (Ollama local rooms still work)`
                : `当前离线 — 已暂存 ${queueCount} 条待发消息（本地 Ollama 房间仍可离线对话）`
              : isEn
                ? "You are offline — drafts stay safe locally (Ollama local rooms available)"
                : "当前处于离线状态 — 本地草稿不受影响，离线 Ollama 房间仍可用"
            : queueCount > 0
              ? flushing
                ? isEn
                  ? `Sending ${queueCount} queued message(s)...`
                  : `正在自动发送 ${queueCount} 条离线队列消息…`
                : isEn
                  ? `${queueCount} queued offline message(s) ready`
                  : `有 ${queueCount} 条离线待发消息等待补发`
              : isEn
                ? "Connection restored"
                : "网络已恢复，实时通道将自动同步"}
        </span>
        {queueCount > 0 && (
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10.5px] transition hover:opacity-80"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            {isEn ? "Queue" : "队列"}
            {drawerOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
        {online && queueCount > 0 && onFlushQueue && (
          <button
            type="button"
            disabled={flushing}
            onClick={() => void triggerFlush()}
            className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[10.5px] font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
          >
            {flushing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
            {isEn ? "Send" : "补发"}
          </button>
        )}
        {queueCount > 0 && !flushing && (
          <button
            type="button"
            onClick={() => clearOfflineQueue()}
            title={isEn ? "Clear offline queue" : "清空离线队列"}
            className="inline-flex items-center rounded-full p-0.5 opacity-70 transition hover:opacity-100"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>

      {drawerOpen && queueCount > 0 && (
        <div
          className="w-[360px] max-w-[92vw] rounded-xl border p-2.5 shadow-xl backdrop-blur-md"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold">
            <span>{isEn ? `Offline Send Queue (${queueCount})` : `离线待发队列（${queueCount} 条）`}</span>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded p-0.5 opacity-70 hover:opacity-100"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
            {queued.map((item, idx) => (
              <div
                key={item.id}
                className="flex items-start gap-2 rounded-lg border px-2 py-1.5 text-[11px]"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-subtle)",
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px]" style={{ color: "var(--text-secondary)" }}>
                    <span className="truncate font-medium">{item.roomName || item.roomId || (isEn ? "Current Room" : "当前房间")}</span>
                    <span>·</span>
                    <span>{new Date(item.createdAt).toLocaleTimeString()}</span>
                    {item.attempts > 0 && <span>· #{item.attempts}</span>}
                  </div>
                  <div className="mt-0.5 line-clamp-2 break-words">{item.text || `[${item.attachments?.length || 0} attachment(s)]`}</div>
                  {item.lastError && (
                    <div className="mt-0.5 truncate text-[10px] text-rose-500">{item.lastError}</div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col gap-0.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveOfflineMessage(item.id, "up")}
                    title={isEn ? "Move up" : "上移"}
                    className="rounded p-0.5 opacity-70 hover:opacity-100 disabled:opacity-25"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === queued.length - 1}
                    onClick={() => moveOfflineMessage(item.id, "down")}
                    title={isEn ? "Move down" : "下移"}
                    className="rounded p-0.5 opacity-70 hover:opacity-100 disabled:opacity-25"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeOfflineMessage(item.id)}
                    title={isEn ? "Remove" : "移除"}
                    className="rounded p-0.5 text-rose-500 opacity-80 hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
