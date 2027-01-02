import fs from "node:fs";
import path from "node:path";
import { parseSimpleWorkspaceYaml } from "@chat-sop/sop-kernel";

const ALLOWED_SOP_EXTENSIONS = new Set([
  ".md",
  ".yaml",
  ".yml",
  ".log",
  ".json",
  ".txt",
]);

const MAX_SOP_FILE_BYTES = 1024 * 1024; // 1 MB
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
const FIELD_NOTES_HEADING_RE = /^##\s+(?:\d+\.\s+)?Field Notes\b/i;

export interface ReadSopHubFileResult {
  path: string;
  content: string;
  sizeBytes: number;
  mtimeIso: string;
}

export interface WriteSopHubFileResult {
  path: string;
  sizeBytes: number;
  mtimeIso: string;
}

export type SopFieldNoteOutcome = "success" | "partial" | "failed" | "lesson";

export interface AppendSopFieldNoteInput {
  relativePath: string;
  note: string;
  author?: string;
  outcome?: SopFieldNoteOutcome;
  target?: string;
}

export interface AppendSopFieldNoteResult {
  path: string;
  appendedLine: string;
  trailAppended: boolean;
}

export interface CreateSopHubNodeInput {
  kind: "master" | "shared";
  slug: string;
  title: string;
  summary?: string;
  sharedDeps?: string[];
}

export interface CreateSopHubNodeResult {
  kind: "master" | "shared";
  slug: string;
  relativePath: string;
  created: boolean;
}

function toNormalizedRelativePath(hubDir: string, absPath: string): string {
  return path.relative(path.resolve(hubDir), absPath).replace(/\\/g, "/");
}

function writeFileAtomic(absPath: string, content: string): void {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Resolves `relativePath` safely inside `path.resolve(hubDir)`.
 * Rejects `..`, absolute paths escaping `hubDir`, drive-relative paths,
 * null bytes, symlink escapes, and disallowed extensions.
 */
export function resolveSafeSopFilePath(
  hubDir: string,
  relativePath: string,
): string {
  if (typeof hubDir !== "string" || !hubDir.trim()) {
    throw new Error("Invalid SOP hub directory.");
  }
  if (hubDir.includes("\0")) {
    throw new Error("Null byte in SOP hub directory is not allowed.");
  }
  if (typeof relativePath !== "string" || !relativePath.trim()) {
    throw new Error("Invalid relative path.");
  }
  if (relativePath.includes("\0")) {
    throw new Error("Null byte in path is not allowed.");
  }

  const trimmed = relativePath.trim();

  // Reject Windows drive-relative paths such as "C:foo.md"
  if (/^[a-zA-Z]:(?![\\/])/.test(trimmed)) {
    throw new Error("Drive-relative paths are not allowed.");
  }

  // Reject any explicit ".." segment regardless of separator
  const segments = trimmed.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    throw new Error("Path traversal ('..') is not allowed.");
  }

  const resolvedHub = path.resolve(hubDir.trim());
  const candidate = path.resolve(resolvedHub, trimmed);

  const rel = path.relative(resolvedHub, candidate);
  if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path escapes SOP hub directory: ${relativePath}`);
  }

  // Defense-in-depth against symlink escape when both hub and target exist
  if (fs.existsSync(resolvedHub) && fs.existsSync(candidate)) {
    const realHub = fs.realpathSync(resolvedHub);
    const realCandidate = fs.realpathSync(candidate);
    const realRel = path.relative(realHub, realCandidate);
    if (!realRel || realRel === "." || realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new Error(`Resolved symlink escapes SOP hub directory: ${relativePath}`);
    }
  }

  const ext = path.extname(candidate).toLowerCase();
  if (!ALLOWED_SOP_EXTENSIONS.has(ext)) {
    throw new Error(
      `Disallowed file extension "${ext || "(none)"}". Allowed: ${Array.from(ALLOWED_SOP_EXTENSIONS).join(", ")}`,
    );
  }

  return candidate;
}

/**
 * Safely reads a UTF-8 file within the SOP hub (max 1 MB).
 */
export function readSopHubFile(
  hubDir: string,
  relativePath: string,
): ReadSopHubFileResult {
  const absPath = resolveSafeSopFilePath(hubDir, relativePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`SOP hub file not found: ${relativePath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error(`SOP hub path is not a regular file: ${relativePath}`);
  }
  if (stat.size > MAX_SOP_FILE_BYTES) {
    throw new Error(
      `SOP hub file exceeds maximum allowed size (${MAX_SOP_FILE_BYTES} bytes): ${relativePath}`,
    );
  }
  const content = fs.readFileSync(absPath, "utf8");
  return {
    path: toNormalizedRelativePath(hubDir, absPath),
    content,
    sizeBytes: stat.size,
    mtimeIso: stat.mtime.toISOString(),
  };
}

/**
 * Atomically writes a UTF-8 file within the SOP hub (write .tmp then rename).
 */
export function writeSopHubFile(
  hubDir: string,
  relativePath: string,
  content: string,
): WriteSopHubFileResult {
  if (typeof content !== "string") {
    throw new Error("File content must be a string.");
  }
  const byteSize = Buffer.byteLength(content, "utf8");
  if (byteSize > MAX_SOP_FILE_BYTES) {
    throw new Error(
      `Content exceeds maximum allowed size (${MAX_SOP_FILE_BYTES} bytes).`,
    );
  }

  const absPath = resolveSafeSopFilePath(hubDir, relativePath);
  writeFileAtomic(absPath, content);
  const stat = fs.statSync(absPath);

  return {
    path: toNormalizedRelativePath(hubDir, absPath),
    sizeBytes: stat.size,
    mtimeIso: stat.mtime.toISOString(),
  };
}

function insertFieldNoteIntoMarkdown(
  markdown: string,
  bulletLine: string,
): string {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);

  let headingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (FIELD_NOTES_HEADING_RE.test(lines[i])) {
      headingIdx = i;
      break;
    }
  }

  if (headingIdx === -1) {
    const trimmedEnd = markdown.replace(/[\r\n]+$/, "");
    if (!trimmedEnd) {
      return `## Field Notes${eol}${bulletLine}${eol}`;
    }
    return `${trimmedEnd}${eol}${eol}## Field Notes${eol}${bulletLine}${eol}`;
  }

  // Find the end of the Field Notes section (next level-2 heading or EOF)
  let sectionEnd = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }

  // Insert right after the last non-empty line in the Field Notes section
  let insertAfter = headingIdx;
  for (let i = sectionEnd - 1; i > headingIdx; i--) {
    if (lines[i].trim() !== "") {
      insertAfter = i;
      break;
    }
  }

  lines.splice(insertAfter + 1, 0, bulletLine);
  const joined = lines.join(eol);
  return joined.endsWith(eol) ? joined : `${joined}${eol}`;
}

/**
 * Appends a timestamped bullet under `## Field Notes` (creating the section at
 * EOF if missing) in a `.md` SOP file, and appends a structured JSONL backprop
 * record to `trails.log` inside `hubDir`.
 */
export function appendSopFieldNote(
  hubDir: string,
  input: AppendSopFieldNoteInput,
): AppendSopFieldNoteResult {
  const absPath = resolveSafeSopFilePath(hubDir, input.relativePath);
  if (path.extname(absPath).toLowerCase() !== ".md") {
    throw new Error("Field Notes can only be appended to .md files.");
  }
  if (!fs.existsSync(absPath)) {
    throw new Error(`Target SOP markdown file not found: ${input.relativePath}`);
  }

  const rawNote = typeof input.note === "string" ? input.note.trim() : "";
  if (!rawNote) {
    throw new Error("Field Note text must be non-empty.");
  }
  const cleanNote = rawNote.replace(/\r?\n+/g, " ").trim();

  const validOutcomes: ReadonlySet<SopFieldNoteOutcome> = new Set([
    "success",
    "partial",
    "failed",
    "lesson",
  ]);
  const outcome: SopFieldNoteOutcome = input.outcome ?? "lesson";
  if (!validOutcomes.has(outcome)) {
    throw new Error(`Invalid Field Note outcome: ${String(input.outcome)}`);
  }

  const author = input.author?.trim() || undefined;
  const target = input.target?.trim() || undefined;
  const nowIso = new Date().toISOString();

  const metaParts: string[] = [outcome];
  if (target) metaParts.push(`target:${target}`);
  if (author) metaParts.push(`by:${author}`);
  const appendedLine = `- [${nowIso}] (${metaParts.join(" | ")}) ${cleanNote}`;

  const existing = fs.readFileSync(absPath, "utf8");
  const updated = insertFieldNoteIntoMarkdown(existing, appendedLine);
  writeFileAtomic(absPath, updated);

  const normalizedRelPath = toNormalizedRelativePath(hubDir, absPath);
  const trailsAbsPath = resolveSafeSopFilePath(hubDir, "trails.log");
  const trailEntry: Record<string, unknown> = {
    ts: nowIso,
    type: "backprop",
    file: normalizedRelPath,
    outcome,
    target: target ?? null,
    note: cleanNote,
  };
  if (author) {
    trailEntry.author = author;
  }

  let prefix = "";
  if (fs.existsSync(trailsAbsPath)) {
    const stat = fs.statSync(trailsAbsPath);
    if (stat.size > 0) {
      const fd = fs.openSync(trailsAbsPath, "r");
      try {
        const buf = Buffer.alloc(1);
        fs.readSync(fd, buf, 0, 1, stat.size - 1);
        if (buf[0] !== 0x0a) {
          prefix = "\n";
        }
      } finally {
        fs.closeSync(fd);
      }
    }
  }

  fs.appendFileSync(trailsAbsPath, `${prefix}${JSON.stringify(trailEntry)}\n`, "utf8");

  return {
    path: normalizedRelPath,
    appendedLine,
    trailAppended: true,
  };
}

function registerMasterInWorkspaceYaml(
  hubDir: string,
  relativePath: string,
): void {
  const wsAbsPath = resolveSafeSopFilePath(hubDir, "sop-workspace.yaml");
  const normPath = relativePath.replace(/\\/g, "/");

  if (!fs.existsSync(wsAbsPath)) {
    const minimal = [
      'workspace_version: "0.3"',
      `name: ${JSON.stringify(path.basename(path.resolve(hubDir)))}`,
      'trails_file: "trails.log"',
      'runs_dir: "runs"',
      "masters:",
      `  - ${normPath}`,
      "registry: {}",
      "mounts: {}",
      "",
    ].join("\n");
    writeFileAtomic(wsAbsPath, minimal);
    return;
  }

  const raw = fs.readFileSync(wsAbsPath, "utf8");
  const parsed = parseSimpleWorkspaceYaml(raw);
  if (parsed.masters.some((m) => m.replace(/\\/g, "/") === normPath)) {
    return;
  }

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let mastersIdx = -1;
  let inlineVal = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^masters:\s*(.*)$/);
    if (m) {
      mastersIdx = i;
      inlineVal = m[1].trim();
      break;
    }
  }

  if (mastersIdx === -1) {
    const trimmedEnd = raw.replace(/[\r\n]+$/, "");
    const next = `${trimmedEnd}${eol}masters:${eol}  - ${normPath}${eol}`;
    writeFileAtomic(wsAbsPath, next);
    return;
  }

  if (inlineVal === "[]") {
    lines.splice(mastersIdx, 1, "masters:", `  - ${normPath}`);
  } else if (inlineVal.startsWith("[") && inlineVal.endsWith("]")) {
    const existingItems = parsed.masters.map((m) => `  - ${m}`);
    lines.splice(mastersIdx, 1, "masters:", ...existingItems, `  - ${normPath}`);
  } else {
    let insertAfter = mastersIdx;
    for (let i = mastersIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || line.trim().startsWith("#")) {
        continue;
      }
      if (line.startsWith(" ") || line.startsWith("\t")) {
        insertAfter = i;
        continue;
      }
      break;
    }
    lines.splice(insertAfter + 1, 0, `  - ${normPath}`);
  }

  const joined = lines.join(eol);
  writeFileAtomic(wsAbsPath, joined.endsWith(eol) ? joined : `${joined}${eol}`);
}

function registerSharedInWorkspaceYaml(
  hubDir: string,
  slug: string,
  relativePath: string,
): void {
  const wsAbsPath = resolveSafeSopFilePath(hubDir, "sop-workspace.yaml");
  const normPath = relativePath.replace(/\\/g, "/");
  const regKey = `sop://shared/${slug}`;
  const normId = `shared/${slug}`;

  if (!fs.existsSync(wsAbsPath)) {
    const minimal = [
      'workspace_version: "0.3"',
      `name: ${JSON.stringify(path.basename(path.resolve(hubDir)))}`,
      'trails_file: "trails.log"',
      'runs_dir: "runs"',
      "masters: []",
      "registry:",
      `  "${regKey}": ${normPath}`,
      "mounts: {}",
      "",
    ].join("\n");
    writeFileAtomic(wsAbsPath, minimal);
    return;
  }

  const raw = fs.readFileSync(wsAbsPath, "utf8");
  const parsed = parseSimpleWorkspaceYaml(raw);
  const alreadyListed = Object.entries(parsed.registry).some(
    ([k, v]) =>
      k.replace(/^sop:\/\//, "").replace(/\/+$/, "") === normId ||
      v.replace(/\\/g, "/") === normPath,
  );
  if (alreadyListed) {
    return;
  }

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let registryIdx = -1;
  let inlineVal = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^registry:\s*(.*)$/);
    if (m) {
      registryIdx = i;
      inlineVal = m[1].trim();
      break;
    }
  }

  const entryLine = `  "${regKey}": ${normPath}`;

  if (registryIdx === -1) {
    const trimmedEnd = raw.replace(/[\r\n]+$/, "");
    const next = `${trimmedEnd}${eol}registry:${eol}${entryLine}${eol}`;
    writeFileAtomic(wsAbsPath, next);
    return;
  }

  if (inlineVal === "{}") {
    lines.splice(registryIdx, 1, "registry:", entryLine);
  } else {
    let insertAfter = registryIdx;
    for (let i = registryIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || line.trim().startsWith("#")) {
        continue;
      }
      if (line.startsWith(" ") || line.startsWith("\t")) {
        insertAfter = i;
        continue;
      }
      break;
    }
    lines.splice(insertAfter + 1, 0, entryLine);
  }

  const joined = lines.join(eol);
  writeFileAtomic(wsAbsPath, joined.endsWith(eol) ? joined : `${joined}${eol}`);
}

/**
 * Creates a new SOP.md v0.3 `master` (`masters/<slug>/SOP.md`) or `shared`
 * (`shared/<slug>/SHARED.md`) node and registers it in `sop-workspace.yaml`.
 * Fails cleanly if the target file already exists.
 */
export function createSopHubNode(
  hubDir: string,
  input: CreateSopHubNodeInput,
): CreateSopHubNodeResult {
  if (input.kind !== "master" && input.kind !== "shared") {
    throw new Error(`Invalid SOP node kind: ${String(input.kind)}`);
  }

  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (!SLUG_RE.test(slug)) {
    throw new Error(
      `Invalid SOP node slug "${slug}". Must match ${SLUG_RE.source}`,
    );
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) {
    throw new Error("SOP node title must be non-empty.");
  }

  const summary = input.summary?.trim() || "";
  const uniqueDeps: string[] = [];
  if (input.sharedDeps) {
    for (const rawDep of input.sharedDeps) {
      const dep = typeof rawDep === "string" ? rawDep.trim() : "";
      if (!SLUG_RE.test(dep)) {
        throw new Error(
          `Invalid shared dependency slug "${dep}". Must match ${SLUG_RE.source}`,
        );
      }
      if (!uniqueDeps.includes(dep)) {
        uniqueDeps.push(dep);
      }
    }
  }

  const relativePath =
    input.kind === "master"
      ? `masters/${slug}/SOP.md`
      : `shared/${slug}/SHARED.md`;

  const absPath = resolveSafeSopFilePath(hubDir, relativePath);
  if (fs.existsSync(absPath)) {
    throw new Error(`SOP hub node already exists: ${relativePath}`);
  }

  const today = new Date().toISOString().slice(0, 10);
  let markdown: string;

  if (input.kind === "master") {
    const depRelPaths = uniqueDeps.map((dep) => `../../shared/${dep}/SHARED.md`);
    const unitsBlock =
      depRelPaths.length > 0
        ? `units:\n${depRelPaths.map((p) => `  - ${p}`).join("\n")}`
        : "units: []";

    const depStepLines = depRelPaths.map(
      (depPath, idx) =>
        `${idx + 1}. Apply shared unit [\`${uniqueDeps[idx]}\`](${depPath}) before proceeding.`,
    );
    const nextStepNum = depStepLines.length + 1;
    const stepsSection = [
      ...depStepLines,
      `${nextStepNum}. Confirm scope, prerequisites, and rollback boundaries.`,
      `${nextStepNum + 1}. Execute the primary workflow steps and capture outputs.`,
    ].join("\n");

    markdown = [
      "---",
      `id: master/${slug}`,
      'version: "0.3"',
      `title: ${JSON.stringify(title)}`,
      "triggers:",
      `  - ${JSON.stringify(title)}`,
      unitsBlock,
      "---",
      "",
      `# ${title}`,
      ...(summary ? ["", summary] : []),
      "",
      "## Steps",
      stepsSection,
      "",
      "## Verification",
      "1. Verify all expected outputs and exit codes.",
      "2. Confirm zero regressions before marking the run complete.",
      "",
      "## Field Notes",
      `- [${today}] Initialized master SOP node \`master/${slug}\`.`,
      "",
    ].join("\n");
  } else {
    markdown = [
      "---",
      `id: shared/${slug}`,
      'version: "0.3"',
      `title: ${JSON.stringify(title)}`,
      "---",
      "",
      `# ${title}`,
      ...(summary ? ["", summary] : []),
      "",
      "## Checklist",
      "1. Verify preconditions and safety boundaries.",
      "2. Execute shared procedure consistently and record evidence.",
      "",
      "## Field Notes",
      `- [${today}] Initialized shared SOP unit \`shared/${slug}\`.`,
      "",
    ].join("\n");
  }

  writeFileAtomic(absPath, markdown);

  if (input.kind === "master") {
    registerMasterInWorkspaceYaml(hubDir, relativePath);
  } else {
    registerSharedInWorkspaceYaml(hubDir, slug, relativePath);
  }

  return {
    kind: input.kind,
    slug,
    relativePath,
    created: true,
  };
}

export interface ResetSopFieldNotesResult {
  path: string;
  removedEntries: number;
  sizeBytes: number;
  mtimeIso: string;
}

/**
 * Clears all accumulated entries under `## Field Notes` (or `## N. Field Notes`)
 * in a SOP markdown file while preserving the workflow steps and frontmatter.
 */
export function resetSopFieldNotes(
  hubDir: string,
  relativePath: string,
): ResetSopFieldNotesResult {
  const absPath = resolveSafeSopFilePath(hubDir, relativePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`SOP hub file not found: ${relativePath}`);
  }
  const raw = fs.readFileSync(absPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const headingIdx = lines.findIndex((line) => FIELD_NOTES_HEADING_RE.test(line.trim()));

  if (headingIdx === -1) {
    const stat = fs.statSync(absPath);
    return {
      path: toNormalizedRelativePath(hubDir, absPath),
      removedEntries: 0,
      sizeBytes: stat.size,
      mtimeIso: stat.mtime.toISOString(),
    };
  }

  let sectionEnd = lines.length;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i]!.trim())) {
      sectionEnd = i;
      break;
    }
  }

  let removedEntries = 0;
  for (let i = headingIdx + 1; i < sectionEnd; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed && !trimmed.startsWith("<!--")) {
      removedEntries += 1;
    }
  }

  const nextLines = [
    ...lines.slice(0, headingIdx + 1),
    "",
    ...lines.slice(sectionEnd),
  ];
  const nextContent = nextLines.join("\n").replace(/\n{3,}$/g, "\n") + (nextLines[nextLines.length - 1] === "" ? "" : "\n");
  writeFileAtomic(absPath, nextContent);
  const stat = fs.statSync(absPath);
  return {
    path: toNormalizedRelativePath(hubDir, absPath),
    removedEntries,
    sizeBytes: stat.size,
    mtimeIso: stat.mtime.toISOString(),
  };
}
