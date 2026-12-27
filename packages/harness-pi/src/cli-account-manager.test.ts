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
  maskCliAccountProxyUrl,
  normalizeCliAccountProxyUrl,
  sanitizeCliProxyUrlForPublicExport,
} from "./cli-account-manager.js";
import {
  AgyLiveProbeController,
  parseAgyUsageJson,
  parseSignedInEmail,
} from "./agy-live-probe.js";
import {
  buildSandboxedLoginCommand,
  normalizeCliSandboxConfig,
  rewriteProxyUrlForContainer,
  toWslPath,
  wrapCliCommandWithSandbox,
} from "./cli-sandbox.js";
import {
  computeAgyDaemonScopeKey,
  resolveAcpSandboxSessionParams,
  resolveDaemonWorkspaceCwd,
} from "./agy-acp-client.js";
import { isExternalCliRunnable } from "./external-cli.js";
import { TEDCUB_ISOLATED_GEMINI_MD } from "./turn-continuation.js";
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
  // Skewed heavy-tailed backoff perturbs 300s within [0.85x, 1.45x] (~255s..435s).
  advance(440_000);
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

test("per-account proxy URL validates, injects proxy env cleanly, and masks credentials in public state", async () => {
  const { mgr } = mkManager();
  assert.equal(normalizeCliAccountProxyUrl("ftp://1.2.3.4:21").ok, false);
  assert.equal(normalizeCliAccountProxyUrl("http://bad\nline:8080").ok, false);

  const a = mgr.addAccount("claude-cli", {
    label: "Residential Proxy",
    proxyUrl: "socks5://alice:s3cr3t@203.0.113.10:1080/",
  });
  const pub = mgr.publicState("claude-cli").accounts.find((x) => x.id === a.id)!;
  assert.equal(pub.proxyConfigured, true);
  assert.equal(pub.proxyDisplay, "socks5://***@203.0.113.10:1080");
  assert.equal((pub as any).proxyUrl, undefined);
  assert.equal(JSON.stringify(pub).includes("s3cr3t"), false);

  assert.equal(maskCliAccountProxyUrl("http://127.0.0.1:7890"), "http://127.0.0.1:7890");
  assert.equal(sanitizeCliProxyUrlForPublicExport("socks5://alice:s3cr3t@203.0.113.10:1080"), undefined);
  assert.equal(sanitizeCliProxyUrlForPublicExport("http://127.0.0.1:7890"), "http://127.0.0.1:7890");

  // Acquire injects proxy env vars without failing mkdir on proxy URLs
  const lease = await mgr.acquire("claude-cli", a.id);
  assert.equal(lease.context.env.HTTP_PROXY, "socks5://alice:s3cr3t@203.0.113.10:1080");
  assert.equal(lease.context.env.HTTPS_PROXY, "socks5://alice:s3cr3t@203.0.113.10:1080");
  assert.equal(lease.context.env.ALL_PROXY, "socks5://alice:s3cr3t@203.0.113.10:1080");
  lease.release();

  // host-default never permits custom proxyUrl
  assert.throws(
    () => mgr.updateAccount("claude-cli", HOST_DEFAULT_ACCOUNT_ID, { proxyUrl: "http://127.0.0.1:7890" }),
    (e: unknown) => e instanceof CliAccountError && e.code === "invalid_proxy",
  );
});

test("AgyLiveProbeController parses output and enforces anti-ban guardrails + 60s cooldown cache", async () => {
  const sampleUsageJson = JSON.stringify({
    command: {
      data: {
        groups: [
          {
            name: "Gemini 2.5 Pro",
            buckets: [
              { id: "g-5h", name: "5h", window: "5h", remaining_fraction: 0.85, reset_time: "2026-12-26T10:00:00Z" },
              { id: "g-wk", name: "weekly", window: "weekly", remaining_fraction: 0.72 },
            ],
          },
        ],
      },
    },
  });
  assert.equal(parseSignedInEmail("Signed in as alice@example.com (Google OAuth)."), "alice@example.com");
  const parsedGroups = parseAgyUsageJson(`Fetching quota...\n${sampleUsageJson}`);
  assert.equal(parsedGroups.length, 1);
  assert.equal(parsedGroups[0].buckets[0].remainingFraction, 0.85);

  const root = tmpRoot();
  let t = 5_000_000;
  const mgr = new CliAccountManager({ root, now: () => t, sleep: async () => {} });
  const calls: string[][] = [];
  const controller = new AgyLiveProbeController({
    accountManager: mgr,
    now: () => t,
    execCommand: async (args) => {
      calls.push(args);
      if (args[0] === "login") {
        return { stdout: "Signed in as alice@example.com (Google OAuth).\n", stderr: "", exitCode: 0 };
      }
      return { stdout: sampleUsageJson, stderr: "", exitCode: 0 };
    },
  });

  // 1. Isolated slot honestly skips OS-keyring probe without running agy
  const iso = mgr.addAccount("gemini-cli", { label: "IsoSlot" });
  const isoRes = await controller.verify(iso.id);
  assert.equal(isoRes.liveChecked, false);
  assert.ok(isoRes.unsupportedReason);
  assert.equal(calls.length, 0);

  // 2. Host-default runs sequential commands (never passes --gemini-dir)
  const r1 = await controller.verify(HOST_DEFAULT_ACCOUNT_ID);
  assert.equal(r1.liveChecked, true);
  assert.equal(r1.cached, false);
  assert.equal(r1.usage?.email, "alice@example.com");
  assert.equal(r1.usage?.signedIn, true);
  assert.deepEqual(calls, [["login", "--status"], ["usage", "--json"]]);

  // 3. Click again within 60s returns cached result with zero subprocesses
  t += 15_000;
  const r2 = await controller.verify(HOST_DEFAULT_ACCOUNT_ID);
  assert.equal(r2.liveChecked, false);
  assert.equal(r2.cached, true);
  assert.equal(r2.cooldownRemainingSec, 45);
  assert.equal(calls.length, 2);

  // 4. Rejects while account has an active request
  t += 50_000;
  const lease = await mgr.acquire("gemini-cli", HOST_DEFAULT_ACCOUNT_ID);
  await assert.rejects(
    () => controller.verify(HOST_DEFAULT_ACCOUNT_ID),
    (e: unknown) => e instanceof CliAccountError && e.code === "busy",
  );
  lease.release();

  // 5. Rejects while blocked/quarantined
  mgr.reportOutcome("gemini-cli", HOST_DEFAULT_ACCOUNT_ID, false, "Your account has been suspended");
  await assert.rejects(
    () => controller.verify(HOST_DEFAULT_ACCOUNT_ID),
    (e: unknown) => e instanceof CliAccountError && e.code === "blocked",
  );
  mgr.resetHealth("gemini-cli", HOST_DEFAULT_ACCOUNT_ID);

  // 6. After 60s elapsed + healthy, runs live check again
  const r3 = await controller.verify(HOST_DEFAULT_ACCOUNT_ID);
  assert.equal(r3.liveChecked, true);
  assert.equal(calls.length, 4);

  // 7. Isolated gemini-cli slot WITH container/OS-user sandbox IS allowed to verify inside sandbox
  const sandboxed = mgr.addAccount("gemini-cli", {
    label: "WslIso",
    isolationMode: "container",
    sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu-24", osUser: "agent2" },
  });
  const sbCalls: Array<{ cmd?: string; args: string[] }> = [];
  const sbController = new AgyLiveProbeController({
    accountManager: mgr,
    now: () => t,
    execCommand: async (args, _env, _ms, cmd) => {
      sbCalls.push({ cmd, args });
      if (args.includes("login")) {
        return { stdout: "Signed in as iso2@example.com (Google OAuth).\n", stderr: "", exitCode: 0 };
      }
      return { stdout: sampleUsageJson, stderr: "", exitCode: 0 };
    },
  });
  const rSb = await sbController.verify(sandboxed.id);
  assert.equal(rSb.liveChecked, true);
  assert.equal(rSb.usage?.email, "iso2@example.com");
  assert.equal(sbCalls.length, 2);
  assert.ok(sbCalls[0].cmd === "wsl.exe" || sbCalls[0].cmd === "wsl");
  assert.ok(sbCalls[0].args.includes("-d"));
  assert.ok(sbCalls[0].args.includes("Ubuntu-24"));
});

test("cli-sandbox validates inputs, wraps os-user/docker/wsl cleanly, and rewrites localhost proxies", () => {
  assert.equal(normalizeCliSandboxConfig("os-user", {}).ok, false);
  assert.equal(normalizeCliSandboxConfig("os-user", { osUser: "-badflag" }).ok, false);
  assert.equal(normalizeCliSandboxConfig("container", { containerImage: "-evil" }).ok, false);
  assert.equal(rewriteProxyUrlForContainer("socks5://u:p@127.0.0.1:7890"), "socks5://u:p@host.docker.internal:7890");
  assert.equal(toWslPath("C:\\Users\\demo\\repo"), "/mnt/c/Users/demo/repo");

  // Unix OS-user uses passwordless sudo -n -u and preserves portable binary name
  const unixWrapped = wrapCliCommandWithSandbox({
    provider: "gemini-cli",
    accountId: "acct_u1",
    binary: "/opt/homebrew/bin/agy",
    args: ["acp", "--gemini-dir", "/tmp/gdir"],
    extraEnv: { HTTP_PROXY: "http://10.0.0.5:8080", NO_COLOR: "1" },
    baseEnv: { PATH: "/usr/bin" },
    workspaceCwd: "/tmp/ws",
    sandbox: { isolationMode: "os-user", sandboxConfig: { osUser: "cli_user_1" } },
    platform: "darwin",
  });
  assert.equal(unixWrapped.wrapped, true);
  assert.equal(unixWrapped.command, "sudo");
  assert.deepEqual(unixWrapped.args.slice(0, 5), ["-n", "-u", "cli_user_1", "-H", "--"]);
  assert.ok(unixWrapped.args.includes("agy"));

  // Windows refuses os-user without plaintext secrets
  assert.throws(
    () =>
      wrapCliCommandWithSandbox({
        provider: "gemini-cli",
        accountId: "acct_u1",
        binary: "agy.exe",
        args: ["acp"],
        extraEnv: {},
        baseEnv: {},
        workspaceCwd: "C:\\work",
        sandbox: { isolationMode: "os-user", sandboxConfig: { osUser: "cli_user_1" } },
        platform: "win32",
      }),
    /容器|WSL2/,
  );

  // Docker container maps localhost proxy -> host.docker.internal, isolates hostname & /home/agent, and maps --gemini-dir
  const dockerWrapped = wrapCliCommandWithSandbox({
    provider: "gemini-cli",
    accountId: "acct_d12345678",
    binary: "C:\\agy.exe",
    args: ["acp", "--gemini-dir", "C:\\iso\\gemini-dir"],
    extraEnv: { HTTP_PROXY: "http://127.0.0.1:7890", NO_COLOR: "1" },
    baseEnv: {},
    workspaceCwd: "C:\\repo",
    sandbox: {
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:1.0", networkMode: "isolated-net" },
      sandboxHomeDir: "C:\\iso\\sandbox-home",
    },
    platform: "win32",
  });
  assert.equal(dockerWrapped.wrapped, true);
  assert.equal(dockerWrapped.command, "docker");
  assert.ok(dockerWrapped.cleanupCommand?.args.includes("rm"));
  assert.ok(dockerWrapped.args.includes("isolated-net"));
  assert.ok(dockerWrapped.args.includes("HTTP_PROXY=http://host.docker.internal:7890"));
  assert.ok(dockerWrapped.args.includes("/home/agent/.gemini"));
  assert.equal(dockerWrapped.args.includes("C:\\iso\\gemini-dir"), false);

  // WSL container translates workspace cwd and injects -d / -u
  const wslWrapped = wrapCliCommandWithSandbox({
    provider: "claude-cli",
    accountId: "acct_w1",
    binary: "claude.cmd",
    args: ["-p", "hello"],
    extraEnv: { HTTPS_PROXY: "socks5://10.0.0.9:1080" },
    baseEnv: {},
    workspaceCwd: "D:\\proj\\app",
    sandbox: {
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu", osUser: "worker2" },
    },
    platform: "win32",
  });
  assert.equal(wslWrapped.command, "wsl.exe");
  assert.deepEqual(wslWrapped.args.slice(0, 6), ["-d", "Ubuntu", "-u", "worker2", "--cd", "/mnt/d/proj/app"]);

  // Interactive login command matches selected sandbox
  const loginCmd = buildSandboxedLoginCommand({
    provider: "claude-cli",
    accountId: "acct_d12345678",
    baseLoginCmd: "claude auth login",
    sandbox: { isolationMode: "os-user", sandboxConfig: { osUser: "cli_user_1" } },
    platform: "linux",
  });
  assert.equal(loginCmd, "sudo -u cli_user_1 -H claude auth login");
});

test("cli-account regression & property guards: abort pacing rollback, isolated GEMINI.md, WSL/Docker path translation, live-probe workspace, runnable sandbox", async () => {
  const root = tmpRoot();
  const prevRoot = process.env.TEDCUB_CLI_ACCOUNTS_DIR;
  process.env.TEDCUB_CLI_ACCOUNTS_DIR = root;
  try {
    // 1. AbortSignal mid-pacing in acquire() must NOT inflate totalRequests or leave lastStartAt poisoned
    let fakeNow = 10_000;
    const mgr = new CliAccountManager({ now: () => fakeNow, random: () => 0 });
    const baseSettings = mgr.getSettings("codex-cli");
    mgr.setSettings("codex-cli", {
      ...baseSettings,
      maxConcurrentPerAccount: 1,
      minRequestGapMs: 5000,
    });
    const added = mgr.addAccount("codex-cli", { label: "PaceTest" });
    const l1 = await mgr.acquire("codex-cli", added.id);
    l1.release();
    assert.equal(mgr.publicState("codex-cli").accounts.find((a) => a.id === added.id)?.totalRequests, 1);

    // Second acquire must wait ~5000ms; abort at 10ms and ensure stats/lastStartAt roll back cleanly
    fakeNow += 100;
    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error("user_stop")), 15);
    await assert.rejects(() => mgr.acquire("codex-cli", added.id, ac.signal), /已取消|aborted/i);
    const snapAfterAbort = mgr.publicState("codex-cli").accounts.find((a) => a.id === added.id)!;
    assert.equal(snapAfterAbort.totalRequests, 1, "aborted acquire must not increment totalRequests");
    assert.equal(snapAfterAbort.activeRequests, 0, "aborted acquire must release concurrency slot");

    // Advance past original gap from l1 (10_000 + 5_000) -> next acquire succeeds immediately without poisoned delay
    fakeNow = 15_100;
    const l2 = await mgr.acquire("codex-cli", added.id);
    l2.release();
    assert.equal(mgr.publicState("codex-cli").accounts.find((a) => a.id === added.id)?.totalRequests, 2);

    // 2. ensureCliAccountDirs writes TEDCUB_ISOLATED_GEMINI_MD to both geminiDir and container sandboxHomeDir/.gemini/GEMINI.md
    const ctx = ensureCliAccountDirs("gemini-cli", added.id, undefined, undefined, {
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:test" },
    });
    assert.equal(fs.readFileSync(path.join(ctx.geminiDir!, "GEMINI.md"), "utf8"), TEDCUB_ISOLATED_GEMINI_MD);
    assert.equal(
      fs.readFileSync(path.join(ctx.sandbox!.sandboxHomeDir!, ".gemini", "GEMINI.md"), "utf8"),
      TEDCUB_ISOLATED_GEMINI_MD,
    );

    // 3. Property test over random Windows paths for WSL & Docker --add-dir / --gemini-dir / env translation
    const drives = ["C", "D", "E"];
    for (let i = 0; i < 12; i += 1) {
      const drv = drives[i % drives.length];
      const extraDir = `${drv}:\\proj\\extra_${i}`;
      const gemDir = `${drv}:\\iso\\gem_${i}`;
      const cfgDir = `${drv}:\\iso\\claude_${i}`;

      const wslRes = wrapCliCommandWithSandbox({
        provider: "claude-cli",
        accountId: `acct_wsl_${i}`,
        binary: "claude.cmd",
        args: ["-p", "hi", "--add-dir", extraDir, "--gemini-dir", gemDir],
        extraEnv: { CLAUDE_CONFIG_DIR: cfgDir, CODEX_HOME: extraDir, XDG_CONFIG_HOME: cfgDir },
        baseEnv: {},
        workspaceCwd: `${drv}:\\work\\repo_${i}`,
        sandbox: { isolationMode: "container", sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu" } },
        platform: "win32",
      });
      const joinedWsl = wslRes.args.join(" ");
      assert.ok(joinedWsl.includes(toWslPath(extraDir)), "WSL translates --add-dir");
      assert.ok(joinedWsl.includes(toWslPath(gemDir)), "WSL translates --gemini-dir");
      assert.ok(joinedWsl.includes(`CLAUDE_CONFIG_DIR=${toWslPath(cfgDir)}`), "WSL translates CLAUDE_CONFIG_DIR");
      assert.ok(joinedWsl.includes(`CODEX_HOME=${toWslPath(extraDir)}`), "WSL translates CODEX_HOME");
      assert.ok(joinedWsl.includes(`XDG_CONFIG_HOME=${toWslPath(cfgDir)}`), "WSL translates XDG_CONFIG_DIR");

      const docRes = wrapCliCommandWithSandbox({
        provider: "claude-cli",
        accountId: `acct_doc_${i}`,
        binary: "claude",
        args: ["-p", "hi", `--add-dir=${extraDir}`],
        extraEnv: { CLAUDE_CONFIG_DIR: cfgDir },
        baseEnv: {},
        workspaceCwd: `${drv}:\\work\\repo_${i}`,
        sandbox: { isolationMode: "container", sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:1" } },
        platform: "win32",
      });
      const addIdx = docRes.args.findIndex((a) => a.startsWith("--add-dir="));
      assert.ok(addIdx >= 0, "Docker preserves --add-dir= flag");
      assert.ok(docRes.args[addIdx].startsWith("--add-dir=/workspace-extra/dir_"), "Docker rewrites --add-dir to /workspace-extra/dir_N");
      assert.ok(docRes.args.some((a) => a.startsWith(`${path.resolve(extraDir)}:/workspace-extra/dir_`)));
    }

    // 4. buildSandboxedLoginCommand preserves container proxy rewriting & extraEnv
    const dockerLogin = buildSandboxedLoginCommand({
      provider: "claude-cli",
      accountId: "acct_login_1",
      baseLoginCmd: "claude login",
      extraEnv: { CLAUDE_CONFIG_DIR: "C:\\iso\\cl", HTTP_PROXY: "http://127.0.0.1:7890" },
      proxyUrl: "http://127.0.0.1:7890",
      sandbox: { isolationMode: "container", sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/cli:1" }, sandboxHomeDir: "C:\\iso\\sh" },
      platform: "win32",
    });
    assert.ok(dockerLogin.includes("http://host.docker.internal:7890"));
    assert.ok(dockerLogin.includes("CLAUDE_CONFIG_DIR=/home/agent/.claude"));

    // 5. AgyLiveProbeController uses isolated probe-workspace (never os.homedir()), passes wrapped.hostCwd, and runs cleanup
    const probeMgr = new CliAccountManager();
    const docAcct = probeMgr.addAccount("gemini-cli", {
      label: "DockerProbe",
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/agy:latest" },
    });
    const seenInvocations: Array<{ args: string[]; commandOverride?: string; cwd?: string }> = [];
    const probeCtrl = new AgyLiveProbeController({
      accountManager: probeMgr,
      execCommand: async (args, _env, _timeout, commandOverride, cwd) => {
        seenInvocations.push({ args, commandOverride, cwd });
        if (commandOverride === "docker" && args[0] === "rm") {
          return { stdout: "", stderr: "", exitCode: 0 };
        }
        const full = args.join(" ");
        if (full.includes("login")) return { stdout: "Signed in as bot@example.com", stderr: "", exitCode: 0 };
        return { stdout: JSON.stringify({ command: { data: { groups: [{ name: "g", buckets: [{ id: "b", name: "b", window: "1d", remaining_fraction: 0.9 }] }] } } }), stderr: "", exitCode: 0 };
      },
    });
    const probeResult = await probeCtrl.verify(docAcct.id);
    assert.equal(probeResult.liveChecked, true);
    assert.equal(probeResult.usage?.email, "bot@example.com");
    const runCalls = seenInvocations.filter((c) => c.commandOverride === "docker" && c.args[0] === "run");
    assert.equal(runCalls.length, 2, "login --status + usage --json run in docker");
    for (const c of runCalls) {
      const joined = c.args.join(" ");
      assert.ok(c.args.includes("--name") && c.args.some((a) => a.startsWith("tedcub-cli-")), "docker run assigns container name for cleanup");
      assert.ok(joined.includes("probe-workspace:/workspace"), "must mount isolated probe-workspace rather than homedir");
      assert.equal(joined.includes(`${os.homedir()}:/workspace`), false);
      assert.ok(c.cwd && c.cwd.endsWith("probe-workspace"), "exec cwd must match wrapped.hostCwd");
    }

    // 6. isExternalCliRunnable recognizes sandboxed accounts even when host binary is absent
    const { cliAccountManager: globalMgr } = await import("./cli-account-manager.js");
    const prevCodexSettings = globalMgr.getSettings("codex-cli");
    try {
      const fakeSB = globalMgr.addAccount("codex-cli", {
        label: "WslOnly",
        isolationMode: "container",
        sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu" },
      });
      assert.equal(isExternalCliRunnable("codex-cli"), true);
      globalMgr.removeAccount("codex-cli", fakeSB.id);
    } finally {
      globalMgr.setSettings("codex-cli", prevCodexSettings);
    }

    // 7. ACP daemon container isolation: scopeKey varies per cwd, session cwd/MCP URLs translate, WSL login quotes spaces
    const dockerAcctCtx = ensureCliAccountDirs("gemini-cli", docAcct.id, undefined, undefined, {
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "docker", containerImage: "tedcub/agy:latest" },
    });
    const skA = computeAgyDaemonScopeKey("agy::room_a", "agy", "C:\\ws\\alpha", dockerAcctCtx);
    const skB = computeAgyDaemonScopeKey("agy::room_b", "agy", "C:\\ws\\beta", dockerAcctCtx);
    assert.ok(skA.includes("::cwd="), "Docker ACP daemon scopeKey must isolate by workspace cwd");
    assert.notEqual(skA, skB);
    assert.equal(resolveDaemonWorkspaceCwd("agy", "C:\\ws\\alpha", dockerAcctCtx), "C:\\ws\\alpha");
    assert.notEqual(
      path.resolve(resolveDaemonWorkspaceCwd("agy", os.homedir(), dockerAcctCtx)),
      path.resolve(os.homedir()),
      "Docker ACP daemon must never mount os.homedir() into /workspace",
    );

    const acpDocker = resolveAcpSandboxSessionParams("C:\\ws\\alpha", dockerAcctCtx);
    assert.equal(acpDocker.sessionCwd, "/workspace");
    assert.equal(
      acpDocker.rewriteLoopbackHttpUrl("http://127.0.0.1:3789/api/mcp"),
      "http://host.docker.internal:3789/api/mcp",
    );

    const wslAcctCtx = ensureCliAccountDirs("gemini-cli", added.id, undefined, undefined, {
      isolationMode: "container",
      sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu" },
    });
    const acpWsl = resolveAcpSandboxSessionParams("D:\\My Repo\\app", wslAcctCtx);
    assert.equal(acpWsl.sessionCwd, "/mnt/d/My Repo/app");
    assert.equal(
      acpWsl.rewriteLoopbackHttpUrl("http://127.0.0.1:3789/api/mcp"),
      "http://127.0.0.1:3789/api/mcp",
    );

    const wslLoginWithSpace = buildSandboxedLoginCommand({
      provider: "claude-cli",
      accountId: "acct_wsl_space",
      baseLoginCmd: "claude auth login",
      extraEnv: { CLAUDE_CONFIG_DIR: "C:\\Users\\Alice Smith\\cfg" },
      sandbox: { isolationMode: "container", sandboxConfig: { containerRuntime: "wsl", wslDistro: "Ubuntu" } },
      platform: "win32",
    });
    assert.ok(wslLoginWithSpace.includes("'CLAUDE_CONFIG_DIR=/mnt/c/Users/Alice Smith/cfg'"));
  } finally {
    if (prevRoot === undefined) delete process.env.TEDCUB_CLI_ACCOUNTS_DIR;
    else process.env.TEDCUB_CLI_ACCOUNTS_DIR = prevRoot;
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 30 });
    } catch {
      // ignore
    }
  }
});
