import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SCOPED_API_SCOPES = [
  "rooms:read",
  "messages:read",
  "messages:write",
  "schedules:read",
  "schedules:write",
  "templates:read",
  "templates:write",
  "mission:read",
  "audit:read",
  "plugins:read",
] as const;

export type ScopedApiScope = (typeof SCOPED_API_SCOPES)[number];

export interface ScopedApiKeyRecord {
  id: string;
  name: string;
  description?: string;
  prefix: string;
  tokenHash: string;
  scopes: ScopedApiScope[];
  roomIds?: string[];
  enabled: boolean;
  rateLimitPerMin: number;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string | null;
  lastUsedIp?: string | null;
  requestCount: number;
}

export type PublicScopedApiKey = Omit<ScopedApiKeyRecord, "tokenHash">;

export interface CreateScopedApiKeyInput {
  name: string;
  description?: string;
  scopes: ScopedApiScope[];
  roomIds?: string[];
  enabled?: boolean;
  rateLimitPerMin?: number;
  expiresAt?: string | null;
}

export interface UpdateScopedApiKeyInput {
  name?: string;
  description?: string;
  scopes?: ScopedApiScope[];
  roomIds?: string[] | null;
  enabled?: boolean;
  rateLimitPerMin?: number;
  expiresAt?: string | null;
}

export type VerifyApiKeyResult =
  | { ok: true; key: ScopedApiKeyRecord }
  | { ok: false; status: 401 | 403 | 429; error: string };

const VALID_SCOPES = new Set<string>(SCOPED_API_SCOPES);
const TOKEN_RE = /^tcub_([a-f0-9]{8})_([a-f0-9]{32})$/;
const DEFAULT_RATE_LIMIT_PER_MIN = 60;
const RATE_WINDOW_MS = 60_000;

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateApiToken(): { token: string; prefix: string; tokenHash: string } {
  const prefix = crypto.randomBytes(4).toString("hex");
  const secret = crypto.randomBytes(16).toString("hex");
  const token = `tcub_${prefix}_${secret}`;
  return { token, prefix, tokenHash: hashToken(token) };
}

function sanitizeScopes(raw: unknown): ScopedApiScope[] {
  if (!Array.isArray(raw)) return [];
  const out: ScopedApiScope[] = [];
  for (const item of raw) {
    if (typeof item === "string" && VALID_SCOPES.has(item)) {
      if (!out.includes(item as ScopedApiScope)) {
        out.push(item as ScopedApiScope);
      }
    }
  }
  return out;
}

function sanitizeRoomIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = Array.from(
    new Set(
      raw
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ).slice(0, 100);
  return out.length > 0 ? out : undefined;
}

function clampRateLimit(raw: unknown, fallback = DEFAULT_RATE_LIMIT_PER_MIN): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(600, Math.round(n)));
}

function normalizeExpiresAt(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") throw new Error("expiresAt 必须是 ISO 时间字符串");
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error("expiresAt 时间格式无效");
  return new Date(ms).toISOString();
}

export function toPublicScopedApiKey(rec: ScopedApiKeyRecord): PublicScopedApiKey {
  const { tokenHash: _omit, ...pub } = rec;
  return pub;
}

export function extractScopedApiToken(headers: {
  authorization?: string | null;
  xApiKey?: string | null;
}): string | null {
  const auth = (headers.authorization || "").trim();
  if (/^bearer\s+/i.test(auth)) {
    const candidate = auth.replace(/^bearer\s+/i, "").trim();
    if (candidate) return candidate;
  }
  const direct = (headers.xApiKey || "").trim();
  return direct || null;
}

export function isScopedApiTokenFormat(token: string | null | undefined): boolean {
  return Boolean(token && TOKEN_RE.test(token.trim()));
}

export function hasApiScope(key: ScopedApiKeyRecord, scope: ScopedApiScope): boolean {
  return key.scopes.includes(scope);
}

export function canAccessRoom(key: ScopedApiKeyRecord, roomId: string | undefined | null): boolean {
  if (!key.roomIds || key.roomIds.length === 0) return true;
  if (!roomId) return false;
  return key.roomIds.includes(roomId);
}

export class ScopedApiKeyManager {
  readonly filePath: string;
  private keys = new Map<string, ScopedApiKeyRecord>();
  private rateBuckets = new Map<string, { windowStartMs: number; count: number }>();
  private dirtyUsageCount = 0;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-api-keys.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
        keys?: ScopedApiKeyRecord[];
      };
      if (!Array.isArray(parsed.keys)) return;
      for (const item of parsed.keys) {
        if (item && typeof item.id === "string" && typeof item.tokenHash === "string") {
          this.keys.set(item.id, item);
        }
      }
    } catch {
      this.keys.clear();
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, {
      version: 1,
      updatedAt: new Date().toISOString(),
      keys: Array.from(this.keys.values()),
    });
    this.dirtyUsageCount = 0;
  }

  listPublic(): PublicScopedApiKey[] {
    return Array.from(this.keys.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toPublicScopedApiKey);
  }

  getById(id: string): ScopedApiKeyRecord | null {
    return this.keys.get(id) ?? null;
  }

  create(input: CreateScopedApiKeyInput): { key: PublicScopedApiKey; token: string } {
    const name = String(input.name || "").trim();
    if (!name || name.length > 80) {
      throw new Error("API Key 名称不能为空且不超过 80 个字符");
    }
    const scopes = sanitizeScopes(input.scopes);
    if (scopes.length === 0) {
      throw new Error("至少需要勾选 1 个权限 Scope");
    }
    const expiresAt = normalizeExpiresAt(input.expiresAt);
    const { token, prefix, tokenHash } = generateApiToken();
    const now = new Date().toISOString();
    const record: ScopedApiKeyRecord = {
      id: `key_${crypto.randomBytes(6).toString("hex")}`,
      name,
      ...(typeof input.description === "string" && input.description.trim()
        ? { description: input.description.trim().slice(0, 300) }
        : {}),
      prefix,
      tokenHash,
      scopes,
      ...(sanitizeRoomIds(input.roomIds) ? { roomIds: sanitizeRoomIds(input.roomIds) } : {}),
      enabled: input.enabled !== false,
      rateLimitPerMin: clampRateLimit(input.rateLimitPerMin),
      expiresAt,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
      lastUsedIp: null,
      requestCount: 0,
    };
    this.keys.set(record.id, record);
    this.save();
    return { key: toPublicScopedApiKey(record), token };
  }

  update(id: string, input: UpdateScopedApiKeyInput): PublicScopedApiKey {
    const existing = this.keys.get(id);
    if (!existing) throw new Error("API Key 不存在");
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (!name || name.length > 80) {
        throw new Error("API Key 名称不能为空且不超过 80 个字符");
      }
      existing.name = name;
    }
    if (input.description !== undefined) {
      existing.description = String(input.description).trim().slice(0, 300) || undefined;
    }
    if (input.scopes !== undefined) {
      const scopes = sanitizeScopes(input.scopes);
      if (scopes.length === 0) throw new Error("至少需要勾选 1 个权限 Scope");
      existing.scopes = scopes;
    }
    if (input.roomIds !== undefined) {
      if (input.roomIds === null) {
        delete existing.roomIds;
      } else {
        const cleaned = sanitizeRoomIds(input.roomIds);
        if (cleaned) existing.roomIds = cleaned;
        else delete existing.roomIds;
      }
    }
    if (typeof input.enabled === "boolean") {
      existing.enabled = input.enabled;
    }
    if (input.rateLimitPerMin !== undefined) {
      existing.rateLimitPerMin = clampRateLimit(input.rateLimitPerMin, existing.rateLimitPerMin);
    }
    if (input.expiresAt !== undefined) {
      existing.expiresAt = normalizeExpiresAt(input.expiresAt);
    }
    existing.updatedAt = new Date().toISOString();
    this.save();
    return toPublicScopedApiKey(existing);
  }

  rotate(id: string): { key: PublicScopedApiKey; token: string } {
    const existing = this.keys.get(id);
    if (!existing) throw new Error("API Key 不存在");
    const { token, prefix, tokenHash } = generateApiToken();
    existing.prefix = prefix;
    existing.tokenHash = tokenHash;
    existing.updatedAt = new Date().toISOString();
    this.rateBuckets.delete(existing.id);
    this.save();
    return { key: toPublicScopedApiKey(existing), token };
  }

  delete(id: string): boolean {
    const existed = this.keys.delete(id);
    this.rateBuckets.delete(id);
    if (existed) this.save();
    return existed;
  }

  verify(rawToken: string | null, opts?: { clientIp?: string; nowMs?: number }): VerifyApiKeyResult {
    if (!rawToken) {
      return { ok: false, status: 401, error: "Missing Scoped API key (Authorization: Bearer tcub_... or X-Tedcub-Api-Key)" };
    }
    const trimmed = rawToken.trim();
    const match = TOKEN_RE.exec(trimmed);
    if (!match) {
      return { ok: false, status: 401, error: "Invalid API key format" };
    }
    const prefix = match[1];
    const incomingHash = hashToken(trimmed);
    let matched: ScopedApiKeyRecord | null = null;
    for (const candidate of this.keys.values()) {
      if (candidate.prefix === prefix && timingSafeHexEqual(candidate.tokenHash, incomingHash)) {
        matched = candidate;
        break;
      }
    }
    if (!matched) {
      return { ok: false, status: 401, error: "Invalid API key" };
    }
    if (!matched.enabled) {
      return { ok: false, status: 403, error: "API key is disabled" };
    }
    const nowMs = opts?.nowMs ?? Date.now();
    if (matched.expiresAt) {
      const expMs = Date.parse(matched.expiresAt);
      if (Number.isFinite(expMs) && nowMs >= expMs) {
        return { ok: false, status: 403, error: "API key has expired" };
      }
    }

    // Per-key fixed-window rate limiting
    const bucket = this.rateBuckets.get(matched.id);
    if (!bucket || nowMs - bucket.windowStartMs >= RATE_WINDOW_MS) {
      this.rateBuckets.set(matched.id, { windowStartMs: nowMs, count: 1 });
    } else {
      if (bucket.count >= matched.rateLimitPerMin) {
        return {
          ok: false,
          status: 429,
          error: `Rate limit exceeded (${matched.rateLimitPerMin}/min)`,
        };
      }
      bucket.count += 1;
    }

    matched.lastUsedAt = new Date(nowMs).toISOString();
    matched.requestCount += 1;
    if (opts?.clientIp) matched.lastUsedIp = opts.clientIp;
    this.dirtyUsageCount += 1;
    if (this.dirtyUsageCount >= 1) {
      this.save();
    }
    return { ok: true, key: matched };
  }
}
