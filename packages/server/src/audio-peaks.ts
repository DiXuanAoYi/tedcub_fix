import { spawn } from "node:child_process";

export interface AudioPeaksResult {
  peaks: number[];
  durationSec: number;
  bins: number;
  source: "ffmpeg";
}

interface CacheEntry {
  key: string;
  value: AudioPeaksResult;
}

const MAX_CACHE_ENTRIES = 64;
const SAMPLE_RATE = 8000;
const MAX_DECODE_MS = 20_000;
const peaksCache = new Map<string, CacheEntry>();

let ffmpegAvailablePromise: Promise<boolean> | null = null;

export function isFfmpegAvailable(): Promise<boolean> {
  if (!ffmpegAvailablePromise) {
    ffmpegAvailablePromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };
      try {
        const proc = spawn("ffmpeg", ["-version"], {
          stdio: "ignore",
          windowsHide: true,
        });
        proc.on("error", () => done(false));
        proc.on("close", (code) => done(code === 0));
      } catch {
        done(false);
      }
    });
  }
  return ffmpegAvailablePromise;
}

function getCached(key: string): AudioPeaksResult | null {
  const hit = peaksCache.get(key);
  if (!hit) return null;
  // Refresh insertion order for lightweight LRU eviction.
  peaksCache.delete(key);
  peaksCache.set(key, hit);
  return hit.value;
}

function setCached(key: string, value: AudioPeaksResult): void {
  if (peaksCache.has(key)) peaksCache.delete(key);
  peaksCache.set(key, { key, value });
  while (peaksCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = peaksCache.keys().next().value;
    if (oldestKey === undefined) break;
    peaksCache.delete(oldestKey);
  }
}

/**
 * Downsample an arbitrary-length raw PCM stream into exactly `targetBins`
 * peak amplitudes in constant O(targetBins) memory using progressive bucket folding.
 */
function createFoldingPeakAccumulator(targetBins: number) {
  const maxBuckets = Math.max(targetBins * 4, 256);
  let samplesPerBucket = 128; // starts at 16ms per bucket at 8kHz
  let buckets: number[] = [];
  let currentPeak = 0;
  let currentCount = 0;
  let totalSamples = 0;
  let leftoverByte: number | null = null;

  const fold = () => {
    const next: number[] = [];
    for (let i = 0; i < buckets.length; i += 2) {
      const a = buckets[i] || 0;
      const b = i + 1 < buckets.length ? buckets[i + 1] || 0 : 0;
      next.push(a > b ? a : b);
    }
    buckets = next;
    samplesPerBucket *= 2;
  };

  const pushSample = (amp: number) => {
    if (amp > currentPeak) currentPeak = amp;
    currentCount += 1;
    totalSamples += 1;
    if (currentCount >= samplesPerBucket) {
      buckets.push(currentPeak);
      currentPeak = 0;
      currentCount = 0;
      if (buckets.length >= maxBuckets) {
        fold();
      }
    }
  };

  return {
    feed(chunk: Buffer) {
      let offset = 0;
      if (leftoverByte !== null && chunk.length > 0) {
        const raw = (chunk[0] << 8) | leftoverByte;
        const signed = raw >= 0x8000 ? raw - 0x10000 : raw;
        pushSample(Math.abs(signed) / 32768);
        leftoverByte = null;
        offset = 1;
      }
      const end = chunk.length - ((chunk.length - offset) & 1);
      for (let i = offset; i < end; i += 2) {
        const signed = chunk.readInt16LE(i);
        pushSample(Math.abs(signed) / 32768);
      }
      if (end < chunk.length) {
        leftoverByte = chunk[end];
      }
    },
    finish(): { peaks: number[]; durationSec: number } {
      if (currentCount > 0) {
        buckets.push(currentPeak);
        currentPeak = 0;
        currentCount = 0;
      }
      const durationSec = totalSamples / SAMPLE_RATE;
      if (buckets.length === 0) {
        return { peaks: [], durationSec };
      }
      const peaks: number[] = new Array(targetBins);
      const srcLen = buckets.length;
      let maxVal = 0;
      for (let i = 0; i < targetBins; i++) {
        const start = Math.floor((i * srcLen) / targetBins);
        const end = Math.max(start + 1, Math.floor(((i + 1) * srcLen) / targetBins));
        let p = 0;
        for (let j = start; j < end && j < srcLen; j++) {
          if (buckets[j] > p) p = buckets[j];
        }
        peaks[i] = p;
        if (p > maxVal) maxVal = p;
      }
      const scale = maxVal > 0.001 ? 1 / maxVal : 1;
      for (let i = 0; i < targetBins; i++) {
        peaks[i] = Math.round(Math.min(1, peaks[i] * scale) * 1000) / 1000;
      }
      return { peaks, durationSec };
    },
  };
}

/**
 * Extract lightweight waveform peak amplitudes for a local audio file via `ffmpeg`.
 * Returns `null` when ffmpeg is unavailable or decoding fails so callers degrade gracefully.
 */
export async function computeAudioPeaks(opts: {
  absPath: string;
  size: number;
  mtimeMs: number;
  bins?: number;
}): Promise<AudioPeaksResult | null> {
  const bins = Math.max(64, Math.min(2048, Math.round(opts.bins || 800)));
  const cacheKey = `${opts.absPath}|${opts.size}|${Math.floor(opts.mtimeMs)}|${bins}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const hasFfmpeg = await isFfmpegAvailable();
  if (!hasFfmpeg) return null;

  return new Promise<AudioPeaksResult | null>((resolve) => {
    const acc = createFoldingPeakAccumulator(bins);
    let settled = false;
    let proc: ReturnType<typeof spawn> | null = null;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc?.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve(null);
      }
    }, MAX_DECODE_MS);

    const finish = (val: AudioPeaksResult | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (val) setCached(cacheKey, val);
      resolve(val);
    };

    try {
      proc = spawn(
        "ffmpeg",
        [
          "-v",
          "error",
          "-nostdin",
          "-i",
          opts.absPath,
          "-vn",
          "-ac",
          "1",
          "-ar",
          String(SAMPLE_RATE),
          "-f",
          "s16le",
          "pipe:1",
        ],
        {
          stdio: ["ignore", "pipe", "ignore"],
          windowsHide: true,
        },
      );
      proc.stdout?.on("data", (chunk: Buffer) => {
        acc.feed(chunk);
      });
      proc.on("error", () => finish(null));
      proc.on("close", (code) => {
        if (code !== 0) {
          finish(null);
          return;
        }
        const { peaks, durationSec } = acc.finish();
        if (peaks.length === 0) {
          finish(null);
          return;
        }
        finish({
          peaks,
          durationSec,
          bins,
          source: "ffmpeg",
        });
      });
    } catch {
      finish(null);
    }
  });
}
