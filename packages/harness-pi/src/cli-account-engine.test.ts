import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SopKernel } from "@chat-sop/sop-kernel";
import {
  CliAccountError,
  HOST_DEFAULT_ACCOUNT_ID,
  cliAccountManager,
  runWithCliAccountLease,
} from "./cli-account-manager.js";
import { ChatSopEngine } from "./engine.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeAgyBinary(dir: string, logPath: string, behaviorPath: string): string {
  const scriptPath = path.join(dir, "fake-agy.mjs");
  const script = `
import fs from "node:fs";
const args = process.argv.slice(2);
const logPath = ${JSON.stringify(logPath)};
const behaviorPath = ${JSON.stringify(behaviorPath)};
fs.appendFileSync(logPath, JSON.stringify({ args, envGeminiApiKey: process.env.GEMINI_API_KEY || null }) + "\\n");

const queue = JSON.parse(fs.readFileSync(behaviorPath, "utf8"));
const next = queue.shift() || { ok: true, sessionId: "sess_default", text: "ok" };
fs.writeFileSync(behaviorPath, JSON.stringify(queue));

if (next.toolStep) {
  console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 1, step_type: "tool", state: "DONE", tool_name: "read_file" } }));
}
if (next.ok) {
  console.log(JSON.stringify({ event: "init", conversation_id: next.sessionId }));
  console.log(JSON.stringify({ event: "step_update", step_update: { step_index: 2, step_type: "agent_response", state: "DONE", text_delta: next.text } }));
  console.log(JSON.stringify({ event: "result", result: { conversation_id: next.sessionId, response: next.text } }));
  process.exit(0);
} else {
  if (next.sessionId) {
    console.log(JSON.stringify({ event: "init", conversation_id: next.sessionId }));
  }
  console.error(next.error || "failed");
  process.exit(1);
}
`;
  fs.writeFileSync(scriptPath, script, "utf8");
  if (process.platform === "win32") {
    const cmdPath = path.join(dir, "fake-agy.cmd");
    fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "%~dp0\\fake-agy.mjs" %*\r\n`, "utf8");
    return cmdPath;
  }
  fs.chmodSync(scriptPath, 0o755);
  return scriptPath;
}

function readInvocations(logPath: string): Array<{ args: string[]; envGeminiApiKey: string | null }> {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function argValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

test("engine: session-owner isolation, failover fresh prompt, turnAnyToolRan guard, and bound-account fail-closed", async () => {
  const workDir = makeTempDir("tedcub-cli-eng-");
  const dataDir = path.join(workDir, "kernel-data");
  const binDir = path.join(workDir, "bin");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  const logPath = path.join(workDir, "calls.jsonl");
  const behaviorPath = path.join(workDir, "behavior.json");
  const fakeBin = createFakeAgyBinary(binDir, logPath, behaviorPath);

  const prevBin = process.env.AGY_CLI_BIN;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevSettings = cliAccountManager.exportSettings();
  const createdIds: string[] = [];

  process.env.AGY_CLI_BIN = fakeBin;
  process.env.GEMINI_API_KEY = "host-secret-key-must-be-scrubbed";
  cliAccountManager.configure(undefined);

  try {
    const acctA = cliAccountManager.addAccount("gemini-cli", { label: "Acct A", priority: 1 });
    const acctB = cliAccountManager.addAccount("gemini-cli", { label: "Acct B", priority: 2 });
    createdIds.push(acctA.id, acctB.id);
    cliAccountManager.updateAccount("gemini-cli", HOST_DEFAULT_ACCOUNT_ID, { enabled: false });
    cliAccountManager.updatePolicy("gemini-cli", {
      routingPolicy: "auto-failover",
      minRequestGapMs: 0,
      minSwitchIntervalSec: 30,
    });
    cliAccountManager.activateAccount("gemini-cli", acctA.id);

    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 120_000,
      rolloverWindowTurns: 20,
    });
    const room = kernel.createRoom({ name: "cli-test-room", kind: "direct" });
    const engine = new ChatSopEngine(kernel, {
      mode: "gemini-cli",
      model: "gemini-4-hydrogen-high",
    });

    // 1) Turn 1 on Account A -> creates sess_A owned by acctA
    fs.writeFileSync(
      behaviorPath,
      JSON.stringify([{ ok: true, sessionId: "sess_A", text: "reply from A" }]),
    );
    const r1 = await engine.sendMessage(room.id, "hello A");
    assert.equal(r1.assistantMessage.content, "reply from A");
    const seg1 = kernel.getActiveSegmentMeta(room.id);
    assert.equal(seg1.cliSessionId, "sess_A");
    assert.equal(seg1.cliSessionAccountId, acctA.id);

    // 2) Activate Account B manually -> Turn 2 MUST NOT pass --resume sess_A to Account B
    cliAccountManager.activateAccount("gemini-cli", acctB.id);
    fs.writeFileSync(
      behaviorPath,
      JSON.stringify([{ ok: true, sessionId: "sess_B", text: "reply from B" }]),
    );
    const r2 = await engine.sendMessage(room.id, "hello B");
    assert.equal(r2.assistantMessage.content, "reply from B");

    let calls = readInvocations(logPath);
    assert.equal(calls.length, 2);
    assert.equal(argValue(calls[0].args, "--resume"), undefined);
    assert.equal(argValue(calls[1].args, "--resume"), undefined, "Account B must never receive Account A's session id");
    assert.ok(argValue(calls[1].args, "--gemini-dir")?.includes(acctB.id));
    assert.equal(calls[0].envGeminiApiKey, null, "Host GEMINI_API_KEY must be scrubbed");
    assert.equal(calls[1].envGeminiApiKey, null, "Host GEMINI_API_KEY must be scrubbed");
    assert.equal(kernel.getActiveSegmentMeta(room.id).cliSessionAccountId, acctB.id);
    assert.equal(kernel.getActiveSegmentMeta(room.id).cliSessionId, "sess_B");

    // 3) Failover: Account B hits 429 (0 tools ran) -> fails over to Account A with fresh full prompt & no --resume
    const statuses: string[] = [];
    fs.writeFileSync(
      behaviorPath,
      JSON.stringify([
        { ok: false, error: "Error 429 Too Many Requests" },
        { ok: true, sessionId: "sess_A_2", text: "failover to A succeeded" },
      ]),
    );
    const r3 = await engine.sendMessage(room.id, "trigger failover", (ev) => {
      if (ev.type === "status") statuses.push(ev.text);
    });
    assert.equal(r3.assistantMessage.content, "failover to A succeeded");
    assert.ok(statuses.some((s) => s.includes("Acct A")), "Expected failover status event");

    calls = readInvocations(logPath);
    assert.equal(calls.length, 4);
    assert.equal(argValue(calls[2].args, "--resume"), "sess_B");
    assert.equal(argValue(calls[3].args, "--resume"), undefined, "Failover must start fresh session");
    const failoverPrompt = argValue(calls[3].args, "-p") || "";
    assert.ok(failoverPrompt.includes("hello B"), "Failover must use fresh full prompt with context window");

    // 4) turnAnyToolRan guard: if a tool ran before 429, Engine must NOT fail over to another account
    cliAccountManager.resetHealth("gemini-cli", acctB.id);
    cliAccountManager.activateAccount("gemini-cli", acctB.id);
    fs.writeFileSync(
      behaviorPath,
      JSON.stringify([
        { ok: false, toolStep: true, error: "Error 429 Too Many Requests" },
        { ok: true, sessionId: "should_not_run", text: "nope" },
      ]),
    );
    const r4 = await engine.sendMessage(room.id, "tool then 429");
    assert.ok(r4.assistantMessage.content.includes("⚠️"), "Should fail without failover when a tool already ran");
    calls = readInvocations(logPath);
    assert.equal(calls.length, 5, "No failover call should happen after tool execution");

    // 5) M6: explicit room binding to disabled account must fail closed with status event & no fallback
    cliAccountManager.updateAccount("gemini-cli", acctB.id, { enabled: false });
    kernel.updateRoom(room.id, {
      preferredLlm: { mode: "gemini-cli", model: "gemini-4-hydrogen-high", accountId: acctB.id },
    });
    const disabledStatuses: string[] = [];
    const r5 = await engine.sendMessage(room.id, "use disabled bound account", (ev) => {
      if (ev.type === "status") disabledStatuses.push(ev.text);
    });
    assert.ok(r5.assistantMessage.content.includes("⚠️"));
    assert.ok(disabledStatuses.some((s) => s.includes("停用") || s.includes("disabled")));
    assert.equal(readInvocations(logPath).length, 5, "Disabled bound account must not spawn CLI");
  } finally {
    if (prevBin === undefined) delete process.env.AGY_CLI_BIN;
    else process.env.AGY_CLI_BIN = prevBin;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    for (const id of createdIds) {
      cliAccountManager.removeAccount("gemini-cli", id, true);
    }
    cliAccountManager.configure(prevSettings);
  }
});

test("runWithCliAccountLease: local interruptions do not trip circuit breaker, thrown errors do reportOutcome", async () => {
  const prevSettings = cliAccountManager.exportSettings();
  cliAccountManager.configure(undefined);
  const created: string[] = [];
  try {
    const acct = cliAccountManager.addAccount("codex-cli", { label: "LeaseAcct" });
    created.push(acct.id);
    cliAccountManager.updatePolicy("codex-cli", { minRequestGapMs: 0 });
    cliAccountManager.activateAccount("codex-cli", acct.id);

    for (let i = 0; i < 6; i++) {
      await runWithCliAccountLease("codex-cli", acct.id, undefined, async () => ({
        ok: false,
        sopGuardBlocked: i % 2 === 0,
        timedOut: i % 2 === 1,
        timeoutReason: i % 2 === 1 ? "context_rollover" : undefined,
        error: "local interruption",
      }));
    }
    const pubAfterLocal = cliAccountManager.publicState("codex-cli").accounts.find((a) => a.id === acct.id)!;
    assert.equal(pubAfterLocal.healthStatus, "ready");
    assert.equal(pubAfterLocal.consecutiveFailures, 0);

    // Thrown error with 401 should reportOutcome and mark auth_expired
    await assert.rejects(() =>
      runWithCliAccountLease("codex-cli", acct.id, undefined, async () => {
        throw new Error("HTTP 401 Unauthorized");
      }),
    );
    await assert.rejects(
      () => cliAccountManager.acquire("codex-cli", acct.id),
      (e: unknown) => e instanceof CliAccountError && e.code === "auth_expired",
    );
  } finally {
    for (const id of created) {
      cliAccountManager.removeAccount("codex-cli", id, true);
    }
    cliAccountManager.configure(prevSettings);
  }
});
