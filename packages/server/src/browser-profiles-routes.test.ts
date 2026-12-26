import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { cliAccountManager, localProxyRelayManager } from "@chat-sop/harness-pi";
import type { BuiltinBrowserHub } from "./builtin-browser-hub.js";
import type { WebSearchService } from "./web-search-service.js";
import { registerBuiltinBrowserRoutes } from "./routes/builtin-browser-routes.js";

test("browser profiles routes project CLI accounts, guard external-cdp SSRF, and prepare loopback proxy relay", async () => {
  const prevDataDir = process.env.TEDCUB_DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-browser-profiles-"));
  process.env.TEDCUB_DATA_DIR = tmpDir;

  const app = new Hono();
  let allowLocal = true;
  registerBuiltinBrowserRoutes(app, {
    builtinBrowserHub: {} as BuiltinBrowserHub,
    webSearchService: {} as WebSearchService,
    isLocalDesktopRequest: () => allowLocal,
  });

  let acctId: string | null = null;
  try {
    const acct = cliAccountManager.addAccount("claude-cli", {
      label: "Profile Workspace Acct",
      proxyUrl: "socks5h://u_prof:p_secret@127.0.0.1:19999",
    });
    acctId = acct.id;

    // 1. Desktop-only guard
    allowLocal = false;
    const forbidden = await app.request("/api/browser/profiles");
    assert.equal(forbidden.status, 403);
    allowLocal = true;

    // 2. List profiles includes default + CLI account profile with masked proxy
    const listRes = await app.request("/api/browser/profiles");
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      profiles: Array<{ profileId: string; proxyDisplay?: string; proxyConfigured?: boolean }>;
    };
    assert.equal(listJson.ok, true);
    const expectedProfileId = `acct-claude-cli-${acct.id}`;
    const projected = listJson.profiles.find((p) => p.profileId === expectedProfileId);
    assert.ok(projected);
    assert.equal(projected?.proxyConfigured, true);
    assert.ok(projected?.proxyDisplay && !projected.proxyDisplay.includes("p_secret"));

    // 3. Prepare relay returns loopback URL without credentials
    const relayRes = await app.request(
      `/api/browser/profiles/${encodeURIComponent(expectedProfileId)}/prepare-relay`,
      { method: "POST" },
    );
    assert.equal(relayRes.status, 200);
    const relayJson = (await relayRes.json()) as {
      ok: boolean;
      localProxyUrl?: string;
      maskedProxy?: string;
    };
    assert.equal(relayJson.ok, true);
    assert.match(relayJson.localProxyUrl || "", /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(!String(relayJson.maskedProxy || "").includes("p_secret"));

    // 4. Create external-cdp rejects non-loopback host (SSRF protection)
    const badCdp = await app.request("/api/browser/profiles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        label: "Remote CDP",
        driver: "external-cdp",
        externalCdpUrl: "http://198.51.100.10:9222",
      }),
    });
    assert.equal(badCdp.status, 403);

    // 5. Create valid loopback external-cdp profile & delete it
    const goodCdp = await app.request("/api/browser/profiles", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profileId: "camoufox-1",
        label: "Camoufox Local",
        driver: "external-cdp",
        externalCdpUrl: "http://127.0.0.1:9222",
      }),
    });
    assert.equal(goodCdp.status, 200);

    const delBad = await app.request(`/api/browser/profiles/${encodeURIComponent(expectedProfileId)}`, {
      method: "DELETE",
    });
    assert.equal(delBad.status, 400);

    const delGood = await app.request("/api/browser/profiles/camoufox-1", { method: "DELETE" });
    assert.equal(delGood.status, 200);
  } finally {
    if (acctId) cliAccountManager.removeAccount("claude-cli", acctId, true);
    await localProxyRelayManager.closeAll();
    if (prevDataDir === undefined) delete process.env.TEDCUB_DATA_DIR;
    else process.env.TEDCUB_DATA_DIR = prevDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
