import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { inspectSopTopology } from "@chat-sop/sop-kernel";
import { initStandardSopHub } from "./sop-hub-init.js";
import {
  appendSopFieldNote,
  createSopHubNode,
  readSopHubFile,
  resetSopFieldNotes,
  resolveSafeSopFilePath,
  writeSopHubFile,
} from "./sop-hub-ops.js";

function withTempHub(fn: (hubDir: string, tmpRoot: string) => void): void {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-sop-hub-ops-"));
  const hubDir = path.join(tmpRoot, "sop-hub");
  initStandardSopHub(hubDir);
  try {
    fn(hubDir, tmpRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

describe("sop-hub-ops: resolveSafeSopFilePath", () => {
  it("allows valid relative paths with permitted extensions", () => {
    withTempHub((hubDir) => {
      const allowed = [
        "masters/feature-delivery.sop.md",
        "sop-workspace.yaml",
        "config/settings.yml",
        "trails.log",
        "runs/state.json",
        "notes/readme.txt",
      ];
      for (const rel of allowed) {
        const resolved = resolveSafeSopFilePath(hubDir, rel);
        assert.equal(resolved, path.resolve(hubDir, rel));
      }
    });
  });

  it("rejects path traversal, escaping absolute paths, null bytes, and disallowed extensions", () => {
    withTempHub((hubDir, tmpRoot) => {
      const outsidePath = path.join(tmpRoot, "outside.md");
      const rejectedCases = [
        "../outside.md",
        "..\\outside.md",
        "masters/../../outside.md",
        "masters/../masters/feature-delivery.sop.md",
        outsidePath,
        "/etc/passwd.txt",
        "C:\\Windows\\win.ini",
        "masters/feature-delivery.sop.md\0.txt",
        "\0",
        "",
        "   ",
        ".",
        "scripts/exploit.js",
        "scripts/exploit.ts",
        "scripts/exploit.sh",
        ".env",
        "masters/no-extension",
        "masters/backup.md.bak",
      ];

      for (const badPath of rejectedCases) {
        assert.throws(
          () => resolveSafeSopFilePath(hubDir, badPath),
          `Expected rejection for path: ${JSON.stringify(badPath)}`,
        );
      }

      assert.throws(() => resolveSafeSopFilePath(`${hubDir}\0`, "trails.log"));
      assert.throws(() => resolveSafeSopFilePath("", "trails.log"));
    });
  });
});

describe("sop-hub-ops: readSopHubFile & writeSopHubFile", () => {
  it("reads existing files and writes new/updated files atomically without leaving .tmp artifacts", () => {
    withTempHub((hubDir) => {
      const initial = readSopHubFile(hubDir, "masters/feature-delivery.sop.md");
      assert.equal(initial.path, "masters/feature-delivery.sop.md");
      assert.ok(initial.content.includes("id: master/feature-delivery"));
      assert.ok(initial.sizeBytes > 0);
      assert.ok(Number.isFinite(Date.parse(initial.mtimeIso)));

      const newContent = "# Scratch Note\n\nAtomic write verification.\n";
      const written = writeSopHubFile(hubDir, "notes/scratch.md", newContent);
      assert.equal(written.path, "notes/scratch.md");
      assert.equal(written.sizeBytes, Buffer.byteLength(newContent, "utf8"));
      assert.ok(Number.isFinite(Date.parse(written.mtimeIso)));

      const roundTrip = readSopHubFile(hubDir, "notes/scratch.md");
      assert.equal(roundTrip.content, newContent);

      // Verify no .tmp files remain in the target directory
      const dirEntries = fs.readdirSync(path.join(hubDir, "notes"));
      assert.deepEqual(dirEntries, ["scratch.md"]);
    });
  });

  it("resets Field Notes entries while preserving SOP workflow steps", () => {
    withTempHub((hubDir) => {
      appendSopFieldNote(hubDir, {
        relativePath: "masters/feature-delivery.sop.md",
        note: "Bad assumption that polluted new projects",
        outcome: "failed",
      });
      const before = readSopHubFile(hubDir, "masters/feature-delivery.sop.md");
      assert.ok(before.content.includes("Bad assumption that polluted new projects"));

      const res = resetSopFieldNotes(hubDir, "masters/feature-delivery.sop.md");
      assert.ok(res.removedEntries >= 1);

      const after = readSopHubFile(hubDir, "masters/feature-delivery.sop.md");
      assert.ok(!after.content.includes("Bad assumption that polluted new projects"));
      assert.ok(after.content.includes("## Field Notes"));
      assert.ok(after.content.includes("id: master/feature-delivery"));
    });
  });

  it("enforces the 1 MB size limit on read and write and rejects missing files", () => {
    withTempHub((hubDir) => {
      assert.throws(
        () => readSopHubFile(hubDir, "masters/does-not-exist.md"),
        /not found/i,
      );

      const oversized = "a".repeat(1024 * 1024 + 1);
      assert.throws(
        () => writeSopHubFile(hubDir, "notes/too-big.txt", oversized),
        /maximum allowed size/i,
      );

      // Write an oversized file directly to disk and verify readSopHubFile rejects it
      const rawOversizedPath = path.join(hubDir, "notes", "disk-too-big.txt");
      fs.mkdirSync(path.dirname(rawOversizedPath), { recursive: true });
      fs.writeFileSync(rawOversizedPath, oversized, "utf8");
      assert.throws(
        () => readSopHubFile(hubDir, "notes/disk-too-big.txt"),
        /maximum allowed size/i,
      );
    });
  });
});

describe("sop-hub-ops: appendSopFieldNote", () => {
  it("appends a timestamped bullet under existing ## Field Notes and logs JSONL backprop to trails.log", () => {
    withTempHub((hubDir) => {
      const result = appendSopFieldNote(hubDir, {
        relativePath: "masters/feature-delivery.sop.md",
        note: "Verify build artifacts\nbefore tagging release.",
        author: "release-bot",
        outcome: "success",
        target: "shared/git-release",
      });

      assert.equal(result.path, "masters/feature-delivery.sop.md");
      assert.equal(result.trailAppended, true);
      assert.match(result.appendedLine, /^- \[\d{4}-\d{2}-\d{2}T.*\]/);
      assert.ok(result.appendedLine.includes("Verify build artifacts before tagging release."));
      assert.ok(!result.appendedLine.includes("\n"));

      const updatedMd = readSopHubFile(hubDir, "masters/feature-delivery.sop.md").content;
      assert.ok(updatedMd.includes(result.appendedLine));

      const trailsRaw = fs.readFileSync(path.join(hubDir, "trails.log"), "utf8");
      const lines = trailsRaw.trim().split(/\r?\n/);
      const lastLine = lines[lines.length - 1];
      const parsed = JSON.parse(lastLine) as Record<string, unknown>;
      assert.equal(parsed.type, "backprop");
      assert.equal(parsed.file, "masters/feature-delivery.sop.md");
      assert.equal(parsed.outcome, "success");
      assert.equal(parsed.target, "shared/git-release");
      assert.equal(parsed.note, "Verify build artifacts before tagging release.");
      assert.equal(parsed.author, "release-bot");
      assert.equal(typeof parsed.ts, "string");
    });
  });

  it("creates ## Field Notes at EOF if missing and preserves subsequent sections when present", () => {
    withTempHub((hubDir) => {
      writeSopHubFile(hubDir, "notes/no-section.md", "# Plain Doc\n\nSome content.");
      const res1 = appendSopFieldNote(hubDir, {
        relativePath: "notes/no-section.md",
        note: "First field note added.",
      });
      const content1 = readSopHubFile(hubDir, "notes/no-section.md").content;
      assert.ok(content1.includes("## Field Notes\n"));
      assert.ok(content1.includes(res1.appendedLine));

      writeSopHubFile(
        hubDir,
        "notes/middle-section.md",
        "# Doc\n\n## Field Notes\n- [2026-01-01] Existing note\n\n## Appendix\nKeep me.\n",
      );
      const res2 = appendSopFieldNote(hubDir, {
        relativePath: "notes/middle-section.md",
        note: "Inserted before Appendix.",
        outcome: "lesson",
      });
      const content2 = readSopHubFile(hubDir, "notes/middle-section.md").content;
      const noteIdx = content2.indexOf(res2.appendedLine);
      const appendixIdx = content2.indexOf("## Appendix");
      assert.ok(noteIdx > 0 && appendixIdx > noteIdx);
    });
  });

  it("rejects non-markdown files, empty notes, and missing files", () => {
    withTempHub((hubDir) => {
      assert.throws(
        () =>
          appendSopFieldNote(hubDir, {
            relativePath: "sop-workspace.yaml",
            note: "Should fail",
          }),
        /\.md/i,
      );
      assert.throws(
        () =>
          appendSopFieldNote(hubDir, {
            relativePath: "masters/feature-delivery.sop.md",
            note: "   \n  ",
          }),
        /non-empty/i,
      );
      assert.throws(
        () =>
          appendSopFieldNote(hubDir, {
            relativePath: "masters/missing.md",
            note: "Missing file",
          }),
        /not found/i,
      );
    });
  });
});

describe("sop-hub-ops: createSopHubNode & topology health", () => {
  it("validates slugs and rejects duplicate nodes cleanly", () => {
    withTempHub((hubDir) => {
      const invalidSlugs = [
        "",
        "a",
        "-leading-dash",
        "UpperCase",
        "under_score",
        "has space",
        "nested/path",
        "a".repeat(50),
      ];
      for (const slug of invalidSlugs) {
        assert.throws(
          () =>
            createSopHubNode(hubDir, {
              kind: "shared",
              slug,
              title: "Invalid Slug Test",
            }),
          `Expected slug rejection for: ${JSON.stringify(slug)}`,
        );
      }

      const first = createSopHubNode(hubDir, {
        kind: "shared",
        slug: "deploy-checklist",
        title: "Deploy Checklist",
      });
      assert.equal(first.created, true);
      assert.equal(first.relativePath, "shared/deploy-checklist/SHARED.md");

      // Second creation with same slug must fail cleanly
      assert.throws(
        () =>
          createSopHubNode(hubDir, {
            kind: "shared",
            slug: "deploy-checklist",
            title: "Duplicate Deploy Checklist",
          }),
        /already exists/i,
      );
    });
  });

  it("creates shared and master nodes, registers them in sop-workspace.yaml, and keeps inspectSopTopology healthy (0 orphans, 0 brokenRefs)", () => {
    withTempHub((hubDir) => {
      const sharedNode = createSopHubNode(hubDir, {
        kind: "shared",
        slug: "canary-checks",
        title: "Canary Rollout Checks",
        summary: "Standardized canary health checks before full traffic shift.",
      });
      assert.deepEqual(sharedNode, {
        kind: "shared",
        slug: "canary-checks",
        relativePath: "shared/canary-checks/SHARED.md",
        created: true,
      });

      const sharedContent = readSopHubFile(hubDir, sharedNode.relativePath).content;
      assert.ok(sharedContent.includes("## Checklist"));
      assert.ok(sharedContent.includes("## Field Notes"));
      assert.ok(sharedContent.includes("Canary Rollout Checks"));

      const masterNode = createSopHubNode(hubDir, {
        kind: "master",
        slug: "canary-release",
        title: "Canary Release Pipeline",
        summary: "Orchestrates staged canary rollout and rollback verification.",
        sharedDeps: ["canary-checks"],
      });
      assert.deepEqual(masterNode, {
        kind: "master",
        slug: "canary-release",
        relativePath: "masters/canary-release/SOP.md",
        created: true,
      });

      const masterContent = readSopHubFile(hubDir, masterNode.relativePath).content;
      assert.ok(masterContent.includes("## Steps"));
      assert.ok(masterContent.includes("## Verification"));
      assert.ok(masterContent.includes("## Field Notes"));
      assert.ok(masterContent.includes("../../shared/canary-checks/SHARED.md"));

      // Append a Field Note to the newly created master node as well
      const backprop = appendSopFieldNote(hubDir, {
        relativePath: masterNode.relativePath,
        note: "Canary error budget remained under 0.1% during rollout.",
        outcome: "success",
        target: "shared/canary-checks",
      });
      assert.equal(backprop.trailAppended, true);

      // Verify sop-workspace.yaml registered both nodes
      const wsYaml = readSopHubFile(hubDir, "sop-workspace.yaml").content;
      assert.ok(wsYaml.includes("masters/canary-release/SOP.md"));
      assert.ok(wsYaml.includes('"sop://shared/canary-checks": shared/canary-checks/SHARED.md'));

      // Verify topology audit stays 100% healthy
      const report = inspectSopTopology(hubDir);
      assert.equal(report.connected, true);
      assert.equal(report.counts.masters, 4);
      assert.equal(report.counts.shared, 4);
      assert.equal(report.counts.orphans, 0);
      assert.equal(report.diagnostics.orphans.length, 0);
      assert.equal(report.diagnostics.brokenRefs.length, 0);
      assert.equal(report.diagnostics.healthStatus, "healthy");
      assert.equal(report.diagnostics.aiReachabilityRate, 100);
    });
  });
});
