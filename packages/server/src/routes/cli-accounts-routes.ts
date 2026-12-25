import type { Hono } from "hono";
import { CliAccountError, cliAccountManager } from "@chat-sop/harness-pi";
import {
  EXTERNAL_CLI_PLUGIN_IDS,
  isExternalCliMode,
  type ExternalCliPluginId,
} from "@chat-sop/provider-plugins";
import type { LlmConfigStore } from "../llm-config.js";

export interface CliAccountsRouteDeps {
  llmConfigStore: LlmConfigStore;
}

/**
 * External CLI multi-account management. Responses only carry non-secret metadata:
 * labels, health, isolated profile *paths* (never file contents), and login command hints.
 */
export function registerCliAccountsRoutes(app: Hono, deps: CliAccountsRouteDeps): void {
  const { llmConfigStore } = deps;

  const persist = () => {
    llmConfigStore.save({ cliAccounts: cliAccountManager.exportSettings() });
  };

  const parseProvider = (raw: string): ExternalCliPluginId | null =>
    isExternalCliMode(raw) ? raw : null;

  const badProvider = (c: { json: (b: unknown, s: number) => Response }) =>
    c.json({ ok: false, error: "不支持的外接 CLI 通道", code: "invalid_provider" }, 400);

  app.get("/api/config/llm/cli-accounts", (c) => {
    const q = c.req.query("provider");
    if (q) {
      const provider = parseProvider(q);
      if (!provider) return badProvider(c);
      return c.json({ ok: true, providers: [cliAccountManager.publicState(provider)] });
    }
    return c.json({
      ok: true,
      providers: EXTERNAL_CLI_PLUGIN_IDS.map((p) => cliAccountManager.publicState(p)),
    });
  });

  // NOTE: registered before the ":accountId" routes so "policy" is never treated as an account id.
  app.put("/api/config/llm/cli-accounts/:provider/policy", async (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    cliAccountManager.updatePolicy(provider, {
      routingPolicy: body.routingPolicy === "auto-failover" || body.routingPolicy === "sticky" ? body.routingPolicy : undefined,
      rebalanceToPrimary: typeof body.rebalanceToPrimary === "boolean" ? body.rebalanceToPrimary : undefined,
      primaryAccountId: typeof body.primaryAccountId === "string" ? body.primaryAccountId : undefined,
      maxConcurrentPerAccount: typeof body.maxConcurrentPerAccount === "number" ? body.maxConcurrentPerAccount : undefined,
      minSwitchIntervalSec: typeof body.minSwitchIntervalSec === "number" ? body.minSwitchIntervalSec : undefined,
      minRequestGapMs: typeof body.minRequestGapMs === "number" ? body.minRequestGapMs : undefined,
    });
    persist();
    return c.json({ ok: true, state: cliAccountManager.publicState(provider) });
  });

  app.post("/api/config/llm/cli-accounts/:provider", async (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const account = cliAccountManager.addAccount(provider, {
      label: typeof body.label === "string" ? body.label : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      priority: typeof body.priority === "number" ? body.priority : undefined,
    });
    persist();
    return c.json({
      ok: true,
      account: cliAccountManager.publicState(provider).accounts.find((a) => a.id === account.id),
      state: cliAccountManager.publicState(provider),
    });
  });

  app.put("/api/config/llm/cli-accounts/:provider/:accountId", async (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const updated = cliAccountManager.updateAccount(provider, c.req.param("accountId"), {
      label: typeof body.label === "string" ? body.label : undefined,
      enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
      priority: typeof body.priority === "number" ? body.priority : undefined,
    });
    if (!updated) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    persist();
    return c.json({ ok: true, state: cliAccountManager.publicState(provider) });
  });

  app.delete("/api/config/llm/cli-accounts/:provider/:accountId", (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const wipe = c.req.query("wipeProfile") === "1" || c.req.query("wipeProfile") === "true";
    const ok = cliAccountManager.removeAccount(provider, c.req.param("accountId"), wipe);
    if (!ok) {
      return c.json({ ok: false, error: "账号不存在或为宿主机默认账号（不可删除）", code: "not_deletable" }, 400);
    }
    persist();
    return c.json({ ok: true, state: cliAccountManager.publicState(provider) });
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/activate", (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    try {
      cliAccountManager.activateAccount(provider, c.req.param("accountId"));
    } catch (err) {
      if (err instanceof CliAccountError) {
        return c.json({ ok: false, error: err.message, code: err.code }, 409);
      }
      throw err;
    }
    persist();
    return c.json({ ok: true, state: cliAccountManager.publicState(provider) });
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/probe", (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const acct = cliAccountManager
      .publicState(provider)
      .accounts.find((a) => a.id === c.req.param("accountId"));
    if (!acct) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    return c.json({ ok: true, account: acct });
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/reset-health", (c) => {
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const id = c.req.param("accountId");
    if (!cliAccountManager.getSettings(provider).accounts.some((a) => a.id === id)) {
      return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    }
    cliAccountManager.resetHealth(provider, id);
    return c.json({ ok: true, state: cliAccountManager.publicState(provider) });
  });
}
