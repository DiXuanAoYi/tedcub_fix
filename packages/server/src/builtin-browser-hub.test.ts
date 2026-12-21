import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { test } from "node:test";
import {
  BuiltinBrowserHub,
  buildClickScript,
  buildExtractMarkdownAndRefsScript,
  buildHoverScript,
  buildPressKeyScript,
  buildSelectOptionScript,
  buildTypeScript,
  buildUploadFileScript,
  classifyBuiltinBrowserActionTier,
} from "./builtin-browser-hub.js";

function withTempDataDir<T>(fn: (dataDir: string) => T | Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-bb-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error on Windows
      }
    });
}

test("classifyBuiltinBrowserActionTier separates read, interact, and script actions", () => {
  assert.equal(classifyBuiltinBrowserActionTier("status"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("tabs"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("extract_content"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("screenshot"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("get_logs"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("cookies_status"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("find_in_page"), "read");
  assert.equal(classifyBuiltinBrowserActionTier("click"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("type"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("hover"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("select_option"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("press_key"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("upload_file"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("open"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("sleep_tab"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("eval_js"), "script");
});

test("BuiltinBrowserHub blocks interact/script actions in readonly rooms and records audit", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    const clickRes = await hub.executeTool(
      { action: "click", selector: "#submit" },
      { roomId: "room-ro", roomPreset: "readonly" },
    );
    assert.equal(clickRes.ok, false);
    assert.match(clickRes.text, /只读观察/);

    const evalRes = await hub.executeTool(
      { action: "eval_js", script: "1+1" },
      { roomId: "room-ro", roomPreset: "readonly" },
    );
    assert.equal(evalRes.ok, false);

    const statusRes = await hub.executeTool(
      { action: "status" },
      { roomId: "room-ro", roomPreset: "readonly" },
    );
    assert.equal(statusRes.ok, true);

    const audit = hub.getAuditLog(10);
    assert.equal(audit.length, 3);
    assert.equal(audit[0].action, "status");
    assert.equal(audit[0].tier, "read");
    assert.equal(audit[0].blocked, undefined);
    assert.equal(audit[1].action, "eval_js");
    assert.equal(audit[1].tier, "script");
    assert.equal(audit[1].blocked, true);
    assert.equal(audit[2].action, "click");
    assert.equal(audit[2].tier, "interact");
    assert.equal(audit[2].blocked, true);

    hub.clearAuditLog();
    assert.equal(hub.getAuditLog(10).length, 0);
    hub.dispose();
  });
});

test("BuiltinBrowserHub enforces aiBlockedDomains on open and navigate", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    const saved = hub.setBlockedDomains(["https://Bank.Example.com:8443/login", "admin.internal"]);
    assert.deepEqual(saved, ["bank.example.com", "admin.internal"]);

    const openRes = await hub.executeTool({ action: "open", url: "https://secure.bank.example.com/transfer" });
    assert.equal(openRes.ok, false);
    assert.match(openRes.text, /黑名单/);

    const navRes = await hub.executeTool({ action: "navigate", url: "http://admin.internal/users" });
    assert.equal(navRes.ok, false);
    assert.match(navRes.text, /黑名单/);

    const audit = hub.getAuditLog(5);
    assert.equal(audit.length, 2);
    assert.equal(audit[0].blocked, true);
    assert.equal(audit[1].blocked, true);
    hub.dispose();
  });
});

test("BuiltinBrowserHub blocks mutating actions on paused tab and supports handoff resume", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    hub.recordClientHeartbeat({
      nativeEngine: true,
      activeTabId: "tab-1",
      activeTabUrl: "https://example.com",
      tabCount: 1,
    });
    assert.equal(hub.pauseTab("tab-1"), true);
    assert.deepEqual(hub.getControlSnapshot().pausedTabIds, ["tab-1"]);

    const clickRes = await hub.executeTool({ action: "click", tabId: "tab-1", selector: "#btn" });
    assert.equal(clickRes.ok, false);
    assert.match(clickRes.text, /接管|暂停/);

    const statusPoll = hub.waitForCommand(500);
    const statusPromise = hub.executeTool({ action: "status" });
    const statusCmd = await statusPoll;
    assert.ok(statusCmd);
    hub.submitResult({
      id: statusCmd.id,
      ok: true,
      data: [{ id: "tab-1", url: "https://example.com", title: "Example", active: true }],
    });
    const statusRes = await statusPromise;
    assert.equal(statusRes.ok, true);

    const waitPromise = hub.executeTool(
      { action: "request_handoff", tabId: "tab-1", reason: "login", wait: true, timeoutMs: 5000 },
      { roomId: "room-a", roomName: "Partner A" },
    );
    await new Promise((r) => setTimeout(r, 20));
    const snap = hub.getControlSnapshot();
    assert.equal(snap.handoffs.length, 1);
    assert.equal(snap.handoffs[0].reason, "login");
    assert.equal(hub.resumeTab("tab-1"), true);

    const handoffRes = await waitPromise;
    assert.equal(handoffRes.ok, true);
    assert.equal(hub.getControlSnapshot().pausedTabIds.length, 0);
    assert.equal(hub.getControlSnapshot().handoffs.length, 0);
    hub.dispose();
  });
});

test("BuiltinBrowserHub enforces aiBlockedDomains against current tab URL on eval_js and type", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    hub.setBlockedDomains(["bank.example.com"]);
    hub.recordClientHeartbeat({
      nativeEngine: true,
      activeTabId: "tab-bank",
      activeTabUrl: "https://online.bank.example.com/dashboard",
      tabCount: 1,
    });

    const evalRes = await hub.executeTool({ action: "eval_js", tabId: "tab-bank", script: "document.cookie" });
    assert.equal(evalRes.ok, false);
    assert.match(evalRes.text, /黑名单/);

    const typeRes = await hub.executeTool({ action: "type", tabId: "tab-bank", selector: "#pwd", text: "123" });
    assert.equal(typeRes.ok, false);
    assert.match(typeRes.text, /黑名单/);
    hub.dispose();
  });
});

test("BuiltinBrowserHub approval gate resolves deny in workspace mode", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir, approvalTimeoutMs: 5000 });
    hub.recordClientHeartbeat({
      nativeEngine: true,
      activeTabId: "tab-ws",
      activeTabUrl: "https://example.com/form",
      tabCount: 1,
    });

    const execPromise = hub.executeTool(
      { action: "eval_js", tabId: "tab-ws", script: "document.title" },
      { roomId: "room-ws", roomName: "Reviewer", roomPreset: "workspace" },
    );
    await new Promise((r) => setTimeout(r, 20));
    const snap = hub.getControlSnapshot();
    assert.equal(snap.approvals.length, 1);
    assert.equal(snap.approvals[0].tier, "script");
    assert.equal(hub.resolveApproval(snap.approvals[0].id, "deny"), true);

    const res = await execPromise;
    assert.equal(res.ok, false);
    assert.match(res.text, /未批准/);
    assert.equal(hub.getControlSnapshot().approvals.length, 0);
    hub.dispose();
  });
});

test("BuiltinBrowserHub persists audit log to disk across restarts", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub1 = new BuiltinBrowserHub({ dataDir });
    await hub1.executeTool({ action: "click", selector: "#x" }, { roomId: "r1", roomPreset: "readonly" });
    assert.equal(hub1.getAuditLog(10).length, 1);
    hub1.dispose();

    const hub2 = new BuiltinBrowserHub({ dataDir });
    const reloaded = hub2.getAuditLog(10);
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].action, "click");
    assert.equal(reloaded[0].blocked, true);

    hub2.clearAuditLog();
    hub2.dispose();

    const hub3 = new BuiltinBrowserHub({ dataDir });
    assert.equal(hub3.getAuditLog(10).length, 0);
    hub3.dispose();
  });
});

test("BuiltinBrowserHub prevents implicit cross-room takeover on owned tab", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    hub.recordClientHeartbeat({
      nativeEngine: true,
      activeTabId: "tab-owned",
      activeTabUrl: "https://example.com",
      tabCount: 1,
    });

    let stopBridge = false;
    const bridgeLoop = (async () => {
      while (!stopBridge) {
        const cmd = await hub.waitForCommand(1000);
        if (!cmd) continue;
        if (cmd.method === "ensureTab") {
          hub.submitResult({
            id: cmd.id,
            ok: true,
            data: { tabId: "tab-owned", url: "https://example.com/a" },
          });
        } else if (cmd.method === "execScript") {
          hub.submitResult({
            id: cmd.id,
            ok: true,
            data: { result: { url: "https://example.com/a", title: "Page A", readyState: "complete" } },
          });
        }
      }
    })();

    try {
      const navRes = await hub.executeTool(
        { action: "navigate", tabId: "tab-owned", url: "https://example.com/a" },
        { roomId: "room-a", roomName: "Partner A" },
      );
      assert.equal(navRes.ok, true);
      assert.deepEqual(hub.getControlSnapshot().tabOwners["tab-owned"], {
        roomId: "room-a",
        roomName: "Partner A",
      });

      const hijacked = await hub.executeTool(
        { action: "click", selector: "#submit" },
        { roomId: "room-b", roomName: "Partner B" },
      );
      assert.equal(hijacked.ok, false);
      assert.match(hijacked.text, /归属|互踩/);

      assert.equal(hub.releaseTabOwner("tab-owned"), true);
      assert.equal(hub.getControlSnapshot().tabOwners["tab-owned"], undefined);
    } finally {
      stopBridge = true;
      hub.dispose();
      await bridgeLoop;
    }
  });
});

test("interaction scripts include highlighter and compile cleanly", () => {
  const scripts = [
    buildExtractMarkdownAndRefsScript(12_000, 120),
    buildClickScript({ ref: 3 }),
    buildTypeScript({ ref: 4, text: "hello", submit: true }),
    buildHoverScript({ ref: 5 }),
    buildSelectOptionScript({ ref: 6, value: "opt-a" }),
    buildPressKeyScript({ ref: 7, key: "Control+a" }),
    buildUploadFileScript({
      ref: 8,
      files: [{ name: "demo.txt", mimeType: "text/plain", base64: Buffer.from("hi").toString("base64"), size: 2 }],
    }),
  ];

  for (const script of scripts) {
    assert.doesNotThrow(() => new vm.Script(script));
  }

  for (const script of scripts.slice(1)) {
    assert.match(script, /__tedcubHighlight/);
  }

  assert.match(scripts[0], /shadowRoot/);
  assert.match(scripts[0], /contentDocument/);
  assert.match(scripts[0], /maxRefs\s*=\s*120|120/);
});

test("upload_file enforces path safety and encodes file payload", async () => {
  await withTempDataDir(async (dataDir) => {
    const hub = new BuiltinBrowserHub({ dataDir });
    const sampleFile = path.join(dataDir, "note.txt");
    fs.writeFileSync(sampleFile, "tedcub-upload-check", "utf8");
    const envLike = path.join(dataDir, ".env.local");
    fs.writeFileSync(envLike, "DUMMY=1", "utf8");

    hub.recordClientHeartbeat({
      nativeEngine: true,
      activeTabId: "tab-up",
      activeTabUrl: "https://example.com/upload",
      tabCount: 1,
    });

    let stopBridge = false;
    const seenScripts: string[] = [];
    const bridgeLoop = (async () => {
      while (!stopBridge) {
        const cmd = await hub.waitForCommand(200);
        if (!cmd) continue;
        if (cmd.method === "execScript") {
          seenScripts.push(String(cmd.params.script || ""));
          hub.submitResult({ id: cmd.id, ok: true, data: { result: { ok: true, message: "ok" } } });
        } else {
          hub.submitResult({ id: cmd.id, ok: true, data: {} });
        }
      }
    })();

    try {
      const rel = await hub.executeTool({ action: "upload_file", tabId: "tab-up", selector: "input[type=file]", filePath: "relative/note.txt" });
      assert.equal(rel.ok, false);
      assert.match(rel.text, /绝对路径/);

      const sens = await hub.executeTool({ action: "upload_file", tabId: "tab-up", selector: "input[type=file]", filePath: envLike });
      assert.equal(sens.ok, false);
      assert.match(sens.text, /安全限制/);

      const missingKey = await hub.executeTool({ action: "press_key", tabId: "tab-up" });
      assert.equal(missingKey.ok, false);
      assert.match(missingKey.text, /key 参数/);

      const okUp = await hub.executeTool({ action: "upload_file", tabId: "tab-up", selector: "input[type=file]", filePath: sampleFile });
      assert.equal(okUp.ok, true);

      const okHover = await hub.executeTool({ action: "hover", tabId: "tab-up", ref: 2 });
      assert.equal(okHover.ok, true);

      const okSelect = await hub.executeTool({ action: "select_option", tabId: "tab-up", ref: 3, value: "zh" });
      assert.equal(okSelect.ok, true);

      const okKey = await hub.executeTool({ action: "press_key", tabId: "tab-up", key: "Enter" });
      assert.equal(okKey.ok, true);

      const expectedB64 = Buffer.from("tedcub-upload-check", "utf8").toString("base64");
      assert.ok(seenScripts.some((s) => s.includes(expectedB64) && s.includes("note.txt")));
      assert.equal(seenScripts.length, 4);
    } finally {
      stopBridge = true;
      hub.dispose();
      await bridgeLoop;
    }
  });
});
