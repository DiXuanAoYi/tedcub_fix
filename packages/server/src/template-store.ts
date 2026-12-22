import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Persona, VirtualRoom } from "@chat-sop/sop-kernel";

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

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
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
