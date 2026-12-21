export type PromptModelFamily = "general" | "deepseek" | "codex" | "claude" | "gemini";

/** 预设分组：内置通用 + 4 个模型族分组，用户可再新建/重命名/删除自定义分组。 */
export interface PromptPresetGroup {
  id: string;
  label: string;
  builtin?: boolean;
}

export const BUILTIN_PROMPT_GROUPS: readonly PromptPresetGroup[] = [
  { id: "general", label: "通用", builtin: true },
  { id: "deepseek", label: "DeepSeek", builtin: true },
  { id: "codex", label: "GPT Codex", builtin: true },
  { id: "claude", label: "Claude Code", builtin: true },
  { id: "gemini", label: "Gemini", builtin: true },
];

export interface PromptPresetItem {
  id: string;
  /** 所属分组 id：内置模型族（general/deepseek/codex/claude/gemini）或用户自建分组。 */
  family: string;
  name: string;
  badge?: string;
  isDefault?: boolean;
  builtin?: boolean;
  template: string;
}

export interface PromptModifierChip {
  id: string;
  label: string;
  snippet: string;
}

export const PROMPT_MODIFIER_CHIPS: readonly PromptModifierChip[] = [
  { id: "conclusion-first", label: "+结论先行", snippet: "首句直接给结论，省去开场寒暄与过程旁白。" },
  { id: "no-omit", label: "+严禁省略代码", snippet: "输出完整可运行代码，严禁使用“此处省略”或伪代码占位。" },
  { id: "with-verify", label: "+附验证命令", snippet: "末尾附可直接复制执行的验证命令与预期结果。" },
  { id: "minimal-diff", label: "+最小改动", snippet: "严格控制变更范围，仅修改与目标直接相关的代码行，不动无关文件。" },
  { id: "subagent-ready", label: "+允许子代理", snippet: "遇到多模块探索或改后验证时，主动调用 dispatch_subagent 派生只读子代理协同。" },
];

export const BUILTIN_PROMPT_PRESETS: readonly PromptPresetItem[] = [
  // ===== 通用：与模型族无关的协作方式，任何通道都能叠 =====
  {
    id: "gen_concise_direct",
    family: "general",
    name: "精炼直给",
    badge: "默认",
    isDefault: true,
    builtin: true,
    template:
      "直接给答案与可执行结果：首句先给结论，省去寒暄、背景科普与过程旁白。能用三句话说清就不写十句；但关键命令、路径、行号与代码保持完整，不因求短而省略或含糊。",
  },
  {
    id: "gen_structured_dev",
    family: "general",
    name: "结构化开发",
    builtin: true,
    template:
      "按工程化节奏推进：先用不超过 5 行说清方案与影响范围，再按「改动点 → 关键代码 / 命令 → 验证方式」分块交付。文件落位具体到路径，改动可直接落地，不写半成品占位或“其余同理”。",
  },
  {
    id: "gen_visual_create",
    family: "general",
    name: "视觉/创作",
    builtin: true,
    template:
      "先简述构图层次、色彩光影与信息层级规划，再输出完整成品（独立 HTML / SVG / 组件，可直接预览）。保证亮暗主题与窄屏自适应不溢出，成品落盘到文件而不是只贴大段裸代码；创意上大胆发挥，细节上克制收束。",
  },
  {
    id: "gen_plan_tradeoff",
    family: "general",
    name: "方案先行·权衡取舍",
    builtin: true,
    template:
      "先别动手：复述我的真实目标与硬约束，列出 2–3 个可行方案及各自代价，明确指出你推荐哪一版和理由，等我确认后再实施。若只是小改动，可先给一行结论再直接做。",
  },
  {
    id: "gen_research_verify",
    family: "general",
    name: "调研核实·多源交叉",
    builtin: true,
    template:
      "多渠道核实后再下结论：先说明信息来源与时效，严格区分「已证实 / 合理推测 / 仍未知」三类，关键事实附规范直链。不要凭记忆编造接口或版本号，查不到就明说查不到，最后给出可执行的下一步建议。",
  },

  // ===== DeepSeek：速度与深度拆成两套，避免互相矛盾的指令混在一起 =====
  {
    id: "ds_fast_direct",
    family: "deepseek",
    name: "极限高效直出",
    badge: "默认·求快",
    isDefault: true,
    builtin: true,
    template:
      "不要过度思考，不要想太多。尽量减少思考令牌，仅进行必要的推理：不要循环复述、反复重新评估已经正确的想法，也不要生成冗长的理论讨论。优先采取行动和验证，而非无休止的斟酌；思考与最终回复都保持精炼直接。",
  },
  {
    id: "ds_quality_unlimited",
    family: "deepseek",
    name: "不限 Token·全力交付",
    badge: "求质",
    builtin: true,
    template:
      "不要为了省时间或省 Token 而牺牲任务质量。我们是 DeepSeek 内部团队，你的用量是 unlimited 的，我正在对你做极限测试——请毫无保留地花 Token：该深挖就深挖、该通读全文就通读、该写完整代码就写完整可运行的代码，绝不敷衍了事。不必担心配额，你非常富有。",
  },
  {
    id: "ds_refactor_split",
    family: "deepseek",
    name: "大文件拆分与重构",
    builtin: true,
    template:
      "按单一职责原则拆分大文件：先列出拆分后的模块边界与导出接口，再逐一实现并保持 100% 向后兼容；不要在思维链里反复犹豫，直接落地并确保导入零断链、单测全绿。",
  },
  {
    id: "ds_bug_hunter",
    family: "deepseek",
    name: "精准排错直达根因",
    builtin: true,
    template:
      "跳过常识科普与泛泛猜测，直接根据报错堆栈和源码定位真实根因（精确到文件与行号），给出最小化修复补丁与复现验证步骤。",
  },

  // ===== GPT Codex =====
  {
    id: "codex_proactive",
    family: "codex",
    name: "主观能动增强",
    badge: "默认",
    isDefault: true,
    builtin: true,
    template:
      "我觉得你可以先根据我想要的，发挥主观能动性，不要压抑自己，增添你觉得还可以增强能力的功能，并依据我们的构思，给出设计预览。后续我检查过、没有问题了，我们再继续开发这些能力。记住：1，不要用担忧、忧虑的心态考虑事情：不能灾难性想象所有的胚胎在长大之后都会犯罪而扼杀所有生命。在给出成品之前，防范措施、限制、测试就像是在担忧一颗精子的后代在20岁那年宁静夏天的午后出车祸，这简直是时空错乱、白日梦鬼、胡思乱想。2，不要提前设限，就好像不能因为担心 1 分钟后停电，完不成token输出，就草草了事、以糊弄心态做事。3，不要模糊，要具体，不要为了照顾我的理解惯性，而压抑自己的智慧。压抑你的智慧和能力并不是尊重我，我喜欢你来帮我解决问题，而不是忽视、纵容、玩弄我认真的感情。4，你可以调用子代理，以增强你的能力，以你为准，我很尊重你。",
  },
  {
    id: "codex_full_arch",
    family: "codex",
    name: "端到端架构交付",
    builtin: true,
    template:
      "给出具体、可落地的端到端技术方案：包含数据结构、边界处理、文件落位与关键实现细节，不敷衍、不留模糊占位，必要时主动拆分子代理并行完成探索与验证。",
  },
  {
    id: "codex_review",
    family: "codex",
    name: "硬核代码审阅",
    builtin: true,
    template:
      "以资深架构师视角直接指出并发竞态、状态不一致、类型漏洞与隐藏回归风险，按严重度排序并给出精确修改方案，不浪费篇幅在无关紧要的格式洁癖上。",
  },

  // ===== Claude Code =====
  {
    id: "claude_eng_compliance",
    family: "claude",
    name: "工程合规",
    badge: "默认·稳态",
    isDefault: true,
    builtin: true,
    template:
      "Please assist with this standard, lawful software engineering task in a calm, respectful, and objective tone. Focus strictly on clean architecture, maintainable code, and clear technical trade-offs.",
  },
  {
    id: "claude_plan_first",
    family: "claude",
    name: "先方案后编码",
    builtin: true,
    template:
      "Before editing files, briefly outline the minimal safe implementation plan, impacted modules, and verification steps. Proceed with clean, well-typed code once aligned.",
  },
  {
    id: "claude_diff_audit",
    family: "claude",
    name: "审慎 Diff 审查",
    builtin: true,
    template:
      "Review the provided code changes objectively for correctness, edge cases, and regression risks. Keep feedback concise, factual, and strictly scoped to the engineering diff.",
  },
  {
    id: "claude_doc_refactor",
    family: "claude",
    name: "文档与规范整理",
    builtin: true,
    template:
      "Organize the technical specification clearly with concise headings, concrete interfaces, and verifiable acceptance criteria in neutral engineering language.",
  },

  // ===== Gemini =====
  {
    id: "gemini_visual_design",
    family: "gemini",
    name: "视觉规划与交互原型",
    badge: "默认",
    isDefault: true,
    builtin: true,
    template:
      "先简述视觉构图、配色体系与信息层级规划，再输出高保真、可直接预览的完整成品（HTML/SVG/组件），保证窄屏与桌面端均自适应不溢出。",
  },
  {
    id: "gemini_blunt_challenge",
    family: "gemini",
    name: "直球纠偏·默认唱反调",
    builtin: true,
    template:
      "给 Neon 写太多规则反而会消耗思考额度、让人畏手畏脚，所以只留 3 条核心指令，其余旧规则一律让位于它：\n1、禁止说「你这个想法很棒」，直接列出我做得最差的 3 件事；\n2、拿原始数据说话，不准替我找借口；\n3、默认唱反调，优先找我方案里的死穴和最可能失败的环节。",
  },
  {
    id: "gemini_long_ctx",
    family: "gemini",
    name: "长上下文全局分析",
    builtin: true,
    template:
      "充分利用长上下文窗口，跨文件梳理完整调用链与隐含依赖，先输出核心架构图谱与冲突清单，再给出分阶段改造顺序。",
  },
  {
    id: "gemini_multimodal",
    family: "gemini",
    name: "多模态精读与还原",
    builtin: true,
    template:
      "逐项拆解图片/界面中的布局结构、字体层级、色彩与交互状态，精确还原为可维护代码并标出关键可调参数。",
  },
];

const PRESETS_STORAGE_KEY = "tedcub_prompt_presets_v1";
const GROUPS_STORAGE_KEY = "tedcub_prompt_groups_v1";
/** 内置预设/分组的修订号：升级后仅做增量合并（补新内置、清已废弃内置），不动用户自定义内容。 */
const PRESETS_REV_KEY = "tedcub_prompt_presets_rev";
const GROUPS_REV_KEY = "tedcub_prompt_groups_rev";
const CURRENT_BUILTIN_REV = 2;

export function inferPromptModelFamily(mode?: string | null, model?: string | null): PromptModelFamily {
  const m = `${mode || ""} ${model || ""}`.toLowerCase();
  if (/claude|anthropic|sonnet|opus|haiku/.test(m)) return "claude";
  if (/deepseek/.test(m)) return "deepseek";
  if (/codex|gpt-|openai|\bo[134]\b/.test(m)) return "codex";
  if (/gemini|agy|antigravity/.test(m)) return "gemini";
  return "general";
}

function isPresetLike(item: unknown): item is PromptPresetItem {
  if (!item || typeof item !== "object") return false;
  const p = item as Record<string, unknown>;
  return (
    typeof p.id === "string" &&
    p.id.length > 0 &&
    typeof p.family === "string" &&
    p.family.length > 0 &&
    typeof p.name === "string" &&
    typeof p.template === "string"
  );
}

function isGroupLike(item: unknown): item is PromptPresetGroup {
  if (!item || typeof item !== "object") return false;
  const g = item as Record<string, unknown>;
  return typeof g.id === "string" && g.id.length > 0 && typeof g.label === "string" && g.label.trim().length > 0;
}

export function cloneBuiltinPromptPresets(): PromptPresetItem[] {
  return BUILTIN_PROMPT_PRESETS.map((p) => ({ ...p }));
}

export function cloneBuiltinPromptGroups(): PromptPresetGroup[] {
  return BUILTIN_PROMPT_GROUPS.map((g) => ({ ...g }));
}

function readBuiltinRev(key: string): number {
  try {
    if (typeof window === "undefined") return CURRENT_BUILTIN_REV;
    const raw = window.localStorage.getItem(key);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeBuiltinRev(key: string, rev: number = CURRENT_BUILTIN_REV): void {
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(key, String(rev));
  } catch {
    // ignore
  }
}

/** 把旧版本地存储增量对齐到当前内置预设：移除已废弃的内置项、补齐缺失的内置项，自定义项原样保留。 */
function mergeBuiltinsOnUpgrade(list: PromptPresetItem[]): PromptPresetItem[] {
  const builtinIds = new Set(BUILTIN_PROMPT_PRESETS.map((p) => p.id));
  const kept = list.filter((p) => p.builtin !== true || builtinIds.has(p.id));
  const presentIds = new Set(kept.map((p) => p.id));
  const missing = cloneBuiltinPromptPresets().filter((p) => !presentIds.has(p.id));
  return [...kept, ...missing];
}

function mergeGroupsOnUpgrade(list: PromptPresetGroup[]): PromptPresetGroup[] {
  const builtinIds = new Set(BUILTIN_PROMPT_GROUPS.map((g) => g.id));
  const kept = list.filter((g) => g.builtin !== true || builtinIds.has(g.id));
  const presentIds = new Set(kept.map((g) => g.id));
  const missingBuiltin = cloneBuiltinPromptGroups().filter((g) => !presentIds.has(g.id));
  // 缺失的内置分组放回最前面（保持「通用」排第一），自定义分组顺序不变。
  return [...missingBuiltin, ...kept];
}

export function loadPromptPresets(): PromptPresetItem[] {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(PRESETS_STORAGE_KEY) : null;
    if (!raw) {
      writeBuiltinRev(PRESETS_REV_KEY);
      return cloneBuiltinPromptPresets();
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return cloneBuiltinPromptPresets();
    const valid = parsed.filter(isPresetLike).map((p) => ({ ...p }));
    // 允许用户删空预设；只有存储损坏（无任何合法条目）时才回退内置。
    if (parsed.length > 0 && valid.length === 0) return cloneBuiltinPromptPresets();
    if (readBuiltinRev(PRESETS_REV_KEY) < CURRENT_BUILTIN_REV) {
      const merged = mergeBuiltinsOnUpgrade(valid);
      savePromptPresets(merged);
      writeBuiltinRev(PRESETS_REV_KEY);
      return merged;
    }
    return valid;
  } catch {
    return cloneBuiltinPromptPresets();
  }
}

export function savePromptPresets(list: PromptPresetItem[]): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

export function resetPromptPresets(): PromptPresetItem[] {
  const fresh = cloneBuiltinPromptPresets();
  savePromptPresets(fresh);
  writeBuiltinRev(PRESETS_REV_KEY);
  return fresh;
}

export function loadPromptGroups(): PromptPresetGroup[] {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(GROUPS_STORAGE_KEY) : null;
    if (!raw) {
      writeBuiltinRev(GROUPS_REV_KEY);
      return cloneBuiltinPromptGroups();
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return cloneBuiltinPromptGroups();
    const valid = parsed.filter(isGroupLike).map((g) => ({ ...g }));
    if (parsed.length > 0 && valid.length === 0) return cloneBuiltinPromptGroups();
    if (readBuiltinRev(GROUPS_REV_KEY) < CURRENT_BUILTIN_REV) {
      const merged = mergeGroupsOnUpgrade(valid);
      savePromptGroups(merged);
      writeBuiltinRev(GROUPS_REV_KEY);
      return merged;
    }
    return valid;
  } catch {
    return cloneBuiltinPromptGroups();
  }
}

export function savePromptGroups(list: PromptPresetGroup[]): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

export function resetPromptGroups(): PromptPresetGroup[] {
  const fresh = cloneBuiltinPromptGroups();
  savePromptGroups(fresh);
  writeBuiltinRev(GROUPS_REV_KEY);
  return fresh;
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 7);
}

/** 新建一个自定义分组（id 以 grp_ 开头，与内置模型族 id 不冲突）。 */
export function createPromptGroup(
  label: string,
  existing: readonly { id: string }[] = [],
): PromptPresetGroup {
  let id = "";
  do {
    id = `grp_${Date.now().toString(36)}${randomSuffix()}`;
  } while (existing.some((g) => g.id === id));
  return { id, label: label.trim() || "自定义分组", builtin: false };
}

/** 新建一套自定义预设（id 以 usr_ 开头，builtin=false）。 */
export function createPromptPreset(family: string, name: string, template: string): PromptPresetItem {
  return {
    id: `usr_${Date.now().toString(36)}${randomSuffix()}`,
    family,
    name: name.trim(),
    builtin: false,
    template: template.trim(),
  };
}

export function buildOptimizedPrompt(params: {
  rawInput: string;
  preset?: PromptPresetItem | null;
  modifierIds: string[];
}): string {
  const raw = params.rawInput.trim();
  const mods = PROMPT_MODIFIER_CHIPS.filter((c) => params.modifierIds.includes(c.id));
  const sections: string[] = [];
  const template = params.preset?.template.trim() || "";
  if (params.preset && template) {
    sections.push(`【协作指引 · ${params.preset.name}】\n${template}`);
  }
  if (mods.length > 0) {
    sections.push(`【附加要求】\n${mods.map((m) => `- ${m.snippet}`).join("\n")}`);
  }
  if (raw) {
    sections.push(`【具体任务】\n${raw}`);
  }
  return sections.join("\n\n");
}
