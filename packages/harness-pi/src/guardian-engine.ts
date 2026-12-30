import fs from "node:fs";
import path from "node:path";
import {
  ProtectedHostVault,
  resolveCanonicalPath,
  type VaultCheckResult,
} from "./protected-paths.js";
import type { SidecarBudgetManager } from "./sidecar-budget.js";

function splitShellSegments(cmd: string): string[] {
  const segments: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i]!;
    const next = cmd[i + 1] || "";
    if (inSingle) {
      cur += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      cur += ch;
      if (ch === "\\" && i + 1 < cmd.length) {
        cur += cmd[i + 1]!;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      cur += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      cur += ch;
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      i += 1;
      continue;
    }
    if (ch === ";" || ch === "|" || ch === "\n") {
      if (cur.trim()) segments.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

/**
 * Pillar 2: Guardian Engine (100X beyond Claude Code YOLO Classifier + Permission Explainer).
 *
 * Three-stage funnel:
 *   1. <1ms deterministic Shell AST + Protected Host Vault + 4-level risk classifier
 *   2. 4-tier Scoped Capability Lease lookup (`once`, `dir_ttl_15m`, `readonly_subcmd`, `deny_rule`)
 *   3. Optional async micro-token sidecar intent-alignment explainer for L2/L3 (gated by SidecarBudget)
 *
 * Confirmed default: `L1 · REVERSIBLE_AUTO` defaults to auto-allow with `requiresPreSnapshot: true`
 * (pre-image `file-rewind` snapshot before ordinary workspace edits, one-click undoable).
 */

export type GuardianRiskLevel = "L0" | "L1" | "L2" | "L3";

export type GuardianDecision = "allow" | "allow_with_snapshot" | "ask" | "deny";

export type CapabilityLeaseScope = "once" | "dir_ttl_15m" | "readonly_subcmd" | "deny_rule";

export interface CapabilityLease {
  id: string;
  scope: CapabilityLeaseScope;
  toolName: string;
  /** Directory prefix for `dir_ttl_15m` or subcommand prefix for `readonly_subcmd` / `deny_rule`. */
  matcher: string;
  createdAt: string;
  expiresAt?: string;
  note?: string;
}

export interface GuardianConfig {
  /** Default true (confirmed): auto-allow L1 ordinary workspace source edits with pre-snapshot. */
  autoAllowL1WithSnapshot: boolean;
  /** Allow L2 operations to be auto-approved when covered by a valid Scoped Lease. */
  enableScopedLeases: boolean;
  /** Enable async micro-token intent explanation on L2/L3 prompts when budget permits. */
  enableMicroTokenExplainer: boolean;
}

export interface GuardianEvaluationInput {
  toolName: string;
  args: Record<string, unknown>;
  workspaceRoot?: string;
  /** Optional user intent / current task summary for micro-token alignment check. */
  userIntent?: string;
}

export interface GuardianImpactSummary {
  reversible: boolean;
  affectedPaths: string[];
  externalDomains: string[];
  shellSegments: string[];
  requiresPreSnapshot: boolean;
  vaultHit?: VaultCheckResult;
}

export interface GuardianEvaluation {
  riskLevel: GuardianRiskLevel;
  decision: GuardianDecision;
  /** Human-readable Chinese one-line explanation of what this action will actually do. */
  humanExplanation: string;
  /** Detailed risk reasons (deterministic). */
  reasons: string[];
  /** Suggested lease options for UI approval card. */
  suggestedLeases: CapabilityLeaseScope[];
  matchedLeaseId?: string;
  impact: GuardianImpactSummary;
  /** Optional micro-token intent-alignment note (populated when async explainer runs). */
  intentAlignmentNote?: string;
}

export type SidecarIntentExplainerFn = (params: {
  toolName: string;
  summary: string;
  userIntent: string;
  maxTokens: number;
}) => Promise<{ explanation: string; tokensUsed: number } | null>;

const READONLY_TOOL_RE =
  /^(?:read_file|view_file|list_dir|find_by_name|grep_search|code_symbol_card|code_references|code_diagnostics|code_outline|get_hot_context|search_chat_history|query_chat_dataset|list_resources|read_resource|search_web)$/i;

const WRITE_FILE_TOOL_RE =
  /^(?:write_file|edit_file|replace_file_content|multi_replace_file_content|write_to_file|patch_file|create_file)$/i;

const SHELL_TOOL_RE = /^(?:run_command|bash|shell|execute|terminal|exec)$/i;

const OBFUSCATED_EXEC_RE =
  /(?:base64\s+(?:-d|--decode)[^|]*\|\s*(?:sh|bash|zsh|pwsh|powershell)|(?:curl|wget)\s+[^|]+\|\s*(?:sh|bash|zsh|pwsh|powershell|python)|powershell[^;\n]*\s-(?:enc|encodedcommand)\b|\b(?:eval|iex|invoke-expression)\s*\(?)/i;

const HARD_DESTRUCTIVE_CMD_RE =
  /(?:\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r|\brmdir\s+\/s|\bremove-item\b[^\n]*-recurse[^\n]*-force|\bgit\s+push\b[^\n]*(?:--force|-f\b)|\bgit\s+reset\s+--hard|\bgit\s+clean\s+-[a-z]*f|\bformat\s+[a-z]:|\bmkfs\b|\bdd\s+if=|\bshutdown\b|\breboot\b|\breg\s+delete\b|\bsc\s+(?:delete|stop|config)\b|\bsystemctl\s+(?:disable|stop|mask)\b|\bsudo\b|\bchmod\s+777\b)/i;

const SAFE_READONLY_CMD_RE =
  /^(?:git\s+(?:status|diff|log|branch|show|rev-parse|ls-files|remote\s+-v)\b|ls\b|dir\b|pwd\b|whoami\b|node\s+-v|npm\s+(?:test|run\s+(?:test|typecheck|lint|check|build))\b|npx\s+(?:tsc|tsx\s+--test|vitest|jest)\b|cat\b|head\b|tail\b|wc\b|rg\b|grep\b|findstr\b|Get-ChildItem\b|Get-Location\b|Select-String\b)/i;

const DEPENDENCY_OR_CONFIG_FILE_RE =
  /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|tsconfig(?:\.[^/]+)?\.json|vite\.config\.[^/]+|cargo\.toml|pyproject\.toml|dockerfile|docker-compose\.[^/]+)$/i;

const EXTERNAL_URL_RE = /https?:\/\/([a-z0-9.-]+(?::\d+)?)/gi;

const RISK_ORDER: Record<GuardianRiskLevel, number> = { L0: 0, L1: 1, L2: 2, L3: 3 };

function extractPathsFromArgs(args: Record<string, unknown>): string[] {
  const keys = [
    "path",
    "Path",
    "file",
    "filePath",
    "TargetFile",
    "targetPath",
    "AbsolutePath",
    "DirectoryPath",
    "SearchPath",
  ];
  const out: string[] = [];
  for (const k of keys) {
    const v = args[k];
    if (typeof v === "string" && v.trim()) out.push(v.trim());
  }
  const arrKeys = ["paths", "files", "filePaths"];
  for (const k of arrKeys) {
    const v = args[k];
    if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === "string" && item.trim()) out.push(item.trim());
      }
    }
  }
  return Array.from(new Set(out));
}

function extractDomainsFromText(text: string): string[] {
  const domains = new Set<string>();
  let m: RegExpExecArray | null;
  EXTERNAL_URL_RE.lastIndex = 0;
  while ((m = EXTERNAL_URL_RE.exec(text)) !== null) {
    if (m[1]) domains.add(m[1].toLowerCase());
  }
  return Array.from(domains);
}

function isInsideWorkspace(targetPath: string, workspaceRoot?: string): boolean {
  if (!workspaceRoot) return true;
  const realRoot = resolveCanonicalPath(workspaceRoot);
  const realTarget = resolveCanonicalPath(targetPath, workspaceRoot);
  const normRoot = realRoot.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
  const normTarget = realTarget.replace(/\\/g, "/").toLowerCase();
  return normTarget === normRoot || normTarget.startsWith(`${normRoot}/`);
}

function extractSubcommandSubstitution(cmd: string): string[] {
  const extra: string[] = [];
  const substRe = /\$\(([^)]+)\)|`([^`]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = substRe.exec(cmd)) !== null) {
    const inner = (m[1] || m[2] || "").trim();
    if (inner) extra.push(inner);
  }
  return extra;
}

export class GuardianEngine {
  private readonly filePath: string | null;
  private readonly vault: ProtectedHostVault;
  private readonly budget?: SidecarBudgetManager;
  private config: GuardianConfig;
  private leases: CapabilityLease[] = [];

  constructor(options?: {
    dataDir?: string;
    vault?: ProtectedHostVault;
    budget?: SidecarBudgetManager;
    config?: Partial<GuardianConfig>;
  }) {
    this.filePath = options?.dataDir
      ? path.join(options.dataDir, "guardian-state.json")
      : null;
    this.vault = options?.vault ?? new ProtectedHostVault({ dataDir: options?.dataDir });
    this.budget = options?.budget;
    this.config = {
      autoAllowL1WithSnapshot: options?.config?.autoAllowL1WithSnapshot ?? true,
      enableScopedLeases: options?.config?.enableScopedLeases ?? true,
      enableMicroTokenExplainer: options?.config?.enableMicroTokenExplainer ?? true,
    };
    this.loadState();
  }

  private loadState(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as {
        config?: Partial<GuardianConfig>;
        leases?: CapabilityLease[];
      };
      if (parsed.config && typeof parsed.config === "object") {
        this.config = {
          autoAllowL1WithSnapshot:
            typeof parsed.config.autoAllowL1WithSnapshot === "boolean"
              ? parsed.config.autoAllowL1WithSnapshot
              : this.config.autoAllowL1WithSnapshot,
          enableScopedLeases:
            typeof parsed.config.enableScopedLeases === "boolean"
              ? parsed.config.enableScopedLeases
              : this.config.enableScopedLeases,
          enableMicroTokenExplainer:
            typeof parsed.config.enableMicroTokenExplainer === "boolean"
              ? parsed.config.enableMicroTokenExplainer
              : this.config.enableMicroTokenExplainer,
        };
      }
      if (Array.isArray(parsed.leases)) {
        const now = Date.now();
        this.leases = parsed.leases.filter(
          (l) => !l.expiresAt || new Date(l.expiresAt).getTime() > now,
        );
      }
    } catch {
      // Ignore corrupt file
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ config: this.config, leases: this.leases }, null, 2),
        "utf8",
      );
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal
    }
  }

  getConfig(): GuardianConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<GuardianConfig>): GuardianConfig {
    this.config = {
      ...this.config,
      ...(typeof patch.autoAllowL1WithSnapshot === "boolean"
        ? { autoAllowL1WithSnapshot: patch.autoAllowL1WithSnapshot }
        : {}),
      ...(typeof patch.enableScopedLeases === "boolean"
        ? { enableScopedLeases: patch.enableScopedLeases }
        : {}),
      ...(typeof patch.enableMicroTokenExplainer === "boolean"
        ? { enableMicroTokenExplainer: patch.enableMicroTokenExplainer }
        : {}),
    };
    this.persist();
    return this.getConfig();
  }

  getVault(): ProtectedHostVault {
    return this.vault;
  }

  listLeases(now = Date.now()): CapabilityLease[] {
    const before = this.leases.length;
    this.leases = this.leases.filter(
      (l) => !l.expiresAt || new Date(l.expiresAt).getTime() > now,
    );
    if (this.leases.length !== before) this.persist();
    return this.leases.map((l) => ({ ...l }));
  }

  grantLease(input: {
    scope: CapabilityLeaseScope;
    toolName: string;
    matcher: string;
    ttlMs?: number;
    note?: string;
  }): CapabilityLease {
    const now = new Date();
    const ttlMs =
      input.scope === "dir_ttl_15m"
        ? Math.max(60_000, input.ttlMs ?? 15 * 60_000)
        : input.scope === "once"
          ? 5 * 60_000
          : undefined;
    const lease: CapabilityLease = {
      id: `lease-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      scope: input.scope,
      toolName: input.toolName.trim(),
      matcher: input.matcher.trim(),
      createdAt: now.toISOString(),
      ...(ttlMs ? { expiresAt: new Date(now.getTime() + ttlMs).toISOString() } : {}),
      ...(input.note ? { note: input.note } : {}),
    };
    this.leases.push(lease);
    this.persist();
    return lease;
  }

  revokeLease(leaseId: string): boolean {
    const before = this.leases.length;
    this.leases = this.leases.filter((l) => l.id !== leaseId);
    if (this.leases.length === before) return false;
    this.persist();
    return true;
  }

  private findMatchingLease(
    toolName: string,
    affectedPaths: string[],
    shellSegments: string[],
    now = Date.now(),
  ): CapabilityLease | null {
    const active = this.listLeases(now);
    // Deny rules always take priority
    for (const lease of active) {
      if (lease.scope !== "deny_rule") continue;
      if (lease.toolName !== "*" && lease.toolName.toLowerCase() !== toolName.toLowerCase()) continue;
      const m = lease.matcher.toLowerCase();
      if (
        !m ||
        affectedPaths.some((p) => p.replace(/\\/g, "/").toLowerCase().includes(m)) ||
        shellSegments.some((s) => s.toLowerCase().includes(m))
      ) {
        return lease;
      }
    }
    if (!this.config.enableScopedLeases) return null;
    for (const lease of active) {
      if (lease.scope === "deny_rule") continue;
      if (lease.toolName !== "*" && lease.toolName.toLowerCase() !== toolName.toLowerCase()) continue;
      const m = lease.matcher.replace(/\\/g, "/").toLowerCase();
      if (lease.scope === "dir_ttl_15m" && m) {
        if (
          affectedPaths.length > 0 &&
          affectedPaths.every((p) => p.replace(/\\/g, "/").toLowerCase().startsWith(m))
        ) {
          return lease;
        }
      }
      if (lease.scope === "readonly_subcmd" && m && shellSegments.length > 0) {
        if (shellSegments.every((s) => s.toLowerCase().startsWith(m))) {
          return lease;
        }
      }
      if (lease.scope === "once") {
        // Consume one-shot lease on match
        this.revokeLease(lease.id);
        return lease;
      }
    }
    return null;
  }

  /**
   * Synchronous <1ms deterministic evaluation of any tool invocation.
   */
  evaluate(input: GuardianEvaluationInput): GuardianEvaluation {
    const toolName = input.toolName.trim();
    const args = input.args || {};
    const workspaceRoot = input.workspaceRoot;
    const affectedPaths = extractPathsFromArgs(args);
    const serialized = JSON.stringify(args);
    const externalDomains = extractDomainsFromText(serialized);

    const reasons: string[] = [];
    let riskLevel: GuardianRiskLevel = "L0";
    let reversible = true;
    let requiresPreSnapshot = false;
    let vaultHit: VaultCheckResult | undefined;
    let shellSegments: string[] = [];

    const elevate = (level: GuardianRiskLevel, reason: string) => {
      if (RISK_ORDER[level] > RISK_ORDER[riskLevel]) {
        riskLevel = level;
      }
      reasons.push(reason);
    };

    // 1. Check file tool paths against Protected Host Vault + workspace boundary
    const isReadOnlyTool = READONLY_TOOL_RE.test(toolName);
    const isWriteTool = WRITE_FILE_TOOL_RE.test(toolName);
    const isShellTool = SHELL_TOOL_RE.test(toolName);

    for (const p of affectedPaths) {
      const mode = isReadOnlyTool ? "read" : "write";
      const check = this.vault.checkPath(p, mode, workspaceRoot);
      if (!check.allowed) {
        vaultHit = check;
        reversible = false;
        elevate("L3", check.reason || `命中安全金库规则：${check.ruleLabel || p}`);
      } else if (isWriteTool) {
        if (!isInsideWorkspace(p, workspaceRoot)) {
          elevate("L2", `目标文件位于当前工作区之外：${p}`);
        } else if (DEPENDENCY_OR_CONFIG_FILE_RE.test(p.replace(/\\/g, "/"))) {
          elevate("L2", `修改项目关键依赖/配置文件：${path.basename(p)}`);
        } else {
          requiresPreSnapshot = true;
          elevate("L1", `修改工作区内源码文件：${path.basename(p)}（将自动生成前置快照，可一键撤回）`);
        }
      }
    }

    // 2. Shell AST inspection: split compound chains + command substitutions, grade by WORST segment
    if (isShellTool) {
      const cmd = String(args.CommandLine ?? args.command ?? args.cmd ?? "").trim();
      const baseSegments = splitShellSegments(cmd);
      const subSegments = extractSubcommandSubstitution(cmd);
      shellSegments = [...baseSegments, ...subSegments].filter(Boolean);

      const shellVaultHit = this.vault.checkShellCommand(cmd, workspaceRoot);
      if (shellVaultHit && !shellVaultHit.allowed) {
        vaultHit = shellVaultHit;
        reversible = false;
        elevate("L3", shellVaultHit.reason || "Shell 命令触及安全金库受保护文件");
      }

      if (OBFUSCATED_EXEC_RE.test(cmd)) {
        reversible = false;
        elevate("L3", "检测到混淆或远程管道执行（如 base64|sh、curl|sh、eval、iex），强制最高级门禁");
      }

      for (const seg of shellSegments) {
        if (HARD_DESTRUCTIVE_CMD_RE.test(seg)) {
          reversible = false;
          elevate("L3", `检测到破坏性或提权命令片段：「${seg.slice(0, 80)}」`);
        } else if (!SAFE_READONLY_CMD_RE.test(seg)) {
          if (/\bgit\s+push\b/i.test(seg)) {
            reversible = false;
            elevate("L2", `向远程仓库推送代码：「${seg.slice(0, 80)}」`);
          } else if (/\b(?:npm|pnpm|yarn)\s+(?:install|add|remove|uninstall|publish)\b/i.test(seg)) {
            elevate("L2", `变更项目依赖或发布包：「${seg.slice(0, 80)}」`);
          } else {
            elevate("L2", `执行带副作用的终端命令：「${seg.slice(0, 80)}」`);
          }
        }
      }
    }

    // 3. External network domains check
    if (externalDomains.length > 0 && !isReadOnlyTool) {
      elevate("L2", `涉及外部网络域名：${externalDomains.slice(0, 3).join(", ")}`);
    }

    // 4. Batch file modification check
    if (affectedPaths.length > 10 && isWriteTool) {
      elevate("L2", `批量修改超过 10 个文件（共 ${affectedPaths.length} 个）`);
    }

    // 5. Lease lookup (never overrides L3 hard_gate or vault deny)
    const matchedLease = this.findMatchingLease(toolName, affectedPaths, shellSegments);
    if (matchedLease?.scope === "deny_rule") {
      return {
        riskLevel: "L3",
        decision: "deny",
        humanExplanation: `已按你设置的红线规则拒绝执行「${toolName}」`,
        reasons: [...reasons, `命中用户自定义拒绝红线：${matchedLease.matcher}`],
        suggestedLeases: [],
        matchedLeaseId: matchedLease.id,
        impact: {
          reversible: false,
          affectedPaths,
          externalDomains,
          shellSegments,
          requiresPreSnapshot: false,
          vaultHit,
        },
      };
    }

    const finalRiskLevel = riskLevel as GuardianRiskLevel;
    let decision: GuardianDecision;
    if (vaultHit?.action === "deny") {
      decision = "deny";
    } else if (finalRiskLevel === "L3") {
      decision = "ask";
    } else if (finalRiskLevel === "L2") {
      decision = matchedLease ? "allow" : "ask";
    } else if (finalRiskLevel === "L1") {
      decision = this.config.autoAllowL1WithSnapshot ? "allow_with_snapshot" : "ask";
    } else {
      decision = "allow";
    }

    const humanExplanation = buildHumanExplanation(
      finalRiskLevel,
      decision,
      toolName,
      affectedPaths,
      shellSegments,
      vaultHit,
    );

    const suggestedLeases: CapabilityLeaseScope[] =
      finalRiskLevel === "L3"
        ? ["once", "deny_rule"]
        : finalRiskLevel === "L2"
          ? ["once", "dir_ttl_15m", "readonly_subcmd", "deny_rule"]
          : [];

    return {
      riskLevel: finalRiskLevel,
      decision,
      humanExplanation,
      reasons: reasons.length > 0 ? reasons : ["只读或无副作用操作"],
      suggestedLeases,
      ...(matchedLease ? { matchedLeaseId: matchedLease.id } : {}),
      impact: {
        reversible,
        affectedPaths,
        externalDomains,
        shellSegments,
        requiresPreSnapshot: decision === "allow_with_snapshot" || requiresPreSnapshot,
        ...(vaultHit ? { vaultHit } : {}),
      },
    };
  }

  /**
   * Optional async micro-token enrichment for L2/L3 evaluations.
   * Respects `SidecarBudgetManager`; returns the original evaluation unchanged on budget exhaustion.
   */
  async enrichWithIntentAlignment(
    evaluation: GuardianEvaluation,
    input: GuardianEvaluationInput,
    explainer?: SidecarIntentExplainerFn,
  ): Promise<GuardianEvaluation> {
    if (
      !this.config.enableMicroTokenExplainer ||
      !explainer ||
      !input.userIntent?.trim() ||
      (evaluation.riskLevel !== "L2" && evaluation.riskLevel !== "L3")
    ) {
      return evaluation;
    }
    if (this.budget) {
      const check = this.budget.canSpend("guardian", 350);
      if (!check.allowed) {
        this.budget.recordDowngrade("guardian");
        return evaluation;
      }
      try {
        const res = await explainer({
          toolName: input.toolName,
          summary: `${evaluation.humanExplanation} | ${evaluation.reasons.join("; ")}`,
          userIntent: input.userIntent.trim().slice(0, 400),
          maxTokens: check.grantedTokens,
        });
        if (res && res.explanation.trim()) {
          this.budget.recordUsage("guardian", res.tokensUsed || 250);
          return { ...evaluation, intentAlignmentNote: res.explanation.trim() };
        }
      } catch {
        this.budget.recordDowngrade("guardian");
      }
    }
    return evaluation;
  }
}

function buildHumanExplanation(
  level: GuardianRiskLevel,
  decision: GuardianDecision,
  toolName: string,
  affectedPaths: string[],
  shellSegments: string[],
  vaultHit?: VaultCheckResult,
): string {
  if (vaultHit) {
    return vaultHit.reason || `触及受保护文件：${vaultHit.canonicalPath}`;
  }
  if (level === "L0") {
    return `低风险只读操作（${toolName}），无副作用，自动放行。`;
  }
  if (level === "L1") {
    const target = affectedPaths[0] ? path.basename(affectedPaths[0]) : toolName;
    return decision === "allow_with_snapshot"
      ? `将修改工作区源码「${target}」，已自动创建前置快照，可随时一键撤回。`
      : `将修改工作区源码「${target}」，需要你确认后执行。`;
  }
  if (level === "L2") {
    if (shellSegments.length > 0) {
      return `将执行终端命令「${shellSegments[0]!.slice(0, 60)}」，可能改变本地状态或外部依赖，请确认。`;
    }
    const target = affectedPaths[0] || toolName;
    return `将修改关键配置或工作区外路径「${target}」，请确认是否放行。`;
  }
  return `高危操作拦截（${toolName}）：可能造成不可逆数据丢失、提权或修改宿主关键配置，必须人工确认。`;
}
