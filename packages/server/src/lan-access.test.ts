import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  extractClientKeyForRateLimit,
  isDirectLoopbackRequest,
  isLoopbackOriginHeader,
  isSensitiveSecretPath,
  isUncOrDevicePath,
  LAN_SESSION_COOKIE_NAME,
  LanAccessManager,
  LanLoginRateLimiter,
} from "./lan-access.js";

function withTempLanManager(fn: (manager: LanAccessManager) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-lan-access-test-"));
  try {
    fn(new LanAccessManager(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("isLoopbackOriginHeader tolerates a missing Origin only for non-browser clients", () => {
  assert.equal(isLoopbackOriginHeader(undefined), true);
  assert.equal(isLoopbackOriginHeader(null), true);
  assert.equal(isLoopbackOriginHeader(""), true);
  assert.equal(isLoopbackOriginHeader("   "), true);
});

test("isLoopbackOriginHeader rejects Origin:null and foreign localhost ports", () => {
  assert.equal(isLoopbackOriginHeader("null"), false);
  assert.equal(isLoopbackOriginHeader("null", 3789), false);
  assert.equal(isLoopbackOriginHeader("NULL", 3789), false);
  assert.equal(isLoopbackOriginHeader("http://localhost:9999", 3789), false);
  assert.equal(isLoopbackOriginHeader("http://localhost:9999"), false);
  assert.equal(isLoopbackOriginHeader("http://127.0.0.1:4000", 3789), false);
  assert.equal(isLoopbackOriginHeader("https://evil.example", 3789), false);
  assert.equal(isLoopbackOriginHeader("http://localhost:3789.evil.example", 3789), false);
  assert.equal(isLoopbackOriginHeader("http://localhost:37890", 3789), false);
  assert.equal(isLoopbackOriginHeader("http://localhost:3789/path", 3789), false);
  assert.equal(isLoopbackOriginHeader("chrome-extension://abcdef", 3789), false);
});

test("isLoopbackOriginHeader accepts the service port and the Vite dev port 5178", () => {
  assert.equal(isLoopbackOriginHeader("http://localhost:3789", 3789), true);
  assert.equal(isLoopbackOriginHeader("http://127.0.0.1:3789", 3789), true);
  assert.equal(isLoopbackOriginHeader("http://[::1]:3789", 3789), true);
  assert.equal(isLoopbackOriginHeader("http://localhost:5178", 3789), true);
  assert.equal(isLoopbackOriginHeader("http://127.0.0.1:5178", "3789"), true);
  assert.equal(isLoopbackOriginHeader("https://localhost:3789", 3789), true);
});

test("isDirectLoopbackRequest validates Origin against the Host port and Sec-Fetch-Site", () => {
  const base = {
    remoteAddress: "127.0.0.1",
    hostHeader: "localhost:3789",
    originHeader: "http://localhost:3789",
  };
  assert.equal(isDirectLoopbackRequest(base), true);
  assert.equal(isDirectLoopbackRequest({ ...base, originHeader: "http://localhost:5178" }), true);
  assert.equal(isDirectLoopbackRequest({ ...base, originHeader: "http://localhost:9999" }), false);
  assert.equal(isDirectLoopbackRequest({ ...base, originHeader: "null" }), false);
  // Non-browser clients omit Origin entirely and stay compatible.
  assert.equal(isDirectLoopbackRequest({ ...base, originHeader: undefined }), true);

  // The Host header port is forwarded into Origin validation: with Host :4000 the
  // default service port 3789 is no longer an accepted Origin port.
  assert.equal(
    isDirectLoopbackRequest({
      remoteAddress: "::ffff:127.0.0.1",
      hostHeader: "localhost:4000",
      originHeader: "http://localhost:4000",
    }),
    true,
  );
  assert.equal(
    isDirectLoopbackRequest({
      remoteAddress: "::ffff:127.0.0.1",
      hostHeader: "localhost:4000",
      originHeader: "http://localhost:3789",
    }),
    false,
  );

  const headers = (overrides: Record<string, string>) => (name: string) =>
    overrides[name.toLowerCase()];
  assert.equal(
    isDirectLoopbackRequest({ ...base, getHeader: headers({ "sec-fetch-site": "cross-site" }) }),
    false,
  );
  assert.equal(
    isDirectLoopbackRequest({ ...base, getHeader: headers({ "sec-fetch-site": "same-origin" }) }),
    true,
  );
  assert.equal(
    isDirectLoopbackRequest({ ...base, getHeader: headers({ "x-forwarded-for": "203.0.113.9" }) }),
    false,
  );
  assert.equal(isDirectLoopbackRequest({ ...base, remoteAddress: "192.168.1.20" }), false);
});

test("extractClientKeyForRateLimit only trusts the socket remoteAddress", () => {
  const spoofedHeaders: Record<string, string> = {
    "x-forwarded-for": "203.0.113.9",
    "x-real-ip": "203.0.113.10",
    "cf-connecting-ip": "203.0.113.11",
    "true-client-ip": "203.0.113.12",
    forwarded: "for=203.0.113.13",
  };
  const getHeader = (name: string) => spoofedHeaders[name.toLowerCase()];
  assert.equal(extractClientKeyForRateLimit({ remoteAddress: "10.0.0.5", getHeader }), "10.0.0.5");
  assert.equal(extractClientKeyForRateLimit({ remoteAddress: " 10.0.0.5 ", getHeader }), "10.0.0.5");
  assert.equal(extractClientKeyForRateLimit({ remoteAddress: undefined, getHeader }), "unknown");
});

test("isRequestAuthenticated only accepts the HMAC session cookie", () => {
  withTempLanManager((manager) => {
    const cfg = manager.getConfig();
    const cookie = `${LAN_SESSION_COOKIE_NAME}=${encodeURIComponent(manager.issueSessionCookieValue())}`;
    assert.equal(manager.isRequestAuthenticated({ cookieHeader: cookie }), true);
    assert.equal(
      manager.isRequestAuthenticated({ cookieHeader: `theme=dark; ${cookie}; lang=zh` }),
      true,
    );
    assert.equal(manager.isRequestAuthenticated({ cookieHeader: undefined }), false);
    assert.equal(manager.isRequestAuthenticated({ cookieHeader: "" }), false);

    // The passcode / pairing token still verify for the login exchange...
    assert.equal(manager.verifyPasscode(cfg.passcode), true);
    assert.equal(manager.verifyPairingToken(manager.getPairingToken()), true);

    // ...but they are never accepted as general bearer/header credentials on APIs.
    const legacyShape = (extra: Record<string, unknown>) =>
      extra as unknown as { cookieHeader?: string | null };
    assert.equal(
      manager.isRequestAuthenticated(legacyShape({ authorizationHeader: `Bearer ${cfg.passcode}` })),
      false,
    );
    assert.equal(
      manager.isRequestAuthenticated(
        legacyShape({ authorizationHeader: `Bearer ${manager.getPairingToken()}` }),
      ),
      false,
    );
    assert.equal(
      manager.isRequestAuthenticated(legacyShape({ passcodeHeader: cfg.passcode })),
      false,
    );
    assert.equal(
      manager.isRequestAuthenticated(
        legacyShape({ authorizationHeader: `Bearer ${manager.issueSessionCookieValue()}` }),
      ),
      false,
    );

    // Tampered, expired or wrongly-named cookies are rejected.
    assert.equal(
      manager.isRequestAuthenticated({
        cookieHeader: `${LAN_SESSION_COOKIE_NAME}=${manager.issueSessionCookieValue()}.x`,
      }),
      false,
    );
    const expired = manager.issueSessionCookieValue(Date.now() - 31 * 24 * 60 * 60 * 1000);
    assert.equal(
      manager.isRequestAuthenticated({ cookieHeader: `${LAN_SESSION_COOKIE_NAME}=${expired}` }),
      false,
    );
    assert.equal(
      manager.isRequestAuthenticated({
        cookieHeader: `other_session=${encodeURIComponent(manager.issueSessionCookieValue())}`,
      }),
      false,
    );
  });
});

test("LanLoginRateLimiter reserves failure slots before bodies are processed", () => {
  const now = 1_000_000;
  const limiter = new LanLoginRateLimiter({
    maxFailuresBeforeLock: 5,
    windowMs: 60_000,
    baseLockMs: 30_000,
    maxLockMs: 60_000,
    globalMaxFailures: 100,
  });
  // Simulates the login route: check() then immediately reserve with recordFailure(),
  // while the slow body read is still pending. Only the first 5 requests are admitted.
  let admitted = 0;
  let rateLimited = 0;
  for (let i = 0; i < 12; i += 1) {
    const gate = limiter.check("10.0.0.5", now);
    if (!gate.allowed) {
      rateLimited += 1;
      continue;
    }
    admitted += 1;
    limiter.recordFailure("10.0.0.5", now);
  }
  assert.equal(admitted, 5);
  assert.equal(rateLimited, 7);
  assert.equal(limiter.check("10.0.0.5", now).allowed, false);
  // A successful login clears the reservation and the lock.
  limiter.recordSuccess("10.0.0.5");
  assert.equal(limiter.check("10.0.0.5", now).allowed, true);
});

test("LanLoginRateLimiter.prune never evicts locked entries", () => {
  const now = 1_000_000;
  const limiter = new LanLoginRateLimiter({
    windowMs: 60_000,
    maxFailuresBeforeLock: 1,
    baseLockMs: 600_000,
    maxLockMs: 600_000,
    globalWindowMs: 600_000,
    globalMaxFailures: 1_000_000,
  });
  limiter.recordFailure("locked-first", now);
  assert.equal(limiter.check("locked-first", now).allowed, false);
  for (let i = 0; i < 700; i += 1) {
    limiter.recordFailure(`other-${i}`, now);
  }
  // More than 512 entries exist now; "locked-first" must still be locked.
  assert.equal(limiter.check("locked-first", now).allowed, false);
  const retry = limiter.recordFailure("locked-first", now);
  assert.equal(retry.locked, true);
});

test("LanLoginRateLimiter.prune keeps entries whose failure window has not expired", () => {
  const now = 1_000_000;
  const limiter = new LanLoginRateLimiter({
    windowMs: 60_000,
    maxFailuresBeforeLock: 2,
    baseLockMs: 60_000,
    maxLockMs: 60_000,
    globalWindowMs: 600_000,
    globalMaxFailures: 1_000_000,
  });
  const first = limiter.recordFailure("fresh-first", now);
  assert.equal(first.locked, false);
  for (let i = 0; i < 700; i += 1) {
    limiter.recordFailure(`other-${i}`, now);
  }
  // If "fresh-first" had been evicted, this would only be its first failure again.
  const second = limiter.recordFailure("fresh-first", now + 1_000);
  assert.equal(second.locked, true);
});

test("LanLoginRateLimiter.prune still drops expired and unlocked entries", () => {
  const start = 1_000_000;
  const limiter = new LanLoginRateLimiter({
    windowMs: 1_000,
    maxFailuresBeforeLock: 100,
    baseLockMs: 60_000,
    maxLockMs: 60_000,
    globalWindowMs: 1_000_000,
    globalMaxFailures: 1_000_000,
  });
  for (let i = 0; i < 300; i += 1) {
    limiter.recordFailure(`old-${i}`, start);
  }
  limiter.recordFailure("new-key", start + 10_000); // triggers prune at size >= 256
  const map = (limiter as unknown as { perClient: Map<string, unknown> }).perClient;
  assert.equal(map.size, 1);
  assert.equal(map.has("new-key"), true);
});

test("isSensitiveSecretPath matches Windows backslash and UNC credential paths", () => {
  for (const p of [
    "C:\\Users\\alice\\.ssh\\id_rsa",
    "C:\\Users\\alice\\.gnupg\\pubring.kbx",
    "C:\\Users\\alice\\.aws\\credentials",
    "C:\\Users\\alice\\.kube\\config",
    "C:\\Users\\alice\\Library\\Keychains\\login.keychain-db",
    "\\\\server\\share\\.ssh\\id_rsa",
    "//server/share/.aws/credentials",
    "/home/alice/.ssh/config",
    "C:\\Users\\alice\\project\\.env",
    "C:\\Users\\alice\\project\\.env.local",
    "/home/alice/project/server.key",
  ]) {
    assert.equal(isSensitiveSecretPath(p), true, p);
  }
  assert.equal(isSensitiveSecretPath("C:\\Users\\alice\\project\\src\\index.ts"), false);
  assert.equal(isSensitiveSecretPath("/home/alice/project/src/index.ts"), false);
  // Preserves the existing policy that every `.env.*` dotfile is sensitive.
  assert.equal(isSensitiveSecretPath("C:\\Users\\alice\\project\\.env.example"), true);
});

test("isUncOrDevicePath rejects UNC and Win32 device paths only", () => {
  for (const p of [
    "\\\\server\\share\\file.txt",
    "//server/share/file.txt",
    "\\\\?\\C:\\Users\\alice",
    "\\\\.\\PhysicalDrive0",
    "\\??\\C:\\Users\\alice",
    "  //server/share",
  ]) {
    assert.equal(isUncOrDevicePath(p), true, p);
  }
  for (const p of [
    "C:\\Users\\alice\\file.txt",
    "/home/alice/file.txt",
    "~/file.txt",
    "relative/path.txt",
    "file:///C:/Users/alice/file.txt",
    "",
  ]) {
    assert.equal(isUncOrDevicePath(p), false, p);
  }
});
