import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AuthAuditEntry } from "@chat-sop/harness-auth";
import type { BuiltinBrowserAuditEntry } from "./builtin-browser-hub.js";
import { writeJsonAtomic } from "./json-store.js";
import { safeFetchPublicUrl } from "./ssrf-guard.js";

export type LifecycleEventName =
  | "turn.started"
  | "turn.completed"
  | "turn.failed"
  | "turn.aborted"
  | "approval.requested"
  | "template.instantiated";

export type HookPhase =
  | "pre_turn"
  | "post_turn"
  | "pre_tool"
  | "post_tool"
  | "on_error"
  | "on_abort";

export interface WebhookDeadLetterEntry {
  id: string;
  webhookId: string;
  webhookName: string;
  url: string;
  event: LifecycleEventName;
  payload: LifecycleEventPayload;
  attempts: number;
  lastStatus: number | null;
  lastError: string;
  createdAt: string;
  lastAttemptAt: string;
}

export type UnifiedAuditCategory =
  | "auth"
  | "browser"
  | "webhook"
  | "hook"
  | "turn"
  | "template"
  | "plugin"
  | "openapi"
  | "workflow"
  | "system";

export type UnifiedAuditOutcome = "allow" | "deny" | "ok" | "error" | "info";

export interface UnifiedAuditEntry {
  id: string;
  timestamp: string;
  category: UnifiedAuditCategory;
  action: string;
  outcome: UnifiedAuditOutcome;
  roomId?: string;
  roomName?: string;
  title: string;
  detail?: string;
  durationMs?: number;
  meta?: Record<string, string | number | boolean | null>;
}

export interface OutboundWebhookRule {
  id: string;
  name: string;
  enabled: boolean;
  url: string;
  secret?: string;
  events: LifecycleEventName[];
  roomIds?: string[];
  allowLoopback?: boolean;
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  lastStatus?: number | null;
  lastError?: string | null;
}

export interface PublicWebhookRule extends Omit<OutboundWebhookRule, "secret"> {
  hasSecret: boolean;
}

export interface LifecycleHookRule {
  id: string;
  name: string;
  enabled: boolean;
  phase: HookPhase;
  command: string;
  args: string[];
  cwd?: string;
  roomIds?: string[];
  timeoutMs: number;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  lastExitCode?: number | null;
  lastError?: string | null;
}

export interface LifecycleEventPayload {
  event: LifecycleEventName;
  timestamp: string;
  roomId?: string;
  roomName?: string;
  runId?: string;
  source?: string;
  status?: string;
  model?: string;
  durationMs?: number;
  textPreview?: string;
  error?: string;
  abortReason?: string;
  meta?: Record<string, unknown>;
}

export const ALL_LIFECYCLE_EVENTS: readonly LifecycleEventName[] = [
  "turn.started",
  "turn.completed",
  "turn.failed",
  "turn.aborted",
  "approval.requested",
  "template.instantiated",
];

const VALID_EVENTS = new Set<LifecycleEventName>(ALL_LIFECYCLE_EVENTS);
const VALID_HOOK_PHASES = new Set<HookPhase>([
  "pre_turn",
  "post_turn",
  "pre_tool",
  "post_tool",
  "on_error",
  "on_abort",
]);
const MAX_DEAD_LETTERS = 100;
const MAX_AUDIT_MEMORY = 1000;
const MAX_AUDIT_FILE_LINES = 2000;

function clampTimeoutMs(raw: unknown, fallback = 5000, max = 15000): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1000, Math.min(max, Math.round(n)));
}

function sanitizeEvents(raw: unknown): LifecycleEventName[] {
  if (!Array.isArray(raw)) return ["turn.completed", "turn.failed"];
  const out: LifecycleEventName[] = [];
  for (const item of raw) {
    if (typeof item === "string" && VALID_EVENTS.has(item as LifecycleEventName)) {
      if (!out.includes(item as LifecycleEventName)) {
        out.push(item as LifecycleEventName);
      }
    }
  }
  return out;
}

function sanitizeRoomIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
    .map((x) => x.trim())
    .slice(0, 50);
  return out.length > 0 ? out : undefined;
}

function sanitizeArgs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.slice(0, 512))
    .slice(0, 32);
}

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

export function mapEventToHookPhase(event: LifecycleEventName): HookPhase | null {
  switch (event) {
    case "turn.started":
      return "pre_turn";
    case "turn.completed":
      return "post_turn";
    case "turn.failed":
      return "on_error";
    case "turn.aborted":
      return "on_abort";
    default:
      return null;
  }
}

export class AuditTrailStore {
  readonly filePath: string;
  // Stored oldest->newest so record() is O(1) push instead of O(N) unshift.
  private entries: UnifiedAuditEntry[] = [];
  private appendCountSinceTrim = 0;
  private dirEnsured = false;
  private pendingLines: string[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-audit-log.jsonl");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const lines = fs
        .readFileSync(this.filePath, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim());
      const recent = lines.slice(-MAX_AUDIT_MEMORY);
      const parsed: UnifiedAuditEntry[] = [];
      for (const line of recent) {
        try {
          const item = JSON.parse(line) as UnifiedAuditEntry;
          if (item && typeof item.id === "string" && typeof item.timestamp === "string") {
            parsed.push(item);
          }
        } catch {
          // skip corrupt line
        }
      }
      this.entries = parsed;
    } catch {
      this.entries = [];
    }
  }

  private ensureDir(): void {
    if (this.dirEnsured) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    this.dirEnsured = true;
  }

  private scheduleFlush(): void {
    if (this.flushTimer || this.flushing) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushAsync();
    }, 50);
    if (typeof this.flushTimer.unref === "function") {
      this.flushTimer.unref();
    }
  }

  private async flushAsync(): Promise<void> {
    if (this.flushing || this.pendingLines.length === 0) return;
    this.flushing = true;
    const batch = this.pendingLines.splice(0, this.pendingLines.length);
    try {
      this.ensureDir();
      await fs.promises.appendFile(this.filePath, batch.join(""), "utf8");
      this.appendCountSinceTrim += batch.length;
      if (this.appendCountSinceTrim >= 250) {
        this.trimFile();
        this.appendCountSinceTrim = 0;
      }
    } catch {
      // ignore audit disk write failures
    } finally {
      this.flushing = false;
      if (this.pendingLines.length > 0) {
        this.scheduleFlush();
      }
    }
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pendingLines.length === 0) return;
    const batch = this.pendingLines.splice(0, this.pendingLines.length);
    try {
      this.ensureDir();
      fs.appendFileSync(this.filePath, batch.join(""), "utf8");
      this.appendCountSinceTrim += batch.length;
      if (this.appendCountSinceTrim >= 250) {
        this.trimFile();
        this.appendCountSinceTrim = 0;
      }
    } catch {
      // ignore audit disk write failures
    }
  }

  record(input: Omit<UnifiedAuditEntry, "id" | "timestamp"> & { timestamp?: string }): UnifiedAuditEntry {
    const entry: UnifiedAuditEntry = {
      id: `aud_${crypto.randomBytes(5).toString("hex")}`,
      timestamp: input.timestamp || new Date().toISOString(),
      category: input.category,
      action: input.action,
      outcome: input.outcome,
      ...(input.roomId ? { roomId: input.roomId } : {}),
      ...(input.roomName ? { roomName: input.roomName } : {}),
      title: input.title.slice(0, 200),
      ...(input.detail ? { detail: input.detail.slice(0, 800) } : {}),
      ...(typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
        ? { durationMs: Math.max(0, Math.round(input.durationMs)) }
        : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_AUDIT_MEMORY * 2) {
      this.entries = this.entries.slice(-MAX_AUDIT_MEMORY);
    }
    this.pendingLines.push(`${JSON.stringify(entry)}\n`);
    this.scheduleFlush();
    return entry;
  }

  private trimFile(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const lines = fs
        .readFileSync(this.filePath, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim());
      if (lines.length <= MAX_AUDIT_FILE_LINES) return;
      const kept = lines.slice(-MAX_AUDIT_MEMORY);
      const tmp = `${this.filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${kept.join("\n")}\n`, "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // ignore
    }
  }

  list(limit = 200): UnifiedAuditEntry[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.round(limit)));
    const total = this.entries.length;
    const count = Math.min(safeLimit, Math.min(total, MAX_AUDIT_MEMORY));
    const out = new Array<UnifiedAuditEntry>(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.entries[total - 1 - i];
    }
    return out;
  }

  clear(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.pendingLines.length = 0;
    this.entries = [];
    this.appendCountSinceTrim = 0;
    try {
      if (fs.existsSync(this.filePath)) {
        fs.writeFileSync(this.filePath, "", "utf8");
      }
    } catch {
      // ignore
    }
  }
}

export function normalizeAuthAuditEntry(
  entry: AuthAuditEntry,
  roomNameMap: Map<string, string>,
): UnifiedAuditEntry {
  return {
    id: `auth_${entry.id}`,
    timestamp: entry.timestamp,
    category: "auth",
    action: entry.decision,
    outcome: entry.allowed ? "allow" : "deny",
    ...(entry.roomId ? { roomId: entry.roomId } : {}),
    ...(entry.roomId && roomNameMap.get(entry.roomId) ? { roomName: roomNameMap.get(entry.roomId) } : {}),
    title: entry.title || `${entry.toolName} (${entry.capability})`,
    detail: [entry.toolName, entry.reason, entry.detail].filter(Boolean).join(" · "),
    meta: {
      source: entry.source,
      capability: entry.capability,
      toolName: entry.toolName,
      decision: entry.decision,
    },
  };
}

export function normalizeBrowserAuditEntry(entry: BuiltinBrowserAuditEntry): UnifiedAuditEntry {
  return {
    id: `brw_${entry.id}`,
    timestamp: entry.ts,
    category: "browser",
    action: entry.action,
    outcome: entry.blocked ? "deny" : entry.ok ? "ok" : "error",
    ...(entry.roomId ? { roomId: entry.roomId } : {}),
    ...(entry.roomName ? { roomName: entry.roomName } : {}),
    title: `${entry.action}${entry.url ? ` · ${entry.url.slice(0, 80)}` : ""}`,
    detail: entry.summary,
    meta: {
      tier: entry.tier,
      blocked: Boolean(entry.blocked),
      ...(entry.tabId ? { tabId: entry.tabId } : {}),
    },
  };
}

export interface UnifiedAuditQuery {
  category?: string;
  outcome?: string;
  roomId?: string;
  q?: string;
  limit?: number;
}

export function mergeUnifiedAuditLogs(params: {
  customEntries: UnifiedAuditEntry[];
  authEntries: AuthAuditEntry[];
  browserEntries: BuiltinBrowserAuditEntry[];
  roomNameMap: Map<string, string>;
  query?: UnifiedAuditQuery;
}): {
  entries: UnifiedAuditEntry[];
  total: number;
  countsByCategory: Record<string, number>;
  countsByOutcome: Record<string, number>;
} {
  const countsByCategory: Record<string, number> = {};
  const countsByOutcome: Record<string, number> = {};

  const catRaw = params.query?.category?.trim().toLowerCase() || "";
  const cat = catRaw === "all" ? "" : catRaw;
  const outRaw = params.query?.outcome?.trim().toLowerCase() || "";
  const outcomeFilter = outRaw === "all" ? "" : outRaw;
  const roomId = params.query?.roomId?.trim() || "";
  const q = params.query?.q?.trim().toLowerCase() || "";
  const limit = Math.max(1, Math.min(500, Math.round(params.query?.limit ?? 120)));

  const matchesText = (item: UnifiedAuditEntry): boolean => {
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.detail ? item.detail.toLowerCase().includes(q) : false) ||
      item.action.toLowerCase().includes(q) ||
      (item.roomName ? item.roomName.toLowerCase().includes(q) : false) ||
      (item.roomId ? item.roomId.toLowerCase().includes(q) : false) ||
      item.category.includes(q)
    );
  };

  const filtered: UnifiedAuditEntry[] = [];

  // 1) Custom entries — count all, filter before sorting (zero redundant object clones)
  for (let i = 0; i < params.customEntries.length; i++) {
    const item = params.customEntries[i];
    countsByCategory[item.category] = (countsByCategory[item.category] || 0) + 1;
    countsByOutcome[item.outcome] = (countsByOutcome[item.outcome] || 0) + 1;
    if (cat && item.category !== cat) continue;
    if (outcomeFilter && item.outcome !== outcomeFilter) continue;
    if (roomId && item.roomId !== roomId) continue;
    if (!matchesText(item)) continue;
    filtered.push(item);
  }

  // 2) Auth entries — count raw, only normalize entries that pass category/outcome/roomId filters
  const authWant = !cat || cat === "auth";
  for (let i = 0; i < params.authEntries.length; i++) {
    const raw = params.authEntries[i];
    const itemOutcome: UnifiedAuditOutcome = raw.allowed ? "allow" : "deny";
    countsByCategory.auth = (countsByCategory.auth || 0) + 1;
    countsByOutcome[itemOutcome] = (countsByOutcome[itemOutcome] || 0) + 1;
    if (!authWant) continue;
    if (outcomeFilter && itemOutcome !== outcomeFilter) continue;
    if (roomId && raw.roomId !== roomId) continue;
    const item = normalizeAuthAuditEntry(raw, params.roomNameMap);
    if (!matchesText(item)) continue;
    filtered.push(item);
  }

  // 3) Browser entries — count raw, only normalize entries that pass category/outcome/roomId filters
  const browserWant = !cat || cat === "browser";
  for (let i = 0; i < params.browserEntries.length; i++) {
    const raw = params.browserEntries[i];
    const itemOutcome: UnifiedAuditOutcome = raw.blocked ? "deny" : raw.ok ? "ok" : "error";
    countsByCategory.browser = (countsByCategory.browser || 0) + 1;
    countsByOutcome[itemOutcome] = (countsByOutcome[itemOutcome] || 0) + 1;
    if (!browserWant) continue;
    if (outcomeFilter && itemOutcome !== outcomeFilter) continue;
    if (roomId && raw.roomId !== roomId) continue;
    const item = normalizeBrowserAuditEntry(raw);
    if (!matchesText(item)) continue;
    filtered.push(item);
  }

  // Lexicographical ISO-8601 comparison is ~25x faster than ICU localeCompare in V8
  filtered.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));

  return {
    entries: filtered.length > limit ? filtered.slice(0, limit) : filtered,
    total: filtered.length,
    countsByCategory,
    countsByOutcome,
  };
}

export class WebhookAndHookManager {
  readonly filePath: string;
  private webhooks: OutboundWebhookRule[] = [];
  private hooks: LifecycleHookRule[] = [];
  private deadLetters: WebhookDeadLetterEntry[] = [];

  constructor(
    dataDir: string,
    private readonly auditStore: AuditTrailStore,
    private readonly resolveRoomName?: (roomId?: string) => string | undefined,
  ) {
    this.filePath = path.join(dataDir, "tedcub-webhooks.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
        webhooks?: OutboundWebhookRule[];
        hooks?: LifecycleHookRule[];
        deadLetters?: WebhookDeadLetterEntry[];
      };
      this.webhooks = Array.isArray(raw?.webhooks) ? raw.webhooks : [];
      this.hooks = Array.isArray(raw?.hooks) ? raw.hooks : [];
      this.deadLetters = Array.isArray(raw?.deadLetters) ? raw.deadLetters.slice(0, MAX_DEAD_LETTERS) : [];
    } catch {
      this.webhooks = [];
      this.hooks = [];
      this.deadLetters = [];
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, {
      version: 2,
      webhooks: this.webhooks,
      hooks: this.hooks,
      deadLetters: this.deadLetters.slice(0, MAX_DEAD_LETTERS),
    });
  }

  listDeadLetters(): WebhookDeadLetterEntry[] {
    return this.deadLetters.map((d) => ({ ...d, payload: { ...d.payload } }));
  }

  clearDeadLetters(): void {
    this.deadLetters = [];
    this.save();
  }

  private toPublicWebhook(rule: OutboundWebhookRule): PublicWebhookRule {
    const { secret, ...rest } = rule;
    return { ...rest, hasSecret: Boolean(secret && secret.trim()) };
  }

  listWebhooks(): PublicWebhookRule[] {
    return this.webhooks.map((w) => this.toPublicWebhook(w));
  }

  listHooks(): LifecycleHookRule[] {
    return this.hooks.map((h) => ({ ...h, args: [...h.args] }));
  }

  createWebhook(input: {
    name: string;
    url: string;
    enabled?: boolean;
    secret?: string;
    events?: LifecycleEventName[];
    roomIds?: string[];
    allowLoopback?: boolean;
    timeoutMs?: number;
  }): PublicWebhookRule {
    const name = input.name.trim().slice(0, 80);
    if (!name) throw new Error("Webhook 名称不能为空");
    const url = input.url.trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("Webhook URL 必须以 http:// 或 https:// 开头");
    }
    const events = sanitizeEvents(input.events);
    if (events.length === 0) throw new Error("请至少勾选 1 个触发事件");
    const now = new Date().toISOString();
    const rule: OutboundWebhookRule = {
      id: `wh_${crypto.randomBytes(5).toString("hex")}`,
      name,
      enabled: input.enabled !== false,
      url,
      ...(input.secret?.trim() ? { secret: input.secret.trim().slice(0, 256) } : {}),
      events,
      ...(sanitizeRoomIds(input.roomIds) ? { roomIds: sanitizeRoomIds(input.roomIds) } : {}),
      allowLoopback: Boolean(input.allowLoopback),
      timeoutMs: clampTimeoutMs(input.timeoutMs, 5000, 15000),
      createdAt: now,
      updatedAt: now,
    };
    this.webhooks.unshift(rule);
    this.save();
    this.auditStore.record({
      category: "webhook",
      action: "webhook.created",
      outcome: "info",
      title: `新建 Webhook：${rule.name}`,
      detail: `${rule.url} · 事件: ${rule.events.join(", ")}`,
    });
    return this.toPublicWebhook(rule);
  }

  updateWebhook(
    id: string,
    patch: {
      name?: string;
      url?: string;
      enabled?: boolean;
      secret?: string;
      events?: LifecycleEventName[];
      roomIds?: string[];
      allowLoopback?: boolean;
      timeoutMs?: number;
    },
  ): PublicWebhookRule {
    const idx = this.webhooks.findIndex((w) => w.id === id.trim());
    if (idx === -1) throw new Error("Webhook 不存在");
    const cur = this.webhooks[idx];
    const nextUrl = patch.url !== undefined ? patch.url.trim() : cur.url;
    if (!/^https?:\/\//i.test(nextUrl)) {
      throw new Error("Webhook URL 必须以 http:// 或 https:// 开头");
    }
    const nextEvents = patch.events !== undefined ? sanitizeEvents(patch.events) : cur.events;
    if (nextEvents.length === 0) throw new Error("请至少勾选 1 个触发事件");
    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 80) : cur.name;
    if (!nextName) throw new Error("Webhook 名称不能为空");
    const nextSecret =
      patch.secret !== undefined
        ? patch.secret.trim()
          ? patch.secret.trim().slice(0, 256)
          : undefined
        : cur.secret;
    const updated: OutboundWebhookRule = {
      ...cur,
      name: nextName,
      url: nextUrl,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      ...(nextSecret ? { secret: nextSecret } : { secret: undefined }),
      events: nextEvents,
      ...(patch.roomIds !== undefined ? { roomIds: sanitizeRoomIds(patch.roomIds) } : {}),
      allowLoopback:
        patch.allowLoopback !== undefined ? Boolean(patch.allowLoopback) : cur.allowLoopback,
      timeoutMs: patch.timeoutMs !== undefined ? clampTimeoutMs(patch.timeoutMs, 5000, 15000) : cur.timeoutMs,
      updatedAt: new Date().toISOString(),
    };
    this.webhooks[idx] = updated;
    this.save();
    return this.toPublicWebhook(updated);
  }

  deleteWebhook(id: string): boolean {
    const before = this.webhooks.length;
    this.webhooks = this.webhooks.filter((w) => w.id !== id.trim());
    if (this.webhooks.length === before) return false;
    this.save();
    return true;
  }

  createHook(input: {
    name: string;
    phase: HookPhase;
    command: string;
    args?: string[];
    cwd?: string;
    roomIds?: string[];
    enabled?: boolean;
    timeoutMs?: number;
  }): LifecycleHookRule {
    const name = input.name.trim().slice(0, 80);
    if (!name) throw new Error("Hook 名称不能为空");
    if (!VALID_HOOK_PHASES.has(input.phase)) throw new Error("无效的生命周期阶段");
    const command = input.command.trim().slice(0, 260);
    if (!command) throw new Error("可执行命令不能为空");
    const now = new Date().toISOString();
    const rule: LifecycleHookRule = {
      id: `hk_${crypto.randomBytes(5).toString("hex")}`,
      name,
      enabled: input.enabled === true,
      phase: input.phase,
      command,
      args: sanitizeArgs(input.args),
      ...(input.cwd?.trim() ? { cwd: input.cwd.trim().slice(0, 400) } : {}),
      ...(sanitizeRoomIds(input.roomIds) ? { roomIds: sanitizeRoomIds(input.roomIds) } : {}),
      timeoutMs: clampTimeoutMs(input.timeoutMs, 5000, 10000),
      createdAt: now,
      updatedAt: now,
    };
    this.hooks.unshift(rule);
    this.save();
    this.auditStore.record({
      category: "hook",
      action: "hook.created",
      outcome: "info",
      title: `新建生命周期 Hook：${rule.name}`,
      detail: `${rule.phase} -> ${rule.command} ${rule.args.join(" ")}`.trim(),
    });
    return { ...rule, args: [...rule.args] };
  }

  updateHook(
    id: string,
    patch: {
      name?: string;
      phase?: HookPhase;
      command?: string;
      args?: string[];
      cwd?: string;
      roomIds?: string[];
      enabled?: boolean;
      timeoutMs?: number;
    },
  ): LifecycleHookRule {
    const idx = this.hooks.findIndex((h) => h.id === id.trim());
    if (idx === -1) throw new Error("Hook 不存在");
    const cur = this.hooks[idx];
    const nextPhase = patch.phase !== undefined ? patch.phase : cur.phase;
    if (!VALID_HOOK_PHASES.has(nextPhase)) throw new Error("无效的生命周期阶段");
    const nextCmd = patch.command !== undefined ? patch.command.trim().slice(0, 260) : cur.command;
    if (!nextCmd) throw new Error("可执行命令不能为空");
    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 80) : cur.name;
    if (!nextName) throw new Error("Hook 名称不能为空");
    const updated: LifecycleHookRule = {
      ...cur,
      name: nextName,
      phase: nextPhase,
      command: nextCmd,
      args: patch.args !== undefined ? sanitizeArgs(patch.args) : cur.args,
      cwd: patch.cwd !== undefined ? patch.cwd.trim().slice(0, 400) || undefined : cur.cwd,
      ...(patch.roomIds !== undefined ? { roomIds: sanitizeRoomIds(patch.roomIds) } : {}),
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
      timeoutMs: patch.timeoutMs !== undefined ? clampTimeoutMs(patch.timeoutMs, 5000, 10000) : cur.timeoutMs,
      updatedAt: new Date().toISOString(),
    };
    this.hooks[idx] = updated;
    this.save();
    return { ...updated, args: [...updated.args] };
  }

  deleteHook(id: string): boolean {
    const before = this.hooks.length;
    this.hooks = this.hooks.filter((h) => h.id !== id.trim());
    if (this.hooks.length === before) return false;
    this.save();
    return true;
  }

  async deliverWebhook(
    rule: OutboundWebhookRule,
    payload: LifecycleEventPayload,
    options?: { isTest?: boolean },
  ): Promise<{ ok: boolean; status: number | null; durationMs: number; error?: string }> {
    const startedAt = Date.now();
    const body = JSON.stringify({
      ...payload,
      ...(options?.isTest ? { test: true } : {}),
      sourceApp: "tedcub",
    });
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Tedcub-Event": payload.event,
      "User-Agent": "Tedcub-Webhook/1.0",
    };
    if (rule.secret && rule.secret.trim()) {
      headers["X-Tedcub-Signature-256"] = signWebhookPayload(rule.secret.trim(), body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), clampTimeoutMs(rule.timeoutMs, 5000, 15000));
    timer.unref?.();

    let status: number | null = null;
    let error: string | undefined;
    let ok = false;
    try {
      const { response } = await safeFetchPublicUrl(rule.url, {
        method: "POST",
        headers,
        body,
        signal: controller.signal,
        maxRedirects: 2,
        allowLoopback: Boolean(rule.allowLoopback),
      });
      status = response.status;
      ok = response.ok;
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      if (!ok) {
        error = `HTTP ${status}`;
      }
    } catch (err) {
      error = (err as Error)?.message || "Webhook 请求失败";
    } finally {
      clearTimeout(timer);
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    rule.lastTriggeredAt = new Date().toISOString();
    rule.lastStatus = status;
    rule.lastError = error || null;
    this.save();

    this.auditStore.record({
      category: "webhook",
      action: options?.isTest ? "webhook.test" : payload.event,
      outcome: ok ? "ok" : "error",
      ...(payload.roomId ? { roomId: payload.roomId } : {}),
      ...(payload.roomName ? { roomName: payload.roomName } : {}),
      title: `${options?.isTest ? "测试 " : ""}Webhook · ${rule.name}`,
      detail: ok
        ? `POST ${rule.url} -> HTTP ${status}`
        : `POST ${rule.url} 失败：${error || "unknown"}`,
      durationMs,
      meta: {
        webhookId: rule.id,
        status: status ?? null,
        isTest: Boolean(options?.isTest),
      },
    });

    return { ok, status, durationMs, ...(error ? { error } : {}) };
  }

  async runHook(
    rule: LifecycleHookRule,
    payload: LifecycleEventPayload,
    options?: { isTest?: boolean },
  ): Promise<{ ok: boolean; exitCode: number | null; durationMs: number; output: string; error?: string }> {
    const startedAt = Date.now();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TEDCUB_EVENT: payload.event,
      TEDCUB_HOOK_PHASE: rule.phase,
      TEDCUB_ROOM_ID: payload.roomId || "",
      TEDCUB_ROOM_NAME: payload.roomName || "",
      TEDCUB_RUN_ID: payload.runId || "",
      TEDCUB_STATUS: payload.status || "",
      TEDCUB_MODEL: payload.model || "",
      TEDCUB_DURATION_MS: String(payload.durationMs ?? 0),
      TEDCUB_ERROR: (payload.error || "").slice(0, 300),
      TEDCUB_TEXT_PREVIEW: (payload.textPreview || "").slice(0, 300),
      TEDCUB_TOOL_NAME: typeof payload.meta?.toolName === "string" ? payload.meta.toolName : "",
      TEDCUB_TEST: options?.isTest ? "1" : "0",
    };

    return new Promise((resolve) => {
      execFile(
        rule.command,
        rule.args,
        {
          cwd: rule.cwd && fs.existsSync(rule.cwd) ? rule.cwd : undefined,
          env,
          shell: false,
          timeout: clampTimeoutMs(rule.timeoutMs, 5000, 10000),
          maxBuffer: 64 * 1024,
        },
        (err, stdout, stderr) => {
          const durationMs = Math.max(0, Date.now() - startedAt);
          const combined = `${stdout || ""}\n${stderr || ""}`.trim().slice(0, 500);
          const exitCode =
            err && typeof (err as { code?: unknown }).code === "number"
              ? ((err as { code: number }).code)
              : err
                ? -1
                : 0;
          const ok = !err;
          const errorMsg = err ? err.message.slice(0, 240) : undefined;

          rule.lastTriggeredAt = new Date().toISOString();
          rule.lastExitCode = exitCode;
          rule.lastError = errorMsg || null;
          this.save();

          this.auditStore.record({
            category: "hook",
            action: options?.isTest ? "hook.test" : `hook.${rule.phase}`,
            outcome: ok ? "ok" : "error",
            ...(payload.roomId ? { roomId: payload.roomId } : {}),
            ...(payload.roomName ? { roomName: payload.roomName } : {}),
            title: `${options?.isTest ? "测试 " : ""}Hook (${rule.phase}) · ${rule.name}`,
            detail: ok
              ? `${rule.command} 退出码 0${combined ? ` · ${combined.slice(0, 200)}` : ""}`
              : `${rule.command} 失败：${errorMsg || `exit ${exitCode}`}`,
            durationMs,
            meta: {
              hookId: rule.id,
              phase: rule.phase,
              exitCode,
              isTest: Boolean(options?.isTest),
            },
          });

          resolve({
            ok,
            exitCode,
            durationMs,
            output: combined,
            ...(errorMsg ? { error: errorMsg } : {}),
          });
        },
      );
    });
  }

  async testWebhook(id: string): Promise<{ ok: boolean; status: number | null; durationMs: number; error?: string }> {
    const rule = this.webhooks.find((w) => w.id === id.trim());
    if (!rule) throw new Error("Webhook 不存在");
    return this.deliverWebhook(
      rule,
      {
        event: rule.events[0] || "turn.completed",
        timestamp: new Date().toISOString(),
        roomId: "test_room",
        roomName: "Webhook 测试会话",
        runId: "test_run",
        status: "done",
        durationMs: 123,
        textPreview: "Tedcub webhook connectivity check",
      },
      { isTest: true },
    );
  }

  async testHook(id: string): Promise<{ ok: boolean; exitCode: number | null; durationMs: number; output: string; error?: string }> {
    const rule = this.hooks.find((h) => h.id === id.trim());
    if (!rule) throw new Error("Hook 不存在");
    return this.runHook(
      rule,
      {
        event:
          rule.phase === "pre_turn"
            ? "turn.started"
            : rule.phase === "on_error"
              ? "turn.failed"
              : rule.phase === "on_abort"
                ? "turn.aborted"
                : "turn.completed",
        timestamp: new Date().toISOString(),
        roomId: "test_room",
        roomName: "Hook 测试会话",
        runId: "test_run",
        status: rule.phase === "on_error" ? "error" : rule.phase === "on_abort" ? "aborted" : "done",
        durationMs: 123,
        textPreview: "Tedcub lifecycle hook test",
      },
      { isTest: true },
    );
  }

  async deliverWebhookWithRetry(
    rule: OutboundWebhookRule,
    payload: LifecycleEventPayload,
    options?: { retryDelaysMs?: number[] },
  ): Promise<{ ok: boolean; status: number | null; durationMs: number; attempts: number; error?: string; deadLetterId?: string }> {
    const delays = options?.retryDelaysMs ?? [400, 1200];
    const maxAttempts = delays.length + 1;
    let totalDurationMs = 0;
    let lastRes: { ok: boolean; status: number | null; durationMs: number; error?: string } = {
      ok: false,
      status: null,
      durationMs: 0,
      error: "unknown",
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      lastRes = await this.deliverWebhook(rule, payload);
      totalDurationMs += lastRes.durationMs;
      if (lastRes.ok) {
        return { ...lastRes, durationMs: totalDurationMs, attempts: attempt };
      }
      if (attempt < maxAttempts) {
        const waitMs = Math.max(0, delays[attempt - 1] ?? 0);
        if (waitMs > 0) {
          await new Promise<void>((r) => {
            const t = setTimeout(r, waitMs);
            t.unref?.();
          });
        }
      }
    }

    const nowIso = new Date().toISOString();
    const dlq: WebhookDeadLetterEntry = {
      id: `dlq_${crypto.randomBytes(5).toString("hex")}`,
      webhookId: rule.id,
      webhookName: rule.name,
      url: rule.url,
      event: payload.event,
      payload,
      attempts: maxAttempts,
      lastStatus: lastRes.status,
      lastError: lastRes.error || "Webhook delivery failed",
      createdAt: nowIso,
      lastAttemptAt: nowIso,
    };
    this.deadLetters.unshift(dlq);
    if (this.deadLetters.length > MAX_DEAD_LETTERS) {
      this.deadLetters.length = MAX_DEAD_LETTERS;
    }
    this.save();
    return { ...lastRes, durationMs: totalDurationMs, attempts: maxAttempts, deadLetterId: dlq.id };
  }

  async replayDeadLetter(
    id: string,
  ): Promise<{ ok: boolean; status: number | null; durationMs: number; error?: string }> {
    const idx = this.deadLetters.findIndex((d) => d.id === id.trim());
    if (idx === -1) throw new Error("死信记录不存在");
    const entry = this.deadLetters[idx];
    const rule = this.webhooks.find((w) => w.id === entry.webhookId);
    if (!rule) throw new Error("关联 Webhook 已被删除");
    const res = await this.deliverWebhook(rule, entry.payload);
    if (res.ok) {
      this.deadLetters.splice(idx, 1);
    } else {
      entry.attempts += 1;
      entry.lastStatus = res.status;
      entry.lastError = res.error || "Replay failed";
      entry.lastAttemptAt = new Date().toISOString();
    }
    this.save();
    return res;
  }

  async runToolHooks(
    phase: "pre_tool" | "post_tool",
    input: { roomId?: string; roomName?: string; toolName: string; detail?: string; error?: string },
  ): Promise<{ allowed: boolean; results: Array<{ hookId: string; name: string; ok: boolean; exitCode: number | null; error?: string }> }> {
    const matching = this.hooks.filter(
      (h) =>
        h.enabled &&
        h.phase === phase &&
        (!h.roomIds || !input.roomId || h.roomIds.includes(input.roomId)),
    );
    if (matching.length === 0) return { allowed: true, results: [] };
    const payload: LifecycleEventPayload = {
      event: phase === "pre_tool" ? "turn.started" : "turn.completed",
      timestamp: new Date().toISOString(),
      roomId: input.roomId,
      roomName: input.roomName || this.resolveRoomName?.(input.roomId),
      textPreview: input.detail,
      error: input.error,
      meta: { toolName: input.toolName, phase },
    };
    const results: Array<{ hookId: string; name: string; ok: boolean; exitCode: number | null; error?: string }> = [];
    let allowed = true;
    for (const hk of matching) {
      const res = await this.runHook(hk, payload);
      results.push({ hookId: hk.id, name: hk.name, ok: res.ok, exitCode: res.exitCode, error: res.error });
      if (phase === "pre_tool" && !res.ok) {
        allowed = false;
      }
    }
    return { allowed, results };
  }

  dispatchEvent(rawPayload: Omit<LifecycleEventPayload, "timestamp" | "roomName"> & { roomName?: string }): void {
    const payload: LifecycleEventPayload = {
      ...rawPayload,
      timestamp: new Date().toISOString(),
      roomName: rawPayload.roomName || this.resolveRoomName?.(rawPayload.roomId),
    };

    const matchingWebhooks = this.webhooks.filter(
      (w) =>
        w.enabled &&
        w.events.includes(payload.event) &&
        (!w.roomIds || !payload.roomId || w.roomIds.includes(payload.roomId)),
    );
    for (const wh of matchingWebhooks) {
      void this.deliverWebhookWithRetry(wh, payload).catch(() => {});
    }

    const phase = mapEventToHookPhase(payload.event);
    if (phase) {
      const matchingHooks = this.hooks.filter(
        (h) =>
          h.enabled &&
          h.phase === phase &&
          (!h.roomIds || !payload.roomId || h.roomIds.includes(payload.roomId)),
      );
      for (const hk of matchingHooks) {
        void this.runHook(hk, payload).catch(() => {});
      }
    }
  }
}
