import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CommandRule,
  CreatedEmployeePresetPolicy,
  HarnessAuthPolicy,
  ManagerDispatchMode,
  PermissionAction,
  PermissionCheckInput,
  PermissionProfilePreset,
  ToolCapability,
  WorkspaceGovernanceConfig,
} from "./types.js";

export const DEFAULT_WORKSPACE_GOVERNANCE: WorkspaceGovernanceConfig = {
  dispatchDailyBudget: 30,
  defaultManagerMode: "allow",
  createdEmployeeDefaultPreset: "inherit",
};

export function normalizeWorkspaceGovernance(
  input?: Partial<WorkspaceGovernanceConfig> | null,
  fallback: WorkspaceGovernanceConfig = DEFAULT_WORKSPACE_GOVERNANCE,
): WorkspaceGovernanceConfig {
  const rawBudget = input?.dispatchDailyBudget;
  const dispatchDailyBudget =
    typeof rawBudget === "number" && Number.isFinite(rawBudget)
      ? Math.max(0, Math.min(10000, Math.floor(rawBudget)))
      : fallback.dispatchDailyBudget;
  const defaultManagerMode: ManagerDispatchMode =
    input?.defaultManagerMode === "ask" || input?.defaultManagerMode === "allow"
      ? input.defaultManagerMode
      : fallback.defaultManagerMode;
  const rawEmpPreset = input?.createdEmployeeDefaultPreset;
  const createdEmployeeDefaultPreset: CreatedEmployeePresetPolicy =
    rawEmpPreset === "inherit" ||
    rawEmpPreset === "readonly" ||
    rawEmpPreset === "workspace" ||
    rawEmpPreset === "full-auto"
      ? rawEmpPreset
      : fallback.createdEmployeeDefaultPreset;
  return {
    dispatchDailyBudget,
    defaultManagerMode,
    createdEmployeeDefaultPreset,
  };
}

export const DEFAULT_DENIED_PATHS = [
  "~/.ssh",
  "~/.gnupg",
  "~/.aws",
  "~/.kube",
  "**/.env",
  "**/.env.*",
  "**/*id_rsa*",
  "**/*.pem",
];

export const DEFAULT_SAFE_COMMAND_RULES: CommandRule[] = [
  { pattern: "rm -rf /*", action: "deny", note: "禁止根目录破坏性删除" },
  { pattern: "rm -rf ~*", action: "deny", note: "禁止主目录破坏性删除" },
  { pattern: "sudo *", action: "deny", note: "默认禁止提权执行" },
  { pattern: "mkfs*", action: "deny", note: "禁止磁盘格式化" },
  { pattern: "dd if=*", action: "deny", note: "禁止底层块写入" },
  { pattern: "git push --force*", action: "deny", note: "禁止强制覆盖远端历史" },
  // Auto-allow only exact, argument-less commands that cannot read arbitrary paths
  // (relative or variable-based), spawn helpers, or write anything. File-reading
  // commands such as cat/head/tail/wc/rg/grep/find and git log/diff must always go
  // through approval, because a wildcard allow rule would also match `.env`,
  // `$HOME/.ssh/...`, `-delete`/`-exec` flags or `--output=` writes.
  { pattern: "ls", action: "allow", note: "只读目录查看（仅当前目录，无参数）" },
  { pattern: "pwd", action: "allow", note: "查看当前目录" },
  { pattern: "git status", action: "allow", note: "只读 Git 状态（无参数）" },
];

export function expandHomePath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed) return trimmed;
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function normalizeDirPath(p: string): string {
  const expanded = expandHomePath(p);
  if (!expanded) return "";
  let current = path.resolve(expanded);

  // Resolve existing or dangling symlinks (up to 40 hops) before canonicalizing nearest ancestor,
  // preventing a dangling symlink inside an allowed directory from bypassing deniedPaths / sandbox.
  for (let hop = 0; hop < 40; hop += 1) {
    try {
      return fs.realpathSync(current);
    } catch {
      try {
        const lst = fs.lstatSync(current);
        if (lst.isSymbolicLink()) {
          const linkTarget = fs.readlinkSync(current);
          current = path.resolve(path.dirname(current), linkTarget);
          continue;
        }
      } catch {
        // current itself does not exist (ENOENT); walk up to nearest existing ancestor or dangling symlink
      }
      let cur = path.dirname(current);
      const tailParts: string[] = [path.basename(current)];
      let resolvedViaSymlink = false;
      while (cur && cur !== path.dirname(cur)) {
        try {
          const realAncestor = fs.realpathSync(cur);
          return path.join(realAncestor, ...tailParts.reverse());
        } catch {
          try {
            const ancStat = fs.lstatSync(cur);
            if (ancStat.isSymbolicLink()) {
              const linkTarget = fs.readlinkSync(cur);
              current = path.resolve(path.dirname(cur), linkTarget, ...tailParts.reverse());
              resolvedViaSymlink = true;
              break;
            }
          } catch {
            // ancestor doesn't exist yet
          }
          tailParts.push(path.basename(cur));
          cur = path.dirname(cur);
        }
      }
      if (!resolvedViaSymlink) {
        return current;
      }
    }
  }
  return current;
}

export function createPresetPolicy(
  preset: PermissionProfilePreset,
  allowedDirectories: string[] = [],
): HarnessAuthPolicy {
  const now = new Date().toISOString();
  const normalizedDirs = Array.from(
    new Set(allowedDirectories.map((d) => d.trim()).filter(Boolean)),
  );

  if (preset === "readonly") {
    return {
      version: 1,
      preset: "readonly",
      sandboxMode: "read-only",
      approvalPolicy: "on-request",
      allowedDirectories: normalizedDirs,
      capabilities: {
        read: "allow",
        edit: "deny",
        bash: "ask",
        web: "allow",
        mcp: "ask",
        external_directory: "ask",
        orchestrate: "deny",
      },
      commandRules: [...DEFAULT_SAFE_COMMAND_RULES],
      deniedPaths: [...DEFAULT_DENIED_PATHS],
      governance: { ...DEFAULT_WORKSPACE_GOVERNANCE },
      updatedAt: now,
    };
  }

  if (preset === "full-auto") {
    return {
      version: 1,
      preset: "full-auto",
      sandboxMode: "full-access",
      approvalPolicy: "never",
      allowedDirectories: normalizedDirs,
      capabilities: {
        read: "allow",
        edit: "allow",
        bash: "allow",
        web: "allow",
        mcp: "allow",
        external_directory: "allow",
        orchestrate: "deny",
      },
      commandRules: DEFAULT_SAFE_COMMAND_RULES.filter((r) => r.action === "deny"),
      deniedPaths: [...DEFAULT_DENIED_PATHS],
      governance: { ...DEFAULT_WORKSPACE_GOVERNANCE },
      updatedAt: now,
    };
  }

  // Default recommended: "workspace" (Codex workspace-write + OpenCode balanced rules)
  return {
    version: 1,
    preset: "workspace",
    sandboxMode: "workspace-write",
    approvalPolicy: "auto-safe",
    allowedDirectories: normalizedDirs,
    capabilities: {
      read: "allow",
      edit: "ask",
      bash: "ask",
      web: "allow",
      mcp: "ask",
      external_directory: "ask",
        orchestrate: "deny",
    },
    commandRules: [...DEFAULT_SAFE_COMMAND_RULES],
    deniedPaths: [...DEFAULT_DENIED_PATHS],
    governance: { ...DEFAULT_WORKSPACE_GOVERNANCE },
    updatedAt: now,
  };
}

export function inferCapabilityFromTool(toolName: string, title = ""): ToolCapability {
  const lower = `${toolName} ${title}`.toLowerCase();
  if (
    /bash|shell|terminal|command|run_command|exec|终端|命令/.test(lower)
  ) {
    return "bash";
  }
  if (
    /write|edit|replace|delete|remove|patch|mkdir|move|rename|修改|写入|删除/.test(lower)
  ) {
    return "edit";
  }
  if (/mcp|call_mcp/.test(lower)) {
    return "mcp";
  }
  if (/web|http|fetch|search_web|url|browser|联网|网页/.test(lower)) {
    return "web";
  }
  if (
    /read|view|list|dir|find|grep|glob|search|读取|查看|检索|查询/.test(lower)
  ) {
    return "read";
  }
  return "bash";
}

const SYSTEM_ROOT_DIRS = new Set([
  "system",
  "library",
  "applications",
  "users",
  "home",
  "bin",
  "sbin",
  "usr",
  "etc",
  "var",
  "opt",
  "volumes",
  "cores",
  "private",
  "dev",
  "proc",
  "sys",
  "boot",
  "root",
  "tmp",
]);

function splitShellSegments(command: string): string[] {
  return command
    .split(/(?:&&|\|\||;|\||\r?\n|\r)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function tokenizeSimpleShellArgs(segment: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'|(\S+)/g;
  for (const m of segment.matchAll(re)) {
    const token = m[1] ?? m[2] ?? m[3] ?? "";
    if (token) tokens.push(token);
  }
  return tokens;
}

function stripLeadingSubshellAndWrappers(segment: string): { tokens: string[]; cmdIdx: number; sawSudo: boolean } {
  // Strip leading subshell/grouping delimiters like `(rm -rf /)` or `{ rm -rf /; }`
  const cleaned = segment.trim().replace(/^[\s({!]+/, "").replace(/[\s)}]+$/, "");
  const tokens = tokenizeSimpleShellArgs(cleaned);
  let idx = 0;
  let sawSudo = false;
  while (idx < tokens.length) {
    const rawTok = tokens[idx];
    const base = path.basename(rawTok).toLowerCase();
    if (base === "sudo") {
      sawSudo = true;
      idx += 1;
      continue;
    }
    if (base === "command" || base === "env" || base === "exec" || base === "nohup" || base === "time") {
      idx += 1;
      continue;
    }
    if (rawTok.startsWith("-") && idx > 0) {
      idx += 1;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTok)) {
      idx += 1;
      continue;
    }
    break;
  }
  return { tokens, cmdIdx: idx, sawSudo };
}

function parseRecursiveRmTargets(segment: string): string[] {
  const { tokens, cmdIdx: idx } = stripLeadingSubshellAndWrappers(segment);
  const cmdName = tokens[idx] ? path.basename(tokens[idx]) : "";
  if (cmdName !== "rm") return [];

  let hasRecursive = false;
  const targets: string[] = [];
  let endOfFlags = false;
  for (let i = idx + 1; i < tokens.length; i++) {
    const arg = tokens[i];
    if (!endOfFlags && arg === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && arg.startsWith("-") && arg.length > 1) {
      if (arg === "--recursive" || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(arg)) {
        hasRecursive = true;
      }
      continue;
    }
    targets.push(arg);
  }
  return hasRecursive ? targets : [];
}

function isCatastrophicRootTarget(rawTarget: string): boolean {
  const trimmed = rawTarget.trim();
  if (trimmed === "/" || /^\/\*+$/.test(trimmed) || /^\/\.\*$/.test(trimmed)) {
    return true;
  }
  // Block wiping top-level system directories themselves (e.g. /System, /Users, /tmp, /tmp/*),
  // while permitting specific subdirectories like /tmp/tedcub_diff_check or ~/project/dist.
  const withoutTrailingWildcard = trimmed.replace(/\/\*+$/, "").replace(/\/+$/, "") || "/";
  const normalized = withoutTrailingWildcard.startsWith("/")
    ? path.posix.normalize(withoutTrailingWildcard).replace(/\/+$/, "") || "/"
    : withoutTrailingWildcard;
  if (normalized === "/") {
    return true;
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 1 && SYSTEM_ROOT_DIRS.has(parts[0].toLowerCase())) {
    return true;
  }
  const homeNorm = os.homedir().replace(/\/+$/, "");
  if (homeNorm && normalized === homeNorm) {
    return true;
  }
  return false;
}

function isCatastrophicHomeTarget(rawTarget: string): boolean {
  const trimmed = rawTarget.trim().replace(/\/+$/, "");
  return (
    trimmed === "~" ||
    trimmed === "~/." ||
    trimmed === "~/*" ||
    trimmed === "~.*" ||
    trimmed === "~/.*" ||
    trimmed === "$HOME" ||
    trimmed === "$HOME/." ||
    trimmed === "$HOME/*" ||
    trimmed === "${HOME}" ||
    trimmed === "${HOME}/." ||
    trimmed === "${HOME}/*"
  );
}

function isForceGitPushSegment(segment: string): boolean {
  const { tokens, cmdIdx } = stripLeadingSubshellAndWrappers(segment);
  const cmdName = tokens[cmdIdx] ? path.basename(tokens[cmdIdx]).toLowerCase() : "";
  if (cmdName !== "git" && cmdName !== "git.exe") return false;
  const rest = tokens.slice(cmdIdx + 1);
  // Find git subcommand (skipping global options like -C <dir>, -c k=v, --git-dir=...)
  let subIdx = -1;
  for (let i = 0; i < rest.length; i += 1) {
    const t = rest[i];
    if (t === "-C" || t === "-c" || t === "--git-dir" || t === "--work-tree") {
      i += 1;
      continue;
    }
    if (t.startsWith("-")) continue;
    subIdx = i;
    break;
  }
  if (subIdx < 0 || rest[subIdx].toLowerCase() !== "push") return false;
  for (let i = subIdx + 1; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--") break;
    if (
      arg === "-f" ||
      arg === "--force" ||
      arg.startsWith("--force-with-lease") ||
      arg.startsWith("--force-if-includes") ||
      /^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg)
    ) {
      return true;
    }
  }
  return false;
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, ".*")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

function matchesCommandRule(command: string, rulePattern: string, checkSegments = false): boolean {
  const trimmedPattern = rulePattern.trim().toLowerCase();
  if (trimmedPattern === "rm -rf /*" || trimmedPattern === "rm -rf /") {
    return splitShellSegments(command).some((seg) =>
      parseRecursiveRmTargets(seg).some(isCatastrophicRootTarget),
    );
  }
  if (trimmedPattern === "rm -rf ~*" || trimmedPattern === "rm -rf ~") {
    return splitShellSegments(command).some((seg) =>
      parseRecursiveRmTargets(seg).some(isCatastrophicHomeTarget),
    );
  }
  if (trimmedPattern === "sudo *" || trimmedPattern === "sudo") {
    return splitShellSegments(command).some((seg) => stripLeadingSubshellAndWrappers(seg).sawSudo);
  }
  if (trimmedPattern === "git push --force*" || trimmedPattern === "git push -f*") {
    return splitShellSegments(command).some(isForceGitPushSegment);
  }
  const rx = wildcardToRegex(rulePattern);
  if (rx.test(command)) return true;
  if (checkSegments) {
    return splitShellSegments(command).some((seg) => {
      if (rx.test(seg)) return true;
      const { tokens, cmdIdx } = stripLeadingSubshellAndWrappers(seg);
      if (cmdIdx < tokens.length) {
        const normalizedTail = [path.basename(tokens[cmdIdx]), ...tokens.slice(cmdIdx + 1)].join(" ");
        if (rx.test(normalizedTail)) return true;
      }
      return false;
    });
  }
  return false;
}

const SAFE_ENV_TEMPLATE_BASENAME_RE =
  /^\.env(?:\.[a-z0-9_-]+)*\.(?:example|sample|template|dist|schema|defaults?)$/i;

const CASE_INSENSITIVE_FS = process.platform === "win32" || process.platform === "darwin";

function normalizePathForCompare(p: string): string {
  return CASE_INSENSITIVE_FS ? p.toLowerCase() : p;
}

function matchesGlobOrPrefix(targetPath: string, pattern: string): boolean {
  const normTarget = normalizeDirPath(targetPath);
  const cmpTarget = normalizePathForCompare(normTarget);
  const trimmed = pattern.trim();
  if (!trimmed) return false;

  // Never treat non-secret template files (.env.example, .env.sample, .env.template, etc.) as secrets
  if (trimmed === "**/.env.*" && SAFE_ENV_TEMPLATE_BASENAME_RE.test(path.basename(normTarget))) {
    return false;
  }

  if (trimmed.includes("*")) {
    const normalizedPattern = trimmed.startsWith("~")
      ? expandHomePath(trimmed)
      : trimmed;
    if (normalizedPattern.startsWith("**/")) {
      const suffix = normalizedPattern.slice(3);
      const rx = wildcardToRegex(suffix);
      return rx.test(path.basename(normTarget)) || rx.test(normTarget);
    }
    return wildcardToRegex(normalizedPattern).test(normTarget);
  }

  const normPat = normalizeDirPath(trimmed);
  const cmpPat = normalizePathForCompare(normPat);
  const sep = CASE_INSENSITIVE_FS ? path.sep.toLowerCase() : path.sep;
  return cmpTarget === cmpPat || cmpTarget.startsWith(`${cmpPat}${sep}`);
}

export function extractPathsFromText(text?: string): string[] {
  if (!text) return [];
  const results = new Set<string>();
  const quoted = text.matchAll(/["']((?:\/|~\/|~\\|[A-Za-z]:[\\/])[^"']+)["']/g);
  for (const m of quoted) {
    if (m[1]) results.add(m[1]);
  }
  const bare = text.matchAll(/(?:^|\s)((?:\/|~\/|~\\|[A-Za-z]:[\\/])[^\s"'`|;&><]+)/g);
  for (const m of bare) {
    if (m[1]) results.add(m[1]);
  }
  return Array.from(results);
}

function isInsideAllowedDirectories(targetPath: string, allowedDirs: string[]): boolean {
  if (allowedDirs.length === 0) return false;
  const cmpTarget = normalizePathForCompare(normalizeDirPath(targetPath));
  const sep = CASE_INSENSITIVE_FS ? path.sep.toLowerCase() : path.sep;
  return allowedDirs.some((dir) => {
    const normAllowed = normalizeDirPath(dir);
    if (!normAllowed) return false;
    const cmpAllowed = normalizePathForCompare(normAllowed);
    return cmpTarget === cmpAllowed || cmpTarget.startsWith(`${cmpAllowed}${sep}`);
  });
}

/**
 * Strictly read-only Tedcub built-in memory/SOP query tools that may bypass interactive approval.
 * Mutating or host-controlling `tedcub_*` tools (browser_control, desktop_control, ios_sim_*,
 * restart_core, append_trail, sop_backprop, update_sop_state, schedule, workspace, etc.)
 * MUST NOT be listed here so they always pass through normal capability & policy gates.
 */
const SAFE_READONLY_TEDCUB_MEMORY_TOOLS: ReadonlySet<string> = new Set([
  "tedcub_get_hot_context",
  "tedcub_search_chat_history",
  "tedcub_query_chat_dataset",
]);

function isSafeReadOnlyTedcubMemoryTool(toolName: string): boolean {
  const lower = toolName.trim().toLowerCase();
  if (SAFE_READONLY_TEDCUB_MEMORY_TOOLS.has(lower)) return true;
  const mcpMatch = /^mcp__tedcub[-_]memory__([a-z0-9_]+)$/i.exec(lower);
  if (mcpMatch && SAFE_READONLY_TEDCUB_MEMORY_TOOLS.has(mcpMatch[1])) return true;
  return false;
}

function hasShellMutationOrChaining(command: string): boolean {
  // `&`, `|`, `;`, `>`, `<` chain/redirect; `$` expands variables or `$(...)`;
  // backticks execute; CR/LF can smuggle a second command past single-line matching.
  return /(?:&&|\|\||[;|&<>]|\$|`|\r|\n)/.test(command);
}

export interface PolicyEvaluation {
  action: PermissionAction;
  capability: ToolCapability;
  reason: string;
  grantKey: string;
  targetPaths: string[];
}

export function evaluatePolicy(
  policy: HarnessAuthPolicy,
  input: PermissionCheckInput,
  sessionGrants?: Set<string>,
  readOnlyAllowedDirectories?: string[],
): PolicyEvaluation {
  const capability = input.capability || inferCapabilityFromTool(input.toolName, input.title);
  const extracted = new Set<string>(input.targetPaths || []);
  for (const p of extractPathsFromText(input.command)) extracted.add(p);
  for (const p of extractPathsFromText(input.detail)) extracted.add(p);
  const targetPaths = Array.from(extracted);

  const normalizedCmd = (input.command || "").trim();
  const cmdHead = normalizedCmd.split(/\s+/)[0] || input.toolName;
  const grantKey =
    capability === "bash"
      ? `${input.source}:bash:${cmdHead.toLowerCase()}`
      : `${input.source}:${capability}:${input.toolName.toLowerCase()}`;

  // 0. Strictly read-only built-in Tedcub memory query tools are auto-allowed (matched on toolName only, never detail/args)
  if (isSafeReadOnlyTedcubMemoryTool(input.toolName)) {
    return {
      action: "allow",
      capability: "mcp",
      reason: "Tedcub 内置只读记忆查询工具自动放行",
      grantKey: `${input.source}:mcp:tedcub-memory`,
      targetPaths: [],
    };
  }

  // 1. Absolute sensitive path firewall (always checked first!)
  for (const p of targetPaths) {
    const matchedDeny = policy.deniedPaths.find((pat) => matchesGlobOrPrefix(p, pat));
    if (matchedDeny) {
      return {
        action: "deny",
        capability,
        reason: `路径命中敏感保护规则（${matchedDeny}）`,
        grantKey,
        targetPaths,
      };
    }
  }

  // 2. Hard-denied destructive shell commands (checked across every chained/newline segment before session grants or presets!)
  if (capability === "bash" && normalizedCmd) {
    for (const rule of policy.commandRules) {
      if (rule.action === "deny" && matchesCommandRule(normalizedCmd, rule.pattern, true)) {
        return {
          action: "deny",
          capability,
          reason: rule.note || `命令命中安全黑名单（${rule.pattern}）`,
          grantKey,
          targetPaths,
        };
      }
    }
  }

  // 3. Explicit capability-level deny (always honored even before external-directory or session grants)
  if (policy.capabilities[capability] === "deny") {
    return {
      action: "deny",
      capability,
      reason:
        capability === "edit" && policy.preset === "readonly"
          ? "当前处于「只读观察」策略，已禁止写入或修改文件"
          : `策略已禁止「${capability}」类操作`,
      grantKey,
      targetPaths,
    };
  }

  // 4. Check external directory boundary BEFORE generic session grants so a session grant for
  //    in-workspace edits/reads can never silently bypass external_directory protection.
  const readOnlyDirs = capability === "read" ? readOnlyAllowedDirectories || [] : [];
  const allInsideReadOnlyDirs =
    readOnlyDirs.length > 0 &&
    targetPaths.length > 0 &&
    targetPaths.every((p) => isInsideAllowedDirectories(p, readOnlyDirs));
  const effectiveAllowedDirs =
    policy.allowedDirectories.length > 0
      ? [...policy.allowedDirectories, ...readOnlyDirs]
      : [];
  const outsidePaths =
    !allInsideReadOnlyDirs &&
    targetPaths.length > 0 &&
    effectiveAllowedDirs.length > 0
      ? targetPaths.filter((p) => !isInsideAllowedDirectories(p, effectiveAllowedDirs))
      : [];
  const hasOutsidePaths = outsidePaths.length > 0;
  const allInsideAllowedDirs =
    allInsideReadOnlyDirs ||
    (targetPaths.length > 0 &&
      effectiveAllowedDirs.length > 0 &&
      targetPaths.every((p) => isInsideAllowedDirectories(p, effectiveAllowedDirs)));

  if (hasOutsidePaths) {
    const extAction = policy.capabilities.external_directory || "ask";
    const outsideDirs = Array.from(
      new Set(
        outsidePaths.map((p) => {
          const norm = normalizeDirPath(p);
          return path.dirname(norm) || norm;
        }),
      ),
    ).sort();
    const extGrantKey = `${input.source}:external_directory:${outsideDirs.join("|")}`;
    if (extAction === "deny") {
      return {
        action: "deny",
        capability: "external_directory",
        reason: "目标路径不在已授权目录白名单内（external_directory = deny）",
        grantKey: extGrantKey,
        targetPaths,
      };
    }
    if (
      extAction === "ask" &&
      !sessionGrants?.has(extGrantKey) &&
      !sessionGrants?.has("capability:external_directory")
    ) {
      return {
        action: "ask",
        capability: "external_directory",
        reason: "目标路径不在已授权目录白名单内，需要人工确认",
        grantKey: extGrantKey,
        targetPaths,
      };
    }
  }

  // 5. Session-level grant (user already clicked "本会话同类放行")
  if (sessionGrants?.has(grantKey) || sessionGrants?.has(`capability:${capability}`)) {
    return {
      action: "allow",
      capability,
      reason: "命中本会话已授权放行规则",
      grantKey,
      targetPaths,
    };
  }

  // 7. Command rules (OpenCode Last-Match-Wins for non-chaining commands)
  if (capability === "bash" && normalizedCmd && policy.approvalPolicy === "auto-safe") {
    let matchedRule: CommandRule | null = null;
    for (const rule of policy.commandRules) {
      if (matchesCommandRule(normalizedCmd, rule.pattern)) {
        matchedRule = rule;
      }
    }
    if (matchedRule) {
      if (matchedRule.action === "allow") {
        if (!hasShellMutationOrChaining(normalizedCmd)) {
          // Safe read-only command: auto-allow if no external paths or inside allowed directories
          if (targetPaths.length === 0 || allInsideAllowedDirs || policy.allowedDirectories.length === 0) {
            return {
              action: "allow",
              capability,
              reason: matchedRule.note
                ? `命中安全命令白名单（${matchedRule.note}）`
                : `命中安全命令规则（${matchedRule.pattern}）`,
              grantKey,
              targetPaths,
            };
          }
        }
      } else {
        return {
          action: matchedRule.action,
          capability,
          reason: matchedRule.note || `命中命令策略（${matchedRule.pattern}）`,
          grantKey,
          targetPaths,
        };
      }
    }
  }

  // 7. Capability-level fallback rule (deny already handled at step 3)
  const capAction = policy.capabilities[capability] || "ask";
  if (capAction === "allow") {
    return {
      action: "allow",
      capability,
      reason: `策略允许「${capability}」类操作`,
      grantKey,
      targetPaths,
    };
  }

  return {
    action: "ask",
    capability,
    reason: `操作「${input.title}」需经您确认后执行`,
    grantKey,
    targetPaths,
  };
}
