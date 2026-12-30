import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inspectSopTopology } from "../../sop-kernel/src/topology-audit.js";
import { initStandardSopHub, resolveDefaultSopHubDir } from "./sop-hub-init.js";

test("resolveDefaultSopHubDir places sop-hub as sibling of data directory", () => {
  const dataDir = path.join(os.tmpdir(), "TedcubTest", "data");
  const expected = path.join(os.tmpdir(), "TedcubTest", "sop-hub");
  assert.equal(resolveDefaultSopHubDir(dataDir), expected);

  const customDir = path.join(os.tmpdir(), "CustomRoot");
  assert.equal(resolveDefaultSopHubDir(customDir), path.join(customDir, "sop-hub"));
});

test("initStandardSopHub creates a 100% healthy topology and never overwrites existing files", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-sop-hub-init-"));
  const hubDir = path.join(tmpRoot, "sop-hub");
  try {
    const first = initStandardSopHub(hubDir);
    assert.equal(first.createdFiles.length, 8);
    assert.equal(first.skippedFiles.length, 0);

    const report = inspectSopTopology(hubDir);
    assert.equal(report.connected, true);
    assert.equal(report.counts.masters, 3);
    assert.equal(report.counts.shared, 3);
    assert.equal(report.counts.orphans, 0);
    assert.ok(report.counts.edges >= 6);
    assert.equal(report.diagnostics.healthStatus, "healthy");
    assert.equal(report.diagnostics.aiReachabilityRate, 100);
    assert.equal(report.diagnostics.brokenRefs.length, 0);

    // Modify one file and verify second init preserves user edits
    const customMarker = "\n- [2026-12-30] User custom lesson\n";
    const targetFile = path.join(hubDir, "shared/verify-gates.sop.md");
    fs.appendFileSync(targetFile, customMarker, "utf8");

    const second = initStandardSopHub(hubDir);
    assert.equal(second.createdFiles.length, 0);
    assert.equal(second.skippedFiles.length, 8);
    assert.ok(fs.readFileSync(targetFile, "utf8").includes("User custom lesson"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
