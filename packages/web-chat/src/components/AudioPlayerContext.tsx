import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "../api";

export interface AudioTrackInfo {
  path: string;
  name: string;
  rawUrl: string;
  size?: number;
}

export interface AbLoopRange {
  a: number | null;
  b: number | null;
}

export type AudioPeaksState =
  | { status: "idle"; peaks: null; source: null; rmsDb: null; peakDb: null }
  | { status: "loading"; peaks: null; source: null; rmsDb: null; peakDb: null }
  | {
      status: "ready";
      peaks: number[];
      source: "ffmpeg" | "web-audio";
      rmsDb: number | null;
      peakDb: number | null;
    }
  | { status: "unavailable"; peaks: null; source: null; rmsDb: null; peakDb: null };

export interface AudioLoadTrackOptions {
  autoplay?: boolean;
  /** Preserve current playback position when switching versions (e.g. v1 vs v2). */
  preserveTime?: boolean;
  /** Preserve playing/paused state across version switch. */
  preservePlayState?: boolean;
  /** Keep current A-B loop markers across version switch. */
  preserveAbLoop?: boolean;
}

export interface AudioPlayerContextValue {
  track: AudioTrackInfo | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  loop: boolean;
  abLoop: AbLoopRange;
  error: boolean;
  peaksState: AudioPeaksState;
  getAnalyser: () => AnalyserNode | null;
  loadTrack: (track: AudioTrackInfo, opts?: AudioLoadTrackOptions) => void;
  togglePlay: () => void;
  pause: () => void;
  seek: (timeSec: number) => void;
  setVolume: (nextVol: number) => void;
  toggleMute: () => void;
  setPlaybackRate: (rate: number) => void;
  toggleLoop: () => void;
  cycleAbLoop: () => void;
  clearAbLoop: () => void;
  setAbPoint: (which: "a" | "b", timeSec: number) => void;
  stopAndClear: () => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);

const FRONTEND_DECODE_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_PEAK_BINS = 800;

interface CachedPeaks {
  peaks: number[];
  source: "ffmpeg" | "web-audio";
  rmsDb: number | null;
  peakDb: number | null;
}

function linearToDb(amp: number): number | null {
  if (!Number.isFinite(amp) || amp <= 1e-6) return null;
  return Math.round(20 * Math.log10(amp) * 10) / 10;
}

function computeClientLoudness(channels: Float32Array[]): { rmsDb: number | null; peakDb: number | null } {
  let sumSq = 0;
  let count = 0;
  let peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const data = channels[c];
    const step = Math.max(1, Math.floor(data.length / 48000));
    for (let i = 0; i < data.length; i += step) {
      const v = data[i];
      sumSq += v * v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      count++;
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
  return { rmsDb: linearToDb(rms), peakDb: linearToDb(peak) };
}

function downsampleChannelData(channels: Float32Array[], targetBins: number): number[] {
  const sampleLen = channels[0]?.length || 0;
  if (sampleLen === 0) return [];
  const peaks: number[] = new Array(targetBins);
  let maxVal = 0;
  for (let i = 0; i < targetBins; i++) {
    const start = Math.floor((i * sampleLen) / targetBins);
    const end = Math.max(start + 1, Math.floor(((i + 1) * sampleLen) / targetBins));
    // Stride large buckets so decoding stays crisp without burning CPU
    const step = Math.max(1, Math.floor((end - start) / 64));
    let peak = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      const data = channels[ch];
      for (let j = start; j < end && j < sampleLen; j += step) {
        const v = Math.abs(data[j]);
        if (v > peak) peak = v;
      }
    }
    peaks[i] = peak;
    if (peak > maxVal) maxVal = peak;
  }
  const scale = maxVal > 0.001 ? 1 / maxVal : 1;
  for (let i = 0; i < targetBins; i++) {
    peaks[i] = Math.round(Math.min(1, peaks[i] * scale) * 1000) / 1000;
  }
  return peaks;
}

async function decodePeaksClientFallback(
  rawUrl: string,
  size: number | undefined,
  bins: number,
  signal: AbortSignal,
): Promise<{ peaks: number[]; rmsDb: number | null; peakDb: number | null } | null> {
  if (typeof size === "number" && size > FRONTEND_DECODE_MAX_BYTES) {
    return null;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  let ctx: AudioContext | null = null;
  try {
    const res = await fetch(rawUrl, { signal });
    if (!res.ok) return null;
    const lenHeader = Number(res.headers.get("content-length") || "0");
    if (lenHeader > FRONTEND_DECODE_MAX_BYTES) return null;
    const arrayBuf = await res.arrayBuffer();
    if (signal.aborted || arrayBuf.byteLength > FRONTEND_DECODE_MAX_BYTES) return null;
    ctx = new AudioCtx();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    if (signal.aborted) return null;
    const channels: Float32Array[] = [];
    for (let c = 0; c < Math.min(audioBuf.numberOfChannels, 2); c++) {
      channels.push(audioBuf.getChannelData(c));
    }
    const peaks = downsampleChannelData(channels, bins);
    const loudness = computeClientLoudness(channels);
    return { peaks, ...loudness };
  } catch {
    return null;
  } finally {
    if (ctx) {
      void ctx.close().catch(() => {});
    }
  }
}

export function AudioPlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const peaksCacheRef = useRef<Map<string, CachedPeaks>>(new Map());
  const peaksAbortRef = useRef<AbortController | null>(null);
  const pendingSwitchRef = useRef<{ time: number; resumePlay: boolean } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserFailedRef = useRef(false);

  const [track, setTrack] = useState<AudioTrackInfo | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [loop, setLoop] = useState(false);
  const [abLoop, setAbLoop] = useState<AbLoopRange>({ a: null, b: null });
  const [error, setError] = useState(false);
  const [peaksState, setPeaksState] = useState<AudioPeaksState>({
    status: "idle",
    peaks: null,
    source: null,
    rmsDb: null,
    peakDb: null,
  });

  const abLoopRef = useRef(abLoop);
  abLoopRef.current = abLoop;
  const trackRef = useRef(track);
  trackRef.current = track;

  const ensureAnalyser = useCallback((): AnalyserNode | null => {
    if (analyserRef.current) {
      if (audioCtxRef.current?.state === "suspended") {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return analyserRef.current;
    }
    if (analyserFailedRef.current) return null;
    const el = audioRef.current;
    if (!el) return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      analyserFailedRef.current = true;
      return null;
    }
    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(el);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      return analyser;
    } catch {
      analyserFailedRef.current = true;
      return null;
    }
  }, []);

  const getAnalyser = useCallback((): AnalyserNode | null => {
    return analyserRef.current;
  }, []);

  const fetchPeaksForTrack = useCallback((nextTrack: AudioTrackInfo) => {
    peaksAbortRef.current?.abort();
    const cacheKey = `${nextTrack.path}|${nextTrack.size ?? ""}`;
    const cached = peaksCacheRef.current.get(cacheKey);
    if (cached) {
      setPeaksState({
        status: "ready",
        peaks: cached.peaks,
        source: cached.source,
        rmsDb: cached.rmsDb,
        peakDb: cached.peakDb,
      });
      return;
    }
    const ctrl = new AbortController();
    peaksAbortRef.current = ctrl;
    setPeaksState({ status: "loading", peaks: null, source: null, rmsDb: null, peakDb: null });

    void (async () => {
      try {
        const res = await api.getArtifactAudioPeaks(nextTrack.path, DEFAULT_PEAK_BINS);
        if (ctrl.signal.aborted) return;
        if (res.peaks && res.peaks.length > 0) {
          const rmsDb = typeof res.rmsDb === "number" ? res.rmsDb : null;
          const peakDb = typeof res.peakDb === "number" ? res.peakDb : null;
          peaksCacheRef.current.set(cacheKey, {
            peaks: res.peaks,
            source: "ffmpeg",
            rmsDb,
            peakDb,
          });
          setPeaksState({
            status: "ready",
            peaks: res.peaks,
            source: "ffmpeg",
            rmsDb,
            peakDb,
          });
          if (typeof res.durationSec === "number" && res.durationSec > 0) {
            setDuration((prev) => (prev > 0 ? prev : res.durationSec!));
          }
          return;
        }
      } catch {
        // fall through to client-side small-file decode
      }
      if (ctrl.signal.aborted) return;
      const clientRes = await decodePeaksClientFallback(
        nextTrack.rawUrl,
        nextTrack.size,
        DEFAULT_PEAK_BINS,
        ctrl.signal,
      );
      if (ctrl.signal.aborted) return;
      if (clientRes && clientRes.peaks.length > 0) {
        peaksCacheRef.current.set(cacheKey, {
          peaks: clientRes.peaks,
          source: "web-audio",
          rmsDb: clientRes.rmsDb,
          peakDb: clientRes.peakDb,
        });
        setPeaksState({
          status: "ready",
          peaks: clientRes.peaks,
          source: "web-audio",
          rmsDb: clientRes.rmsDb,
          peakDb: clientRes.peakDb,
        });
      } else {
        setPeaksState({ status: "unavailable", peaks: null, source: null, rmsDb: null, peakDb: null });
      }
    })();
  }, []);

  useEffect(() => {
    return () => {
      peaksAbortRef.current?.abort();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        analyserRef.current = null;
      }
    };
  }, []);

  const loadTrack = useCallback(
    (nextTrack: AudioTrackInfo, opts?: AudioLoadTrackOptions) => {
      const prev = trackRef.current;
      const el = audioRef.current;
      if (prev && prev.path === nextTrack.path && prev.rawUrl === nextTrack.rawUrl) {
        if (opts?.autoplay && el && el.paused) {
          ensureAnalyser();
          void el.play().catch(() => {});
        }
        return;
      }
      const prevTime = el && Number.isFinite(el.currentTime) ? el.currentTime : 0;
      const wasPlaying = Boolean(el && !el.paused && !el.ended);
      const keepTime = Boolean(opts?.preserveTime && prevTime > 0.02);
      const shouldPlay = Boolean(opts?.autoplay || (opts?.preservePlayState && wasPlaying));

      setTrack(nextTrack);
      setError(false);
      if (!keepTime) {
        setCurrentTime(0);
      }
      setDuration(0);
      if (!opts?.preserveAbLoop) {
        setAbLoop({ a: null, b: null });
      }
      fetchPeaksForTrack(nextTrack);
      if (el) {
        pendingSwitchRef.current =
          keepTime || shouldPlay
            ? { time: keepTime ? prevTime : 0, resumePlay: shouldPlay }
            : null;
        el.src = nextTrack.rawUrl;
        el.playbackRate = playbackRate;
        el.volume = volume;
        el.muted = muted;
        el.loop = loop;
        el.load();
        if (shouldPlay && !keepTime) {
          ensureAnalyser();
          void el.play().catch(() => {});
        }
      }
    },
    [ensureAnalyser, fetchPeaksForTrack, loop, muted, playbackRate, volume],
  );

  // Sync loop / volume / rate flags to singleton <audio>
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.loop = loop;
  }, [loop]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = volume;
  }, [volume]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
  }, [playbackRate]);

  // Smooth playhead polling only while actively playing (fallback to native timeupdate in background)
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const el = audioRef.current;
      if (!el) return;
      const t = el.currentTime;
      const ab = abLoopRef.current;
      if (ab.a !== null && ab.b !== null && ab.b > ab.a + 0.05 && t >= ab.b) {
        el.currentTime = ab.a;
        setCurrentTime(ab.a);
        return;
      }
      setCurrentTime(t);
    }, 80);
    return () => window.clearInterval(id);
  }, [playing]);

  const togglePlay = useCallback(() => {
    const el = audioRef.current;
    if (!el || !trackRef.current) return;
    if (el.paused || el.ended) {
      const ab = abLoopRef.current;
      if (
        ab.a !== null &&
        ab.b !== null &&
        ab.b > ab.a + 0.05 &&
        (el.currentTime < ab.a || el.currentTime >= ab.b - 0.02)
      ) {
        el.currentTime = ab.a;
      }
      ensureAnalyser();
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [ensureAnalyser]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const seek = useCallback((timeSec: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(timeSec)) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
    const next = Math.max(0, maxDur > 0 ? Math.min(maxDur, timeSec) : timeSec);
    el.currentTime = next;
    setCurrentTime(next);
  }, [duration]);

  const setVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolumeState(clamped);
    if (clamped > 0 && muted) setMuted(false);
    if (clamped === 0) setMuted(true);
  }, [muted]);

  const toggleMute = useCallback(() => {
    const el = audioRef.current;
    if (muted || volume === 0) {
      setMuted(false);
      if (volume === 0) setVolumeState(0.8);
      if (el && el.volume === 0) el.volume = 0.8;
    } else {
      setMuted(true);
    }
  }, [muted, volume]);

  const setPlaybackRate = useCallback((rate: number) => {
    const next = Math.max(0.5, Math.min(3, rate));
    setPlaybackRateState(next);
  }, []);

  const toggleLoop = useCallback(() => {
    setLoop((prev) => !prev);
  }, []);

  const cycleAbLoop = useCallback(() => {
    const el = audioRef.current;
    const cur = el ? el.currentTime : currentTime;
    setAbLoop((prev) => {
      if (prev.a === null) {
        return { a: cur, b: null };
      }
      if (prev.b === null) {
        if (Math.abs(cur - prev.a) < 0.05) {
          return { a: null, b: null };
        }
        const start = Math.min(prev.a, cur);
        const end = Math.max(prev.a, cur);
        return { a: start, b: end };
      }
      return { a: null, b: null };
    });
  }, [currentTime]);

  const clearAbLoop = useCallback(() => {
    setAbLoop({ a: null, b: null });
  }, []);

  const setAbPoint = useCallback((which: "a" | "b", timeSec: number) => {
    const t = Math.max(0, timeSec);
    setAbLoop((prev) => {
      if (which === "a") {
        if (prev.b !== null && t > prev.b) return { a: prev.b, b: t };
        return { a: t, b: prev.b };
      }
      if (prev.a !== null && t < prev.a) return { a: t, b: prev.a };
      return { a: prev.a, b: t };
    });
  }, []);

  const stopAndClear = useCallback(() => {
    peaksAbortRef.current?.abort();
    pendingSwitchRef.current = null;
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    setTrack(null);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAbLoop({ a: null, b: null });
    setError(false);
    setPeaksState({ status: "idle", peaks: null, source: null, rmsDb: null, peakDb: null });
  }, []);

  const value = useMemo<AudioPlayerContextValue>(
    () => ({
      track,
      playing,
      currentTime,
      duration,
      volume,
      muted,
      playbackRate,
      loop,
      abLoop,
      error,
      peaksState,
      getAnalyser,
      loadTrack,
      togglePlay,
      pause,
      seek,
      setVolume,
      toggleMute,
      setPlaybackRate,
      toggleLoop,
      cycleAbLoop,
      clearAbLoop,
      setAbPoint,
      stopAndClear,
    }),
    [
      track,
      playing,
      currentTime,
      duration,
      volume,
      muted,
      playbackRate,
      loop,
      abLoop,
      error,
      peaksState,
      getAnalyser,
      loadTrack,
      togglePlay,
      pause,
      seek,
      setVolume,
      toggleMute,
      setPlaybackRate,
      toggleLoop,
      cycleAbLoop,
      clearAbLoop,
      setAbPoint,
      stopAndClear,
    ],
  );

  return (
    <AudioPlayerContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="metadata"
        style={{ display: "none" }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          const d = el.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          setError(false);
          const pending = pendingSwitchRef.current;
          if (pending) {
            pendingSwitchRef.current = null;
            if (pending.time > 0.02 && Number.isFinite(d) && d > 0) {
              const clamped = Math.min(Math.max(0, d - 0.05), pending.time);
              el.currentTime = clamped;
              setCurrentTime(clamped);
            }
            if (pending.resumePlay) {
              ensureAnalyser();
              void el.play().catch(() => {});
            }
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          const ab = abLoopRef.current;
          if (ab.a !== null && ab.b !== null && ab.b > ab.a + 0.05 && t >= ab.b) {
            e.currentTarget.currentTime = ab.a;
            setCurrentTime(ab.a);
            return;
          }
          setCurrentTime(t);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          if (!loop) setPlaying(false);
        }}
        onError={() => {
          setPlaying(false);
          setError(true);
        }}
      />
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer(): AudioPlayerContextValue {
  const ctx = useContext(AudioPlayerContext);
  if (!ctx) {
    throw new Error("useAudioPlayer must be used within AudioPlayerProvider");
  }
  return ctx;
}
