---
name: blender-ai-studio
description: Model, texture, light, inspect, and render 3D assets with local Blender 5.2 LTS via Tedcub's built-in Blender AI Studio (`tedcub_blender` tool). Supports headless procedural bpy modeling + Cycles OptiX/CUDA rendering (default), optional live Blender viewport bridge control, and external text/image-to-3D asset refinement slots (.glb/.fbx/.obj).
---

# Blender AI Studio (AI 建模与渲染工坊)

Drive local **Blender 5.2 LTS** (portable or installed) through Tedcub's built-in `tedcub_blender` tool to produce real `.blend`, `.glb`, and photorealistic Cycles/EEVEE renders.

## Modes

1. **Mode A — Headless Procedural (`run_script`, `preset`, `render_views`) [Default]**
   - Zero GUI needed. Runs `blender.exe --background --python` with a pre-injected helper prelude.
   - Best for product hero shots, industrial/mechanical parts, architectural scenes, repeatable asset batches, and fast multi-view checks.
2. **Mode C — Live Viewport Bridge (`live_ping`, `live_scene_info`, `live_exec`, `live_screenshot`, `live_import`) [Optional]**
   - Controls an already-open Blender GUI running `tedcub_blender_bridge.py` on `127.0.0.1:9876`.
   - Use when the user wants to watch changes live in their Blender viewport, tweak selected objects, or import generated `.glb` assets directly into their open scene.
3. **Mode B — External 3D Slot (`generate_3d` + `import_and_render`)**
   - Supports optional Tripo / Hunyuan3D / Meshy / Custom HTTP API slots for organic assets, then imports the `.glb` into Blender for studio lighting, shading, and Cycles rendering.

## Recommended Modeling & Visual Self-Review Loop

1. **Check environment**: call `tedcub_blender({ action: "status" })` to confirm Blender version, GPU (`supportsOptix`), and whether live bridge is online.
2. **Draft geometry & materials**: run `tedcub_blender({ action: "run_script", title: "...", script: "..." })` using the pre-injected helpers:
   - `tc_clear_scene()` — clean empty scene
   - `tc_set_engine(engine="CYCLES", device="AUTO", samples=48, width=1024, height=640)` — AgX color management + automatic `OPTIX -> CUDA -> CPU`
   - `tc_make_material(name, color, metallic, roughness, coat, emission, emission_strength)` — Blender 4/5 safe Principled BSDF builder
   - `tc_add_studio_lighting(target=(0,0,0.5), scale=1.2)` — balanced 3-point softbox lighting
   - `tc_render_views(views=("hero","front","side","top"), width=1024, height=640)` — auto-framed multi-view renders into `TEDCUB_JOB_DIR`
   - `tc_export_outputs(save_blend=True, export_glb=True, basename="asset")` — saves `.blend` and `.glb`
   - `tc_emit_result({...})` — emits structured JSON back to Tedcub
3. **Visually inspect EVERY key render**: open the returned PNG paths using `read_file`! Check:
   - Ground contact (no floating or sinking into the floor)
   - Proportions, bevel smoothness, and silhouette
   - Lighting separation (key/fill/rim), exposure, and background contrast
   - Material roughness/metallic realism
4. **Iterate & final render**: fix any issues found visually, then bump `samples` (e.g. `96-160` on RTX OptiX) and resolution (`1280x720` or `1920x1080`) for final delivery.
5. **Register key deliverables**: call `tedcub_register_asset` on final `.blend`, `.glb`, and hero `.png` outputs when delivering a project.

## Blender 5.2 API Guardrails

- Prefer `tc_set_bsdf_input` / `tc_make_material` instead of hardcoding legacy Principled BSDF socket names (`Specular`, `Clearcoat`, `Emission` changed in Blender 4+/5+).
- In Blender 4.2+/5.x, EEVEE's identifier varies (`BLENDER_EEVEE` vs `BLENDER_EEVEE_NEXT`); `tc_set_engine("EEVEE")` auto-selects the supported enum.
- Always apply scale (`bpy.ops.object.transform_apply(scale=True)`) before adding a `BEVEL` modifier on scaled primitives.
- Keep headless scripts self-contained and end with `tc_emit_result(...)` so outputs and mesh stats return cleanly.
