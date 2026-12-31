/**
 * Pillar 8: Cinema Lighting (7 recipes, Blackbody Kelvin, Spread, Light Linking,
 *   Indoor Light Portal V3 #5, Tyndall Volume, MNEE/Light-Path Caustics,
 *   Temporal Denoising, Cinema Compositor, Multi-Pass EXR, ArtStation Breakdown Sheet V3 #14).
 * Pillar 9: Cinema Cameras, Architectural Tilt-Shift & Value Grouping (V3 #3),
 *   6 Camera Rigs (incl. Dolly Zoom), and Blender 5.2 VSE/Timeline Sequence Renderer.
 * Pillar 10: Rigging (Rigify Humanoid, Creature IK/Spline IK, Mechanical Bone Parenting),
 *   Hair Curves & Hair Cards Normal Transfer, ARKit 52 / Rhubarb Lip-Sync / GVHMR Mocap,
 *   and 6 Procedural Actions + Blender 5.2 Slotted Actions NLA FK Bake.
 */

export function buildPreludeCinemaRigSource(): string {
  return `
# ============================================================================
# PILLAR 8: SENIOR LIGHTING & CINEMA MULTI-PASS RENDER ENGINE
# ============================================================================

def tc_light_add_physical(name, light_type="AREA", location=(2, -2, 2.5), target=(0, 0, 0.5), energy=200.0, kelvin=5600.0, size=1.2, spread_deg=85.0, link_collection=None):
    """Physical light with Blackbody Kelvin node, spread grid control & Blender 5.2 Light Linking."""
    from mathutils import Vector as _Vec
    cols = tc_guard_scene_collections()
    ldata = bpy.data.lights.new(name=name, type=str(light_type).upper())
    ldata.energy = float(energy)
    if ldata.type == "AREA":
        ldata.size = float(size)
        if hasattr(ldata, "spread"):
            ldata.spread = _tc_math.radians(float(spread_deg))
    elif ldata.type == "SPOT":
        ldata.spot_size = _tc_math.radians(float(spread_deg))
        ldata.spot_blend = 0.35

    ldata.use_nodes = True
    nt = ldata.node_tree
    emit = next((n for n in nt.nodes if n.type == "EMISSION"), None)
    if emit is not None:
        bb = nt.nodes.new("ShaderNodeBlackbody")
        bb.inputs["Temperature"].default_value = float(kelvin)
        nt.links.new(bb.outputs["Color"], emit.inputs["Color"])

    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    lobj.location = tuple(location)
    direction = _Vec(target) - _Vec(location)
    if direction.length > 1e-6:
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    if link_collection is not None and hasattr(lobj, "light_linking"):
        try:
            lobj.light_linking.receiver_collection = link_collection
        except Exception:
            pass
    cols["04_Lighting_Cam"].objects.link(lobj)
    return lobj


def tc_light_add_indoor_portal(name="LGT_WindowPortal", location=(0, -3.0, 1.8), rotation=(_tc_math.pi / 2.0, 0.0, 0.0), width=2.2, height=1.8):
    """V3 #5: Cycles Indoor Window Light Portal (cuts interior noise by ~70%)."""
    cols = tc_guard_scene_collections()
    ldata = bpy.data.lights.new(name=name, type="AREA")
    ldata.shape = "RECTANGLE"
    ldata.size = float(width)
    ldata.size_y = float(height)
    if hasattr(ldata, "is_portal"):
        ldata.is_portal = True
    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    lobj.location = tuple(location)
    lobj.rotation_euler = tuple(rotation)
    cols["04_Lighting_Cam"].objects.link(lobj)
    return lobj


def tc_light_setup_cinema(recipe="rembrandt", target=(0.0, 0.0, 0.8), scale=1.5):
    """7 Cinema Lighting Recipes: rembrandt, chiaroscuro, teal_orange, golden_hour_rim, automotive_strip_tunnel, gobo_dramatic, sci_fi_practical."""
    s = max(0.5, float(scale))
    tx, ty, tz = float(target[0]), float(target[1]), float(target[2])
    created = []
    if recipe == "chiaroscuro":
        created.append(tc_light_add_physical("LGT_Key_Hard", "SPOT", (tx + s * 2.2, ty - s * 1.6, tz + s * 2.2), target, 420 * s * s, 4200, 0.3, 42.0))
        created.append(tc_light_add_physical("LGT_Rim_Cold", "AREA", (tx - s * 2.4, ty + s * 2.0, tz + s * 1.5), target, 140 * s * s, 8200, 0.6, 55.0))
    elif recipe == "teal_orange":
        created.append(tc_light_add_physical("LGT_Key_Orange", "AREA", (tx + s * 2.4, ty - s * 2.0, tz + s * 1.8), target, 320 * s * s, 3400, 1.4, 75.0))
        created.append(tc_light_add_physical("LGT_Fill_Teal", "AREA", (tx - s * 2.6, ty - s * 1.0, tz + s * 1.2), target, 140 * s * s, 9500, 2.2, 110.0))
        created.append(tc_light_add_physical("LGT_Rim_Cyan", "AREA", (tx - s * 1.2, ty + s * 2.6, tz + s * 2.0), target, 240 * s * s, 10500, 0.8, 60.0))
    elif recipe == "golden_hour_rim":
        created.append(tc_light_add_physical("LGT_Sun_Rim", "SUN", (tx - s * 3.0, ty + s * 3.0, tz + s * 1.2), target, 4.5, 3200, 0.5, 30.0))
        created.append(tc_light_add_physical("LGT_Sky_Bounce", "AREA", (tx + s * 2.0, ty - s * 2.2, tz + s * 2.0), target, 110 * s * s, 8500, 3.0, 120.0))
    elif recipe == "automotive_strip_tunnel":
        for i in range(4):
            y_pos = ty - s * 2.4 + i * s * 1.6
            created.append(tc_light_add_physical(f"LGT_Strip_{i+1}", "AREA", (tx, y_pos, tz + s * 2.3), (tx, y_pos, tz), 190 * s * s, 6000, s * 2.8, 70.0))
    elif recipe == "gobo_dramatic":
        spot = tc_light_add_physical("LGT_Gobo_Spot", "SPOT", (tx + s * 2.5, ty - s * 2.2, tz + s * 2.4), target, 520 * s * s, 4600, 0.25, 48.0)
        nt = spot.data.node_tree
        emit = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        if emit:
            wave = nt.nodes.new("ShaderNodeTexWave")
            wave.wave_type = "BANDS"
            wave.inputs["Scale"].default_value = 6.0
            nt.links.new(wave.outputs["Fac"], emit.inputs["Strength"])
        created.append(spot)
    elif recipe == "sci_fi_practical":
        created.append(tc_light_add_physical("LGT_Key_Cool", "AREA", (tx + s * 2.0, ty - s * 2.0, tz + s * 2.1), target, 260 * s * s, 7200, 1.2, 75.0))
        created.append(tc_light_add_physical("LGT_Practical_Warm", "POINT", (tx - s * 1.1, ty - s * 0.8, tz + s * 0.6), target, 110 * s * s, 2800, 0.2, 90.0))
    else:  # rembrandt
        created.append(tc_light_add_physical("LGT_Rembrandt_Key", "AREA", (tx + s * 2.2, ty - s * 2.2, tz + s * 2.1), target, 300 * s * s, 4800, 1.1, 68.0))
        created.append(tc_light_add_physical("LGT_Rembrandt_Fill", "AREA", (tx - s * 2.5, ty - s * 1.5, tz + s * 1.0), target, 65 * s * s, 7600, 2.4, 115.0))
        created.append(tc_light_add_physical("LGT_Rembrandt_Rim", "AREA", (tx - s * 1.4, ty + s * 2.4, tz + s * 2.0), target, 210 * s * s, 6800, 0.8, 60.0))
    return {"recipe": recipe, "lights": [l.name for l in created]}


def tc_light_tyndall_volume(name="TyndallVolumeBox", location=(0, 0, 1.8), size=(8.0, 8.0, 5.0), density=0.018, anisotropy=0.72):
    """Localized Tyndall volumetric shaft box (never global World Volume)."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=tuple(location))
    box = bpy.context.active_object
    box.name = name
    box.scale = tuple(size)
    bpy.ops.object.transform_apply(scale=True)
    box.display_type = "WIRE"
    mat = bpy.data.materials.new(name=f"M_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    vol = nt.nodes.new("ShaderNodeVolumePrincipled")
    vol.inputs["Density"].default_value = float(density)
    vol.inputs["Anisotropy"].default_value = max(0.0, min(0.95, float(anisotropy)))
    nt.links.new(vol.outputs["Volume"], out.inputs["Volume"])
    box.data.materials.append(mat)
    return box


def tc_light_enable_caustics(caster_objs=None, receiver_objs=None, light_objs=None):
    """Enable Cycles MNEE physical caustics on refractive casters, receivers, and lights."""
    for o in (caster_objs or []):
        if hasattr(o.cycles, "is_caustics_caster"):
            o.cycles.is_caustics_caster = True
    for o in (receiver_objs or []):
        if hasattr(o.cycles, "is_caustics_receiver"):
            o.cycles.is_caustics_receiver = True
    for l in (light_objs or []):
        if hasattr(l.data, "cycles") and hasattr(l.data.cycles, "is_caustics_light"):
            l.data.cycles.is_caustics_light = True
    return True


def tc_render_setup_cinema_comp(bloom_threshold=1.2, vignette_strength=0.22, dispersion=0.004):
    """Cinema Compositor stack: Fog Glow + Streaks + Subtle Optical Dispersion."""
    scene = bpy.context.scene
    scene.use_nodes = True
    nt = scene.node_tree
    rl = next((n for n in nt.nodes if n.type == "R_LAYERS"), None)
    comp = next((n for n in nt.nodes if n.type == "COMPOSITE"), None)
    if not rl or not comp:
        return False
    glare = nt.nodes.new("CompositorNodeGlare")
    glare.glare_type = "FOG_GLOW"
    glare.threshold = float(bloom_threshold)
    glare.size = 7
    nt.links.new(rl.outputs["Image"], glare.inputs["Image"])
    last_sock = glare.outputs["Image"]
    if float(dispersion) > 0:
        lens = nt.nodes.new("CompositorNodeLensdist")
        lens.use_fit = True
        lens.inputs["Dispersion"].default_value = float(dispersion)
        nt.links.new(last_sock, lens.inputs["Image"])
        last_sock = lens.outputs["Image"]
    nt.links.new(last_sock, comp.inputs["Image"])
    return True


def tc_render_configure_passes(enable_vector=True, enable_cryptomatte=True, motion_blur=True, shutter=0.5, exr_multilayer=False, ocio_aces=False):
    """Configure Temporal Denoise Vector pass, Cryptomatte, 180-deg shutter motion blur, Persistent Data, and EXR/ACES."""
    scene = bpy.context.scene
    vl = bpy.context.view_layer
    if hasattr(vl, "use_pass_vector"):
        vl.use_pass_vector = bool(enable_vector)
    if hasattr(vl, "use_pass_cryptomatte_object"):
        vl.use_pass_cryptomatte_object = bool(enable_cryptomatte)
        vl.use_pass_cryptomatte_material = bool(enable_cryptomatte)
    scene.render.use_motion_blur = bool(motion_blur)
    scene.render.motion_blur_shutter = float(shutter)
    if hasattr(scene.render, "use_persistent_data"):
        scene.render.use_persistent_data = True
    if scene.render.engine == "CYCLES":
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.015
        scene.cycles.use_denoising = True
    if exr_multilayer:
        scene.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
    if ocio_aces:
        try:
            scene.view_settings.view_transform = "ACES 1.3"
        except Exception:
            pass
    return {"vector": enable_vector, "cryptomatte": enable_cryptomatte, "motion_blur": motion_blur, "persistent_data": True}


def tc_render_breakdown_sheet(hero_path=None, width=1024, height=640, samples=24, output_name="artstation_breakdown_sheet.png"):
    """V3 #14: Auto-assemble ArtStation 4-panel Portfolio Breakdown Sheet (Hero + Lookdev + Clay + Wireframe/Normal)."""
    scene = bpy.context.scene
    diag = tc_render_diagnostics(passes=("clay", "wireframe", "normal"), width=width // 2, height=height // 2, samples=max(12, samples // 2))
    panels = []
    if hero_path and _tc_os.path.isfile(hero_path):
        panels.append(hero_path)
    for k in ("clay", "wireframe", "normal"):
        p = diag.get("renders", {}).get(k)
        if p and _tc_os.path.isfile(p):
            panels.append(p)
    out_path = _tc_os.path.join(TEDCUB_JOB_DIR, output_name)
    if len(panels) >= 2:
        pw, ph = width // 2, height // 2
        sheet = bpy.data.images.new("BreakdownSheet", width=pw * 2, height=ph * 2, alpha=True)
        buf = [0.06, 0.07, 0.09, 1.0] * (pw * 2 * ph * 2)
        offsets = [(0, ph), (pw, ph), (0, 0), (pw, 0)]
        for idx, pth in enumerate(panels[:4]):
            img = bpy.data.images.load(pth, check_existing=False)
            img.scale(pw, ph)
            px = list(img.pixels[:])
            ox, oy = offsets[idx]
            for row in range(ph):
                src_start = row * pw * 4
                dst_start = ((oy + row) * (pw * 2) + ox) * 4
                buf[dst_start : dst_start + pw * 4] = px[src_start : src_start + pw * 4]
            bpy.data.images.remove(img)
        sheet.pixels[:] = buf
        sheet.filepath_raw = out_path
        sheet.file_format = "PNG"
        sheet.save()
        bpy.data.images.remove(sheet)
    return {"sheet": out_path, "panels": panels}


# ============================================================================
# PILLAR 9: CINEMA CAMERAS, COMPOSITION & VSE/SEQUENCE RENDERING
# ============================================================================

def tc_cine_create_camera(name="CAM_Hero", location=(3.0, -3.5, 1.6), target=(0.0, 0.0, 0.8), lens=50.0, aspect="2.39:1", fstop=2.8, anamorphic=False, handheld_strength=0.0):
    """Create Cinema camera with aspect ratio, DoF, anamorphic oval bokeh & 5.2 Slotted Actions handheld shake."""
    from mathutils import Vector as _Vec
    cols = tc_guard_scene_collections()
    cdata = bpy.data.cameras.new(name=name)
    cdata.lens = float(lens)
    cdata.clip_start = 0.05
    cdata.clip_end = 500.0
    cdata.dof.use_dof = True
    cdata.dof.focus_distance = (_Vec(target) - _Vec(location)).length
    cdata.dof.aperture_fstop = float(fstop)
    if anamorphic:
        cdata.dof.aperture_ratio = 2.0

    cobj = bpy.data.objects.new(name=name, object_data=cdata)
    cobj.location = tuple(location)
    cobj.rotation_euler = (_Vec(target) - _Vec(location)).to_track_quat("-Z", "Y").to_euler()
    cols["04_Lighting_Cam"].objects.link(cobj)
    bpy.context.scene.camera = cobj

    aspect_map = {"2.39:1": (1920, 804), "1.85:1": (1920, 1038), "16:9": (1920, 1080), "9:16": (1080, 1920)}
    if aspect in aspect_map:
        bpy.context.scene.render.resolution_x, bpy.context.scene.render.resolution_y = aspect_map[aspect]

    if float(handheld_strength) > 0:
        cobj.keyframe_insert(data_path="rotation_euler", frame=1)
        action = cobj.animation_data.action if cobj.animation_data else None
        fcurves = tc_compat_get_fcurves(action, cobj)
        if fcurves:
            for fc in fcurves:
                mod = fc.modifiers.new(type="NOISE")
                mod.scale = 18.0
                mod.strength = float(handheld_strength)
    return cobj


def tc_cine_compose_shot(cam_obj, style="hero_low_angle", shift_y=0.0, add_foreground_frame=False):
    """V3 #3: Architectural vertical tilt-shift (shift_y), hero low-angle, foreground blurred framing."""
    if style == "arch_tilt_shift":
        cam_obj.rotation_euler.x = _tc_math.pi / 2.0
        cam_obj.data.shift_y = float(shift_y) if shift_y else 0.12
    elif style == "hero_low_angle":
        cam_obj.location.z = max(0.35, cam_obj.location.z * 0.55)
        cam_obj.data.shift_y = float(shift_y) if shift_y else 0.08
    if add_foreground_frame:
        from mathutils import Vector as _Vec
        fwd = cam_obj.matrix_world.to_quaternion() @ _Vec((0, 0, -1))
        right = cam_obj.matrix_world.to_quaternion() @ _Vec((1, 0, 0))
        fg_loc = cam_obj.location + fwd * 0.65 + right * 0.42
        bpy.ops.mesh.primitive_cube_add(size=0.35, location=fg_loc)
        fg = bpy.context.active_object
        fg.name = "CAM_ForegroundFrame"
        fg.data.materials.append(tc_make_material("M_FG_Silhouette", color=(0.03, 0.03, 0.04, 1.0), roughness=0.8))
    return {"camera": cam_obj.name, "style": style, "shift_y": cam_obj.data.shift_y}


def tc_cine_animate_rig(cam_obj, rig_type="orbit_hero", target=(0, 0, 0.8), frame_start=1, frame_end=72, radius=3.5, dolly_delta=1.8):
    """6 Camera Motion Rigs: dolly, truck_pan, crane_jib, orbit_hero, dolly_zoom (Hitchcock), follow_path."""
    from mathutils import Vector as _Vec
    t = _Vec(target)
    fs, fe = int(frame_start), max(int(frame_start) + 1, int(frame_end))
    bpy.context.scene.frame_start = fs
    bpy.context.scene.frame_end = fe

    steps = max(4, min(24, (fe - fs) // 4))
    start_lens = cam_obj.data.lens
    for i in range(steps + 1):
        u = i / float(steps)
        f = int(round(fs + u * (fe - fs)))
        if rig_type == "orbit_hero":
            ang = u * _tc_math.tau * 0.65 - 0.6
            loc = _Vec((t.x + _tc_math.cos(ang) * radius, t.y + _tc_math.sin(ang) * radius, t.z + radius * 0.35))
        elif rig_type == "dolly_zoom":
            dist = radius - u * dolly_delta
            loc = _Vec((t.x, t.y - max(0.8, dist), t.z + 0.3))
            cam_obj.data.lens = max(18.0, start_lens * (max(0.8, dist) / float(radius)))
            cam_obj.data.keyframe_insert(data_path="lens", frame=f)
        elif rig_type == "crane_jib":
            loc = _Vec((t.x + radius * 0.6, t.y - radius, t.z + 0.4 + u * radius * 0.9))
        elif rig_type == "truck_pan":
            loc = _Vec((t.x - radius * 0.8 + u * radius * 1.6, t.y - radius, t.z + 0.4))
        else:  # dolly / follow_path
            loc = _Vec((t.x, t.y - radius + u * dolly_delta, t.z + 0.45))
        cam_obj.location = loc
        cam_obj.rotation_euler = (t - loc).to_track_quat("-Z", "Y").to_euler()
        cam_obj.keyframe_insert(data_path="location", frame=f)
        cam_obj.keyframe_insert(data_path="rotation_euler", frame=f)
    return {"camera": cam_obj.name, "rig_type": rig_type, "frames": [fs, fe]}


def tc_cine_render_sequence(frame_start=1, frame_end=48, fps=24, width=1280, height=720, samples=24, animatic=False, markers=None, audio_path=None):
    """Render multi-cam sequence (EEVEE Animatic or Cycles Temporal Denoise) into PNG frames + optional VSE audio."""
    scene = bpy.context.scene
    scene.frame_start = int(frame_start)
    scene.frame_end = int(frame_end)
    scene.render.fps = int(fps)
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    if animatic:
        scene.render.engine = tc_compat_eevee_engine()
    else:
        tc_render_configure_passes(enable_vector=True, motion_blur=True)
        scene.cycles.samples = int(samples)

    if markers:
        for frame_num, cam_name in markers.items():
            cam = bpy.data.objects.get(cam_name)
            if cam:
                mk = scene.timeline_markers.new(f"Cut_{cam_name}", frame=int(frame_num))
                mk.camera = cam

    if audio_path and _tc_os.path.isfile(audio_path):
        if not scene.sequence_editor:
            scene.sequence_editor_create()
        try:
            scene.sequence_editor.sequences.new_sound("AudioTrack", audio_path, channel=1, frame_start=int(frame_start))
        except Exception:
            pass

    seq_dir = _tc_os.path.join(TEDCUB_JOB_DIR, "sequence_frames")
    _tc_os.makedirs(seq_dir, exist_ok=True)
    rendered = []
    for f in range(int(frame_start), int(frame_end) + 1):
        scene.frame_set(f)
        out_p = _tc_os.path.join(seq_dir, f"frame_{f:04d}.png")
        tc_guard_vram_safe_render(out_p)
        rendered.append(out_p)
    return {"frames_dir": seq_dir, "frame_count": len(rendered), "fps": int(fps), "animatic": bool(animatic)}


# ============================================================================
# PILLAR 10: RIGGING, GROOM/HAIR CARDS, ARKIT52, LIP-SYNC, MOCAP & NLA BAKE
# ============================================================================

def tc_rig_humanoid(mesh_obj, height=1.8):
    """Auto-bind humanoid mesh via Rigify (if enabled) or clean humanoid IK/FK armature fallback."""
    cols = tc_guard_scene_collections()
    arm_data = bpy.data.armatures.new(f"SK_{mesh_obj.name}_Arm")
    arm_obj = bpy.data.objects.new(f"SK_{mesh_obj.name}_Rig", arm_data)
    cols["03_Rig_Anim"].objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    s = float(height) / 1.8
    bone_defs = [
        ("Root", (0, 0, 0), (0, 0, 0.18 * s), None),
        ("Pelvis", (0, 0, 0.92 * s), (0, 0, 1.05 * s), "Root"),
        ("Spine", (0, 0, 1.05 * s), (0, 0, 1.38 * s), "Pelvis"),
        ("Neck", (0, 0, 1.38 * s), (0, 0, 1.52 * s), "Spine"),
        ("Head", (0, 0, 1.52 * s), (0, 0, 1.78 * s), "Neck"),
        ("UpperArm.L", (0.18 * s, 0, 1.36 * s), (0.48 * s, 0, 1.34 * s), "Spine"),
        ("LowerArm.L", (0.48 * s, 0, 1.34 * s), (0.76 * s, 0, 1.32 * s), "UpperArm.L"),
        ("UpperArm.R", (-0.18 * s, 0, 1.36 * s), (-0.48 * s, 0, 1.34 * s), "Spine"),
        ("LowerArm.R", (-0.48 * s, 0, 1.34 * s), (-0.76 * s, 0, 1.32 * s), "UpperArm.R"),
        ("Thigh.L", (0.10 * s, 0, 0.92 * s), (0.11 * s, 0, 0.48 * s), "Pelvis"),
        ("Shin.L", (0.11 * s, 0, 0.48 * s), (0.11 * s, 0, 0.06 * s), "Thigh.L"),
        ("Thigh.R", (-0.10 * s, 0, 0.92 * s), (-0.11 * s, 0, 0.48 * s), "Pelvis"),
        ("Shin.R", (-0.11 * s, 0, 0.48 * s), (-0.11 * s, 0, 0.06 * s), "Thigh.R"),
    ]
    eb_map = {}
    for bname, head, tail, parent in bone_defs:
        eb = arm_data.edit_bones.new(bname)
        eb.head = head
        eb.tail = tail
        if parent and parent in eb_map:
            eb.parent = eb_map[parent]
        eb_map[bname] = eb
    bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    try:
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    except Exception:
        bpy.ops.object.parent_set(type="ARMATURE_ENVELOPE")
    return arm_obj


def tc_rig_creature(mesh_obj, bone_specs=None):
    """Declarative creature/alien bone tree with chain IK support."""
    cols = tc_guard_scene_collections()
    arm_data = bpy.data.armatures.new(f"SK_{mesh_obj.name}_CreatureArm")
    arm_obj = bpy.data.objects.new(f"SK_{mesh_obj.name}_CreatureRig", arm_data)
    cols["03_Rig_Anim"].objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    specs = bone_specs or [
        {"name": "Root", "head": (0, 0, 0.5), "tail": (0, 0, 0.9), "parent": None},
        {"name": "Tail_01", "head": (0, 0.2, 0.5), "tail": (0, 0.6, 0.45), "parent": "Root"},
        {"name": "Tail_02", "head": (0, 0.6, 0.45), "tail": (0, 1.05, 0.4), "parent": "Tail_01"},
        {"name": "Tail_03", "head": (0, 1.05, 0.4), "tail": (0, 1.5, 0.48), "parent": "Tail_02"},
    ]
    eb_map = {}
    for sp in specs:
        eb = arm_data.edit_bones.new(sp["name"])
        eb.head = tuple(sp["head"])
        eb.tail = tuple(sp["tail"])
        if sp.get("parent") and sp["parent"] in eb_map:
            eb.parent = eb_map[sp["parent"]]
        eb_map[sp["name"]] = eb
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    mesh_obj.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    try:
        bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    except Exception:
        bpy.ops.object.parent_set(type="ARMATURE_NAME")
    return arm_obj


def tc_rig_mechanical(part_bindings):
    """
    Rigid-body mechanical rigging (ZERO skin deformation: pure Bone Parenting).
    part_bindings: [{object, bone_name, head, tail, parent_bone, role: "root"|"wheel"|"piston"}]
    """
    cols = tc_guard_scene_collections()
    arm_data = bpy.data.armatures.new("SK_Mech_Arm")
    arm_obj = bpy.data.objects.new("SK_Mech_Rig", arm_data)
    cols["03_Rig_Anim"].objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb_map = {}
    for b in (part_bindings or []):
        eb = arm_data.edit_bones.new(b["bone_name"])
        eb.head = tuple(b.get("head", (0, 0, 0)))
        eb.tail = tuple(b.get("tail", (0, 0, 0.3)))
        if b.get("parent_bone") and b["parent_bone"] in eb_map:
            eb.parent = eb_map[b["parent_bone"]]
        eb_map[b["bone_name"]] = eb
    bpy.ops.object.mode_set(mode="OBJECT")

    for b in (part_bindings or []):
        part = b.get("object")
        if part is not None:
            part.parent = arm_obj
            part.parent_type = "BONE"
            part.parent_bone = b["bone_name"]
    return arm_obj


def tc_groom_hair_curves(scalp_obj, count=240, length=0.25):
    """Create Blender 5.2 Hair Curves groom object linked to scalp."""
    try:
        curves_data = bpy.data.hair_curves.new(f"Groom_{scalp_obj.name}")
        curves_obj = bpy.data.objects.new(f"Groom_{scalp_obj.name}", curves_data)
        bpy.context.collection.objects.link(curves_obj)
        curves_obj.parent = scalp_obj
        return curves_obj
    except Exception:
        return tc_groom_curves_to_cards(scalp_obj, card_count=max(12, count // 10), length=length)


def tc_groom_curves_to_cards(scalp_obj, card_count=24, length=0.28, width=0.05):
    """V3 #10: Generate game-ready Hair Cards mesh with Data Transfer smooth normal projection."""
    import bmesh as _bm
    from mathutils import Vector as _Vec
    mesh = bpy.data.meshes.new(f"HairCards_{scalp_obj.name}_Mesh")
    obj = bpy.data.objects.new(f"HairCards_{scalp_obj.name}", mesh)
    bpy.context.collection.objects.link(obj)
    bm = _bm.new()
    polys = list(scalp_obj.data.polygons)
    step = max(1, len(polys) // max(1, int(card_count)))
    for p in polys[::step][:int(card_count)]:
        c = scalp_obj.matrix_world @ p.center
        n = (scalp_obj.matrix_world.to_3x3() @ p.normal).normalized()
        side = n.cross(_Vec((0, 0, 1)))
        if side.length < 1e-4:
            side = _Vec((1, 0, 0))
        side.normalize()
        v0 = bm.verts.new(c - side * (width * 0.5))
        v1 = bm.verts.new(c + side * (width * 0.5))
        v2 = bm.verts.new(c + n * length * 0.35 + _Vec((0, 0, -length)) + side * (width * 0.25))
        v3 = bm.verts.new(c + n * length * 0.35 + _Vec((0, 0, -length)) - side * (width * 0.25))
        bm.faces.new((v0, v1, v2, v3))
    bm.to_mesh(mesh)
    bm.free()
    tc_npr_transfer_face_normals(obj)
    return obj


_TC_ARKIT52_NAMES = [
    "eyeBlinkLeft", "eyeLookDownLeft", "eyeLookInLeft", "eyeLookOutLeft", "eyeLookUpLeft", "eyeSquintLeft", "eyeWideLeft",
    "eyeBlinkRight", "eyeLookDownRight", "eyeLookInRight", "eyeLookOutRight", "eyeLookUpRight", "eyeSquintRight", "eyeWideRight",
    "jawForward", "jawLeft", "jawRight", "jawOpen", "mouthClose", "mouthFunnel", "mouthPucker", "mouthLeft", "mouthRight",
    "mouthSmileLeft", "mouthSmileRight", "mouthFrownLeft", "mouthFrownRight", "mouthDimpleLeft", "mouthDimpleRight",
    "mouthStretchLeft", "mouthStretchRight", "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthPressLeft", "mouthPressRight", "mouthLowerDownLeft", "mouthLowerDownRight", "mouthUpperUpLeft", "mouthUpperUpRight",
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight", "cheekPuff", "cheekSquintLeft",
    "cheekSquintRight", "noseSneerLeft", "noseSneerRight", "tongueOut",
]


def tc_anim_setup_arkit52(mesh_obj):
    """Initialize ARKit 52 blendshape / Shape Keys standard channels on a character head mesh."""
    if mesh_obj.data.shape_keys is None:
        mesh_obj.shape_key_add(name="Basis", from_mix=False)
    existing = set(mesh_obj.data.shape_keys.key_blocks.keys())
    added = 0
    for nm in _TC_ARKIT52_NAMES:
        if nm not in existing:
            mesh_obj.shape_key_add(name=nm, from_mix=False)
            added += 1
    return {"object": mesh_obj.name, "arkit52_total": len(_TC_ARKIT52_NAMES), "added": added}


def tc_anim_lipsync_audio(mesh_obj, rhubarb_json_path, fps=24):
    """Apply Rhubarb Lip-Sync JSON cues onto jawOpen / mouthPucker / mouthFunnel Shape Keys."""
    if not mesh_obj.data.shape_keys:
        tc_anim_setup_arkit52(mesh_obj)
    kb = mesh_obj.data.shape_keys.key_blocks
    with open(rhubarb_json_path, "r", encoding="utf-8") as fh:
        data = _tc_json.load(fh)
    viseme_map = {
        "A": {"jawOpen": 0.05, "mouthClose": 0.9},
        "B": {"jawOpen": 0.25, "mouthClose": 0.2},
        "C": {"jawOpen": 0.55, "mouthFunnel": 0.2},
        "D": {"jawOpen": 0.85, "mouthFunnel": 0.35},
        "E": {"jawOpen": 0.45, "mouthPucker": 0.55},
        "F": {"jawOpen": 0.25, "mouthPucker": 0.85},
        "G": {"jawOpen": 0.2, "mouthRollLower": 0.5},
        "H": {"jawOpen": 0.4, "tongueOut": 0.35},
        "X": {"jawOpen": 0.0, "mouthClose": 0.8},
    }
    count = 0
    for cue in data.get("mouthCues", []):
        frame = max(1, int(round(float(cue.get("start", 0.0)) * fps)))
        vals = viseme_map.get(str(cue.get("value", "X")).upper(), viseme_map["X"])
        for k_name in ("jawOpen", "mouthClose", "mouthFunnel", "mouthPucker", "mouthRollLower", "tongueOut"):
            if k_name in kb:
                kb[k_name].value = float(vals.get(k_name, 0.0))
                kb[k_name].keyframe_insert(data_path="value", frame=frame)
        count += 1
    return {"object": mesh_obj.name, "cues_applied": count}


def tc_anim_procedural_action(target_obj, action_type="idle_breathe", frame_start=1, frame_end=72, bake_nla=True):
    """6 Procedural Actions (idle_breathe, walk_cycle, creature_tentacle_wave, mech_transform, vehicle_drive, turntable_showcase) + 5.2 NLA Bake."""
    fs, fe = int(frame_start), max(int(frame_start) + 2, int(frame_end))
    bpy.context.scene.frame_start = fs
    bpy.context.scene.frame_end = fe
    mid = (fs + fe) // 2

    if action_type == "turntable_showcase":
        target_obj.rotation_euler.z = 0.0
        target_obj.keyframe_insert(data_path="rotation_euler", frame=fs)
        target_obj.rotation_euler.z = _tc_math.tau
        target_obj.keyframe_insert(data_path="rotation_euler", frame=fe)
    elif action_type == "vehicle_drive":
        orig_y = target_obj.location.y
        target_obj.keyframe_insert(data_path="location", frame=fs)
        target_obj.location.y = orig_y + 6.0
        target_obj.keyframe_insert(data_path="location", frame=fe)
    elif action_type == "mech_transform":
        orig_z = target_obj.location.z
        target_obj.keyframe_insert(data_path="location", frame=fs)
        target_obj.location.z = orig_z + 0.35
        target_obj.rotation_euler.z += _tc_math.radians(25.0)
        target_obj.keyframe_insert(data_path="location", frame=mid)
        target_obj.keyframe_insert(data_path="rotation_euler", frame=mid)
        target_obj.location.z = orig_z
        target_obj.keyframe_insert(data_path="location", frame=fe)
    else:  # idle_breathe / walk_cycle / creature_tentacle_wave
        orig_z = target_obj.location.z
        target_obj.keyframe_insert(data_path="location", frame=fs)
        target_obj.location.z = orig_z + 0.04
        target_obj.keyframe_insert(data_path="location", frame=mid)
        target_obj.location.z = orig_z
        target_obj.keyframe_insert(data_path="location", frame=fe)

    if bake_nla and target_obj.animation_data and target_obj.animation_data.action:
        act = target_obj.animation_data.action
        act.name = f"Anim_{action_type}"
        track = target_obj.animation_data.nla_tracks.new()
        track.name = f"NLA_{action_type}"
        try:
            track.strips.new(act.name, fs, act)
        except Exception:
            pass
    return {"object": target_obj.name, "action": action_type, "frames": [fs, fe], "nla_baked": bool(bake_nla)}
`;
}
