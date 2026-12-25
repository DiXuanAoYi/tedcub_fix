import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summarizeChannelErrorDetail } from "./channel-health.js";
import {
  classifyAutoRecoveryDecision,
  isPermanentNonRecoverableError,
  isTransientNetworkError,
} from "./turn-recovery.js";
import {
  ReasoningTagStreamFilter,
  racePromiseWithAbort,
} from "./reasoning-stream-filter.js";
import {
  isContextOverflowError,
  parseContextWindowFromError,
} from "./context-window.js";
import { parseOpenCodeModelsOutput } from "./external-cli-models.js";
import { stepCriticallyDampedChase } from "../../web-chat/src/utils/scroll-anchor.js";
import { didHostSleepDuringDelay } from "./turn-recovery.js";
import { resolveFastAgyModel } from "./gemini-cli.js";
import {
  readAcpConfigOptionValue,
  resolveAcpThoughtLevelOption,
} from "./agy-acp-client.js";
import { buildCliInvocation } from "./external-cli.js";

describe("upstream borrow guards (P0 + P1)", () => {
  it("strips Cloudflare 530/1033 HTML error pages to a single-line summary", () => {
    const html = `HTTP 530 <!DOCTYPE html><html><head><title>Cloudflare Tunnel error</title></head><body><span data-translate="error">Error</span><span>1033</span><div>Ray ID: abc123def</div></body></html>`;
    const summary = summarizeChannelErrorDetail(html);
    assert.ok(!/<html|<!doctype/i.test(summary));
    assert.ok(summary.includes("Cloudflare Tunnel error"));
    assert.ok(summary.includes("1033"));
    assert.ok(summary.includes("Ray ID: abc123def"));
    assert.ok(summary.includes("tunnel origin offline"));
  });

  it("classifies 530/1033/410/x509/ECONNREFUSED as permanent and keeps transient blips retryable", () => {
    for (const err of [
      "HTTP 530 Cloudflare Tunnel error",
      "Error 1033 tunnel origin offline",
      "HTTP 410 model was retired",
      "x509: certificate signed by unknown authority",
      "connect ECONNREFUSED 127.0.0.1:11434",
    ]) {
      assert.equal(isPermanentNonRecoverableError(err), true, `expected permanent: ${err}`);
      const decision = classifyAutoRecoveryDecision({
        error: err,
        wasAborted: false,
        signalAborted: false,
        hasInteractivePrompt: false,
        isDemoMode: false,
        permissionDenied: false,
        resourceDeferred: false,
        timedOut: false,
        abortedMidTask: false,
        executedToolsCount: 0,
        alreadyHasActiveSelfCheck: false,
      });
      assert.equal(decision.action, "skip", `expected skip for: ${err}`);
    }

    assert.equal(isTransientNetworkError("TLS handshake timeout"), true);
    assert.equal(isTransientNetworkError("HTTP 502 bad gateway"), true);
    assert.equal(isTransientNetworkError("HTTP 429 rate limit"), true);
    assert.equal(isTransientNetworkError("connect ECONNREFUSED 127.0.0.1:11434"), false);
    assert.equal(isTransientNetworkError("x509: unknown authority"), false);

    // Preserve v7 outputTruncated terminal guard
    const truncDecision = classifyAutoRecoveryDecision({
      error: "stopReason=length",
      outputTruncated: true,
      wasAborted: false,
      signalAborted: false,
      hasInteractivePrompt: false,
      isDemoMode: false,
      permissionDenied: false,
      resourceDeferred: false,
      timedOut: false,
      abortedMidTask: false,
      executedToolsCount: 0,
      alreadyHasActiveSelfCheck: false,
    });
    assert.equal(truncDecision.action, "skip");
    assert.equal(truncDecision.reason, "output_truncated_terminal");
  });

  it("splits inline <think> tags across arbitrary chunk boundaries", () => {
    const filter = new ReasoningTagStreamFilter();
    const parts = ["Hello <thi", "nk>step 1\nstep 2</th", "ink>\nWorld!"];
    let text = "";
    let thinking = "";
    for (const p of parts) {
      const out = filter.push(p);
      text += out.text;
      thinking += out.thinking;
    }
    const flushed = filter.flush();
    text += flushed.text;
    thinking += flushed.thinking;
    assert.equal(text, "Hello World!");
    assert.equal(thinking, "step 1\nstep 2");
  });

  it("races hanging promises against AbortSignal with grace expiry", async () => {
    const ctrl = new AbortController();
    let graceFired = false;
    const never = new Promise<string>(() => {});
    const p = racePromiseWithAbort(never, ctrl.signal, {
      graceMs: 25,
      onGraceExpired: () => {
        graceFired = true;
      },
    });
    ctrl.abort("stop_clicked");
    const res = await p;
    assert.equal(res.settled, false);
    assert.equal(graceFired, true);
  });

  it("detects context overflow errors while ignoring 429 TPM limits", () => {
    assert.equal(isContextOverflowError("request (12000 tokens) exceeds the available context size (8192 tokens)"), true);
    assert.equal(parseContextWindowFromError("request (12000 tokens) exceeds the available context size (8192 tokens)"), 8192);
    assert.equal(isContextOverflowError("prompt is too long: 42000 tokens > 32768 maximum"), true);
    assert.equal(parseContextWindowFromError("prompt is too long: 42000 tokens > 32768 maximum"), 32768);
    assert.equal(isContextOverflowError("HTTP 429 rate limit exceeded: tokens per minute (TPM)"), false);
  });

  it("parses OpenCode models output and strips ANSI noise", () => {
    const out = parseOpenCodeModelsOutput("\x1b[32mopenai/gpt-5\x1b[0m\nanthropic/claude-sonnet-4\n");
    assert.ok(out.includes("openai/gpt-5"));
    assert.ok(out.includes("anthropic/claude-sonnet-4"));
  });

  it("advances critically damped spring monotonically without overshoot", () => {
    let value = 0;
    let velocity = 0;
    const target = 300;
    for (let i = 0; i < 120; i += 1) {
      const next = stepCriticallyDampedChase({
        current: value,
        velocity,
        target,
        dtSeconds: 1 / 60,
      });
      assert.ok(next.value >= value);
      assert.ok(next.value <= target);
      value = next.value;
      velocity = next.velocity;
      if (next.settled) break;
    }
    assert.equal(value, target);
    assert.equal(velocity, 0);
  });

  it("ports v0.1.46 resolveFastAgyModel and dynamic ACP thought_level resolution", () => {
    assert.equal(resolveFastAgyModel("gemini-pro-orchestrator-neon"), "gemini-4-neon-low");
    assert.equal(resolveFastAgyModel("gemini-4-hydrogen-xhigh"), "gemini-4-hydrogen-low");
    assert.equal(resolveFastAgyModel("gemini-4-carbon-medium"), "gemini-4-carbon-low");

    const resolved = resolveAcpThoughtLevelOption([
      {
        id: "thinking_effort",
        category: "thought_level",
        currentValue: "medium",
        options: [{ value: "low" }, { value: "high" }],
      },
    ]);
    assert.equal(resolved.matchedFromOptions, true);
    assert.equal(resolved.configId, "thinking_effort");
    assert.deepEqual(resolved.allowedValues, ["low", "high"]);
    assert.equal(
      readAcpConfigOptionValue(
        { configOptions: [{ id: "thinking_effort", currentValue: "high" }] },
        "thinking_effort",
      ),
      "high",
    );
  });

  it("ports v0.1.47 buildCliInvocation per-provider flags and v0.1.44 host sleep detection", () => {
    const codexResume = buildCliInvocation("codex-cli", {
      prompt: "continue",
      rawSessionId: "sess-123",
      authPolicy: {
        preset: "workspace",
        sandboxMode: "workspace-write",
        approvalPolicy: "on-request",
      },
    });
    assert.deepEqual(codexResume.args.slice(0, 6), [
      "-a",
      "never",
      "-s",
      "workspace-write",
      "exec",
      "resume",
    ]);

    const claudeReadonly = buildCliInvocation("claude-cli", {
      prompt: "inspect",
      authPolicy: {
        preset: "readonly",
        sandboxMode: "read-only",
        approvalPolicy: "never",
      },
    });
    assert.ok(claudeReadonly.args.includes("--disallowedTools"));
    assert.ok(claudeReadonly.args.includes("Edit,Write,NotebookEdit,Bash"));

    const codebuddy = buildCliInvocation("codebuddy-cli", { prompt: "hi" });
    assert.ok(codebuddy.args.includes("-y"));

    assert.equal(didHostSleepDuringDelay(120_000, 10_000), true);
    assert.equal(didHostSleepDuringDelay(10_500, 10_000), false);
  });
});
