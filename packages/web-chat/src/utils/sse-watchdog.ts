/**
 * Creates a watchdog-wrapped reader.read() for Server-Sent Events streams.
 * The server emits `: ping\n\n` every 10s; if zero bytes arrive within `timeoutMs`,
 * the underlying TCP connection is treated as dead/half-open and cancelled immediately.
 */
export function createSseReadWatchdog(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 35_000,
): () => Promise<ReadableStreamReadResult<Uint8Array>> {
  return () =>
    new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        void reader.cancel().catch(() => {});
        reject(
          new Error(
            `网络连接中断或长时间无心跳响应（${Math.round(timeoutMs / 1000)}s），已自动断开，请检查网络后重试`,
          ),
        );
      }, timeoutMs);
      reader
        .read()
        .then((res) => {
          window.clearTimeout(timer);
          resolve(res);
        })
        .catch((err) => {
          window.clearTimeout(timer);
          reject(err);
        });
    });
}

/**
 * Computes bounded exponential backoff delay (with deterministic optional jitter ratio)
 * for SSE stream reconnection attempts.
 */
export function computeSseReconnectDelayMs(
  attempt: number,
  options: { baseMs?: number; maxMs?: number; jitterRatio?: number } = {},
): number {
  const safeAttempt = Math.max(0, Math.floor(Number.isFinite(attempt) ? attempt : 0));
  const baseMs = Math.max(100, options.baseMs ?? 1000);
  const maxMs = Math.max(baseMs, options.maxMs ?? 15_000);
  const raw = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const jitter = Math.max(0, Math.min(0.5, options.jitterRatio ?? 0));
  return Math.round(raw * (1 + jitter));
}

/**
 * Classifies whether a failed SSE/fetch stream error is worth retrying automatically.
 */
export function shouldRetrySseError(error: unknown, options: { aborted?: boolean } = {}): boolean {
  if (options.aborted) return false;
  const err = error as { name?: string; message?: string; status?: number } | null | undefined;
  if (!err) return true;
  if (err.name === "AbortError") return false;
  if (typeof err.status === "number" && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
    return false;
  }
  const msg = String(err.message || "").toLowerCase();
  if (/unauthorized|forbidden|401|403|404|invalid api key/.test(msg)) {
    return false;
  }
  return true;
}
