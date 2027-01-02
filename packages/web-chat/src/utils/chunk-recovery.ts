const CHUNK_RELOAD_GUARD_KEY = "tedcub.chunkReloadGuard.v1";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS: RegExp[] = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i,
  /loading (?:css )?chunk [^\s]+ failed/i,
  /\bChunkLoadError\b/i,
  /failed to load module script/i,
];

/**
 * Detect whether an error originated from a stale Vite/ESM dynamic import chunk
 * (e.g. after hot-deploying or upgrading `packages/web-chat/dist` while a window is open).
 */
export function isDynamicImportChunkError(err: unknown): boolean {
  if (!err) return false;
  const name =
    typeof err === "object" && err !== null && "name" in err
      ? String((err as { name?: unknown }).name || "")
      : "";
  const message =
    typeof err === "string"
      ? err
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message?: unknown }).message || "")
        : String(err);
  const combined = `${name} ${message}`;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

export interface ChunkReloadStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Guarded single-shot reload for stale dynamic-import chunks.
 * Returns `true` if a reload was initiated, or `false` if suppressed by cooldown
 * (preventing infinite reload loops when an asset is genuinely missing).
 */
export function attemptChunkAutoReload(
  reason = "unknown",
  opts?: {
    now?: number;
    storage?: ChunkReloadStorageLike | null;
    reload?: () => void;
  },
): boolean {
  if (typeof window === "undefined" && !opts?.reload) return false;
  const now = opts?.now ?? Date.now();
  const storage =
    opts?.storage !== undefined
      ? opts.storage
      : (() => {
          try {
            return window.sessionStorage;
          } catch {
            return null;
          }
        })();

  try {
    const raw = storage?.getItem(CHUNK_RELOAD_GUARD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { at?: number };
      if (typeof parsed.at === "number" && now - parsed.at < CHUNK_RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    storage?.setItem(CHUNK_RELOAD_GUARD_KEY, JSON.stringify({ at: now, reason }));
  } catch {
    // Ignore storage failures and still allow one reload attempt
  }

  const doReload = opts?.reload ?? (() => window.location.reload());
  doReload();
  return true;
}
