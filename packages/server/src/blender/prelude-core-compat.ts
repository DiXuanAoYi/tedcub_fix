/**
 * Pillar 0: Blender 5.2 LTS Compatibility Abstraction Layer,
 * Agent Guardrails (Checkpoint / Rollback / AABB Spatial Audit / VRAM Watchdog),
 * and Reference-First Orthographic Alignment.
 */

export function buildPreludeCoreCompatSource(): string {
  return `
# ============================================================================
# PILLAR 0: BLENDER 5.2 LTS COMPATIBILITY & AGENT GUARDRAILS
# ============================================================================

def tc_compat_blender_version():
    return tuple(bpy.app.version)


def tc_compat_eevee_engine():
    scene = bpy.context.scene
    enum_items = [it.identifier for it in scene.render.bl_rna.properties["engine"].enum_items]
    for candidate in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        if candidate in enum_items:
            return candidate
    return "CYCLES"


def tc_compat_get_fcurves(action, slot_target=None):
    """Blender 5.0+ Slotted Actions channelbag compatible fcurves accessor."""
    if action is None:
        return None
    if hasattr(action, "layers") and hasattr(action, "slots"):
        try:
            slot = None
            if slot_target is not None and hasattr(slot_target, "animation_data") and slot_target.animation_data:
                slot = getattr(slot_target.animation_data, "action_slot", None)
            if slot is None and len(action.slots) > 0:
                slot = action.slots[0]
            if slot is None:
                id_type = "OBJECT"
                if slot_target is not None and hasattr(slot_target, "id_type"):
                    id_type = slot_target.id_type
                slot = action.slots.new(id_type=id_type, name="Slot")
                if slot_target is not None and hasattr(slot_target, "animation_data") and slot_target.animation_data:
                    try:
                        slot_target.animation_data.action_slot = slot
                    except Exception:
                        pass
            if len(action.layers) == 0:
                layer = action.layers.new(name="Layer")
            else:
                layer = action.layers[0]
            if len(layer.strips) == 0:
                strip = layer.strips.new(type="KEYFRAME")
            else:
                strip = layer.strips[0]
            cbag = strip.channelbag(slot, ensure=True)
            if cbag is not None and hasattr(cbag, "fcurves"):
                return cbag.fcurves
        except Exception:
            pass
    return getattr(action, "fcurves", None)


def tc_compat_set_sculpt_brush(brush, tool_name):
    """Blender 5.2 uses brush.sculpt_brush_type; Blender 4.x used brush.sculpt_tool."""
    if brush is None:
        return False
    for attr in ("sculpt_brush_type", "sculpt_tool"):
        if hasattr(brush, attr):
            try:
                setattr(brush, attr, tool_name)
                return True
            except Exception:
                pass
    return False


def tc_compat_set_metric_scene(unit_scale=1.0, clip_start=0.05, clip_end=500.0, view_transform="AgX"):
    """Enforce Chapter 6.0 project init: Metric meters, AgX color management, safe clip planes."""
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = float(unit_scale)
    scene.unit_settings.length_unit = "METERS"
    try:
        scene.view_settings.view_transform = view_transform
    except Exception:
        try:
            scene.view_settings.view_transform = "AgX"
        except Exception:
            scene.view_settings.view_transform = "Filmic"
    if hasattr(scene.render, "use_persistent_data"):
        scene.render.use_persistent_data = True
    for cam in [o for o in bpy.data.objects if o.type == "CAMERA"]:
        cam.data.clip_start = float(clip_start)
        cam.data.clip_end = float(clip_end)
    return {
        "unit_system": scene.unit_settings.system,
        "scale_length": scene.unit_settings.scale_length,
        "view_transform": scene.view_settings.view_transform,
        "persistent_data": bool(getattr(scene.render, "use_persistent_data", False)),
    }


def tc_guard_scene_collections():
    """Create standardized Chapter 6.0 collection hierarchy."""
    names = [
        "00_Reference",
        "01_Hero_Asset",
        "02_Environment",
        "03_Rig_Anim",
        "04_Lighting_Cam",
        "05_VFX_Sim",
    ]
    cols = {}
    root = bpy.context.scene.collection
    for name in names:
        col = bpy.data.collections.get(name)
        if col is None:
            col = bpy.data.collections.new(name)
            root.children.link(col)
        cols[name] = col
    return cols


def tc_guard_save_checkpoint(stage_name="stage1_blockout"):
    safe = "".join(ch if (ch.isalnum() or ch in ("_", "-")) else "_" for ch in str(stage_name))
    ckpt_dir = _tc_os.path.join(TEDCUB_JOB_DIR, "checkpoints")
    _tc_os.makedirs(ckpt_dir, exist_ok=True)
    path = _tc_os.path.join(ckpt_dir, f"{safe}.blend")
    bpy.ops.wm.save_as_mainfile(filepath=path, copy=True)
    return path


def tc_guard_restore_checkpoint(stage_name="stage1_blockout"):
    safe = "".join(ch if (ch.isalnum() or ch in ("_", "-")) else "_" for ch in str(stage_name))
    path = _tc_os.path.join(TEDCUB_JOB_DIR, "checkpoints", f"{safe}.blend")
    if not _tc_os.path.isfile(path):
        raise FileNotFoundError(f"Checkpoint not found: {path}")
    bpy.ops.wm.open_mainfile(filepath=path)
    return path


def tc_guard_spatial_audit(objs=None, ground_z=0.0, float_tolerance=0.015, overlap_tolerance=0.005):
    """World-space AABB overlap (penetration) & floating-object audit."""
    from mathutils import Vector as _Vec
    targets = list(objs) if objs is not None else [o for o in bpy.data.objects if o.type == "MESH" and not o.hide_render]
    boxes = []
    floating = []
    sunk = []
    for o in targets:
        lname = o.name.lower()
        if any(k in lname for k in ("floor", "ground", "cyclorama", "backdrop", "terrain", "studio", "plinth")):
            continue
        pts = [o.matrix_world @ _Vec(c) for c in o.bound_box]
        mn = _Vec((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        mx = _Vec((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        boxes.append((o.name, mn, mx))
        if mn.z > ground_z + float_tolerance:
            floating.append({"object": o.name, "gap_m": round(mn.z - ground_z, 4)})
        elif mn.z < ground_z - 0.05:
            sunk.append({"object": o.name, "depth_m": round(ground_z - mn.z, 4)})
    overlaps = []
    for i in range(len(boxes)):
        n1, mn1, mx1 = boxes[i]
        for j in range(i + 1, len(boxes)):
            n2, mn2, mx2 = boxes[j]
            ox = min(mx1.x, mx2.x) - max(mn1.x, mn2.x)
            oy = min(mx1.y, mx2.y) - max(mn1.y, mn2.y)
            oz = min(mx1.z, mx2.z) - max(mn1.z, mn2.z)
            if ox > overlap_tolerance and oy > overlap_tolerance and oz > overlap_tolerance:
                vol = ox * oy * oz
                overlaps.append({
                    "a": n1,
                    "b": n2,
                    "overlap_dims_m": [round(ox, 4), round(oy, 4), round(oz, 4)],
                    "overlap_volume_m3": round(vol, 6),
                })
    return {
        "checked_objects": len(boxes),
        "ground_z": float(ground_z),
        "floating": floating,
        "sunk": sunk,
        "overlaps": overlaps[:32],
        "ok": len(floating) == 0 and len(sunk) == 0,
    }


def tc_guard_vram_safe_render(filepath, fallback_scale=0.65):
    """Render with automatic CUDA/OPTIX -> CPU + resolution fallback on OOM."""
    scene = bpy.context.scene
    scene.render.filepath = filepath
    try:
        bpy.ops.render.render(write_still=True)
        return {"ok": True, "path": filepath, "fallback": None}
    except Exception as exc:
        err_str = str(exc).lower()
        if scene.render.engine == "CYCLES" and ("memory" in err_str or "cuda" in err_str or "optix" in err_str or "oom" in err_str):
            scene.cycles.device = "CPU"
            scene.render.resolution_x = max(256, int(scene.render.resolution_x * fallback_scale))
            scene.render.resolution_y = max(256, int(scene.render.resolution_y * fallback_scale))
            bpy.ops.render.render(write_still=True)
            return {"ok": True, "path": filepath, "fallback": "CPU_DOWNSCALED"}
        raise


def tc_env_mount_reference(image_path, view="FRONT", size=2.0, location=(0.0, 0.0, 1.0), opacity=0.45):
    """V3 #4: Mount orthographic concept/3-view reference image in 00_Reference (excluded from render)."""
    cols = tc_guard_scene_collections()
    rot_map = {
        "FRONT": (_tc_math.pi / 2.0, 0.0, 0.0),
        "BACK": (_tc_math.pi / 2.0, 0.0, _tc_math.pi),
        "RIGHT": (_tc_math.pi / 2.0, 0.0, _tc_math.pi / 2.0),
        "LEFT": (_tc_math.pi / 2.0, 0.0, -_tc_math.pi / 2.0),
        "TOP": (0.0, 0.0, 0.0),
    }
    rot = rot_map.get(str(view).upper(), rot_map["FRONT"])
    empty = bpy.data.objects.new(f"REF_{str(view).upper()}", None)
    empty.empty_display_type = "IMAGE"
    empty.empty_display_size = float(size)
    empty.location = tuple(location)
    empty.rotation_euler = rot
    empty.hide_render = True
    if image_path and _tc_os.path.isfile(image_path):
        try:
            empty.data = bpy.data.images.load(image_path, check_existing=True)
            empty.use_empty_image_alpha = True
            empty.color = (1.0, 1.0, 1.0, float(opacity))
        except Exception:
            pass
    cols["00_Reference"].objects.link(empty)
    return empty
`;
}
