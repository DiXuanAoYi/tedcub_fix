import React, { useEffect, useRef, useState } from "react";
import { Activity, ArrowRight, Radio, X } from "lucide-react";
import type { VirtualRoom } from "../api";

export interface ActiveTasksPillProps {
  runningRoomIds: string[];
  rooms: VirtualRoom[];
  activeRoomId: string;
  isZh: boolean;
  onSelectRoom: (roomId: string) => void;
  onOpenMissionControl?: () => void;
}

export const ActiveTasksPill: React.FC<ActiveTasksPillProps> = ({
  runningRoomIds,
  rooms,
  activeRoomId,
  isZh,
  onSelectRoom,
  onOpenMissionControl,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  if (runningRoomIds.length === 0) return null;

  const runningRooms = runningRoomIds.map((id) => {
    const found = rooms.find((r) => r.id === id);
    return { id, name: found?.name || id.slice(0, 10), isCurrent: id === activeRoomId };
  });

  return (
    <div ref={rootRef} className="fixed bottom-4 right-5 z-40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11.5px] font-medium shadow-lg backdrop-blur-md transition hover:scale-[1.02]"
        style={{
          borderColor: "var(--tc-border-strong)",
          backgroundColor: "var(--tc-surface-elevated)",
          color: "var(--tc-ink)",
        }}
        title={isZh ? "查看全部并行运行中的对话任务" : "View all concurrent running tasks"}
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
        <Activity className="h-3.5 w-3.5" style={{ color: "var(--tc-accent)" }} />
        <span className="tabular-nums">
          {isZh ? `${runningRoomIds.length} 个任务运行中` : `${runningRoomIds.length} Active`}
        </span>
      </button>

      {open && (
        <div
          className="absolute right-0 bottom-11 w-72 rounded-2xl border p-2.5 shadow-2xl backdrop-blur-xl"
          style={{
            borderColor: "var(--tc-border-strong)",
            backgroundColor: "var(--tc-surface-elevated)",
            color: "var(--tc-ink)",
          }}
        >
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="flex items-center gap-1.5 text-[11.5px] font-semibold">
              <Radio className="h-3.5 w-3.5 text-emerald-500" />
              {isZh ? "全局并行运行任务" : "Concurrent Active Tasks"}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md p-0.5 opacity-65 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {runningRooms.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectRoom(item.id);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-[11.5px] transition hover:opacity-90"
                style={{
                  borderColor: item.isCurrent ? "var(--tc-accent)" : "var(--tc-border)",
                  backgroundColor: "var(--tc-surface-subtle)",
                  color: "var(--tc-ink)",
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                  <span className="truncate font-medium">{item.name}</span>
                </div>
                <span
                  className="inline-flex shrink-0 items-center gap-0.5 text-[10px]"
                  style={{ color: "var(--tc-ink-muted)" }}
                >
                  {item.isCurrent ? (isZh ? "当前" : "Here") : isZh ? "跳转" : "Jump"}
                  <ArrowRight className="h-2.5 w-2.5" />
                </span>
              </button>
            ))}
          </div>
          {onOpenMissionControl && (
            <button
              type="button"
              onClick={() => {
                onOpenMissionControl();
                setOpen(false);
              }}
              className="mt-2 w-full rounded-xl border py-1.5 text-center text-[11px] font-medium transition hover:opacity-90"
              style={{
                borderColor: "var(--tc-border)",
                backgroundColor: "var(--tc-surface)",
                color: "var(--tc-accent)",
              }}
            >
              {isZh ? "打开任务控制中心 (Mission Control)" : "Open Mission Control"}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
