import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import {
  ScopedApiKeyManager,
  canAccessRoom,
  extractScopedApiToken,
  isScopedApiTokenFormat,
} from "./scoped-api-keys.js";
import { buildScopedOpenApiSpec } from "./openapi-spec.js";
import { registerScopedOpenApiRoutes } from "./routes/scoped-openapi-routes.js";
import { AuditTrailStore } from "./audit-webhooks.js";
import { LocalPluginManager } from "./local-plugin-manager.js";
import { TemplateStore } from "./template-store.js";

function withTempDir(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-openapi-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

test("ScopedApiKeyManager hashes tokens at rest, enforces rate limit, expiry, and room allowlist", async () => {
  await withTempDir((dir) => {
    const mgr = new ScopedApiKeyManager(dir);
    const { key, token } = mgr.create({
      name: "CI Key",
      scopes: ["rooms:read", "messages:read"],
      roomIds: ["room_a"],
      rateLimitPerMin: 2,
    });

    assert.equal(isScopedApiTokenFormat(token), true);
    assert.equal("tokenHash" in key, false);

    // Ensure plaintext token is NOT persisted on disk
    const rawFile = fs.readFileSync(mgr.filePath, "utf8");
    assert.equal(rawFile.includes(token), false);

    assert.equal(extractScopedApiToken({ authorization: `Bearer ${token}` }), token);
    assert.equal(extractScopedApiToken({ xApiKey: token }), token);

    const t0 = Date.now();
    const ok1 = mgr.verify(token, { nowMs: t0 });
    assert.equal(ok1.ok, true);
    if (ok1.ok) {
      assert.equal(canAccessRoom(ok1.key, "room_a"), true);
      assert.equal(canAccessRoom(ok1.key, "room_b"), false);
    }

    const ok2 = mgr.verify(token, { nowMs: t0 + 1000 });
    assert.equal(ok2.ok, true);

    const rateLimited = mgr.verify(token, { nowMs: t0 + 2000 });
    assert.equal(rateLimited.ok, false);
    if (!rateLimited.ok) assert.equal(rateLimited.status, 429);

    const rotated = mgr.rotate(key.id);
    assert.notEqual(rotated.token, token);
    const oldVerify = mgr.verify(token, { nowMs: t0 + 120_000 });
    assert.equal(oldVerify.ok, false);
    const newVerify = mgr.verify(rotated.token, { nowMs: t0 + 120_000 });
    assert.equal(newVerify.ok, true);

    mgr.update(key.id, { enabled: false });
    const disabledVerify = mgr.verify(rotated.token, { nowMs: t0 + 130_000 });
    assert.equal(disabledVerify.ok, false);
    if (!disabledVerify.ok) assert.equal(disabledVerify.status, 403);
  });
});

test("buildScopedOpenApiSpec emits OpenAPI 3.1.0 with core paths", () => {
  const spec = buildScopedOpenApiSpec({ baseUrl: "http://127.0.0.1:4310/", version: "1.1.0" });
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.servers[0].url, "http://127.0.0.1:4310");
  assert.ok("/api/v1/openapi.json" in spec.paths);
  assert.ok("/api/v1/rooms" in spec.paths);
  assert.ok("/api/v1/plugins" in spec.paths);
});

test("registerScopedOpenApiRoutes enforces scopes, room allowlist, and desktop-only management", async () => {
  await withTempDir(async (dir) => {
    let isLocal = false;
    const app = new Hono();
    const auditStore = new AuditTrailStore(dir);
    const templateStore = new TemplateStore(dir);
    const localPluginManager = new LocalPluginManager(dir);
    const scopedApiKeyManager = new ScopedApiKeyManager(dir);

    const rooms = [
      {
        id: "room_a",
        name: "Alpha",
        kind: "direct",
        activeSegmentId: "seg_1",
        personas: [],
        updatedAt: new Date().toISOString(),
      },
      {
        id: "room_b",
        name: "Beta",
        kind: "group",
        activeSegmentId: "seg_2",
        personas: [],
        updatedAt: new Date().toISOString(),
      },
    ];

    const kernel = {
      listRooms: () => rooms,
      getRoom: (id: string) => rooms.find((r) => r.id === id) ?? null,
      getRoomMessagesWindow: (roomId: string) => ({ roomId, messages: [], hasMore: false }),
      recordRoomMessage: () => {
        throw new Error("not used");
      },
      listScheduledTasks: () => [],
      getScheduledTask: () => null,
      createScheduledTask: () => {
        throw new Error("not used");
      },
      updateScheduledTask: () => {
        throw new Error("not used");
      },
      deleteScheduledTask: () => false,
    } as never;

    const engine = {
      authManager: {
        listPending: () => [],
        getAuditLog: () => [],
        getPolicy: () => ({ preset: "ask" }),
      },
      getLlmPublicConfig: () => ({ mode: "pi", model: "mock" }),
    } as never;

    registerScopedOpenApiRoutes(app, {
      kernel,
      engine,
      activeTurnHub: { listActiveRunDetails: () => [] } as never,
      templateStore,
      localPluginManager,
      scopedApiKeyManager,
      builtinBrowserHub: { getAuditLog: () => [] } as never,
      auditStore,
      getTrafficLight: () => ({ state: "green" } as never),
      isLocalDesktopRequest: () => isLocal,
      emitRoomUpdated: () => {},
      serverVersion: "1.1.0",
    });

    // Public spec works
    const specRes = await app.request("/api/v1/openapi.json");
    assert.equal(specRes.status, 200);

    // Non-local key creation is blocked
    const deniedCreate = await app.request("/api/openapi/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Remote", scopes: ["rooms:read"] }),
    });
    assert.equal(deniedCreate.status, 403);

    // Local key creation succeeds
    isLocal = true;
    const createRes = await app.request("/api/openapi/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Scoped Reader",
        scopes: ["rooms:read"],
        roomIds: ["room_a"],
      }),
    });
    assert.equal(createRes.status, 201);
    const { token } = (await createRes.json()) as { token: string };

    // Missing token -> 401
    const noAuth = await app.request("/api/v1/rooms");
    assert.equal(noAuth.status, 401);

    // Authorized rooms list is filtered to room_a only
    const roomsRes = await app.request("/api/v1/rooms", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(roomsRes.status, 200);
    const roomsJson = (await roomsRes.json()) as { rooms: Array<{ id: string }> };
    assert.deepEqual(
      roomsJson.rooms.map((r) => r.id),
      ["room_a"],
    );

    // Accessing room_b -> 403
    const deniedRoom = await app.request("/api/v1/rooms/room_b", {
      headers: { "X-Tedcub-Api-Key": token },
    });
    assert.equal(deniedRoom.status, 403);

    // Missing plugins:read scope -> 403
    const deniedScope = await app.request("/api/v1/plugins", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deniedScope.status, 403);
    assert.equal(auditStore.list(20).some((e) => e.category === "openapi"), true);
  });
});
