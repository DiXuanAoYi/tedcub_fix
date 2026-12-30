import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FileClaimRegistry, WorktreeSandboxManager } from "./worktree-sandbox.js";

test("FileClaimRegistry enforces shared-read vs exclusive-write locks with TTL expiry", () => {
  const reg = new FileClaimRegistry(10_000);
  const now = 1_000_000;

  // Two shared readers succeed concurrently
  assert.equal(reg.acquire({ filePath: "a.ts", ownerId: "w1", mode: "shared-read", nowMs: now }).ok, true);
  assert.equal(reg.acquire({ filePath: "a.ts", ownerId: "w2", mode: "shared-read", nowMs: now }).ok, true);

  // Exclusive write blocked while readers hold lease
  const blocked = reg.acquire({ filePath: "a.ts", ownerId: "w3", mode: "exclusive-write", nowMs: now });
  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.conflictOwners?.sort(), ["w1", "w2"]);

  // After TTL expires, exclusive write succeeds
  const afterExpiry = reg.acquire({
    filePath: "a.ts",
    ownerId: "w3",
    mode: "exclusive-write",
    nowMs: now + 20_000,
  });
  assert.equal(afterExpiry.ok, true);

  // Release cleans up
  assert.equal(reg.release("w3"), 1);
  assert.equal(reg.listClaims(now + 20_000).length, 0);
});

test("WorktreeSandboxManager creates isolated worktree, previews merge, and merges cleanly back to main", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-wt-"));
  try {
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(repo, { recursive: true });
    const git = (args: string[], cwd = repo) =>
      execFileSync("git", args, { cwd, windowsHide: true, stdio: "pipe" }).toString();

    git(["init", "-b", "main"]);
    git(["config", "user.email", "test@tedcub.local"]);
    git(["config", "user.name", "Tedcub Test"]);
    fs.writeFileSync(path.join(repo, "hello.txt"), "initial\n", "utf8");
    git(["add", "."]);
    git(["commit", "-m", "init"]);

    const mgr = new WorktreeSandboxManager({ dataDir: path.join(tmp, "data") });
    const rec = await mgr.createWorktree({
      repoDir: repo,
      runId: "run-42",
      member: "coder-a",
    });
    assert.equal(rec.status, "active");
    assert.ok(fs.existsSync(rec.worktreePath));

    // Edit inside isolated worktree and commit
    fs.writeFileSync(path.join(rec.worktreePath, "feature.txt"), "from-worktree\n", "utf8");
    git(["add", "."], rec.worktreePath);
    git(["commit", "-m", "add feature"], rec.worktreePath);

    const preview = await mgr.previewMerge(rec.id);
    assert.equal(preview.hasConflicts, false);
    assert.equal(preview.aheadCommits, 1);
    assert.ok(preview.changedFiles.includes("feature.txt"));

    const applied = await mgr.applyWorktree(rec.id);
    assert.equal(applied.ok, true);
    assert.equal(fs.existsSync(path.join(repo, "feature.txt")), true);
    assert.equal(fs.existsSync(rec.worktreePath), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
