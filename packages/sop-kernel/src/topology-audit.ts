import fs from "node:fs";
import path from "node:path";
import { parseSimpleWorkspaceYaml } from "./hub.js";
import type { TrailEntry, TrailSign } from "./types.js";

export type SopTopologyNodeKind = "master" | "shared" | "orphan" | "missing";

export interface SopTopologyNode {
  id: string;
  uri: string;
  aliases?: string[];
  title: string;
  relPath: string;
  absPath: string;
  kind: SopTopologyNodeKind;
  exists: boolean;
  inDegree: number;
  outDegree: number;
  fieldNotesCount: number;
  fieldNotesBloated: boolean;
  triggers: string[];
  referencedBy: string[];
  references: string[];
  lastModifiedAt: string | null;
}

export interface SopTopologyEdge {
  from: string;
  to: string;
  rawRef: string;
  resolved: boolean;
  source: "frontmatter-units" | "body-ref";
}

export interface SopTopologyMountStatus {
  name: string;
  relPath: string;
  absPath: string;
  exists: boolean;
}

export interface SopTopologyBrokenRef {
  fromId: string;
  fromRelPath: string;
  rawRef: string;
}

export interface SopTopologyTrailsHealth {
  activeCount: number;
  softLimit: number;
  exceedsSoftLimit: boolean;
  inhibitedCount: number;
  coolingCount: number;
  expiredCoolingCount: number;
  expiredCoolingTargets: string[];
  oldPositiveCount: number;
}

export interface SopTopologyDiagnostics {
  orphans: Array<{ id: string; uri: string; title: string; relPath: string }>;
  brokenRefs: SopTopologyBrokenRef[];
  brokenMounts: SopTopologyMountStatus[];
  bloatedFieldNotes: Array<{
    id: string;
    uri: string;
    title: string;
    relPath: string;
    count: number;
    softLimit: number;
  }>;
  trailsHealth: SopTopologyTrailsHealth;
  needsMaintenance: boolean;
  issueCount: number;
  healthStatus: "healthy" | "attention" | "disconnected";
  /** Percentage (0-100) of registered shared SOPs reachable via at least one Master reference chain. */
  aiReachabilityRate: number;
  /** Percentage (0-100) of declared @mounts resolving to an existing local path. */
  mountsValidRate: number;
}

export interface SopTopologyReport {
  connected: boolean;
  hubDir: string | null;
  hubName: string;
  workspaceVersion: string;
  auditedAt: string;
  auditDurationMs: number;
  counts: {
    masters: number;
    shared: number;
    orphans: number;
    edges: number;
    mounts: number;
    trails: number;
  };
  mounts: SopTopologyMountStatus[];
  nodes: SopTopologyNode[];
  edges: SopTopologyEdge[];
  diagnostics: SopTopologyDiagnostics;
}

export interface InspectSopTopologyOptions {
  /** Override current date (YYYY-MM-DD) for deterministic tests. */
  todayIso?: string;
  fieldNotesSoftLimit?: number;
  trailsSoftLimit?: number;
  oldPositiveDays?: number;
}

const FIELD_NOTES_HEADING_RE = /^##\s+(?:\d+\.\s+)?Field Notes\b/i;
const SOP_URI_RE = /sop:\/\/([a-zA-Z0-9_./-]+)/g;
const STRICT_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatTodayIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function daysBetweenIso(fromIso: string, toIso: string): number | null {
  if (!STRICT_ISO_DATE_RE.test(fromIso) || !STRICT_ISO_DATE_RE.test(toIso)) return null;
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / 86_400_000);
}

function normalizeSopId(raw: string): string {
  return raw.trim().replace(/^sop:\/\//, "").replace(/\/+$/, "");
}

function unquoteScalar(raw: string): string {
  let val = raw.trim();
  // Strip trailing inline comments outside quotes
  let quote: string | null = null;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (quote) {
      if (ch === quote && val[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(val[i - 1]))) {
      val = val.slice(0, i).trim();
      break;
    }
  }
  return val.replace(/^["']|["']$/g, "").trim();
}

interface ParsedSopFile {
  title: string;
  triggers: string[];
  unitRefs: string[];
  bodyRefs: string[];
  fieldNotesCount: number;
}

function parseSopMarkdown(raw: string, fallbackTitle: string): ParsedSopFile {
  const cleaned = raw.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/);

  let frontmatterLines: string[] = [];
  let bodyStart = 0;
  if (lines.length > 0 && lines[0].trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      const t = lines[i].trim();
      if (t === "---" || t === "...") {
        frontmatterLines = lines.slice(1, i);
        bodyStart = i + 1;
        break;
      }
    }
  }

  let title = "";
  const triggers: string[] = [];
  const unitRefs: string[] = [];

  let section = "";
  for (const line of frontmatterLines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (indent === 0) {
      const m = trimmed.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (!m) {
        section = "";
        continue;
      }
      const key = m[1];
      const rest = m[2].trim();
      if (key === "title" && rest) {
        title = unquoteScalar(rest);
        section = "";
      } else if (key === "triggers") {
        if (rest.startsWith("[") && rest.endsWith("]")) {
          const inner = rest.slice(1, -1).trim();
          if (inner) {
            for (const item of inner.split(",")) {
              const cleanedItem = unquoteScalar(item);
              if (cleanedItem) triggers.push(cleanedItem);
            }
          }
          section = "";
        } else {
          section = "triggers";
        }
      } else if (key === "units" || key === "refs" || key === "requires") {
        if (rest.startsWith("[") && rest.endsWith("]")) {
          const inner = rest.slice(1, -1).trim();
          if (inner) {
            for (const item of inner.split(",")) {
              const cleanedItem = unquoteScalar(item);
              if (cleanedItem) unitRefs.push(cleanedItem);
            }
          }
          section = "";
        } else {
          section = key;
        }
      } else {
        section = "";
      }
      continue;
    }

    if (section === "triggers" && trimmed.startsWith("- ")) {
      const t = unquoteScalar(trimmed.slice(2));
      if (t) triggers.push(t);
    } else if (section === "units" || section === "refs" || section === "requires") {
      if (trimmed.startsWith("- ")) {
        const body = trimmed.slice(2).trim();
        const useMatch = body.match(/^use:\s*(.+)$/);
        if (useMatch?.[1]) {
          const ref = unquoteScalar(useMatch[1]);
          if (ref) unitRefs.push(ref);
        } else if (body && !body.startsWith("{")) {
          const ref = unquoteScalar(body);
          if (ref) unitRefs.push(ref);
        }
      } else {
        const useMatch = trimmed.match(/^use:\s*(.+)$/);
        if (useMatch?.[1]) {
          const ref = unquoteScalar(useMatch[1]);
          if (ref) unitRefs.push(ref);
        }
      }
    }
  }

  const bodyLines = lines.slice(bodyStart);
  if (!title) {
    for (const line of bodyLines) {
      const h1 = line.match(/^#\s+(.+)$/);
      if (h1?.[1]) {
        title = h1[1].trim();
        break;
      }
    }
  }

  let fieldNotesCount = 0;
  let inFieldNotes = false;
  const bodyRefsSet = new Set<string>();
  let inCodeFence = false;

  for (const line of bodyLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }

    if (FIELD_NOTES_HEADING_RE.test(line)) {
      inFieldNotes = true;
      continue;
    }
    if (inFieldNotes && line.startsWith("## ")) {
      inFieldNotes = false;
    }
    if (inFieldNotes && trimmed.startsWith("- ")) {
      fieldNotesCount += 1;
    }

    if (!inCodeFence) {
      SOP_URI_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = SOP_URI_RE.exec(line)) !== null) {
        const id = m[1].replace(/[.,;:!?)\]`'"]+$/, "");
        // Ignore template placeholders like sop://... or sop://<id>
        if (id && !id.includes("<") && !id.includes("{") && id !== "...") {
          bodyRefsSet.add(`sop://${id}`);
        }
      }
    }
  }

  return {
    title: title || fallbackTitle,
    triggers,
    unitRefs,
    bodyRefs: Array.from(bodyRefsSet),
    fieldNotesCount,
  };
}

function readRawTrails(trailsPath: string): TrailEntry[] {
  if (!fs.existsSync(trailsPath)) return [];
  const entries: TrailEntry[] = [];
  let raw = "";
  try {
    raw = fs.readFileSync(trailsPath, "utf8");
  } catch {
    return [];
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    let sign = "";
    let target = "";
    let timestamp = "";
    let note = "";
    if (trimmed.includes("|")) {
      const parts = trimmed.split("|").map((p) => p.trim());
      if (parts.length >= 4) {
        if (["+", "-", "x", "~", "!"].includes(parts[1])) {
          [timestamp, sign, target] = parts;
          note = parts.slice(3).join(" | ");
        } else if (["+", "-", "x", "~", "!"].includes(parts[0])) {
          [sign, target, timestamp] = parts;
          note = parts.slice(3).join(" | ");
        }
      }
    } else {
      const m = trimmed.match(/^([+\-x~!])\s+(\S+)\s+(\S+)\s+(.+)$/);
      if (m) {
        [, sign, target, timestamp, note] = m;
      }
    }
    if (!["+", "-", "x", "~", "!"].includes(sign)) continue;
    const untilMatch = note.match(/until:(\d{4}-\d{2}-\d{2})/);
    entries.push({
      sign: sign as TrailSign,
      target,
      timestamp,
      note,
      until: untilMatch?.[1],
    });
  }
  return entries;
}

/**
 * Pure deterministic, zero-LLM, zero-write read-only topology & hygiene auditor
 * for an SOP.md v0.3 hub (typically finishes in < 20ms).
 *
 * Designed for dual use:
 * 1) Lazy UI visualization in Tedcub's "SOP Graph" dashboard tab;
 * 2) Zero-token pre-flight gate for scheduled slow-consolidation maintenance.
 */
export function inspectSopTopology(
  hubDir: string | null | undefined,
  options?: InspectSopTopologyOptions,
): SopTopologyReport {
  const startedAt = Date.now();
  const auditedAt = new Date().toISOString();
  const todayIso = options?.todayIso || formatTodayIso();
  const fieldNotesSoftLimit = options?.fieldNotesSoftLimit ?? 12;
  const trailsSoftLimit = options?.trailsSoftLimit ?? 150;
  const oldPositiveDays = options?.oldPositiveDays ?? 30;

  const emptyDisconnected = (dir: string | null): SopTopologyReport => ({
    connected: false,
    hubDir: dir,
    hubName: "未挂载外部中枢",
    workspaceVersion: "-",
    auditedAt,
    auditDurationMs: Math.max(1, Date.now() - startedAt),
    counts: { masters: 0, shared: 0, orphans: 0, edges: 0, mounts: 0, trails: 0 },
    mounts: [],
    nodes: [],
    edges: [],
    diagnostics: {
      orphans: [],
      brokenRefs: [],
      brokenMounts: [],
      bloatedFieldNotes: [],
      trailsHealth: {
        activeCount: 0,
        softLimit: trailsSoftLimit,
        exceedsSoftLimit: false,
        inhibitedCount: 0,
        coolingCount: 0,
        expiredCoolingCount: 0,
        expiredCoolingTargets: [],
        oldPositiveCount: 0,
      },
      needsMaintenance: false,
      issueCount: 0,
      healthStatus: "disconnected",
      aiReachabilityRate: 100,
      mountsValidRate: 100,
    },
  });

  if (!hubDir || !hubDir.trim()) return emptyDisconnected(null);
  const resolvedHub = path.resolve(hubDir.trim());
  const wsYamlPath = path.join(resolvedHub, "sop-workspace.yaml");
  const standaloneSop = path.join(resolvedHub, "SOP.md");
  const hasWs = fs.existsSync(wsYamlPath);
  const hasStandalone = !hasWs && fs.existsSync(standaloneSop);
  if (!hasWs && !hasStandalone) {
    return emptyDisconnected(resolvedHub);
  }

  let hubName = path.basename(resolvedHub);
  let workspaceVersion = "0.3";
  const mountsMap = new Map<string, { name: string; relPath: string; absPath: string }>();
  const registryMap = new Map<string, { id: string; relPath: string; absPath: string }>();
  const mastersList: Array<{ relPath: string; absPath: string }> = [];
  const trailsPaths: string[] = [];

  if (hasStandalone) {
    hubName = `${path.basename(resolvedHub)} (Level-0)`;
    mastersList.push({ relPath: "SOP.md", absPath: standaloneSop });
    trailsPaths.push(path.join(resolvedHub, "trails.log"));
  } else {
    const visited = new Set<string>();
    const visit = (yamlFile: string): void => {
      const resolvedYaml = path.resolve(yamlFile);
      if (visited.has(resolvedYaml) || !fs.existsSync(resolvedYaml)) return;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedYaml);
      } catch {
        return;
      }
      const actualYaml = stat.isDirectory()
        ? path.join(resolvedYaml, "sop-workspace.yaml")
        : resolvedYaml;
      if (visited.has(actualYaml) || !fs.existsSync(actualYaml)) return;
      visited.add(resolvedYaml);
      visited.add(actualYaml);

      const wsDir = path.dirname(actualYaml);
      const parsed = parseSimpleWorkspaceYaml(fs.readFileSync(actualYaml, "utf8"));

      for (const ext of parsed.extendsList) {
        visit(path.resolve(wsDir, ext));
      }

      if (parsed.name) hubName = parsed.name;
      if (parsed.workspaceVersion) workspaceVersion = parsed.workspaceVersion;

      for (const [mName, mRel] of Object.entries(parsed.mounts)) {
        mountsMap.set(mName, {
          name: mName,
          relPath: mRel,
          absPath: path.resolve(wsDir, mRel),
        });
      }
      for (const [nId, nRel] of Object.entries(parsed.registry)) {
        const normId = normalizeSopId(nId);
        registryMap.set(normId, {
          id: normId,
          relPath: path.relative(resolvedHub, path.resolve(wsDir, nRel)) || nRel,
          absPath: path.resolve(wsDir, nRel),
        });
      }
      for (const mRel of parsed.masters) {
        const abs = path.resolve(wsDir, mRel);
        if (!mastersList.some((m) => m.absPath === abs)) {
          mastersList.push({
            relPath: path.relative(resolvedHub, abs) || mRel,
            absPath: abs,
          });
        }
      }
      const localTrails = path.resolve(wsDir, parsed.trailsFile || "trails.log");
      if (!trailsPaths.includes(localTrails)) trailsPaths.push(localTrails);
    };

    visit(wsYamlPath);
  }

  // Build node map keyed by canonical id (`master/<stem>` for masters unless also registered)
  const nodesById = new Map<string, SopTopologyNode>();
  const idByAbsPath = new Map<string, string>();
  const masterAbsSet = new Set<string>(mastersList.map((m) => m.absPath));

  const ensureNode = (
    id: string,
    relPath: string,
    absPath: string,
    baseKind: "master" | "shared",
  ): SopTopologyNode => {
    const existing = nodesById.get(id);
    if (existing) {
      if (baseKind === "master") existing.kind = "master";
      return existing;
    }
    const exists = fs.existsSync(absPath) && fs.statSync(absPath).isFile();
    let parsed: ParsedSopFile = {
      title: id,
      triggers: [],
      unitRefs: [],
      bodyRefs: [],
      fieldNotesCount: 0,
    };
    let lastModifiedAt: string | null = null;
    if (exists) {
      try {
        const stat = fs.statSync(absPath);
        lastModifiedAt = stat.mtime.toISOString();
        const content = fs.readFileSync(absPath, "utf8");
        parsed = parseSopMarkdown(content, path.basename(absPath, ".sop.md"));
      } catch {
        // non-fatal
      }
    }

    const node: SopTopologyNode = {
      id,
      uri: `sop://${id}`,
      title: parsed.title,
      relPath,
      absPath,
      kind: exists ? baseKind : "missing",
      exists,
      inDegree: 0,
      outDegree: 0,
      fieldNotesCount: parsed.fieldNotesCount,
      fieldNotesBloated: parsed.fieldNotesCount > fieldNotesSoftLimit,
      triggers: parsed.triggers,
      referencedBy: [],
      references: [],
      lastModifiedAt,
    };
    nodesById.set(id, node);
    idByAbsPath.set(absPath, id);
    return node;
  };

  // Register masters first so they keep kind="master"
  const parsedRefsByNodeId = new Map<string, { unitRefs: string[]; bodyRefs: string[] }>();

  const loadParsedRefs = (absPath: string, fallbackTitle: string) => {
    if (!fs.existsSync(absPath)) return { unitRefs: [], bodyRefs: [] };
    try {
      const content = fs.readFileSync(absPath, "utf8");
      const parsed = parseSopMarkdown(content, fallbackTitle);
      return { unitRefs: parsed.unitRefs, bodyRefs: parsed.bodyRefs };
    } catch {
      return { unitRefs: [], bodyRefs: [] };
    }
  };

  for (const m of mastersList) {
    const stem = path.basename(m.absPath, ".sop.md").replace(/\.md$/i, "");
    const id = `master/${stem}`;
    ensureNode(id, m.relPath, m.absPath, "master");
    parsedRefsByNodeId.set(id, loadParsedRefs(m.absPath, stem));
  }

  for (const reg of registryMap.values()) {
    const existingByPath = idByAbsPath.get(reg.absPath);
    if (existingByPath) {
      // Same physical file registered under a legacy/compat alias: attach as alias instead of creating a phantom orphan
      const existingNode = nodesById.get(existingByPath);
      if (existingNode && existingNode.id !== reg.id) {
        if (!existingNode.aliases) existingNode.aliases = [];
        if (!existingNode.aliases.includes(reg.id)) existingNode.aliases.push(reg.id);
      }
      continue;
    }
    ensureNode(reg.id, reg.relPath, reg.absPath, "shared");
    parsedRefsByNodeId.set(reg.id, loadParsedRefs(reg.absPath, reg.id));
  }

  // Resolve references into directed edges
  const edges: SopTopologyEdge[] = [];
  const edgeDedup = new Set<string>();
  const brokenRefs: SopTopologyBrokenRef[] = [];

  const resolveRefTarget = (
    rawRef: string,
    fromNode: SopTopologyNode,
  ): { targetId: string | null; isExternalPath: boolean } => {
    const trimmed = rawRef.trim();
    if (!trimmed) return { targetId: null, isExternalPath: false };

    if (trimmed.startsWith("sop://") || registryMap.has(normalizeSopId(trimmed))) {
      const norm = normalizeSopId(trimmed);
      if (nodesById.has(norm)) return { targetId: norm, isExternalPath: false };
      const reg = registryMap.get(norm);
      if (reg) {
        const mapped = idByAbsPath.get(reg.absPath);
        if (mapped) return { targetId: mapped, isExternalPath: false };
      }
      return { targetId: null, isExternalPath: false };
    }

    // Relative path reference (e.g., ../shared/foo.sop.md or shared/foo.sop.md)
    const fromDir = path.dirname(fromNode.absPath);
    const candidateA = path.resolve(fromDir, trimmed);
    if (idByAbsPath.has(candidateA)) {
      return { targetId: idByAbsPath.get(candidateA)!, isExternalPath: false };
    }
    const candidateB = path.resolve(resolvedHub, trimmed);
    if (idByAbsPath.has(candidateB)) {
      return { targetId: idByAbsPath.get(candidateB)!, isExternalPath: false };
    }
    // Check if relative file exists on disk even if not in registry
    if (fs.existsSync(candidateA) && fs.statSync(candidateA).isFile()) {
      return { targetId: null, isExternalPath: true };
    }
    if (fs.existsSync(candidateB) && fs.statSync(candidateB).isFile()) {
      return { targetId: null, isExternalPath: true };
    }
    return { targetId: null, isExternalPath: false };
  };

  for (const node of nodesById.values()) {
    const refs = parsedRefsByNodeId.get(node.id);
    if (!refs) continue;

    const addRef = (rawRef: string, source: "frontmatter-units" | "body-ref") => {
      const { targetId, isExternalPath } = resolveRefTarget(rawRef, node);
      if (targetId === node.id) return; // ignore self-mention in documentation
      if (targetId) {
        const key = `${node.id}=>${targetId}`;
        if (edgeDedup.has(key)) return;
        edgeDedup.add(key);
        edges.push({
          from: node.id,
          to: targetId,
          rawRef,
          resolved: true,
          source,
        });
        node.outDegree += 1;
        node.references.push(targetId);
        const targetNode = nodesById.get(targetId)!;
        targetNode.inDegree += 1;
        targetNode.referencedBy.push(node.id);
      } else if (!isExternalPath) {
        // Only record frontmatter-units or explicit sop:// broken refs
        if (source === "frontmatter-units" || rawRef.startsWith("sop://")) {
          const dup = brokenRefs.some(
            (b) => b.fromId === node.id && b.rawRef === rawRef,
          );
          if (!dup) {
            brokenRefs.push({
              fromId: node.id,
              fromRelPath: node.relPath,
              rawRef,
            });
          }
        }
      }
    };

    for (const u of refs.unitRefs) addRef(u, "frontmatter-units");
    for (const b of refs.bodyRefs) addRef(b, "body-ref");
  }

  // BFS reachability from all Masters (true AI sparse-activation traversal)
  const reachableFromMasters = new Set<string>();
  const queue: string[] = [];
  for (const node of nodesById.values()) {
    if (node.kind === "master" && node.exists) {
      reachableFromMasters.add(node.id);
      queue.push(node.id);
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curNode = nodesById.get(cur);
    if (!curNode) continue;
    for (const next of curNode.references) {
      if (!reachableFromMasters.has(next)) {
        reachableFromMasters.add(next);
        queue.push(next);
      }
    }
  }

  // Classify shared nodes with 0 reachability from Masters as orphans
  const orphans: SopTopologyDiagnostics["orphans"] = [];
  const bloatedFieldNotes: SopTopologyDiagnostics["bloatedFieldNotes"] = [];
  let masterCount = 0;
  let sharedCount = 0;

  for (const node of nodesById.values()) {
    if (node.kind === "master") {
      masterCount += 1;
    } else if (node.kind === "shared") {
      sharedCount += 1;
      if (!reachableFromMasters.has(node.id)) {
        node.kind = "orphan";
        orphans.push({
          id: node.id,
          uri: node.uri,
          title: node.title,
          relPath: node.relPath,
        });
      }
    }
    if (node.exists && node.fieldNotesBloated) {
      bloatedFieldNotes.push({
        id: node.id,
        uri: node.uri,
        title: node.title,
        relPath: node.relPath,
        count: node.fieldNotesCount,
        softLimit: fieldNotesSoftLimit,
      });
    }
  }

  // Audit mounts
  const mounts: SopTopologyMountStatus[] = Array.from(mountsMap.values()).map((m) => ({
    name: m.name,
    relPath: m.relPath,
    absPath: m.absPath,
    exists: fs.existsSync(m.absPath),
  }));
  const brokenMounts = mounts.filter((m) => !m.exists);

  // Audit trails.log
  const seenTrails = new Set<string>();
  const allTrails: TrailEntry[] = [];
  for (const tp of trailsPaths) {
    for (const t of readRawTrails(tp)) {
      const sig = `${t.timestamp}|${t.sign}|${t.target}|${t.note}`;
      if (!seenTrails.has(sig)) {
        seenTrails.add(sig);
        allTrails.push(t);
      }
    }
  }

  // Determine effective latest state per target for cooling expiration check
  const latestByTarget = new Map<string, TrailEntry>();
  for (const t of allTrails) {
    latestByTarget.set(t.target, t);
  }

  let inhibitedCount = 0;
  let coolingCount = 0;
  const expiredCoolingTargets: string[] = [];
  let oldPositiveCount = 0;

  for (const t of latestByTarget.values()) {
    if (t.sign === "x") inhibitedCount += 1;
    if (t.sign === "~") {
      coolingCount += 1;
      const hasPreconditionReq = /\breq:[a-zA-Z0-9_>=<.-]+/.test(t.note);
      if (
        !hasPreconditionReq &&
        t.until &&
        STRICT_ISO_DATE_RE.test(t.until) &&
        t.until < todayIso
      ) {
        expiredCoolingTargets.push(t.target);
      }
    }
  }
  for (const t of allTrails) {
    if (t.sign === "+") {
      const age = daysBetweenIso(t.timestamp, todayIso);
      if (age !== null && age > oldPositiveDays) {
        oldPositiveCount += 1;
      }
    }
  }

  const trailsHealth: SopTopologyTrailsHealth = {
    activeCount: allTrails.length,
    softLimit: trailsSoftLimit,
    exceedsSoftLimit: allTrails.length > trailsSoftLimit,
    inhibitedCount,
    coolingCount,
    expiredCoolingCount: expiredCoolingTargets.length,
    expiredCoolingTargets,
    oldPositiveCount,
  };

  const missingNodesCount = Array.from(nodesById.values()).filter((n) => !n.exists).length;
  const issueCount =
    orphans.length +
    brokenRefs.length +
    brokenMounts.length +
    missingNodesCount +
    bloatedFieldNotes.length +
    (trailsHealth.exceedsSoftLimit ? 1 : 0) +
    trailsHealth.expiredCoolingCount;

  const needsMaintenance = issueCount > 0;
  const aiReachabilityRate =
    sharedCount === 0
      ? 100
      : Math.round(((sharedCount - orphans.length) / sharedCount) * 100);
  const mountsValidRate =
    mounts.length === 0
      ? 100
      : Math.round(((mounts.length - brokenMounts.length) / mounts.length) * 100);

  // Stable deterministic ordering: Masters first, then connected Shared, then Orphans, then Missing
  const kindOrder: Record<SopTopologyNodeKind, number> = {
    master: 0,
    shared: 1,
    orphan: 2,
    missing: 3,
  };
  const sortedNodes = Array.from(nodesById.values()).sort((a, b) => {
    const kd = kindOrder[a.kind] - kindOrder[b.kind];
    if (kd !== 0) return kd;
    return a.id.localeCompare(b.id);
  });

  return {
    connected: true,
    hubDir: resolvedHub,
    hubName,
    workspaceVersion,
    auditedAt,
    auditDurationMs: Math.max(1, Date.now() - startedAt),
    counts: {
      masters: masterCount,
      shared: sharedCount,
      orphans: orphans.length,
      edges: edges.length,
      mounts: mounts.length,
      trails: allTrails.length,
    },
    mounts,
    nodes: sortedNodes,
    edges,
    diagnostics: {
      orphans,
      brokenRefs,
      brokenMounts,
      bloatedFieldNotes,
      trailsHealth,
      needsMaintenance,
      issueCount,
      healthStatus: needsMaintenance ? "attention" : "healthy",
      aiReachabilityRate,
      mountsValidRate,
    },
  };
}

/**
 * Generates a deterministic, zero-blind-scan maintenance brief for the assigned AI partner.
 * Keeps static rule edits human-approved and strictly forbids dropping `[x]` hard guardrails.
 */
export function buildSopMaintenancePrompt(
  report: SopTopologyReport,
  locale: "zh-CN" | "en" = "zh-CN",
): string {
  const isZh = locale !== "en";
  if (!report.connected) {
    return isZh
      ? "当前尚未挂载 SOP 中枢目录。请帮我检查或初始化一个轻量的 SOP.md 工作区。"
      : "No SOP hub is connected yet. Help me inspect or initialize a lightweight SOP.md workspace.";
  }

  const d = report.diagnostics;
  const lines: string[] = [];

  if (isZh) {
    lines.push(
      `请对我当前的 SOP 中枢（\`${report.hubName}\`，根目录 \`${report.hubDir}\`）执行一次「慢黏菌拓扑整理与体检」。`,
    );
    lines.push(
      `以下是 Tedcub 本地零 Token 预检已定位的确定性清单（耗时 ${report.auditDurationMs}ms，无需盲扫全盘）：`,
    );
    lines.push(
      `- 总览：主干 Master ${report.counts.masters} 个 | 共享 Shared ${report.counts.shared} 个 | 引用边 ${report.counts.edges} 条 | AI 共享可达率 ${d.aiReachabilityRate}% | 挂载目录有效率 ${d.mountsValidRate}%`,
    );

    if (d.orphans.length > 0) {
      lines.push(
        `\n1. **未挂接孤岛节点（${d.orphans.length} 个 — AI 沿主干无法顺藤摸瓜命中）**：`,
      );
      for (const o of d.orphans.slice(0, 15)) {
        lines.push(`   - \`${o.uri}\`（${o.title}）-> \`${o.relPath}\``);
      }
    }
    if (d.brokenRefs.length > 0) {
      lines.push(`\n2. **失效断链引用（${d.brokenRefs.length} 处）**：`);
      for (const b of d.brokenRefs.slice(0, 15)) {
        lines.push(`   - \`${b.fromRelPath}\` 引用了不存在的 \`${b.rawRef}\``);
      }
    }
    if (d.brokenMounts.length > 0) {
      lines.push(`\n3. **失效挂载域 @mounts（${d.brokenMounts.length} 处）**：`);
      for (const m of d.brokenMounts) {
        lines.push(`   - \`@${m.name}\` -> \`${m.absPath}\`（目录不存在）`);
      }
    }
    if (d.bloatedFieldNotes.length > 0) {
      lines.push(`\n4. **Field Notes 超软上限（>12 条，共 ${d.bloatedFieldNotes.length} 个文件，建议合并提纯）**：`);
      for (const fn of d.bloatedFieldNotes.slice(0, 15)) {
        lines.push(`   - \`${fn.uri}\`（${fn.count} 条）-> \`${fn.relPath}\``);
      }
    }
    if (d.trailsHealth.exceedsSoftLimit || d.trailsHealth.expiredCoolingCount > 0) {
      lines.push(
        `\n5. **trails.log 痕量保鲜**：当前 ${d.trailsHealth.activeCount}/${d.trailsHealth.softLimit} 条，已过期冷却 ${d.trailsHealth.expiredCoolingCount} 条${d.trailsHealth.expiredCoolingTargets.length > 0 ? `（${d.trailsHealth.expiredCoolingTargets.join(", ")}）` : ""}，超过 30 天的早期 \`+\` 回执 ${d.trailsHealth.oldPositiveCount} 条。`,
      );
    }

    if (!d.needsMaintenance) {
      lines.push(
        `\n当前本地预检显示结构全绿（0 孤岛、0 断链、0 超限）。请仅做一次轻度人工复核：检查是否有超过 60 天未激活的休眠 Master 可归档，或有需要合并精简的旧规则；若无必要改动请直接回报健康结论。`,
      );
    }

    lines.push(`\n执行红线：`);
    lines.push(`- 严禁删除任何生效中的 \`[x]\` 硬抑制护栏；过期 \`trails.log\` 仅做冷归档（移入 \`archive/\`），不丢历史。`);
    lines.push(`- 涉及改写主干 Master 拓扑或归档旧 SOP 时，先给我一份简明改造方案清单确认，我同意后再落盘并跑 \`sop_validate_graph\` 验收。`);
  } else {
    lines.push(
      `Run a slow-consolidation topology audit & cleanup for my SOP hub (\`${report.hubName}\` at \`${report.hubDir}\`).`,
    );
    lines.push(
      `Deterministic zero-token pre-flight report (${report.auditDurationMs}ms, no blind disk scan needed):`,
    );
    lines.push(
      `- Summary: ${report.counts.masters} Masters | ${report.counts.shared} Shared | ${report.counts.edges} edges | AI reachability ${d.aiReachabilityRate}% | Valid mounts ${d.mountsValidRate}%`,
    );
    if (d.orphans.length > 0) {
      lines.push(`\n1. **Orphaned shared nodes (${d.orphans.length})**:`);
      for (const o of d.orphans.slice(0, 15)) {
        lines.push(`   - \`${o.uri}\` (${o.title}) -> \`${o.relPath}\``);
      }
    }
    if (d.brokenRefs.length > 0) {
      lines.push(`\n2. **Broken references (${d.brokenRefs.length})**:`);
      for (const b of d.brokenRefs.slice(0, 15)) {
        lines.push(`   - \`${b.fromRelPath}\` -> missing \`${b.rawRef}\``);
      }
    }
    if (d.brokenMounts.length > 0) {
      lines.push(`\n3. **Broken @mounts (${d.brokenMounts.length})**:`);
      for (const m of d.brokenMounts) {
        lines.push(`   - \`@${m.name}\` -> missing \`${m.absPath}\``);
      }
    }
    if (d.bloatedFieldNotes.length > 0) {
      lines.push(`\n4. **Field Notes over soft cap (>12, ${d.bloatedFieldNotes.length} files)**:`);
      for (const fn of d.bloatedFieldNotes.slice(0, 15)) {
        lines.push(`   - \`${fn.uri}\` (${fn.count} entries) -> \`${fn.relPath}\``);
      }
    }
    if (d.trailsHealth.exceedsSoftLimit || d.trailsHealth.expiredCoolingCount > 0) {
      lines.push(
        `\n5. **trails.log hygiene**: ${d.trailsHealth.activeCount}/${d.trailsHealth.softLimit} active, ${d.trailsHealth.expiredCoolingCount} expired cooldowns, ${d.trailsHealth.oldPositiveCount} old '+' entries (>30d).`,
      );
    }
    if (!d.needsMaintenance) {
      lines.push(
        `\nPre-flight is currently all-green (0 orphans, 0 broken refs, 0 caps exceeded). Do a light review for stale masters (>60d idle) and report back without unnecessary edits.`,
      );
    }
    lines.push(`\nSafety guardrails:`);
    lines.push(`- Never drop active \`[x]\` hard-inhibited guardrails; archive expired trails losslessly into \`archive/\`.`);
    lines.push(`- Present a concise change proposal for my confirmation before modifying Master SOP topology, then verify with \`sop_validate_graph\`.`);
  }

  return lines.join("\n");
}
