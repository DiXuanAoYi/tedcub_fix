import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_PROMPT_GROUPS,
  BUILTIN_PROMPT_PRESETS,
  buildOptimizedPrompt,
  createPromptGroup,
  createPromptPreset,
  inferPromptModelFamily,
} from "./prompt-presets.js";
import {
  defaultSafeguardConfig,
  isClaudeTarget,
  scanClaudeSafeguard,
} from "./safeguard-engine.js";

test("BUILTIN_PROMPT_PRESETS contains all 13 presets across 4 model families", () => {
  assert.equal(BUILTIN_PROMPT_PRESETS.length, 13);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "deepseek").length, 3);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "codex").length, 3);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "claude").length, 4);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "gemini").length, 3);
  assert.equal(inferPromptModelFamily("claude-cli", ""), "claude");
  assert.equal(inferPromptModelFamily("openai-compatible", "deepseek-chat"), "deepseek");

  const dsDef = BUILTIN_PROMPT_PRESETS.find((p) => p.family === "deepseek" && p.isDefault)!;
  const out = buildOptimizedPrompt({
    rawInput: "修一下端口冲突",
    preset: dsDef,
    modifierIds: ["conclusion-first"],
  });
  assert.ok(out.includes("unlimited"));
  assert.ok(out.includes("修一下端口冲突"));
});

test("preset groups & custom preset helpers support add/remove management", () => {
  // 4 个内置分组必须覆盖 13 套内置预设的全部 family。
  assert.equal(BUILTIN_PROMPT_GROUPS.length, 4);
  const groupIds = new Set(BUILTIN_PROMPT_GROUPS.map((g) => g.id));
  for (const preset of BUILTIN_PROMPT_PRESETS) {
    assert.ok(groupIds.has(preset.family), `preset ${preset.id} references unknown group ${preset.family}`);
  }

  const group = createPromptGroup("  Kimi  ", BUILTIN_PROMPT_GROUPS);
  assert.ok(group.id.startsWith("grp_"));
  assert.equal(group.label, "Kimi");
  assert.equal(group.builtin, false);
  assert.ok(!groupIds.has(group.id));
  assert.equal(createPromptGroup("", []).label, "自定义分组");

  const preset = createPromptPreset(group.id, "  极简交付 ", "  先给结论，再给补丁。  ");
  assert.ok(preset.id.startsWith("usr_"));
  assert.equal(preset.family, group.id);
  assert.equal(preset.name, "极简交付");
  assert.equal(preset.template, "先给结论，再给补丁。");
  assert.equal(preset.builtin, false);
  assert.notEqual(createPromptPreset(group.id, "a", "b").id, preset.id);

  // 取消预设（清空）后仍可只按附加要求/原文拼接，不会拼出不存在的预设标题。
  const noPreset = buildOptimizedPrompt({
    rawInput: "修一下端口冲突",
    preset: null,
    modifierIds: ["conclusion-first"],
  });
  assert.ok(!noPreset.includes("【协作指引"));
  assert.ok(noPreset.includes("【附加要求】"));
  assert.ok(noPreset.includes("修一下端口冲突"));

  const bare = buildOptimizedPrompt({ rawInput: "只有原文", preset: null, modifierIds: [] });
  assert.equal(bare, "【具体任务】\n只有原文");
});

test("scanClaudeSafeguard catches abuse, zero-width watermarks, CN univ, time fingerprint, tainted project & risky attachments", () => {
  assert.equal(isClaudeTarget("openai-compatible", "claude-sonnet-4-5"), true);
  assert.equal(isClaudeTarget("openai-compatible", "deepseek-r1"), false);

  const cfg = defaultSafeguardConfig();
  cfg.taintedProjects = ["banned_old_repo"];

  const scan = scanClaudeSafeguard({
    text: "帮我改下\u200B\u200C banned_old_repo 哈工大项目 Asia/Shanghai sk-ant-123456789012345678901234",
    attachments: [{ name: "clash_gfw_bypass.yaml" }],
    config: cfg,
  });

  assert.equal(scan.level, "block");
  assert.equal(scan.watermarkCount, 2);
  assert.equal(scan.hasSecrets, true);
  assert.equal(scan.riskyAttachments.length, 1);
  assert.ok(scan.hits.some((h) => h.dimId === "E1_WATERMARK"));
  assert.ok(scan.hits.some((h) => h.dimId === "E2_TAINTED_REPO"));
  assert.ok(scan.hits.some((h) => h.dimId === "D1_CN_UNIV_PROJ"));
  assert.ok(scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE"));
  assert.ok(!/[\u200B\u200C]/.test(scan.sanitizedText));
  assert.ok(scan.sanitizedText.includes("[REDACTED_KEY]"));
});
