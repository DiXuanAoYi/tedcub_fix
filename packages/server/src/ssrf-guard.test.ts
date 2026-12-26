import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertSafePublicHttpUrl,
  isFakeIpBenchmarkIp,
  isPrivateOrReservedIp,
  resolveAndValidateTcpTarget,
} from "./ssrf-guard.js";

test("isPrivateOrReservedIp blocks IPv4 private/metadata and IPv6 embedded/reserved ranges", () => {
  // IPv4 private & reserved
  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("10.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("192.168.1.1"), true);
  assert.equal(isPrivateOrReservedIp("100.64.0.1"), true);
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);

  // IPv6 loopback, ULA, link-local, site-local, 6to4, NAT64, IPv4-compatible/mapped/translated
  assert.equal(isPrivateOrReservedIp("::1"), true);
  assert.equal(isPrivateOrReservedIp("::127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("::7f00:1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:7f00:1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:0:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:0:7f00:1"), true);
  assert.equal(isPrivateOrReservedIp("64:ff9b::127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("64:ff9b::7f00:1"), true);
  assert.equal(isPrivateOrReservedIp("fec0::1"), true);
  assert.equal(isPrivateOrReservedIp("2002:7f00:1::1"), true);
  assert.equal(isPrivateOrReservedIp("fc00::1"), true);
  assert.equal(isPrivateOrReservedIp("fe80::1"), true);
  // Public IPv6 (Google Public DNS)
  assert.equal(isPrivateOrReservedIp("2001:4860:4860::8888"), false);
});

test("assertSafePublicHttpUrl with allowLoopback still blocks cloud metadata & private LAN IPs", async () => {
  const okLoopback = await assertSafePublicHttpUrl("http://127.0.0.1:3065/health", { allowLoopback: true });
  assert.equal(okLoopback.hostname, "127.0.0.1");

  await assert.rejects(
    () => assertSafePublicHttpUrl("http://169.254.169.254/latest/meta-data/", { allowLoopback: true }),
    /禁止访问/,
  );
  await assert.rejects(
    () => assertSafePublicHttpUrl("http://10.0.0.1/admin", { allowLoopback: true }),
    /禁止访问/,
  );
  await assert.rejects(
    () => assertSafePublicHttpUrl("http://[::127.0.0.1]/", { allowLoopback: false }),
    /禁止访问/,
  );
  // Literal Fake-IP (198.18.0.0/15) must remain blocked directly
  await assert.rejects(
    () => assertSafePublicHttpUrl("http://198.18.0.62/"),
    /禁止访问/,
  );
});

test("isFakeIpBenchmarkIp matches only RFC 2544 Fake-IP range and mapped IPv6", () => {
  assert.equal(isFakeIpBenchmarkIp("198.18.0.62"), true);
  assert.equal(isFakeIpBenchmarkIp("198.19.255.254"), true);
  assert.equal(isFakeIpBenchmarkIp("::ffff:198.18.0.143"), true);
  assert.equal(isPrivateOrReservedIp("198.18.0.62"), true);
  assert.equal(isFakeIpBenchmarkIp("127.0.0.1"), false);
  assert.equal(isFakeIpBenchmarkIp("10.0.0.1"), false);
  assert.equal(isFakeIpBenchmarkIp("198.51.100.1"), false);
  assert.equal(isFakeIpBenchmarkIp("8.8.8.8"), false);
});

test("assertSafePublicHttpUrl rejects Fake-IP hostname when allowFakeIp is false", async () => {
  await assert.rejects(
    () => assertSafePublicHttpUrl("http://198.18.0.62/", { allowFakeIp: false }),
    /禁止访问/,
  );
});

test("resolveAndValidateTcpTarget enforces SSRF checks and pins resolved address", async () => {
  // Blocks metadata and private LAN IPs even when allowLoopback is true
  await assert.rejects(
    () => resolveAndValidateTcpTarget("169.254.169.254", 80, { allowLoopback: true }),
    /禁止访问/,
  );
  await assert.rejects(
    () => resolveAndValidateTcpTarget("10.0.0.1", 7890, { allowLoopback: true }),
    /禁止访问/,
  );
  await assert.rejects(
    () => resolveAndValidateTcpTarget("192.168.1.10", 7890, { allowLoopback: true }),
    /禁止访问/,
  );
  await assert.rejects(
    () => resolveAndValidateTcpTarget("metadata.google.internal", 80, { allowLoopback: true }),
    /禁止访问/,
  );

  // Loopback blocked by default, permitted only when allowLoopback: true
  await assert.rejects(
    () => resolveAndValidateTcpTarget("127.0.0.1", 7890, { allowLoopback: false }),
    /禁止访问/,
  );
  const resolved = await resolveAndValidateTcpTarget("127.0.0.1", 7890, { allowLoopback: true });
  assert.equal(resolved.pinnedIp, "127.0.0.1");
  assert.equal(resolved.pinnedFamily, 4);
});
