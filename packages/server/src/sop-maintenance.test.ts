import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SopMaintenanceManager } from "./sop-maintenance.js";

describe("v0.1.45 SopMaintenanceManager", () => {
  it("runs zero-token check cleanly when healthy and dispatches with cooldown when issues found", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-sop-maint-"));
    const dataDir = path.join(tmpRoot, "data");
    const hubDir = path.join(tmpRoot, "hub");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.join(hubDir, "masters"), { recursive: true });
    fs.mkdirSync(path.join(hubDir, "shared"), { recursive: true });

    try {
      fs.writeFileSync(
        path.join(hubDir, "sop-workspace.yaml"),
        [
          'name: "Healthy Hub"',
          'workspace_version: "0.3"',
          "masters:",
          '  - "masters/m.master.md"',
          "registry:",
          '  shared/u: "shared/u.sop.md"',
          "",
        ].join("\n"),
        "utf8",
      );
      fs.writeFileSync(
        path.join(hubDir, "masters", "m.master.md"),
        "---\nid: m\n---\n# Master\nUses sop://shared/u\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(hubDir, "shared", "u.sop.md"),
        "---\nid: shared/u\n---\n# Helper\n",
        "utf8",
      );

      let dispatched = 0;
      const mgr = new SopMaintenanceManager({
        dataDir,
        getHubDir: () => hubDir,
        onDispatchToPartner: async () => {
          dispatched += 1;
          return "room-1";
        },
      });
      mgr.updateConfig({
        enabled: true,
        interval: "weekly",
        deliveryMode: "dispatch_partner",
        targetPersonaId: "p-helper",
      });

      const healthyOutcome = await mgr.runPreFlightCheck({ allowDispatch: true });
      assert.equal(healthyOutcome.skippedZeroToken, true);
      assert.equal(healthyOutcome.dispatchedRoomId, null);
      assert.equal(healthyOutcome.config.lastStatus, "healthy");
      assert.equal(dispatched, 0);

      // Introduce an orphan node so attention triggers dispatch once, then cooldown blocks immediate repeat.
      fs.writeFileSync(
        path.join(hubDir, "shared", "orphan.sop.md"),
        "---\nid: shared/orphan\n---\n# Orphan\n",
        "utf8",
      );
      fs.writeFileSync(
        path.join(hubDir, "sop-workspace.yaml"),
        [
          'name: "Healthy Hub"',
          'workspace_version: "0.3"',
          "masters:",
          '  - "masters/m.master.md"',
          "registry:",
          '  shared/u: "shared/u.sop.md"',
          '  shared/orphan: "shared/orphan.sop.md"',
          "",
        ].join("\n"),
        "utf8",
      );

      const firstAttn = await mgr.runPreFlightCheck({ allowDispatch: true, nowMs: 1_000_000 });
      assert.equal(firstAttn.skippedZeroToken, false);
      assert.equal(firstAttn.dispatchedRoomId, "room-1");
      assert.equal(firstAttn.config.lastStatus, "attention");
      assert.equal(dispatched, 1);

      const secondAttn = await mgr.runPreFlightCheck({ allowDispatch: true, nowMs: 1_060_000 });
      assert.equal(secondAttn.skippedZeroToken, true);
      assert.equal(secondAttn.dispatchedRoomId, null);
      assert.equal(dispatched, 1);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
