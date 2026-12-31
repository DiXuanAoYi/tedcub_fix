import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import {
  BLENDER_CINEMA_LIGHTING_PRESETS,
  BLENDER_LIGHTING_PRESETS,
  BLENDER_MATERIAL_PRESETS,
  BLENDER_PBR_MATERIAL_PRESETS,
  buildBlenderBridgeAddonSource,
  buildTedcubPreludeSource,
} from "./blender-bridge-addon.js";
import {
  BlenderStudioPluginManager,
  normalizeBlenderExecutableInput,
  validateAmbientCgUrl,
  validateComfyUiEndpoint,
  validatePolyHavenUrl,
} from "./blender-studio-plugin.js";
import { classifyPreviewKind } from "./artifact-preview-paths.js";
import { registerBlenderStudioRoutes } from "./routes/blender-studio-routes.js";
import { listHostTools } from "@chat-sop/harness-pi";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("blender-studio: config persists and redacts external 3D apiKey in status", async () => {
  const dir = makeTempDir("tedcub-blender-cfg-");
  try {
    const mgr = new BlenderStudioPluginManager(dir);
    mgr.updateConfig({
      defaultEngine: "EEVEE",
      cyclesDevice: "OPTIX",
      livePort: 9888,
      external3dProviders: {
        tripo: { enabled: true, endpoint: "https://api.example.com/tripo", apiKey: "sk-super-secret" },
      },
    });

    const cfg = mgr.readConfig();
    assert.equal(cfg.defaultEngine, "EEVEE");
    assert.equal(cfg.cyclesDevice, "OPTIX");
    assert.equal(cfg.livePort, 9888);
    assert.equal(cfg.external3dProviders.tripo?.apiKey, "sk-super-secret");

    // Partial update omitting apiKey preserves existing secret
    mgr.updateConfig({
      external3dProviders: {
        tripo: { enabled: false, endpoint: "https://api.example.com/tripo-v2" },
      },
    });
    assert.equal(mgr.readConfig().external3dProviders.tripo?.apiKey, "sk-super-secret");
    assert.equal(mgr.readConfig().external3dProviders.tripo?.enabled, false);

    const status = await mgr.getStatus();
    const statusJson = JSON.stringify(status);
    assert.ok(!statusJson.includes("sk-super-secret"), "API key must never leak in status");
    const tripo = status.external3dProviders.find((p) => p.id === "tripo");
    assert.equal(tripo?.configured, true);
    assert.equal(tripo?.enabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: normalizeBlenderExecutableInput resolves portable folder", () => {
  const dir = makeTempDir("tedcub-blender-dir-");
  try {
    const exeName = process.platform === "win32" ? "blender.exe" : "blender";
    const fakeExe = path.join(dir, exeName);
    if (process.platform !== "darwin") {
      fs.writeFileSync(fakeExe, "stub");
      assert.equal(normalizeBlenderExecutableInput(dir), path.resolve(fakeExe));
    }
    assert.equal(normalizeBlenderExecutableInput(`"${fakeExe}"`), path.resolve(fakeExe));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: bridge addon source embeds valid port and core handlers", () => {
  const src = buildBlenderBridgeAddonSource(9911);
  assert.ok(src.includes("bl_info"));
  assert.ok(src.includes("9911"));
  assert.ok(src.includes("viewport_screenshot"));
  assert.ok(src.includes("execute_python"));
  assert.ok(src.includes("import_model"));
  assert.ok(src.includes("bpy.app.timers.register"));
});

test("blender-studio: routes enforce local guard and reject job file traversal", async () => {
  const dir = makeTempDir("tedcub-blender-routes-");
  try {
    const mgr = new BlenderStudioPluginManager(dir);
    const jobDir = path.join(mgr.jobsDir, "bj_test_1");
    fs.mkdirSync(jobDir, { recursive: true });
    fs.writeFileSync(path.join(jobDir, "render_hero.png"), Buffer.from([137, 80, 78, 71]));
    fs.writeFileSync(path.join(mgr.jobsDir, "secret.txt"), "top-secret");

    const app = new Hono();
    registerBlenderStudioRoutes(app, {
      blenderStudioPlugin: mgr,
      isLocalDesktopRequest: (c) => c.req.header("x-local") === "1",
    });

    const remotePatch = await app.request("/api/plugins/blender-studio", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(remotePatch.status, 403);

    const localPatch = await app.request("/api/plugins/blender-studio", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-local": "1" },
      body: JSON.stringify({ defaultEngine: "EEVEE" }),
    });
    assert.equal(localPatch.status, 200);

    const okFile = await app.request("/api/plugins/blender-studio/jobs/bj_test_1/file?name=render_hero.png");
    assert.equal(okFile.status, 200);
    assert.equal(okFile.headers.get("content-type"), "image/png");

    const traversal = await app.request("/api/plugins/blender-studio/jobs/bj_test_1/file?name=../secret.txt");
    assert.equal(traversal.status, 404);

    const badJobId = await app.request("/api/plugins/blender-studio/jobs/..%2Fsecret/file?name=secret.txt");
    assert.ok(badJobId.status === 404 || badJobId.status === 400);

    const addonRes = await app.request("/api/plugins/blender-studio/live/addon");
    assert.equal(addonRes.status, 200);
    const addonText = await addonRes.text();
    assert.ok(addonText.includes("Tedcub AI Live Bridge"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: TCP live bridge client communicates with loopback JSON server", async () => {
  const dir = makeTempDir("tedcub-blender-tcp-");
  const server = net.createServer((sock) => {
    let buf = "";
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1) {
        const req = JSON.parse(buf.slice(0, nl));
        const resp = {
          id: req.id,
          ok: true,
          data: {
            status: "ok",
            blender_version: "5.2.2 LTS",
            scene: "Scene",
            object_count: 7,
          },
        };
        sock.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as net.AddressInfo;

  try {
    const mgr = new BlenderStudioPluginManager(dir);
    mgr.updateConfig({ livePort: addr.port });
    const live = await mgr.pingLiveBridge();
    assert.equal(live.online, true);
    assert.equal(live.blenderVersion, "5.2.2 LTS");
    assert.equal(live.objectCount, 7);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: host tool hides when unavailable and appears for work/full profiles", () => {
  const dummyKernel = {} as any;
  const hidden = listHostTools(
    {
      kernel: dummyKernel,
      runtimeHost: { blenderStudio: { isAvailable: () => false, execute: async () => ({ ok: true, text: "" }) } },
    },
    "full",
  );
  assert.ok(!hidden.some((t) => t.name === "tedcub_blender"));

  const chatOnly = listHostTools(
    {
      kernel: dummyKernel,
      runtimeHost: { blenderStudio: { isAvailable: () => true, execute: async () => ({ ok: true, text: "" }) } },
    },
    "chat",
  );
  assert.ok(!chatOnly.some((t) => t.name === "tedcub_blender"));

  const work = listHostTools(
    {
      kernel: dummyKernel,
      runtimeHost: { blenderStudio: { isAvailable: () => true, execute: async () => ({ ok: true, text: "" }) } },
    },
    "work",
  );
  assert.ok(work.some((t) => t.name === "tedcub_blender"));
});

test("blender-studio: 10x prelude includes cleanup, turntable, diagnostics, optimize, presets, and params schema", () => {
  assert.equal(BLENDER_LIGHTING_PRESETS.length, 6);
  assert.equal(BLENDER_MATERIAL_PRESETS.length, 10);
  const prelude = buildTedcubPreludeSource({ jobDir: "/tmp/bj_test" });
  for (const fn of [
    "tc_apply_lighting_preset",
    "tc_apply_material_preset",
    "tc_cleanup_and_audit",
    "tc_render_turntable",
    "tc_render_diagnostics",
    "tc_optimize_asset",
    "tc_save_params_schema",
  ]) {
    assert.ok(prelude.includes(`def ${fn}(`), `missing prelude helper ${fn}`);
  }
});

test("blender-studio: Poly Haven allowlist and ComfyUI endpoint validation enforce security guards", () => {
  assert.equal(
    validatePolyHavenUrl("https://api.polyhaven.com/assets?t=hdris").hostname,
    "api.polyhaven.com",
  );
  assert.equal(
    validatePolyHavenUrl("https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/studio.hdr").hostname,
    "dl.polyhaven.org",
  );
  assert.throws(() => validatePolyHavenUrl("http://api.polyhaven.com/assets"));
  assert.throws(() => validatePolyHavenUrl("https://evil.example.com/a.hdr"));

  assert.equal(validateComfyUiEndpoint("http://127.0.0.1:8188").port, "8188");
  assert.throws(() => validateComfyUiEndpoint("file:///etc/passwd"));
  assert.throws(() => validateComfyUiEndpoint("http://169.254.169.254/latest/meta-data/"));
});

test("blender-studio: list_presets, comfyui provider status, model3d classification, and new routes guard", async () => {
  assert.equal(classifyPreviewKind(".glb"), "model3d");
  assert.equal(classifyPreviewKind(".gltf"), "model3d");

  const dir = makeTempDir("tedcub-blender-10x-");
  try {
    const mgr = new BlenderStudioPluginManager(dir);
    mgr.updateConfig({
      external3dProviders: {
        comfyui: { enabled: true, endpoint: "http://127.0.0.1:8188" },
      },
    });
    const status = await mgr.getStatus();
    assert.equal(status.lightingPresets.length, 6);
    assert.equal(status.materialPresets.length, 10);
    const comfy = status.external3dProviders.find((p) => p.id === "comfyui");
    assert.equal(comfy?.configured, true);
    assert.equal(comfy?.enabled, true);

    const presetsRes = await mgr.executeTool({ action: "list_presets" });
    assert.equal(presetsRes.ok, true);
    const parsed = JSON.parse(presetsRes.text);
    assert.equal(parsed.lightingPresets.length, 6);
    assert.equal(parsed.materialPresets.length, 10);

    const app = new Hono();
    registerBlenderStudioRoutes(app, {
      blenderStudioPlugin: mgr,
      isLocalDesktopRequest: (c) => c.req.header("x-local") === "1",
    });

    for (const route of [
      "/api/plugins/blender-studio/audit",
      "/api/plugins/blender-studio/turntable",
      "/api/plugins/blender-studio/diagnostics",
      "/api/plugins/blender-studio/optimize",
      "/api/plugins/blender-studio/polyhaven",
      "/api/plugins/blender-studio/ambientcg",
      "/api/plugins/blender-studio/game-export",
      "/api/plugins/blender-studio/render-sequence",
      "/api/plugins/blender-studio/vfx-export",
      "/api/plugins/blender-studio/sim-dataset",
      "/api/plugins/blender-studio/sim-export-robotics",
      "/api/plugins/blender-studio/breakdown-sheet",
      "/api/plugins/blender-studio/annotation-raycast",
      "/api/plugins/blender-studio/jobs/bj_1/rerun-params",
    ]) {
      const res = await app.request(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 403, `${route} must require local desktop request`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: 100x V3 prelude covers all 13 pillars, 14 V3 additions, and ambientCG guard", () => {
  assert.equal(BLENDER_CINEMA_LIGHTING_PRESETS.length, 7);
  assert.equal(BLENDER_PBR_MATERIAL_PRESETS.length, 16);

  assert.equal(
    validateAmbientCgUrl("https://ambientcg.com/api/v2/full_json?q=metal").hostname,
    "ambientcg.com",
  );
  assert.throws(() => validateAmbientCgUrl("http://ambientcg.com/api/v2/full_json"));
  assert.throws(() => validateAmbientCgUrl("https://evil.example.com/a.zip"));

  const addon = buildBlenderBridgeAddonSource(9876);
  assert.ok(addon.includes('cmd == "sculpt_stroke"'));
  assert.ok(addon.includes('cmd == "sculpt_voxel_remesh"'));
  assert.ok(addon.includes("sculpt_brush_type"));

  const prelude = buildTedcubPreludeSource({ jobDir: "/tmp/bj_100x" });
  const requiredFns = [
    // Pillar 0
    "tc_compat_get_fcurves",
    "tc_compat_set_sculpt_brush",
    "tc_compat_eevee_engine",
    "tc_compat_set_metric_scene",
    "tc_guard_save_checkpoint",
    "tc_guard_restore_checkpoint",
    "tc_guard_spatial_audit",
    "tc_guard_vram_safe_render",
    "tc_env_mount_reference",
    // Pillar 1 & 2
    "tc_sculpt_metaball_base",
    "tc_sculpt_voxel_union",
    "tc_sculpt_apply_strokes",
    "tc_sculpt_alpha_stamp",
    "tc_loft_sections",
    "tc_sweep_profile",
    "tc_lathe_profile",
    "tc_hardsurface_finish",
    "tc_boolean_panel_cut",
    "tc_geo_break_symmetry",
    "tc_geo_add_decal_patch",
    // Pillar 3 & 4
    "tc_make_pbr_material",
    "tc_mat_enable_micro_displacement",
    "tc_mat_height_lerp",
    "tc_mat_rgb_mask_id",
    "tc_mat_eye_multilayer",
    "tc_mat_skin_three_zone",
    "tc_mat_triplanar_blend",
    "tc_npr_cel_shader",
    "tc_npr_transfer_face_normals",
    "tc_npr_inverted_hull_outline",
    "tc_setup_lookdev_stage",
    "tc_add_scale_mannequin",
    "tc_create_terrain",
    "tc_env_scatter_geonodes",
    "tc_env_foliage_normal_transfer",
    "tc_setup_atmosphere",
    // Pillar 5
    "tc_game_quad_retopo",
    "tc_game_smart_uv",
    "tc_game_generate_lods",
    "tc_game_coacd_collision",
    "tc_bake_and_export_game_asset",
    // Pillar 8, 9, 10
    "tc_light_add_physical",
    "tc_light_add_indoor_portal",
    "tc_light_setup_cinema",
    "tc_light_tyndall_volume",
    "tc_light_enable_caustics",
    "tc_render_setup_cinema_comp",
    "tc_render_configure_passes",
    "tc_render_breakdown_sheet",
    "tc_cine_create_camera",
    "tc_cine_compose_shot",
    "tc_cine_animate_rig",
    "tc_cine_render_sequence",
    "tc_rig_humanoid",
    "tc_rig_creature",
    "tc_rig_mechanical",
    "tc_groom_hair_curves",
    "tc_groom_curves_to_cards",
    "tc_anim_setup_arkit52",
    "tc_anim_lipsync_audio",
    "tc_anim_procedural_action",
    // Pillar 11 & 12
    "tc_vfx_particles",
    "tc_vfx_fluid_smoke",
    "tc_vfx_fluid_liquid",
    "tc_phys_rigid_body",
    "tc_phys_fracture_simple",
    "tc_phys_cloth",
    "tc_vfx_mesh_trail",
    "tc_vfx_dissolve_rim",
    "tc_vfx_export_vat",
    "tc_vfx_export_flipbook",
    "tc_sim_generate_dataset",
    "tc_sim_export_robotics",
  ];
  for (const fn of requiredFns) {
    assert.ok(prelude.includes(`def ${fn}(`), `missing 100X prelude helper ${fn}`);
  }
});

test("blender-studio: external 3D providers expose beginner metadata and connection test route", async () => {
  const dir = makeTempDir("tedcub-blender-ext3d-");
  const http = await import("node:http");
  const mockServer = http.createServer((req, res) => {
    if (req.url === "/system_stats") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ devices: [{ name: "Mock RTX 4090", vram_total: 24 * 1024 ** 3 }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
  const addr = mockServer.address() as net.AddressInfo;

  try {
    const mgr = new BlenderStudioPluginManager(dir);
    const status = await mgr.getStatus();
    const tripo = status.external3dProviders.find((p) => p.id === "tripo");
    const comfy = status.external3dProviders.find((p) => p.id === "comfyui");
    assert.equal(tripo?.mode, "cloud");
    assert.equal(tripo?.requiresLocalGpu, false);
    assert.equal(tripo?.recommended, true);
    assert.ok(tripo?.signupUrl.includes("tripo3d.ai"));
    assert.ok(tripo?.defaultEndpoint.startsWith("https://"));
    assert.equal(comfy?.mode, "local");
    assert.equal(comfy?.requiresLocalGpu, true);

    const app = new Hono();
    registerBlenderStudioRoutes(app, { blenderStudioPlugin: mgr });

    // Missing API key returns clear 400 message
    const missingKeyRes = await app.request("/api/plugins/blender-studio/external-3d/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "tripo" }),
    });
    assert.equal(missingKeyRes.status, 400);
    const missingJson = (await missingKeyRes.json()) as { ok: boolean; message: string };
    assert.equal(missingJson.ok, false);
    assert.ok(missingJson.message.includes("API Key"));

    // Live mock ComfyUI /system_stats succeeds with GPU info
    const comfyRes = await app.request("/api/plugins/blender-studio/external-3d/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "comfyui", endpoint: `http://127.0.0.1:${addr.port}` }),
    });
    assert.equal(comfyRes.status, 200);
    const comfyJson = (await comfyRes.json()) as { ok: boolean; message: string };
    assert.equal(comfyJson.ok, true);
    assert.ok(comfyJson.message.includes("Mock RTX 4090"));
  } finally {
    mockServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("blender-studio: Sculta and Bob optional MCP slots detect, mount, toggle, and uninstall", async () => {
  const dir = makeTempDir("tedcub-blender-headless3d-");
  const { LocalPluginManager } = await import("./local-plugin-manager.js");
  try {
    const fakeSculta = path.join(dir, process.platform === "win32" ? "sculta-mcp.exe" : "sculta-mcp");
    fs.writeFileSync(fakeSculta, "fake-binary", "utf8");

    const mgr = new BlenderStudioPluginManager(dir);
    const localPluginManager = new LocalPluginManager(dir);
    const app = new Hono();
    registerBlenderStudioRoutes(app, { blenderStudioPlugin: mgr, localPluginManager });

    // Detect custom native Sculta binary
    const detectRes = await app.request("/api/plugins/blender-studio/headless-3d/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "sculta", customPath: fakeSculta }),
    });
    assert.equal(detectRes.status, 200);
    const detectJson = (await detectRes.json()) as {
      ok: boolean;
      engine: { detected: boolean; detectionMode: string; detectedPath: string };
    };
    assert.equal(detectJson.ok, true);
    assert.equal(detectJson.engine.detected, true);
    assert.equal(detectJson.engine.detectionMode, "native");
    assert.equal(detectJson.engine.detectedPath, fakeSculta);

    // Mount & enable Sculta MCP slot
    const mountRes = await app.request("/api/plugins/blender-studio/headless-3d/mount", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "sculta", enabled: true }),
    });
    assert.equal(mountRes.status, 200);
    const mountedPlugin = localPluginManager.get("sculta-3d-mcp");
    assert.ok(mountedPlugin, "sculta-3d-mcp plugin must be installed");
    assert.equal(mountedPlugin.enabled, true);
    assert.equal(mountedPlugin.manifest.capabilities?.mcpServers?.[0]?.command, fakeSculta);

    // Disable Sculta MCP slot
    const disableRes = await app.request("/api/plugins/blender-studio/headless-3d/mount", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "sculta", enabled: false }),
    });
    assert.equal(disableRes.status, 200);
    assert.equal(localPluginManager.get("sculta-3d-mcp")?.enabled, false);

    // Uninstall Sculta MCP slot
    const uninstallRes = await app.request("/api/plugins/blender-studio/headless-3d/mount", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "sculta", uninstall: true }),
    });
    assert.equal(uninstallRes.status, 200);
    assert.equal(localPluginManager.get("sculta-3d-mcp"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
