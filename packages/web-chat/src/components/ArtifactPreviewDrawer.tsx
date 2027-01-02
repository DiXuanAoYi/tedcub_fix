import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AppWindow,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileQuestion,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Quote,
  Repeat,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api, type ArtifactMeta, type ChatAttachment } from "../api";
import {
  formatMediaCitationTag,
  formatPreciseTime,
} from "../utils/media-citation";
import { AudioWaveformPlayer } from "./AudioWaveformPlayer";
import { SubtitleFilePreview } from "./SubtitleFilePreview";
import { findActiveCue, parseSubtitles, type SubtitleCue } from "../utils/subtitles";
import {
  classifyPreviewableMediaKind,
  normalizeMediaMatchKey,
  sliceRoomMediaWindow,
  type RoomMediaItem,
} from "../plugins/artifact-extractor";
import { useAppPreferences } from "../preferences";
import { shellBridge } from "../shell-bridge";
import { getFileExt, isImageFilePath } from "../utils/file-link";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ImageReadOnlyPreview } from "./ImageReadOnlyPreview";
import { PdfReadOnlyPreview } from "./PdfReadOnlyPreview";
import { HtmlPreviewViewport } from "./HtmlPreviewViewport";
import { SvgPreviewViewport } from "./SvgPreviewViewport";
import { GlbPreviewViewport } from "./GlbPreviewViewport";
import { ArchivePreviewViewport } from "./ArchivePreviewViewport";
import { RoboticsPreviewViewport } from "./RoboticsPreviewViewport";
import { RoboticsLabModal } from "./RoboticsLabModal";
import type { LeRobotEpisodeData } from "../utils/robotics-types";
import { PreviewToolbar } from "./PreviewToolbar";
import { DiffViewerPane } from "./DiffViewerPane";
import {
  getVirtualCodeArtifact,
  isVirtualCodeArtifactPath,
} from "../utils/code-artifact-store";

export interface PreviewTargetItem {
  path: string;
  label?: string;
}

function extToFenceLang(ext: string): string {
  const map: Record<string, string> = {
    ".ts": "typescript",
    ".tsx": "tsx",
    ".js": "javascript",
    ".jsx": "jsx",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".py": "python",
    ".rb": "ruby",
    ".swift": "swift",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".kt": "kotlin",
    ".c": "c",
    ".cpp": "cpp",
    ".h": "c",
    ".hpp": "cpp",
    ".cs": "csharp",
    ".php": "php",
    ".json": "json",
    ".jsonl": "json",
    ".html": "html",
    ".htm": "html",
    ".css": "css",
    ".scss": "scss",
    ".less": "less",
    ".sh": "bash",
    ".zsh": "bash",
    ".bash": "bash",
    ".sql": "sql",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".toml": "toml",
    ".ini": "ini",
    ".xml": "xml",
    ".plist": "xml",
    ".svg": "xml",
    ".diff": "diff",
    ".patch": "diff",
    ".md": "markdown",
  };
  return map[ext.toLowerCase()] || "text";
}

function formatMediaClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const VIDEO_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

interface VideoPlaybackSnapshot {
  time: number;
  playing: boolean;
  rate: number;
  volume: number;
  muted: boolean;
}

function VideoControlBar({
  variant,
  artifactPath,
  isEn,
  isDark,
  playing,
  currentTime,
  duration,
  effectiveVolume,
  muted,
  playbackRate,
  loop,
  isFullscreen,
  canCite,
  capturingFrame,
  citeTimeFeedback,
  citeFrameFeedback,
  onTogglePlay,
  onStepFrame,
  onToggleLoop,
  onSeekStart,
  onSeekEnd,
  onSeek,
  onCycleRate,
  onCiteTime,
  onCiteFrame,
  onToggleMute,
  onVolumeChange,
  onToggleFullscreen,
}: {
  variant: "inline" | "theater";
  artifactPath?: string;
  isEn: boolean;
  isDark: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  effectiveVolume: number;
  muted: boolean;
  playbackRate: number;
  loop: boolean;
  isFullscreen: boolean;
  canCite: boolean;
  capturingFrame: boolean;
  citeTimeFeedback: string | null;
  citeFrameFeedback: string | null;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onToggleLoop: () => void;
  onSeekStart: () => void;
  onSeekEnd: () => void;
  onSeek: (nextTime: number) => void;
  onCycleRate: () => void;
  onCiteTime: () => void;
  onCiteFrame: () => void;
  onToggleMute: () => void;
  onVolumeChange: (nextVal: number) => void;
  onToggleFullscreen: () => void;
}) {
  const isTheater = variant === "theater";
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [failedThumbUrl, setFailedThumbUrl] = useState<string | null>(null);
  const hoverBucketSec =
    hoverTime !== null ? Math.round(Math.max(0, hoverTime) * 2) / 2 : null;
  const hoverThumbUrl =
    artifactPath && hoverBucketSec !== null
      ? api.getArtifactVideoFrameUrl(artifactPath, hoverBucketSec, 160)
      : null;
  const showHoverThumb = Boolean(hoverThumbUrl && hoverThumbUrl !== failedThumbUrl);
  const progressPct =
    duration > 0 ? Math.max(0, Math.min(100, (currentTime / duration) * 100)) : 0;
  const volumePct = Math.round(effectiveVolume * 100);
  const trackBg = isTheater
    ? "rgba(255, 255, 255, 0.24)"
    : isDark
      ? "rgba(148, 163, 184, 0.28)"
      : "rgba(148, 163, 184, 0.36)";
  const progressFill = isTheater ? "#60a5fa" : isDark ? "#3b82f6" : "#2563eb";
  const volumeFill = isTheater ? "#f8fafc" : isDark ? "#60a5fa" : "#0f172a";

  return (
    <div
      className={
        isTheater
          ? "w-full max-w-4xl rounded-2xl border border-white/15 bg-slate-950/85 px-4 py-3 text-white shadow-2xl backdrop-blur-md"
          : "w-full max-w-3xl rounded-xl border border-slate-200/85 bg-white px-3 py-2.5 shadow-2xs"
      }
    >
      <div className="flex items-center gap-2.5">
        <span
          className={`w-14 shrink-0 text-left font-mono text-[11px] tabular-nums ${
            isTheater ? "text-slate-200" : "text-slate-600"
          }`}
        >
          {formatPreciseTime(currentTime)}
        </span>
        <div
          className="relative flex min-w-0 flex-1 items-center"
          onPointerMove={(e) => {
            if (duration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverPct(ratio * 100);
            setHoverTime(ratio * duration);
          }}
          onPointerLeave={() => setHoverTime(null)}
        >
          {hoverTime !== null && duration > 0 && (
            <div
              className="pointer-events-none absolute bottom-full z-30 mb-2 -translate-x-1/2 overflow-hidden rounded-lg border border-white/15 bg-slate-950/95 p-1 text-white shadow-xl"
              style={{
                left: `clamp(52px, ${hoverPct}%, calc(100% - 52px))`,
              }}
            >
              {showHoverThumb && hoverThumbUrl && (
                <img
                  src={hoverThumbUrl}
                  alt=""
                  draggable={false}
                  onError={() => setFailedThumbUrl(hoverThumbUrl)}
                  className="mb-1 block h-auto max-h-[96px] w-[152px] rounded bg-black object-cover"
                />
              )}
              <div className="px-1.5 text-center font-mono text-[10.5px] tabular-nums text-white/95">
                {formatPreciseTime(hoverTime)}
              </div>
            </div>
          )}
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.033}
            value={Math.min(currentTime, duration || 0)}
            disabled={duration <= 0}
            onPointerDown={onSeekStart}
            onPointerUp={onSeekEnd}
            onPointerCancel={onSeekEnd}
            onBlur={onSeekEnd}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label={isEn ? "Playback progress" : "播放进度"}
            style={{
              background: `linear-gradient(to right, ${progressFill} 0%, ${progressFill} ${progressPct}%, ${trackBg} ${progressPct}%, ${trackBg} 100%)`,
            }}
            className="tedcub-sound-slider min-w-0 flex-1 disabled:cursor-default disabled:opacity-50"
          />
        </div>
        <span
          className={`w-14 shrink-0 text-right font-mono text-[11px] tabular-nums ${
            isTheater ? "text-slate-400" : "text-slate-500"
          }`}
        >
          {formatPreciseTime(duration)}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onStepFrame(-1)}
            disabled={duration <= 0}
            title={isEn ? "Previous frame (,)" : "上一帧 (,)"}
            aria-label={isEn ? "Previous frame" : "上一帧"}
            className={
              isTheater
                ? "flex h-8 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/15 disabled:cursor-default disabled:opacity-40"
                : "flex h-7 w-6 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-40"
            }
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onTogglePlay}
            title={playing ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
            aria-label={playing ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
            className={
              isTheater
                ? "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-white text-slate-950 transition hover:bg-slate-200 active:scale-95"
                : "flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-slate-900 text-white transition hover:bg-slate-800 active:scale-95"
            }
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
            )}
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onStepFrame(1)}
            disabled={duration <= 0}
            title={isEn ? "Next frame (.)" : "下一帧 (.)"}
            aria-label={isEn ? "Next frame" : "下一帧"}
            className={
              isTheater
                ? "flex h-8 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/15 disabled:cursor-default disabled:opacity-40"
                : "flex h-7 w-6 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-40"
            }
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onCycleRate}
            title={isEn ? "Playback speed" : "切换播放倍速"}
            className={
              isTheater
                ? "ml-0.5 h-8 cursor-pointer rounded-lg border border-white/15 bg-white/10 px-2 font-mono text-[11px] font-medium tabular-nums text-slate-100 transition hover:bg-white/20"
                : "ml-0.5 h-7 cursor-pointer rounded-lg border border-slate-200/90 bg-slate-50 px-2 font-mono text-[11px] font-medium tabular-nums text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
            }
          >
            {playbackRate}x
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleLoop}
            title={isEn ? "Loop (L)" : "循环播放 (L)"}
            aria-label={isEn ? "Loop" : "循环播放"}
            className={
              isTheater
                ? `flex h-8 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                    loop
                      ? "border-blue-400/50 bg-blue-500/25 text-blue-200"
                      : "border-white/15 bg-white/10 text-slate-200 hover:bg-white/20"
                  }`
                : `flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                    loop
                      ? "border-blue-500/40 bg-blue-50 text-blue-700"
                      : "border-slate-200/90 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`
            }
          >
            <Repeat className="h-3 w-3" />
            <span className="hidden min-[460px]:inline">{isEn ? "Loop" : "循环"}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {canCite && (
            <>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onCiteTime}
                title={
                  isEn
                    ? "Insert [filename @ time] into composer"
                    : "插入 [文件名 @ 时间] 到输入框"
                }
                className={
                  isTheater
                    ? "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 text-[11px] font-medium text-white transition hover:bg-white/20"
                    : "inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200/90 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
                }
              >
                {citeTimeFeedback ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" />
                    <span>{citeTimeFeedback}</span>
                  </>
                ) : (
                  <>
                    <Quote className="h-3 w-3" />
                    <span className="hidden min-[430px]:inline">
                      {isEn ? "Cite Time" : "引用时间点"}
                    </span>
                  </>
                )}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={onCiteFrame}
                disabled={capturingFrame}
                title={
                  isEn
                    ? "Insert timestamp and attach current frame"
                    : "插入时间戳并附带当前帧截图"
                }
                className={
                  isTheater
                    ? "inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-medium text-slate-950 transition hover:bg-slate-200 active:scale-95 disabled:opacity-60"
                    : "inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-2 text-[11px] font-medium text-white transition hover:bg-slate-800 active:scale-95 disabled:opacity-60"
                }
              >
                {capturingFrame ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : citeFrameFeedback ? (
                  <Check className="h-3 w-3 text-emerald-400" />
                ) : (
                  <Camera className="h-3 w-3" />
                )}
                <span>
                  {citeFrameFeedback
                    ? citeFrameFeedback
                    : isEn
                      ? "Cite Frame"
                      : "截帧引用"}
                </span>
              </button>
            </>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleMute}
            title={muted || effectiveVolume === 0 ? (isEn ? "Unmute" : "取消静音") : isEn ? "Mute" : "静音"}
            aria-label={muted || effectiveVolume === 0 ? (isEn ? "Unmute" : "取消静音") : isEn ? "Mute" : "静音"}
            className={
              isTheater
                ? "flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/15 hover:text-white"
                : "flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            }
          >
            {muted || effectiveVolume === 0 ? (
              <VolumeX className="h-3.5 w-3.5" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={effectiveVolume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            aria-label={isEn ? "Volume" : "音量"}
            style={{
              background: `linear-gradient(to right, ${volumeFill} 0%, ${volumeFill} ${volumePct}%, ${trackBg} ${volumePct}%, ${trackBg} 100%)`,
            }}
            className="tedcub-sound-slider w-14 sm:w-20"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onToggleFullscreen}
            title={
              isFullscreen
                ? isEn
                  ? "Exit fullscreen (Esc)"
                  : "退出全屏 (Esc)"
                : isEn
                  ? "Fullscreen"
                  : "全屏播放"
            }
            aria-label={
              isFullscreen
                ? isEn
                  ? "Exit fullscreen"
                  : "退出全屏"
                : isEn
                  ? "Fullscreen"
                  : "全屏播放"
            }
            className={
              isTheater
                ? "ml-0.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-200 transition hover:bg-white/15 hover:text-white"
                : "ml-0.5 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
            }
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Dedicated crisp video player for the right preview drawer:
 * - Avoids macOS 26+ WebKit Liquid Glass native `<video controls>` translucent
 *   capsules blurring/hiding the progress track & volume slider in narrow panes.
 * - Uses a top-level Portal theater lightbox instead of `webkitEnterFullscreen()` /
 *   element `requestFullscreen()` so macOS WKWebView + NSGlassEffectView + transformed
 *   drawer layers never black out the screen or lose custom playback controls.
 */
function VideoPreviewPlayer({
  src,
  title,
  artifactPath,
  isEn,
  onFailed,
  onCiteMedia,
  onOpenFolder,
}: {
  src: string;
  title: string;
  artifactPath?: string;
  isEn: boolean;
  onFailed: () => void;
  onCiteMedia?: (opts: { text: string; attachment?: ChatAttachment }) => void;
  onOpenFolder?: () => void;
}) {
  const { resolvedTheme } = useAppPreferences();
  const isDark = resolvedTheme === "dark";
  const inlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const theaterVideoRef = useRef<HTMLVideoElement | null>(null);
  const theaterOverlayRef = useRef<HTMLDivElement | null>(null);
  const pendingSyncRef = useRef<VideoPlaybackSnapshot | null>(null);
  const versionSyncRef = useRef<VideoPlaybackSnapshot | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const [activePath, setActivePath] = useState(artifactPath);
  const [activeSrc, setActiveSrc] = useState(src);
  const [activeTitle, setActiveTitle] = useState(title);
  const [videoSiblings, setVideoSiblings] = useState<
    Array<{ name: string; path: string; rawUrl: string; isCurrent: boolean }>
  >([]);
  const [availableSubtitles, setAvailableSubtitles] = useState<
    Array<{ name: string; path: string; rawUrl: string; ext: string; matched: boolean }>
  >([]);
  const [selectedSubtitlePath, setSelectedSubtitlePath] = useState<string | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([]);

  const [isTheaterFullscreen, setIsTheaterFullscreen] = useState(false);
  const [theaterControlsVisible, setTheaterControlsVisible] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loop, setLoop] = useState(false);
  const [seeking, setSeeking] = useState(false);
  const [audioOnlyWarning, setAudioOnlyWarning] = useState(false);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [citeTimeFeedback, setCiteTimeFeedback] = useState<string | null>(null);
  const [citeFrameFeedback, setCiteFrameFeedback] = useState<string | null>(null);

  const getActiveVideo = useCallback(() => {
    return isTheaterFullscreen ? theaterVideoRef.current : inlineVideoRef.current;
  }, [isTheaterFullscreen]);

  useEffect(() => {
    setActivePath(artifactPath);
    setActiveSrc(src);
    setActiveTitle(title);
    setIsTheaterFullscreen(false);
    setTheaterControlsVisible(true);
    pendingSyncRef.current = null;
    versionSyncRef.current = null;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setSeeking(false);
    setAudioOnlyWarning(false);
    setCapturingFrame(false);
    setCiteTimeFeedback(null);
    setCiteFrameFeedback(null);
  }, [artifactPath, src, title]);

  useEffect(() => {
    if (!artifactPath) {
      setVideoSiblings([]);
      setAvailableSubtitles([]);
      setSelectedSubtitlePath(null);
      return;
    }
    let cancelled = false;
    api
      .getArtifactSiblings(artifactPath)
      .then((res) => {
        if (cancelled || !res.ok) return;
        const sibs = res.kind === "video" ? res.siblings : [];
        const subs = res.subtitles || [];
        setVideoSiblings(sibs);
        setAvailableSubtitles(subs);
        const autoSub = subs.find((s) => s.matched);
        setSelectedSubtitlePath((prev) =>
          prev && subs.some((s) => s.path === prev) ? prev : autoSub?.path ?? null,
        );
      })
      .catch(() => {
        if (!cancelled) {
          setVideoSiblings([]);
          setAvailableSubtitles([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [artifactPath]);

  useEffect(() => {
    if (!selectedSubtitlePath) {
      setSubtitleCues([]);
      return;
    }
    const sub = availableSubtitles.find((s) => s.path === selectedSubtitlePath);
    if (!sub) {
      setSubtitleCues([]);
      return;
    }
    let cancelled = false;
    fetch(sub.rawUrl)
      .then((r) => (r.ok ? r.text() : ""))
      .then((text) => {
        if (cancelled) return;
        try {
          setSubtitleCues(parseSubtitles(text));
        } catch {
          setSubtitleCues([]);
        }
      })
      .catch(() => {
        if (!cancelled) setSubtitleCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [availableSubtitles, selectedSubtitlePath]);

  const activeCue = useMemo(
    () => findActiveCue(subtitleCues, currentTime),
    [currentTime, subtitleCues],
  );

  const handleSwitchVideoVersion = useCallback(
    (target: { name: string; path: string; rawUrl: string }) => {
      if (target.path === activePath && target.rawUrl === activeSrc) return;
      const v = getActiveVideo();
      versionSyncRef.current = {
        time: v && Number.isFinite(v.currentTime) ? v.currentTime : currentTime,
        playing: v ? !v.paused && !v.ended : playing,
        rate: v ? v.playbackRate || playbackRate : playbackRate,
        volume: v && Number.isFinite(v.volume) ? v.volume : volume,
        muted: v ? v.muted : muted,
      };
      if (v && !v.paused) v.pause();
      setAudioOnlyWarning(false);
      setActivePath(target.path);
      setActiveSrc(target.rawUrl);
      setActiveTitle(target.name);
    },
    [activePath, activeSrc, currentTime, getActiveVideo, muted, playbackRate, playing, volume],
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const flashFeedback = useCallback(
    (kind: "time" | "frame", msg: string) => {
      if (kind === "time") setCiteTimeFeedback(msg);
      else setCiteFrameFeedback(msg);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = window.setTimeout(() => {
        setCiteTimeFeedback(null);
        setCiteFrameFeedback(null);
      }, 1800);
    },
    [],
  );

  const toggleLoop = useCallback(() => {
    setLoop((prev) => !prev);
  }, []);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      const v = getActiveVideo();
      if (!v) return;
      if (!v.paused) v.pause();
      const stepSec = 1 / 30;
      const maxDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
      const next = Math.max(0, maxDur > 0 ? Math.min(maxDur, v.currentTime + deltaFrames * stepSec) : v.currentTime + deltaFrames * stepSec);
      v.currentTime = next;
      setCurrentTime(next);
    },
    [duration, getActiveVideo],
  );

  const handleCiteTime = useCallback(() => {
    if (!onCiteMedia) return;
    const v = getActiveVideo();
    const t = v && Number.isFinite(v.currentTime) ? v.currentTime : currentTime;
    const tag = formatMediaCitationTag({
      kind: "video",
      name: activeTitle,
      timeSec: t,
      isEn,
    });
    onCiteMedia({ text: tag });
    flashFeedback("time", `${isEn ? "Inserted" : "已插入"} ${formatPreciseTime(t)}`);
  }, [activeTitle, currentTime, flashFeedback, getActiveVideo, isEn, onCiteMedia]);

  const handleCiteFrame = useCallback(async () => {
    if (!onCiteMedia || capturingFrame) return;
    const v = getActiveVideo();
    const t = v && Number.isFinite(v.currentTime) ? v.currentTime : currentTime;
    const tag = formatMediaCitationTag({
      kind: "video",
      name: activeTitle,
      timeSec: t,
      isEn,
    });
    if (!v || v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
      // Fallback cleanly to timestamp-only citation when video frame isn't decodable
      onCiteMedia({ text: tag });
      flashFeedback("frame", `${isEn ? "Cited" : "已引用"} ${formatPreciseTime(t)}`);
      return;
    }

    setCapturingFrame(true);
    try {
      // Wait for an in-flight seek to land so we never capture a stale/black frame
      if (v.seeking) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            v.removeEventListener("seeked", finish);
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, 800);
          v.addEventListener("seeked", finish, { once: true });
        });
      }
      const maxWidth = 1280;
      const scale = v.videoWidth > maxWidth ? maxWidth / v.videoWidth : 1;
      const cw = Math.max(1, Math.round(v.videoWidth * scale));
      const ch = Math.max(1, Math.round(v.videoHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.drawImage(v, 0, 0, cw, ch);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("Frame export failed");
      const safeStamp = formatPreciseTime(t).replace(/[:.]/g, "-");
      const safeBase = activeTitle.replace(/\.[^.]+$/, "").replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "frame";
      const file = new File([blob], `${safeBase}_${safeStamp}.png`, { type: "image/png" });
      const attachment = await api.uploadFile(file);
      onCiteMedia({ text: tag, attachment });
      flashFeedback("frame", `${isEn ? "Captured" : "已截帧"} ${formatPreciseTime(t)}`);
    } catch {
      // SecurityError (CORS-tainted canvas) or upload failure: degrade to timestamp citation
      onCiteMedia({ text: tag });
      flashFeedback("frame", `${isEn ? "Time only" : "仅引时间"} ${formatPreciseTime(t)}`);
    } finally {
      setCapturingFrame(false);
    }
  }, [activeTitle, capturingFrame, currentTime, flashFeedback, getActiveVideo, isEn, onCiteMedia]);

  useEffect(() => {
    if (!seeking) return;
    const stopSeeking = () => setSeeking(false);
    window.addEventListener("pointerup", stopSeeking);
    window.addEventListener("pointercancel", stopSeeking);
    return () => {
      window.removeEventListener("pointerup", stopSeeking);
      window.removeEventListener("pointercancel", stopSeeking);
    };
  }, [seeking]);

  const togglePlay = useCallback(() => {
    const v = getActiveVideo();
    if (!v) return;
    if (v.paused || v.ended) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [getActiveVideo]);

  const toggleMute = useCallback(() => {
    const v = getActiveVideo();
    if (!v) return;
    if (v.muted || v.volume === 0) {
      v.muted = false;
      if (v.volume === 0) {
        v.volume = 0.8;
      }
    } else {
      v.muted = true;
    }
  }, [getActiveVideo]);

  const handleVolumeChange = useCallback(
    (nextVal: number) => {
      const v = getActiveVideo();
      const clamped = Math.max(0, Math.min(1, nextVal));
      setVolume(clamped);
      setMuted(clamped === 0);
      if (!v) return;
      v.volume = clamped;
      v.muted = clamped === 0;
    },
    [getActiveVideo],
  );

  const handleSeek = useCallback(
    (nextTime: number) => {
      const v = getActiveVideo();
      setCurrentTime(nextTime);
      if (v && Number.isFinite(nextTime)) {
        v.currentTime = nextTime;
      }
    },
    [getActiveVideo],
  );

  const cyclePlaybackRate = useCallback(() => {
    const v = getActiveVideo();
    const idx = VIDEO_PLAYBACK_RATES.indexOf(
      playbackRate as (typeof VIDEO_PLAYBACK_RATES)[number],
    );
    const next = VIDEO_PLAYBACK_RATES[(idx + 1) % VIDEO_PLAYBACK_RATES.length];
    setPlaybackRate(next);
    if (v) {
      v.playbackRate = next;
    }
  }, [getActiveVideo, playbackRate]);

  const enterTheaterFullscreen = useCallback(() => {
    const iv = inlineVideoRef.current;
    if (iv) {
      pendingSyncRef.current = {
        time: Number.isFinite(iv.currentTime) ? iv.currentTime : currentTime,
        playing: !iv.paused && !iv.ended,
        rate: iv.playbackRate || playbackRate,
        volume: Number.isFinite(iv.volume) ? iv.volume : volume,
        muted: iv.muted,
      };
      iv.pause();
    } else {
      pendingSyncRef.current = {
        time: currentTime,
        playing,
        rate: playbackRate,
        volume,
        muted,
      };
    }
    setTheaterControlsVisible(true);
    setIsTheaterFullscreen(true);
  }, [currentTime, muted, playbackRate, playing, volume]);

  const exitTheaterFullscreen = useCallback(() => {
    const tv = theaterVideoRef.current;
    const iv = inlineVideoRef.current;
    if (tv) {
      const snap: VideoPlaybackSnapshot = {
        time: Number.isFinite(tv.currentTime) ? tv.currentTime : currentTime,
        playing: !tv.paused && !tv.ended,
        rate: tv.playbackRate || playbackRate,
        volume: Number.isFinite(tv.volume) ? tv.volume : volume,
        muted: tv.muted,
      };
      tv.pause();
      if (iv) {
        iv.playbackRate = snap.rate;
        iv.volume = snap.volume;
        iv.muted = snap.muted;
        if (Number.isFinite(snap.time) && iv.readyState >= 1) {
          iv.currentTime = snap.time;
        }
        if (snap.playing) {
          void iv.play().catch(() => {});
        } else {
          iv.pause();
        }
      }
      setCurrentTime(snap.time);
      setPlaying(snap.playing);
      setPlaybackRate(snap.rate);
      setVolume(snap.volume);
      setMuted(snap.muted);
    }
    pendingSyncRef.current = null;
    setIsTheaterFullscreen(false);
  }, [currentTime, muted, playbackRate, volume]);

  const toggleFullscreen = useCallback(() => {
    if (isTheaterFullscreen) {
      exitTheaterFullscreen();
    } else {
      enterTheaterFullscreen();
    }
  }, [enterTheaterFullscreen, exitTheaterFullscreen, isTheaterFullscreen]);

  const handlePlayerKeyDown = useCallback(
    (e: React.KeyboardEvent | KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        return;
      }
      const v = getActiveVideo();
      if (e.key === "Escape" && isTheaterFullscreen) {
        e.preventDefault();
        e.stopPropagation();
        exitTheaterFullscreen();
      } else if (e.code === "Space") {
        if (target instanceof HTMLButtonElement) return;
        e.preventDefault();
        togglePlay();
      } else if (e.code === "ArrowLeft" && v) {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 5);
      } else if (e.code === "ArrowRight" && v) {
        e.preventDefault();
        v.currentTime = Math.min(duration || v.currentTime + 5, v.currentTime + 5);
      } else if (e.key === "," && v) {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === "." && v) {
        e.preventDefault();
        stepFrame(1);
      } else if (e.key.toLowerCase() === "j" && v) {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 5);
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        toggleLoop();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      }
    },
    [
      duration,
      exitTheaterFullscreen,
      getActiveVideo,
      isTheaterFullscreen,
      stepFrame,
      toggleFullscreen,
      toggleLoop,
      toggleMute,
      togglePlay,
    ],
  );

  // Capture Escape & hotkeys globally while theater lightbox is open
  useEffect(() => {
    if (!isTheaterFullscreen) return;
    theaterOverlayRef.current?.focus();
    const onWindowKeyDown = (e: KeyboardEvent) => {
      handlePlayerKeyDown(e);
    };
    window.addEventListener("keydown", onWindowKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onWindowKeyDown, true);
    };
  }, [handlePlayerKeyDown, isTheaterFullscreen]);

  // Auto-hide theater chrome while playing after 2.5s of pointer inactivity
  const bumpTheaterActivity = useCallback(() => {
    setTheaterControlsVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    if (isTheaterFullscreen && playing) {
      idleTimerRef.current = window.setTimeout(() => {
        setTheaterControlsVisible(false);
      }, 2500);
    }
  }, [isTheaterFullscreen, playing]);

  useEffect(() => {
    if (!isTheaterFullscreen || !playing) {
      setTheaterControlsVisible(true);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }
    bumpTheaterActivity();
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };
  }, [bumpTheaterActivity, isTheaterFullscreen, playing]);

  const effectiveVolume = muted ? 0 : volume;

  return (
    <div
      tabIndex={0}
      onKeyDown={handlePlayerKeyDown}
      className="flex min-h-[calc(100%+1px)] flex-col items-center justify-center gap-3 p-4 outline-none"
    >
      <div
        onClick={togglePlay}
        onDoubleClick={enterTheaterFullscreen}
        className="group relative flex max-w-full cursor-pointer items-center justify-center overflow-hidden rounded-xl bg-black shadow-sm"
      >
        <video
          ref={inlineVideoRef}
          key={activeSrc}
          src={activeSrc}
          playsInline
          loop={loop}
          preload="metadata"
          onError={() => {
            setIsTheaterFullscreen(false);
            onFailed();
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            const dur = Number.isFinite(v.duration) ? v.duration : 0;
            setDuration(dur);
            setAudioOnlyWarning(v.videoWidth === 0 && dur > 0);
            const vsync = versionSyncRef.current;
            if (vsync) {
              v.playbackRate = vsync.rate;
              v.volume = vsync.volume;
              v.muted = vsync.muted;
              const targetTime = dur > 0 ? Math.min(dur, Math.max(0, vsync.time)) : vsync.time;
              if (targetTime > 0.05 && Number.isFinite(targetTime)) {
                v.currentTime = targetTime;
              } else {
                versionSyncRef.current = null;
                if (vsync.playing) void v.play().catch(() => {});
              }
            } else if (!isTheaterFullscreen) {
              setVolume(v.volume);
              setMuted(v.muted);
            }
          }}
          onSeeked={() => {
            const v = inlineVideoRef.current;
            const vsync = versionSyncRef.current;
            if (!vsync || !v) return;
            versionSyncRef.current = null;
            if (vsync.playing) void v.play().catch(() => {});
          }}
          onTimeUpdate={(e) => {
            if (!isTheaterFullscreen && !seeking) {
              setCurrentTime(e.currentTarget.currentTime);
            }
          }}
          onPlay={() => {
            if (!isTheaterFullscreen) setPlaying(true);
          }}
          onPause={() => {
            if (!isTheaterFullscreen) setPlaying(false);
          }}
          onEnded={() => {
            if (!isTheaterFullscreen) setPlaying(false);
          }}
          onVolumeChange={(e) => {
            if (!isTheaterFullscreen) {
              setVolume(e.currentTarget.volume);
              setMuted(e.currentTarget.muted);
            }
          }}
          onRateChange={(e) => {
            if (!isTheaterFullscreen) {
              setPlaybackRate(e.currentTarget.playbackRate);
            }
          }}
          className="block max-h-[calc(78vh-92px)] w-auto max-w-full outline-none"
        />
        {activeCue && !isTheaterFullscreen && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3 z-10 flex justify-center">
            <div className="max-w-[92%] whitespace-pre-line rounded-md bg-black/75 px-3 py-1 text-center text-[13px] leading-snug text-white shadow-md backdrop-blur-[2px]">
              {activeCue.text}
            </div>
          </div>
        )}
        {!playing && !isTheaterFullscreen && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15 transition group-hover:bg-black/25">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-md transition group-hover:scale-105">
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            </span>
          </div>
        )}
      </div>

      {/* Audio-only / missing codec fallback hint (e.g. HEVC on WebView2 without extension) */}
      {audioOnlyWarning && (
        <div className="flex w-full max-w-3xl items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11.5px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span>
            {isEn
              ? "Video track cannot be decoded by this WebView (codec such as HEVC/H.265 may be missing)."
              : "当前内置内核无法解码该视频画面（例如 Windows WebView2 缺少 HEVC/H.265 扩展），仅有声音或黑屏。"}
          </span>
          {onOpenFolder && (
            <button
              type="button"
              onClick={onOpenFolder}
              className="shrink-0 cursor-pointer rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
            >
              {isEn ? "Open Folder" : "打开所在文件夹"}
            </button>
          )}
        </div>
      )}

      {/* Multi-version A/B switcher & external subtitle selector */}
      {(videoSiblings.length > 1 || availableSubtitles.length > 0) && (
        <div className="flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-2.5 py-1.5 text-[11px] shadow-2xs">
          {videoSiblings.length > 1 ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <span className="mr-0.5 text-[10.5px] font-medium text-slate-400">
                {isEn ? "Versions" : "版本 A/B"}
              </span>
              {videoSiblings.slice(0, 6).map((sib) => {
                const isActive = sib.path === activePath;
                return (
                  <button
                    key={sib.path}
                    type="button"
                    onClick={() => handleSwitchVideoVersion(sib)}
                    title={sib.name}
                    className={`max-w-[140px] cursor-pointer truncate rounded-md border px-2 py-0.5 text-[11px] transition ${
                      isActive
                        ? "border-slate-900 bg-slate-900 font-medium text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {sib.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <div />
          )}
          {availableSubtitles.length > 0 && (
            <label className="flex shrink-0 items-center gap-1.5 text-slate-600">
              <Subtitles className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={selectedSubtitlePath ?? ""}
                onChange={(e) => setSelectedSubtitlePath(e.target.value || null)}
                aria-label={isEn ? "Subtitle track" : "外挂字幕"}
                className="max-w-[160px] cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700 outline-none focus:border-slate-400"
              >
                <option value="">{isEn ? "Subtitles Off" : "关闭字幕"}</option>
                {availableSubtitles.map((sub) => (
                  <option key={sub.path} value={sub.path}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {/* Crisp High-Contrast Control Bar (always visible & sharp at any pane width) */}
      <VideoControlBar
        variant="inline"
        artifactPath={activePath}
        isEn={isEn}
        isDark={isDark}
        playing={playing}
        currentTime={currentTime}
        duration={duration}
        effectiveVolume={effectiveVolume}
        muted={muted}
        playbackRate={playbackRate}
        loop={loop}
        isFullscreen={false}
        canCite={Boolean(onCiteMedia)}
        capturingFrame={capturingFrame}
        citeTimeFeedback={citeTimeFeedback}
        citeFrameFeedback={citeFrameFeedback}
        onTogglePlay={togglePlay}
        onStepFrame={stepFrame}
        onToggleLoop={toggleLoop}
        onSeekStart={() => setSeeking(true)}
        onSeekEnd={() => setSeeking(false)}
        onSeek={handleSeek}
        onCycleRate={cyclePlaybackRate}
        onCiteTime={handleCiteTime}
        onCiteFrame={() => void handleCiteFrame()}
        onToggleMute={toggleMute}
        onVolumeChange={handleVolumeChange}
        onToggleFullscreen={enterTheaterFullscreen}
      />

      {/* Full-Window Theater Lightbox Portal (escapes transformed pane layers & WKWebView fullscreen blackouts) */}
      {isTheaterFullscreen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={theaterOverlayRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={activeTitle || (isEn ? "Video preview" : "视频全屏预览")}
            onMouseMove={bumpTheaterActivity}
            onPointerDown={bumpTheaterActivity}
            className="fixed inset-0 z-[1200] flex flex-col bg-black text-white outline-none select-none"
          >
            {/* Top Bar (left padding clears macOS frameless traffic lights) */}
            <div
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/75 via-black/35 to-transparent pb-6 pl-24 pr-4 pt-3 transition-opacity duration-200 ${
                theaterControlsVisible ? "opacity-100" : "opacity-0"
              }`}
            >
              <div className="min-w-0 truncate text-[13px] font-medium text-white/90 drop-shadow-xs">
                {activeTitle}
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={exitTheaterFullscreen}
                title={isEn ? "Exit fullscreen (Esc)" : "退出全屏 (Esc)"}
                aria-label={isEn ? "Exit fullscreen" : "退出全屏"}
                className="pointer-events-auto ml-4 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Full-Viewport Video Stage */}
            <div
              onClick={togglePlay}
              onDoubleClick={exitTheaterFullscreen}
              className={`relative flex min-h-0 flex-1 items-center justify-center p-4 pb-28 pt-12 ${
                theaterControlsVisible ? "cursor-pointer" : "cursor-none"
              }`}
            >
              <video
                ref={theaterVideoRef}
                key={`theater-${activeSrc}`}
                src={activeSrc}
                playsInline
                loop={loop}
                preload="auto"
                onError={() => {
                  setIsTheaterFullscreen(false);
                  onFailed();
                }}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (Number.isFinite(v.duration)) {
                    setDuration(v.duration);
                  }
                  const snap = versionSyncRef.current || pendingSyncRef.current;
                  if (!snap) return;
                  v.playbackRate = snap.rate;
                  v.volume = snap.volume;
                  v.muted = snap.muted;
                  if (
                    snap.time > 0.05 &&
                    Number.isFinite(snap.time) &&
                    Math.abs(v.currentTime - snap.time) > 0.05
                  ) {
                    v.currentTime = Number.isFinite(v.duration) && v.duration > 0
                      ? Math.min(v.duration, snap.time)
                      : snap.time;
                  } else {
                    pendingSyncRef.current = null;
                    versionSyncRef.current = null;
                    if (snap.playing) {
                      void v.play().catch(() => {});
                    }
                  }
                }}
                onSeeked={() => {
                  const v = theaterVideoRef.current;
                  const snap = versionSyncRef.current || pendingSyncRef.current;
                  if (!snap || !v) return;
                  pendingSyncRef.current = null;
                  versionSyncRef.current = null;
                  if (snap.playing) {
                    void v.play().catch(() => {});
                  }
                }}
                onTimeUpdate={(e) => {
                  if (!seeking) {
                    setCurrentTime(e.currentTarget.currentTime);
                  }
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)}
                onVolumeChange={(e) => {
                  setVolume(e.currentTarget.volume);
                  setMuted(e.currentTarget.muted);
                }}
                onRateChange={(e) => {
                  setPlaybackRate(e.currentTarget.playbackRate);
                }}
                className="max-h-full max-w-full rounded-lg object-contain shadow-2xl outline-none"
              />

              {activeCue && (
                <div className="pointer-events-none absolute inset-x-10 bottom-28 z-10 flex justify-center">
                  <div className="max-w-3xl whitespace-pre-line rounded-lg bg-black/75 px-4 py-1.5 text-center text-[18px] leading-snug text-white shadow-xl backdrop-blur-xs">
                    {activeCue.text}
                  </div>
                </div>
              )}

              {!playing && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-white/90 text-slate-950 shadow-2xl transition hover:scale-105">
                    <Play className="ml-1 h-7 w-7 fill-current" />
                  </span>
                </div>
              )}
            </div>

            {/* Bottom Floating Control Bar */}
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseEnter={() => {
                if (idleTimerRef.current !== null) {
                  window.clearTimeout(idleTimerRef.current);
                  idleTimerRef.current = null;
                }
                setTheaterControlsVisible(true);
              }}
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center bg-gradient-to-t from-black/75 via-black/30 to-transparent px-6 pb-5 pt-10 transition-opacity duration-200 ${
                theaterControlsVisible ? "opacity-100" : "opacity-0"
              }`}
            >
              <div className="pointer-events-auto w-full max-w-4xl">
                <VideoControlBar
                  variant="theater"
                  artifactPath={activePath}
                  isEn={isEn}
                  isDark={isDark}
                  playing={playing}
                  currentTime={currentTime}
                  duration={duration}
                  effectiveVolume={effectiveVolume}
                  muted={muted}
                  playbackRate={playbackRate}
                  loop={loop}
                  isFullscreen
                  canCite={Boolean(onCiteMedia)}
                  capturingFrame={capturingFrame}
                  citeTimeFeedback={citeTimeFeedback}
                  citeFrameFeedback={citeFrameFeedback}
                  onTogglePlay={togglePlay}
                  onStepFrame={stepFrame}
                  onToggleLoop={toggleLoop}
                  onSeekStart={() => setSeeking(true)}
                  onSeekEnd={() => setSeeking(false)}
                  onSeek={handleSeek}
                  onCycleRate={cyclePlaybackRate}
                  onCiteTime={handleCiteTime}
                  onCiteFrame={() => void handleCiteFrame()}
                  onToggleMute={toggleMute}
                  onVolumeChange={handleVolumeChange}
                  onToggleFullscreen={exitTheaterFullscreen}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * Pure Read-Only Word (.docx) Renderer powered by `docx-preview` (lazy loaded on demand).
 */
function DocxReadOnlyPreview({
  rawUrl,
  expanded = false,
  onFailed,
}: {
  rawUrl: string;
  expanded?: boolean;
  onFailed: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setRendering(true);
    void (async () => {
      try {
        const [resp, docxMod] = await Promise.all([
          fetch(rawUrl),
          import("docx-preview"),
        ]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        if (cancelled || !containerRef.current) return;
        containerRef.current.innerHTML = "";
        await docxMod.renderAsync(buf, containerRef.current, undefined, {
          className: "tedcub-docx",
          inWrapper: false,
          ignoreWidth: true,
          ignoreHeight: true,
          breakPages: false,
          useBase64URL: true,
        });
      } catch {
        if (!cancelled) onFailed();
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rawUrl, onFailed]);

  return (
    <div className="relative min-h-full bg-[#fafbfc] p-4">
      {rendering && (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
        </div>
      )}
      <div
        ref={containerRef}
        className={`mx-auto overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-6 text-[13.5px] leading-relaxed text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] [&_img]:max-w-full [&_img]:h-auto [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-200 [&_td]:p-2 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:p-2 ${
          expanded ? "max-w-5xl" : "max-w-3xl"
        }`}
      />
    </div>
  );
}

interface ParsedSheet {
  name: string;
  rows: string[][];
  truncatedRows: boolean;
}

const MAX_SHEET_ROWS = 400;
const MAX_SHEET_COLS = 40;

/**
 * Pure Read-Only Spreadsheet (.xlsx / .xls / .csv / .tsv) Renderer powered by SheetJS (`xlsx`).
 */
function SpreadsheetReadOnlyPreview({
  rawUrl,
  onFailed,
}: {
  rawUrl: string;
  onFailed: () => void;
}) {
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [resp, XLSX] = await Promise.all([fetch(rawUrl), import("xlsx")]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        if (cancelled) return;
        const wb = XLSX.read(buf, { type: "array" });
        const parsed: ParsedSheet[] = wb.SheetNames.map((sheetName) => {
          const ws = wb.Sheets[sheetName];
          const rawRows = (XLSX.utils.sheet_to_json(ws, {
            header: 1,
            defval: "",
            blankrows: false,
          }) as unknown[][]) || [];
          const truncatedRows = rawRows.length > MAX_SHEET_ROWS;
          const sliced = rawRows.slice(0, MAX_SHEET_ROWS).map((row) =>
            (Array.isArray(row) ? row : [])
              .slice(0, MAX_SHEET_COLS)
              .map((cell) => (cell == null ? "" : String(cell))),
          );
          return {
            name: sheetName,
            rows: sliced,
            truncatedRows,
          };
        });
        setSheets(parsed);
        setActiveIdx(0);
      } catch {
        if (!cancelled) onFailed();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [rawUrl, onFailed]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }

  const current = sheets[activeIdx] || sheets[0];
  if (!current || current.rows.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-slate-400">
        空白表格
      </div>
    );
  }

  const colCount = Math.max(1, ...current.rows.map((r) => r.length));
  const headerRow = current.rows[0] || [];
  const bodyRows = current.rows.slice(1);

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {sheets.length > 1 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200/75 bg-slate-50/80 px-3 py-1.5">
          {sheets.map((s, idx) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition ${
                idx === activeIdx
                  ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                  : "text-slate-500 hover:bg-white/60 hover:text-slate-800"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-[12px] text-slate-700">
          <thead className="sticky top-0 z-10 bg-slate-100 text-[11.5px] font-semibold text-slate-800">
            <tr>
              {Array.from({ length: colCount }).map((_, cIdx) => (
                <th
                  key={cIdx}
                  className="border-b border-r border-slate-200/80 px-3 py-2 whitespace-nowrap"
                >
                  {headerRow[cIdx] || ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, rIdx) => (
              <tr key={rIdx} className="even:bg-slate-50/55 hover:bg-blue-50/35">
                {Array.from({ length: colCount }).map((_, cIdx) => (
                  <td
                    key={cIdx}
                    className="max-w-[280px] truncate border-b border-r border-slate-100 px-3 py-1.5"
                    title={row[cIdx] || ""}
                  >
                    {row[cIdx] || ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CannotOpenState({
  isEn,
  reason,
  isDirectory,
  isPackage,
  ext,
  openingFolder,
  revealError,
  onOpenFolder,
}: {
  isEn: boolean;
  reason?: string | null;
  isDirectory?: boolean;
  isPackage?: boolean;
  ext?: string;
  openingFolder: boolean;
  revealError?: string | null;
  onOpenFolder: () => void;
}) {
  const isAppBundle = Boolean(isPackage && ext?.toLowerCase() === ".app");
  const title = isPackage
    ? isAppBundle
      ? isEn
        ? "macOS Application"
        : "macOS 应用"
      : isEn
        ? "macOS Package"
        : "macOS 复合文件包"
    : isEn
      ? "Unable to open file"
      : "文件无法打开";

  const subtitle = isDirectory
    ? isEn
      ? "Folders can be opened directly in Finder."
      : "这是一个文件夹，可在访达中直接打开"
    : reason ||
      (isEn
        ? "Preview is not supported for this file or it may have been moved."
        : "暂不支持内置预览此文件，或文件已被移动/删除");

  return (
    <div className="flex h-full select-none flex-col items-center justify-center p-6 text-center">
      {isAppBundle ? (
        <AppWindow className="mb-2.5 h-8 w-8 text-slate-300" />
      ) : (
        <FileQuestion className="mb-2.5 h-8 w-8 text-slate-300" />
      )}
      <div className="text-[13px] font-medium text-slate-700">{title}</div>
      <div className="mt-1 max-w-[260px] text-[11.5px] leading-relaxed text-slate-400">
        {subtitle}
      </div>
      <button
        type="button"
        disabled={openingFolder}
        onClick={onOpenFolder}
        className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-3.5 py-1.5 text-[12px] font-medium text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
      >
        {openingFolder ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />
        ) : (
          <FolderOpen className="h-3.5 w-3.5 text-slate-500" />
        )}
        <span>
          {isDirectory
            ? isEn
              ? "Open Folder"
              : "打开文件夹"
            : isEn
              ? "Open Containing Folder"
              : "打开所在文件夹"}
        </span>
      </button>
      {revealError && (
        <div className="mt-2.5 max-w-[260px] text-[11px] text-rose-500">
          {revealError}
        </div>
      )}
    </div>
  );
}

/**
 * Built-in Minimalist Read-Only File Reader Tab Body
 *
 * - Top sub-bar: ONLY clickable file path (click = copy path) on the left + Open Folder icon on the right.
 * - Pure read-only preview across Markdown, Word (.docx), Excel/CSV, PDF, SVG, Images, Video, Audio, HTML, and Code/Text.
 * - Unsupported or unreadable files render a calm centered "文件无法打开" state with a direct "打开所在文件夹" button.
 */
export function ArtifactTabContent({
  targetPath,
  reloadKey,
  expanded = false,
  onOpenArtifact,
  roomMediaItems,
  onNavigateMedia,
  onCiteMedia,
}: {
  targetPath: string;
  reloadKey?: number;
  expanded?: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
  roomMediaItems?: RoomMediaItem[];
  onNavigateMedia?: (path: string, label?: string) => void;
  onCiteMedia?: (opts: { text: string; attachment?: ChatAttachment }) => void;
}) {
  const { language } = useAppPreferences();
  const isEn = language === "en";
  const [artifact, setArtifact] = useState<ArtifactMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failReason, setFailReason] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [invalidMediaKeys, setInvalidMediaKeys] = useState<Set<string>>(() => new Set());
  const [siblingMediaItems, setSiblingMediaItems] = useState<RoomMediaItem[]>([]);

  useEffect(() => {
    setInvalidMediaKeys(new Set());
  }, [roomMediaItems]);

  const markMediaInvalid = useCallback((rawPath: string) => {
    const key = normalizeMediaMatchKey(rawPath);
    if (!key) return;
    setInvalidMediaKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const trimmedTarget = targetPath.trim();
  const isDiffPreviewTarget = /^diff-preview:\/\//i.test(trimmedTarget);
  const parsedDiffParams = React.useMemo(() => {
    if (!isDiffPreviewTarget) return null;
    try {
      const qs = trimmedTarget.slice("diff-preview://".length);
      const sp = new URLSearchParams(qs);
      return {
        filePath: sp.get("path") || "",
        backupPath: sp.get("backupPath") || undefined,
      };
    } catch {
      return null;
    }
  }, [isDiffPreviewTarget, trimmedTarget]);
  const [selectedQuoteText, setSelectedQuoteText] = useState("");
  const [markdownSourceMode, setMarkdownSourceMode] = useState(false);
  const isVirtualCodeTarget = isVirtualCodeArtifactPath(trimmedTarget);
  const virtualCodeItem = isVirtualCodeTarget ? getVirtualCodeArtifact(trimmedTarget) : null;
  const isDataImageTarget = /^data:image\//i.test(trimmedTarget);
  const isRemoteHttpImageTarget =
    /^https?:\/\//i.test(trimmedTarget) && isImageFilePath(trimmedTarget);
  const isExternalImageTarget = isDataImageTarget || isRemoteHttpImageTarget;

  useEffect(() => {
    let cancelled = false;
    setArtifact(null);
    setFailed(false);
    setFailReason(null);
    setRevealError(null);

    if (isDiffPreviewTarget && parsedDiffParams?.filePath) {
      const base = parsedDiffParams.filePath.replace(/\\/g, "/").split("/").pop() || parsedDiffParams.filePath;
      setArtifact({
        name: `Diff · ${base}`,
        path: parsedDiffParams.filePath,
        dirPath: "",
        ext: ".diff",
        isDirectory: false,
        size: 0,
        mtime: "",
        mimeType: "text/x-diff",
        previewKind: "text",
        rawUrl: "",
      } as ArtifactMeta);
      setLoading(false);
      return;
    }

    if (isVirtualCodeTarget) {
      if (virtualCodeItem) {
        const extMatch = virtualCodeItem.filename.match(/(\.[A-Za-z0-9]+)$/);
        const ext = extMatch ? extMatch[1].toLowerCase() : ".txt";
        const isHtmlExt = ext === ".html" || ext === ".htm";
        const isSvgExt = ext === ".svg";
        const isMdExt = ext === ".md" || ext === ".markdown";
        setArtifact({
          name: virtualCodeItem.filename,
          path: virtualCodeItem.virtualPath,
          dirPath: "",
          ext,
          isDirectory: false,
          size: virtualCodeItem.content.length,
          mtime: "",
          mimeType: isHtmlExt ? "text/html" : isSvgExt ? "image/svg+xml" : "text/plain",
          previewKind: isHtmlExt ? "html" : isSvgExt ? "svg" : isMdExt ? "markdown" : "code",
          rawUrl: "",
          textContent: virtualCodeItem.content,
        } as ArtifactMeta);
      } else {
        setFailed(true);
        setFailReason(isEn ? "Code snippet expired from session memory." : "该代码片段已从当前会话内存释放。");
      }
      setLoading(false);
      return;
    }

    if (isExternalImageTarget) {
      const ext = getFileExt(trimmedTarget) || ".png";
      const urlName = isDataImageTarget
        ? `image${ext}`
        : decodeURIComponent(trimmedTarget.split(/[?#]/)[0].split("/").pop() || `image${ext}`);
      setArtifact({
        name: urlName,
        path: trimmedTarget,
        dirPath: "",
        ext,
        isDirectory: false,
        size: 0,
        mtime: "",
        mimeType: ext === ".svg" ? "image/svg+xml" : "image/*",
        previewKind: ext === ".svg" ? "svg" : "image",
        rawUrl: trimmedTarget,
      });
      setLoading(false);
      return;
    }

    setLoading(true);

    void (async () => {
      try {
        const res = await api.getArtifactMeta(targetPath);
        if (cancelled) return;
        if (
          res.artifact.isDirectory ||
          res.artifact.isPackage ||
          res.artifact.previewKind === "unsupported"
        ) {
          setArtifact(res.artifact);
          setFailed(true);
          if (res.artifact.isDirectory) {
            setFailReason(null);
          } else if (res.artifact.isPackage) {
            setFailReason(
              res.artifact.ext === ".app"
                ? isEn
                  ? "Application bundles cannot be previewed inline. Show it in Finder to inspect or move it."
                  : "这是一个 macOS 应用包（.app），可在访达中定位所在文件夹"
                : isEn
                  ? `macOS package (${res.artifact.ext || "bundle"}) cannot be previewed inline. Show it in Finder.`
                  : `这是一个 macOS 复合文件包（${res.artifact.ext || "package"}），可在访达中定位所在文件夹`,
            );
          } else {
            setFailReason(
              isEn
                ? `Built-in preview does not support ${res.artifact.ext || "this"} files.`
                : `暂不支持内置预览${res.artifact.ext ? ` ${res.artifact.ext}` : "此类"}格式文件`,
            );
          }
        } else {
          setArtifact(res.artifact);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : "";
        setArtifact(null);
        setFailed(true);
        if (msg.includes("不存在") || msg.includes("404")) {
          setFailReason(isEn ? "File not found or may have been removed." : "文件不存在，可能已被移动或清理");
        } else if (msg) {
          setFailReason(msg);
        } else {
          setFailReason(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetPath, reloadKey, isEn, isExternalImageTarget, isDataImageTarget, trimmedTarget]);

  const displayPath = artifact?.path || targetPath;
  const toolbarPathText = isDataImageTarget
    ? isEn
      ? "Inline Image"
      : "内联图片"
    : displayPath;

  const handleOpenFolder = async () => {
    if (openingFolder) return;
    setOpeningFolder(true);
    setRevealError(null);
    try {
      let okNative = false;
      try {
        okNative = await shellBridge.revealInFileManager(displayPath);
      } catch {
        okNative = false;
      }
      if (!okNative) {
        const res = await api.revealArtifact(displayPath);
        if (!res?.ok) {
          throw new Error(isEn ? "Folder not found" : "未找到对应的文件夹");
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : isEn
            ? "Unable to open folder"
            : "无法打开所在文件夹";
      console.error("打开文件夹失败：", err);
      setRevealError(msg);
    } finally {
      setOpeningFolder(false);
    }
  };

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(displayPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1400);
    } catch {
      // ignore silently
    }
  };

  const handleRenderFailure = useCallback(() => {
    setFailed(true);
  }, []);

  const validRoomMediaItems = useMemo(() => {
    if (!roomMediaItems || roomMediaItems.length === 0) return [];
    if (invalidMediaKeys.size === 0) return roomMediaItems;
    return roomMediaItems.filter((item) => !invalidMediaKeys.has(normalizeMediaMatchKey(item.path)));
  }, [roomMediaItems, invalidMediaKeys]);

  const roomMediaWindow = useMemo(() => {
    if (validRoomMediaItems.length < 2 || !onNavigateMedia) {
      return { items: [] as RoomMediaItem[], currentIndex: -1 };
    }
    const byTarget = sliceRoomMediaWindow(validRoomMediaItems, targetPath, 16);
    if (byTarget.currentIndex >= 0) return byTarget;
    if (displayPath && displayPath !== targetPath) {
      return sliceRoomMediaWindow(validRoomMediaItems, displayPath, 16);
    }
    return byTarget;
  }, [validRoomMediaItems, onNavigateMedia, targetPath, displayPath]);

  const isMediaPreview = Boolean(
    (artifact &&
      (artifact.previewKind === "image" ||
        artifact.previewKind === "svg" ||
        artifact.previewKind === "video")) ||
      classifyPreviewableMediaKind(targetPath) !== null,
  );

  // Fallback: when an image is opened from a folder or a message whose room media sequence
  // has < 2 navigable items, load same-directory sibling images so `< >` and mouse wheel still work.
  useEffect(() => {
    if (
      !onNavigateMedia ||
      roomMediaWindow.items.length > 1 ||
      !artifact ||
      (artifact.previewKind !== "image" && artifact.previewKind !== "svg") ||
      !artifact.path ||
      /^(?:data:|https?:|virtual-code:)/i.test(artifact.path)
    ) {
      setSiblingMediaItems([]);
      return;
    }
    let cancelled = false;
    void api
      .getArtifactSiblings(artifact.path)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok || res.kind !== "image" || !Array.isArray(res.siblings) || res.siblings.length < 2) {
          setSiblingMediaItems([]);
          return;
        }
        const mapped: RoomMediaItem[] = res.siblings.map((s) => ({
          path: s.path,
          label: s.name,
          kind: "image",
        }));
        setSiblingMediaItems(mapped);
      })
      .catch(() => {
        if (!cancelled) setSiblingMediaItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [onNavigateMedia, roomMediaWindow.items.length, artifact]);

  const mediaWindow = useMemo(() => {
    if (roomMediaWindow.items.length > 1 && roomMediaWindow.currentIndex >= 0) {
      return roomMediaWindow;
    }
    if (siblingMediaItems.length > 1 && onNavigateMedia) {
      const validSiblings =
        invalidMediaKeys.size === 0
          ? siblingMediaItems
          : siblingMediaItems.filter((item) => !invalidMediaKeys.has(normalizeMediaMatchKey(item.path)));
      if (validSiblings.length > 1) {
        const byArtifact = artifact?.path
          ? sliceRoomMediaWindow(validSiblings, artifact.path, 32)
          : { items: [] as RoomMediaItem[], currentIndex: -1 };
        if (byArtifact.currentIndex >= 0) return byArtifact;
        const byTarget = sliceRoomMediaWindow(validSiblings, targetPath, 32);
        if (byTarget.currentIndex >= 0) return byTarget;
      }
    }
    return roomMediaWindow;
  }, [roomMediaWindow, siblingMediaItems, invalidMediaKeys, onNavigateMedia, artifact?.path, targetPath]);
  const canNavigateMedia = Boolean(
    onNavigateMedia &&
      isMediaPreview &&
      mediaWindow.items.length > 1 &&
      mediaWindow.currentIndex >= 0,
  );
  const prevMedia =
    canNavigateMedia && mediaWindow.currentIndex > 0
      ? mediaWindow.items[mediaWindow.currentIndex - 1]
      : null;
  const nextMedia =
    canNavigateMedia && mediaWindow.currentIndex < mediaWindow.items.length - 1
      ? mediaWindow.items[mediaWindow.currentIndex + 1]
      : null;

  const handleStepMedia = useCallback(
    (item: RoomMediaItem | null) => {
      if (!item || !onNavigateMedia) return;
      onNavigateMedia(item.path, item.label);
    },
    [onNavigateMedia],
  );

  // Keyboard navigation (ArrowLeft / ArrowRight) for image previews when not typing in an input
  useEffect(() => {
    if (!canNavigateMedia || artifact?.previewKind === "video") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowLeft" && prevMedia) {
        e.preventDefault();
        handleStepMedia(prevMedia);
      } else if (e.key === "ArrowRight" && nextMedia) {
        e.preventDefault();
        handleStepMedia(nextMedia);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canNavigateMedia, artifact?.previewKind, prevMedia, nextMedia, handleStepMedia]);

  // Silently verify adjacent prev/next items exist and are real image/video media (auto-prunes dead links);
  // only warm up the single next image for instant flip (never preload video streams).
  useEffect(() => {
    if (!canNavigateMedia) return;
    const candidates = [prevMedia, nextMedia].filter(
      (item): item is RoomMediaItem => Boolean(item),
    );
    if (candidates.length === 0) return;
    let cancelled = false;
    const canWarmImage =
      artifact?.previewKind === "image" || artifact?.previewKind === "svg";

    for (const item of candidates) {
      const p = item.path.trim();
      if (/^(data:image\/|https?:\/\/)/i.test(p)) {
        if (item === nextMedia && item.kind === "image" && canWarmImage) {
          const img = new Image();
          img.src = p;
        }
        continue;
      }
      void api
        .getArtifactMeta(p)
        .then((res) => {
          if (cancelled) return;
          const a = res.artifact;
          const isValid = Boolean(
            a &&
              !a.isDirectory &&
              !a.isPackage &&
              (a.previewKind === "image" || a.previewKind === "svg" || a.previewKind === "video"),
          );
          if (!isValid) {
            markMediaInvalid(p);
            return;
          }
          if (
            item === nextMedia &&
            canWarmImage &&
            (a.previewKind === "image" || a.previewKind === "svg") &&
            a.rawUrl
          ) {
            const img = new Image();
            img.src = a.rawUrl;
          }
        })
        .catch(() => {
          if (!cancelled) {
            markMediaInvalid(p);
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [canNavigateMedia, prevMedia, nextMedia, artifact?.previewKind, markMediaInvalid]);

  // SVG / 图片 / HTML / PDF 使用各自视口内的统一顶栏：原抽屉顶栏的路径等信息已并入其中，
  // 因此这几种格式不再渲染外层路径栏（避免出现两条顶栏）。
  const usesUnifiedPreviewToolbar =
    !loading &&
    !failed &&
    !!artifact &&
    ["svg", "image", "html", "pdf", "markdown"].includes(artifact.previewKind);

  const [roboticsLabState, setRoboticsLabState] = useState<{
    open: boolean;
    sourceText?: string;
    name?: string;
    episode?: LeRobotEpisodeData | null;
    meshUri?: string;
  }>({ open: false });

  const mergedPathTitle = isDataImageTarget
    ? toolbarPathText
    : isEn
      ? `${displayPath} (Click to copy)`
      : `${displayPath}（点击复制路径）`;

  const mergedMediaNav = canNavigateMedia
    ? {
        index: mediaWindow.currentIndex,
        total: mediaWindow.items.length,
        hasPrev: Boolean(prevMedia),
        hasNext: Boolean(nextMedia),
        prevLabel: prevMedia?.label,
        nextLabel: nextMedia?.label,
        onPrev: () => handleStepMedia(prevMedia),
        onNext: () => handleStepMedia(nextMedia),
      }
    : undefined;

  const mergedOpenFolder =
    !isDataImageTarget && !isRemoteHttpImageTarget
      ? () => void handleOpenFolder()
      : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      {/* Ultra-Minimal Top Toolbar: Left = Click Path to Copy, Right = Open Folder
          （SVG / 图片 / HTML / PDF 预览时该栏信息已并入各自视口的统一顶栏里） */}
      {!usesUnifiedPreviewToolbar && (
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600">
        <button
          type="button"
          onClick={() => void handleCopyPath()}
          title={isEn ? `${displayPath} (Click to copy)` : `${displayPath}（点击复制路径）`}
          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none"
        >
          <code className="min-w-0 truncate font-mono text-[11px] text-slate-500 transition group-hover:text-slate-900">
            {toolbarPathText}
          </code>
          {copiedPath && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600">
              <Check className="h-2.5 w-2.5" />
              {isEn ? "Copied" : "已复制"}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {canNavigateMedia && (
            <div className="mr-0.5 flex items-center gap-0.5 rounded-md border border-slate-200/80 bg-white/80 px-1 py-0.5">
              <button
                type="button"
                disabled={!prevMedia}
                onClick={() => handleStepMedia(prevMedia)}
                title={
                  prevMedia
                    ? isEn
                      ? `Previous: ${prevMedia.label}`
                      : `上一个：${prevMedia.label}`
                    : isEn
                      ? "First item"
                      : "已是第一个"
                }
                aria-label={isEn ? "Previous media" : "上一个素材"}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="select-none px-1 font-mono text-[10.5px] font-medium tabular-nums text-slate-500">
                {mediaWindow.currentIndex + 1}/{mediaWindow.items.length}
              </span>
              <button
                type="button"
                disabled={!nextMedia}
                onClick={() => handleStepMedia(nextMedia)}
                title={
                  nextMedia
                    ? isEn
                      ? `Next: ${nextMedia.label}`
                      : `下一个：${nextMedia.label}`
                    : isEn
                      ? "Last item"
                      : "已是最后一个"
                }
                aria-label={isEn ? "Next media" : "下一个素材"}
                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {isRemoteHttpImageTarget ? (
            <a
              href={displayPath}
              target="_blank"
              rel="noopener noreferrer"
              title={isEn ? "Open image in browser" : "在浏览器中打开原图"}
              aria-label={isEn ? "Open image in browser" : "在浏览器中打开原图"}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : !isDataImageTarget ? (
            <button
              type="button"
              disabled={openingFolder}
              onClick={() => void handleOpenFolder()}
              title={isEn ? "Show in Finder" : "打开所在文件夹"}
              aria-label={isEn ? "Show in Finder" : "打开所在文件夹"}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-wait disabled:opacity-60"
            >
              {openingFolder ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}
        </div>
      </div>
      )}
      {revealError && !failed && (
        <div className="shrink-0 border-b border-rose-100 bg-rose-50/80 px-3 py-1.5 text-[11px] text-rose-600">
          {revealError}
        </div>
      )}

      {/* Main Read-Only Preview Surface */}
      <div className="group/media relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className={`min-h-0 flex-1 bg-[#fafbfc] ${
            !loading &&
            !failed &&
            artifact &&
            ["image", "svg", "pdf", "spreadsheet", "html", "robotics", "model3d", "archive"].includes(artifact.previewKind)
              ? "flex flex-col overflow-hidden"
              : "overflow-y-auto overflow-x-hidden"
          }`}
        >
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : failed || !artifact ? (
          <CannotOpenState
            isEn={isEn}
            reason={failReason}
            isDirectory={artifact?.isDirectory}
            isPackage={artifact?.isPackage}
            ext={artifact?.ext}
            openingFolder={openingFolder}
            revealError={revealError}
            onOpenFolder={() => void handleOpenFolder()}
          />
        ) : artifact.previewKind === "svg" ? (
          <SvgPreviewViewport
            key={artifact.path}
            src={artifact.rawUrl || undefined}
            svgCode={!artifact.rawUrl ? (artifact.textContent ?? "") : undefined}
            name={artifact.name}
            artifactPath={artifact.path}
            isEn={isEn}
            pathLabel={toolbarPathText}
            pathTitle={mergedPathTitle}
            copiedPath={copiedPath}
            onCopyPath={() => void handleCopyPath()}
            onOpenFolder={mergedOpenFolder}
            openingFolder={openingFolder}
            mediaNav={mergedMediaNav}
            onCiteMedia={onCiteMedia}
          />
        ) : artifact.previewKind === "image" ? (
          <ImageReadOnlyPreview
            key={artifact.path}
            src={artifact.rawUrl}
            name={artifact.name}
            artifactPath={!isRemoteHttpImageTarget ? artifact.path : undefined}
            isSvg={false}
            isEn={isEn}
            onFailed={handleRenderFailure}
            pathLabel={toolbarPathText}
            pathTitle={mergedPathTitle}
            copiedPath={copiedPath}
            onCopyPath={() => void handleCopyPath()}
            onOpenFolder={mergedOpenFolder}
            openingFolder={openingFolder}
            externalHref={isRemoteHttpImageTarget ? displayPath : undefined}
            mediaNav={mergedMediaNav}
            onCiteMedia={onCiteMedia}
          />
        ) : artifact.previewKind === "video" ? (
          <VideoPreviewPlayer
            src={artifact.rawUrl}
            title={artifact.name}
            artifactPath={artifact.path}
            isEn={isEn}
            onFailed={handleRenderFailure}
            onCiteMedia={onCiteMedia}
            onOpenFolder={mergedOpenFolder}
          />
        ) : artifact.previewKind === "audio" ? (
          <AudioWaveformPlayer
            path={artifact.path}
            name={artifact.name}
            rawUrl={artifact.rawUrl}
            size={artifact.size}
            isEn={isEn}
            onCiteText={onCiteMedia ? (text) => onCiteMedia({ text }) : undefined}
            onOpenExternal={mergedOpenFolder}
            onFailed={handleRenderFailure}
          />
        ) : artifact.previewKind === "archive" ? (
          <ArchivePreviewViewport
            key={artifact.path}
            path={artifact.path}
            name={artifact.name}
            isEn={isEn}
            onOpenExtractedPath={(absPath) => onOpenArtifact?.(absPath)}
            onOpenFolder={mergedOpenFolder}
          />
        ) : artifact.previewKind === "robotics" ? (
          <RoboticsPreviewViewport
            key={artifact.path}
            src={artifact.rawUrl}
            name={artifact.name}
            isEn={isEn}
            onExpandLab={(payload) =>
              setRoboticsLabState({
                open: true,
                sourceText: payload.sourceText,
                name: payload.name,
                episode: payload.episode,
              })
            }
            onFailed={handleRenderFailure}
          />
        ) : artifact.previewKind === "model3d" ? (
          <div className="relative h-full w-full">
            <GlbPreviewViewport
              key={artifact.path}
              src={artifact.rawUrl}
              name={artifact.name}
              isEn={isEn}
              onFailed={handleRenderFailure}
            />
            <button
              type="button"
              onClick={() =>
                setRoboticsLabState({
                  open: true,
                  meshUri: artifact.path || artifact.name,
                  name: `${artifact.name.replace(/\.[^.]+$/, "")}.urdf`,
                })
              }
              className="absolute bottom-3 right-3 z-10 rounded-lg border border-cyan-500/50 bg-slate-950/85 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 shadow-lg backdrop-blur hover:bg-cyan-600/30"
            >
              {isEn ? "🤖 Assemble as Robot" : "🤖 装配为机器人"}
            </button>
          </div>
        ) : artifact.previewKind === "pdf" ? (
          <PdfReadOnlyPreview
            key={artifact.path}
            rawUrl={artifact.rawUrl}
            name={artifact.name}
            isEn={isEn}
            expanded={expanded}
            onFailed={handleRenderFailure}
            pathLabel={toolbarPathText}
            pathTitle={mergedPathTitle}
            copiedPath={copiedPath}
            onCopyPath={() => void handleCopyPath()}
            onOpenFolder={mergedOpenFolder}
            openingFolder={openingFolder}
            mediaNav={mergedMediaNav}
          />
        ) : isDiffPreviewTarget && parsedDiffParams?.filePath ? (
          <DiffViewerPane
            filePath={parsedDiffParams.filePath}
            backupPath={parsedDiffParams.backupPath}
            isEn={isEn}
          />
        ) : artifact.previewKind === "html" ? (
          <HtmlPreviewViewport
            key={`${artifact.path}::${artifact.mtime || reloadKey || 0}`}
            title={artifact.name}
            src={
              artifact.rawUrl
                ? `${artifact.rawUrl}${artifact.rawUrl.includes("?") ? "&" : "?"}v=${encodeURIComponent(artifact.mtime || String(reloadKey || 0))}`
                : undefined
            }
            srcDoc={!artifact.rawUrl ? (artifact.textContent || "") : undefined}
            initialSource={
              artifact.rawUrl && !artifact.truncated && artifact.textContent !== undefined
                ? artifact.textContent
                : undefined
            }
            isEn={isEn}
            pathLabel={toolbarPathText}
            pathTitle={mergedPathTitle}
            copiedPath={copiedPath}
            onCopyPath={() => void handleCopyPath()}
            onOpenFolder={mergedOpenFolder}
            openingFolder={openingFolder}
            mediaNav={mergedMediaNav}
          />
        ) : artifact.previewKind === "docx" ? (
          <DocxReadOnlyPreview
            rawUrl={artifact.rawUrl}
            expanded={expanded}
            onFailed={handleRenderFailure}
          />
        ) : artifact.previewKind === "spreadsheet" ? (
          <SpreadsheetReadOnlyPreview rawUrl={artifact.rawUrl} onFailed={handleRenderFailure} />
        ) : artifact.previewKind === "markdown" ? (
          <div className="flex min-h-full flex-col bg-white">
            <div className="sticky top-0 z-10">
              <PreviewToolbar
                isEn={isEn}
                onToggleViewMode={() => setMarkdownSourceMode((v) => !v)}
                viewMode={markdownSourceMode ? "source" : "preview"}
                pathLabel={toolbarPathText}
                pathTitle={mergedPathTitle}
                copiedPath={copiedPath}
                onCopyPath={() => void handleCopyPath()}
                onOpenFolder={mergedOpenFolder}
                openingFolder={openingFolder}
                rightExtra={
                  <span className="mr-1 font-mono text-[10px] text-slate-400">Markdown</span>
                }
              />
            </div>
            {markdownSourceMode ? (
              <pre className="flex-1 whitespace-pre-wrap break-all p-4 font-mono text-[11.5px] leading-relaxed text-slate-800">
                {artifact.textContent || ""}
              </pre>
            ) : (
              <div
                className={`mx-auto min-h-[calc(100%+1px)] w-full bg-white px-5 py-5 text-[14px] leading-relaxed text-slate-800 ${
                  expanded ? "max-w-4xl" : "max-w-3xl"
                }`}
              >
                <MarkdownRenderer
                  text={artifact.textContent || ""}
                  softWrap
                  allowHtml
                  baseDir={artifact.dirPath}
                  onOpenArtifact={onOpenArtifact}
                />
              </div>
            )}
          </div>
        ) : artifact.previewKind === "text" &&
          (artifact.ext === ".srt" || artifact.ext === ".vtt") ? (
          <SubtitleFilePreview
            name={artifact.name}
            content={artifact.textContent || ""}
            isEn={isEn}
          />
        ) : artifact.previewKind === "text" ? (
          <div className="min-h-[calc(100%+1px)] p-4">
            <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <pre className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-mono text-[12.5px] leading-[1.7] text-slate-700">
                {artifact.textContent || ""}
              </pre>
            </div>
          </div>
        ) : artifact.textContent !== undefined ? (
          <div
            className="relative min-h-[calc(100%+1px)] p-3.5"
            onMouseUp={() => {
              const sel = window.getSelection()?.toString().trim() || "";
              setSelectedQuoteText(sel.length >= 2 ? sel.slice(0, 1200) : "");
            }}
          >
            {selectedQuoteText && (
              <div className="sticky top-2 z-20 mb-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const snippet = `关于 \`${artifact.name}\` 选中片段：\n\`\`\`${extToFenceLang(artifact.ext)}\n${selectedQuoteText}\n\`\`\`\n`;
                    window.dispatchEvent(
                      new CustomEvent("tedcub:insert-composer-quote", { detail: { text: snippet } }),
                    );
                    setSelectedQuoteText("");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white shadow-md hover:bg-slate-800"
                >
                  <span>{isEn ? "Quote Selection to Chat →" : "引用选中代码到对话框 →"}</span>
                </button>
              </div>
            )}
            <MarkdownRenderer
              text={`\`\`\`${extToFenceLang(artifact.ext)}\n${artifact.textContent}\n\`\`\``}
              softWrap
            />
          </div>
        ) : (
          <CannotOpenState
            isEn={isEn}
            reason={failReason}
            isDirectory={artifact?.isDirectory}
            isPackage={artifact?.isPackage}
            ext={artifact?.ext}
            openingFolder={openingFolder}
            revealError={revealError}
            onOpenFolder={() => void handleOpenFolder()}
          />
        )}
        </div>

        {/* Floating Side Prev / Next Media Arrows */}
        {canNavigateMedia && prevMedia && (
          <button
            type="button"
            onClick={() => handleStepMedia(prevMedia)}
            title={isEn ? `Previous: ${prevMedia.label}` : `上一个：${prevMedia.label}`}
            aria-label={isEn ? "Previous media" : "上一个素材"}
            className="absolute left-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-slate-200/80 bg-white/85 text-slate-700 opacity-50 shadow-sm backdrop-blur-sm transition hover:bg-white hover:text-slate-950 hover:opacity-100 active:scale-95 group-hover/media:opacity-90"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
        {canNavigateMedia && nextMedia && (
          <button
            type="button"
            onClick={() => handleStepMedia(nextMedia)}
            title={isEn ? `Next: ${nextMedia.label}` : `下一个：${nextMedia.label}`}
            aria-label={isEn ? "Next media" : "下一个素材"}
            className="absolute right-3 top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-slate-200/80 bg-white/85 text-slate-700 opacity-50 shadow-sm backdrop-blur-sm transition hover:bg-white hover:text-slate-950 hover:opacity-100 active:scale-95 group-hover/media:opacity-90"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
        {roboticsLabState.open && (
          <RoboticsLabModal
            open={roboticsLabState.open}
            onClose={() => setRoboticsLabState({ open: false })}
            isZh={!isEn}
            initialSourceText={roboticsLabState.sourceText}
            initialName={roboticsLabState.name}
            initialEpisode={roboticsLabState.episode}
            initialMeshUri={roboticsLabState.meshUri}
          />
        )}
      </div>
    </div>
  );
}
