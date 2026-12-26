import net from "node:net";
import type { Context, Hono } from "hono";
import {
  CliAccountError,
  HOST_DEFAULT_ACCOUNT_ID,
  agyLiveProbe,
  checkCliAccountSandbox,
  cliAccountManager,
  maskCliAccountProxyUrl,
  normalizeCliIsolationMode,
  normalizeCliSandboxConfig,
} from "@chat-sop/harness-pi";
import {
  EXTERNAL_CLI_PLUGIN_IDS,
  isExternalCliMode,
  type CliAccountSandboxConfig,
  type CliProviderAccountsPublicState,
  type ExternalCliPluginId,
} from "@chat-sop/provider-plugins";
import type { LlmConfigStore } from "../llm-config.js";
import { UrlValidationError, resolveAndValidateTcpTarget } from "../ssrf-guard.js";

export interface CliAccountsRouteDeps {
  llmConfigStore: LlmConfigStore;
  isLocalDesktopRequest?: (c: Context) => boolean;
}

function attachCachedLiveUsage(state: CliProviderAccountsPublicState): CliProviderAccountsPublicState {
  if (state.provider !== "gemini-cli") return state;
  return {
    ...state,
    accounts: state.accounts.map((acct) => {
      const liveUsage = agyLiveProbe.getCached(acct.id);
      return liveUsage ? { ...acct, liveUsage } : acct;
    }),
  };
}

/**
 * External CLI multi-account management. Responses only carry non-secret metadata:
 * labels, health, isolated profile *paths* (never file contents), and login command hints.
 */
export function registerCliAccountsRoutes(app: Hono, deps: CliAccountsRouteDeps): void {
  const { llmConfigStore, isLocalDesktopRequest } = deps;

  const requireDesktop = (c: Context): Response | null => {
    if (isLocalDesktopRequest && !isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "仅允许本机桌面端管理外接 CLI 账号", code: "forbidden" }, 403);
    }
    return null;
  };

  const persist = () => {
    llmConfigStore.save({ cliAccounts: cliAccountManager.exportSettings() });
  };

  const parseProvider = (raw: string): ExternalCliPluginId | null =>
    isExternalCliMode(raw) ? raw : null;

  const badProvider = (c: { json: (b: unknown, s: number) => Response }) =>
    c.json({ ok: false, error: "不支持的外接 CLI 通道", code: "invalid_provider" }, 400);

  app.get("/api/config/llm/cli-accounts", (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const q = c.req.query("provider");
    if (q) {
      const provider = parseProvider(q);
      if (!provider) return badProvider(c);
      return c.json({ ok: true, providers: [attachCachedLiveUsage(cliAccountManager.publicState(provider))] });
    }
    return c.json({
      ok: true,
      providers: EXTERNAL_CLI_PLUGIN_IDS.map((p) => attachCachedLiveUsage(cliAccountManager.publicState(p))),
    });
  });

  // NOTE: registered before the ":accountId" routes so "policy" is never treated as an account id.
  app.put("/api/config/llm/cli-accounts/:provider/policy", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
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
    return c.json({ ok: true, state: attachCachedLiveUsage(cliAccountManager.publicState(provider)) });
  });

  app.post("/api/config/llm/cli-accounts/:provider", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    let account;
    try {
      account = cliAccountManager.addAccount(provider, {
        label: typeof body.label === "string" ? body.label : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        priority: typeof body.priority === "number" ? body.priority : undefined,
        proxyUrl: typeof body.proxyUrl === "string" ? body.proxyUrl : undefined,
        isolationMode:
          body.isolationMode === "dir" || body.isolationMode === "os-user" || body.isolationMode === "container"
            ? body.isolationMode
            : undefined,
        sandboxConfig:
          body.sandboxConfig && typeof body.sandboxConfig === "object"
            ? (body.sandboxConfig as CliAccountSandboxConfig)
            : undefined,
      });
    } catch (err) {
      if (err instanceof CliAccountError) {
        return c.json({ ok: false, error: err.message, code: err.code }, 400);
      }
      throw err;
    }
    persist();
    const state = attachCachedLiveUsage(cliAccountManager.publicState(provider));
    return c.json({
      ok: true,
      account: state.accounts.find((a) => a.id === account.id),
      state,
    });
  });

  app.put("/api/config/llm/cli-accounts/:provider/:accountId", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    let updated;
    try {
      updated = cliAccountManager.updateAccount(provider, c.req.param("accountId"), {
        label: typeof body.label === "string" ? body.label : undefined,
        enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
        priority: typeof body.priority === "number" ? body.priority : undefined,
        proxyUrl: body.proxyUrl === null ? null : typeof body.proxyUrl === "string" ? body.proxyUrl : undefined,
        isolationMode:
          body.isolationMode === "dir" || body.isolationMode === "os-user" || body.isolationMode === "container"
            ? body.isolationMode
            : undefined,
        sandboxConfig:
          body.sandboxConfig === null
            ? null
            : body.sandboxConfig && typeof body.sandboxConfig === "object"
              ? (body.sandboxConfig as CliAccountSandboxConfig)
              : undefined,
      });
    } catch (err) {
      if (err instanceof CliAccountError) {
        return c.json({ ok: false, error: err.message, code: err.code }, 400);
      }
      throw err;
    }
    if (!updated) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    persist();
    return c.json({ ok: true, state: attachCachedLiveUsage(cliAccountManager.publicState(provider)) });
  });

  app.delete("/api/config/llm/cli-accounts/:provider/:accountId", (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const accountId = c.req.param("accountId");
    const wipe = c.req.query("wipeProfile") === "1" || c.req.query("wipeProfile") === "true";
    const ok = cliAccountManager.removeAccount(provider, accountId, wipe);
    if (!ok) {
      return c.json({ ok: false, error: "账号不存在或为宿主机默认账号（不可删除）", code: "not_deletable" }, 400);
    }
    if (provider === "gemini-cli") agyLiveProbe.clear(accountId);
    persist();
    return c.json({ ok: true, state: attachCachedLiveUsage(cliAccountManager.publicState(provider)) });
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/activate", (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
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
    return c.json({ ok: true, state: attachCachedLiveUsage(cliAccountManager.publicState(provider)) });
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/probe", (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const state = attachCachedLiveUsage(cliAccountManager.publicState(provider));
    const acct = state.accounts.find((a) => a.id === c.req.param("accountId"));
    if (!acct) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    return c.json({
      ok: true,
      probeMode: "local_zero_network",
      checkedAt: new Date().toISOString(),
      account: acct,
      state,
    });
  });

  app.post("/api/config/llm/cli-accounts/gemini-cli/:accountId/live-verify", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const accountId = c.req.param("accountId");
    try {
      const result = await agyLiveProbe.verify(accountId);
      const state = attachCachedLiveUsage(cliAccountManager.publicState("gemini-cli"));
      const account = state.accounts.find((a) => a.id === accountId);
      return c.json({
        ok: true,
        ...result,
        account,
        state,
      });
    } catch (err) {
      if (err instanceof CliAccountError) {
        const status = err.code === "not_found" ? 404 : 409;
        return c.json({ ok: false, error: err.message, code: err.code }, status);
      }
      throw err;
    }
  });

  app.post("/api/config/llm/cli-accounts/:provider/:accountId/reset-health", (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const id = c.req.param("accountId");
    if (!cliAccountManager.getSettings(provider).accounts.some((a) => a.id === id)) {
      return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    }
    cliAccountManager.resetHealth(provider, id);
    return c.json({ ok: true, state: attachCachedLiveUsage(cliAccountManager.publicState(provider)) });
  });

  // TCP-only connectivity check to the account's own bound proxy host:port (zero AI backend traffic).
  app.post("/api/config/llm/cli-accounts/:provider/:accountId/test-proxy", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const id = c.req.param("accountId");
    const acct = cliAccountManager.getSettings(provider).accounts.find((a) => a.id === id);
    if (!acct) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    if (acct.isDefaultHost || id === HOST_DEFAULT_ACCOUNT_ID) {
      return c.json({ ok: false, error: "宿主机默认账号不使用独立代理", code: "invalid_proxy" }, 400);
    }
    if (!acct.proxyUrl) {
      return c.json({ ok: false, error: "该隔离账号尚未配置独立出口代理", code: "proxy_not_configured" }, 400);
    }
    let parsed: URL;
    try {
      parsed = new URL(acct.proxyUrl);
    } catch {
      return c.json({ ok: false, error: "代理地址格式无效", code: "invalid_proxy" }, 400);
    }
    const port = parsed.port
      ? Number(parsed.port)
      : parsed.protocol === "https:"
        ? 443
        : parsed.protocol === "http:"
          ? 80
          : 1080;
    const host = parsed.hostname.replace(/^\[|\]$/g, "");
    let validatedTarget: { pinnedIp: string; pinnedFamily: 4 | 6; port: number };
    try {
      validatedTarget = await resolveAndValidateTcpTarget(host, port, { allowLoopback: true });
    } catch (err) {
      if (err instanceof UrlValidationError) {
        return c.json({ ok: false, error: err.message, code: "ssrf_blocked" }, err.status);
      }
      return c.json({
        ok: true,
        reachable: false,
        latencyMs: 0,
        target: maskCliAccountProxyUrl(acct.proxyUrl) || `${parsed.protocol}//${host}:${port}`,
        error: err instanceof Error ? err.message : "代理地址解析失败",
      });
    }
    const started = Date.now();
    const probe = await new Promise<{ reachable: boolean; latencyMs: number; error?: string }>((resolve) => {
      let settled = false;
      const sock = net.createConnection({
        host: validatedTarget.pinnedIp,
        port: validatedTarget.port,
        family: validatedTarget.pinnedFamily,
      });
      const finish = (reachable: boolean, error?: string) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        resolve({ reachable, latencyMs: Date.now() - started, ...(error ? { error } : {}) });
      };
      sock.setTimeout(4000, () => finish(false, "代理端口连接超时 (4s)"));
      sock.once("connect", () => finish(true));
      sock.once("error", (err) => finish(false, err.message));
    });
    return c.json({
      ok: true,
      reachable: probe.reachable,
      latencyMs: probe.latencyMs,
      target: maskCliAccountProxyUrl(acct.proxyUrl) || `${parsed.protocol}//${host}:${port}`,
      ...(probe.error ? { error: probe.error } : {}),
    });
  });

  // Local runtime preflight check for OS-user / container / WSL2 sandbox readiness (never hits AI endpoints).
  app.post("/api/config/llm/cli-accounts/:provider/:accountId/check-sandbox", async (c) => {
    const denied = requireDesktop(c);
    if (denied) return denied;
    const provider = parseProvider(c.req.param("provider"));
    if (!provider) return badProvider(c);
    const id = c.req.param("accountId");
    const acct = cliAccountManager.getSettings(provider).accounts.find((a) => a.id === id);
    if (!acct) return c.json({ ok: false, error: "账号不存在", code: "not_found" }, 404);
    if (acct.isDefaultHost || id === HOST_DEFAULT_ACCOUNT_ID) {
      return c.json({
        ok: true,
        ready: true,
        mode: "dir",
        platformSupported: true,
        summary: "宿主机默认账号直接使用当前系统用户与网络环境",
      });
    }
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const mode =
      body.isolationMode !== undefined
        ? normalizeCliIsolationMode(body.isolationMode)
        : normalizeCliIsolationMode(acct.isolationMode);
    const normSb = normalizeCliSandboxConfig(
      mode,
      body.sandboxConfig !== undefined ? body.sandboxConfig : acct.sandboxConfig,
    );
    if (!normSb.ok) {
      return c.json({ ok: false, error: normSb.error, code: "invalid_sandbox" }, 400);
    }
    const result = await checkCliAccountSandbox({
      provider,
      mode,
      sandboxConfig: normSb.value,
      profileDir: cliAccountManager.getProfileDirDisplay(provider, id),
    });
    return c.json(result);
  });
}
