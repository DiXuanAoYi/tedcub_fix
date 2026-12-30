import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeJwtPreview,
  detectCookieInputFormat,
  evaluateCookiesHealth,
  formatAsPlaywrightStorageState,
  formatCookiesAsCurl,
  formatCookiesAsHeader,
  formatCookiesAsJson,
  formatCookiesAsNetscape,
  inferPrimaryCookieUrl,
  maskCookieValue,
  normalizeCookieDomainInput,
  parseExternalCookies,
  parsePlaywrightStorageStateOrigins,
} from "./browser-cookies";

const NOW_SEC = 1_766_000_000;

test("normalizes URLs and domains cleanly", () => {
  assert.equal(normalizeCookieDomainInput("https://github.com/DiXuanAoYi/tedcub_fix"), "github.com");
  assert.equal(normalizeCookieDomainInput(".example.com:8443/login"), "example.com");
  assert.equal(normalizeCookieDomainInput("bad domain/path"), "");
});

test("parses Cookie-Editor array and Playwright storageState JSON with security normalization", () => {
  const raw = JSON.stringify({
    cookies: [
      {
        name: "user_session",
        value: "abc123",
        domain: ".github.com",
        path: "/",
        expires: (NOW_SEC + 3600) * 1000, // ms timestamp
        httpOnly: true,
        secure: true,
        sameSite: "no_restriction",
      },
      {
        name: "__Host-token",
        value: "xyz",
        domain: ".example.com",
        path: "/sub",
        secure: false,
        httpOnly: true,
        sameSite: "lax",
      },
      {
        name: "stale_cookie",
        value: "old",
        domain: "github.com",
        expires: NOW_SEC - 10,
      },
    ],
  });
  assert.equal(detectCookieInputFormat(raw), "json");
  const res = parseExternalCookies(raw, { nowSec: NOW_SEC });
  assert.equal(res.format, "json");
  assert.equal(res.expiredSkipped, 1);
  assert.equal(res.cookies.length, 2);

  const gh = res.cookies[0];
  assert.equal(gh.domain, ".github.com");
  assert.equal(gh.hostOnly, false);
  assert.equal(gh.sameSite, "none");
  assert.equal(gh.secure, true);
  assert.equal(gh.expires, NOW_SEC + 3600);

  const host = res.cookies[1];
  assert.equal(host.domain, "example.com");
  assert.equal(host.hostOnly, true);
  assert.equal(host.path, "/");
  assert.equal(host.secure, true);
});

test("parses Netscape cookies.txt including #HttpOnly_ rows and comments", () => {
  const raw = [
    "# Netscape HTTP Cookie File",
    "# comment line",
    `#HttpOnly_.github.com\tTRUE\t/\tTRUE\t${NOW_SEC + 7200}\tsid\tval\twith\ttab`,
    `app.example.com\tFALSE\t/app\tFALSE\t0\tprefs\tdark`,
  ].join("\n");
  assert.equal(detectCookieInputFormat(raw), "netscape");
  const res = parseExternalCookies(raw, { nowSec: NOW_SEC });
  assert.equal(res.cookies.length, 2);
  assert.equal(res.cookies[0].httpOnly, true);
  assert.equal(res.cookies[0].hostOnly, false);
  assert.equal(res.cookies[0].domain, ".github.com");
  assert.equal(res.cookies[0].value, "val\twith\ttab");
  assert.equal(res.cookies[1].hostOnly, true);
  assert.equal(res.cookies[1].domain, "app.example.com");
  assert.equal(res.cookies[1].expires, null);
});

test("parses Set-Cookie lines, Cookie header, and curl command", () => {
  const setCookieRaw = [
    "Set-Cookie: __Secure-a=1; Domain=.foo.test; Path=/; Max-Age=120; HttpOnly; SameSite=None",
    "Set-Cookie: b=2; Path=/api; Expires=Wed, 21 Oct 2015 07:28:00 GMT",
  ].join("\n");
  assert.equal(detectCookieInputFormat(setCookieRaw), "set-cookie");
  const setRes = parseExternalCookies(setCookieRaw, { defaultDomain: "foo.test", nowSec: NOW_SEC });
  assert.equal(setRes.expiredSkipped, 1);
  assert.equal(setRes.cookies.length, 1);
  assert.equal(setRes.cookies[0].secure, true);
  assert.equal(setRes.cookies[0].expires, NOW_SEC + 120);

  const curlRaw = `curl 'https://github.com/' -H 'Cookie: logged_in=yes; _gh_sess=abc%3D123'`;
  assert.equal(detectCookieInputFormat(curlRaw), "header");
  const needDomain = parseExternalCookies(curlRaw, { nowSec: NOW_SEC });
  assert.equal(needDomain.needsTargetDomain, true);
  assert.equal(needDomain.cookies.length, 0);

  const hdrRes = parseExternalCookies(curlRaw, { defaultDomain: "https://github.com/settings", nowSec: NOW_SEC });
  assert.equal(hdrRes.cookies.length, 2);
  assert.equal(hdrRes.cookies[0].domain, "github.com");
  assert.equal(hdrRes.cookies[1].value, "abc%3D123");
});

test("filters by domain, rejects control chars, deduplicates, and caps maxCookies", () => {
  const raw = JSON.stringify([
    { name: "bad\nname", value: "1", domain: "github.com" },
    { name: "k", value: "first", domain: "github.com", path: "/" },
    { name: "k", value: "second", domain: "github.com", path: "/" },
    { name: "other", value: "2", domain: "other.com" },
    { name: "third", value: "3", domain: "sub.github.com" },
  ]);
  const res = parseExternalCookies(raw, {
    domainFilter: "github.com",
    maxCookies: 1,
    nowSec: NOW_SEC,
  });
  assert.equal(res.invalidSkipped, 1);
  assert.equal(res.truncatedCount, 1);
  assert.equal(res.cookies.length, 1);
  assert.equal(res.cookies[0].value, "second");
});

test("infers primary URL and round-trips JSON / Netscape exports", () => {
  const url = inferPrimaryCookieUrl([
    { domain: ".a.com", secure: true },
    { domain: "github.com", secure: true },
    { domain: ".github.com", secure: false },
  ]);
  assert.equal(url, "https://github.com/");
  assert.equal(inferPrimaryCookieUrl([{ domain: "localhost", secure: false }]), "http://localhost/");

  const records = [
    {
      name: "sid",
      value: "v1",
      domain: ".github.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax" as const,
      isSession: false,
      expires: NOW_SEC + 600,
      hostOnly: false,
    },
  ];
  const jsonOut = formatCookiesAsJson(records);
  const reJson = parseExternalCookies(jsonOut, { nowSec: NOW_SEC });
  assert.equal(reJson.cookies.length, 1);
  assert.equal(reJson.cookies[0].name, "sid");
  assert.equal(reJson.cookies[0].expires, NOW_SEC + 600);

  const nsOut = formatCookiesAsNetscape(records);
  assert.match(nsOut, /^# Netscape HTTP Cookie File/);
  assert.match(nsOut, /#HttpOnly_\.github\.com/);
  const reNs = parseExternalCookies(nsOut, { nowSec: NOW_SEC });
  assert.equal(reNs.cookies.length, 1);
  assert.equal(reNs.cookies[0].httpOnly, true);
  assert.equal(reNs.cookies[0].value, "v1");
});

test("exports & parses Playwright storageState, Cookie Header, cURL, JWT & health", () => {
  const mkJwt = (payload: Record<string, unknown>) => {
    const enc = (o: Record<string, unknown>) =>
      Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
    return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.sig`;
  };
  const jwtToken = mkJwt({ sub: "alice", exp: NOW_SEC + 1800 });
  const records = [
    {
      name: "auth_jwt",
      value: jwtToken,
      domain: ".github.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "strict" as const,
      isSession: false,
      expires: NOW_SEC + 1800,
      hostOnly: false,
    },
  ];

  const pwJson = formatAsPlaywrightStorageState(records, [
    { origin: "https://github.com", localStorage: [{ name: "theme", value: "dark" }] },
  ]);
  const origins = parsePlaywrightStorageStateOrigins(pwJson);
  assert.equal(origins.length, 1);
  assert.equal(origins[0].origin, "https://github.com");
  assert.equal(origins[0].localStorage[0].name, "theme");

  const header = formatCookiesAsHeader(records);
  assert.match(header, /^auth_jwt=eyJ/);
  const curl = formatCookiesAsCurl(records, "https://github.com/settings");
  assert.match(curl, /^curl -H 'Cookie: auth_jwt=/);

  const decoded = decodeJwtPreview(jwtToken, NOW_SEC);
  assert.ok(decoded);
  assert.equal(decoded.sub, "alice");
  assert.equal(decoded.expiringSoon, true);
  assert.equal(decoded.isExpired, false);

  const health = evaluateCookiesHealth(records, NOW_SEC);
  assert.equal(health.status, "expiring_soon");
  assert.equal(health.jwtCount, 1);

  assert.equal(maskCookieValue("abcdef123456"), "abc••••••456");
});
