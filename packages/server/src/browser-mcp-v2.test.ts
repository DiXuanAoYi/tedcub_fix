import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  BROWSER_MCP_TOOLS,
  callBrowserTool,
  getBrowserMcpSecurityState,
  handleBrowserMcpRpc,
  updateBrowserMcpSecurityState,
} from "./browser-mcp-server.js";
import { BrowserPageWatchStore } from "./browser-page-watch.js";
import { BuiltinBrowserHub } from "./builtin-browser-hub.js";
import { BrowserArchiveStore } from "./browser-archive-store.js";

test("NS-1 & NS-2: MCP exposes 19 tools, enforces read-only & Bearer token security, and tracks external clients", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-mcp-v2-"));
  const hub = new BuiltinBrowserHub({ dataDir: tmpDir });
  const archive = new BrowserArchiveStore(tmpDir);

  try {
    const listRes = await handleBrowserMcpRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { builtinBrowserHub: hub, archiveStore: archive });
    const tools = ((listRes.result as { tools?: unknown[] })?.tools ?? []) as Array<{ name: string }>;
    assert.equal(tools.length, BROWSER_MCP_TOOLS.length);
    assert.ok(tools.length >= 18);
    assert.ok(tools.some((t) => t.name === "browser_upload_file"));
    assert.ok(tools.some((t) => t.name === "browser_a11y_snapshot"));
    assert.ok(tools.some((t) => t.name === "browser_list_profiles"));

    // Read-only mode blocks mutating tools but allows read tools
    updateBrowserMcpSecurityState({ readOnly: true, requireToken: false });
    const blocked = await callBrowserTool("browser_upload_file", { files: ["C:/a.txt"] }, { builtinBrowserHub: hub, archiveStore: archive }, { clientName: "claude-code" });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.statusCode, 403);

    const profilesRes = await callBrowserTool("browser_list_profiles", {}, { builtinBrowserHub: hub, archiveStore: archive }, { clientName: "claude-code" });
    assert.equal(profilesRes.ok, true);
    assert.ok(hub.getActiveExternalClients().some((c) => c.clientName === "claude-code"));

    // Bearer token guard
    const sec = updateBrowserMcpSecurityState({ readOnly: false, requireToken: true });
    const unauth = await callBrowserTool("browser_list_profiles", {}, { builtinBrowserHub: hub, archiveStore: archive }, { bearerToken: "Bearer wrong" });
    assert.equal(unauth.ok, false);
    assert.equal(unauth.statusCode, 401);

    const authed = await callBrowserTool(
      "browser_list_profiles",
      {},
      { builtinBrowserHub: hub, archiveStore: archive },
      { bearerToken: `Bearer ${sec.token}`, clientName: "codex-cli" },
    );
    assert.equal(authed.ok, true);
    assert.equal(getBrowserMcpSecurityState().requireToken, true);
  } finally {
    updateBrowserMcpSecurityState({ readOnly: false, requireToken: false });
    hub.dispose();
    archive.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("NS-4: BrowserPageWatchStore persists Watch × SOP trigger fields and counts executions", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-watch-v2-"));
  try {
    const store = new BrowserPageWatchStore(tmpDir);
    const created = store.create({
      url: "https://example.com/pricing",
      label: "Pricing Watch",
      initialText: "Pro plan: $20/mo",
      triggerSopId: "sop-price-alert",
      triggerRoomId: "room-ops",
      triggerPrompt: "Analyze the pricing change",
    });
    assert.equal(created.triggerSopId, "sop-price-alert");
    assert.equal(created.triggerRoomId, "room-ops");

    const diff = store.recordSnapshot(created.id, "Pro plan: $25/mo");
    assert.equal(diff.changed, true);

    const afterTrig = store.recordTriggerExecution(created.id);
    assert.equal(afterTrig?.triggerCount, 1);
    assert.ok(typeof afterTrig?.lastTriggeredAt === "number");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
