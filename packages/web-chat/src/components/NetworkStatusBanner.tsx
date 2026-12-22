import React, { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";

/**
 * Slim top banner surfacing real browser offline/reconnect transitions.
 * Never blocks reading or typing drafts while offline.
 */
export function NetworkStatusBanner({ isEn = false }: { isEn?: boolean }) {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  const [showRecovered, setShowRecovered] = useState(false);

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
      }, 3200);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (recoverTimer !== null) window.clearTimeout(recoverTimer);
    };
  }, []);

  if (online && !showRecovered) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 top-2.5 z-[140] flex -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11.5px] font-medium shadow-md backdrop-blur-md transition ${
        online
          ? "border-emerald-200 bg-emerald-50/95 text-emerald-700"
          : "border-amber-200 bg-amber-50/95 text-amber-800"
      }`}
    >
      {online ? (
        <>
          <Wifi className="h-3.5 w-3.5 shrink-0" />
          <span>{isEn ? "Connection restored" : "网络已恢复，实时通道将自动同步"}</span>
        </>
      ) : (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" />
          <span>
            {isEn
              ? "You are offline — drafts stay safe locally"
              : "当前处于离线状态 — 已保存的草稿与本地记录不受影响"}
          </span>
        </>
      )}
    </div>
  );
}
