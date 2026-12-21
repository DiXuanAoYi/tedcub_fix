import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Check,
  ExternalLink,
  Music,
  Pause,
  Play,
  Quote,
  Repeat,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../api";
import { useAppPreferences } from "../preferences";
import { formatMediaCitationTag, formatPreciseTime } from "../utils/media-citation";
import { useAudioPlayer, type AudioTrackInfo } from "./AudioPlayerContext";

const AUDIO_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;
const SPECTRUM_BAR_COUNT = 16;

interface AudioSiblingItem extends AudioTrackInfo {
  ext: string;
}

export interface AudioWaveformPlayerProps {
  path: string;
  name: string;
  rawUrl: string;
  size?: number;
  isEn: boolean;
  onCiteText?: (citationText: string) => void;
  onOpenExternal?: () => void;
  onFailed?: () => void;
}

export function AudioWaveformPlayer({
  path,
  name,
  rawUrl,
  size,
  isEn,
  onCiteText,
  onOpenExternal,
}: AudioWaveformPlayerProps) {
  const { resolvedTheme } = useAppPreferences();
  const isDark = resolvedTheme === "dark";
  const player = useAudioPlayer();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveWrapRef = useRef<HTMLDivElement | null>(null);
  const spectrumBarsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const liveDbRef = useRef<HTMLSpanElement | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(400);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [citeFeedback, setCiteFeedback] = useState<string | null>(null);
  const [siblings, setSiblings] = useState<AudioSiblingItem[]>([]);
  const [activeTrack, setActiveTrack] = useState<AudioTrackInfo>({
    path,
    name,
    rawUrl,
    size,
  });
  const feedbackTimerRef = useRef<number | null>(null);
  const prevPropPathRef = useRef(path);
  const versionSwitchedRef = useRef(false);

  // Sync local activeTrack when the drawer opens a different audio file
  useEffect(() => {
    if (prevPropPathRef.current !== path) {
      prevPropPathRef.current = path;
      versionSwitchedRef.current = false;
      setActiveTrack({ path, name, rawUrl, size });
    }
  }, [name, path, rawUrl, size]);

  // Discover sibling audio versions in the same directory for instant A/B switching
  useEffect(() => {
    let cancelled = false;
    setSiblings([]);
    if (!path || /^(?:data:|https?:)/i.test(path)) return;
    void api
      .getArtifactSiblings(path)
      .then((res) => {
        if (cancelled || !res.ok || res.kind !== "audio") return;
        const list = res.siblings.map((s) => ({
          path: s.path,
          name: s.name,
          rawUrl: s.rawUrl,
          size: s.size,
          ext: s.ext,
        }));
        if (list.length > 1) {
          setSiblings(list);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path]);

  const isCurrentTrack =
    player.track?.path === activeTrack.path && player.track?.rawUrl === activeTrack.rawUrl;
  const displayPlaying = isCurrentTrack && player.playing;
  const displayTime = isCurrentTrack ? player.currentTime : 0;
  const displayDuration = isCurrentTrack ? player.duration : 0;
  const displayAb = isCurrentTrack ? player.abLoop : { a: null, b: null };
  const displayPeaks = isCurrentTrack
    ? player.peaksState
    : { status: "idle" as const, peaks: null, source: null, rmsDb: null, peakDb: null };
  const displayError = isCurrentTrack && player.error;

  useEffect(() => {
    const keepState = versionSwitchedRef.current;
    versionSwitchedRef.current = false;
    player.loadTrack(activeTrack, {
      autoplay: false,
      preserveTime: keepState,
      preservePlayState: keepState,
      preserveAbLoop: keepState,
    });
  }, [activeTrack, player.loadTrack]);

  const handleSelectVersion = useCallback((next: AudioTrackInfo) => {
    if (next.path === activeTrack.path && next.rawUrl === activeTrack.rawUrl) return;
    versionSwitchedRef.current = true;
    setActiveTrack(next);
  }, [activeTrack.path, activeTrack.rawUrl]);

  const handleQuickToggleAbVersion = useCallback(() => {
    if (siblings.length < 2) return;
    const idx = siblings.findIndex((s) => s.path === activeTrack.path);
    const next = siblings[(idx + 1) % siblings.length];
    if (next) handleSelectVersion(next);
  }, [activeTrack.path, handleSelectVersion, siblings]);

  // Live lightweight 16-band spectrum & instantaneous dBFS meter (rAF runs only while playing)
  useEffect(() => {
    const resetBars = () => {
      for (let i = 0; i < SPECTRUM_BAR_COUNT; i++) {
        const el = spectrumBarsRef.current[i];
        if (el) el.style.height = "12%";
      }
      if (liveDbRef.current) {
        liveDbRef.current.textContent = "— dB";
      }
    };
    if (!displayPlaying) {
      resetBars();
      return;
    }
    let rafId = 0;
    let freqData: Uint8Array | null = null;
    let timeData: Uint8Array | null = null;
    const tick = () => {
      const analyser = player.getAnalyser();
      if (!analyser) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      if (!freqData || freqData.length !== analyser.frequencyBinCount) {
        freqData = new Uint8Array(analyser.frequencyBinCount);
      }
      if (!timeData || timeData.length !== analyser.fftSize) {
        timeData = new Uint8Array(analyser.fftSize);
      }
      analyser.getByteFrequencyData(freqData as Uint8Array<ArrayBuffer>);
      analyser.getByteTimeDomainData(timeData as Uint8Array<ArrayBuffer>);

      for (let i = 0; i < SPECTRUM_BAR_COUNT; i++) {
        const start = Math.floor((i * freqData.length) / SPECTRUM_BAR_COUNT);
        const end = Math.max(
          start + 1,
          Math.floor(((i + 1) * freqData.length) / SPECTRUM_BAR_COUNT),
        );
        let sum = 0;
        for (let j = start; j < end; j++) sum += freqData[j];
        const norm = sum / Math.max(1, end - start) / 255;
        const barEl = spectrumBarsRef.current[i];
        if (barEl) {
          barEl.style.height = `${Math.max(12, Math.round(norm * 100))}%`;
        }
      }

      if (liveDbRef.current) {
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const sample = (timeData[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, timeData.length));
        liveDbRef.current.textContent =
          rms > 1e-4 ? `${Math.max(-60, Math.round(20 * Math.log10(rms)))} dB` : "-∞ dB";
      }

      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      resetBars();
    };
  }, [displayPlaying, player.getAnalyser]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = waveWrapRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 40) setCanvasWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Draw crisp Retina waveform on a single Canvas 2D layer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const height = 112;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(canvasWidth * dpr));
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, height);

    const midY = height / 2;
    const maxHalf = height * 0.44;
    const progressRatio =
      displayDuration > 0 ? Math.max(0, Math.min(1, displayTime / displayDuration)) : 0;

    // A-B loop highlight region
    if (displayDuration > 0 && displayAb.a !== null) {
      const startRatio = Math.max(0, Math.min(1, displayAb.a / displayDuration));
      const endRatio =
        displayAb.b !== null
          ? Math.max(0, Math.min(1, displayAb.b / displayDuration))
          : progressRatio;
      const x1 = Math.min(startRatio, endRatio) * canvasWidth;
      const x2 = Math.max(startRatio, endRatio) * canvasWidth;
      ctx.fillStyle = isDark ? "rgba(59, 130, 246, 0.2)" : "rgba(37, 99, 235, 0.12)";
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), height);
    }

    const playedColor = isDark ? "#60a5fa" : "#2563eb";
    const restColor = isDark ? "rgba(148, 163, 184, 0.36)" : "rgba(100, 116, 139, 0.28)";
    const hoverColor = isDark ? "rgba(147, 197, 253, 0.55)" : "rgba(37, 99, 235, 0.45)";

    const barWidth = 2;
    const barGap = 1.5;
    const step = barWidth + barGap;
    const barCount = Math.max(12, Math.floor(canvasWidth / step));
    const progressX = progressRatio * canvasWidth;
    const hoverX =
      hoverTime !== null && displayDuration > 0
        ? Math.max(0, Math.min(1, hoverTime / displayDuration)) * canvasWidth
        : null;

    if (displayPeaks.status === "ready" && displayPeaks.peaks.length > 0) {
      const peaks = displayPeaks.peaks;
      for (let i = 0; i < barCount; i++) {
        const startIdx = Math.floor((i * peaks.length) / barCount);
        const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * peaks.length) / barCount));
        let p = 0;
        for (let j = startIdx; j < endIdx && j < peaks.length; j++) {
          if (peaks[j] > p) p = peaks[j];
        }
        const halfH = Math.max(2, p * maxHalf);
        const x = i * step;
        const barRight = x + barWidth;
        if (barRight <= progressX) {
          ctx.fillStyle = playedColor;
        } else if (hoverX !== null && x <= hoverX && barRight > progressX) {
          ctx.fillStyle = hoverColor;
        } else {
          ctx.fillStyle = restColor;
        }
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(x, midY - halfH, barWidth, halfH * 2, 1);
        } else {
          ctx.rect(x, midY - halfH, barWidth, halfH * 2);
        }
        ctx.fill();
      }
    } else {
      // Lightweight centerline fallback when ffmpeg is absent & file exceeds client decode cap
      ctx.fillStyle = restColor;
      ctx.fillRect(0, midY - 2, canvasWidth, 4);
      ctx.fillStyle = playedColor;
      ctx.fillRect(0, midY - 2, progressX, 4);
    }

    // A-B markers
    if (displayDuration > 0) {
      const drawMarker = (timeSec: number, label: string) => {
        const mx = Math.max(1, Math.min(canvasWidth - 1, (timeSec / displayDuration) * canvasWidth));
        ctx.strokeStyle = isDark ? "#38bdf8" : "#0284c7";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mx, 0);
        ctx.lineTo(mx, height);
        ctx.stroke();

        ctx.fillStyle = isDark ? "#0ea5e9" : "#0284c7";
        ctx.fillRect(mx - 1, 0, 14, 15);
        ctx.fillStyle = "#ffffff";
        ctx.font = "600 9px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(label, mx + 3, 10.5);
      };
      if (displayAb.a !== null) drawMarker(displayAb.a, "A");
      if (displayAb.b !== null) drawMarker(displayAb.b, "B");
    }

    // Playhead cursor
    ctx.fillStyle = isDark ? "#f8fafc" : "#0f172a";
    ctx.fillRect(Math.max(0, Math.min(canvasWidth - 2, progressX - 1)), 0, 2, height);
  }, [
    canvasWidth,
    displayAb.a,
    displayAb.b,
    displayDuration,
    displayPeaks,
    displayTime,
    hoverTime,
    isDark,
  ]);

  const timeFromClientX = useCallback(
    (clientX: number) => {
      const el = waveWrapRef.current;
      if (!el || displayDuration <= 0) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return ratio * displayDuration;
    },
    [displayDuration],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (displayDuration <= 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    player.seek(timeFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (displayDuration <= 0) return;
    const t = timeFromClientX(e.clientX);
    setHoverTime(t);
    if (dragging) {
      player.seek(t);
    }
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const handleCycleRate = () => {
    const idx = AUDIO_PLAYBACK_RATES.indexOf(
      player.playbackRate as (typeof AUDIO_PLAYBACK_RATES)[number],
    );
    const next = AUDIO_PLAYBACK_RATES[(idx + 1) % AUDIO_PLAYBACK_RATES.length];
    player.setPlaybackRate(next);
  };

  const handleCite = () => {
    if (!onCiteText) return;
    const hasRange = displayAb.a !== null && displayAb.b !== null && displayAb.b > displayAb.a + 0.05;
    const tag = hasRange
      ? formatMediaCitationTag({
          kind: "audio",
          name: activeTrack.name,
          timeSec: displayAb.a!,
          endSec: displayAb.b!,
          isEn,
        })
      : formatMediaCitationTag({
          kind: "audio",
          name: activeTrack.name,
          timeSec: displayTime,
          isEn,
        });
    onCiteText(tag);
    const feedback = hasRange
      ? `${isEn ? "Inserted" : "已插入"} ${formatPreciseTime(displayAb.a!)}–${formatPreciseTime(displayAb.b!)}`
      : `${isEn ? "Inserted" : "已插入"} ${formatPreciseTime(displayTime)}`;
    setCiteFeedback(feedback);
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setCiteFeedback(null), 1800);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === " ") {
      e.preventDefault();
      player.togglePlay();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      player.seek(Math.max(0, displayTime - (e.shiftKey ? 5 : 2)));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      player.seek(Math.min(displayDuration || Infinity, displayTime + (e.shiftKey ? 5 : 2)));
    } else if (e.key === "l" || e.key === "L") {
      e.preventDefault();
      player.toggleLoop();
    }
  };

  const effectiveVolume = player.muted ? 0 : player.volume;
  const volumePct = Math.round(effectiveVolume * 100);
  const trackBg = isDark ? "rgba(148, 163, 184, 0.28)" : "rgba(148, 163, 184, 0.36)";
  const volumeFill = isDark ? "#60a5fa" : "#0f172a";

  const hasRange = displayAb.a !== null && displayAb.b !== null && displayAb.b > displayAb.a + 0.05;
  const abLabel =
    displayAb.a === null
      ? "A-B"
      : displayAb.b === null
        ? isEn
          ? "Set B"
          : "设 B 点"
        : isEn
          ? "Clear A-B"
          : "清除 A-B";

  return (
    <div
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="flex min-h-[calc(100%+1px)] flex-col items-center justify-center gap-4 p-5 outline-none"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200/85 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        {/* Track header */}
        <div className="mb-3 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600 ring-1 ring-cyan-200/70 dark:bg-cyan-950/50 dark:text-cyan-400 dark:ring-cyan-800/60">
            <Music className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-100">
              {activeTrack.name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>{formatPreciseTime(displayTime)}</span>
              <span className="text-slate-300 dark:text-slate-600">/</span>
              <span>{formatPreciseTime(displayDuration)}</span>
              {displayPeaks.status === "ready" &&
                (displayPeaks.rmsDb !== null || displayPeaks.peakDb !== null) && (
                  <span
                    title={isEn ? "Track loudness (RMS / Peak dBFS)" : "整轨响度（RMS / Peak dBFS）"}
                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {displayPeaks.rmsDb !== null ? `RMS ${displayPeaks.rmsDb.toFixed(1)}` : ""}
                    {displayPeaks.rmsDb !== null && displayPeaks.peakDb !== null ? " · " : ""}
                    {displayPeaks.peakDb !== null ? `PK ${displayPeaks.peakDb.toFixed(1)} dB` : " dB"}
                  </span>
                )}
              {hasRange && (
                <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                  A-B {formatPreciseTime(displayAb.a!)}–{formatPreciseTime(displayAb.b!)}
                </span>
              )}
              {displayPeaks.status === "loading" && (
                <span className="font-sans text-[10px] text-slate-400">
                  {isEn ? "Generating waveform…" : "生成波形中…"}
                </span>
              )}
            </div>
          </div>

          {/* Live 16-band Spectrum + Instant dBFS Meter */}
          <div
            title={isEn ? "Real-time spectrum & RMS meter" : "实时简易频谱与响度读数"}
            className="hidden shrink-0 flex-col items-end gap-0.5 sm:flex"
          >
            <div className="flex h-6 items-end gap-[2px] rounded-md bg-slate-100/90 px-1.5 py-1 dark:bg-slate-800/80">
              {Array.from({ length: SPECTRUM_BAR_COUNT }).map((_, i) => (
                <span
                  key={i}
                  ref={(el) => {
                    spectrumBarsRef.current[i] = el;
                  }}
                  style={{ height: "12%" }}
                  className={`w-[2.5px] rounded-full transition-[height] duration-75 ${
                    i >= SPECTRUM_BAR_COUNT - 3
                      ? "bg-amber-500 dark:bg-amber-400"
                      : "bg-cyan-500 dark:bg-cyan-400"
                  }`}
                />
              ))}
            </div>
            <span
              ref={liveDbRef}
              className="font-mono text-[9.5px] tabular-nums text-slate-400"
            >
              — dB
            </span>
          </div>
        </div>

        {/* Multi-Version Quick A/B Switcher */}
        {siblings.length > 1 && (
          <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleQuickToggleAbVersion}
              title={
                isEn
                  ? "Switch to next audio version (keeps playback position)"
                  : "快速 A/B 切换版本（保持当前播放进度）"
              }
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-cyan-200 bg-cyan-50 px-2 py-0.5 font-medium text-cyan-700 transition hover:bg-cyan-100 dark:border-cyan-800/60 dark:bg-cyan-950/50 dark:text-cyan-300"
            >
              <ArrowLeftRight className="h-3 w-3" />
              <span>{isEn ? "A/B" : "A/B 切换"}</span>
            </button>
            <div className="flex min-w-0 items-center gap-1">
              {siblings.slice(0, 6).map((s) => {
                const active = s.path === activeTrack.path;
                return (
                  <button
                    key={s.path}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectVersion(s)}
                    title={s.name}
                    className={`max-w-[140px] shrink-0 cursor-pointer truncate rounded-md px-2 py-0.5 font-medium transition ${
                      active
                        ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Interactive Canvas Waveform */}
        <div
          ref={waveWrapRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (!dragging) setHoverTime(null);
          }}
          className="relative h-[112px] w-full cursor-pointer select-none overflow-hidden rounded-xl border border-slate-200/70 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/60"
        >
          <canvas ref={canvasRef} className="block h-full w-full" />
          {hoverTime !== null && displayDuration > 0 && (
            <div
              style={{
                left: `${Math.max(4, Math.min(96, (hoverTime / displayDuration) * 100))}%`,
              }}
              className="pointer-events-none absolute top-1.5 -translate-x-1/2 rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white"
            >
              {formatPreciseTime(hoverTime)}
            </div>
          )}
          {displayError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/90 p-3 text-center text-xs text-slate-600 dark:bg-slate-950/90 dark:text-slate-300">
              <span>
                {isEn
                  ? "This audio format could not be decoded in the built-in player."
                  : "当前内置内核无法解码该音频格式（例如 macOS WKWebView 不支持 .ogg）。"}
              </span>
              {onOpenExternal && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenExternal();
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{isEn ? "Open with Default Player" : "用系统默认播放器打开"}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Control Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => player.togglePlay()}
              title={displayPlaying ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
              aria-label={displayPlaying ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-slate-900 text-white transition hover:bg-slate-800 active:scale-95 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
            >
              {displayPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              )}
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleCycleRate}
              title={isEn ? "Playback speed" : "切换播放倍速"}
              className="h-7 cursor-pointer rounded-lg border border-slate-200/90 bg-slate-50 px-2 font-mono text-[11px] font-medium tabular-nums text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {player.playbackRate}x
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => player.toggleLoop()}
              title={isEn ? "Loop (L)" : "循环播放 (L)"}
              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11px] font-medium transition ${
                player.loop
                  ? "border-blue-500/40 bg-blue-50 text-blue-700 dark:border-blue-400/40 dark:bg-blue-950/60 dark:text-blue-300"
                  : "border-slate-200/90 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              <Repeat className="h-3 w-3" />
              <span>{isEn ? "Loop" : "循环"}</span>
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => player.cycleAbLoop()}
              disabled={displayDuration <= 0}
              title={
                displayAb.a === null
                  ? isEn
                    ? "Mark A point at current time"
                    : "在当前位置标记 A 点"
                  : displayAb.b === null
                    ? isEn
                      ? "Mark B point at current time"
                      : "在当前位置标记 B 点"
                    : isEn
                      ? "Clear A-B loop"
                      : "清除 A-B 区间"
              }
              className={`h-7 cursor-pointer rounded-lg border px-2 text-[11px] font-medium transition disabled:cursor-default disabled:opacity-45 ${
                displayAb.a !== null
                  ? "border-sky-500/40 bg-sky-50 text-sky-700 dark:border-sky-400/40 dark:bg-sky-950/60 dark:text-sky-300"
                  : "border-slate-200/90 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {abLabel}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {onCiteText && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCite}
                title={
                  hasRange
                    ? isEn
                      ? "Insert [filename @ A–B] into composer"
                      : "插入 [文件名 @ A–B] 到输入框"
                    : isEn
                      ? "Insert [filename @ time] into composer"
                      : "插入 [文件名 @ 时间] 到输入框"
                }
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200/90 bg-slate-900 px-2.5 text-[11px] font-medium text-white transition hover:bg-slate-800 active:scale-95 dark:border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                {citeFeedback ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400 dark:text-emerald-600" />
                    <span>{citeFeedback}</span>
                  </>
                ) : (
                  <>
                    <Quote className="h-3 w-3" />
                    <span>
                      {hasRange
                        ? isEn
                          ? "Cite Range"
                          : "引用片段"
                        : isEn
                          ? "Cite Time"
                          : "引用时间点"}
                    </span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => player.toggleMute()}
              aria-label={
                player.muted || effectiveVolume === 0
                  ? isEn
                    ? "Unmute"
                    : "取消静音"
                  : isEn
                    ? "Mute"
                    : "静音"
              }
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {player.muted || effectiveVolume === 0 ? (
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
              onChange={(e) => player.setVolume(Number(e.target.value))}
              aria-label={isEn ? "Volume" : "音量"}
              style={{
                background: `linear-gradient(to right, ${volumeFill} 0%, ${volumeFill} ${volumePct}%, ${trackBg} ${volumePct}%, ${trackBg} 100%)`,
              }}
              className="tedcub-sound-slider w-16"
            />
          </div>
        </div>
      </div>

      <div className="text-[11px] text-slate-400">
        {isEn
          ? "Audio keeps playing in the mini bar when you switch tabs or open other files."
          : "切去查看图片、文档或代码时，音频会继续在右栏底部迷你条后台播放。"}
      </div>
    </div>
  );
}
