import React, { useCallback, useRef, useState } from "react";
import { Pause, Play, Repeat, X } from "lucide-react";
import { formatShortClock } from "../utils/media-citation";
import { useAudioPlayer } from "./AudioPlayerContext";

export interface AudioMiniBarProps {
  /** Path of the currently active right-pane artifact tab, if any. */
  activeArtifactPath?: string | null;
  isEn: boolean;
  onJumpToTrack: (path: string, name: string) => void;
}

/**
 * Compact 40px persistent audio mini-bar docked at the bottom edge of the right pane.
 * Shown only when an audio track is loaded and the user is NOT currently viewing it.
 */
export function AudioMiniBar({
  activeArtifactPath,
  isEn,
  onJumpToTrack,
}: AudioMiniBarProps) {
  const player = useAudioPlayer();
  const barRef = useRef<HTMLDivElement | null>(null);
  const [seeking, setSeeking] = useState(false);

  const track = player.track;
  const isViewingSameTrack = Boolean(
    track && activeArtifactPath && activeArtifactPath === track.path,
  );

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = barRef.current;
      if (!el || player.duration <= 0) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      player.seek(ratio * player.duration);
    },
    [player],
  );

  if (!track || isViewingSameTrack) return null;

  const progressPct =
    player.duration > 0
      ? Math.max(0, Math.min(100, (player.currentTime / player.duration) * 100))
      : 0;
  const abLeftPct =
    player.duration > 0 && player.abLoop.a !== null
      ? Math.max(0, Math.min(100, (player.abLoop.a / player.duration) * 100))
      : null;
  const abWidthPct =
    player.duration > 0 &&
    player.abLoop.a !== null &&
    player.abLoop.b !== null &&
    player.abLoop.b > player.abLoop.a
      ? Math.max(0, Math.min(100 - (abLeftPct ?? 0), ((player.abLoop.b - player.abLoop.a) / player.duration) * 100))
      : null;

  return (
    <div className="relative h-10 shrink-0 border-t border-slate-200/80 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95">
      {/* Top 2px interactive progress hairline */}
      <div
        ref={barRef}
        onPointerDown={(e) => {
          if (player.duration <= 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setSeeking(true);
          seekFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (seeking) seekFromClientX(e.clientX);
        }}
        onPointerUp={() => setSeeking(false)}
        onPointerCancel={() => setSeeking(false)}
        className="group absolute -top-[3px] left-0 right-0 h-[6px] cursor-pointer"
        aria-label={isEn ? "Audio progress" : "音频进度"}
      >
        <div className="absolute left-0 right-0 top-[2px] h-[2px] bg-slate-200/90 transition-all group-hover:top-[1px] group-hover:h-[4px] dark:bg-slate-700/80">
          {abLeftPct !== null && abWidthPct !== null && (
            <div
              style={{ left: `${abLeftPct}%`, width: `${abWidthPct}%` }}
              className="absolute inset-y-0 bg-sky-400/55"
            />
          )}
          <div
            style={{ width: `${progressPct}%` }}
            className="absolute inset-y-0 left-0 bg-blue-600 dark:bg-blue-400"
          />
        </div>
      </div>

      {/* Single-row 40px controls */}
      <div className="flex h-full items-center gap-2 px-2.5">
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => player.togglePlay()}
          title={player.playing ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
          aria-label={player.playing ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-slate-900 text-white transition hover:bg-slate-800 active:scale-95 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
        >
          {player.playing ? (
            <Pause className="h-3 w-3 fill-current" />
          ) : (
            <Play className="ml-0.5 h-3 w-3 fill-current" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onJumpToTrack(track.path, track.name)}
          title={isEn ? "Return to audio preview" : "返回音频预览"}
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-[12px] font-medium text-slate-700 transition hover:text-blue-600 dark:text-slate-200 dark:hover:text-blue-400"
        >
          {track.name}
        </button>

        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
          {formatShortClock(player.currentTime)}
          <span className="hidden min-[380px]:inline text-slate-300 dark:text-slate-600">
            {" / "}
            {formatShortClock(player.duration)}
          </span>
        </span>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => player.toggleLoop()}
          title={isEn ? "Loop (L)" : "循环播放 (L)"}
          aria-label={isEn ? "Loop" : "循环播放"}
          className={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition ${
            player.loop
              ? "bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400"
              : "text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          }`}
        >
          <Repeat className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => player.stopAndClear()}
          title={isEn ? "Close and stop playback" : "关闭并停止播放"}
          aria-label={isEn ? "Close and stop playback" : "关闭并停止播放"}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
