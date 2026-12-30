import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface PageWatchChangeEvent {
  id: string;
  watchId: string;
  detectedAt: number;
  addedLines: number;
  removedLines: number;
  beforeSnippet: string;
  afterSnippet: string;
  summary: string;
}

export interface BrowserPageWatchRecord {
  id: string;
  url: string;
  label: string;
  selector: string;
  intervalMinutes: number;
  enabled: boolean;
  lastHash: string | null;
  lastText: string;
  lastCheckedAt: number | null;
  lastChangedAt: number | null;
  unreadChanges: number;
  history: PageWatchChangeEvent[];
  /** Watch × SOP × Agent recipe automation fields */
  triggerSopId?: string;
  triggerRoomId?: string;
  triggerPrompt?: string;
  triggerCount?: number;
  lastTriggeredAt?: number | null;
  createdAt: number;
}

function sha256Short(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

export function normalizeWatchedText(raw: string): string {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
}

export function computeWatchTextDiff(prevRaw: string, nextRaw: string): {
  changed: boolean;
  addedLines: number;
  removedLines: number;
  beforeSnippet: string;
  afterSnippet: string;
  summary: string;
} {
  const prev = normalizeWatchedText(prevRaw);
  const next = normalizeWatchedText(nextRaw);
  if (prev === next) {
    return {
      changed: false,
      addedLines: 0,
      removedLines: 0,
      beforeSnippet: prev.slice(0, 240),
      afterSnippet: next.slice(0, 240),
      summary: "No changes detected",
    };
  }
  const prevLines = prev ? prev.split("\n") : [];
  const nextLines = next ? next.split("\n") : [];
  const prevSet = new Set(prevLines);
  const nextSet = new Set(nextLines);
  const added = nextLines.filter((l) => !prevSet.has(l));
  const removed = prevLines.filter((l) => !nextSet.has(l));
  const summary = `+${added.length} / -${removed.length} lines changed`;
  return {
    changed: true,
    addedLines: added.length,
    removedLines: removed.length,
    beforeSnippet: (removed.slice(0, 4).join(" | ") || prev.slice(0, 240)).slice(0, 320),
    afterSnippet: (added.slice(0, 4).join(" | ") || next.slice(0, 240)).slice(0, 320),
    summary,
  };
}

export class BrowserPageWatchStore {
  private readonly filePath: string;
  private watches: BrowserPageWatchRecord[];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "browser-page-watches.json");
    this.watches = this.load();
  }

  private load(): BrowserPageWatchRecord[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return Array.isArray(parsed) ? (parsed as BrowserPageWatchRecord[]) : [];
    } catch {
      return [];
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.watches, null, 2), "utf8");
    } catch {
      // ignore fs errors
    }
  }

  list(): BrowserPageWatchRecord[] {
    return this.watches.map((w) => ({ ...w, history: [...w.history] }));
  }

  get(id: string): BrowserPageWatchRecord | null {
    return this.watches.find((w) => w.id === id) ?? null;
  }

  create(input: {
    url: string;
    label?: string;
    selector?: string;
    intervalMinutes?: number;
    initialText?: string;
    triggerSopId?: string;
    triggerRoomId?: string;
    triggerPrompt?: string;
  }): BrowserPageWatchRecord {
    const url = String(input.url || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("Only http:// or https:// URLs can be watched");
    }
    const initialNorm = normalizeWatchedText(input.initialText || "");
    const now = Date.now();
    const record: BrowserPageWatchRecord = {
      id: `watch-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      url,
      label: (input.label || "").trim() || url,
      selector: (input.selector || "body").trim() || "body",
      intervalMinutes: Math.max(5, Math.min(1440, Math.round(input.intervalMinutes ?? 60))),
      enabled: true,
      lastHash: initialNorm ? sha256Short(initialNorm) : null,
      lastText: initialNorm,
      lastCheckedAt: initialNorm ? now : null,
      lastChangedAt: null,
      unreadChanges: 0,
      history: [],
      triggerSopId: (input.triggerSopId || "").trim() || undefined,
      triggerRoomId: (input.triggerRoomId || "").trim() || undefined,
      triggerPrompt: (input.triggerPrompt || "").trim() || undefined,
      triggerCount: 0,
      lastTriggeredAt: null,
      createdAt: now,
    };
    this.watches.unshift(record);
    this.save();
    return record;
  }

  update(
    id: string,
    patch: Partial<
      Pick<
        BrowserPageWatchRecord,
        "label" | "selector" | "intervalMinutes" | "enabled" | "unreadChanges" | "triggerSopId" | "triggerRoomId" | "triggerPrompt"
      >
    >,
  ): BrowserPageWatchRecord | null {
    const idx = this.watches.findIndex((w) => w.id === id);
    if (idx < 0) return null;
    const prev = this.watches[idx];
    this.watches[idx] = {
      ...prev,
      label: patch.label !== undefined ? patch.label.trim() || prev.label : prev.label,
      selector: patch.selector !== undefined ? patch.selector.trim() || "body" : prev.selector,
      intervalMinutes:
        patch.intervalMinutes !== undefined
          ? Math.max(5, Math.min(1440, Math.round(patch.intervalMinutes)))
          : prev.intervalMinutes,
      enabled: typeof patch.enabled === "boolean" ? patch.enabled : prev.enabled,
      unreadChanges: typeof patch.unreadChanges === "number" ? Math.max(0, patch.unreadChanges) : prev.unreadChanges,
      triggerSopId: patch.triggerSopId !== undefined ? patch.triggerSopId.trim() || undefined : prev.triggerSopId,
      triggerRoomId: patch.triggerRoomId !== undefined ? patch.triggerRoomId.trim() || undefined : prev.triggerRoomId,
      triggerPrompt: patch.triggerPrompt !== undefined ? patch.triggerPrompt.trim() || undefined : prev.triggerPrompt,
    };
    this.save();
    return this.watches[idx];
  }

  recordTriggerExecution(id: string): BrowserPageWatchRecord | null {
    const idx = this.watches.findIndex((w) => w.id === id);
    if (idx < 0) return null;
    const prev = this.watches[idx];
    this.watches[idx] = {
      ...prev,
      triggerCount: (prev.triggerCount ?? 0) + 1,
      lastTriggeredAt: Date.now(),
    };
    this.save();
    return this.watches[idx];
  }

  remove(id: string): boolean {
    const before = this.watches.length;
    this.watches = this.watches.filter((w) => w.id !== id);
    const removed = this.watches.length < before;
    if (removed) this.save();
    return removed;
  }

  /** Record a fresh text snapshot for a watch and compute diff against the previous baseline. */
  recordSnapshot(id: string, nextRawText: string): {
    watch: BrowserPageWatchRecord;
    changed: boolean;
    event: PageWatchChangeEvent | null;
  } {
    const idx = this.watches.findIndex((w) => w.id === id);
    if (idx < 0) throw new Error(`Watch ${id} not found`);
    const watch = this.watches[idx];
    const now = Date.now();
    const norm = normalizeWatchedText(nextRawText);
    const nextHash = sha256Short(norm);

    if (!watch.lastHash) {
      watch.lastHash = nextHash;
      watch.lastText = norm;
      watch.lastCheckedAt = now;
      this.save();
      return { watch, changed: false, event: null };
    }

    const diff = computeWatchTextDiff(watch.lastText, norm);
    watch.lastCheckedAt = now;
    if (!diff.changed) {
      this.save();
      return { watch, changed: false, event: null };
    }

    const event: PageWatchChangeEvent = {
      id: `wchg-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      watchId: watch.id,
      detectedAt: now,
      addedLines: diff.addedLines,
      removedLines: diff.removedLines,
      beforeSnippet: diff.beforeSnippet,
      afterSnippet: diff.afterSnippet,
      summary: diff.summary,
    };
    watch.lastHash = nextHash;
    watch.lastText = norm;
    watch.lastChangedAt = now;
    watch.unreadChanges += 1;
    watch.history = [event, ...watch.history].slice(0, 30);
    this.save();
    return { watch, changed: true, event };
  }
}
