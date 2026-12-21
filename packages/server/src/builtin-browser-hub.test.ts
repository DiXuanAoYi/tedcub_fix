import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { BuiltinBrowserHub, classifyBuiltinBrowserActionTier } from "./builtin-browser-hub.js";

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
  assert.equal(classifyBuiltinBrowserActionTier("open"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("sleep_tab"), "interact");
  assert.equal(classifyBuiltinBrowserActionTier("eval_js"), "script");
});

test("BuiltinBrowserHub blocks interact/script actions in readonly rooms and records audit", async () => {
  const hub = new BuiltinBrowserHub({ dataDir: path.join(os.tmpdir(), "tedcub-bb-test") });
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

test("BuiltinBrowserHub enforces aiBlockedDomains on open and navigate", async () => {
  const hub = new BuiltinBrowserHub({ dataDir: path.join(os.tmpdir(), "tedcub-bb-test") });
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
