---
name: blender-ai-studio
description: Full-stack 100X 3D Game Art, Sculpting, Level Design, Cinema Lighting/Directing, Rigging/Groom/Lip-Sync/Mocap, Particle/Fluid/XPBD VFX & Robotics Simulation pipeline powered by local Blender 5.2 LTS (`tedcub_blender` tool).
---

# Blender AI Studio — 100X 全栈 3D 游戏美术、影视、VFX 与仿真训练 SOP

Drive local **Blender 5.2 LTS** through Tedcub's `tedcub_blender` tool with **Pillars 0–12** pre-injected helpers. For deep technical craft rules (unit setup, SubD topology, sculpt brush pairings, Cycles baking fixes, multi-engine channel packing, NPR, and 7 optical phenomena), ALWAYS consult [craft-playbook.md](references/craft-playbook.md).

## 1. Search-First, AI-Base-Mesh-First & Asset-Library-First Protocol (铁律)

1. **Complex Hero Characters / Ornate Mechs / Creatures with 3-Views or Concept Art (严禁纯代码盲拼玩具)**:
   - **NEVER** try to assemble a detailed hero character, ornate armored mech (e.g., dragon-head reliefs, layered scale armor, anatomical limbs), or organic creature from scratch using pure `bpy` primitives/math code — pure-code hero characters inevitably look like plastic cartoon toys regardless of iteration count.
   - **Mandatory Pipeline**: First check `tedcub_blender(action="status")` for configured 3D AI providers (`ComfyUI` Hunyuan3D-2 / TRELLIS, `Tripo`, or `Meshy`).
     - If available: call `tedcub_blender(action="generate_3d", ...)` with the user's 3-view / concept images to generate an anatomically & proportionally faithful high-detail base mesh + UV + textures → then import into Blender 5.2 for hard-surface part separation, bevel/crease sharpening, weathered PBR enhancement (Curvature edge wear + Cavity AO + Roughness variation, never flat plastic shaders), and filmic AgX 3-point lighting.
     - If **NO** external 3D AI provider is configured (`external3dProviders` is empty): **inform the user immediately up front** before spending turns building a toy-like procedural mesh, explaining that high-fidelity 3-view character/mech recreation requires configuring either local ComfyUI (Hunyuan3D-2 / TRELLIS) or a cloud Tripo/Meshy API key (zero local GPU needed) in Blender Studio settings, and ask whether they want to configure one or explicitly accept a rough procedural blockout.
   - **Lightweight / Low-Spec / Formula-Driven Interactive 3D**: When the user asks for **Three.js 3D modeling, mathematical/physics-formula geometry (gears, airfoils, catenaries, waves, parametric CAD), or lightweight browser-interactive 3D on weak GPUs**, use the dedicated `threejs-precision-3d` skill (which supports 1-click `.glb` export back into Blender).
   - **Optional Headless CAD/Hard-Surface MCP Slots (`Sculta` / `Bob`)**: If the user has enabled the `sculta` (formerly Forma) or `bob` MCP server in Blender Studio settings, prefer calling `sculta` for watertight CAD/3D-printing parts (`STEP/STL/3MF/GLB`) or `bob` for ultra-fast hard-surface + path-traced self-checking prototypes, then import the resulting `.glb` into Blender 5.2 for final LookDev, PBR baking, or cinema lighting.
2. **Generic props / HDRIs / standard PBR materials**: query `fetch_polyhaven` or `fetch_ambientcg` first instead of hand-coding low-quality substitutes.
3. **Built-in 100X Kernel first**: use typed `tedcub_helpers` (`tc_compat_*`, `tc_guard_*`, `tc_sculpt_*`, `tc_loft_sections`, `tc_sweep_profile`, `tc_lathe_profile`, `tc_hardsurface_finish`, `tc_make_pbr_material`, `tc_npr_*`, `tc_env_*`, `tc_bake_and_export_game_asset`, `tc_light_*`, `tc_cine_*`, `tc_rig_*`, `tc_vfx_*`, `tc_sim_*`) before writing raw low-level `bpy` boilerplate.
4. **Missing specialized tool**: search GitHub & X for open-source Blender 5.2 LTS addons/GeoNodes/brushes first (verify MIT/GPL/Apache license and 5.2 API safety); only build a custom `bpy`/`BMesh` solver when no reliable open-source tool fits.

## 2. Asset-Type Auto-Routing

- **Hard-Surface Vehicles / Weapons / Mechs / Architecture**:
  `tc_loft_sections` / `tc_sweep_profile` / `tc_lathe_profile` + `tc_hardsurface_finish` + `tc_geo_break_symmetry` + `tc_make_pbr_material` (16 AAA presets) + `tc_setup_lookdev_stage` + `game_export` (Explode Bake + 16-bit Normal + Metallic→Emit fix + CoACD) + `tc_rig_mechanical` (zero-skinning Bone Parenting).
- **Organic Aliens / Monsters / Characters**:
  **Dual-Engine Sculpting** (`tc_sculpt_metaball_base` + `tc_sculpt_voxel_union` with KDTree material projection + `tc_sculpt_apply_strokes` 9 brushes + `tc_sculpt_alpha_stamp`, or Live Bridge `live_sculpt_stroke`) OR `generate_3d` (TRELLIS.2 / Hunyuan3D-2.1 / PartPacker / Tripo / Meshy) + `paint_3d_texture` (Hunyuan3D-Paint-2.1) → `tc_game_quad_retopo` → `tc_rig_humanoid`/`tc_rig_creature` + `tc_groom_*` + `tc_anim_setup_arkit52`/`tc_anim_lipsync_audio`.
- **Stylized / Anime Characters (NPR)**:
  `tc_npr_cel_shader` + `tc_npr_transfer_face_normals` (eliminates anime face shadow artifacts) + `tc_npr_inverted_hull_outline`.
- **Level Art / Environment Dioramas**:
  `tc_add_scale_mannequin` (1.8m scale bar) + `tc_create_terrain` + `tc_env_scatter_geonodes` (5.2 Poisson-disk GeoNodes) + `tc_mat_triplanar_blend` + `tc_env_foliage_normal_transfer` + `tc_setup_atmosphere`.
- **Cinema / Trailers**:
  `tc_light_setup_cinema` (7 recipes) + `tc_light_add_indoor_portal` / `tc_light_tyndall_volume` + `tc_cine_create_camera` + `tc_cine_compose_shot` (`shift_y` tilt-shift / foreground framing) + `tc_cine_animate_rig` (6 rigs incl. `dolly_zoom`) → `render_sequence` (EEVEE Animatic first → Cycles Temporal Denoise + VSE/FFmpeg MP4).
- **Real-Time Game VFX & Simulation / Robotics**:
  `tc_vfx_particles` / `tc_vfx_fluid_smoke` / `tc_vfx_fluid_liquid` / `tc_phys_cloth` / `tc_vfx_mesh_trail` / `tc_vfx_dissolve_rim` → `vfx_export` (VAT EXR+JSON / Flipbook); or `sim_dataset` (SDG Domain Randomization) & `sim_export_robotics` (CoACD + URDF / MJCF / `UsdPhysics` USD).

## 3. Hard Art Redlines & Incremental Patch Mode

- **Zero Primitive Stacking**: Never stack raw unbeveled `Cube`/`Cylinder`/`UV Sphere` as hero forms. Obey **70% primary silhouette / 20% secondary structure / 10% micro-detail** with breathing room.
- **Reference-First**: When concept art or 3-views exist, call `tc_env_mount_reference` into `00_Reference` before blocking out.
- **Incremental Patch Mode**: When tweaking materials, lighting, or local geometry on an existing asset, ALWAYS pass `blendPath` to patch the existing `.blend` directly instead of rewriting the whole creation script from scratch.
- **Blender 5.2 LTS Safety**: Always call `tc_compat_set_metric_scene()` at scene init. Use `tc_compat_get_fcurves(action, obj)` (Slotted Actions), `tc_compat_set_sculpt_brush`, and `tc_compat_eevee_engine()`. Never use legacy `bgl` or `action.fcurves` directly.

## 4. Mandatory 3-Stage VLM QA Gate & Checkpoint Rollback

1. **Stage 1 — Blockout & Silhouette Gate**:
   Run `tc_guard_spatial_audit()` (penetration/floating check) + render `clay` & `wireframe` diagnostics → inspect PNGs via `read_file` → call `tc_guard_save_checkpoint("stage1_blockout")`.
2. **Stage 2 — Sculpt / Detail & Lookdev Gate**:
   Apply `tc_geo_break_symmetry`, AAA PBR/NPR shaders, motivated lighting/showroom stage + Glare → inspect renders via `read_file` (fix plastic look, blown highlights, or "dirty trap" uniform grime) → call `tc_guard_save_checkpoint("stage2_lookdev")`.
3. **Stage 3 — Production Delivery Gate**:
   Run `game_export` / `render_sequence` / `vfx_export` / `sim_export_robotics` / `breakdown_sheet` → verify outputs & best-effort register final `.blend`/`.glb`/`.png`/`.mp4` via `tedcub_register_asset` (**if `tedcub_register_asset` returns `is not enabled` or fails once, DO NOT retry — skip registration and output the absolute file paths directly in your reply**). If quality regresses, call `tc_guard_restore_checkpoint(...)`.
