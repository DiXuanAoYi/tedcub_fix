import type { ChatAttachment } from "../api";

/**
 * Persistent localStorage offline draft send queue.
 *
 * When the browser is offline (or a send attempt fails before reaching the server),
 * drafts are parked here so nothing is ever lost and can be flushed automatically
 * upon reconnect or manually from the NetworkStatusBanner.
 */

export const OFFLINE_QUEUE_KEY = "tedcub_offline_send_queue_v1";
export const OFFLINE_QUEUE_EVENT = "tedcub:offline-queue-updated";
const MAX_QUEUE_ITEMS = 50;

export function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return /failed to fetch|networkerror|load failed|err_connection|econnrefused|502|503|504|network request failed|abort/i.test(
    msg,
  );
}

export interface OfflineQueuedMessage {
  id: string;
  roomId: string | null;
  roomName?: string;
  text: string;
  attachments?: ChatAttachment[];
  createdAt: number;
  attempts: number;
  lastError?: string;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function notifyChange(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
  } catch {
    // ignore in restricted environments
  }
}

function persistQueue(items: OfflineQueuedMessage[], storage: Storage | null = getStorage()): boolean {
  if (!storage) return false;
  const trimmed = items.slice(-MAX_QUEUE_ITEMS);
  if (trimmed.length === 0) {
    try {
      storage.removeItem(OFFLINE_QUEUE_KEY);
    } catch {
      // ignore
    }
    notifyChange();
    return true;
  }
  try {
    storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(trimmed));
    notifyChange();
    return true;
  } catch {
    // If quota is tight due to large textExcerpt in attachments, strip excerpts and retry
    try {
      const compact = trimmed.map((item) => ({
        ...item,
        ...(item.attachments
          ? { attachments: item.attachments.map(({ textExcerpt: _drop, ...rest }) => rest) }
          : {}),
      }));
      storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(compact));
      notifyChange();
      return true;
    } catch {
      return false;
    }
  }
}

export function sanitizeOfflineQueueItem(raw: unknown): OfflineQueuedMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Partial<OfflineQueuedMessage>;
  if (typeof rec.id !== "string" || !rec.id.trim()) return null;
  const text = typeof rec.text === "string" ? rec.text : "";
  const attachments = Array.isArray(rec.attachments) ? rec.attachments : undefined;
  if (!text.trim() && (!attachments || attachments.length === 0)) return null;
  return {
    id: rec.id.trim(),
    roomId: typeof rec.roomId === "string" && rec.roomId.trim() ? rec.roomId.trim() : null,
    ...(typeof rec.roomName === "string" && rec.roomName.trim() ? { roomName: rec.roomName.trim() } : {}),
    text,
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    createdAt: typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now(),
    attempts: typeof rec.attempts === "number" && Number.isFinite(rec.attempts) ? Math.max(0, Math.floor(rec.attempts)) : 0,
    ...(typeof rec.lastError === "string" && rec.lastError ? { lastError: rec.lastError } : {}),
  };
}

export function loadOfflineQueue(storage: Storage | null = getStorage()): OfflineQueuedMessage[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: OfflineQueuedMessage[] = [];
    for (const item of parsed) {
      const clean = sanitizeOfflineQueueItem(item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

export function enqueueOfflineMessage(
  input: {
    roomId: string | null;
    roomName?: string;
    text: string;
    attachments?: ChatAttachment[];
    lastError?: string;
  },
  storage: Storage | null = getStorage(),
): OfflineQueuedMessage | null {
  const cleanText = input.text.trim();
  const hasAtt = Boolean(input.attachments && input.attachments.length > 0);
  if (!cleanText && !hasAtt) return null;

  const item: OfflineQueuedMessage = {
    id: `oq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    roomId: input.roomId && input.roomId.trim() ? input.roomId.trim() : null,
    ...(input.roomName && input.roomName.trim() ? { roomName: input.roomName.trim() } : {}),
    text: input.text,
    ...(hasAtt ? { attachments: input.attachments } : {}),
    createdAt: Date.now(),
    attempts: 0,
    ...(input.lastError ? { lastError: input.lastError } : {}),
  };
  const current = loadOfflineQueue(storage);
  current.push(item);
  persistQueue(current, storage);
  return item;
}

export function removeOfflineMessage(id: string, storage: Storage | null = getStorage()): void {
  const current = loadOfflineQueue(storage);
  const next = current.filter((item) => item.id !== id);
  if (next.length !== current.length) {
    persistQueue(next, storage);
  }
}

export function moveOfflineMessage(
  id: string,
  direction: "up" | "down",
  storage: Storage | null = getStorage(),
): void {
  const current = loadOfflineQueue(storage);
  const idx = current.findIndex((item) => item.id === id);
  if (idx < 0) return;
  const targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= current.length) return;
  const next = [...current];
  const [item] = next.splice(idx, 1);
  next.splice(targetIdx, 0, item);
  persistQueue(next, storage);
}

export function markOfflineMessageAttempt(
  id: string,
  lastError?: string,
  storage: Storage | null = getStorage(),
): void {
  const current = loadOfflineQueue(storage);
  let changed = false;
  const next = current.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return {
      ...item,
      attempts: item.attempts + 1,
      ...(lastError ? { lastError } : { lastError: undefined }),
    };
  });
  if (changed) {
    persistQueue(next, storage);
  }
}

export function clearOfflineQueue(storage: Storage | null = getStorage()): void {
  persistQueue([], storage);
}

export function subscribeOfflineQueue(listener: (items: OfflineQueuedMessage[]) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const emit = () => listener(loadOfflineQueue());
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === OFFLINE_QUEUE_KEY) emit();
  };
  window.addEventListener(OFFLINE_QUEUE_EVENT, emit);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(OFFLINE_QUEUE_EVENT, emit);
    window.removeEventListener("storage", onStorage);
  };
}
