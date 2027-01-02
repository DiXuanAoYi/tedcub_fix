import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  attributeEvolutionRootCause,
  distillDefensivePatch,
  type EvolutionDistilledPatch,
  type EvolutionRegressionGuard,
  type EvolutionRootCause,
} from "./evolution-intelligence.js";

export type {
  EvolutionDistilledPatch,
  EvolutionPatchTarget,
  EvolutionRegressionGuard,
  EvolutionRootCause,
  EvolutionRootCauseDimension,
  SandboxParetoGateResult,
} from "./evolution-intelligence.js";
export {
  attributeEvolutionRootCause,
  distillDefensivePatch,
  evaluateSandboxParetoGate,
} from "./evolution-intelligence.js";

/**
 * Unified Full-Stack Self-Evolution Store (SE-1 + NS-1 + NS-2).
 *
 * Persists all evolution proposals (frontend probes, backend runtime, Frustration Circuit Breaker,
 * DreamEngine semantic conflicts, MCP & custom plugins), mute rules, probe config, 7-day health
 * trend, undo-clear snapshot, and an immutable audit ledger.
 */

export type EvolutionSource =
  | "frontend_probe"
  | "backend_runtime"
  | "frustration"
  | "dream"
  | "mcp"
  | "plugin"
  | "manual";

export type EvolutionCategory =
  | "theme"
  | "perf"
  | "error"
  | "ux"
  | "backend"
  | "memory"
  | "agent";

export type EvolutionSeverity = "P0" | "P1" | "P2";

export type EvolutionStatus =
  | "open"
  | "dispatched"
  | "resolved"
  | "verified"
  | "regressed"
  | "ignored";

export interface EvolutionEnvSnapshot {
  skin?: string;
  theme?: string;
  viewport?: string;
  route?: string;
  version?: string;
}

export interface EvolutionProposalRecord {
  id: string;
  fingerprint: string;
  source: EvolutionSource;
  category: EvolutionCategory;
  severity: EvolutionSeverity;
  status: EvolutionStatus;
  title: string;
  titleEn: string;
  evidence: string;
  stack?: string;
  breadcrumbs?: string[];
  env?: EvolutionEnvSnapshot;
  recommendation: string;
  recommendationEn: string;
  promptForAi: string;
  occurrences: number;
  regressionCount: number;
  createdAt: string;
  updatedAt: string;
  dispatchedRoomId?: string;
  dispatchedAt?: string;
  resolvedAt?: string;
  verifiedAt?: string;
  resolutionNote?: string;
  sandboxWorktreeId?: string;
  sandboxBranch?: string;
  sandboxPath?: string;
  /** Phase 2: 5-dimension deterministic root-cause attribution. */
  rootCause?: EvolutionRootCause;
  /** Phase 2: Auto-distilled defensive rule / skill patch draft for human review. */
  distilledPatch?: EvolutionDistilledPatch;
}

export interface EvolutionProposalInput {
  fingerprint: string;
  source?: EvolutionSource;
  category: EvolutionCategory;
  severity: EvolutionSeverity;
  title: string;
  titleEn?: string;
  evidence: string;
  stack?: string;
  breadcrumbs?: string[];
  env?: EvolutionEnvSnapshot;
  recommendation: string;
  recommendationEn?: string;
  promptForAi: string;
}

export interface EvolutionMuteRule {
  id: string;
  pattern: string;
  field: "fingerprint" | "title" | "evidence" | "any";
  note?: string;
  createdAt: string;
}

export interface EvolutionProbeConfig {
  enabledProbes: Record<string, boolean>;
  longTaskThresholdMs: number;
  rageClickThreshold: number;
  autoDreamIdleMinutes: number;
  pauseDuringMedia: boolean;
}

export interface EvolutionAuditEntry {
  id: string;
  at: string;
  action:
    | "record"
    | "dispatch"
    | "resolve"
    | "verify"
    | "regress"
    | "ignore"
    | "restore"
    | "delete"
    | "clear"
    | "undo_clear"
    | "import"
    | "sandbox_create"
    | "sandbox_verify"
    | "sandbox_apply"
    | "sandbox_discard"
    | "dream_sync"
    | "distill_patch"
    | "patch_status"
    | "guard_minted"
    | "guard_tripped";
  proposalId?: string;
  actor: string;
  detail: string;
}

export interface EvolutionDailyBucket {
  date: string; // YYYY-MM-DD
  opened: number;
  resolved: number;
  regressed: number;
  healthScore: number;
}

export interface EvolutionEvent {
  type:
    | "proposal_upserted"
    | "proposal_updated"
    | "bulk_updated"
    | "config_updated"
    | "mute_rules_updated"
    | "cleared"
    | "restored";
  at: string;
  proposal?: EvolutionProposalRecord;
  healthScore: number;
}

interface EvolutionUndoSnapshot {
  token: string;
  expiresAt: number;
  proposals: EvolutionProposalRecord[];
}

interface EvolutionStoreFile {
  proposals: EvolutionProposalRecord[];
  muteRules: EvolutionMuteRule[];
  regressionGuards: EvolutionRegressionGuard[];
  config: EvolutionProbeConfig;
  auditLog: EvolutionAuditEntry[];
  dailyBuckets: EvolutionDailyBucket[];
}

const MAX_PROPOSALS = 300;
const MAX_GUARDS = 120;
const MAX_AUDIT = 250;
const MAX_DAILY_BUCKETS = 14;
const UNDO_TTL_MS = 5 * 60_000;

export const DEFAULT_PROBE_CONFIG: EvolutionProbeConfig = {
  enabledProbes: {
    "js-errors": true,
    "promise-rejections": true,
    "rage-clicks": true,
    "long-tasks": true,
    "theme-contrast": true,
    "network-5xx": true,
  },
  longTaskThresholdMs: 220,
  rageClickThreshold: 4,
  autoDreamIdleMinutes: 30,
  pauseDuringMedia: true,
};

/**
 * Redacts API keys, bearer tokens, JWTs, cookies, emails, and user home paths before
 * persistence, AI dispatch, or export.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return "";
  let out = String(input);
  // Bearer / Authorization headers
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-~+/]+=*/gi, "$1[REDACTED_TOKEN]");
  // Cookie header values
  out = out.replace(/((?:Cookie|Set-Cookie)\s*[:=]\s*)([^\r\n;]{6,})/gi, "$1[REDACTED_COOKIE]");
  // Common API keys (OpenAI, Anthropic, GitHub, Google, Slack, AWS)
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{12,}|sk-ant-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED_KEY]");
  // JWT tokens (3 base64url segments starting with eyJ)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]");
  // Email addresses
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]");
  // User home directory names (Windows & POSIX)
  out = out.replace(/([A-Za-z]:\\Users\\)([^\\/\s"']+)/g, "$1<user>");
  out = out.replace(/(\/(?:Users|home)\/)([^/\s"']+)/g, "$1<user>");
  return out;
}

export function computeHealthScore(proposals: readonly EvolutionProposalRecord[]): number {
  let penalty = 0;
  for (const p of proposals) {
    if (p.status === "ignored" || p.status === "resolved" || p.status === "verified") continue;
    if (p.status === "regressed") {
      penalty += p.severity === "P0" ? 22 : 14;
      continue;
    }
    if (p.status === "dispatched") {
      penalty += p.severity === "P0" ? 6 : 2;
      continue;
    }
    // open
    if (p.severity === "P0") penalty += 18;
    else if (p.severity === "P1") penalty += 8;
    else penalty += 3;
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

function matchesMuteRule(input: EvolutionProposalInput, rule: EvolutionMuteRule): boolean {
  try {
    const re = new RegExp(rule.pattern, "i");
    if (rule.field === "fingerprint") return re.test(input.fingerprint);
    if (rule.field === "title") return re.test(input.title) || re.test(input.titleEn || "");
    if (rule.field === "evidence") return re.test(input.evidence);
    return (
      re.test(input.fingerprint) ||
      re.test(input.title) ||
      re.test(input.titleEn || "") ||
      re.test(input.evidence)
    );
  } catch {
    const needle = rule.pattern.toLowerCase();
    if (!needle) return false;
    return (
      input.fingerprint.toLowerCase().includes(needle) ||
      input.title.toLowerCase().includes(needle) ||
      input.evidence.toLowerCase().includes(needle)
    );
  }
}

export class EvolutionStore {
  private readonly storePath: string;
  private data: EvolutionStoreFile;
  private listeners = new Set<(ev: EvolutionEvent) => void>();
  private lastUndo: EvolutionUndoSnapshot | null = null;
  private recentRateMap = new Map<string, { count: number; windowStart: number }>();

  constructor(options: { dataDir: string }) {
    this.storePath = path.join(options.dataDir, "evolution-store.json");
    this.data = this.loadOrInit();
  }

  private loadOrInit(): EvolutionStoreFile {
    if (fs.existsSync(this.storePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as Partial<EvolutionStoreFile>;
        return {
          proposals: Array.isArray(parsed.proposals) ? parsed.proposals.slice(0, MAX_PROPOSALS) : [],
          muteRules: Array.isArray(parsed.muteRules) ? parsed.muteRules : [],
          regressionGuards: Array.isArray(parsed.regressionGuards)
            ? parsed.regressionGuards.slice(0, MAX_GUARDS)
            : [],
          config: {
            ...DEFAULT_PROBE_CONFIG,
            ...(parsed.config || {}),
            enabledProbes: {
              ...DEFAULT_PROBE_CONFIG.enabledProbes,
              ...(parsed.config?.enabledProbes || {}),
            },
          },
          auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, MAX_AUDIT) : [],
          dailyBuckets: Array.isArray(parsed.dailyBuckets)
            ? parsed.dailyBuckets.slice(-MAX_DAILY_BUCKETS)
            : [],
        };
      } catch {
        // Fall back to clean store
      }
    }
    return {
      proposals: [],
      muteRules: [],
      regressionGuards: [],
      config: { ...DEFAULT_PROBE_CONFIG, enabledProbes: { ...DEFAULT_PROBE_CONFIG.enabledProbes } },
      auditLog: [],
      dailyBuckets: [],
    };
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Non-fatal
    }
  }

  private emit(type: EvolutionEvent["type"], proposal?: EvolutionProposalRecord): void {
    const ev: EvolutionEvent = {
      type,
      at: new Date().toISOString(),
      ...(proposal ? { proposal: { ...proposal } } : {}),
      healthScore: this.getHealthScore(),
    };
    for (const fn of this.listeners) {
      try {
        fn(ev);
      } catch {
        // ignore broken SSE listener
      }
    }
  }

  private pushAudit(entry: Omit<EvolutionAuditEntry, "id" | "at">): void {
    const item: EvolutionAuditEntry = {
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      at: new Date().toISOString(),
      ...entry,
    };
    this.data.auditLog.unshift(item);
    if (this.data.auditLog.length > MAX_AUDIT) {
      this.data.auditLog = this.data.auditLog.slice(0, MAX_AUDIT);
    }
  }

  private touchDailyBucket(delta: { opened?: number; resolved?: number; regressed?: number }): void {
    const today = new Date().toISOString().slice(0, 10);
    let bucket = this.data.dailyBuckets.find((b) => b.date === today);
    if (!bucket) {
      bucket = { date: today, opened: 0, resolved: 0, regressed: 0, healthScore: this.getHealthScore() };
      this.data.dailyBuckets.push(bucket);
      if (this.data.dailyBuckets.length > MAX_DAILY_BUCKETS) {
        this.data.dailyBuckets = this.data.dailyBuckets.slice(-MAX_DAILY_BUCKETS);
      }
    }
    if (delta.opened) bucket.opened += delta.opened;
    if (delta.resolved) bucket.resolved += delta.resolved;
    if (delta.regressed) bucket.regressed += delta.regressed;
    bucket.healthScore = this.getHealthScore();
  }

  subscribe(fn: (ev: EvolutionEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  getHealthScore(): number {
    return computeHealthScore(this.data.proposals);
  }

  getState(): {
    proposals: EvolutionProposalRecord[];
    healthScore: number;
    counts: Record<EvolutionStatus, number>;
    trend7d: EvolutionDailyBucket[];
    config: EvolutionProbeConfig;
    muteRules: EvolutionMuteRule[];
    regressionGuards: EvolutionRegressionGuard[];
    auditLog: EvolutionAuditEntry[];
    canUndoClear: boolean;
  } {
    const counts: Record<EvolutionStatus, number> = {
      open: 0,
      dispatched: 0,
      resolved: 0,
      verified: 0,
      regressed: 0,
      ignored: 0,
    };
    for (const p of this.data.proposals) {
      counts[p.status] = (counts[p.status] || 0) + 1;
    }
    const now = Date.now();
    const canUndoClear = Boolean(this.lastUndo && this.lastUndo.expiresAt > now);
    return {
      proposals: this.data.proposals.map((p) => ({ ...p })),
      healthScore: this.getHealthScore(),
      counts,
      trend7d: this.data.dailyBuckets.slice(-7).map((b) => ({ ...b })),
      config: { ...this.data.config, enabledProbes: { ...this.data.config.enabledProbes } },
      muteRules: this.data.muteRules.map((r) => ({ ...r })),
      regressionGuards: this.data.regressionGuards.map((g) => ({ ...g })),
      auditLog: this.data.auditLog.slice(0, 60).map((a) => ({ ...a })),
      canUndoClear,
    };
  }

  getRegressionGuards(): EvolutionRegressionGuard[] {
    return this.data.regressionGuards.map((g) => ({ ...g }));
  }

  getById(id: string): EvolutionProposalRecord | null {
    const found = this.data.proposals.find((p) => p.id === id);
    return found ? { ...found } : null;
  }

  list(filter?: {
    status?: EvolutionStatus | "all";
    category?: EvolutionCategory | "all";
    severity?: EvolutionSeverity | "all";
    source?: EvolutionSource | "all";
    q?: string;
    limit?: number;
  }): EvolutionProposalRecord[] {
    let items = this.data.proposals;
    if (filter?.status && filter.status !== "all") {
      items = items.filter((p) => p.status === filter.status);
    }
    if (filter?.category && filter.category !== "all") {
      items = items.filter((p) => p.category === filter.category);
    }
    if (filter?.severity && filter.severity !== "all") {
      items = items.filter((p) => p.severity === filter.severity);
    }
    if (filter?.source && filter.source !== "all") {
      items = items.filter((p) => p.source === filter.source);
    }
    if (filter?.q?.trim()) {
      const q = filter.q.trim().toLowerCase();
      items = items.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.titleEn.toLowerCase().includes(q) ||
          p.evidence.toLowerCase().includes(q) ||
          p.fingerprint.toLowerCase().includes(q),
      );
    }
    const limit = filter?.limit && filter.limit > 0 ? Math.min(filter.limit, MAX_PROPOSALS) : MAX_PROPOSALS;
    return items.slice(0, limit).map((p) => ({ ...p }));
  }

  record(rawInput: EvolutionProposalInput, actor = "system"): EvolutionProposalRecord | null {
    const fp = String(rawInput.fingerprint || "").trim().slice(0, 160);
    if (!fp) return null;

    // Rate-limit flood storms per fingerprint (max 6 writes per 5s window)
    const nowMs = Date.now();
    const rate = this.recentRateMap.get(fp);
    if (rate && nowMs - rate.windowStart < 5000) {
      rate.count += 1;
      if (rate.count > 6) {
        const existingFast = this.data.proposals.find((p) => p.fingerprint === fp);
        if (existingFast) {
          existingFast.occurrences += 1;
          return { ...existingFast };
        }
        return null;
      }
    } else {
      this.recentRateMap.set(fp, { count: 1, windowStart: nowMs });
      if (this.recentRateMap.size > 400) this.recentRateMap.clear();
    }

    // Apply mute rules
    if (this.data.muteRules.some((r) => matchesMuteRule(rawInput, r))) {
      return null;
    }

    const nowIso = new Date(nowMs).toISOString();
    const sanitizedEvidence = redactSensitiveText(rawInput.evidence).slice(0, 2000);
    const sanitizedStack = rawInput.stack ? redactSensitiveText(rawInput.stack).slice(0, 3000) : undefined;
    const sanitizedBreadcrumbs = Array.isArray(rawInput.breadcrumbs)
      ? rawInput.breadcrumbs.slice(-10).map((b) => redactSensitiveText(String(b)).slice(0, 180))
      : undefined;
    const sanitizedPrompt = redactSensitiveText(rawInput.promptForAi).slice(0, 3000);
    const title = redactSensitiveText(rawInput.title).slice(0, 200);
    const titleEn = redactSensitiveText(rawInput.titleEn || rawInput.title).slice(0, 200);

    const rootCause = attributeEvolutionRootCause({
      fingerprint: fp,
      category: rawInput.category,
      source: rawInput.source,
      title,
      evidence: sanitizedEvidence,
      stack: sanitizedStack,
    });

    // Evaluator Co-Evolution: check if a verified regression guard is tripped
    const matchedGuard = this.data.regressionGuards.find(
      (g) => g.enabled && g.fingerprint === fp,
    );

    const existing = this.data.proposals.find((p) => p.fingerprint === fp);
    if (existing) {
      existing.occurrences += 1;
      existing.evidence = sanitizedEvidence;
      if (sanitizedStack) existing.stack = sanitizedStack;
      if (sanitizedBreadcrumbs?.length) existing.breadcrumbs = sanitizedBreadcrumbs;
      if (rawInput.env) existing.env = rawInput.env;
      existing.rootCause = rootCause;
      existing.updatedAt = nowIso;
      if (rawInput.severity === "P0") existing.severity = "P0";

      // Auto-distill a defensive patch draft once a failure recurs (>= 2x)
      if (existing.occurrences >= 2 && !existing.distilledPatch) {
        existing.distilledPatch = distillDefensivePatch(existing);
      }

      if (matchedGuard) {
        matchedGuard.hitCount += 1;
        matchedGuard.lastTriggeredAt = nowIso;
      }

      // NS-1: Auto-regression detection when a previously resolved/verified issue recurs!
      if (existing.status === "resolved" || existing.status === "verified" || matchedGuard) {
        const wasResolvedOrVerified =
          existing.status === "resolved" || existing.status === "verified";
        if (wasResolvedOrVerified || (matchedGuard && existing.status !== "regressed")) {
          existing.status = "regressed";
          existing.regressionCount += 1;
          if (existing.severity === "P2") existing.severity = "P1";
          this.touchDailyBucket({ regressed: 1 });
          this.pushAudit({
            action: matchedGuard ? "guard_tripped" : "regress",
            proposalId: existing.id,
            actor,
            detail: matchedGuard
              ? `命中已沉淀回归守卫 (${matchedGuard.id})，问题第 ${existing.regressionCount} 次复发：${existing.title}`
              : `已修复项再次复发（第 ${existing.regressionCount} 次回归）：${existing.title}`,
          });
          this.persist();
          this.emit("proposal_upserted", existing);
          return { ...existing };
        }
      }

      // Ignored proposals quietly count occurrences without emitting UI noise
      if (existing.status === "ignored") {
        this.persist();
        return { ...existing };
      }

      this.persist();
      this.emit("proposal_upserted", existing);
      return { ...existing };
    }

    const created: EvolutionProposalRecord = {
      id: `evo_${nowMs.toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      fingerprint: fp,
      source: rawInput.source || "frontend_probe",
      category: rawInput.category,
      severity: matchedGuard && rawInput.severity === "P2" ? "P1" : rawInput.severity,
      status: matchedGuard ? "regressed" : "open",
      title,
      titleEn,
      evidence: sanitizedEvidence,
      ...(sanitizedStack ? { stack: sanitizedStack } : {}),
      ...(sanitizedBreadcrumbs?.length ? { breadcrumbs: sanitizedBreadcrumbs } : {}),
      ...(rawInput.env ? { env: rawInput.env } : {}),
      recommendation: redactSensitiveText(rawInput.recommendation).slice(0, 1000),
      recommendationEn: redactSensitiveText(rawInput.recommendationEn || rawInput.recommendation).slice(0, 1000),
      promptForAi: sanitizedPrompt,
      occurrences: 1,
      regressionCount: matchedGuard ? 1 : 0,
      rootCause,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (matchedGuard) {
      matchedGuard.hitCount += 1;
      matchedGuard.lastTriggeredAt = nowIso;
      created.distilledPatch = distillDefensivePatch(created);
    }

    this.data.proposals.unshift(created);
    if (this.data.proposals.length > MAX_PROPOSALS) {
      this.data.proposals = this.data.proposals.slice(0, MAX_PROPOSALS);
    }
    this.touchDailyBucket(matchedGuard ? { opened: 1, regressed: 1 } : { opened: 1 });
    this.pushAudit({
      action: matchedGuard ? "guard_tripped" : "record",
      proposalId: created.id,
      actor,
      detail: matchedGuard
        ? `命中回归守卫 (${matchedGuard.id}) [${created.severity}/${created.source}] ${created.title}`
        : `[${created.severity}/${created.source}] ${created.title}`,
    });
    this.persist();
    this.emit("proposal_upserted", created);
    return { ...created };
  }

  updateProposal(
    id: string,
    patch: {
      status?: EvolutionStatus;
      resolutionNote?: string;
      dispatchedRoomId?: string;
      sandboxWorktreeId?: string;
      sandboxBranch?: string;
      sandboxPath?: string;
    },
    actor = "user",
  ): EvolutionProposalRecord | null {
    const item = this.data.proposals.find((p) => p.id === id);
    if (!item) return null;
    const nowIso = new Date().toISOString();
    const prevStatus = item.status;

    if (patch.status) {
      item.status = patch.status;
      if (patch.status === "dispatched") item.dispatchedAt = nowIso;
      if (patch.status === "resolved") {
        item.resolvedAt = nowIso;
        if (prevStatus !== "resolved" && prevStatus !== "verified") {
          this.touchDailyBucket({ resolved: 1 });
        }
      }
      if (patch.status === "verified") {
        item.verifiedAt = nowIso;
        if (!item.resolvedAt) item.resolvedAt = nowIso;
        if (prevStatus !== "resolved" && prevStatus !== "verified") {
          this.touchDailyBucket({ resolved: 1 });
        }
        // Phase 2 Evaluator Co-Evolution: auto-mint persistent regression guard on verified
        const existingGuard = this.data.regressionGuards.find(
          (g) => g.fingerprint === item.fingerprint,
        );
        if (existingGuard) {
          existingGuard.enabled = true;
          existingGuard.proposalId = item.id;
          existingGuard.title = item.title;
        } else {
          const rc = item.rootCause || attributeEvolutionRootCause(item);
          const guard: EvolutionRegressionGuard = {
            id: `grd_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
            proposalId: item.id,
            fingerprint: item.fingerprint,
            rootCause: rc.dimension,
            title: item.title,
            enabled: true,
            hitCount: 0,
            createdAt: nowIso,
          };
          this.data.regressionGuards.unshift(guard);
          if (this.data.regressionGuards.length > MAX_GUARDS) {
            this.data.regressionGuards = this.data.regressionGuards.slice(0, MAX_GUARDS);
          }
          this.pushAudit({
            action: "guard_minted",
            proposalId: item.id,
            actor,
            detail: `已自动沉淀回归守卫 (${guard.id})：监听指纹 ${guard.fingerprint}`,
          });
        }
      }
    }
    if (patch.resolutionNote !== undefined) {
      item.resolutionNote = redactSensitiveText(patch.resolutionNote).slice(0, 1000);
    }
    if (patch.dispatchedRoomId !== undefined) {
      item.dispatchedRoomId = patch.dispatchedRoomId;
    }
    if (patch.sandboxWorktreeId !== undefined) {
      item.sandboxWorktreeId = patch.sandboxWorktreeId || undefined;
    }
    if (patch.sandboxBranch !== undefined) {
      item.sandboxBranch = patch.sandboxBranch || undefined;
    }
    if (patch.sandboxPath !== undefined) {
      item.sandboxPath = patch.sandboxPath || undefined;
    }
    item.updatedAt = nowIso;

    if (patch.status && patch.status !== prevStatus) {
      const actionMap: Record<EvolutionStatus, EvolutionAuditEntry["action"]> = {
        open: "restore",
        dispatched: "dispatch",
        resolved: "resolve",
        verified: "verify",
        regressed: "regress",
        ignored: "ignore",
      };
      this.pushAudit({
        action: actionMap[patch.status],
        proposalId: item.id,
        actor,
        detail: `${prevStatus} → ${patch.status}${patch.resolutionNote ? ` · ${patch.resolutionNote.slice(0, 80)}` : ""}`,
      });
    }

    this.persist();
    this.emit("proposal_updated", item);
    return { ...item };
  }

  batchAction(
    ids: string[],
    action: "ignore" | "restore" | "resolve" | "verify" | "delete",
    actor = "user",
  ): { affected: number } {
    const idSet = new Set(ids);
    if (idSet.size === 0) return { affected: 0 };

    let affected = 0;
    if (action === "delete") {
      const before = this.data.proposals.length;
      this.data.proposals = this.data.proposals.filter((p) => !idSet.has(p.id));
      affected = before - this.data.proposals.length;
      if (affected > 0) {
        this.pushAudit({
          action: "delete",
          actor,
          detail: `批量删除 ${affected} 条建议`,
        });
      }
    } else {
      const targetStatus: EvolutionStatus =
        action === "ignore"
          ? "ignored"
          : action === "restore"
            ? "open"
            : action === "resolve"
              ? "resolved"
              : "verified";
      const nowIso = new Date().toISOString();
      for (const p of this.data.proposals) {
        if (!idSet.has(p.id)) continue;
        p.status = targetStatus;
        p.updatedAt = nowIso;
        if (targetStatus === "resolved") p.resolvedAt = nowIso;
        if (targetStatus === "verified") {
          p.verifiedAt = nowIso;
          if (!p.resolvedAt) p.resolvedAt = nowIso;
        }
        affected += 1;
      }
      if (affected > 0) {
        if (targetStatus === "resolved" || targetStatus === "verified") {
          this.touchDailyBucket({ resolved: affected });
        }
        this.pushAudit({
          action: action === "ignore" ? "ignore" : action === "restore" ? "restore" : action === "resolve" ? "resolve" : "verify",
          actor,
          detail: `批量将 ${affected} 条建议更新为 ${targetStatus}`,
        });
      }
    }

    if (affected > 0) {
      this.persist();
      this.emit("bulk_updated");
    }
    return { affected };
  }

  clearAll(actor = "user"): { clearedCount: number; undoToken: string } {
    const clearedCount = this.data.proposals.length;
    const undoToken = `undo_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    this.lastUndo = {
      token: undoToken,
      expiresAt: Date.now() + UNDO_TTL_MS,
      proposals: this.data.proposals.map((p) => ({ ...p })),
    };
    this.data.proposals = [];
    this.pushAudit({
      action: "clear",
      actor,
      detail: `清空了 ${clearedCount} 条建议（支持 5 分钟内撤销）`,
    });
    this.persist();
    this.emit("cleared");
    return { clearedCount, undoToken };
  }

  undoClear(undoToken?: string, actor = "user"): { ok: boolean; restoredCount: number; error?: string } {
    if (!this.lastUndo || this.lastUndo.expiresAt < Date.now()) {
      this.lastUndo = null;
      return { ok: false, restoredCount: 0, error: "撤销窗口已过期或无清空快照" };
    }
    if (undoToken && this.lastUndo.token !== undoToken) {
      return { ok: false, restoredCount: 0, error: "撤销令牌不匹配" };
    }
    const existingByFp = new Set(this.data.proposals.map((p) => p.fingerprint));
    let restoredCount = 0;
    for (const p of this.lastUndo.proposals) {
      if (!existingByFp.has(p.fingerprint)) {
        this.data.proposals.push(p);
        restoredCount += 1;
      }
    }
    this.lastUndo = null;
    this.pushAudit({
      action: "undo_clear",
      actor,
      detail: `撤销清空，已恢复 ${restoredCount} 条建议`,
    });
    this.persist();
    this.emit("restored");
    return { ok: true, restoredCount };
  }

  updateConfig(patch: Partial<EvolutionProbeConfig>): EvolutionProbeConfig {
    this.data.config = {
      ...this.data.config,
      ...(typeof patch.longTaskThresholdMs === "number"
        ? { longTaskThresholdMs: Math.max(80, Math.min(2000, Math.round(patch.longTaskThresholdMs))) }
        : {}),
      ...(typeof patch.rageClickThreshold === "number"
        ? { rageClickThreshold: Math.max(2, Math.min(12, Math.round(patch.rageClickThreshold))) }
        : {}),
      ...(typeof patch.autoDreamIdleMinutes === "number"
        ? { autoDreamIdleMinutes: Math.max(0, Math.min(240, Math.round(patch.autoDreamIdleMinutes))) }
        : {}),
      ...(typeof patch.pauseDuringMedia === "boolean"
        ? { pauseDuringMedia: patch.pauseDuringMedia }
        : {}),
      ...(patch.enabledProbes
        ? { enabledProbes: { ...this.data.config.enabledProbes, ...patch.enabledProbes } }
        : {}),
    };
    this.persist();
    this.emit("config_updated");
    return { ...this.data.config, enabledProbes: { ...this.data.config.enabledProbes } };
  }

  addMuteRule(input: {
    pattern: string;
    field?: EvolutionMuteRule["field"];
    note?: string;
  }): EvolutionMuteRule {
    const rule: EvolutionMuteRule = {
      id: `mr_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      pattern: input.pattern.trim().slice(0, 160),
      field: input.field || "any",
      ...(input.note?.trim() ? { note: input.note.trim().slice(0, 120) } : {}),
      createdAt: new Date().toISOString(),
    };
    this.data.muteRules.unshift(rule);
    this.persist();
    this.emit("mute_rules_updated");
    return { ...rule };
  }

  removeMuteRule(id: string): boolean {
    const before = this.data.muteRules.length;
    this.data.muteRules = this.data.muteRules.filter((r) => r.id !== id);
    if (this.data.muteRules.length !== before) {
      this.persist();
      this.emit("mute_rules_updated");
      return true;
    }
    return false;
  }

  exportBundle(
    format: "json" | "markdown" | "github_issue",
    ids?: string[],
  ): { filename: string; mimeType: string; content: string; count: number } {
    const idSet = ids && ids.length > 0 ? new Set(ids) : null;
    const items = (idSet ? this.data.proposals.filter((p) => idSet.has(p.id)) : this.data.proposals).map(
      (p) => ({
        ...p,
        evidence: redactSensitiveText(p.evidence),
        stack: p.stack ? redactSensitiveText(p.stack) : undefined,
        promptForAi: redactSensitiveText(p.promptForAi),
      }),
    );
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === "json") {
      return {
        filename: `tedcub-evolution-${stamp}.json`,
        mimeType: "application/json",
        count: items.length,
        content: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            healthScore: this.getHealthScore(),
            proposals: items,
          },
          null,
          2,
        ),
      };
    }

    if (format === "github_issue") {
      const header = `## Tedcub Self-Evolution Diagnostic Report (${stamp})\n\n- Health Score: **${this.getHealthScore()}/100**\n- Included Proposals: **${items.length}**\n\n`;
      const body = items
        .map(
          (p, i) =>
            `### ${i + 1}. [${p.severity}] ${p.title}\n- **Category / Source**: \`${p.category}\` / \`${p.source}\` · **Status**: \`${p.status}\` · **Occurrences**: ${p.occurrences}x\n- **Evidence**:\n\`\`\`\n${p.evidence}\n\`\`\`\n${p.stack ? `- **Stack**:\n\`\`\`\n${p.stack}\n\`\`\`\n` : ""}- **Suggested Fix**: ${p.recommendation}\n`,
        )
        .join("\n");
      return {
        filename: `tedcub-issue-${stamp}.md`,
        mimeType: "text/markdown",
        count: items.length,
        content: header + body,
      };
    }

    const mdLines = [
      `# Tedcub 自进化体检报告 (${stamp})`,
      ``,
      `- 健康评分：**${this.getHealthScore()} / 100**`,
      `- 条目总数：**${items.length}**`,
      ``,
      ...items.map(
        (p) =>
          `## [${p.severity}] ${p.title} (${p.status} · ${p.occurrences}x)\n- 来源：\`${p.source}\` · 分类：\`${p.category}\` · 指纹：\`${p.fingerprint}\`\n- 证据：\`${p.evidence}\`\n- 建议：${p.recommendation}\n`,
      ),
    ];
    return {
      filename: `tedcub-evolution-${stamp}.md`,
      mimeType: "text/markdown",
      count: items.length,
      content: mdLines.join("\n"),
    };
  }

  importBundle(
    proposals: EvolutionProposalInput[],
    actor = "import",
  ): { imported: number; skipped: number } {
    let imported = 0;
    let skipped = 0;
    for (const item of proposals.slice(0, 100)) {
      if (!item || typeof item.fingerprint !== "string" || !item.title) {
        skipped += 1;
        continue;
      }
      const res = this.record(
        {
          ...item,
          source: item.source || "manual",
        },
        actor,
      );
      if (res) imported += 1;
      else skipped += 1;
    }
    if (imported > 0) {
      this.pushAudit({
        action: "import",
        actor,
        detail: `导入诊断包：成功 ${imported} 条，跳过 ${skipped} 条`,
      });
      this.persist();
    }
    return { imported, skipped };
  }

  recordAudit(entry: Omit<EvolutionAuditEntry, "id" | "at">): void {
    this.pushAudit(entry);
    this.persist();
  }

  distillProposal(id: string, actor = "user"): EvolutionProposalRecord | null {
    const item = this.data.proposals.find((p) => p.id === id);
    if (!item) return null;
    if (!item.rootCause) {
      item.rootCause = attributeEvolutionRootCause(item);
    }
    item.distilledPatch = distillDefensivePatch(item);
    item.updatedAt = new Date().toISOString();
    this.pushAudit({
      action: "distill_patch",
      proposalId: item.id,
      actor,
      detail: `提炼防御规则草案 -> ${item.distilledPatch.target} (~+${item.distilledPatch.estimatedTokenDelta} tokens)`,
    });
    this.persist();
    this.emit("proposal_updated", item);
    return { ...item };
  }

  setDistilledPatchStatus(
    id: string,
    status: "draft" | "applied" | "dismissed",
    actor = "user",
  ): EvolutionProposalRecord | null {
    const item = this.data.proposals.find((p) => p.id === id);
    if (!item || !item.distilledPatch) return null;
    item.distilledPatch = {
      ...item.distilledPatch,
      status,
      updatedAt: new Date().toISOString(),
    };
    item.updatedAt = new Date().toISOString();
    this.pushAudit({
      action: "patch_status",
      proposalId: item.id,
      actor,
      detail: `防御规则草案状态变更为 ${status} (${item.distilledPatch.target})`,
    });
    this.persist();
    this.emit("proposal_updated", item);
    return { ...item };
  }

  toggleRegressionGuard(guardId: string, enabled: boolean): EvolutionRegressionGuard | null {
    const guard = this.data.regressionGuards.find((g) => g.id === guardId);
    if (!guard) return null;
    guard.enabled = enabled;
    this.persist();
    this.emit("config_updated");
    return { ...guard };
  }

  removeRegressionGuard(guardId: string): boolean {
    const before = this.data.regressionGuards.length;
    this.data.regressionGuards = this.data.regressionGuards.filter((g) => g.id !== guardId);
    if (this.data.regressionGuards.length !== before) {
      this.persist();
      this.emit("config_updated");
      return true;
    }
    return false;
  }
}
