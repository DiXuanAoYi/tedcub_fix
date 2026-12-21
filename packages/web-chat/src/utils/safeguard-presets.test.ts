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

test("BUILTIN_PROMPT_PRESETS contains all 23 presets across general + 4 model families", () => {
  assert.equal(BUILTIN_PROMPT_PRESETS.length, 23);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "general").length, 8);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "deepseek").length, 4);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "codex").length, 3);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "claude").length, 4);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "gemini").length, 4);
  assert.equal(inferPromptModelFamily("claude-cli", ""), "claude");
  assert.equal(inferPromptModelFamily("openai-compatible", "deepseek-chat"), "deepseek");
  assert.equal(inferPromptModelFamily("", "some-unknown-model"), "general");
  // 模式名带 openai-compatible 时仍归到 codex 族（不误判成通用）。
  assert.equal(inferPromptModelFamily("openai-compatible", "some-unknown-model"), "codex");

  // DeepSeek 的「极限高效直出」已拆成两张不矛盾的预设：求快 / 求质各一张。
  const dsDefault = BUILTIN_PROMPT_PRESETS.find((p) => p.family === "deepseek" && p.isDefault)!;
  assert.equal(dsDefault.id, "ds_fast_direct");
  assert.ok(!dsDefault.template.includes("unlimited"));
  const dsQuality = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "ds_quality_unlimited")!;
  assert.ok(dsQuality.template.includes("unlimited"));

  // Gemini 新增「直球纠偏·默认唱反调」三条核心指令。
  const gemBlunt = BUILTIN_PROMPT_PRESETS.find((p) => p.family === "gemini" && p.id === "gemini_blunt_challenge")!;
  assert.ok(gemBlunt.template.includes("默认唱反调"));
  assert.ok(gemBlunt.template.includes("原始数据"));
  assert.ok(gemBlunt.template.includes("最差的 3 件事"));

  // 通用分组已内置精炼直给 / 土豆姐·100倍突破 / 土豆姐·去小作文 / Karpathy·外科手术 / 结构化开发 / 视觉创作。
  const generalNames = BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "general").map((p) => p.name);
  assert.ok(generalNames.includes("精炼直给"));
  assert.ok(generalNames.includes("土豆姐·100倍突破"));
  assert.ok(generalNames.includes("土豆姐·去小作文"));
  assert.ok(generalNames.includes("Karpathy·外科手术"));
  assert.ok(generalNames.includes("结构化开发"));
  assert.ok(generalNames.includes("视觉/创作"));

  const out = buildOptimizedPrompt({
    rawInput: "修一下端口冲突",
    preset: dsDefault,
    modifierIds: ["conclusion-first"],
  });
  assert.ok(out.includes("【协作指引 · 极限高效直出】"));
  assert.ok(out.includes("首句直接给结论"));
  assert.ok(out.includes("修一下端口冲突"));
  // 预览即最终效果：四个叠加条件（含 +结论先行）都必须显式出现。
  assert.ok(out.includes("【附加要求】"));
});

test("preset groups & custom preset helpers support add/remove management", () => {
  // 5 个内置分组（通用 + 4 个模型族）必须覆盖全部内置预设的 family，且「通用」排第一。
  assert.equal(BUILTIN_PROMPT_GROUPS.length, 5);
  assert.equal(BUILTIN_PROMPT_GROUPS[0].id, "general");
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
