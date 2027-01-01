/**
 * PILLAR 13 (V4): Asset QA audit. Emits the JSON consumed by game-asset-qa.ts
 * (`evaluateAssetAudit`). Read-only: never mutates the scene.
 */

export function buildPreludeAssetQaSource(): string {
  return `
# ============================================================================
# PILLAR 13: GAME ASSET QA AUDIT (read-only, feeds the TS QA gate)
# ============================================================================

def tc_qa_audit(obj, expected_prefixes=("SM_", "SK_", "UCX_", "COL_")):
    """Return a QA dict for one mesh object (see AssetAuditReport in game-asset-qa.ts)."""
    import bmesh
    import re
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    tris = sum(max(0, len(f.verts) - 2) for f in bm.faces)
    ngons = sum(1 for f in bm.faces if len(f.verts) > 4)
    non_manifold = sum(1 for e in bm.edges if not e.is_manifold and not e.is_boundary or len(e.link_faces) > 2)
    loose = sum(1 for v in bm.verts if not v.link_edges)
    zero_area = sum(1 for f in bm.faces if f.calc_area() < 1e-10)

    # Floating shells: connected components whose area is <1% of the total (AI-mesh debris).
    bm.verts.index_update()
    _seen = set()
    _areas = []
    for _v in bm.verts:
        if _v.index in _seen:
            continue
        _stack = [_v]
        _seen.add(_v.index)
        _faces = set()
        while _stack:
            _cur = _stack.pop()
            for _f in _cur.link_faces:
                _faces.add(_f)
            for _e in _cur.link_edges:
                _o = _e.other_vert(_cur)
                if _o.index not in _seen:
                    _seen.add(_o.index)
                    _stack.append(_o)
        _areas.append(sum(f.calc_area() for f in _faces))
    _tot = sum(_areas) or 1.0
    floating_shells = sum(1 for a in _areas if a / _tot < 0.01) if len(_areas) > 1 else 0

    uv_layer = bm.loops.layers.uv.active
    uv_missing = uv_layer is None
    out_of_bounds = False
    overlap = 0.0
    if not uv_missing:
        eps = 1e-4
        # Coarse overlap estimate: rasterize UV face centroids into a 64x64 grid.
        grid = {}
        total = 0
        for f in bm.faces:
            us = [l[uv_layer].uv for l in f.loops]
            if any(u.x < -eps or u.x > 1 + eps or u.y < -eps or u.y > 1 + eps for u in us):
                out_of_bounds = True
            cx = sum(u.x for u in us) / len(us)
            cy = sum(u.y for u in us) / len(us)
            key = (int(cx * 64), int(cy * 64))
            grid[key] = grid.get(key, 0) + 1
            total += 1
        if total:
            overlap = sum(c - 1 for c in grid.values() if c > 1) / float(total)
    bm.free()

    sx, sy, sz = obj.scale
    max_tex = 0
    for slot in obj.material_slots:
        m = slot.material
        if not m or not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                max_tex = max(max_tex, int(max(n.image.size[0], n.image.size[1])))

    base = obj.name.split(".")[0]
    name_ok = bool(re.match(r"^[A-Z]{1,3}_[A-Z][A-Za-z0-9_]*$", base)) and base.startswith(tuple(expected_prefixes))
    lod_names = [o.name for o in bpy.data.objects if o.name.startswith(base + "_LOD")]
    col_names = [o.name for o in bpy.data.objects if o.name.startswith(("UCX_" + base, "COL_" + base))]
    zs = [(obj.matrix_world @ v.co).z for v in me.vertices] or [0.0]
    return {
        "name": obj.name,
        "tris": int(tris),
        "ngons": int(ngons),
        "materials": len([s for s in obj.material_slots if s.material]),
        "nonManifoldEdges": int(non_manifold),
        "loosVerts": int(loose),
        "zeroAreaFaces": int(zero_area),
        "floatingShells": int(floating_shells),
        "uvMissing": bool(uv_missing),
        "uvOutOfBounds": bool(out_of_bounds),
        "uvOverlapRatio": round(float(overlap), 4),
        "scaleApplied": all(abs(s - 1.0) < 1e-4 for s in (sx, sy, sz)),
        "negativeScale": bool(sx * sy * sz < 0),
        "maxTextureSize": int(max_tex),
        "hasLods": len(lod_names) > 0,
        "hasCollision": len(col_names) > 0,
        "originAtBase": abs(min(zs) - obj.location.z) < 0.02,
        "nameOk": bool(name_ok),
    }


def tc_qa_audit_scene(only_selected=False):
    """Audit every mesh (skipping LOD/collision helpers). Returns {"assets": [...]}."""
    objs = bpy.context.selected_objects if only_selected else bpy.context.scene.objects
    out = []
    for o in objs:
        if o.type != "MESH" or o.name.startswith(("UCX_", "COL_")) or "_LOD" in o.name:
            continue
        out.append(tc_qa_audit(o))
    return {"assets": out}
`;
}
