import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExtensionsBackupPayload,
  formatBytesCompact,
  isHighRiskPermission,
  parseExtensionsBackupPayload,
  resolveExtensionActionUrl,
  resolveExtensionPageUrl,
  toggleIdInList,
} from "./browser-extensions-prefs.js";
import { extractBrowserHostLabel, normalizeBrowserInput } from "./browser-tabs.js";

test("toggleIdInList adds and removes IDs cleanly", () => {
  assert.deepEqual(toggleIdInList([], "a"), ["a"]);
  assert.deepEqual(toggleIdInList(["a", "b"], "a"), ["b"]);
  assert.deepEqual(toggleIdInList(["a"], "b"), ["a", "b"]);
});

test("isHighRiskPermission classifies sensitive and benign permissions", () => {
  assert.equal(isHighRiskPermission("<all_urls>"), true);
  assert.equal(isHighRiskPermission("https://*/*"), true);
  assert.equal(isHighRiskPermission("cookies"), true);
  assert.equal(isHighRiskPermission("debugger"), true);
  assert.equal(isHighRiskPermission("storage"), false);
  assert.equal(isHighRiskPermission("activeTab"), false);
});

test("resolveExtensionActionUrl prefers chrome-extension:// when nativeId is present and falls back to homepage", () => {
  assert.equal(
    resolveExtensionActionUrl(
      { nativeId: "abcd1234", optionsPage: "/options.html", popupPage: "popup.html" },
      "options",
    ),
    "chrome-extension://abcd1234/options.html",
  );
  assert.equal(
    resolveExtensionActionUrl(
      { nativeId: "abcd1234", optionsPage: "options.html", popupPage: "popup.html" },
      "popup",
    ),
    "chrome-extension://abcd1234/popup.html",
  );
  assert.equal(
    resolveExtensionActionUrl({ homepageUrl: "https://example.com/ext" }, "options"),
    "https://example.com/ext",
  );
  assert.equal(resolveExtensionActionUrl({}, "options"), null);
  assert.equal(
    resolveExtensionPageUrl("abcd1234", "/sidepanel.html"),
    "chrome-extension://abcd1234/sidepanel.html",
  );
  assert.equal(
    normalizeBrowserInput("chrome-extension://abcd1234/options.html"),
    "chrome-extension://abcd1234/options.html",
  );
  assert.equal(extractBrowserHostLabel("chrome-extension://abcd1234/popup.html", false), "扩展页面");
});

test("formatBytesCompact and backup JSON round-trip", () => {
  assert.equal(formatBytesCompact(512), "512 B");
  assert.equal(formatBytesCompact(2048), "2.0 KB");
  assert.equal(formatBytesCompact(2 * 1024 * 1024), "2.00 MB");
  assert.equal(formatBytesCompact(undefined), "—");

  const payload = buildExtensionsBackupPayload([
    {
      id: "edge-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      name: "Demo Ext",
      version: "1.0.0",
      platform: "edge",
      storeId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      homepageUrl: "https://microsoftedge.microsoft.com/addons/detail/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
  ]);
  const parsed = parseExtensionsBackupPayload(JSON.stringify(payload));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, "edge-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(parsed[0].storeId, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
});
