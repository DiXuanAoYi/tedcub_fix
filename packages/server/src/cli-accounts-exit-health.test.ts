import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { cliAccountManager, localProxyRelayManager } from "@chat-sop/harness-pi";
import type { LlmConfigStore } from "./llm-config.js";
import { registerCliAccountsRoutes } from "./routes/cli-accounts-routes.js";

function listen(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") reject(new Error("no addr"));
      else resolve(addr.port);
    });
  });
}

function close(server: http.Server): Promise<void> {
  server.closeAllConnections?.();
  return new Promise((resolve) => server.close(() => resolve()));
}

test("test-proxy returns exit IP, geo, timezone mismatch, and detects cross-account exit IP collision", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-exit-health-"));
  const llmConfigStore = { save: () => ({}) } as unknown as LlmConfigStore;

  // Mock exit-IP endpoint returning a deterministic IP + timezone
  const ipEchoServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ip: "203.0.113.42",
        country: "Japan",
        city: "Tokyo",
        timezone: { id: "Pacific/Kiritimati" },
        connection: { isp: "Mock Residential ISP" },
      }),
    );
  });
  const ipEchoPort = await listen(ipEchoServer);

  // Mock upstream HTTP proxy forwarding to ipEchoServer
  const mockProxy = http.createServer((req, res) => {
    const targetUrl = new URL(req.url || "");
    const fwd = http.request(
      {
        host: "127.0.0.1",
        port: Number(targetUrl.port),
        path: targetUrl.pathname + targetUrl.search,
        method: req.method,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 200, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    req.pipe(fwd);
  });
  const proxyPort = await listen(mockProxy);

  const app = new Hono();
  let allowDesktop = true;
  registerCliAccountsRoutes(app, {
    llmConfigStore,
    isLocalDesktopRequest: () => allowDesktop,
    exitIpProbeUrls: [`http://127.0.0.1:${ipEchoPort}/json`],
  });

  let a1Id: string | null = null;
  let a2Id: string | null = null;

  try {
    const a1 = cliAccountManager.addAccount("claude-cli", {
      label: "Test Exit A1",
      proxyUrl: `http://u1:p1@127.0.0.1:${proxyPort}`,
    });
    a1Id = a1.id;
    const a2 = cliAccountManager.addAccount("claude-cli", {
      label: "Test Exit A2",
      proxyUrl: `http://u2:p2@127.0.0.1:${proxyPort}`,
    });
    a2Id = a2.id;

    // 1. Desktop-only guard check
    allowDesktop = false;
    const denied = await app.request(`/api/config/llm/cli-accounts/claude-cli/${a1.id}/test-proxy`, {
      method: "POST",
    });
    assert.equal(denied.status, 403);
    allowDesktop = true;

    // 2. First account exit check
    const r1 = await app.request(`/api/config/llm/cli-accounts/claude-cli/${a1.id}/test-proxy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checkExitIp: true }),
    });
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as Record<string, unknown>;
    assert.equal(j1.reachable, true);
    assert.equal(j1.exitIp, "203.0.113.42");
    assert.equal(j1.country, "Japan");
    assert.equal(j1.city, "Tokyo");
    assert.equal(j1.timezone, "Pacific/Kiritimati");
    assert.equal(j1.org, "Mock Residential ISP");
    assert.equal(j1.timezoneMismatch, true);
    assert.ok(!String(j1.target).includes("p1"));

    // 3. Second account exit check collides with A1
    const r2 = await app.request(`/api/config/llm/cli-accounts/claude-cli/${a2.id}/test-proxy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ checkExitIp: true }),
    });
    assert.equal(r2.status, 200);
    const j2 = (await r2.json()) as {
      exitIp?: string;
      exitProbeError?: string;
      collidingAccounts?: Array<{ accountId: string; label: string }>;
    };
    assert.notEqual(a1.id, a2.id);
    assert.equal(j2.exitIp, "203.0.113.42", `j2=${JSON.stringify(j2)}`);
    assert.ok(Array.isArray(j2.collidingAccounts), `j2=${JSON.stringify(j2)}`);
    assert.equal(j2.collidingAccounts?.length, 1);
    assert.equal(j2.collidingAccounts?.[0]?.accountId, a1.id);

    // 4. launch-isolated-login rejects host-default
    const rHost = await app.request(
      `/api/config/llm/cli-accounts/claude-cli/host-default/launch-isolated-login`,
      { method: "POST" },
    );
    assert.equal(rHost.status, 400);
  } finally {
    if (a1Id) cliAccountManager.removeAccount("claude-cli", a1Id, true);
    if (a2Id) cliAccountManager.removeAccount("claude-cli", a2Id, true);
    await localProxyRelayManager.closeAll();
    await close(mockProxy);
    await close(ipEchoServer);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
