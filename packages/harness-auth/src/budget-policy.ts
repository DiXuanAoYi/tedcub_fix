import crypto from "node:crypto";
import path from "node:path";

/**
 * Fine-grained Budget & Policy Guard Engine + Tamper-Evident Audit Hash Chain (SE-4).
 */
export interface FineGrainedPolicyConfig {
  globalDailyUsdCap?: number;
  globalDailyTokenCap?: number;
  perRoomDailyUsdCap?: number;
  perRoomDailyTokenCap?: number;
  domainAllowlist?: string[];
  domainDenylist?: string[];
  allowedDirectories?: string[];
  deniedDirectories?: string[];
}

export interface BudgetUsageSnapshot {
  globalDailyUsd: number;
  globalDailyTokens: number;
  roomDailyUsd: number;
  roomDailyTokens: number;
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  code: "ok" | "global_usd_cap" | "global_token_cap" | "room_usd_cap" | "room_token_cap" | "domain_denied" | "domain_not_allowed" | "path_denied" | "path_not_allowed" | "invalid_input";
  reason?: string;
}

export function evaluateBudgetGuard(
  policy: FineGrainedPolicyConfig,
  usage: BudgetUsageSnapshot,
): PolicyEvaluationResult {
  if (typeof policy.globalDailyUsdCap === "number" && policy.globalDailyUsdCap > 0 && usage.globalDailyUsd >= policy.globalDailyUsdCap) {
    return {
      allowed: false,
      code: "global_usd_cap",
      reason: `Global daily USD cap reached ($${usage.globalDailyUsd.toFixed(4)} / $${policy.globalDailyUsdCap.toFixed(2)})`,
    };
  }
  if (typeof policy.globalDailyTokenCap === "number" && policy.globalDailyTokenCap > 0 && usage.globalDailyTokens >= policy.globalDailyTokenCap) {
    return {
      allowed: false,
      code: "global_token_cap",
      reason: `Global daily token cap reached (${usage.globalDailyTokens} / ${policy.globalDailyTokenCap})`,
    };
  }
  if (typeof policy.perRoomDailyUsdCap === "number" && policy.perRoomDailyUsdCap > 0 && usage.roomDailyUsd >= policy.perRoomDailyUsdCap) {
    return {
      allowed: false,
      code: "room_usd_cap",
      reason: `Room daily USD cap reached ($${usage.roomDailyUsd.toFixed(4)} / $${policy.perRoomDailyUsdCap.toFixed(2)})`,
    };
  }
  if (typeof policy.perRoomDailyTokenCap === "number" && policy.perRoomDailyTokenCap > 0 && usage.roomDailyTokens >= policy.perRoomDailyTokenCap) {
    return {
      allowed: false,
      code: "room_token_cap",
      reason: `Room daily token cap reached (${usage.roomDailyTokens} / ${policy.perRoomDailyTokenCap})`,
    };
  }
  return { allowed: true, code: "ok" };
}

function matchHostPattern(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase().trim();
  const pat = pattern.toLowerCase().trim();
  if (!pat) return false;
  if (pat === "*") return true;
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(2);
    return host === suffix || host.endsWith(`.${suffix}`);
  }
  return host === pat;
}

export function evaluateDomainPolicy(
  policy: FineGrainedPolicyConfig,
  rawUrl: string,
): PolicyEvaluationResult {
  let hostname = "";
  try {
    const parsed = new URL(rawUrl);
    hostname = parsed.hostname.toLowerCase();
  } catch {
    return { allowed: false, code: "invalid_input", reason: `Invalid URL: ${rawUrl}` };
  }

  for (const denied of policy.domainDenylist || []) {
    if (matchHostPattern(hostname, denied)) {
      return { allowed: false, code: "domain_denied", reason: `Domain "${hostname}" matches denylist "${denied}"` };
    }
  }

  if (Array.isArray(policy.domainAllowlist) && policy.domainAllowlist.length > 0) {
    const matched = policy.domainAllowlist.some((p) => matchHostPattern(hostname, p));
    if (!matched) {
      return { allowed: false, code: "domain_not_allowed", reason: `Domain "${hostname}" is not in allowlist` };
    }
  }

  return { allowed: true, code: "ok" };
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideDirectory(dir: string, target: string): boolean {
  const rel = path.relative(normalizePathForCompare(dir), normalizePathForCompare(target));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function evaluatePathPolicy(
  policy: FineGrainedPolicyConfig,
  targetPath: string,
): PolicyEvaluationResult {
  if (!targetPath || typeof targetPath !== "string" || !targetPath.trim()) {
    return { allowed: false, code: "invalid_input", reason: "Empty target path" };
  }

  for (const denied of policy.deniedDirectories || []) {
    if (denied && isInsideDirectory(denied, targetPath)) {
      return { allowed: false, code: "path_denied", reason: `Path is inside denied directory: ${denied}` };
    }
  }

  if (Array.isArray(policy.allowedDirectories) && policy.allowedDirectories.length > 0) {
    const ok = policy.allowedDirectories.some((d) => d && isInsideDirectory(d, targetPath));
    if (!ok) {
      return { allowed: false, code: "path_not_allowed", reason: `Path is outside allowed directories` };
    }
  }

  return { allowed: true, code: "ok" };
}

export interface ChainedAuditEntry {
  seq: number;
  timestamp: string;
  action: string;
  actor: string;
  detail?: string;
  prevHash: string;
  hash: string;
}

/**
 * Tamper-evident SHA-256 hash-chained audit ledger.
 */
export class AuditHashChain {
  private readonly entries: ChainedAuditEntry[] = [];

  append(input: { action: string; actor: string; detail?: string; timestamp?: string }): ChainedAuditEntry {
    const seq = this.entries.length + 1;
    const timestamp = input.timestamp || new Date().toISOString();
    const prevHash = this.entries.length > 0 ? this.entries[this.entries.length - 1].hash : "GENESIS";
    const body = JSON.stringify({ seq, timestamp, action: input.action, actor: input.actor, detail: input.detail || "", prevHash });
    const hash = crypto.createHash("sha256").update(body).digest("hex");
    const entry: ChainedAuditEntry = {
      seq,
      timestamp,
      action: input.action,
      actor: input.actor,
      ...(input.detail ? { detail: input.detail } : {}),
      prevHash,
      hash,
    };
    this.entries.push(entry);
    return entry;
  }

  list(): ChainedAuditEntry[] {
    return [...this.entries];
  }

  verify(): { ok: boolean; brokenAtSeq?: number; total: number } {
    let expectedPrev = "GENESIS";
    for (const e of this.entries) {
      if (e.prevHash !== expectedPrev) {
        return { ok: false, brokenAtSeq: e.seq, total: this.entries.length };
      }
      const body = JSON.stringify({
        seq: e.seq,
        timestamp: e.timestamp,
        action: e.action,
        actor: e.actor,
        detail: e.detail || "",
        prevHash: e.prevHash,
      });
      const expectedHash = crypto.createHash("sha256").update(body).digest("hex");
      if (e.hash !== expectedHash) {
        return { ok: false, brokenAtSeq: e.seq, total: this.entries.length };
      }
      expectedPrev = e.hash;
    }
    return { ok: true, total: this.entries.length };
  }
}
