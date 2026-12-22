import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Send, Trash2, Wifi, WifiOff } from "lucide-react";
import {
  clearOfflineQueue,
  loadOfflineQueue,
  subscribeOfflineQueue,
  type OfflineQueuedMessage,
} from "../utils/offline-send-queue";

/**
 * Slim top banner surfacing real browser offline/reconnect transitions
 * plus pending offline draft send queue count & one-click flush.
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
    ? "border-amber-200 bg-amber-50/95 text-amber-800"
    : queueCount > 0
      ? "border-blue-200 bg-blue-50/95 text-blue-800"
      : "border-emerald-200 bg-emerald-50/95 text-emerald-700";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 top-2.5 z-[140] flex -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11.5px] font-medium shadow-md backdrop-blur-md transition ${toneClass}`}
    >
      {online ? (
        <Wifi className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
      )}
      <span>
        {!online
          ? queueCount > 0
            ? isEn
              ? `Offline — ${queueCount} draft(s) queued for reconnect`
              : `当前离线 — 已暂存 ${queueCount} 条待发消息，联网后自动发送`
            : isEn
              ? "You are offline — drafts stay safe locally"
              : "当前处于离线状态 — 已保存的草稿与本地记录不受影响"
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
          className="inline-flex items-center rounded-full p-0.5 opacity-70 transition hover:bg-black/5 hover:opacity-100"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
