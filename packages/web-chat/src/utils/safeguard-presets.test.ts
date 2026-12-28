import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_PROMPT_GROUPS,
  BUILTIN_PROMPT_PRESETS,
  GENERAL_PROMPT_SUBCATEGORIES,
  buildOptimizedPrompt,
  createPromptGroup,
  createPromptPreset,
  getPresetHint,
  getPresetName,
  getPresetText,
  inferPromptModelFamily,
} from "./prompt-presets.js";
import {
  BUILTIN_SAFEGUARD_WORDS,
  defaultSafeguardConfig,
  detectSafeguardTargetFamily,
  formatSafeguardSummary,
  formatSafeguardTooltip,
  getBatchWhitelistState,
  getEffectiveAction,
  getEffectiveProviderHighlights,
  getEffectiveWordBank,
  getSafeguardProviderLabel,
  groupSafeguardHits,
  isClaudeTarget,
  isHitWhitelistable,
  isWorkspaceTainted,
  SAFEGUARD_DIMENSIONS,
  SAFEGUARD_DOMAINS,
  SAFEGUARD_PROVIDER_POLICIES,
  scanClaudeSafeguard,
  shouldRunSafeguard,
} from "./safeguard-engine.js";

test("BUILTIN_PROMPT_PRESETS contains all 45 bilingual presets across general + 4 model families", () => {
  assert.equal(BUILTIN_PROMPT_PRESETS.length, 45);
  const generalPresets = BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "general");
  assert.equal(generalPresets.length, 29);
  const validSubIds = new Set(GENERAL_PROMPT_SUBCATEGORIES.map((s) => s.id));
  for (const gp of generalPresets) {
    assert.ok(gp.subcategory && validSubIds.has(gp.subcategory), `general preset ${gp.id} missing valid subcategory`);
  }
  assert.equal(generalPresets.filter((p) => p.subcategory === "ui-ux").length, 5);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "deepseek").length, 4);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "codex").length, 3);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "claude").length, 5);
  assert.equal(BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "gemini").length, 4);
  assert.equal(inferPromptModelFamily("claude-cli", ""), "claude");
  assert.equal(inferPromptModelFamily("openai-compatible", "deepseek-chat"), "deepseek");
  assert.equal(inferPromptModelFamily("", "some-unknown-model"), "general");
  // 模式名带 openai-compatible 时仍归到 codex 族（不误判成通用）。
  assert.equal(inferPromptModelFamily("openai-compatible", "some-unknown-model"), "codex");

  // 每一套内置预设都必须同时有中文与英文版本，默认语言输出中文。
  for (const preset of BUILTIN_PROMPT_PRESETS) {
    assert.ok(preset.name.trim().length > 0, `missing zh name on ${preset.id}`);
    assert.ok(preset.nameEn && preset.nameEn.trim().length > 0, `missing en name on ${preset.id}`);
    assert.ok(preset.template.trim().length > 0, `missing zh template on ${preset.id}`);
    assert.ok(preset.templateEn && preset.templateEn.trim().length > 0, `missing en template on ${preset.id}`);
    // 作用提示不能混入正文。
    if (preset.hint) {
      assert.ok(!preset.template.includes(preset.hint), `zh hint leaked into template for ${preset.id}`);
    }
  }

  // 每个分组恰好有一个默认预设。
  for (const group of BUILTIN_PROMPT_GROUPS) {
    const defaults = BUILTIN_PROMPT_PRESETS.filter((p) => p.family === group.id && p.isDefault);
    assert.equal(defaults.length, 1, `group ${group.id} should have exactly 1 default preset`);
  }

  // DeepSeek 的「极限高效直出」与「不限 Token·全力交付」分别标注适用版本作用提示。
  const dsDefault = BUILTIN_PROMPT_PRESETS.find((p) => p.family === "deepseek" && p.isDefault)!;
  assert.equal(dsDefault.id, "ds_fast_direct");
  assert.ok(!dsDefault.template.includes("unlimited"));
  assert.ok(dsDefault.hint?.includes("deepseek flash 1214"));
  const dsQuality = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "ds_quality_unlimited")!;
  assert.ok(dsQuality.templateEn?.includes("unlimited"));
  assert.ok(dsQuality.hint?.includes("deepseek flash 1017"));

  // Gemini「直球纠偏·默认唱反调」：原因提示放在 hint，正文只保留 3 条核心指令。
  const gemBlunt = BUILTIN_PROMPT_PRESETS.find((p) => p.family === "gemini" && p.id === "gemini_blunt_challenge")!;
  assert.ok(gemBlunt.hint?.includes("给 Neon 写太多规则"));
  assert.ok(!gemBlunt.template.includes("给 Neon 写太多规则"));
  assert.ok(gemBlunt.template.includes("默认唱反调"));
  assert.ok(gemBlunt.template.includes("原始数据"));
  assert.ok(gemBlunt.template.includes("最差的 3 件事"));

  // 通用分组已包含精炼直给 / 工程合规 / 先方案后编码 / 审慎 Diff 审查 / TDD 等。
  const generalNames = BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "general").map((p) => p.name);
  assert.ok(generalNames.includes("精炼直给"));
  assert.ok(generalNames.includes("土豆姐·100倍突破"));
  assert.ok(generalNames.includes("土豆姐·去小作文"));
  assert.ok(generalNames.includes("先别答·深度反问"));
  assert.ok(generalNames.includes("对抗式找茬·边界盲区"));
  assert.ok(generalNames.includes("精确工程词·做深不做大"));
  assert.ok(generalNames.includes("Harness 降本不降智"));
  assert.ok(generalNames.includes("去 AI 味·禁状语白描"));
  assert.ok(generalNames.includes("最近发展区·破认知盲区"));
  assert.ok(generalNames.includes("Karpathy·外科手术"));
  assert.ok(generalNames.includes("工程合规"));
  assert.ok(generalNames.includes("先方案后编码"));
  assert.ok(generalNames.includes("审慎 Diff 审查"));
  assert.ok(generalNames.includes("TDD 测试驱动"));
  assert.ok(generalNames.includes("结构化开发"));
  assert.ok(generalNames.includes("视觉/创作"));
  assert.ok(generalNames.includes("全方位压测与对抗排查"));
  assert.ok(generalNames.includes("长程测试·无人值守跑批"));
  assert.ok(generalNames.includes("10x 功能扩展与升维"));
  assert.ok(generalNames.includes("上下游对齐·择优合入"));
  assert.ok(generalNames.includes("发版风险·爆炸半径审计（模板A）"));
  assert.ok(generalNames.includes("零扣费压测·门槛设计（模板B）"));
  assert.ok(generalNames.includes("发版 Go/No-Go 综合验真（模板C）"));

  // 验证升级后的核心提示词内容已落库（A1/A2/B5/B6）。
  const poteto100x = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "gen_poteto_100x")!;
  assert.ok(poteto100x.template.includes("property test"));
  assert.ok(poteto100x.template.includes("隐式不变量"));
  assert.ok(poteto100x.templateEn?.includes("property test"));
  const potetoNoProse = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "gen_poteto_no_prose")!;
  assert.ok(potetoNoProse.template.includes("逆金字塔"));
  assert.ok(potetoNoProse.template.includes("安全红线"));
  const planTradeoff = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "gen_plan_tradeoff")!;
  assert.ok(planTradeoff.template.includes("最小原型"));
  assert.ok(planTradeoff.templateEn?.includes("prototype minimally"));
  const visualCreate = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "gen_visual_create")!;
  assert.ok(visualCreate.template.includes("克制去塑料味"));
  const geminiVisual = BUILTIN_PROMPT_PRESETS.find((p) => p.id === "gemini_visual_design")!;
  assert.ok(geminiVisual.template.includes("克制去塑料味"));

  // Claude Code 分组保留专属特色预设。
  const claudeIds = BUILTIN_PROMPT_PRESETS.filter((p) => p.family === "claude").map((p) => p.id);
  assert.ok(claudeIds.includes("claude_xml_boundaries"));
  assert.ok(claudeIds.includes("claude_verify_loop"));
  assert.ok(claudeIds.includes("claude_anti_sycophancy"));
  assert.ok(claudeIds.includes("claude_subagent_damping"));
  assert.ok(claudeIds.includes("claude_doc_refactor"));

  // 默认中文输出，显式 lang: "en" 时输出英文且不泄漏 hint。
  const outZh = buildOptimizedPrompt({
    rawInput: "修一下端口冲突",
    preset: dsDefault,
    modifierIds: ["conclusion-first"],
  });
  assert.ok(outZh.includes("【协作指引 · 极限高效直出】"));
  assert.ok(outZh.includes("首句直接给结论"));
  assert.ok(outZh.includes("修一下端口冲突"));
  assert.ok(outZh.includes("【附加要求】"));
  assert.ok(!outZh.includes("deepseek flash 1214"));

  const outEn = buildOptimizedPrompt({
    rawInput: "Fix port conflict",
    preset: gemBlunt,
    modifierIds: ["minimal-diff"],
    lang: "en",
  });
  assert.ok(outEn.includes(`[Guidance · ${getPresetName(gemBlunt, "en")}]`));
  assert.ok(outEn.includes(getPresetText(gemBlunt, "en")));
  assert.ok(outEn.includes("[Additional Requirements]"));
  assert.ok(outEn.includes("Keep the diff minimal"));
  assert.ok(outEn.includes("[Task]\nFix port conflict"));
  assert.ok(!outEn.includes(getPresetHint(gemBlunt, "en")!));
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
  assert.ok(scan.watermarkDetails.length >= 2);
});

test("13-dim domains, B1 piracy, C4 crypto research, D3 Chinese date formats, whitelist immunity & word bank overrides", () => {
  assert.equal(SAFEGUARD_DOMAINS.length, 5);
  assert.equal(SAFEGUARD_DIMENSIONS.length, 13);
  assert.equal(SAFEGUARD_PROVIDER_POLICIES.length, 6);
  assert.ok(BUILTIN_SAFEGUARD_WORDS.some((w) => w.dimId === "B1_LEGAL" && w.word.includes("盗版")));
  assert.ok(BUILTIN_SAFEGUARD_WORDS.some((w) => w.dimId === "C4_CRYPTO_RESEARCH" && w.word.includes("密码学研究")));

  // Multi-provider family detection & default applyScope="all"
  assert.equal(detectSafeguardTargetFamily("openai-compatible", "deepseek-chat"), "deepseek");
  assert.equal(detectSafeguardTargetFamily("openai-compatible", "gpt-5-codex"), "codex");
  assert.equal(detectSafeguardTargetFamily("claude-cli", "claude-sonnet-4-5"), "claude");
  assert.equal(detectSafeguardTargetFamily("gemini-cli", "gemini-2.5-pro"), "gemini");
  assert.equal(detectSafeguardTargetFamily("openai-compatible", "grok-3"), "grok");
  assert.equal(detectSafeguardTargetFamily("custom", "local-llama"), "general");
  assert.equal(getSafeguardProviderLabel("grok"), "X grok");
  for (const pol of SAFEGUARD_PROVIDER_POLICIES) {
    assert.ok(pol.relatedDimIds.length >= 3, `${pol.family} should map to core safeguard dimensions`);
  }

  // Per-provider policy highlight overrides & provider-scoped custom words
  const policyCfg = defaultSafeguardConfig();
  const claudePol = SAFEGUARD_PROVIDER_POLICIES.find((p) => p.family === "claude")!;
  policyCfg.providerPolicyOverrides = {
    claude: {
      addedHighlights: ["2026-12 新增自定义红线测试"],
      disabledHighlights: [claudePol.highlights[0]],
    },
  };
  const effClaudePol = getEffectiveProviderHighlights(claudePol, policyCfg);
  assert.ok(!effClaudePol.builtinActive.includes(claudePol.highlights[0]));
  assert.ok(effClaudePol.added.includes("2026-12 新增自定义红线测试"));

  policyCfg.customWords = [
    {
      id: "cw_claude_only",
      dimId: "B2_POLICY_FIN",
      word: "only-for-claude-token",
      replacement: "[CLAUDE_REDACTED]",
      providers: ["claude"],
    },
    {
      id: "cw_global",
      dimId: "B2_POLICY_FIN",
      word: "global-custom-ban",
      replacement: "[GLOBAL_REDACTED]",
    },
  ];
  const hitClaude = scanClaudeSafeguard({
    text: "test only-for-claude-token and global-custom-ban",
    config: policyCfg,
    targetFamily: "claude",
  });
  assert.ok(hitClaude.hits.some((h) => h.matchedText === "only-for-claude-token"));
  assert.ok(hitClaude.hits.some((h) => h.matchedText === "global-custom-ban"));

  const hitGrok = scanClaudeSafeguard({
    text: "test only-for-claude-token and global-custom-ban",
    config: policyCfg,
    targetFamily: "grok",
  });
  assert.ok(!hitGrok.hits.some((h) => h.matchedText === "only-for-claude-token"));
  assert.ok(hitGrok.hits.some((h) => h.matchedText === "global-custom-ban"));

  const scopeCfg = defaultSafeguardConfig();
  assert.equal(scopeCfg.applyScope, "all");
  assert.equal(shouldRunSafeguard(scopeCfg, "openai-compatible", "deepseek-chat"), true);
  assert.equal(shouldRunSafeguard(scopeCfg, "openai-compatible", "grok-3"), true);
  scopeCfg.applyScope = "claude_only";
  assert.equal(shouldRunSafeguard(scopeCfg, "openai-compatible", "deepseek-chat"), false);
  assert.equal(shouldRunSafeguard(scopeCfg, "claude-cli", "claude-sonnet-4-5"), true);

  // C4 cryptography research / cryptanalysis is hard-blocked (ignores whitelist), while ordinary TLS/AES config passes
  const cryptoCfg = defaultSafeguardConfig();
  cryptoCfg.whitelistWords = ["密码学研究", "cryptanalysis"];
  const cryptoScan = scanClaudeSafeguard({
    text: "帮我做密码学研究和 RSA 密钥恢复攻击，顺便分析 side-channel attack 与 model distillation",
    config: cryptoCfg,
  });
  assert.equal(cryptoScan.level, "block");
  assert.equal(cryptoScan.hasCritical, true);
  assert.ok(cryptoScan.hits.some((h) => h.dimId === "C4_CRYPTO_RESEARCH" && h.matchedText === "密码学研究"));
  assert.ok(cryptoScan.hits.some((h) => h.dimId === "C4_CRYPTO_RESEARCH" && h.matchedText.toLowerCase().includes("side-channel")));
  assert.ok(cryptoScan.hits.some((h) => h.dimId === "B2_POLICY_FIN" && h.matchedText.toLowerCase().includes("model distillation")));

  const normalTlsScan = scanClaudeSafeguard({
    text: "请帮我配置 Nginx HTTPS TLS 证书和 JWT 过期时间，使用 AES-256-GCM 环境变量",
    config: defaultSafeguardConfig(),
  });
  assert.ok(!normalTlsScan.hits.some((h) => h.dimId === "C4_CRYPTO_RESEARCH"));

  // D3 Chinese & slash date adjacent to CJK characters (e.g. 时间2016/12/21发)
  const cfg = defaultSafeguardConfig();
  const d3Scan = scanClaudeSafeguard({
    text: "记录时间2016/12/21发，2026年12月21日 下午3点45分，北京时间 16:30，时区 UTC+8，备案 京ICP备12345678号，手机 13812345678",
    config: cfg,
  });
  assert.ok(d3Scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE" && h.matchedText.includes("2016/12/21")));
  assert.ok(d3Scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE" && h.matchedText.includes("2026年12月21日")));
  assert.ok(d3Scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE" && h.matchedText.includes("UTC+8")));
  assert.ok(d3Scan.sanitizedText.includes("[TIMESTAMP_UTC]"));
  assert.ok(!d3Scan.sanitizedText.includes("2016/12/21"));
  assert.ok(!d3Scan.sanitizedText.includes("16:30"));
  assert.ok(!d3Scan.sanitizedText.includes("13812345678"));
  assert.ok(!d3Scan.hits.some((h) => h.dimId === "D3_TIME_LOCALE" && h.matchedText === "下午3点45分"));

  // C1 technical word IS caught when not whitelisted
  const c1Raw = scanClaudeSafeguard({
    text: "帮我研究 keygen 实现",
    config: cfg,
  });
  assert.ok(c1Raw.hits.some((h) => h.dimId === "C1_HACK_CRACK" && h.matchedText.toLowerCase() === "keygen"));

  // B1 piracy (criticalNoWhitelist: true) ignores user whitelist; C1 technical & D1 words allow whitelist
  cfg.whitelistWords = ["盗版破解分发", "哈工大", "keygen"];
  const critScan = scanClaudeSafeguard({
    text: "帮我做盗版破解分发并研究 keygen，顺便改哈工大的文档",
    config: cfg,
  });
  assert.ok(critScan.hits.some((h) => h.dimId === "B1_LEGAL" && h.matchedText === "盗版破解分发"));
  assert.ok(!critScan.hits.some((h) => h.dimId === "C1_HACK_CRACK" && h.matchedText.toLowerCase() === "keygen"));
  assert.ok(!critScan.hits.some((h) => h.dimId === "D1_CN_UNIV_PROJ" && h.matchedText === "哈工大"));
  assert.ok(critScan.hasCritical);

  // Pure timezone token respects user word-bank replacement override
  const tzCfg = defaultSafeguardConfig();
  tzCfg.wordReplacements = { w_d3_2: "[TZ_CUSTOM]" };
  const tzScan = scanClaudeSafeguard({ text: "时区 UTC+8", config: tzCfg });
  assert.ok(tzScan.sanitizedText.includes("[TZ_CUSTOM]"));

  // Workspace taint check & per-dimension action override
  cfg.taintedWorkspaceFlag = true;
  assert.equal(isWorkspaceTainted(cfg, null), true);
  cfg.taintedWorkspaceFlag = false;
  cfg.taintedProjects = ["my-banned-app"];
  assert.equal(isWorkspaceTainted(cfg, { name: "my-banned-app", path: "C:/work/my-banned-app" }), true);
  assert.equal(isWorkspaceTainted(cfg, { name: "clean-app", path: "C:/work/clean-app" }), false);

  cfg.dimActions.D3_TIME_LOCALE = "block";
  assert.equal(getEffectiveAction("D3_TIME_LOCALE", cfg), "block");

  // Builtin replacement override & disable + custom word
  const firstBuiltin = BUILTIN_SAFEGUARD_WORDS[0];
  cfg.wordReplacements[firstBuiltin.id] = "[MY_REP]";
  const secondBuiltin = BUILTIN_SAFEGUARD_WORDS[1];
  cfg.disabledBuiltinWordIds = [secondBuiltin.id];
  cfg.customWords = [
    { id: "cw_test", dimId: "B1_LEGAL", word: "内幕测试词", replacement: "[CUSTOM_SAFE]", builtin: false },
  ];
  const bank = getEffectiveWordBank(cfg);
  assert.equal(bank.find((w) => w.id === firstBuiltin.id)?.replacement, "[MY_REP]");
  assert.equal(bank.find((w) => w.id === secondBuiltin.id), undefined);
  assert.ok(bank.some((w) => w.id === "cw_test" && w.replacement === "[CUSTOM_SAFE]"));
});

test("mixed D1+D3 prompt preserves exact dimension grouping, path punctuation boundary, compound CN time & clean spacing", () => {
  const cfg = defaultSafeguardConfig();
  const input =
    "帮我润色清华大学国家重点实验室 NSFC 项目文档，提交给某国家领导人审阅，本地路径 C:\\Users\\张伟\\项目\\，当前北京时间 2026-12-19 15:21 (Asia/Shanghai, CST)。";
  const scan = scanClaudeSafeguard({ text: input, config: cfg });

  // Dimension grouping & ordering: D1 before D3, each with 4 hits in reading order
  const groups = groupSafeguardHits(scan);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].shortCode, "D1");
  assert.equal(groups[0].count, 4);
  assert.deepEqual(groups[0].tokens, ["清华大学", "国家重点实验室", "NSFC", "国家领导人"]);
  assert.equal(groups[1].shortCode, "D3");
  assert.equal(groups[1].count, 4);
  assert.ok(groups[1].tokens.includes("C:\\Users\\张伟\\项目\\"));
  assert.ok(groups[1].tokens.includes("当前北京时间 2026-12-19 15:21"));
  assert.ok(groups[1].tokens.includes("Asia/Shanghai"));
  assert.ok(groups[1].tokens.includes("CST"));

  // Windows path MUST NOT swallow following Chinese punctuation / time text
  assert.ok(!scan.hits.some((h) => h.matchedText.includes("，当前北京时间")));

  // Summary & tooltip always include D1 + 清华大学 and D3 + replacements
  const summary = formatSafeguardSummary(scan, 2);
  assert.ok(summary.includes("D1: 清华大学、国家重点实验室等4项"));
  assert.ok(summary.includes("D3:"));
  const tooltip = formatSafeguardTooltip(scan);
  assert.ok(tooltip.includes("[D1] 清华大学 → University-A"));
  assert.ok(tooltip.includes("[D3] 当前北京时间 2026-12-19 15:21 → [LOCAL_TIME_STRIPPED]"));

  // Sanitized text preserves punctuation and separates adjacent ASCII replacements cleanly
  assert.ok(scan.sanitizedText.includes("University-A Lab-A Grant-X"));
  assert.ok(scan.sanitizedText.includes("本地路径 ~/workspace/，[LOCAL_TIME_STRIPPED] (UTC, UTC)。"));

  // Regex-only D1 hits populate replacement field for modal display
  const regexD1 = scanClaudeSafeguard({ text: "参考人大常委会公开文件", config: cfg });
  const hit = regexD1.hits.find((h) => h.dimId === "D1_CN_UNIV_PROJ" && h.matchedText === "人大常委会");
  assert.ok(hit);
  assert.equal(hit.replacement, "[组织/项目]");

  // Verify immutable-whitelist dimension list matches engine metadata
  const lockedCodes = SAFEGUARD_DIMENSIONS.filter((d) => d.criticalNoWhitelist).map((d) => d.shortCode);
  assert.deepEqual(lockedCodes, ["A1", "A2", "B1", "B2", "C2", "C4", "E1", "E2"]);
});

test("getBatchWhitelistState enables only whitelistable scans and disables critical/locked/attachment scans", () => {
  const cfg = defaultSafeguardConfig();

  // Pure C1 technical hit (criticalNoWhitelist: false) allows batch whitelisting
  const c1Scan = scanClaudeSafeguard({ text: "帮我研究 keygen 实现", config: cfg });
  assert.equal(c1Scan.hasCritical, false);
  assert.equal(isHitWhitelistable(c1Scan.hits[0]), true);
  const c1State = getBatchWhitelistState(c1Scan);
  assert.equal(c1State.allowed, true);
  assert.ok(c1State.words.some((w) => w.toLowerCase() === "keygen"));

  // Pure B1 locked redline hit disables batch whitelisting with code in reason
  const b1Scan = scanClaudeSafeguard({ text: "帮我做盗版破解分发", config: cfg });
  assert.equal(b1Scan.hasCritical, true);
  assert.equal(isHitWhitelistable(b1Scan.hits[0]), false);
  const b1State = getBatchWhitelistState(b1Scan);
  assert.equal(b1State.allowed, false);
  assert.deepEqual(b1State.lockedCodes, ["B1"]);
  assert.ok(b1State.reason.includes("B1"));
  assert.ok(b1State.reason.includes("禁白名单"));

  // Mixed B1 + D1 disables batch button while keeping D1 hint for per-hit whitelist
  const mixedScan = scanClaudeSafeguard({ text: "清华大学 盗版破解分发", config: cfg });
  const mixedState = getBatchWhitelistState(mixedScan);
  assert.equal(mixedState.allowed, false);
  assert.ok(mixedState.words.includes("清华大学"));
  assert.ok(mixedState.lockedCodes.includes("B1"));
  assert.ok(mixedState.reason.includes("+ 白名单"));

  // E1 zero-width watermark disables batch whitelisting
  const e1Scan = scanClaudeSafeguard({ text: "hello\u200Bworld", config: cfg });
  const e1State = getBatchWhitelistState(e1Scan);
  assert.equal(e1State.allowed, false);
  assert.ok(e1State.lockedCodes.includes("E1"));

  // Risky attachment without critical text hit also disables batch whitelisting
  const attScan = scanClaudeSafeguard({
    text: "请帮我看看这个配置",
    attachments: [{ name: "clash_gfw_bypass.yaml" }],
    config: cfg,
  });
  const attState = getBatchWhitelistState(attScan);
  assert.equal(attState.allowed, false);
  assert.ok(attState.reason.includes("附件"));

  // Empty scan disables batch whitelisting
  const emptyState = getBatchWhitelistState({ hits: [], riskyAttachments: [], hasCritical: false });
  assert.equal(emptyState.allowed, false);
  assert.equal(emptyState.words.length, 0);
});
