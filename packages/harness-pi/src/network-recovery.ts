export interface NetworkRecoveryOptions {
  probeUrl?: string;
  signal?: AbortSignal;
  maxWaitMs?: number;
  backoffSeconds?: number[];
  onProgress?: (info: {
    attempt: number;
    waitSec: number;
    elapsedMs: number;
    probeUrl: string;
  }) => void;
}

export interface NetworkRecoveryResult {
  recovered: boolean;
  aborted: boolean;
  attempts: number;
  waitedMs: number;
  probeStatus?: number;
}

const PERMANENT_ERROR_RE =
  /\b(?:400|401|402|403|404)\b|invalid[_\s-]?api[_\s-]?key|unauthorized|forbidden|insufficient[_\s-]?(?:quota|balance|credits)|model[_\s-]?not[_\s-]?found|context[_\s-]?length/i;

const NETWORK_DISCONNECT_RE =
  /ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|fetch failed|socket hang up|premature close|network|terminated|client closed|upstream|502|503|504|408|429|rate.?limit|overloaded/i;

export function isLikelyNetworkDisconnectError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (!msg || PERMANENT_ERROR_RE.test(msg)) return false;
  return NETWORK_DISCONNECT_RE.test(msg);
}

function buildProbeTarget(rawUrl?: string): string {
  const trimmed = (rawUrl || "").trim();
  if (trimmed) {
    try {
      const u = new URL(trimmed);
      if (u.protocol === "http:" || u.protocol === "https:") return `${u.origin}/`;
    } catch {
      // fallback
    }
  }
  return "https://api.github.com/";
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  return await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForNetworkRecovery(
  options: NetworkRecoveryOptions = {},
): Promise<NetworkRecoveryResult> {
  const probeUrl = buildProbeTarget(options.probeUrl);
  const maxWaitMs = Math.max(5_000, options.maxWaitMs ?? 120_000);
  const schedule = options.backoffSeconds?.length ? options.backoffSeconds : [3, 5, 10, 15, 15];
  const startedAt = Date.now();
  let attempt = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    if (options.signal?.aborted) {
      return { recovered: false, aborted: true, attempts: attempt, waitedMs: Date.now() - startedAt };
    }
    const waitSec = schedule[Math.min(attempt, schedule.length - 1)]!;
    attempt += 1;
    options.onProgress?.({ attempt, waitSec, elapsedMs: Date.now() - startedAt, probeUrl });

    const slept = await sleepWithAbort(waitSec * 1000, options.signal);
    if (!slept) {
      return { recovered: false, aborted: true, attempts: attempt, waitedMs: Date.now() - startedAt };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6_000);
    const onParentAbort = () => ctrl.abort();
    options.signal?.addEventListener("abort", onParentAbort, { once: true });
    try {
      const res = await fetch(probeUrl, { method: "HEAD", signal: ctrl.signal });
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onParentAbort);
      // Treat 429 (rate-limited) as not yet recovered so caller doesn't immediately slam a throttled endpoint
      if (res.status !== 429 && (res.status < 500 || res.status === 501)) {
        return {
          recovered: true,
          aborted: false,
          attempts: attempt,
          waitedMs: Date.now() - startedAt,
          probeStatus: res.status,
        };
      }
    } catch {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  return {
    recovered: false,
    aborted: Boolean(options.signal?.aborted),
    attempts: attempt,
    waitedMs: Date.now() - startedAt,
  };
}
