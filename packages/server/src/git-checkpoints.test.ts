import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  gitCreateCheckpoint,
  gitDiffCheckpoint,
  gitListCheckpoints,
  gitRestoreCheckpoint,
} from "./git-service.js";
import { computePluginPermissionDiff, isAllowedPluginGitUrl } from "./local-plugin-manager.js";
import { buildDeliverablesHtmlReport } from "./routes/artifacts-routes.js";

function makeTempGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-checkpoint-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@tedcub.local"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Tedcub Test"], { cwd: dir, stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "app.ts"), "export const v = 1;\n", "utf8");
  execFileSync("git", ["add", "app.ts"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  return dir;
}

describe("NS-2 Git Time-Travel Checkpoints + SE-3/SE-4 helpers", () => {
  it("creates non-invasive checkpoints, diffs changes, and restores with automatic pre-restore safety snapshot", async () => {
    const dir = makeTempGitRepo();
    try {
      const headBefore = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      fs.writeFileSync(path.join(dir, "app.ts"), "export const v = 2;\n", "utf8");
      const cp = await gitCreateCheckpoint(dir, "step-2");
      assert.ok(cp.id.startsWith("cp-"));

      // Modify again to simulate an AI step going off-track
      fs.writeFileSync(path.join(dir, "app.ts"), "export const v = 999;\n", "utf8");
      const diffRes = await gitDiffCheckpoint(dir, cp.id);
      assert.ok(diffRes.diff.includes("999"));

      const restored = await gitRestoreCheckpoint(dir, cp.id);
      assert.equal(restored.ok, true);
      assert.equal(
        fs.readFileSync(path.join(dir, "app.ts"), "utf8").replace(/\r\n/g, "\n"),
        "export const v = 2;\n",
      );

      // HEAD & branch must remain completely untouched
      const headAfter = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      assert.equal(headAfter, headBefore);

      // Both original and pre-restore safety checkpoints must be listed
      const list = await gitListCheckpoints(dir);
      assert.ok(list.length >= 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("SE-4 computePluginPermissionDiff detects privilege escalation and validates HTTPS git URLs", () => {
    const diff = computePluginPermissionDiff(["rooms:read"], ["rooms:read", "exec:hook"]);
    assert.deepEqual(diff.added, ["exec:hook"]);
    assert.equal(diff.escalated, true);
    assert.equal(isAllowedPluginGitUrl("https://github.com/org/plugin.git"), true);
    assert.equal(isAllowedPluginGitUrl("http://insecure.example/repo.git"), false);
    assert.equal(isAllowedPluginGitUrl("https://user:pass@github.com/org/repo.git"), false);
  });

  it("SE-3 buildDeliverablesHtmlReport escapes HTML safely and renders deliverables", () => {
    const html = buildDeliverablesHtmlReport({
      roomName: "Audit <script>alert(1)</script>",
      exportedAt: "2026-12-26T00:00:00Z",
      deliverables: [
        { id: "d1", kind: "document", name: "report.md", path: "/tmp/report.md", exists: true, sizeBytes: 2048 },
      ],
      keyFindings: [{ role: "Analyst", createdAt: "2026-12-26", text: "All green" }],
    });
    assert.ok(!html.includes("<script>alert(1)</script>"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes("report.md"));
  });
});
