import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import {
  BLENDER_LIGHTING_PRESETS,
  BLENDER_MATERIAL_PRESETS,
  buildBlenderBridgeAddonSource,
  buildTedcubPreludeSource,
} from "./blender-bridge-addon.js";
import {
  BlenderStudioPluginManager,
  normalizeBlenderExecutableInput,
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
