import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_BROWSER_SETTINGS,
  buildBrowserSearchUrl,
  matchesDomainRule,
  normalizeBrowserSettings,
  normalizeDomainToken,
  parseDomainList,
  resolveBrowserUserAgent,
} from "./browser-settings.js";

test("normalizeBrowserSettings returns defaults for invalid input", () => {
  assert.deepEqual(normalizeBrowserSettings(null), DEFAULT_BROWSER_SETTINGS);
  assert.deepEqual(normalizeBrowserSettings("bad"), DEFAULT_BROWSER_SETTINGS);
});

test("normalizeBrowserSettings clamps numeric limits and ensures deep unload > light sleep", () => {
  const normalized = normalizeBrowserSettings({
    sleepEnabled: false,
    sleepTimeoutMinutes: 40,
    deepUnloadAfterMinutes: 10,
    maxWarmTabs: 99,
    defaultZoom: 0.1,
    aiExtractMaxChars: 999999,
    defaultSearchEngine: "invalid",
    defaultLayoutMode: "horizontal",
    aiUserAgentPreset: "chrome-desktop",
    neverSleepDomains: ["https://Example.COM:8443/path", "example.com", "*.docs.dev"],
    aiBlockedDomains: "bank.example.com, admin.internal； https://corp.test/app",
  });
  assert.equal(normalized.sleepEnabled, false);
  assert.equal(normalized.sleepTimeoutMinutes, 40);
  assert.equal(normalized.deepUnloadAfterMinutes, 41);
  assert.equal(normalized.maxWarmTabs, 12);
  assert.equal(normalized.defaultZoom, 0.5);
  assert.equal(normalized.aiExtractMaxChars, 40000);
  assert.equal(normalized.defaultSearchEngine, "bing");
  assert.equal(normalized.defaultLayoutMode, "horizontal");
  assert.equal(normalized.aiUserAgentPreset, "chrome-desktop");
  assert.deepEqual(normalized.neverSleepDomains, ["example.com", "*.docs.dev"]);
  assert.deepEqual(normalized.aiBlockedDomains, ["bank.example.com", "admin.internal", "corp.test"]);
});

test("domain helpers normalize and match subdomains accurately", () => {
  assert.equal(normalizeDomainToken("  HTTPS://Sub.Example.COM:3000/foo "), "sub.example.com");
  assert.deepEqual(parseDomainList("a.com, b.com\nA.COM"), ["a.com", "b.com"]);
  assert.equal(matchesDomainRule("https://app.example.com/dashboard", ["example.com"]), true);
  assert.equal(matchesDomainRule("https://notexample.com/", ["example.com"]), false);
  assert.equal(matchesDomainRule("https://sub.docs.dev/guide", ["*.docs.dev"]), true);
  assert.equal(matchesDomainRule("http://localhost:5173", []), false);
});

test("buildBrowserSearchUrl supports built-in and custom engines", () => {
  assert.equal(
    buildBrowserSearchUrl("tedcub sleep", { defaultSearchEngine: "bing", customSearchUrl: "" }),
    "https://www.bing.com/search?q=tedcub%20sleep",
  );
  assert.equal(
    buildBrowserSearchUrl("tedcub", { defaultSearchEngine: "google", customSearchUrl: "" }),
    "https://www.google.com/search?q=tedcub",
  );
  assert.equal(
    buildBrowserSearchUrl("tedcub", { defaultSearchEngine: "duckduckgo", customSearchUrl: "" }),
    "https://duckduckgo.com/?q=tedcub",
  );
  assert.equal(
    buildBrowserSearchUrl("tedcub", { defaultSearchEngine: "github", customSearchUrl: "" }),
    "https://github.com/search?q=tedcub&type=repositories",
  );
  assert.equal(
    buildBrowserSearchUrl("hello world", {
      defaultSearchEngine: "custom",
      customSearchUrl: "https://search.example.org/?k=%s",
    }),
    "https://search.example.org/?k=hello%20world",
  );
  assert.equal(
    buildBrowserSearchUrl("fallback", {
      defaultSearchEngine: "custom",
      customSearchUrl: "javascript:alert(1)",
    }),
    "https://www.bing.com/search?q=fallback",
  );
});

test("resolveBrowserUserAgent returns undefined for default and preset UA otherwise", () => {
  assert.equal(resolveBrowserUserAgent("default"), undefined);
  assert.match(resolveBrowserUserAgent("chrome-desktop") ?? "", /Chrome\//);
  assert.match(resolveBrowserUserAgent("safari-mobile") ?? "", /iPhone/);
});
