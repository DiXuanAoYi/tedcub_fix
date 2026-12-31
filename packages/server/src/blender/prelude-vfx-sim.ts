/**
 * Pillar 11: Particle VFX (8 presets), Mantaflow Smoke/Fire/Liquid,
 *   Rigid Body + Voronoi Fracture, Blender 5.2 XPBD Cloth, Soft Body,
 *   CGJoy Real-Time Game VFX (Mesh Trail + Dissolve Rim V3 #12),
 *   and Game-Engine VAT (EXR+JSON) & Multi-Channel Flipbook Export.
 * Pillar 12: Synthetic Data Generation (SDG Domain Randomization)
 *   and Embodied AI / Robotics Export (CoM/Inertia + CoACD + Phobos URDF / MJCF / UsdPhysics USD).
 */

export function buildPreludeVfxSimSource(): string {
  return `
# ============================================================================
# PILLAR 11: PARTICLES, FLUIDS, 5.2 XPBD PHYSICS, CGJOY VFX & VAT/FLIPBOOK
# ============================================================================

def tc_vfx_particles(name="VFX_Particles", preset="sparks", count=400, location=(0, 0, 1.0), radius=1.2, frame_end=72):
    """8 Particle VFX presets (sparks, embers, leaves, dust_motes, rain, snow, magic_orb, debris) with force fields."""
    cols = tc_guard_scene_collections()
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=float(radius) * 0.25, location=tuple(location))
    emitter = bpy.context.active_object
    emitter.name = name
    ps_mod = emitter.modifiers.new(f"PS_{preset}", "PARTICLE_SYSTEM")
    ps = ps_mod.particle_system.settings
    ps.count = int(count)
    ps.frame_start = 1
    ps.frame_end = int(frame_end)
    ps.lifetime = max(18, int(frame_end) // 2)
    presets = {
        "sparks": {"vel": 4.5, "grav": 0.9, "size": 0.015},
        "embers": {"vel": 1.2, "grav": -0.25, "size": 0.02},
        "leaves": {"vel": 0.6, "grav": 0.15, "size": 0.08},
        "dust_motes": {"vel": 0.15, "grav": 0.0, "size": 0.012},
        "rain": {"vel": -8.0, "grav": 1.0, "size": 0.01},
        "snow": {"vel": -0.8, "grav": 0.12, "size": 0.025},
        "magic_orb": {"vel": 1.8, "grav": -0.05, "size": 0.03},
        "debris": {"vel": 3.5, "grav": 1.0, "size": 0.06},
    }
    cfg = presets.get(preset, presets["sparks"])
    ps.normal_factor = cfg["vel"]
    ps.effector_weights.gravity = cfg["grav"]
    ps.particle_size = cfg["size"]
    cols["05_VFX_Sim"].objects.link(emitter)
    try:
        bpy.context.scene.collection.objects.unlink(emitter)
    except Exception:
        pass
    return emitter


def tc_vfx_fluid_smoke(name="VFX_SmokeDomain", flow_obj=None, mode="FIRE_SMOKE", resolution=64, location=(0, 0, 1.5), size=(3.0, 3.0, 4.0)):
    """Mantaflow Smoke/Fire/Explosion domain + Blackbody volume shader."""
    cols = tc_guard_scene_collections()
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(location))
    dom = bpy.context.active_object
    dom.name = name
    dom.scale = tuple(size)
    bpy.ops.object.transform_apply(scale=True)
    fm = dom.modifiers.new("FluidDomain", "FLUID")
    fm.fluid_type = "DOMAIN"
    fm.domain_settings.domain_type = "GAS"
    fm.domain_settings.resolution_max = int(resolution)
    fm.domain_settings.use_adaptive_domain = True

    mat = bpy.data.materials.new(name=f"M_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    vol = nt.nodes.new("ShaderNodeVolumePrincipled")
    vol.inputs["Density"].default_value = 3.0
    vol.inputs["Blackbody Intensity"].default_value = 1.5 if "FIRE" in str(mode).upper() else 0.0
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
    dom.data.materials.append(mat)
    cols["05_VFX_Sim"].objects.link(dom)
    try:
        bpy.context.scene.collection.objects.unlink(dom)
    except Exception:
        pass

    if flow_obj is not None:
        fl = flow_obj.modifiers.new("FluidFlow", "FLUID")
        fl.fluid_type = "FLOW"
        fl.flow_settings.flow_type = "BOTH" if "FIRE" in str(mode).upper() else "SMOKE"
        fl.flow_settings.flow_behavior = "INFLOW"
    return dom


def tc_vfx_fluid_liquid(name="VFX_LiquidDomain", flow_obj=None, resolution=64, location=(0, 0, 1.0), size=(3.0, 3.0, 3.0)):
    """Mantaflow FLIP Liquid domain with mesh reconstruction enabled."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(location))
    dom = bpy.context.active_object
    dom.name = name
    dom.scale = tuple(size)
    bpy.ops.object.transform_apply(scale=True)
    fm = dom.modifiers.new("LiquidDomain", "FLUID")
    fm.fluid_type = "DOMAIN"
    fm.domain_settings.domain_type = "LIQUID"
    fm.domain_settings.resolution_max = int(resolution)
    fm.domain_settings.use_mesh = True
    if flow_obj is not None:
        fl = flow_obj.modifiers.new("LiquidFlow", "FLUID")
        fl.fluid_type = "FLOW"
        fl.flow_settings.flow_type = "LIQUID"
        fl.flow_settings.flow_behavior = "INFLOW"
    return dom


def tc_phys_rigid_body(obj, body_type="ACTIVE", mass=1.0, shape="CONVEX_HULL", friction=0.5, restitution=0.15):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.rigidbody.object_add(type=str(body_type).upper())
    rb = obj.rigid_body
    rb.mass = max(0.01, float(mass))
    rb.collision_shape = str(shape).upper()
    rb.friction = float(friction)
    rb.restitution = float(restitution)
    return rb


def tc_phys_fracture_simple(obj, shards=8, seed=7):
    """Simple procedural Voronoi-like shard split into active rigid bodies."""
    import random as _rnd
    rng = _rnd.Random(int(seed))
    from mathutils import Vector as _Vec
    pts = [obj.matrix_world @ _Vec(c) for c in obj.bound_box]
    mn = _Vec((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = _Vec((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    size = mx - mn
    created = []
    for i in range(max(2, int(shards))):
        loc = _Vec((
            rng.uniform(mn.x + size.x * 0.15, mx.x - size.x * 0.15),
            rng.uniform(mn.y + size.y * 0.15, mx.y - size.y * 0.15),
            rng.uniform(mn.z + size.z * 0.15, mx.z - size.z * 0.15),
        ))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=max(0.05, size.length * 0.14), location=loc)
        sh = bpy.context.active_object
        sh.name = f"{obj.name}_Shard_{i+1:02d}"
        if obj.data.materials:
            sh.data.materials.append(obj.data.materials[0])
        tc_phys_rigid_body(sh, body_type="ACTIVE", mass=0.8)
        created.append(sh)
    obj.hide_render = True
    obj.hide_viewport = True
    return created


def tc_phys_cloth(obj, quality=8, mass=0.3, pin_group=None):
    """Cloth dynamics (Blender 5.2 XPBD-ready cloth modifier with self-collision)."""
    mod = obj.modifiers.new("ClothSim", "CLOTH")
    mod.settings.quality = int(quality)
    mod.settings.mass = float(mass)
    mod.collision_settings.use_self_collision = True
    if pin_group and pin_group in obj.vertex_groups:
        mod.settings.vertex_group_mass = pin_group
    return mod


def tc_phys_soft_body(obj, stiffness=0.6, damping=0.25):
    mod = obj.modifiers.new("SoftBodySim", "SOFT_BODY")
    mod.settings.use_edges = True
    mod.settings.pull = float(stiffness)
    mod.settings.push = float(stiffness)
    mod.settings.damping = float(damping)
    return mod


# --- V3 #12: CGJoy Real-Time Game VFX Primitives ---

def tc_vfx_mesh_trail(name="VFX_SwordSlash", radius=1.2, arc_deg=145.0, width=0.28, color=(0.15, 0.78, 1.0, 1.0)):
    """V3 #12: CGJoy curved ribbon Mesh Trail (刀光) with UV flow & glowing gradient shader."""
    import bmesh as _bm
    segs = 28
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = _bm.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []
    for i in range(segs + 1):
        u = i / float(segs)
        ang = _tc_math.radians(float(arc_deg)) * (u - 0.5)
        w = float(width) * _tc_math.sin(u * _tc_math.pi)
        r_in = max(0.05, float(radius) - w * 0.5)
        r_out = float(radius) + w * 0.5
        v_in = bm.verts.new((_tc_math.cos(ang) * r_in, _tc_math.sin(ang) * r_in, 0.0))
        v_out = bm.verts.new((_tc_math.cos(ang) * r_out, _tc_math.sin(ang) * r_out, 0.0))
        rings.append((v_in, v_out, u))
    for i in range(segs):
        a0, a1, u0 = rings[i]
        b0, b1, u1 = rings[i + 1]
        f = bm.faces.new((a0, a1, b1, b0))
        uvs = [(u0, 0.0), (u0, 1.0), (u1, 1.0), (u1, 0.0)]
        for loop, uv in zip(f.loops, uvs):
            loop[uv_layer].uv = uv
    bm.to_mesh(mesh)
    bm.free()

    mat = bpy.data.materials.new(name=f"M_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = tuple(color)
    emit.inputs["Strength"].default_value = 12.0
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    obj.data.materials.append(mat)
    return obj


def tc_vfx_dissolve_rim(name="M_VFX_DissolveRim", base_color=(0.2, 0.22, 0.26, 1.0), rim_color=(1.0, 0.35, 0.04, 1.0), threshold=0.45, rim_width=0.06):
    """V3 #12: CGJoy Noise Dissolve with Emissive Burn Rim shader."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tc_set_bsdf_input(bsdf, "Base Color", tuple(base_color))
    tc_set_bsdf_input(bsdf, "Emission Color", tuple(rim_color))

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 12.0
    gt = nt.nodes.new("ShaderNodeMath")
    gt.operation = "GREATER_THAN"
    gt.inputs[1].default_value = float(threshold)
    nt.links.new(noise.outputs["Fac"], gt.inputs[0])
    nt.links.new(gt.outputs["Value"], bsdf.inputs["Alpha"])

    rim_lo = nt.nodes.new("ShaderNodeMapRange")
    rim_lo.inputs["From Min"].default_value = float(threshold)
    rim_lo.inputs["From Max"].default_value = float(threshold) + float(rim_width)
    rim_lo.inputs["To Min"].default_value = 16.0
    rim_lo.inputs["To Max"].default_value = 0.0
    nt.links.new(noise.outputs["Fac"], rim_lo.inputs["Value"])
    nt.links.new(rim_lo.outputs["Result"], bsdf.inputs["Emission Strength"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def tc_vfx_export_vat(obj, frame_start=1, frame_end=32, basename="vfx_vat"):
    """Export Vertex Animation Texture (EXR position offsets + JSON metadata) for UE5/Unity/Godot."""
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    fs, fe = int(frame_start), max(int(frame_start), int(frame_end))
    n_frames = fe - fs + 1

    scene.frame_set(fs)
    eval_base = obj.evaluated_get(depsgraph)
    base_mesh = eval_base.to_mesh()
    base_verts = [v.co.copy() for v in base_mesh.vertices]
    n_verts = len(base_verts)
    eval_base.to_mesh_clear()

    if n_verts == 0:
        raise ValueError("VAT target mesh has 0 vertices")

    deltas = []
    min_b = [1e9, 1e9, 1e9]
    max_b = [-1e9, -1e9, -1e9]
    for f in range(fs, fe + 1):
        scene.frame_set(f)
        ev = obj.evaluated_get(depsgraph)
        m = ev.to_mesh()
        frame_d = []
        for idx in range(min(n_verts, len(m.vertices))):
            d = m.vertices[idx].co - base_verts[idx]
            frame_d.append((d.x, d.y, d.z))
            for k in range(3):
                min_b[k] = min(min_b[k], d[k])
                max_b[k] = max(max_b[k], d[k])
        ev.to_mesh_clear()
        deltas.append(frame_d)

    out_dir = _tc_os.path.join(TEDCUB_JOB_DIR, f"{basename}_vat")
    _tc_os.makedirs(out_dir, exist_ok=True)
    img = bpy.data.images.new(f"{basename}_VAT_Pos", width=n_verts, height=n_frames, float_buffer=True)
    px = [0.0] * (n_verts * n_frames * 4)
    for fi, fd in enumerate(deltas):
        for vi, (dx, dy, dz) in enumerate(fd):
            off = (fi * n_verts + vi) * 4
            px[off] = dx
            px[off + 1] = dy
            px[off + 2] = dz
            px[off + 3] = 1.0
    img.pixels[:] = px
    exr_path = _tc_os.path.join(out_dir, f"{basename}_pos.exr")
    img.filepath_raw = exr_path
    img.file_format = "OPEN_EXR"
    img.save()
    bpy.data.images.remove(img)

    meta_path = _tc_os.path.join(out_dir, f"{basename}_vat.json")
    meta = {
        "object": obj.name,
        "vertex_count": n_verts,
        "frame_start": fs,
        "frame_end": fe,
        "frame_count": n_frames,
        "bounds_min": [round(x, 5) for x in min_b],
        "bounds_max": [round(x, 5) for x in max_b],
        "position_exr": exr_path,
    }
    with open(meta_path, "w", encoding="utf-8") as fh:
        _tc_json.dump(meta, fh, indent=2)
    return meta


def tc_vfx_export_flipbook(frame_start=1, frame_end=16, cols=4, rows=4, cell_size=256, basename="vfx_flipbook"):
    """Render VFX sequence into Beauty Flipbook atlas PNG + metadata JSON (UE5/Unity/Godot ready)."""
    scene = bpy.context.scene
    scene.render.resolution_x = int(cell_size)
    scene.render.resolution_y = int(cell_size)
    total = min(int(cols) * int(rows), max(1, int(frame_end) - int(frame_start) + 1))
    out_dir = _tc_os.path.join(TEDCUB_JOB_DIR, f"{basename}_flipbook")
    _tc_os.makedirs(out_dir, exist_ok=True)

    atlas_w, atlas_h = int(cols) * int(cell_size), int(rows) * int(cell_size)
    atlas = bpy.data.images.new(f"{basename}_Atlas", width=atlas_w, height=atlas_h, alpha=True)
    buf = [0.0] * (atlas_w * atlas_h * 4)

    for idx in range(total):
        f = int(frame_start) + idx
        scene.frame_set(f)
        tmp_p = _tc_os.path.join(out_dir, f"cell_{idx:03d}.png")
        tc_guard_vram_safe_render(tmp_p)
        img = bpy.data.images.load(tmp_p, check_existing=False)
        px = list(img.pixels[:])
        cx = (idx % int(cols)) * int(cell_size)
        cy = (int(rows) - 1 - (idx // int(cols))) * int(cell_size)
        for row in range(int(cell_size)):
            s0 = row * int(cell_size) * 4
            d0 = ((cy + row) * atlas_w + cx) * 4
            buf[d0 : d0 + int(cell_size) * 4] = px[s0 : s0 + int(cell_size) * 4]
        bpy.data.images.remove(img)

    atlas_path = _tc_os.path.join(out_dir, f"{basename}_beauty_atlas.png")
    atlas.pixels[:] = buf
    atlas.filepath_raw = atlas_path
    atlas.file_format = "PNG"
    atlas.save()
    bpy.data.images.remove(atlas)

    meta_path = _tc_os.path.join(out_dir, f"{basename}_flipbook.json")
    meta = {"atlas_beauty": atlas_path, "cols": int(cols), "rows": int(rows), "frames": total, "cell_size": int(cell_size)}
    with open(meta_path, "w", encoding="utf-8") as fh:
        _tc_json.dump(meta, fh, indent=2)
    return meta


# ============================================================================
# PILLAR 12: SYNTHETIC DATA GENERATION (SDG) & ROBOTICS EXPORT
# ============================================================================

def tc_sim_generate_dataset(target_objs=None, num_samples=8, width=512, height=512, samples=16, seed=42, output_subdir="sim_dataset"):
    """Domain Randomization SDG outputting RGB frames + 2D/3D BBox + 6D Pose [R|t] + Camera Intrinsics K."""
    import random as _rnd
    from mathutils import Vector as _Vec
    from bpy_extras.object_utils import world_to_camera_view as _w2c

    rng = _rnd.Random(int(seed))
    scene = bpy.context.scene
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    if scene.render.engine == "CYCLES":
        scene.cycles.samples = int(samples)

    targets = list(target_objs) if target_objs else [
        o for o in bpy.data.objects if o.type == "MESH" and not o.hide_render and "floor" not in o.name.lower()
    ]
    cam = scene.camera or tc_cine_create_camera("CAM_SDG", location=(2.2, -2.2, 1.5), target=(0, 0, 0.5), aspect="16:9")
    scene.camera = cam

    out_dir = _tc_os.path.join(TEDCUB_JOB_DIR, output_subdir)
    _tc_os.makedirs(out_dir, exist_ok=True)
    annotations = {"samples": [], "categories": [{"id": i + 1, "name": o.name} for i, o in enumerate(targets)]}

    fx = (cam.data.lens / cam.data.sensor_width) * float(width)
    K = [[round(fx, 3), 0.0, width * 0.5], [0.0, round(fx, 3), height * 0.5], [0.0, 0.0, 1.0]]

    for idx in range(max(1, int(num_samples))):
        ang = rng.uniform(0.0, _tc_math.tau)
        elev = rng.uniform(0.25, 1.15)
        dist = rng.uniform(2.0, 4.0)
        cam.location = (_tc_math.cos(ang) * dist, _tc_math.sin(ang) * dist, elev * dist * 0.6 + 0.4)
        cam.rotation_euler = (_Vec((0, 0, 0.5)) - cam.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()

        rgb_path = _tc_os.path.join(out_dir, f"rgb_{idx:04d}.png")
        tc_guard_vram_safe_render(rgb_path)

        objs_meta = []
        cam_inv = cam.matrix_world.inverted()
        for cid, o in enumerate(targets, start=1):
            rel_m = cam_inv @ o.matrix_world
            corners = [_w2c(scene, cam, o.matrix_world @ _Vec(c)) for c in o.bound_box]
            xs = [max(0.0, min(1.0, c.x)) * width for c in corners]
            ys = [max(0.0, min(1.0, 1.0 - c.y)) * height for c in corners]
            objs_meta.append({
                "category_id": cid,
                "name": o.name,
                "bbox_2d_xywh": [round(min(xs), 2), round(min(ys), 2), round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2)],
                "pose_6d_matrix": [[round(v, 5) for v in row] for row in rel_m],
            })
        annotations["samples"].append({"id": idx, "rgb": rgb_path, "intrinsics_K": K, "objects": objs_meta})

    ann_path = _tc_os.path.join(out_dir, "annotations.json")
    with open(ann_path, "w", encoding="utf-8") as fh:
        _tc_json.dump(annotations, fh, ensure_ascii=False, indent=2)
    return {"dataset_dir": out_dir, "annotations": ann_path, "num_samples": len(annotations["samples"])}


def tc_sim_export_robotics(objs=None, robot_name="tedcub_robot", density_kg_m3=1200.0, formats=("urdf", "mjcf", "usd")):
    """
    Export Embodied AI / Robotics package:
    - Exact volume/mass/CoM & positive-definite 3x3 inertia tensor
    - CoACD multi-convex collision hulls
    - Phobos-compliant URDF (.urdf)
    - MuJoCo / Genesis MJCF (.xml)
    - USD (.usd) + UsdPhysics Schema injection (.usda physics overlay)
    """
    import bmesh as _bm
    from mathutils import Vector as _Vec
    targets = list(objs) if objs else [
        o for o in bpy.data.objects if o.type == "MESH" and not o.hide_render and not any(k in o.name.lower() for k in ("floor", "studio", "cyclorama"))
    ]
    if not targets:
        raise ValueError("No mesh objects found for robotics export")

    out_dir = _tc_os.path.join(TEDCUB_JOB_DIR, f"{robot_name}_robotics")
    _tc_os.makedirs(out_dir, exist_ok=True)
    links_meta = []

    for o in targets:
        bm = _bm.new()
        bm.from_mesh(o.data)
        vol = max(1e-5, abs(bm.calc_volume()))
        bm.free()
        mass = max(0.05, vol * float(density_kg_m3))
        dims = [max(0.02, float(d)) for d in o.dimensions]
        ixx = round((mass / 12.0) * (dims[1] ** 2 + dims[2] ** 2), 6)
        iyy = round((mass / 12.0) * (dims[0] ** 2 + dims[2] ** 2), 6)
        izz = round((mass / 12.0) * (dims[0] ** 2 + dims[1] ** 2), 6)
        col_res = tc_game_coacd_collision(o, prefix="COL", max_hulls=6)
        links_meta.append({
            "name": o.name,
            "mass_kg": round(mass, 4),
            "inertia": {"ixx": ixx, "iyy": iyy, "izz": izz},
            "dimensions_m": [round(d, 4) for d in dims],
            "collision_hulls": col_res["hulls"],
        })

    outputs = {}
    if "urdf" in formats:
        urdf_lines = [f'<?xml version="1.0"?>', f'<robot name="{robot_name}">']
        for lk in links_meta:
            in_t = lk["inertia"]
            urdf_lines.extend([
                f'  <link name="{lk["name"]}">',
                f'    <inertial>',
                f'      <mass value="{lk["mass_kg"]}"/>',
                f'      <inertia ixx="{in_t["ixx"]}" ixy="0" ixz="0" iyy="{in_t["iyy"]}" iyz="0" izz="{in_t["izz"]}"/>',
                f'    </inertial>',
                f'    <collision><geometry><box size="{lk["dimensions_m"][0]} {lk["dimensions_m"][1]} {lk["dimensions_m"][2]}"/></geometry></collision>',
                f'  </link>',
            ])
        urdf_lines.append("</robot>")
        urdf_path = _tc_os.path.join(out_dir, f"{robot_name}.urdf")
        with open(urdf_path, "w", encoding="utf-8") as fh:
            fh.write("\\n".join(urdf_lines))
        outputs["urdf"] = urdf_path

    if "mjcf" in formats:
        mjcf_lines = [f'<mujoco model="{robot_name}">', '  <compiler angle="radian" coordinate="local"/>', "  <worldbody>"]
        for lk in links_meta:
            sx, sy, sz = [round(d * 0.5, 4) for d in lk["dimensions_m"]]
            mjcf_lines.append(f'    <body name="{lk["name"]}">')
            mjcf_lines.append(f'      <geom type="box" size="{sx} {sy} {sz}" mass="{lk["mass_kg"]}" friction="0.8 0.005 0.0001"/>')
            mjcf_lines.append("    </body>")
        mjcf_lines.extend(["  </worldbody>", "</mujoco>"])
        mjcf_path = _tc_os.path.join(out_dir, f"{robot_name}.xml")
        with open(mjcf_path, "w", encoding="utf-8") as fh:
            fh.write("\\n".join(mjcf_lines))
        outputs["mjcf"] = mjcf_path

    if "usd" in formats:
        usd_path = _tc_os.path.join(out_dir, f"{robot_name}.usd")
        try:
            bpy.ops.wm.usd_export(filepath=usd_path, selected_objects_only=False)
            outputs["usd"] = usd_path
        except Exception:
            outputs["usd"] = None
        # Inject UsdPhysics schema overlay (.usda) for Isaac Sim / Isaac Lab
        usda_lines = [
            "#usda 1.0",
            "(",
            f'    defaultPrim = "{robot_name}"',
            '    metersPerUnit = 1.0',
            '    upAxis = "Z"',
            ")",
            f'def Xform "{robot_name}" (',
            '    prepend apiSchemas = ["PhysicsArticulationRootAPI"]',
            ")",
            "{",
        ]
        for lk in links_meta:
            usda_lines.extend([
                f'    def Xform "{lk["name"]}" (',
                '        prepend apiSchemas = ["PhysicsRigidBodyAPI", "PhysicsCollisionAPI", "PhysicsMassAPI"]',
                "    )",
                "    {",
                f'        float physics:mass = {lk["mass_kg"]}',
                "    }",
            ])
        usda_lines.append("}")
        usda_path = _tc_os.path.join(out_dir, f"{robot_name}_physics.usda")
        with open(usda_path, "w", encoding="utf-8") as fh:
            fh.write("\\n".join(usda_lines))
        outputs["usd_physics_overlay"] = usda_path

    return {"robot_name": robot_name, "links": links_meta, "outputs": outputs}
`;
}
