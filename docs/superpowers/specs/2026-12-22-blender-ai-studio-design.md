# Blender AI Studio Design Specification

Date: 2026-12-22
Status: Approved (user confirmed A+C dual-mode, A+B generation route, Tedcub built-in integration)

## 1. Goals

Integrate **Blender 5.2.2 LTS** (portable or installed) as a first-class built-in capability inside Tedcub so any Tedcub agent (in-process model API or external CLI/ACP via MCP) can model, texture, light, inspect, and render 3D assets end-to-end.

Key decisions confirmed by the user:
1. **Dual-mode architecture (A + C)**:
   - **Mode A (default)**: Headless `blender.exe --background --python` script execution, multi-view rendering, `.blend` / `.glb` export, visual self-review loop.
   - **Mode C (optional)**: Live viewport bridge Add-on (`tedcub_blender_bridge.py`) running a loopback TCP JSON server (`127.0.0.1:9876`) inside an open Blender GUI window for real-time scene inspection, `bpy` execution, model import, and viewport screenshot capture.
2. **Generation route (A + B)**:
   - **Route A (primary)**: Pure procedural `bpy` modeling + materials + studio lighting + Cycles/EEVEE rendering (zero external paid API dependencies).
   - **Route B (extensible slot)**: Pluggable external text-to-3D / image-to-3D provider slots (`tripo`, `hunyuan3d`, `meshy`, `custom`) to import generated `.glb` assets into Blender for normalization, lighting, and rendering.
3. **Organization**: Built-in Tedcub integration following the `android-emulator-plugin` pattern (`packages/server/src/blender-studio-plugin.ts`, `routes/blender-studio-routes.ts`, `BlenderStudioCard.tsx` in `PluginsDialog.tsx`, `host-tools.ts` registration, and bundled `skills/blender-ai-studio/SKILL.md`).

## 2. Components

1. **`packages/server/src/blender-bridge-addon.ts`**
   - Self-contained generator for `tedcub_blender_bridge.py` (embedded in server bundle so zero missing files in packaged builds).
   - Compatible with Blender 4.x / 5.x (`bl_info`, N-panel UI under `Tedcub AI`, main-thread command queue via `bpy.app.timers`).
   - Commands: `ping`, `scene_info`, `execute_python`, `viewport_screenshot`, `import_model`, `render_current`.
2. **`packages/server/src/blender-studio-plugin.ts`**
   - Auto-detection of portable & standard Blender installs (`C:\Blender\blender-*\blender.exe`, `D:\Blender\...`, `Program Files`, macOS `/Applications/Blender.app`, Linux `PATH`, plus user override and env vars).
   - GPU capability probe (`nvidia-smi`).
   - Persisted config under `<dataDir>/plugins/blender-studio/config.json` (API keys redacted in public status snapshots).
   - Headless runner with embedded `tedcub_helpers` Python prelude (AgX color management, safe OptiX/CUDA/CPU fallback, studio three-point lighting, multi-view camera rig, `.glb`/`.blend` export, `TEDCUB_RESULT_JSON:` marker).
   - Built-in procedural presets (`product_studio`, `mech_part`, `arch_room`, `turntable_preview`).
   - Live bridge TCP client (`127.0.0.1:<port>`).
   - External 3D provider HTTP adapter skeleton (`tripo`, `hunyuan3d`, `meshy`, `custom`).
   - Job history (bounded ring of latest 50 jobs) and safe artifact path resolution.
3. **`packages/server/src/routes/blender-studio-routes.ts`**
   - REST routes under `/api/plugins/blender-studio*`.
   - `isLocalDesktopRequest` enforced for mutating/execution endpoints (`execute`, `render-views`, `live/command`, `live/launch`, `live/install-addon`, `PATCH`, `generate-3d`).
   - Safe artifact serving with path-containment check inside the job directory.
4. **`packages/harness-pi/src/host-tools.ts` + `packages/server/src/index.ts`**
   - Add `BlenderStudioHost` on `RuntimeHost` and `tedcub_blender` tool in `HOST_TOOLS` (`minProfile: "work"`).
   - Zero tokens when disabled or no Blender executable is available.
5. **`packages/web-chat/src/components/BlenderStudioCard.tsx` + `PluginsDialog.tsx`**
   - Status card matching `AndroidEmulatorCard.tsx` styling.
   - Path override & auto-detect, default engine/device selectors, Mode C live bridge launcher/installer/ping, one-click test studio render with inline preview, Mode B external 3D provider slots (redacted keys), recent jobs list.
6. **`skills/blender-ai-studio/SKILL.md`**
   - Agent playbook covering headless modeling loop, multi-view self-review, Blender 5.2 API guardrails, live bridge usage, and external 3D asset refinement.

## 3. Security & Reliability

- All Blender subprocesses spawned via `spawn` / `execFile` with argument arrays (no shell interpolation).
- Live bridge binds strictly to `127.0.0.1` (loopback only).
- Artifact download route resolves symlinks / canonical paths and rejects traversal outside the job directory.
- External 3D API keys are stored only on disk in `<dataDir>/plugins/blender-studio/config.json` and never echoed back over HTTP responses.
- Configurable timeouts kill runaway Blender subprocesses cleanly on Windows/POSIX.
