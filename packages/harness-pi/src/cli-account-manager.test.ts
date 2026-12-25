import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  CliAccountError,
  CliAccountManager,
  HOST_DEFAULT_ACCOUNT_ID,
  buildCliAccountSpawnEnv,
  classifyCliError,
  computeCliAccountIsolation,
  computeCooldownSec,
  ensureCliAccountDirs,
} from "./cli-account-manager.js";
import { computeAgyDaemonScopeKey } from "./agy-acp-client.js";
import { EXTERNAL_CLI_PLUGIN_IDS } from "@chat-sop/provider-plugins";

function tmpRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-cli-acct-"));
}

function mkManager(opts?: { now?: () => number }) {
  const root = tmpRoot();
  let t = 1_000_000;
  const mgr = new CliAccountManager({
    root,
    now: opts?.now ?? (() => t),
    sleep: async () => {},
    random: () => 0,
  });
  return { mgr, root, advance: (ms: number) => (t += ms) };
}

test("isolation env per CLI never overrides HOME and host-default is untouched", () => {
  const root = tmpRoot();
  for (const p of EXTERNAL_CLI_PLUGIN_IDS) {
    const host = computeCliAccountIsolation(p, HOST_DEFAULT_ACCOUNT_ID, root);
    assert.deepEqual(host.env, {});
    assert.equal(host.geminiDir, undefined);
    const iso = computeCliAccountIsolation(p, "acct_1", root);
    assert.equal("HOME" in iso.env, false);
    assert.equal("USERPROFILE" in iso.env, false);
    for (const v of Object.values(iso.env)) assert.ok(v.startsWith(root));
  }
  assert.ok(computeCliAccountIsolation("claude-cli", "a", root).env.CLAUDE_CONFIG_DIR);
  assert.ok(computeCliAccountIsolation("codex-cli", "a", root).env.CODEX_HOME);
  assert.ok(computeCliAccountIsolation("codebuddy-cli", "a", root).env.CODEBUDDY_CONFIG_DIR);
  assert.ok(computeCliAccountIsolation("opencode-cli", "a", root).env.XDG_DATA_HOME);
  assert.ok(computeCliAccountIsolation("deepseek-harness", "a", root).env.DSH_HOME);
  assert.ok(computeCliAccountIsolation("gemini-cli", "a", root).geminiDir);
});

test("rejects unsafe account ids (path traversal)", () => {
  const root = tmpRoot();
  assert.throws(() => computeCliAccountIsolation("claude-cli", "../evil", root));
});

test("agy isolated account dir is empty of host credentials", () => {
  const root = tmpRoot();
  const ctx = ensureCliAccountDirs("gemini-cli", "acct_x", root);
  const entries = fs.readdirSync(ctx.geminiDir!);
  assert.deepEqual(entries, ["GEMINI.md"]);
});

test("error classification", () => {
  assert.equal(classifyCliError("Error 429 Too Many Requests").kind, "rate_limited");
  assert.equal(classifyCliError("usage limit reached. retry-after: 90").retryAfterSec, 90);
  assert.equal(classifyCliError("Not logged in. Please login").kind, "auth_expired");
  assert.equal(classifyCliError("Your account has been suspended").kind, "blocked");
  assert.equal(classifyCliError("boom").kind, "other");
  assert.deepEqual(
    [1, 2, 3, 4, 9].map((n) => computeCooldownSec(n)),
    [300, 900, 1800, 3600, 3600],
  );
});

test("429 cools down, 401 expires, ban blocks; blocked fails closed", () => {
  const { mgr, advance } = mkManager();
  const a = mgr.addAccount("claude-cli", { label: "A" });
  mgr.reportOutcome("claude-cli", a.id, false, "429 rate limit");
  assert.throws(() => mgr.assertSchedulable("claude-cli", a.id), (e: unknown) => e instanceof CliAccountError && e.code === "cooling");
  advance(301_000);
  assert.doesNotThrow(() => mgr.assertSchedulable("claude-cli", a.id));
  mgr.reportOutcome("claude-cli", a.id, false, "401 unauthorized");
  assert.throws(() => mgr.assertSchedulable("claude-cli", a.id), (e: unknown) => e instanceof CliAccountError && e.code === "auth_expired");
  mgr.resetHealth("claude-cli", a.id);
  mgr.reportOutcome("claude-cli", a.id, false, "account suspended");
  assert.throws(() => mgr.assertSchedulable("claude-cli", a.id), (e: unknown) => e instanceof CliAccountError && e.code === "blocked");
});

test("sticky never fails over; auto-failover respects debounce and picks healthy backup", () => {
  const { mgr, advance } = mkManager();
  const b = mgr.addAccount("codex-cli", { label: "B" });
  assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), null);
  mgr.updatePolicy("codex-cli", { routingPolicy: "auto-failover" });
  assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), b.id);
  mgr.markAutoSwitched("codex-cli");
  assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), null);
  advance(121_000);
  assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), b.id);
  mgr.reportOutcome("codex-cli", b.id, false, "429");
  assert.equal(mgr.pickFailoverAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID), null);
});

test("concurrency gate queues instead of diverting", async () => {
  const { mgr } = mkManager();
  const lease1 = await mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
  let got = false;
  const p = mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID).then((l) => {
    got = true;
    return l;
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(got, false);
  lease1.release();
  const lease2 = await p;
  assert.equal(got, true);
  lease2.release();
});

test("host-default is protected; room binding falls back to active", () => {
  const { mgr } = mkManager();
  assert.equal(mgr.removeAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID), false);
  const a = mgr.addAccount("claude-cli", { label: "A" });
  assert.equal(mgr.resolveAccountId("claude-cli", a.id), a.id);
  assert.equal(mgr.resolveAccountId("claude-cli", "missing"), HOST_DEFAULT_ACCOUNT_ID);
  mgr.activateAccount("claude-cli", a.id);
  assert.equal(mgr.resolveAccountId("claude-cli"), a.id);
  assert.equal(mgr.removeAccount("claude-cli", a.id, true), true);
  assert.equal(mgr.resolveAccountId("claude-cli"), HOST_DEFAULT_ACCOUNT_ID);
});

test("public state exposes no credential content", () => {
  const { mgr, root } = mkManager();
  const a = mgr.addAccount("codex-cli", { label: "A" });
  const home = path.join(root, "codex-cli", a.id, "codex-home");
  fs.writeFileSync(path.join(home, "auth.json"), '{"tokens":{"access_token":"SECRET123"}}');
  const json = JSON.stringify(mgr.publicState("codex-cli"));
  assert.equal(json.includes("SECRET123"), false);
  assert.equal(mgr.publicState("codex-cli").accounts.find((x) => x.id === a.id)?.authConfigured, true);
});

test("health persists across restart: blocked stays blocked, expired cooldown drops", () => {
  const a = mkManager();
  const acct = a.mgr.addAccount("claude-cli", { label: "A" });
  a.mgr.reportOutcome("claude-cli", acct.id, false, "account suspended");
  const snap = a.mgr.exportHealth();
  assert.equal(snap[`claude-cli::${acct.id}`].status, "blocked");
  assert.equal(JSON.stringify(snap).includes("token"), false);

  const b = mkManager();
  b.mgr.configure(a.mgr.exportSettings());
  b.mgr.importHealth(snap);
  assert.throws(() => b.mgr.assertSchedulable("claude-cli", acct.id), (e: unknown) => e instanceof CliAccountError && e.code === "blocked");

  const c = mkManager();
  c.mgr.configure(a.mgr.exportSettings());
  c.mgr.importHealth({ [`claude-cli::${acct.id}`]: { status: "cooling", cooldownUntil: 1, consecutiveFailures: 1, lastErrorMessage: null } });
  assert.doesNotThrow(() => c.mgr.assertSchedulable("claude-cli", acct.id));
});

test("restored account with missing dir shows as needing login", () => {
  const { mgr } = mkManager();
  const a = mgr.addAccount("codex-cli", { label: "R" });
  const s = mgr.publicState("codex-cli").accounts.find((x) => x.id === a.id)!;
  assert.equal(s.authConfigured, false);
});

test("M3: acquire does not leak activeRequests when ensureCliAccountDirs throws", async () => {
  // Create a regular file as `root` so mkdirSync inside ensureCliAccountDirs throws EEXIST/ENOTDIR.
  const badRoot = path.join(tmpRoot(), "not-a-dir");
  fs.writeFileSync(badRoot, "file-blocker");
  const mgr = new CliAccountManager({ root: badRoot, sleep: async () => {}, random: () => 0 });
  mgr.setSettings("codex-cli", {
    activeAccountId: "acct_broken",
    routingPolicy: "sticky",
    maxConcurrentPerAccount: 1,
    minSwitchIntervalSec: 120,
    minRequestGapMs: 0,
    accounts: [
      {
        id: HOST_DEFAULT_ACCOUNT_ID,
        provider: "codex-cli",
        label: "host",
        enabled: true,
        isDefaultHost: true,
        priority: 0,
        createdAt: new Date(0).toISOString(),
      },
      {
        id: "acct_broken",
        provider: "codex-cli",
        label: "broken",
        enabled: true,
        priority: 1,
        createdAt: new Date(0).toISOString(),
      },
    ],
  });
  await assert.rejects(() => mgr.acquire("codex-cli", "acct_broken"));
  const pub = mgr.publicState("codex-cli").accounts.find((a) => a.id === "acct_broken")!;
  assert.equal(pub.activeRequests, 0);
});

test("H3a: isolated accounts scrub hostile credential/config env vars while host-default is unchanged", () => {
  const root = tmpRoot();
  const hostileEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ANTHROPIC_API_KEY: "sk-ant-host-secret",
    OPENAI_API_KEY: "sk-openai-host-secret",
    GEMINI_API_KEY: "AIza-host-secret",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth-host-secret",
    CODEX_HOME: "/host/codex",
    XDG_CONFIG_HOME: "/host/xdg-config",
    XDG_DATA_HOME: "/host/xdg-data",
    SAFE_VAR: "keep-me",
  };
  const hostCtx = computeCliAccountIsolation("codex-cli", HOST_DEFAULT_ACCOUNT_ID, root);
  const hostSpawn = buildCliAccountSpawnEnv(hostCtx ? hostileEnv : hostileEnv, hostCtx);
  assert.equal(hostSpawn.OPENAI_API_KEY, "sk-openai-host-secret");
  assert.equal(hostSpawn.CODEX_HOME, "/host/codex");

  const isoCtx = computeCliAccountIsolation("codex-cli", "acct_iso", root);
  const isoSpawn = buildCliAccountSpawnEnv(hostileEnv, isoCtx);
  assert.equal(isoSpawn.ANTHROPIC_API_KEY, undefined);
  assert.equal(isoSpawn.OPENAI_API_KEY, undefined);
  assert.equal(isoSpawn.GEMINI_API_KEY, undefined);
  assert.equal(isoSpawn.CLAUDE_CODE_OAUTH_TOKEN, undefined);
  assert.equal(isoSpawn.XDG_CONFIG_HOME, undefined);
  assert.equal(isoSpawn.XDG_DATA_HOME, undefined);
  assert.equal(isoSpawn.SAFE_VAR, "keep-me");
  assert.ok(isoSpawn.CODEX_HOME?.startsWith(root));

  // Fake-binary spawn check: verify child process never sees hostile credentials.
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      "console.log(JSON.stringify({ak:process.env.ANTHROPIC_API_KEY||null,ok:process.env.OPENAI_API_KEY||null,gk:process.env.GEMINI_API_KEY||null,ct:process.env.CLAUDE_CODE_OAUTH_TOKEN||null,ch:process.env.CODEX_HOME||null}))",
    ],
    { env: isoSpawn, encoding: "utf8" },
  );
  assert.equal(child.status, 0);
  const parsed = JSON.parse(child.stdout.trim());
  assert.equal(parsed.ak, null);
  assert.equal(parsed.ok, null);
  assert.equal(parsed.gk, null);
  assert.equal(parsed.ct, null);
  assert.ok(parsed.ch.startsWith(root));
});

test("H2: classifyCliError avoids false positives on tool output and blocked auto-expires", () => {
  const falsePositives = [
    "curl returned HTTP 401 Unauthorized",
    "wget: server returned HTTP 401 Unauthorized",
    "The user's request violates the terms of the policy",
    "violates the terms of the policy",
    "verification required for 2FA setup",
    "curl returned HTTP 429 Too Many Requests",
    "test assertion failed: expected 401 got 200",
    "stdout: HTTP 429 rate limit",
  ];
  for (const sample of falsePositives) {
    assert.equal(classifyCliError(sample).kind, "other", `Expected 'other' for: ${sample}`);
  }

  const { mgr, advance } = mkManager();
  const a = mgr.addAccount("claude-cli", { label: "A" });
  mgr.reportOutcome("claude-cli", a.id, false, "Your account has been suspended");
  assert.throws(() => mgr.assertSchedulable("claude-cli", a.id), (e: unknown) => e instanceof CliAccountError && e.code === "blocked");
  advance(24 * 60 * 60 * 1000 + 1000);
  assert.doesNotThrow(() => mgr.assertSchedulable("claude-cli", a.id));
});

test("M5: repeated 'other' errors trip cooling circuit breaker and reset on success", () => {
  const { mgr } = mkManager();
  const a = mgr.addAccount("codex-cli", { label: "A" });
  for (let i = 0; i < 4; i++) {
    mgr.reportOutcome("codex-cli", a.id, false, "unexpected crash");
    assert.doesNotThrow(() => mgr.assertSchedulable("codex-cli", a.id));
  }
  mgr.reportOutcome("codex-cli", a.id, false, "unexpected crash");
  assert.throws(() => mgr.assertSchedulable("codex-cli", a.id), (e: unknown) => e instanceof CliAccountError && e.code === "cooling");
  mgr.resetHealth("codex-cli", a.id);
  mgr.reportOutcome("codex-cli", a.id, true);
  assert.equal(mgr.publicState("codex-cli").accounts.find((x) => x.id === a.id)?.consecutiveFailures, 0);
});

test("M7: resetHealth and activateAccount pass idleOnly=true to account reset hook", () => {
  const { mgr } = mkManager();
  const calls: Array<{ accountId: string; idleOnly?: boolean }> = [];
  mgr.setAccountResetHook((_provider, accountId, opts) => {
    calls.push({ accountId, idleOnly: opts?.idleOnly });
  });
  const a = mgr.addAccount("gemini-cli", { label: "A" });
  mgr.activateAccount("gemini-cli", a.id);
  mgr.resetHealth("gemini-cli", a.id);
  assert.deepEqual(calls, [
    { accountId: HOST_DEFAULT_ACCOUNT_ID, idleOnly: true },
    { accountId: a.id, idleOnly: true },
  ]);
});

test("daemon scopeKey is isolated per account", () => {
  const root = tmpRoot();
  const hostCtx = computeCliAccountIsolation("gemini-cli", HOST_DEFAULT_ACCOUNT_ID, root);
  const aCtx = computeCliAccountIsolation("gemini-cli", "acct_a", root);
  const bCtx = computeCliAccountIsolation("gemini-cli", "acct_b", root);
  const kHost = computeAgyDaemonScopeKey("agy::room1", "agy", "/tmp", hostCtx);
  const kA = computeAgyDaemonScopeKey("agy::room1", "agy", "/tmp", aCtx);
  const kB = computeAgyDaemonScopeKey("agy::room1", "agy", "/tmp", bCtx);
  assert.notEqual(kHost, kA);
  assert.notEqual(kA, kB);
  assert.notEqual(kHost, kB);
});

test("acquire handles pre-aborted signal, mid-queue abort, and queue timeout without leaking slots", async () => {
  const { mgr, advance } = mkManager();
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(
    () => mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID, pre.signal),
    (e: unknown) => e instanceof CliAccountError && e.code === "aborted",
  );
  assert.equal(mgr.publicState("claude-cli").accounts[0].activeRequests, 0);

  const lease1 = await mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
  const mid = new AbortController();
  const pAbort = mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID, mid.signal);
  setTimeout(() => mid.abort(), 15);
  await assert.rejects(pAbort, (e: unknown) => e instanceof CliAccountError && e.code === "aborted");
  assert.equal(mgr.publicState("claude-cli").accounts[0].activeRequests, 1);

  const pTimeout = mgr.acquire("claude-cli", HOST_DEFAULT_ACCOUNT_ID);
  advance(121_000);
  await assert.rejects(pTimeout, (e: unknown) => e instanceof CliAccountError && e.code === "queue_timeout");
  lease1.release();
  assert.equal(mgr.publicState("claude-cli").accounts[0].activeRequests, 0);
});

test("observability counters, cooldownProgressPct, and primary rebalance respect anti-flap debounce", async () => {
  const { mgr, advance } = mkManager();
  const primary = mgr.addAccount("codex-cli", { label: "Primary", priority: 1 });
  const backup = mgr.addAccount("codex-cli", { label: "Backup", priority: 2 });
  mgr.updateAccount("codex-cli", HOST_DEFAULT_ACCOUNT_ID, { enabled: false });
  mgr.activateAccount("codex-cli", primary.id);
  mgr.updatePolicy("codex-cli", {
    routingPolicy: "auto-failover",
    rebalanceToPrimary: true,
    minSwitchIntervalSec: 120,
    minRequestGapMs: 0,
  });

  const lease = await mgr.acquire("codex-cli", primary.id);
  lease.release();
  mgr.reportOutcome("codex-cli", primary.id, false, "429 rate limit retry-after: 300");

  const midState = mgr.publicState("codex-cli");
  const pInfo = midState.accounts.find((x) => x.id === primary.id)!;
  assert.equal(pInfo.isPrimary, true);
  assert.equal(pInfo.totalRequests, 1);
  assert.equal(pInfo.totalRateLimits, 1);
  assert.equal(pInfo.cooldownProgressPct, 100);

  // Failover to backup
  const next = mgr.pickFailoverAccount("codex-cli", primary.id);
  assert.equal(next, backup.id);
  mgr.setSettings("codex-cli", { ...mgr.getSettings("codex-cli"), activeAccountId: backup.id });
  mgr.markAutoSwitched("codex-cli");

  // Cooldown expires after 301s and debounce (120s) has passed -> resolveAccountId rebalances back to primary
  advance(301_000);
  assert.equal(mgr.resolveAccountId("codex-cli"), primary.id);
  assert.equal(mgr.publicState("codex-cli").activeAccountId, primary.id);
});
