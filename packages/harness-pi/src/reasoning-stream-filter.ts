/**
 * Provider-agnostic helpers shared across Layer 2C runners:
 * 1) `ReasoningTagStreamFilter`: separates inline `<think>...</think>`,
 *    `<thought>...</thought>`, and `<reasoning>...</reasoning>` blocks from
 *    normal reply text across arbitrary streaming chunk boundaries (Ollama,
 *    llama.cpp, vLLM, DeepSeek, Qwen, and future custom endpoints).
 * 2) `racePromiseWithAbort`: guarantees an abortable turn/tool never hangs
 *    forever when an underlying SDK, MCP bridge, or subprocess stalls.
 */

const TAG_NAMES = ["think", "thought", "reasoning"] as const;
const OPEN_TAGS = TAG_NAMES.map((name) => ({
  name,
  open: `<${name}>`,
  close: `</${name}>`,
}));

function findPartialPrefixLen(buf: string, targets: readonly string[]): number {
  const lower = buf.toLowerCase();
  const maxCheck = Math.min(lower.length, Math.max(...targets.map((t) => t.length)) - 1);
  for (let len = maxCheck; len >= 1; len -= 1) {
    const suffix = lower.slice(lower.length - len);
    for (const target of targets) {
      if (len < target.length && target.startsWith(suffix)) {
        return len;
      }
    }
  }
  return 0;
}

const OPEN_STRINGS = OPEN_TAGS.map((t) => t.open);

export interface FilteredStreamChunk {
  text: string;
  thinking: string;
}

export class ReasoningTagStreamFilter {
  private pending = "";
  private activeCloseTag: string | null = null;

  push(chunk: string): FilteredStreamChunk {
    if (!chunk) return { text: "", thinking: "" };
    let text = "";
    let thinking = "";
    let cursor = chunk;

    while (cursor.length > 0) {
      if (!this.activeCloseTag) {
        this.pending += cursor;
        cursor = "";
        const lower = this.pending.toLowerCase();

        let bestIdx = -1;
        let matched: (typeof OPEN_TAGS)[number] | null = null;
        for (const tag of OPEN_TAGS) {
          const idx = lower.indexOf(tag.open);
          if (idx >= 0 && (bestIdx === -1 || idx < bestIdx)) {
            bestIdx = idx;
            matched = tag;
          }
        }

        if (matched && bestIdx >= 0) {
          text += this.pending.slice(0, bestIdx);
          const rest = this.pending.slice(bestIdx + matched.open.length);
          this.pending = "";
          this.activeCloseTag = matched.close;
          cursor = rest;
          continue;
        }

        const holdLen = findPartialPrefixLen(this.pending, OPEN_STRINGS);
        if (holdLen > 0) {
          text += this.pending.slice(0, this.pending.length - holdLen);
          this.pending = this.pending.slice(this.pending.length - holdLen);
        } else {
          text += this.pending;
          this.pending = "";
        }
      } else {
        this.pending += cursor;
        cursor = "";
        const lower = this.pending.toLowerCase();
        const closeIdx = lower.indexOf(this.activeCloseTag);
        if (closeIdx >= 0) {
          thinking += this.pending.slice(0, closeIdx);
          const rest = this.pending.slice(closeIdx + this.activeCloseTag.length);
          this.pending = "";
          this.activeCloseTag = null;
          // Trim single leading newline immediately after </think> so main reply doesn't start blank.
          cursor = rest.replace(/^\r?\n/, "");
          continue;
        }

        const holdLen = findPartialPrefixLen(this.pending, [this.activeCloseTag]);
        if (holdLen > 0) {
          thinking += this.pending.slice(0, this.pending.length - holdLen);
          this.pending = this.pending.slice(this.pending.length - holdLen);
        } else {
          thinking += this.pending;
          this.pending = "";
        }
      }
    }

    return { text, thinking };
  }

  flush(): FilteredStreamChunk {
    const out: FilteredStreamChunk = this.activeCloseTag
      ? { text: "", thinking: this.pending }
      : { text: this.pending, thinking: "" };
    this.pending = "";
    this.activeCloseTag = null;
    return out;
  }

  reset(): void {
    this.pending = "";
    this.activeCloseTag = null;
  }
}

export class AbortEscapeError extends Error {
  constructor(message = "aborted") {
    super(message);
    this.name = "AbortEscapeError";
  }
}

/**
 * Races an arbitrary promise against an `AbortSignal`, optionally granting `graceMs`
 * after abort fires so cooperative cleanup can finish first. Attaches a silent catch
 * handler to the underlying promise so late rejections never leak as unhandled.
 */
export function racePromiseWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  options?: {
    graceMs?: number;
    onAbort?: () => void;
    onGraceExpired?: () => void;
    abortReasonFallback?: string;
  },
): Promise<{ settled: true; value: T } | { settled: false; reason: string }> {
  if (!signal) {
    return promise.then((value) => ({ settled: true as const, value }));
  }
  const graceMs = Math.max(0, options?.graceMs ?? 0);
  const reasonText = () => {
    const r = (signal as { reason?: unknown }).reason;
    if (r instanceof Error && r.message) return r.message;
    if (typeof r === "string" && r.trim()) return r.trim();
    return options?.abortReasonFallback || "aborted";
  };

  if (signal.aborted) {
    options?.onAbort?.();
    if (graceMs <= 0) {
      promise.catch(() => {});
      return Promise.resolve({ settled: false as const, reason: reasonText() });
    }
  }

  return new Promise((resolve, reject) => {
    let done = false;
    let graceTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      signal.removeEventListener("abort", handleAbort);
    };

    const resolveAborted = () => {
      if (done) return;
      done = true;
      cleanup();
      options?.onGraceExpired?.();
      resolve({ settled: false, reason: reasonText() });
    };

    const handleAbort = () => {
      if (done) return;
      options?.onAbort?.();
      if (graceMs <= 0) {
        resolveAborted();
        return;
      }
      if (!graceTimer) {
        graceTimer = setTimeout(resolveAborted, graceMs);
      }
    };

    promise.then(
      (value) => {
        if (done) return;
        done = true;
        cleanup();
        resolve({ settled: true, value });
      },
      (err) => {
        if (done) return;
        done = true;
        cleanup();
        reject(err);
      },
    );

    if (signal.aborted) {
      handleAbort();
    } else {
      signal.addEventListener("abort", handleAbort, { once: true });
    }
  });
}
