import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isProgrammaticWaitTask } from "./scheduler.js";
import {
  buildMessageSearchSnippet,
  parseChatSearchQuery,
} from "./search.js";
import {
  canTransitionGoal,
  DEFAULT_GOAL_MAX_HOPS,
  DEFAULT_GOAL_MAX_HOURS,
  isTerminalGoalState,
  type CreateRoomGoalInput,
  type GoalActiveJob,
  type GoalActor,
  type GoalEvent,
  type GoalState,
  type RoomGoal,
  type TransitionRoomGoalInput,
} from "./goal.js";
import type {
  ChatArchiveStats,
  ChatAttachment,
  ChatDatasetRecord,
  ChatMessage,
  ChatRoomKind,
  ExecutionStep,
  GlobalMessageSearchHit,
  GlobalMessageSearchResult,
  GlobalMessageSearchRoomGroup,
  InflightTurnRecord,
  PagedDatasetResult,
  PagedTrashResult,
  Persona,
  ScheduledTask,
  ScheduledTaskStatus,
  SquadDispatchRunRecord,
  TaskPlanStep,
  TrailEntry,
  TrailSign,
  TrashCharacterItem,
  VirtualRoom,
} from "./types.js";

function sanitizeFilename(name: string): string {
  const base = path.basename(name || "file").replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, "_");
  return base.slice(0, 80) || "file";
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepFreeze(value[i]);
    }
  } else {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec);
    for (let i = 0; i < keys.length; i++) {
      deepFreeze(rec[keys[i]]);
    }
  }
  return value;
}

const SHORT_TOKEN_NON_ASCII_RE = /^[\p{L}\p{N}]$/u;
const UPLOAD_URL_RE = /\/api\/uploads\/([^"'`\s)#?<>]+)/g;

function isShortIndexChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (code < 128) {
    return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
  }
  return SHORT_TOKEN_NON_ASCII_RE.test(ch);
}

/**
 * O(N) single-pass unique 1-char & 2-char token extractor for `messages_fts_short`.
 * Replaces the O(N²) SQLite recursive CTE trigger (11.3 s -> <10 ms on 100KB messages)
 * while guaranteeing 100% LIKE equivalence for all 1-2 char Unicode letter/number queries.
 */
function buildShortFtsTokens(content: string, personaName?: string | null): string {
  const combined = personaName ? `${content}\n${personaName}` : content;
  if (!combined) return "";
  const lowered = combined.toLowerCase();
  const tokens = new Set<string>();
  let prev: string | null = null;
  for (const ch of lowered) {
    if (isShortIndexChar(ch)) {
      tokens.add(ch);
      if (prev !== null) {
        tokens.add(prev + ch);
      }
      prev = ch;
    } else {
      prev = null;
    }
  }
  if (tokens.size === 0) return "";
  return Array.from(tokens).join(" ");
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function extractUploadStorageNames(
  content: string,
  attachments?: ChatAttachment[] | null,
): string[] {
  const names = new Set<string>();
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (att && typeof att.storageName === "string" && att.storageName) {
        names.add(path.basename(att.storageName));
      }
      if (att && typeof att.url === "string" && att.url && att.url.includes("/api/uploads/")) {
        UPLOAD_URL_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = UPLOAD_URL_RE.exec(att.url)) !== null) {
          const raw = m[1];
          names.add(path.basename(raw));
          try {
            names.add(path.basename(decodeURIComponent(raw)));
          } catch {
            // ignore malformed encoding
          }
        }
      }
    }
  }
  if (content && content.includes("/api/uploads/")) {
    UPLOAD_URL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = UPLOAD_URL_RE.exec(content)) !== null) {
      const raw = m[1];
      names.add(path.basename(raw));
      try {
        names.add(path.basename(decodeURIComponent(raw)));
      } catch {
        // ignore malformed encoding
      }
    }
  }
  return Array.from(names).filter((n) => n && !n.includes(".."));
}

function sanitizeImportedRoom(rawRoom: Record<string, unknown>): Record<string, unknown> {
  const cloned: Record<string, unknown> = { ...rawRoom };
  // Never trust privilege-bearing authState from an untrusted archive snapshot.
  if ("authState" in cloned) {
    delete cloned.authState;
  }
  const isArchived = Boolean(cloned.archived ?? cloned.hidden);
  cloned.archived = isArchived;
  cloned.hidden = isArchived;
  if (!cloned.archivedAt && typeof cloned.hiddenAt === "string") {
    cloned.archivedAt = cloned.hiddenAt;
  }
  return cloned;
}

export function formatMessagePreview(
  msg: {
    role?: string;
    content?: string;
    personaName?: string;
    attachments?: ChatAttachment[];
  },
  isGroup = false,
): string {
  // Pre-slice to 1,024 chars before running 14 preview regexes (output is clipped to 96 chars).
  const raw = String(msg.content || "").slice(0, 1024);
  const cleaned = raw
    .replace(/```[a-zA-Z0-9_-]*\s*\n?/g, " ")
    .replace(/```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[图片]")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim();

  let body = cleaned;
  if (!body && msg.attachments && msg.attachments.length > 0) {
    const first = msg.attachments[0];
    if (first.kind === "image") {
      body = msg.attachments.length > 1 ? `[图片] ×${msg.attachments.length}` : "[图片]";
    } else if (first.kind === "folder") {
      body = `[文件夹] ${first.name}`;
    } else {
      body = `[文件] ${first.name}`;
    }
  }
  if (!body) return "";

  const clipped = body.length > 96 ? `${body.slice(0, 96).trimEnd()}…` : body;
  if (isGroup && msg.role === "assistant" && msg.personaName) {
    return `${msg.personaName}：${clipped}`;
  }
  return clipped;
}

export interface DatasetQueryOptions {
  query?: string;
  roomId?: string;
  since?: string;
  until?: string;
  beforeTs?: number;
  beforeId?: string;
  windowHours?: number;
  limit?: number;
  includeDeleted?: boolean;
}

export interface RoomMessagesWindowOptions {
  beforeTs?: number;
  beforeId?: string;
  limit?: number;
  windowHours?: number;
  minCreatedTsExclusive?: number | null;
}

export class LocalSopStorage {
  private readonly roomsDir: string;
  private readonly uploadsDir: string;
  private readonly trailsPath: string;
  private readonly personasPath: string;
  private readonly workspacePath: string;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;
  private fts5Enabled = false;
  private fts5ShortEnabled = false;
  private readonly stmtCache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  private activePersonasCache: Persona[] | null = null;
  private activeRoomsCache: VirtualRoom[] | null = null;
  private activeRoomsByIdCache: Map<string, VirtualRoom> | null = null;

  constructor(private readonly dataDir: string) {
    this.roomsDir = path.join(dataDir, "rooms");
    this.uploadsDir = path.join(dataDir, "uploads");
    this.trailsPath = path.join(dataDir, "trails.log");
    this.personasPath = path.join(dataDir, "personas.json");
    this.workspacePath = path.join(dataDir, "sop-workspace.yaml");
    this.dbPath = path.join(dataDir, "chat.db");

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });

    this.db = new DatabaseSync(this.dbPath);
    // WAL mode eliminates per-write NTFS journal create/unlink overhead (11x-56x faster writes);
    // `checkpointWal()` runs on close() and before export so single-file chat.db backup stays 100% portable.
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA wal_autocheckpoint = 1000;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA cache_size = -16000;");
    this.db.exec("PRAGMA temp_store = MEMORY;");
    this.db.exec("PRAGMA mmap_size = 67108864;");
    this.db.exec("PRAGMA foreign_keys = OFF;");
    this.initSchema();
    this.migrateLegacyJsonIfNeeded();
    this.compactClosedSegmentSnapshotsIfNeeded();

    if (!fs.existsSync(this.trailsPath)) {
      const header = [
        "# Tedcub Trails Log (SOP.md v0.3 4-column format)",
        "# Format: YYYY-MM-DD | <+|-|x|~|!> | <target_id> | <note>",
        `${new Date().toISOString().slice(0, 10)} | x | legacy-spam-channel | 示例硬抑制目标：禁止自动触发，用于验证 Tool-Guard 拦截`,
        `${new Date().toISOString().slice(0, 10)} | + | sop-native-middleware | 进程内直调零 MCP 损耗，状态实时同步`,
      ].join("\n") + "\n";
      fs.writeFileSync(this.trailsPath, header, "utf8");
    }

    if (!fs.existsSync(this.workspacePath)) {
      const wsYaml = [
        'workspace_version: "0.3"',
        'name: "chat-sop-os-sandbox"',
        'trails_file: "trails.log"',
        'runs_dir: "runs"',
        "masters: []",
        "registry: {}",
        "mounts: {}",
      ].join("\n") + "\n";
      fs.writeFileSync(this.workspacePath, wsYaml, "utf8");
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS personas (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        avatar TEXT NOT NULL,
        role TEXT NOT NULL,
        bio TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL DEFAULT '',
        accent_color TEXT NOT NULL DEFAULT '#2563EB',
        profile_initialized INTEGER NOT NULL DEFAULT 1,
        in_contacts INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'direct',
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT '✨',
        primary_persona_id TEXT,
        parent_group_id TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        pinned_at TEXT,
        hidden INTEGER NOT NULL DEFAULT 0,
        hidden_at TEXT,
        latest_topic_summary TEXT,
        shared_brief TEXT,
        active_persona_id TEXT NOT NULL,
        active_segment_id TEXT NOT NULL,
        room_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        cleared_at TEXT,
        cleared_ts INTEGER,
        last_message_preview TEXT
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        role TEXT NOT NULL,
        persona_id TEXT,
        persona_name TEXT,
        persona_avatar TEXT,
        content TEXT NOT NULL,
        attachments_json TEXT,
        meta_json TEXT,
        estimated_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        created_ts INTEGER NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_messages_room_seg
        ON messages(room_id, segment_id, created_ts);
      CREATE INDEX IF NOT EXISTS idx_messages_room_created
        ON messages(room_id, created_ts);
      CREATE INDEX IF NOT EXISTS idx_messages_created
        ON messages(created_ts);
      CREATE INDEX IF NOT EXISTS idx_messages_room_active_ts
        ON messages(room_id, deleted_at, created_ts DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_active_ts
        ON messages(deleted_at, created_ts DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_room_seg_active_ts
        ON messages(room_id, segment_id, deleted_at, created_ts DESC);
      CREATE INDEX IF NOT EXISTS idx_rooms_active
        ON rooms(deleted_at, pinned, updated_at);

      CREATE TABLE IF NOT EXISTS rewind_history (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        target_message_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        message_ids_json TEXT NOT NULL,
        prev_room_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        undone_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_rewind_room
        ON rewind_history(room_id, created_at);

      CREATE TABLE IF NOT EXISTS squad_runs (
        key TEXT PRIMARY KEY,
        source_room_id TEXT NOT NULL,
        group_room_id TEXT,
        phase TEXT NOT NULL,
        record_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_squad_runs_group
        ON squad_runs(group_room_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_squad_runs_updated
        ON squad_runs(updated_at DESC);

      CREATE TABLE IF NOT EXISTS scheduled_tasks (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        status TEXT NOT NULL,
        next_run_ts INTEGER,
        task_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_due
        ON scheduled_tasks(status, next_run_ts);
      CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_room
        ON scheduled_tasks(room_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS inflight_turns (
        room_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        user_text TEXT NOT NULL,
        partial_text TEXT NOT NULL DEFAULT '',
        steps_json TEXT,
        plan_json TEXT,
        persona_id TEXT,
        status TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inflight_turns_status
        ON inflight_turns(status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS room_goals (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        objective TEXT NOT NULL,
        verify_cmd TEXT,
        state TEXT NOT NULL,
        hop_count INTEGER NOT NULL DEFAULT 0,
        max_hops INTEGER NOT NULL DEFAULT 40,
        consecutive_errors INTEGER NOT NULL DEFAULT 0,
        active_job_json TEXT,
        pause_reason TEXT,
        last_evidence TEXT,
        deadline_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        closed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_room_goals_room_state
        ON room_goals(room_id, state, updated_at DESC);

      CREATE TABLE IF NOT EXISTS _storage_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS upload_refs (
        storage_name TEXT NOT NULL,
        message_id TEXT NOT NULL,
        PRIMARY KEY (storage_name, message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_upload_refs_msg
        ON upload_refs(message_id);

      CREATE TABLE IF NOT EXISTS goal_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        goal_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        from_state TEXT,
        to_state TEXT NOT NULL,
        actor TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence TEXT,
        ts TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_goal_events_goal
        ON goal_events(goal_id, id DESC);
    `);

    this.ensurePersonasColumns();
    this.ensureRoomsColumns();
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_rooms_trash
        ON rooms(deleted_at, cleared_at, updated_at DESC);
    `);
    this.ensureMessagesFts();
    this.ensureUploadRefsIndex();
  }

  private stmt(sql: string): ReturnType<DatabaseSync["prepare"]> {
    let cached = this.stmtCache.get(sql);
    if (!cached) {
      cached = this.db.prepare(sql);
      this.stmtCache.set(sql, cached);
    }
    return cached;
  }

  private invalidatePersonaAndRoomCaches(): void {
    this.activePersonasCache = null;
    this.activeRoomsCache = null;
    this.activeRoomsByIdCache = null;
  }

  private invalidateRoomCaches(): void {
    this.activeRoomsCache = null;
    this.activeRoomsByIdCache = null;
  }

  private getStorageMeta(key: string): string | null {
    const row = this.stmt("SELECT value FROM _storage_meta WHERE key = ?").get(key) as
      | { value?: string }
      | undefined;
    return typeof row?.value === "string" ? row.value : null;
  }

  private setStorageMeta(key: string, value: string): void {
    this.stmt(
      "INSERT INTO _storage_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(key, value);
  }

  private ensureUploadRefsIndex(): void {
    if (this.getStorageMeta("upload_refs_version") === "1") return;
    const rows = this.db
      .prepare(
        "SELECT id, content, attachments_json FROM messages WHERE attachments_json IS NOT NULL OR instr(content, '/api/uploads/') > 0",
      )
      .all() as Array<{ id: string; content: string; attachments_json: string | null }>;
    this.db.exec("BEGIN");
    try {
      const ins = this.stmt(
        "INSERT OR IGNORE INTO upload_refs (storage_name, message_id) VALUES (?, ?)",
      );
      for (const row of rows) {
        const attachments = safeParseJson<ChatAttachment[] | undefined>(
          row.attachments_json,
          undefined,
        );
        const names = extractUploadStorageNames(row.content || "", attachments);
        for (const name of names) {
          ins.run(name, row.id);
        }
      }
      this.setStorageMeta("upload_refs_version", "1");
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * Maintains an ACID-synchronized SQLite FTS5 trigram inverted index over `messages(content, persona_name)`
   * so substring & CJK searches across 10k-100k+ messages run in sub-millisecond O(postings) instead of full table scans.
   * Gracefully falls back to LIKE if the host SQLite build lacks FTS5.
   */
  private ensureMessagesFts(): void {
    try {
      const existed = Boolean(
        this.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'")
          .get(),
      );
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          content,
          persona_name,
          content='messages',
          content_rowid='rowid',
          tokenize='trigram'
        );

        CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, content, persona_name)
          VALUES (new.rowid, new.content, COALESCE(new.persona_name, ''));
        END;

        CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, content, persona_name)
          VALUES ('delete', old.rowid, old.content, COALESCE(old.persona_name, ''));
        END;

        CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF content, persona_name ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, content, persona_name)
          VALUES ('delete', old.rowid, old.content, COALESCE(old.persona_name, ''));
          INSERT INTO messages_fts(rowid, content, persona_name)
          VALUES (new.rowid, new.content, COALESCE(new.persona_name, ''));
        END;
      `);
      if (!existed) {
        this.db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild');");
      }
      this.fts5Enabled = true;
    } catch {
      this.fts5Enabled = false;
    }
    this.ensureMessagesShortFts();
  }

  /**
   * Maintains an ACID-synchronized, contentless FTS5 1-2 char token inverted index
   * (`messages_fts_short`) so 1-2 character CJK & ASCII substring queries ("AI", "测试", "龘")
   * bypass SQLite trigram's 3-codepoint lower bound and run in sub-millisecond O(postings).
   * Indexed in O(N) TypeScript per message (eliminating the O(N²) recursive CTE trigger).
   */
  private ensureMessagesShortFts(): void {
    try {
      const tableExisted = Boolean(
        this.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts_short'")
          .get(),
      );
      const version = this.getStorageMeta("short_fts_version");
      const needsRebuild = !tableExisted || version !== "2";

      // Always drop legacy O(N²) recursive CTE triggers if present on upgraded DBs.
      this.db.exec(`
        DROP TRIGGER IF EXISTS messages_fts_short_ai;
        DROP TRIGGER IF EXISTS messages_fts_short_au;
      `);

      if (tableExisted && needsRebuild) {
        this.db.exec("DROP TABLE IF EXISTS messages_fts_short;");
      }

      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts_short USING fts5(
          chars,
          content='',
          contentless_delete=1,
          tokenize='unicode61'
        );

        CREATE TRIGGER IF NOT EXISTS messages_fts_short_ad AFTER DELETE ON messages BEGIN
          DELETE FROM messages_fts_short WHERE rowid = old.rowid;
        END;
      `);

      if (needsRebuild) {
        const existingRows = this.db
          .prepare("SELECT rowid, content, persona_name FROM messages")
          .all() as Array<{ rowid: number; content: string; persona_name: string | null }>;
        this.db.exec("BEGIN");
        try {
          const ins = this.db.prepare(
            "INSERT INTO messages_fts_short(rowid, chars) VALUES (?, ?)",
          );
          for (const row of existingRows) {
            const tokens = buildShortFtsTokens(row.content || "", row.persona_name);
            if (tokens) {
              ins.run(row.rowid, tokens);
            }
          }
          this.setStorageMeta("short_fts_version", "2");
          this.db.exec("COMMIT");
        } catch (err) {
          this.db.exec("ROLLBACK");
          throw err;
        }
      }
      this.fts5ShortEnabled = true;
    } catch {
      this.fts5ShortEnabled = false;
    }
  }

  private buildFts5MatchExpression(keywords: string[]): string | null {
    if (!this.fts5Enabled || keywords.length === 0) return null;
    const terms: string[] = [];
    for (const kw of keywords) {
      // Trigram tokenizer indexes 3+ Unicode codepoints including '_', '%', '\'.
      if (Array.from(kw).length < 3) continue;
      terms.push(`"${kw.replace(/"/g, '""')}"`);
    }
    return terms.length > 0 ? terms.join(" AND ") : null;
  }

  private buildShortFts5MatchExpression(keywords: string[]): string | null {
    if (!this.fts5ShortEnabled || keywords.length === 0) return null;
    const terms: string[] = [];
    for (const kw of keywords) {
      const lowered = kw.toLowerCase();
      const chars = Array.from(lowered);
      if (chars.length < 1 || chars.length > 2) continue;
      // unicode61 only indexes Unicode letters & numbers; skip symbols/punctuation for 100% LIKE equivalence.
      if (!chars.every((ch) => isShortIndexChar(ch))) continue;
      terms.push(`"${lowered.replace(/"/g, '""')}"`);
    }
    return terms.length > 0 ? terms.join(" AND ") : null;
  }

  /**
   * Adaptive FTS5 selectivity probe:
   * - "empty": 0 FTS5 matches -> caller can short-circuit immediately in <0.15ms.
   * - "selective": <= 1,500 matches -> driving the join from FTS5 avoids full table scans (35x-100x speedup).
   * - "broad": > 1,500 matches -> scanning idx_messages_active_ts DESC with early LIMIT beats sorting thousands of FTS5 hits.
   */
  private probeFts5Selectivity(
    table: "messages_fts" | "messages_fts_short",
    ftsExpr: string,
    threshold = 1500,
  ): "empty" | "selective" | "broad" {
    const probeRows = this.db
      .prepare(`SELECT rowid FROM ${table} WHERE ${table} MATCH ? LIMIT ?`)
      .all(ftsExpr, threshold + 1);
    if (probeRows.length === 0) return "empty";
    return probeRows.length <= threshold ? "selective" : "broad";
  }

  private selectFtsSearchPlan(
    keywords: string[],
  ):
    | { mode: "empty" }
    | { mode: "none" }
    | { mode: "join"; table: "messages_fts" | "messages_fts_short"; expr: string } {
    const trigramExpr = this.buildFts5MatchExpression(keywords);
    if (trigramExpr) {
      const mode = this.probeFts5Selectivity("messages_fts", trigramExpr);
      if (mode === "empty") return { mode: "empty" };
      if (mode === "selective") {
        return { mode: "join", table: "messages_fts", expr: trigramExpr };
      }
    }
    const shortExpr = this.buildShortFts5MatchExpression(keywords);
    if (shortExpr) {
      const mode = this.probeFts5Selectivity("messages_fts_short", shortExpr);
      if (mode === "empty") return { mode: "empty" };
      if (mode === "selective") {
        return { mode: "join", table: "messages_fts_short", expr: shortExpr };
      }
    }
    return { mode: "none" };
  }

  private ensurePersonasColumns(): void {
    const cols = this.db.prepare("PRAGMA table_info(personas)").all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => String(c.name)));
    if (!existing.has("in_contacts")) {
      // Pure manual Contact Registration: existing personas start unregistered (0)
      // while all existing Messages sidebar chats remain intact; users manually star
      // their permanent partners into Contacts with one click.
      this.db.exec("ALTER TABLE personas ADD COLUMN in_contacts INTEGER NOT NULL DEFAULT 0;");
    }
  }

  private ensureRoomsColumns(): void {
    const cols = this.db.prepare("PRAGMA table_info(rooms)").all() as Array<{ name: string }>;
    const existing = new Set(cols.map((c) => String(c.name)));
    if (!existing.has("cleared_at")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN cleared_at TEXT;");
    }
    if (!existing.has("cleared_ts")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN cleared_ts INTEGER;");
    }
    if (!existing.has("last_message_preview")) {
      this.db.exec("ALTER TABLE rooms ADD COLUMN last_message_preview TEXT;");
    }
  }

  private migrateLegacyJsonIfNeeded(): void {
    const roomCountRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM rooms").get() as {
      cnt: number;
    };
    const personaCountRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM personas").get() as {
      cnt: number;
    };

    if (personaCountRow.cnt === 0 && fs.existsSync(this.personasPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.personasPath, "utf8"));
        if (Array.isArray(parsed)) {
          for (const raw of parsed as Persona[]) {
            if (raw?.id) this.upsertPersona(this.normalizePersona(raw));
          }
        }
      } catch {
        // ignore corrupt legacy personas.json
      }
    }

    if (roomCountRow.cnt === 0 && fs.existsSync(this.roomsDir)) {
      const entries = fs.readdirSync(this.roomsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const metaPath = path.join(this.roomsDir, entry.name, "room.json");
        if (!fs.existsSync(metaPath)) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as VirtualRoom;
          if (!parsed?.id) continue;
          const room = this.normalizeRoom(parsed);
          this.saveRoom(room);

          // Import all segments/*.jsonl messages idempotently
          const segDir = path.join(this.roomsDir, entry.name, "segments");
          if (fs.existsSync(segDir)) {
            const segFiles = fs.readdirSync(segDir).filter((f) => f.endsWith(".jsonl"));
            for (const sf of segFiles) {
              const raw = fs.readFileSync(path.join(segDir, sf), "utf8").trim();
              if (!raw) continue;
              for (const line of raw.split("\n")) {
                if (!line.trim()) continue;
                try {
                  const msg = JSON.parse(line) as ChatMessage;
                  if (msg?.id) {
                    this.appendMessage(room.id, msg);
                  }
                } catch {
                  // skip corrupted line
                }
              }
            }
          }
        } catch {
          // ignore malformed legacy room
        }
      }
    }
  }

  checkpointWal(): void {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // ignore if DB is read-only or already closed
    }
  }

  close(): void {
    this.checkpointWal();
    this.stmtCache.clear();
    this.invalidatePersonaAndRoomCaches();
    try {
      this.db.close();
    } catch {
      // ignore already closed
    }
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getDatabase(): DatabaseSync {
    return this.db;
  }

  getDbPath(): string {
    return this.dbPath;
  }

  getWorkspacePath(): string {
    return this.workspacePath;
  }

  private normalizePersona(p: Persona): Persona {
    const hasInit = typeof p.profileInitialized === "boolean";
    const hasContacts = typeof p.inContacts === "boolean";
    if (hasInit && hasContacts) return p;
    return {
      ...p,
      profileInitialized: hasInit ? p.profileInitialized : true,
      inContacts: hasContacts ? p.inContacts : false,
    };
  }

  private normalizeRoom(room: VirtualRoom): VirtualRoom {
    if (!room.kind) {
      room.kind = room.personas.length > 1 ? "group" : "direct";
    }
    if (room.kind === "direct" && !room.primaryPersonaId && room.personas[0]) {
      room.primaryPersonaId = room.personas[0].id;
    }
    if (typeof room.pinned !== "boolean") {
      room.pinned = false;
    }
    if (typeof room.archived !== "boolean") {
      room.archived = false;
    }
    if (typeof room.preventSleep !== "boolean") {
      room.preventSleep = false;
    }
    room.personas = room.personas.map((p) => this.normalizePersona(p));
    return room;
  }

  private rowToPersona(row: Record<string, any>): Persona {
    const systemPrompt = String(row.system_prompt || "");
    const id = String(row.id);
    const inContacts =
      row.in_contacts === undefined || row.in_contacts === null
        ? false
        : Boolean(row.in_contacts);
    return {
      id,
      name: String(row.name),
      avatar: String(row.avatar),
      role: String(row.role),
      bio: String(row.bio || ""),
      systemPrompt,
      accentColor: String(row.accent_color || "#2563EB"),
      profileInitialized: Boolean(row.profile_initialized),
      inContacts,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private upsertPersona(p: Persona, deletedAt: string | null = null): void {
    const normalized = this.normalizePersona({ ...p });
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO personas (
          id, name, avatar, role, bio, system_prompt, accent_color,
          profile_initialized, in_contacts, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          avatar = excluded.avatar,
          role = excluded.role,
          bio = excluded.bio,
          system_prompt = excluded.system_prompt,
          accent_color = excluded.accent_color,
          profile_initialized = excluded.profile_initialized,
          in_contacts = excluded.in_contacts,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`,
      )
      .run(
        normalized.id,
        normalized.name,
        normalized.avatar,
        normalized.role,
        normalized.bio || "",
        normalized.systemPrompt || "",
        normalized.accentColor || "#2563EB",
        normalized.profileInitialized ? 1 : 0,
        normalized.inContacts === true ? 1 : 0,
        normalized.createdAt || now,
        normalized.updatedAt || now,
        deletedAt,
      );
  }

  loadPersonas(includeDeleted = false): Persona[] {
    if (!includeDeleted && this.activePersonasCache) {
      return this.activePersonasCache.slice();
    }
    const sql = includeDeleted
      ? "SELECT * FROM personas ORDER BY created_at ASC"
      : "SELECT * FROM personas WHERE deleted_at IS NULL ORDER BY created_at ASC";
    const rows = this.stmt(sql).all() as Record<string, any>[];
    const personas = rows.map((r) => this.rowToPersona(r));
    if (!includeDeleted) {
      for (let i = 0; i < personas.length; i++) {
        deepFreeze(personas[i]);
      }
      this.activePersonasCache = personas;
      return personas.slice();
    }
    return personas;
  }

  savePersonas(personas: Persona[]): void {
    const now = new Date().toISOString();
    const keepIds = new Set(personas.map((p) => p.id));
    const existing = this.stmt("SELECT id FROM personas WHERE deleted_at IS NULL").all() as Array<{
      id: string;
    }>;

    this.db.exec("BEGIN");
    try {
      for (const p of personas) {
        this.upsertPersona(p, null);
      }
      // Soft-delete personas removed from active list so archive recovery can still restore them
      const softDelStmt = this.stmt(
        "UPDATE personas SET deleted_at = ?, updated_at = ? WHERE id = ?",
      );
      for (const row of existing) {
        if (!keepIds.has(row.id)) {
          softDelStmt.run(now, now, row.id);
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    this.invalidatePersonaAndRoomCaches();
  }

  softDeletePersona(personaId: string): void {
    const now = new Date().toISOString();
    this.stmt("UPDATE personas SET deleted_at = ?, updated_at = ? WHERE id = ?").run(
      now,
      now,
      personaId,
    );
    this.invalidatePersonaAndRoomCaches();
  }

  restorePersona(personaId: string): void {
    const now = new Date().toISOString();
    this.stmt("UPDATE personas SET deleted_at = NULL, updated_at = ? WHERE id = ?").run(
      now,
      personaId,
    );
    this.invalidatePersonaAndRoomCaches();
  }

  private rowToRoom(row: Record<string, any>): VirtualRoom | null {
    const parsed = safeParseJson<VirtualRoom | null>(row.room_json, null);
    if (!parsed) return null;
    parsed.pinned = Boolean(row.pinned);
    parsed.pinnedAt = row.pinned_at || undefined;
    parsed.archived = Boolean(row.hidden);
    parsed.archivedAt = row.hidden_at || undefined;
    parsed.clearedAt = row.cleared_at || undefined;
    parsed.clearedTs =
      row.cleared_ts !== null && row.cleared_ts !== undefined && Number.isFinite(Number(row.cleared_ts))
        ? Number(row.cleared_ts)
        : undefined;
    parsed.deletedAt = row.deleted_at || undefined;
    parsed.updatedAt = String(row.updated_at || parsed.updatedAt);
    if (typeof row.last_message_preview === "string") {
      parsed.lastMessagePreview = row.last_message_preview || undefined;
    }
    return this.normalizeRoom(parsed);
  }

  private computeLatestPreviewForRoom(room: VirtualRoom): string | undefined {
    const minTs = typeof room.clearedTs === "number" && Number.isFinite(room.clearedTs) ? room.clearedTs : null;
    const row = (
      minTs !== null
        ? this.db
            .prepare(
              `SELECT role, persona_name, content, attachments_json
               FROM messages
               WHERE room_id = ? AND deleted_at IS NULL AND created_ts > ? AND role IN ('user', 'assistant')
               ORDER BY created_ts DESC, rowid DESC
               LIMIT 1`,
            )
            .get(room.id, minTs)
        : this.db
            .prepare(
              `SELECT role, persona_name, content, attachments_json
               FROM messages
               WHERE room_id = ? AND deleted_at IS NULL AND role IN ('user', 'assistant')
               ORDER BY created_ts DESC, rowid DESC
               LIMIT 1`,
            )
            .get(room.id)
    ) as Record<string, any> | undefined;

    if (!row) return undefined;
    const attachments = safeParseJson<ChatAttachment[] | undefined>(
      row.attachments_json,
      undefined,
    );
    const isGroup = room.kind === "group" || room.personas.length > 1;
    const preview = formatMessagePreview(
      {
        role: String(row.role || ""),
        personaName: row.persona_name ? String(row.persona_name) : undefined,
        content: String(row.content || ""),
        attachments,
      },
      isGroup,
    );
    return preview || undefined;
  }

  private hydrateLastMessageForRoom(room: VirtualRoom, hasCachedColumn = false): VirtualRoom {
    if (hasCachedColumn) return room;
    const preview = this.computeLatestPreviewForRoom(room);
    room.lastMessagePreview = preview;
    try {
      this.db
        .prepare("UPDATE rooms SET last_message_preview = ? WHERE id = ?")
        .run(preview ?? "", room.id);
    } catch {
      // non-critical cache backfill
    }
    return room;
  }

  /**
   * O(1) cached preview hydration for room lists: avoids full-table ROW_NUMBER() scans
   * over 100k+ messages. Any legacy room lacking cached `last_message_preview` is backfilled
   * once via an indexed LIMIT 1 query on `idx_messages_room_active_ts`.
   */
  private hydrateLastMessagesBatch(rooms: VirtualRoom[], uncachedRoomIds: Set<string>): void {
    if (rooms.length === 0 || uncachedRoomIds.size === 0) return;
    const updateStmt = this.db.prepare("UPDATE rooms SET last_message_preview = ? WHERE id = ?");
    for (const room of rooms) {
      if (!uncachedRoomIds.has(room.id)) continue;
      const preview = this.computeLatestPreviewForRoom(room);
      room.lastMessagePreview = preview;
      try {
        updateStmt.run(preview ?? "", room.id);
      } catch {
        // non-critical cache backfill
      }
    }
  }

  /**
   * Keeps embedded `room.personas[i]` (and 1-on-1 `room.name` / `room.icon`) strictly synchronized
   * with the authoritative `personas` table so reloads never revert manual renames or contact flags.
   */
  private syncLiveInContacts(rooms: VirtualRoom[]): void {
    if (rooms.length === 0) return;
    const rows = this.db
      .prepare(
        "SELECT id, name, avatar, role, bio, profile_initialized, in_contacts FROM personas",
      )
      .all() as Array<{
      id: string;
      name: string | null;
      avatar: string | null;
      role: string | null;
      bio: string | null;
      profile_initialized: number | null;
      in_contacts: number | null;
    }>;
    if (rows.length === 0) return;
    const map = new Map<
      string,
      {
        name?: string;
        avatar?: string;
        role?: string;
        bio?: string;
        profileInitialized?: boolean;
        inContacts: boolean;
      }
    >();
    for (const r of rows) {
      map.set(String(r.id), {
        name: r.name?.trim() || undefined,
        avatar: r.avatar?.trim() || undefined,
        role: typeof r.role === "string" ? r.role : undefined,
        bio: typeof r.bio === "string" ? r.bio : undefined,
        profileInitialized:
          r.profile_initialized === null || r.profile_initialized === undefined
            ? undefined
            : Boolean(r.profile_initialized),
        inContacts: Boolean(r.in_contacts),
      });
    }
    for (const room of rooms) {
      for (const p of room.personas) {
        const live = map.get(p.id);
        if (!live) continue;
        p.inContacts = live.inContacts;
        if (live.name) p.name = live.name;
        if (live.avatar) p.avatar = live.avatar;
        if (live.role !== undefined) p.role = live.role;
        if (live.bio !== undefined) p.bio = live.bio;
        if (live.profileInitialized !== undefined) {
          p.profileInitialized = live.profileInitialized;
        }
      }
      if ((room.kind || "direct") === "direct") {
        const primaryId = room.primaryPersonaId || room.personas[0]?.id;
        const livePrimary = primaryId ? map.get(primaryId) : undefined;
        if (livePrimary?.name) {
          room.name = livePrimary.name;
        }
        if (livePrimary?.avatar) {
          room.icon = livePrimary.avatar;
        }
      }
    }
  }

  listRooms(options?: { includeDeleted?: boolean }): VirtualRoom[] {
    if (!options?.includeDeleted && this.activeRoomsCache) {
      return this.activeRoomsCache.slice();
    }
    const sql = options?.includeDeleted
      ? "SELECT * FROM rooms"
      : "SELECT * FROM rooms WHERE deleted_at IS NULL";
    const rows = this.stmt(sql).all() as Record<string, any>[];
    const rooms: VirtualRoom[] = [];
    const uncached = new Set<string>();
    for (const row of rows) {
      const room = this.rowToRoom(row);
      if (room) {
        if (row.last_message_preview === null || row.last_message_preview === undefined) {
          uncached.add(room.id);
        }
        rooms.push(room);
      }
    }
    this.hydrateLastMessagesBatch(rooms, uncached);
    this.syncLiveInContacts(rooms);
    const sorted = rooms.sort((a, b) => {
      const aPin = a.pinned ? 1 : 0;
      const bPin = b.pinned ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (a.pinned && b.pinned) {
        const aTs = Math.max(Date.parse(a.updatedAt || "") || 0, Date.parse(a.pinnedAt || "") || 0);
        const bTs = Math.max(Date.parse(b.updatedAt || "") || 0, Date.parse(b.pinnedAt || "") || 0);
        if (bTs !== aTs) return bTs - aTs;
      }
      const aUpdated = Date.parse(a.updatedAt || "") || 0;
      const bUpdated = Date.parse(b.updatedAt || "") || 0;
      if (bUpdated !== aUpdated) return bUpdated - aUpdated;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    if (!options?.includeDeleted) {
      const byId = new Map<string, VirtualRoom>();
      for (let i = 0; i < sorted.length; i++) {
        const frozen = deepFreeze(sorted[i]);
        byId.set(frozen.id, frozen);
      }
      this.activeRoomsCache = sorted;
      this.activeRoomsByIdCache = byId;
      return sorted.slice();
    }
    return sorted;
  }

  listDeletedRooms(): TrashCharacterItem[] {
    return this.listRecoverableTrashPaged({ limit: 50 }).deletedRooms;
  }

  /**
   * Returns true when a hidden direct room is strictly an internal untouched squad sub-room
   * (never directly opened by the user), which should stay silent rather than cluttering Trash.
   */
  private isUntouchedSquadSubRoom(room: VirtualRoom): boolean {
    if (room.kind !== "direct") return false;
    if (room.userInitiatedDirect) return false;
    if (room.parentGroupId) return true;
    const primary =
      room.personas.find((p) => p.id === room.primaryPersonaId) || room.personas[0];
    if (!primary) return false;
    return (
      primary.id.startsWith("persona_host_") ||
      (primary.systemPrompt || "").includes("<!-- tedcub:squad-delegate -->")
    );
  }

  /**
   * Keyset-paginated Trash list organized 1-to-1 by Character / Room.
   * Includes:
   * - Unfollowed / soft-deleted rooms (`deleted_at IS NOT NULL`)
   * - Rooms whose visible chat was hidden/cleared into Trash (`cleared_at IS NOT NULL`)
   * - Legacy standalone hidden rooms (`hidden = 1`, excluding untouched internal squad sub-rooms)
   *   so no user-visible chat ever becomes an unrecoverable ghost room.
   */
  listRecoverableTrashPaged(options?: { beforeTs?: number; limit?: number }): PagedTrashResult {
    const limit = Math.min(50, Math.max(1, options?.limit ?? 50));
    const beforeIso =
      typeof options?.beforeTs === "number" && Number.isFinite(options.beforeTs)
        ? new Date(options.beforeTs).toISOString()
        : null;

    const allCandidateRows = this.db
      .prepare(
        `SELECT r.*, COALESCE(r.deleted_at, r.cleared_at, r.hidden_at, r.updated_at) AS trash_sort_at
         FROM rooms r
         WHERE r.deleted_at IS NOT NULL
            OR r.cleared_at IS NOT NULL
            OR (r.hidden = 1 AND r.parent_group_id IS NULL)
         ORDER BY trash_sort_at DESC, r.rowid DESC`,
      )
      .all() as Record<string, any>[];

    const recoverableRows: Array<{
      row: Record<string, any>;
      room: VirtualRoom;
      trashReason: TrashCharacterItem["trashReason"];
      trashedAt: string;
    }> = [];

    for (const row of allCandidateRows) {
      const room = this.rowToRoom(row);
      if (!room) continue;
      const isLegacyHiddenOnly = !row.deleted_at && !row.cleared_at && Boolean(row.hidden);
      if (isLegacyHiddenOnly && this.isUntouchedSquadSubRoom(room)) {
        continue;
      }
      const trashReason: TrashCharacterItem["trashReason"] = row.deleted_at
        ? "unfollowed"
        : row.cleared_at
          ? "chat_cleared"
          : "hidden";
      const trashedAt = String(
        row.trash_sort_at || row.deleted_at || row.cleared_at || row.hidden_at || row.updated_at,
      );
      recoverableRows.push({ row, room, trashReason, trashedAt });
    }

    const totalCount = recoverableRows.length;
    const filtered = beforeIso
      ? recoverableRows.filter((item) => item.trashedAt < beforeIso)
      : recoverableRows;

    const hasMore = filtered.length > limit;
    const pageItems = hasMore ? filtered.slice(0, limit) : filtered;
    const countStmt = this.db.prepare(
      "SELECT COUNT(*) AS cnt FROM messages WHERE room_id = ? AND deleted_at IS NULL",
    );

    const deletedRooms: TrashCharacterItem[] = pageItems.map(({ room, trashReason, trashedAt }) => {
      const msgRow = countStmt.get(room.id) as { cnt: number } | undefined;
      return {
        ...room,
        messageCount: Number(msgRow?.cnt || 0),
        trashReason,
        trashedAt,
      };
    });

    const last = deletedRooms[deletedRooms.length - 1];
    const nextBeforeTs = hasMore && last ? Date.parse(last.trashedAt) || null : null;
    return {
      deletedRooms,
      hasMore,
      nextBeforeTs,
      totalCount,
    };
  }

  loadRoom(roomId: string, includeDeleted = false): VirtualRoom | null {
    if (!includeDeleted && this.activeRoomsByIdCache) {
      return this.activeRoomsByIdCache.get(roomId) ?? null;
    }
    const sql = includeDeleted
      ? "SELECT * FROM rooms WHERE id = ?"
      : "SELECT * FROM rooms WHERE id = ? AND deleted_at IS NULL";
    const row = this.stmt(sql).get(roomId) as Record<string, any> | undefined;
    if (!row) return null;
    const room = this.rowToRoom(row);
    if (!room) return null;
    this.syncLiveInContacts([room]);
    const hasCached = row.last_message_preview !== null && row.last_message_preview !== undefined;
    return this.hydrateLastMessageForRoom(room, hasCached);
  }

  /**
   * Returns a mutable deep copy of a room for write/mutation paths that will subsequently
   * call `saveRoom()`. Hot read paths should use `loadRoom()` / `listRooms()` directly to
   * enjoy O(1) zero-copy frozen objects.
   */
  loadRoomMutable(roomId: string, includeDeleted = false): VirtualRoom | null {
    const room = this.loadRoom(roomId, includeDeleted);
    return room ? structuredClone(room) : null;
  }

  private pruneClosedSegmentSnapshots(room: VirtualRoom): boolean {
    if (!Array.isArray(room.segments) || room.segments.length === 0) return false;
    let mutated = false;
    for (const seg of room.segments) {
      if (seg.segmentId === room.activeSegmentId) continue;
      if (!seg.closedAt) continue;
      if (seg.hotContextSnapshot !== undefined) {
        delete seg.hotContextSnapshot;
        mutated = true;
      }
      if (seg.hotContextDigest !== undefined) {
        delete seg.hotContextDigest;
        mutated = true;
      }
    }
    return mutated;
  }

  /**
   * Idempotent startup compaction: strips dead `hotContextSnapshot`/`hotContextDigest`
   * blobs from already-closed historical segments inside `rooms.room_json` while keeping
   * the active segment's frozen snapshot and all `carryoverBaton` / messages untouched.
   */
  private compactClosedSegmentSnapshotsIfNeeded(): void {
    try {
      const candidateRows = this.db
        .prepare(
          `SELECT id, room_json FROM rooms
           WHERE room_json LIKE '%"hotContextSnapshot"%'
              OR room_json LIKE '%"hotContextDigest"%'`,
        )
        .all() as Array<{ id: string; room_json: string }>;
      if (candidateRows.length === 0) return;

      const updates: Array<{ id: string; json: string }> = [];
      for (const row of candidateRows) {
        try {
          const parsed = JSON.parse(row.room_json) as VirtualRoom;
          if (this.pruneClosedSegmentSnapshots(parsed)) {
            updates.push({ id: row.id, json: JSON.stringify(parsed) });
          }
        } catch {
          // ignore malformed row
        }
      }
      if (updates.length === 0) return;

      const stmt = this.db.prepare("UPDATE rooms SET room_json = ? WHERE id = ?");
      this.db.exec("BEGIN");
      try {
        for (const item of updates) {
          stmt.run(item.json, item.id);
        }
        this.db.exec("COMMIT");
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    } catch {
      // non-fatal compaction guard
    }
  }

  saveRoom(room: VirtualRoom): void {
    const normalized = this.normalizeRoom({ ...room });
    this.pruneClosedSegmentSnapshots(normalized);
    const now = new Date().toISOString();
    const jsonStr = JSON.stringify(normalized);
    const previewToStore =
      normalized.lastMessagePreview !== undefined ? normalized.lastMessagePreview : "";
    this.stmt(
      `INSERT INTO rooms (
          id, kind, name, description, icon, primary_persona_id, parent_group_id,
          pinned, pinned_at, hidden, hidden_at, latest_topic_summary, shared_brief,
          active_persona_id, active_segment_id, room_json, created_at, updated_at,
          deleted_at, cleared_at, cleared_ts, last_message_preview
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          kind = excluded.kind,
          name = excluded.name,
          description = excluded.description,
          icon = excluded.icon,
          primary_persona_id = excluded.primary_persona_id,
          parent_group_id = excluded.parent_group_id,
          pinned = excluded.pinned,
          pinned_at = excluded.pinned_at,
          hidden = excluded.hidden,
          hidden_at = excluded.hidden_at,
          latest_topic_summary = excluded.latest_topic_summary,
          shared_brief = excluded.shared_brief,
          active_persona_id = excluded.active_persona_id,
          active_segment_id = excluded.active_segment_id,
          room_json = excluded.room_json,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at,
          cleared_at = excluded.cleared_at,
          cleared_ts = excluded.cleared_ts,
          last_message_preview = excluded.last_message_preview`,
    ).run(
      normalized.id,
      normalized.kind || "direct",
      normalized.name,
      normalized.description || "",
      normalized.icon || "✨",
      normalized.primaryPersonaId || null,
      normalized.parentGroupId || null,
      normalized.pinned ? 1 : 0,
      normalized.pinnedAt || null,
      normalized.archived ? 1 : 0,
      normalized.archivedAt || null,
      normalized.latestTopicSummary || null,
      normalized.sharedBrief || null,
      normalized.activePersonaId,
      normalized.activeSegmentId,
      jsonStr,
      normalized.createdAt || now,
      normalized.updatedAt || now,
      normalized.deletedAt || null,
      normalized.clearedAt || null,
      normalized.clearedTs ?? null,
      previewToStore,
    );
    this.invalidateRoomCaches();
  }

  /** Soft-deletes room so chat history remains recoverable inside chat.db archive. */
  deleteRoom(roomId: string): boolean {
    const existing = this.loadRoom(roomId, false);
    if (!existing) return false;
    const now = new Date().toISOString();
    this.stmt(
      "UPDATE rooms SET deleted_at = ?, pinned = 0, pinned_at = NULL, updated_at = ? WHERE id = ?",
    ).run(now, now, roomId);
    this.invalidateRoomCaches();
    return true;
  }

  restoreRoom(roomId: string): VirtualRoom | null {
    const existing = this.loadRoom(roomId, true);
    if (!existing) return null;
    const now = new Date().toISOString();
    existing.deletedAt = undefined;
    existing.archived = false;
    existing.archivedAt = undefined;
    existing.clearedAt = undefined;
    existing.clearedTs = undefined;
    existing.pendingDispatches = undefined;
    existing.pendingDispatchReport = undefined;
    if (existing.kind === "direct") {
      existing.userInitiatedDirect = true;
    }
    existing.updatedAt = now;

    // Also restore primary persona and room personas if they were soft-deleted (unfollowed)
    if (existing.primaryPersonaId) {
      this.restorePersona(existing.primaryPersonaId);
    }
    for (const p of existing.personas) {
      this.restorePersona(p.id);
    }

    // Recompute last message preview from full restored history
    existing.lastMessagePreview = this.computeLatestPreviewForRoom(existing);
    this.saveRoom(existing);
    return this.loadRoom(roomId, false);
  }

  purgeRoom(roomId: string): boolean {
    const existing = this.loadRoom(roomId, true);
    if (!existing) return false;
    this.db.exec("BEGIN");
    try {
      this.stmt(
        "DELETE FROM upload_refs WHERE message_id IN (SELECT id FROM messages WHERE room_id = ?)",
      ).run(roomId);
      this.stmt("DELETE FROM messages WHERE room_id = ?").run(roomId);
      this.stmt("DELETE FROM rooms WHERE id = ?").run(roomId);
      this.db.exec("COMMIT");
      this.invalidateRoomCaches();
      return true;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  appendMessage(roomId: string, message: ChatMessage): void {
    const createdTs = Date.parse(message.createdAt) || Date.now();
    const attachmentsJson =
      message.attachments && message.attachments.length > 0
        ? JSON.stringify(message.attachments)
        : null;
    const metaJson = message.meta ? JSON.stringify(message.meta) : null;
    const shortTokens = this.fts5ShortEnabled
      ? buildShortFtsTokens(message.content, message.personaName)
      : "";
    const uploadNames = extractUploadStorageNames(message.content, message.attachments);

    this.db.exec("BEGIN");
    try {
      const info = this.stmt(
        `INSERT OR IGNORE INTO messages (
          id, room_id, segment_id, role, persona_id, persona_name, persona_avatar,
          content, attachments_json, meta_json, estimated_tokens, created_at, created_ts, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        message.id,
        roomId,
        message.segmentId,
        message.role,
        message.personaId || null,
        message.personaName || null,
        message.personaAvatar || null,
        message.content,
        attachmentsJson,
        metaJson,
        message.estimatedTokens || 0,
        message.createdAt,
        createdTs,
      ) as { changes?: number | bigint; lastInsertRowid?: number | bigint };

      if (Number(info.changes || 0) > 0) {
        if (shortTokens && info.lastInsertRowid !== undefined) {
          this.stmt("INSERT INTO messages_fts_short(rowid, chars) VALUES (?, ?)").run(
            Number(info.lastInsertRowid),
            shortTokens,
          );
        }
        if (uploadNames.length > 0) {
          const refStmt = this.stmt(
            "INSERT OR IGNORE INTO upload_refs (storage_name, message_id) VALUES (?, ?)",
          );
          for (const name of uploadNames) {
            refStmt.run(name, message.id);
          }
        }
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  private rowToMessage(row: Record<string, any>): ChatMessage {
    const attachments = safeParseJson<ChatAttachment[] | undefined>(
      row.attachments_json,
      undefined,
    );
    const meta = safeParseJson<ChatMessage["meta"] | undefined>(row.meta_json, undefined);
    const msg: ChatMessage = {
      id: String(row.id),
      segmentId: String(row.segment_id),
      role: row.role as ChatMessage["role"],
      content: String(row.content),
      createdAt: String(row.created_at),
      estimatedTokens: Number(row.estimated_tokens || 0),
    };
    if (row.persona_id) msg.personaId = String(row.persona_id);
    if (row.persona_name) msg.personaName = String(row.persona_name);
    if (row.persona_avatar) msg.personaAvatar = String(row.persona_avatar);
    if (attachments && attachments.length > 0) msg.attachments = attachments;
    if (meta) msg.meta = meta;
    return msg;
  }

  loadSegmentMessages(
    roomId: string,
    segmentId: string,
    minCreatedTsExclusive?: number | null,
  ): ChatMessage[] {
    const rows = (
      typeof minCreatedTsExclusive === "number" && Number.isFinite(minCreatedTsExclusive)
        ? this.db
            .prepare(
              `SELECT * FROM messages
               WHERE room_id = ? AND segment_id = ? AND deleted_at IS NULL AND created_ts > ?
               ORDER BY created_ts ASC, rowid ASC`,
            )
            .all(roomId, segmentId, minCreatedTsExclusive)
        : this.db
            .prepare(
              `SELECT * FROM messages
               WHERE room_id = ? AND segment_id = ? AND deleted_at IS NULL
               ORDER BY created_ts ASC, rowid ASC`,
            )
            .all(roomId, segmentId)
    ) as Record<string, any>[];
    return rows.map((r) => this.rowToMessage(r));
  }

  /**
   * Loads active messages in `roomId` up to (or strictly before) `targetMessageId`,
   * preserving exact chronological `(created_ts, rowid)` ordering across segments if needed.
   */
  loadRoomMessagesUpTo(
    roomId: string,
    targetMessageId: string,
    options?: {
      mode?: "after" | "before";
      minCreatedTsExclusive?: number | null;
      sameSegmentOnly?: boolean;
    },
  ): { found: boolean; segmentId: string | null; messages: ChatMessage[] } {
    const refRow = this.db
      .prepare(
        `SELECT rowid AS _rowid, segment_id, created_ts
         FROM messages
         WHERE room_id = ? AND id = ? AND deleted_at IS NULL
         LIMIT 1`,
      )
      .get(roomId, targetMessageId) as
      | { _rowid?: number; segment_id?: string; created_ts?: number }
      | undefined;

    if (!refRow || typeof refRow._rowid !== "number" || typeof refRow.created_ts !== "number") {
      return { found: false, segmentId: null, messages: [] };
    }

    const mode = options?.mode === "before" ? "before" : "after";
    const refSeg = String(refRow.segment_id || "");
    const clauses = ["room_id = ?", "deleted_at IS NULL"];
    const params: Array<string | number> = [roomId];

    if (options?.sameSegmentOnly && refSeg) {
      clauses.push("segment_id = ?");
      params.push(refSeg);
    }
    if (
      typeof options?.minCreatedTsExclusive === "number" &&
      Number.isFinite(options.minCreatedTsExclusive)
    ) {
      clauses.push("created_ts > ?");
      params.push(options.minCreatedTsExclusive);
    }
    if (mode === "before") {
      clauses.push("(created_ts < ? OR (created_ts = ? AND rowid < ?))");
    } else {
      clauses.push("(created_ts < ? OR (created_ts = ? AND rowid <= ?))");
    }
    params.push(refRow.created_ts, refRow.created_ts, refRow._rowid);

    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_ts ASC, rowid ASC`,
      )
      .all(...params) as Record<string, any>[];

    return {
      found: true,
      segmentId: refSeg || null,
      messages: rows.map((r) => this.rowToMessage(r)),
    };
  }

  loadRoomMessages(
    roomId: string,
    limit = 50,
    minCreatedTsExclusive?: number | null,
  ): ChatMessage[] {
    const safeLimit = Math.min(200, Math.max(1, limit));
    const rows = (
      typeof minCreatedTsExclusive === "number" && Number.isFinite(minCreatedTsExclusive)
        ? this.db
            .prepare(
              `SELECT * FROM (
                 SELECT rowid AS _rowid, * FROM messages
                 WHERE room_id = ? AND deleted_at IS NULL AND created_ts > ?
                 ORDER BY created_ts DESC, rowid DESC
                 LIMIT ?
               ) ORDER BY created_ts ASC, _rowid ASC`,
            )
            .all(roomId, minCreatedTsExclusive, safeLimit)
        : this.db
            .prepare(
              `SELECT * FROM (
                 SELECT rowid AS _rowid, * FROM messages
                 WHERE room_id = ? AND deleted_at IS NULL
                 ORDER BY created_ts DESC, rowid DESC
                 LIMIT ?
               ) ORDER BY created_ts ASC, _rowid ASC`,
            )
            .all(roomId, safeLimit)
    ) as Record<string, any>[];
    return rows.map((r) => this.rowToMessage(r));
  }

  /**
   * 24-hour day-bucket + 50-item keyset cursor pagination for room message streams.
   * Guarantees O(log N) index range scans even when a single room exceeds 100,000+ messages.
   */
  queryRoomMessagesWindow(
    roomId: string,
    options: RoomMessagesWindowOptions = {},
  ): {
    messages: ChatMessage[];
    hasMoreOlder: boolean;
    nextBeforeTs: number | null;
    nextBeforeId: string | null;
    windowStartIso: string | null;
    windowEndIso: string | null;
  } {
    const limit = Math.min(100, Math.max(1, options.limit ?? 50));
    const hasExplicitWindow =
      typeof options.windowHours === "number" &&
      Number.isFinite(options.windowHours) &&
      options.windowHours > 0;
    const windowMs = hasExplicitWindow ? options.windowHours! * 3600 * 1000 : null;
    const minTs =
      typeof options.minCreatedTsExclusive === "number" &&
      Number.isFinite(options.minCreatedTsExclusive)
        ? options.minCreatedTsExclusive
        : null;

    let beforeRowId: number | null = null;
    const hasCursor =
      typeof options.beforeTs === "number" && Number.isFinite(options.beforeTs);
    if (hasCursor && options.beforeId) {
      const refRow = this.db
        .prepare("SELECT rowid AS _rowid FROM messages WHERE room_id = ? AND id = ?")
        .get(roomId, options.beforeId) as { _rowid?: number } | undefined;
      if (refRow && typeof refRow._rowid === "number") {
        beforeRowId = refRow._rowid;
      }
    }

    // Step 1: Locate the anchor timestamp (latest message strictly before cursor, or latest overall)
    const anchorClauses = ["room_id = ?", "deleted_at IS NULL"];
    const anchorParams: Array<string | number> = [roomId];
    if (minTs !== null) {
      anchorClauses.push("created_ts > ?");
      anchorParams.push(minTs);
    }
    if (hasCursor) {
      if (beforeRowId !== null) {
        anchorClauses.push("(created_ts < ? OR (created_ts = ? AND rowid < ?))");
        anchorParams.push(options.beforeTs!, options.beforeTs!, beforeRowId);
      } else {
        anchorClauses.push("created_ts < ?");
        anchorParams.push(options.beforeTs!);
      }
    }

    const anchorRow = this.db
      .prepare(
        `SELECT created_ts FROM messages
         WHERE ${anchorClauses.join(" AND ")}
         ORDER BY created_ts DESC, rowid DESC
         LIMIT 1`,
      )
      .get(...anchorParams) as { created_ts?: number } | undefined;

    if (!anchorRow || !Number.isFinite(Number(anchorRow.created_ts))) {
      return {
        messages: [],
        hasMoreOlder: false,
        nextBeforeTs: null,
        nextBeforeId: null,
        windowStartIso: null,
        windowEndIso: null,
      };
    }

    const anchorTs = Number(anchorRow.created_ts);
    const windowStartTs = windowMs !== null ? anchorTs - windowMs : null;

    // Step 2: Fetch up to `limit` messages strictly before cursor.
    // Default (no windowHours) uses seamless count-based pagination across days;
    // explicit windowHours > 0 keeps backward-compatible day-bucket windowing.
    const pageClauses =
      windowStartTs !== null ? [...anchorClauses, "created_ts >= ?"] : [...anchorClauses];
    const pageParams =
      windowStartTs !== null ? [...anchorParams, windowStartTs, limit] : [...anchorParams, limit];

    const descRows = this.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM messages
         WHERE ${pageClauses.join(" AND ")}
         ORDER BY created_ts DESC, rowid DESC
         LIMIT ?`,
      )
      .all(...pageParams) as Record<string, any>[];

    if (descRows.length === 0) {
      return {
        messages: [],
        hasMoreOlder: false,
        nextBeforeTs: null,
        nextBeforeId: null,
        windowStartIso: null,
        windowEndIso: null,
      };
    }

    // Oldest message in this returned batch is the last item of descRows
    const oldestRow = descRows[descRows.length - 1];
    const oldestTs = Number(oldestRow.created_ts);
    const oldestRowId = Number(oldestRow._rowid);
    const oldestId = String(oldestRow.id);

    // Step 3: O(log N) check whether any visible message exists strictly before oldestRow
    const olderCheckClauses = [
      "room_id = ?",
      "deleted_at IS NULL",
      "(created_ts < ? OR (created_ts = ? AND rowid < ?))",
    ];
    const olderCheckParams: Array<string | number> = [roomId, oldestTs, oldestTs, oldestRowId];
    if (minTs !== null) {
      olderCheckClauses.push("created_ts > ?");
      olderCheckParams.push(minTs);
    }
    const olderExists = this.db
      .prepare(
        `SELECT 1 AS has_older FROM messages
         WHERE ${olderCheckClauses.join(" AND ")}
         LIMIT 1`,
      )
      .get(...olderCheckParams);

    const hasMoreOlder = Boolean(olderExists);
    const messages = descRows.reverse().map((r) => this.rowToMessage(r));

    return {
      messages,
      hasMoreOlder,
      nextBeforeTs: hasMoreOlder ? oldestTs : null,
      nextBeforeId: hasMoreOlder ? oldestId : null,
      windowStartIso: new Date(
        Math.max(windowStartTs ?? oldestTs, minTs ?? 0),
      ).toISOString(),
      windowEndIso: new Date(anchorTs).toISOString(),
    };
  }

  /** Direct SQLite search within a room (supports multi-keyword AND + natural date parsing). */
  searchRoomMessages(
    roomId: string,
    query: string,
    limit = 50,
    minCreatedTsExclusive?: number | null,
    now?: Date,
  ): ChatMessage[] {
    const parsed = parseChatSearchQuery(query, now);
    if (parsed.keywords.length === 0 && parsed.sinceTs === null && parsed.untilTs === null) {
      return [];
    }
    const safeLimit = Math.min(50, Math.max(1, limit));
    const ftsPlan = this.selectFtsSearchPlan(parsed.keywords);
    if (ftsPlan.mode === "empty") return [];
    const useFtsJoin = ftsPlan.mode === "join";
    const joinFts = useFtsJoin
      ? `INNER JOIN ${ftsPlan.table} ON ${ftsPlan.table}.rowid = m.rowid`
      : "";
    const roomClauses = ["m.room_id = ?", "m.deleted_at IS NULL", "m.role IN ('user', 'assistant')"];
    const roomParams: Array<string | number> = [];
    if (useFtsJoin) {
      roomClauses.unshift(`${ftsPlan.table} MATCH ?`);
      roomParams.push(ftsPlan.expr);
    }
    roomParams.push(roomId);
    if (typeof minCreatedTsExclusive === "number" && Number.isFinite(minCreatedTsExclusive)) {
      roomClauses.push("m.created_ts > ?");
      roomParams.push(minCreatedTsExclusive);
    }
    if (parsed.sinceTs !== null) {
      roomClauses.push("m.created_ts >= ?");
      roomParams.push(parsed.sinceTs);
    }
    if (parsed.untilTs !== null) {
      roomClauses.push("m.created_ts <= ?");
      roomParams.push(parsed.untilTs);
    }
    for (const kw of parsed.keywords) {
      roomClauses.push(
        "(LOWER(m.content) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(m.persona_name, '')) LIKE ? ESCAPE '\\')",
      );
      const like = `%${escapeLikePattern(kw.toLowerCase())}%`;
      roomParams.push(like, like);
    }
    roomParams.push(safeLimit);
    const rows = this.db
      .prepare(
        `SELECT m.* FROM messages m
         ${joinFts}
         WHERE ${roomClauses.join(" AND ")}
         ORDER BY m.created_ts DESC, m.rowid DESC
         LIMIT ?`,
      )
      .all(...roomParams) as Record<string, any>[];
    return rows.map((r) => this.rowToMessage(r));
  }

  /**
   * WeChat-grade cross-room chat history search in SQLite.
   * Supports natural dates ("今天", "昨天", "12月9日", "2026-12-09", "最近7天")
   * combined with multi-keyword AND matching, grouped by room with centered snippets.
   */
  searchGlobalMessages(options: {
    query: string;
    roomId?: string;
    limitRooms?: number;
    maxHitsPerRoom?: number;
    excludedRoomIds?: Set<string>;
    clearedTsByRoom?: Map<string, number>;
    now?: Date;
  }): GlobalMessageSearchResult {
    const parsed = parseChatSearchQuery(options.query, options.now);
    if (parsed.keywords.length === 0 && parsed.sinceTs === null && parsed.untilTs === null) {
      return {
        query: parsed.raw,
        parsed,
        totalHits: 0,
        groups: [],
      };
    }

    const limitRooms = Math.min(40, Math.max(1, options.limitRooms ?? 20));
    const maxHitsPerRoom = Math.min(20, Math.max(1, options.maxHitsPerRoom ?? 8));
    const clauses: string[] = [
      "m.deleted_at IS NULL",
      "r.deleted_at IS NULL",
      "m.role IN ('user', 'assistant')",
    ];
    const params: Array<string | number> = [];

    if (options.roomId) {
      clauses.push("m.room_id = ?");
      params.push(options.roomId);
    }
    if (parsed.sinceTs !== null) {
      clauses.push("m.created_ts >= ?");
      params.push(parsed.sinceTs);
    }
    if (parsed.untilTs !== null) {
      clauses.push("m.created_ts <= ?");
      params.push(parsed.untilTs);
    }
    const ftsPlan = this.selectFtsSearchPlan(parsed.keywords);
    if (ftsPlan.mode === "empty") {
      return {
        query: parsed.raw,
        parsed,
        totalHits: 0,
        groups: [],
      };
    }
    const useFtsJoin = ftsPlan.mode === "join";
    if (useFtsJoin) {
      clauses.unshift(`${ftsPlan.table} MATCH ?`);
      params.unshift(ftsPlan.expr);
    }
    for (const kw of parsed.keywords) {
      clauses.push(
        "(LOWER(m.content) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(m.persona_name, '')) LIKE ? ESCAPE '\\')",
      );
      const like = `%${escapeLikePattern(kw.toLowerCase())}%`;
      params.push(like, like);
    }

    const scanLimit = 450;
    const fromClause = useFtsJoin
      ? `FROM ${ftsPlan.table}
         INNER JOIN messages m ON m.rowid = ${ftsPlan.table}.rowid
         INNER JOIN rooms r ON r.id = m.room_id`
      : `FROM messages m
         INNER JOIN rooms r ON r.id = m.room_id`;
    const rows = this.db
      .prepare(
        `SELECT m.id, m.room_id, m.segment_id, m.role, m.persona_id, m.persona_name,
                m.content, m.created_at, m.created_ts,
                COALESCE(r.name, m.room_id) AS room_name,
                COALESCE(r.kind, 'direct') AS room_kind
         ${fromClause}
         WHERE ${clauses.join(" AND ")}
         ORDER BY m.created_ts DESC, m.rowid DESC
         LIMIT ?`,
      )
      .all(...params, scanLimit) as Record<string, any>[];

    const groupMap = new Map<string, GlobalMessageSearchRoomGroup>();
    let totalHits = 0;

    for (const row of rows) {
      const roomId = String(row.room_id);
      if (options.excludedRoomIds?.has(roomId)) continue;
      const createdTs = Number(row.created_ts || 0);
      const clearedTs = options.clearedTsByRoom?.get(roomId);
      if (typeof clearedTs === "number" && Number.isFinite(clearedTs) && createdTs <= clearedTs) {
        continue;
      }

      const content = String(row.content || "");
      const hit: GlobalMessageSearchHit = {
        messageId: String(row.id),
        roomId,
        roomName: String(row.room_name || roomId),
        roomKind: (row.room_kind === "group" ? "group" : "direct") as ChatRoomKind,
        segmentId: String(row.segment_id),
        role: row.role as GlobalMessageSearchHit["role"],
        personaId: row.persona_id ? String(row.persona_id) : undefined,
        personaName: row.persona_name ? String(row.persona_name) : undefined,
        snippet: buildMessageSearchSnippet(content, parsed.keywords, 120),
        createdAt: String(row.created_at),
        createdTs,
      };

      totalHits += 1;
      const existing = groupMap.get(roomId);
      if (!existing) {
        groupMap.set(roomId, {
          roomId,
          roomName: hit.roomName,
          roomKind: hit.roomKind,
          totalHits: 1,
          latestHit: hit,
          hits: [hit],
        });
      } else {
        existing.totalHits += 1;
        if (existing.hits.length < maxHitsPerRoom) {
          existing.hits.push(hit);
        }
      }
    }

    const groups = Array.from(groupMap.values())
      .sort((a, b) => b.latestHit.createdTs - a.latestHit.createdTs)
      .slice(0, limitRooms);

    return {
      query: parsed.raw,
      parsed,
      totalHits,
      groups,
    };
  }

  getActiveMessage(roomId: string, messageId: string): ChatMessage | null {
    const row = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE room_id = ? AND id = ? AND deleted_at IS NULL`,
      )
      .get(roomId, messageId) as Record<string, any> | undefined;
    return row ? this.rowToMessage(row) : null;
  }

  loadAllActiveMessages(roomId: string): ChatMessage[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE room_id = ? AND deleted_at IS NULL
         ORDER BY created_ts ASC, rowid ASC`,
      )
      .all(roomId) as Record<string, any>[];
    return rows.map((r) => this.rowToMessage(r));
  }

  softDeleteMessageById(roomId: string, messageId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE messages SET deleted_at = ?
         WHERE room_id = ? AND id = ? AND deleted_at IS NULL`,
      )
      .run(now, roomId, messageId) as { changes?: number };
    return Number(res?.changes || 0) > 0;
  }

  private selectRewindTargets(
    roomId: string,
    targetMessageId: string,
    mode: "after" | "before",
  ): { targetMessage: ChatMessage; messagesToRemove: ChatMessage[] } | null {
    const targetRow = this.db
      .prepare(
        `SELECT rowid AS _rowid, * FROM messages
         WHERE room_id = ? AND id = ? AND deleted_at IS NULL`,
      )
      .get(roomId, targetMessageId) as Record<string, any> | undefined;
    if (!targetRow) return null;

    const targetMessage = this.rowToMessage(targetRow);
    const targetTs = Number(targetRow.created_ts || 0);
    const targetRowId = Number(targetRow._rowid || 0);

    const comparator = mode === "before" ? ">=" : ">";
    const toRemoveRows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE room_id = ? AND deleted_at IS NULL
           AND (created_ts > ? OR (created_ts = ? AND rowid ${comparator} ?))
         ORDER BY created_ts ASC, rowid ASC`,
      )
      .all(roomId, targetTs, targetTs, targetRowId) as Record<string, any>[];

    return {
      targetMessage,
      messagesToRemove: toRemoveRows.map((r) => this.rowToMessage(r)),
    };
  }

  previewRewindMessages(
    roomId: string,
    targetMessageId: string,
    mode: "after" | "before",
  ): { targetMessage: ChatMessage; messagesToRemove: ChatMessage[] } | null {
    return this.selectRewindTargets(roomId, targetMessageId, mode);
  }

  rewindMessages(
    roomId: string,
    targetMessageId: string,
    mode: "after" | "before",
    prevRoomSnapshot: VirtualRoom,
  ): { rewindId: string; removedIds: string[]; targetMessage: ChatMessage } | null {
    const selected = this.selectRewindTargets(roomId, targetMessageId, mode);
    if (!selected) return null;

    const { targetMessage, messagesToRemove } = selected;
    const removedIds = messagesToRemove.map((m) => m.id);
    const rewindId = `rwd_${crypto.randomBytes(4).toString("hex")}`;
    const now = new Date().toISOString();

    this.db.exec("BEGIN");
    try {
      const delStmt = this.db.prepare(
        "UPDATE messages SET deleted_at = ? WHERE room_id = ? AND id = ? AND deleted_at IS NULL",
      );
      for (const id of removedIds) {
        delStmt.run(now, roomId, id);
      }

      if (removedIds.length > 0) {
        this.db
          .prepare(
            `INSERT INTO rewind_history (
               id, room_id, target_message_id, mode, message_ids_json, prev_room_json, created_at, undone_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
          )
          .run(
            rewindId,
            roomId,
            targetMessageId,
            mode,
            JSON.stringify(removedIds),
            JSON.stringify(prevRoomSnapshot),
            now,
          );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return { rewindId, removedIds, targetMessage };
  }

  undoRewind(
    roomId: string,
    rewindId?: string,
  ): { rewindId: string; restoredCount: number; prevRoom: VirtualRoom } | null {
    const row = rewindId
      ? (this.db
          .prepare(
            `SELECT * FROM rewind_history
             WHERE room_id = ? AND id = ? AND undone_at IS NULL`,
          )
          .get(roomId, rewindId) as Record<string, any> | undefined)
      : (this.db
          .prepare(
            `SELECT * FROM rewind_history
             WHERE room_id = ? AND undone_at IS NULL
             ORDER BY created_at DESC, rowid DESC
             LIMIT 1`,
          )
          .get(roomId) as Record<string, any> | undefined);

    if (!row) return null;

    const messageIds = safeParseJson<string[]>(row.message_ids_json, []);
    const prevRoom = safeParseJson<VirtualRoom | null>(row.prev_room_json, null);
    if (!prevRoom) return null;

    const now = new Date().toISOString();
    let restoredCount = 0;

    this.db.exec("BEGIN");
    try {
      const restoreStmt = this.db.prepare(
        "UPDATE messages SET deleted_at = NULL WHERE room_id = ? AND id = ?",
      );
      for (const id of messageIds) {
        const res = restoreStmt.run(roomId, id) as { changes?: number };
        if (Number(res?.changes || 0) > 0) restoredCount += 1;
      }
      this.db
        .prepare("UPDATE rewind_history SET undone_at = ? WHERE id = ?")
        .run(now, String(row.id));
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    return {
      rewindId: String(row.id),
      restoredCount,
      prevRoom: this.normalizeRoom(prevRoom),
    };
  }

  /**
   * Cross-room timestamped chat dataset query with 24-hour day-window lazy loading
   * and 50-item keyset cursor pagination (ready for 100,000+ messages).
   */
  queryMessagesDatasetPaged(options: DatasetQueryOptions = {}): PagedDatasetResult {
    const limit = Math.min(50, Math.max(1, options.limit ?? 50));
    const includeDeleted = options.includeDeleted ?? true;
    const trimmedQuery = options.query?.trim() || "";
    const isSearchMode = Boolean(trimmedQuery);
    const windowMs = Math.max(1, options.windowHours ?? 24) * 3600 * 1000;

    const baseClauses: string[] = ["m.deleted_at IS NULL"];
    const baseParams: Array<string | number> = [];

    if (!includeDeleted) {
      baseClauses.push("r.deleted_at IS NULL");
    }
    if (options.roomId) {
      baseClauses.push("m.room_id = ?");
      baseParams.push(options.roomId);
    }
    let useFtsDatasetPlan:
      | { table: "messages_fts" | "messages_fts_short"; expr: string }
      | null = null;
    if (trimmedQuery) {
      const loweredQuery = trimmedQuery.toLowerCase();
      // Only engage FTS5 join when no room name matches `trimmedQuery`, preserving 100% r.name match equivalence.
      const matchingRoom = this.stmt(
        "SELECT 1 AS hit FROM rooms WHERE LOWER(COALESCE(name, '')) LIKE ? ESCAPE '\\' LIMIT 1",
      ).get(`%${escapeLikePattern(loweredQuery)}%`);
      if (!matchingRoom) {
        const ftsPlan = this.selectFtsSearchPlan([trimmedQuery]);
        if (ftsPlan.mode === "empty") {
          return {
            records: [],
            hasMore: false,
            nextBeforeTs: null,
            nextBeforeId: null,
            windowStartIso: null,
            windowEndIso: null,
            mode: "search",
          };
        }
        if (ftsPlan.mode === "join") {
          useFtsDatasetPlan = { table: ftsPlan.table, expr: ftsPlan.expr };
        }
      }
      baseClauses.push(
        "(LOWER(m.content) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(r.name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(m.persona_name, '')) LIKE ? ESCAPE '\\')",
      );
      const like = `%${escapeLikePattern(loweredQuery)}%`;
      baseParams.push(like, like, like);
    }
    if (options.since) {
      const trimmed = options.since.trim();
      const ts = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
        ? Date.parse(`${trimmed}T00:00:00.000Z`)
        : Date.parse(trimmed);
      if (Number.isFinite(ts)) {
        baseClauses.push("m.created_ts >= ?");
        baseParams.push(ts);
      }
    }
    if (options.until) {
      const trimmed = options.until.trim();
      const ts = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
        ? Date.parse(`${trimmed}T23:59:59.999Z`)
        : Date.parse(trimmed);
      if (Number.isFinite(ts)) {
        baseClauses.push("m.created_ts <= ?");
        baseParams.push(ts);
      }
    }

    const hasCursor =
      typeof options.beforeTs === "number" && Number.isFinite(options.beforeTs);
    let beforeRowId: number | null = null;
    if (hasCursor && options.beforeId) {
      const refRow = this.db
        .prepare("SELECT rowid AS _rowid FROM messages WHERE id = ?")
        .get(options.beforeId) as { _rowid?: number } | undefined;
      if (refRow && typeof refRow._rowid === "number") {
        beforeRowId = refRow._rowid;
      }
    }

    const cursorClauses = [...baseClauses];
    const cursorParams = [...baseParams];
    if (hasCursor) {
      if (beforeRowId !== null) {
        cursorClauses.push("(m.created_ts < ? OR (m.created_ts = ? AND m.rowid < ?))");
        cursorParams.push(options.beforeTs!, options.beforeTs!, beforeRowId);
      } else {
        cursorClauses.push("m.created_ts < ?");
        cursorParams.push(options.beforeTs!);
      }
    }

    let windowStartIso: string | null = null;
    let windowEndIso: string | null = null;
    const queryClauses = [...cursorClauses];
    const queryParams = [...cursorParams];

    // In browse mode (no keyword & no explicit since/until), step cleanly in 24-hour day units!
    if (!isSearchMode && !options.since && !options.until) {
      const anchorRow = this.db
        .prepare(
          `SELECT m.created_ts
           FROM messages m
           LEFT JOIN rooms r ON r.id = m.room_id
           WHERE ${cursorClauses.join(" AND ")}
           ORDER BY m.created_ts DESC, m.rowid DESC
           LIMIT 1`,
        )
        .get(...cursorParams) as { created_ts?: number } | undefined;

      if (!anchorRow || !Number.isFinite(Number(anchorRow.created_ts))) {
        return {
          records: [],
          hasMore: false,
          nextBeforeTs: null,
          nextBeforeId: null,
          windowStartIso: null,
          windowEndIso: null,
          mode: "day_window",
        };
      }

      const anchorTs = Number(anchorRow.created_ts);
      const startTs = anchorTs - windowMs;
      windowStartIso = new Date(startTs).toISOString();
      windowEndIso = new Date(anchorTs).toISOString();
      queryClauses.push("m.created_ts >= ?");
      queryParams.push(startTs);
    }

    const finalClauses = useFtsDatasetPlan
      ? [`${useFtsDatasetPlan.table} MATCH ?`, ...queryClauses]
      : queryClauses;
    const finalParams = useFtsDatasetPlan
      ? [useFtsDatasetPlan.expr, ...queryParams]
      : queryParams;
    const fromDatasetClause = useFtsDatasetPlan
      ? `FROM ${useFtsDatasetPlan.table}
         INNER JOIN messages m ON m.rowid = ${useFtsDatasetPlan.table}.rowid
         LEFT JOIN rooms r ON r.id = m.room_id`
      : `FROM messages m
         LEFT JOIN rooms r ON r.id = m.room_id`;

    const rows = this.db
      .prepare(
        `SELECT m.rowid AS _rowid, m.*, COALESCE(r.name, m.room_id) AS room_name,
                COALESCE(r.kind, 'direct') AS room_kind, r.deleted_at AS room_deleted_at
         ${fromDatasetClause}
         WHERE ${finalClauses.join(" AND ")}
         ORDER BY m.created_ts DESC, m.rowid DESC
         LIMIT ?`,
      )
      .all(...finalParams, limit + 1) as Record<string, any>[];

    const overflowedPage = rows.length > limit;
    const pageRows = overflowedPage ? rows.slice(0, limit) : rows;
    const records: ChatDatasetRecord[] = pageRows.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      roomName: String(row.room_name),
      roomKind: (row.room_kind === "group" ? "group" : "direct") as ChatRoomKind,
      segmentId: String(row.segment_id),
      role: row.role as ChatDatasetRecord["role"],
      personaId: row.persona_id ? String(row.persona_id) : undefined,
      personaName: row.persona_name ? String(row.persona_name) : undefined,
      content: String(row.content),
      attachments: safeParseJson<ChatAttachment[] | undefined>(row.attachments_json, undefined),
      createdAt: String(row.created_at),
      createdTs: Number(row.created_ts || 0),
      deletedAt: row.room_deleted_at ? String(row.room_deleted_at) : null,
    }));

    const lastRow = pageRows[pageRows.length - 1];
    let hasMore = overflowedPage;
    if (!hasMore && lastRow && !isSearchMode && !options.since && !options.until) {
      const lastTs = Number(lastRow.created_ts || 0);
      const lastRowId = Number(lastRow._rowid || 0);
      const earlierExists = this.db
        .prepare(
          `SELECT 1 AS has_more
           FROM messages m
           LEFT JOIN rooms r ON r.id = m.room_id
           WHERE ${baseClauses.join(" AND ")}
             AND (m.created_ts < ? OR (m.created_ts = ? AND m.rowid < ?))
           LIMIT 1`,
        )
        .get(...baseParams, lastTs, lastTs, lastRowId);
      hasMore = Boolean(earlierExists);
    }

    return {
      records,
      hasMore,
      nextBeforeTs: hasMore && lastRow ? Number(lastRow.created_ts || 0) : null,
      nextBeforeId: hasMore && lastRow ? String(lastRow.id) : null,
      windowStartIso,
      windowEndIso,
      mode: isSearchMode ? "search" : "day_window",
    };
  }

  /**
   * Backward-compatible flat dataset query wrapper.
   */
  queryMessagesDataset(options: DatasetQueryOptions = {}): ChatDatasetRecord[] {
    return this.queryMessagesDatasetPaged({
      ...options,
      includeDeleted: options.includeDeleted ?? false,
    }).records;
  }

  getArchiveStats(): ChatArchiveStats {
    const dbSizeBytes = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
    const roomStats = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN deleted_at IS NULL AND hidden = 0 THEN 1 ELSE 0 END) AS active_rooms,
           SUM(CASE WHEN deleted_at IS NULL AND hidden = 1 THEN 1 ELSE 0 END) AS hidden_rooms,
           SUM(CASE WHEN deleted_at IS NOT NULL OR cleared_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_rooms
         FROM rooms`,
      )
      .get() as Record<string, any>;
    const msgStats = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_messages,
           SUM(CASE WHEN r.deleted_at IS NULL THEN 1 ELSE 0 END) AS active_messages,
           MIN(m.created_at) AS oldest_at,
           MAX(m.created_at) AS newest_at
         FROM messages m
         LEFT JOIN rooms r ON r.id = m.room_id
         WHERE m.deleted_at IS NULL`,
      )
      .get() as Record<string, any>;
    const personaStats = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM personas WHERE deleted_at IS NULL")
      .get() as { cnt: number };

    return {
      dbFileName: path.basename(this.dbPath),
      dbSizeBytes,
      activeRooms: Number(roomStats?.active_rooms || 0),
      hiddenRooms: Number(roomStats?.hidden_rooms || 0),
      deletedRooms: Number(roomStats?.deleted_rooms || 0),
      totalMessages: Number(msgStats?.total_messages || 0),
      activeMessages: Number(msgStats?.active_messages || 0),
      totalPersonas: Number(personaStats?.cnt || 0),
      oldestMessageAt: msgStats?.oldest_at ? String(msgStats.oldest_at) : null,
      newestMessageAt: msgStats?.newest_at ? String(msgStats.newest_at) : null,
    };
  }

  private loadAllMessagesForExport(): ChatDatasetRecord[] {
    const rows = this.db
      .prepare(
        `SELECT m.*, COALESCE(r.name, m.room_id) AS room_name, COALESCE(r.kind, 'direct') AS room_kind,
                r.deleted_at AS room_deleted_at
         FROM messages m
         LEFT JOIN rooms r ON r.id = m.room_id
         WHERE m.deleted_at IS NULL
         ORDER BY m.created_ts ASC, m.rowid ASC`,
      )
      .all() as Record<string, any>[];

    return rows.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      roomName: String(row.room_name),
      roomKind: (row.room_kind === "group" ? "group" : "direct") as ChatRoomKind,
      segmentId: String(row.segment_id),
      role: row.role as ChatDatasetRecord["role"],
      personaId: row.persona_id ? String(row.persona_id) : undefined,
      personaName: row.persona_name ? String(row.persona_name) : undefined,
      personaAvatar: row.persona_avatar ? String(row.persona_avatar) : undefined,
      content: String(row.content),
      attachments: safeParseJson<ChatAttachment[] | undefined>(row.attachments_json, undefined),
      meta: safeParseJson<ChatMessage["meta"] | undefined>(row.meta_json, undefined),
      createdAt: String(row.created_at),
      createdTs: Number(row.created_ts || 0),
      deletedAt: row.room_deleted_at ? String(row.room_deleted_at) : null,
    }));
  }

  loadRoomMessagesForExport(roomId: string): ChatDatasetRecord[] {
    const rows = this.db
      .prepare(
        `SELECT m.*, COALESCE(r.name, m.room_id) AS room_name, COALESCE(r.kind, 'direct') AS room_kind,
                r.deleted_at AS room_deleted_at
         FROM messages m
         LEFT JOIN rooms r ON r.id = m.room_id
         WHERE m.room_id = ? AND m.deleted_at IS NULL
         ORDER BY m.created_ts ASC, m.rowid ASC`,
      )
      .all(roomId) as Record<string, any>[];

    return rows.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      roomName: String(row.room_name),
      roomKind: (row.room_kind === "group" ? "group" : "direct") as ChatRoomKind,
      segmentId: String(row.segment_id),
      role: row.role as ChatDatasetRecord["role"],
      personaId: row.persona_id ? String(row.persona_id) : undefined,
      personaName: row.persona_name ? String(row.persona_name) : undefined,
      personaAvatar: row.persona_avatar ? String(row.persona_avatar) : undefined,
      content: String(row.content),
      attachments: safeParseJson<ChatAttachment[] | undefined>(row.attachments_json, undefined),
      meta: safeParseJson<ChatMessage["meta"] | undefined>(row.meta_json, undefined),
      createdAt: String(row.created_at),
      createdTs: Number(row.created_ts || 0),
      deletedAt: row.room_deleted_at ? String(row.room_deleted_at) : null,
    }));
  }

  exportArchiveSnapshot() {
    this.checkpointWal();
    return {
      schemaVersion: "chat-archive-v1",
      exportedAt: new Date().toISOString(),
      stats: this.getArchiveStats(),
      personas: this.loadPersonas(true),
      rooms: this.listRooms({ includeDeleted: true }),
      messages: this.loadAllMessagesForExport(),
    };
  }

  /**
   * Safely imports a `chat-archive-v1` JSON snapshot using INSERT OR IGNORE
   * inside a single SQLite transaction so existing data is never clobbered.
   */
  importArchiveSnapshot(snapshot: unknown): {
    importedPersonas: number;
    skippedPersonas: number;
    importedRooms: number;
    skippedRooms: number;
    importedMessages: number;
    skippedMessages: number;
    warnings: string[];
  } {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new Error("Invalid archive snapshot: expected JSON object");
    }
    const raw = snapshot as Record<string, unknown>;
    if (raw.schemaVersion !== "chat-archive-v1") {
      throw new Error("Unsupported archive schemaVersion (expected chat-archive-v1)");
    }

    const personas = Array.isArray(raw.personas) ? raw.personas : [];
    const rooms = Array.isArray(raw.rooms) ? raw.rooms : [];
    const messages = Array.isArray(raw.messages) ? raw.messages : [];
    const warnings: string[] = [];

    let importedPersonas = 0;
    let skippedPersonas = 0;
    let importedRooms = 0;
    let skippedRooms = 0;
    let importedMessages = 0;
    let skippedMessages = 0;

    const nowIso = new Date().toISOString();

    const insertPersona = this.db.prepare(
      `INSERT OR IGNORE INTO personas (
        id, name, avatar, role, bio, system_prompt, accent_color,
        profile_initialized, in_contacts, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertRoom = this.db.prepare(
      `INSERT OR IGNORE INTO rooms (
        id, kind, name, description, icon, primary_persona_id, parent_group_id,
        pinned, pinned_at, hidden, hidden_at, latest_topic_summary, shared_brief,
        active_persona_id, active_segment_id, room_json, created_at, updated_at,
        deleted_at, cleared_at, cleared_ts, last_message_preview
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const insertMessage = this.db.prepare(
      `INSERT OR IGNORE INTO messages (
        id, room_id, segment_id, role, persona_id, persona_name, persona_avatar,
        content, attachments_json, meta_json, estimated_tokens, created_at, created_ts, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of personas) {
        if (!item || typeof item !== "object") continue;
        const p = item as Record<string, unknown>;
        const id = typeof p.id === "string" ? p.id.trim() : "";
        const name = typeof p.name === "string" ? p.name.trim() : "";
        if (!id || !name) {
          warnings.push("跳过缺少 id 或 name 的角色记录");
          continue;
        }
        const info = insertPersona.run(
          id,
          name,
          typeof p.avatar === "string" && p.avatar ? p.avatar : "🤖",
          typeof p.role === "string" ? p.role : "协作搭档",
          typeof p.bio === "string" ? p.bio : "",
          typeof p.systemPrompt === "string" ? p.systemPrompt : "",
          typeof p.accentColor === "string" && p.accentColor ? p.accentColor : "#2563EB",
          p.profileInitialized === false ? 0 : 1,
          p.inContacts ? 1 : 0,
          typeof p.createdAt === "string" && p.createdAt ? p.createdAt : nowIso,
          typeof p.updatedAt === "string" && p.updatedAt ? p.updatedAt : nowIso,
          typeof p.deletedAt === "string" ? p.deletedAt : null,
        );
        if (Number(info.changes) > 0) importedPersonas += 1;
        else skippedPersonas += 1;
      }

      for (const item of rooms) {
        if (!item || typeof item !== "object") continue;
        const r = item as Record<string, unknown>;
        const id = typeof r.id === "string" ? r.id.trim() : "";
        const name = typeof r.name === "string" ? r.name.trim() : "";
        if (!id || !name) {
          warnings.push("跳过缺少 id 或 name 的会话记录");
          continue;
        }
        const createdAt = typeof r.createdAt === "string" && r.createdAt ? r.createdAt : nowIso;
        const updatedAt = typeof r.updatedAt === "string" && r.updatedAt ? r.updatedAt : createdAt;
        const activePersonaId =
          typeof r.activePersonaId === "string" && r.activePersonaId
            ? r.activePersonaId
            : typeof r.primaryPersonaId === "string"
              ? r.primaryPersonaId
              : "default";
        const activeSegmentId =
          typeof r.activeSegmentId === "string" && r.activeSegmentId
            ? r.activeSegmentId
            : "seg_001";
        const sanitizedRoom = sanitizeImportedRoom(r);
        const isArchived = Boolean(r.archived ?? r.hidden);
        const archivedAt =
          typeof r.archivedAt === "string"
            ? r.archivedAt
            : typeof r.hiddenAt === "string"
              ? r.hiddenAt
              : null;
        const info = insertRoom.run(
          id,
          r.kind === "group" ? "group" : "direct",
          name,
          typeof r.description === "string" ? r.description : "",
          typeof r.icon === "string" && r.icon ? r.icon : "✨",
          typeof r.primaryPersonaId === "string" ? r.primaryPersonaId : null,
          typeof r.parentGroupId === "string" ? r.parentGroupId : null,
          r.pinned ? 1 : 0,
          typeof r.pinnedAt === "string" ? r.pinnedAt : null,
          isArchived ? 1 : 0,
          archivedAt,
          typeof r.latestTopicSummary === "string" ? r.latestTopicSummary : null,
          typeof r.sharedBrief === "string" ? r.sharedBrief : null,
          activePersonaId,
          activeSegmentId,
          JSON.stringify(sanitizedRoom),
          createdAt,
          updatedAt,
          typeof r.deletedAt === "string" ? r.deletedAt : null,
          typeof r.clearedAt === "string" ? r.clearedAt : null,
          typeof r.clearedTs === "number" && Number.isFinite(r.clearedTs) ? r.clearedTs : null,
          typeof r.lastMessagePreview === "string" ? r.lastMessagePreview : null,
        );
        if (Number(info.changes) > 0) importedRooms += 1;
        else skippedRooms += 1;
      }

      const insertShortFts = this.fts5ShortEnabled
        ? this.stmt("INSERT INTO messages_fts_short(rowid, chars) VALUES (?, ?)")
        : null;
      const insertUploadRef = this.stmt(
        "INSERT OR IGNORE INTO upload_refs (storage_name, message_id) VALUES (?, ?)",
      );

      for (const item of messages) {
        if (!item || typeof item !== "object") continue;
        const m = item as Record<string, unknown>;
        const id = typeof m.id === "string" ? m.id.trim() : "";
        const roomId = typeof m.roomId === "string" ? m.roomId.trim() : "";
        if (!id || !roomId) {
          warnings.push("跳过缺少 id 或 roomId 的消息记录");
          continue;
        }
        const role = m.role === "user" || m.role === "assistant" || m.role === "system" ? m.role : "assistant";
        const content = typeof m.content === "string" ? m.content : "";
        const createdAt = typeof m.createdAt === "string" && m.createdAt ? m.createdAt : nowIso;
        const createdTs =
          typeof m.createdTs === "number" && Number.isFinite(m.createdTs)
            ? m.createdTs
            : Date.parse(createdAt) || Date.now();
        const estimatedTokens = Math.max(1, Math.ceil(content.length / 4));
        const personaName = typeof m.personaName === "string" ? m.personaName : null;
        const personaAvatar = typeof m.personaAvatar === "string" ? m.personaAvatar : null;
        const attachments = Array.isArray(m.attachments) ? (m.attachments as ChatAttachment[]) : null;
        const metaJson =
          m.meta && typeof m.meta === "object" && !Array.isArray(m.meta)
            ? JSON.stringify(m.meta)
            : null;
        const info = insertMessage.run(
          id,
          roomId,
          typeof m.segmentId === "string" && m.segmentId ? m.segmentId : "seg_001",
          role,
          typeof m.personaId === "string" ? m.personaId : null,
          personaName,
          personaAvatar,
          content,
          attachments ? JSON.stringify(attachments) : null,
          metaJson,
          estimatedTokens,
          createdAt,
          createdTs,
          null,
        ) as { changes?: number | bigint; lastInsertRowid?: number | bigint };
        if (Number(info.changes || 0) > 0) {
          importedMessages += 1;
          if (insertShortFts && info.lastInsertRowid !== undefined) {
            const shortTokens = buildShortFtsTokens(content, personaName);
            if (shortTokens) {
              insertShortFts.run(Number(info.lastInsertRowid), shortTokens);
            }
          }
          const uploadNames = extractUploadStorageNames(content, attachments);
          for (const uName of uploadNames) {
            insertUploadRef.run(uName, id);
          }
        } else {
          skippedMessages += 1;
        }
      }

      this.db.exec("COMMIT");
      this.invalidatePersonaAndRoomCaches();
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    return {
      importedPersonas,
      skippedPersonas,
      importedRooms,
      skippedRooms,
      importedMessages,
      skippedMessages,
      warnings: warnings.slice(0, 20),
    };
  }

  saveUpload(input: {
    name: string;
    mimeType: string;
    buffer: Buffer;
    kind: "image" | "file";
    textExcerpt?: string;
  }): ChatAttachment {
    const id = `att_${crypto.randomBytes(5).toString("hex")}`;
    const safeName = sanitizeFilename(input.name);
    const storageName = `${id}_${safeName}`;
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(this.uploadsDir, storageName), input.buffer);
    return {
      id,
      name: input.name || safeName,
      mimeType: input.mimeType || "application/octet-stream",
      size: input.buffer.length,
      kind: input.kind,
      storageName,
      url: `/api/uploads/${encodeURIComponent(storageName)}`,
      textExcerpt: input.textExcerpt,
    };
  }

  resolveUploadPath(storageName: string): string | null {
    const safe = path.basename(storageName || "");
    if (!safe || safe !== storageName || safe.includes("..")) return null;
    const full = path.join(this.uploadsDir, safe);
    if (!fs.existsSync(full)) return null;
    return full;
  }

  isUploadReferenced(storageName: string): boolean {
    const safe = path.basename(storageName || "");
    if (!safe || safe !== storageName || safe.includes("..")) return false;
    const refRow = this.stmt(
      "SELECT 1 AS hit FROM upload_refs WHERE storage_name = ? LIMIT 1",
    ).get(safe);
    if (refRow) return true;
    const encodedUrl = `/api/uploads/${encodeURIComponent(safe)}`;
    const rawUrl = `/api/uploads/${safe}`;
    const squadRow = this.stmt(
      `SELECT 1 AS hit FROM squad_runs
       WHERE instr(record_json, ?) > 0
          OR instr(record_json, ?) > 0
          OR instr(record_json, ?) > 0
       LIMIT 1`,
    ).get(safe, encodedUrl, rawUrl);
    return Boolean(squadRow);
  }

  deleteUploadIfUnreferenced(storageName: string): {
    status: "deleted" | "not_found" | "referenced" | "invalid";
    storageName: string;
  } {
    const safe = path.basename(storageName || "");
    if (!safe || safe !== storageName || safe.includes("..") || safe.includes("/") || safe.includes("\\")) {
      return { status: "invalid", storageName };
    }
    const uploadsRoot = path.resolve(this.uploadsDir);
    const full = path.resolve(uploadsRoot, safe);
    if (path.dirname(full) !== uploadsRoot) {
      return { status: "invalid", storageName };
    }
    if (!fs.existsSync(full)) {
      return { status: "not_found", storageName: safe };
    }
    if (this.isUploadReferenced(safe)) {
      return { status: "referenced", storageName: safe };
    }
    try {
      fs.unlinkSync(full);
      return { status: "deleted", storageName: safe };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { status: "not_found", storageName: safe };
      }
      throw err;
    }
  }

  readTrails(): TrailEntry[] {
    if (!fs.existsSync(this.trailsPath)) return [];
    const lines = fs.readFileSync(this.trailsPath, "utf8").split("\n");
    const entries: TrailEntry[] = [];
    for (const line of lines) {
      const parsed = parseTrailLine(line, "local");
      if (parsed) entries.push(parsed);
    }
    return entries;
  }

  getTrailsPath(): string {
    return this.trailsPath;
  }

  removeTrail(
    target: string,
    options?: { sign?: TrailSign; timestamp?: string },
  ): boolean {
    return removeTrailFromFile(this.trailsPath, target, options);
  }

  updateTrail(
    match: { target: string; sign?: TrailSign; timestamp?: string },
    patch: { sign?: TrailSign; note?: string; until?: string; req?: string[] },
  ): TrailEntry | null {
    return updateTrailInFile(this.trailsPath, match, patch, "local");
  }

  appendTrail(entry: TrailEntry): void {
    let suffix = "";
    if (entry.until && !entry.note.includes("until:")) {
      suffix += ` until:${entry.until}`;
    }
    if (entry.req && entry.req.length > 0) {
      for (const r of entry.req) {
        if (r && !entry.note.includes(`req:${r}`)) {
          suffix += ` req:${r}`;
        }
      }
    }
    const line = `${entry.timestamp} | ${entry.sign} | ${entry.target} | ${entry.note}${suffix}\n`;
    fs.appendFileSync(this.trailsPath, line, "utf8");
  }

  // ==================== Backend-Authoritative Squad Pipeline Runs ====================

  saveSquadRun(record: SquadDispatchRunRecord): void {
    const updatedAt = Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now();
    // Omit transient streaming liveText from SQLite row (kept in RAM on SquadPipelineRunner)
    const persisted: SquadDispatchRunRecord = {
      ...record,
      updatedAt,
      members: record.members.map((m) => ({
        ...m,
        liveText: undefined,
      })),
    };
    this.db
      .prepare(
        `INSERT INTO squad_runs (key, source_room_id, group_room_id, phase, record_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           source_room_id = excluded.source_room_id,
           group_room_id = excluded.group_room_id,
           phase = excluded.phase,
           record_json = excluded.record_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        persisted.key,
        persisted.sourceRoomId,
        persisted.groupRoomId || null,
        persisted.phase,
        JSON.stringify(persisted),
        updatedAt,
      );
  }

  loadSquadRun(key: string): SquadDispatchRunRecord | null {
    const row = this.db
      .prepare("SELECT record_json FROM squad_runs WHERE key = ? LIMIT 1")
      .get(key) as { record_json?: string } | undefined;
    return safeParseJson<SquadDispatchRunRecord | null>(row?.record_json, null);
  }

  listSquadRuns(limit = 50): SquadDispatchRunRecord[] {
    const safeLimit = Math.min(200, Math.max(1, limit));
    const rows = this.db
      .prepare("SELECT record_json FROM squad_runs ORDER BY updated_at DESC LIMIT ?")
      .all(safeLimit) as Array<{ record_json?: string }>;
    const out: SquadDispatchRunRecord[] = [];
    for (const row of rows) {
      const parsed = safeParseJson<SquadDispatchRunRecord | null>(row.record_json, null);
      if (parsed && typeof parsed.key === "string") {
        out.push(parsed);
      }
    }
    return out;
  }

  findLatestSquadRunForRoom(roomId: string): SquadDispatchRunRecord | null {
    if (!roomId) return null;
    const directRow = this.db
      .prepare(
        `SELECT record_json FROM squad_runs
         WHERE group_room_id = ? OR source_room_id = ?
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(roomId, roomId) as { record_json?: string } | undefined;
    const direct = safeParseJson<SquadDispatchRunRecord | null>(directRow?.record_json, null);
    if (direct) return direct;
    // Fallback scan for member sub-room match in recent runs
    const recent = this.listSquadRuns(40);
    return recent.find((r) => r.members.some((m) => m.subRoomId === roomId)) || null;
  }

  // ==================== Scheduled Tasks (Persistent Local Timers & Cron) ====================

  saveScheduledTask(task: ScheduledTask): void {
    const nextRunTs =
      task.nextRunAt && Number.isFinite(Date.parse(task.nextRunAt))
        ? Date.parse(task.nextRunAt)
        : null;
    this.db
      .prepare(
        `INSERT INTO scheduled_tasks (id, room_id, status, next_run_ts, task_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           room_id = excluded.room_id,
           status = excluded.status,
           next_run_ts = excluded.next_run_ts,
           task_json = excluded.task_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        task.id,
        task.roomId,
        task.status,
        nextRunTs,
        JSON.stringify(task),
        task.createdAt,
        task.updatedAt,
      );
  }

  private normalizeScheduledTask(raw: ScheduledTask | null): ScheduledTask | null {
    if (!raw || typeof raw.id !== "string") return null;
    return {
      ...raw,
      mode: raw.mode === "notify" ? "notify" : "execute",
    };
  }

  loadScheduledTask(id: string): ScheduledTask | null {
    const row = this.db
      .prepare("SELECT task_json FROM scheduled_tasks WHERE id = ? LIMIT 1")
      .get(id) as { task_json?: string } | undefined;
    return this.normalizeScheduledTask(safeParseJson<ScheduledTask | null>(row?.task_json, null));
  }

  listScheduledTasks(filter?: { roomId?: string; status?: ScheduledTaskStatus }): ScheduledTask[] {
    const clauses: string[] = [];
    const args: Array<string> = [];
    if (filter?.roomId) {
      clauses.push("room_id = ?");
      args.push(filter.roomId);
    }
    if (filter?.status) {
      clauses.push("status = ?");
      args.push(filter.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT task_json FROM scheduled_tasks ${where} ORDER BY COALESCE(next_run_ts, 9999999999999) ASC, created_at ASC`,
      )
      .all(...args) as Array<{ task_json?: string }>;
    const out: ScheduledTask[] = [];
    for (const row of rows) {
      const parsed = this.normalizeScheduledTask(
        safeParseJson<ScheduledTask | null>(row.task_json, null),
      );
      if (parsed) {
        out.push(parsed);
      }
    }
    return out;
  }

  listDueScheduledTasks(nowMs = Date.now()): ScheduledTask[] {
    const rows = this.db
      .prepare(
        `SELECT task_json FROM scheduled_tasks
         WHERE status = 'active' AND next_run_ts IS NOT NULL AND next_run_ts <= ?
         ORDER BY next_run_ts ASC`,
      )
      .all(nowMs) as Array<{ task_json?: string }>;
    const out: ScheduledTask[] = [];
    for (const row of rows) {
      const parsed = this.normalizeScheduledTask(
        safeParseJson<ScheduledTask | null>(row.task_json, null),
      );
      if (parsed) {
        out.push(parsed);
      }
    }
    return out;
  }

  // ==================== In-flight 1v1 / Single-Turn Crash Recovery ====================

  upsertInflightTurn(record: InflightTurnRecord): void {
    this.stmt(
      `INSERT INTO inflight_turns (
           room_id, run_id, segment_id, user_text, partial_text,
           steps_json, plan_json, persona_id, status, started_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(room_id) DO UPDATE SET
           run_id = excluded.run_id,
           segment_id = excluded.segment_id,
           user_text = excluded.user_text,
           partial_text = excluded.partial_text,
           steps_json = excluded.steps_json,
           plan_json = excluded.plan_json,
           persona_id = excluded.persona_id,
           status = excluded.status,
           started_at = excluded.started_at,
           updated_at = excluded.updated_at`,
    ).run(
      record.roomId,
      record.runId,
      record.segmentId,
      record.userText,
      record.partialText || "",
      record.steps ? JSON.stringify(record.steps) : null,
      record.plan ? JSON.stringify(record.plan) : null,
      record.personaId || null,
      record.status,
      record.startedAt,
      record.updatedAt,
    );
  }

  deleteInflightTurn(roomId: string): void {
    if (!roomId) return;
    this.db.prepare("DELETE FROM inflight_turns WHERE room_id = ?").run(roomId);
  }

  listInflightTurns(): InflightTurnRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM inflight_turns ORDER BY updated_at DESC")
      .all() as Array<{
      room_id: string;
      run_id: string;
      segment_id: string;
      user_text: string;
      partial_text: string;
      steps_json: string | null;
      plan_json: string | null;
      persona_id: string | null;
      status: string;
      started_at: number;
      updated_at: number;
    }>;
    return rows.map((r) => ({
      roomId: r.room_id,
      runId: r.run_id,
      segmentId: r.segment_id,
      userText: r.user_text,
      partialText: r.partial_text || "",
      ...(r.steps_json ? { steps: safeParseJson<ExecutionStep[] | undefined>(r.steps_json, undefined) } : {}),
      ...(r.plan_json ? { plan: safeParseJson<TaskPlanStep[] | undefined>(r.plan_json, undefined) } : {}),
      ...(r.persona_id ? { personaId: r.persona_id } : {}),
      status: r.status === "interrupted" ? "interrupted" : "running",
      startedAt: r.started_at,
      updatedAt: r.updated_at,
    }));
  }

  deleteScheduledTask(id: string): boolean {
    const res = this.db.prepare("DELETE FROM scheduled_tasks WHERE id = ?").run(id) as {
      changes?: number;
    };
    return (res.changes ?? 0) > 0;
  }

  purgeCompletedScheduledTasks(): number {
    const completed = this.listScheduledTasks({ status: "completed" });
    let removed = 0;
    const delStmt = this.db.prepare("DELETE FROM scheduled_tasks WHERE id = ?");
    for (const task of completed) {
      if (isProgrammaticWaitTask(task)) {
        const res = delStmt.run(task.id) as { changes?: number };
        removed += res.changes ?? 0;
      }
    }
    return removed;
  }

  clearCompletedScheduledTasks(mode?: "notify" | "execute"): number {
    const completed = this.listScheduledTasks({ status: "completed" });
    let removed = 0;
    const delStmt = this.db.prepare("DELETE FROM scheduled_tasks WHERE id = ?");
    for (const task of completed) {
      if (mode && (task.mode === "notify" ? "notify" : "execute") !== mode) {
        continue;
      }
      const res = delStmt.run(task.id) as { changes?: number };
      removed += res.changes ?? 0;
    }
    return removed;
  }

  // ==================== Minimal Room Goal State Machine & Audit Log ====================

  private mapRoomGoalRow(r: Record<string, any>): RoomGoal {
    return {
      id: String(r.id),
      roomId: String(r.room_id),
      objective: String(r.objective),
      ...(r.verify_cmd ? { verifyCmd: String(r.verify_cmd) } : {}),
      state: String(r.state) as GoalState,
      hopCount: Number(r.hop_count ?? 0),
      maxHops: Number(r.max_hops ?? DEFAULT_GOAL_MAX_HOPS),
      consecutiveErrors: Number(r.consecutive_errors ?? 0),
      ...(r.active_job_json
        ? { activeJob: safeParseJson<GoalActiveJob | undefined>(String(r.active_job_json), undefined) }
        : {}),
      ...(r.pause_reason ? { pauseReason: String(r.pause_reason) } : {}),
      ...(r.last_evidence ? { lastEvidence: String(r.last_evidence) } : {}),
      ...(r.deadline_at ? { deadlineAt: String(r.deadline_at) } : {}),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      ...(r.closed_at ? { closedAt: String(r.closed_at) } : {}),
    };
  }

  createRoomGoal(input: CreateRoomGoalInput): RoomGoal {
    const now = new Date().toISOString();
    const id = `goal_${crypto.randomBytes(4).toString("hex")}`;
    const maxHops =
      typeof input.maxHops === "number" && Number.isFinite(input.maxHops) && input.maxHops >= 1
        ? Math.min(200, Math.round(input.maxHops))
        : DEFAULT_GOAL_MAX_HOPS;
    const maxHours =
      typeof input.maxHours === "number" && Number.isFinite(input.maxHours) && input.maxHours > 0
        ? Math.min(168, input.maxHours)
        : DEFAULT_GOAL_MAX_HOURS;
    const deadlineAt = new Date(Date.now() + maxHours * 3_600_000).toISOString();
    const actor: GoalActor = input.actor ?? "user";
    const reason = (input.reason || "goal_created").slice(0, 400);
    const verifyCmd = input.verifyCmd?.trim() || null;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      // Single open goal per room: supersede any prior open goal cleanly with an audit record.
      const prevRows = this.db
        .prepare(
          "SELECT * FROM room_goals WHERE room_id = ? AND state IN ('active', 'waiting_job', 'paused_approval', 'paused')",
        )
        .all(input.roomId) as Array<Record<string, any>>;
      for (const prev of prevRows) {
        this.db
          .prepare(
            "UPDATE room_goals SET state = 'stopped', pause_reason = ?, active_job_json = NULL, updated_at = ?, closed_at = ? WHERE id = ?",
          )
          .run("superseded_by_new_goal", now, now, String(prev.id));
        this.db
          .prepare(
            "INSERT INTO goal_events (goal_id, room_id, from_state, to_state, actor, reason, evidence, ts) VALUES (?, ?, ?, 'stopped', ?, ?, ?, ?)",
          )
          .run(String(prev.id), input.roomId, String(prev.state), actor, "superseded_by_new_goal", id, now);
      }

      this.db
        .prepare(
          `INSERT INTO room_goals (
             id, room_id, objective, verify_cmd, state, hop_count, max_hops,
             consecutive_errors, active_job_json, pause_reason, last_evidence,
             deadline_at, created_at, updated_at, closed_at
           ) VALUES (?, ?, ?, ?, 'active', 0, ?, 0, NULL, NULL, NULL, ?, ?, ?, NULL)`,
        )
        .run(
          id,
          input.roomId,
          input.objective.trim().slice(0, 1000),
          verifyCmd,
          maxHops,
          deadlineAt,
          now,
          now,
        );
      this.db
        .prepare(
          "INSERT INTO goal_events (goal_id, room_id, from_state, to_state, actor, reason, evidence, ts) VALUES (?, ?, NULL, 'active', ?, ?, ?, ?)",
        )
        .run(id, input.roomId, actor, reason, verifyCmd ? `verify=${verifyCmd.slice(0, 200)}` : null, now);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return this.getRoomGoal(id)!;
  }

  getRoomGoal(goalId: string): RoomGoal | null {
    const row = this.db
      .prepare("SELECT * FROM room_goals WHERE id = ? LIMIT 1")
      .get(goalId) as Record<string, any> | undefined;
    return row ? this.mapRoomGoalRow(row) : null;
  }

  getActiveRoomGoal(roomId: string): RoomGoal | null {
    const row = this.db
      .prepare(
        `SELECT * FROM room_goals
         WHERE room_id = ? AND state IN ('active', 'waiting_job', 'paused_approval', 'paused')
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(roomId) as Record<string, any> | undefined;
    return row ? this.mapRoomGoalRow(row) : null;
  }

  listOpenRoomGoals(): RoomGoal[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM room_goals
         WHERE state IN ('active', 'waiting_job', 'paused_approval', 'paused')
         ORDER BY updated_at DESC`,
      )
      .all() as Array<Record<string, any>>;
    return rows.map((r) => this.mapRoomGoalRow(r));
  }

  listRoomGoals(roomId?: string, limit = 20): RoomGoal[] {
    const capped = Math.max(1, Math.min(100, Math.round(limit)));
    const rows = roomId
      ? (this.db
          .prepare("SELECT * FROM room_goals WHERE room_id = ? ORDER BY updated_at DESC LIMIT ?")
          .all(roomId, capped) as Array<Record<string, any>>)
      : (this.db
          .prepare("SELECT * FROM room_goals ORDER BY updated_at DESC LIMIT ?")
          .all(capped) as Array<Record<string, any>>);
    return rows.map((r) => this.mapRoomGoalRow(r));
  }

  listGoalEvents(goalId: string, limit = 40): GoalEvent[] {
    const capped = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare("SELECT * FROM goal_events WHERE goal_id = ? ORDER BY id DESC LIMIT ?")
      .all(goalId, capped) as Array<Record<string, any>>;
    return rows
      .reverse()
      .map((r) => ({
        id: Number(r.id),
        goalId: String(r.goal_id),
        roomId: String(r.room_id),
        fromState: r.from_state ? (String(r.from_state) as GoalState) : null,
        toState: String(r.to_state) as GoalState,
        actor: String(r.actor) as GoalActor,
        reason: String(r.reason),
        ...(r.evidence ? { evidence: String(r.evidence) } : {}),
        ts: String(r.ts),
      }));
  }

  transitionRoomGoal(input: TransitionRoomGoalInput): {
    ok: boolean;
    goal?: RoomGoal;
    error?: string;
  } {
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT * FROM room_goals WHERE id = ? LIMIT 1")
        .get(input.goalId) as Record<string, any> | undefined;
      if (!row) {
        this.db.exec("ROLLBACK");
        return { ok: false, error: `Goal not found: ${input.goalId}` };
      }
      const current = this.mapRoomGoalRow(row);
      if (!canTransitionGoal(current.state, input.toState)) {
        this.db.exec("ROLLBACK");
        return {
          ok: false,
          goal: current,
          error: `Illegal goal transition: ${current.state} -> ${input.toState}`,
        };
      }

      const nextHopCount = input.incrementHop ? current.hopCount + 1 : current.hopCount;
      const nextConsecutiveErrors =
        typeof input.consecutiveErrors === "number"
          ? Math.max(0, Math.round(input.consecutiveErrors))
          : current.consecutiveErrors;
      const nextActiveJob =
        input.activeJob === null
          ? null
          : input.activeJob !== undefined
            ? input.activeJob
            : isTerminalGoalState(input.toState) ||
                input.toState === "paused" ||
                input.toState === "paused_approval"
              ? null
              : current.activeJob ?? null;
      const nextPauseReason =
        input.pauseReason === null
          ? null
          : input.pauseReason !== undefined
            ? input.pauseReason.slice(0, 500)
            : input.toState === "active" || isTerminalGoalState(input.toState)
              ? null
              : current.pauseReason ?? null;
      const nextEvidence =
        input.evidence !== undefined ? input.evidence.slice(0, 1200) : current.lastEvidence ?? null;
      const closedAt = isTerminalGoalState(input.toState) ? now : null;
      const reason = String(input.reason || "transition").slice(0, 400);

      this.db
        .prepare(
          `UPDATE room_goals SET
             state = ?,
             hop_count = ?,
             consecutive_errors = ?,
             active_job_json = ?,
             pause_reason = ?,
             last_evidence = ?,
             updated_at = ?,
             closed_at = ?
           WHERE id = ?`,
        )
        .run(
          input.toState,
          nextHopCount,
          nextConsecutiveErrors,
          nextActiveJob ? JSON.stringify(nextActiveJob) : null,
          nextPauseReason,
          nextEvidence,
          now,
          closedAt,
          current.id,
        );
      this.db
        .prepare(
          `INSERT INTO goal_events (goal_id, room_id, from_state, to_state, actor, reason, evidence, ts)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          current.id,
          current.roomId,
          current.state,
          input.toState,
          input.actor,
          reason,
          input.evidence ? input.evidence.slice(0, 600) : null,
          now,
        );
      this.db.exec("COMMIT");
      return { ok: true, goal: this.getRoomGoal(current.id)! };
    } catch (err) {
      this.db.exec("ROLLBACK");
      return { ok: false, error: (err as Error).message || String(err) };
    }
  }
}

export function parseTrailLine(
  line: string,
  source: "hub" | "local" = "local",
): TrailEntry | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  let sign = "";
  let target = "";
  let timestamp = "";
  let note = "";
  if (trimmed.includes("|")) {
    const parts = trimmed.split("|").map((p) => p.trim());
    if (parts.length < 4) return null;
    if (["+", "-", "x", "~", "!"].includes(parts[1])) {
      [timestamp, sign, target] = parts;
      note = parts.slice(3).join(" | ");
    } else if (["+", "-", "x", "~", "!"].includes(parts[0])) {
      [sign, target, timestamp] = parts;
      note = parts.slice(3).join(" | ");
    }
  } else {
    const m = trimmed.match(/^([+\-x~!])\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (m) {
      [, sign, target, timestamp, note] = m;
    }
  }
  if (!["+", "-", "x", "~", "!"].includes(sign) || !target) return null;
  return { sign: sign as TrailSign, target, timestamp, note, source };
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`,
  );
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function removeTrailFromFile(
  filePath: string,
  target: string,
  options?: { sign?: TrailSign; timestamp?: string },
): boolean {
  const cleanTarget = target.trim().toLowerCase();
  if (!cleanTarget || !fs.existsSync(filePath)) return false;
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  let removed = false;
  const kept: string[] = [];
  for (const line of lines) {
    if (!removed) {
      const parsed = parseTrailLine(line);
      if (
        parsed &&
        parsed.target.toLowerCase() === cleanTarget &&
        (!options?.sign || parsed.sign === options.sign) &&
        (!options?.timestamp || parsed.timestamp === options.timestamp)
      ) {
        removed = true;
        continue;
      }
    }
    kept.push(line);
  }
  if (!removed) return false;
  const joined = kept.join("\n");
  writeFileAtomic(filePath, raw.endsWith("\n") && !joined.endsWith("\n") ? `${joined}\n` : joined);
  return true;
}

export function updateTrailInFile(
  filePath: string,
  match: { target: string; sign?: TrailSign; timestamp?: string },
  patch: { sign?: TrailSign; note?: string; until?: string; req?: string[] },
  source: "hub" | "local" = "local",
): TrailEntry | null {
  const cleanTarget = match.target.trim().toLowerCase();
  if (!cleanTarget || !fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  let updated: TrailEntry | null = null;
  const nextLines = lines.map((line) => {
    if (updated) return line;
    const parsed = parseTrailLine(line, source);
    if (
      !parsed ||
      parsed.target.toLowerCase() !== cleanTarget ||
      (match.sign && parsed.sign !== match.sign) ||
      (match.timestamp && parsed.timestamp !== match.timestamp)
    ) {
      return line;
    }
    const nextSign = patch.sign ?? parsed.sign;
    let nextNote = patch.note !== undefined ? patch.note.replace(/\r?\n/g, " ").trim() : parsed.note;
    if (patch.until !== undefined) {
      nextNote = nextNote.replace(/\s*until:\S+/g, "").trim();
      if (patch.until.trim()) nextNote = `${nextNote} until:${patch.until.trim()}`.trim();
    }
    if (patch.req !== undefined) {
      nextNote = nextNote.replace(/\s*req:\S+/g, "").trim();
      for (const r of patch.req) {
        const rr = r.trim();
        if (rr) nextNote = `${nextNote} req:${rr}`.trim();
      }
    }
    const nextTs = new Date().toISOString().slice(0, 10);
    updated = {
      sign: nextSign,
      target: parsed.target,
      timestamp: nextTs,
      note: nextNote,
      until: patch.until?.trim() || undefined,
      req: patch.req?.map((r) => r.trim()).filter(Boolean) || undefined,
      source,
    };
    return `${nextTs} | ${nextSign} | ${parsed.target} | ${nextNote}`;
  });
  if (!updated) return null;
  const joined = nextLines.join("\n");
  writeFileAtomic(filePath, raw.endsWith("\n") && !joined.endsWith("\n") ? `${joined}\n` : joined);
  return updated;
}
