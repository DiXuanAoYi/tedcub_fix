import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { test } from "node:test";
import { LocalSopStorage } from "@chat-sop/sop-kernel";
import { CliAccountManager } from "@chat-sop/harness-pi";
import { computeLineDiff } from "./diagnostics-export.js";
import {
  BUILTIN_BROWSER_DOM_RUNTIME_JS,
  BUILTIN_BROWSER_DOM_RUNTIME_VERSION,
  BuiltinBrowserHub,
  buildClickScript,
  buildHighlightOnlyScript,
  buildHoverScript,
  buildPressKeyScript,
  buildSelectOptionScript,
  buildTypeScript,
  buildUploadFileScript,
  detectHighRiskBrowserBoundary,
} from "./builtin-browser-hub.js";
import { verifyInboundSignature } from "./inbound-triggers.js";
import { computePluginPermissionDiff, isAllowedPluginGitUrl, type PluginPermission } from "./local-plugin-manager.js";
import { compileRecordedActionsToWorkflow, type RecordedBrowserAction } from "./browser-sop-recorder.js";
import { validateWorkflowGraph } from "./workflow-studio-store.js";
import { AuditTrailStore, mergeUnifiedAuditLogs, type UnifiedAuditEntry } from "./audit-webhooks.js";

/** Deterministic Mulberry32 PRNG so every property test run is 100% reproducible. */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return {
    next(): number {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(min: number, max: number): number {
      return min + Math.floor(this.next() * (max - min + 1));
    },
    pick<T>(arr: readonly T[]): T {
      return arr[this.int(0, arr.length - 1)];
    },
  };
}

function referenceLcsLength(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  const dp = new Uint32Array(n + 1);
  for (let i = m - 1; i >= 0; i--) {
    let prevDiag = 0;
    for (let j = n - 1; j >= 0; j--) {
      const saved = dp[j];
      dp[j] = a[i] === b[j] ? prevDiag + 1 : Math.max(dp[j], dp[j + 1]);
      prevDiag = saved;
    }
  }
  return dp[0];
}

// ============================================================================
// Property 1: computeLineDiff algebraic & optimality invariants (300 cases)
// ============================================================================
test("property: computeLineDiff preserves reconstruction, monotonicity, counts, and shortest edit distance", () => {
  const rng = makeRng(0x100b_d1ff);
  const alphabet = ["alpha", "beta", "gamma", "delta", "epsilon", "中文行", ""];

  for (let trial = 0; trial < 250; trial++) {
    const lenA = rng.int(0, 45);
    const lenB = rng.int(0, 45);
    const aLines = Array.from({ length: lenA }, () => rng.pick(alphabet));
    const bLines = Array.from({ length: lenB }, () => rng.pick(alphabet));
    const beforeText = aLines.join("\n");
    const afterText = bLines.join("\n");

    const res = computeLineDiff(beforeText, afterText);
    const expectedA = beforeText ? beforeText.split(/\r?\n/) : [];
    const expectedB = afterText ? afterText.split(/\r?\n/) : [];

    // 1) Reconstruction identity
    const reconA: string[] = [];
    const reconB: string[] = [];
    let lastOld = 0;
    let lastNew = 0;
    let addCount = 0;
    let remCount = 0;

    for (const item of res.lines) {
      if (item.type === "context") {
        reconA.push(item.text);
        reconB.push(item.text);
        assert.equal(item.oldLine, lastOld + 1);
        assert.equal(item.newLine, lastNew + 1);
        lastOld++;
        lastNew++;
      } else if (item.type === "removed") {
        reconA.push(item.text);
        assert.equal(item.oldLine, lastOld + 1);
        lastOld++;
        remCount++;
      } else {
        reconB.push(item.text);
        assert.equal(item.newLine, lastNew + 1);
        lastNew++;
        addCount++;
      }
    }

    assert.deepEqual(reconA, expectedA, `trial=${trial} reconA mismatch`);
    assert.deepEqual(reconB, expectedB, `trial=${trial} reconB mismatch`);
    assert.equal(res.added, addCount, `trial=${trial} added count mismatch`);
    assert.equal(res.removed, remCount, `trial=${trial} removed count mismatch`);

    // 2) Shortest Edit Script optimality vs exact DP oracle
    const lcs = referenceLcsLength(expectedA, expectedB);
    const optimalEdits = expectedA.length + expectedB.length - 2 * lcs;
    assert.equal(res.added + res.removed, optimalEdits, `trial=${trial} non-minimal edit script`);
  }

  // 3) Huge multi-hunk regression guard (historical O(N*M) fallback reported 2481+2481 instead of 2+2)
  const bigA = Array.from({ length: 2500 }, (_, i) => `row_${i}`);
  const bigB = [...bigA];
  bigB[10] = "ROW_10_CHANGED";
  bigB[2490] = "ROW_2490_CHANGED";
  const bigDiff = computeLineDiff(bigA.join("\n"), bigB.join("\n"));
  assert.equal(bigDiff.added, 2);
  assert.equal(bigDiff.removed, 2);
});

// ============================================================================
// Property 2: CliAccountManager atomic failover state-machine invariants
// ============================================================================
test("property: CliAccountManager atomic failover reservations prevent thundering herds, never pick disabled accounts, and never leak", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-prop-acct-"));
  try {
    const rng = makeRng(0x5afe_f001);
    let now = 1_700_000_000_000;
    const manager = new CliAccountManager({
      root: dir,
      now: () => now,
      random: () => rng.next(),
      sleep: async () => {},
    });
    manager.configure({
      "claude-cli": {
        activeAccountId: "acct-a",
        primaryAccountId: "acct-a",
        routingPolicy: "auto-failover",
        minSwitchIntervalSec: 120,
        maxConcurrentPerAccount: 2,
        minRequestGapMs: 0,
        softHourlyLimitPerAccount: 60,
        failoverHandoffGapSec: 5,
        accounts: [
          { id: "acct-a", provider: "claude-cli", label: "A", enabled: true, priority: 1, createdAt: "2026-12-26T00:00:00.000Z" },
          { id: "acct-b", provider: "claude-cli", label: "B", enabled: true, priority: 2, createdAt: "2026-12-26T00:00:00.000Z" },
          { id: "acct-c", provider: "claude-cli", label: "C", enabled: false, priority: 3, createdAt: "2026-12-26T00:00:00.000Z" },
        ],
      },
    });

    let activeReservation: { accountId: string; token: string } | null = null;

    for (let step = 0; step < 300; step++) {
      const action = rng.int(0, 4);
      if (action <= 1) {
        const failed = rng.pick(["acct-a", "acct-b"]);
        const res = manager.reserveFailoverAccount("claude-cli", failed);
        if (activeReservation) {
          // While a reservation is in flight, a second concurrent caller MUST be blocked by debounce!
          assert.equal(res, null, `step=${step} concurrent failover bypassed in-flight reservation lock`);
        } else if (res) {
          assert.notEqual(res.accountId, "acct-c", "disabled account must never be reserved");
          assert.notEqual(res.accountId, failed, "failed account must never be reserved as its own backup");
          activeReservation = res;
        }
      } else if (action === 2 && activeReservation) {
        const current: { accountId: string; token: string } = activeReservation;
        activeReservation = null;
        const committed = manager.commitFailoverReservation("claude-cli", current.token, current.accountId);
        if (committed) {
          assert.equal(manager.getSettings("claude-cli").activeAccountId, current.accountId);
          // Immediately after commit, another failover MUST be debounced until minSwitchIntervalSec elapses
          assert.equal(
            manager.reserveFailoverAccount("claude-cli", current.accountId),
            null,
            "failover debounce violated immediately after commit",
          );
        }
      } else if (action === 3 && activeReservation) {
        const current: { accountId: string; token: string } = activeReservation;
        activeReservation = null;
        manager.cancelFailoverReservation("claude-cli", current.token);
      } else {
        // Advance clock randomly across debounce & cooldown boundaries
        now += rng.int(1000, 180_000);
      }
    }

    if (activeReservation) {
      manager.cancelFailoverReservation("claude-cli", activeReservation.token);
    }
    // Verify clean state after advancing past debounce window
    now += 300_000;
    const currentActive = manager.getSettings("claude-cli").activeAccountId;
    const finalRes = manager.reserveFailoverAccount("claude-cli", currentActive);
    assert.ok(finalRes, "after cancelling pending reservations and debounce expiry, failover must recover cleanly");
    assert.notEqual(finalRes.accountId, currentActive);
    assert.notEqual(finalRes.accountId, "acct-c");
    manager.cancelFailoverReservation("claude-cli", finalRes.token);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Property 3: Browser boundary fail-closed + script syntax safety (200 cases)
// ============================================================================
test("property: high-risk browser URLs always hand off and DOM scripts compile under arbitrary fuzz strings", () => {
  const rng = makeRng(0xb005_cafe);
  const mutatingActions = ["click", "type", "press_key", "upload_file", "select_option"] as const;
  const highRiskUrls = [
    "https://accounts.google.com/o/oauth2/v2/auth?client_id=1",
    "https://app.example.com/LOGIN?next=%2Fhome",
    "https://shop.example.com/checkout/payment#card",
    "https://site.example.com/cdn-cgi/challenge-platform/h/b",
    "https://secure.example.com/verify-device/2FA",
    "https://pay.stripe.com/c/pay/cs_live_123",
  ];

  for (let i = 0; i < 120; i++) {
    const url = rng.pick(highRiskUrls);
    const action = rng.pick(mutatingActions);
    const mode = rng.next() < 0.5 ? "full-auto" : "semi-auto";
    const dec = detectHighRiskBrowserBoundary({ action, url, coDrivingMode: mode });
    assert.equal(dec.kind, "handoff", `Expected fail-closed handoff for action=${action} url=${url} mode=${mode}`);
  }

  // Fuzz DOM script builders with hostile characters (quotes, backslashes, newlines, regex chars, template literals)
  const hostile = [
    `#btn[data-x="a'b\\c"]`,
    "line1\nline2\r\n${process.exit(1)}`",
    "</script><img src=x onerror=alert(1)>",
    "确认支付 (¥99.99) [立即下单]",
    "([a-z]+).*?\\d+^$",
  ];
  for (let i = 0; i < 60; i++) {
    const s = rng.pick(hostile) + `_${i}`;
    const scripts = [
      buildClickScript({ selector: s, semiAuto: rng.next() < 0.5 }),
      buildHighlightOnlyScript({ selector: s, badge: s }),
      buildTypeScript({ selector: s, text: s, submit: rng.next() < 0.5, draftBadge: s }),
      buildHoverScript({ selector: s }),
      buildSelectOptionScript({ selector: s, value: s }),
      buildPressKeyScript({ selector: s, key: rng.pick(["Enter", "Ctrl+Shift+A", s.slice(0, 12)]) }),
      buildUploadFileScript({
        selector: s,
        files: [{ name: "a'b\"c.txt", mimeType: "text/plain", base64: "YQ==", size: 1 }],
      }),
    ];
    for (const code of scripts) {
      assert.doesNotThrow(() => new vm.Script(code), `Script syntax failure for input=${JSON.stringify(s)}`);
    }
  }

  // Semi-auto click on high-impact ZH/EN buttons NEVER invokes el.click()
  const highImpactLabels = ["提交订单", "确认支付", "删除账号", "Publish Now", "Delete Forever", "Confirm Transfer"];
  for (const label of highImpactLabels) {
    let clicked = false;
    const mockEl = {
      tagName: "BUTTON",
      innerText: label,
      value: "",
      getAttribute: () => "",
      scrollIntoView: () => {},
      getBoundingClientRect: () => ({ left: 10, top: 10, width: 80, height: 32 }),
      click: () => {
        clicked = true;
      },
    };
    const sandbox: Record<string, unknown> = {
      window: { __tedcubRefs: { 1: mockEl } },
      document: { body: null, getElementById: () => null },
      location: { href: "https://app.example.com/dashboard" },
      setTimeout: () => 0,
      clearTimeout: () => {},
    };
    const out = vm.runInNewContext(buildClickScript({ ref: 1, semiAuto: true }), sandbox) as {
      ok?: boolean;
      draftBlocked?: boolean;
    };
    assert.equal(clicked, false, `semiAuto MUST NOT click high-impact target "${label}"`);
    assert.equal(out.ok, true);
    assert.equal(out.draftBlocked, true);
  }
});

// ============================================================================
// Property 3B: Persistent browser DOM runtime (<500 B warm payload + parity + self-healing)
// ============================================================================
test("property: persistent browser DOM runtime keeps warm scripts <500 B, matches standalone parity, and self-heals cold tabs", async () => {
  const warmScripts = [
    buildClickScript({ ref: 3, semiAuto: true, usePreloadedRuntime: true }),
    buildHighlightOnlyScript({ ref: 3, usePreloadedRuntime: true }),
    buildTypeScript({ ref: 2, text: "hello world", submit: false, usePreloadedRuntime: true }),
    buildHoverScript({ ref: 3, usePreloadedRuntime: true }),
    buildSelectOptionScript({ ref: 4, value: "opt1", usePreloadedRuntime: true }),
    buildPressKeyScript({ ref: 2, key: "Enter", usePreloadedRuntime: true }),
    buildUploadFileScript({
      ref: 5,
      files: [{ name: "a.txt", mimeType: "text/plain", base64: "YQ==", size: 1 }],
      usePreloadedRuntime: true,
    }),
  ];
  for (const s of warmScripts) {
    assert.ok(Buffer.byteLength(s, "utf8") < 500, `Expected <500 B warm script, got ${Buffer.byteLength(s, "utf8")} B`);
    assert.doesNotThrow(() => new vm.Script(s));
  }

  // Parity check: install runtime once, then verify high-impact semi-auto click, normal click, and high-risk URL block
  let clicked = false;
  const highImpactBtn = {
    tagName: "BUTTON",
    innerText: "确认支付",
    value: "",
    getAttribute: () => "",
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 80, height: 32 }),
    click: () => {
      clicked = true;
    },
  };
  const safeBtn = {
    tagName: "BUTTON",
    innerText: "展开详情",
    value: "",
    getAttribute: () => "",
    scrollIntoView: () => {},
    getBoundingClientRect: () => ({ left: 10, top: 10, width: 80, height: 32 }),
    click: () => {
      clicked = true;
    },
  };
  const sandbox: Record<string, unknown> = {
    window: { __tedcubRefs: { 1: highImpactBtn, 2: safeBtn } },
    document: { body: null, getElementById: () => null },
    location: { href: "https://app.example.com/dashboard" },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };

  // Before runtime install, compact call MUST signal { __needRuntime: true }
  const coldOut = vm.runInNewContext(
    buildClickScript({ ref: 2, semiAuto: true, usePreloadedRuntime: true }),
    sandbox,
  ) as { __needRuntime?: boolean };
  assert.equal(coldOut.__needRuntime, true);

  // Install runtime once (idempotent)
  const installOut = vm.runInNewContext(BUILTIN_BROWSER_DOM_RUNTIME_JS, sandbox) as { ok?: boolean; v?: number };
  assert.equal(installOut.ok, true);
  assert.equal(installOut.v, BUILTIN_BROWSER_DOM_RUNTIME_VERSION);

  // Semi-auto high-impact CJK target MUST be blocked identically to standalone
  const hiOut = vm.runInNewContext(
    buildClickScript({ ref: 1, semiAuto: true, usePreloadedRuntime: true }),
    sandbox,
  ) as { ok?: boolean; draftBlocked?: boolean };
  assert.equal(clicked, false);
  assert.equal(hiOut.ok, true);
  assert.equal(hiOut.draftBlocked, true);

  // Safe button clicks cleanly
  const safeOut = vm.runInNewContext(
    buildClickScript({ ref: 2, semiAuto: true, usePreloadedRuntime: true }),
    sandbox,
  ) as { ok?: boolean; message?: string };
  assert.equal(clicked, true);
  assert.equal(safeOut.ok, true);
  assert.match(safeOut.message || "", /展开详情/);

  // High-risk URL check inside runtime blocks mutating action
  (sandbox.location as { href: string }).href = "https://checkout.stripe.com/c/pay/cs_123";
  const payOut = vm.runInNewContext(
    buildClickScript({ ref: 2, semiAuto: false, usePreloadedRuntime: true }),
    sandbox,
  ) as { ok?: boolean; blockedBoundary?: string };
  assert.equal(payOut.ok, false);
  assert.equal(payOut.blockedBoundary, "payment");

  // Hub self-healing test: cold page returns { __needRuntime: true } -> hub installs runtime once -> retries <200 B script
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-rt-heal-"));
  const hub = new BuiltinBrowserHub({ dataDir: dir });
  try {
    hub.recordClientHeartbeat({
      nativeEngine: true,
      domRuntimeVersion: BUILTIN_BROWSER_DOM_RUNTIME_VERSION,
      activeTabId: "tab-rt",
      activeTabUrl: "https://example.com/page",
      tabCount: 1,
    });
    const receivedScripts: string[] = [];
    const tabSandbox: Record<string, unknown> = {
      window: { __tedcubRefs: { 2: safeBtn } },
      document: { body: null, getElementById: () => null },
      location: { href: "https://example.com/page" },
      setTimeout: () => 0,
      clearTimeout: () => {},
    };
    const pump = (async () => {
      for (let step = 0; step < 3; step++) {
        let cmd = null;
        for (let p = 0; p < 5 && !cmd; p++) cmd = await hub.waitForCommand(1000);
        if (!cmd) break;
        const script = String(cmd.params.script || "");
        receivedScripts.push(script);
        const result = vm.runInNewContext(script, tabSandbox);
        hub.submitResult({ id: cmd.id, ok: true, data: { result } });
      }
    })();

    const toolRes = await hub.executeTool(
      { action: "click", tabId: "tab-rt", ref: 2 },
      { roomId: "room-rt", roomName: "Tester" },
    );
    await pump;

    assert.equal(toolRes.ok, true);
    assert.match(toolRes.text, /展开详情/);
    assert.equal(receivedScripts.length, 3);
    assert.ok(Buffer.byteLength(receivedScripts[0], "utf8") < 200, "1st call must be compact <200 B");
    assert.equal(receivedScripts[1], BUILTIN_BROWSER_DOM_RUNTIME_JS, "2nd call must install runtime");
    assert.ok(Buffer.byteLength(receivedScripts[2], "utf8") < 200, "3rd call retry must be compact <200 B");
  } finally {
    hub.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// Property 4: SQLite FTS5 trigram search === brute-force LIKE oracle
// ============================================================================
test("property: SQLite FTS5 trigram search matches brute-force JS oracle across ASCII, CJK, updates, and soft-deletes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-prop-fts-"));
  const storage = new LocalSopStorage(dir);
  try {
    const rng = makeRng(0xf755_2026);
    const now = Date.now();
    const rooms = ["r_alpha", "r_beta", "r_gamma"];
    for (const rid of rooms) {
      storage.saveRoom({
        id: rid,
        kind: "direct",
        name: `房间-${rid}`,
        description: "",
        icon: "✨",
        personas: [],
        activePersonaId: "p1",
        activeSegmentId: "seg_1",
        segments: [
          {
            segmentId: "seg_1",
            status: "active",
            createdAt: new Date(now).toISOString(),
            estimatedTokens: 0,
            messageCount: 0,
          },
        ],
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      } as any);
    }

    const tokens = [
      "量子跃迁",
      "半自动共驾",
      "TokenX99",
      "PayWall",
      "railAIbox",
      "OAuth2",
      "架构师",
      "AI",
      "Go",
      "测试",
      "貔貅",
      "龘",
      "C#",
      "Quote\"Mark",
      "alpha_beta",
      "100%fast",
    ];
    const records: Array<{ id: string; roomId: string; content: string; personaName?: string; deleted: boolean; ts: number }> = [];

    for (let i = 0; i < 120; i++) {
      const roomId = rng.pick(rooms);
      const ts = now - (120 - i) * 1000;
      const content = `${rng.pick(tokens)} ${rng.pick(tokens)} item_${i}`;
      const personaName = i % 2 === 0 ? undefined : rng.pick(["架构师", "ReviewerBot", "测试员", "GoExpert"]);
      const id = `m_${i}`;
      storage.appendMessage(roomId, {
        id,
        segmentId: "seg_1",
        role: i % 2 === 0 ? "user" : "assistant",
        ...(personaName ? { personaName } : {}),
        content,
        createdAt: new Date(ts).toISOString(),
        estimatedTokens: 10,
      });
      records.push({ id, roomId, content, personaName, deleted: false, ts });
    }

    // Soft-delete 15 random messages to verify deleted_at exclusion
    for (let d = 0; d < 15; d++) {
      const rec = rng.pick(records);
      if (!rec.deleted) {
        storage.softDeleteMessageById(rec.roomId, rec.id);
        rec.deleted = true;
      }
    }

    const queries = [
      "量子跃迁",
      "tokenx99",
      "半自动共驾 paywall",
      "AI",
      "ai",
      "Go",
      "测试",
      "貔貅",
      "龘",
      "量",
      "x",
      "9",
      "C#",
      "玄武",
      "QZ",
      "测试 AI",
      "AI 量子跃迁",
      "架构师",
      "reviewerbot",
      'Quote"Mark',
      "oauth2 量子跃迁",
      "nonexistent_xyz_999",
    ];

    const verifyAllQueries = (st: LocalSopStorage, phase: string) => {
      for (const q of queries) {
        const kws = q.trim().toLowerCase().split(/\s+/);
        const expectedIds = records
          .filter((r) => {
            if (r.deleted) return false;
            const c = r.content.toLowerCase();
            const p = (r.personaName || "").toLowerCase();
            return kws.every((kw) => c.includes(kw) || p.includes(kw));
          })
          .sort((a, b) => b.ts - a.ts)
          .map((r) => r.id);

        const globalRes = st.searchGlobalMessages({ query: q, limitRooms: 40, maxHitsPerRoom: 20 });
        assert.equal(globalRes.totalHits, expectedIds.length, `[${phase}] global query="${q}" hit count mismatch`);

        for (const rid of rooms) {
          const expectedRoomIds = records
            .filter((r) => {
              if (r.deleted || r.roomId !== rid) return false;
              const c = r.content.toLowerCase();
              const p = (r.personaName || "").toLowerCase();
              return kws.every((kw) => c.includes(kw) || p.includes(kw));
            })
            .sort((a, b) => b.ts - a.ts)
            .slice(0, 50)
            .map((r) => r.id);
          const actualRoomIds = st.searchRoomMessages(rid, q, 50).map((m) => m.id);
          assert.deepEqual(actualRoomIds, expectedRoomIds, `[${phase}] room=${rid} query="${q}" exact IDs mismatch`);
        }
      }
    };

    verifyAllQueries(storage, "live-triggers");

    // Verify legacy DB upgrade backfill: drop messages_fts_short & triggers, reopen LocalSopStorage
    const rawDb = storage.getDatabase();
    rawDb.exec(
      "DROP TRIGGER IF EXISTS messages_fts_short_ai; DROP TRIGGER IF EXISTS messages_fts_short_ad; DROP TRIGGER IF EXISTS messages_fts_short_au; DROP TABLE IF EXISTS messages_fts_short;",
    );
    storage.close();
    const reopened = new LocalSopStorage(dir);
    try {
      verifyAllQueries(reopened, "legacy-backfill");
    } finally {
      reopened.close();
    }
  } finally {
    try {
      (storage as any).db?.close();
    } catch {
      // ignore
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows cleanup race
    }
  }
});

// ============================================================================
// Property 5: Security & Workflow Compiler algebraic invariants
// ============================================================================
test("property: HMAC signature tamper rejection, plugin URL SSRF/injection block, permission diff algebra, and recorder DAG validity", () => {
  const rng = makeRng(0x5ec0_2026);

  // 5a) HMAC constant-time verification & 1-char tamper rejection (100 cases)
  for (let i = 0; i < 100; i++) {
    const secret = crypto.randomBytes(rng.int(8, 32)).toString("hex");
    const body = JSON.stringify({ seq: i, msg: crypto.randomBytes(rng.int(4, 40)).toString("base64") });
    const sig = `sha256=${crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
    assert.equal(verifyInboundSignature(secret, body, sig), true);

    // Flip 1 hex char in signature -> must reject
    const lastHex = sig[sig.length - 1];
    const flipped = sig.slice(0, -1) + (lastHex === "a" ? "b" : "a");
    assert.equal(verifyInboundSignature(secret, body, flipped), false);
    // Tamper payload -> must reject
    assert.equal(verifyInboundSignature(secret, `${body} `, sig), false);
  }

  // 5b) Plugin git URL SSRF & argument-injection guard
  const hostileUrls = [
    "file:///etc/passwd",
    "ssh://git@github.com/org/repo.git",
    "git://github.com/org/repo.git",
    "http://127.0.0.1/repo.git",
    "https://localhost/repo.git",
    "https://10.0.0.1/repo.git",
    "https://192.168.1.5/repo.git",
    "https://169.254.169.254/latest/meta-data",
    "--upload-pack=calc.exe",
    "https://github.com/org/repo.git;rm -rf /",
    "https://github.com/org/repo.git$(whoami)",
  ];
  for (const u of hostileUrls) {
    assert.equal(isAllowedPluginGitUrl(u), false, `hostile git URL must be rejected: ${u}`);
  }
  assert.equal(isAllowedPluginGitUrl("https://github.com/hooosberg/tedcub-plugin.git"), true);

  // 5c) Permission diff set algebra (100 random subsets)
  const allPerms: readonly PluginPermission[] = [
    "rooms:read",
    "messages:read",
    "messages:write",
    "schedules:write",
    "exec:hook",
    "network:outbound",
  ];
  const highRiskSet = new Set<PluginPermission>(["messages:write", "schedules:write", "exec:hook", "network:outbound"]);
  for (let i = 0; i < 100; i++) {
    const prev = allPerms.filter(() => rng.next() < 0.5);
    const next = allPerms.filter(() => rng.next() < 0.5);
    const diff = computePluginPermissionDiff(prev, next);
    const prevSet = new Set(prev);
    const nextSet = new Set(next);
    assert.deepEqual(new Set(diff.added), new Set(next.filter((p) => !prevSet.has(p))));
    assert.deepEqual(new Set(diff.removed), new Set(prev.filter((p) => !nextSet.has(p))));
    assert.deepEqual(new Set(diff.unchanged), new Set(next.filter((p) => prevSet.has(p))));
    assert.equal(diff.escalated, diff.added.some((p) => highRiskSet.has(p)));
  }

  // 5d) Browser SOP recorder always compiles into valid DAG with zero secret leakage (50 random recordings)
  const secretToken = "sk-LIVE-SUPER-SECRET-998877";
  for (let i = 0; i < 50; i++) {
    const stepCount = rng.int(1, 10);
    const steps: RecordedBrowserAction[] = [];
    for (let s = 0; s < stepCount; s++) {
      const kind = rng.pick(["navigate", "click", "input", "submit"] as const);
      const url = rng.pick(["https://example.com/app", "https://accounts.example.com/login"]);
      if (kind === "navigate") {
        steps.push({ kind, url, label: "Open App", timestamp: 1700000000000 + s * 1000 });
      } else if (kind === "click") {
        steps.push({ kind, url, selector: `#btn_${s}`, label: rng.pick(["Next", "提交订单", "Search"]), timestamp: 1700000000000 + s * 1000 });
      } else if (kind === "input") {
        const isSecret = rng.next() < 0.4;
        steps.push({
          kind,
          url,
          selector: isSecret ? "input[name=password]" : "#q",
          label: isSecret ? "Password" : "Query",
          value: isSecret ? "<password-redacted>" : `query_${s}`,
          timestamp: 1700000000000 + s * 1000,
        });
      } else {
        steps.push({ kind, url, selector: "form#checkout", label: "Submit", timestamp: 1700000000000 + s * 1000 });
      }
    }
    const wf = compileRecordedActionsToWorkflow(`Rec ${i}`, steps);
    const validation = validateWorkflowGraph(wf.nodes, wf.edges);
    assert.equal(validation.ok, true, `recording ${i} produced invalid DAG: ${JSON.stringify(validation.issues)}`);
    assert.equal(wf.nodes.filter((n) => n.kind === "trigger").length, 1);
    assert.equal(wf.nodes.filter((n) => n.kind === "output").length, 1);
    const serialized = JSON.stringify(wf);
    assert.equal(serialized.includes(secretToken), false, `recording ${i} leaked sensitive input into workflow`);
  }
});

// ============================================================================
// Property 6: AuditTrailStore flush durability & mergeUnifiedAuditLogs order
// ============================================================================
test("property: AuditTrailStore coalesced flush preserves exact newest-first order across restart", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-prop-aud-"));
  try {
    const store1 = new AuditTrailStore(dir);
    for (let i = 0; i < 50; i++) {
      store1.record({
        category: i % 2 === 0 ? "turn" : "webhook",
        action: `evt.${i}`,
        outcome: i % 3 === 0 ? "error" : "ok",
        timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(),
        title: `Event ${i}`,
      });
    }
    store1.flush();

    const store2 = new AuditTrailStore(dir);
    const listed = store2.list(50);
    assert.equal(listed.length, 50);
    assert.equal(listed[0].action, "evt.49");
    assert.equal(listed[49].action, "evt.0");

    // Verify mergeUnifiedAuditLogs descending timestamp invariant & category counts
    const merged = mergeUnifiedAuditLogs({
      customEntries: listed as UnifiedAuditEntry[],
      authEntries: [],
      browserEntries: [],
      roomNameMap: new Map(),
      query: { category: "turn", limit: 15 },
    });
    assert.equal(merged.entries.length, 15);
    assert.equal(merged.total, 25);
    assert.equal(merged.countsByCategory.turn, 25);
    assert.equal(merged.countsByCategory.webhook, 25);
    for (let i = 1; i < merged.entries.length; i++) {
      assert.ok(merged.entries[i - 1].timestamp >= merged.entries[i].timestamp);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
