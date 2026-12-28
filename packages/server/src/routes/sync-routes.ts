import fs from "node:fs";
import path from "node:path";
import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import {
  decryptSyncPayload,
  encryptSyncPayload,
  pullEncryptedSyncFromDir,
  pushEncryptedSyncToDir,
  type EncryptedSyncEnvelope,
} from "../e2ee-sync.js";

export interface SyncRouteDeps {
  kernel: SopKernel;
  dataDir?: string;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * End-to-End Encrypted (E2EE) Multi-Machine Sync (NS-6) & Unified UI Preferences (QW-3) routes.
 */
export function registerSyncRoutes(app: Hono, deps: SyncRouteDeps): void {
  const { kernel, dataDir, isLocalDesktopRequest } = deps;
  let lastRevision: string | null = null;
  let lastSyncedAt: string | null = null;

  const uiPrefsPath = dataDir ? path.join(dataDir, "ui-preferences.json") : null;
  const loadUiPreferences = (): Record<string, unknown> => {
    if (!uiPrefsPath) return {};
    try {
      if (!fs.existsSync(uiPrefsPath)) return {};
      const parsed = JSON.parse(fs.readFileSync(uiPrefsPath, "utf8"));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const saveUiPreferences = (patch: Record<string, unknown>): Record<string, unknown> => {
    const merged = { ...loadUiPreferences(), ...patch, updatedAt: new Date().toISOString() };
    if (uiPrefsPath) {
      try {
        fs.mkdirSync(path.dirname(uiPrefsPath), { recursive: true });
        fs.writeFileSync(uiPrefsPath, JSON.stringify(merged, null, 2), "utf8");
      } catch {
        // ignore write failure
      }
    }
    return merged;
  };

  app.get("/api/settings/ui-preferences", (c) => {
    return c.json({ ok: true, preferences: loadUiPreferences() });
  });

  app.put("/api/settings/ui-preferences", async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ ok: false, error: "Invalid preferences payload" }, 400);
    }
    return c.json({ ok: true, preferences: saveUiPreferences(body) });
  });

  app.get("/api/sync/status", (c) => {
    return c.json({
      ok: true,
      algorithm: "aes-256-gcm + scrypt",
      zeroPlaintextCloud: true,
      lastRevision,
      lastSyncedAt,
      roomCount: kernel.listRooms().length,
    });
  });

  app.post("/api/sync/encrypt-snapshot", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only local desktop can encrypt sync snapshots" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      passphrase?: string;
      deviceId?: string;
    } | null;
    try {
      const archive = kernel.exportChatArchive() as unknown as Record<string, unknown>;
      const envelope = encryptSyncPayload(archive, String(body?.passphrase || ""), {
        deviceId: body?.deviceId,
        parentRevision: lastRevision || undefined,
      });
      lastRevision = envelope.revision;
      lastSyncedAt = envelope.createdAt;
      return c.json({ ok: true, envelope });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.post("/api/sync/decrypt-snapshot", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only local desktop can decrypt sync snapshots" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      passphrase?: string;
      envelope?: EncryptedSyncEnvelope;
      applyImport?: boolean;
    } | null;
    if (!body?.envelope) {
      return c.json({ ok: false, error: "envelope is required" }, 400);
    }
    try {
      const decrypted = decryptSyncPayload(body.envelope, String(body.passphrase || ""));
      let imported: unknown = undefined;
      if (body.applyImport) {
        imported = kernel.importChatArchive(decrypted.payload);
        lastRevision = decrypted.revision;
        lastSyncedAt = new Date().toISOString();
      }
      return c.json({ ok: true, revision: decrypted.revision, imported });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.post("/api/sync/push-local", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only local desktop can push sync directory" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      syncDir?: string;
      passphrase?: string;
      expectedRemoteRevision?: string;
    } | null;
    if (!body?.syncDir || !body.passphrase) {
      return c.json({ ok: false, error: "syncDir and passphrase are required" }, 400);
    }
    try {
      const archive = kernel.exportChatArchive() as unknown as Record<string, unknown>;
      const envelope = encryptSyncPayload(archive, body.passphrase, {
        parentRevision: lastRevision || undefined,
      });
      const res = pushEncryptedSyncToDir(body.syncDir, envelope, body.expectedRemoteRevision);
      if (!res.ok) {
        return c.json({ ok: false, conflict: true, remoteRevision: res.remoteRevision }, 409);
      }
      lastRevision = res.revision;
      lastSyncedAt = envelope.createdAt;
      return c.json({ ok: true, filePath: res.filePath, revision: res.revision });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });

  app.post("/api/sync/pull-local", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ ok: false, error: "Only local desktop can pull sync directory" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      syncDir?: string;
      passphrase?: string;
    } | null;
    if (!body?.syncDir || !body.passphrase) {
      return c.json({ ok: false, error: "syncDir and passphrase are required" }, 400);
    }
    try {
      const envelope = pullEncryptedSyncFromDir(body.syncDir);
      if (!envelope) {
        return c.json({ ok: false, error: "No remote E2EE sync file found in syncDir" }, 404);
      }
      const decrypted = decryptSyncPayload(envelope, body.passphrase);
      const imported = kernel.importChatArchive(decrypted.payload);
      lastRevision = decrypted.revision;
      lastSyncedAt = new Date().toISOString();
      return c.json({ ok: true, revision: decrypted.revision, imported });
    } catch (err) {
      return c.json({ ok: false, error: (err as Error).message }, 400);
    }
  });
}
