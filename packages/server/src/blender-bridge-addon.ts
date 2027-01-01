/**
 * Self-contained Python sources for Tedcub's Blender AI Studio:
 * 1. Mode C: `tedcub_blender_bridge.py` (Blender 4.x / 5.x live viewport bridge add-on)
 * 2. Mode A: `tedcub_helpers` prelude injected into headless `bpy` jobs
 * 3. Built-in procedural presets (zero external API dependencies)
 */

import { buildPreludeCoreCompatSource } from "./blender/prelude-core-compat.js";
import { buildPreludeSculptGeoSource } from "./blender/prelude-sculpt-geo.js";
import { buildPreludeMaterialsEnvSource } from "./blender/prelude-materials-env.js";
import { buildPreludeGamePipelineSource } from "./blender/prelude-game-pipeline.js";
import { buildPreludeCinemaRigSource } from "./blender/prelude-cinema-rig.js";
import { buildPreludeVfxSimSource } from "./blender/prelude-vfx-sim.js";
import { buildPreludeAssetQaSource } from "./blender/prelude-asset-qa.js";
import { buildPreludeAiCleanupProbeSource } from "./blender/prelude-ai-cleanup-probe.js";
import { buildPreludeGeoNodesSource } from "./blender/prelude-geonodes.js";

export const BLENDER_BRIDGE_ADDON_FILENAME = "tedcub_blender_bridge.py";
export const DEFAULT_BLENDER_LIVE_PORT = 9876;

export type BlenderPresetId =
  | "product_studio"
  | "mech_part"
  | "arch_room"
  | "turntable_preview";

export type BlenderLightingPresetId =
  | "ecommerce_white"
  | "dark_rim"
  | "apple_soft"
  | "neon_cyber"
  | "arch_daylight"
  | "miniature_warm";

export type BlenderMaterialPresetId =
  | "brushed_aluminum"
  | "anodized_black"
  | "matte_ceramic"
  | "clear_glass"
  | "frosted_acrylic"
  | "warm_brass"
  | "soft_plastic"
  | "oak_wood"
  | "polished_marble"
  | "car_paint";

export interface BlenderLightingPresetMeta {
  id: BlenderLightingPresetId;
  label: string;
  labelEn: string;
  description: string;
}

export interface BlenderMaterialPresetMeta {
  id: BlenderMaterialPresetId;
  label: string;
  labelEn: string;
  color: [number, number, number];
  metallic: number;
  roughness: number;
}

export const BLENDER_LIGHTING_PRESETS: BlenderLightingPresetMeta[] = [
  { id: "ecommerce_white", label: "白底电商", labelEn: "E-commerce White", description: "纯净高调白底棚拍，柔和均匀阴影" },
  { id: "dark_rim", label: "暗调轮廓光", labelEn: "Dark Rim", description: "暗黑背景 + 强轮廓逆光，突出工业质感" },
  { id: "apple_soft", label: "苹果柔光", labelEn: "Apple Soft", description: "大面积柔光箱 + 轻微冷暖渐变，消费电子级高光" },
  { id: "neon_cyber", label: "霓虹赛博", labelEn: "Neon Cyber", description: "青紫双色高对比边光，适合科技/潮玩资产" },
  { id: "arch_daylight", label: "建筑日光", labelEn: "Arch Daylight", description: "偏暖斜射日光 + 天空冷补光，室内外通用" },
  { id: "miniature_warm", label: "微缩暖灯", labelEn: "Miniature Warm", description: "温暖聚光氛围，适合盲盒/桌面摆件" },
];

export const BLENDER_MATERIAL_PRESETS: BlenderMaterialPresetMeta[] = [
  { id: "brushed_aluminum", label: "拉丝铝", labelEn: "Brushed Aluminum", color: [0.76, 0.79, 0.82], metallic: 0.94, roughness: 0.28 },
  { id: "anodized_black", label: "阳极氧化黑", labelEn: "Anodized Black", color: [0.09, 0.1, 0.12], metallic: 0.85, roughness: 0.3 },
  { id: "matte_ceramic", label: "哑光陶瓷", labelEn: "Matte Ceramic", color: [0.88, 0.86, 0.82], metallic: 0.0, roughness: 0.42 },
  { id: "clear_glass", label: "清透玻璃", labelEn: "Clear Glass", color: [0.95, 0.98, 1.0], metallic: 0.0, roughness: 0.03 },
  { id: "frosted_acrylic", label: "磨砂亚克力", labelEn: "Frosted Acrylic", color: [0.92, 0.95, 0.98], metallic: 0.0, roughness: 0.32 },
  { id: "warm_brass", label: "拉丝黄铜", labelEn: "Warm Brass", color: [0.84, 0.67, 0.34], metallic: 0.96, roughness: 0.22 },
  { id: "soft_plastic", label: "类肤塑料", labelEn: "Soft Plastic", color: [0.22, 0.48, 0.86], metallic: 0.0, roughness: 0.38 },
  { id: "oak_wood", label: "橡木", labelEn: "Oak Wood", color: [0.42, 0.27, 0.16], metallic: 0.0, roughness: 0.48 },
  { id: "polished_marble", label: "抛光大理石", labelEn: "Polished Marble", color: [0.86, 0.85, 0.83], metallic: 0.0, roughness: 0.12 },
  { id: "car_paint", label: "汽车金属漆", labelEn: "Car Paint", color: [0.76, 0.12, 0.16], metallic: 0.65, roughness: 0.18 },
];

export const BLENDER_CINEMA_LIGHTING_PRESETS = [
  { id: "rembrandt", label: "伦勃朗经典布光", labelEn: "Rembrandt", description: "45° 主光三角光斑 + 柔和冷补光 + 轮廓逆光" },
  { id: "chiaroscuro", label: "明暗法戏剧硬光", labelEn: "Chiaroscuro", description: "强硬聚光主光 + 高反差暗影 + 冷色轮廓" },
  { id: "teal_orange", label: "好莱坞青橙对比", labelEn: "Teal & Orange", description: "3400K 暖橙主光 × 9500K 青蓝补光与轮廓光" },
  { id: "golden_hour_rim", label: "黄金时刻逆光", labelEn: "Golden Hour Rim", description: "低角度 3200K 暖阳逆光 + 天空冷漫反射" },
  { id: "automotive_strip_tunnel", label: "汽车展厅光带隧道", labelEn: "Automotive Strip Tunnel", description: "多条顶部连续柔光灯带，专出超跑车漆流线高光" },
  { id: "gobo_dramatic", label: "Gobo 百叶窗投影", labelEn: "Gobo Dramatic", description: "程序化条纹遮光片硬光，电影悬疑叙事氛围" },
  { id: "sci_fi_practical", label: "科幻实用光源", labelEn: "Sci-Fi Practical", description: "7200K 冷调环境主光 + 2800K 局部暖色实用点光" },
] as const;

export const BLENDER_PBR_MATERIAL_PRESETS = [
  "car_paint_metallic",
  "carbon_fiber",
  "anodized_titanium",
  "worn_painted_metal",
  "chrome_mirror",
  "rubber_tire",
  "alien_chitin",
  "organic_skin_sss",
  "stylized_handpainted",
  "weathered_concrete",
  "mossy_stone",
  "aged_wood_planks",
  "quilted_leather",
  "neon_emissive_trim",
  "hologram_fresnel",
  "energy_crystal",
] as const;

export function buildBlenderBridgeAddonSource(defaultPort = DEFAULT_BLENDER_LIVE_PORT): string {
  const safePort = Number.isInteger(defaultPort) && defaultPort > 1024 && defaultPort < 65535
    ? defaultPort
    : DEFAULT_BLENDER_LIVE_PORT;

  return `bl_info = {
    "name": "Tedcub AI Live Bridge",
    "author": "Tedcub",
    "version": (1, 0, 0),
    "blender": (4, 0, 0),
    "location": "View3D > Sidebar > Tedcub AI",
    "description": "Local loopback JSON-RPC bridge allowing Tedcub AI to inspect, model, import, and capture live Blender viewports.",
    "category": "Development",
}

import contextlib
import io
import json
import os
import queue
import socket
import threading
import traceback

import bpy


_HOST = "127.0.0.1"
_DEFAULT_PORT = int(os.environ.get("TEDCUB_BLENDER_BRIDGE_PORT", "${safePort}"))
_AUTOSTART = os.environ.get("TEDCUB_BLENDER_BRIDGE_AUTOSTART", "") == "1"

_command_queue = queue.Queue()
_server_socket = None
_server_thread = None
_server_running = False
_server_port = _DEFAULT_PORT
_last_error = ""
_timer_registered = False


def _json_safe(value):
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, (list, tuple)):
        return [_json_safe(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    return str(value)


def _scene_summary():
    scene = bpy.context.scene
    objs = []
    for obj in scene.objects:
        dims = [round(float(x), 4) for x in obj.dimensions]
        loc = [round(float(x), 4) for x in obj.location]
        entry = {
            "name": obj.name,
            "type": obj.type,
            "location": loc,
            "dimensions": dims,
            "visible": bool(obj.visible_get()),
            "materials": [slot.material.name for slot in obj.material_slots if slot.material],
        }
        if obj.type == "MESH" and obj.data:
            entry["vertices"] = len(obj.data.vertices)
            entry["polygons"] = len(obj.data.polygons)
        objs.append(entry)
    active = bpy.context.view_layer.objects.active
    selected = [o.name for o in bpy.context.selected_objects]
    return {
        "blender_version": bpy.app.version_string,
        "filepath": bpy.data.filepath,
        "scene": scene.name,
        "engine": scene.render.engine,
        "resolution": [scene.render.resolution_x, scene.render.resolution_y],
        "camera": scene.camera.name if scene.camera else None,
        "active_object": active.name if active else None,
        "selected_objects": selected,
        "collections": [c.name for c in bpy.data.collections],
        "object_count": len(objs),
        "objects": objs[:120],
    }


def _find_view3d_override():
    wm = bpy.context.window_manager
    if not wm:
        return None
    for window in wm.windows:
        screen = window.screen
        for area in screen.areas:
            if area.type == "VIEW_3D":
                for region in area.regions:
                    if region.type == "WINDOW":
                        return {
                            "window": window,
                            "screen": screen,
                            "area": area,
                            "region": region,
                            "space_data": area.spaces.active,
                        }
    return None


def _import_model(filepath):
    ext = os.path.splitext(filepath)[1].lower()
    if not os.path.isfile(filepath):
        raise FileNotFoundError(f"Model file not found: {filepath}")
    before = set(bpy.context.scene.objects.keys())
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=filepath)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=filepath)
    elif ext == ".obj":
        if hasattr(bpy.ops.wm, "obj_import"):
            bpy.ops.wm.obj_import(filepath=filepath)
        else:
            bpy.ops.import_scene.obj(filepath=filepath)
    elif ext == ".stl":
        if hasattr(bpy.ops.wm, "stl_import"):
            bpy.ops.wm.stl_import(filepath=filepath)
        else:
            bpy.ops.import_mesh.stl(filepath=filepath)
    else:
        raise ValueError(f"Unsupported model format: {ext}")
    after = set(bpy.context.scene.objects.keys())
    imported = sorted(after - before)
    return {"imported": imported, "count": len(imported), "filepath": filepath}


def _capture_viewport(output_path, width=None, height=None):
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    scene = bpy.context.scene
    prev_path = scene.render.filepath
    prev_fmt = scene.render.image_settings.file_format
    prev_x, prev_y = scene.render.resolution_x, scene.render.resolution_y
    try:
        scene.render.filepath = output_path
        scene.render.image_settings.file_format = "PNG"
        if width:
            scene.render.resolution_x = int(width)
        if height:
            scene.render.resolution_y = int(height)
        override = _find_view3d_override()
        if override is not None:
            with bpy.context.temp_override(**override):
                bpy.ops.render.opengl(write_still=True)
        else:
            bpy.ops.render.render(write_still=True)
    finally:
        scene.render.filepath = prev_path
        scene.render.image_settings.file_format = prev_fmt
        scene.render.resolution_x, scene.render.resolution_y = prev_x, prev_y
    return {"output_path": os.path.abspath(output_path), "exists": os.path.isfile(output_path)}


def _handle_command(cmd, params):
    params = params or {}
    if cmd == "ping":
        return {
            "status": "ok",
            "bridge": "tedcub_blender_bridge",
            "port": _server_port,
            "blender_version": bpy.app.version_string,
            "filepath": bpy.data.filepath,
            "scene": bpy.context.scene.name if bpy.context.scene else "",
            "object_count": len(bpy.context.scene.objects) if bpy.context.scene else 0,
        }
    if cmd == "scene_info":
        return _scene_summary()
    if cmd == "execute_python":
        code = str(params.get("code", ""))
        if not code.strip():
            raise ValueError("Missing 'code' parameter")
        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        ns = {"bpy": bpy, "context": bpy.context, "data": bpy.data, "result": None}
        with contextlib.redirect_stdout(stdout_buf), contextlib.redirect_stderr(stderr_buf):
            exec(compile(code, "<tedcub_live>", "exec"), ns)
        return {
            "stdout": stdout_buf.getvalue(),
            "stderr": stderr_buf.getvalue(),
            "result": _json_safe(ns.get("result")),
            "object_count": len(bpy.context.scene.objects),
        }
    if cmd == "import_model":
        return _import_model(str(params.get("filepath", "")))
    if cmd == "viewport_screenshot":
        out = str(params.get("output_path", "")).strip()
        if not out:
            raise ValueError("Missing 'output_path' parameter")
        return _capture_viewport(out, params.get("width"), params.get("height"))
    if cmd == "render_current":
        out = str(params.get("output_path", "")).strip()
        if not out:
            raise ValueError("Missing 'output_path' parameter")
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        scene = bpy.context.scene
        prev_path = scene.render.filepath
        prev_fmt = scene.render.image_settings.file_format
        prev_x, prev_y = scene.render.resolution_x, scene.render.resolution_y
        try:
            scene.render.filepath = out
            scene.render.image_settings.file_format = "PNG"
            if params.get("width"):
                scene.render.resolution_x = int(params["width"])
            if params.get("height"):
                scene.render.resolution_y = int(params["height"])
            bpy.ops.render.render(write_still=True)
        finally:
            scene.render.filepath = prev_path
            scene.render.image_settings.file_format = prev_fmt
            scene.render.resolution_x, scene.render.resolution_y = prev_x, prev_y
        return {"output_path": os.path.abspath(out), "exists": os.path.isfile(out)}
    if cmd == "raycast_screen_point":
        u = float(params.get("u", 0.5))
        v = float(params.get("v", 0.5))
        scene = bpy.context.scene
        depsgraph = bpy.context.evaluated_depsgraph_get()
        origin = None
        direction = None
        cam = scene.camera
        if cam is not None:
            frame = cam.data.view_frame(scene=scene)
            frame_world = [cam.matrix_world @ corner for corner in frame]
            # view_frame order in Blender: top-right, bottom-right, bottom-left, top-left
            tr, br, bl, tl = frame_world[0], frame_world[1], frame_world[2], frame_world[3]
            top = tl.lerp(tr, max(0.0, min(1.0, u)))
            bottom = bl.lerp(br, max(0.0, min(1.0, u)))
            target = top.lerp(bottom, max(0.0, min(1.0, v)))
            origin = cam.matrix_world.translation
            direction = (target - origin).normalized()
        if origin is None or direction is None:
            return {"hit": False, "reason": "no_active_camera"}
        hit, loc, normal, face_index, obj, matrix = scene.ray_cast(depsgraph, origin, direction)
        if not hit or obj is None:
            return {"hit": False, "reason": "miss"}
        mat_name = None
        if obj.type == "MESH" and obj.data and hasattr(obj.data, "polygons") and 0 <= face_index < len(obj.data.polygons):
            slot_idx = obj.data.polygons[face_index].material_index
            if 0 <= slot_idx < len(obj.material_slots) and obj.material_slots[slot_idx].material:
                mat_name = obj.material_slots[slot_idx].material.name
        elif obj.active_material:
            mat_name = obj.active_material.name
        return {
            "hit": True,
            "object_name": obj.name,
            "object_type": obj.type,
            "material_name": mat_name,
            "face_index": int(face_index),
            "location": [round(float(x), 4) for x in loc],
            "normal": [round(float(x), 4) for x in normal],
        }
    if cmd == "sculpt_voxel_remesh":
        obj_name = str(params.get("object_name", "")).strip()
        obj = bpy.data.objects.get(obj_name) if obj_name else bpy.context.active_object
        if obj is None or obj.type != "MESH":
            raise ValueError("Target mesh object not found for sculpt_voxel_remesh")
        voxel_size = max(0.002, float(params.get("voxel_size", 0.02)))
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        rm = obj.modifiers.new("LiveVoxelRemesh", "REMESH")
        rm.mode = "VOXEL"
        rm.voxel_size = voxel_size
        rm.use_smooth_shade = True
        bpy.ops.object.modifier_apply(modifier=rm.name)
        return {"object": obj.name, "voxel_size": voxel_size, "verts": len(obj.data.vertices)}
    if cmd == "sculpt_stroke":
        obj_name = str(params.get("object_name", "")).strip()
        obj = bpy.data.objects.get(obj_name) if obj_name else bpy.context.active_object
        if obj is None or obj.type != "MESH":
            raise ValueError("Target mesh object not found for sculpt_stroke")
        tool_name = str(params.get("brush", "CLAY_STRIPS")).upper()
        stroke_pts = params.get("points") or []
        radius = float(params.get("radius", 35.0))
        strength = float(params.get("strength", 0.45))
        area = next((a for a in bpy.context.screen.areas if a.type == "VIEW_3D"), None)
        region = next((r for r in area.regions if r.type == "WINDOW"), None) if area else None
        if area is None or region is None:
            raise RuntimeError("No VIEW_3D/WINDOW context available for live sculpt_stroke")
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        with bpy.context.temp_override(area=area, region=region):
            bpy.ops.object.mode_set(mode="SCULPT")
            brush = bpy.context.tool_settings.sculpt.brush
            if brush is not None:
                for attr in ("sculpt_brush_type", "sculpt_tool"):
                    if hasattr(brush, attr):
                        try:
                            setattr(brush, attr, tool_name)
                            break
                        except Exception:
                            pass
                brush.strength = strength
            stroke_items = []
            for idx, pt in enumerate(stroke_pts):
                stroke_items.append({
                    "name": f"pt_{idx}",
                    "location": tuple(pt),
                    "mouse": (float(idx * 4), float(idx * 4)),
                    "mouse_event": (0.0, 0.0),
                    "pressure": 1.0,
                    "size": radius,
                    "pen_flip": False,
                    "x_tilt": 0.0,
                    "y_tilt": 0.0,
                    "time": float(idx) * 0.02,
                    "is_start": idx == 0,
                })
            if stroke_items:
                bpy.ops.sculpt.brush_stroke(stroke=stroke_items)
            bpy.ops.object.mode_set(mode="OBJECT")
        return {"object": obj.name, "brush": tool_name, "points": len(stroke_pts)}
    raise ValueError(f"Unknown command: {cmd}")


def _process_queue():
    if not _server_running and _command_queue.empty():
        return 0.25
    while True:
        try:
            item = _command_queue.get_nowait()
        except queue.Empty:
            break
        req, event, holder = item
        req_id = req.get("id")
        cmd = str(req.get("command", "")).strip()
        params = req.get("params") or {}
        try:
            data = _handle_command(cmd, params)
            holder["response"] = {"id": req_id, "ok": True, "data": _json_safe(data)}
        except Exception as exc:
            holder["response"] = {
                "id": req_id,
                "ok": False,
                "error": f"{type(exc).__name__}: {exc}",
                "traceback": traceback.format_exc()[-1600:],
            }
        finally:
            event.set()
    return 0.05


def _handle_client(conn):
    try:
        conn.settimeout(120.0)
        buf = b""
        while b"\\n" not in buf:
            chunk = conn.recv(65536)
            if not chunk:
                break
            buf += chunk
            if len(buf) > 8 * 1024 * 1024:
                raise ValueError("Payload too large")
        line = buf.split(b"\\n", 1)[0].decode("utf-8", errors="replace").strip()
        if not line:
            return
        req = json.loads(line)
        event = threading.Event()
        holder = {}
        _command_queue.put((req, event, holder))
        timeout = float(req.get("timeout", 110.0))
        if not event.wait(timeout=max(1.0, min(timeout, 300.0))):
            resp = {"id": req.get("id"), "ok": False, "error": "Main-thread execution timed out"}
        else:
            resp = holder.get("response") or {"id": req.get("id"), "ok": False, "error": "No response"}
        conn.sendall((json.dumps(resp, ensure_ascii=False) + "\\n").encode("utf-8"))
    except Exception as exc:
        try:
            err = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
            conn.sendall((json.dumps(err, ensure_ascii=False) + "\\n").encode("utf-8"))
        except OSError:
            pass
    finally:
        try:
            conn.close()
        except OSError:
            pass


def _server_loop():
    global _server_running, _last_error
    while _server_running and _server_socket is not None:
        try:
            conn, _addr = _server_socket.accept()
        except socket.timeout:
            continue
        except OSError as exc:
            if _server_running:
                _last_error = str(exc)
            break
        t = threading.Thread(target=_handle_client, args=(conn,), daemon=True)
        t.start()


def start_bridge_server(port=None):
    global _server_socket, _server_thread, _server_running, _server_port, _last_error, _timer_registered
    if _server_running:
        return True
    target_port = int(port or _server_port or _DEFAULT_PORT)
    _last_error = ""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((_HOST, target_port))
        sock.listen(8)
        sock.settimeout(0.5)
        _server_socket = sock
        _server_port = target_port
        _server_running = True
        if not _timer_registered and not bpy.app.timers.is_registered(_process_queue):
            bpy.app.timers.register(_process_queue, persistent=True)
            _timer_registered = True
        _server_thread = threading.Thread(target=_server_loop, daemon=True)
        _server_thread.start()
        print(f"[Tedcub Bridge] Listening on {_HOST}:{_server_port}")
        return True
    except Exception as exc:
        _last_error = str(exc)
        _server_running = False
        print(f"[Tedcub Bridge] Failed to start on {_HOST}:{target_port}: {exc}")
        return False


def stop_bridge_server():
    global _server_socket, _server_running
    _server_running = False
    if _server_socket is not None:
        try:
            _server_socket.close()
        except OSError:
            pass
        _server_socket = None
    print("[Tedcub Bridge] Stopped")


class TEDCUB_OT_start_bridge(bpy.types.Operator):
    bl_idname = "tedcub.start_bridge"
    bl_label = "Start Tedcub Bridge"

    def execute(self, context):
        port = context.scene.tedcub_bridge_port
        ok = start_bridge_server(port)
        if ok:
            self.report({"INFO"}, f"Tedcub Bridge listening on {_HOST}:{port}")
            return {"FINISHED"}
        self.report({"ERROR"}, f"Failed to start: {_last_error}")
        return {"CANCELLED"}


class TEDCUB_OT_stop_bridge(bpy.types.Operator):
    bl_idname = "tedcub.stop_bridge"
    bl_label = "Stop Tedcub Bridge"

    def execute(self, context):
        stop_bridge_server()
        self.report({"INFO"}, "Tedcub Bridge stopped")
        return {"FINISHED"}


class TEDCUB_PT_bridge_panel(bpy.types.Panel):
    bl_label = "Tedcub AI Bridge"
    bl_idname = "TEDCUB_PT_bridge_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Tedcub AI"

    def draw(self, context):
        layout = self.layout
        scene = context.scene
        layout.prop(scene, "tedcub_bridge_port", text="Port")
        if _server_running:
            layout.label(text=f"Status: Online ({_HOST}:{_server_port})", icon="LINKED")
            layout.operator("tedcub.stop_bridge", icon="PAUSE")
        else:
            layout.label(text="Status: Stopped", icon="UNLINKED")
            layout.operator("tedcub.start_bridge", icon="PLAY")
        if _last_error:
            box = layout.box()
            box.label(text=_last_error[:64], icon="ERROR")


_CLASSES = (
    TEDCUB_OT_start_bridge,
    TEDCUB_OT_stop_bridge,
    TEDCUB_PT_bridge_panel,
)


def register():
    bpy.types.Scene.tedcub_bridge_port = bpy.props.IntProperty(
        name="Tedcub Bridge Port",
        default=_DEFAULT_PORT,
        min=1025,
        max=65534,
    )
    for cls in _CLASSES:
        bpy.utils.register_class(cls)
    if _AUTOSTART:
        bpy.app.timers.register(lambda: (start_bridge_server(_DEFAULT_PORT), None)[1], first_interval=0.5)


def unregister():
    stop_bridge_server()
    for cls in reversed(_CLASSES):
        bpy.utils.unregister_class(cls)
    if hasattr(bpy.types.Scene, "tedcub_bridge_port"):
        del bpy.types.Scene.tedcub_bridge_port


if __name__ == "__main__":
    try:
        register()
    except ValueError:
        pass
    if _AUTOSTART or True:
        start_bridge_server(_DEFAULT_PORT)
`;
}

/**
 * Python helper prelude automatically injected at the top of headless jobs so AI scripts
 * remain concise and resilient across Blender 4.x / 5.x API differences.
 */
export function buildTedcubPreludeSource(options: {
  jobDir: string;
  defaultEngine?: "CYCLES" | "EEVEE";
  cyclesDevice?: "AUTO" | "OPTIX" | "CUDA" | "CPU";
}): string {
  const jobDirJson = JSON.stringify(options.jobDir.replace(/\\/g, "/"));
  const engineJson = JSON.stringify(options.defaultEngine || "CYCLES");
  const deviceJson = JSON.stringify(options.cyclesDevice || "AUTO");

  return `import json as _tc_json
import math as _tc_math
import os as _tc_os
import bpy
import bpy as _tc_bpy
from mathutils import Vector as _tc_Vector

TEDCUB_JOB_DIR = ${jobDirJson}
TEDCUB_DEFAULT_ENGINE = ${engineJson}
TEDCUB_DEFAULT_DEVICE = ${deviceJson}
_tc_os.makedirs(TEDCUB_JOB_DIR, exist_ok=True)


def tc_clear_scene():
    _tc_bpy.ops.wm.read_factory_settings(use_empty=True)
    return _tc_bpy.context.scene


def tc_set_engine(engine=None, device=None, samples=64, width=1280, height=720, denoise=True):
    scene = _tc_bpy.context.scene
    target = (engine or TEDCUB_DEFAULT_ENGINE).upper()
    engine_candidates = (
        ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT", "CYCLES"]
        if target == "EEVEE"
        else ["CYCLES", "BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"]
    )
    for _eng_id in engine_candidates:
        try:
            scene.render.engine = _eng_id
            break
        except (TypeError, ValueError):
            continue

    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    # AgX color management (fallback Filmic)
    try:
        scene.view_settings.view_transform = "AgX"
        try:
            scene.view_settings.look = "AgX - Medium High Contrast"
        except Exception:
            pass
    except Exception:
        try:
            scene.view_settings.view_transform = "Filmic"
        except Exception:
            pass

    active_device = "CPU"
    if scene.render.engine == "CYCLES":
        scene.cycles.samples = int(samples)
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.use_denoising = bool(denoise)
        want = (device or TEDCUB_DEFAULT_DEVICE).upper()
        candidates = ["OPTIX", "CUDA", "CPU"] if want == "AUTO" else [want, "CPU"]
        picked = False
        for cand in candidates:
            if cand == "CPU":
                scene.cycles.device = "CPU"
                active_device = "CPU"
                picked = True
                break
            try:
                prefs = _tc_bpy.context.preferences.addons["cycles"].preferences
                prefs.compute_device_type = cand
                prefs.get_devices()
                gpu_found = False
                for d in prefs.devices:
                    if d.type == cand:
                        d.use = True
                        gpu_found = True
                    else:
                        d.use = False
                if gpu_found:
                    scene.cycles.device = "GPU"
                    active_device = cand
                    picked = True
                    break
            except Exception:
                continue
        if not picked:
            scene.cycles.device = "CPU"
            active_device = "CPU"
        if active_device == "OPTIX" and denoise:
            try:
                scene.cycles.denoiser = "OPTIX"
            except Exception:
                pass
    else:
        active_device = "GPU_EEVEE"
        try:
            scene.eevee.taa_render_samples = int(samples)
        except Exception:
            pass
    return {"engine": scene.render.engine, "device": active_device}


def tc_set_bsdf_input(bsdf, names, value):
    for name in (names if isinstance(names, (list, tuple)) else [names]):
        if name in bsdf.inputs:
            bsdf.inputs[name].default_value = value
            return True
    return False


def tc_make_material(name, color=(0.75, 0.78, 0.82, 1.0), metallic=0.0, roughness=0.35, coat=0.0, emission=None, emission_strength=0.0):
    mat = _tc_bpy.data.materials.get(name) or _tc_bpy.data.materials.new(name=name)
    if getattr(mat, "node_tree", None) is None and hasattr(mat, "use_nodes"):
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if len(color) == 3:
        color = (color[0], color[1], color[2], 1.0)
    tc_set_bsdf_input(bsdf, "Base Color", color)
    tc_set_bsdf_input(bsdf, "Metallic", float(metallic))
    tc_set_bsdf_input(bsdf, "Roughness", float(roughness))
    tc_set_bsdf_input(bsdf, ["Coat Weight", "Clearcoat"], float(coat))
    if emission is not None and emission_strength > 0:
        if len(emission) == 3:
            emission = (emission[0], emission[1], emission[2], 1.0)
        tc_set_bsdf_input(bsdf, ["Emission Color", "Emission"], emission)
        tc_set_bsdf_input(bsdf, "Emission Strength", float(emission_strength))
    return mat


def tc_look_at(obj, target=(0.0, 0.0, 0.0)):
    direction = _tc_Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def tc_add_studio_lighting(target=(0.0, 0.0, 0.5), scale=1.0, bg_color=(0.06, 0.07, 0.09, 1.0), bg_strength=0.6):
    scene = _tc_bpy.context.scene
    if scene.world is None:
        scene.world = _tc_bpy.data.worlds.new("TedcubWorld")
    if getattr(scene.world, "node_tree", None) is None and hasattr(scene.world, "use_nodes"):
        scene.world.use_nodes = True
    bg = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs[0].default_value = bg_color
        bg.inputs[1].default_value = bg_strength

    specs = [
        ("KeyLight", (3.2 * scale, -2.8 * scale, 3.6 * scale), 180.0 * (scale ** 2), 2.4 * scale, (1.0, 0.96, 0.91)),
        ("FillLight", (-3.6 * scale, -1.8 * scale, 2.2 * scale), 70.0 * (scale ** 2), 3.4 * scale, (0.86, 0.92, 1.0)),
        ("RimLight", (0.6 * scale, 3.6 * scale, 2.8 * scale), 140.0 * (scale ** 2), 2.2 * scale, (0.95, 0.98, 1.0)),
    ]
    lights = []
    for name, loc, energy, size, color in specs:
        ldata = _tc_bpy.data.lights.new(name=name, type="AREA")
        ldata.energy = energy
        ldata.size = size
        ldata.color = color
        lobj = _tc_bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = (loc[0] + target[0], loc[1] + target[1], loc[2] + target[2])
        _tc_bpy.context.scene.collection.objects.link(lobj)
        tc_look_at(lobj, target)
        lights.append(lobj)
    return lights


def tc_scene_bounds(exclude_names=None):
    skip = set(exclude_names or [])
    mins = [1e9, 1e9, 1e9]
    maxs = [-1e9, -1e9, -1e9]
    found = False
    for obj in _tc_bpy.context.scene.objects:
        if obj.type != "MESH" or obj.name in skip:
            continue
        for corner in obj.bound_box:
            wc = obj.matrix_world @ _tc_Vector(corner)
            found = True
            for i in range(3):
                if wc[i] < mins[i]:
                    mins[i] = wc[i]
                if wc[i] > maxs[i]:
                    maxs[i] = wc[i]
    if not found:
        return (0.0, 0.0, 0.0), (1.0, 1.0, 1.0), 1.0
    center = tuple((mins[i] + maxs[i]) * 0.5 for i in range(3))
    size = tuple(maxs[i] - mins[i] for i in range(3))
    radius = max(size) * 0.5 or 1.0
    return center, size, radius


def tc_ensure_camera(name="TedcubCamera", lens=50.0):
    scene = _tc_bpy.context.scene
    cam_obj = _tc_bpy.data.objects.get(name)
    if cam_obj is None:
        cam_data = _tc_bpy.data.cameras.new(name)
        cam_obj = _tc_bpy.data.objects.new(name, cam_data)
        scene.collection.objects.link(cam_obj)
    cam_obj.data.lens = lens
    scene.camera = cam_obj
    return cam_obj


def tc_render_views(views=("hero", "front", "side", "top"), target=None, distance=None, width=1024, height=640, prefix="render"):
    scene = _tc_bpy.context.scene
    center, _size, radius = tc_scene_bounds(exclude_names={"StudioFloor", "StudioBackdrop"})
    tgt = target if target is not None else center
    dist = distance if distance is not None else max(radius * 3.2, 2.2)
    cam = tc_ensure_camera()
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)

    presets = {
        "hero": (0.72, -0.82, 0.48),
        "front": (0.0, -1.0, 0.14),
        "back": (0.0, 1.0, 0.18),
        "left": (-1.0, 0.0, 0.16),
        "right": (1.0, 0.0, 0.16),
        "side": (0.98, -0.18, 0.16),
        "top": (0.0, -0.12, 1.0),
        "iso": (0.65, -0.65, 0.65),
    }
    outputs = []
    for v in views:
        vec = _tc_Vector(presets.get(v, presets["hero"])).normalized()
        cam.location = (tgt[0] + vec.x * dist, tgt[1] + vec.y * dist, tgt[2] + vec.z * dist)
        tc_look_at(cam, tgt)
        out_path = _tc_os.path.join(TEDCUB_JOB_DIR, f"{prefix}_{v}.png")
        scene.render.filepath = out_path
        _tc_bpy.ops.render.render(write_still=True)
        outputs.append(out_path)
    return outputs


def tc_export_outputs(save_blend=True, export_glb=True, basename="scene"):
    result = {}
    if save_blend:
        blend_path = _tc_os.path.join(TEDCUB_JOB_DIR, f"{basename}.blend")
        _tc_bpy.ops.wm.save_as_mainfile(filepath=blend_path)
        result["blend"] = blend_path
    if export_glb:
        glb_path = _tc_os.path.join(TEDCUB_JOB_DIR, f"{basename}.glb")
        try:
            _tc_bpy.ops.export_scene.gltf(filepath=glb_path, export_format="GLB")
            result["glb"] = glb_path
        except Exception as exc:
            result["glb_error"] = str(exc)
    return result


def tc_scene_stats():
    meshes = [o for o in _tc_bpy.context.scene.objects if o.type == "MESH"]
    verts = sum(len(o.data.vertices) for o in meshes if o.data)
    polys = sum(len(o.data.polygons) for o in meshes if o.data)
    return {
        "blender_version": _tc_bpy.app.version_string,
        "object_count": len(_tc_bpy.context.scene.objects),
        "mesh_count": len(meshes),
        "vertices": verts,
        "polygons": polys,
        "engine": _tc_bpy.context.scene.render.engine,
    }


def tc_emit_result(payload):
    print("TEDCUB_RESULT_JSON:" + _tc_json.dumps(payload, ensure_ascii=False))


def tc_apply_lighting_preset(preset_id="apple_soft", target=(0.0, 0.0, 0.5), scale=1.0):
    scene = _tc_bpy.context.scene
    if scene.world is None:
        scene.world = _tc_bpy.data.worlds.new("TedcubWorld")
    if getattr(scene.world, "node_tree", None) is None and hasattr(scene.world, "use_nodes"):
        scene.world.use_nodes = True
    bg = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
    # Remove existing studio lights created by Tedcub helpers
    for obj in list(scene.objects):
        if obj.type == "LIGHT" and obj.name.startswith(("KeyLight", "FillLight", "RimLight", "SunLight", "AccentLight")):
            _tc_bpy.data.objects.remove(obj, do_unlink=True)

    recipes = {
        "ecommerce_white": {
            "bg": (0.94, 0.95, 0.96, 1.0),
            "bg_strength": 1.15,
            "lights": [
                ("KeyLight", "AREA", (2.8, -3.0, 3.8), 160.0, 3.8, (1.0, 0.99, 0.97)),
                ("FillLight", "AREA", (-3.4, -2.4, 2.8), 120.0, 4.4, (0.96, 0.98, 1.0)),
                ("RimLight", "AREA", (0.0, 3.4, 3.2), 110.0, 3.6, (1.0, 1.0, 1.0)),
            ],
        },
        "dark_rim": {
            "bg": (0.015, 0.018, 0.024, 1.0),
            "bg_strength": 0.25,
            "lights": [
                ("KeyLight", "AREA", (3.0, -2.4, 2.8), 140.0, 1.8, (0.98, 0.94, 0.88)),
                ("FillLight", "AREA", (-3.6, -1.2, 1.8), 32.0, 3.2, (0.68, 0.8, 1.0)),
                ("RimLight", "AREA", (-0.8, 3.2, 2.6), 240.0, 1.6, (0.88, 0.95, 1.0)),
            ],
        },
        "apple_soft": {
            "bg": (0.11, 0.12, 0.14, 1.0),
            "bg_strength": 0.65,
            "lights": [
                ("KeyLight", "AREA", (2.6, -3.2, 3.4), 190.0, 3.2, (1.0, 0.98, 0.95)),
                ("FillLight", "AREA", (-3.6, -2.0, 2.4), 95.0, 4.2, (0.88, 0.93, 1.0)),
                ("RimLight", "AREA", (0.8, 3.5, 2.8), 165.0, 2.6, (0.96, 0.98, 1.0)),
            ],
        },
        "neon_cyber": {
            "bg": (0.01, 0.012, 0.03, 1.0),
            "bg_strength": 0.2,
            "lights": [
                ("KeyLight", "AREA", (3.2, -2.2, 2.4), 210.0, 1.6, (0.12, 0.9, 1.0)),
                ("FillLight", "AREA", (-3.2, -2.0, 2.2), 190.0, 1.8, (0.92, 0.18, 0.96)),
                ("RimLight", "AREA", (0.0, 3.6, 2.8), 180.0, 2.2, (0.45, 0.65, 1.0)),
            ],
        },
        "arch_daylight": {
            "bg": (0.58, 0.72, 0.9, 1.0),
            "bg_strength": 0.95,
            "lights": [
                ("SunLight", "SUN", (4.5, -3.5, 6.0), 3.4, 0.08, (1.0, 0.94, 0.84)),
                ("FillLight", "AREA", (-4.0, -2.2, 3.8), 90.0, 5.0, (0.76, 0.87, 1.0)),
            ],
        },
        "miniature_warm": {
            "bg": (0.07, 0.055, 0.045, 1.0),
            "bg_strength": 0.45,
            "lights": [
                ("KeyLight", "AREA", (2.5, -2.6, 3.2), 175.0, 2.2, (1.0, 0.84, 0.64)),
                ("FillLight", "AREA", (-2.8, -1.8, 2.0), 55.0, 3.0, (0.95, 0.88, 0.78)),
                ("AccentLight", "AREA", (0.4, 2.8, 2.4), 120.0, 2.0, (1.0, 0.72, 0.42)),
            ],
        },
    }
    recipe = recipes.get(preset_id, recipes["apple_soft"])
    if bg:
        bg.inputs[0].default_value = recipe["bg"]
        bg.inputs[1].default_value = recipe["bg_strength"]

    created = []
    for name, ltype, loc, energy, size, color in recipe["lights"]:
        ldata = _tc_bpy.data.lights.new(name=name, type=ltype)
        ldata.color = color
        if ltype == "SUN":
            ldata.energy = energy
            ldata.angle = size
        else:
            ldata.energy = energy * (scale ** 2)
            ldata.size = size * scale
        lobj = _tc_bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = (loc[0] * scale + target[0], loc[1] * scale + target[1], loc[2] * scale + target[2])
        scene.collection.objects.link(lobj)
        tc_look_at(lobj, target)
        created.append(lobj.name)
    return {"preset": preset_id if preset_id in recipes else "apple_soft", "lights": created}


def tc_apply_material_preset(preset_id="matte_ceramic", obj_or_name=None, color=None):
    presets = {
        "brushed_aluminum": ((0.76, 0.79, 0.82, 1.0), 0.94, 0.28, 0.0, 0.0),
        "anodized_black": ((0.09, 0.10, 0.12, 1.0), 0.85, 0.30, 0.1, 0.0),
        "matte_ceramic": ((0.88, 0.86, 0.82, 1.0), 0.0, 0.42, 0.15, 0.0),
        "clear_glass": ((0.95, 0.98, 1.0, 1.0), 0.0, 0.03, 0.0, 0.98),
        "frosted_acrylic": ((0.92, 0.95, 0.98, 1.0), 0.0, 0.32, 0.1, 0.82),
        "warm_brass": ((0.84, 0.67, 0.34, 1.0), 0.96, 0.22, 0.0, 0.0),
        "soft_plastic": ((0.22, 0.48, 0.86, 1.0), 0.0, 0.38, 0.25, 0.0),
        "oak_wood": ((0.42, 0.27, 0.16, 1.0), 0.0, 0.48, 0.08, 0.0),
        "polished_marble": ((0.86, 0.85, 0.83, 1.0), 0.0, 0.12, 0.6, 0.0),
        "car_paint": ((0.76, 0.12, 0.16, 1.0), 0.65, 0.18, 0.9, 0.0),
    }
    key = preset_id if preset_id in presets else "matte_ceramic"
    base_color, metallic, roughness, coat, transmission = presets[key]
    if color is not None:
        base_color = (color[0], color[1], color[2], 1.0) if len(color) == 3 else color
    mat = tc_make_material(f"TC_{key}", color=base_color, metallic=metallic, roughness=roughness, coat=coat)
    if transmission > 0:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            tc_set_bsdf_input(bsdf, ["Transmission Weight", "Transmission"], float(transmission))
            tc_set_bsdf_input(bsdf, "IOR", 1.49 if "acrylic" in key else 1.52)
    if obj_or_name is not None:
        obj = _tc_bpy.data.objects.get(obj_or_name) if isinstance(obj_or_name, str) else obj_or_name
        if obj and obj.type == "MESH" and obj.data is not None:
            if len(obj.data.materials) == 0:
                obj.data.materials.append(mat)
            else:
                obj.data.materials[0] = mat
    return mat


def tc_cleanup_and_audit(normalize_scale=False, target_size=None, ground_snap=True, fix_origin=False, merge_distance=0.0, recalc_normals=True, exclude_names=None):
    skip = set(exclude_names or {"StudioFloor", "StudioBackdrop"})
    meshes = [o for o in _tc_bpy.context.scene.objects if o.type == "MESH" and o.name not in skip]
    applied_fixes = []
    unapplied_scale = []
    zero_area_faces = 0
    total_verts = 0
    total_polys = 0
    total_tris = 0

    for obj in meshes:
        if any(abs(s - 1.0) > 1e-4 for s in obj.scale):
            unapplied_scale.append(obj.name)
            try:
                _tc_bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                _tc_bpy.context.view_layer.objects.active = obj
                _tc_bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
                applied_fixes.append(f"apply_scale:{obj.name}")
            except Exception:
                pass
        if fix_origin:
            try:
                _tc_bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                _tc_bpy.context.view_layer.objects.active = obj
                _tc_bpy.ops.object.origin_set(type="ORIGIN_GEOMETRY", center="BOUNDS")
                applied_fixes.append(f"fix_origin:{obj.name}")
            except Exception:
                pass
        if merge_distance and merge_distance > 0:
            try:
                import bmesh
                bm = bmesh.new()
                bm.from_mesh(obj.data)
                res = bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=float(merge_distance))
                if recalc_normals:
                    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bm.to_mesh(obj.data)
                bm.free()
                obj.data.update()
                applied_fixes.append(f"merge_doubles:{obj.name}")
            except Exception:
                pass
        elif recalc_normals:
            try:
                import bmesh
                bm = bmesh.new()
                bm.from_mesh(obj.data)
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bm.to_mesh(obj.data)
                bm.free()
                obj.data.update()
            except Exception:
                pass

    center, size, radius = tc_scene_bounds(exclude_names=skip)
    if normalize_scale and target_size and max(size) > 1e-6:
        factor = float(target_size) / max(size)
        for obj in meshes:
            obj.scale = tuple(s * factor for s in obj.scale)
            obj.location = tuple(c * factor for c in obj.location)
        applied_fixes.append(f"normalize_scale:{round(factor, 4)}")
        _tc_bpy.context.view_layer.update()
        center, size, radius = tc_scene_bounds(exclude_names=skip)

    floating_objects = []
    min_z = None
    obj_min_zs = {}
    for obj in meshes:
        zs = [(obj.matrix_world @ _tc_Vector(c)).z for c in obj.bound_box]
        omz = min(zs)
        obj_min_zs[obj.name] = omz
        min_z = omz if min_z is None else min(min_z, omz)

    if min_z is not None and abs(min_z) > 0.005:
        if ground_snap:
            for obj in meshes:
                obj.location.z -= min_z
            _tc_bpy.context.view_layer.update()
            applied_fixes.append(f"ground_snap:{round(-min_z, 4)}")
        else:
            floating_objects = [name for name, z in obj_min_zs.items() if z > 0.05]

    for obj in meshes:
        if not obj.data:
            continue
        total_verts += len(obj.data.vertices)
        total_polys += len(obj.data.polygons)
        total_tris += sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
        zero_area_faces += sum(1 for p in obj.data.polygons if p.area < 1e-8)

    missing_textures = []
    for img in _tc_bpy.data.images:
        if img.source == "FILE" and img.filepath and not img.packed_file:
            abs_p = _tc_bpy.path.abspath(img.filepath)
            if not _tc_os.path.isfile(abs_p):
                missing_textures.append(img.filepath)

    return {
        "mesh_count": len(meshes),
        "total_vertices": total_verts,
        "total_polygons": total_polys,
        "total_triangles": total_tris,
        "bounds_size": [round(float(x), 4) for x in size],
        "floating_objects": floating_objects,
        "unapplied_scale_objects": unapplied_scale,
        "zero_area_faces": zero_area_faces,
        "missing_textures": missing_textures,
        "applied_fixes": applied_fixes,
        "healthy": len(missing_textures) == 0 and zero_area_faces == 0 and len(floating_objects) == 0,
    }


def tc_render_turntable(frames=12, elevation=0.22, target=None, distance=None, width=768, height=512, prefix="turn"):
    scene = _tc_bpy.context.scene
    center, _size, radius = tc_scene_bounds(exclude_names={"StudioFloor", "StudioBackdrop"})
    tgt = target if target is not None else center
    dist = distance if distance is not None else max(radius * 3.2, 2.2)
    cam = tc_ensure_camera()
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    count = max(4, min(int(frames), 36))
    outputs = []
    for i in range(count):
        ang = (i / float(count)) * _tc_math.tau
        cam.location = (
            tgt[0] + _tc_math.sin(ang) * dist,
            tgt[1] - _tc_math.cos(ang) * dist,
            tgt[2] + elevation * dist,
        )
        tc_look_at(cam, tgt)
        out_path = _tc_os.path.join(TEDCUB_JOB_DIR, f"{prefix}_{i:03d}.png")
        scene.render.filepath = out_path
        _tc_bpy.ops.render.render(write_still=True)
        outputs.append(out_path)
    return outputs


def tc_render_diagnostics(passes=("clay", "wireframe", "ao", "normal"), view="hero", width=960, height=540, prefix="diag"):
    scene = _tc_bpy.context.scene
    center, _size, radius = tc_scene_bounds(exclude_names={"StudioFloor", "StudioBackdrop"})
    dist = max(radius * 3.2, 2.2)
    cam = tc_ensure_camera()
    presets = {
        "hero": (0.72, -0.82, 0.48),
        "front": (0.0, -1.0, 0.14),
        "side": (0.98, -0.18, 0.16),
        "top": (0.0, -0.12, 1.0),
    }
    vec = _tc_Vector(presets.get(view, presets["hero"])).normalized()
    cam.location = (center[0] + vec.x * dist, center[1] + vec.y * dist, center[2] + vec.z * dist)
    tc_look_at(cam, center)
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)

    prev_override = scene.view_layer.material_override if hasattr(scene, "view_layer") else None
    vl = _tc_bpy.context.view_layer
    prev_override = vl.material_override
    outputs = {}
    try:
        for p in passes:
            pname = str(p).lower()
            mat = None
            if pname == "clay":
                mat = tc_make_material("TC_Diag_Clay", color=(0.76, 0.74, 0.72, 1.0), metallic=0.0, roughness=0.58)
            elif pname == "wireframe":
                mat = _tc_bpy.data.materials.get("TC_Diag_Wire") or _tc_bpy.data.materials.new("TC_Diag_Wire")
                if getattr(mat, "node_tree", None) is None and hasattr(mat, "use_nodes"):
                    mat.use_nodes = True
                nt = mat.node_tree
                nt.nodes.clear()
                out = nt.nodes.new("ShaderNodeOutputMaterial")
                mix = nt.nodes.new("ShaderNodeMixShader")
                wf = nt.nodes.new("ShaderNodeWireframe")
                wf.inputs["Size"].default_value = 0.015
                base = nt.nodes.new("ShaderNodeBsdfDiffuse")
                base.inputs["Color"].default_value = (0.86, 0.88, 0.9, 1.0)
                line = nt.nodes.new("ShaderNodeEmission")
                line.inputs["Color"].default_value = (0.05, 0.07, 0.12, 1.0)
                nt.links.new(wf.outputs["Fac"], mix.inputs["Fac"])
                nt.links.new(base.outputs["BSDF"], mix.inputs[1])
                nt.links.new(line.outputs["Emission"], mix.inputs[2])
                nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
            elif pname == "ao":
                mat = _tc_bpy.data.materials.get("TC_Diag_AO") or _tc_bpy.data.materials.new("TC_Diag_AO")
                if getattr(mat, "node_tree", None) is None and hasattr(mat, "use_nodes"):
                    mat.use_nodes = True
                nt = mat.node_tree
                nt.nodes.clear()
                out = nt.nodes.new("ShaderNodeOutputMaterial")
                ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
                ao.samples = 8
                em = nt.nodes.new("ShaderNodeEmission")
                nt.links.new(ao.outputs["AO"], em.inputs["Color"])
                nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
            elif pname == "normal":
                mat = _tc_bpy.data.materials.get("TC_Diag_Normal") or _tc_bpy.data.materials.new("TC_Diag_Normal")
                if getattr(mat, "node_tree", None) is None and hasattr(mat, "use_nodes"):
                    mat.use_nodes = True
                nt = mat.node_tree
                nt.nodes.clear()
                out = nt.nodes.new("ShaderNodeOutputMaterial")
                geo = nt.nodes.new("ShaderNodeNewGeometry")
                em = nt.nodes.new("ShaderNodeEmission")
                nt.links.new(geo.outputs["Normal"], em.inputs["Color"])
                nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
            else:
                continue
            vl.material_override = mat
            out_path = _tc_os.path.join(TEDCUB_JOB_DIR, f"{prefix}_{pname}.png")
            scene.render.filepath = out_path
            _tc_bpy.ops.render.render(write_still=True)
            outputs[pname] = out_path
    finally:
        vl.material_override = prev_override
    return outputs


def tc_optimize_asset(target_tris=20000, apply_smart_uv=True, export_name="optimized", exclude_names=None):
    skip = set(exclude_names or {"StudioFloor", "StudioBackdrop"})
    meshes = [o for o in _tc_bpy.context.scene.objects if o.type == "MESH" and o.name not in skip]
    before_tris = sum(sum(max(1, len(p.vertices) - 2) for p in o.data.polygons) for o in meshes if o.data)
    before_verts = sum(len(o.data.vertices) for o in meshes if o.data)

    if before_tris > int(target_tris) and before_tris > 0:
        ratio = max(0.05, min(1.0, float(target_tris) / float(before_tris)))
        for obj in meshes:
            try:
                _tc_bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                _tc_bpy.context.view_layer.objects.active = obj
                mod = obj.modifiers.new(name="TC_Decimate", type="DECIMATE")
                mod.ratio = ratio
                _tc_bpy.ops.object.modifier_apply(modifier=mod.name)
            except Exception:
                pass

    uv_applied = []
    if apply_smart_uv:
        for obj in meshes:
            try:
                _tc_bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                _tc_bpy.context.view_layer.objects.active = obj
                _tc_bpy.ops.object.mode_set(mode="EDIT")
                _tc_bpy.ops.mesh.select_all(action="SELECT")
                _tc_bpy.ops.uv.smart_project(angle_limit=_tc_math.radians(66.0), island_margin=0.02)
                _tc_bpy.ops.object.mode_set(mode="OBJECT")
                uv_applied.append(obj.name)
            except Exception:
                try:
                    _tc_bpy.ops.object.mode_set(mode="OBJECT")
                except Exception:
                    pass

    after_tris = sum(sum(max(1, len(p.vertices) - 2) for p in o.data.polygons) for o in meshes if o.data)
    after_verts = sum(len(o.data.vertices) for o in meshes if o.data)
    exports = tc_export_outputs(save_blend=True, export_glb=True, basename=export_name)
    return {
        "target_tris": int(target_tris),
        "before_tris": before_tris,
        "after_tris": after_tris,
        "before_verts": before_verts,
        "after_verts": after_verts,
        "reduction_pct": round((1.0 - (after_tris / max(1, before_tris))) * 100.0, 1),
        "uv_applied": uv_applied,
        "exports": exports,
    }


def tc_save_params_schema(schema, values=None, filename="params_schema.json"):
    payload = {"schema": schema, "values": values or {}}
    out_path = _tc_os.path.join(TEDCUB_JOB_DIR, filename)
    with open(out_path, "w", encoding="utf-8") as fh:
        _tc_json.dump(payload, fh, ensure_ascii=False, indent=2)
    return out_path
` +
    buildPreludeCoreCompatSource() +
    buildPreludeSculptGeoSource() +
    buildPreludeMaterialsEnvSource() +
    buildPreludeGamePipelineSource() +
    buildPreludeCinemaRigSource() +
    buildPreludeVfxSimSource() +
    buildPreludeAssetQaSource() +
    buildPreludeAiCleanupProbeSource() +
    buildPreludeGeoNodesSource();
}

export function buildPresetScript(options: {
  preset: BlenderPresetId;
  engine?: "CYCLES" | "EEVEE";
  device?: "AUTO" | "OPTIX" | "CUDA" | "CPU";
  samples?: number;
  width?: number;
  height?: number;
  views?: string[];
  modelPath?: string;
  accentColor?: [number, number, number];
}): string {
  const samples = options.samples ?? 48;
  const width = options.width ?? 1024;
  const height = options.height ?? 640;
  const views = options.views?.length ? options.views : ["hero"];
  const accent = options.accentColor ?? [0.16, 0.46, 0.88];
  const engineJson = JSON.stringify(options.engine ?? "CYCLES");
  const deviceJson = JSON.stringify(options.device ?? "AUTO");
  const viewsJson = JSON.stringify(views);
  const accentJson = JSON.stringify([accent[0], accent[1], accent[2], 1.0]);

  if (options.preset === "turntable_preview") {
    const modelJson = JSON.stringify(options.modelPath ?? "");
    return `
tc_clear_scene()
_eng = tc_set_engine(engine=${engineJson}, device=${deviceJson}, samples=${samples}, width=${width}, height=${height})
_model = ${modelJson}
_ext = _tc_os.path.splitext(_model)[1].lower()
if not _tc_os.path.isfile(_model):
    raise FileNotFoundError(f"Model file not found: {_model}")
if _ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=_model)
elif _ext == ".fbx":
    bpy.ops.import_scene.fbx(filepath=_model)
elif _ext == ".obj":
    bpy.ops.wm.obj_import(filepath=_model) if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj(filepath=_model)
elif _ext == ".stl":
    bpy.ops.wm.stl_import(filepath=_model) if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl(filepath=_model)
else:
    raise ValueError(f"Unsupported model extension: {_ext}")

_center, _size, _radius = tc_scene_bounds()
_floor_mat = tc_make_material("FloorMat", color=(0.11, 0.12, 0.14, 1.0), roughness=0.45)
bpy.ops.mesh.primitive_plane_add(size=max(_radius * 20, 12.0), location=(_center[0], _center[1], _center[2] - _size[2] * 0.5))
_floor = bpy.context.active_object
_floor.name = "StudioFloor"
_floor.data.materials.append(_floor_mat)

tc_add_studio_lighting(target=_center, scale=max(_radius, 1.0))
_views = tc_render_views(views=${viewsJson}, target=_center, distance=max(_radius * 3.1, 2.0), width=${width}, height=${height})
_exports = tc_export_outputs(save_blend=True, export_glb=False, basename="turntable")
tc_emit_result({"preset": "turntable_preview", "runtime": _eng, "stats": tc_scene_stats(), "renders": _views, "exports": _exports})
`;
  }

  if (options.preset === "mech_part") {
    return `
tc_clear_scene()
_eng = tc_set_engine(engine=${engineJson}, device=${deviceJson}, samples=${samples}, width=${width}, height=${height})

_metal = tc_make_material("BrushedAluminum", color=(0.72, 0.75, 0.79, 1.0), metallic=0.92, roughness=0.26)
_dark = tc_make_material("AnodizedSlate", color=(0.12, 0.14, 0.17, 1.0), metallic=0.82, roughness=0.32)
_accent = tc_make_material("AccentRing", color=${accentJson}, metallic=0.4, roughness=0.22, coat=0.6)
_floor_mat = tc_make_material("StudioFloor", color=(0.08, 0.09, 0.11, 1.0), roughness=0.42)

# Base flange
bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=1.05, depth=0.22, location=(0, 0, 0.11))
_base = bpy.context.active_object
_base.name = "FlangeBase"
_bev = _base.modifiers.new("Bevel", "BEVEL")
_bev.width = 0.03
_bev.segments = 4
_base.data.materials.append(_metal)

# Bolt ring
for i in range(6):
    ang = i * (_tc_math.tau / 6.0)
    x = _tc_math.cos(ang) * 0.78
    y = _tc_math.sin(ang) * 0.78
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=0.09, depth=0.1, location=(x, y, 0.25))
    b = bpy.context.active_object
    b.name = f"Bolt_{i+1}"
    b.data.materials.append(_dark)

# Central collar
bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.52, depth=0.68, location=(0, 0, 0.56))
_collar = bpy.context.active_object
_collar.name = "CenterCollar"
_bev2 = _collar.modifiers.new("Bevel", "BEVEL")
_bev2.width = 0.025
_bev2.segments = 4
_collar.data.materials.append(_dark)

# Accent chamfer ring
bpy.ops.mesh.primitive_torus_add(major_segments=64, minor_segments=24, major_radius=0.54, minor_radius=0.045, location=(0, 0, 0.66))
_ring = bpy.context.active_object
_ring.name = "AccentCollarRing"
_ring.data.materials.append(_accent)

# Top rotor hub
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.34, depth=0.26, location=(0, 0, 1.02))
_hub = bpy.context.active_object
_hub.name = "TopHub"
_bev3 = _hub.modifiers.new("Bevel", "BEVEL")
_bev3.width = 0.02
_bev3.segments = 3
_hub.data.materials.append(_metal)

bpy.ops.mesh.primitive_plane_add(size=18.0, location=(0, 0, 0))
_floor = bpy.context.active_object
_floor.name = "StudioFloor"
_floor.data.materials.append(_floor_mat)

tc_add_studio_lighting(target=(0, 0, 0.5), scale=1.2)
_views = tc_render_views(views=${viewsJson}, target=(0, 0, 0.5), distance=3.4, width=${width}, height=${height})
_exports = tc_export_outputs(save_blend=True, export_glb=True, basename="mech_part")
tc_emit_result({"preset": "mech_part", "runtime": _eng, "stats": tc_scene_stats(), "renders": _views, "exports": _exports})
`;
  }

  if (options.preset === "arch_room") {
    return `
tc_clear_scene()
_eng = tc_set_engine(engine=${engineJson}, device=${deviceJson}, samples=${samples}, width=${width}, height=${height})

_wall = tc_make_material("PlasterWall", color=(0.82, 0.80, 0.76, 1.0), roughness=0.78)
_wood = tc_make_material("OakFloor", color=(0.38, 0.24, 0.14, 1.0), roughness=0.42)
_sofa = tc_make_material("LinenAccent", color=${accentJson}, roughness=0.82)
_brass = tc_make_material("WarmBrass", color=(0.84, 0.68, 0.34, 1.0), metallic=0.95, roughness=0.22)

# Floor & walls
bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0, 0, 0))
bpy.context.active_object.data.materials.append(_wood)

bpy.ops.mesh.primitive_plane_add(size=8.0, location=(0, 3.0, 2.5), rotation=(_tc_math.pi/2, 0, 0))
bpy.context.active_object.data.materials.append(_wall)

bpy.ops.mesh.primitive_plane_add(size=8.0, location=(-3.0, 0, 2.5), rotation=(_tc_math.pi/2, 0, _tc_math.pi/2))
bpy.context.active_object.data.materials.append(_wall)

# Low pedestal table
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.62, depth=0.06, location=(0, 0.2, 0.44))
_top = bpy.context.active_object
_top.data.materials.append(_wall)
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.18, depth=0.42, location=(0, 0.2, 0.21))
bpy.context.active_object.data.materials.append(_brass)

# Minimal armchair block
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.95, 1.05, 0.32))
_seat = bpy.context.active_object
_seat.scale = (0.78, 0.72, 0.32)
bpy.ops.object.transform_apply(scale=True)
_b = _seat.modifiers.new("Bevel", "BEVEL")
_b.width = 0.06
_b.segments = 4
_seat.data.materials.append(_sofa)

bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-0.95, 1.38, 0.66))
_back = bpy.context.active_object
_back.scale = (0.78, 0.16, 0.54)
bpy.ops.object.transform_apply(scale=True)
_b2 = _back.modifiers.new("Bevel", "BEVEL")
_b2.width = 0.05
_b2.segments = 4
_back.data.materials.append(_sofa)

# Brass sculpture sphere
bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=0.18, location=(0.14, 0.22, 0.65))
_orb = bpy.context.active_object
bpy.ops.object.shade_smooth()
_orb.data.materials.append(_brass)

tc_add_studio_lighting(target=(0, 0.5, 0.55), scale=1.6, bg_color=(0.10, 0.11, 0.13, 1.0), bg_strength=0.45)
_views = tc_render_views(views=${viewsJson}, target=(-0.25, 0.55, 0.5), distance=3.9, width=${width}, height=${height})
_exports = tc_export_outputs(save_blend=True, export_glb=True, basename="arch_room")
tc_emit_result({"preset": "arch_room", "runtime": _eng, "stats": tc_scene_stats(), "renders": _views, "exports": _exports})
`;
  }

  // Default: product_studio
  return `
tc_clear_scene()
_eng = tc_set_engine(engine=${engineJson}, device=${deviceJson}, samples=${samples}, width=${width}, height=${height})

_floor_mat = tc_make_material("StudioFloor", color=(0.07, 0.08, 0.10, 1.0), roughness=0.38)
_plinth_mat = tc_make_material("PlinthMat", color=(0.14, 0.16, 0.19, 1.0), metallic=0.15, roughness=0.30)
_hero_mat = tc_make_material("HeroAccent", color=${accentJson}, metallic=0.72, roughness=0.18, coat=0.7)
_glass_ring = tc_make_material("TrimMetal", color=(0.90, 0.92, 0.95, 1.0), metallic=0.96, roughness=0.16)

# Studio floor
bpy.ops.mesh.primitive_plane_add(size=20.0, location=(0, 0, 0))
_floor = bpy.context.active_object
_floor.name = "StudioFloor"
_floor.data.materials.append(_floor_mat)

# Stepped circular plinth
bpy.ops.mesh.primitive_cylinder_add(vertices=72, radius=1.25, depth=0.18, location=(0, 0, 0.09))
_plinth = bpy.context.active_object
_plinth.name = "DisplayPlinth"
_bp = _plinth.modifiers.new("Bevel", "BEVEL")
_bp.width = 0.025
_bp.segments = 4
_plinth.data.materials.append(_plinth_mat)

# Trim ring
bpy.ops.mesh.primitive_torus_add(major_segments=72, minor_segments=24, major_radius=1.18, minor_radius=0.018, location=(0, 0, 0.185))
_trim = bpy.context.active_object
_trim.name = "PlinthTrim"
_trim.data.materials.append(_glass_ring)

# Sculpted hero torus knot-like centerpiece (clean layered form)
bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=0.46, location=(0, 0, 0.72))
_core = bpy.context.active_object
_core.name = "HeroCore"
bpy.ops.object.shade_smooth()
_core.data.materials.append(_hero_mat)

bpy.ops.mesh.primitive_torus_add(major_segments=72, minor_segments=28, major_radius=0.66, minor_radius=0.075, location=(0, 0, 0.72), rotation=(_tc_math.radians(28), _tc_math.radians(18), 0))
_orbit = bpy.context.active_object
_orbit.name = "HeroOrbitRing"
bpy.ops.object.shade_smooth()
_orbit.data.materials.append(_glass_ring)

tc_add_studio_lighting(target=(0, 0, 0.62), scale=1.25)
_views = tc_render_views(views=${viewsJson}, target=(0, 0, 0.62), distance=3.4, width=${width}, height=${height})
_exports = tc_export_outputs(save_blend=True, export_glb=True, basename="product_studio")
tc_emit_result({"preset": "product_studio", "runtime": _eng, "stats": tc_scene_stats(), "renders": _views, "exports": _exports})
`;
}

