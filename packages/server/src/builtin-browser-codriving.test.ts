import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BuiltinBrowserHub,
  detectHighRiskBrowserBoundary,
} from "./builtin-browser-hub.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-codriving-"));
}

async function waitForNextCommand(hub: BuiltinBrowserHub, maxPolls = 5) {
  for (let i = 0; i < maxPolls; i += 1) {
    const cmd = await hub.waitForCommand(2000);
    if (cmd) return cmd;
  }
  return null;
}

describe("Semi-auto co-driving invariants: high-risk boundary & draft-state delivery", () => {
  it("detectHighRiskBrowserBoundary always hands off login, captcha, 2FA, and payment URLs on mutating actions", () => {
    const cases: Array<{ url: string; expected: string }> = [
      { url: "https://accounts.google.com/v3/signin", expected: "login" },
      { url: "https://github.com/login?return_to=%2F", expected: "login" },
      { url: "https://example.com/cdn-cgi/challenge-platform", expected: "captcha" },
      { url: "https://app.example.com/security/2fa/verify", expected: "2fa" },
      { url: "https://checkout.stripe.com/c/pay/cs_test_123", expected: "payment" },
    ];
    for (const c of cases) {
      for (const mode of ["semi-auto", "full-auto"] as const) {
        const res = detectHighRiskBrowserBoundary({
          action: "click",
          url: c.url,
          coDrivingMode: mode,
        });
        assert.equal(res.kind, "handoff", `expected handoff for ${c.url} in ${mode}`);
        assert.equal(res.reason, c.expected);
      }
      // Read actions remain allowed even on high-risk pages
      const readRes = detectHighRiskBrowserBoundary({
        action: "extract_content",
        url: c.url,
        coDrivingMode: "semi-auto",
      });
      assert.equal(readRes.kind, "allow");
    }
  });

  it("in semi-auto mode, type(submit=true) delivers draft-only without auto-submit and sets draft handoff", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      const executedScripts: string[] = [];
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-1",
        activeTabUrl: "https://example.com/compose",
        tabCount: 1,
      });

      // Fake renderer responder (loops past lock state-change notifications just like real long-poll)
      const pollPromise = waitForNextCommand(hub).then((cmd) => {
        if (cmd) {
          executedScripts.push(String(cmd.params.script || ""));
          hub.submitResult({ id: cmd.id, ok: true, data: { result: { ok: true, message: "draft ok" } } });
        }
      });

      const res = await hub.executeTool(
        { action: "type", tabId: "tab-1", selector: "textarea", text: "Hello draft", submit: true },
        { roomId: "room-1", roomName: "Writer" },
      );
      await pollPromise;

      assert.equal(res.ok, true);
      assert.match(res.text, /草稿/);
      assert.equal(executedScripts.length, 1);
      // Script must NOT trigger Enter/requestSubmit when downgraded to draft
      assert.ok(executedScripts[0].includes("if (false)"));
      assert.ok(executedScripts[0].includes("AI 草稿已填入"));

      const snap = hub.getControlSnapshot();
      assert.equal(snap.handoffs.length, 1);
      assert.equal(snap.handoffs[0].reason, "draft");
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("in semi-auto mode, click on high-impact submit/publish/delete target highlights without clicking", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      const executedScripts: string[] = [];
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-2",
        activeTabUrl: "https://example.com/posts/new",
        tabCount: 1,
      });

      const pollPromise = waitForNextCommand(hub).then((cmd) => {
        if (cmd) {
          executedScripts.push(String(cmd.params.script || ""));
          hub.submitResult({ id: cmd.id, ok: true, data: { result: { ok: true, message: "highlighted" } } });
        }
      });

      const res = await hub.executeTool(
        { action: "click", tabId: "tab-2", selector: "button[data-testid='publish-post']" },
        { roomId: "room-1", roomName: "Publisher" },
      );
      await pollPromise;

      assert.equal(res.ok, true);
      assert.match(res.text, /高亮/);
      assert.equal(executedScripts.length, 1);
      assert.ok(!executedScripts[0].includes("el.click()"), "must NEVER invoke el.click() on high-impact draft highlight");
      assert.ok(executedScripts[0].includes("AI 建议点击"));

      const snap = hub.getControlSnapshot();
      assert.equal(snap.handoffs[0]?.reason, "draft");
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks mutating click on payment page before sending any script to renderer", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-pay",
        activeTabUrl: "https://checkout.stripe.com/c/pay/cs_live_xyz",
        tabCount: 1,
      });

      const res = await hub.executeTool(
        { action: "click", tabId: "tab-pay", selector: "button.pay-now" },
        { roomId: "room-1", roomName: "Buyer" },
      );
      assert.equal(res.ok, false);
      assert.match(res.text, /支付|结算/);
      const snap = hub.getControlSnapshot();
      assert.equal(snap.handoffs[0]?.reason, "payment");
      assert.ok(snap.pausedTabIds.includes("tab-pay"));
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("DOM-side boundary check catches in-page redirect to login/payment even when cached tabUrl is stale", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      const executedScripts: string[] = [];
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-stale",
        activeTabUrl: "https://example.com/dashboard",
        tabCount: 1,
      });

      const pollPromise = waitForNextCommand(hub).then((cmd) => {
        if (cmd) {
          executedScripts.push(String(cmd.params.script || ""));
          // Simulate live DOM having redirected to Google OAuth sign-in
          hub.submitResult({
            id: cmd.id,
            ok: true,
            data: {
              result: {
                ok: false,
                blockedBoundary: "login",
                url: "https://accounts.google.com/v3/signin",
                message: "检测到账号登录/OAuth 授权页面，已自动交由人工在真实浏览器中完成登录。",
              },
            },
          });
        }
      });

      const res = await hub.executeTool(
        { action: "click", tabId: "tab-stale", ref: 5 },
        { roomId: "room-1", roomName: "Agent" },
      );
      await pollPromise;

      assert.equal(res.ok, false);
      assert.match(res.text, /登录/);
      assert.equal(executedScripts.length, 1);
      assert.ok(executedScripts[0].includes("__tcCheckHighRiskUrl()"));
      const snap = hub.getControlSnapshot();
      assert.equal(snap.handoffs[0]?.reason, "login");
      assert.ok(snap.pausedTabIds.includes("tab-stale"));
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("click({ ref }) in semi-auto mode inspects DOM target and converts draftBlocked into draft handoff", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      const executedScripts: string[] = [];
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-ref",
        activeTabUrl: "https://example.com/editor",
        tabCount: 1,
      });

      const pollPromise = waitForNextCommand(hub).then((cmd) => {
        if (cmd) {
          executedScripts.push(String(cmd.params.script || ""));
          hub.submitResult({
            id: cmd.id,
            ok: true,
            data: {
              result: {
                ok: true,
                draftBlocked: true,
                label: "发布文章",
                url: "https://example.com/editor",
                message: "检测到高影响交互目标（发布文章），半自动共驾已高亮目标元素，请人工确认后点击。",
              },
            },
          });
        }
      });

      const res = await hub.executeTool(
        { action: "click", tabId: "tab-ref", ref: 12 },
        { roomId: "room-1", roomName: "Writer" },
      );
      await pollPromise;

      assert.equal(res.ok, true);
      assert.match(res.text, /高亮/);
      assert.match(res.text, /发布文章/);
      assert.ok(executedScripts[0].includes("draftBlocked: true"));
      const snap = hub.getControlSnapshot();
      assert.equal(snap.handoffs[0]?.reason, "draft");
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("draft_type respects per-tab concurrency lock and does not bypass another room's active lock", async () => {
    const dir = makeTempDir();
    const hub = new BuiltinBrowserHub({ dataDir: dir });
    try {
      hub.recordClientHeartbeat({
        nativeEngine: true,
        activeTabId: "tab-lock",
        activeTabUrl: "https://example.com/form",
        tabCount: 1,
      });

      // Room A starts an in-flight extract_content that holds the tab lock
      const roomAPromise = hub.executeTool(
        { action: "extract_content", tabId: "tab-lock" },
        { roomId: "room-A", roomName: "ReaderA" },
      );
      const cmdA = await waitForNextCommand(hub);
      assert.ok(cmdA, "Room A command should be dispatched");

      // While Room A holds the lock, Room B attempts a draft_type (type with submit=true)
      const roomBRes = await hub.executeTool(
        { action: "type", tabId: "tab-lock", selector: "textarea", text: "race!", submit: true },
        { roomId: "room-B", roomName: "WriterB" },
      );
      assert.equal(roomBRes.ok, false);
      assert.match(roomBRes.text, /ReaderA|冲突/);

      // Finish Room A cleanly
      hub.submitResult({ id: cmdA.id, ok: true, data: { result: { url: "https://example.com/form", title: "Form", markdown: "ok", refs: [] } } });
      await roomAPromise;

      // Also verify coDrivingMode is exposed in control snapshot
      assert.equal(hub.getControlSnapshot().coDrivingMode, "semi-auto");
      hub.setCoDrivingMode("full-auto");
      assert.equal(hub.getControlSnapshot().coDrivingMode, "full-auto");
    } finally {
      hub.dispose();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
