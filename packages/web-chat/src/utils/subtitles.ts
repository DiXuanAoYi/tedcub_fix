export interface SubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

function parseTimeToken(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  const parts = cleaned.split(":");
  if (parts.length === 2) {
    const m = Number.parseInt(parts[0], 10);
    const s = Number.parseFloat(parts[1]);
    if (!Number.isFinite(m) || !Number.isFinite(s)) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const h = Number.parseInt(parts[0], 10);
    const m = Number.parseInt(parts[1], 10);
    const s = Number.parseFloat(parts[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

function stripCueTags(text: string): string {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/\{\\[^}]*\}/g, "")
    .trim();
}

/**
 * Parse `.srt` or `.vtt` subtitle text into sorted, sanitized cues.
 */
export function parseSubtitles(raw: string): SubtitleCue[] {
  if (!raw) return [];
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i]
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    const head = lines[0].trim();
    if (/^WEBVTT(?:\s|$)/i.test(head) || /^NOTE(?:\s|$)/i.test(head) || /^STYLE(?:\s|$)/i.test(head) || /^REGION(?:\s|$)/i.test(head)) {
      continue;
    }

    let timeLineIdx = -1;
    for (let j = 0; j < Math.min(2, lines.length); j++) {
      if (lines[j].includes("-->")) {
        timeLineIdx = j;
        break;
      }
    }
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx];
    const [rawStart, rawEndPart] = timeLine.split("-->");
    if (!rawStart || !rawEndPart) continue;
    const rawEnd = rawEndPart.trim().split(/\s+/)[0] || "";
    const startSec = parseTimeToken(rawStart);
    const endSec = parseTimeToken(rawEnd);
    if (startSec === null || endSec === null || endSec <= startSec) continue;

    const text = lines
      .slice(timeLineIdx + 1)
      .map(stripCueTags)
      .filter(Boolean)
      .join("\n");
    if (!text) continue;

    cues.push({
      id: `${i}-${Math.round(startSec * 1000)}`,
      startSec,
      endSec,
      text,
    });
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  return cues;
}

/**
 * Find the active subtitle cue at `timeSec` via binary search.
 */
export function findActiveCue(cues: SubtitleCue[], timeSec: number): SubtitleCue | null {
  if (cues.length === 0 || !Number.isFinite(timeSec)) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (timeSec < cue.startSec) {
      hi = mid - 1;
    } else if (timeSec > cue.endSec) {
      lo = mid + 1;
    } else {
      return cue;
    }
  }
  return null;
}
