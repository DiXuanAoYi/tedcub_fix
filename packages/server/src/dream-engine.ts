import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { scanTextForPoison } from "@chat-sop/sop-kernel";
import type { SidecarBudgetManager } from "@chat-sop/harness-pi";

/**
 * Pillar 1: DreamEngine (100X beyond Claude Code autoDream).
 *
 * 4-stage pipeline:
 *   Stage 0: 0-Token entropy probe (skips cleanly with `skippedZeroToken: true` when healthy)
 *   Stage 1: OS Reality Prober (expired `until:`, duplicate clusters, stale deleted paths/scripts, target conflicts)
 *   Stage 2: Bounded micro-token semantic distillation (<= 1,500 tokens via SidecarBudget, 0-Token fallback)
 *            + mandatory 6-layer anti-poisoning validation (`scanTextForPoison`)
 *   Stage 3: Semi-autonomous co-driving (confirmed default):
 *            - Pure deterministic cleanups auto-apply with atomic snapshot (`dream-snapshot-<id>.json`)
 *            - Semantic rewrites/promotions enter persistent Dream Diff Inbox for accept/reject/pin/rollback
 */

export type DreamPatchKind =
  | "prune_expired_cooldown"
  | "dedupe_exact"
  | "prune_stale_path"
  | "prune_stale_command"
  | "resolve_conflict"
  | "promote_field_note"
  | "merge_semantic";

export type DreamPatchStatus = "pending" | "auto_applied" | "accepted" | "rejected" | "pinned";

export interface DreamPatch {
  id: string;
  kind: DreamPatchKind;
  deterministic: boolean;
  confidence: number;
  summary: string;
  evidence: string;
  beforeLines: string[];
  afterLines: string[];
  status: DreamPatchStatus;
  createdAt: string;
  resolvedAt?: string;
}

export interface DreamSnapshotRecord {
  id: string;
  createdAt: string;
  trailsPath: string;
  beforeContent: string;
  appliedPatchIds: string[];
  rolledBackAt?: string;
}

export interface DreamRunResult {
  runId: string;
  ranAt: string;
  skippedZeroToken: boolean;
  entropyScore: number;
  usedSidecarTokens: number;
  autoAppliedCount: number;
  inboxPendingCount: number;
  blockedByPoisonGuard: number;
  snapshotId?: string;
  summary: string;
}

export interface DreamEngineConfig {
  /** Confirmed default: true -> pure deterministic cleanups auto-apply with atomic snapshot. */
  autoApplyDeterministic: boolean;
  /** Minimum entropy score (0-100) required before doing any work. */
  entropyThreshold: number;
}

export type SidecarDreamDistillFn = (params: {
  conflicts: Array<{ target: string; lines: string[] }>;
  maxTokens: number;
}) => Promise<{
  patches: Array<{
    kind: "resolve_conflict" | "promote_field_note" | "merge_semantic";
    summary: string;
    evidence: string;
    beforeLines: string[];
    afterLines: string[];
    confidence: number;
  }>;
  tokensUsed: number;
} | null>;

interface DreamStoreData {
  config: DreamEngineConfig;
  patches: DreamPatch[];
  snapshots: DreamSnapshotRecord[];
  pinnedFingerprints: string[];
  lastRun?: DreamRunResult;
}

const UNTIL_RE = /\buntil:(\d{4}-\d{2}-\d{2})\b/i;
const NPM_RUN_RE = /\bnpm\s+run\s+([a-z0-9:_-]+)/gi;
const REL_PATH_RE = /(?:^|[\s`("'])((?:packages|src|docs|scripts)\/[a-zA-Z0-9._/-]+\.[a-zA-Z0-9]+)/g;

function normalizeFingerprint(line: string): string {
  return line
    .toLowerCase()
    .replace(/\b\d{4}-\d{2}-\d{2}(?:t\d{2}:\d{2}:\d{2}[^\s]*)?\b/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, " ")
    .trim();
}

function jaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.split(/\s+/).filter(Boolean));
  const setB = new Set(b.split(/\s+/).filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter += 1;
  }
  return inter / (setA.size + setB.size - inter);
}

function extractTargetSlug(line: string): string | null {
  const m = line.match(/\[\s*[+\-x!~]\s*\]\s*([a-z0-9_.:/-]+)/i);
  return m?.[1]?.toLowerCase() || null;
}

function extractSignalType(line: string): "+" | "-" | "x" | null {
  const m = line.match(/\[\s*([+\-x])\s*\]/i);
  const sym = m?.[1]?.toLowerCase();
  return sym === "+" || sym === "-" || sym === "x" ? sym : null;
}

export class DreamEngine {
  private readonly storePath: string;
  private readonly budget?: SidecarBudgetManager;
  private data: DreamStoreData;

  constructor(options: {
    dataDir: string;
    budget?: SidecarBudgetManager;
    config?: Partial<DreamEngineConfig>;
  }) {
    this.storePath = path.join(options.dataDir, "dream-engine-state.json");
    this.budget = options.budget;
    this.data = this.loadOrInit(options.config);
  }

  private loadOrInit(initialConfig?: Partial<DreamEngineConfig>): DreamStoreData {
    if (fs.existsSync(this.storePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8")) as Partial<DreamStoreData>;
        return {
          config: {
            autoApplyDeterministic:
              typeof parsed.config?.autoApplyDeterministic === "boolean"
                ? parsed.config.autoApplyDeterministic
                : (initialConfig?.autoApplyDeterministic ?? true),
            entropyThreshold:
              typeof parsed.config?.entropyThreshold === "number"
                ? parsed.config.entropyThreshold
                : (initialConfig?.entropyThreshold ?? 15),
          },
          patches: Array.isArray(parsed.patches) ? parsed.patches : [],
          snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
          pinnedFingerprints: Array.isArray(parsed.pinnedFingerprints)
            ? parsed.pinnedFingerprints
            : [],
          ...(parsed.lastRun ? { lastRun: parsed.lastRun } : {}),
        };
      } catch {
        // Fall back to fresh state
      }
    }
    return {
      config: {
        autoApplyDeterministic: initialConfig?.autoApplyDeterministic ?? true,
        entropyThreshold: initialConfig?.entropyThreshold ?? 15,
      },
      patches: [],
      snapshots: [],
      pinnedFingerprints: [],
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

  getState(): {
    config: DreamEngineConfig;
    pendingPatches: DreamPatch[];
    recentPatches: DreamPatch[];
    snapshots: Array<Omit<DreamSnapshotRecord, "beforeContent">>;
    lastRun?: DreamRunResult;
  } {
    return {
      config: { ...this.data.config },
      pendingPatches: this.data.patches.filter((p) => p.status === "pending"),
      recentPatches: this.data.patches.slice(-40),
      snapshots: this.data.snapshots.slice(-20).map(({ beforeContent: _b, ...rest }) => rest),
      ...(this.data.lastRun ? { lastRun: this.data.lastRun } : {}),
    };
  }

  updateConfig(patch: Partial<DreamEngineConfig>): DreamEngineConfig {
    this.data.config = {
      ...this.data.config,
      ...(typeof patch.autoApplyDeterministic === "boolean"
        ? { autoApplyDeterministic: patch.autoApplyDeterministic }
        : {}),
      ...(typeof patch.entropyThreshold === "number"
        ? { entropyThreshold: Math.max(0, Math.min(100, patch.entropyThreshold)) }
        : {}),
    };
    this.persist();
    return { ...this.data.config };
  }

  /**
   * Run the 4-stage DreamEngine consolidation cycle on a trails.log + optional workspace root.
   */
  async runConsolidation(params: {
    trailsPath: string;
    workspaceRoot?: string;
    force?: boolean;
    now?: Date;
    distillFn?: SidecarDreamDistillFn;
  }): Promise<DreamRunResult> {
    const now = params.now ?? new Date();
    const runId = `dream-${Date.now().toString(36)}`;
    const todayIso = now.toISOString().slice(0, 10);

    if (!fs.existsSync(params.trailsPath)) {
      const res: DreamRunResult = {
        runId,
        ranAt: now.toISOString(),
        skippedZeroToken: true,
        entropyScore: 0,
        usedSidecarTokens: 0,
        autoAppliedCount: 0,
        inboxPendingCount: 0,
        blockedByPoisonGuard: 0,
        summary: "未找到 trails.log，跳过整理（0 Token）。",
      };
      this.data.lastRun = res;
      this.persist();
      return res;
    }

    const originalContent = fs.readFileSync(params.trailsPath, "utf8");
    const lines = originalContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const pinnedSet = new Set(this.data.pinnedFingerprints);

    // Stage 0 & Stage 1: Deterministic OS Reality Prober (0 Token)
    const deterministicPatches: DreamPatch[] = [];
    const semanticCandidates: DreamPatch[] = [];
    const seenFingerprints = new Map<string, string>();
    const targetSignals = new Map<string, { pos: string[]; neg: string[] }>();

    let pkgScripts: Set<string> | null = null;
    if (params.workspaceRoot) {
      const pkgPath = path.join(params.workspaceRoot, "package.json");
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
            scripts?: Record<string, string>;
          };
          if (pkg.scripts && typeof pkg.scripts === "object") {
            pkgScripts = new Set(Object.keys(pkg.scripts));
          }
        } catch {
          // Ignore unreadable package.json
        }
      }
    }

    const makePatchId = (seed: string) =>
      `dp-${crypto.createHash("sha1").update(seed).digest("hex").slice(0, 10)}`;

    for (const line of lines) {
      const fp = normalizeFingerprint(line);
      if (pinnedSet.has(fp)) continue;

      // 1a. Expired `until:YYYY-MM-DD` cooldown
      const untilMatch = line.match(UNTIL_RE);
      if (untilMatch && untilMatch[1]! < todayIso) {
        deterministicPatches.push({
          id: makePatchId(`expired::${line}`),
          kind: "prune_expired_cooldown",
          deterministic: true,
          confidence: 0.99,
          summary: `清理已过期冷却条目（until:${untilMatch[1]}）`,
          evidence: `当前日期 ${todayIso} 已超过冷却截止日 ${untilMatch[1]}`,
          beforeLines: [line],
          afterLines: [],
          status: "pending",
          createdAt: now.toISOString(),
        });
        continue;
      }

      // 1b. Exact or near-duplicate cluster (Jaccard > 0.88)
      let dupOf: string | null = null;
      if (seenFingerprints.has(fp)) {
        dupOf = seenFingerprints.get(fp)!;
      } else {
        for (const [prevFp, prevLine] of seenFingerprints.entries()) {
          if (jaccardSimilarity(fp, prevFp) > 0.88) {
            dupOf = prevLine;
            break;
          }
        }
      }
      if (dupOf) {
        deterministicPatches.push({
          id: makePatchId(`dedupe::${line}`),
          kind: "dedupe_exact",
          deterministic: true,
          confidence: 0.96,
          summary: "合并重复记忆条目（指纹相似度 > 88%）",
          evidence: `与已有条目重复：${dupOf.slice(0, 80)}`,
          beforeLines: [line],
          afterLines: [],
          status: "pending",
          createdAt: now.toISOString(),
        });
        continue;
      }
      seenFingerprints.set(fp, line);

      // 1c. OS Reality Prober: referenced workspace file no longer exists
      if (params.workspaceRoot) {
        REL_PATH_RE.lastIndex = 0;
        const pathMatch = REL_PATH_RE.exec(line);
        if (pathMatch?.[1]) {
          const full = path.join(params.workspaceRoot, pathMatch[1]);
          if (!fs.existsSync(full)) {
            deterministicPatches.push({
              id: makePatchId(`stale-path::${line}`),
              kind: "prune_stale_path",
              deterministic: true,
              confidence: 0.93,
              summary: `清理指向已删除路径的过时记忆（${pathMatch[1]}）`,
              evidence: `OS 实证探活：文件 ${pathMatch[1]} 在工作区中已不存在`,
              beforeLines: [line],
              afterLines: [],
              status: "pending",
              createdAt: now.toISOString(),
            });
            continue;
          }
        }

        // 1d. OS Reality Prober: referenced `npm run <script>` no longer in package.json
        if (pkgScripts) {
          NPM_RUN_RE.lastIndex = 0;
          const cmdMatch = NPM_RUN_RE.exec(line);
          if (cmdMatch?.[1] && !pkgScripts.has(cmdMatch[1])) {
            deterministicPatches.push({
              id: makePatchId(`stale-cmd::${line}`),
              kind: "prune_stale_command",
              deterministic: true,
              confidence: 0.92,
              summary: `清理失效命令记忆（npm run ${cmdMatch[1]}）`,
              evidence: `OS 实证探活：package.json 中已不存在脚本 "${cmdMatch[1]}"`,
              beforeLines: [line],
              afterLines: [],
              status: "pending",
              createdAt: now.toISOString(),
            });
            continue;
          }
        }
      }

      // Track target conflicts ([+] vs [-] / [x])
      const slug = extractTargetSlug(line);
      const sym = extractSignalType(line);
      if (slug && sym) {
        const entry = targetSignals.get(slug) || { pos: [], neg: [] };
        if (sym === "+") entry.pos.push(line);
        else entry.neg.push(line);
        targetSignals.set(slug, entry);
      }
    }

    const conflicts: Array<{ target: string; lines: string[] }> = [];
    for (const [target, bucket] of targetSignals.entries()) {
      if (bucket.pos.length > 0 && bucket.neg.length > 0) {
        conflicts.push({ target, lines: [...bucket.pos, ...bucket.neg] });
      }
    }

    const entropyScore = Math.min(
      100,
      deterministicPatches.length * 18 + conflicts.length * 25,
    );

    if (!params.force && entropyScore < this.data.config.entropyThreshold) {
      const res: DreamRunResult = {
        runId,
        ranAt: now.toISOString(),
        skippedZeroToken: true,
        entropyScore,
        usedSidecarTokens: 0,
        autoAppliedCount: 0,
        inboxPendingCount: this.data.patches.filter((p) => p.status === "pending").length,
        blockedByPoisonGuard: 0,
        summary: `记忆熵评分 ${entropyScore} 低于阈值 ${this.data.config.entropyThreshold}，健康跳过（0 Token）。`,
      };
      this.data.lastRun = res;
      this.persist();
      return res;
    }

    // Stage 2: Bounded micro-token semantic distillation (only when conflicts exist & budget allows)
    let usedSidecarTokens = 0;
    let blockedByPoisonGuard = 0;

    if (conflicts.length > 0) {
      let distilledByLlm = false;
      if (params.distillFn) {
        const spend = this.budget
          ? this.budget.canSpend("dream", 1_500, now)
          : { allowed: true, grantedTokens: 1_500 };
        if (spend.allowed) {
          try {
            const out = await params.distillFn({
              conflicts,
              maxTokens: spend.grantedTokens,
            });
            if (out && Array.isArray(out.patches)) {
              distilledByLlm = true;
              usedSidecarTokens = out.tokensUsed || 600;
              this.budget?.recordUsage("dream", usedSidecarTokens, now);
              for (const p of out.patches) {
                // Mandatory 6-layer anti-poisoning gate on every rewritten line
                const poisonHit = p.afterLines.some((l) => scanTextForPoison(l).length > 0);
                if (poisonHit) {
                  blockedByPoisonGuard += 1;
                  continue;
                }
                semanticCandidates.push({
                  id: makePatchId(`sem::${p.summary}::${p.beforeLines.join("|")}`),
                  kind: p.kind,
                  deterministic: false,
                  confidence: Math.max(0, Math.min(1, p.confidence)),
                  summary: p.summary,
                  evidence: p.evidence,
                  beforeLines: p.beforeLines,
                  afterLines: p.afterLines,
                  status: "pending",
                  createdAt: now.toISOString(),
                });
              }
            }
          } catch {
            this.budget?.recordDowngrade("dream", now);
          }
        } else {
          this.budget?.recordDowngrade("dream", now);
        }
      }

      // Deterministic 0-Token fallback for unresolved conflicts
      if (!distilledByLlm) {
        for (const c of conflicts) {
          const newest = c.lines[c.lines.length - 1]!;
          const poisonHit = scanTextForPoison(newest).length > 0;
          if (poisonHit) {
            blockedByPoisonGuard += 1;
            continue;
          }
          semanticCandidates.push({
            id: makePatchId(`conflict-det::${c.target}::${c.lines.length}`),
            kind: "resolve_conflict",
            deterministic: false,
            confidence: 0.78,
            summary: `目标「${c.target}」存在正向/负向记忆冲突（${c.lines.length} 条），建议保留最新一条`,
            evidence: `0-Token 冲突检测：同一目标同时存在 [+] 与 [-]/[x] 信号`,
            beforeLines: c.lines,
            afterLines: [newest],
            status: "pending",
            createdAt: now.toISOString(),
          });
        }
      }
    }

    // Stage 3: Atomic auto-apply for pure deterministic cleanups + inbox queue for semantic patches
    let autoAppliedCount = 0;
    let snapshotId: string | undefined;

    if (this.data.config.autoApplyDeterministic && deterministicPatches.length > 0) {
      const toRemove = new Set<string>();
      for (const p of deterministicPatches) {
        for (const b of p.beforeLines) toRemove.add(b);
        p.status = "auto_applied";
        p.resolvedAt = now.toISOString();
      }
      snapshotId = `snap-${Date.now().toString(36)}`;
      this.data.snapshots.push({
        id: snapshotId,
        createdAt: now.toISOString(),
        trailsPath: params.trailsPath,
        beforeContent: originalContent,
        appliedPatchIds: deterministicPatches.map((p) => p.id),
      });
      if (this.data.snapshots.length > 30) {
        this.data.snapshots.splice(0, this.data.snapshots.length - 30);
      }

      const nextLines = lines.filter((l) => !toRemove.has(l));
      const tmp = `${params.trailsPath}.dream.tmp`;
      fs.writeFileSync(tmp, nextLines.join("\n") + (nextLines.length > 0 ? "\n" : ""), "utf8");
      fs.renameSync(tmp, params.trailsPath);
      autoAppliedCount = deterministicPatches.length;
    }

    const existingIds = new Set(this.data.patches.map((p) => p.id));
    for (const p of [...deterministicPatches, ...semanticCandidates]) {
      if (!existingIds.has(p.id)) {
        this.data.patches.push(p);
        existingIds.add(p.id);
      }
    }
    if (this.data.patches.length > 200) {
      this.data.patches.splice(0, this.data.patches.length - 200);
    }

    const inboxPendingCount = this.data.patches.filter((p) => p.status === "pending").length;
    const res: DreamRunResult = {
      runId,
      ranAt: now.toISOString(),
      skippedZeroToken: false,
      entropyScore,
      usedSidecarTokens,
      autoAppliedCount,
      inboxPendingCount,
      blockedByPoisonGuard,
      ...(snapshotId ? { snapshotId } : {}),
      summary: `整理完成：自动清理 ${autoAppliedCount} 条确定性冗余，${inboxPendingCount} 条语义建议待收件箱确认（消耗 ${usedSidecarTokens} Sidecar Tokens）。`,
    };
    this.data.lastRun = res;
    this.persist();
    return res;
  }

  /** Accept a pending inbox patch and apply it atomically with a rollback snapshot. */
  acceptPatch(patchId: string, trailsPath: string): { ok: boolean; snapshotId?: string; reason?: string } {
    const patch = this.data.patches.find((p) => p.id === patchId);
    if (!patch || patch.status !== "pending") {
      return { ok: false, reason: "未找到待确认的 Dream Patch" };
    }
    for (const line of patch.afterLines) {
      if (scanTextForPoison(line).length > 0) {
        return { ok: false, reason: "该条内容未通过 6 层防投毒安全门禁，已拒绝写入" };
      }
    }
    if (!fs.existsSync(trailsPath)) {
      return { ok: false, reason: `目标文件不存在：${trailsPath}` };
    }

    const beforeContent = fs.readFileSync(trailsPath, "utf8");
    const lines = beforeContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const removeSet = new Set(patch.beforeLines);
    const nextLines = [...lines.filter((l) => !removeSet.has(l)), ...patch.afterLines];

    const snapshotId = `snap-${Date.now().toString(36)}`;
    this.data.snapshots.push({
      id: snapshotId,
      createdAt: new Date().toISOString(),
      trailsPath,
      beforeContent,
      appliedPatchIds: [patch.id],
    });

    const tmp = `${trailsPath}.dream.tmp`;
    fs.writeFileSync(tmp, nextLines.join("\n") + (nextLines.length > 0 ? "\n" : ""), "utf8");
    fs.renameSync(tmp, trailsPath);

    patch.status = "accepted";
    patch.resolvedAt = new Date().toISOString();
    this.persist();
    return { ok: true, snapshotId };
  }

  /** Reject a pending inbox patch, optionally pinning its lines so future runs never touch them. */
  rejectPatch(patchId: string, pin = false): { ok: boolean } {
    const patch = this.data.patches.find((p) => p.id === patchId);
    if (!patch || patch.status !== "pending") return { ok: false };
    patch.status = pin ? "pinned" : "rejected";
    patch.resolvedAt = new Date().toISOString();
    if (pin) {
      for (const l of patch.beforeLines) {
        const fp = normalizeFingerprint(l);
        if (fp && !this.data.pinnedFingerprints.includes(fp)) {
          this.data.pinnedFingerprints.push(fp);
        }
      }
    }
    this.persist();
    return { ok: true };
  }

  /** One-click atomic rollback to a previously saved Dream snapshot. */
  rollbackSnapshot(snapshotId: string): { ok: boolean; reason?: string } {
    const snap = this.data.snapshots.find((s) => s.id === snapshotId);
    if (!snap) return { ok: false, reason: "未找到对应的 Dream 快照" };
    const tmp = `${snap.trailsPath}.rollback.tmp`;
    fs.writeFileSync(tmp, snap.beforeContent, "utf8");
    fs.renameSync(tmp, snap.trailsPath);
    snap.rolledBackAt = new Date().toISOString();
    this.persist();
    return { ok: true };
  }
}
