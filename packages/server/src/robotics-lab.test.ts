import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { classifyPreviewKind } from "./artifact-preview-paths.js";
import { RoboticsLabPluginManager } from "./robotics-lab-plugin.js";

describe("RoboticsLabPluginManager & Preview Classification", () => {
  it("classifies .urdf, .mjcf, and .lerobot.json as robotics previewKind", () => {
    assert.equal(classifyPreviewKind(".urdf", "arm.urdf"), "robotics");
    assert.equal(classifyPreviewKind(".mjcf", "go2.mjcf"), "robotics");
    assert.equal(classifyPreviewKind(".json", "ep0.lerobot.json"), "robotics");
    assert.equal(classifyPreviewKind(".xml", "scene.mjcf.xml"), "robotics");
    assert.equal(classifyPreviewKind(".glb", "mesh.glb"), "model3d");
  });

  it("configures remote GPU sim slot, scaffolds templates, assembles mesh URDF, and audits XML", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-robotics-test-"));
    try {
      const mgr = new RoboticsLabPluginManager({
        dataDir: path.join(tmpDir, "data"),
        workspaceRoot: path.join(tmpDir, "workspace"),
      });

      // Remote slot starts unconfigured
      const before = await mgr.detectSlot("remote-sim-node");
      assert.equal(before.detected, false);

      // Configure remote endpoint -> becomes detected & generates valid MCP manifest
      mgr.updateConfig({
        slots: {
          "remote-sim-node": { endpoint: "https://gpu.example.local:8765/mcp" },
        },
      });
      const after = await mgr.detectSlot("remote-sim-node");
      assert.equal(after.detected, true);
      assert.equal(after.detectionMode, "remote");
      const manifest = mgr.buildSlotMcpManifest(after);
      assert.equal(manifest.id, "tedcub-remote-sim-mcp");

      // Scaffold template into workspace
      const scaffold = mgr.scaffoldTemplateToWorkspace("so101-pick-place");
      assert.equal(scaffold.files.length, 2);
      assert.ok(fs.existsSync(scaffold.files[0]));
      assert.ok(fs.existsSync(scaffold.files[1]));

      // Assemble 3D mesh into URDF file
      const assembled = mgr.assembleMeshToUrdfFile({
        robotName: "xiaozhu_bot",
        meshUri: "./xiaozhu.glb",
        scale: 0.28,
      });
      assert.ok(fs.existsSync(assembled.urdfPath));

      // Server-side safety audit passes on generated URDF
      const audit = mgr.auditRobotXmlSource(assembled.urdfXml);
      assert.equal(audit.format, "urdf");
      assert.equal(audit.passed, true);
      assert.equal(audit.robotName, "xiaozhu_bot");
      assert.ok(audit.score >= 90);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
