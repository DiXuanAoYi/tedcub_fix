/**
 * PILLAR 14 (V4): AI-mesh cleanup, trim-sheet UV snapping, Bind-then-Probe scene probe
 * and modifier-stack budget guard. Informed by community practice (agent+MCP workflows:
 * typed JSON state, render/probe feedback loops, destructive-op guardrails; AI-generated
 * "triangle soup" cleanup before retopo).
 */

export function buildPreludeAiCleanupProbeSource(): string {
  return `
# ============================================================================
# PILLAR 14: AI-MESH CLEANUP, TRIM-SHEET UV SNAP, BIND-THEN-PROBE, MODIFIER GUARD
# ============================================================================

def tc_clean_ai_mesh(obj, min_shell_ratio=0.01, merge_distance=0.0001, keep_largest_only=False):
    """Clean AI-generated meshes: merge-by-distance, drop tiny floating shells, recalc normals.
    Returns {"shells_before","shells_removed","verts_before","verts_after"}."""
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    verts_before = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=float(merge_distance))
    # Connected-component (shell) detection via flood fill over edges.
    seen = set()
    shells = []
    bm.verts.index_update()
    seen = set()
    for v in bm.verts:
        if v.index in seen:
            continue
        stack = [v]
        comp = []
        seen.add(v.index)
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for e in cur.link_edges:
                o = e.other_vert(cur)
                if o.index not in seen:
                    seen.add(o.index)
                    stack.append(o)
        shells.append(comp)
    def shell_area(comp):
        faces = set()
        for v in comp:
            for f in v.link_faces:
                faces.add(f)
        return sum(f.calc_area() for f in faces)
    areas = [shell_area(c) for c in shells]
    total = sum(areas) or 1.0
    biggest = max(range(len(shells)), key=lambda i: areas[i]) if shells else -1
    doomed = []
    removed = 0
    for i, comp in enumerate(shells):
        if i == biggest:
            continue
        if keep_largest_only or areas[i] / total < float(min_shell_ratio):
            doomed.extend(comp)
            removed += 1
    if doomed:
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    verts_after = len(bm.verts)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return {
        "object": obj.name,
        "shells_before": len(shells),
        "shells_removed": removed,
        "verts_before": verts_before,
        "verts_after": verts_after,
    }


def tc_uv_snap_to_trim(obj, trim_rect, uv_layer_name=None):
    """Linearly remap all UVs of obj into trim_rect=(u0, v0, u1, v1) (0-1 space).
    Use for trim-sheet / atlas strips; keeps island relative layout."""
    me = obj.data
    layer = me.uv_layers.get(uv_layer_name) if uv_layer_name else me.uv_layers.active
    if layer is None:
        return {"object": obj.name, "snapped": False, "reason": "no_uv"}
    u0, v0, u1, v1 = [float(x) for x in trim_rect]
    uvs = [d.uv.copy() for d in layer.data]
    if not uvs:
        return {"object": obj.name, "snapped": False, "reason": "empty"}
    minx = min(u.x for u in uvs); maxx = max(u.x for u in uvs)
    miny = min(u.y for u in uvs); maxy = max(u.y for u in uvs)
    sx = (u1 - u0) / max(maxx - minx, 1e-8)
    sy = (v1 - v0) / max(maxy - miny, 1e-8)
    for d in layer.data:
        d.uv.x = u0 + (d.uv.x - minx) * sx
        d.uv.y = v0 + (d.uv.y - miny) * sy
    return {"object": obj.name, "snapped": True, "rect": [u0, v0, u1, v1]}


def tc_probe_scene(names=None):
    """Bind-then-Probe: typed JSON snapshot of the scene for agent verification loops.
    Per object: type, bbox dims (m), evaluated tris, modifier stack, instance/children counts.
    Call after every procedural/GeoNodes edit and compare against expectations."""
    deps = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in bpy.context.scene.objects:
        if names and o.name not in names:
            continue
        rec = {
            "name": o.name,
            "type": o.type,
            "dims": [round(float(x), 4) for x in o.dimensions],
            "location": [round(float(x), 4) for x in o.location],
            "modifiers": [{"name": m.name, "type": m.type} for m in getattr(o, "modifiers", [])],
            "children": len(o.children),
        }
        if o.type == "MESH":
            ev = o.evaluated_get(deps)
            try:
                me = ev.to_mesh()
                me.calc_loop_triangles()
                rec["eval_tris"] = len(me.loop_triangles)
                rec["eval_verts"] = len(me.vertices)
                ev.to_mesh_clear()
            except Exception:
                rec["eval_tris"] = -1
            rec["base_tris"] = sum(max(0, len(p.vertices) - 2) for p in o.data.polygons)
        out.append(rec)
    inst = sum(1 for i in deps.object_instances if i.is_instance)
    return {"ok": True, "objects": out, "instance_count": inst, "object_count": len(out)}


def _tc_gn_sock(sockets, name):
    for s in sockets:
        if s.name == name:
            return s
    raise KeyError("socket not found by name: " + name + " in " + str([s.name for s in sockets]))


def tc_gn_set_input(mod, input_name, value):
    """Set a GeoNodes modifier input by NAME (Blender 5.2: modifier.properties.inputs[id]['value'];
    falls back to legacy modifier[id] on older builds)."""
    ident = None
    for it in mod.node_group.interface.items_tree:
        if getattr(it, "item_type", "") == "SOCKET" and it.in_out == "INPUT" and it.name == input_name:
            ident = it.identifier
            break
    if ident is None:
        raise KeyError("modifier input not found: " + str(input_name))
    props = getattr(mod, "properties", None)
    if props is not None:
        try:
            props.inputs[ident]["value"] = value
            mod.node_group.update_tag()
            try:
                mod.id_data.update_tag()
            except Exception:
                pass
            return {"modifier": mod.name, "input": input_name, "id": ident, "api": "properties"}
        except Exception:
            pass
    mod[ident] = value
    return {"modifier": mod.name, "input": input_name, "id": ident, "api": "legacy"}


def tc_guard_modifier_budget(max_eval_tris=2000000, max_modifiers=12):
    """Destructive-op guardrail: report objects whose evaluated mesh or modifier stack is dangerously heavy."""
    probe = tc_probe_scene()
    heavy = []
    for r in probe["objects"]:
        if r.get("eval_tris", 0) > int(max_eval_tris) or len(r["modifiers"]) > int(max_modifiers):
            heavy.append({"name": r["name"], "eval_tris": r.get("eval_tris"), "modifiers": len(r["modifiers"])})
    return {"ok": len(heavy) == 0, "heavy": heavy, "max_eval_tris": int(max_eval_tris)}
`;
}


