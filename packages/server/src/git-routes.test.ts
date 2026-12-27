import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    "GET /api/git/gate/status",
    "POST /api/git/gate/run",
    "POST /api/git/gate/cancel",
    "POST /api/git/gate/baseline",
    "GET /api/git/gate/report",
    "GET /api/git/checkpoints",
    "POST /api/git/checkpoints",
    "GET /api/git/checkpoints/:id/diff",
    "POST /api/git/checkpoints/:id/restore",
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

test("git gate routes enforce whitelist, promote baseline, and serve CSP-protected report", async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-gate-test-"));
  try {
    fs.mkdirSync(path.join(tmpRepo, ".git"));
    fs.mkdirSync(path.join(tmpRepo, ".tmp"));
    fs.writeFileSync(
      path.join(tmpRepo, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: {
          typecheck: "echo ok",
          test: "echo ok",
          evil: "echo should-not-appear",
        },
      }),
      "utf8",
    );

    const app = new Hono();
    registerGitRoutes(app, {
      resolveDefaultWorkDir: () => tmpRepo,
      defaultDir: tmpRepo,
      isAllowedGitDir: (dir) => path.resolve(dir) === path.resolve(tmpRepo),
    });

    // Unauthorized directory is blocked
    const denied = await app.request(`/api/git/gate/status?dir=${encodeURIComponent(os.tmpdir())}`);
    assert.equal(denied.status, 403);

    // Non-whitelist script mode rejected
    const badMode = await app.request("/api/git/gate/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir: tmpRepo, mode: "evil" }),
    });
    assert.equal(badMode.status, 400);

    // Status exposes only whitelisted scripts
    const statusRes = await app.request(`/api/git/gate/status?dir=${encodeURIComponent(tmpRepo)}`);
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as {
      ok: boolean;
      gate: { capabilities: { scripts: string[]; canRunQuick: boolean; canRunFull: boolean } };
    };
    assert.equal(statusBody.ok, true);
    assert.deepEqual(statusBody.gate.capabilities.scripts, ["typecheck", "test"]);
    assert.equal(statusBody.gate.capabilities.canRunQuick, true);
    assert.equal(statusBody.gate.capabilities.canRunFull, true);

    // Invalid report kind rejected
    const badKind = await app.request(
      `/api/git/gate/report?dir=${encodeURIComponent(tmpRepo)}&kind=../../package.json`,
    );
    assert.equal(badKind.status, 400);

    // Promoting baseline fails if latest missing
    const noLatest = await app.request("/api/git/gate/baseline", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir: tmpRepo }),
    });
    assert.equal(noLatest.status, 400);

    // Write valid passing latest report + HTML, promote baseline, and fetch HTML report
    const latestJson = {
      mode: "full",
      passed: true,
      startedAt: "2026-12-22T12:00:00.000Z",
      finishedAt: "2026-12-22T12:00:10.000Z",
      checks: [{ name: "logic", status: "PASS", ms: 100 }],
      metrics: {
        load: { rps: 420, errorRate: 0, read: { p95: 35 }, nextSteps: { p95: 150 } },
        logicProbes: {
          malformedRejected: 6,
          malformedTotal: 6,
          roomIsolated: true,
          langIsolated: true,
          faultNotCached: true,
        },
      },
      rssMb: { final: 112 },
    };
    fs.writeFileSync(path.join(tmpRepo, ".tmp", "bench-latest.json"), JSON.stringify(latestJson), "utf8");
    fs.writeFileSync(path.join(tmpRepo, ".tmp", "bench-latest.html"), "<html><body>OK</body></html>", "utf8");

    const promoteRes = await app.request("/api/git/gate/baseline", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir: tmpRepo }),
    });
    assert.equal(promoteRes.status, 200);
    const promoteBody = (await promoteRes.json()) as {
      ok: boolean;
      gate: {
        baseline: { passed: boolean; rps: number; logicProbes: { ok: boolean } } | null;
        reports: { baselineHtmlPath: string | null };
      };
    };
    assert.equal(promoteBody.ok, true);
    assert.equal(promoteBody.gate.baseline?.passed, true);
    assert.equal(promoteBody.gate.baseline?.rps, 420);
    assert.equal(promoteBody.gate.baseline?.logicProbes.ok, true);
    assert.ok(promoteBody.gate.reports.baselineHtmlPath);

    const htmlRes = await app.request(`/api/git/gate/report?dir=${encodeURIComponent(tmpRepo)}&kind=baseline`);
    assert.equal(htmlRes.status, 200);
    assert.ok((htmlRes.headers.get("content-security-policy") || "").includes("default-src 'none'"));
    assert.ok((await htmlRes.text()).includes("<body>OK</body>"));

    // Cancel when idle returns cleanly
    const cancelRes = await app.request("/api/git/gate/cancel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dir: tmpRepo }),
    });
    assert.equal(cancelRes.status, 200);
    assert.deepEqual(await cancelRes.json(), { ok: true, cancelled: false, runId: null });
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
