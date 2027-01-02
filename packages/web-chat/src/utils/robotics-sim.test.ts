import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDefaultJointValues,
  buildMeshToRobotUrdf,
  computeForwardKinematics,
  solveInverseKinematics,
} from "./robotics-kinematics.js";
import { auditRobotSafety, parseRobotSourceAuto } from "./robotics-parser.js";
import { BUILTIN_ROBOT_TEMPLATES } from "./robotics-templates.js";
import { stepPdJointDynamics } from "./robotics-wasm-runtime.js";

describe("Robotics Lab — Parser, Kinematics, IK, LiDAR & Safety Audit", () => {
  it("parses all 4 built-in robot templates cleanly and passes safety audit", () => {
    assert.equal(BUILTIN_ROBOT_TEMPLATES.length, 4);
    for (const tpl of BUILTIN_ROBOT_TEMPLATES) {
      const parsed = parseRobotSourceAuto(tpl.sourceXml, tpl.defaultFilename);
      assert.ok(parsed.model, `Template ${tpl.id} should parse to a model`);
      assert.ok(parsed.model.links.length >= 2, `Template ${tpl.id} should have >=2 links`);
      const audit = auditRobotSafety(parsed.model);
      assert.equal(audit.passed, true, `Template ${tpl.id} failed safety audit: ${JSON.stringify(audit.issues)}`);
      assert.ok(audit.score >= 80, `Template ${tpl.id} score too low: ${audit.score}`);
    }
  });

  it("computes FK and converges DLS-IK within joint limits on SO-101 arm", () => {
    const so101 = BUILTIN_ROBOT_TEMPLATES.find((t) => t.id === "so101-pick-place")!;
    const { model } = parseRobotSourceAuto(so101.sourceXml, so101.defaultFilename);
    assert.ok(model);

    const defaults = buildDefaultJointValues(model);
    const fk0 = computeForwardKinematics(model, defaults);
    assert.ok(fk0.endEffectorPosition);
    assert.ok(fk0.centerOfMass[2] > 0);

    const target: [number, number, number] = [0.22, 0.08, 0.34];
    const ik = solveInverseKinematics(model, defaults, target, { iterations: 45 });
    assert.ok(ik.errorMeters < 0.08, `Expected IK error < 0.08m, got ${ik.errorMeters}m`);

    // Verify all joint limits are respected
    for (const j of model.joints) {
      if (j.limit && j.name in ik.jointValues) {
        const v = ik.jointValues[j.name];
        assert.ok(v >= j.limit.lower - 1e-6 && v <= j.limit.upper + 1e-6, `Joint ${j.name} out of limits: ${v}`);
      }
    }
  });

  it("computes 2D LiDAR ray hits against obstacles on Diff-Drive Rover", () => {
    const rover = BUILTIN_ROBOT_TEMPLATES.find((t) => t.id === "diff-drive-lidar-nav")!;
    const { model } = parseRobotSourceAuto(rover.sourceXml, rover.defaultFilename);
    assert.ok(model);

    const fk = computeForwardKinematics(model, buildDefaultJointValues(model));
    assert.equal(fk.lidarHits.length, 32);
    assert.ok(
      fk.lidarHits.some((h) => h.hit && h.distance < 2.4),
      "LiDAR should detect at least one obstacle in the scene",
    );
  });

  it("detects e-URDF safety violations (missing limit, non-positive mass, out-of-bounds)", () => {
    const badUrdf = `<?xml version="1.0"?>
      <robot name="unsafe_bot">
        <link name="base_link">
          <inertial><mass value="0"/></inertial>
          <visual><geometry><box size="0.1 0.1 0.1"/></geometry></visual>
        </link>
        <link name="arm_link">
          <visual><geometry><box size="0.1 0.1 0.2"/></geometry></visual>
        </link>
        <joint name="j1" type="revolute">
          <parent link="base_link"/><child link="arm_link"/>
          <origin xyz="0 0 0.1"/><axis xyz="0 1 0"/>
        </joint>
      </robot>`;
    const { model } = parseRobotSourceAuto(badUrdf, "unsafe.urdf");
    assert.ok(model);
    const report = auditRobotSafety(model);
    assert.equal(report.passed, false);
    assert.ok(report.issues.some((i) => i.code === "NON_POSITIVE_MASS"));
    assert.ok(report.issues.some((i) => i.code === "MISSING_JOINT_LIMIT"));
    assert.ok(report.issues.some((i) => i.code === "MISSING_INERTIAL"));
  });

  it("parses LeRobot JSON episodes and wraps 3D meshes into valid URDF", () => {
    const so101 = BUILTIN_ROBOT_TEMPLATES[0];
    const parsed = parseRobotSourceAuto(JSON.stringify(so101.sampleEpisode), "demo.lerobot.json");
    assert.ok(parsed.episode);
    assert.ok(parsed.model);
    assert.equal(parsed.episode.frames.length, 48);

    const meshUrdf = buildMeshToRobotUrdf({ robotName: "hero_mech", meshUri: "./hero.glb", scale: 0.3 });
    const meshParsed = parseRobotSourceAuto(meshUrdf, "hero_mech.urdf");
    assert.ok(meshParsed.model);
    assert.equal(meshParsed.model.name, "hero_mech");
    assert.equal(auditRobotSafety(meshParsed.model).passed, true);

    // PD dynamics stepping moves toward target without NaN
    const step = stepPdJointDynamics(meshParsed.model, { base_yaw: 0 }, { base_yaw: 1.0 }, {}, 1 / 60);
    assert.ok(step.nextJoints.base_yaw > 0 && Number.isFinite(step.nextJoints.base_yaw));
  });
});
