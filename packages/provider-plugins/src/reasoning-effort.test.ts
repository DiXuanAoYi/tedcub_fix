import assert from "node:assert/strict";
import test from "node:test";
import {
  AGY_PLUGIN_PRESET_MODELS,
  DEEPSEEK_HARNESS_PRESET_MODELS,
  foldAgyModels,
  formatReasoningEffortLabel,
  getSupportedReasoningEfforts,
  isReasoningEffort,
  mapEffortForAgyAcp,
  mapEffortForClaudeCli,
  mapEffortForCodeBuddyCli,
  mapEffortForCodexCli,
  mapEffortForDeepSeekHarness,
  mapEffortForOpenCodeCli,
  mapEffortForPiHarness,
  normalizeReasoningEffort,
  resolveAgyModelWithEffort,
  snapReasoningEffortToSupported,
  splitAgyModelEffortSuffix,
  supportsFastMode,
} from "./index.js";

test("reasoning-effort: validates and normalizes all 8 canonical values", () => {
  for (const v of ["default", "off", "minimal", "low", "medium", "high", "xhigh", "max"]) {
    assert.equal(isReasoningEffort(v), true);
    assert.equal(normalizeReasoningEffort(`  ${v.toUpperCase()}  `), v);
  }
  assert.equal(isReasoningEffort("turbo"), false);
  assert.equal(normalizeReasoningEffort("turbo"), undefined);
  assert.equal(normalizeReasoningEffort(""), undefined);
  assert.equal(normalizeReasoningEffort(null), undefined);
  assert.equal(normalizeReasoningEffort(42), undefined);
});

test("reasoning-effort: capability matrix per CLI / provider mode", () => {
  assert.deepEqual(getSupportedReasoningEfforts("deepseek-harness"), [
    "default",
    "off",
    "low",
    "high",
    "max",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("claude-cli"), [
    "default",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("codebuddy-cli"), [
    "default",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("codex-cli"), [
    "default",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("opencode-cli"), [
    "default",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("gemini-cli"), [
    "default",
    "off",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(
    getSupportedReasoningEfforts("gemini-cli", { agySuffixes: ["high", "low", "xhigh"] }),
    ["low", "high", "xhigh"],
  );
  assert.deepEqual(getSupportedReasoningEfforts("openai-compatible"), [
    "default",
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(getSupportedReasoningEfforts("demo"), ["default"]);
});

test("reasoning-effort: cross-CLI degradation mapping", () => {
  // DeepSeek Harness
  assert.equal(mapEffortForDeepSeekHarness("default"), undefined);
  assert.equal(mapEffortForDeepSeekHarness("off"), "off");
  assert.equal(mapEffortForDeepSeekHarness("minimal"), "low");
  assert.equal(mapEffortForDeepSeekHarness("low"), "low");
  assert.equal(mapEffortForDeepSeekHarness("medium"), "high");
  assert.equal(mapEffortForDeepSeekHarness("high"), "high");
  assert.equal(mapEffortForDeepSeekHarness("xhigh"), "max");
  assert.equal(mapEffortForDeepSeekHarness("max"), "max");

  // Claude Code CLI
  assert.equal(mapEffortForClaudeCli("default"), undefined);
  assert.equal(mapEffortForClaudeCli("off"), undefined);
  assert.equal(mapEffortForClaudeCli("minimal"), "low");
  assert.equal(mapEffortForClaudeCli("low"), "low");
  assert.equal(mapEffortForClaudeCli("medium"), "medium");
  assert.equal(mapEffortForClaudeCli("high"), "high");
  assert.equal(mapEffortForClaudeCli("xhigh"), "xhigh");
  assert.equal(mapEffortForClaudeCli("max"), "max");

  // CodeBuddy CLI
  assert.equal(mapEffortForCodeBuddyCli("default"), undefined);
  assert.equal(mapEffortForCodeBuddyCli("off"), undefined);
  assert.equal(mapEffortForCodeBuddyCli("minimal"), "minimal");
  assert.equal(mapEffortForCodeBuddyCli("max"), "max");

  // Codex CLI
  assert.equal(mapEffortForCodexCli("default"), undefined);
  assert.equal(mapEffortForCodexCli("off"), undefined);
  assert.equal(mapEffortForCodexCli("minimal"), "minimal");
  assert.equal(mapEffortForCodexCli("xhigh"), "xhigh");
  assert.equal(mapEffortForCodexCli("max"), "xhigh");

  // OpenCode CLI
  assert.equal(mapEffortForOpenCodeCli("default"), undefined);
  assert.equal(mapEffortForOpenCodeCli("off"), undefined);
  assert.equal(mapEffortForOpenCodeCli("minimal"), "minimal");
  assert.equal(mapEffortForOpenCodeCli("max"), "max");

  // Antigravity ACP (unsuffixed)
  assert.equal(mapEffortForAgyAcp("default"), undefined);
  assert.equal(mapEffortForAgyAcp("off"), "off");
  assert.equal(mapEffortForAgyAcp("minimal"), "minimal");
  assert.equal(mapEffortForAgyAcp("max"), "max");

  // Pi Harness
  assert.equal(mapEffortForPiHarness(undefined), "off");
  assert.equal(mapEffortForPiHarness("default"), "off");
  assert.equal(mapEffortForPiHarness("off"), "off");
  assert.equal(mapEffortForPiHarness("minimal"), "minimal");
  assert.equal(mapEffortForPiHarness("max"), "max");
});

test("reasoning-effort: Antigravity model folding and slug resolution", () => {
  assert.deepEqual(splitAgyModelEffortSuffix("gemini-4-hydrogen-xhigh"), {
    baseModel: "gemini-4-hydrogen",
    suffix: "xhigh",
  });
  assert.deepEqual(splitAgyModelEffortSuffix("gemini-pro-orchestrator-neon"), {
    baseModel: "gemini-pro-orchestrator-neon",
    suffix: null,
  });

  const folded = foldAgyModels(AGY_PLUGIN_PRESET_MODELS);
  const hydrogen = folded.find((e) => e.baseModel === "gemini-4-hydrogen");
  assert.ok(hydrogen);
  assert.equal(hydrogen.isSuffixed, true);
  assert.deepEqual(hydrogen.suffixes, ["low", "medium", "high", "xhigh"]);

  const opus = folded.find((e) => e.baseModel === "claude-opus-5-5");
  assert.ok(opus);
  assert.equal(opus.isSuffixed, true);
  assert.deepEqual(opus.suffixes, ["low", "medium", "high"]);

  const orch = folded.find((e) => e.baseModel === "gemini-pro-orchestrator");
  assert.ok(orch);
  assert.equal(orch.isSuffixed, false);
  assert.deepEqual(orch.suffixes, []);

  // Slug resolution
  assert.equal(
    resolveAgyModelWithEffort("gemini-4-hydrogen", "xhigh", hydrogen.suffixes),
    "gemini-4-hydrogen-xhigh",
  );
  assert.equal(
    resolveAgyModelWithEffort("gemini-4-hydrogen-low", "max", hydrogen.suffixes),
    "gemini-4-hydrogen-xhigh",
  );
  assert.equal(
    resolveAgyModelWithEffort("claude-opus-5-5", "max", opus.suffixes),
    "claude-opus-5-5-high",
  );
  assert.equal(
    resolveAgyModelWithEffort("claude-opus-5-5", "off", opus.suffixes),
    "claude-opus-5-5-low",
  );
  assert.equal(
    resolveAgyModelWithEffort("gemini-pro-orchestrator", "high", []),
    "gemini-pro-orchestrator",
  );
});

test("reasoning-effort: snapping & display labels + DSH 4 preset models", () => {
  assert.equal(snapReasoningEffortToSupported("medium", ["default", "off", "low", "high", "max"]), "low");
  assert.equal(snapReasoningEffortToSupported("max", ["default", "minimal", "low", "medium", "high", "xhigh"]), "xhigh");
  assert.equal(formatReasoningEffortLabel("default", "zh-CN"), "默认");
  assert.equal(formatReasoningEffortLabel("default", "en"), "Default");
  assert.equal(formatReasoningEffortLabel("max", "zh-CN"), "Max");

  assert.deepEqual(DEEPSEEK_HARNESS_PRESET_MODELS, [
    "deepseek-account/deepseek-flash",
    "deepseek-account/deepseek-v4-pro",
    "deepseek-official/deepseek-flash",
    "deepseek-official/deepseek-v4-pro",
  ]);
});

test("supportsFastMode: true ONLY for codex-cli and claude-cli", () => {
  assert.equal(supportsFastMode("codex-cli"), true);
  assert.equal(supportsFastMode("claude-cli"), true);
  for (const mode of [
    "deepseek-harness",
    "gemini-cli",
    "codebuddy-cli",
    "opencode-cli",
    "ollama",
    "ninerouter",
    "zengate",
    "openai-compatible",
    "demo",
    "",
    undefined,
    null,
  ]) {
    assert.equal(supportsFastMode(mode), false, `expected supportsFastMode(${String(mode)}) === false`);
  }
});
