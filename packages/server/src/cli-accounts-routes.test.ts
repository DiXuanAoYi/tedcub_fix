import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import {
  CliAccountError,
  HOST_DEFAULT_ACCOUNT_ID,
  cliAccountManager,
  computeCliAccountIsolation,
  runWithCliAccountLease,
} from "@chat-sop/harness-pi";
import { registerCliAccountsRoutes } from "./routes/cli-accounts-routes.js";
import { registerSettingsBackupRoutes } from "./routes/settings-backup-routes.js";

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
