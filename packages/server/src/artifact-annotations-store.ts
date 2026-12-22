import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ArtifactAnnotationKind = "image" | "svg" | "diff" | "video" | "pdf";
export type ArtifactAnnotationStatus = "open" | "pending_review" | "resolved";

export interface StoredArtifactAnnotation {
  id: string;
  kind: ArtifactAnnotationKind;
  status: ArtifactAnnotationStatus;
  comment: string;
  tag?: string;
  createdAt: number;
  updatedAt?: number;
  versionFingerprint?: string;
  reviewNote?: string;
  side?: "a" | "b" | "old" | "new" | "mixed";
  /** Arbitrary structured geometry/payload (normalized x/y/w/h, lineNumber, timeSec, etc.) */
  payload: Record<string, unknown>;
}

export interface StoredArtifactRecord {
  filePath: string;
  kind: ArtifactAnnotationKind;
  fingerprint?: string;
  width?: number;
  height?: number;
  updatedAt: number;
  annotations: StoredArtifactAnnotation[];
}

interface AnnotationStoreFile {
  version: 1;
  records: Record<string, StoredArtifactRecord>;
}

export interface AnnotationCounts {
  total: number;
  open: number;
  pendingReview: number;
  resolved: number;
  stale: number;
}

const MAX_FILES = 500;
const MAX_ANNOTATIONS_PER_FILE = 200;
const MAX_COMMENT_LENGTH = 4000;
const MAX_HASH_BYTES = 8 * 1024 * 1024;
const VALID_KINDS = new Set<ArtifactAnnotationKind>(["image", "svg", "diff", "video", "pdf"]);
const VALID_STATUSES = new Set<ArtifactAnnotationStatus>(["open", "pending_review", "resolved"]);

export function normalizeAnnotationPathKey(rawPath: string): string {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed) return "";
  if (/^(?:https?:|data:|\/api\/uploads\/)/i.test(trimmed)) {
    return trimmed;
  }
  const resolved = path.resolve(trimmed).replace(/\\/g, "/");
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function computeFileFingerprint(absPath: string): string | null {
  try {
    if (!absPath || /^(?:https?:|data:)/i.test(absPath)) return null;
    if (!fs.existsSync(absPath)) return null;
    const st = fs.statSync(absPath);
    if (!st.isFile()) return null;
    if (st.size <= MAX_HASH_BYTES) {
      const buf = fs.readFileSync(absPath);
      const hash = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);
      return `${st.size}:${Math.floor(st.mtimeMs)}:${hash}`;
    }
    return `${st.size}:${Math.floor(st.mtimeMs)}:large`;
  } catch {
    return null;
  }
}

export function computeCounts(
  annotations: StoredArtifactAnnotation[],
  currentFingerprint?: string | null,
): AnnotationCounts {
  let open = 0;
  let pendingReview = 0;
  let resolved = 0;
  let stale = 0;
  for (const ann of annotations) {
    if (ann.status === "resolved") resolved += 1;
    else if (ann.status === "pending_review") pendingReview += 1;
    else open += 1;
    if (
      currentFingerprint &&
      ann.versionFingerprint &&
      ann.versionFingerprint !== currentFingerprint
    ) {
      stale += 1;
    }
  }
  return {
    total: annotations.length,
    open,
    pendingReview,
    resolved,
    stale,
  };
}

function sanitizeAnnotation(
  raw: unknown,
  fallbackKind: ArtifactAnnotationKind,
  defaultFingerprint?: string,
): StoredArtifactAnnotation | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || "").trim().slice(0, 120);
  if (!id) return null;
  const rawKind = String(obj.kind || fallbackKind) as ArtifactAnnotationKind;
  const kind: ArtifactAnnotationKind = VALID_KINDS.has(rawKind) ? rawKind : fallbackKind;
  const rawStatus = String(obj.status || "open") as ArtifactAnnotationStatus;
  const status: ArtifactAnnotationStatus = VALID_STATUSES.has(rawStatus) ? rawStatus : "open";
  const comment = String(obj.comment ?? "").slice(0, MAX_COMMENT_LENGTH);
  const tag = typeof obj.tag === "string" && obj.tag.trim() ? obj.tag.trim().slice(0, 40) : undefined;
  const reviewNote =
    typeof obj.reviewNote === "string" && obj.reviewNote.trim()
      ? obj.reviewNote.trim().slice(0, 1000)
      : undefined;
  const createdAt =
    typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now();
  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : undefined;
  const versionFingerprint =
    typeof obj.versionFingerprint === "string" && obj.versionFingerprint.trim()
      ? obj.versionFingerprint.trim().slice(0, 120)
      : defaultFingerprint;
  const sideRaw = String(obj.side || "");
  const side =
    sideRaw === "a" || sideRaw === "b" || sideRaw === "old" || sideRaw === "new" || sideRaw === "mixed"
      ? sideRaw
      : undefined;
  const payload =
    obj.payload && typeof obj.payload === "object" && !Array.isArray(obj.payload)
      ? (obj.payload as Record<string, unknown>)
      : {};

  return {
    id,
    kind,
    status,
    comment,
    ...(tag ? { tag } : {}),
    createdAt,
    ...(updatedAt ? { updatedAt } : {}),
    ...(versionFingerprint ? { versionFingerprint } : {}),
    ...(reviewNote ? { reviewNote } : {}),
    ...(side ? { side } : {}),
    payload,
  };
}

export class ArtifactAnnotationsStore {
  private readonly filePath: string;
  private data: AnnotationStoreFile = { version: 1, records: {} };
  private loaded = false;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "artifact-annotations.json");
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<AnnotationStoreFile>;
      if (parsed && parsed.records && typeof parsed.records === "object" && !Array.isArray(parsed.records)) {
        this.data = { version: 1, records: parsed.records };
      }
    } catch {
      this.data = { version: 1, records: {} };
    }
  }

  private persist(): void {
    const keys = Object.keys(this.data.records);
    if (keys.length > MAX_FILES) {
      keys.sort((a, b) => (this.data.records[a]?.updatedAt || 0) - (this.data.records[b]?.updatedAt || 0));
      const removeCount = keys.length - MAX_FILES;
      for (let i = 0; i < removeCount; i += 1) {
        delete this.data.records[keys[i]];
      }
    }
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), "utf8");
    fs.renameSync(tmpPath, this.filePath);
  }

  get(
    targetPath: string,
    currentFingerprint?: string | null,
  ): {
    record: StoredArtifactRecord | null;
    counts: AnnotationCounts;
  } {
    this.ensureLoaded();
    const key = normalizeAnnotationPathKey(targetPath);
    const rec = key ? (this.data.records[key] ?? null) : null;
    if (!rec) {
      return {
        record: null,
        counts: { total: 0, open: 0, pendingReview: 0, resolved: 0, stale: 0 },
      };
    }
    return {
      record: rec,
      counts: computeCounts(rec.annotations, currentFingerprint),
    };
  }

  set(opts: {
    filePath: string;
    kind?: ArtifactAnnotationKind;
    fingerprint?: string | null;
    width?: number;
    height?: number;
    annotations: unknown[];
  }): { record: StoredArtifactRecord | null; counts: AnnotationCounts } {
    this.ensureLoaded();
    const key = normalizeAnnotationPathKey(opts.filePath);
    if (!key) {
      return {
        record: null,
        counts: { total: 0, open: 0, pendingReview: 0, resolved: 0, stale: 0 },
      };
    }
    const fallbackKind: ArtifactAnnotationKind =
      opts.kind && VALID_KINDS.has(opts.kind) ? opts.kind : "image";
    const defaultFp = opts.fingerprint ?? undefined;
    const sanitized = opts.annotations
      .slice(0, MAX_ANNOTATIONS_PER_FILE)
      .map((item) => sanitizeAnnotation(item, fallbackKind, defaultFp))
      .filter((item): item is StoredArtifactAnnotation => item !== null);

    if (sanitized.length === 0) {
      delete this.data.records[key];
      this.persist();
      return {
        record: null,
        counts: { total: 0, open: 0, pendingReview: 0, resolved: 0, stale: 0 },
      };
    }

    const record: StoredArtifactRecord = {
      filePath: opts.filePath,
      kind: fallbackKind,
      ...(defaultFp ? { fingerprint: defaultFp } : {}),
      ...(typeof opts.width === "number" && Number.isFinite(opts.width) && opts.width > 0
        ? { width: Math.round(opts.width) }
        : {}),
      ...(typeof opts.height === "number" && Number.isFinite(opts.height) && opts.height > 0
        ? { height: Math.round(opts.height) }
        : {}),
      updatedAt: Date.now(),
      annotations: sanitized,
    };
    this.data.records[key] = record;
    this.persist();
    return {
      record,
      counts: computeCounts(record.annotations, opts.fingerprint),
    };
  }

  updateStatus(opts: {
    filePath: string;
    ids?: string[];
    status: ArtifactAnnotationStatus;
    reviewNote?: string;
    currentFingerprint?: string | null;
  }): { updated: number; record: StoredArtifactRecord | null; counts: AnnotationCounts } {
    this.ensureLoaded();
    const key = normalizeAnnotationPathKey(opts.filePath);
    const rec = key ? this.data.records[key] : undefined;
    if (!rec) {
      return {
        updated: 0,
        record: null,
        counts: { total: 0, open: 0, pendingReview: 0, resolved: 0, stale: 0 },
      };
    }
    const status: ArtifactAnnotationStatus = VALID_STATUSES.has(opts.status) ? opts.status : "open";
    const idSet = opts.ids && opts.ids.length > 0 ? new Set(opts.ids) : null;
    let updated = 0;
    const now = Date.now();
    rec.annotations = rec.annotations.map((ann) => {
      if (idSet && !idSet.has(ann.id)) return ann;
      updated += 1;
      return {
        ...ann,
        status,
        updatedAt: now,
        ...(opts.reviewNote !== undefined ? { reviewNote: opts.reviewNote.slice(0, 1000) } : {}),
        ...(opts.currentFingerprint ? { versionFingerprint: opts.currentFingerprint } : {}),
      };
    });
    if (updated > 0) {
      rec.updatedAt = now;
      if (opts.currentFingerprint) rec.fingerprint = opts.currentFingerprint;
      this.persist();
    }
    return {
      updated,
      record: rec,
      counts: computeCounts(rec.annotations, opts.currentFingerprint),
    };
  }

  clear(filePath: string): boolean {
    this.ensureLoaded();
    const key = normalizeAnnotationPathKey(filePath);
    if (!key || !this.data.records[key]) return false;
    delete this.data.records[key];
    this.persist();
    return true;
  }

  getSummary(paths: string[]): Record<string, AnnotationCounts> {
    this.ensureLoaded();
    const out: Record<string, AnnotationCounts> = {};
    for (const p of paths.slice(0, 200)) {
      const key = normalizeAnnotationPathKey(p);
      const rec = key ? this.data.records[key] : undefined;
      if (!rec) continue;
      out[p] = computeCounts(rec.annotations);
    }
    return out;
  }

  listFiles(opts?: {
    kind?: ArtifactAnnotationKind;
    onlyUnresolved?: boolean;
  }): Array<{
    filePath: string;
    kind: ArtifactAnnotationKind;
    updatedAt: number;
    counts: AnnotationCounts;
    width?: number;
    height?: number;
  }> {
    this.ensureLoaded();
    const items: Array<{
      filePath: string;
      kind: ArtifactAnnotationKind;
      updatedAt: number;
      counts: AnnotationCounts;
      width?: number;
      height?: number;
    }> = [];
    for (const rec of Object.values(this.data.records)) {
      if (opts?.kind && rec.kind !== opts.kind) continue;
      const counts = computeCounts(rec.annotations);
      if (opts?.onlyUnresolved && counts.open + counts.pendingReview === 0) continue;
      items.push({
        filePath: rec.filePath,
        kind: rec.kind,
        updatedAt: rec.updatedAt,
        counts,
        width: rec.width,
        height: rec.height,
      });
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt);
    return items;
  }
}

export function formatVisualReviewText(
  record: StoredArtifactRecord | null,
  currentFingerprint?: string | null,
): string {
  if (!record || record.annotations.length === 0) {
    return "该文件当前没有保存的视觉/代码批注。";
  }
  const counts = computeCounts(record.annotations, currentFingerprint);
  const lines: string[] = [
    `文件: ${record.filePath} (${record.kind}${record.width && record.height ? `, ${record.width}×${record.height}` : ""})`,
    `批注统计: 共 ${counts.total} 条（待处理 ${counts.open} / 待复核 ${counts.pendingReview} / 已解决 ${counts.resolved}${counts.stale > 0 ? ` / 过期 ${counts.stale}` : ""}）`,
    "",
  ];
  record.annotations.forEach((ann, i) => {
    const statusLabel =
      ann.status === "resolved" ? "已解决" : ann.status === "pending_review" ? "待复核" : "待处理";
    const tagPart = ann.tag ? ` [${ann.tag}]` : "";
    const stalePart =
      currentFingerprint && ann.versionFingerprint && ann.versionFingerprint !== currentFingerprint
        ? " (旧版本)"
        : "";
    const shape = String(ann.payload?.type || ann.payload?.shape || "").trim();
    const normX = typeof ann.payload?.x === "number" ? `${Math.round(ann.payload.x * 100)}%` : null;
    const normY = typeof ann.payload?.y === "number" ? `${Math.round(ann.payload.y * 100)}%` : null;
    const loc =
      normX && normY
        ? ` @ (${normX}, ${normY})`
        : typeof ann.payload?.lineNumber === "number"
          ? ` @ L${ann.payload.lineNumber}`
          : "";
    lines.push(
      `${i + 1}. [${ann.id}] (${statusLabel}${stalePart})${tagPart}${shape ? ` {${shape}}` : ""}${loc}: ${ann.comment || "(无文字说明)"}${ann.reviewNote ? ` | 复核备注: ${ann.reviewNote}` : ""}`,
    );
  });
  return lines.join("\n");
}
