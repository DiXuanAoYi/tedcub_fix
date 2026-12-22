import path from "node:path";
import type { SopHubAdapter } from "./hub.js";
import {
  LocalSopStorage,
  removeTrailFromFile,
  updateTrailInFile,
} from "./storage.js";
import {
  validateTrailCandidate,
  type TrailExecutionEvidence,
  type TrailGovernanceResult,
} from "./trail-governance.js";
import type { TrailEntry, TrailSign } from "./types.js";
import type { UpstreamSopCoreBridge } from "./upstream-core.js";

export interface TrailOpsContext {
  hub: SopHubAdapter;
  storage: LocalSopStorage;
  upstream: UpstreamSopCoreBridge;
  sopHubDir?: string;
  getRoomEvidence(roomId: string): TrailExecutionEvidence | undefined;
}

export function smellTrailsOp(ctx: TrailOpsContext, filter?: string): TrailEntry[] {
  const hubConnected = ctx.hub.isConnected() && Boolean(ctx.sopHubDir);
  let hubTrails: TrailEntry[] = [];
  if (hubConnected && ctx.sopHubDir) {
    const viaCore = ctx.upstream.smellAsTrailEntries(ctx.sopHubDir, "hub", filter);
    hubTrails = viaCore ?? ctx.hub.getSnapshot().trails;
  }

  const localViaCore = ctx.upstream.smellAsTrailEntries(
    ctx.storage.getDataDir(),
    "local",
    filter,
  );
  const localRaw = localViaCore ?? ctx.storage.readTrails();
  const localTrails = localRaw.filter((t) =>
    hubConnected ? t.target !== "legacy-spam-channel" && t.target !== "sop-native-middleware" : true,
  );

  const seen = new Set<string>();
  const merged: TrailEntry[] = [];
  for (const t of [...hubTrails, ...localTrails]) {
    const key = `${t.target.toLowerCase()}::${t.source || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(t);
  }

  if (!filter?.trim()) return merged;
  const q = filter.trim().toLowerCase();
  return merged.filter(
    (t) =>
      t.target.toLowerCase().includes(q) ||
      t.note.toLowerCase().includes(q) ||
      (t.status || "").toLowerCase().includes(q),
  );
}

export function appendTrailSafeOp(
  ctx: TrailOpsContext,
  sign: TrailSign,
  target: string,
  note: string,
  options?: {
    until?: string;
    req?: string[];
    targetHub?: boolean;
    roomId?: string;
    evidence?: TrailExecutionEvidence;
    force?: boolean;
    allowLocalPaths?: boolean;
  },
): {
  ok: boolean;
  entry?: TrailEntry;
  ruleId?: string;
  error?: string;
  governance?: TrailGovernanceResult;
} {
  const cleanTarget = target.trim();
  const cleanNote = note.trim();
  const mergedEvidence: TrailExecutionEvidence | undefined =
    options?.evidence || options?.roomId
      ? {
          ...(options?.roomId ? ctx.getRoomEvidence(options.roomId) : undefined),
          ...(options?.evidence ?? undefined),
        }
      : undefined;

  const activeInhibitedTargets =
    sign === "+" && !options?.force
      ? smellTrailsOp(ctx)
          .filter((t) => t.bucket === "inhibited" || t.sign === "x")
          .map((t) => t.target)
      : [];

  const gov = validateTrailCandidate({
    sign,
    target: cleanTarget,
    note: cleanNote,
    evidence: mergedEvidence,
    activeInhibitedTargets,
    allowLocalPaths: options?.allowLocalPaths,
    force: options?.force,
  });
  if (!gov.allowed) {
    return {
      ok: false,
      ruleId: gov.ruleId,
      error: gov.reason,
      governance: gov,
    };
  }

  const targetWs =
    options?.targetHub && ctx.hub.isConnected() && ctx.sopHubDir
      ? ctx.sopHubDir
      : ctx.storage.getDataDir();

  const upstreamEvidence = mergedEvidence
    ? {
        ...(mergedEvidence.lastToolName !== undefined ? { last_tool_name: mergedEvidence.lastToolName } : {}),
        ...(mergedEvidence.lastToolOk !== undefined ? { last_tool_ok: mergedEvidence.lastToolOk } : {}),
        ...(mergedEvidence.lastVerifyPassed !== undefined
          ? { last_verify_passed: mergedEvidence.lastVerifyPassed }
          : {}),
        ...(mergedEvidence.andonActive !== undefined ? { andon_active: mergedEvidence.andonActive } : {}),
        ...(mergedEvidence.requireVerifiedForPositive !== undefined
          ? { require_verified_for_positive: mergedEvidence.requireVerifiedForPositive }
          : {}),
      }
    : undefined;

  const coreRes = ctx.upstream.appendTrailSync(targetWs, {
    sign,
    target: cleanTarget,
    note: cleanNote,
    until: options?.until,
    req: options?.req,
    local: !options?.targetHub,
    evidence: upstreamEvidence,
    force: options?.force,
    allowLocalPaths: options?.allowLocalPaths,
  });

  if (!coreRes.ok && coreRes.ruleId) {
    return {
      ok: false,
      ruleId: coreRes.ruleId,
      error: coreRes.error || "Blocked by upstream SOP.md governance.",
    };
  }

  const entry: TrailEntry = {
    sign,
    target: cleanTarget,
    note: cleanNote,
    timestamp: new Date().toISOString().slice(0, 10),
    until: options?.until,
    req: options?.req,
    source: options?.targetHub ? "hub" : "local",
  };

  if (!coreRes.ok) {
    ctx.storage.appendTrail(entry);
  }
  return { ok: true, entry, governance: gov };
}

export function resolveCandidateTrailFilesOp(
  ctx: TrailOpsContext,
  source?: "hub" | "local",
): Array<{ filePath: string; source: "hub" | "local" }> {
  const files: Array<{ filePath: string; source: "hub" | "local" }> = [];
  const hubFile =
    ctx.hub.isConnected() && ctx.sopHubDir
      ? path.join(ctx.sopHubDir, "trails.log")
      : null;
  if (source === "hub") {
    if (hubFile) files.push({ filePath: hubFile, source: "hub" });
    return files;
  }
  if (source === "local") {
    files.push({ filePath: ctx.storage.getTrailsPath(), source: "local" });
    return files;
  }
  files.push({ filePath: ctx.storage.getTrailsPath(), source: "local" });
  if (hubFile) files.push({ filePath: hubFile, source: "hub" });
  return files;
}

export function deleteTrailOp(
  ctx: TrailOpsContext,
  target: string,
  options?: { sign?: TrailSign; timestamp?: string; source?: "hub" | "local" },
): { removed: boolean; trails: TrailEntry[] } {
  let removed = false;
  for (const candidate of resolveCandidateTrailFilesOp(ctx, options?.source)) {
    if (
      removeTrailFromFile(candidate.filePath, target, {
        sign: options?.sign,
        timestamp: options?.timestamp,
      })
    ) {
      removed = true;
      break;
    }
  }
  return { removed, trails: smellTrailsOp(ctx) };
}

export function updateTrailOp(
  ctx: TrailOpsContext,
  match: { target: string; sign?: TrailSign; timestamp?: string; source?: "hub" | "local" },
  patch: { sign?: TrailSign; note?: string; until?: string; req?: string[] },
): { entry: TrailEntry | null; trails: TrailEntry[] } {
  let entry: TrailEntry | null = null;
  for (const candidate of resolveCandidateTrailFilesOp(ctx, match.source)) {
    const updated = updateTrailInFile(
      candidate.filePath,
      {
        target: match.target,
        sign: match.sign,
        timestamp: match.timestamp,
      },
      patch,
      candidate.source,
    );
    if (updated) {
      entry = updated;
      break;
    }
  }
  return { entry, trails: smellTrailsOp(ctx) };
}
