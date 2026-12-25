import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  buildSopMaintenancePrompt,
  inspectSopTopology,
} from "./topology-audit.js";

function createTempHub(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-topology-audit-"));
}

describe("v0.1.45 topology-audit", () => {
  it("reports disconnected cleanly when hubDir is null or missing", () => {
    const missing = inspectSopTopology(null);
    assert.equal(missing.connected, false);
    assert.equal(missing.diagnostics.healthStatus, "disconnected");
    assert.equal(missing.diagnostics.needsMaintenance, false);
  });

  it("audits masters, shared reachability, orphans, broken refs, broken mounts, bloated notes, and expired trails", () => {
    const dir = createTempHub();
    try {
      fs.mkdirSync(path.join(dir, "masters"), { recursive: true });
      fs.mkdirSync(path.join(dir, "shared"), { recursive: true });
      fs.mkdirSync(path.join(dir, "mounts", "ok-dir"), { recursive: true });

      fs.writeFileSync(
        path.join(dir, "sop-workspace.yaml"),
        [
          'name: "Test Hub"',
          'workspace_version: "0.3"',
          "masters:",
          '  - "masters/main.master.md"',
          "registry:",
          '  shared/helper: "shared/helper.sop.md"',
          '  shared/orphan: "shared/orphan.sop.md"',
          "mounts:",
          '  ok_mount: "mounts/ok-dir"',
          '  dead_mount: "mounts/missing-dir"',
          "",
        ].join("\n"),
        "utf8",
      );

      fs.writeFileSync(
        path.join(dir, "masters", "main.master.md"),
        [
          "---",
          "id: main",
          "title: Main Workflow",
          "units:",
          "  - sop://shared/helper",
          "---",
          "# Main",
          "Also see sop://shared/missing-unit",
          "",
        ].join("\n"),
        "utf8",
      );

      fs.writeFileSync(
        path.join(dir, "shared", "helper.sop.md"),
        [
          "---",
          "id: shared/helper",
          "title: Shared Helper",
          "---",
          "## Field Notes",
          "- note 1",
          "- note 2",
          "- note 3",
          "",
        ].join("\n"),
        "utf8",
      );

      fs.writeFileSync(
        path.join(dir, "shared", "orphan.sop.md"),
        [
          "---",
          "id: shared/orphan",
          "title: Orphan Unit",
          "---",
          "# Unused",
          "",
        ].join("\n"),
        "utf8",
      );

      fs.writeFileSync(
        path.join(dir, "trails.log"),
        [
          "2020-01-01 | ~ | target-cool | until:2020-01-01 expired cooldown",
          "2026-01-01 | + | target-ok | active rule",
          "",
        ].join("\n"),
        "utf8",
      );

      const report = inspectSopTopology(dir, {
        todayIso: "2026-12-26",
        fieldNotesSoftLimit: 2,
      });

      assert.equal(report.connected, true);
      assert.equal(report.counts.masters, 1);
      assert.equal(report.counts.shared, 2);
      assert.equal(report.counts.orphans, 1);
      assert.equal(report.diagnostics.orphans.length, 1);
      assert.equal(report.diagnostics.brokenRefs.length, 1);
      assert.equal(report.diagnostics.brokenMounts.length, 1);
      assert.equal(report.diagnostics.bloatedFieldNotes.length, 1);
      assert.equal(report.diagnostics.trailsHealth.expiredCoolingCount, 1);
      assert.equal(report.diagnostics.needsMaintenance, true);
      assert.equal(report.diagnostics.healthStatus, "attention");
      assert.equal(report.diagnostics.aiReachabilityRate, 50);
      assert.equal(report.diagnostics.mountsValidRate, 50);

      const prompt = buildSopMaintenancePrompt(report, "zh-CN");
      assert.ok(prompt.includes("shared/orphan") || prompt.includes("orphan"));
      assert.ok(prompt.includes("sop://shared/missing-unit"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
