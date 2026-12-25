import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { decodeHtmlBuffer, handleBuiltInBrowserProxy, rewriteProxiedHtml } from "./browser-proxy.js";

test("rewriteProxiedHtml strips frame-blocking/CSP meta tags and preserves $ sequences in URLs", () => {
  const input =
    '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'"><meta http-equiv="X-Frame-Options" content="DENY"><meta http-equiv="Refresh" content="0;url=https://evil.example"><title>Demo</title></head><body><a href="/next">Next</a></body></html>';
  const finalUrl = "https://example.com/path?a=$&b=$'";
  const out = rewriteProxiedHtml(input, finalUrl, "http://127.0.0.1:3065");

  assert.equal(/http-equiv="Content-Security-Policy"/i.test(out), false);
  assert.equal(/http-equiv="X-Frame-Options"/i.test(out), false);
  assert.equal(/http-equiv="Refresh"/i.test(out), false);
  assert.ok(out.includes('href="https://example.com/path?a=$&amp;b=$&#39;"'));
  assert.ok(out.includes("makeMemoryStorage"));
  assert.ok(out.includes("tedcub:browser-nav"));
  assert.ok(out.includes("ctrlClick: true"));
  assert.ok(out.includes("<title>Demo</title>"));
});

test("decodeHtmlBuffer respects declared charset and falls back safely to utf-8", () => {
  const utf8Buf = Buffer.from("你好 Tedcub", "utf8");
  assert.equal(decodeHtmlBuffer(utf8Buf, "text/html; charset=utf-8"), "你好 Tedcub");
  assert.equal(decodeHtmlBuffer(utf8Buf, "text/html; charset=unknown-charset-xyz"), "你好 Tedcub");
});

test("handleBuiltInBrowserProxy returns 403 for blocked private literal IPs", async () => {
  const app = new Hono();
  app.get("/api/browser/proxy", (c) => handleBuiltInBrowserProxy(c));

  const res = await app.request("http://127.0.0.1:3065/api/browser/proxy?url=http%3A%2F%2F127.0.0.1%3A3065%2F");
  assert.equal(res.status, 403);
  const body = await res.text();
  assert.ok(body.includes("内置浏览器暂时无法加载此页面"));
});
