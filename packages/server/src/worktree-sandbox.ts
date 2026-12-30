import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Pillar 3: Worktree Swarm Sandbox (100X beyond Claude Code Coordinator Worktrees).
 *
 * Strictly 0-Token lifecycle:
 *   - Managed `tedcub/wt/<runId>/<member>` git worktrees
 *   - Dirty main working tree protection (`git stash create` non-destructive snapshot ref)
 *   - Lockfile-hashed `node_modules` Windows Junction / POSIX Symlink acceleration (<300ms setup)
 *   - TTL-leased atomic file/dir claim registry (`shared-read` vs `exclusive-write`)
 *   - Merge preview (diff stat + conflict check), apply (squash/merge), discard, and orphan GC
 */

export type FileClaimMode = "shared-read" | "exclusive-write";

export interface FileClaimLease {
  id: string;
  filePath: string;
  ownerId: string;
  mode: FileClaimMode;
  acquiredAt: string;
  expiresAt: string;
}

export interface ManagedWorktreeRecord {
  id: string;
  runId: string;
  member: string;
  repoRoot: string;
  baseBranch: string;
  branchName: string;
  worktreePath: string;
  nodeModulesLinked: boolean;
  dirtyMainSnapshotRef?: string;
  status: "active" | "merged" | "discarded";
  createdAt: string;
  updatedAt: string;
}

export interface WorktreeMergePreview {
  worktreeId: string;
  branchName: string;
  baseBranch: string;
  changedFiles: string[];
  diffStat: string;
  aheadCommits: number;
  hasConflicts: boolean;
  conflictFiles: string[];
}

async function runGit(
  cwd: string,
  args: string[],
  timeoutMs = 20_000,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
}

function sanitizeSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "worker";
}

function computeLockfileHash(dir: string): string | null {
  for (const name of ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"]) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) {
      const stat = fs.statSync(p);
      return crypto
        .createHash("sha1")
        .update(`${name}:${stat.size}:${Math.floor(stat.mtimeMs)}`)
        .digest("hex")
        .slice(0, 12);
    }
  }
  return null;
}

/**
 * TTL-leased atomic file claim registry preventing concurrent Swarm workers from clobbering files.
 */
export class FileClaimRegistry {
  private readonly claims = new Map<string, FileClaimLease[]>();
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs = 5 * 60_000) {
    this.defaultTtlMs = defaultTtlMs;
  }

  private normalizePath(p: string): string {
    return path.resolve(p).replace(/\\/g, "/").toLowerCase();
  }

  private pruneExpired(nowMs = Date.now()): void {
    for (const [key, list] of this.claims.entries()) {
      const alive = list.filter((c) => new Date(c.expiresAt).getTime() > nowMs);
      if (alive.length === 0) this.claims.delete(key);
      else this.claims.set(key, alive);
    }
  }

  acquire(params: {
    filePath: string;
    ownerId: string;
    mode: FileClaimMode;
    ttlMs?: number;
    nowMs?: number;
  }): { ok: boolean; lease?: FileClaimLease; conflictOwners?: string[] } {
    const nowMs = params.nowMs ?? Date.now();
    this.pruneExpired(nowMs);
    const key = this.normalizePath(params.filePath);
    const existing = this.claims.get(key) || [];

    const others = existing.filter((c) => c.ownerId !== params.ownerId);
    if (params.mode === "exclusive-write") {
      if (others.length > 0) {
        return {
          ok: false,
          conflictOwners: Array.from(new Set(others.map((o) => o.ownerId))),
        };
      }
    } else {
      const writers = others.filter((c) => c.mode === "exclusive-write");
      if (writers.length > 0) {
        return {
          ok: false,
          conflictOwners: Array.from(new Set(writers.map((w) => w.ownerId))),
        };
      }
    }

    const ttl = Math.max(5_000, params.ttlMs ?? this.defaultTtlMs);
    const lease: FileClaimLease = {
      id: `fc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      filePath: params.filePath,
      ownerId: params.ownerId,
      mode: params.mode,
      acquiredAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttl).toISOString(),
    };
    const next = [...others, lease];
    this.claims.set(key, next);
    return { ok: true, lease };
  }

  renew(ownerId: string, filePath: string, ttlMs?: number, nowMs = Date.now()): boolean {
    this.pruneExpired(nowMs);
    const key = this.normalizePath(filePath);
    const list = this.claims.get(key);
    if (!list) return false;
    const item = list.find((c) => c.ownerId === ownerId);
    if (!item) return false;
    item.expiresAt = new Date(nowMs + Math.max(5_000, ttlMs ?? this.defaultTtlMs)).toISOString();
    return true;
  }

  release(ownerId: string, filePath?: string): number {
    let released = 0;
    if (filePath) {
      const key = this.normalizePath(filePath);
      const list = this.claims.get(key) || [];
      const next = list.filter((c) => c.ownerId !== ownerId);
      released = list.length - next.length;
      if (next.length === 0) this.claims.delete(key);
      else this.claims.set(key, next);
      return released;
    }
    for (const [key, list] of this.claims.entries()) {
      const next = list.filter((c) => c.ownerId !== ownerId);
      released += list.length - next.length;
      if (next.length === 0) this.claims.delete(key);
      else this.claims.set(key, next);
    }
    return released;
  }

  listClaims(nowMs = Date.now()): FileClaimLease[] {
    this.pruneExpired(nowMs);
    const out: FileClaimLease[] = [];
    for (const list of this.claims.values()) {
      out.push(...list.map((c) => ({ ...c })));
    }
    return out;
  }
}

export class WorktreeSandboxManager {
  private readonly storePath: string;
  private readonly records = new Map<string, ManagedWorktreeRecord>();
  public readonly claims = new FileClaimRegistry();

  constructor(options: { dataDir: string }) {
    this.storePath = path.join(options.dataDir, "worktree-sandbox.json");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.storePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
      if (Array.isArray(parsed)) {
        for (const r of parsed as ManagedWorktreeRecord[]) {
          if (r?.id) this.records.set(r.id, r);
        }
      }
    } catch {
      // Ignore corrupt store
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Array.from(this.records.values()), null, 2), "utf8");
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Non-fatal
    }
  }

  listWorktrees(): ManagedWorktreeRecord[] {
    return Array.from(this.records.values()).map((r) => ({ ...r }));
  }

  /**
   * Create an isolated git worktree (`tedcub/wt/<runId>/<member>`) with optional shared `node_modules`.
   */
  async createWorktree(params: {
    repoDir: string;
    runId: string;
    member: string;
    worktreeBaseDir?: string;
  }): Promise<ManagedWorktreeRecord> {
    const top = await runGit(params.repoDir, ["rev-parse", "--show-toplevel"]);
    const repoRoot = path.resolve(top.stdout.trim());

    let baseBranch = "HEAD";
    try {
      const br = await runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
      baseBranch = br.stdout.trim() || "HEAD";
    } catch {
      baseBranch = "HEAD";
    }

    // Protect uncommitted changes in main worktree via side-effect-free `git stash create`
    let dirtyMainSnapshotRef: string | undefined;
    try {
      const stash = await runGit(repoRoot, ["stash", "create", "tedcub-pre-worktree-snapshot"]);
      if (stash.stdout.trim()) dirtyMainSnapshotRef = stash.stdout.trim();
    } catch {
      // Clean tree or unborn HEAD
    }

    const safeRun = sanitizeSegment(params.runId);
    const safeMember = sanitizeSegment(params.member);
    const uniqueSuffix = Date.now().toString(36).slice(-4);
    const branchName = `tedcub/wt/${safeRun}/${safeMember}-${uniqueSuffix}`;
    const baseDir = params.worktreeBaseDir
      ? path.resolve(params.worktreeBaseDir)
      : path.join(repoRoot, ".tedcub-worktrees");
    const worktreePath = path.join(baseDir, `${safeRun}-${safeMember}-${uniqueSuffix}`);

    fs.mkdirSync(baseDir, { recursive: true });
    await runGit(repoRoot, ["worktree", "add", "-b", branchName, worktreePath, "HEAD"]);

    // Accelerate dependency availability by linking main repo's node_modules if lockfiles match
    let nodeModulesLinked = false;
    const mainModules = path.join(repoRoot, "node_modules");
    const wtModules = path.join(worktreePath, "node_modules");
    if (fs.existsSync(mainModules) && !fs.existsSync(wtModules)) {
      const mainHash = computeLockfileHash(repoRoot);
      const wtHash = computeLockfileHash(worktreePath);
      if (!mainHash || mainHash === wtHash) {
        try {
          fs.symlinkSync(
            mainModules,
            wtModules,
            process.platform === "win32" ? "junction" : "dir",
          );
          nodeModulesLinked = true;
        } catch {
          nodeModulesLinked = false;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const record: ManagedWorktreeRecord = {
      id: `wt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      runId: params.runId,
      member: params.member,
      repoRoot,
      baseBranch,
      branchName,
      worktreePath,
      nodeModulesLinked,
      ...(dirtyMainSnapshotRef ? { dirtyMainSnapshotRef } : {}),
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.records.set(record.id, record);
    this.persist();
    return { ...record };
  }

  /**
   * Preview 3-way merge impact & conflict risk without touching the user's main working tree.
   */
  async previewMerge(worktreeId: string): Promise<WorktreeMergePreview> {
    const rec = this.records.get(worktreeId);
    if (!rec) throw new Error(`未找到 Worktree：${worktreeId}`);

    const diffNames = await runGit(rec.repoRoot, [
      "diff",
      "--name-only",
      `${rec.baseBranch}...${rec.branchName}`,
    ]);
    const changedFiles = diffNames.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const statRes = await runGit(rec.repoRoot, [
      "diff",
      "--stat",
      `${rec.baseBranch}...${rec.branchName}`,
    ]);

    const revCount = await runGit(rec.repoRoot, [
      "rev-list",
      "--count",
      `${rec.baseBranch}..${rec.branchName}`,
    ]);
    const aheadCommits = Number(revCount.stdout.trim()) || 0;

    let hasConflicts = false;
    const conflictFiles: string[] = [];
    try {
      // Git 2.38+ `merge-tree --write-tree` performs an in-memory 3-way merge without touching disk
      await runGit(rec.repoRoot, ["merge-tree", "--write-tree", rec.baseBranch, rec.branchName]);
    } catch (err) {
      hasConflicts = true;
      const out = String((err as { stdout?: string; stderr?: string })?.stdout || "");
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/CONFLICT \([^)]+\): .* in (.+)$/);
        if (m?.[1]) conflictFiles.push(m[1].trim());
      }
    }

    return {
      worktreeId: rec.id,
      branchName: rec.branchName,
      baseBranch: rec.baseBranch,
      changedFiles,
      diffStat: statRes.stdout.trim(),
      aheadCommits,
      hasConflicts,
      conflictFiles,
    };
  }

  /**
   * Merge a worktree branch back into its base branch and clean up the sandbox.
   */
  async applyWorktree(worktreeId: string, squash = false): Promise<{ ok: boolean; message: string }> {
    const rec = this.records.get(worktreeId);
    if (!rec) return { ok: false, message: `未找到 Worktree：${worktreeId}` };
    const preview = await this.previewMerge(worktreeId);
    if (preview.hasConflicts) {
      return {
        ok: false,
        message: `存在合并冲突（${preview.conflictFiles.join(", ") || "请检查冲突文件"}），已取消自动合并`,
      };
    }

    if (squash) {
      await runGit(rec.repoRoot, ["merge", "--squash", rec.branchName]);
      await runGit(rec.repoRoot, [
        "commit",
        "-m",
        `chore(swarm): merge worktree ${rec.member} (${rec.runId})`,
      ]);
    } else {
      await runGit(rec.repoRoot, [
        "merge",
        "--no-ff",
        rec.branchName,
        "-m",
        `chore(swarm): merge worktree ${rec.member} (${rec.runId})`,
      ]);
    }

    await this.cleanupWorktreeOnDisk(rec);
    rec.status = "merged";
    rec.updatedAt = new Date().toISOString();
    this.claims.release(rec.member);
    this.persist();
    return { ok: true, message: `已将 ${rec.branchName} 合并回 ${rec.baseBranch} 并清理沙箱。` };
  }

  /** Discard a worktree sandbox and delete its temporary branch. */
  async discardWorktree(worktreeId: string): Promise<{ ok: boolean; message: string }> {
    const rec = this.records.get(worktreeId);
    if (!rec) return { ok: false, message: `未找到 Worktree：${worktreeId}` };
    await this.cleanupWorktreeOnDisk(rec);
    rec.status = "discarded";
    rec.updatedAt = new Date().toISOString();
    this.claims.release(rec.member);
    this.persist();
    return { ok: true, message: `已丢弃并清理沙箱 ${rec.branchName}。` };
  }

  /** Garbage-collect orphaned or missing worktrees after a crash/restart. */
  async pruneOrphans(repoDir?: string): Promise<{ pruned: number }> {
    let pruned = 0;
    for (const rec of this.records.values()) {
      if (rec.status !== "active") continue;
      if (!fs.existsSync(rec.worktreePath)) {
        try {
          await runGit(rec.repoRoot, ["worktree", "prune"]);
          await runGit(rec.repoRoot, ["branch", "-D", rec.branchName]);
        } catch {
          // Best-effort cleanup
        }
        rec.status = "discarded";
        rec.updatedAt = new Date().toISOString();
        pruned += 1;
      }
    }
    if (repoDir) {
      try {
        await runGit(repoDir, ["worktree", "prune"]);
      } catch {
        // Ignore non-git dirs
      }
    }
    if (pruned > 0) this.persist();
    return { pruned };
  }

  private async cleanupWorktreeOnDisk(rec: ManagedWorktreeRecord): Promise<void> {
    // Unlink junction/symlink node_modules first so `git worktree remove` never traverses into main repo
    const wtModules = path.join(rec.worktreePath, "node_modules");
    try {
      const lstat = fs.lstatSync(wtModules);
      if (lstat.isSymbolicLink()) fs.unlinkSync(wtModules);
    } catch {
      // Not present or not symlink
    }

    try {
      await runGit(rec.repoRoot, ["worktree", "remove", "--force", rec.worktreePath]);
    } catch {
      if (fs.existsSync(rec.worktreePath)) {
        fs.rmSync(rec.worktreePath, { recursive: true, force: true });
      }
      try {
        await runGit(rec.repoRoot, ["worktree", "prune"]);
      } catch {
        // ignore
      }
    }
    try {
      await runGit(rec.repoRoot, ["branch", "-D", rec.branchName]);
    } catch {
      // Branch may already be gone
    }
  }
}
