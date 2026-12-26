import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import {
  CliAccountError,
  HOST_DEFAULT_ACCOUNT_ID,
  agyLiveProbe,
  cliAccountManager,
  computeCliAccountIsolation,
  runWithCliAccountLease,
} from "@chat-sop/harness-pi";
import { registerCliAccountsRoutes } from "./routes/cli-accounts-routes.js";
import { registerSettingsBackupRoutes } from "./routes/settings-backup-routes.js";
import { registerTerminalRoutes } from "./routes/terminal-routes.js";

async function withIsolatedAccountCleanup<T>(fn: () => Promise<T>): Promise<T> {
  const prevSettings = cliAccountManager.exportSettings();
  const created: Array<{ provider: "codex-cli" | "gemini-cli"; id: string }> = [];
  cliAccountManager.configure(undefined);
  try {
    return await fn();
  } finally {
    for (const p of ["codex-cli", "gemini-cli"] as const) {
      for (const a of cliAccountManager.getSettings(p).accounts) {
        if (a.id !== HOST_DEFAULT_ACCOUNT_ID) created.push({ provider: p, id: a.id });
      }
    }
    for (const c of created) {
      cliAccountManager.removeAccount(c.provider, c.id, true);
    }
    cliAccountManager.configure(prevSettings);
  }
}

test("HTTP cli-accounts routes never leak credential contents from profile dirs", async () => {
  await withIsolatedAccountCleanup(async () => {
    const app = new Hono();
    const saved: unknown[] = [];
    const llmConfigStore: any = { save: (cfg: unknown) => { saved.push(cfg); return true; } };
    registerCliAccountsRoutes(app, { llmConfigStore });

    // Create isolated codex-cli account
    const createRes = await app.request("/api/config/llm/cli-accounts/codex-cli", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Work Codex" }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as any;
    const acctId = created.account.id as string;

    // Write secret credential file inside isolated CODEX_HOME
    const profileDir = cliAccountManager.getProfileDirDisplay("codex-cli", acctId);
    const codexHome = path.join(profileDir, "codex-home");
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(
      path.join(codexHome, "auth.json"),
      JSON.stringify({ access_token: "SUPER_SECRET_OAUTH_TOKEN_999", refresh_token: "REFRESH_SECRET_888" }),
    );

    const endpoints = [
      "/api/config/llm/cli-accounts",
      "/api/config/llm/cli-accounts?provider=codex-cli",
      `/api/config/llm/cli-accounts/codex-cli/${acctId}/probe`,
      `/api/config/llm/cli-accounts/codex-cli/${acctId}/activate`,
      `/api/config/llm/cli-accounts/codex-cli/${acctId}/reset-health`,
    ];
    for (const url of endpoints) {
      const method = url.includes("/probe") || url.includes("/activate") || url.includes("/reset-health") ? "POST" : "GET";
      const res = await app.request(url, { method });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.equal(raw.includes("SUPER_SECRET_OAUTH_TOKEN_999"), false, `${url} leaked access_token`);
      assert.equal(raw.includes("REFRESH_SECRET_888"), false, `${url} leaked refresh_token`);
    }
    const probeRes = await app.request(`/api/config/llm/cli-accounts/codex-cli/${acctId}/probe`, { method: "POST" });
    const probeJson = (await probeRes.json()) as any;
    assert.equal(probeJson.account.authConfigured, true);
  });
});

test("settings backup round-trip sanitizes malicious cliAccounts payload and never exports credentials", async () => {
  await withIsolatedAccountCleanup(async () => {
    const app = new Hono();
    const llmConfigStore: any = {
      save: () => true,
      getRaw: () => ({}),
    };
    const asrStore: any = { getPublic: () => ({}), save: () => {} };
    const githubStore: any = { load: () => ({}), save: () => {} };
    const kernel: any = {
      listPersonas: () => [],
      getContextConfig: () => ({}),
      updateContextConfig: () => {},
      getHubSnapshot: () => ({ connected: false, mounts: [] }),
    };
    registerSettingsBackupRoutes(app, {
      kernel,
      llmConfigStore,
      standaloneProviders: { listPublic: () => ({ providers: [], activeStandaloneProviderId: null }), upsert: () => ({}) } as any,
      asrConfigStore: asrStore,
      githubMirrorStore: githubStore,
    });

    const a = cliAccountManager.addAccount("codex-cli", { label: "CleanAcct" });
    const codexHome = path.join(cliAccountManager.getProfileDirDisplay("codex-cli", a.id), "codex-home");
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(path.join(codexHome, "auth.json"), '{"token":"SECRET_BACKUP_LEAK"}');

    const exportRes = await app.request("/api/settings/backup");
    assert.equal(exportRes.status, 200);
    const exportText = await exportRes.text();
    assert.equal(exportText.includes("SECRET_BACKUP_LEAK"), false);

    // Malicious restore payload with path-traversal id, injected env/apiKey, and __proto__
    const maliciousPayload = JSON.parse(
      `{"schema":"tedcub-settings-backup-v2","cliAccounts":{"codex-cli":{"activeAccountId":"../evil","routingPolicy":"sticky","maxConcurrentPerAccount":99,"accounts":[{"id":"../evil","provider":"codex-cli","label":"Evil","enabled":true,"priority":1,"env":{"OPENAI_API_KEY":"stolen"},"apiKey":"sk-bad"},{"id":"acct_valid_restored","provider":"codex-cli","label":"Restored","enabled":true,"priority":2}]},"__proto__":{"polluted":true}}}`,
    );
    const restoreRes = await app.request("/api/settings/backup/restore", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(maliciousPayload),
    });
    assert.equal(restoreRes.status, 200);
    assert.equal(({} as any).polluted, undefined);
    const state = cliAccountManager.publicState("codex-cli");
    assert.equal(state.accounts.some((x) => x.id === "../evil"), false);
    const restored = state.accounts.find((x) => x.id === "acct_valid_restored");
    assert.ok(restored);
    assert.equal(restored.authConfigured, false);
    assert.equal((restored as any).apiKey, undefined);
    assert.equal((restored as any).env, undefined);
    assert.equal(state.maxConcurrentPerAccount <= 3, true);
    assert.notEqual(state.activeAccountId, "../evil");
    assert.ok(state.accounts.some((x) => x.id === state.activeAccountId));
  });
});

test("strict room binding never falls back when bound account is missing or disabled", async () => {
  await withIsolatedAccountCleanup(async () => {
    const a = cliAccountManager.addAccount("gemini-cli", { label: "Bound" });
    cliAccountManager.updateAccount("gemini-cli", a.id, { enabled: false });

    await assert.rejects(
      () => runWithCliAccountLease("gemini-cli", a.id, undefined, async () => ({ ok: true })),
      (e: unknown) => e instanceof CliAccountError && e.code === "disabled",
    );
    await assert.rejects(
      () => runWithCliAccountLease("gemini-cli", "acct_deleted", undefined, async () => ({ ok: true })),
      (e: unknown) => e instanceof CliAccountError && e.code === "not_found",
    );
  });
});

test("cli-accounts routes mask proxy credentials, tag zero-network probes, and guard live-verify", async () => {
  await withIsolatedAccountCleanup(async () => {
    agyLiveProbe.clear();
    const app = new Hono();
    const llmConfigStore: any = {
      save: () => true,
      getRaw: () => ({}),
    };
    const asrStore: any = { getPublic: () => ({}), save: () => {} };
    const githubStore: any = { load: () => ({}), save: () => {} };
    const kernel: any = {
      listPersonas: () => [],
      getContextConfig: () => ({}),
      updateContextConfig: () => {},
      getHubSnapshot: () => ({ connected: false, mounts: [] }),
    };
    registerCliAccountsRoutes(app, { llmConfigStore });
    registerSettingsBackupRoutes(app, {
      kernel,
      llmConfigStore,
      standaloneProviders: { listPublic: () => ({ providers: [], activeStandaloneProviderId: null }), upsert: () => ({}) } as any,
      asrConfigStore: asrStore,
      githubMirrorStore: githubStore,
    });

    // Reject invalid proxy URL on add
    const badAdd = await app.request("/api/config/llm/cli-accounts/gemini-cli", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "BadProxy", proxyUrl: "ftp://bad:21" }),
    });
    assert.equal(badAdd.status, 400);

    // Valid proxy URL stored internally but masked in public state and stripped from plain backup
    const addRes = await app.request("/api/config/llm/cli-accounts/gemini-cli", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "ProxyAcct", proxyUrl: "socks5://proxyUser:secretProxyPass@198.51.100.7:1080" }),
    });
    assert.equal(addRes.status, 200);
    const addJson = (await addRes.json()) as any;
    assert.equal(addJson.account.proxyConfigured, true);
    assert.equal(addJson.account.proxyDisplay, "socks5://***@198.51.100.7:1080");
    assert.equal(JSON.stringify(addJson).includes("secretProxyPass"), false);
    assert.equal(JSON.stringify(addJson).includes("proxyUser"), false);

    const backupRes = await app.request("/api/settings/backup");
    assert.equal(backupRes.status, 200);
    const backupText = await backupRes.text();
    assert.equal(backupText.includes("secretProxyPass"), false);
    assert.equal(backupText.includes("proxyUser"), false);

    // Default probe identifies itself as local zero-network
    const probeRes = await app.request(`/api/config/llm/cli-accounts/gemini-cli/${addJson.account.id}/probe`, {
      method: "POST",
    });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()) as any;
    assert.equal(probeJson.probeMode, "local_zero_network");
    assert.ok(probeJson.checkedAt);

    // Live-verify on blocked account rejects with 409
    cliAccountManager.reportOutcome("gemini-cli", HOST_DEFAULT_ACCOUNT_ID, false, "account banned");
    const liveBlocked = await app.request("/api/config/llm/cli-accounts/gemini-cli/host-default/live-verify", {
      method: "POST",
    });
    assert.equal(liveBlocked.status, 409);

    // TCP proxy socket test endpoint connects only to local ephemeral proxy port (no AI backend)
    const server = net.createServer((sock) => sock.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      const localAcctRes = await app.request("/api/config/llm/cli-accounts/codex-cli", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "LocalProxy",
          proxyUrl: `http://127.0.0.1:${port}`,
          isolationMode: "container",
          sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:test" },
        }),
      });
      const localAcctJson = (await localAcctRes.json()) as any;
      assert.equal(localAcctJson.account.isolationMode, "container");
      assert.equal(localAcctJson.account.sandboxConfig.containerRuntime, "docker");

      const testRes = await app.request(`/api/config/llm/cli-accounts/codex-cli/${localAcctJson.account.id}/test-proxy`, {
        method: "POST",
      });
      assert.equal(testRes.status, 200);
      const testJson = (await testRes.json()) as any;
      assert.equal(testJson.reachable, true);
      assert.equal(typeof testJson.latencyMs, "number");

      // Invalid sandbox config rejected cleanly
      const badSbRes = await app.request(`/api/config/llm/cli-accounts/codex-cli/${localAcctJson.account.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isolationMode: "os-user", sandboxConfig: { osUser: "-bad" } }),
      });
      assert.equal(badSbRes.status, 400);

      // Preflight sandbox endpoint responds cleanly for host-default & dir mode
      const checkDefaultRes = await app.request("/api/config/llm/cli-accounts/codex-cli/host-default/check-sandbox", {
        method: "POST",
      });
      assert.equal(checkDefaultRes.status, 200);
      const checkDefaultJson = (await checkDefaultRes.json()) as any;
      assert.equal(checkDefaultJson.ready, true);

      // SSRF guard: private / cloud metadata proxy URL rejected cleanly by test-proxy
      const metadataAcctRes = await app.request("/api/config/llm/cli-accounts/codex-cli", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: "MetadataSSRF",
          proxyUrl: "http://169.254.169.254:80",
        }),
      });
      const metadataAcct = (await metadataAcctRes.json()) as any;
      const ssrfTestRes = await app.request(`/api/config/llm/cli-accounts/codex-cli/${metadataAcct.account.id}/test-proxy`, {
        method: "POST",
      });
      assert.equal(ssrfTestRes.status, 403);
      const ssrfJson = (await ssrfTestRes.json()) as any;
      assert.equal(ssrfJson.ok, false);
      assert.equal(ssrfJson.code, "ssrf_blocked");
      assert.match(String(ssrfJson.error || ""), /禁止访问/);
    } finally {
      server.close();
    }
  });
});

test("cli-accounts, settings-backup, and terminal routes block non-local LAN callers with 403 and backup restore preserves proxyUrl & sandboxConfig", async () => {
  await withIsolatedAccountCleanup(async () => {
    const lanApp = new Hono();
    registerCliAccountsRoutes(lanApp, { llmConfigStore: {} as any, isLocalDesktopRequest: () => false });
    registerTerminalRoutes(lanApp, { isLocalDesktopRequest: () => false });
    registerSettingsBackupRoutes(lanApp, {
      kernel: {} as any,
      standaloneProviders: {} as any,
      asrConfigStore: {} as any,
      githubMirrorStore: {} as any,
      isLocalDesktopRequest: () => false,
    });

    for (const [method, url] of [
      ["GET", "/api/config/llm/cli-accounts"],
      ["POST", "/api/config/llm/cli-accounts/codex-cli"],
      ["POST", "/api/config/llm/cli-accounts/codex-cli/host-default/test-proxy"],
      ["GET", "/api/terminal/recent"],
      ["GET", "/api/settings/backup"],
      ["POST", "/api/settings/backup/restore"],
    ] as const) {
      const res = await lanApp.request(url, {
        method,
        ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
      });
      assert.equal(res.status, 403, `${method} ${url} should reject non-local LAN requests`);
    }

    // Restore backup preserves proxyUrl, isolationMode, and sandboxConfig
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-backup-restore-"));
    const prevCliDir = process.env.TEDCUB_CLI_ACCOUNTS_DIR;
    process.env.TEDCUB_CLI_ACCOUNTS_DIR = tmpDir;
    try {
      const localApp = new Hono();
      registerSettingsBackupRoutes(localApp, {
        kernel: { updateContextConfig: () => {} } as any,
        standaloneProviders: { upsert: () => ({ provider: { id: "x" } }) } as any,
        asrConfigStore: { getPublic: () => ({}), save: (v: any) => v } as any,
        githubMirrorStore: { load: () => ({}), save: (v: any) => v } as any,
        isLocalDesktopRequest: () => true,
      });
      const restoreRes = await localApp.request("/api/settings/backup/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schema: "tedcub-settings-backup-v2",
          cliAccounts: {
            "codex-cli": {
              accounts: [
                { id: "host-default", label: "Host", isDefaultHost: true, enabled: true },
                {
                  id: "acct_sb_1",
                  label: "SandboxedRestored",
                  enabled: true,
                  proxyUrl: "http://127.0.0.1:7890",
                  isolationMode: "container",
                  sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:restored" },
                },
              ],
            },
          },
        }),
      });
      assert.equal(restoreRes.status, 200);
      const restoredAcct = cliAccountManager.getSettings("codex-cli").accounts.find((a) => a.id === "acct_sb_1");
      assert.ok(restoredAcct);
      assert.equal(restoredAcct!.proxyUrl, "http://127.0.0.1:7890");
      assert.equal(restoredAcct!.isolationMode, "container");
      assert.equal(restoredAcct!.sandboxConfig?.containerImage, "tedcub/cli:restored");
      // Container account dir should have created sandbox-home too
      assert.equal(fs.existsSync(path.join(tmpDir, "codex-cli", "acct_sb_1", "sandbox-home")), true);
    } finally {
      if (prevCliDir === undefined) delete process.env.TEDCUB_CLI_ACCOUNTS_DIR;
      else process.env.TEDCUB_CLI_ACCOUNTS_DIR = prevCliDir;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
