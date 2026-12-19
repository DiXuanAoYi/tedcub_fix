import type { Context, Hono } from "hono";
import {
  extractClientKeyForRateLimit,
  LAN_SESSION_COOKIE_NAME,
  normalizeCustomRemoteUrl,
  type LanAccessManager,
  type LanListenerManager,
  type LanLoginRateLimiter,
} from "../lan-access.js";
import type { GlobalSleepGuardMode, SleepGuard } from "../sleep-guard.js";

export interface LanRouteDeps {
  port: number;
  lanAccess: LanAccessManager;
  lanListenerManager: LanListenerManager;
  lanLoginLimiter: LanLoginRateLimiter;
  sleepGuard: SleepGuard;
  isLocalDesktopRequest: (c: Context) => boolean;
  getRemoteAddressFromContext: (c: Context) => string;
  isRequestHttps: (c: Context) => boolean;
  trustedProxyIps: string[];
  trustedProxyClientHeader: string | undefined;
}

/** LAN access & remote login: /api/lan/* */
export function registerLanRoutes(app: Hono, deps: LanRouteDeps): void {
  const {
    port,
    lanAccess,
    lanListenerManager,
    lanLoginLimiter,
    sleepGuard,
    isLocalDesktopRequest,
    getRemoteAddressFromContext,
    isRequestHttps,
    trustedProxyIps,
    trustedProxyClientHeader,
  } = deps;

function buildLanStatusResponse(isLoopback: boolean, authenticated: boolean) {
  const cfg = lanAccess.getConfig();
  if (!authenticated) {
    return {
      ok: true,
      enabled: cfg.enabled,
      authenticated: false,
      isLoopback: false,
      requiresAuth: true,
    };
  }
  if (isLoopback && cfg.enabled) {
    lanListenerManager.sync(true);
  }
  return {
    ok: true,
    enabled: cfg.enabled,
    authenticated: true,
    isLoopback,
    requiresAuth: false,
    port,
    sleepGuardMode: cfg.sleepGuardMode,
    sleepGuardIdleMinutes: cfg.sleepGuardIdleMinutes,
    sleepGuard: sleepGuard.getSnapshot(),
    ...(isLoopback
      ? {
          passcode: cfg.passcode,
          customRemoteUrl: cfg.customRemoteUrl,
          endpoints: lanAccess.buildEndpoints(port),
          listener: lanListenerManager.getStatus(),
        }
      : {}),
  };
}

app.get("/api/lan/status", (c) => {
  const isLoopback = isLocalDesktopRequest(c);
  const isAuthed =
    isLoopback ||
    lanAccess.isRequestAuthenticated({
      cookieHeader: c.req.header("cookie"),
    });
  return c.json(buildLanStatusResponse(isLoopback, isAuthed));
});

app.post("/api/lan/config", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only desktop localhost can modify LAN settings" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    enabled?: boolean;
    sleepGuardMode?: GlobalSleepGuardMode;
    sleepGuardIdleMinutes?: number;
    customRemoteUrl?: string;
  };
  let nextCustomRemoteUrl: string | undefined;
  if (body.customRemoteUrl !== undefined) {
    const norm = normalizeCustomRemoteUrl(body.customRemoteUrl);
    if (norm.error) {
      return c.json({ ok: false, error: norm.error }, 400);
    }
    nextCustomRemoteUrl = norm.value;
  }
  const updated = lanAccess.updateConfig({
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    sleepGuardMode:
      body.sleepGuardMode === "off" ||
      body.sleepGuardMode === "ac-only" ||
      body.sleepGuardMode === "always"
        ? body.sleepGuardMode
        : undefined,
    sleepGuardIdleMinutes:
      typeof body.sleepGuardIdleMinutes === "number" && Number.isFinite(body.sleepGuardIdleMinutes)
        ? body.sleepGuardIdleMinutes
        : undefined,
    ...(nextCustomRemoteUrl !== undefined ? { customRemoteUrl: nextCustomRemoteUrl } : {}),
  });
  lanListenerManager.sync(updated.enabled);
  sleepGuard.recordActivity();
  return c.json(buildLanStatusResponse(true, true));
});

app.post("/api/lan/rotate", (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only desktop localhost can rotate LAN passcode" }, 403);
  }
  lanAccess.rotatePasscode();
  lanLoginLimiter.resetAll();
  return c.json(buildLanStatusResponse(true, true));
});

app.post("/api/lan/login", async (c) => {
  const isLoopback = isLocalDesktopRequest(c);
  if (!isLoopback && !lanAccess.getConfig().enabled) {
    return c.json({ ok: false, error: "LAN access is disabled" }, 403);
  }
  const clientKey = extractClientKeyForRateLimit({
    remoteAddress: getRemoteAddressFromContext(c),
    getHeader: (name) => c.req.header(name),
    trustedProxies: trustedProxyIps,
    clientHeader: trustedProxyClientHeader,
  });
  if (!isLoopback) {
    const gate = lanLoginLimiter.check(clientKey);
    if (!gate.allowed) {
      c.header("Retry-After", String(gate.retryAfterSec));
      return c.json(
        {
          ok: false,
          rateLimited: true,
          retryAfterSec: gate.retryAfterSec,
          error: `尝试次数过多，请在 ${gate.retryAfterSec} 秒后重试`,
        },
        429,
      );
    }
    // Reserve one failure slot BEFORE awaiting the request body. Without this, every
    // concurrent request would pass `check` while its body is still in flight and the
    // failure budget could be bypassed with a burst of parallel guesses. A successful
    // login clears the reservation again via recordSuccess() below.
    lanLoginLimiter.recordFailure(clientKey);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    passcode?: string;
    pairToken?: string;
  };
  const ok =
    (typeof body.pairToken === "string" && lanAccess.verifyPairingToken(body.pairToken)) ||
    (typeof body.passcode === "string" && lanAccess.verifyPasscode(body.passcode));
  if (!ok) {
    if (!isLoopback) {
      // The failure was already recorded when the request was admitted.
      const failState = lanLoginLimiter.check(clientKey);
      if (!failState.allowed) {
        c.header("Retry-After", String(failState.retryAfterSec));
        return c.json(
          {
            ok: false,
            rateLimited: true,
            retryAfterSec: failState.retryAfterSec,
            error: `连续输错次数过多，已暂时锁定，请在 ${failState.retryAfterSec} 秒后重试`,
          },
          429,
        );
      }
    }
    return c.json({ ok: false, error: "访问码错误，请核对电脑端常规设置中的 6 位访问码" }, 401);
  }
  if (!isLoopback) {
    lanLoginLimiter.recordSuccess(clientKey);
  }
  sleepGuard.recordActivity();
  const cookieVal = encodeURIComponent(lanAccess.issueSessionCookieValue());
  const secureFlag = isRequestHttps(c) ? "; Secure" : "";
  c.header(
    "Set-Cookie",
    `${LAN_SESSION_COOKIE_NAME}=${cookieVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secureFlag}`,
  );
  return c.json({ ok: true, authenticated: true });
});

app.post("/api/lan/logout", (c) => {
  const secureFlag = isRequestHttps(c) ? "; Secure" : "";
  c.header(
    "Set-Cookie",
    `${LAN_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`,
  );
  return c.json({ ok: true });
});

}
