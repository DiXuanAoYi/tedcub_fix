import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BrowserAdblockStore } from "./browser-adblock.js";
import {
  BrowserUserscriptsStore,
  buildUserscriptRuntimePayload,
  doesUserscriptMatchUrl,
  parseUserscriptMetadata,
} from "./browser-userscripts.js";
import { BrowserPageWatchStore, computeWatchTextDiff } from "./browser-page-watch.js";
import { BrowserArchiveStore } from "./browser-archive-store.js";
import {
  BrowserNetworkMockStore,
  exportNetworkEntriesToHar,
  generateCurlFromEntry,
  generateTypeScriptFromJson,
} from "./browser-network-mock.js";
import { buildMultiTabComparisonMatrix } from "./routes/browser-expansion-routes.js";
import { BROWSER_MCP_TOOLS, handleBrowserMcpRpc } from "./browser-mcp-server.js";
import type { BuiltinBrowserHub } from "./builtin-browser-hub.js";

function mkTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-browser-100x-"));
}

test("BrowserAdblockStore blocks ads/trackers, respects allowlists & custom rules, never blocks localhost", () => {
  const dir = mkTempDir();
  try {
    const store = new BrowserAdblockStore(dir);
    assert.equal(store.shouldBlockRequest("https://stats.doubleclick.net/collect", "https://news.ycombinator.com").blocked, true);
    assert.equal(store.shouldBlockRequest("http://127.0.0.1:3000/api/test", "http://127.0.0.1:3000").blocked, false);
    assert.equal(store.shouldBlockRequest("http://localhost:8080/bundle.js").blocked, false);

    // Per-site allowlist bypasses blocking on that site
    const toggled = store.toggleSiteAllowlist("https://news.ycombinator.com/item?id=1");
    assert.equal(toggled.allowlisted, true);
    assert.equal(store.shouldBlockRequest("https://stats.doubleclick.net/collect", "https://news.ycombinator.com").blocked, false);

    // Custom block + @@ allow override
    store.updateConfig({ customBlockRules: ["||ads.custom-example.org^", "@@||doubleclick.net^"] });
    assert.equal(store.shouldBlockRequest("https://sub.ads.custom-example.org/banner.js", "https://other.com").blocked, true);
    assert.equal(store.shouldBlockRequest("https://doubleclick.net/ad.js", "https://other.com").blocked, false);

    const stats = store.recordBlocked("ads.custom-example.org", 3);
    assert.equal(stats.totalBlocked, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("BrowserUserscriptsStore parses Tampermonkey metadata, matches URLs, and builds GM_* shim", () => {
  const dir = mkTempDir();
  try {
    const store = new BrowserUserscriptsStore(dir);
    assert.ok(store.list().length >= 4, "should include built-in starter scripts");

    const code = `// ==UserScript==
// @name         GitHub PR Helper
// @namespace    test.ns
// @version      2.1.0
// @match        https://github.com/*
// @exclude      https://github.com/settings/*
// @grant        GM_addStyle
// ==/UserScript==
GM_addStyle('body { opacity: 1; }');`;

    const meta = parseUserscriptMetadata(code);
    assert.equal(meta.name, "GitHub PR Helper");
    assert.equal(meta.version, "2.1.0");
    assert.equal(doesUserscriptMatchUrl(meta, "https://github.com/owner/repo/pull/1"), true);
    assert.equal(doesUserscriptMatchUrl(meta, "https://github.com/settings/profile"), false);
    assert.equal(doesUserscriptMatchUrl(meta, "https://example.com/"), false);

    const saved = store.upsert({ code, enabled: true });
    const payloads = store.getMatchingPayloads("https://github.com/owner/repo");
    assert.ok(payloads.some((p) => p.id === saved.id));
    const runtime = buildUserscriptRuntimePayload(saved);
    assert.ok(runtime.includes("GM_addStyle"));
    assert.ok(runtime.includes("GM_getValue"));
    assert.equal(store.remove(saved.id), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("BrowserPageWatchStore computes line diffs and tracks unread change history", () => {
  const dir = mkTempDir();
  try {
    const store = new BrowserPageWatchStore(dir);
    const w = store.create({
      url: "https://example.com/pricing",
      label: "Pricing",
      selector: ".price",
      initialText: "Pro Plan\n$20/mo",
    });
    const same = store.recordSnapshot(w.id, "Pro Plan\n$20/mo");
    assert.equal(same.changed, false);

    const changed = store.recordSnapshot(w.id, "Pro Plan\n$25/mo\nTeam Plan $49/mo");
    assert.equal(changed.changed, true);
    assert.equal(changed.watch.unreadChanges, 1);
    assert.ok(changed.event && changed.event.addedLines >= 2);
    assert.equal(computeWatchTextDiff("a\nb", "a\nb").changed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("BrowserArchiveStore persists snapshots in SQLite FTS5 and supports >=3 char FTS + 1-2 char LIKE fallback", () => {
  const dir = mkTempDir();
  const store = new BrowserArchiveStore(dir);
  try {
    const saved = store.saveSnapshot({
      url: "https://docs.example.com/architecture",
      title: "SQLite FTS5 Architecture Guide",
      markdown: "# Overview\nFast trigram full-text search for AI agents.",
      tags: ["sqlite", "ai"],
      highlight: { text: "Fast trigram full-text search", note: "Key takeaway" },
    });
    assert.equal(saved.highlights.length, 1);

    // >=3 char FTS5 trigram match
    const hitsFts = store.search("trigram");
    assert.equal(hitsFts.length, 1);
    assert.equal(hitsFts[0].id, saved.id);

    // 2-char LIKE fallback
    const hitsShort = store.search("AI");
    assert.equal(hitsShort.length, 1);

    assert.equal(store.remove(saved.id), true);
    assert.equal(store.list().length, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("BrowserNetworkMockStore matches mocks and generates cURL, TypeScript interfaces, and HAR 1.2", () => {
  const dir = mkTempDir();
  try {
    const store = new BrowserNetworkMockStore(dir);
    store.upsert({
      name: "Mock User API",
      urlPattern: "*/api/v1/user*",
      method: "GET",
      status: 200,
      responseBody: '{"id": 42, "name": "Alice", "roles": ["admin"]}',
    });
    const matched = store.match("https://app.example.com/api/v1/user?id=42", "GET");
    assert.ok(matched);
    assert.equal(matched.status, 200);
    assert.equal(store.match("https://app.example.com/api/v1/user", "POST"), null);

    const entry = {
      id: "n1",
      url: "https://app.example.com/api/v1/user",
      method: "POST",
      status: 200,
      durationMs: 35,
      requestHeaders: { "content-type": "application/json" },
      requestBody: '{"ping":true}',
      responseBody: '{"id":42,"name":"Alice","active":true,"tags":["a","b"]}',
      startedAt: Date.now(),
    };
    const curl = generateCurlFromEntry(entry);
    assert.ok(curl.includes("curl -X POST"));
    assert.ok(curl.includes("--data-raw"));

    const ts = generateTypeScriptFromJson(entry.responseBody, "UserResp");
    assert.ok(ts.includes("export interface UserResp"));
    assert.ok(ts.includes("id: number;"));
    assert.ok(ts.includes("tags: string[];"));

    const har = exportNetworkEntriesToHar([entry]) as { log: { version: string; entries: unknown[] } };
    assert.equal(har.log.version, "1.2");
    assert.equal(har.log.entries.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildMultiTabComparisonMatrix & Browser MCP JSON-RPC Server work end-to-end", async () => {
  const matrix = buildMultiTabComparisonMatrix(
    [
      { tabId: "t1", title: "Plan A", url: "https://a.example.com", text: "# Pricing\n$19/mo with 99.9% SLA" },
      { tabId: "t2", title: "Plan B", url: "https://b.example.com", text: "# Pricing\n$29/mo with 100GB storage" },
    ],
    "Compare plans",
  );
  assert.equal(matrix.rows.length, 2);
  assert.ok(matrix.markdownTable.includes("Plan A"));
  assert.ok(matrix.markdownTable.includes("Plan B"));

  const dir = mkTempDir();
  const archiveStore = new BrowserArchiveStore(dir);
  try {
    archiveStore.saveSnapshot({
      url: "https://mcp.example.com",
      title: "MCP Spec",
      markdown: "JSON-RPC 2.0 protocol for external agents",
    });
    const fakeHub = {
      isConnected: () => false,
    } as unknown as BuiltinBrowserHub;

    const initRes = await handleBrowserMcpRpc({ id: 1, method: "initialize" }, { builtinBrowserHub: fakeHub, archiveStore });
    assert.equal(initRes.jsonrpc, "2.0");

    const listRes = (await handleBrowserMcpRpc({ id: 2, method: "tools/list" }, { builtinBrowserHub: fakeHub, archiveStore })) as {
      result: { tools: unknown[] };
    };
    assert.equal(listRes.result.tools.length, BROWSER_MCP_TOOLS.length);

    const searchRes = (await handleBrowserMcpRpc(
      { id: 3, method: "tools/call", params: { name: "browser_search_archive", arguments: { query: "JSON-RPC" } } },
      { builtinBrowserHub: fakeHub, archiveStore },
    )) as { result: { content: Array<{ text: string }> } };
    assert.ok(searchRes.result.content[0].text.includes("MCP Spec"));
  } finally {
    archiveStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
