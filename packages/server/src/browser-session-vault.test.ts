import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BrowserSessionVault,
  diffSessionPayloads,
  evaluateSessionPayloadHealth,
  tryDecodeJwtToken,
} from "./browser-session-vault.js";
import {
  callBrowserTool,
  updateBrowserMcpSecurityState,
  type BrowserMcpDeps,
} from "./browser-mcp-server.js";

function makeFakeJwt(payload: Record<string, unknown>): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.signature_part`;
}

test("BrowserSessionVault encrypts payloads at rest with AES-256-GCM and detects tampering", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-vault-"));
  try {
    const vault = new BrowserSessionVault(dir);
    const secretVal = "super_secret_session_token_987654321";
    const futureExp = Math.floor(Date.now() / 1000) + 7 * 86400;

    const saved = vault.saveSnapshot({
      name: "GitHub Main",
      domain: "github.com",
      tags: ["work", "primary"],
      payload: {
        origin: "https://github.com",
        cookies: [
          {
            name: "user_session",
            value: secretVal,
            domain: ".github.com",
            path: "/",
            expires: futureExp,
            secure: true,
            httpOnly: true,
            sameSite: "lax",
          },
        ],
        localStorage: [{ key: "gh_token", value: "ls_secret_value_abc" }],
      },
    });

    assert.equal(saved.domain, "github.com");
    assert.equal(saved.cookieCount, 1);
    assert.equal(saved.localStorageCount, 1);
    assert.equal(saved.health.status, "healthy");

    // Verify plaintext secrets never appear on disk
    const rawDisk = fs.readFileSync(path.join(dir, "browser-session-vault.json"), "utf8");
    assert.equal(rawDisk.includes(secretVal), false);
    assert.equal(rawDisk.includes("ls_secret_value_abc"), false);

    // Reload from disk and decrypt
    const vault2 = new BrowserSessionVault(dir);
    const restored = vault2.getSnapshotPayload(saved.id, "user");
    assert.equal(restored.payload.cookies[0].value, secretVal);
    assert.equal(restored.payload.localStorage?.[0].value, "ls_secret_value_abc");

    // Tamper ciphertext and verify GCM auth tag rejects it
    const diskJson = JSON.parse(rawDisk) as { snapshots: Array<{ ciphertext: string }> };
    const buf = Buffer.from(diskJson.snapshots[0].ciphertext, "base64");
    buf[0] ^= 0xff;
    diskJson.snapshots[0].ciphertext = buf.toString("base64");
    fs.writeFileSync(path.join(dir, "browser-session-vault.json"), JSON.stringify(diskJson), "utf8");

    const vault3 = new BrowserSessionVault(dir);
    assert.throws(() => vault3.getSnapshotPayload(saved.id, "user"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("tryDecodeJwtToken and evaluateSessionPayloadHealth detect expired & expiring JWTs", () => {
  const nowSec = 1_800_000_000;
  const expiredJwt = makeFakeJwt({ sub: "u1", exp: nowSec - 60 });
  const soonJwt = makeFakeJwt({ sub: "u2", exp: nowSec + 3600 });
  const validJwt = makeFakeJwt({ sub: "u3", exp: nowSec + 10 * 86400 });

  assert.equal(tryDecodeJwtToken(expiredJwt)?.sub, "u1");
  assert.equal(tryDecodeJwtToken("not-a-jwt"), null);

  const expiredHealth = evaluateSessionPayloadHealth(
    {
      cookies: [{ name: "sid", value: "ok", domain: "a.com", isSession: true }],
      localStorage: [{ key: "access_token", value: expiredJwt }],
    },
    nowSec,
  );
  assert.equal(expiredHealth.status, "expired");
  assert.equal(expiredHealth.jwtInsights[0].expired, true);

  const soonHealth = evaluateSessionPayloadHealth(
    {
      cookies: [{ name: "jwt", value: soonJwt, domain: "a.com", expires: nowSec + 3600 }],
    },
    nowSec,
  );
  assert.equal(soonHealth.status, "expiring_soon");

  const okHealth = evaluateSessionPayloadHealth(
    {
      cookies: [{ name: "jwt", value: validJwt, domain: "a.com", expires: nowSec + 10 * 86400 }],
    },
    nowSec,
  );
  assert.equal(okHealth.status, "healthy");
});

test("diffSessionPayloads reports added, removed, and changed cookies & localStorage", () => {
  const diff = diffSessionPayloads(
    {
      cookies: [
        { name: "a", value: "1", domain: "x.com", path: "/" },
        { name: "b", value: "2", domain: "x.com", path: "/" },
      ],
      localStorage: [
        { key: "k1", value: "v1" },
        { key: "k2", value: "v2" },
      ],
    },
    {
      cookies: [
        { name: "b", value: "2-updated", domain: "x.com", path: "/" },
        { name: "c", value: "3", domain: "x.com", path: "/" },
      ],
      localStorage: [
        { key: "k2", value: "v2-new" },
        { key: "k3", value: "v3" },
      ],
    },
  );

  assert.equal(diff.cookiesAdded.length, 1);
  assert.equal(diff.cookiesAdded[0].name, "c");
  assert.equal(diff.cookiesRemoved.length, 1);
  assert.equal(diff.cookiesRemoved[0].name, "a");
  assert.equal(diff.cookiesChanged.length, 1);
  assert.deepEqual(diff.cookiesChanged[0].fields, ["value"]);
  assert.deepEqual(diff.localStorageAdded, ["k3"]);
  assert.deepEqual(diff.localStorageRemoved, ["k1"]);
  assert.deepEqual(diff.localStorageChanged, ["k2"]);
});

test("Privacy Guard blocks MCP access to protected domains and records audit log", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-guard-"));
  try {
    const vault = new BrowserSessionVault(dir);
    assert.equal(vault.isDomainProtected("accounts.google.com"), true);
    assert.equal(vault.isDomainProtected("sub.stripe.com"), true);
    assert.equal(vault.isDomainProtected("example.org"), false);

    const protectedSnap = vault.saveSnapshot({
      name: "Stripe Prod",
      domain: "dashboard.stripe.com",
      payload: {
        cookies: [{ name: "sid", value: "top_secret", domain: ".stripe.com" }],
      },
    });
    const publicSnap = vault.saveSnapshot({
      name: "Example Dev",
      domain: "example.org",
      payload: {
        cookies: [{ name: "sid", value: "dev_val", domain: "example.org" }],
      },
    });

    const sentCommands: Array<{ cmd: string; payload: Record<string, unknown> }> = [];
    const fakeDeps = {
      sessionVault: vault,
      archiveStore: {} as BrowserMcpDeps["archiveStore"],
      builtinBrowserHub: {
        isConnected: () => true,
        sendCommand: async (cmd: string, payload: Record<string, unknown>) => {
          sentCommands.push({ cmd, payload });
          if (cmd === "listCookieDomains") {
            return { ok: true, data: [{ domain: "example.org", cookieCount: 2, hasSessionCookie: true }] };
          }
          return { ok: true, data: { imported: 1, failed: 0 } };
        },
      } as unknown as BrowserMcpDeps["builtinBrowserHub"],
    };

    updateBrowserMcpSecurityState({ readOnly: false, requireToken: false });

    // Protected domain blocked for MCP session status
    const blockedStatus = await callBrowserTool(
      "browser_session_status",
      { domain: "dashboard.stripe.com" },
      fakeDeps,
    );
    assert.equal(blockedStatus.ok, false);
    assert.equal(blockedStatus.statusCode, 403);

    // Protected snapshot blocked for MCP apply
    const blockedApply = await callBrowserTool(
      "browser_apply_session_snapshot",
      { snapshotId: protectedSnap.id },
      fakeDeps,
    );
    assert.equal(blockedApply.ok, false);
    assert.equal(blockedApply.statusCode, 403);

    // Unprotected domain allowed and never exposes plaintext cookie value
    const okStatus = await callBrowserTool(
      "browser_session_status",
      { domain: "example.org" },
      fakeDeps,
    );
    assert.equal(okStatus.ok, true);
    assert.equal(JSON.stringify(okStatus.data).includes("dev_val"), false);

    // Unprotected snapshot apply succeeds and dispatches importCookies
    const okApply = await callBrowserTool(
      "browser_apply_session_snapshot",
      { snapshotId: publicSnap.id },
      fakeDeps,
    );
    assert.equal(okApply.ok, true);
    assert.equal(sentCommands.some((c) => c.cmd === "importCookies"), true);

    // Audit log captured both blocked and allowed events
    const logs = vault.listAuditLog(20);
    assert.equal(logs.some((l) => !l.allowed && l.actor === "mcp"), true);
    assert.equal(logs.some((l) => l.allowed && l.action === "snapshot_restore" && l.actor === "mcp"), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
