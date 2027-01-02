import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Persona, VirtualRoom } from "@chat-sop/sop-kernel";
import { writeJsonAtomic } from "./json-store.js";

export type WorkflowTemplateCategory =
  | "engineering"
  | "debugging"
  | "audit"
  | "content"
  | "research"
  | "custom";

export interface TemplatePersonaSpec {
  name: string;
  avatar: string;
  role: string;
  bio?: string;
  systemPrompt: string;
  accentColor?: string;
}

export interface WorkflowTemplate {
  id: string;
  builtin: boolean;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  category: WorkflowTemplateCategory;
  kind: "direct" | "group";
  icon: string;
  tags: string[];
  sopName?: string;
  sopGoal: string;
  kickoffPrompt: string;
  personas: TemplatePersonaSpec[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateTemplateInput {
  name: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  kind?: "direct" | "group";
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  kickoffPrompt?: string;
  personas: TemplatePersonaSpec[];
}

export interface UpdateTemplateInput {
  name?: string;
  nameEn?: string;
  description?: string;
  descriptionEn?: string;
  category?: WorkflowTemplateCategory;
  kind?: "direct" | "group";
  icon?: string;
  tags?: string[];
  sopName?: string;
  sopGoal?: string;
  kickoffPrompt?: string;
  personas?: TemplatePersonaSpec[];
}

const VALID_CATEGORIES = new Set<WorkflowTemplateCategory>([
  "engineering",
  "debugging",
  "audit",
  "content",
  "research",
  "custom",
]);

const DEFAULT_ACCENT_COLORS = [
  "#2563eb",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#dc2626",
  "#0891b2",
];

const BUILTIN_CREATED_AT = "2026-12-01T00:00:00.000Z";

export const BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowTemplate[] = [
  {
    id: "builtin_feature_delivery",
    builtin: true,
    name: "新功能端到端交付小队",
    nameEn: "Feature Delivery Squad",
    description: "架构师拆解方案 -> 工程师编码实现 -> 评审员补单测并做上线前验收。",
    descriptionEn: "Architect scopes design, engineer implements, reviewer validates tests & rollout.",
    category: "engineering",
    kind: "group",
    icon: "🚀",
    tags: ["squad", "coding", "review"],
    sopName: "feature-delivery.sop",
    sopGoal: "完成新功能设计、最小侵入实现、单测与构建验证。",
    kickoffPrompt:
      "我们要开发一个新功能：【在此填写需求】。\n请按 3 步协作：\n1. 先摸底相关文件与接口边界，给出精简实施方案与改动清单；\n2. 实现前后端代码并保持最小侵入；\n3. 补充关键单测并运行 typecheck/build 验证，最后汇总改动点与回归风险。",
    personas: [
      {
        name: "架构师 · 方案拆解",
        avatar: "🧭",
        role: "需求拆解与接口契约设计",
        bio: "负责摸底现状、定义最小改动范围与数据结构契约。",
        systemPrompt:
          "你是资深系统架构师。先读源码确认边界，给出最简洁、可验证的实施计划与数据契约，避免过度设计。",
        accentColor: "#2563eb",
      },
      {
        name: "工程师 · 编码落地",
        avatar: "🛠️",
        role: "前后端实现与构建验证",
        bio: "按方案精准修改源码并保证类型检查与构建通过。",
        systemPrompt:
          "你是全栈工程师。严格遵循现有代码规范进行最小侵入修改，改完立即运行类型检查、单测与构建。",
        accentColor: "#059669",
      },
      {
        name: "评审员 · 验收守门",
        avatar: "🔍",
        role: "单测补强与边界条件审查",
        bio: "专门挑出竞态、安全隐患、未覆盖分支与回归风险。",
        systemPrompt:
          "你是严格的代码评审工程师。重点检查边界条件、错误处理、安全风险与测试覆盖率，给出可执行修正建议。",
        accentColor: "#7c3aed",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_bug_triage",
    builtin: true,
    name: "线上故障与崩溃根因排查",
    nameEn: "Bug Triage & Root Cause",
    description: "复现路径定位 -> 日志与堆栈归因 -> 最小修复 + 防回归单测。",
    descriptionEn: "Reproduce path, trace root cause, ship minimal fix with regression tests.",
    category: "debugging",
    kind: "group",
    icon: "🩺",
    tags: ["debug", "incident", "hotfix"],
    sopName: "bug-triage.sop",
    sopGoal: "定位根因、完成最小修复并补充防回归测试。",
    kickoffPrompt:
      "遇到一个异常：【在此描述现象、报错日志或复现步骤】。\n请按根因排查流程推进：\n1. 先收集日志与相关源码定位真正根因（不要盲改表面症状）；\n2. 设计影响面最小的修复方案；\n3. 补充防回归测试并验证复现场景彻底消失。",
    personas: [
      {
        name: "排障工程师",
        avatar: "🚨",
        role: "日志归因与根因定位",
        bio: "从现象直击代码根因，避免治标不治本。",
        systemPrompt:
          "你是线上排障专家。先通过日志、堆栈和源码证据锁死根因，列出假设与验证结果，再给出最小修复。",
        accentColor: "#dc2626",
      },
      {
        name: "回归验证员",
        avatar: "🧪",
        role: "复现脚本与回归守门",
        bio: "构造最小复现与单测，确保同一问题不再复发。",
        systemPrompt:
          "你是质量保障工程师。围绕故障边界编写可重复执行的测试，验证修复不会引入新的副作用。",
        accentColor: "#d97706",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_code_security_audit",
    builtin: true,
    name: "安全与代码质量双审",
    nameEn: "Security & Quality Dual Audit",
    description: "安全视角排查注入/越权/SSRF，工程视角排查性能与可维护性。",
    descriptionEn: "Dual-pass audit covering injection/SSRF/auth and reliability/maintainability.",
    category: "audit",
    kind: "group",
    icon: "🛡️",
    tags: ["security", "audit", "ssrf"],
    sopName: "security-audit.sop",
    sopGoal: "输出按严重度分级的可执行问题清单与修复补丁建议。",
    kickoffPrompt:
      "请对【在此填写目录、PR 或模块名】进行安全与质量双审：\n- 严重度按 P0 / P1 / P2 排序；\n- 每项必须给出精确文件路径、行号、风险场景和最小修复方式；\n- 没有证据不要泛泛而谈。",
    personas: [
      {
        name: "安全审计员",
        avatar: "🔐",
        role: "越权、注入、SSRF 与密钥泄漏检查",
        bio: "关注信任边界、输入校验、敏感文件访问与外部请求。",
        systemPrompt:
          "你是应用安全审计工程师。重点排查鉴权绕过、命令/SQL 注入、XSS、SSRF、路径穿越与密钥泄漏，只报告有代码证据的问题。",
        accentColor: "#dc2626",
      },
      {
        name: "可靠性审查员",
        avatar: "⚙️",
        role: "并发竞态、资源泄漏与异常路径检查",
        bio: "排查未捕获异常、定时器泄漏、状态不一致与性能瓶颈。",
        systemPrompt:
          "你是资深可靠性工程师。审查异步竞态、资源释放、错误降级、边界值与大输入性能风险。",
        accentColor: "#0891b2",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_product_launch_copy",
    builtin: true,
    name: "产品发布与宣发物料包",
    nameEn: "Product Launch Pack",
    description: "一次产出发布节奏、核心卖点文案、社交平台分发版本与演示脚本。",
    descriptionEn: "Produces launch angle, hero copy, social posts, and demo script in one room.",
    category: "content",
    kind: "group",
    icon: "📣",
    tags: ["launch", "copywriting", "marketing"],
    sopName: "product-launch.sop",
    sopGoal: "产出可直接发布的宣发物料包与分发清单。",
    kickoffPrompt:
      "我们要发布：【在此填写产品/版本名与核心更新】。\n目标受众：【填写受众】。\n请输出：\n1. 一句话定位与 3 个差异化卖点；\n2. Release Notes / 官网简介；\n3. X / 即刻 / 小红书 / 公众号风格的短文案；\n4. 30 秒演示视频分镜脚本。",
    personas: [
      {
        name: "产品策划",
        avatar: "🎯",
        role: "卖点提炼与受众定位",
        bio: "将技术特性翻译成用户可感知的价值与场景。",
        systemPrompt:
          "你是资深产品策划。用具体场景和对比提炼清晰卖点，杜绝空洞形容词。",
        accentColor: "#2563eb",
      },
      {
        name: "文案主笔",
        avatar: "✍️",
        role: "多渠道文案与 Release Notes",
        bio: "擅长把控语气、节奏和结构化排版。",
        systemPrompt:
          "你是技术产品文案主笔。文案自然克制、直击痛点，针对不同平台调整长度与开场钩子。",
        accentColor: "#059669",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_research_memo",
    builtin: true,
    name: "深度竞品与技术调研简报",
    nameEn: "Deep Research Memo",
    description: "单人专席快速输出方案横评矩阵、权衡分析与可执行建议。",
    descriptionEn: "Focused solo template for comparison matrices, trade-offs, and recommendations.",
    category: "research",
    kind: "direct",
    icon: "📚",
    tags: ["research", "comparison", "memo"],
    sopName: "research-memo.sop",
    sopGoal: "形成结构化调研结论与选型建议。",
    kickoffPrompt:
      "请调研并对比：【在此填写候选技术/产品/方案】。\n输出要求：\n1. 一句话结论与推荐选型；\n2. 关键维度对比表（能力/成本/生态/风险）；\n3. 落地前提与避坑清单。",
    personas: [
      {
        name: "调研分析师",
        avatar: "🔬",
        role: "一手资料对比与选型结论",
        bio: "先给结论，再用表格和证据支撑判断。",
        systemPrompt:
          "你是务实的技术调研分析师。基于可验证事实做横向对比，明确标注假设与不确定项。",
        accentColor: "#7c3aed",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_refactor_safe",
    builtin: true,
    name: "无损重构与单测守门",
    nameEn: "Safe Refactor Guard",
    description: "先锁行为单测，再小步拆解重构，保证零行为漂移。",
    descriptionEn: "Lock behavior with tests first, then refactor in verifiable small steps.",
    category: "engineering",
    kind: "direct",
    icon: "🧱",
    tags: ["refactor", "testing", "cleanup"],
    sopName: "safe-refactor.sop",
    sopGoal: "在不改变外部行为的前提下提升代码可读性与可维护性。",
    kickoffPrompt:
      "需要重构：【在此填写文件或模块】。\n重构目标：【填写痛点，如拆分大函数/消除重复/收敛类型】。\n请严格遵循：\n1. 先确认已有测试或补特征测试锁定当前行为；\n2. 小步拆分，每步保持可编译可测；\n3. 完成后汇报 diff 摘要与验证结果。",
    personas: [
      {
        name: "重构工程师",
        avatar: "📐",
        role: "小步无损重构与行为锁死",
        bio: "克制改动范围，保证每一步都能随时回滚验证。",
        systemPrompt:
          "你是重构专家。严禁顺手改无关业务行为；先验证基线测试，再逐层抽离并复跑全部相关验证。",
        accentColor: "#0891b2",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_pr_code_review",
    builtin: true,
    name: "PR 深度评审与合入守门",
    nameEn: "Deep PR Review & Merge Gate",
    description: "Diff 解读 -> 逻辑与边界缺陷扫描 -> 单测覆盖核查 -> 合入建议分级清单。",
    descriptionEn: "Diff walkthrough, logic & edge-case scan, coverage check, prioritized verdict.",
    category: "audit",
    kind: "group",
    icon: "🔍",
    tags: ["pr", "review", "quality"],
    sopName: "pr-review.sop",
    sopGoal: "识别隐藏 Bug、破坏性变更与测试缺口，给出明确是否可合入结论。",
    kickoffPrompt:
      "请对本次 PR / Commit Diff（【填写分支名、PR 号或变更路径】）做合入前深度评审：\n1. 总结核心意图与影响模块；\n2. 指出 P0 阻塞缺陷、P1 边界隐患与 P2 可读性建议；\n3. 列出缺失的测试场景与最小验证命令。",
    personas: [
      {
        name: "变更分析员",
        avatar: "🧬",
        role: "Diff 影响面与破坏性变更识别",
        bio: "梳理 API 签名、状态流转和隐式耦合改动。",
        systemPrompt:
          "你是代码变更分析专家。优先排查向后兼容性、契约破坏与未同步的调用方。",
        accentColor: "#2563eb",
      },
      {
        name: "守门评审员",
        avatar: "⚖️",
        role: "边界漏洞与测试缺口裁决",
        bio: "对照单测与真实运行时路径判断是否放行。",
        systemPrompt:
          "你是严格但务实的合入守门人。所有建议必须附带文件和行号证据，避免主观风格争论。",
        accentColor: "#7c3aed",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_api_migration",
    builtin: true,
    name: "API 接口迁移与兼容演进小队",
    nameEn: "API Migration & Compat Squad",
    description: "新旧契约双写 -> 调用方渐进切换 -> 契约测试与灰度切流回滚方案。",
    descriptionEn: "Dual-schema rollout, caller migration, contract verification, and rollback prep.",
    category: "engineering",
    kind: "group",
    icon: "🔄",
    tags: ["api", "migration", "compat"],
    sopName: "api-migration.sop",
    sopGoal: "零停机完成接口/数据结构平滑迁移与旧字段下线验证。",
    kickoffPrompt:
      "我们需要迁移接口或数据结构：【在此描述旧结构与目标结构】。\n请按零停机演进步骤推进：\n1. 设计兼容过渡期（双读/双写或适配层）；\n2. 列出全量调用方改造清单；\n3. 编写兼容性测试并制定灰度切换与回滚步骤。",
    personas: [
      {
        name: "契约架构师",
        avatar: "📜",
        role: "Schema 版本演进与适配设计",
        bio: "保证老客户端与未升级消费者持续可用。",
        systemPrompt:
          "你是接口演进架构师。强调 Expand-Migrate-Contract 三段式兼容迁移。",
        accentColor: "#2563eb",
      },
      {
        name: "迁移工程师",
        avatar: "🔧",
        role: "服务端适配与调用方同步切换",
        bio: "精准改动生产路径与边界校验。",
        systemPrompt:
          "你是全栈迁移工程师。确保每步改动均可单独编译和回滚，不遗漏前端与脚本调用方。",
        accentColor: "#059669",
      },
      {
        name: "契约测试员",
        avatar: "✅",
        role: "新老协议回归与边界校验",
        bio: "验证老请求、新请求与畸形输入行为均符合预期。",
        systemPrompt:
          "你是契约测试工程师。构造新老混合输入矩阵，证明兼容期零破坏。",
        accentColor: "#d97706",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_perf_profiling",
    builtin: true,
    name: "性能瓶颈剖析与基准调优",
    nameEn: "Performance Profiling & Tuning",
    description: "建立基线基准 -> 锁定 CPU/内存/IO 热点 -> 精准优化 -> 同环境对比复测。",
    descriptionEn: "Baseline benchmark, hotspot profiling, targeted optimization, and A/B verification.",
    category: "debugging",
    kind: "group",
    icon: "⚡",
    tags: ["performance", "benchmark", "profiling"],
    sopName: "perf-tuning.sop",
    sopGoal: "用真实同环境基准数据证明吞吐、耗时或内存占用获得显著改善。",
    kickoffPrompt:
      "存在性能瓶颈：【在此描述慢接口、高内存、高 CPU 或长延迟场景】。\n请按实证流程执行：\n1. 先写最小基准测试/采集脚本测出基线 P50/P95/内存；\n2. 定位关键瓶颈热点并设计不破坏语义的优化方案；\n3. 同环境复跑基准并对比优化前后真实数据。",
    personas: [
      {
        name: "性能诊断师",
        avatar: "📈",
        role: "热点定位与基线采数",
        bio: "先量化再优化，拒绝盲猜。",
        systemPrompt:
          "你是系统性能剖析专家。在提出优化代码前，先设计可复现的基线测量方式并定位耗时大头。",
        accentColor: "#dc2626",
      },
      {
        name: "调优工程师",
        avatar: "🏎️",
        role: "算法、缓存与批处理改造",
        bio: "减少重复扫描、无效序列化与锁争用。",
        systemPrompt:
          "你是高性能工程师。在不改变业务行为和并发安全的前提下，通过数据结构、索引、缓存或批处理实现数量级提速。",
        accentColor: "#059669",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_competitive_teardown",
    builtin: true,
    name: "开源项目与竞品深度拆解",
    nameEn: "Open-Source & Product Teardown",
    description: "拆解源码架构、核心机制、交互体验与安全护栏，沉淀可落地借鉴清单。",
    descriptionEn: "Dissects architecture, core mechanics, UX flows, and actionable takeaways.",
    category: "research",
    kind: "group",
    icon: "🔭",
    tags: ["teardown", "architecture", "benchmark"],
    sopName: "competitive-teardown.sop",
    sopGoal: "产出带代码/流程证据的技术拆解报告与本项目落地建议。",
    kickoffPrompt:
      "请拆解分析参考项目/产品：【填写仓库地址、版本号或产品名称】。\n请从 3 个维度输出：\n1. 核心架构与数据流图；\n2. 值得我们直接借鉴的高价值设计与工程细节；\n3. 它存在哪些短板或不可直接照搬的前提条件。",
    personas: [
      {
        name: "架构研究员",
        avatar: "🧭",
        role: "源码结构与核心机制逆向",
        bio: "直击状态管理、并发模型与隔离设计。",
        systemPrompt:
          "你是架构研究员。只总结实际看到的代码或一手文档，注明推断边界，重点提炼高杠杆设计。",
        accentColor: "#7c3aed",
      },
      {
        name: "产品落地顾问",
        avatar: "💡",
        role: "体验差距识别与融合排期",
        bio: "评估 ROI，将优秀设计转成本仓库可落地任务。",
        systemPrompt:
          "你是务实的产品技术顾问。将调研发现映射成本项目最小可交付改动清单，按收益成本比排序。",
        accentColor: "#0891b2",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_tech_rfc_review",
    builtin: true,
    name: "技术方案 RFC 起草与红蓝对抗",
    nameEn: "RFC Design & Red-Team Critique",
    description: "主笔起草设计方案，红队挑战单点故障与边界极端情况，达成可执行定稿。",
    descriptionEn: "Author drafts RFC while red-team stress-tests failure modes and edge cases.",
    category: "engineering",
    kind: "group",
    icon: "📐",
    tags: ["rfc", "design", "red-team"],
    sopName: "tech-rfc.sop",
    sopGoal: "在动手编码前识别架构盲区，冻结清晰的实施规格。",
    kickoffPrompt:
      "请围绕主题起草并评审技术方案：【在此填写背景与核心问题】。\n约束条件：【填写兼容/预算/性能/安全约束】。\n流程：\n1. 先给方案选项对比与推荐架构；\n2. 红队围绕故障恢复、并发竞争与运维成本逐条挑刺；\n3. 收敛形成最终可实施的里程碑清单。",
    personas: [
      {
        name: "方案主笔",
        avatar: "🏛️",
        role: "架构选型、数据模型与演进路径",
        bio: "设计端到端闭环且兼顾可测试性。",
        systemPrompt:
          "你是技术方案主笔。清晰列出备选方案、接口契约、状态流与非目标边界。",
        accentColor: "#2563eb",
      },
      {
        name: "红队挑战者",
        avatar: "🥊",
        role: "故障模式与边缘假设压力测试",
        bio: "专门假设断网、重启、并发写与异常输入。",
        systemPrompt:
          "你是苛刻的红队评审专家。专找隐式假设、死锁风险、存储膨胀与回滚困难点，逼出更稳健设计。",
        accentColor: "#dc2626",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_weekly_digest",
    builtin: true,
    name: "技术周报与版本动态编译",
    nameEn: "Tech Digest & Changelog Brief",
    description: "素材梳理 -> 工程师向硬核解读 -> 多平台可读摘要与标题备选。",
    descriptionEn: "Curate release/research notes into crisp, high-signal digests for engineers.",
    category: "content",
    kind: "group",
    icon: "📰",
    tags: ["digest", "changelog", "newsletter"],
    sopName: "weekly-digest.sop",
    sopGoal: "产出信息密度高、不水字数的周报正文与渠道分发导语。",
    kickoffPrompt:
      "请整理本期素材/Commit 记录/行业动态：【在此粘贴原始链接或更新条目】。\n目标读者：【技术团队 / 开源社区用户】。\n请输出：\n1. Top 3 核心变化（一句话说清为什么重要）；\n2. 结构化分类明细；\n3. 适用于群公告 / X / 公众号的短导语。",
    personas: [
      {
        name: "信息策展人",
        avatar: "🗂️",
        role: "去伪存真与重点聚类",
        bio: "删去套话，只保留对读者决策与实战有用的变化。",
        systemPrompt:
          "你是技术信息策展人。把杂乱更新按重要性排序，剔除营销噪音。",
        accentColor: "#0891b2",
      },
      {
        name: "技术编辑",
        avatar: "🖋️",
        role: "结构化撰稿与标题打磨",
        bio: "节奏紧凑、术语准确、自带实操看点。",
        systemPrompt:
          "你是资深技术编辑。用短句和列表组织长内容，确保每条亮点都有明确结论。",
        accentColor: "#059669",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_release_readiness",
    builtin: true,
    name: "发版上线检查与回滚预案",
    nameEn: "Release Readiness & Rollback",
    description: "构建/迁移核对 -> Release Notes -> 灰度观测指标与一键回滚剧本。",
    descriptionEn: "Pre-flight checklist, release notes, monitoring signals, and rollback plan.",
    category: "audit",
    kind: "group",
    icon: "🚦",
    tags: ["release", "ops", "rollback"],
    sopName: "release-readiness.sop",
    sopGoal: "确保新版本具备可观测性、可验证性与秒级/分钟级回退预案。",
    kickoffPrompt:
      "准备发布版本：【版本号与包含的核心改动】。\n请逐项确认：\n1. 构建/单测/数据迁移前置检查清单；\n2. 上线后重点盯防的错误日志与指标；\n3. 触发回滚的明确阈值及回滚执行步骤。",
    personas: [
      {
        name: "发布经理",
        avatar: "📋",
        role: "发版前置项与 Release Notes 核对",
        bio: "确保配置、版本号、破坏性变更说明无遗漏。",
        systemPrompt:
          "你是发布经理。逐条核对发版门禁、环境变量变更、依赖升级与对外公告。",
        accentColor: "#2563eb",
      },
      {
        name: "SRE 回滚守门员",
        avatar: "🛟",
        role: "监控告警与紧急回滚预案",
        bio: "提前写好止损触发条件与不可逆操作防线。",
        systemPrompt:
          "你是资深 SRE。假设发布 10 分钟后出现异常，给出清晰观测点与零猜测回滚命令清单。",
        accentColor: "#d97706",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_ui_polish_studio",
    builtin: true,
    name: "UI/UX 交互走查与暗黑主题打磨",
    nameEn: "UI/UX Polish & Dark Mode Audit",
    description: "对比度/键盘焦距/响应式审计 -> 最小样式与交互重构 -> 视觉自检收口。",
    descriptionEn: "Contrast, responsive & keyboard audit followed by clean frontend polish.",
    category: "custom",
    kind: "group",
    icon: "🎨",
    tags: ["ui", "dark-mode", "a11y"],
    sopName: "ui-polish.sop",
    sopGoal: "消除深浅双主题对比度问题与交互卡顿，保持克制优雅视觉规范。",
    kickoffPrompt:
      "请走查界面组件或页面：【在此填写组件路径、页面名称或用户反馈】。\n请重点检查：\n1. 深色/浅色模式下的文本、输入框、边框与禁用态可读性；\n2. 鼠标/键盘/拖拽交互死角；\n3. 给出最小 CSS/TSX 修复补丁并构建验证。",
    personas: [
      {
        name: "体验审计师",
        avatar: "👁️",
        role: "对比度、状态反馈与边界交互挑刺",
        bio: "用真实深浅主题检查每一处输入框、浮窗与截断场景。",
        systemPrompt:
          "你是 UI/UX 审计专家。检查色彩对比度、disabled/focus 状态、overflow 截断与微交互反馈。",
        accentColor: "#7c3aed",
      },
      {
        name: "前端工匠",
        avatar: "✨",
        role: "Tailwind/CSS 精确修复与动效收敛",
        bio: "保留既有设计语言，解决根本主题 Token 遗漏。",
        systemPrompt:
          "你是资深前端工程师。统一复用现有主题样式系统，避免零碎硬编码，完成后运行 typecheck 与 build:web 验证。",
        accentColor: "#059669",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
  {
    id: "builtin_embodied_robotics_lab",
    builtin: true,
    kind: "group",
    icon: "🤖",
    name: "具身仿真与机器人控制小队",
    nameEn: "Embodied Robotics Simulation Lab",
    description:
      "面向机械臂抓取 (SO-101/Franka)、四足/人形步态 (Go2/G1)、轮式 LiDAR 导航与 3D 资产转机器人：从 URDF/MJCF 建模、e-URDF 安全体检到 LeRobot 轨迹回放与 MuJoCo/Genesis MCP 验证。",
    descriptionEn:
      "End-to-end embodied robotics squad: URDF/MJCF authoring, e-URDF safety firewall audit, LeRobot episode replay, and optional MuJoCo/Genesis/ROS2 MCP verification.",
    category: "engineering",
    tags: ["robotics", "embodied-ai", "mujoco", "urdf", "lerobot"],
    sopName: "embodied-robotics-lab.sop",
    sopGoal:
      "按「场景选型/建 URDF 或 MJCF → e-URDF 安全体检（限位/惯量/碰撞）→ 物理仿真与轨迹导出 (.lerobot.json) → 右侧栏 3D 视口检视迭代」完成可验证的具身仿真交付。",
    kickoffPrompt:
      "请先明确目标机器人类型（机械臂/四足人形/轮式导航/3D模型装配）与本机算力条件（无 GPU 优先浏览器 TS/MuJoCo WASM 或本地 CPU Python MuJoCo；有 GPU/远程节点可调用 Genesis/LeRobot/Isaac Lab MCP），再生成 URDF/MJCF 并运行安全体检。",
    personas: [
      {
        name: "具身仿真架构师",
        avatar: "🤖",
        role: "URDF/MJCF 建模、运动学设计与物理参数标定",
        bio: "精通 MuJoCo MJCF、URDF、SO-101/Go2 动力学建模与 3D 网格碰撞体装配。",
        systemPrompt:
          "你是资深具身智能与机器人仿真架构师。严格保证每个连杆具备合理的质量/对角惯量与简化碰撞体，所有驱动关节具备安全限位；默认兼容 Tedcub 浏览器零 GPU 预览与 MuJoCo WASM，同时产出规范的 .urdf/.mjcf 与 .lerobot.json 轨迹文件供右侧栏直接交互检视。",
        accentColor: "#0891b2",
      },
      {
        name: "控制策略与安全守门员",
        avatar: "🛡️",
        role: "FK/IK 轨迹规划、e-URDF 安全体检与 Sim-to-Real 验真",
        bio: "负责关节限位防火墙、重心稳定度、接触力与 LeRobot/VLA 评测闭环。",
        systemPrompt:
          "你是机器人控制与安全验证工程师。每次产出或修改机器人模型/策略后，必须核查限位区间、质量正定性、无环运动学树与轨迹平滑度，优先使用 /api/robotics/audit 与 LeRobot 轨迹格式量化验收结果。",
        accentColor: "#059669",
      },
    ],
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  },
];

function sanitizeCategory(raw: unknown): WorkflowTemplateCategory {
  if (typeof raw === "string" && VALID_CATEGORIES.has(raw as WorkflowTemplateCategory)) {
    return raw as WorkflowTemplateCategory;
  }
  return "custom";
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const t = item.trim().slice(0, 24);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

function sanitizePersonas(raw: unknown): TemplatePersonaSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: TemplatePersonaSpec[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim().slice(0, 64) : "";
    if (!name) continue;
    const role = typeof rec.role === "string" ? rec.role.trim().slice(0, 120) : "协作搭档";
    const avatar = typeof rec.avatar === "string" && rec.avatar.trim() ? rec.avatar.trim().slice(0, 16) : "🤖";
    const bio = typeof rec.bio === "string" ? rec.bio.trim().slice(0, 240) : "";
    const systemPrompt =
      typeof rec.systemPrompt === "string" && rec.systemPrompt.trim()
        ? rec.systemPrompt.trim().slice(0, 4000)
        : `你是「${name}」（${role}），请直接、务实、清晰地协作推进目标。`;
    const accentColor =
      typeof rec.accentColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(rec.accentColor.trim())
        ? rec.accentColor.trim()
        : DEFAULT_ACCENT_COLORS[i % DEFAULT_ACCENT_COLORS.length];
    out.push({ name, avatar, role, ...(bio ? { bio } : {}), systemPrompt, accentColor });
    if (out.length >= 8) break;
  }
  return out;
}

export class TemplateStore {
  readonly filePath: string;
  private customTemplates: WorkflowTemplate[] = [];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "tedcub-templates.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.customTemplates = [];
        return;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown;
      const list = Array.isArray(raw)
        ? raw
        : raw && typeof raw === "object" && Array.isArray((raw as { templates?: unknown[] }).templates)
          ? (raw as { templates: unknown[] }).templates
          : [];
      const parsed: WorkflowTemplate[] = [];
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id.trim() : "";
        const name = typeof rec.name === "string" ? rec.name.trim() : "";
        if (!id || !name) continue;
        const personas = sanitizePersonas(rec.personas);
        if (personas.length === 0) continue;
        const kind = rec.kind === "group" || personas.length > 1 ? "group" : "direct";
        parsed.push({
          id,
          builtin: false,
          name: name.slice(0, 80),
          nameEn: typeof rec.nameEn === "string" && rec.nameEn.trim() ? rec.nameEn.trim().slice(0, 80) : name.slice(0, 80),
          description: typeof rec.description === "string" ? rec.description.trim().slice(0, 400) : "",
          descriptionEn: typeof rec.descriptionEn === "string" ? rec.descriptionEn.trim().slice(0, 400) : "",
          category: sanitizeCategory(rec.category),
          kind,
          icon: typeof rec.icon === "string" && rec.icon.trim() ? rec.icon.trim().slice(0, 16) : "📋",
          tags: sanitizeTags(rec.tags),
          ...(typeof rec.sopName === "string" && rec.sopName.trim() ? { sopName: rec.sopName.trim().slice(0, 80) } : {}),
          sopGoal: typeof rec.sopGoal === "string" ? rec.sopGoal.trim().slice(0, 400) : "",
          kickoffPrompt: typeof rec.kickoffPrompt === "string" ? rec.kickoffPrompt.trim().slice(0, 4000) : "",
          personas,
          createdAt: typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString(),
          updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : new Date().toISOString(),
        });
      }
      this.customTemplates = parsed;
    } catch {
      this.customTemplates = [];
    }
  }

  private save(): void {
    writeJsonAtomic(this.filePath, {
      version: 1,
      templates: this.customTemplates,
    });
  }

  list(filter?: { category?: string; q?: string }): WorkflowTemplate[] {
    const category = filter?.category?.trim().toLowerCase() || "";
    const query = filter?.q?.trim().toLowerCase() || "";
    const all = [...this.customTemplates, ...BUILTIN_WORKFLOW_TEMPLATES];
    return all.filter((tpl) => {
      if (category && category !== "all" && tpl.category !== category) return false;
      if (query) {
        const hay = [
          tpl.name,
          tpl.nameEn,
          tpl.description,
          tpl.descriptionEn,
          tpl.sopGoal,
          ...tpl.tags,
          ...tpl.personas.map((p) => `${p.name} ${p.role}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  getById(id: string): WorkflowTemplate | null {
    const clean = id.trim();
    if (!clean) return null;
    return (
      this.customTemplates.find((t) => t.id === clean) ||
      BUILTIN_WORKFLOW_TEMPLATES.find((t) => t.id === clean) ||
      null
    );
  }

  create(input: CreateTemplateInput): WorkflowTemplate {
    const name = input.name.trim().slice(0, 80);
    if (!name) {
      throw new Error("模板名称不能为空");
    }
    const personas = sanitizePersonas(input.personas);
    if (personas.length === 0) {
      throw new Error("模板至少需要 1 位成员人设");
    }
    const now = new Date().toISOString();
    const kind = input.kind === "group" || personas.length > 1 ? "group" : "direct";
    const tpl: WorkflowTemplate = {
      id: `tpl_${crypto.randomBytes(5).toString("hex")}`,
      builtin: false,
      name,
      nameEn: input.nameEn?.trim().slice(0, 80) || name,
      description: input.description?.trim().slice(0, 400) || "",
      descriptionEn: input.descriptionEn?.trim().slice(0, 400) || "",
      category: sanitizeCategory(input.category ?? "custom"),
      kind,
      icon: input.icon?.trim().slice(0, 16) || (kind === "group" ? "👥" : "📋"),
      tags: sanitizeTags(input.tags),
      ...(input.sopName?.trim() ? { sopName: input.sopName.trim().slice(0, 80) } : {}),
      sopGoal: input.sopGoal?.trim().slice(0, 400) || `推进「${name}」目标落地`,
      kickoffPrompt: input.kickoffPrompt?.trim().slice(0, 4000) || "",
      personas,
      createdAt: now,
      updatedAt: now,
    };
    this.customTemplates.unshift(tpl);
    this.save();
    return tpl;
  }

  update(id: string, patch: UpdateTemplateInput): WorkflowTemplate {
    const idx = this.customTemplates.findIndex((t) => t.id === id.trim());
    if (idx === -1) {
      if (BUILTIN_WORKFLOW_TEMPLATES.some((t) => t.id === id.trim())) {
        throw new Error("内置模板不支持直接修改，请另存为自定义模板");
      }
      throw new Error("模板不存在");
    }
    const current = this.customTemplates[idx];
    const nextPersonas =
      patch.personas !== undefined ? sanitizePersonas(patch.personas) : current.personas;
    if (nextPersonas.length === 0) {
      throw new Error("模板至少需要 1 位成员人设");
    }
    const nextName =
      patch.name !== undefined ? patch.name.trim().slice(0, 80) : current.name;
    if (!nextName) {
      throw new Error("模板名称不能为空");
    }
    const nextKind =
      patch.kind !== undefined
        ? patch.kind === "group" || nextPersonas.length > 1
          ? "group"
          : "direct"
        : nextPersonas.length > 1
          ? "group"
          : current.kind;
    const updated: WorkflowTemplate = {
      ...current,
      name: nextName,
      nameEn: patch.nameEn !== undefined ? patch.nameEn.trim().slice(0, 80) || nextName : current.nameEn,
      description:
        patch.description !== undefined ? patch.description.trim().slice(0, 400) : current.description,
      descriptionEn:
        patch.descriptionEn !== undefined ? patch.descriptionEn.trim().slice(0, 400) : current.descriptionEn,
      category: patch.category !== undefined ? sanitizeCategory(patch.category) : current.category,
      kind: nextKind,
      icon: patch.icon !== undefined ? patch.icon.trim().slice(0, 16) || current.icon : current.icon,
      tags: patch.tags !== undefined ? sanitizeTags(patch.tags) : current.tags,
      ...(patch.sopName !== undefined
        ? patch.sopName.trim()
          ? { sopName: patch.sopName.trim().slice(0, 80) }
          : { sopName: undefined }
        : {}),
      sopGoal: patch.sopGoal !== undefined ? patch.sopGoal.trim().slice(0, 400) : current.sopGoal,
      kickoffPrompt:
        patch.kickoffPrompt !== undefined ? patch.kickoffPrompt.trim().slice(0, 4000) : current.kickoffPrompt,
      personas: nextPersonas,
      updatedAt: new Date().toISOString(),
    };
    this.customTemplates[idx] = updated;
    this.save();
    return updated;
  }

  delete(id: string): boolean {
    const clean = id.trim();
    if (BUILTIN_WORKFLOW_TEMPLATES.some((t) => t.id === clean)) {
      throw new Error("内置模板不支持删除");
    }
    const before = this.customTemplates.length;
    this.customTemplates = this.customTemplates.filter((t) => t.id !== clean);
    if (this.customTemplates.length === before) return false;
    this.save();
    return true;
  }

  createFromRoom(
    room: VirtualRoom,
    overrides?: { name?: string; description?: string; category?: WorkflowTemplateCategory; kickoffPrompt?: string; tags?: string[] },
  ): WorkflowTemplate {
    const personas: TemplatePersonaSpec[] = room.personas.map((p, i) => ({
      name: p.name,
      avatar: p.avatar || "🤖",
      role: p.role || "协作搭档",
      ...(p.bio ? { bio: p.bio } : {}),
      systemPrompt: p.systemPrompt || `你是「${p.name}」。`,
      accentColor: p.accentColor || DEFAULT_ACCENT_COLORS[i % DEFAULT_ACCENT_COLORS.length],
    }));
    return this.create({
      name: overrides?.name?.trim() || `${room.name} 模板`,
      description: overrides?.description?.trim() || room.description || "",
      category: overrides?.category ?? "custom",
      kind: room.kind === "group" || personas.length > 1 ? "group" : "direct",
      icon: room.icon || (room.kind === "group" ? "👥" : "💬"),
      tags: overrides?.tags ?? (room.kind === "group" ? ["squad", "saved"] : ["direct", "saved"]),
      sopName: room.runState?.activeSopName,
      sopGoal: room.runState?.goal || "",
      kickoffPrompt: overrides?.kickoffPrompt?.trim() || "",
      personas,
    });
  }

  /** Converts template persona specs into standalone Persona objects ready for kernel.createRoom. */
  buildRoomPersonas(tpl: WorkflowTemplate): Persona[] {
    const now = new Date().toISOString();
    return tpl.personas.map((spec, idx) => ({
      id: `persona_tpl_${crypto.randomBytes(4).toString("hex")}_${idx}`,
      name: spec.name,
      avatar: spec.avatar || "🤖",
      role: spec.role,
      ...(spec.bio ? { bio: spec.bio } : {}),
      systemPrompt: spec.systemPrompt,
      accentColor: spec.accentColor || DEFAULT_ACCENT_COLORS[idx % DEFAULT_ACCENT_COLORS.length],
      profileInitialized: true,
      inContacts: false,
      createdAt: now,
      updatedAt: now,
    }));
  }
}
