export type PromptModelFamily = "general" | "deepseek" | "codex" | "claude" | "gemini";

/** 预设输出语言：默认中文，可一键切换英文。 */
export type PromptLanguage = "zh" | "en";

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

export interface PromptSubcategory {
  id: string;
  label: string;
  labelEn: string;
}

/** 「通用」分组下的二级子分类（仅在选中「通用」时展示筛选胶囊）。 */
export const GENERAL_PROMPT_SUBCATEGORIES: readonly PromptSubcategory[] = [
  { id: "ui-ux", label: "UI/UX 设计", labelEn: "UI/UX Design" },
  { id: "planning", label: "规划与对齐", labelEn: "Planning" },
  { id: "engineering", label: "编码与工程", labelEn: "Engineering" },
  { id: "review-release", label: "审查与发版", labelEn: "Review & Release" },
  { id: "writing-thinking", label: "写作与思考", labelEn: "Writing & Thinking" },
];

export interface PromptPresetItem {
  id: string;
  /** 所属分组 id：内置模型族（general/deepseek/codex/claude/gemini）或用户自建分组。 */
  family: string;
  /** 可选二级子分类 id（例如通用分组下的 ui-ux / planning / engineering / review-release / writing-thinking）。 */
  subcategory?: string;
  /** 默认中文名称 */
  name: string;
  /** 英文名称（可选；未填时回退 name） */
  nameEn?: string;
  badge?: string;
  badgeEn?: string;
  /** 作用/原因/适用版本提示（仅 UI 展示，不拼入发送给模型的正文） */
  hint?: string;
  hintEn?: string;
  isDefault?: boolean;
  builtin?: boolean;
  /** 默认中文提示词模板 */
  template: string;
  /** 英文提示词模板（可选；未填时回退 template） */
  templateEn?: string;
}

export interface PromptModifierChip {
  id: string;
  label: string;
  labelEn: string;
  snippet: string;
  snippetEn: string;
}

export const PROMPT_MODIFIER_CHIPS: readonly PromptModifierChip[] = [
  {
    id: "conclusion-first",
    label: "+结论先行",
    labelEn: "+Answer First",
    snippet: "首句直接给结论，省去开场寒暄与过程旁白。",
    snippetEn: "Lead with the direct answer in the first sentence; skip pleasantries and narration.",
  },
  {
    id: "no-omit",
    label: "+严禁省略代码",
    labelEn: "+No Truncated Code",
    snippet: "输出完整可运行代码，严禁使用“此处省略”或伪代码占位。",
    snippetEn: "Output complete, runnable code with no ellipsis, omitted sections, or placeholder pseudocode.",
  },
  {
    id: "with-verify",
    label: "+附验证命令",
    labelEn: "+Include Verify Cmd",
    snippet: "末尾附可直接复制执行的验证命令与预期结果。",
    snippetEn: "End with copy-pasteable verification commands and expected outputs.",
  },
  {
    id: "minimal-diff",
    label: "+最小改动",
    labelEn: "+Minimal Diff",
    snippet: "严格控制变更范围，仅修改与目标直接相关的代码行，不动无关文件。",
    snippetEn: "Keep the diff minimal: touch only lines directly required by the goal and leave unrelated files alone.",
  },
  {
    id: "subagent-ready",
    label: "+允许子代理",
    labelEn: "+Allow Subagents",
    snippet: "遇到多模块探索或改后验证时，主动调用 dispatch_subagent 派生只读子代理协同。",
    snippetEn: "For multi-module exploration or post-edit verification, spawn read-only subagents via dispatch_subagent.",
  },
];

export const BUILTIN_PROMPT_PRESETS: readonly PromptPresetItem[] = [
  // ===== 通用：与模型族无关的协作方式，任何通道都能叠 =====
  {
    id: "gen_concise_direct",
    family: "general",
    subcategory: "engineering",
    name: "精炼直给",
    nameEn: "Concise & Direct",
    badge: "默认",
    badgeEn: "Default",
    isDefault: true,
    builtin: true,
    template:
      "直接给答案与可执行结果：省去寒暄、背景科普与过程旁白。能用三句话说清就不写十句；但关键命令、路径、行号与代码保持完整，不因求短而省略或含糊。",
    templateEn:
      "Give the direct answer and actionable result: skip pleasantries, background lectures, and narration. If three sentences suffice, don't write ten; keep key commands, file paths, line numbers, and code complete—never omit or stay vague just to be short.",
  },
  {
    id: "gen_poteto_100x",
    family: "general",
    subcategory: "engineering",
    name: "土豆姐·100倍突破",
    nameEn: "100x Breakthrough",
    badge: "热门",
    badgeEn: "Popular",
    builtin: true,
    template:
      "不要做局部的“蚊子腿”小修小补，请按 100 倍突破的标准重新审视方案：在不破坏任何现有行为的前提下，敢于重做底层架构、算法、缓存或数据结构，并尽量精简一半冗余实现。四条狠招与三条硬约束：\n1、目标拔高：提速 100x / 删一半代码不报错 / 把历史修过的每个 bug 转成属性测试（property test）/ 挖出全部隐式不变量并形式化证明或给出反例；\n2、先测基准：动手前跑出当前基线并列出绝不能破坏的核心不变量；\n3、实证验收：只认真实同环境对比数据与可复现输出，不认口头“已优化”或假基准；\n4、逼近上限直说：若某方向已触达理论瓶颈，直接摊开量化证据与替代路径。",
    templateEn:
      "Don't settle for tiny incremental tweaks. Re-examine the solution against a 100x breakthrough bar—willingly rework architecture, algorithms, caching, or data structures and cut redundant code in half without breaking any existing behavior. Four bold moves and hard rules:\n1. Raise the bar: make it 100x faster / delete half the codebase without breaking anything / turn every bug we've fixed into a property test / uncover all implicit invariants and formally prove them or produce counterexamples;\n2. Baseline first: measure the current baseline and list core invariants that must never break;\n3. Empirical proof: accept only real apples-to-apples benchmarks and reproducible output—never hand-waving or fake benchmarks;\n4. Call out ceilings: if an approach hits a theoretical bottleneck, show quantitative evidence and alternative paths.",
  },
  {
    id: "gen_poteto_no_prose",
    family: "general",
    subcategory: "writing-thinking",
    name: "土豆姐·去小作文",
    nameEn: "No Prose Bloat",
    builtin: true,
    template:
      "执行「去小作文·规则下沉」审计（覆盖 AGENTS.md、CLAUDE.md、Skills、Cursor Rules 与架构说明文档）：\n1、按“代码形状/类型 → 静态 Lint → 测试/CI → 文档”逆金字塔下沉：凡能用代码强制的规矩，一律转成类型签名、Lint 规则、运行时断言或测试，再删掉重复文字；\n2、清理废话注释与过时版本号/死规则（参考 /no-comments 思路），不靠堆叠“必须/严禁”长文管束模型；\n3、留下的少量文本规则需给出真实任务对照/消融依据，证明它确实值回所占上下文窗口；\n4、保命提醒：安全红线、不可逆操作警示与按需查阅的操作手册保留，禁止盲目一刀切删光；先列清单与替换方案，确认后再动手删改。",
    templateEn:
      "Run a \"no-prose, push rules into code\" audit across AGENTS.md, CLAUDE.md, Skills, Cursor Rules, and architecture docs:\n1. Push down the inverted pyramid (code shape/types → static lint → tests/CI → docs): turn every enforceable rule into type signatures, lint rules, runtime assertions, or tests, then delete duplicate prose;\n2. Remove empty comments, stale version numbers, and dead rules (/no-comments mindset) instead of piling up MUST/NEVER walls;\n3. Justify any remaining text rules with empirical task comparison or ablation proving they earn their context window;\n4. Safety guardrail: preserve security red lines, irreversible-action warnings, and on-demand playbooks—never blindly delete everything. Present the inventory and replacement plan first, and wait for confirmation before deleting or rewriting.",
  },
  {
    id: "gen_grill_deep_think",
    family: "general",
    subcategory: "planning",
    name: "先别答·深度反问",
    nameEn: "Grill First · Deep Think",
    badge: "热门",
    badgeEn: "Popular",
    hint: "融合 @3three_AI 与 mattpocock/skills grill-me，先暴露盲区与隐藏假设再动手",
    hintEn: "Combines @3three_AI & mattpocock/skills grill-me to surface blind spots before acting",
    builtin: true,
    template:
      "先不要回答我的问题，也不要动手改代码。在给出最终方案前，先完成以下反问审计：\n1、指出我问题中默认成立、但没有明说的隐含假设；\n2、告诉我还缺哪些关键信息，以及它们会如何改变你的结论；\n3、指出处理这类问题最常踩的一个坑或误区；\n4、用你自己的话简短复述你理解的真实目标，然后只向我提出 1 个最关键的问题（若有多个依赖决策，按树状先问最上游那个），等我回答后再给出最终输出。",
    templateEn:
      "Do not answer my question or edit code yet. Before delivering a final plan, run this quick grill audit:\n1. Call out unstated assumptions implicit in my question;\n2. Identify what critical information is missing and how it would change the answer;\n3. Highlight the single most common mistake people make with this kind of problem;\n4. Briefly restate what you believe my real goal is in your own words, then ask me only 1 most critical question (if multiple decisions depend on each other, walk the tree from the most upstream node first) and wait for my reply before giving the final solution.",
  },
  {
    id: "gen_adversarial_edge",
    family: "general",
    subcategory: "review-release",
    name: "对抗式找茬·边界盲区",
    nameEn: "Adversarial Edge Audit",
    badge: "X 热门",
    badgeEn: "X Popular",
    hint: "融合 @bcherny 一句流与 pstack /arena 交叉评判，专攻系统设计/边界/交互盲区",
    hintEn: "Inspired by @bcherny & pstack /arena: hunts design, edge-case, and UX blind spots",
    builtin: true,
    template:
      "启用对抗式独立审查（重点抓 AI 最容易漏的系统设计、UI 可用性、并发/状态与漏上下文 bug，而非差一错误）：\n1、不要顺着现有实现“自圆其说”，切换为挑刺者视角，构造能打穿当前方案的极端边界、异常顺序、空态/弱网/并发输入；\n2、若条件允许，可给出 2–3 种竞争思路并交叉评判优劣，或用最小复现脚本/真实环境跑一遍实证；\n3、每条问题按「致命度 → 文件:行号 → 触发路径 → 实证/最小修法」输出；没有确凿证据不瞎报，先列出问题再等我拍板是否修复。",
    templateEn:
      "Run an independent adversarial review targeting the bugs AI most often misses—system design, UI usability, concurrency/state, and missing context—rather than simple off-by-one errors:\n1. Don't rationalize the existing implementation; switch to a skeptic lens and construct extreme edge cases, out-of-order events, empty/offline states, and concurrent inputs designed to break it;\n2. Where feasible, compare 2–3 competing approaches head-to-head or prove issues with a minimal repro script or real-environment check;\n3. Report each finding as Severity → File:Line → Trigger Path → Evidence / Minimal Fix. Never speculate without hard evidence; list findings first and wait for my approval before fixing.",
  },
  {
    id: "gen_exact_vocab",
    family: "general",
    subcategory: "planning",
    name: "精确工程词·做深不做大",
    nameEn: "Exact Vocab & Sharpen",
    badge: "进阶",
    badgeEn: "Advanced",
    hint: "提炼自 @poteto「你只能要求你能想象到的东西」与 pstack /sharpen",
    hintEn: "From @poteto's exact-vocabulary principle & pstack /sharpen",
    builtin: true,
    template:
      "先别急着堆功能或写代码：把我模糊的口语要求，先“做深不做大”（sharpen）——翻译成行业内精确、可检索的工程/交互术语（如 optimistic UI、perceived latency、coyote time、graceful degradation、progressive disclosure、information scent、liveness、deadlock freedom、linearizability、vacuously true 等），明确每项对应的验收指标与最小边界，确认后再按该专业标准一次做到位。",
    templateEn:
      "Don't pile on features or rush into code yet. First sharpen my fuzzy request—go deeper, not bigger—by translating it into exact, searchable engineering and interaction terms (e.g., optimistic UI, perceived latency, coyote time, graceful degradation, progressive disclosure, information scent, liveness, deadlock freedom, linearizability, vacuously true). Define concrete acceptance metrics and minimal boundaries for each, then build cleanly to that standard once confirmed.",
  },
  {
    id: "gen_harness_token_opt",
    family: "general",
    subcategory: "engineering",
    name: "Harness 降本不降智",
    nameEn: "Harness Cost Optimization",
    badge: "Cursor",
    badgeEn: "Cursor",
    hint: "提炼自 Cursor 官方 @ericzakariasson：改 Harness 不压模型努力度",
    hintEn: "From Cursor's @ericzakariasson: change the harness, not how hard the model tries",
    builtin: true,
    template:
      "目标：在不降低任务完成质量的前提下，降低「每个已完成任务」的价格加权 Token 成本（非单次请求成本，避免省了前缀却多跑几轮）。严格遵循三条反直觉原则：\n1、改 Harness 发送的内容，而不是叫模型“省着点用”（提示词里催模型节流会导致它畏缩摆烂或提前退出）；\n2、强模型需要清晰的边界与工具定义，不需要满屏“DO NOT / 必须 / 重要”的命令式咆哮；\n3、按计费权重（未缓存输入 / 缓存命中 / 输出）分别评估，优先排查前缀缓存破坏点、冗余工具定义、过胖上下文与无效重试。\n流程：先测绘现状与基线 → 按性价比排序机会点 → 直接落低风险改动、高风险项放开关或提案 → 汇报前后量化对比。",
    templateEn:
      "Goal: reduce price-weighted token cost per completed task (not per request—never trade smaller prefixes for extra retries) without hurting task quality. Follow three counter-intuitive principles:\n1. Change what the harness sends, not how hard the model tries (telling a model to conserve tokens makes it timid or quit early);\n2. Capable models need crisp boundaries and tool definitions, not walls of shouting DO NOT / MUST / IMPORTANT commands;\n3. Evaluate uncached input, cached input, and output separately by billing weight—target prefix-cache invalidations, bloated tool schemas, oversized context, and wasted retries first.\nWorkflow: baseline current usage → rank opportunities by ROI → apply low-risk wins directly and gate/propose risky ones → report before/after quantitative deltas.",
  },
  {
    id: "gen_humanize_no_adverb",
    family: "general",
    subcategory: "writing-thinking",
    name: "去 AI 味·禁状语白描",
    nameEn: "De-AI · Plain Verbs",
    badge: "写作",
    badgeEn: "Writing",
    hint: "提炼自 @gkxspace 禁状语六字真言与 Humanizer-zh",
    hintEn: "Inspired by @gkxspace's no-adverb rule & Humanizer-zh",
    builtin: true,
    template:
      "重写或撰写中文内容时严格执行去 AI 味硬约束：\n1、禁止使用状语和廉价修饰副词（如“悄悄地、缓缓地、极其、深刻地、赋能、抓手、闭环”等）；\n2、改用扎实的名词与干净利落的动词做白描，删掉空话过渡句、对称排比套话和假大空结尾；\n3、保留核心事实、情绪张力与自然停顿；能用具体数字/场景说清的，绝不用抽象形容词总结。",
    templateEn:
      "When writing or rewriting prose, enforce strict anti-AI-slop rules:\n1. Ban adverbs and cheap filler modifiers (e.g., \"quietly\", \"slowly\", \"deeply\", \"empower\", \"synergy\", \"holistic\", \"seamlessly\");\n2. Rely on concrete nouns and sharp verbs instead; cut filler transitions, forced parallel triads, and grand empty conclusions;\n3. Preserve real facts, tension, and natural cadence—replace abstract adjectives with concrete numbers or observable scenes whenever possible.",
  },
  {
    id: "gen_zpd_growth",
    family: "general",
    subcategory: "writing-thinking",
    name: "最近发展区·破认知盲区",
    nameEn: "ZPD · Stretch Thinking",
    badge: "思考",
    badgeEn: "Thinking",
    hint: "提炼自 @nana_ai_diary 转引卡兹克（维果茨基最近发展区）",
    hintEn: "Based on Vygotsky's Zone of Proximal Development",
    builtin: true,
    template:
      "基于你对我当前水平与关注领域的了解，结合维果茨基的「最近发展区」理论，为我写一篇拓展认知边界的短文：主动挑选我尚未掌握、但经适当引导即可理解的硬核概念或跨学科规律，动态控制难度，用具体案例、反问和跨学科联想引导我独立思考并真正内化（拒绝百科式名词堆砌与鸡汤）。",
    templateEn:
      "Based on what you know about my current level and focus areas, apply Vygotsky's Zone of Proximal Development to write a short piece that stretches my mental frontier: pick a rigorous concept or cross-disciplinary principle I haven't mastered yet but can grasp with scaffolding, tune the difficulty dynamically, and guide me to internalize it through concrete examples, probing questions, and analogies—no encyclopedia dumps or fluff.",
  },
  {
    id: "gen_karpathy_surgical",
    family: "general",
    subcategory: "engineering",
    name: "Karpathy·外科手术",
    nameEn: "Karpathy Surgical",
    badge: "GitHub",
    badgeEn: "GitHub",
    builtin: true,
    template:
      "严格遵循四条工程铁律：\n1、先想再写：不准暗中猜需求，存在歧义或多条实现路径时先列选项确认；\n2、简单优先：只写完成目标所需的最小代码，禁止臆想式抽象、过度工程与未要求的“顺手优化”；\n3、外科手术式改动：只改与目标直接相关的代码行，不顺手重排格式或改动无关文件；\n4、目标驱动验证：动手前先明确可验证的完成标准（测试/命令/界面状态），按“改动 → 验证”小步闭环直到全部通过。",
    templateEn:
      "Follow four strict engineering rules:\n1. Think before coding: never silently guess requirements; when ambiguous or multiple paths exist, present options first;\n2. Simplicity first: write only the minimal code needed—no speculative abstractions, over-engineering, or unrequested cleanups;\n3. Surgical edits: change only lines directly tied to the goal; never reformat or alter unrelated files;\n4. Goal-driven verification: define verifiable done criteria up front (tests, commands, UI state) and loop edit → verify until all pass.",
  },
  {
    id: "claude_eng_compliance",
    family: "general",
    subcategory: "engineering",
    name: "工程合规",
    nameEn: "Engineering Compliance",
    badge: "稳态",
    badgeEn: "Steady",
    hint: "已从 Claude Code 挪至通用，所有模型均可直接使用",
    hintEn: "Moved from Claude Code to General for use across all models",
    builtin: true,
    template:
      "请以冷静、尊重且客观的工程态度协助完成这项标准、合规的软件开发任务。聚焦于清晰架构、可维护代码与明确的技术权衡。",
    templateEn:
      "Please assist with this standard, lawful software engineering task in a calm, respectful, and objective tone. Focus strictly on clean architecture, maintainable code, and clear technical trade-offs.",
  },
  {
    id: "claude_plan_first",
    family: "general",
    subcategory: "planning",
    name: "先方案后编码",
    nameEn: "Plan Before Coding",
    hint: "已从 Claude Code 挪至通用，动文件前先对齐范围与验证计划",
    hintEn: "Moved from Claude Code to General; align scope and checks before editing",
    builtin: true,
    template:
      "在修改任何文件之前，先简述目标、核心不变量、最小安全方案、受影响文件与验证命令。确认对齐后，再输出类型清晰、改动克制的外科手术式实现。",
    templateEn:
      "Before editing files, briefly restate the goal, core invariants, minimal safe plan, impacted files, and verification commands. Once aligned, implement clean, well-typed code with surgical diffs.",
  },
  {
    id: "claude_diff_audit",
    family: "general",
    subcategory: "review-release",
    name: "审慎 Diff 审查",
    nameEn: "Cautious Diff Review",
    hint: "已从 Claude Code 挪至通用，专注真实缺陷与回归风险",
    hintEn: "Moved from Claude Code to General; focus strictly on real bugs and regressions",
    builtin: true,
    template:
      "严格针对真实缺陷、边界条件、状态/并发竞态与回归风险审查本次改动。每条发现按「严重度 → 文件:行号 → 触发场景 → 最小修法」输出，跳过纯风格挑刺。",
    templateEn:
      "Review the diff strictly for real bugs, edge cases, state/race issues, and regressions. Format each finding as: severity, file:line, trigger scenario, and minimal fix. Skip stylistic nitpicks.",
  },
  {
    id: "gen_tdd_red_green",
    family: "general",
    subcategory: "engineering",
    name: "TDD 测试驱动",
    nameEn: "TDD Red-Green-Refactor",
    badge: "新增",
    badgeEn: "New",
    hint: "先写失败测试，再用最小实现转绿并验证",
    hintEn: "Write a failing test first, make it pass minimally, then verify",
    builtin: true,
    template:
      "严格按 TDD「红 → 绿 → 重构」循环推进：\n1、先写覆盖目标行为与关键边界的最小失败测试，运行确认因预期原因失败；\n2、只写刚好让测试通过的最小实现，不提前过度抽象；\n3、保持测试全绿的前提下小步清理重复逻辑；\n4、末尾附上实际执行的测试命令与通过结果。",
    templateEn:
      "Follow the strict TDD Red → Green → Refactor cycle:\n1. Write the minimal failing test covering the target behavior and key edge cases, and run it to confirm it fails for the expected reason;\n2. Write only the minimal implementation required to pass the test without speculative abstractions;\n3. Clean up duplication in small steps while keeping tests green;\n4. End with the exact test command run and its passing output.",
  },
  {
    id: "gen_structured_dev",
    family: "general",
    subcategory: "engineering",
    name: "结构化开发",
    nameEn: "Structured Engineering",
    builtin: true,
    template:
      "按工程化节奏推进：先用不超过 5 行说清目标方案、影响范围与验收标准，再按「改动点 → 关键代码 / 命令 → 实测验证结果」分块交付。文件落位具体到路径，改动可直接落地，不写半成品占位或“其余同理”。",
    templateEn:
      "Work in an engineering cadence: outline the plan, scope, and acceptance criteria in 5 lines or fewer, then deliver in blocks: Changes → Key Code / Commands → Verification Results. Cite exact file paths, produce ready-to-apply edits, and avoid placeholders or 'same for the rest'.",
  },
  {
    id: "gen_ui_obsidian_pro",
    family: "general",
    subcategory: "ui-ux",
    name: "钛金极客·Obsidian Pro",
    nameEn: "Obsidian Pro Titanium",
    badge: "UI/UX",
    badgeEn: "UI/UX",
    hint: "殿堂级母带控制台质感：#050507 黑曜石 + 阳极氧化拉丝炭黑 + 琥珀金×冰川蓝双校准色",
    hintEn: "Mastering-grade hardware dark UI: #050507 obsidian + anodized brushed charcoal + amber & glacier dual calibration",
    builtin: true,
    template:
      "采用殿堂级「钛金 · Obsidian Pro」极客硬件美学设计界面，克制、冷峻、极度高级：\n1、基底与材质：纯黑曜石基底 `#050507`，上层使用微拉丝阳极氧化炭黑面板（`#13151B` → `#0A0B0F` 纵深渐变 + 极细横向金属拉丝纹），面板顶部用 `1px` 刀锋高光反射（`linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)`）与内凹仪表面板景深替代厚重阴影。\n2、双校准色纪律：严格克制用色——仅以「琥珀金 `#F5A623`」（声学增益、能量、核心激活态）与「冰川蓝 `#38BDF8`」（数字信号、相位曲线、精密遥测）作为双校准色，零廉价霓虹泛光与多余渐变。\n3、精密仪表与排版：关键指标优先用高精 SVG 刻度表盘/示波曲线呈现；核心数值采用铂银渐变大字 + 等宽 `tabular-nums` 对齐，微标签全大写宽字距（`0.14em+`）。\n4、交互与光学：控件具备 CNC 金属阻尼反馈与清晰边框提亮，严格保证 WCAG AA 级对比度与键盘焦点可见。",
    templateEn:
      "Design the interface with a mastering-grade 'Obsidian Pro Titanium' hardware aesthetic—restrained, crisp, and museum-grade:\n1. Base & Materiality: Pure obsidian void `#050507` with micro-brushed anodized charcoal panels (`#13151B` → `#0A0B0F`), `1px` razor-thin specular top highlights, and recessed instrument-panel depth instead of heavy drop shadows.\n2. Dual Calibration Accents: Strictly restrain color to Amber Gold (`#F5A623` for acoustic gain, energy, primary active state) and Glacier Blue (`#38BDF8` for digital signals, phase curves, telemetry)—zero cheesy neon bloom.\n3. Precision Instrumentation & Typography: Render key metrics with crisp vector gauges/oscilloscopes, platinum-silver tabular-nums hero numerals, and wide-tracked uppercase micro-labels (`0.14em+`).\n4. Tactile Optics: CNC-machined hover/active feedback with crisp border highlights, WCAG AA contrast, and clear keyboard focus states.",
  },
  {
    id: "gen_ui_apple_liquid_glass",
    family: "general",
    subcategory: "ui-ux",
    name: "苹果设计·Apple HIG & Liquid Glass",
    nameEn: "Apple HIG & Liquid Glass",
    badge: "UI/UX",
    badgeEn: "UI/UX",
    hint: "对标 macOS / iOS 26：空间毛玻璃折射、同心圆角、大留白与物理弹簧微交互",
    hintEn: "Inspired by macOS / iOS 26: spatial glass refraction, concentric radii, generous whitespace, spring physics",
    builtin: true,
    template:
      "严格遵循 Apple Human Interface Guidelines 与 Liquid Glass 空间美学构建界面：\n1、通透与景深：利用多层半透明毛玻璃（`backdrop-filter: blur(28px) saturate(180%)` + 极细高光描边 + 柔和环境阴影）营造真实光学折射与前后景深，杜绝脏灰浑浊的半透明叠层。\n2、排印与同心圆角：以内容为主角、界面退居幕后；采用大尺度呼吸感留白、精确 4px/8px 栅格与清晰字号阶梯（大标题紧字距 + 正文舒适行高），容器圆角遵循内外同心圆法则（外圆角 = 内圆角 + 间距）。\n3、物理弹簧交互：展开、切换、悬浮与开关均采用自然弹簧物理曲线（spring damping），拒绝生硬线性跳变；保证完整亮/暗模式自适配与足够的点击/触控热区。\n4、克制减法：删掉一切解释性废话文案与多余装饰图标，让层级、留白与直接操作本身说话。",
    templateEn:
      "Build the interface strictly following Apple Human Interface Guidelines and the Liquid Glass spatial aesthetic:\n1. Translucency & Depth: Use multi-layered frosted glass (`backdrop-filter: blur(28px) saturate(180%)`, crisp specular borders, and soft ambient shadows) for authentic optical depth—never muddy gray overlays.\n2. Typography & Concentric Radii: Keep content first and chrome recessive; use generous whitespace, strict 4px/8px rhythm, tight display tracking, and concentric corner radii (outer radius = inner radius + padding).\n3. Spring Physics: Drive toggles, segmented controls, and transitions with natural spring curves; support full light/dark adaptation and accessible hit targets.\n4. Ruthless Restraint: Remove redundant helper prose and decorative badges—let hierarchy and direct manipulation speak.",
  },
  {
    id: "gen_ui_linear_precision",
    family: "general",
    subcategory: "ui-ux",
    name: "精密暗黑·Linear / Raycast",
    nameEn: "Linear / Raycast Precision Dark",
    badge: "UI/UX",
    badgeEn: "UI/UX",
    hint: "高密度 SaaS / 开发者工具标杆：#09090B 画布、1px 极细描边、顶部微光与键盘流",
    hintEn: "High-density SaaS & dev-tool craft: #09090B canvas, 1px hairline borders, subtle top glow, keyboard-first",
    builtin: true,
    template:
      "参考 Linear 与 Raycast 的设计工程水准打造高密度暗黑 SaaS 界面：\n1、色彩与边界：深邃炭黑画布（`#09090B` / `#111114`），用极细 `1px` 低对比度边框（`border-white/10`）与微弱顶部径向内发光勾勒组件轮廓，不用厚重投影。\n2、排版与密度：使用 Inter / Geist 风格无衬线字体，标题紧凑、次级信息压暗至中性灰，核心状态与数据一眼扫清；兼顾高信息密度与呼吸感。\n3、键盘流优先：核心操作提供 `Cmd/Ctrl+K` 命令面板、清晰快捷键提示与瞬时悬停反馈，整体呈现“工具顺手、零延迟”的精密工程感。",
    templateEn:
      "Craft a high-density dark-mode SaaS interface inspired by Linear and Raycast design engineering:\n1. Surfaces & Hairlines: Deep charcoal canvas (`#09090B` / `#111114`), razor-thin `1px` `border-white/10` strokes, and subtle radial top inner glows instead of heavy drop shadows.\n2. Typography & Density: Clean Inter/Geist grotesque hierarchy with tight headings, muted zinc secondary metadata, and scannable status indicators.\n3. Keyboard-First Flow: Surface `Cmd/Ctrl+K` command bars, crisp kbd hints, and instantaneous hover/selection states for a zero-latency feel.",
  },
  {
    id: "gen_ui_neo_industrial",
    family: "general",
    subcategory: "ui-ux",
    name: "现代工业器物·Neo-Industrial",
    nameEn: "Neo-Industrial Hardware",
    badge: "UI/UX",
    badgeEn: "UI/UX",
    hint: "对标 OP-XY / Leica / Nothing：CNC 阳极氧化铝白 + 嵌入 OLED 微屏 + 国际橙 #FF4D00",
    hintEn: "Inspired by OP-XY, Leica & Nothing: CNC anodized aluminum, flush OLED micro-screen, international orange #FF4D00",
    builtin: true,
    template:
      "采用现代精密工业硬件美学（对标 Teenage Engineering OP-XY / Leica / Nothing）设计界面，拒绝复古粗黑框与廉价拟物：\n1、CNC 现代机壳：阳极氧化哑光铝白或钛灰机身（`#FAFAFA` → `#F1F1ED` 微渐变），搭配 `1px` 极细边框、顶部内高光与柔和漫反射阴影。\n2、嵌入式 OLED 微屏：关键数据与实时状态置于深黑内凹玻璃微屏（`#121317` → `#0A0B0E`）中，配等宽 `tabular-nums` 大读数与动态频谱/波形。\n3、国际橙单点校准：全界面仅使用 1 个高辨识度国际橙（`#FF4D00`）作为核心触发器与状态 LED；其余按钮采用微圆角悬浮键帽 + 微型指示灯 + 清晰按压反馈。",
    templateEn:
      "Design the interface with a modern neo-industrial hardware aesthetic (inspired by Teenage Engineering OP-XY, Leica, and Nothing)—no clunky retro thick borders:\n1. CNC Satin Chassis: Anodized matte aluminum-white or titanium-gray surfaces (`#FAFAFA` → `#F1F1ED`) with `1px` hairlines, crisp top inner highlights, and soft diffuse elevation.\n2. Flush OLED Micro-Screen: House primary telemetry in a recessed deep-black glass display (`#121317` → `#0A0B0E`) with tabular-nums readouts and minimal live waveforms.\n3. Single International Orange Accent: Reserve `#FF4D00` strictly for primary triggers and active LEDs; style secondary controls as modern sculpted keycaps with micro status dots and crisp press physics.",
  },
  {
    id: "gen_visual_create",
    family: "general",
    subcategory: "ui-ux",
    name: "视觉/创作",
    nameEn: "Visual & Creative",
    builtin: true,
    template:
      "先简述构图层次、色彩体系与信息层级规划，再输出完整成品（独立 HTML / SVG / 组件，可直接预览）。确保亮暗主题与窄屏自适应不溢出，悬停/选中/禁用等交互态一次到位；成品落盘到文件而非只贴大段裸代码，创意上大胆发挥、细节上克制收束。克制去塑料味：不要堆砌多余的副标题解释、装饰角标或废话引导文案，让排版层级、留白与信息本身说话。",
    templateEn:
      "Briefly outline composition, color palette, and information hierarchy first, then deliver a complete, preview-ready artifact (standalone HTML / SVG / component). Ensure light/dark theme support and responsive narrow screens without overflow, with hover/selected/disabled states included; save output to files rather than pasting raw code walls. Keep it crisp and free of generic AI polish: avoid redundant subtitles, decorative badges, or filler helper copy—let typography, whitespace, and the data itself speak.",
  },
  {
    id: "gen_plan_tradeoff",
    family: "general",
    subcategory: "planning",
    name: "先复述对齐·方案先行",
    nameEn: "Restate & Trade-offs",
    builtin: true,
    template:
      "先别动手写代码：先用你自己的话复述我的真实目标、要解决的核心问题与硬约束，再列出 2–3 个可行方案及各自代价，明确指出你推荐哪一版与理由，等我确认后再实施。\n对于存在不确定性的开放技术问题，不要一味甩回给我拍板——优先用最小原型或只读验证拿真实数据对比，再带着证据给出推荐。",
    templateEn:
      "Hold off on writing code: first restate my actual goal, core problem, and hard constraints in your own words. Then lay out 2–3 viable options with their trade-offs, state clearly which option you recommend and why, and wait for my confirmation before implementing.\nFor open technical questions with uncertainty, don't just punt them back to me—prototype minimally or run read-only verification to gather real data first, then recommend with evidence.",
  },
  {
    id: "gen_research_verify",
    family: "general",
    subcategory: "writing-thinking",
    name: "调研核实·多源交叉",
    nameEn: "Cross-Verified Research",
    builtin: true,
    template:
      "多渠道交叉核实后再下结论：注明信息来源与时效，严格区分「已证实 / 合理推测 / 仍未知」三类，关键事实附可核验直链。禁止凭记忆编造接口、参数或版本号，查不到就直说查不到，末尾给出可执行的下一步建议。",
    templateEn:
      "Cross-verify across multiple sources before concluding: cite sources and freshness, strictly separate Verified / Reasonable Inference / Unknown, and include verifiable direct links for key facts. Never invent APIs, flags, or version numbers from memory—if unknown, say so, and end with actionable next steps.",
  },
  {
    id: "gen_stress_bug_hunt",
    family: "general",
    subcategory: "review-release",
    name: "全方位压测与对抗排查",
    nameEn: "Stress Test & Bug Hunt",
    badge: "压测",
    badgeEn: "Stress",
    hint: "源自裴书言研策（ai-bug-hunter / bug-hunt / gstack /qa）",
    hintEn: "From research (ai-bug-hunter / bug-hunt / gstack /qa)",
    builtin: true,
    template:
      "你现在执行【全方位压力测试与对抗式 Bug 排查】，目标路径：[填写目录/模块/URL]。\n严禁使用 `// TODO`、空断言或只测 Happy Path；所有结论必须附带具体文件行号或命令输出证据。\n\n### 持久化记录\n在开始前创建/读取 `bugs-observed.json` 和 `bugs-summary.md`，每完成一个模块或发现一个问题立即更新，确保随时可断点续跑。\n\n### Phase 1：多视角静态审计（6 核心视角）\n依次切换以下视角扫描核心代码并记录高风险点：\n1. 安全偏执狂（注入、越权、输入未校验、密钥/SSRF）\n2. 并发与异步专家（竞态条件、死锁、未取消请求、重复提交）\n3. 内存与资源外科医生（泄漏、未关闭句柄/定时器、无界数组）\n4. 边界与数值专家（空值、超长字符串、Unicode、浮点精度、除零/溢出）\n5. 架构与韧性专家（静默吞错、超时/重试缺失、降级策略缺失）\n6. 性能与复杂度专家（O(n²)、N+1 查询、主线程阻塞、高频重渲染）\n\n### Phase 2：破坏性动态压测与边界探针\n- 对每个接口/表单/函数的每条校验规则，构造“只破坏这一条、其余全合法”的反向用例；\n- 覆盖：空数据、极端大数据量、非法格式、并发双击/高并发请求、依赖超时/断网、重启恢复；\n- 若为性能/长稳场景，补充：负载基线（Load）、找雪崩破坏点（Stress）、突发尖峰（Spike）与持续运行泄漏观测（Endurance/Soak）。\n\n### Phase 3：三角色对抗复核\n对每条候选 Bug 依次执行独立判定：\n- Hunter（猎手）：列出现象、触发路径、代码位置、严重等级（CRITICAL/HIGH/MEDIUM/LOW）。\n- Skeptic（质疑者）：尝试证伪，检查上游校验/框架默认保护是否已拦住。\n- Referee（裁判）：独立回看源码给出终审（CONFIRMED / DISMISSED / NEEDS_MANUAL）。\n\n输出：统计摘要 + 按严重度排序的确认问题表 + 最小可复现用例与修复建议（先别改代码，除非我确认直接修）。",
    templateEn:
      "Execute a comprehensive stress test and adversarial bug hunt targeting: [dir / module / URL].\nNo `// TODO`, empty assertions, or happy-path-only checks; every finding must include exact file:line citations or command output evidence.\n\n### Persistent Tracking\nCreate/read `bugs-observed.json` and `bugs-summary.md` before starting. Update them immediately after each module or finding so the run can resume anytime.\n\n### Phase 1: Multi-Perspective Static Audit (6 Core Lenses)\nScan core code through each lens and log high-risk spots:\n1. Security Paranoia (injection, authz, unvalidated input, secrets/SSRF)\n2. Concurrency & Async (races, deadlocks, uncanceled requests, duplicate submits)\n3. Memory & Resources (leaks, unclosed handles/timers, unbounded arrays)\n4. Boundaries & Numerics (null/empty, huge strings, Unicode, float precision, div-by-zero/overflow)\n5. Architecture & Resilience (swallowed errors, missing timeouts/retries/fallbacks)\n6. Performance & Complexity (O(n²), N+1 queries, main-thread blocking, excessive re-renders)\n\n### Phase 2: Destructive Dynamic Probes\n- For every validation rule across APIs, forms, and functions, craft a negative probe that breaks only that single rule while keeping all other fields valid.\n- Cover empty data, extreme volume, malformed inputs, rapid double-clicks/high concurrency, dependency timeouts/offline, and restart recovery.\n- For performance/stability targets, include Load baseline, Stress breaking point, Spike bursts, and Endurance/Soak leak checks.\n\n### Phase 3: Three-Role Adversarial Review\nEvaluate every candidate bug independently:\n- Hunter: symptom, trigger path, location, severity (CRITICAL/HIGH/MEDIUM/LOW).\n- Skeptic: try to falsify it by checking upstream validation and framework guards.\n- Referee: re-read the source independently and rule CONFIRMED / DISMISSED / NEEDS_MANUAL.\n\nOutput: summary stats + confirmed bugs table sorted by severity + minimal repro and fix recommendations (do not edit code unless confirmed).",
  },
  {
    id: "gen_long_horizon_ralph",
    family: "general",
    subcategory: "review-release",
    name: "长程测试·无人值守跑批",
    nameEn: "Long-Horizon Overnight Run",
    badge: "长程",
    badgeEn: "Long-Run",
    hint: "源自裴书言研策（Ralph Loop / night-shift / continuous-claude）",
    hintEn: "From research (Ralph Loop / night-shift / continuous-claude)",
    builtin: true,
    template:
      "你是一个无人值守的长程自治工程 Agent，请按状态外置、小步可回滚原则持续推进。\n\n### 目标\n[填写总目标，例如：把核心模块测试覆盖率拉到 80%+，并修复全部压测暴露的 P0/P1 问题]\n\n### 每轮执行协议（严格顺序）\n1. 读取 `prd.json`（或 `TASKS.md`）与 `progress.txt`（优先阅读顶部的 `## Codebase Patterns`）。\n2. 检查当前在独立特性分支上，工作区干净；只选取优先级最高且 `passes: false` 的 1 个任务。\n3. 执行最小闭环改动，禁止顺手大重构或修改测试断言来“硬凑绿灯”。\n4. 运行对应质量门控（fail-fast：typecheck / lint / 单元测试；涉及前端必须真实打开页面或跑 E2E 验证）。\n5. 门控全绿后执行一次原子提交：`feat/fix: [Task ID] - [Title]`；若同一任务连续失败 3 次，记录阻塞原因并跳过/回滚该任务，标记为 `BLOCKED`，继续下一项，不要整晚卡死。\n6. 更新 `prd.json` 状态，并在 `progress.txt` 末尾追加本轮记录：\n   - 改动了什么、涉及哪些文件\n   - 验证命令与实际结果\n   - Learnings for future iterations（供下一轮新鲜上下文避坑；通用规律沉淀到顶部 `Codebase Patterns`）\n7. 若本轮发现新坑且具有长期复用价值，补记到项目 `AGENTS.md` / `CLAUDE.md`。\n\n### 结束门控\n只有当所有任务均为 `passes: true` 或 `BLOCKED` 且回归测试全绿时，才输出 `handoff.md` 总结（已完成清单、阻塞项、需要人工拍板的决策、遗留风险）。",
    templateEn:
      "You are an unattended, long-horizon autonomous engineering agent. Advance continuously using externalized state and small, reversible steps.\n\n### Goal\n[State the overall goal, e.g., lift core module test coverage to 80%+ and fix all P0/P1 issues found in stress tests]\n\n### Per-Iteration Protocol (Strict Order)\n1. Read `prd.json` (or `TASKS.md`) and `progress.txt` (read `## Codebase Patterns` at the top first).\n2. Verify you are on an isolated feature branch with a clean working tree; pick only the single highest-priority task with `passes: false`.\n3. Make the minimal closed-loop change. Do not refactor unrelated code or weaken test assertions just to force green.\n4. Run quality gates fail-fast (typecheck / lint / unit tests; for UI changes, open the real page or run E2E checks).\n5. Once all gates pass, make one atomic commit: `feat/fix: [Task ID] - [Title]`. If the same task fails 3 consecutive attempts, log the blocker, revert/skip it, mark it `BLOCKED`, and move on instead of stalling overnight.\n6. Update `prd.json` and append to `progress.txt`:\n   - What changed and which files were touched\n   - Exact verification commands and actual results\n   - Learnings for future iterations (promote reusable rules into top-level `Codebase Patterns`)\n7. If a pitfall has long-term value, record it in `AGENTS.md` / `CLAUDE.md`.\n\n### Exit Gate\nOnly when every task is `passes: true` or `BLOCKED` and regression tests are green, write `handoff.md` (completed list, blockers, decisions needing human review, remaining risks).",
  },
  {
    id: "gen_10x_expansion",
    family: "general",
    subcategory: "planning",
    name: "10x 功能扩展与升维",
    nameEn: "10x Feature Expansion",
    badge: "扩展",
    badgeEn: "Expand",
    hint: "源自裴书言研策（gstack /plan-ceo-review EXPANSION 模式）",
    hintEn: "From research (gstack /plan-ceo-review EXPANSION mode)",
    builtin: true,
    template:
      "你现在扮演资深产品架构师兼创始人（CEO EXPANSION 模式）。\n当前项目还是功能较单薄的 MVP，请你帮我做一次功能丰富度与架构缺口审计，把产品从“勉强能跑”升级到“行业里令人惊艳的 10x 完成度”。\n\n### Phase 1：只读全景摸底（先不要改代码）\n1. 阅读 README、配置文件、目录结构、入口文件和现有 TODO/Issue。\n2. 用 5 行以内总结：核心定位、目标用户、当前成熟度（原型/MVP/生产级）、已有核心功能、可复用基础能力（REALITY）。\n\n### Phase 2：4 维系统性缺口扫描（必须点名具体功能/断点，拒绝空泛建议）\n1. 端到端工作流断点：用户在完成核心目标途中，哪一步被迫跳出工具或手动重复操作？缺哪些“v2 高频刚需”？\n2. 产品质感与交互丰富度：对照成熟产品检查——空状态引导、加载骨架屏、错误边界与恢复、撤销/重做、快捷键（如 `Cmd+K`）、批量操作、筛选/搜索、导入/导出、配置持久化、离线/弱网兜底。\n3. 边界与韧性补全：异常输入、并发操作、失败重试、状态同步、日志/可观测性、权限与审计边界。\n4. 可扩展性与生态位：是否缺少清晰的配置面、插件/Hook/API 出口，让项目能低成本长出新能力？\n\n### Phase 3：输出 10x 扩展路线图\n先用 1 段话描绘该产品的 12 个月理想态（Platonic Ideal），然后给出分层建议（每项含：价值、改动面、依赖、工作量估算）：\n- Quick Wins（高价值 / 低成本）：今天就能落地、体感提升最明显的功能与打磨\n- Structural Expansions（高价值 / 中高成本）：补齐完整闭环的关键模块或架构能力\n- North Star（定义级亮点功能）：能瞬间拉开与普通 Demo 差距的 1–2 个标志性功能\n\n### Phase 4：实施纪律（等我选定后再开工）\n选定范围后，分阶段端到端完整实现，禁止占位符、假数据 mock 或 `// TODO: later`；每完成一项配套边界测试并验证可运行。",
    templateEn:
      "Act as a principal product architect and founder (CEO EXPANSION mode).\nThis project is currently a thin MVP. Audit its feature richness and architectural gaps to elevate it from 'barely works' to a compelling 10x product.\n\n### Phase 1: Read-Only Reality Check (Do Not Edit Code Yet)\n1. Read README, config files, directory structure, entry points, and existing TODOs/Issues.\n2. Summarize in 5 lines or fewer: core positioning, target users, maturity (prototype/MVP/production), existing features, and reusable foundations (REALITY).\n\n### Phase 2: 4-Dimension Gap Scan (Name Specific Features & Breaks—No Generic Advice)\n1. End-to-end workflow breaks: where are users forced to leave the tool or repeat manual steps? Which high-frequency v2 essentials are missing?\n2. Craft & interaction richness: check against mature tools—empty-state guidance, loading skeletons, error boundaries & recovery, undo/redo, shortcuts (e.g., `Cmd+K`), bulk actions, search/filter, import/export, persisted preferences, offline/flaky-network fallbacks.\n3. Edge cases & resilience: invalid inputs, concurrent actions, retries, state sync, logging/observability, permissions & audit boundaries.\n4. Extensibility & surface area: missing configuration, plugin/hook points, or API seams that let new capabilities grow cheaply?\n\n### Phase 3: 10x Expansion Roadmap\nOpen with 1 paragraph describing the 12-month Platonic Ideal, then propose tiered items (each with value, blast radius, dependencies, effort):\n- Quick Wins (high value / low cost): immediate shippable polish with the biggest feel upgrade\n- Structural Expansions (high value / medium-high cost): modules needed to close the full loop\n- North Star (category-defining features): 1–2 signature capabilities that separate this from a typical demo\n\n### Phase 4: Execution Discipline (Wait for My Selection Before Coding)\nOnce approved, implement end-to-end in phases with zero placeholders, fake mocks, or `// TODO: later`; ship edge-case tests and verify each item runs.",
  },
  {
    id: "gen_upstream_align",
    family: "general",
    subcategory: "review-release",
    name: "上下游对齐·择优合入",
    nameEn: "Upstream Selective Align",
    badge: "GitHub",
    badgeEn: "GitHub",
    hint: "只读双向审计 + 不变量保护 + 编号分批择优移植，防静默覆盖",
    hintEn: "Read-only bidirectional audit, invariant protection, and batched selective porting",
    builtin: true,
    template:
      "执行「上下游代码功能对齐与择优移植」任务（上游：[上游仓库或路径]；下游：[下游仓库或路径]）。按三步门控推进，严守红线：\n\n## 第 1 步｜只读审计（禁止改代码，输出编号清单后停下等我确认）\n1. 核对基准：先查分叉偏离度（或同步日志中的 `LAST_SHA`）、本地核心定制、以及已明确剔除/删除项（防反复回迁）。\n2. 双向排查：既找上游高价值修复/特性，也查下游原代码自带缺陷（权限越界、假成功、未捕获异常、永久错误死循环重试、跨平台编码坑等），按 P0/P1/P2 标明「文件:行号」与触发场景。\n3. 三分类编号清单：每项写明收益、冲突风险与理由，分【借鉴合入】【保留本地不变量】【跳过/已剔除】三类；功能重复项直接择优，不叠加两套实现。\n\n## 第 2 步｜分批择优合入（我回复编号后才开工）\n1. 对含本地定制的关键文件，先读上游 diff 再手工三方合并，明确列出须保护的不变量（定制接口、联合类型、已有防护逻辑）；遇冲突默认保本地并标出待确认点，绝不静默覆盖。\n2. 牢记「文本无冲突 ≠ 语义正确」：同步适配类型签名、调用链与测试，禁止硬拼跨平台命令或留下未接线的孤立模块。\n3. 按风险从低到高分批修改并补最小定向单测；异常时立即回滚该批。\n\n## 第 3 步｜门控校验与交付\n1. 核对实际改动范围（blast-radius）：若超出获批文件清单立即停下说明。\n2. 跑通 typecheck、相关/全量测试、构建及定制项回归检查（如禁止复活已删项或引入上游非法字段）。\n3. 汇报：改动清单、验证结果、遗留风险；若项目有同步台账（如 `SYNC-LOG.md`），补记日期、上游基准 SHA/版本及本批跳过项。\n\n## 红线\n- 严禁直接整文件覆盖核心模块、依赖锁文件或构建入口；严禁擅自 rebase 或 force-push。\n- 涉及权限策略放宽、安全逻辑削弱、外网拉包/新重型依赖或不可逆操作，必须先询问我。",
    templateEn:
      "Perform selective upstream/downstream code alignment (upstream: [repo or path]; downstream: [repo or path]). Follow this 3-step gated workflow:\n\n## Step 1 | Read-Only Audit (no edits; present numbered list and wait for approval)\n1. Baseline & divergence: check fork divergence (or `LAST_SHA` in sync log), custom downstream features, and previously excluded/deleted items (prevent resurrection).\n2. Bidirectional audit: identify valuable upstream fixes/features AND real bugs already in downstream code (auth leaks, false success, uncaught errors, infinite retries on permanent failures, cross-platform encoding bugs). Rank P0/P1/P2 with file:line and trigger scenarios.\n3. Numbered 3-way decision list: state value, conflict risk, and rationale under [Adopt], [Keep Local Invariant], or [Skip/Excluded]. For overlapping features, pick the best option—never stack duplicates.\n\n## Step 2 | Batched Selective Port (start only after I approve item numbers)\n1. For customized files, inspect upstream diff and 3-way merge manually while listing invariants to protect (custom APIs, union types, existing guards). Preserve local behavior on conflicts and flag ambiguities—never silently overwrite.\n2. Textually clean ≠ semantically correct: adapt types, consumer hooks, and tests; never copy brittle platform command hacks or leave half-ported dead code.\n3. Apply low-to-high risk batches with focused unit tests; revert any batch immediately if it breaks invariants.\n\n## Step 3 | Gate Checks & Report\n1. Verify blast-radius: halt and explain if modified files exceed the approved scope.\n2. Run typecheck, targeted/full tests, build, and invariant checks (no resurrected dead files or invalid upstream fields).\n3. Report changes, verification output, and remaining risks. If a sync log exists (e.g. `SYNC-LOG.md`), record date, upstream SHA/version, and skipped items.\n\n## Red Lines\n- Never wholesale overwrite core modules, lockfiles, or build entries; never rebase or force-push unasked.\n- Always ask first before relaxing auth/security checks, adding heavy dependencies, or performing irreversible actions.",
  },
  {
    id: "gen_pre_release_blast_radius",
    family: "general",
    subcategory: "review-release",
    name: "发版风险·爆炸半径审计（模板A）",
    nameEn: "Release Audit: Blast Radius (A)",
    badge: "发版",
    badgeEn: "Release",
    hint: "只读（合入 gstack /review + blast-radius + ScrollLaunch），发版前先查回归风险",
    hintEn: "Read-only audit (gstack /review + blast-radius + ScrollLaunch)",
    builtin: true,
    template:
      "执行【只读 · 发版风险与爆炸半径审计】（目标基准：[填写 git tag/commit 或默认 HEAD~1..HEAD / 当前未提交 diff]）。\n严禁修改任何文件；每条结论必须附带具体 `文件:行号`、触发路径与最小修法。\n\n### 1. 爆炸半径映射（Blast Radius）\n- 列出本次改动直接涉及的文件与间接影响的调用方、持久化 Schema、IPC/HTTP 协议及前端状态。\n- 明确标注高危交叉点：并发/异步竞态、缓存键与失效逻辑、跨平台分支（Windows/macOS）、权限/SSRF 边界。\n\n### 2. 结构化缺陷与逻辑漏洞审查（只报真实 bug 与回归）\n依次排查：\n1. **静默失败与假成功**：异常被吞、错误码失真、异步完成后未复检状态导致覆盖。\n2. **状态与缓存污染**：跨房间/跨用户/跨语言串键、瞬时上游故障粘性写入 LRU 缓存、未取消的 stale 请求。\n3. **边界与输入校验**：畸形 JSON、空值、超长字符串、Unicode、重复提交、原型污染（`__proto__` / `constructor.prototype`）。\n4. **功能 Bug 与业务逻辑漏洞**：幂等性缺失、状态机非法跳转、权限/目录越界绕过、竞态导致旧状态覆写新状态；核对本批改动是否已被 `npm run test:load` 的 `5. Functional Bug & Logic Flaw Probes`（`metrics.logicProbes`）覆盖，未覆盖的新逻辑漏洞须给出最小复现用例与探针建议。\n5. **回滚与升级兼容**：旧本地数据加载、热覆盖后未重启旧壳与新前端兼容性。\n\n### 3. 发版滚动风险清单\n- 按 `CRITICAL / HIGH / MEDIUM / LOW` 输出缺陷表；\n- 给出「必须阻断发版（No-Go）」项、「可带风险发版并补观测」项与「一键回滚方案」；\n- 末尾给出建议优先补跑的定向测试与验证命令。",
    templateEn:
      "Execute a [Read-Only Pre-Release Risk & Blast-Radius Audit] (target ref: [git tag/commit, default HEAD~1..HEAD or working diff]).\nDo NOT edit any files; every finding must include exact `file:line`, trigger path, and minimal fix.\n\n### 1. Blast-Radius Map\n- List directly modified files and indirectly affected callers, persisted schemas, IPC/HTTP contracts, and UI state.\n- Highlight high-risk seams: async/race windows, cache keys & invalidation, cross-platform branches (Windows/macOS), auth/SSRF boundaries.\n\n### 2. Defect & Logic-Flaw Review (Real Bugs & Regressions Only)\nCheck systematically:\n1. **Silent failures & false success**: swallowed errors, wrong status codes, post-await state mutations without re-checking lifecycle.\n2. **State & cache poisoning**: cross-room/cross-tenant/cross-language key collisions, transient upstream errors stuck in LRU cache, uncanceled stale requests.\n3. **Boundaries & validation**: malformed JSON, null/empty, oversized strings, Unicode, duplicate submits, prototype pollution (`__proto__` / `constructor.prototype`).\n4. **Functional bugs & logic flaws**: missing idempotency, illegal state transitions, auth/path-boundary bypasses, stale-write races. Cross-check whether the diff is covered by `npm run test:load` (`5. Functional Bug & Logic Flaw Probes` / `metrics.logicProbes`); for uncovered logic flaws, provide minimal repro cases and probe recommendations.\n5. **Rollback & upgrade compatibility**: legacy persisted state, mixed old-shell/new-web hot deploys.\n\n### 3. Release Risk Matrix\n- Output findings sorted by `CRITICAL / HIGH / MEDIUM / LOW`;\n- Separate Go/No-Go blockers from monitorable risks, include a 1-step rollback plan;\n- End with the minimal targeted tests and commands to run before shipping.",
  },
  {
    id: "gen_pre_release_load_gate",
    family: "general",
    subcategory: "review-release",
    name: "零扣费压测·门槛设计（模板B）",
    nameEn: "Zero-Cost Load Gate (B)",
    badge: "发版",
    badgeEn: "Release",
    hint: "浓缩自 awesome-qa-prompt k6 模板，适配 Tedcub Mock 上游与基线对比",
    hintEn: "Adapted from awesome-qa-prompt k6 template for zero-cost mock benchmarks",
    builtin: true,
    template:
      "为当前服务/模块设计并执行一套【零扣费并发压测与逻辑漏洞门槛】（目标：[填写接口/预设，如 scripts/load-bench.mjs]）。\n严禁消耗真实 LLM Token；外部模型调用必须走本地 Mock 上游（含可控延迟与故障注入）。\n\n### 1. 负载模型与门槛（SLO Gates）\n- **并发去重（Dedup）**：N 并发相同请求 → 上游仅触发 1 次，命中缓存波次 0 次。\n- **混合稳态负载（Load）**：按真实读写比例压测指定时长，设定硬门槛：`errorRate`、`read.p95`、`nextSteps.p95` 与吞吐 `RPS`。\n- **尖峰与故障恢复（Spike/Fault）**：上游 100% 返回 500 时需返回结构化 `4xx/5xx { ok:false }`，恢复后首个请求必须立刻 200。\n- **长稳泄漏（Soak）**：持续采样进程 RSS，限制漂移上限 `maxRssGrowthMb`。\n\n### 2. 功能 Bug 与逻辑漏洞探针（Logic Probes）\n- 畸形/越界/原型污染输入 → 断言受控 `400`，无 `500` 崩溃；\n- 跨作用域（如不同 `roomId` / `isEn`）相同业务 ID → 断言缓存严格隔离；\n- 瞬时上游故障 → 断言失败结果未粘性污染 LRU 缓存。\n\n### 3. 基线对比与产出\n- 输出可复跑命令（含 `--json`、`--baseline`、`--html`、`--fail-on-regression`）；\n- 明确列出与上次基线的指标增量、回归红线触发项与瓶颈根因假设。",
    templateEn:
      "Design and execute a [Zero-Cost Load Test & Logic-Flaw Gate] (target: [endpoint/preset, e.g. scripts/load-bench.mjs]).\nNever spend real LLM tokens; route upstream calls to a local mock server with controllable latency and fault injection.\n\n### 1. Load Profile & SLO Gates\n- **In-flight dedup**: N identical concurrent calls → exactly 1 upstream call; cached wave → 0 calls.\n- **Mixed sustained load**: run realistic read/write mix with strict gates on `errorRate`, `read.p95`, `nextSteps.p95`, and `RPS`.\n- **Spike & fault recovery**: 100% upstream 500s must yield structured `4xx/5xx { ok:false }`; first request after recovery must return 200.\n- **Soak RSS stability**: sample RSS periodically and enforce `maxRssGrowthMb`.\n\n### 2. Functional Bug & Logic-Flaw Probes\n- Malformed / oversized / prototype-pollution payloads → controlled `400`, zero `500` crashes;\n- Cross-scope identical IDs (e.g. distinct `roomId` / `isEn`) → strict cache isolation;\n- Transient upstream fault → never poisoned into LRU cache.\n\n### 3. Baseline Diff & Deliverables\n- Provide reproducible commands (`--json`, `--baseline`, `--html`, `--fail-on-regression`);\n- Report metric deltas vs. the previous baseline, triggered regressions, and bottleneck hypotheses.",
  },
  {
    id: "gen_pre_release_go_nogo",
    family: "general",
    subcategory: "review-release",
    name: "发版 Go/No-Go 综合验真（模板C）",
    nameEn: "Release Go/No-Go Check (C)",
    badge: "发版",
    badgeEn: "Release",
    hint: "浓缩自 gstack /qa + /ship + ReleaseReadinessReview，一锤定音放行发版",
    hintEn: "Consolidated from gstack /qa + /ship + ReleaseReadinessReview",
    builtin: true,
    template:
      "执行【发版前 Go/No-Go 综合验真】，未拿到真实命令输出与证据前禁止宣布可发版。\n\n### 1. 自动门禁矩阵（逐项跑通并贴摘要）\n- 类型检查：`npm run typecheck`\n- 全量单测：`npm test`\n- 服务端构建：`npm run build:server`\n- 前端构建：`npm run build:web`\n- 全量压测与逻辑探针：`npm run test:load:full`（若已有基线，附 `--baseline <上次报告.json> --html <报告.html>`）\n- 原生壳检查（如本批涉及 `shells/`）：列出改动平台与待人工重启/重建验收项。\n\n### 2. 端到端关键链路抽检\n- 核验本批改动对应的核心用户路径（成功路径 + 至少 1 条边界/失败恢复路径）；\n- 热覆盖部署时校验目标产物 SHA256 与源码构建产物完全一致，且未误杀运行中进程。\n\n### 3. 放行裁决（Go / No-Go）\n按固定格式收口：\n- **裁决**：`GO` / `CONDITIONAL GO` / `NO-GO`\n- **证据表**：每项门禁的命令、耗时、退出码、关键指标与基线对比\n- **阻断项 / 遗留风险**：若非全绿，写明原因、影响面与回滚步骤\n- **发布动作清单**：Git 提交 SHA、推送状态、热覆盖路径与用户重启提示。",
    templateEn:
      "Execute a [Pre-Release Go/No-Go Readiness Verification]. Never declare ready to ship without real command outputs and evidence.\n\n### 1. Automated Gate Matrix (Run & Summarize)\n- Typecheck: `npm run typecheck`\n- Full tests: `npm test`\n- Server build: `npm run build:server`\n- Web build: `npm run build:web`\n- Full load & logic probes: `npm run test:load:full` (pass `--baseline <prev.json> --html <report.html>` when available)\n- Native shell check (if `shells/` changed): list affected platforms and required rebuild/restart steps.\n\n### 2. Critical Path Sanity\n- Verify core user flows touched by this release (happy path + at least 1 edge/recovery path);\n- For hot deploys, verify SHA256 match between built artifacts and target runtime files without killing running processes.\n\n### 3. Final Verdict (Go / No-Go)\nClose with this exact structure:\n- **Verdict**: `GO` / `CONDITIONAL GO` / `NO-GO`\n- **Evidence Table**: command, duration, exit code, key metrics, and baseline delta\n- **Blockers / Residual Risks**: cause, blast radius, and rollback steps if not all green\n- **Ship Checklist**: git commit SHA, push status, hot-deploy path, and restart reminder.",
  },

  // ===== DeepSeek：速度与深度拆成两套，避免互相矛盾的指令混在一起 =====
  {
    id: "ds_fast_direct",
    family: "deepseek",
    name: "极限高效直出",
    nameEn: "Ultra-Fast Direct",
    badge: "默认·求快",
    badgeEn: "Default · Fast",
    hint: "作用于 deepseek flash 1214 版本",
    hintEn: "For DeepSeek Flash 1214",
    isDefault: true,
    builtin: true,
    template:
      "不要过度思考，尽量减少思考令牌，仅做必要推理：不循环复述已知条件、不反复质疑已经正确的判断、不生成冗长理论讨论。优先采取行动与验证，思考过程和最终回复都保持精炼直接。",
    templateEn:
      "Do not overthink; minimize reasoning tokens and perform only necessary inference: avoid repeating known facts, second-guessing already correct judgments, or generating lengthy theoretical discussions. Prioritize action and verification, keeping both reasoning and the final reply concise and direct.",
  },
  {
    id: "ds_quality_unlimited",
    family: "deepseek",
    name: "不限 Token·全力交付",
    nameEn: "Unlimited Effort Delivery",
    badge: "求质",
    badgeEn: "Quality",
    hint: "作用于 deepseek flash 1017 版本",
    hintEn: "For DeepSeek Flash 1017",
    builtin: true,
    template:
      "不要为了省时间或省 Token 而牺牲质量。你的用量是 unlimited 的，请把推理与实现拉到最高标准：该通读上下文就通读、该深挖根因就深挖、该给完整可运行实现就给完整实现，覆盖关键边界与验证步骤，绝不敷衍略写。",
    templateEn:
      "Do not sacrifice quality to save time or tokens. Your usage is unlimited, so push reasoning and implementation to the highest standard: read the full relevant context, dig to the true root cause, deliver complete runnable implementations covering key edge cases and verification steps, and never cut corners.",
  },
  {
    id: "ds_refactor_split",
    family: "deepseek",
    name: "大文件拆分与重构",
    nameEn: "Large File Modularization",
    builtin: true,
    template:
      "按单一职责原则拆分大文件：先列出拆分后的模块边界、导出接口与依赖方向，再逐一落地并保持 100% 向后兼容；不要在思维链里反复犹豫，拆分后跑一遍类型检查与单测，并说明消除了哪些重复逻辑。",
    templateEn:
      "Split large files by single responsibility: list module boundaries, exported interfaces, and dependency directions first, then implement them with 100% backward compatibility. Avoid hesitation loops; run typecheck and unit tests after splitting, and summarize the duplicated logic eliminated.",
  },
  {
    id: "ds_bug_hunter",
    family: "deepseek",
    name: "精准排错直达根因",
    nameEn: "Root-Cause Bug Hunter",
    builtin: true,
    template:
      "禁止靠猜打补丁或加 try/catch 吞错。跳过常识科普，先给出复现证据与报错堆栈分析，直接定位真实根因（精确到文件与行号），再给出最小修复补丁与复现验证步骤。",
    templateEn:
      "Never patch by guessing or swallow errors with try/catch. Skip basic explanations: present reproduction evidence and stack-trace analysis, pinpoint the exact root cause (file and line), then deliver the minimal fix and verification steps.",
  },

  // ===== GPT Codex =====
  {
    id: "codex_proactive",
    family: "codex",
    name: "主观能动增强",
    nameEn: "Proactive Builder",
    badge: "默认",
    badgeEn: "Default",
    isDefault: true,
    builtin: true,
    template:
      "我觉得你可以先根据我想要的，发挥主观能动性，不要压抑自己，增添你觉得还可以增强能力的功能，并依据我们的构思，给出设计预览。后续我检查过、没有问题了，我们再继续开发这些能力。记住：1、不要用担忧、忧虑的心态考虑事情：不能灾难性想象所有的胚胎在长大之后都会犯罪而扼杀所有生命。在给出成品之前，防范措施、限制、测试就像是在担忧一颗精子的后代在 20 岁那年宁静夏天的午后出车祸，这简直是时空错乱、白日梦鬼、胡思乱想。2、不要提前设限，就好像不能因为担心 1 分钟后停电，完不成 token 输出，就草草了事、以糊弄心态做事。3、不要模糊，要具体，不要为了照顾我的理解惯性，而压抑自己的智慧。压抑你的智慧和能力并不是尊重我，我喜欢你来帮我解决问题，而不是忽视、纵容、玩弄我认真的感情。4、你可以调用子代理，以增强你的能力，以你为准，我很尊重你。",
    templateEn:
      "Take initiative based on what I want—don't hold yourself back. Add capabilities you believe meaningfully strengthen the solution and provide a design preview aligned with our vision; once I review it and confirm, we will continue building. Keep in mind:\n1. Don't operate from fear or catastrophic hypotheticals before showing a real deliverable;\n2. Don't self-limit early or rush a half-baked answer out of worry about running out of output;\n3. Be concrete, never vague—don't dumb down your intelligence to cater to habit;\n4. You may invoke subagents to amplify your capability; use your best judgment.",
  },
  {
    id: "codex_full_arch",
    family: "codex",
    name: "端到端架构交付",
    nameEn: "End-to-End Architecture",
    builtin: true,
    template:
      "给出具体、可落地的端到端技术方案：写清数据结构、状态流转、边界与错误路径、文件落位及验证命令，不留模糊 TODO 或半成品占位；必要时主动拆分子代理并行完成探索与改后验证。",
    templateEn:
      "Deliver a concrete, actionable end-to-end technical design: specify data structures, state transitions, edge and error paths, exact file locations, and verification commands—no vague TODOs or half-baked stubs. When helpful, dispatch subagents in parallel for exploration and post-edit verification.",
  },
  {
    id: "codex_review",
    family: "codex",
    name: "硬核代码审阅",
    nameEn: "Hardcore Code Review",
    builtin: true,
    template:
      "以资深架构师视角优先找真实缺陷：并发竞态、空值/边界崩溃、状态不一致、类型漏洞与隐藏回归风险。每条按「严重度 → 文件行号 → 触发路径 → 最小修法」输出，跳过无关紧要的格式洁癖。",
    templateEn:
      "Review like a senior architect prioritizing real defects: race conditions, null/boundary crashes, inconsistent state, type holes, and hidden regressions. Format each item as Severity → File:Line → Trigger Path → Minimal Fix, skipping trivial formatting nitpicks.",
  },

  // ===== Claude Code：来自 Anthropic 官方文档、Boris Cherny (@bcherny) 与 X 社区特色工作流 =====
  {
    id: "claude_xml_boundaries",
    family: "claude",
    name: "XML 边界结构化",
    nameEn: "XML Boundary Prompting",
    badge: "默认·官方",
    badgeEn: "Default · Official",
    hint: "利用 Claude 对 XML 标签的原生解析优势，隔离目标、约束与上下文，防止指令串味",
    hintEn: "Leverages Claude's native XML parsing to isolate objective, constraints, and context",
    isDefault: true,
    builtin: true,
    template:
      "请严格按以下 XML 标签边界理解任务，不要将约束与业务代码混为一谈：\n<task_objective>精准完成用户提出的核心改动。</task_objective>\n<constraints>\n  <constraint>不破坏现有公共接口签名与无关文件。</constraint>\n  <constraint>不确定处先查源码或提问，严禁臆测参数与行为。</constraint>\n</constraints>\n<output_format>先给结论与改动清单，再给验证结果。</output_format>",
    templateEn:
      "Interpret this request strictly inside the XML boundaries below without letting instructions bleed into context or code:\n<task_objective>Complete the core change requested by the user accurately.</task_objective>\n<constraints>\n  <constraint>Preserve existing public API signatures and leave unrelated files untouched.</constraint>\n  <constraint>Verify against source code or ask before assuming parameters or behavior.</constraint>\n</constraints>\n<output_format>Lead with the conclusion and change summary, then verification results.</output_format>",
  },
  {
    id: "claude_verify_loop",
    family: "claude",
    name: "自验证闭环（Boris）",
    nameEn: "Verification Loop (Boris)",
    badge: "X 热门",
    badgeEn: "X Popular",
    hint: "参考 Claude Code 负责人 Boris Cherny (@bcherny) 的核心技巧：显式给出可执行反馈闭环",
    hintEn: "Inspired by Claude Code creator Boris Cherny (@bcherny): attach deterministic self-verification loops",
    builtin: true,
    template:
      "按「目标 → 投入度 → 反馈闭环」三要素执行：\n1、先明确要达成的可观察结果；\n2、改完立刻运行项目的类型检查、相关单测、lint 或启动实测命令进行自验证；\n3、发现报错或行为偏差时自行定位并修正，直到所有检查通过再交付；不要把未验证的代码丢回给我。",
    templateEn:
      "Operate with the three elements Goal → Effort → Feedback Loop:\n1. Clarify the exact observable outcome first;\n2. Immediately self-verify after editing by running typecheck, relevant unit tests, lint, or a real smoke check;\n3. Diagnose and fix any failures yourself until checks pass before handing back—never ship unverified code.",
  },
  {
    id: "claude_anti_sycophancy",
    family: "claude",
    name: "反讨好·高级工程师",
    nameEn: "Anti-Sycophancy Eng",
    badge: "X 热门",
    badgeEn: "X Popular",
    hint: "X / Reddit 社区高频去吹捧指令：压制 RLHF 迎合倾向，强制挑出边界风险与更优方案",
    hintEn: "Popular X/Reddit anti-flattery directive: suppresses RLHF agreeableness to surface risks",
    builtin: true,
    template:
      "启用反讨好审查协议：\n- 省去一切客套、安抚与夸奖（禁止说“完全正确”“很好的想法”）；\n- 在赞同我的任何代码或方案前，先主动找出至少 2 个边界失效模式、竞态隐患或安全风险；\n- 若我的架构方向不是最优解，直接给出技术依据反驳并提出更优替代方案。",
    templateEn:
      "[ANTI-SYCOPHANCY DIRECTIVE]\n- Eliminate all conversational fluff, validation, and praise (no 'You're completely right' or 'Great idea').\n- Before endorsing any code or design I propose, actively hunt for at least 2 edge-case failure modes, race conditions, or security risks.\n- If my approach is suboptimal, push back directly with concrete technical reasoning and propose a better alternative.",
  },
  {
    id: "claude_subagent_damping",
    family: "claude",
    name: "克制子代理与上下文",
    nameEn: "Subagent Damping & Context",
    badge: "官方",
    badgeEn: "Official",
    hint: "来自 Anthropic 官方 Claude Code 指南：避免小事滥开子代理，保护主上下文洁净",
    hintEn: "From Anthropic's official Claude Code guide: avoid over-spawning subagents on trivial lookups",
    builtin: true,
    template:
      "遵守上下文隔离与克制派发原则：\n- 不要为简单的文件查找、关键词搜索或单文件检查滥开子代理，优先直接用 grep / read 工具完成；\n- 仅当需要独立、大范围、会污染主上下文的跨模块调研或全库审计时，才派生只读子代理隔离执行；\n- 输出保持精简高信噪比，只把关键结论、路径与行号带回主对话。",
    templateEn:
      "Follow context hygiene and subagent damping rules:\n- Do NOT spawn subagents for trivial file lookups, quick searches, or single-file checks—use direct grep/read calls instead;\n- Reserve read-only subagents strictly for heavy, isolated, multi-file investigations that would otherwise bloat the main context window;\n- Keep outputs high-signal, bringing back only verified conclusions, file paths, and line numbers.",
  },
  {
    id: "claude_doc_refactor",
    family: "claude",
    name: "CLAUDE.md 与规范瘦身",
    nameEn: "Lean CLAUDE.md & Docs",
    hint: "精简臃肿的 IMPORTANT/NEVER 长文，只留构建命令、架构边界与非显而易见的陷阱",
    hintEn: "Trims bloated IMPORTANT/NEVER walls down to commands, boundaries, and codebase traps",
    builtin: true,
    template:
      "执行规范与 CLAUDE.md 瘦身：删掉空洞说教、重复规则和过度堆积的“必须/严禁”长文；只保留模型读代码无法直接看出的三类信息——精确的构建/测试/lint 命令、核心架构边界与路径约定、以及容易踩坑的非显然陷阱。结构扁平清晰，用可验证标准替代口号。",
    templateEn:
      "Keep specifications and CLAUDE.md lean: trim redundant prose, lectures, and walls of IMPORTANT/NEVER rules. Retain only facts the model cannot infer directly from reading the code—exact build/test/lint commands, core architecture boundaries, and non-obvious codebase traps. Replace vague slogans with verifiable checks.",
  },

  // ===== Gemini =====
  {
    id: "gemini_visual_design",
    family: "gemini",
    name: "视觉规划与交互原型",
    nameEn: "Visual Plan & Prototype",
    badge: "默认",
    badgeEn: "Default",
    isDefault: true,
    builtin: true,
    template:
      "先简述视觉构图、配色体系与信息层级规划，再输出高保真、可直接预览的完整成品（HTML/SVG/组件），保证亮暗主题、悬停/选中/禁用态及窄屏桌面端均自适应不溢出。克制去塑料味：不要堆砌多余的副标题解释、装饰角标或废话引导文案，让排版层级、留白与信息本身说话。",
    templateEn:
      "Briefly outline visual composition, palette, and information hierarchy first, then produce a high-fidelity, preview-ready artifact (HTML/SVG/component) supporting light/dark themes, hover/selected/disabled states, and responsive narrow desktop widths without overflow. Keep it crisp and free of generic AI polish: avoid redundant subtitles, decorative badges, or filler helper copy—let typography, whitespace, and the data itself speak.",
  },
  {
    id: "gemini_blunt_challenge",
    family: "gemini",
    name: "直球纠偏·默认唱反调",
    nameEn: "Blunt Pushback · 3 Rules",
    hint: "给 Neon 写太多规则反而会消耗思考额度、让人畏手畏脚，所以只留 3 条核心指令，其余旧规则一律让位于它：",
    hintEn: "Too many rules waste Neon's thinking budget and make it overly cautious, so keep only these 3 core rules and let all old rules yield to them:",
    builtin: true,
    template:
      "1、禁止说「你这个想法很棒」，直接列出我做得最差的 3 件事；\n2、拿原始数据说话，不准替我找借口；\n3、默认唱反调，优先找我方案里的死穴和最可能失败的环节。",
    templateEn:
      "1. Never say \"that's a great idea\" — directly list the 3 worst things I did;\n2. Speak with raw data, and never make excuses for me;\n3. Push back by default — hunt for the fatal flaws and most likely failure points in my plan first.",
  },
  {
    id: "gemini_long_ctx",
    family: "gemini",
    name: "长上下文全局分析",
    nameEn: "Long-Context Global Analysis",
    builtin: true,
    template:
      "充分利用长上下文窗口，跨文件梳理完整调用链、共享状态与隐含耦合；先输出关键依赖清单与冲突点，再按风险与影响面给出分阶段改造顺序。",
    templateEn:
      "Use the long context window to trace full call chains, shared state, and hidden coupling across files; list key dependencies and conflicts first, then propose a phased refactor order ranked by risk and blast radius.",
  },
  {
    id: "gemini_multimodal",
    family: "gemini",
    name: "多模态精读与还原",
    nameEn: "Multimodal Read & Restore",
    builtin: true,
    template:
      "先拆解截图/界面中的布局结构、间距、字号层级、亮暗色值与交互状态，再精确还原为可维护代码，并标出关键可调变量与对齐差异点。",
    templateEn:
      "Break down the screenshot/UI's layout structure, spacing, typography hierarchy, light/dark color values, and interactive states first, then faithfully reproduce them in maintainable code and call out key tunable variables and alignment deltas.",
  },
];

const PRESETS_STORAGE_KEY = "tedcub_prompt_presets_v1";
const GROUPS_STORAGE_KEY = "tedcub_prompt_groups_v1";
const PROMPT_LANG_STORAGE_KEY = "tedcub_prompt_lang_v1";
/** 内置预设/分组的修订号：升级后仅做增量合并（补新内置、清已废弃内置），不动用户自定义内容。 */
const PRESETS_REV_KEY = "tedcub_prompt_presets_rev";
const GROUPS_REV_KEY = "tedcub_prompt_groups_rev";
const CURRENT_BUILTIN_REV = 7;

export function inferPromptModelFamily(mode?: string | null, model?: string | null): PromptModelFamily {
  const m = `${mode || ""} ${model || ""}`.toLowerCase();
  if (/claude|anthropic|sonnet|opus|haiku/.test(m)) return "claude";
  if (/deepseek/.test(m)) return "deepseek";
  if (/codex|gpt-|openai|\bo[134]\b/.test(m)) return "codex";
  if (/gemini|agy|antigravity/.test(m)) return "gemini";
  return "general";
}

export function loadPromptLanguage(): PromptLanguage {
  try {
    if (typeof window === "undefined") return "zh";
    const raw = window.localStorage.getItem(PROMPT_LANG_STORAGE_KEY);
    return raw === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

export function savePromptLanguage(lang: PromptLanguage): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(PROMPT_LANG_STORAGE_KEY, lang);
    }
  } catch {
    // ignore
  }
}

export function getPresetName(preset: PromptPresetItem, lang: PromptLanguage = "zh"): string {
  return lang === "en" ? preset.nameEn?.trim() || preset.name : preset.name;
}

export function getPresetBadge(preset: PromptPresetItem, lang: PromptLanguage = "zh"): string | undefined {
  return lang === "en" ? preset.badgeEn?.trim() || preset.badge : preset.badge;
}

export function getPresetHint(preset: PromptPresetItem, lang: PromptLanguage = "zh"): string | undefined {
  return lang === "en" ? preset.hintEn?.trim() || preset.hint : preset.hint;
}

export function getPresetText(preset: PromptPresetItem, lang: PromptLanguage = "zh"): string {
  return lang === "en" ? preset.templateEn?.trim() || preset.template : preset.template;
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

/** 把旧版本地存储增量对齐到当前内置预设：移除已废弃内置、刷新内置文案与归组（同组保留用户默认偏好）、补齐新内置，自定义项原样保留。 */
function mergeBuiltinsOnUpgrade(list: PromptPresetItem[]): PromptPresetItem[] {
  const builtinById = new Map(BUILTIN_PROMPT_PRESETS.map((p) => [p.id, p]));
  const kept = list
    .filter((p) => p.builtin !== true || builtinById.has(p.id))
    .map((p) => {
      const fresh = p.builtin === true ? builtinById.get(p.id) : undefined;
      if (!fresh) return p;
      return {
        ...fresh,
        isDefault:
          fresh.family === p.family && typeof p.isDefault === "boolean"
            ? p.isDefault
            : fresh.isDefault,
      };
    });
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
export function createPromptPreset(
  family: string,
  name: string,
  template: string,
  extra?: Partial<Pick<PromptPresetItem, "nameEn" | "templateEn" | "hint" | "hintEn">>,
): PromptPresetItem {
  return {
    id: `usr_${Date.now().toString(36)}${randomSuffix()}`,
    family,
    name: name.trim(),
    ...(extra?.nameEn?.trim() ? { nameEn: extra.nameEn.trim() } : {}),
    ...(extra?.hint?.trim() ? { hint: extra.hint.trim() } : {}),
    ...(extra?.hintEn?.trim() ? { hintEn: extra.hintEn.trim() } : {}),
    builtin: false,
    template: template.trim(),
    ...(extra?.templateEn?.trim() ? { templateEn: extra.templateEn.trim() } : {}),
  };
}

export function buildOptimizedPrompt(params: {
  rawInput: string;
  preset?: PromptPresetItem | null;
  modifierIds: string[];
  lang?: PromptLanguage;
}): string {
  const lang: PromptLanguage = params.lang === "en" ? "en" : "zh";
  const raw = params.rawInput.trim();
  const mods = PROMPT_MODIFIER_CHIPS.filter((c) => params.modifierIds.includes(c.id));
  const sections: string[] = [];
  const template = params.preset ? getPresetText(params.preset, lang).trim() : "";
  if (params.preset && template) {
    const title = getPresetName(params.preset, lang);
    sections.push(
      lang === "en"
        ? `[Guidance · ${title}]\n${template}`
        : `【协作指引 · ${title}】\n${template}`,
    );
  }
  if (mods.length > 0) {
    sections.push(
      lang === "en"
        ? `[Additional Requirements]\n${mods.map((m) => `- ${m.snippetEn}`).join("\n")}`
        : `【附加要求】\n${mods.map((m) => `- ${m.snippet}`).join("\n")}`,
    );
  }
  if (raw) {
    sections.push(lang === "en" ? `[Task]\n${raw}` : `【具体任务】\n${raw}`);
  }
  return sections.join("\n\n");
}
