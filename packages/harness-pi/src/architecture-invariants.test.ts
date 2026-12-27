import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CliAccountError,
  CliAccountManager,
  HOST_DEFAULT_ACCOUNT_ID,
  buildCliAccountSpawnEnv,
  computeCooldownSec,
  sampleLogNormalMs,
} from "./cli-account-manager.js";

function makeTempRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-invariants-"));
}

describe("Architecture invariants: multi-account rhythm, anti-snapback & isolation", () => {
  it("sampleLogNormalMs is strictly finite and bounded across extreme random values", () => {
    const extremes = [0, 1e-12, 0.001, 0.25, 0.5, 0.75, 0.999, 1 - 1e-12, 1];
    for (const u of extremes) {
      let toggle = false;
      const val = sampleLogNormalMs(20_000, 0.45, 10_000, 50_000, () => {
        toggle = !toggle;
        return toggle ? u : 0.37;
      });
      assert.ok(Number.isFinite(val), `expected finite for u=${u}`);
      assert.ok(val >= 10_000 && val <= 50_000, `out of bounds: ${val}`);
    }
    assert.equal(sampleLogNormalMs(0, 0.45, 0, 50_000), 0);
  });

  it("computeCooldownSec applies skewed heavy-tailed factor when random is provided and respects retryAfterSec", () => {
    assert.equal(computeCooldownSec(1, 42, () => 0.9), 42);
    for (let i = 0; i < 40; i += 1) {
      let seed = (i + 1) / 41;
      const sec = computeCooldownSec(1, undefined, () => {
        seed = (seed * 1664525 + 1013904223) % 1;
        return Math.abs(seed);
      });
      assert.ok(sec >= Math.floor(300 * 0.85) && sec <= Math.ceil(300 * 1.45), `cooldown out of skewed band: ${sec}`);
    }
  });

  it("anti-snapback invariant: auto-failover sticks to backup and refuses snapback while backup is active or recently used", async () => {
    const root = makeTempRoot();
    try {
      let clock = 1_000_000;
      const mgr = new CliAccountManager({
        root,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
        random: () => 0.5,
      });
      const backup = mgr.addAccount("claude-cli", { label: "Backup B", priority: 1 });
      mgr.updatePolicy("claude-cli", {
        routingPolicy: "auto-failover",
        rebalanceToPrimary: true,
        primaryAccountId: HOST_DEFAULT_ACCOUNT_ID,
        minSwitchIntervalSec: 120,
        minRequestGapMs: 0,
        failoverHandoffGapSec: 20,
      });

      // Primary fails with rate limit -> failover picks backup
      mgr.reportOutcome("claude-cli", HOST_DEFAULT_ACCOUNT_ID, false, "HTTP 429 rate_limit_exceeded");
      const next = mgr.pickFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
      assert.equal(next, backup.id);

      // Human handoff delay is bounded around 20s median
      const waited = await mgr.waitForFailoverHandoff("claude-cli");
      assert.ok(waited >= 10_000 && waited <= 50_000, `expected human handoff delay, got ${waited}`);

      // Stick activeAccountId to backup while preserving primaryAccountId
      mgr.markAutoSwitched("claude-cli", backup.id);
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, backup.id);
      assert.equal(mgr.getSettings("claude-cli").primaryAccountId, HOST_DEFAULT_ACCOUNT_ID);

      // Primary cools down and becomes ready again
      clock += 600_000;
      assert.equal(mgr.isUsable("claude-cli", HOST_DEFAULT_ACCOUNT_ID), true);

      // Backup acquires a lease -> rebalance MUST NOT snap back while backup is active
      const lease = await mgr.acquire("claude-cli", backup.id);
      assert.equal(mgr.maybeRebalanceToPrimary("claude-cli"), false);
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, backup.id);

      // Backup releases -> still within 60s idle grace window -> MUST NOT snap back immediately
      lease.release();
      clock += 30_000;
      assert.equal(mgr.maybeRebalanceToPrimary("claude-cli"), false);
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, backup.id);

      // Once backup has been idle past grace window, rebalance smoothly returns to primary
      clock += 40_000;
      assert.equal(mgr.maybeRebalanceToPrimary("claude-cli"), true);
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, HOST_DEFAULT_ACCOUNT_ID);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("waitForFailoverHandoff aborts immediately on AbortSignal", async () => {
    const root = makeTempRoot();
    try {
      const mgr = new CliAccountManager({
        root,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        random: () => 0.5,
      });
      mgr.updatePolicy("claude-cli", { failoverHandoffGapSec: 30 });
      const ac = new AbortController();
      const p = mgr.waitForFailoverHandoff("claude-cli", ac.signal, 30_000);
      ac.abort();
      await assert.rejects(p, (err: unknown) => err instanceof CliAccountError && err.code === "aborted");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("softHourlyLimitPerAccount prefers under-cap backup on failover and reports hourlyRequests", async () => {
    const root = makeTempRoot();
    try {
      let clock = 5_000_000;
      const mgr = new CliAccountManager({
        root,
        now: () => clock,
        sleep: async () => {},
        random: () => 0.5,
      });
      const b1 = mgr.addAccount("codex-cli", { label: "B1 HighPri", priority: 1 });
      const b2 = mgr.addAccount("codex-cli", { label: "B2 LowPri", priority: 2 });
      mgr.updatePolicy("codex-cli", {
        routingPolicy: "auto-failover",
        minRequestGapMs: 0,
        softHourlyLimitPerAccount: 2,
      });

      // Hit soft hourly limit on b1
      for (let i = 0; i < 2; i += 1) {
        const l = await mgr.acquire("codex-cli", b1.id);
        l.release();
      }
      const pub = mgr.publicState("codex-cli");
      const b1Pub = pub.accounts.find((a) => a.id === b1.id);
      assert.equal(b1Pub?.hourlyRequests, 2);
      assert.equal(b1Pub?.overSoftHourlyLimit, true);

      // Failover from host-default should prefer b2 (under cap) over b1 (over cap)
      assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), b2.id);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("isolation invariant: host API keys scrubbed and credentialed proxy never leaks in public exports", () => {
    const root = makeTempRoot();
    try {
      const mgr = new CliAccountManager({ root });
      const acct = mgr.addAccount("claude-cli", {
        label: "Isolated Proxy",
        proxyUrl: "socks5h://secretUser:secretPass@proxy.example.com:1080",
      });
      const ctx = mgr.getIsolationContext("claude-cli", acct.id);
      const env = buildCliAccountSpawnEnv(
        {
          PATH: "/usr/bin",
          ANTHROPIC_API_KEY: "sk-ant-host-secret",
          OPENAI_API_KEY: "sk-openai-host-secret",
          GEMINI_API_KEY: "gemini-host-secret",
        },
        ctx,
      );
      assert.equal(env.ANTHROPIC_API_KEY, undefined);
      assert.equal(env.OPENAI_API_KEY, undefined);
      assert.equal(env.GEMINI_API_KEY, undefined);

      const pub = mgr.publicState("claude-cli");
      const pubJson = JSON.stringify(pub);
      assert.ok(!pubJson.includes("secretUser"));
      assert.ok(!pubJson.includes("secretPass"));

      const exportedJson = JSON.stringify(mgr.exportPublicSettings());
      assert.ok(!exportedJson.includes("secretUser"));
      assert.ok(!exportedJson.includes("secretPass"));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("concurrent failover reservation prevents thundering herd, releases on cancel, and rechecks usability on commit", () => {
    const root = makeTempRoot();
    try {
      let clock = 2_000_000;
      const mgr = new CliAccountManager({
        root,
        now: () => clock,
        sleep: async () => {},
        random: () => 0.5,
      });
      const b1 = mgr.addAccount("claude-cli", { label: "Backup 1", priority: 1 });
      const b2 = mgr.addAccount("claude-cli", { label: "Backup 2", priority: 2 });
      mgr.updatePolicy("claude-cli", {
        routingPolicy: "auto-failover",
        minSwitchIntervalSec: 120,
        failoverHandoffGapSec: 20,
      });

      // Room A reserves failover before sleeping
      const resA = mgr.reserveFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
      assert.ok(resA);
      assert.equal(resA.accountId, b1.id);

      // Concurrent Room B MUST be blocked while Room A's reservation is in flight
      assert.equal(mgr.reserveFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID), null);
      assert.equal(mgr.pickFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID), null);

      // If Room A aborts and cancels, another caller can reserve again
      mgr.cancelFailoverReservation("claude-cli", resA.token);
      const resA2 = mgr.reserveFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
      assert.ok(resA2);
      assert.equal(resA2.accountId, b1.id);

      // Suppose b1 becomes rate-limited/disabled during the 20s sleep
      mgr.reportOutcome("claude-cli", b1.id, false, "HTTP 429 rate_limit_exceeded");
      const committed = mgr.commitFailoverReservation("claude-cli", resA2.token, b1.id);
      assert.equal(committed, false, "commit MUST fail when backup became unusable during sleep");
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, HOST_DEFAULT_ACCOUNT_ID);

      // Now reservation is released and a fresh reserve picks healthy b2 and commits cleanly
      const resB = mgr.reserveFailoverAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
      assert.ok(resB);
      assert.equal(resB.accountId, b2.id);
      assert.equal(mgr.commitFailoverReservation("claude-cli", resB.token, b2.id), true);
      assert.equal(mgr.getSettings("claude-cli").activeAccountId, b2.id);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
