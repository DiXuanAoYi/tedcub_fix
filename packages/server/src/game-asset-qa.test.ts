import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAssetAudit, getAssetBudget, summarizeQa } from "./game-asset-qa.js";

test("clean asset passes with 100", () => {
  const r = evaluateAssetAudit(
    { name: "SM_Crate", tris: 800, materials: 1, nonManifoldEdges: 0, scaleApplied: true,
      uvOverlapRatio: 0, maxTextureSize: 2048, texelDensity: 10.24, hasCollision: true },
    "pc", "prop");
  assert.equal(r.score, 100);
  assert.ok(r.pass);
});

test("non-manifold and missing UV are blockers", () => {
  const r = evaluateAssetAudit({ name: "x", tris: 100, materials: 1, nonManifoldEdges: 4, uvMissing: true }, "pc", "prop");
  assert.ok(!r.pass);
  assert.deepEqual(r.issues.filter((i) => i.severity === "blocker").map((i) => i.code).sort(), ["NON_MANIFOLD", "UV_MISSING"]);
});

test("tri budget scales by platform and role; 2x over is blocker", () => {
  assert.ok(getAssetBudget("mobile", "prop").maxTris < getAssetBudget("pc", "prop").maxTris);
  const r = evaluateAssetAudit({ name: "x", tris: 100000, materials: 1, uvOverlapRatio: 0 }, "mobile", "hero_character");
  assert.equal(r.issues.find((i) => i.code === "TRI_BUDGET")?.severity, "blocker");
});

test("negative scale blocks; summary aggregates", () => {
  const bad = evaluateAssetAudit({ name: "a", tris: 10, materials: 1, negativeScale: true }, "web", "prop");
  const good = evaluateAssetAudit({ name: "b", tris: 10, materials: 1, hasCollision: true }, "web", "prop");
  const s = summarizeQa([bad, good]);
  assert.equal(s.pass, false);
  assert.equal(s.blockers, 1);
  assert.equal(summarizeQa([]).pass, false);
});

test("prelude exposes Pillar 13 QA helpers", async () => {
  const { buildTedcubPreludeSource } = await import("./blender-bridge-addon.js");
  const p = buildTedcubPreludeSource({ jobDir: "/tmp/bj_qa" });
  assert.ok(p.includes("def tc_qa_audit("));
  assert.ok(p.includes("def tc_qa_audit_scene("));
});

test("tedcub_blender host tool declares qa_gate action, platform and role", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../../harness-pi/src/host-tools.ts", import.meta.url), "utf8");
  assert.ok(src.includes('"qa_gate"'));
  assert.ok(/platform: \{ type: "string", enum: \["mobile"/.test(src));
  assert.ok(/role: \{ type: "string", enum: \["prop"/.test(src));
});

test("real Blender 5.2: qa_gate flags unapplied scale and naming (skipped if Blender absent)", { skip: !fs.existsSync(process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe") }, async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const { BlenderStudioPluginManager } = await import("./blender-studio-plugin.js");
  const mgr = new BlenderStudioPluginManager(fs.mkdtempSync(path.join(os.tmpdir(), "qa-real-")));
  mgr.updateConfig({ blenderPath: process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe" });
  const mk = await mgr.executeScript({ title: "mk", kind: "script", script: `
tc_clear_scene()
bpy.ops.mesh.primitive_cube_add(size=1, location=(0,0,0.5))
bpy.context.active_object.name = "SM_Crate"
bpy.ops.object.transform_apply(scale=True)
bpy.ops.mesh.primitive_uv_sphere_add(location=(3,0,1))
b = bpy.context.active_object; b.name = "bad mesh"; b.scale = (2, 2, 2)
tc_export_outputs(save_blend=True, export_glb=False, basename="qa_src")
` });
  assert.ok(mk.job.blendFile);
  const r = await mgr.qaGate({ blendPath: mk.job.blendFile, platform: "pc", role: "prop" });
  const byName = Object.fromEntries((r.qa?.assets ?? []).map((a) => [a.name, a]));
  assert.ok(byName["SM_Crate"].pass);
  assert.ok(byName["bad mesh"].issues.some((i) => i.code === "SCALE"));
  assert.ok(byName["bad mesh"].issues.some((i) => i.code === "NAMING"));
});


test("real Blender 5.2: Pillar 14 cleanup, trim snap, probe, guard", { skip: !fs.existsSync(process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe") }, async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const { BlenderStudioPluginManager } = await import("./blender-studio-plugin.js");
  const mgr = new BlenderStudioPluginManager(fs.mkdtempSync(path.join(os.tmpdir(), "p14-")));
  mgr.updateConfig({ blenderPath: process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe" });
  const r = await mgr.executeScript({ title: "p14", kind: "script", script: `
tc_clear_scene()
bpy.ops.mesh.primitive_uv_sphere_add(radius=1)
main = bpy.context.active_object
bpy.ops.mesh.primitive_cube_add(size=0.01, location=(5,0,0))
speck = bpy.context.active_object
for o in bpy.context.scene.objects: o.select_set(False)
main.select_set(True); speck.select_set(True)
bpy.context.view_layer.objects.active = main
bpy.ops.object.join()
c = tc_clean_ai_mesh(main)
s = tc_uv_snap_to_trim(main, (0.0, 0.5, 0.25, 0.75))
uvs = [d.uv[:] for d in main.data.uv_layers.active.data]
p = tc_probe_scene()
g = tc_guard_modifier_budget(max_eval_tris=10)
tc_emit_result({"clean": c, "snap": s, "umax": max(u[0] for u in uvs), "vmin": min(u[1] for u in uvs), "probe_objs": p["object_count"], "eval_tris": p["objects"][0].get("eval_tris"), "guard_ok": g["ok"]})
` });
  assert.ok(r.ok, r.job.error);
  const res = r.job.result as Record<string, any>;
  assert.equal(res.clean.shells_before, 2);
  assert.equal(res.clean.shells_removed, 1);
  assert.ok(res.snap.snapped);
  assert.ok(Math.abs(res.umax - 0.25) < 1e-4 && Math.abs(res.vmin - 0.5) < 1e-4);
  assert.ok(res.eval_tris > 100);
  assert.equal(res.guard_ok, false);
});

test("real Blender 5.2: GeoNodes instance-along-curve + floating-shell QA", { skip: !fs.existsSync(process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe") }, async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const { BlenderStudioPluginManager } = await import("./blender-studio-plugin.js");
  const { evaluateAssetAudit } = await import("./game-asset-qa.js");
  const mgr = new BlenderStudioPluginManager(fs.mkdtempSync(path.join(os.tmpdir(), "gn-")));
  mgr.updateConfig({ blenderPath: process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe" });
  const r = await mgr.executeScript({ title: "gn", kind: "script", script: `
tc_clear_scene()
bpy.ops.mesh.primitive_cube_add(size=0.2, location=(0,5,0)); post = bpy.context.active_object; post.name = "SM_Post"
bpy.ops.curve.primitive_bezier_curve_add(); cur = bpy.context.active_object; cur.name = "Rail"
m = tc_gn_instance_along_curve(cur, post, count=7)
tc_gn_set_input(cur.modifiers[m["modifier"]], "Count", 12)
bpy.context.view_layer.update()
p = tc_probe_scene(names=["Rail"])
rail = p["objects"][0]
# Floating shell asset
bpy.ops.mesh.primitive_uv_sphere_add(); s = bpy.context.active_object; s.name = "SM_Debris"
bpy.ops.mesh.primitive_cube_add(size=0.01, location=(5,0,0)); d = bpy.context.active_object
for o in bpy.context.scene.objects: o.select_set(False)
s.select_set(True); d.select_set(True); bpy.context.view_layer.objects.active = s
bpy.ops.object.join()
tc_emit_result({"mods": rail["modifiers"], "inst": p["instance_count"], "qa": tc_qa_audit(s)})
` });
  assert.ok(r.ok, r.job.error);
  const res = r.job.result as Record<string, any>;
  assert.equal(res.mods[0].type, "NODES");
  assert.ok(res.inst >= 12, "instances: " + res.inst);
  assert.ok(res.qa.floatingShells >= 1);
  assert.ok(evaluateAssetAudit(res.qa, "pc", "prop").issues.some((i) => i.code === "FLOATING_SHELLS"));
});



