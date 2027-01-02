import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SopKernel } from "@chat-sop/sop-kernel";
import { buildCliInvocation } from "./external-cli.js";
import { mapDshReasoningEffort } from "./dsh-protocol.js";
import { buildPiModel } from "./model-gateway.js";
import { ChatSopEngine } from "./engine.js";

test("external-cli: buildCliInvocation emits per-CLI reasoning effort flags and degrades cleanly", () => {
  // claude-cli: --effort <low|medium|high|xhigh|max>, omits on off/undefined, degrades minimal->low
  const claudeHigh = buildCliInvocation("claude-cli", {
    model: "claude-sonnet-4-5",
    prompt: "hello",
    effort: "high",
  });
  assert.ok(claudeHigh.args.includes("--effort"));
  assert.equal(claudeHigh.args[claudeHigh.args.indexOf("--effort") + 1], "high");

  const claudeMinimal = buildCliInvocation("claude-cli", {
    model: "claude-sonnet-4-5",
    prompt: "hello",
    effort: "minimal",
  });
  assert.equal(claudeMinimal.args[claudeMinimal.args.indexOf("--effort") + 1], "low");

  const claudeOff = buildCliInvocation("claude-cli", {
    model: "claude-sonnet-4-5",
    prompt: "hello",
    effort: "off",
  });
  assert.equal(claudeOff.args.includes("--effort"), false);

  // codebuddy-cli: --effort <minimal|low|medium|high|xhigh|max>
  const cbMin = buildCliInvocation("codebuddy-cli", {
    model: "default",
    prompt: "hello",
    effort: "minimal",
  });
  assert.equal(cbMin.args[cbMin.args.indexOf("--effort") + 1], "minimal");

  const cbMax = buildCliInvocation("codebuddy-cli", {
    model: "default",
    prompt: "hello",
    effort: "max",
  });
  assert.equal(cbMax.args[cbMax.args.indexOf("--effort") + 1], "max");

  // codex-cli: -c model_reasoning_effort=<minimal|low|medium|high|xhigh>, degrades max->xhigh
  const codexMax = buildCliInvocation("codex-cli", {
    model: "gpt-5.3-codex",
    prompt: "hello",
    effort: "max",
  });
  const cIdx = codexMax.args.indexOf("-c");
  assert.ok(cIdx >= 0);
  assert.equal(codexMax.args[cIdx + 1], "model_reasoning_effort=xhigh");

  const codexUnset = buildCliInvocation("codex-cli", {
    model: "gpt-5.3-codex",
    prompt: "hello",
  });
  assert.equal(codexUnset.args.includes("-c"), false);

  // opencode-cli: --variant <minimal|low|medium|high|xhigh|max>
  const ocHigh = buildCliInvocation("opencode-cli", {
    model: "anthropic/claude-sonnet-4-5",
    prompt: "hello",
    effort: "xhigh",
  });
  assert.equal(ocHigh.args[ocHigh.args.indexOf("--variant") + 1], "xhigh");

  const ocOff = buildCliInvocation("opencode-cli", {
    model: "default",
    prompt: "hello",
    effort: "off",
  });
  assert.equal(ocOff.args.includes("--variant"), false);
});

test("external-cli: buildCliInvocation emits Fast Mode flags ONLY for codex-cli and claude-cli", () => {
  const codexFast = buildCliInvocation("codex-cli", {
    model: "gpt-5.3-codex",
    prompt: "hello",
    fastMode: true,
  });
  const cIdx = codexFast.args.indexOf("-c");
  assert.ok(cIdx >= 0);
  assert.equal(codexFast.args[cIdx + 1], 'service_tier="fast"');

  const codexNormal = buildCliInvocation("codex-cli", {
    model: "gpt-5.3-codex",
    prompt: "hello",
    fastMode: false,
  });
  assert.equal(codexNormal.args.includes('service_tier="fast"'), false);

  const claudeFast = buildCliInvocation("claude-cli", {
    model: "claude-sonnet-4-5",
    prompt: "hello",
    fastMode: true,
  });
  const sIdx = claudeFast.args.indexOf("--settings");
  assert.ok(sIdx >= 0);
  assert.equal(claudeFast.args[sIdx + 1], '{"fastMode":true}');

  const claudeNormal = buildCliInvocation("claude-cli", {
    model: "claude-sonnet-4-5",
    prompt: "hello",
    fastMode: false,
  });
  assert.equal(claudeNormal.args.includes("--settings"), false);

  const cbFast = buildCliInvocation("codebuddy-cli", {
    model: "default",
    prompt: "hello",
    fastMode: true,
  });
  assert.equal(cbFast.args.includes("--settings"), false);

  const ocFast = buildCliInvocation("opencode-cli", {
    model: "default",
    prompt: "hello",
    fastMode: true,
  });
  assert.equal(ocFast.args.includes("--settings"), false);
  assert.equal(ocFast.args.includes('service_tier="fast"'), false);
});

test("dsh-protocol: mapDshReasoningEffort handles minimal/default/off/low/medium/high/xhigh/max", () => {
  assert.equal(mapDshReasoningEffort("default"), undefined);
  assert.equal(mapDshReasoningEffort("off"), "off");
  assert.equal(mapDshReasoningEffort("minimal"), "low");
  assert.equal(mapDshReasoningEffort("low"), "low");
  assert.equal(mapDshReasoningEffort("medium"), "high");
  assert.equal(mapDshReasoningEffort("high"), "high");
  assert.equal(mapDshReasoningEffort("xhigh"), "max");
  assert.equal(mapDshReasoningEffort("max"), "max");
});

test("model-gateway: buildPiModel keeps reasoning=false for default/unset/off and enables for non-off effort", () => {
  const base = {
    apiProtocol: "openai-completions" as const,
    baseUrl: "https://example.com/v1",
    model: "gpt-4.1",
  };
  assert.equal(buildPiModel(base).reasoning, false);
  assert.equal(buildPiModel({ ...base, reasoningEffort: "default" }).reasoning, false);
  assert.equal(buildPiModel({ ...base, reasoningEffort: "off" }).reasoning, false);
  assert.equal(buildPiModel({ ...base, reasoningEffort: "minimal" }).reasoning, true);
  assert.equal(buildPiModel({ ...base, reasoningEffort: "high" }).reasoning, true);
  assert.equal(buildPiModel({ ...base, reasoningEffort: "max" }).reasoning, true);
});

test("sop-kernel: updateRoom preserves validated preferredLlm.reasoningEffort", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-effort-kernel-"));
  try {
    const kernel = new SopKernel({
      dataDir: dir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: dir,
      fallbackWorkspaceDir: dir,
    });
    const room = kernel.createRoom({ name: "Effort Test", kind: "direct" });
    const updated = kernel.updateRoom(room.id, {
      preferredLlm: {
        mode: "deepseek-harness",
        model: "deepseek-account/deepseek-v4-pro",
        reasoningEffort: "max",
      },
    });
    assert.equal(updated.preferredLlm?.reasoningEffort, "max");

    const sanitizedInvalid = kernel.updateRoom(room.id, {
      preferredLlm: {
        mode: "deepseek-harness",
        model: "deepseek-account/deepseek-v4-pro",
        reasoningEffort: "invalid-level" as any,
      },
    });
    assert.equal(sanitizedInvalid.preferredLlm?.reasoningEffort, undefined);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may keep SQLite WAL handles briefly open after kernel teardown.
    }
  }
});

test("engine: updateLlmConfig isolates reasoningEffort per mode and does not leak across mode switches", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-effort-engine-"));
  try {
    const kernel = new SopKernel({
      dataDir: dir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: dir,
      fallbackWorkspaceDir: dir,
    });
    const engine = new ChatSopEngine(kernel, {
      mode: "demo",
      model: "demo-local",
    });

    // Configure openai-compatible with explicit reasoningEffort: "max"
    const res1 = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "http://127.0.0.1:18080/v1",
      model: "test-model",
      reasoningEffort: "max",
    });
    assert.equal(res1.applied, true);
    assert.equal(engine.getLlmPublicConfig().reasoningEffort, "max");
    assert.equal(engine.getPersistedModulesSnapshot()["openai-compatible"]?.reasoningEffort, "max");

    // Switch to demo without specifying reasoningEffort: global reasoningEffort must NOT leak "max"
    const res2 = await engine.updateLlmConfig({ mode: "demo", model: "demo-local" });
    assert.equal(res2.applied, true);
    assert.equal(engine.getLlmPublicConfig().reasoningEffort, "default");

    // Switch back to openai-compatible without specifying reasoningEffort: restores its own saved "max"
    const res3 = await engine.updateLlmConfig({
      mode: "openai-compatible",
      model: "test-model",
    });
    assert.equal(res3.applied, true);
    assert.equal(engine.getLlmPublicConfig().reasoningEffort, "max");
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may keep SQLite WAL handles briefly open after kernel teardown.
    }
  }
});
