import test from "node:test";
import assert from "node:assert/strict";
import { decryptBackupPayload, encryptBackupPayload } from "./encrypted-backup";
import { auditExtensionPermissions } from "./extension-audit";
import { evaluateAccountProfilesHealth } from "./account-health";
import { buildMultiTabResearchPrompt } from "./browser-ai-pack";
import { detectShortcutConflicts, listShortcuts } from "./shortcut-registry";

test("encryptBackupPayload / decryptBackupPayload round-trips and rejects wrong passphrase", async () => {
  const payload = { bookmarks: [{ title: "Docs", url: "https://example.com" }], theme: "obsidian" };
  const envelope = await encryptBackupPayload(payload, "tedcub-secret-2026");
  assert.equal(envelope.format, "tedcub-encrypted-backup-v1");
  assert.equal(envelope.cipher, "AES-256-GCM");

  const restored = await decryptBackupPayload(envelope, "tedcub-secret-2026");
  assert.deepEqual(restored, payload);

  await assert.rejects(() => decryptBackupPayload(envelope, "wrong-passphrase"));
});

test("auditExtensionPermissions flags wildcard host and cookie access as high risk", () => {
  const report = auditExtensionPermissions({
    id: "ext-1",
    name: "Test Ext",
    permissions: ["cookies", "tabs"],
    hostPermissions: ["<all_urls>"],
  });
  assert.equal(report.overallRisk, "high");
  assert.ok(report.score >= 45);
  assert.equal(report.items.length, 3);
});

test("evaluateAccountProfilesHealth detects shared exit IP collisions across accounts", () => {
  const results = evaluateAccountProfilesHealth([
    { id: "a1", label: "Slot 1", proxyServer: "http://1.1.1.1:8080", exitIp: "9.9.9.9", latencyMs: 120 },
    { id: "a2", label: "Slot 2", proxyServer: "http://2.2.2.2:8080", exitIp: "9.9.9.9", latencyMs: 1500 },
  ]);
  assert.equal(results[0].status, "critical");
  assert.equal(results[1].status, "critical");
  assert.ok(results[0].issues.some((i) => i.includes("9.9.9.9")));
});

test("buildMultiTabResearchPrompt filters invalid URLs and structures multi-source prompt", () => {
  const prompt = buildMultiTabResearchPrompt([
    { id: "1", title: "Alpha", url: "https://alpha.dev", excerpt: "Fast engine" },
    { id: "2", title: "Blank", url: "about:blank" },
    { id: "3", title: "Beta", url: "https://beta.dev" },
  ]);
  assert.ok(prompt.includes("[1] Alpha"));
  assert.ok(prompt.includes("[2] Beta"));
  assert.ok(!prompt.includes("about:blank"));
});

test("builtin shortcut registry has zero key combo conflicts", () => {
  const conflicts = detectShortcutConflicts(listShortcuts());
  assert.equal(conflicts.length, 0);
});
