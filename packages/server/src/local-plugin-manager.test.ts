import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import {
  LocalPluginManager,
  getPluginManifestSchemaV1,
  isPathInsideDir,
  validatePluginManifest,
} from "./local-plugin-manager.js";
import { registerLocalPluginsRoutes } from "./routes/local-plugins-routes.js";
import { AuditTrailStore } from "./audit-webhooks.js";
import { TemplateStore } from "./template-store.js";

function withTempDir(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-plugin-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

test("validatePluginManifest accepts valid v1 manifest and rejects invalid id / traversal", () => {
  const ok = validatePluginManifest({
    manifestVersion: 1,
    id: "release-helper",
    name: "Release Helper",
    version: "1.2.3",
    permissions: ["templates:read"],
    capabilities: {
      skills: [{ id: "check", title: "Check", file: "skills/check.md" }],
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.manifest?.id, "release-helper");

  const badId = validatePluginManifest({
    manifestVersion: 1,
    id: "../escape",
    name: "Bad",
    version: "1.0.0",
  });
  assert.equal(badId.ok, false);

  const traversal = validatePluginManifest({
    manifestVersion: 1,
    id: "traversal-test",
    name: "Traversal",
    version: "1.0.0",
    capabilities: {
      skills: [{ id: "bad", title: "Bad", file: "../../secret.md" }],
    },
  });
  assert.equal(traversal.ok, false);
});

test("isPathInsideDir strictly prevents prefix bypass and traversal", () => {
  const base = path.join(os.tmpdir(), "tedcub-base");
  assert.equal(isPathInsideDir(base, path.join(base, "sub", "file.md")), true);
  assert.equal(isPathInsideDir(base, path.join(os.tmpdir(), "tedcub-base-evil", "a.md")), false);
  assert.equal(isPathInsideDir(base, path.join(base, "..", "other.md")), false);
});

test("LocalPluginManager installs safe plugin enabled, hooks plugin disabled pending review", async () => {
  await withTempDir((dir) => {
    const mgr = new LocalPluginManager(dir);

    const safeRes = mgr.installFromManifest(
      {
        manifestVersion: 1,
        id: "safe-skill",
        name: "Safe Skill",
        version: "0.1.0",
        permissions: ["templates:read"],
        capabilities: {
          skills: [{ id: "guide", title: "Guide", file: "skills/guide.md" }],
        },
      },
      { files: { "skills/guide.md": "# Hello Skill\n" } },
    );
    assert.equal(safeRes.plugin.enabled, true);
    assert.equal(safeRes.plugin.requiresReview, false);

    const skillContent = mgr.readSkillContent("safe-skill", "guide");
    assert.equal(skillContent.content, "# Hello Skill\n");

    const hookRes = mgr.installFromManifest({
      manifestVersion: 1,
      id: "hook-plugin",
      name: "Hook Plugin",
      version: "0.1.0",
      permissions: ["exec:hook"],
      capabilities: {
        hooks: [{ name: "h1", phase: "post_turn", command: "node", args: ["-v"] }],
      },
    });
    assert.equal(hookRes.plugin.requiresReview, true);
    assert.equal(hookRes.plugin.enabled, false);

    assert.equal(mgr.getActiveContributions().skills.length, 1);
    assert.equal(mgr.getActiveContributions().hooks.length, 0);

    mgr.setEnabled("hook-plugin", true);
    assert.equal(mgr.getActiveContributions().hooks.length, 1);

    assert.equal(mgr.uninstall("safe-skill"), true);
    assert.equal(mgr.get("safe-skill"), null);
  });
});

test("registerLocalPluginsRoutes enforces desktop-only writes and serves manifest schema", async () => {
  await withTempDir(async (dir) => {
    let local = false;
    const app = new Hono();
    const localPluginManager = new LocalPluginManager(dir);
    const templateStore = new TemplateStore(dir);
    const auditStore = new AuditTrailStore(dir);
    registerLocalPluginsRoutes(app, {
      localPluginManager,
      templateStore,
      auditStore,
      isLocalDesktopRequest: () => local,
    });

    const schemaRes = await app.request("/api/local-plugins/manifest-schema");
    assert.equal(schemaRes.status, 200);
    const schemaJson = await schemaRes.json();
    assert.equal(schemaJson.manifestVersion, getPluginManifestSchemaV1().manifestVersion);
    assert.equal(schemaJson.title, getPluginManifestSchemaV1().title);

    const deniedInstall = await app.request("/api/local-plugins/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        manifest: { manifestVersion: 1, id: "p1", name: "P1", version: "1.0.0" },
      }),
    });
    assert.equal(deniedInstall.status, 403);

    local = true;
    const allowedInstall = await app.request("/api/local-plugins/install", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        manifest: { manifestVersion: 1, id: "p1", name: "P1", version: "1.0.0" },
      }),
    });
    assert.equal(allowedInstall.status, 201);

    const listRes = await app.request("/api/local-plugins");
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { plugins: Array<{ id: string }> };
    assert.equal(listJson.plugins.length, 1);
    assert.equal(listJson.plugins[0].id, "p1");
    assert.equal(auditStore.list(10).some((e) => e.category === "plugin"), true);
  });
});
