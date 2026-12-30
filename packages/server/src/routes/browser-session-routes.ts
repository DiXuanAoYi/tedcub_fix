import type { Context, Hono } from "hono";
import {
  BrowserSessionVault,
  fetchCookiesFromExternalCdp,
  probeLocalCdpBrowsers,
  type SessionSnapshotPayload,
} from "../browser-session-vault.js";

export interface BrowserSessionRouteDeps {
  sessionVault: BrowserSessionVault;
  isLocalDesktopRequest: (c: Context) => boolean;
}

export function registerBrowserSessionRoutes(app: Hono, deps: BrowserSessionRouteDeps): void {
  const { sessionVault, isLocalDesktopRequest } = deps;

  app.get("/api/browser/sessions", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const domain = c.req.query("domain") || undefined;
    return c.json({
      ok: true,
      snapshots: sessionVault.listSnapshots(domain),
      privacyGuard: sessionVault.getPrivacyGuard(),
    });
  });

  app.post("/api/browser/sessions", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      domain?: string;
      profileId?: string;
      tags?: string[];
      notes?: string;
      payload?: SessionSnapshotPayload;
    };
    if (!body.domain || !body.payload) {
      return c.json({ ok: false, error: "domain and payload are required" }, 400);
    }
    try {
      const snapshot = sessionVault.saveSnapshot({
        id: body.id,
        name: body.name || `${body.domain} snapshot`,
        domain: body.domain,
        profileId: body.profileId,
        tags: body.tags,
        notes: body.notes,
        payload: body.payload,
      });
      return c.json({ ok: true, snapshot });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/browser/sessions/:id/decrypt", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const id = c.req.param("id");
    try {
      const data = sessionVault.getSnapshotPayload(id, "user");
      return c.json({ ok: true, ...data });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 404);
    }
  });

  app.delete("/api/browser/sessions/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const deleted = sessionVault.deleteSnapshot(c.req.param("id"));
    return c.json({ ok: deleted });
  });

  app.post("/api/browser/sessions/diff", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      baseId?: string;
      targetId?: string;
    };
    if (!body.baseId || !body.targetId) {
      return c.json({ ok: false, error: "baseId and targetId are required" }, 400);
    }
    try {
      const diff = sessionVault.diffSnapshots(body.baseId, body.targetId);
      return c.json({ ok: true, diff });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get("/api/browser/sessions/privacy-guard", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const limit = Number(c.req.query("limit") || 50);
    return c.json({
      ok: true,
      privacyGuard: sessionVault.getPrivacyGuard(),
      auditLog: sessionVault.listAuditLog(Number.isFinite(limit) ? limit : 50),
    });
  });

  app.put("/api/browser/sessions/privacy-guard", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      enabled?: boolean;
      blockAiPlaintextCookies?: boolean;
      protectedDomains?: string[];
    };
    const updated = sessionVault.updatePrivacyGuard(body);
    return c.json({ ok: true, privacyGuard: updated });
  });

  app.get("/api/browser/sessions/external-cdp/probe", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const portsParam = c.req.query("ports");
    const ports = portsParam
      ? portsParam
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n))
      : [9222, 9223, 9224, 9229];
    const browsers = await probeLocalCdpBrowsers(ports);
    return c.json({ ok: true, browsers });
  });

  app.post("/api/browser/sessions/external-cdp/fetch-cookies", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Desktop localhost only" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      port?: number;
      domain?: string;
    };
    const port = Number(body.port || 9222);
    try {
      const result = await fetchCookiesFromExternalCdp({
        port,
        domainFilter: body.domain,
      });
      sessionVault.recordAudit({
        actor: "cdp_sync",
        action: "external_cdp_sync",
        domain: body.domain || "*",
        allowed: true,
        detail: `${result.browser} (port ${port}) -> ${result.cookies.length} cookies`,
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });
}
