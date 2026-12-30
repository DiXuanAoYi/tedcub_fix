import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface VaultCookieRecord {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number | null;
  isSession?: boolean;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "none" | "lax" | "strict" | "unspecified";
  hostOnly?: boolean;
}

export interface VaultStorageEntry {
  key: string;
  value: string;
}

export interface SessionSnapshotPayload {
  origin?: string;
  cookies: VaultCookieRecord[];
  localStorage?: VaultStorageEntry[];
  sessionStorage?: VaultStorageEntry[];
}

export type SessionHealthStatus = "healthy" | "expiring_soon" | "expired" | "empty";

export interface SessionJwtInsight {
  source: "cookie" | "localStorage";
  name: string;
  expiresAt: number | null;
  subject?: string;
  issuer?: string;
  expired: boolean;
  expiringSoon: boolean;
}

export interface SessionHealthSummary {
  status: SessionHealthStatus;
  totalCookies: number;
  expiredCookies: number;
  expiringSoonCookies: number;
  sessionOnlyCookies: number;
  earliestExpiry: number | null;
  jwtInsights: SessionJwtInsight[];
}

export interface SessionSnapshotMeta {
  id: string;
  name: string;
  domain: string;
  profileId?: string;
  tags: string[];
  notes?: string;
  createdAt: number;
  updatedAt: number;
  cookieCount: number;
  localStorageCount: number;
  health: SessionHealthSummary;
}

interface StoredSessionSnapshot extends SessionSnapshotMeta {
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface SessionAuditEntry {
  id: string;
  ts: number;
  actor: "user" | "mcp" | "cdp_sync" | "system";
  action: string;
  domain?: string;
  snapshotId?: string;
  allowed: boolean;
  detail?: string;
}

export interface PrivacyGuardConfig {
  enabled: boolean;
  blockAiPlaintextCookies: boolean;
  protectedDomains: string[];
}

interface VaultDiskFormat {
  version: 1;
  snapshots: StoredSessionSnapshot[];
  privacyGuard: PrivacyGuardConfig;
  auditLog: SessionAuditEntry[];
}

export interface SessionDiffResult {
  cookiesAdded: Array<{ name: string; domain: string; path: string }>;
  cookiesRemoved: Array<{ name: string; domain: string; path: string }>;
  cookiesChanged: Array<{ name: string; domain: string; path: string; fields: string[] }>;
  localStorageAdded: string[];
  localStorageRemoved: string[];
  localStorageChanged: string[];
}

export interface ExternalCdpBrowserInfo {
  port: number;
  browser: string;
  protocolVersion?: string;
  userAgent?: string;
  webSocketDebuggerUrl?: string;
  openTabsCount: number;
  sampleDomains: string[];
}

export const DEFAULT_PROTECTED_DOMAINS: string[] = [
  "alipay.com",
  "paypal.com",
  "stripe.com",
  "chase.com",
  "bankofamerica.com",
  "icbc.com.cn",
  "cmbchina.com",
  "1password.com",
  "bitwarden.com",
  "accounts.google.com",
  "mail.google.com",
  "outlook.live.com",
  "login.microsoftonline.com",
];

const EXPIRING_SOON_WINDOW_SEC = 24 * 3600;
const MAX_AUDIT_ENTRIES = 200;

export function normalizeDomainKey(raw: string): string {
  const trimmed = (raw || "").trim().toLowerCase();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname.replace(/^\.+/, "").toLowerCase();
    } catch {
      return "";
    }
  }
  return trimmed
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, "")
    .replace(/^\.+/, "")
    .trim();
}

export function tryDecodeJwtToken(raw: string): {
  exp: number | null;
  sub?: string;
  iss?: string;
} | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^Bearer\s+/i, "");
  if (trimmed.length < 24 || trimmed.length > 8192) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  if (!parts[0].startsWith("eyJ")) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const jsonStr = Buffer.from(padded, "base64").toString("utf8");
    const payload = JSON.parse(jsonStr) as Record<string, unknown>;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const exp =
      typeof payload.exp === "number" && Number.isFinite(payload.exp) && payload.exp > 0
        ? Math.floor(payload.exp)
        : null;
    const sub = typeof payload.sub === "string" ? payload.sub.slice(0, 64) : undefined;
    const iss = typeof payload.iss === "string" ? payload.iss.slice(0, 80) : undefined;
    return { exp, sub, iss };
  } catch {
    return null;
  }
}

export function evaluateSessionPayloadHealth(
  payload: SessionSnapshotPayload,
  nowSec = Math.floor(Date.now() / 1000),
): SessionHealthSummary {
  const cookies = Array.isArray(payload.cookies) ? payload.cookies : [];
  const localStorage = Array.isArray(payload.localStorage) ? payload.localStorage : [];

  let expiredCookies = 0;
  let expiringSoonCookies = 0;
  let sessionOnlyCookies = 0;
  let earliestExpiry: number | null = null;
  const jwtInsights: SessionJwtInsight[] = [];

  for (const c of cookies) {
    const isSess = Boolean(c.isSession || c.expires === null || c.expires === undefined);
    if (isSess) {
      sessionOnlyCookies += 1;
    } else if (typeof c.expires === "number" && Number.isFinite(c.expires)) {
      if (c.expires <= nowSec) {
        expiredCookies += 1;
      } else {
        if (earliestExpiry === null || c.expires < earliestExpiry) {
          earliestExpiry = c.expires;
        }
        if (c.expires - nowSec <= EXPIRING_SOON_WINDOW_SEC) {
          expiringSoonCookies += 1;
        }
      }
    }

    const jwt = tryDecodeJwtToken(c.value);
    if (jwt) {
      const expired = jwt.exp !== null && jwt.exp <= nowSec;
      const expiringSoon =
        jwt.exp !== null && jwt.exp > nowSec && jwt.exp - nowSec <= EXPIRING_SOON_WINDOW_SEC;
      if (jwt.exp !== null && jwt.exp > nowSec && (earliestExpiry === null || jwt.exp < earliestExpiry)) {
        earliestExpiry = jwt.exp;
      }
      jwtInsights.push({
        source: "cookie",
        name: c.name,
        expiresAt: jwt.exp,
        subject: jwt.sub,
        issuer: jwt.iss,
        expired,
        expiringSoon,
      });
    }
  }

  for (const item of localStorage) {
    const jwt = tryDecodeJwtToken(item.value);
    if (jwt) {
      const expired = jwt.exp !== null && jwt.exp <= nowSec;
      const expiringSoon =
        jwt.exp !== null && jwt.exp > nowSec && jwt.exp - nowSec <= EXPIRING_SOON_WINDOW_SEC;
      if (jwt.exp !== null && jwt.exp > nowSec && (earliestExpiry === null || jwt.exp < earliestExpiry)) {
        earliestExpiry = jwt.exp;
      }
      jwtInsights.push({
        source: "localStorage",
        name: item.key,
        expiresAt: jwt.exp,
        subject: jwt.sub,
        issuer: jwt.iss,
        expired,
        expiringSoon,
      });
    }
  }

  const anyJwtExpired = jwtInsights.some((j) => j.expired);
  const anyJwtExpiringSoon = jwtInsights.some((j) => j.expiringSoon);

  let status: SessionHealthStatus = "healthy";
  if (cookies.length === 0 && localStorage.length === 0) {
    status = "empty";
  } else if (
    (cookies.length > 0 && expiredCookies === cookies.length) ||
    anyJwtExpired
  ) {
    status = "expired";
  } else if (expiredCookies > 0 || expiringSoonCookies > 0 || anyJwtExpiringSoon) {
    status = "expiring_soon";
  }

  return {
    status,
    totalCookies: cookies.length,
    expiredCookies,
    expiringSoonCookies,
    sessionOnlyCookies,
    earliestExpiry,
    jwtInsights: jwtInsights.slice(0, 16),
  };
}

export function diffSessionPayloads(
  base: SessionSnapshotPayload,
  target: SessionSnapshotPayload,
): SessionDiffResult {
  const cookieKey = (c: VaultCookieRecord) =>
    `${normalizeDomainKey(c.domain)}\t${c.path || "/"}\t${c.name}`;

  const baseMap = new Map<string, VaultCookieRecord>();
  for (const c of base.cookies || []) baseMap.set(cookieKey(c), c);

  const targetMap = new Map<string, VaultCookieRecord>();
  for (const c of target.cookies || []) targetMap.set(cookieKey(c), c);

  const cookiesAdded: SessionDiffResult["cookiesAdded"] = [];
  const cookiesRemoved: SessionDiffResult["cookiesRemoved"] = [];
  const cookiesChanged: SessionDiffResult["cookiesChanged"] = [];

  for (const [k, tc] of targetMap.entries()) {
    const bc = baseMap.get(k);
    if (!bc) {
      cookiesAdded.push({ name: tc.name, domain: tc.domain, path: tc.path || "/" });
    } else {
      const fields: string[] = [];
      if (bc.value !== tc.value) fields.push("value");
      if ((bc.expires ?? null) !== (tc.expires ?? null)) fields.push("expires");
      if (Boolean(bc.secure) !== Boolean(tc.secure)) fields.push("secure");
      if (Boolean(bc.httpOnly) !== Boolean(tc.httpOnly)) fields.push("httpOnly");
      if ((bc.sameSite || "unspecified") !== (tc.sameSite || "unspecified")) fields.push("sameSite");
      if (fields.length > 0) {
        cookiesChanged.push({ name: tc.name, domain: tc.domain, path: tc.path || "/", fields });
      }
    }
  }

  for (const [k, bc] of baseMap.entries()) {
    if (!targetMap.has(k)) {
      cookiesRemoved.push({ name: bc.name, domain: bc.domain, path: bc.path || "/" });
    }
  }

  const baseLs = new Map<string, string>(
    (base.localStorage || []).map((e) => [e.key, e.value]),
  );
  const targetLs = new Map<string, string>(
    (target.localStorage || []).map((e) => [e.key, e.value]),
  );

  const localStorageAdded: string[] = [];
  const localStorageRemoved: string[] = [];
  const localStorageChanged: string[] = [];

  for (const [k, v] of targetLs.entries()) {
    if (!baseLs.has(k)) localStorageAdded.push(k);
    else if (baseLs.get(k) !== v) localStorageChanged.push(k);
  }
  for (const k of baseLs.keys()) {
    if (!targetLs.has(k)) localStorageRemoved.push(k);
  }

  return {
    cookiesAdded,
    cookiesRemoved,
    cookiesChanged,
    localStorageAdded,
    localStorageRemoved,
    localStorageChanged,
  };
}

export class BrowserSessionVault {
  private readonly vaultFile: string;
  private readonly keyFile: string;
  private key: Buffer;
  private state: VaultDiskFormat;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.vaultFile = path.join(dataDir, "browser-session-vault.json");
    this.keyFile = path.join(dataDir, "browser-session-vault.key");
    this.key = this.loadOrCreateKey();
    this.state = this.loadState();
  }

  private loadOrCreateKey(): Buffer {
    try {
      if (fs.existsSync(this.keyFile)) {
        const raw = fs.readFileSync(this.keyFile, "utf8").trim();
        const buf = Buffer.from(raw, "hex");
        if (buf.length === 32) return buf;
      }
    } catch {
      // Fall through to regenerate
    }
    const generated = crypto.randomBytes(32);
    try {
      fs.writeFileSync(this.keyFile, generated.toString("hex"), { encoding: "utf8", mode: 0o600 });
    } catch {
      // Ignore file permission errors on Windows
    }
    return generated;
  }

  private loadState(): VaultDiskFormat {
    const fallback: VaultDiskFormat = {
      version: 1,
      snapshots: [],
      privacyGuard: {
        enabled: true,
        blockAiPlaintextCookies: true,
        protectedDomains: [...DEFAULT_PROTECTED_DOMAINS],
      },
      auditLog: [],
    };
    try {
      if (!fs.existsSync(this.vaultFile)) return fallback;
      const parsed = JSON.parse(fs.readFileSync(this.vaultFile, "utf8")) as Partial<VaultDiskFormat>;
      return {
        version: 1,
        snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
        privacyGuard: {
          enabled: parsed.privacyGuard?.enabled ?? true,
          blockAiPlaintextCookies: parsed.privacyGuard?.blockAiPlaintextCookies ?? true,
          protectedDomains: Array.isArray(parsed.privacyGuard?.protectedDomains)
            ? parsed.privacyGuard.protectedDomains.map(normalizeDomainKey).filter(Boolean)
            : [...DEFAULT_PROTECTED_DOMAINS],
        },
        auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, MAX_AUDIT_ENTRIES) : [],
      };
    } catch {
      return fallback;
    }
  }

  private saveState(): void {
    try {
      const tmp = `${this.vaultFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, this.vaultFile);
    } catch {
      fs.writeFileSync(this.vaultFile, JSON.stringify(this.state, null, 2), "utf8");
    }
  }

  private encryptPayload(payload: SessionSnapshotPayload): {
    iv: string;
    authTag: string;
    ciphertext: string;
  } {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64"),
      ciphertext: encrypted.toString("base64"),
    };
  }

  private decryptPayload(record: StoredSessionSnapshot): SessionSnapshotPayload {
    const iv = Buffer.from(record.iv, "base64");
    const authTag = Buffer.from(record.authTag, "base64");
    const ciphertext = Buffer.from(record.ciphertext, "base64");
    const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString("utf8")) as SessionSnapshotPayload;
  }

  private toMeta(rec: StoredSessionSnapshot): SessionSnapshotMeta {
    return {
      id: rec.id,
      name: rec.name,
      domain: rec.domain,
      profileId: rec.profileId,
      tags: rec.tags,
      notes: rec.notes,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      cookieCount: rec.cookieCount,
      localStorageCount: rec.localStorageCount,
      health: rec.health,
    };
  }

  recordAudit(entry: Omit<SessionAuditEntry, "id" | "ts">): SessionAuditEntry {
    const full: SessionAuditEntry = {
      id: `aud_${crypto.randomBytes(6).toString("hex")}`,
      ts: Date.now(),
      ...entry,
    };
    this.state.auditLog.unshift(full);
    if (this.state.auditLog.length > MAX_AUDIT_ENTRIES) {
      this.state.auditLog.length = MAX_AUDIT_ENTRIES;
    }
    this.saveState();
    return full;
  }

  listAuditLog(limit = 50): SessionAuditEntry[] {
    return this.state.auditLog.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT_ENTRIES)));
  }

  getPrivacyGuard(): PrivacyGuardConfig {
    return {
      enabled: this.state.privacyGuard.enabled,
      blockAiPlaintextCookies: this.state.privacyGuard.blockAiPlaintextCookies,
      protectedDomains: [...this.state.privacyGuard.protectedDomains],
    };
  }

  updatePrivacyGuard(patch: Partial<PrivacyGuardConfig>): PrivacyGuardConfig {
    if (typeof patch.enabled === "boolean") {
      this.state.privacyGuard.enabled = patch.enabled;
    }
    if (typeof patch.blockAiPlaintextCookies === "boolean") {
      this.state.privacyGuard.blockAiPlaintextCookies = patch.blockAiPlaintextCookies;
    }
    if (Array.isArray(patch.protectedDomains)) {
      const dedup = new Set<string>();
      for (const raw of patch.protectedDomains) {
        const clean = normalizeDomainKey(raw);
        if (clean) dedup.add(clean);
      }
      this.state.privacyGuard.protectedDomains = Array.from(dedup);
    }
    this.saveState();
    return this.getPrivacyGuard();
  }

  isDomainProtected(rawDomain: string): boolean {
    if (!this.state.privacyGuard.enabled) return false;
    const host = normalizeDomainKey(rawDomain);
    if (!host) return false;
    return this.state.privacyGuard.protectedDomains.some(
      (rule) => host === rule || host.endsWith(`.${rule}`),
    );
  }

  listSnapshots(domainFilter?: string): SessionSnapshotMeta[] {
    const cleanFilter = domainFilter ? normalizeDomainKey(domainFilter) : "";
    const nowSec = Math.floor(Date.now() / 1000);
    const out: SessionSnapshotMeta[] = [];
    for (const rec of this.state.snapshots) {
      if (
        cleanFilter &&
        rec.domain !== cleanFilter &&
        !rec.domain.endsWith(`.${cleanFilter}`) &&
        !rec.domain.includes(cleanFilter)
      ) {
        continue;
      }
      // Refresh health dynamically against current clock using stored earliestExpiry/payload
      let meta = this.toMeta(rec);
      try {
        const decrypted = this.decryptPayload(rec);
        meta = { ...meta, health: evaluateSessionPayloadHealth(decrypted, nowSec) };
      } catch {
        // Keep cached health if decrypt fails
      }
      out.push(meta);
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  saveSnapshot(input: {
    id?: string;
    name: string;
    domain: string;
    profileId?: string;
    tags?: string[];
    notes?: string;
    payload: SessionSnapshotPayload;
  }): SessionSnapshotMeta {
    const domain = normalizeDomainKey(input.domain);
    if (!domain) {
      throw new Error("Invalid domain for session snapshot");
    }
    const name = (input.name || "").trim() || `${domain} snapshot`;
    const cleanPayload: SessionSnapshotPayload = {
      origin: input.payload.origin || `https://${domain}`,
      cookies: Array.isArray(input.payload.cookies) ? input.payload.cookies : [],
      localStorage: Array.isArray(input.payload.localStorage) ? input.payload.localStorage : [],
      sessionStorage: Array.isArray(input.payload.sessionStorage) ? input.payload.sessionStorage : [],
    };
    const health = evaluateSessionPayloadHealth(cleanPayload);
    const enc = this.encryptPayload(cleanPayload);
    const now = Date.now();
    const tags = Array.isArray(input.tags)
      ? Array.from(new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))).slice(0, 12)
      : [];

    const existingIdx = input.id
      ? this.state.snapshots.findIndex((s) => s.id === input.id)
      : -1;

    const stored: StoredSessionSnapshot = {
      id: existingIdx >= 0 ? this.state.snapshots[existingIdx].id : `sess_${crypto.randomBytes(6).toString("hex")}`,
      name,
      domain,
      profileId: input.profileId?.trim() || undefined,
      tags,
      notes: input.notes?.trim() || undefined,
      createdAt: existingIdx >= 0 ? this.state.snapshots[existingIdx].createdAt : now,
      updatedAt: now,
      cookieCount: cleanPayload.cookies.length,
      localStorageCount: cleanPayload.localStorage?.length || 0,
      health,
      ...enc,
    };

    if (existingIdx >= 0) {
      this.state.snapshots[existingIdx] = stored;
    } else {
      this.state.snapshots.unshift(stored);
    }
    this.saveState();
    this.recordAudit({
      actor: "user",
      action: existingIdx >= 0 ? "snapshot_update" : "snapshot_create",
      domain,
      snapshotId: stored.id,
      allowed: true,
      detail: `${name} (${stored.cookieCount} cookies, ${stored.localStorageCount} localStorage)`,
    });
    return this.toMeta(stored);
  }

  getSnapshotPayload(
    id: string,
    actor: SessionAuditEntry["actor"] = "user",
  ): { meta: SessionSnapshotMeta; payload: SessionSnapshotPayload } {
    const rec = this.state.snapshots.find((s) => s.id === id);
    if (!rec) {
      throw new Error(`Session snapshot not found: ${id}`);
    }
    if (actor === "mcp" && this.isDomainProtected(rec.domain)) {
      this.recordAudit({
        actor: "mcp",
        action: "snapshot_apply_blocked",
        domain: rec.domain,
        snapshotId: rec.id,
        allowed: false,
        detail: "Blocked by Privacy Guard protected domain rule",
      });
      throw new Error(`Domain ${rec.domain} is protected by Privacy Guard and cannot be accessed by MCP.`);
    }
    const payload = this.decryptPayload(rec);
    const meta = {
      ...this.toMeta(rec),
      health: evaluateSessionPayloadHealth(payload),
    };
    this.recordAudit({
      actor,
      action: "snapshot_restore",
      domain: rec.domain,
      snapshotId: rec.id,
      allowed: true,
      detail: `${rec.name} (${payload.cookies.length} cookies)`,
    });
    return { meta, payload };
  }

  deleteSnapshot(id: string): boolean {
    const idx = this.state.snapshots.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    const removed = this.state.snapshots.splice(idx, 1)[0];
    this.saveState();
    this.recordAudit({
      actor: "user",
      action: "snapshot_delete",
      domain: removed.domain,
      snapshotId: removed.id,
      allowed: true,
      detail: removed.name,
    });
    return true;
  }

  diffSnapshots(baseId: string, targetId: string): SessionDiffResult {
    const baseRec = this.state.snapshots.find((s) => s.id === baseId);
    const targetRec = this.state.snapshots.find((s) => s.id === targetId);
    if (!baseRec || !targetRec) {
      throw new Error("Both baseId and targetId must reference existing snapshots");
    }
    return diffSessionPayloads(this.decryptPayload(baseRec), this.decryptPayload(targetRec));
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 900): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes local loopback Chromium CDP debugging endpoints (Chrome / Edge / Brave launched with
 * `--remote-debugging-port=<port>`). Uses only official localhost CDP HTTP discovery endpoints.
 */
export async function probeLocalCdpBrowsers(
  ports: number[] = [9222, 9223, 9224, 9229],
): Promise<ExternalCdpBrowserInfo[]> {
  const uniquePorts = Array.from(
    new Set(ports.filter((p) => Number.isInteger(p) && p >= 1024 && p <= 65535)),
  );
  const results = await Promise.all(
    uniquePorts.map(async (port): Promise<ExternalCdpBrowserInfo | null> => {
      const version = await fetchJsonWithTimeout<Record<string, string>>(
        `http://127.0.0.1:${port}/json/version`,
        800,
      );
      if (!version || typeof version.webSocketDebuggerUrl !== "string") return null;
      const targets =
        (await fetchJsonWithTimeout<Array<{ type?: string; url?: string }>>(
          `http://127.0.0.1:${port}/json/list`,
          800,
        )) || [];
      const pageTargets = targets.filter((t) => t.type === "page" && typeof t.url === "string");
      const domainSet = new Set<string>();
      for (const t of pageTargets) {
        const d = normalizeDomainKey(t.url || "");
        if (d && d !== "newtab") domainSet.add(d);
      }
      return {
        port,
        browser: version.Browser || "Chromium",
        protocolVersion: version["Protocol-Version"],
        userAgent: version["User-Agent"],
        webSocketDebuggerUrl: version.webSocketDebuggerUrl,
        openTabsCount: pageTargets.length,
        sampleDomains: Array.from(domainSet).slice(0, 10),
      };
    }),
  );
  return results.filter((x): x is ExternalCdpBrowserInfo => x !== null);
}

/**
 * Connects to a local loopback CDP WebSocket endpoint and invokes standard CDP `Storage.getCookies`
 * (falling back to `Network.getAllCookies`) to read cookies for the requested domain(s).
 */
export async function fetchCookiesFromExternalCdp(options: {
  port: number;
  domainFilter?: string;
  timeoutMs?: number;
}): Promise<{
  browser: string;
  cookies: VaultCookieRecord[];
  domains: string[];
}> {
  const { port, domainFilter, timeoutMs = 5000 } = options;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("Invalid loopback CDP port");
  }
  const version = await fetchJsonWithTimeout<Record<string, string>>(
    `http://127.0.0.1:${port}/json/version`,
    1200,
  );
  if (!version || typeof version.webSocketDebuggerUrl !== "string") {
    throw new Error(
      `No Chromium CDP endpoint found on 127.0.0.1:${port}. Launch Chrome/Edge with --remote-debugging-port=${port}.`,
    );
  }
  const wsUrl = version.webSocketDebuggerUrl;
  if (!/^ws:\/\/(127\.0\.0\.1|localhost):\d+\//i.test(wsUrl)) {
    throw new Error("Refusing non-loopback CDP WebSocket URL");
  }

  const WsCtor = (globalThis as unknown as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!WsCtor) {
    throw new Error("WebSocket client is unavailable in current Node runtime");
  }

  const rawCookies = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
    const ws = new WsCtor(wsUrl);
    let settled = false;
    let triedFallback = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error("Timed out reading cookies from local CDP endpoint"));
    }, timeoutMs);

    const finish = (err: Error | null, data?: Array<Record<string, unknown>>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve(data || []);
    };

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method: "Storage.getCookies", params: {} }));
    });

    ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number;
          result?: { cookies?: Array<Record<string, unknown>> };
          error?: { message?: string };
        };
        if (msg.id === 1) {
          if (msg.result && Array.isArray(msg.result.cookies)) {
            finish(null, msg.result.cookies);
            return;
          }
          if (!triedFallback) {
            triedFallback = true;
            ws.send(JSON.stringify({ id: 2, method: "Network.getAllCookies", params: {} }));
            return;
          }
          finish(new Error(msg.error?.message || "CDP Storage.getCookies failed"));
        } else if (msg.id === 2) {
          if (msg.result && Array.isArray(msg.result.cookies)) {
            finish(null, msg.result.cookies);
          } else {
            finish(new Error(msg.error?.message || "CDP Network.getAllCookies failed"));
          }
        }
      } catch (e) {
        finish(e instanceof Error ? e : new Error(String(e)));
      }
    });

    ws.addEventListener("error", () => {
      finish(new Error(`Failed to connect to local CDP WebSocket on port ${port}`));
    });
  });

  const cleanFilter = domainFilter ? normalizeDomainKey(domainFilter) : "";
  const domainSet = new Set<string>();
  const cookies: VaultCookieRecord[] = [];

  for (const c of rawCookies) {
    const name = typeof c.name === "string" ? c.name : "";
    const value = typeof c.value === "string" ? c.value : "";
    const rawDomain = typeof c.domain === "string" ? c.domain : "";
    const cleanHost = normalizeDomainKey(rawDomain);
    if (!name || !cleanHost) continue;
    if (cleanFilter && cleanHost !== cleanFilter && !cleanHost.endsWith(`.${cleanFilter}`)) {
      continue;
    }
    const expNum = typeof c.expires === "number" && Number.isFinite(c.expires) ? c.expires : -1;
    const isSession = Boolean(c.session) || expNum <= 0;
    const rawSameSite = typeof c.sameSite === "string" ? c.sameSite.toLowerCase() : "";
    const sameSite: VaultCookieRecord["sameSite"] =
      rawSameSite === "none"
        ? "none"
        : rawSameSite === "strict"
          ? "strict"
          : rawSameSite === "lax"
            ? "lax"
            : "unspecified";
    domainSet.add(cleanHost);
    cookies.push({
      name,
      value,
      domain: rawDomain,
      path: typeof c.path === "string" && c.path ? c.path : "/",
      expires: isSession ? null : Math.floor(expNum),
      isSession,
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      sameSite,
      hostOnly: !rawDomain.startsWith("."),
    });
  }

  return {
    browser: version.Browser || "Chromium",
    cookies,
    domains: Array.from(domainSet).sort(),
  };
}
