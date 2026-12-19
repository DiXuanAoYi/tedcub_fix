import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerGitRoutes } from "./routes/git-routes.js";

test("registerGitRoutes registers the full /api/git surface", () => {
  const app = new Hono();
  registerGitRoutes(app, { resolveDefaultWorkDir: () => "/tmp/room", defaultDir: "/tmp/root" });
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "GET /api/git/status",
    "POST /api/git/init",
    "POST /api/git/remote",
    "POST /api/git/branch",
    "POST /api/git/stage",
    "POST /api/git/unstage",
    "POST /api/git/discard",
    "GET /api/git/diff",
    "GET /api/git/diff-all",
    "POST /api/git/suggest-commit",
    "POST /api/git/commit",
    "POST /api/git/pull",
    "POST /api/git/push",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("git routes validate params before touching git", async () => {
  const app = new Hono();
  registerGitRoutes(app, { resolveDefaultWorkDir: () => "/tmp/room", defaultDir: "/tmp/root" });

  const noDir = await app.request("/api/git/init", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(noDir.status, 400);
  assert.equal(((await noDir.json()) as { ok: boolean }).ok, false);

  const noFile = await app.request("/api/git/diff?dir=/tmp/x");
  assert.equal(noFile.status, 400);

  const noMessage = await app.request("/api/git/commit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dir: "/tmp/x" }),
  });
  assert.equal(noMessage.status, 400);
});

test("resolveDefaultWorkDir dep is used when only roomId is given", async () => {
  const app = new Hono();
  let seen = "";
  registerGitRoutes(app, {
    resolveDefaultWorkDir: (roomId) => {
      seen = roomId;
      return "/tmp/nonexistent-room-dir";
    },
    defaultDir: "/tmp/root",
  });
  const res = await app.request("/api/git/status?roomId=room-42");
  assert.equal(seen, "room-42");
  const body = (await res.json()) as { ok: boolean; status?: { error?: string } };
  // 目录不存在时 git status 返回 error，ok 应为 false，但路由本身必须正常响应
  assert.equal(typeof body.ok, "boolean");
});
