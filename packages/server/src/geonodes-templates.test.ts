import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildTedcubPreludeSource } from "./blender-bridge-addon.js";
import { BlenderStudioPluginManager } from "./blender-studio-plugin.js";

const BLENDER = process.env.TEDCUB_TEST_BLENDER ?? "C:\\Blender\\blender-5.2.2-windows-x64\\blender.exe";

test("prelude exposes Pillar 15 GeoNodes templates", () => {
  const p = buildTedcubPreludeSource({ jobDir: "/tmp/bj_gn" });
  for (const fn of [
    "tc_gn_instance_along_curve", "tc_gn_scatter_on_surface", "tc_gn_array_grid", "tc_gn_array_radial",
    "tc_gn_wall_modular", "tc_gn_wall_slab", "tc_gn_stairs", "tc_gn_fence", "tc_gn_apply_template", "tc_gn_list_templates",
  ]) assert.ok(p.includes("def " + fn + "("), fn);
});

const SCRIPT = String.raw`tc_clear_scene()
out = {}
def mk_cube(name, size=0.3, loc=(0,5,0)):
    bpy.ops.mesh.primitive_cube_add(size=size, location=loc); o = bpy.context.active_object; o.name = name; return o
def eval_stats(o):
    p = tc_probe_scene(names=[o.name]); r = p["objects"][0]
    deps = bpy.context.evaluated_depsgraph_get(); ev = o.evaluated_get(deps)
    n = sum(1 for i in deps.object_instances if i.is_instance and i.parent and i.parent.original == o)
    return {"inst": n, "dims": r["dims"], "tris": r.get("eval_tris")}
def attempt(name, fn):
    try:
        out[name] = fn()
    except Exception as e:
        import traceback
        out[name] = "ERR: " + traceback.format_exc()[-700:]

def t_along():
    bpy.ops.curve.primitive_bezier_curve_add(); c = bpy.context.active_object
    a = mk_cube("A"); bb = mk_cube("B", 0.5)
    tc_gn_instance_along_curve(c, [a, bb], count=6, jitter_scale=0.3, jitter_rot_deg=30, seed=3)
    m = c.modifiers[0]; tc_gn_set_input(m, "Count", 9)
    bpy.context.view_layer.update(); return eval_stats(c)
attempt("along_curve", t_along)

def t_scatter():
    bpy.ops.mesh.primitive_plane_add(size=10); g = bpy.context.active_object
    a = mk_cube("S1"); b2 = mk_cube("S2")
    tc_gn_scatter_on_surface(g, [a, b2], density=2.0, seed=1)
    bpy.context.view_layer.update(); s1 = eval_stats(g)
    tc_gn_set_input(g.modifiers[0], "Density", 6.0); bpy.context.view_layer.update(); s2 = eval_stats(g)
    return {"d2": s1["inst"], "d6": s2["inst"]}
attempt("scatter", t_scatter)

def t_poisson():
    bpy.ops.mesh.primitive_plane_add(size=10); g = bpy.context.active_object
    a = mk_cube("P1")
    tc_gn_scatter_on_surface(g, a, density=5.0, min_distance=1.0, keep_surface=False)
    bpy.context.view_layer.update(); return eval_stats(g)
attempt("poisson", t_poisson)

def t_grid():
    bpy.ops.mesh.primitive_cube_add(); h = bpy.context.active_object; a = mk_cube("G1")
    tc_gn_array_grid(h, a, count=(3,2,2), spacing=(1,1,1)); bpy.context.view_layer.update(); return eval_stats(h)
attempt("array_grid", t_grid)

def t_radial():
    bpy.ops.mesh.primitive_cube_add(); h = bpy.context.active_object; a = mk_cube("R1")
    tc_gn_array_radial(h, a, count=8, radius=3); bpy.context.view_layer.update(); return eval_stats(h)
attempt("array_radial", t_radial)

def t_wall():
    bpy.ops.curve.primitive_bezier_curve_add(); c = bpy.context.active_object
    for sp in c.data.splines[0].bezier_points:
        sp.handle_left_type = sp.handle_right_type = "VECTOR"
    a = mk_cube("W1")
    tc_gn_wall_modular(c, a, rows=4, module_length=0.5, module_height=0.3); bpy.context.view_layer.update(); return eval_stats(c)
attempt("wall_modular", t_wall)

def t_slab():
    bpy.ops.mesh.primitive_cube_add(); h = bpy.context.active_object
    tc_gn_wall_slab(h, length=6, height=3, thickness=0.25, openings=2); bpy.context.view_layer.update()
    s1 = eval_stats(h)
    tc_gn_set_input(h.modifiers[0], "Openings", 0); bpy.context.view_layer.update(); s0 = eval_stats(h)
    return {"with": s1, "without": s0}
attempt("wall_slab", t_slab)

def t_stairs():
    bpy.ops.mesh.primitive_cube_add(); h = bpy.context.active_object
    tc_gn_stairs(h, steps=10); bpy.context.view_layer.update(); return eval_stats(h)
attempt("stairs", t_stairs)

def t_fence():
    bpy.ops.curve.primitive_bezier_curve_add(); c = bpy.context.active_object
    tc_gn_fence(c, post_count=8, rails=2); bpy.context.view_layer.update(); return eval_stats(c)
attempt("fence", t_fence)
out["templates"] = list(tc_gn_list_templates().keys())
tc_emit_result(out)
`;

test("real Blender 5.2: every GeoNodes template builds and responds to parameters", { skip: !fs.existsSync(BLENDER) }, async () => {
  const mgr = new BlenderStudioPluginManager(fs.mkdtempSync(path.join(os.tmpdir(), "gn-tpl-")));
  mgr.updateConfig({ blenderPath: BLENDER });
  const r = await mgr.executeScript({ title: "gn-templates", kind: "script", script: SCRIPT });
  assert.ok(r.ok, r.job.error);
  const o = r.job.result as Record<string, any>;
  for (const [k, v] of Object.entries(o)) assert.ok(typeof v !== "string" || !v.startsWith("ERR"), k + ": " + v);
  assert.equal(o.along_curve.inst, 9);
  assert.equal(o.scatter.d2, 200);
  assert.equal(o.scatter.d6, 600);
  assert.ok(o.poisson.inst > 20 && o.poisson.inst <= 100, "poisson " + o.poisson.inst);
  assert.equal(o.array_grid.inst, 12);
  assert.equal(o.array_radial.inst, 8);
  assert.equal(o.stairs.inst, 10);
  assert.ok(o.wall_modular.inst >= 8);
  assert.ok(o.wall_slab.with.tris > o.wall_slab.without.tris);
  assert.deepEqual(o.wall_slab.without.dims, [6, 0.25, 3]);
  assert.ok(o.fence.inst >= 8 && o.fence.dims[2] > 0.3);
  assert.equal(o.templates.length, 8);
});
test("gn_template action: catalog, validation and one-shot build in real Blender", { skip: !fs.existsSync(BLENDER) }, async () => {
  const { GN_TEMPLATES } = await import("./gn-templates-meta.js");
  const mgr = new BlenderStudioPluginManager(fs.mkdtempSync(path.join(os.tmpdir(), "gn-act-")));
  mgr.updateConfig({ blenderPath: BLENDER });
  const list = await mgr.executeTool({ action: "gn_template", template: "list" });
  assert.equal(JSON.parse(list.text).templates.length, GN_TEMPLATES.length);

  const bad1 = await mgr.executeTool({ action: "gn_template", template: "nope" });
  assert.equal(bad1.ok, false);
  const bad2 = await mgr.executeTool({ action: "gn_template", template: "stairs", params: { steps: "ten" } });
  assert.equal(bad2.ok, false);
  const bad3 = await mgr.executeTool({ action: "gn_template", template: "stairs", params: { evil: 1 } });
  assert.equal(bad3.ok, false);
  const bad4 = await mgr.executeTool({ action: "gn_template", template: "stairs", hostObject: "x'); import os #" });
  assert.equal(bad4.ok, false);

  const scatter = await mgr.executeTool({ action: "gn_template", template: "scatter_on_surface", params: { density: 3, seed: 5 } });
  assert.ok(scatter.ok, scatter.text);
  const s = JSON.parse(scatter.text).result;
  assert.equal(s.probe.instance_count, 300);
  assert.deepEqual(s.placeholders.sort(), ["TC_GN_Host", "TC_GN_Source"]);
  assert.ok(s.exports.glb && fs.statSync(s.exports.glb).size > 1000);

  const slab = await mgr.executeTool({ action: "gn_template", template: "wall_slab", params: { openings: 3, length: 9 }, exportGlb: false });
  assert.ok(slab.ok, slab.text);
  const w = JSON.parse(slab.text).result;
  assert.deepEqual(w.probe.objects[0].dims.map((x: number) => Math.round(x * 100) / 100), [9, 0.25, 3]);
  assert.ok(w.probe.objects[0].eval_tris > 12);
  assert.equal(w.guard.ok, true);
});
