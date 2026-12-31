/**
 * Pillar 1 (Engine A): Headless Math Sculpting Kernel
 *   - Metaball organic base, Voxel Union with KDTree material projection,
 *   - 9 Procedural Sculpt Brushes with symmetry/falloff/masking,
 *   - Alpha Stamp & Multires detail pass.
 * Pillar 2: Curvilinear & Hard-Surface Geometry Kernel
 *   - Loft, Sweep, Lathe, Hard-Surface Finish, Boolean Panel Cut,
 *   - Radial Array, Break Symmetry (V3 #2), Decal Patch.
 */

export function buildPreludeSculptGeoSource(): string {
  return `
# ============================================================================
# PILLAR 1: HEADLESS MATH SCULPTING ENGINE (BMesh + Voxel + KDTree)
# ============================================================================

def _tc_ensure_mesh_clean(obj):
    import bmesh as _bm
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bm = _bm.new()
    bm.from_mesh(obj.data)
    _bm.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    _bm.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def tc_sculpt_metaball_base(name="SculptBase", primitives=None, resolution=0.04, voxel_size=0.02, smooth_iters=2):
    """Build seamless organic base mesh from Metaball primitives -> Mesh -> Voxel Remesh."""
    mball = bpy.data.metaballs.new(f"{name}_MB")
    mball.resolution = max(0.01, float(resolution))
    mball.render_resolution = max(0.01, float(resolution))
    mb_obj = bpy.data.objects.new(f"{name}_MB_Obj", mball)
    bpy.context.collection.objects.link(mb_obj)

    prims = primitives or [
        {"type": "BALL", "co": (0, 0, 1.0), "radius": 0.45},
        {"type": "CAPSULE", "co": (0, 0, 0.55), "radius": 0.3, "size_x": 0.35},
    ]
    for p in prims:
        el = mball.elements.new(type=str(p.get("type", "BALL")).upper())
        el.co = tuple(p.get("co", (0.0, 0.0, 0.0)))
        el.radius = float(p.get("radius", 0.3))
        if "size_x" in p:
            el.size_x = float(p["size_x"])
        if "size_y" in p:
            el.size_y = float(p["size_y"])
        if "size_z" in p:
            el.size_z = float(p["size_z"])
        if "rotation" in p:
            from mathutils import Euler as _Euler
            el.rotation = _Euler(tuple(p["rotation"])).to_quaternion()
        el.use_negative = bool(p.get("negative", False))

    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    mb_obj.select_set(True)
    bpy.context.view_layer.objects.active = mb_obj
    bpy.ops.object.convert(target="MESH")
    mesh_obj = bpy.context.active_object
    mesh_obj.name = name

    if voxel_size and voxel_size > 0:
        rm = mesh_obj.modifiers.new("VoxelRemesh", "REMESH")
        rm.mode = "VOXEL"
        rm.voxel_size = float(voxel_size)
        rm.use_smooth_shade = True
        bpy.ops.object.modifier_apply(modifier=rm.name)
    if smooth_iters > 0:
        sm = mesh_obj.modifiers.new("Smooth", "SMOOTH")
        sm.factor = 0.5
        sm.iterations = int(smooth_iters)
        bpy.ops.object.modifier_apply(modifier=sm.name)
    bpy.ops.object.shade_smooth()
    _tc_ensure_mesh_clean(mesh_obj)
    return mesh_obj


def tc_sculpt_voxel_union(name, objs, voxel_size=0.02, smooth_iters=3, preserve_materials=True):
    """Join parts -> Voxel Remesh -> Laplacian smooth -> KDTree material index projection."""
    from mathutils import kdtree as _kdtree, Vector as _Vec
    mesh_objs = [o for o in (objs or []) if o is not None and o.type == "MESH"]
    if not mesh_objs:
        raise ValueError("tc_sculpt_voxel_union requires at least one mesh object")

    # Record original face centers + material slots for KDTree projection
    mat_palette = []
    mat_to_idx = {}
    sample_pts = []
    sample_mats = []
    if preserve_materials:
        for o in mesh_objs:
            mw = o.matrix_world
            for poly in o.data.polygons:
                mat = o.data.materials[poly.material_index] if poly.material_index < len(o.data.materials) else None
                if mat is not None:
                    if mat.name not in mat_to_idx:
                        mat_to_idx[mat.name] = len(mat_palette)
                        mat_palette.append(mat)
                    sample_pts.append(mw @ poly.center)
                    sample_mats.append(mat_to_idx[mat.name])

    bpy.ops.object.select_all(action="DESELECT")
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()
    merged = bpy.context.active_object
    merged.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    rm = merged.modifiers.new("VoxelUnion", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = max(0.002, float(voxel_size))
    rm.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rm.name)

    if smooth_iters > 0:
        sm = merged.modifiers.new("SmoothUnion", "SMOOTH")
        sm.factor = 0.5
        sm.iterations = int(smooth_iters)
        bpy.ops.object.modifier_apply(modifier=sm.name)

    if preserve_materials and sample_pts and mat_palette:
        kd = _kdtree.KDTree(len(sample_pts))
        for idx, pt in enumerate(sample_pts):
            kd.insert(pt, idx)
        kd.balance()
        merged.data.materials.clear()
        for m in mat_palette:
            merged.data.materials.append(m)
        mw = merged.matrix_world
        for poly in merged.data.polygons:
            _, nearest_idx, _ = kd.find(mw @ poly.center)
            poly.material_index = sample_mats[nearest_idx]

    bpy.ops.object.shade_smooth()
    merged.data.update()
    return merged


def _tc_falloff_weight(dist, radius, falloff="SMOOTH"):
    if dist >= radius or radius <= 1e-8:
        return 0.0
    t = 1.0 - (dist / radius)
    f = str(falloff).upper()
    if f == "CONSTANT":
        return 1.0
    if f == "SHARP":
        return t * t * t
    if f == "SPHERE":
        return _tc_math.sqrt(max(0.0, 1.0 - (dist / radius) ** 2))
    return t * t * (3.0 - 2.0 * t)


def tc_sculpt_apply_strokes(obj, strokes, symmetry="X", mask_group=None):
    """
    Headless mathematical brush engine (9 brushes):
    clay, clay_strips, crease, inflate, deflate, grab, snake_hook, pinch, scrape, flatten, smooth, twist.
    Each stroke: {brush, points: [(x,y,z), ...], radius, strength, falloff, plane_normal}
    """
    import bmesh as _bm
    from mathutils import Vector as _Vec, Matrix as _Mat
    _tc_ensure_mesh_clean(obj)
    bm = _bm.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    # Optional mask vertex group (weight 1.0 = fully protected)
    mask_weights = {}
    if mask_group and mask_group in obj.vertex_groups:
        vg_idx = obj.vertex_groups[mask_group].index
        for v in obj.data.vertices:
            for g in v.groups:
                if g.group == vg_idx:
                    mask_weights[v.index] = max(0.0, min(1.0, g.weight))
                    break

    sym_axes = []
    if symmetry:
        for ax in str(symmetry).upper():
            if ax in ("X", "Y", "Z"):
                sym_axes.append(ax)

    def _mirror_variants(pt_list):
        variants = [list(pt_list)]
        for ax in sym_axes:
            idx = {"X": 0, "Y": 1, "Z": 2}[ax]
            extra = []
            for seq in variants:
                mirrored = []
                for p in seq:
                    v = _Vec(p)
                    v[idx] = -v[idx]
                    mirrored.append(v)
                extra.append(mirrored)
            variants.extend(extra)
        return variants

    inv_world = obj.matrix_world.inverted()

    for stroke in (strokes or []):
        brush = str(stroke.get("brush", "clay")).lower()
        radius = max(1e-4, float(stroke.get("radius", 0.15)))
        strength = float(stroke.get("strength", 0.04))
        falloff = stroke.get("falloff", "SMOOTH")
        raw_pts = [inv_world @ _Vec(p) for p in stroke.get("points", [])]
        if not raw_pts:
            continue

        for pts in _mirror_variants(raw_pts):
            for step_i, center in enumerate(pts):
                prev_pt = pts[step_i - 1] if step_i > 0 else center
                move_delta = center - prev_pt
                affected = []
                for v in bm.verts:
                    d = (v.co - center).length
                    if d < radius:
                        mask = 1.0 - mask_weights.get(v.index, 0.0)
                        w = _tc_falloff_weight(d, radius, falloff) * mask
                        if w > 1e-6:
                            affected.append((v, w, d))
                if not affected:
                    continue

                avg_n = _Vec((0.0, 0.0, 0.0))
                avg_co = _Vec((0.0, 0.0, 0.0))
                w_sum = 0.0
                for v, w, _ in affected:
                    avg_n += v.normal * w
                    avg_co += v.co * w
                    w_sum += w
                if avg_n.length > 1e-6:
                    avg_n.normalize()
                if w_sum > 1e-6:
                    avg_co /= w_sum

                if brush in ("clay", "clay_strips"):
                    for v, w, _ in affected:
                        n_dir = avg_n if brush == "clay_strips" else v.normal
                        v.co += n_dir * (strength * w)
                elif brush == "inflate":
                    for v, w, _ in affected:
                        v.co += v.normal * (strength * w)
                elif brush == "deflate":
                    for v, w, _ in affected:
                        v.co -= v.normal * (strength * w)
                elif brush == "crease":
                    for v, w, _ in affected:
                        to_c = (center - v.co)
                        v.co += (to_c * (0.35 * w) - v.normal * (strength * w))
                elif brush == "pinch":
                    for v, w, _ in affected:
                        v.co = v.co.lerp(center, min(0.85, abs(strength) * w * 2.0))
                elif brush in ("grab", "snake_hook"):
                    delta = move_delta if move_delta.length > 1e-6 else avg_n * strength
                    scale_mul = 1.35 if brush == "snake_hook" else 1.0
                    for v, w, _ in affected:
                        v.co += delta * (w * scale_mul)
                elif brush in ("scrape", "flatten"):
                    plane_n = _Vec(stroke["plane_normal"]).normalized() if "plane_normal" in stroke else avg_n
                    for v, w, _ in affected:
                        signed_dist = (v.co - avg_co).dot(plane_n)
                        if brush == "flatten" or signed_dist > 0.0:
                            v.co -= plane_n * (signed_dist * min(1.0, abs(strength) * 6.0 * w))
                elif brush == "smooth":
                    new_pos = {}
                    for v, w, _ in affected:
                        if v.link_edges:
                            nb_avg = _Vec((0.0, 0.0, 0.0))
                            for e in v.link_edges:
                                nb_avg += e.other_vert(v).co
                            nb_avg /= len(v.link_edges)
                            new_pos[v] = v.co.lerp(nb_avg, min(0.85, abs(strength) * 4.0 * w))
                    for v, np in new_pos.items():
                        v.co = np
                elif brush == "twist":
                    for v, w, _ in affected:
                        rot_m = _Mat.Rotation(strength * w * 3.14159, 3, avg_n)
                        v.co = center + rot_m @ (v.co - center)

            bm.normal_update()

    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    bpy.ops.object.shade_smooth()
    return obj


def tc_sculpt_alpha_stamp(obj, center, normal, radius=0.18, depth=0.015, pattern="scales", image_path=None, frequency=14.0):
    """Stamp micro-relief details (scales/veins/cracks/hex/pores/image) onto mesh surface."""
    import bmesh as _bm
    from mathutils import Vector as _Vec
    _tc_ensure_mesh_clean(obj)
    bm = _bm.new()
    bm.from_mesh(obj.data)
    bm.normal_update()

    inv_world = obj.matrix_world.inverted()
    c_local = inv_world @ _Vec(center)
    n_local = (inv_world.to_3x3() @ _Vec(normal)).normalized()
    up = _Vec((0.0, 0.0, 1.0)) if abs(n_local.z) < 0.9 else _Vec((1.0, 0.0, 0.0))
    u_axis = n_local.cross(up).normalized()
    v_axis = n_local.cross(u_axis).normalized()

    img_pixels = None
    img_w = img_h = 0
    if pattern == "image" and image_path and _tc_os.path.isfile(image_path):
        img = bpy.data.images.load(image_path, check_existing=True)
        img_w, img_h = img.size[0], img.size[1]
        img_pixels = list(img.pixels[:])

    for v in bm.verts:
        rel = v.co - c_local
        d = rel.length
        if d >= radius:
            continue
        w = _tc_falloff_weight(d, radius, "SMOOTH")
        u = (rel.dot(u_axis) / radius) * 0.5 + 0.5
        vv = (rel.dot(v_axis) / radius) * 0.5 + 0.5
        val = 0.0
        if pattern == "image" and img_pixels and img_w > 0 and img_h > 0:
            px = max(0, min(img_w - 1, int(u * img_w)))
            py = max(0, min(img_h - 1, int(vv * img_h)))
            val = (img_pixels[(py * img_w + px) * 4] - 0.5) * 2.0
        elif pattern == "scales":
            sx = _tc_math.sin(u * frequency * _tc_math.pi)
            sy = _tc_math.cos(vv * frequency * _tc_math.pi + (0.5 * _tc_math.pi if int(u * frequency) % 2 else 0.0))
            val = max(-0.4, sx * sy)
        elif pattern == "veins":
            val = _tc_math.exp(-abs(_tc_math.sin((u * 2.5 + _tc_math.sin(vv * 5.0) * 0.25) * _tc_math.pi)) * 8.0)
        elif pattern == "cracks":
            val = -_tc_math.exp(-abs(_tc_math.sin((u * frequency * 0.5 + vv * frequency * 0.35))) * 10.0)
        elif pattern == "hex":
            val = 1.0 if (abs(_tc_math.sin(u * frequency)) > 0.15 and abs(_tc_math.sin(vv * frequency)) > 0.15) else -0.6
        else:  # pores
            val = -max(0.0, _tc_math.sin(u * frequency * 2.0) * _tc_math.sin(vv * frequency * 2.0)) ** 3
        v.co += v.normal * (depth * val * w)

    bm.normal_update()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def tc_sculpt_detail_pass(obj, multires_levels=2, noise_strength=0.008, noise_scale=0.12):
    """Add Multires subdivision + procedural micro-displacement detail pass."""
    mr = obj.modifiers.new("SculptMultires", "MULTIRES")
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for _ in range(max(1, int(multires_levels))):
        bpy.ops.object.multires_subdivide(modifier=mr.name, mode="CATMULL_CLARK")
    tex = bpy.data.textures.new(f"{obj.name}_DetailNoise", type="CLOUDS")
    tex.noise_scale = float(noise_scale)
    disp = obj.modifiers.new("SculptMicroDetail", "DISPLACE")
    disp.texture = tex
    disp.strength = float(noise_strength)
    bpy.ops.object.shade_smooth()
    return obj


# ============================================================================
# PILLAR 2: CURVILINEAR & HARD-SURFACE GEOMETRY KERNEL
# ============================================================================

def tc_loft_sections(name, sections, closed=False, cap_ends=True, subsurf=2, crease_rings=None):
    """Smooth multi-section lofting for cars, spacecraft hulls, armor shells, weapons."""
    import bmesh as _bm
    if not sections or len(sections) < 2:
        raise ValueError("tc_loft_sections requires at least 2 cross-sections")
    ring_len = len(sections[0])
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = _bm.new()
    rings = []
    for sec in sections:
        if len(sec) != ring_len:
            raise ValueError("All loft sections must have identical point counts")
        rings.append([bm.verts.new(tuple(pt)) for pt in sec])

    ring_count = len(rings)
    for r in range(ring_count - (0 if closed else 1)):
        r_next = (r + 1) % ring_count
        for i in range(ring_len):
            i_next = (i + 1) % ring_len
            try:
                bm.faces.new((rings[r][i], rings[r][i_next], rings[r_next][i_next], rings[r_next][i]))
            except ValueError:
                pass

    if cap_ends and not closed:
        try:
            bm.faces.new(list(reversed(rings[0])))
        except ValueError:
            pass
        try:
            bm.faces.new(rings[-1])
        except ValueError:
            pass

    if crease_rings:
        crease_layer = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
        for r_idx, weight in crease_rings.items() if isinstance(crease_rings, dict) else [(i, 0.85) for i in crease_rings]:
            if 0 <= int(r_idx) < ring_count:
                ring_set = set(rings[int(r_idx)])
                for e in bm.edges:
                    if e.verts[0] in ring_set and e.verts[1] in ring_set:
                        e[crease_layer] = float(weight)

    _bm.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    if subsurf and int(subsurf) > 0:
        sub = obj.modifiers.new("Subsurf", "SUBSURF")
        sub.levels = int(subsurf)
        sub.render_levels = int(subsurf)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()
    return obj


def tc_sweep_profile(name, path_pts, profile_pts, tilt=0.0, taper_fn=None, cap_ends=True):
    """Sweep a 2D cross-section profile along a 3D path (pipes, cables, ribs, trims)."""
    from mathutils import Vector as _Vec, Matrix as _Mat
    if len(path_pts) < 2 or len(profile_pts) < 3:
        raise ValueError("tc_sweep_profile requires >=2 path points and >=3 profile points")
    sections = []
    n_pts = len(path_pts)
    for idx, pt in enumerate(path_pts):
        p = _Vec(pt)
        if idx == 0:
            tangent = (_Vec(path_pts[1]) - p).normalized()
        elif idx == n_pts - 1:
            tangent = (p - _Vec(path_pts[idx - 1])).normalized()
        else:
            tangent = (_Vec(path_pts[idx + 1]) - _Vec(path_pts[idx - 1])).normalized()
        up = _Vec((0.0, 0.0, 1.0)) if abs(tangent.z) < 0.92 else _Vec((1.0, 0.0, 0.0))
        right = tangent.cross(up).normalized()
        normal = right.cross(tangent).normalized()
        t_param = idx / max(1, n_pts - 1)
        scale = float(taper_fn(t_param)) if callable(taper_fn) else 1.0
        ang = float(tilt) * t_param
        ca, sa = _tc_math.cos(ang), _tc_math.sin(ang)
        ring = []
        for px, py in profile_pts:
            rx = (px * ca - py * sa) * scale
            ry = (px * sa + py * ca) * scale
            world_p = p + right * rx + normal * ry
            ring.append((world_p.x, world_p.y, world_p.z))
        sections.append(ring)
    return tc_loft_sections(name, sections, closed=False, cap_ends=cap_ends, subsurf=1)


def tc_lathe_profile(name, profile_2d, steps=48, axis="Z", subsurf=1):
    """360-degree lathe revolution for wheels, nozzles, columns, gun barrels."""
    sections = []
    for s in range(int(steps)):
        ang = (s / float(steps)) * _tc_math.tau
        ca, sa = _tc_math.cos(ang), _tc_math.sin(ang)
        ring = []
        for r, h in profile_2d:
            if str(axis).upper() == "X":
                ring.append((h, r * ca, r * sa))
            elif str(axis).upper() == "Y":
                ring.append((r * ca, h, r * sa))
            else:
                ring.append((r * ca, r * sa, h))
        sections.append(ring)
    return tc_loft_sections(name, sections, closed=True, cap_ends=False, subsurf=subsurf)


def tc_hardsurface_finish(obj, bevel_width=0.008, bevel_segs=3, angle_deg=30.0, weighted_normal=True, mirror_axis=None, solidify=0.0):
    """AAA hard-surface modifier stack order: Apply Scale -> Mirror -> Solidify -> Bevel -> Weighted Normal."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    if mirror_axis:
        mir = obj.modifiers.new("Mirror", "MIRROR")
        mir.use_axis = (
            "X" in str(mirror_axis).upper(),
            "Y" in str(mirror_axis).upper(),
            "Z" in str(mirror_axis).upper(),
        )
        mir.use_clip = True
    if solidify and abs(float(solidify)) > 1e-6:
        sol = obj.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = float(solidify)
        sol.use_even_offset = True
    if bevel_width and float(bevel_width) > 0:
        bev = obj.modifiers.new("Bevel", "BEVEL")
        bev.width = float(bevel_width)
        bev.segments = max(1, int(bevel_segs))
        bev.limit_method = "ANGLE"
        bev.angle_limit = _tc_math.radians(float(angle_deg))
        bev.harden_normals = False
    if weighted_normal:
        wn = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        wn.keep_sharp = True
    bpy.ops.object.shade_smooth()
    return obj


def tc_boolean_panel_cut(target, cutter, op="DIFFERENCE", seam_bevel=0.003, delete_cutter=True):
    """Exact boolean panel cut with optional seam bevel and automatic cutter cleanup."""
    bpy.ops.object.select_all(action="DESELECT")
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    mod = target.modifiers.new("PanelCut", "BOOLEAN")
    mod.operation = str(op).upper()
    mod.solver = "EXACT"
    mod.object = cutter
    bpy.ops.object.modifier_apply(modifier=mod.name)
    if seam_bevel and float(seam_bevel) > 0:
        bev = target.modifiers.new("SeamBevel", "BEVEL")
        bev.width = float(seam_bevel)
        bev.segments = 2
        bev.limit_method = "ANGLE"
        bev.angle_limit = _tc_math.radians(32.0)
    if delete_cutter and cutter is not None:
        bpy.data.objects.remove(cutter, do_unlink=True)
    return target


def tc_radial_array(obj, count=6, axis="Z", center=(0.0, 0.0, 0.0)):
    """Duplicate object around a circular axis (wheel spokes, turbine blades, bolts)."""
    from mathutils import Matrix as _Mat, Vector as _Vec
    created = [obj]
    c = _Vec(center)
    for i in range(1, max(1, int(count))):
        ang = (i / float(count)) * _tc_math.tau
        dup = obj.copy()
        dup.data = obj.data.copy()
        bpy.context.collection.objects.link(dup)
        rot = _Mat.Rotation(ang, 4, str(axis).upper())
        dup.matrix_world = _Mat.Translation(c) @ rot @ _Mat.Translation(-c) @ obj.matrix_world
        created.append(dup)
    return created


def tc_geo_break_symmetry(obj, dents=4, wear_seed=42, tilt_deg=1.5, dent_depth=0.008, dent_radius=0.12):
    """V3 #2: Break sterile CG symmetry with subtle organic tilt and localized wear dents."""
    import random as _rnd
    rng = _rnd.Random(int(wear_seed))
    obj.rotation_euler.x += _tc_math.radians(rng.uniform(-tilt_deg, tilt_deg))
    obj.rotation_euler.y += _tc_math.radians(rng.uniform(-tilt_deg, tilt_deg))
    obj.rotation_euler.z += _tc_math.radians(rng.uniform(-tilt_deg * 0.5, tilt_deg * 0.5))
    if dents > 0 and obj.type == "MESH" and len(obj.data.vertices) > 16:
        verts = obj.data.vertices
        strokes = []
        for _ in range(int(dents)):
            v = verts[rng.randrange(len(verts))]
            world_pt = obj.matrix_world @ v.co
            strokes.append({
                "brush": "deflate",
                "points": [(world_pt.x, world_pt.y, world_pt.z)],
                "radius": float(dent_radius) * rng.uniform(0.65, 1.35),
                "strength": float(dent_depth) * rng.uniform(0.5, 1.2),
                "falloff": "SMOOTH",
            })
        tc_sculpt_apply_strokes(obj, strokes, symmetry=None)
    return obj


def tc_geo_add_decal_patch(name, location, normal=(0, 0, 1), size=(0.15, 0.15), material=None, offset=0.0015):
    """Floating 1.5mm mesh decal patch for bolts, markings, vents, and wear decals."""
    from mathutils import Vector as _Vec
    n = _Vec(normal).normalized()
    pos = _Vec(location) + n * float(offset)
    rot = n.to_track_quat("Z", "Y").to_euler()
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=pos, rotation=rot)
    decal = bpy.context.active_object
    decal.name = name
    decal.scale = (float(size[0]), float(size[1]), 1.0)
    bpy.ops.object.transform_apply(scale=True)
    if material is not None:
        decal.data.materials.append(material)
    return decal
`;
}
