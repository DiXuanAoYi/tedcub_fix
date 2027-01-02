import crypto from "node:crypto";
import type {
  EvolutionCategory,
  EvolutionProposalInput,
  EvolutionProposalRecord,
} from "./evolution-store.js";

/**
 * Harness Self-Evolution Phase 2 Intelligence Engine (0-Token deterministic):
 *  1. 5-Dimension Trace/Proposal Root-Cause Attributor
 *  2. Failure Trajectory -> Defensive Rule / Skill Patch Distiller
 *  3. Worktree Sandbox Pareto Admission Gate Evaluator
 *  4. Evaluator Co-Evolution Regression Guard Minting
 */

export type EvolutionRootCauseDimension =
  | "tool_schema"
  | "context_overload"
  | "prompt_conflict"
  | "bridge_runtime"
  | "model_capability";

export interface EvolutionRootCause {
  dimension: EvolutionRootCauseDimension;
  confidence: number; // 0..1
  summaryZh: string;
  summaryEn: string;
  signals: string[];
}

export type EvolutionPatchTarget =
  | "AGENTS.md"
  | "SOP_RULE"
  | "SKILL_GUARD"
  | "RUNTIME_GUARD";

export interface EvolutionDistilledPatch {
  id: string;
  target: EvolutionPatchTarget;
  title: string;
  rationale: string;
  diffPreview: string;
  estimatedTokenDelta: number;
  status: "draft" | "applied" | "dismissed";
  createdAt: string;
  updatedAt: string;
}

export interface EvolutionRegressionGuard {
  id: string;
  proposalId: string;
  fingerprint: string;
  rootCause: EvolutionRootCauseDimension;
  title: string;
  enabled: boolean;
  hitCount: number;
  createdAt: string;
  lastTriggeredAt?: string;
}

export interface SandboxParetoGateResult {
  admitted: boolean;
  score: number; // 0..100
  checks: {
    typecheck: boolean;
    conflictFree: boolean;
    regressionGuardsClear: boolean;
    promptBloatWithinBudget: boolean;
  };
  changedFilesCount: number;
  promptDocFilesChanged: number;
  estimatedPromptTokenDelta: number;
  verdictZh: string;
  verdictEn: string;
}

interface DimensionRule {
  dimension: EvolutionRootCauseDimension;
  summaryZh: string;
  summaryEn: string;
  patterns: Array<{ label: string; regex: RegExp; weight: number }>;
  categoryBoost?: EvolutionCategory[];
}

const DIMENSION_RULES: DimensionRule[] = [
  {
    dimension: "tool_schema",
    summaryZh: "工具契约/参数校验不匹配（模型调用了未启用或参数不合契约的工具）",
    summaryEn: "Tool contract / argument schema mismatch",
    categoryBoost: ["agent"],
    patterns: [
      { label: "invalid_args", regex: /invalid_args|invalid tool call|schema|parameter|required property/i, weight: 3 },
      { label: "tool_not_enabled", regex: /not enabled|unknown tool|tool .* not found|is not enab/i, weight: 3 },
      { label: "mcp_tool_err", regex: /mcp.*tool|tedcub_[a-z_]+|json parse|unexpected token/i, weight: 2 },
    ],
  },
  {
    dimension: "context_overload",
    summaryZh: "上下文窗口过载、缓存击穿或主线程渲染体量过大",
    summaryEn: "Context window overload, cache bust, or heavy main-thread workload",
    categoryBoost: ["perf"],
    patterns: [
      { label: "token_limit", regex: /context_length|token limit|rollover|too many tokens|max_tokens/i, weight: 3 },
      { label: "main_thread_jank", regex: /longtask|cold-boot|主线程|卡顿|oom|heap|memory/i, weight: 2.5 },
      { label: "cache_bust", regex: /cache.?hit|prefix cache|context rot/i, weight: 2 },
    ],
  },
  {
    dimension: "prompt_conflict",
    summaryZh: "提示词、SOP 规则、长期记忆或主题规范存在冲突/漂移",
    summaryEn: "Prompt, SOP rule, memory, or visual token conflict",
    categoryBoost: ["memory", "theme"],
    patterns: [
      { label: "memory_conflict", regex: /dream|conflict|contradict|记忆冲突|覆盖|重复规则/i, weight: 3 },
      { label: "sop_rule", regex: /sop|agents\.md|skill\.md|instruction|contrast|对比度/i, weight: 2 },
    ],
  },
  {
    dimension: "bridge_runtime",
    summaryZh: "运行时桥接、权限沙盒、网络 5xx 或本地进程超时异常",
    summaryEn: "Runtime bridge, permission sandbox, network 5xx, or process timeout",
    categoryBoost: ["backend", "error"],
    patterns: [
      { label: "timeout_or_lease", regex: /timeout|timed out|lease|econnrefused|enotfound|socket|abort/i, weight: 3 },
      { label: "permission_or_io", regex: /eacces|eperm|read-?only|permission|已读|只读|enoent/i, weight: 3 },
      { label: "http_5xx", regex: /\b50[0-4]\b|internal server error|network-5xx|fetch failed/i, weight: 2.5 },
      { label: "js_runtime_err", regex: /typeerror|referenceerror|unhandledrejection|syntaxerror/i, weight: 2 },
    ],
  },
  {
    dimension: "model_capability",
    summaryZh: "模型推理停滞、死循环或输出格式偏离预期（需强化护栏或拆分任务）",
    summaryEn: "Model reasoning stall, retry loop, or output drift",
    categoryBoost: ["ux"],
    patterns: [
      { label: "frustration_loop", regex: /frustration|安灯|熔断|死循环|rage-?click|重复失败/i, weight: 3 },
      { label: "output_drift", regex: /hallucinat|format|did not follow|空回复|截断/i, weight: 2 },
    ],
  },
];

export function attributeEvolutionRootCause(
  input: Pick<EvolutionProposalInput, "fingerprint" | "category" | "source" | "title" | "evidence" | "stack">,
): EvolutionRootCause {
  const haystack = [
    input.fingerprint,
    input.source || "",
    input.title,
    input.evidence,
    input.stack || "",
  ].join("\n");

  let best: { rule: DimensionRule; score: number; signals: string[] } | null = null;

  for (const rule of DIMENSION_RULES) {
    let score = 0;
    const signals: string[] = [];
    if (rule.categoryBoost?.includes(input.category)) {
      score += 1.2;
      signals.push(`category:${input.category}`);
    }
    for (const p of rule.patterns) {
      if (p.regex.test(haystack)) {
        score += p.weight;
        signals.push(p.label);
      }
    }
    if (!best || score > best.score) {
      best = { rule, score, signals };
    }
  }

  if (!best || best.score <= 0) {
    const fallbackDimension: EvolutionRootCauseDimension =
      input.category === "perf"
        ? "context_overload"
        : input.category === "memory" || input.category === "theme"
          ? "prompt_conflict"
          : input.category === "agent"
            ? "tool_schema"
            : "bridge_runtime";
    const rule = DIMENSION_RULES.find((r) => r.dimension === fallbackDimension) || DIMENSION_RULES[3];
    return {
      dimension: rule.dimension,
      confidence: 0.45,
      summaryZh: rule.summaryZh,
      summaryEn: rule.summaryEn,
      signals: [`fallback:${input.category}`],
    };
  }

  const confidence = Math.min(0.98, Math.round((0.45 + best.score * 0.1) * 100) / 100);
  return {
    dimension: best.rule.dimension,
    confidence,
    summaryZh: best.rule.summaryZh,
    summaryEn: best.rule.summaryEn,
    signals: best.signals.slice(0, 6),
  };
}

export function distillDefensivePatch(
  proposal: Pick<
    EvolutionProposalRecord,
    "id" | "fingerprint" | "category" | "severity" | "title" | "evidence" | "recommendation" | "occurrences" | "rootCause"
  >,
): EvolutionDistilledPatch {
  const rc = proposal.rootCause || attributeEvolutionRootCause(proposal);
  const nowIso = new Date().toISOString();

  let target: EvolutionPatchTarget = "AGENTS.md";
  let ruleBody = "";

  if (rc.dimension === "tool_schema") {
    target = "SKILL_GUARD";
    ruleBody = [
      `+ ### Guard: ${proposal.title} (${proposal.fingerprint})`,
      `+ - **Pre-check**: Before invoking the tool, verify the tool is currently enabled in the active schema and all required parameters match strict types.`,
      `+ - **Failure signature**: \`${proposal.evidence.slice(0, 140).replace(/\r?\n/g, " ")}\``,
      `+ - **Mitigation**: ${proposal.recommendation.slice(0, 220)}`,
    ].join("\n");
  } else if (rc.dimension === "context_overload") {
    target = "RUNTIME_GUARD";
    ruleBody = [
      `+ ### Performance / Context Guard: ${proposal.title}`,
      `+ - **Budget**: Defer heavy sync initialization to \`requestIdleCallback\` / lazy chunks; cap unbounded payloads before prompt or render.`,
      `+ - **Observed**: \`${proposal.evidence.slice(0, 140).replace(/\r?\n/g, " ")}\``,
      `+ - **Action**: ${proposal.recommendation.slice(0, 220)}`,
    ].join("\n");
  } else if (rc.dimension === "prompt_conflict") {
    target = "SOP_RULE";
    ruleBody = [
      `+ ### SOP / Memory Disambiguation: ${proposal.title}`,
      `+ - **Rule**: Resolve conflicting instructions explicitly; prefer the latest verified user decision and prune stale rules.`,
      `+ - **Evidence**: \`${proposal.evidence.slice(0, 140).replace(/\r?\n/g, " ")}\``,
      `+ - **Fix**: ${proposal.recommendation.slice(0, 220)}`,
    ].join("\n");
  } else {
    target = "AGENTS.md";
    ruleBody = [
      `+ ### Runtime Guardrail: ${proposal.title} (${proposal.severity}, ${proposal.occurrences}x)`,
      `+ - **Root cause**: ${rc.summaryZh}`,
      `+ - **Trigger**: \`${proposal.evidence.slice(0, 140).replace(/\r?\n/g, " ")}\``,
      `+ - **Defensive rule**: ${proposal.recommendation.slice(0, 220)}`,
    ].join("\n");
  }

  const diffPreview = [
    `--- a/${target}`,
    `+++ b/${target}`,
    `@@ -0,0 +1,4 @@`,
    ruleBody,
  ].join("\n");

  const estimatedTokenDelta = Math.max(12, Math.round(ruleBody.length / 3.4));

  return {
    id: `patch_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
    target,
    title: `防御规则草案 · ${proposal.title.slice(0, 48)}`,
    rationale: `基于 ${proposal.occurrences} 次同类故障轨迹（归因：${rc.dimension}，置信度 ${Math.round(rc.confidence * 100)}%）自动提炼，审阅后可应用，不静默污染提示词。`,
    diffPreview,
    estimatedTokenDelta,
    status: "draft",
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function evaluateSandboxParetoGate(input: {
  typecheckPassed: boolean;
  hasConflicts: boolean;
  changedFiles: string[];
  proposalFingerprint: string;
  activeGuards: EvolutionRegressionGuard[];
  promptTokenBudget?: number;
}): SandboxParetoGateResult {
  const promptDocRegex = /(?:AGENTS\.md|CLAUDE\.md|SKILL\.md|\.sop\.md|system-prompt)/i;
  const promptDocFiles = input.changedFiles.filter((f) => promptDocRegex.test(f));
  const promptDocFilesChanged = promptDocFiles.length;
  // Conservative heuristic estimate when modifying prompt/rule docs (each doc touch ~180 tokens unless audited)
  const estimatedPromptTokenDelta = promptDocFilesChanged * 180;
  const budget = input.promptTokenBudget ?? 600;
  const promptBloatWithinBudget = estimatedPromptTokenDelta <= budget;

  const trippedGuard = input.activeGuards.find(
    (g) => g.enabled && g.fingerprint === input.proposalFingerprint && g.hitCount > 0,
  );
  const regressionGuardsClear = !trippedGuard;

  const conflictFree = !input.hasConflicts;
  const admitted =
    input.typecheckPassed &&
    conflictFree &&
    regressionGuardsClear &&
    promptBloatWithinBudget;

  let score = 0;
  if (input.typecheckPassed) score += 45;
  if (conflictFree) score += 25;
  if (regressionGuardsClear) score += 15;
  if (promptBloatWithinBudget) score += 15;
  // Small bonus penalty for overly wide blasts (> 15 files)
  if (input.changedFiles.length > 15) score = Math.max(0, score - 10);

  const reasonsZh: string[] = [];
  const reasonsEn: string[] = [];
  if (!input.typecheckPassed) {
    reasonsZh.push("类型检查未通过");
    reasonsEn.push("typecheck failed");
  }
  if (!conflictFree) {
    reasonsZh.push("存在合并冲突");
    reasonsEn.push("merge conflicts detected");
  }
  if (!regressionGuardsClear) {
    reasonsZh.push("命中已沉淀回归守卫");
    reasonsEn.push("regression guard tripped");
  }
  if (!promptBloatWithinBudget) {
    reasonsZh.push(`提示词/规则增量预估 +${estimatedPromptTokenDelta} tokens 超预算`);
    reasonsEn.push(`estimated prompt delta +${estimatedPromptTokenDelta} tokens exceeds budget`);
  }

  return {
    admitted,
    score,
    checks: {
      typecheck: input.typecheckPassed,
      conflictFree,
      regressionGuardsClear,
      promptBloatWithinBudget,
    },
    changedFilesCount: input.changedFiles.length,
    promptDocFilesChanged,
    estimatedPromptTokenDelta,
    verdictZh: admitted
      ? `帕累托门禁通过（${score}/100 · 变更 ${input.changedFiles.length} 文件 · 规则增量 ~${estimatedPromptTokenDelta} tok）`
      : `门禁拦截（${score}/100）：${reasonsZh.join("、")}`,
    verdictEn: admitted
      ? `Pareto gate passed (${score}/100 · ${input.changedFiles.length} files · ~${estimatedPromptTokenDelta} prompt tok)`
      : `Gate blocked (${score}/100): ${reasonsEn.join(", ")}`,
  };
}
