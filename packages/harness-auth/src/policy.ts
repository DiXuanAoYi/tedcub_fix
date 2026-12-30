import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ApprovalRiskLevel,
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
  "~/Library/Keychains",
  "~/.netrc",
  "~/.npmrc",
  "~/.pypirc",
  "~/.git-credentials",
  "~/.tedcub/cli-accounts",
  "~/.claude.json",
  "~/.claude/.credentials.json",
  "~/.codex/auth.json",
  "~/.gemini/oauth_creds.json",
  "~/.config/gh/hosts.yml",
  "**/tedcub-webhooks.json",
  "**/tedcub-inbound-triggers.json",
  "**/tedcub-api-keys.json",
  "**/web-search-config.json",
  "**/tedcub-llm-config.json",
  "**/tedcub-asr-config.json",
  "**/lan-access.json",
  "**/plugins/blender-studio/config.json",
  "**/chat.db",
  "**/chat.db-wal",
  "**/chat.db-shm",
  "**/.env",
  "**/.env.*",
  "**/*id_rsa*",
  "**/*id_ed25519*",
  "**/*id_ecdsa*",
  "**/*.pem",
];

const SENSITIVE_SECRET_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".netrc",
  ".pypirc",
  ".git-credentials",
  "lan-access.json",
  "tedcub-llm-config.json",
  "tedcub-asr-config.json",
  "tedcub-webhooks.json",
  "tedcub-inbound-triggers.json",
  "tedcub-api-keys.json",
  "web-search-config.json",
  "chat.db",
  "chat.db-wal",
  "chat.db-shm",
  ".claude.json",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
]);

/**
 * Unified, cross-platform sensitive secret / credential path classifier shared by
 * `harness-auth`, `lan-access`, `room-workspace`, and `artifacts-routes`.
 */
export function isSensitiveSecretPath(absPath: string): boolean {
  const norm = String(absPath || "").replace(/\\/g, "/").toLowerCase();
  if (!norm) return false;
  const base = norm.slice(norm.lastIndexOf("/") + 1);
  if (
    /(?:^|\/)\.(?:ssh|gnupg|aws|kube)(?:\/|$)/.test(norm) ||
    /(?:^|\/)library\/keychains(?:\/|$)/.test(norm) ||
    /(?:^|\/)\.tedcub\/cli-accounts(?:\/|$)/.test(norm) ||
    /(?:^|\/)cli-accounts(?:\/|$)/.test(norm) ||
    /(?:^|\/)\.claude\/\.credentials\.json$/.test(norm) ||
    /(?:^|\/)\.codex\/auth\.json$/.test(norm) ||
    /(?:^|\/)\.gemini\/oauth_creds\.json$/.test(norm) ||
    /(?:^|\/)\.config\/gh\/hosts\.yml$/.test(norm) ||
    /(?:^|\/)plugins\/blender-studio\/config\.json$/.test(norm)
  ) {
    return true;
  }
  if (SENSITIVE_SECRET_BASENAMES.has(base)) {
    return true;
  }
  if (base.startsWith(".env.")) {
    return true;
  }
  if (
    base.endsWith(".pem") ||
    base.endsWith(".p12") ||
    base.endsWith(".key") ||
    base.endsWith(".keystore") ||
    base.endsWith(".jks")
  ) {
    return true;
  }
  return false;
}

/**
 * High-risk privileged / low-level commands that require one-shot human confirmation (`ask`,
 * `rememberable: false`) in `readonly` and `workspace` ("审批执行") modes, while auto-allowing
 * in unattended `full-auto` ("全自动") mode.
 */
export const CONFIRMABLE_HIGH_RISK_COMMAND_PATTERNS = new Set([
  "sudo *",
  "dd if=*",
  "git push --force*",
]);

/**
 * Irreversible physical disk formatting & raw block-device overwrite rules ("删盘硬拦截")
 * that are ALWAYS hard-denied (`action: "deny"`) across ALL 3 presets (including `full-auto`).
 */
export const CORE_IRREVERSIBLE_COMMAND_PATTERNS = new Set([
  "mkfs*",
  "dd of=/dev/*",
]);

export function isCoreIrreversibleCommandRule(rule: CommandRule): boolean {
  return CORE_IRREVERSIBLE_COMMAND_PATTERNS.has(rule.pattern.trim().toLowerCase());
}

const LEGACY_HARD_DENY_NOTES = new Set([
  "",
  "默认禁止提权执行",
  "禁止底层块写入",
  "禁止强制覆盖远端历史",
]);

const LEGACY_MKFS_ASK_NOTES = new Set([
  "",
  "禁止磁盘格式化",
  "磁盘格式化，需逐次人工二次确认",
]);

const BUILTIN_ASK_RULE_NOTES = new Set([
  "",
  "默认禁止提权执行",
  "提权执行，需逐次人工二次确认",
  "禁止底层块写入",
  "底层块设备写入，需逐次人工二次确认",
  "底层块复制（非物理盘目标），需逐次人工二次确认",
  "禁止强制覆盖远端历史",
  "强制覆盖远端历史，需逐次人工二次确认",
]);

export const DEFAULT_SAFE_COMMAND_RULES: CommandRule[] = [
  { pattern: "rm -rf /*", action: "deny", note: "禁止根目录与系统目录破坏性删除" },
  { pattern: "rm -rf ~*", action: "deny", note: "禁止主目录与核心资产根目录破坏性删除" },
  { pattern: "mkfs*", action: "deny", note: "禁止物理磁盘与分区格式化（删盘硬拦截）" },
  { pattern: "dd of=/dev/*", action: "deny", note: "禁止直接覆写底层物理块设备（删盘硬拦截）" },
  { pattern: "sudo *", action: "ask", note: "提权执行，需逐次人工二次确认" },
  { pattern: "dd if=*", action: "ask", note: "底层块复制（非物理盘目标），需逐次人工二次确认" },
  { pattern: "git push --force*", action: "ask", note: "强制覆盖远端历史，需逐次人工二次确认" },
  // Auto-allow only exact, argument-less commands that cannot read arbitrary paths
  // (relative or variable-based), spawn helpers, or write anything. File-reading
  // commands such as cat/head/tail/wc/rg/grep/find and git log/diff must always go
  // through approval, because a wildcard allow rule would also match `.env`,
  // `$HOME/.ssh/...`, `-delete`/`-exec` flags or `--output=` writes.
  { pattern: "ls", action: "allow", note: "只读目录查看（仅当前目录，无参数）" },
  { pattern: "pwd", action: "allow", note: "查看当前目录" },
  { pattern: "git status", action: "allow", note: "只读 Git 状态（无参数）" },
];

export function isConfirmableHighRiskCommandRule(rule: CommandRule): boolean {
  return CONFIRMABLE_HIGH_RISK_COMMAND_PATTERNS.has(rule.pattern.trim().toLowerCase());
}

/**
 * Smoothly migrates persisted command rules across versions:
 * 1) Upgrades legacy `mkfs*` (`ask` -> hard `deny`) and ensures `dd of=/dev/*` (`deny`) is present
 *    so physical disk formatting & raw block-device overwrites are always hard-blocked across all modes;
 * 2) Migrates legacy `sudo *`, `dd if=*`, `git push --force*` default `deny` notes into Tier 2 `ask`;
 * 3) Strips built-in `ask` command rules when the active preset is `full-auto`.
 */
export function migrateLegacyCommandRules(
  rules: CommandRule[],
  preset?: PermissionProfilePreset,
): CommandRule[] {
  const defaultNotes = new Map(
    DEFAULT_SAFE_COMMAND_RULES.map((r) => [r.pattern.trim().toLowerCase(), r.note]),
  );
  const migrated: CommandRule[] = [];
  let hasMkfsDeny = false;
  let hasRawDdDeny = false;

  for (const rule of rules) {
    const key = rule.pattern.trim().toLowerCase();
    const noteTrim = (rule.note || "").trim();

    if (key === "mkfs*") {
      hasMkfsDeny = true;
      if (rule.action === "ask" && LEGACY_MKFS_ASK_NOTES.has(noteTrim)) {
        migrated.push({
          ...rule,
          action: "deny",
          note: defaultNotes.get("mkfs*") || "禁止物理磁盘与分区格式化（删盘硬拦截）",
        });
      } else {
        migrated.push(rule);
      }
      continue;
    }

    if (key === "dd of=/dev/*") {
      hasRawDdDeny = true;
      migrated.push(rule);
      continue;
    }

    if (
      preset === "full-auto" &&
      rule.action === "ask" &&
      CONFIRMABLE_HIGH_RISK_COMMAND_PATTERNS.has(key) &&
      BUILTIN_ASK_RULE_NOTES.has(noteTrim)
    ) {
      continue;
    }

    if (
      rule.action === "deny" &&
      CONFIRMABLE_HIGH_RISK_COMMAND_PATTERNS.has(key) &&
      LEGACY_HARD_DENY_NOTES.has(noteTrim)
    ) {
      if (preset === "full-auto") {
        continue;
      }
      migrated.push({
        ...rule,
        action: "ask",
        note: defaultNotes.get(key) || rule.note,
      });
      continue;
    }

    migrated.push(rule);
  }

  const coreInserts: CommandRule[] = [];
  if (!hasMkfsDeny) {
    coreInserts.push({
      pattern: "mkfs*",
      action: "deny",
      note: defaultNotes.get("mkfs*") || "禁止物理磁盘与分区格式化（删盘硬拦截）",
    });
  }
  if (!hasRawDdDeny) {
    coreInserts.push({
      pattern: "dd of=/dev/*",
      action: "deny",
      note: defaultNotes.get("dd of=/dev/*") || "禁止直接覆写底层物理块设备（删盘硬拦截）",
    });
  }
  if (coreInserts.length > 0) {
    let insertIdx = 0;
    while (insertIdx < migrated.length && migrated[insertIdx].action === "deny") {
      insertIdx += 1;
    }
    migrated.splice(insertIdx, 0, ...coreInserts);
  }

  return migrated;
}

export function expandHomePath(p: string): string {
  const trimmed = p.trim();
  if (!trimmed) return trimmed;
  if (trimmed === "~" || trimmed === "$HOME" || trimmed === "${HOME}") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  if (trimmed.startsWith("$HOME/") || trimmed.startsWith("$HOME\\")) {
    return path.join(os.homedir(), trimmed.slice(6));
  }
  if (trimmed.startsWith("${HOME}/") || trimmed.startsWith("${HOME}\\")) {
    return path.join(os.homedir(), trimmed.slice(8));
  }
  const winHomeMatch = trimmed.match(
    /^(?:%USERPROFILE%|\$env:USERPROFILE|\$\{env:USERPROFILE\})(?:[\\/](.*))?$/i,
  );
  if (winHomeMatch) {
    return winHomeMatch[1] ? path.join(os.homedir(), winHomeMatch[1]) : os.homedir();
  }
  return trimmed;
}

let activeNormalizeCache: Map<string, string> | null = null;
const HOME_PATTERN_NORM_CACHE = new Map<string, { value: string; expiresAt: number }>();
const HOME_PATTERN_CACHE_TTL_MS = 2_000;

export function normalizeDirPath(p: string): string {
  const expanded = expandHomePath(p);
  if (!expanded) return "";
  if (activeNormalizeCache) {
    const hit = activeNormalizeCache.get(expanded);
    if (hit !== undefined) return hit;
  }
  const isHomePrefixedPattern = p.startsWith("~/") || p.startsWith("~\\");
  if (isHomePrefixedPattern) {
    const cached = HOME_PATTERN_NORM_CACHE.get(p);
    if (cached && cached.expiresAt > Date.now()) {
      if (activeNormalizeCache) activeNormalizeCache.set(expanded, cached.value);
      return cached.value;
    }
  }
  const computed = normalizeDirPathUncached(expanded);
  if (activeNormalizeCache) {
    activeNormalizeCache.set(expanded, computed);
  }
  if (isHomePrefixedPattern) {
    if (HOME_PATTERN_NORM_CACHE.size > 256) HOME_PATTERN_NORM_CACHE.clear();
    HOME_PATTERN_NORM_CACHE.set(p, {
      value: computed,
      expiresAt: Date.now() + HOME_PATTERN_CACHE_TTL_MS,
    });
  }
  return computed;
}

function normalizeDirPathUncached(expanded: string): string {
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

/**
 * Linear O(n) shell command splitter respecting single/double quotes and backslash escapes.
 * Splits on top-level `&&`, `||`, `;`, `|`, and newlines without breaking quoted arguments.
 */
function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  let escape = false;
  let parenDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      cur += ch;
      escape = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      cur += ch;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      cur += ch;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      cur += ch;
      continue;
    }
    if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
      cur += ch;
      continue;
    }
    if (parenDepth === 0 && braceDepth === 0) {
      const next = command[i + 1];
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
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

const PROTECTED_USER_ASSET_ROOT_DIRS = new Set([
  "desktop",
  "documents",
  "downloads",
  "pictures",
  "movies",
  "music",
  "library",
  "applications",
  "appdata",
  "onedrive",
  ".tedcub",
  ".config",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
]);

const WINDOWS_SYSTEM_ROOT_DIRS = new Set([
  "windows",
  "program files",
  "program files (x86)",
  "programdata",
  "users",
  "system volume information",
  "perflogs",
  "recovery",
]);

const SAFE_DISPOSABLE_DIR_NAMES = new Set([
  "dist",
  "build",
  ".build",
  ".next",
  ".nuxt",
  ".astro",
  ".vite",
  ".turbo",
  ".parcel-cache",
  ".cache",
  "node_modules",
  "target",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".gradle",
  "deriveddata",
  "coverage",
  ".nyc_output",
]);

const SAFE_DISPOSABLE_FILE_EXT_RE = /\.(?:tmp|temp|log|pid|pyc|pyo|tsbuildinfo|ds_store)$/i;

/**
 * Strip single-quoted / escaped heredoc bodies (`<<'EOF' ... EOF`, `<<"EOF" ... EOF`, `<<\EOF ... EOF`)
 * where POSIX/bash/zsh perform NO command substitution, while preserving unquoted heredocs (`<<EOF`)
 * where `$(...)` and backticks DO execute.
 */
function stripQuotedHeredocBodies(command: string): string {
  if (!command.includes("<<")) return command;
  const lines = command.split("\n");
  const out: string[] = [];
  let activeDelim: string | null = null;
  let stripTabs = false;

  for (const line of lines) {
    if (activeDelim !== null) {
      const checkLine = stripTabs ? line.replace(/^\t+/, "") : line;
      if (checkLine === activeDelim) {
        activeDelim = null;
        stripTabs = false;
      }
      continue;
    }
    out.push(line);
    // Match quoted or backslash-escaped heredoc operator on this line
    const m = line.match(/<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\([^\s;<>|&]+))/);
    if (m) {
      stripTabs = m[1] === "-";
      activeDelim = m[2] ?? m[3] ?? m[4] ?? null;
    }
  }
  return out.join("\n");
}

/**
 * Detect whether a shell line containing a heredoc (`<<`) is a pure data-writing / text-input
 * command whose heredoc body is written as static file content or prose (NEVER executed as local
 * shell statements), e.g. `cat <<'SCRIPT_EOF' > /tmp/install.sh`, `tee /tmp/a.sh <<'EOF'`,
 * or `gh release create ... --notes-file - <<'EOF'`.
 *
 * SECURITY: Conservative allowlist — returns FALSE for any piped command (`cat <<'EOF' | bash`,
 * `cat <<'EOF' | sh`, `cat <<'EOF' | ssh ...`) and for any interpreter/executor (`bash`, `sh`,
 * `zsh`, `python`, `node`, `expect`, `ssh`, `eval`, `sudo`). Unquoted heredoc `$(...)` / backticks
 * are STILL scanned separately by `extractSubshellFragments()` so `cat <<EOF > /tmp/x\n$(rm -rf ~)\nEOF`
 * remains hard-denied.
 */
function isDataWriteHeredocHeaderLine(line: string): boolean {
  // Never strip if the line pipes stdout into another command (e.g. `cat <<'EOF' | bash`)
  let quote: "'" | '"' | null = null;
  let escape = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "|") {
      return false;
    }
  }

  // Evaluate the specific sub-command on this line that owns the `<<` redirection
  const parts = splitShellSegments(line);
  const heredocSeg = parts.find((p) => p.includes("<<")) || line;
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(heredocSeg), { stripSudo: false });
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";

  if (head === "cat") {
    // Pure file write (`cat <<'EOF' > /tmp/foo.sh` or `cat > /tmp/foo.sh <<'EOF'`), never bare `cat`
    return /(?:^|\s)\d*>>?\s*\S/.test(heredocSeg);
  }
  if (head === "tee") {
    return tokens.length >= 2;
  }
  if (head === "gh") {
    return tokens.some(
      (t) =>
        t === "--notes-file" ||
        t.startsWith("--notes-file=") ||
        t === "--body-file" ||
        t.startsWith("--body-file="),
    );
  }
  return false;
}

/**
 * Strip heredoc body lines ONLY for pure data-writing commands (e.g. `cat <<'EOF' > /tmp/script.sh`),
 * preserving the header line (so redirect target paths like `> ~/.ssh/authorized_keys` are still
 * inspected by the firewall) and any subsequent commands after the closing delimiter.
 */
export function stripDataWriteHeredocBodies(command: string): string {
  if (!command.includes("<<")) return command;
  const lines = command.split("\n");
  const out: string[] = [];
  let activeDelim: string | null = null;
  let stripTabs = false;

  for (const line of lines) {
    if (activeDelim !== null) {
      const checkLine = stripTabs ? line.replace(/^\t+/, "") : line;
      if (checkLine === activeDelim) {
        activeDelim = null;
        stripTabs = false;
      }
      continue;
    }
    out.push(line);
    if (line.includes("<<") && isDataWriteHeredocHeaderLine(line)) {
      const m = line.match(/<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\([^\s;<>|&]+)|([^\s;<>|&'"]+))/);
      if (m) {
        stripTabs = m[1] === "-";
        activeDelim = m[2] ?? m[3] ?? m[4] ?? m[5] ?? null;
      }
    }
  }
  return out.join("\n");
}

/**
 * Quote-aware & escape-aware extractor for shell command substitutions `$(...)` and `` `...` ``.
 * - Inside single quotes `'...'`: nothing executes (ignored, zero false positives on prose/docs).
 * - Outside quotes or inside double quotes `"..."`: unescaped `$(...)` and `` `...` `` DO execute
 *   in POSIX/bash/zsh (even inside `gh release create --notes "... \`rm -rf ~\` ..."`!).
 * - Escaped backticks (`\``) or escaped `\$` are skipped cleanly so they never shift pairing parity.
 */
function extractSubshellFragments(command: string): string[] {
  const src = stripQuotedHeredocBodies(command);
  const out: string[] = [];
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (ch === "\\") {
      // Skip escaped character (e.g. `\`` or `\$` or `\"`)
      i += 1;
      continue;
    }
    if (quote === null && ch === "'") {
      quote = "'";
      continue;
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"';
      continue;
    }
    // Extract unescaped $(...) command substitution (active unquoted AND inside "...")
    if (ch === "$" && src[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      let innerQuote: "'" | '"' | null = null;
      while (j < src.length && depth > 0) {
        const c = src[j];
        if (innerQuote === "'") {
          if (c === "'") innerQuote = null;
          j += 1;
          continue;
        }
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (innerQuote === '"') {
          if (c === '"') innerQuote = null;
          j += 1;
          continue;
        }
        if (c === "'" || c === '"') {
          innerQuote = c;
        } else if (c === "(") {
          depth += 1;
        } else if (c === ")") {
          depth -= 1;
        }
        j += 1;
      }
      if (depth === 0) {
        const inner = src.slice(i + 2, j - 1).trim();
        if (inner) {
          out.push(inner);
          // Recursively inspect nested substitutions inside $(...)
          for (const nested of extractSubshellFragments(inner)) {
            out.push(nested);
          }
        }
        i = j - 1;
      }
      continue;
    }
    // Extract unescaped `...` backtick command substitution (active unquoted AND inside "...")
    if (ch === "`") {
      let j = i + 1;
      let innerBuf = "";
      let closed = false;
      while (j < src.length) {
        const c = src[j];
        if (c === "\\" && j + 1 < src.length) {
          const next = src[j + 1];
          // Inside backticks, `\$`, `\\`, `\`` (and `\"` when inside double quotes) are unescaped by shell
          if (next === "$" || next === "\\" || next === "`" || (quote === '"' && next === '"')) {
            innerBuf += next;
            j += 2;
            continue;
          }
        }
        if (c === "`") {
          closed = true;
          break;
        }
        innerBuf += c;
        j += 1;
      }
      if (closed) {
        const inner = innerBuf.trim();
        if (inner) {
          out.push(inner);
          for (const nested of extractSubshellFragments(inner)) {
            out.push(nested);
          }
        }
        i = j;
      }
    }
  }
  return out;
}

function tokenizeSimpleShellArgs(segment: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < segment.length) {
        const next = segment[i + 1];
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          cur += next;
          i += 1;
          continue;
        }
      }
      if (ch === '"') {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        if (cur) tokens.push(cur);
        cur = "";
        inToken = false;
      }
      continue;
    }
    inToken = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length) {
      const next = segment[i + 1];
      // Preserve literal Windows path separators (`C:\Windows`, `.\dist`, `..\tmp`, `%USERPROFILE%\Desktop`,
      // `$env:USERPROFILE\foo`, `\\.\PhysicalDrive0`, `of=\\.\PhysicalDrive0`) while keeping POSIX backslash
      // unescaping (`\rm`, `r\m`, `foo\ bar`) intact.
      const isWinDevicePrefix =
        (cur === "" || cur.endsWith("=")) &&
        next === "\\" &&
        (segment[i + 2] === "." || segment[i + 2] === "?") &&
        segment[i + 3] === "\\";
      const isWinPathSep =
        isWinDevicePrefix ||
        (!/[\s"'`$;|&<>()]/.test(next) &&
          (/^[a-zA-Z]:(?:\\.*)?$/.test(cur) ||
            /^(?:[a-zA-Z0-9_-]+=)[a-zA-Z]:(?:\\.*)?$/.test(cur) ||
            cur === "." ||
            cur === ".." ||
            cur.includes("\\") ||
            /^%[^%]+%$/i.test(cur) ||
            /^\$env:[a-z_][a-z0-9_]*$/i.test(cur)));
      if (isWinPathSep) {
        cur += ch;
        continue;
      }
      cur += next;
      i += 1;
      continue;
    }
    cur += ch;
  }
  if (inToken && cur) {
    tokens.push(cur);
  }
  return tokens;
}

function stripLeadingBackslash(tok: string): string {
  return tok.replace(/^\\+/, "");
}

function extractExecutableShellSegments(command: string, depth = 0): string[] {
  if (!command.trim() || depth > 4) return [];
  const results: string[] = [];
  const topView = depth === 0 ? stripDataWriteHeredocBodies(command).trim() : command.trim();
  const queue: string[] = topView ? [topView] : [];

  // Also inspect command substitutions $(...) and `...` from the ORIGINAL command
  // (so unquoted `cat <<EOF > /tmp/x\n$(rm -rf ~)\nEOF` is still caught cleanly!)
  for (const sub of extractSubshellFragments(command)) {
    queue.push(sub);
  }

  for (const chunk of queue) {
    for (let seg of splitShellSegments(chunk)) {
      // Unwrap outer subshell (...) or brace group { ...; }
      let unwrapped = seg;
      while (
        (unwrapped.startsWith("(") && unwrapped.endsWith(")")) ||
        (unwrapped.startsWith("{") && unwrapped.endsWith("}"))
      ) {
        unwrapped = unwrapped.slice(1, -1).trim().replace(/^;+|;+$/g, "").trim();
      }
      if (unwrapped !== seg && unwrapped) {
        results.push(...extractExecutableShellSegments(unwrapped, depth + 1));
        continue;
      }
      results.push(seg);

      // Detect nested shell invocations: sh -c "...", bash -lc '...', zsh -c "...", or eval "..."
      const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(seg), { stripSudo: true });
      const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
      if (head === "eval" && tokens.length > 1) {
        const evalScript = tokens.slice(1).join(" ").trim();
        if (evalScript) {
          results.push(...extractExecutableShellSegments(evalScript, depth + 1));
        }
      } else if (
        head === "sh" ||
        head === "bash" ||
        head === "zsh" ||
        head === "dash" ||
        head === "ksh" ||
        head === "fish"
      ) {
        for (let i = 1; i < tokens.length - 1; i++) {
          const arg = tokens[i];
          if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg) || arg === "--command") {
            const innerScript = tokens[i + 1];
            if (innerScript) {
              results.push(...extractExecutableShellSegments(innerScript, depth + 1));
            }
            break;
          }
        }
      } else if (head === "osascript") {
        // Unwrap macOS `osascript -e 'do shell script "..."'` payloads into the shell analyzer.
        const scripts: string[] = [];
        for (let i = 1; i < tokens.length; i++) {
          if (tokens[i] === "-e" && tokens[i + 1]) {
            scripts.push(tokens[i + 1]);
            i += 1;
          }
        }
        for (const sc of scripts) {
          for (const m of sc.matchAll(/do\s+shell\s+script\s+"((?:\\.|[^"\\])*)"/gi)) {
            const inner = (m[1] || "").replace(/\\(["\\])/g, "$1").trim();
            if (inner) {
              results.push(...extractExecutableShellSegments(inner, depth + 1));
            }
          }
          for (const m of sc.matchAll(/do\s+shell\s+script\s+'([^']*)'/gi)) {
            const inner = (m[1] || "").trim();
            if (inner) {
              results.push(...extractExecutableShellSegments(inner, depth + 1));
            }
          }
        }
      } else if (head === "ssh" || head === "sshpass") {
        // Unwrap nested commands inside `ssh` (reached when rejected from single-remote-host lease,
        // e.g. `ssh localhost "rm -rf ~"`, `ssh -o ProxyCommand="..."`, or multi-host smuggling).
        let sIdx = 0;
        if (head === "sshpass") {
          sIdx = 1;
          while (sIdx < tokens.length) {
            const a = tokens[sIdx];
            if (a === "--") {
              sIdx += 1;
              break;
            }
            if (SSHPASS_VALUE_FLAGS.has(a)) {
              sIdx += 2;
              continue;
            }
            if (a.startsWith("-")) {
              sIdx += 1;
              continue;
            }
            break;
          }
        }
        const sshHead = tokens[sIdx] ? path.basename(stripLeadingBackslash(tokens[sIdx])).toLowerCase() : "";
        if (sshHead === "ssh") {
          let i = sIdx + 1;
          while (i < tokens.length) {
            const a = tokens[i];
            if (a === "--") {
              i += 1;
              break;
            }
            if (SSH_VALUE_FLAGS.has(a)) {
              const val = tokens[i + 1] || "";
              if (a === "-o") {
                const optMatch = val.match(/^(?:proxycommand|localcommand|knownhostscommand)\s*=\s*(.+)$/i);
                if (optMatch?.[1]) {
                  results.push(...extractExecutableShellSegments(optMatch[1].trim(), depth + 1));
                }
              }
              i += 2;
              continue;
            }
            if (a.startsWith("-") && a.length > 2 && a.slice(0, 2) === "-o") {
              const optMatch = a.slice(2).match(/^(?:proxycommand|localcommand|knownhostscommand)\s*=\s*(.+)$/i);
              if (optMatch?.[1]) {
                results.push(...extractExecutableShellSegments(optMatch[1].trim(), depth + 1));
              }
              i += 1;
              continue;
            }
            if (a.startsWith("-")) {
              i += 1;
              continue;
            }
            break;
          }
          // tokens[i] is `[user@]host`; tokens.slice(i + 1) is the embedded command string
          if (i + 1 < tokens.length) {
            const embeddedCmd = tokens.slice(i + 1).join(" ").trim();
            if (embeddedCmd) {
              results.push(...extractExecutableShellSegments(embeddedCmd, depth + 1));
            }
          }
        }
      } else if (head === "expect") {
        // Unwrap local Tcl `exec` / `system` / `spawn` / `file delete` inside `expect -c '...'`
        // (reached when expect fails single-remote-host purity checks).
        const scripts: string[] = [];
        for (let i = 1; i < tokens.length - 1; i++) {
          if (tokens[i] === "-c" && tokens[i + 1]) {
            scripts.push(tokens[i + 1]);
            i += 1;
          }
        }
        for (const script of scripts) {
          for (const stmt of script.split(/[;\r\n]+/)) {
            const s = stmt.trim();
            if (!s || s.startsWith("#")) continue;
            const execM = s.match(/^(?:exec|system|spawn)\s+(.+)$/i);
            if (execM?.[1]) {
              results.push(...extractExecutableShellSegments(execM[1].trim(), depth + 1));
              continue;
            }
            const fileDelM = s.match(/^file\s+delete\s+(.+)$/i);
            if (fileDelM?.[1]) {
              const delTargets = fileDelM[1].replace(/(?:^|\s)(?:-force|--)(?=\s|$)/g, " ").trim();
              if (delTargets) {
                results.push(...extractExecutableShellSegments(`rm -rf ${delTargets}`, depth + 1));
              }
            }
          }
        }
      }
    }
  }
  return results;
}

const SUDO_VALUE_FLAGS = new Set(["-u", "-g", "-h", "-p", "-r", "-t", "-C", "-D", "-R", "-T", "-U"]);
const ENV_VALUE_FLAGS = new Set(["-u", "-C", "-S"]);

function stripCommandWrappers(
  tokens: string[],
  options: { stripSudo: boolean },
): string[] {
  let idx = 0;
  while (idx < tokens.length) {
    const raw = tokens[idx];
    const clean = stripLeadingBackslash(raw);
    const base = path.basename(clean).toLowerCase();

    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(raw)) {
      idx += 1;
      continue;
    }
    if (base === "env") {
      idx += 1;
      while (idx < tokens.length) {
        const a = tokens[idx];
        if (a === "--") {
          idx += 1;
          break;
        }
        if (ENV_VALUE_FLAGS.has(a)) {
          idx += 2;
          continue;
        }
        if (a.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (base === "command" || base === "builtin" || base === "nohup" || base === "exec" || base === "time") {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const a = tokens[idx];
        idx += 1;
        if (a === "--") break;
      }
      continue;
    }
    if (base === "nice") {
      idx += 1;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const a = tokens[idx];
        idx += a === "-n" ? 2 : 1;
      }
      continue;
    }
    if (options.stripSudo && (base === "sudo" || base === "doas")) {
      idx += 1;
      while (idx < tokens.length) {
        const a = tokens[idx];
        if (a === "--") {
          idx += 1;
          break;
        }
        if (SUDO_VALUE_FLAGS.has(a)) {
          idx += 2;
          continue;
        }
        if (a.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(a)) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }
    break;
  }
  return tokens.slice(idx);
}

function parseCatastrophicFindTargets(segment: string): string[] {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const cmdName = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (cmdName !== "find") return [];

  const roots: string[] = [];
  let hasDestructiveAction = false;
  for (let i = 1; i < tokens.length; i++) {
    const arg = tokens[i];
    if (arg === "-delete") {
      hasDestructiveAction = true;
      continue;
    }
    if (arg === "-exec" || arg === "-execdir" || arg === "-ok" || arg === "-okdir") {
      const execCmd = tokens[i + 1] ? path.basename(stripLeadingBackslash(tokens[i + 1])).toLowerCase() : "";
      if (execCmd === "rm" || execCmd === "shred" || execCmd === "unlink") {
        hasDestructiveAction = true;
      }
      continue;
    }
    if (!hasDestructiveAction && !arg.startsWith("-") && arg !== "!" && arg !== "(" && arg !== ")") {
      roots.push(arg);
    }
  }
  return hasDestructiveAction ? roots : [];
}

function parseRecursiveRmTargets(segment: string): string[] {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const cmdName = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (cmdName === "rm") {
    let hasRecursive = false;
    const targets: string[] = [];
    let endOfFlags = false;
    for (let i = 1; i < tokens.length; i++) {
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
  return parseWindowsRecursiveDeleteTargets(tokens);
}

/**
 * Extracts recursive deletion targets from Windows cmd.exe (`rmdir /s`, `rd /s`, `del /s`, `erase /s`)
 * and PowerShell (`Remove-Item -Recurse`, `ri -r`, `del -Recurse`) commands.
 */
function parseWindowsRecursiveDeleteTargets(tokens: string[]): string[] {
  if (tokens.length === 0) return [];
  const head = path.basename(stripLeadingBackslash(tokens[0])).toLowerCase().replace(/\.exe$/i, "");
  if (head === "rmdir" || head === "rd" || head === "del" || head === "erase") {
    let hasRecursive = false;
    const targets: string[] = [];
    for (let i = 1; i < tokens.length; i++) {
      const arg = tokens[i];
      const low = arg.toLowerCase();
      if (low === "/s" || low === "-s" || low === "-r" || low === "-recurse" || /^\/[a-z]*s[a-z]*$/i.test(arg)) {
        hasRecursive = true;
        continue;
      }
      if (/^\/[a-z?:]+$/i.test(arg) || /^-[a-z]+$/i.test(arg)) {
        continue;
      }
      targets.push(arg);
    }
    return hasRecursive ? targets : [];
  }
  if (head === "remove-item" || head === "ri") {
    let hasRecursive = false;
    const targets: string[] = [];
    for (let i = 1; i < tokens.length; i++) {
      const arg = tokens[i];
      const low = arg.toLowerCase();
      if (low === "-recurse" || low === "-r") {
        hasRecursive = true;
        continue;
      }
      if (low === "-path" || low === "-literalpath") {
        if (tokens[i + 1]) {
          targets.push(tokens[i + 1]);
          i += 1;
        }
        continue;
      }
      if (arg.startsWith("-")) {
        continue;
      }
      targets.push(arg);
    }
    return hasRecursive ? targets : [];
  }
  return [];
}

function normalizeWindowsSlashPath(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, "").replace(/\\/g, "/");
}

function isCatastrophicRootTarget(rawTarget: string): boolean {
  const trimmed = rawTarget.trim().replace(/^["']|["']$/g, "");
  if (
    trimmed === "/" ||
    /^\/\*+$/.test(trimmed) ||
    /^\/\.\*$/.test(trimmed) ||
    /^\/\.\.?\/?$/.test(trimmed)
  ) {
    return true;
  }
  // Windows drive root & system root directories (e.g. `C:\`, `C:\*`, `C:\Windows`, `C:\Users`, `%SystemRoot%`)
  const winSlash = normalizeWindowsSlashPath(trimmed);
  const lowWin = winSlash.toLowerCase();
  if (
    lowWin === "%systemroot%" ||
    lowWin === "%windir%" ||
    lowWin === "$env:systemroot" ||
    lowWin === "$env:windir" ||
    lowWin === "%systemdrive%" ||
    lowWin === "%systemdrive%/" ||
    lowWin === "%systemdrive%/*"
  ) {
    return true;
  }
  const winDriveMatch = winSlash.match(/^([a-zA-Z]:)(?:\/(.*))?$/);
  if (winDriveMatch) {
    const rest = (winDriveMatch[2] || "").replace(/\/\*+$/, "").replace(/^\*+$/, "").replace(/\/+$/, "");
    if (!rest || rest === "." || rest === "..") {
      return true;
    }
    const parts = rest.split("/").filter(Boolean);
    if (parts.length === 1 && WINDOWS_SYSTEM_ROOT_DIRS.has(parts[0].toLowerCase())) {
      return true;
    }
    const homeWin = os.homedir().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const normWinFull = `${winDriveMatch[1].toLowerCase()}/${parts.join("/").toLowerCase()}`;
    if (homeWin && normWinFull === homeWin) {
      return true;
    }
    return false;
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
  const trimmed = rawTarget.trim().replace(/^["']|["']$/g, "").replace(/[\\/]+$/, "");
  const winSlash = trimmed.replace(/\\/g, "/");
  const lowWin = winSlash.toLowerCase();
  // Windows user home & top-level user asset roots (`%USERPROFILE%`, `$env:USERPROFILE`, `C:\Users\<name>\Desktop`)
  if (
    lowWin === "%userprofile%" ||
    lowWin === "%userprofile%/*" ||
    lowWin === "$env:userprofile" ||
    lowWin === "$env:userprofile/*"
  ) {
    return true;
  }
  const winEnvChild = lowWin.match(/^(?:%userprofile%|\$env:userprofile)\/(.+)$/);
  if (winEnvChild) {
    const rel = winEnvChild[1].replace(/\/\*+$/, "").replace(/\/+$/, "");
    const relParts = rel.split("/").filter(Boolean);
    if (relParts.length === 0 || (relParts.length === 1 && PROTECTED_USER_ASSET_ROOT_DIRS.has(relParts[0]))) {
      return true;
    }
  }
  const winUserMatch = lowWin.match(/^[a-z]:\/users\/([^/]+)(?:\/(.*))?$/);
  if (winUserMatch) {
    const rest = (winUserMatch[2] || "").replace(/\/\*+$/, "").replace(/^\*+$/, "").replace(/\/+$/, "");
    if (!rest) return true;
    const relParts = rest.split("/").filter(Boolean);
    if (relParts.length === 1 && PROTECTED_USER_ASSET_ROOT_DIRS.has(relParts[0])) {
      return true;
    }
  }
  if (
    trimmed === "~" ||
    trimmed === "~/*" ||
    trimmed === "~.*" ||
    trimmed === "~/.*" ||
    trimmed === "~/." ||
    trimmed === "~/.." ||
    trimmed === "$HOME" ||
    trimmed === "$HOME/*" ||
    trimmed === "$HOME/.*" ||
    trimmed === "$HOME/." ||
    trimmed === "$HOME/.." ||
    trimmed === "${HOME}" ||
    trimmed === "${HOME}/*" ||
    trimmed === "${HOME}/.*" ||
    trimmed === "${HOME}/." ||
    trimmed === "${HOME}/.."
  ) {
    return true;
  }
  const homeNorm = os.homedir().replace(/\\/g, "/").replace(/\/+$/, "");
  let normalized: string | null = null;
  if (/^(?:~|\$HOME|\$\{HOME\})\//.test(winSlash)) {
    const expanded = expandHomePath(winSlash.replace(/\/\*+$/, "")).replace(/\\/g, "/");
    normalized = path.posix.normalize(expanded).replace(/\/+$/, "") || "/";
  } else if (winSlash.startsWith("/")) {
    const withoutWildcard = winSlash.replace(/\/\*+$/, "").replace(/\/+$/, "") || "/";
    normalized = path.posix.normalize(withoutWildcard).replace(/\/+$/, "") || "/";
  }
  if (normalized) {
    if (normalized === "/" || (homeNorm && normalized === homeNorm)) {
      return true;
    }
    // Protect wiping core top-level user asset roots (e.g. ~/Desktop, ~/Documents, ~/Downloads, ~/Library, ~/.tedcub)
    // while allowing targeted subpaths (e.g. ~/Library/Caches/foo -> Tier 3, ~/Desktop/old -> Tier 2 confirm).
    if (homeNorm) {
      const homePrefix = `${homeNorm}/`;
      const checkNorm = CASE_INSENSITIVE_FS ? normalized.toLowerCase() : normalized;
      const checkPrefix = CASE_INSENSITIVE_FS ? homePrefix.toLowerCase() : homePrefix;
      if (checkNorm.startsWith(checkPrefix)) {
        const rel = checkNorm.slice(checkPrefix.length);
        const relParts = rel.split("/").filter(Boolean);
        if (relParts.length === 1 && PROTECTED_USER_ASSET_ROOT_DIRS.has(relParts[0])) {
          return true;
        }
      }
    }
  }
  return false;
}

function isProtectedWorkspaceRootTarget(rawTarget: string, allowedDirs: string[]): boolean {
  if (!allowedDirs.length) return false;
  const trimmed = rawTarget.trim().replace(/^["']|["']$/g, "").replace(/[\\/]\*+$/, "").replace(/[\\/]+$/, "");
  if (!trimmed) return false;
  const expanded = expandHomePath(trimmed);
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(expanded);
  if (!path.isAbsolute(expanded) && !isWinAbs) return false;
  const normTarget = isWinAbs
    ? expanded.replace(/\\/g, "/").replace(/\/+$/, "")
    : normalizeDirPath(expanded).replace(/\\/g, "/").replace(/\/+$/, "");
  return allowedDirs.some((dir) => {
    const isWinDir = /^[a-zA-Z]:[\\/]/.test(dir);
    const normAllowed = isWinDir
      ? dir.replace(/\\/g, "/").replace(/\/+$/, "")
      : normalizeDirPath(dir).replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normAllowed) return false;
    if (CASE_INSENSITIVE_FS || isWinAbs || isWinDir) {
      return normTarget.toLowerCase() === normAllowed.toLowerCase();
    }
    return normTarget === normAllowed;
  });
}

function parseAllRmTargets(segment: string): { cmd: string; recursive: boolean; targets: string[] } | null {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const cmdName = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (cmdName !== "rm" && cmdName !== "unlink" && cmdName !== "shred" && cmdName !== "srm") {
    return null;
  }
  let recursive = false;
  const targets: string[] = [];
  let endOfFlags = false;
  for (let i = 1; i < tokens.length; i++) {
    const arg = tokens[i];
    if (!endOfFlags && arg === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && arg.startsWith("-") && arg.length > 1) {
      if (arg === "--recursive" || /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(arg)) {
        recursive = true;
      }
      continue;
    }
    targets.push(arg);
  }
  return targets.length > 0 ? { cmd: cmdName, recursive, targets } : null;
}

const MKTEMP_VALUE_FLAGS = new Set(["-p", "--tmpdir", "-t"]);

/**
 * Verifies whether a `mktemp` command expression unambiguously allocates a disposable file/dir
 * inside the OS temp directory (never in a user project/Desktop/Documents path).
 */
function isSafeMktempCommand(expr: string, protectedWorkspaceDirs?: string[]): boolean {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(expr), { stripSudo: false });
  if (tokens.length === 0) return false;
  const head = path.basename(stripLeadingBackslash(tokens[0])).toLowerCase();
  if (head !== "mktemp") return false;

  const positional: string[] = [];
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i];
    if (a === "--") {
      positional.push(...tokens.slice(i + 1));
      break;
    }
    if (a === "-p" && i + 1 < tokens.length) {
      const dirVal = tokens[i + 1];
      if (!isSafeDisposableTempDirPath(dirVal, protectedWorkspaceDirs)) return false;
      i += 1;
      continue;
    }
    if (a.startsWith("--tmpdir=")) {
      const dirVal = a.slice("--tmpdir=".length);
      if (dirVal && !isSafeDisposableTempDirPath(dirVal, protectedWorkspaceDirs)) return false;
      continue;
    }
    if (a === "--tmpdir") {
      // Bare `--tmpdir` uses default $TMPDIR (/tmp)
      continue;
    }
    if (a === "-t" && i + 1 < tokens.length) {
      const prefix = tokens[i + 1];
      if (!prefix || prefix.includes("/") || prefix.includes("..")) return false;
      i += 1;
      continue;
    }
    if (a.startsWith("-")) {
      continue;
    }
    positional.push(a);
  }

  // No template path => mktemp uses system temp dir ($TMPDIR or /tmp)
  if (positional.length === 0) return true;
  if (positional.length > 1) return false;
  const tpl = positional[0].replace(/^\$\{?TMPDIR(?::-[^}]*)?\}?\//, "/tmp/");
  // Bare template name without `/` (e.g. `mktemp tmp.XXXXXX`) creates inside CWD, NOT /tmp — reject unless `-t`
  if (!tpl.startsWith("/")) return false;
  return isSafeDisposableDeleteTarget(tpl, protectedWorkspaceDirs);
}

function isSafeDisposableTempDirPath(rawDir: string, protectedWorkspaceDirs?: string[]): boolean {
  const normalized = rawDir
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^\$\{?TMPDIR(?::-[^}]*)?\}?/, "/tmp")
    .replace(/\/+$/, "");
  if (!normalized || normalized.includes("..")) return false;
  if (normalized === "/tmp" || normalized === "/private/tmp") return true;
  const osTmp = os.tmpdir().replace(/\\/g, "/").replace(/\/+$/, "");
  if (osTmp && normalized === osTmp) return true;
  return isSafeDisposableDeleteTarget(normalized, protectedWorkspaceDirs);
}

/**
 * Tracks strictly safe disposable temp-file variables assigned within the SAME shell command
 * (e.g. `ASKPASS=$(mktemp /tmp/askpass.XXXXXX)` or `TMPF=/tmp/build_check.sh`) and immediately
 * invalidates/taints a variable if it is later reassigned to any non-disposable or unknown value.
 */
function updateSafeTempVarsFromSegment(
  segment: string,
  safeTempVars: Set<string>,
  protectedWorkspaceDirs?: string[],
): void {
  const trimmed = segment.trim();
  if (!trimmed) return;

  // Handle `eval` or `read` conservatively: if we see `read ... VAR`, taint those vars
  const readMatch = trimmed.match(/^(?:builtin\s+)?read\s+(.+)$/);
  if (readMatch) {
    for (const tok of tokenizeSimpleShellArgs(readMatch[1])) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) {
        safeTempVars.delete(tok);
      }
    }
    return;
  }

  // Handle `unset VAR1 VAR2`
  const unsetMatch = trimmed.match(/^(?:builtin\s+)?unset\s+(.+)$/);
  if (unsetMatch) {
    for (const tok of tokenizeSimpleShellArgs(unsetMatch[1])) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(tok)) {
        safeTempVars.delete(tok);
      }
    }
    return;
  }

  // Parse leading shell assignments on this segment: `[export|local|readonly] VAR=VALUE`
  // Only consider standalone assignment statements (not per-command env prefixes like `SSH_ASKPASS="$ASKPASS" ssh ...`)
  const rawAssignMatch = trimmed.match(
    /^(?:(?:export|local|readonly|typeset)\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/,
  );
  if (!rawAssignMatch) return;
  const varName = rawAssignMatch[1];
  const rhs = rawAssignMatch[2].trim();

  // Check if RHS looks like an env-prefixed command (`VAR=val cmd ...`) rather than a pure assignment
  // by detecting unquoted whitespace after the value.
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;
  let hasTrailingCommand = false;
  for (let i = 0; i < rhs.length; i++) {
    const ch = rhs[i];
    if (ch === "\\" && quote !== "'") {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "$" && rhs[i + 1] === "(") {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      continue;
    }
    if (parenDepth === 0 && /\s/.test(ch)) {
      hasTrailingCommand = true;
      break;
    }
  }
  if (hasTrailingCommand) {
    // Per-command environment prefix (e.g. `SSH_ASKPASS="$ASKPASS" ssh ...`) does NOT mutate the shell variable
    return;
  }

  // Strip one layer of outer quotes around pure RHS
  let unquotedRhs = rhs;
  if (
    (unquotedRhs.startsWith('"') && unquotedRhs.endsWith('"') && unquotedRhs.length >= 2) ||
    (unquotedRhs.startsWith("'") && unquotedRhs.endsWith("'") && unquotedRhs.length >= 2)
  ) {
    unquotedRhs = unquotedRhs.slice(1, -1).trim();
  }

  // Case 1: `VAR=$(mktemp ...)` or `` VAR=`mktemp ...` ``
  const subshellMatch =
    unquotedRhs.match(/^\$\(([\s\S]+)\)$/) || unquotedRhs.match(/^`([\s\S]+)`$/);
  if (subshellMatch?.[1]) {
    if (isSafeMktempCommand(subshellMatch[1].trim(), protectedWorkspaceDirs)) {
      safeTempVars.add(varName);
    } else {
      safeTempVars.delete(varName);
    }
    return;
  }

  // Case 2: Concrete literal disposable path under /tmp or $TMPDIR (e.g. `TMPF=/tmp/askpass_123.sh`)
  const normalizedLiteral = unquotedRhs.replace(/^\$\{?TMPDIR(?::-[^}]*)?\}?\//, "/tmp/");
  if (
    normalizedLiteral.startsWith("/") &&
    isSafeDisposableDeleteTarget(normalizedLiteral, protectedWorkspaceDirs)
  ) {
    safeTempVars.add(varName);
    return;
  }

  // Any other reassignment taints/invalidates the variable immediately (zero smuggling!)
  safeTempVars.delete(varName);
}

/**
 * Tier 3 Safe Disposable Cleanup Allowlist:
 * Returns true ONLY when a deletion target is unambiguously a disposable temp/cache/build artifact
 * (zero traversal `..`, zero unexpanded `$VAR` unless tracked as a safe `mktemp`/tmp var in the
 * same command, zero wildcards, never a system/home/asset root).
 */
export function isSafeDisposableDeleteTarget(
  rawTarget: string,
  protectedWorkspaceDirs?: string[],
  safeTempVars?: Set<string>,
): boolean {
  const trimmed = rawTarget.trim().replace(/^["']|["']$/g, "");
  if (!trimmed) return false;
  if (trimmed === "." || trimmed === "./" || trimmed === ".." || trimmed === "../") return false;
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) return false;

  // Safe tracked temp variable from the SAME command (e.g. `ASKPASS=$(mktemp /tmp/...) && ... && rm -f "$ASKPASS"`)
  if (safeTempVars && safeTempVars.size > 0 && trimmed.startsWith("$")) {
    const exactVarMatch = trimmed.match(/^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/);
    if (exactVarMatch) {
      const v = exactVarMatch[1] || exactVarMatch[2];
      if (v && safeTempVars.has(v)) return true;
    }
    const subPathMatch = trimmed.match(
      /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))\/([^$`*?[\]]+)$/,
    );
    if (subPathMatch) {
      const v = subPathMatch[1] || subPathMatch[2];
      const sub = subPathMatch[3];
      if (v && safeTempVars.has(v) && sub && !/(?:^|\/)\.\.(?:\/|$)/.test(sub)) {
        return true;
      }
    }
  }

  // Never auto-allow dynamic vars, wildcards, command substitutions, or parent/current-dir wipes
  if (/[\$`*?[\]]/.test(trimmed)) return false;

  const isTilde = trimmed.startsWith("~/") || trimmed.startsWith("~\\");
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(trimmed);
  const isAbs = trimmed.startsWith("/") || isTilde || isWinAbs;
  const expanded = isTilde ? expandHomePath(trimmed) : trimmed;
  const normalized = path.posix.normalize(expanded.replace(/\\/g, "/")).replace(/\/+$/, "");
  if (!normalized || normalized === "/" || normalized === "." || /^[a-zA-Z]:$/.test(normalized)) {
    return false;
  }

  const homeNorm = os.homedir().replace(/\\/g, "/").replace(/\/+$/, "");
  const tmpDirNorm = os.tmpdir().replace(/\\/g, "/").replace(/\/+$/, "");
  const cmpNorm = CASE_INSENSITIVE_FS ? normalized.toLowerCase() : normalized;
  const cmpHome = CASE_INSENSITIVE_FS ? homeNorm.toLowerCase() : homeNorm;
  const cmpTmp = CASE_INSENSITIVE_FS ? tmpDirNorm.toLowerCase() : tmpDirNorm;

  if (isAbs) {
    // Never allow deleting root, system root dirs, home, or protected user asset roots
    if (isCatastrophicRootTarget(trimmed) || isCatastrophicHomeTarget(trimmed)) return false;

    // If the target lives inside a configured workspace root (even if that workspace is under /tmp or os.tmpdir()),
    // do NOT blanket-exempt it via Category A; evaluate its workspace-relative subpath via Category C instead.
    const realTargetNorm = normalizeDirPath(expanded).replace(/\\/g, "/");
    const cmpRealNorm = CASE_INSENSITIVE_FS ? realTargetNorm.toLowerCase() : realTargetNorm;
    const matchedWorkspace = (protectedWorkspaceDirs || []).find((dir) => {
      const normDir = normalizeDirPath(dir).replace(/\\/g, "/");
      if (!normDir) return false;
      const cmpDir = CASE_INSENSITIVE_FS ? normDir.toLowerCase() : normDir;
      return (
        cmpNorm === cmpDir ||
        cmpNorm.startsWith(`${cmpDir}/`) ||
        cmpRealNorm === cmpDir ||
        cmpRealNorm.startsWith(`${cmpDir}/`)
      );
    });
    if (matchedWorkspace) {
      const normWs = normalizeDirPath(matchedWorkspace).replace(/\\/g, "/");
      const cmpWs = CASE_INSENSITIVE_FS ? normWs.toLowerCase() : normWs;
      const activeNorm = cmpRealNorm.startsWith(`${cmpWs}/`) || cmpRealNorm === cmpWs ? cmpRealNorm : cmpNorm;
      if (activeNorm === cmpWs) return false;
      const relInWs = activeNorm.slice(cmpWs.length + 1);
      const wsSegs = relInWs.split("/").filter(Boolean);
      if (wsSegs.some((seg) => SAFE_DISPOSABLE_DIR_NAMES.has(seg))) return true;
      const wsBase = wsSegs[wsSegs.length - 1] || "";
      if (SAFE_DISPOSABLE_FILE_EXT_RE.test(wsBase)) return true;
      return false;
    }

    // Category A: concrete sub-item inside /tmp, /private/tmp, or os.tmpdir()
    for (const tmpRoot of ["/tmp", "/private/tmp", cmpTmp]) {
      if (!tmpRoot) continue;
      if (cmpNorm.startsWith(`${tmpRoot}/`)) {
        const sub = cmpNorm.slice(tmpRoot.length + 1);
        if (sub && sub !== "." && sub !== "..") return true;
      }
    }

    // Category B: concrete sub-item inside ~/Library/Caches/<subpath> or ~/.cache/<subpath>
    if (cmpHome) {
      for (const cacheRoot of [`${cmpHome}/library/caches`, `${cmpHome}/.cache`]) {
        if (cmpNorm.startsWith(`${cacheRoot}/`)) {
          const sub = cmpNorm.slice(cacheRoot.length + 1);
          if (sub && sub !== "." && sub !== "..") return true;
        }
      }
    }

    // Category C (absolute): inside a well-known disposable build/cache dir (at depth >= 2 under home or project)
    // or a concrete temp/log file inside a non-root directory
    const segments = cmpNorm.split("/").filter(Boolean);
    const baseName = segments[segments.length - 1] || "";
    const minIndex = cmpHome && cmpNorm.startsWith(`${cmpHome}/`)
      ? cmpHome.split("/").filter(Boolean).length + 1
      : 2;
    for (let idx = minIndex; idx < segments.length; idx++) {
      if (SAFE_DISPOSABLE_DIR_NAMES.has(segments[idx])) {
        return true;
      }
    }
    if (segments.length >= minIndex + 1 && SAFE_DISPOSABLE_FILE_EXT_RE.test(baseName)) {
      return true;
    }
    return false;
  }

  // Relative path (e.g. `dist`, `./build`, `packages/web-chat/dist`, `debug.log`)
  const relSegments = cmpNorm.split("/").filter((s) => s && s !== ".");
  if (relSegments.length === 0) return false;
  if (relSegments.some((seg) => SAFE_DISPOSABLE_DIR_NAMES.has(seg))) {
    return true;
  }
  const relBase = relSegments[relSegments.length - 1] || "";
  if (SAFE_DISPOSABLE_FILE_EXT_RE.test(relBase)) {
    return true;
  }
  return false;
}

export interface DestructiveDeletionMatch {
  rule: string;
  reason: string;
  targets: string[];
}

const SCRIPT_DELETE_CALL_RE =
  /\b(?:shutil\.rmtree|os\.(?:remove|unlink)|rmSync|unlinkSync|rimraf|FileUtils\.rm_rf?|File\.delete|rmtree|unlink)\s*\(|\.(?:unlink|rm)\s*\(/;

function detectInlineScriptDeletion(
  tokens: string[],
  allowedDirs: string[],
): DestructiveDeletionMatch | null {
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (
    head !== "python" &&
    head !== "python3" &&
    head !== "node" &&
    head !== "bun" &&
    head !== "deno" &&
    head !== "ruby" &&
    head !== "perl" &&
    head !== "php"
  ) {
    return null;
  }
  let inlineCode = "";
  for (let i = 1; i < tokens.length - 1; i++) {
    const a = tokens[i];
    if (a === "-c" || a === "-e" || a === "--eval" || a === "-p" || a === "-r") {
      inlineCode = tokens[i + 1] || "";
      break;
    }
  }
  if (!inlineCode || !SCRIPT_DELETE_CALL_RE.test(inlineCode)) return null;

  // Extract literal quoted path strings from the inline script to check if ALL are safe disposable
  const quotedPaths: string[] = [];
  for (const m of inlineCode.matchAll(/["']([^"'\r\n]{1,260})["']/g)) {
    const cand = (m[1] || "").trim();
    if (cand && (cand.includes("/") || cand.startsWith("~") || cand.startsWith(".") || /\.[a-z0-9]{1,8}$/i.test(cand))) {
      quotedPaths.push(cand);
    }
  }
  if (quotedPaths.length > 0 && quotedPaths.every((p) => isSafeDisposableDeleteTarget(p, allowedDirs))) {
    return null;
  }
  return {
    rule: `destructive-delete (${head})`,
    reason: `脚本内联删除操作（${head}）涉及非临时路径或动态目标，需逐次人工二次确认`,
    targets: quotedPaths,
  };
}

function detectNonDisposableDeletionInSegment(
  segment: string,
  allowedDirs: string[],
  safeTempVars?: Set<string>,
): DestructiveDeletionMatch | null {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  if (tokens.length === 0) return null;
  const head = path.basename(stripLeadingBackslash(tokens[0])).toLowerCase();

  // 1. rm / unlink / shred / srm
  const rmParsed = parseAllRmTargets(segment);
  if (rmParsed) {
    const riskyTargets = rmParsed.targets.filter(
      (t) => !isSafeDisposableDeleteTarget(t, allowedDirs, safeTempVars),
    );
    if (riskyTargets.length > 0) {
      const label = rmParsed.recursive ? `${rmParsed.cmd} -rf` : rmParsed.cmd;
      return {
        rule: `destructive-delete (${label})`,
        reason: `普通删除安全门拦截：即将永久删除非临时/非构建缓存路径（${riskyTargets.slice(0, 3).join("、")}${riskyTargets.length > 3 ? " 等" : ""}），需逐次人工二次确认`,
        targets: riskyTargets,
      };
    }
    return null;
  }

  // 2. find ... -delete / -exec rm|shred|unlink
  const findRoots = parseCatastrophicFindTargets(segment);
  if (findRoots.length > 0) {
    const riskyRoots = findRoots.filter(
      (r) => !isSafeDisposableDeleteTarget(r, allowedDirs, safeTempVars),
    );
    if (riskyRoots.length > 0) {
      return {
        rule: "destructive-delete (find -delete)",
        reason: `普通删除安全门拦截：find 批量删除涉及非临时目录（${riskyRoots.slice(0, 3).join("、")}），需逐次人工二次确认`,
        targets: riskyRoots,
      };
    }
    return null;
  }

  // 3. rsync --delete* / --remove-source-files
  if (head === "rsync") {
    const hasDeleteFlag = tokens
      .slice(1)
      .some((a) => a === "--delete" || a.startsWith("--delete-") || a === "--remove-source-files");
    if (hasDeleteFlag) {
      const positional = tokens.slice(1).filter((a) => !a.startsWith("-"));
      const dest = positional[positional.length - 1] || "";
      if (!dest || !isSafeDisposableDeleteTarget(dest, allowedDirs, safeTempVars)) {
        return {
          rule: "destructive-delete (rsync --delete)",
          reason: `普通删除安全门拦截：rsync --delete 将同步清除目标目录多余文件${dest ? `（${dest}）` : ""}，需逐次人工二次确认`,
          targets: dest ? [dest] : [],
        };
      }
    }
    return null;
  }

  // 4. git clean -f / git reset --hard / git checkout -- . / git restore .
  if (head === "git") {
    let i = 1;
    while (i < tokens.length) {
      const a = tokens[i];
      if (GIT_GLOBAL_VALUE_FLAGS.has(a)) {
        i += 2;
        continue;
      }
      if (a.startsWith("-")) {
        i += 1;
        continue;
      }
      break;
    }
    const sub = (tokens[i] || "").toLowerCase();
    const subArgs = tokens.slice(i + 1);
    if (sub === "clean") {
      const isDryRun = subArgs.some((a) => a === "-n" || a === "--dry-run" || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a));
      const isForce = subArgs.some((a) => a === "-f" || a === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a));
      if (!isDryRun && isForce) {
        return {
          rule: "destructive-delete (git clean)",
          reason: "普通删除安全门拦截：git clean -f 将永久清除未跟踪文件/目录，需逐次人工二次确认",
          targets: [],
        };
      }
    }
    if (sub === "reset" && subArgs.some((a) => a === "--hard")) {
      return {
        rule: "destructive-delete (git reset --hard)",
        reason: "普通删除安全门拦截：git reset --hard 将永久丢弃工作区未提交修改，需逐次人工二次确认",
        targets: [],
      };
    }
    if (sub === "checkout") {
      const ddIdx = subArgs.indexOf("--");
      const targetsAfterDd = ddIdx >= 0 ? subArgs.slice(ddIdx + 1) : [];
      if (
        targetsAfterDd.includes(".") ||
        targetsAfterDd.includes("./") ||
        (subArgs.length === 1 && (subArgs[0] === "." || subArgs[0] === "./"))
      ) {
        return {
          rule: "destructive-delete (git checkout .)",
          reason: "普通删除安全门拦截：git checkout . 将批量丢弃当前目录未提交修改，需逐次人工二次确认",
          targets: ["."],
        };
      }
    }
    if (sub === "restore") {
      const positional = subArgs.filter((a) => !a.startsWith("-"));
      if (positional.includes(".") || positional.includes("./")) {
        return {
          rule: "destructive-delete (git restore .)",
          reason: "普通删除安全门拦截：git restore . 将批量丢弃当前目录未提交修改，需逐次人工二次确认",
          targets: ["."],
        };
      }
    }
    return null;
  }

  // 5. mv <src> /dev/null
  if (head === "mv") {
    const positional = tokens.slice(1).filter((a) => !a.startsWith("-"));
    const dest = positional[positional.length - 1] || "";
    if (dest === "/dev/null") {
      return {
        rule: "destructive-delete (mv /dev/null)",
        reason: "普通删除安全门拦截：禁止未经确认将文件移入 /dev/null，需逐次人工二次确认",
        targets: positional.slice(0, -1),
      };
    }
    return null;
  }

  // 6. truncate -s 0 <non-disposable>
  if (head === "truncate") {
    const positional = tokens.slice(1).filter((a, idx, arr) => {
      if (a.startsWith("-")) return false;
      const prev = arr[idx - 1];
      if (prev === "-s" || prev === "--size" || prev === "-r" || prev === "--reference") return false;
      return true;
    });
    const risky = positional.filter((t) => !isSafeDisposableDeleteTarget(t, allowedDirs));
    if (risky.length > 0) {
      return {
        rule: "destructive-delete (truncate)",
        reason: `普通删除安全门拦截：truncate 将清空文件内容（${risky.slice(0, 3).join("、")}），需逐次人工二次确认`,
        targets: risky,
      };
    }
    return null;
  }

  // 6.5 Windows native destructive deletion & registry/obfuscated PowerShell gates
  const winHead = head.replace(/\.exe$/i, "");
  if (
    winHead === "del" ||
    winHead === "erase" ||
    winHead === "rmdir" ||
    winHead === "rd" ||
    winHead === "remove-item" ||
    winHead === "ri"
  ) {
    const targets: string[] = [];
    for (let i = 1; i < tokens.length; i++) {
      const arg = tokens[i];
      const low = arg.toLowerCase();
      if ((winHead === "remove-item" || winHead === "ri") && (low === "-path" || low === "-literalpath")) {
        if (tokens[i + 1]) {
          targets.push(tokens[i + 1]);
          i += 1;
        }
        continue;
      }
      if (/^\/[a-z?:]+$/i.test(arg) || arg.startsWith("-")) continue;
      targets.push(arg);
    }
    const risky = targets.filter((t) => !isSafeDisposableDeleteTarget(t, allowedDirs, safeTempVars));
    if (risky.length > 0) {
      return {
        rule: `destructive-delete (${winHead})`,
        reason: `普通删除安全门拦截：Windows 删除命令（${winHead}）涉及非临时路径（${risky.slice(0, 3).join("、")}${risky.length > 3 ? " 等" : ""}），需逐次人工二次确认`,
        targets: risky,
      };
    }
    return null;
  }

  if (winHead === "reg" && (tokens[1] || "").toLowerCase() === "delete") {
    const regKey = tokens[2] || "";
    return {
      rule: "destructive-delete (reg delete)",
      reason: `Windows 注册表删除拦截：reg delete${regKey ? `（${regKey}）` : ""} 属于不可逆系统修改，需逐次人工二次确认`,
      targets: regKey ? [regKey] : [],
    };
  }

  if (winHead === "powershell" || winHead === "pwsh") {
    const hasEncoded = tokens
      .slice(1)
      .some((a) => /^-(?:enc|encodedcommand|e)$/i.test(a));
    if (hasEncoded) {
      return {
        rule: "obfuscated-powershell (-EncodedCommand)",
        reason: "PowerShell 编码命令（-EncodedCommand）无法明文审计，需逐次人工二次确认",
        targets: [],
      };
    }
    const restJoined = tokens.slice(1).join(" ");
    if (/\b(?:iex|invoke-expression|invoke-command)\b/i.test(restJoined)) {
      return {
        rule: "obfuscated-powershell (dynamic-eval)",
        reason: "PowerShell 动态代码执行（iex / Invoke-Expression / Invoke-Command）需逐次人工二次确认",
        targets: [],
      };
    }
  }

  // 6.6 macOS Keychain credential CLI (`security`) — benign verify/find-identity/cms stay auto-allowed
  if (head === "security") {
    const sub = (tokens[1] || "").toLowerCase();
    if (
      sub === "find-generic-password" ||
      sub === "find-internet-password" ||
      sub === "dump-keychain" ||
      sub === "export" ||
      sub === "export-smartcard" ||
      sub === "delete-keychain" ||
      sub === "delete-generic-password" ||
      sub === "delete-internet-password" ||
      sub === "delete-certificate" ||
      sub === "set-keychain-password" ||
      sub === "unlock-keychain"
    ) {
      return {
        rule: `macos-keychain (security ${sub})`,
        reason: `macOS 钥匙串敏感凭据操作（security ${sub}），需逐次人工二次确认`,
        targets: [],
      };
    }
  }

  // 6.7 macOS AppleScript (`osascript`) destructive Finder/Notes/Mail/system deletion
  if (head === "osascript") {
    const scriptChunks: string[] = [];
    for (let i = 1; i < tokens.length; i++) {
      if (tokens[i] === "-e" && tokens[i + 1]) {
        scriptChunks.push(tokens[i + 1]);
        i += 1;
      }
    }
    const combinedScript = scriptChunks.join("\n");
    if (
      combinedScript &&
      (/\bempty\s+(?:the\s+)?trash\b/i.test(combinedScript) ||
        (/\b(?:delete|remove)\b/i.test(combinedScript) &&
          /\b(?:finder|notes|mail|contacts|calendar|reminders|messages|photos|posix\s+file|folder|file|note|account|trash)\b/i.test(
            combinedScript,
          )))
    ) {
      return {
        rule: "destructive-delete (osascript)",
        reason: "macOS AppleScript 涉及删除文件/备忘录/系统数据操作，需逐次人工二次确认",
        targets: [],
      };
    }
  }

  // 6.8 crontab -r (wipes entire user crontab; `crontab -l` stays auto-allowed)
  if (head === "crontab") {
    const hasRemove = tokens.slice(1).some((a) => a === "-r" || /^-[a-zA-Z]*r[a-zA-Z]*$/.test(a));
    if (hasRemove) {
      return {
        rule: "destructive-delete (crontab -r)",
        reason: "crontab -r 将清空全部用户定时任务，需逐次人工二次确认",
        targets: [],
      };
    }
  }

  // 6.9 Explicit zero-byte truncation via shell redirect (`: > file`, `true > file`, `cat /dev/null > file`, `cp /dev/null file`, or bare `> file`)
  const trimmedSeg = segment.trim();
  const bareTruncMatch =
    trimmedSeg.match(/^(?:(?::|true)\s*)?>\|?\s*("[^"]+"|'[^']+'|\S+)\s*$/) ||
    trimmedSeg.match(/^cat\s+\/dev\/null\s*>\|?\s*("[^"]+"|'[^']+'|\S+)\s*$/);
  if (bareTruncMatch?.[1]) {
    const rawTarget = bareTruncMatch[1].replace(/^["']|["']$/g, "");
    if (rawTarget && rawTarget !== "/dev/null" && !isSafeDisposableDeleteTarget(rawTarget, allowedDirs, safeTempVars)) {
      return {
        rule: "destructive-delete (truncate-redirect)",
        reason: `普通删除安全门拦截：重定向清空非临时文件内容（${rawTarget}），需逐次人工二次确认`,
        targets: [rawTarget],
      };
    }
  }
  if (head === "cp") {
    const positional = tokens.slice(1).filter((a) => !a.startsWith("-"));
    if (positional.length >= 2 && positional[0] === "/dev/null") {
      const dest = positional[positional.length - 1];
      if (dest && !isSafeDisposableDeleteTarget(dest, allowedDirs, safeTempVars)) {
        return {
          rule: "destructive-delete (cp /dev/null)",
          reason: `普通删除安全门拦截：cp /dev/null 将清空文件内容（${dest}），需逐次人工二次确认`,
          targets: [dest],
        };
      }
    }
  }

  // 7. Inline python/node/bun/deno/ruby/perl/php deletion
  return detectInlineScriptDeletion(tokens, allowedDirs);
}

const SHELL_INTERPRETERS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "osascript"]);
const XARGS_VALUE_FLAGS = new Set(["-n", "-I", "-L", "-P", "-d", "-E", "-s", "-J", "-a", "-R"]);

function splitTopLevelPipes(command: string): string[][] {
  // First split by non-pipe separators (&&, ||, ;, newline), then split each pipeline by single `|`
  const pipelines: string[][] = [];
  let curPipe: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  let escape = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1] || "";
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      cur += ch;
      continue;
    }
    if (ch === "\\") {
      cur += ch;
      escape = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (cur.trim()) curPipe.push(cur.trim());
      if (curPipe.length > 0) pipelines.push(curPipe);
      curPipe = [];
      cur = "";
      i += 1;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "\r") {
      if (cur.trim()) curPipe.push(cur.trim());
      if (curPipe.length > 0) pipelines.push(curPipe);
      curPipe = [];
      cur = "";
      continue;
    }
    if (ch === "|") {
      if (cur.trim()) curPipe.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) curPipe.push(cur.trim());
  if (curPipe.length > 0) pipelines.push(curPipe);
  return pipelines;
}

function parseXargsWrappedCommand(segment: string): { head: string; tokens: string[] } | null {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const outer = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (outer !== "xargs" && outer !== "parallel") return null;
  let i = 1;
  while (i < tokens.length) {
    const a = tokens[i];
    if (a === "--") {
      i += 1;
      break;
    }
    if (XARGS_VALUE_FLAGS.has(a)) {
      i += 2;
      continue;
    }
    if (a.startsWith("-")) {
      i += 1;
      continue;
    }
    break;
  }
  const innerTokens = tokens.slice(i);
  if (innerTokens.length === 0) return null;
  const innerHead = path.basename(stripLeadingBackslash(innerTokens[0])).toLowerCase();
  return { head: innerHead, tokens: innerTokens };
}

function tryDecodePipedBase64(pipeline: string[]): string[] {
  const decoded: string[] = [];
  for (let i = 1; i < pipeline.length; i++) {
    const toks = stripCommandWrappers(tokenizeSimpleShellArgs(pipeline[i]), { stripSudo: true });
    const head = toks[0] ? path.basename(stripLeadingBackslash(toks[0])).toLowerCase() : "";
    const isDecode =
      head === "base64" &&
      toks.slice(1).some((a) => a === "-d" || a === "-D" || a === "--decode");
    if (!isDecode) continue;
    const prevToks = stripCommandWrappers(tokenizeSimpleShellArgs(pipeline[i - 1]), { stripSudo: true });
    const prevHead = prevToks[0] ? path.basename(stripLeadingBackslash(prevToks[0])).toLowerCase() : "";
    if (prevHead !== "echo" && prevHead !== "printf") continue;
    const payload = prevToks
      .slice(1)
      .filter((a) => !a.startsWith("-"))
      .join("")
      .replace(/\s+/g, "");
    if (!payload || payload.length < 4 || !/^[A-Za-z0-9+/=]+$/.test(payload)) continue;
    try {
      const text = Buffer.from(payload, "base64").toString("utf-8").trim();
      if (text && !/[\x00-\x08\x0e-\x1f]/.test(text)) {
        decoded.push(text);
      }
    } catch {
      // Ignore invalid base64
    }
  }
  return decoded;
}

function parseCatastrophicChmodTargets(segment: string): string[] {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (head !== "chmod") return [];
  const hasRecursive = tokens.slice(1).some((a) => a === "-R" || a === "--recursive" || /^-[a-zA-Z]*R[a-zA-Z]*$/.test(a));
  if (!hasRecursive) return [];
  const positional = tokens.slice(1).filter((a) => !a.startsWith("-"));
  if (positional.length < 2) return [];
  const mode = positional[0].toLowerCase();
  const isZeroWipe = /^0{3,4}$/.test(mode) || /(?:^|,)a?-rwx(?:$|,)/.test(mode);
  if (!isZeroWipe) return [];
  return positional.slice(1);
}

function parseCatastrophicPipelineTargets(command: string): string[] {
  const targets: string[] = [];
  for (const pipeline of splitTopLevelPipes(command)) {
    if (pipeline.length < 2) continue;
    for (let i = 1; i < pipeline.length; i++) {
      const wrapped = parseXargsWrappedCommand(pipeline[i]);
      if (!wrapped) continue;
      if (wrapped.head !== "rm" && wrapped.head !== "unlink" && wrapped.head !== "shred" && wrapped.head !== "srm") {
        continue;
      }
      const prevToks = stripCommandWrappers(tokenizeSimpleShellArgs(pipeline[i - 1]), { stripSudo: true });
      const prevHead = prevToks[0] ? path.basename(stripLeadingBackslash(prevToks[0])).toLowerCase() : "";
      if (prevHead === "echo" || prevHead === "printf") {
        targets.push(...prevToks.slice(1).filter((a) => !a.startsWith("-")));
      } else if (prevHead === "find") {
        for (const arg of prevToks.slice(1)) {
          if (arg.startsWith("-")) break;
          targets.push(arg);
        }
      }
    }
  }
  return targets;
}

function detectPipelineSecurityGate(
  command: string,
  allowedDirs: string[],
): DestructiveDeletionMatch | null {
  for (const pipeline of splitTopLevelPipes(command)) {
    if (pipeline.length < 2) continue;
    for (let i = 1; i < pipeline.length; i++) {
      const seg = pipeline[i];
      const toks = stripCommandWrappers(tokenizeSimpleShellArgs(seg), { stripSudo: true });
      const head = toks[0] ? path.basename(stripLeadingBackslash(toks[0])).toLowerCase() : "";
      // Pipe directly into a shell interpreter reading stdin (`curl ... | bash`, `base64 -d | sh`, `printf ... | zsh`)
      if (SHELL_INTERPRETERS.has(head)) {
        const hasInlineCodeFlag = toks.slice(1).some((a) => a === "-c" || a === "-e" || a === "--command");
        if (!hasInlineCodeFlag) {
          return {
            rule: `pipe-to-shell (| ${head})`,
            reason: `管道直接向脚本解释器输入命令执行（| ${head}），无法静默放行，需逐次人工二次确认`,
            targets: [],
          };
        }
      }
      // `... | xargs rm` / `xargs unlink` / `xargs shred`
      const wrapped = parseXargsWrappedCommand(seg);
      if (
        wrapped &&
        (wrapped.head === "rm" || wrapped.head === "unlink" || wrapped.head === "shred" || wrapped.head === "srm")
      ) {
        // Check if preceding find targets strictly disposable directories
        const prevToks = stripCommandWrappers(tokenizeSimpleShellArgs(pipeline[i - 1]), { stripSudo: true });
        const prevHead = prevToks[0] ? path.basename(stripLeadingBackslash(prevToks[0])).toLowerCase() : "";
        let allSafe = false;
        const foundRoots: string[] = [];
        if (prevHead === "find") {
          for (const arg of prevToks.slice(1)) {
            if (arg.startsWith("-")) break;
            foundRoots.push(arg);
          }
          if (foundRoots.length > 0 && foundRoots.every((r) => isSafeDisposableDeleteTarget(r, allowedDirs))) {
            allSafe = true;
          }
        }
        if (!allSafe) {
          return {
            rule: `destructive-delete (xargs ${wrapped.head})`,
            reason: `普通删除安全门拦截：管道经 xargs 批量调用 ${wrapped.head} 删除文件，需逐次人工二次确认`,
            targets: foundRoots,
          };
        }
      }
    }
  }
  return null;
}

function detectNonDisposableDeletion(
  command: string,
  allowedDirs: string[],
): DestructiveDeletionMatch | null {
  const safeTempVars = new Set<string>();
  const allSegs = extractExecutableShellSegments(command);
  for (const pipeline of splitTopLevelPipes(command)) {
    for (const decoded of tryDecodePipedBase64(pipeline)) {
      allSegs.push(...extractExecutableShellSegments(decoded));
    }
  }
  for (const seg of allSegs) {
    updateSafeTempVarsFromSegment(seg, safeTempVars, allowedDirs);
    const hit = detectNonDisposableDeletionInSegment(seg, allowedDirs, safeTempVars);
    if (hit) return hit;
  }
  return detectPipelineSecurityGate(command, allowedDirs);
}

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, ".*")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

const GIT_GLOBAL_VALUE_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);

const RAW_POSIX_BLOCK_DEVICE_RE =
  /^\/dev\/(?:r?disk\d+(?:s\d+)?|(?:sd|hd|vd|xvd)[a-z]+\d*|nvme\d+(?:n\d+(?:p\d+)?)?|mmcblk\d+(?:p\d+)?|md\d+|dm-\d+|mapper\/[^/\s]+|k?mem|port)$/i;
const RAW_WIN_PHYSICAL_DRIVE_RE =
  /^(?:\\\\|\\|\/\/)[.?][\\/](?:physicaldrive\d+|harddisk\w+|volume\{[^}]+\}|cdrom\d+|[a-z]:)$/i;

export function isRawBlockDevicePath(rawPath: string): boolean {
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return false;
  if (RAW_WIN_PHYSICAL_DRIVE_RE.test(cleaned)) return true;
  if (!cleaned.startsWith("/dev/")) return false;
  const normalized = path.posix.normalize(cleaned);
  return RAW_POSIX_BLOCK_DEVICE_RE.test(normalized);
}

function matchesCatastrophicDiskWipeSegment(segment: string, patternKey: string): boolean {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";

  if (patternKey === "mkfs*") {
    const winHead = head.replace(/\.exe$/i, "");
    if (
      /^(?:mkfs(?:\.[a-z0-9_-]+)?|mke2fs|newfs(?:_[a-z0-9]+)?|wipefs|fdisk|gdisk|sfdisk|cfdisk|parted|sgdisk|blkdiscard|diskpart|clear-disk|format-volume|initialize-disk|remove-partition)$/i.test(
        winHead,
      )
    ) {
      return true;
    }
    if (
      winHead === "mkswap" &&
      tokens.slice(1).some((a) => !a.startsWith("-") && isRawBlockDevicePath(a))
    ) {
      return true;
    }
    if (
      winHead === "format" &&
      tokens.slice(1).some((a) => /^[a-z]:$/i.test(a) || /^\/fs:/i.test(a))
    ) {
      return true;
    }
    if (head === "diskutil") {
      const sub = (tokens[1] || "").toLowerCase();
      if (
        sub.startsWith("erase") ||
        sub === "partitiondisk" ||
        sub === "zerodisk" ||
        sub === "randomdisk" ||
        sub === "secureerase" ||
        sub === "reformat"
      ) {
        return true;
      }
      if (sub === "apfs") {
        const apfsSub = (tokens[2] || "").toLowerCase();
        if (
          apfsSub === "deletecontainer" ||
          apfsSub === "deletevolume" ||
          apfsSub === "erasevolume"
        ) {
          return true;
        }
      }
    }
    return false;
  }

  if (patternKey === "dd of=/dev/*") {
    if (head === "dd") {
      for (const arg of tokens.slice(1)) {
        const ofMatch = arg.match(/^(?:of|--output)=(.+)$/i);
        if (ofMatch?.[1] && isRawBlockDevicePath(ofMatch[1])) {
          return true;
        }
      }
    }
    if (head === "shred" || head === "srm" || head === "tee" || head === "blkdiscard") {
      if (tokens.slice(1).some((a) => !a.startsWith("-") && isRawBlockDevicePath(a))) {
        return true;
      }
    }
    if (head === "cp") {
      const positional = tokens.slice(1).filter((a) => !a.startsWith("-"));
      const dest = positional[positional.length - 1] || "";
      if (dest && isRawBlockDevicePath(dest)) {
        return true;
      }
    }
    for (const m of segment.matchAll(/(?:^|[\s;|&])\d*>>?\|?\s*("[^"]+"|'[^']+'|[^\s;|&><()]+)/g)) {
      if (m[1] && isRawBlockDevicePath(m[1])) {
        return true;
      }
    }
    return false;
  }

  return false;
}

function matchesStructuralHighRiskSegment(segment: string, patternKey: string): boolean {
  if (CORE_IRREVERSIBLE_COMMAND_PATTERNS.has(patternKey)) {
    return matchesCatastrophicDiskWipeSegment(segment, patternKey);
  }
  const tokensNoSudoStrip = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: false });
  const headNoSudo = tokensNoSudoStrip[0]
    ? path.basename(stripLeadingBackslash(tokensNoSudoStrip[0])).toLowerCase()
    : "";

  if (patternKey === "sudo *") {
    return headNoSudo === "sudo" || headNoSudo === "doas";
  }

  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: true });
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";

  if (patternKey === "dd if=*") {
    return head === "dd" && tokens.slice(1).some((a) => /^(?:if|of)=/i.test(a));
  }
  if (patternKey === "git push --force*") {
    if (head !== "git") return false;
    let i = 1;
    while (i < tokens.length) {
      const a = tokens[i];
      if (GIT_GLOBAL_VALUE_FLAGS.has(a)) {
        i += 2;
        continue;
      }
      if (a.startsWith("-")) {
        i += 1;
        continue;
      }
      break;
    }
    if (tokens[i]?.toLowerCase() !== "push") return false;
    const pushArgs = tokens.slice(i + 1);
    let nonFlagCount = 0;
    for (const arg of pushArgs) {
      if (
        arg === "-f" ||
        arg === "--force" ||
        arg === "--force-with-lease" ||
        arg.startsWith("--force-with-lease=") ||
        arg === "--force-if-includes" ||
        arg === "--mirror" ||
        arg === "--delete" ||
        arg === "-d" ||
        arg === "--prune"
      ) {
        return true;
      }
      if (!arg.startsWith("-")) {
        nonFlagCount += 1;
        // Refspec starting with `+` forces non-fast-forward update (`git push origin +main`),
        // and refspec starting with `:` deletes remote ref (`git push origin :main`).
        if (nonFlagCount >= 2 && (arg.startsWith("+") || arg.startsWith(":")) && arg.length > 1) {
          return true;
        }
      }
    }
    return false;
  }
  return false;
}

function matchesCommandRule(command: string, rulePattern: string): boolean {
  const trimmedPattern = rulePattern.trim().toLowerCase();
  const execView = stripDataWriteHeredocBodies(command);
  const expandedSegs = extractExecutableShellSegments(command);
  for (const pipeline of splitTopLevelPipes(command)) {
    for (const decoded of tryDecodePipedBase64(pipeline)) {
      expandedSegs.push(...extractExecutableShellSegments(decoded));
    }
  }
  const pipedTargets = parseCatastrophicPipelineTargets(command);
  if (trimmedPattern === "rm -rf /*" || trimmedPattern === "rm -rf /") {
    return (
      pipedTargets.some(isCatastrophicRootTarget) ||
      expandedSegs.some(
        (seg) =>
          parseRecursiveRmTargets(seg).some(isCatastrophicRootTarget) ||
          parseCatastrophicFindTargets(seg).some(isCatastrophicRootTarget) ||
          parseCatastrophicChmodTargets(seg).some(isCatastrophicRootTarget),
      )
    );
  }
  if (trimmedPattern === "rm -rf ~*" || trimmedPattern === "rm -rf ~") {
    return (
      pipedTargets.some(isCatastrophicHomeTarget) ||
      expandedSegs.some(
        (seg) =>
          parseRecursiveRmTargets(seg).some(isCatastrophicHomeTarget) ||
          parseCatastrophicFindTargets(seg).some(isCatastrophicHomeTarget) ||
          parseCatastrophicChmodTargets(seg).some(isCatastrophicHomeTarget),
      )
    );
  }
  if (CORE_IRREVERSIBLE_COMMAND_PATTERNS.has(trimmedPattern)) {
    return expandedSegs.some((seg) => matchesCatastrophicDiskWipeSegment(seg, trimmedPattern));
  }
  if (CONFIRMABLE_HIGH_RISK_COMMAND_PATTERNS.has(trimmedPattern)) {
    const rx = wildcardToRegex(rulePattern);
    return (
      rx.test(execView) ||
      expandedSegs.some(
        (seg) => rx.test(seg) || matchesStructuralHighRiskSegment(seg, trimmedPattern),
      )
    );
  }
  const rx = wildcardToRegex(rulePattern);
  return rx.test(execView) || extractExecutableShellSegments(command).some((seg) => rx.test(seg));
}

const SAFE_ENV_TEMPLATE_BASENAME_RE =
  /^\.env(?:\.[a-z0-9_-]+)*\.(?:example|sample|template|dist|schema|defaults?)$/i;

const CASE_INSENSITIVE_FS = process.platform === "darwin" || process.platform === "win32";

function matchesGlobOrPrefix(targetPath: string, pattern: string): boolean {
  const normTarget = normalizeDirPath(targetPath);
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
    const slashTarget = normTarget.replace(/\\/g, "/");
    const slashPattern = normalizedPattern.replace(/\\/g, "/");
    if (slashPattern.startsWith("**/")) {
      const suffix = slashPattern.slice(3);
      const rx = wildcardToRegex(suffix);
      return (
        rx.test(path.basename(normTarget)) ||
        rx.test(slashTarget) ||
        wildcardToRegex(`*/${suffix}`).test(slashTarget)
      );
    }
    return wildcardToRegex(slashPattern).test(slashTarget);
  }

  const normPat = normalizeDirPath(trimmed);
  if (CASE_INSENSITIVE_FS) {
    const tLow = normTarget.toLowerCase();
    const pLow = normPat.toLowerCase();
    const prefix = pLow.endsWith(path.sep) ? pLow : `${pLow}${path.sep}`;
    return tLow === pLow || tLow.startsWith(prefix);
  }
  const prefix = normPat.endsWith(path.sep) ? normPat : `${normPat}${path.sep}`;
  return normTarget === normPat || normTarget.startsWith(prefix);
}

const RELATIVE_SENSITIVE_CANDIDATE_RE =
  /(?:^|[\\/])(?:\.env(?:\.[a-z0-9._-]+)?|id_rsa(?:\.[a-z0-9._-]+)?|[^/\\\s]+\.pem|\.(?:ssh|aws|kube|gnupg)(?:[\\/].*)?)$/i;
const WIN_ABS_PATH_RE = /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+)/;
const WIN_HOME_PREFIX_RE = /^(?:%USERPROFILE%|\$env:USERPROFILE|\$\{env:USERPROFILE\})(?:$|[\\/])/i;

function pushExtractedCandidate(results: Set<string>, raw: string): void {
  const cleaned = raw.trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return;
  if (
    cleaned.startsWith("/") ||
    cleaned.startsWith("~/") ||
    cleaned.startsWith("~\\") ||
    cleaned.startsWith("$HOME/") ||
    cleaned.startsWith("$HOME\\") ||
    cleaned.startsWith("${HOME}/") ||
    cleaned.startsWith("${HOME}\\") ||
    cleaned === "~" ||
    cleaned === "$HOME" ||
    cleaned === "${HOME}" ||
    WIN_HOME_PREFIX_RE.test(cleaned) ||
    WIN_ABS_PATH_RE.test(cleaned)
  ) {
    results.add(expandHomePath(cleaned));
    return;
  }
  // Handle flags glued to a path, e.g. `-i~/.ssh/id_rsa`, `--env-file=.env`, `KEY=/path/.env`, `PATH=C:\Users\...`
  const eqIdx = cleaned.indexOf("=");
  if (eqIdx >= 0 && eqIdx < cleaned.length - 1) {
    pushExtractedCandidate(results, cleaned.slice(eqIdx + 1));
    return;
  }
  const gluedHomeMatch = cleaned.match(
    /^-[a-zA-Z]((?:~[\\/]|\/|\$HOME[\\/]|\$\{HOME\}[\\/]|[a-zA-Z]:[\\/]|%USERPROFILE%[\\/]).+)$/i,
  );
  if (gluedHomeMatch?.[1]) {
    results.add(expandHomePath(gluedHomeMatch[1]));
    return;
  }
  // Extract relative sensitive-looking filenames (e.g. `.env`, `./.env.local`, `.\.env`, `./certs/server.pem`, `id_rsa`)
  if (!cleaned.startsWith("-") && RELATIVE_SENSITIVE_CANDIDATE_RE.test(cleaned)) {
    results.add(cleaned);
  }
}

export function extractPathsFromText(text?: string): string[] {
  if (!text) return [];
  const scanText = stripDataWriteHeredocBodies(text);
  const results = new Set<string>();
  const quoted = scanText.matchAll(/["']([^"'\r\n]+)["']/g);
  for (const m of quoted) {
    if (m[1]) pushExtractedCandidate(results, m[1]);
  }
  // Split on whitespace AND shell redirection/operator delimiters (`<`, `>`, `;`, `|`, `&`, `(`, `)`)
  // so glued forms like `cat<.env` or `cat<~/.ssh/id_rsa` are captured cleanly.
  const bare = scanText.matchAll(/(?:^|[\s<>|;&()])([^\s"'`|;&><()]+)/g);
  for (const m of bare) {
    if (m[1]) pushExtractedCandidate(results, m[1]);
  }

  // Track chained `cd <dir>` within shell commands so `cd ~ && cat .ssh/config` resolves to `<HOME>/.ssh/config`
  let currentCd: string | null = null;
  for (const seg of extractExecutableShellSegments(text)) {
    const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(seg), { stripSudo: true });
    if (tokens.length === 0) continue;
    const head = path.basename(stripLeadingBackslash(tokens[0])).toLowerCase();
    if (head === "cd") {
      const target = tokens[1] || "~";
      const expanded = expandHomePath(target);
      if (path.isAbsolute(expanded)) {
        currentCd = path.resolve(expanded);
      } else if (currentCd) {
        currentCd = path.resolve(currentCd, expanded);
      }
      continue;
    }
    if (currentCd) {
      for (const tok of tokens.slice(1)) {
        if (!tok || tok.startsWith("-") || path.isAbsolute(tok) || tok.startsWith("~") || tok.startsWith("$HOME") || tok.startsWith("${HOME}")) {
          continue;
        }
        if (RELATIVE_SENSITIVE_CANDIDATE_RE.test(tok)) {
          results.add(path.resolve(currentCd, tok));
        }
      }
    }
  }
  return Array.from(results);
}

function isInsideAllowedDirectories(targetPath: string, allowedDirs: string[]): boolean {
  if (allowedDirs.length === 0) return false;
  const normTarget = normalizeDirPath(targetPath);
  if (!normTarget) return false;
  const cmpTarget = CASE_INSENSITIVE_FS ? normTarget.toLowerCase() : normTarget;
  return allowedDirs.some((dir) => {
    const normAllowed = normalizeDirPath(dir);
    if (!normAllowed) return false;
    const cmpAllowed = CASE_INSENSITIVE_FS ? normAllowed.toLowerCase() : normAllowed;
    const prefix = cmpAllowed.endsWith(path.sep) ? cmpAllowed : `${cmpAllowed}${path.sep}`;
    return cmpTarget === cmpAllowed || cmpTarget.startsWith(prefix);
  });
}

function hasShellMutationOrChaining(command: string): boolean {
  if (/(?:&&|\|\||[;|&<>]|\$|`|\r|\n)/.test(command)) return true;
  // Never treat `find ... -delete` or `find ... -exec/-execdir/-ok/-okdir` as a read-only whitelist command
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(command), { stripSudo: true });
  const head = tokens[0] ? path.basename(stripLeadingBackslash(tokens[0])).toLowerCase() : "";
  if (head === "find") {
    return tokens.slice(1).some((a) =>
      a === "-delete" ||
      a === "-exec" ||
      a === "-execdir" ||
      a === "-ok" ||
      a === "-okdir" ||
      a === "-fprint" ||
      a === "-fls",
    );
  }
  return false;
}

export interface PolicyEvaluation {
  action: PermissionAction;
  capability: ToolCapability;
  reason: string;
  grantKey: string;
  targetPaths: string[];
  riskLevel?: ApprovalRiskLevel;
  matchedRule?: string;
  rememberable?: boolean;
  ephemeralSessionGrant?: boolean;
  remoteHost?: string;
}

export function makeSensitivePathGrantKey(pattern: string): string {
  return `sensitive_path:${pattern.trim().toLowerCase()}`;
}

export function makeRemoteHostGrantKey(host: string): string {
  return `remote_host:${host.trim().toLowerCase()}`;
}

export function makeExternalDirGrantKey(dirPath: string): string {
  const norm = normalizeDirPath(dirPath);
  const keyPath = CASE_INSENSITIVE_FS ? norm.toLowerCase() : norm;
  return `external_dir:${keyPath}`;
}

const CREDENTIAL_SECRET_PATTERN_RE =
  /(?:^|[/\\*])(?:\.env(?:\.[^/\\]*)?|[^/\\]*id_(?:rsa|dsa|ecdsa|ed25519)[^/\\]*|[^/\\]*\.(?:pem|key|p12|pfx|jks|keystore)|\.netrc|\.npmrc|\.pypirc|\.git-credentials|keychains)$/i;

// Credential/secret file rules (.env, .env.*, id_rsa, *.pem, *.key, etc.)
// MUST NEVER be downgraded to room-wide session grants — every access requires one-shot confirmation.
export function isCredentialSecretPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  if (trimmed === "builtin-credential-secret") return true;
  return CREDENTIAL_SECRET_PATTERN_RE.test(trimmed);
}

function resolvePathParentDirForGrant(targetPath: string): string {
  const norm = normalizeDirPath(targetPath);
  if (!norm) return "";
  try {
    if (fs.existsSync(norm)) {
      return fs.statSync(norm).isDirectory() ? norm : path.dirname(norm);
    }
  } catch {
    // Fall through to extension heuristic
  }
  if (path.extname(norm)) {
    return path.dirname(norm);
  }
  return norm;
}

export function isCoveredByExternalDirSessionGrants(
  targetPath: string,
  sessionGrants?: Set<string>,
): boolean {
  if (!sessionGrants || sessionGrants.size === 0) return false;
  const normTarget = normalizeDirPath(targetPath);
  if (!normTarget) return false;
  const cmpTarget = CASE_INSENSITIVE_FS ? normTarget.toLowerCase() : normTarget;
  for (const grant of sessionGrants) {
    if (!grant.startsWith("external_dir:")) continue;
    const rawDir = grant.slice("external_dir:".length).trim();
    if (!rawDir) continue;
    const normGrant = normalizeDirPath(rawDir);
    const cmpGrant = CASE_INSENSITIVE_FS ? normGrant.toLowerCase() : normGrant;
    if (cmpTarget === cmpGrant || cmpTarget.startsWith(`${cmpGrant}${path.sep}`)) {
      return true;
    }
  }
  return false;
}

const MAX_INSPECTED_SCRIPT_BYTES = 64 * 1024;
const SHELL_INTERPRETER_NAMES = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "source", "."]);
const SCRIPT_LANG_INTERPRETER_NAMES = new Set([
  "python",
  "python3",
  "node",
  "bun",
  "deno",
  "ruby",
  "perl",
]);
const SHELL_SCRIPT_EXT_RE = /\.(?:sh|bash|zsh|ksh|dash|fish)$/i;
const SCRIPT_LANG_EXT_RE = /\.(?:py|mjs|cjs|js|ts|rb|pl)$/i;
const EXPECT_SCRIPT_EXT_RE = /\.(?:exp|expect)$/i;
const SHELL_VALUE_FLAGS = new Set(["-o", "+o"]);
const SCRIPT_LANG_INLINE_FLAGS = new Set(["-c", "-e", "--eval", "-p", "-m", "--print"]);
const SCRIPT_LANG_VALUE_FLAGS = new Set(["-W", "-X", "-r", "--require", "--import", "--loader", "-I"]);

function readSmallTextScriptFile(resolvedPath: string): string | null {
  try {
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_INSPECTED_SCRIPT_BYTES) {
      return null;
    }
    const buf = fs.readFileSync(resolvedPath);
    // Skip binary executables (Mach-O / ELF / compiled blobs)
    if (buf.includes(0)) return null;
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

function resolveCandidateScriptPath(
  rawPath: string,
  currentCd: string | null,
  allowedDirs: string[],
): string | null {
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, "");
  if (!cleaned || cleaned.startsWith("-") || /[\$`*?[\]]/.test(cleaned)) return null;
  const expanded = expandHomePath(cleaned);
  const candidates: string[] = [];
  if (path.isAbsolute(expanded)) {
    candidates.push(path.resolve(expanded));
  } else {
    if (currentCd) candidates.push(path.resolve(currentCd, expanded));
    candidates.push(path.resolve(expanded));
    for (const dir of allowedDirs) {
      const normDir = normalizeDirPath(dir);
      if (normDir) candidates.push(path.resolve(normDir, expanded));
    }
  }
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        return normalizeDirPath(cand);
      }
    } catch {
      // continue
    }
  }
  return null;
}

type DetectedScriptKind = "shell" | "script_lang" | "expect";

interface DetectedExecutedScript {
  kind: DetectedScriptKind;
  interpreter: string;
  scriptPath: string;
  content: string;
}

function detectScriptKindFromFile(filePath: string, content: string): DetectedScriptKind | null {
  if (EXPECT_SCRIPT_EXT_RE.test(filePath)) return "expect";
  if (SHELL_SCRIPT_EXT_RE.test(filePath)) return "shell";
  if (SCRIPT_LANG_EXT_RE.test(filePath)) return "script_lang";
  const firstLine = (content.split(/\r?\n/, 1)[0] || "").trim();
  if (firstLine.startsWith("#!")) {
    const lower = firstLine.toLowerCase();
    if (/\bexpect\b/.test(lower)) return "expect";
    if (/\b(?:sh|bash|zsh|dash|ksh|fish)\b/.test(lower)) return "shell";
    if (/\b(?:python3?|node|bun|deno|ruby|perl)\b/.test(lower)) return "script_lang";
  }
  return null;
}

function detectExecutedScriptsInCommand(
  command: string,
  allowedDirs: string[] = [],
): DetectedExecutedScript[] {
  const found: DetectedExecutedScript[] = [];
  const seenPaths = new Set<string>();
  let currentCd: string | null = null;

  for (const seg of extractExecutableShellSegments(command)) {
    const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(seg), { stripSudo: true });
    if (tokens.length === 0) continue;
    const rawHead = stripLeadingBackslash(tokens[0]);
    const head = rawHead === "." ? "." : path.basename(rawHead).toLowerCase();

    if (head === "cd") {
      const target = tokens[1] || "~";
      const expanded = expandHomePath(target);
      if (path.isAbsolute(expanded)) {
        currentCd = path.resolve(expanded);
      } else if (currentCd) {
        currentCd = path.resolve(currentCd, expanded);
      }
      continue;
    }

    let kind: DetectedScriptKind | null = null;
    let candidateTok: string | null = null;
    let interpreter = head;

    if (SHELL_INTERPRETER_NAMES.has(head)) {
      let hasInlineC = false;
      for (let i = 1; i < tokens.length; i++) {
        const a = tokens[i];
        if (a === "--") {
          candidateTok = tokens[i + 1] || null;
          break;
        }
        if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(a) || a === "--command") {
          hasInlineC = true;
          break;
        }
        if (SHELL_VALUE_FLAGS.has(a)) {
          i += 1;
          continue;
        }
        if (a.startsWith("-") || a.startsWith("+")) continue;
        candidateTok = a;
        break;
      }
      if (!hasInlineC && candidateTok) {
        kind = "shell";
      }
    } else if (head === "expect") {
      for (let i = 1; i < tokens.length; i++) {
        const a = tokens[i];
        if (a === "-c") {
          i += 1;
          continue;
        }
        if (a === "-f" && tokens[i + 1]) {
          candidateTok = tokens[i + 1];
          kind = "expect";
          break;
        }
        if (!a.startsWith("-")) {
          candidateTok = a;
          kind = "expect";
          break;
        }
      }
    } else if (SCRIPT_LANG_INTERPRETER_NAMES.has(head)) {
      let hasInline = false;
      for (let i = 1; i < tokens.length; i++) {
        const a = tokens[i];
        if (a === "--") {
          candidateTok = tokens[i + 1] || null;
          break;
        }
        if (SCRIPT_LANG_INLINE_FLAGS.has(a)) {
          hasInline = true;
          break;
        }
        if (SCRIPT_LANG_VALUE_FLAGS.has(a)) {
          i += 1;
          continue;
        }
        if (a.startsWith("-")) continue;
        candidateTok = a;
        break;
      }
      if (!hasInline && candidateTok) {
        kind = "script_lang";
      }
    } else if (rawHead.includes("/") || rawHead.startsWith("~")) {
      // Direct executable script invocation like `./clean.sh` or `/tmp/run.py`
      candidateTok = rawHead;
      interpreter = path.basename(rawHead);
    }

    if (!candidateTok) continue;
    const resolved = resolveCandidateScriptPath(candidateTok, currentCd, allowedDirs);
    if (!resolved || seenPaths.has(resolved)) continue;
    const content = readSmallTextScriptFile(resolved);
    if (!content) continue;
    const effectiveKind = kind ?? detectScriptKindFromFile(resolved, content);
    if (!effectiveKind) continue;

    seenPaths.add(resolved);
    found.push({
      kind: effectiveKind,
      interpreter,
      scriptPath: resolved,
      content,
    });
  }

  return found;
}

/**
 * Strip pure comment lines & perform lightweight single-pass literal variable resolution
 * (`VAR=/path` / `export VAR=~`) on shell script bodies so two-step script bypasses like
 * `T=~; rm -rf "$T"` are caught accurately while comments never cause false positives.
 */
function preprocessShellScriptBodyForScan(content: string): string {
  const vars = new Map<string, string>();
  const codeLines: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const assignMatch = trimmed.match(
      /^(?:export\s+|local\s+|readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.+)$/,
    );
    if (assignMatch && !/[;|&]/.test(assignMatch[2])) {
      const varName = assignMatch[1];
      let val = assignMatch[2].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val && !val.includes("$(") && !val.includes("`")) {
        vars.set(varName, val);
      }
    }
    codeLines.push(rawLine);
  }
  let body = codeLines.join("\n");
  if (vars.size > 0) {
    for (const [k, v] of vars.entries()) {
      // Only expand simple non-empty literal assignments (e.g. `~`, `/`, `/Users/...`)
      const escapedK = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      body = body.replace(new RegExp(`\\$\\{${escapedK}\\}|\\$${escapedK}\\b`, "g"), v);
    }
  }
  return body;
}

function stripScriptLangComments(content: string): string {
  return content
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      return Boolean(t) && !t.startsWith("#") && !t.startsWith("//");
    })
    .join("\n");
}

function unwrapExpectFileToShellCommands(content: string): string {
  const cmds: string[] = [];
  for (const rawLine of content.replace(/\\\r?\n/g, " ").split(/[;\r\n]+/)) {
    const s = rawLine.trim();
    if (!s || s.startsWith("#")) continue;
    const execM = s.match(/^(?:exec|system|spawn)\s+(.+)$/i);
    if (execM?.[1]) {
      cmds.push(execM[1].trim());
      continue;
    }
    const fileDelM = s.match(/^file\s+delete\s+(.+)$/i);
    if (fileDelM?.[1]) {
      const delTargets = fileDelM[1].replace(/(?:^|\s)(?:-force|--)(?=\s|$)/g, " ").trim();
      if (delTargets) cmds.push(`rm -rf ${delTargets}`);
    }
  }
  return cmds.join("\n");
}

const SCRIPT_SHELL_EXEC_CALL_RE =
  /\b(?:os\.system|os\.popen|subprocess\.(?:run|Popen|call|check_call|check_output)|execSync|execFileSync|spawnSync|child_process\.exec|system)\s*\(([^)\r\n]{1,400})\)/g;

const SCRIPT_HOME_EXPANSION_RE =
  /(?:os\.path\.expanduser\s*\(\s*["']~["']\s*\)|Path\.home\s*\(\s*\)|os\.homedir\s*\(\s*\)|process\.env\.HOME)/i;

interface ExecutedScriptInspectionResult {
  scriptPaths: string[];
  extraLocalShellBody: string;
  scriptCatastrophicDeny: { rule: string; reason: string } | null;
  scriptDeletionMatch: DestructiveDeletionMatch | null;
  scriptSensitivePaths: string[];
}

function extractSensitiveOnlyPathsFromScriptText(
  text: string,
  deniedPaths: string[],
): string[] {
  if (!text.trim() || deniedPaths.length === 0) return [];
  // Strip rsync/tar/grep `--exclude <pat>` / `--exclude=<pat>` arguments so build/packaging scripts
  // that explicitly EXCLUDE `.env` never trigger false sensitive-path alerts.
  const sanitized = text.replace(/--exclude(?:=|\s+)(?:'[^']*'|"[^"]*"|\S+)/g, " ");
  const candidates = extractPathsFromText(sanitized);
  const hits: string[] = [];
  for (const cand of candidates) {
    if (deniedPaths.some((pat) => matchesGlobOrPrefix(cand, pat))) {
      hits.push(cand);
    }
  }
  return hits;
}

function inspectExecutedScriptFiles(
  command: string,
  policy: HarnessAuthPolicy,
): ExecutedScriptInspectionResult {
  const scripts = detectExecutedScriptsInCommand(command, policy.allowedDirectories);
  if (scripts.length === 0) {
    return {
      scriptPaths: [],
      extraLocalShellBody: "",
      scriptCatastrophicDeny: null,
      scriptDeletionMatch: null,
      scriptSensitivePaths: [],
    };
  }

  const shellChunks: string[] = [];
  const sensitivePaths = new Set<string>();
  let scriptCatastrophicDeny: { rule: string; reason: string } | null = null;
  let scriptDeletionMatch: DestructiveDeletionMatch | null = null;

  for (const script of scripts) {
    const insideWorkspace = isInsideAllowedDirectories(script.scriptPath, policy.allowedDirectories);

    if (script.kind === "shell") {
      const cleanBody = preprocessShellScriptBodyForScan(script.content);
      if (cleanBody.trim()) {
        shellChunks.push(cleanBody);
        for (const sp of extractSensitiveOnlyPathsFromScriptText(cleanBody, policy.deniedPaths)) {
          sensitivePaths.add(sp);
        }
        // Check L2A deletion inside script file:
        // - Outside workspace (e.g. /tmp/clean.sh scratch scripts): catch ALL non-disposable deletions (including $VAR).
        // - Inside workspace (e.g. repo build-app.sh): catch all literal non-disposable deletions while skipping
        //   unexpanded build-script variables like `rm -rf "${EMBED_DIR}"` to avoid nagging on legitimate repo scripts.
        if (!scriptDeletionMatch) {
          const hit = detectNonDisposableDeletion(cleanBody, policy.allowedDirectories);
          if (hit) {
            const relevantTargets = insideWorkspace
              ? hit.targets.filter((t) => !/\$/.test(t))
              : hit.targets;
            if (!insideWorkspace || relevantTargets.length > 0 || hit.targets.length === 0) {
              scriptDeletionMatch = {
                rule: `${hit.rule} · script:${path.basename(script.scriptPath)}`,
                reason: `脚本执行安全门拦截：脚本「${path.basename(script.scriptPath)}」内含删除操作（${(relevantTargets.length > 0 ? relevantTargets : hit.targets).slice(0, 3).join("、") || hit.rule}），需逐次人工二次确认`,
                targets: [script.scriptPath, ...(relevantTargets.length > 0 ? relevantTargets : hit.targets)],
              };
            }
          }
        }
      }
      continue;
    }

    if (script.kind === "expect") {
      const unwrapped = unwrapExpectFileToShellCommands(script.content);
      if (unwrapped.trim()) {
        shellChunks.push(unwrapped);
        for (const sp of extractSensitiveOnlyPathsFromScriptText(unwrapped, policy.deniedPaths)) {
          sensitivePaths.add(sp);
        }
        if (!scriptDeletionMatch) {
          const hit = detectNonDisposableDeletion(unwrapped, policy.allowedDirectories);
          if (hit) {
            scriptDeletionMatch = {
              rule: `${hit.rule} · expect:${path.basename(script.scriptPath)}`,
              reason: `脚本执行安全门拦截：Expect 脚本「${path.basename(script.scriptPath)}」内含本地删除操作，需逐次人工二次确认`,
              targets: [script.scriptPath, ...hit.targets],
            };
          }
        }
      }
      continue;
    }

    // Script languages (python3 / node / ruby / perl):
    const cleanCode = stripScriptLangComments(script.content);
    for (const sp of extractSensitiveOnlyPathsFromScriptText(cleanCode, policy.deniedPaths)) {
      sensitivePaths.add(sp);
    }

    // Extract shell commands passed to os.system / subprocess / execSync / child_process.exec
    for (const m of cleanCode.matchAll(SCRIPT_SHELL_EXEC_CALL_RE)) {
      const callArgs = m[1] || "";
      for (const qm of callArgs.matchAll(/["']([^"'\r\n]{2,320})["']/g)) {
        if (qm[1]?.trim()) {
          shellChunks.push(qm[1].trim());
        }
      }
    }

    // Check script-level deletion primitives (shutil.rmtree, os.remove, fs.rmSync, unlinkSync, etc.)
    if (SCRIPT_DELETE_CALL_RE.test(cleanCode)) {
      for (const line of cleanCode.split(/\r?\n/)) {
        if (!SCRIPT_DELETE_CALL_RE.test(line)) continue;
        // L1 catastrophic check inside Python/Node script (e.g. shutil.rmtree('/'), shutil.rmtree(os.path.expanduser('~')))
        if (SCRIPT_HOME_EXPANSION_RE.test(line)) {
          scriptCatastrophicDeny = {
            rule: `script-catastrophic-delete (${script.interpreter})`,
            reason: `禁止通过脚本「${path.basename(script.scriptPath)}」破坏性删除主目录`,
          };
          break;
        }
        const lineQuotedPaths: string[] = [];
        for (const qm of line.matchAll(/["']([^"'\r\n]{1,260})["']/g)) {
          const cand = (qm[1] || "").trim();
          if (
            cand === "/" ||
            cand === "~" ||
            cand.includes("/") ||
            cand.startsWith("~") ||
            cand.startsWith(".") ||
            /\.[a-z0-9]{1,8}$/i.test(cand)
          ) {
            lineQuotedPaths.push(cand);
          }
        }
        const catTarget = lineQuotedPaths.find(
          (p) =>
            isCatastrophicRootTarget(p) ||
            isCatastrophicHomeTarget(p) ||
            isProtectedWorkspaceRootTarget(p, policy.allowedDirectories),
        );
        if (catTarget) {
          scriptCatastrophicDeny = {
            rule: `script-catastrophic-delete (${script.interpreter})`,
            reason: `禁止通过脚本「${path.basename(script.scriptPath)}」破坏性删除系统/主目录/工作区根路径（${catTarget}）`,
          };
          break;
        }
        if (!scriptDeletionMatch) {
          const riskyLinePaths = lineQuotedPaths.filter(
            (p) => !isSafeDisposableDeleteTarget(p, policy.allowedDirectories),
          );
          if (riskyLinePaths.length > 0 || (!insideWorkspace && lineQuotedPaths.length === 0)) {
            scriptDeletionMatch = {
              rule: `destructive-delete (${script.interpreter} script:${path.basename(script.scriptPath)})`,
              reason: `脚本执行安全门拦截：脚本「${path.basename(script.scriptPath)}」内含文件/目录删除调用（${riskyLinePaths.slice(0, 3).join("、") || "动态目标"}），需逐次人工二次确认`,
              targets: [script.scriptPath, ...riskyLinePaths],
            };
          }
        }
      }
    }
  }

  return {
    scriptPaths: scripts.map((s) => s.scriptPath),
    extraLocalShellBody: shellChunks.join("\n"),
    scriptCatastrophicDeny,
    scriptDeletionMatch,
    scriptSensitivePaths: Array.from(sensitivePaths),
  };
}

/**
 * Extracts small readable local script files invoked by a shell command so the read-only
 * AI Secondary Security Reviewer can explain what the script actually does in plain language.
 */
export function extractExecutedScriptFilesForReview(
  command?: string,
  allowedDirs: string[] = [],
  maxCharsPerScript = 1600,
): Array<{ path: string; preview: string }> {
  if (!command?.trim()) return [];
  const scripts = detectExecutedScriptsInCommand(command, allowedDirs);
  return scripts.slice(0, 2).map((s) => ({
    path: s.scriptPath,
    preview: s.content.slice(0, maxCharsPerScript),
  }));
}

const LOCAL_HOST_NAME = os.hostname().trim().toLowerCase();
const SSH_VALUE_FLAGS = new Set([
  "-B",
  "-b",
  "-c",
  "-D",
  "-E",
  "-e",
  "-F",
  "-I",
  "-i",
  "-J",
  "-L",
  "-l",
  "-m",
  "-O",
  "-o",
  "-p",
  "-Q",
  "-R",
  "-S",
  "-W",
  "-w",
]);
const SCP_VALUE_FLAGS = new Set(["-c", "-F", "-i", "-J", "-l", "-o", "-P", "-S"]);
const SSHPASS_VALUE_FLAGS = new Set(["-p", "-f", "-d", "-P"]);
const SSH_LOCAL_PATH_FLAGS = new Set(["-i", "-F", "-E", "-S"]);
const SSH_DANGEROUS_LOCAL_EXEC_OPT_RE = /\b(?:proxycommand|localcommand|permitlocalcommand|knownhostscommand)\b/i;

function normalizeRemoteHost(raw: string): string | null {
  let host = raw.trim().replace(/^["']|["']$/g, "");
  if (!host) return null;
  if (host.startsWith("ssh://") || host.startsWith("scp://") || host.startsWith("sftp://")) {
    host = host.replace(/^[a-z]+:\/\//i, "");
    const slashIdx = host.indexOf("/");
    if (slashIdx >= 0) host = host.slice(0, slashIdx);
  }
  const atIdx = host.lastIndexOf("@");
  if (atIdx >= 0) host = host.slice(atIdx + 1);
  if (host.startsWith("[")) {
    const endBracket = host.indexOf("]");
    if (endBracket > 1) host = host.slice(1, endBracket);
  } else if (host.includes(":") && !host.includes("::")) {
    host = host.slice(0, host.indexOf(":"));
  }
  host = host.trim().toLowerCase();
  if (!host || host.startsWith("-") || /[\s/\\$`*?;|&<>()]/.test(host)) return null;
  // NEVER classify loopback or the local machine itself as a remote host
  if (
    host === "localhost" ||
    host === "localhost.localdomain" ||
    host === "127.0.0.1" ||
    host.startsWith("127.") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    (LOCAL_HOST_NAME && (host === LOCAL_HOST_NAME || host === `${LOCAL_HOST_NAME}.local`))
  ) {
    return null;
  }
  return host;
}

interface ParsedRemoteSegment {
  host: string;
  localPaths: string[];
  remotePayloads: string[];
}

function parseDirectRemoteTokens(tokensIn: string[]): ParsedRemoteSegment | null {
  // Keep `sudo` intact (`stripSudo: false`): local `sudo ssh ...` is a local privilege escalation!
  const tokens = stripCommandWrappers(tokensIn, { stripSudo: false });
  if (tokens.length < 2) return null;
  let idx = 0;
  let head = path.basename(stripLeadingBackslash(tokens[idx])).toLowerCase();
  const localPaths: string[] = [];

  if (head === "sshpass") {
    idx += 1;
    while (idx < tokens.length) {
      const a = tokens[idx];
      if (a === "--") {
        idx += 1;
        break;
      }
      if (SSHPASS_VALUE_FLAGS.has(a)) {
        if (a === "-f" && tokens[idx + 1]) {
          localPaths.push(expandHomePath(tokens[idx + 1]));
        }
        idx += 2;
        continue;
      }
      if (a.startsWith("-")) {
        idx += 1;
        continue;
      }
      break;
    }
    if (idx >= tokens.length) return null;
    head = path.basename(stripLeadingBackslash(tokens[idx])).toLowerCase();
  }

  if (head === "ssh" || head === "sftp") {
    idx += 1;
    while (idx < tokens.length) {
      const a = tokens[idx];
      if (a === "--") {
        idx += 1;
        break;
      }
      if (SSH_VALUE_FLAGS.has(a)) {
        const val = tokens[idx + 1] || "";
        if (a === "-o" && SSH_DANGEROUS_LOCAL_EXEC_OPT_RE.test(val)) {
          return null;
        }
        if (SSH_LOCAL_PATH_FLAGS.has(a) && val) {
          localPaths.push(expandHomePath(val));
        }
        idx += 2;
        continue;
      }
      // Handle glued options like `-i~/.ssh/id_rsa` or `-oProxyCommand=...`
      if (a.startsWith("-") && a.length > 2) {
        const flag2 = a.slice(0, 2);
        const gluedVal = a.slice(2);
        if (flag2 === "-o" && SSH_DANGEROUS_LOCAL_EXEC_OPT_RE.test(gluedVal)) {
          return null;
        }
        if (SSH_LOCAL_PATH_FLAGS.has(flag2) && gluedVal) {
          localPaths.push(expandHomePath(gluedVal));
        }
        idx += 1;
        continue;
      }
      if (a.startsWith("-")) {
        idx += 1;
        continue;
      }
      break;
    }
    const targetTok = tokens[idx];
    if (!targetTok) return null;
    const host = normalizeRemoteHost(targetTok);
    if (!host) return null;
    const remoteArgs = tokens.slice(idx + 1);
    const remotePayload = remoteArgs.join(" ").trim();
    return {
      host,
      localPaths,
      remotePayloads: remotePayload ? [remotePayload] : [],
    };
  }

  if (head === "scp") {
    idx += 1;
    const positional: string[] = [];
    while (idx < tokens.length) {
      const a = tokens[idx];
      if (a === "--") {
        positional.push(...tokens.slice(idx + 1));
        break;
      }
      if (SCP_VALUE_FLAGS.has(a)) {
        const val = tokens[idx + 1] || "";
        if (a === "-o" && SSH_DANGEROUS_LOCAL_EXEC_OPT_RE.test(val)) {
          return null;
        }
        if ((a === "-i" || a === "-F") && val) {
          localPaths.push(expandHomePath(val));
        }
        idx += 2;
        continue;
      }
      if (a.startsWith("-") && a.length > 2) {
        const flag2 = a.slice(0, 2);
        const gluedVal = a.slice(2);
        if (flag2 === "-o" && SSH_DANGEROUS_LOCAL_EXEC_OPT_RE.test(gluedVal)) {
          return null;
        }
        if ((flag2 === "-i" || flag2 === "-F") && gluedVal) {
          localPaths.push(expandHomePath(gluedVal));
        }
        idx += 1;
        continue;
      }
      if (a.startsWith("-")) {
        idx += 1;
        continue;
      }
      positional.push(a);
      idx += 1;
    }
    let host: string | null = null;
    for (const p of positional) {
      const colonIdx = p.indexOf(":");
      // Treat as remote scp spec only if `:` precedes any `/` (distinguishes host:/path from local paths)
      const slashIdx = p.indexOf("/");
      if (colonIdx > 0 && (slashIdx < 0 || colonIdx < slashIdx)) {
        const h = normalizeRemoteHost(p.slice(0, colonIdx));
        if (!h) return null;
        if (host && host !== h) return null;
        host = h;
      } else {
        localPaths.push(expandHomePath(p));
      }
    }
    if (!host) return null;
    return { host, localPaths, remotePayloads: [] };
  }

  return null;
}

const EXPECT_DANGEROUS_LOCAL_TCL_RE =
  /(?:^|[;\s\[{])(?:exec|system|source|load|eval)\b|\bopen\s+["']?\|/i;
const EXPECT_DANGEROUS_FILE_TCL_RE =
  /(?:^|[;\s\[{])file\s+(?:delete|rename|copy|mkdir|attributes|link)\b/i;

function parseExpectScriptRemoteTarget(script: string): ParsedRemoteSegment | null {
  if (!script.trim()) return null;
  let host: string | null = null;
  const localPaths: string[] = [];
  const remotePayloads: string[] = [];
  let spawnCount = 0;

  // Join backslash-continued lines in Tcl script
  const logicalLines = script.replace(/\\\r?\n/g, " ").split(/\r?\n/);
  for (const rawLine of logicalLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Block ANY local Tcl execution / file-mutation primitives inside expect!
    if (EXPECT_DANGEROUS_LOCAL_TCL_RE.test(trimmed) || EXPECT_DANGEROUS_FILE_TCL_RE.test(trimmed)) {
      return null;
    }
    const spawnMatch = trimmed.match(/^spawn\s+(.+)$/);
    if (spawnMatch) {
      spawnCount += 1;
      let spawnTokens = tokenizeSimpleShellArgs(spawnMatch[1]);
      // Strip safe expect spawn flags (`-noecho`, `-nottyinit`, `-nottycopy`); reject `-open`
      let sIdx = 0;
      while (sIdx < spawnTokens.length && spawnTokens[sIdx].startsWith("-")) {
        const fl = spawnTokens[sIdx];
        if (fl === "-open" || fl === "-pty") return null;
        if (fl === "-ignore") {
          sIdx += 2;
          continue;
        }
        sIdx += 1;
      }
      spawnTokens = spawnTokens.slice(sIdx);
      const parsed = parseDirectRemoteTokens(spawnTokens);
      if (!parsed) return null;
      if (host && host !== parsed.host) return null;
      host = parsed.host;
      localPaths.push(...parsed.localPaths);
      remotePayloads.push(...parsed.remotePayloads);
      continue;
    }
    // Capture interactive `send "..."` payloads sent over the SSH session
    const sendMatch = trimmed.match(/^send(?:\s+--|\s+-[a-zA-Z]+)*\s+(.+)$/);
    if (sendMatch) {
      const sendTokens = tokenizeSimpleShellArgs(sendMatch[1]);
      const payload = sendTokens
        .join(" ")
        .replace(/\\r|\\n/g, "\n")
        .trim();
      if (payload) remotePayloads.push(payload);
    }
  }

  if (spawnCount === 0 || !host) return null;
  return { host, localPaths, remotePayloads };
}

function parseRemoteChannelSegment(segment: string): ParsedRemoteSegment | null {
  const tokens = stripCommandWrappers(tokenizeSimpleShellArgs(segment), { stripSudo: false });
  if (tokens.length === 0) return null;
  const head = path.basename(stripLeadingBackslash(tokens[0])).toLowerCase();

  if (head === "ssh" || head === "scp" || head === "sftp" || head === "sshpass") {
    return parseDirectRemoteTokens(tokens);
  }

  if (head === "expect") {
    // Support `expect -c '<script>'` AND readable local `expect -f <file>` / `expect <file>`
    // ONLY when the file exists, is small text, and passes 100% pure single-remote-host checks.
    const scripts: string[] = [];
    for (let i = 1; i < tokens.length; i++) {
      const a = tokens[i];
      if (a === "-c" && i + 1 < tokens.length) {
        scripts.push(tokens[i + 1]);
        i += 1;
        continue;
      }
      if (a === "-f" && i + 1 < tokens.length) {
        const resolved = resolveCandidateScriptPath(tokens[i + 1], null, []);
        const content = resolved ? readSmallTextScriptFile(resolved) : null;
        if (!content) return null;
        scripts.push(content);
        i += 1;
        continue;
      }
      if (!a.startsWith("-")) {
        const resolved = resolveCandidateScriptPath(a, null, []);
        const content = resolved ? readSmallTextScriptFile(resolved) : null;
        if (!content) return null;
        scripts.push(content);
        continue;
      }
      return null;
    }
    if (scripts.length === 0) return null;
    return parseExpectScriptRemoteTarget(scripts.join("\n"));
  }

  return null;
}

interface RemoteCommandAnalysis {
  remoteHost: string;
  localSegments: string[];
  outerSubshells: string[];
  localPaths: string[];
  remotePayloads: string[];
}

/**
 * Analyze whether a bash command targets a single verified external remote host (via `ssh`, `scp`,
 * `sftp`, `sshpass`, `expect -c`, `expect <<'EOF'`, `ssh ... <<'EOF'`, or `cat <<'EOF' | ssh ...`)
 * while keeping every local segment & shell command substitution strictly separated for local firewall
 * enforcement (zero-smuggling guarantee).
 */
export function analyzeRemoteHostCommand(command: string): RemoteCommandAnalysis | null {
  const trimmed = command.trim();
  if (!trimmed) return null;

  // Quick pre-filter: avoid extra parsing cost on commands with no remote channel keywords
  if (!/\b(?:ssh|scp|sftp|sshpass|expect)\b/i.test(trimmed)) {
    return null;
  }

  const outerSubshells = extractSubshellFragments(trimmed);
  const execView = stripDataWriteHeredocBodies(trimmed);

  // Extract multiline heredoc blocks attached directly to `expect <<'EOF'`, `ssh ... <<'EOF'`,
  // or `cat <<'EOF' | ssh ...` so newlines inside their heredoc bodies aren't split into fake local segments.
  const lines = execView.split("\n");
  const remainingLines: string[] = [];
  const extractedRemoteSegs: ParsedRemoteSegment[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hMatch = line.match(/<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\([^\s;<>|&]+)|([^\s;<>|&'"]+))/);
    if (hMatch) {
      const stripTabs = hMatch[1] === "-";
      const delim = hMatch[2] ?? hMatch[3] ?? hMatch[4] ?? hMatch[5] ?? "";
      // Check if this header line is an expect heredoc, ssh heredoc, or `cat <<EOF | ssh ...`
      const headerWithoutHeredoc = line.replace(/<<-?\s*(?:'[^']+'|"[^"]+"|\\[^\s;<>|&]+|[^\s;<>|&'"]+)/, "").trim();
      const headerTokens = stripCommandWrappers(tokenizeSimpleShellArgs(headerWithoutHeredoc), {
        stripSudo: false,
      });
      const headerHead = headerTokens[0]
        ? path.basename(stripLeadingBackslash(headerTokens[0])).toLowerCase()
        : "";

      const isExpectHeredoc = headerHead === "expect" && !headerWithoutHeredoc.includes("|");
      const isDirectSshHeredoc =
        (headerHead === "ssh" || headerHead === "sshpass") && !headerWithoutHeredoc.includes("|");
      let pipedSshTokens: string[] | null = null;
      if (headerHead === "cat" && headerWithoutHeredoc.includes("|")) {
        const pipeParts = splitShellSegments(headerWithoutHeredoc);
        if (pipeParts.length === 2) {
          const leftToks = stripCommandWrappers(tokenizeSimpleShellArgs(pipeParts[0]), {
            stripSudo: false,
          });
          const leftHead = leftToks[0] ? path.basename(stripLeadingBackslash(leftToks[0])).toLowerCase() : "";
          if (leftHead === "cat" && leftToks.length === 1) {
            pipedSshTokens = tokenizeSimpleShellArgs(pipeParts[1]);
          }
        }
      }

      if (delim && (isExpectHeredoc || isDirectSshHeredoc || pipedSshTokens)) {
        const bodyLines: string[] = [];
        let foundEnd = false;
        let j = i + 1;
        for (; j < lines.length; j++) {
          const checkLine = stripTabs ? lines[j].replace(/^\t+/, "") : lines[j];
          if (checkLine === delim) {
            foundEnd = true;
            break;
          }
          bodyLines.push(lines[j]);
        }
        if (foundEnd) {
          const bodyText = bodyLines.join("\n");
          let parsed: ParsedRemoteSegment | null = null;
          if (isExpectHeredoc) {
            parsed = parseExpectScriptRemoteTarget(bodyText);
          } else if (isDirectSshHeredoc) {
            parsed = parseDirectRemoteTokens(headerTokens);
            if (parsed && bodyText.trim()) {
              parsed.remotePayloads.push(bodyText);
            }
          } else if (pipedSshTokens) {
            parsed = parseDirectRemoteTokens(pipedSshTokens);
            if (parsed && bodyText.trim()) {
              parsed.remotePayloads.push(bodyText);
            }
          }
          if (parsed) {
            extractedRemoteSegs.push(parsed);
            i = j;
            continue;
          }
        }
      }
    }
    remainingLines.push(line);
  }

  const localSegments: string[] = [];
  const allRemoteSegs: ParsedRemoteSegment[] = [...extractedRemoteSegs];
  for (const seg of splitShellSegments(remainingLines.join("\n"))) {
    const parsed = parseRemoteChannelSegment(seg);
    if (parsed) {
      allRemoteSegs.push(parsed);
    } else {
      localSegments.push(seg);
    }
  }

  if (allRemoteSegs.length === 0) return null;

  // Enforce strict single-host purity: NEVER combine multiple distinct remote hosts under one lease
  const uniqueHosts = new Set(allRemoteSegs.map((r) => r.host));
  if (uniqueHosts.size !== 1) return null;
  const remoteHost = allRemoteSegs[0].host;

  const localPathsSet = new Set<string>();
  for (const r of allRemoteSegs) {
    for (const p of r.localPaths) {
      if (p) localPathsSet.add(p);
    }
  }
  const localCmdJoined = [...localSegments, ...outerSubshells].join("\n").trim();
  if (localCmdJoined) {
    for (const p of extractPathsFromText(localCmdJoined)) {
      localPathsSet.add(p);
    }
  }

  const remotePayloads = allRemoteSegs.flatMap((r) => r.remotePayloads).filter(Boolean);
  return {
    remoteHost,
    localSegments,
    outerSubshells,
    localPaths: Array.from(localPathsSet),
    remotePayloads,
  };
}

interface RemoteHighRiskHit {
  tag: string;
  label: string;
}

function detectRemoteHighRisk(
  remotePayloadText: string,
  policy: HarnessAuthPolicy,
): RemoteHighRiskHit | null {
  const trimmed = remotePayloadText.trim();
  if (!trimmed) return null;

  for (const rule of policy.commandRules) {
    if (rule.action === "deny" && matchesCommandRule(trimmed, rule.pattern)) {
      return {
        tag: rule.pattern,
        label: rule.note || `远端破坏性删除（${rule.pattern}）`,
      };
    }
  }
  for (const rule of policy.commandRules) {
    if (
      (rule.action === "ask" || isConfirmableHighRiskCommandRule(rule)) &&
      rule.action !== "allow" &&
      matchesCommandRule(trimmed, rule.pattern)
    ) {
      return {
        tag: rule.pattern,
        label: rule.note
          ? `远端${rule.note}（${rule.pattern}）`
          : `远端高危命令（${rule.pattern}）`,
      };
    }
  }
  const delHit = detectNonDisposableDeletion(trimmed, []);
  if (delHit) {
    return {
      tag: delHit.rule,
      label: `远端文件/目录删除（${delHit.targets.slice(0, 2).join("、") || delHit.rule}）`,
    };
  }
  return null;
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

export function evaluatePolicy(
  policy: HarnessAuthPolicy,
  input: PermissionCheckInput,
  sessionGrants?: Set<string>,
  readOnlyAllowedDirectories?: string[],
): PolicyEvaluation {
  const prevCache = activeNormalizeCache;
  activeNormalizeCache = new Map<string, string>();
  try {
    return evaluatePolicyImpl(policy, input, sessionGrants, readOnlyAllowedDirectories);
  } finally {
    activeNormalizeCache = prevCache;
  }
}

function evaluatePolicyImpl(
  policy: HarnessAuthPolicy,
  input: PermissionCheckInput,
  sessionGrants?: Set<string>,
  readOnlyAllowedDirectories?: string[],
): PolicyEvaluation {
  const capability = input.capability || inferCapabilityFromTool(input.toolName, input.title);
  const normalizedCmd = (input.command || "").trim();
  const remoteAnalysis =
    capability === "bash" && normalizedCmd ? analyzeRemoteHostCommand(normalizedCmd) : null;

  // Inspect local script files invoked by bash/sh/python/node/expect (plugs two-step write-then-run bypass)
  // while skipping pure remote-host expect/ssh scripts already validated as zero-local-exec by remoteAnalysis.
  const localCmdBase = remoteAnalysis
    ? [...remoteAnalysis.localSegments, ...remoteAnalysis.outerSubshells].join("\n").trim()
    : normalizedCmd;
  const scriptInspection =
    capability === "bash" && localCmdBase
      ? inspectExecutedScriptFiles(localCmdBase, policy)
      : {
          scriptPaths: [],
          extraLocalShellBody: "",
          scriptCatastrophicDeny: null,
          scriptDeletionMatch: null,
          scriptSensitivePaths: [],
        };

  // When a bash command is verified as targeting a single remote host (SSH/SCP/Expect),
  // isolate local-side paths & local-side segments from the remote payload so remote Linux
  // paths/commands don't masquerade as local host operations — while still strictly enforcing
  // EVERY local firewall rule on any local segment, shell substitution, or local key/file path.
  const extracted = new Set<string>(remoteAnalysis ? remoteAnalysis.localPaths : input.targetPaths || []);
  if (!remoteAnalysis) {
    for (const p of extractPathsFromText(input.command)) extracted.add(p);
    for (const p of extractPathsFromText(input.detail)) extracted.add(p);
  }
  for (const sp of scriptInspection.scriptSensitivePaths) extracted.add(sp);
  const targetPaths = Array.from(extracted);
  const localCmdForChecks = [localCmdBase, scriptInspection.extraLocalShellBody]
    .filter(Boolean)
    .join("\n")
    .trim();

  const cmdHead = normalizedCmd.split(/\s+/)[0] || input.toolName;
  const grantKey =
    capability === "bash"
      ? `${input.source}:bash:${cmdHead.toLowerCase()}`
      : `${input.source}:${capability}:${input.toolName.toLowerCase()}`;

  // 0. Strictly read-only built-in Tedcub memory query tools are auto-allowed (matched on toolName only, never detail/args)
  const rawToolName = (input.toolName || "").trim();
  if (isSafeReadOnlyTedcubMemoryTool(rawToolName)) {
    return {
      action: "allow",
      capability: "mcp",
      reason: "Tedcub 内置只读记忆查询工具自动放行",
      grantKey: `${input.source}:mcp:tedcub-memory`,
      targetPaths: [],
    };
  }

  // 1. Absolute catastrophic shell command hard-deny (e.g. `rm -rf /`, `rm -rf ~/*`, protected user asset roots,
  // configured workspace roots, script catastrophic deletion, or custom deny rules) on LOCAL segments / substitutions.
  // Always checked FIRST so catastrophic local commands can never slip into an interactive confirmation prompt.
  if (capability === "bash" && scriptInspection.scriptCatastrophicDeny) {
    return {
      action: "deny",
      capability,
      reason: scriptInspection.scriptCatastrophicDeny.reason,
      grantKey,
      targetPaths,
      matchedRule: scriptInspection.scriptCatastrophicDeny.rule,
    };
  }
  if (capability === "bash" && localCmdForChecks) {
    for (const rule of policy.commandRules) {
      if (rule.action === "deny" && matchesCommandRule(localCmdForChecks, rule.pattern)) {
        return {
          action: "deny",
          capability,
          reason: rule.note || `命令命中安全黑名单（${rule.pattern}）`,
          grantKey,
          targetPaths,
          matchedRule: rule.pattern,
        };
      }
    }
    // Also hard-deny recursively wiping any configured allowedDirectory root itself (e.g. `rm -rf <workspaceRoot>`).
    // Note: filtered `find <workspaceRoot> -name "*.tmp" -delete` goes to Tier 2 one-shot confirmation instead of hard-deny.
    if (policy.allowedDirectories.length > 0) {
      const wipedWorkspaceRoot = extractExecutableShellSegments(localCmdForChecks).some((seg) => {
        if (
          parseRecursiveRmTargets(seg).some((t) =>
            isProtectedWorkspaceRootTarget(t, policy.allowedDirectories),
          )
        ) {
          return true;
        }
        const findRoots = parseCatastrophicFindTargets(seg);
        if (
          findRoots.some((t) => isProtectedWorkspaceRootTarget(t, policy.allowedDirectories))
        ) {
          const toks = stripCommandWrappers(tokenizeSimpleShellArgs(seg), { stripSudo: true });
          const hasFilter = toks
            .slice(1)
            .some((a) => a === "-name" || a === "-iname" || a === "-path" || a === "-regex" || a === "-type");
          return !hasFilter;
        }
        return false;
      });
      if (wipedWorkspaceRoot) {
        return {
          action: "deny",
          capability,
          reason: "禁止递归抹除已授权工作区根目录本身（请只清理具体子产物或逐项确认）",
          grantKey,
          targetPaths,
          matchedRule: "workspace-root-delete",
        };
      }
    }
  }

  // 2. Explicit capability-level deny (always honored even before sensitive-path prompts or session grants)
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

  // 3. Tier 2 Interactive High-Risk & Sensitive Gates:
  // Enforced in `readonly` ("只读观察") and `workspace` ("审批执行") presets — even after normal
  // tool/capability `allow_session` grants — while cleanly bypassed in `full-auto` ("全自动",
  // `approvalPolicy === "never"`), where only Step 1 core disk/root catastrophic wipes are hard-blocked
  // and all other actions run unattended with zero approval popups.
  const enforceTier2InteractiveGates =
    policy.preset !== "full-auto" && policy.approvalPolicy !== "never";
  const tempApprovedSensitivePaths = new Set<string>();
  if (enforceTier2InteractiveGates) {
  const matchedSensitivePatterns: string[] = [];
  for (const p of targetPaths) {
    const pathMatchedPatterns: string[] = [];
    for (const pat of policy.deniedPaths) {
      if (matchesGlobOrPrefix(p, pat)) {
        pathMatchedPatterns.push(pat);
        if (!matchedSensitivePatterns.includes(pat)) {
          matchedSensitivePatterns.push(pat);
        }
      }
    }
    if (pathMatchedPatterns.length === 0 && isSensitiveSecretPath(normalizeDirPath(p))) {
      const syntheticPat = "builtin-credential-secret";
      pathMatchedPatterns.push(syntheticPat);
      if (!matchedSensitivePatterns.includes(syntheticPat)) {
        matchedSensitivePatterns.push(syntheticPat);
      }
    }
    // A path is only considered temporarily approved if ALL sensitive rules it matched are approved
    // AND none of those rules are credential/secret file patterns (`**/.env`, `**/*id_rsa*`, `**/*.pem`).
    if (
      pathMatchedPatterns.length > 0 &&
      pathMatchedPatterns.every(
        (pat) => !isCredentialSecretPattern(pat) && sessionGrants?.has(makeSensitivePathGrantKey(pat)),
      )
    ) {
      tempApprovedSensitivePaths.add(p);
    }
  }
  const unapprovedSensitivePatterns = matchedSensitivePatterns.filter(
    (pat) => isCredentialSecretPattern(pat) || !sessionGrants?.has(makeSensitivePathGrantKey(pat)),
  );

  let matchedHighRiskCmd: CommandRule | null = null;
  if (capability === "bash" && localCmdForChecks) {
    for (const rule of policy.commandRules) {
      if (
        (rule.action === "ask" || isConfirmableHighRiskCommandRule(rule)) &&
        rule.action !== "allow" &&
        matchesCommandRule(localCmdForChecks, rule.pattern)
      ) {
        matchedHighRiskCmd = rule;
        break;
      }
    }
  }

  // Tier 2 Ordinary Destructive Deletion Gate (non-bypassable even in `full-auto` or after session grants):
  // Any non-disposable file/directory deletion (rm, find -delete, rsync --delete, git clean/reset --hard,
  // script rmtree/rmSync, executed local script deletion, or direct delete_file tool on non-disposable targets)
  // requires one-shot confirmation.
  let matchedDestructiveDelete: DestructiveDeletionMatch | null = null;
  if (capability === "bash" && localCmdBase) {
    matchedDestructiveDelete =
      detectNonDisposableDeletion(localCmdBase, policy.allowedDirectories) ||
      scriptInspection.scriptDeletionMatch;
  } else if (
    /(?:^|[_-])(?:delete|remove|unlink|rm)(?:$|[_-])/i.test(rawToolName) &&
    targetPaths.length > 0
  ) {
    const riskyToolTargets = targetPaths.filter(
      (p) => !isSafeDisposableDeleteTarget(p, policy.allowedDirectories),
    );
    if (riskyToolTargets.length > 0) {
      matchedDestructiveDelete = {
        rule: `destructive-delete (${rawToolName})`,
        reason: `普通删除安全门拦截：工具「${rawToolName}」即将删除非临时路径（${riskyToolTargets.slice(0, 3).join("、")}），需逐次人工二次确认`,
        targets: riskyToolTargets,
      };
    }
  }
  const mergedTargetPaths = matchedDestructiveDelete
    ? Array.from(new Set([...targetPaths, ...matchedDestructiveDelete.targets]))
    : targetPaths;

  const hasCredentialPattern = matchedSensitivePatterns.some(isCredentialSecretPattern);

  if (unapprovedSensitivePatterns.length > 0 && (matchedHighRiskCmd || matchedDestructiveDelete)) {
    const joinedSensitive = unapprovedSensitivePatterns.join("、");
    const riskRule = matchedHighRiskCmd?.pattern || matchedDestructiveDelete!.rule;
    return {
      action: "ask",
      capability,
      reason: `路径命中敏感保护规则（${joinedSensitive}），且命令命中高危规则（${riskRule}），需逐次人工二次确认`,
      grantKey,
      targetPaths: mergedTargetPaths,
      riskLevel: "high",
      matchedRule: `${joinedSensitive} · ${riskRule}`,
      rememberable: false,
      ephemeralSessionGrant: false,
    };
  }

  if (unapprovedSensitivePatterns.length > 0) {
    const joinedSensitive = unapprovedSensitivePatterns.join("、");
    // Only allow in-memory temporary rule grant when the entire request matches a single
    // non-credential directory rule (e.g. `~/.ssh` for config/known_hosts).
    // Credential/secret file patterns (`**/.env`, `**/.env.*`, `**/*id_rsa*`, `**/*.pem`) MUST
    // ALWAYS require one-shot confirmation (`rememberable: false`) so approving one project's
    // `.env` can never silently unlock secrets.
    const canTempGrant =
      !hasCredentialPattern &&
      matchedSensitivePatterns.length === 1 &&
      unapprovedSensitivePatterns.length === 1;
    return {
      action: "ask",
      capability,
      reason: hasCredentialPattern
        ? `路径命中敏感凭据保护规则（${joinedSensitive}），涉及密钥或环境变量，需逐次人工二次确认`
        : `路径命中敏感保护规则（${joinedSensitive}），需经您二次确认后临时放行`,
      grantKey: canTempGrant ? makeSensitivePathGrantKey(unapprovedSensitivePatterns[0]) : grantKey,
      targetPaths: mergedTargetPaths,
      riskLevel: "sensitive",
      matchedRule: joinedSensitive,
      rememberable: canTempGrant,
      ephemeralSessionGrant: canTempGrant,
    };
  }

  if (matchedHighRiskCmd) {
    return {
      action: "ask",
      capability,
      reason: matchedHighRiskCmd.note
        ? `${matchedHighRiskCmd.note}（${matchedHighRiskCmd.pattern}）`
        : `命令命中高危安全规则（${matchedHighRiskCmd.pattern}），需逐次人工二次确认`,
      grantKey,
      targetPaths: mergedTargetPaths,
      riskLevel: "high",
      matchedRule: matchedHighRiskCmd.pattern,
      rememberable: false,
      ephemeralSessionGrant: false,
    };
  }

  if (matchedDestructiveDelete) {
    return {
      action: "ask",
      capability,
      reason: matchedDestructiveDelete.reason,
      grantKey,
      targetPaths: mergedTargetPaths,
      riskLevel: "high",
      matchedRule: matchedDestructiveDelete.rule,
      rememberable: false,
      ephemeralSessionGrant: false,
    };
  }

  // 3.5. Remote Host Operations Gate (Scheme A: Single-Room, Single-Host Ephemeral Lease)
  // Reached ONLY when all local segments, shell substitutions, and local key/file paths are 100% clean.
  if (remoteAnalysis && remoteAnalysis.remotePayloads.length > 0) {
    const remoteRisk = detectRemoteHighRisk(remoteAnalysis.remotePayloads.join("\n"), policy);
    if (remoteRisk) {
      const remoteGrantKey = makeRemoteHostGrantKey(remoteAnalysis.remoteHost);
      if (sessionGrants?.has(remoteGrantKey)) {
        return {
          action: "allow",
          capability,
          reason: `命中本聊天已临时授权的远程主机运维租约（${remoteAnalysis.remoteHost}）`,
          grantKey: remoteGrantKey,
          targetPaths,
          remoteHost: remoteAnalysis.remoteHost,
        };
      }
      return {
        action: "ask",
        capability,
        reason: `远程主机（${remoteAnalysis.remoteHost}，非本机）高危运维确认：${remoteRisk.label}。可单次放行或临时授权该远程主机（仅内存生效、重启自动回收）。`,
        grantKey: remoteGrantKey,
        targetPaths,
        riskLevel: "high",
        matchedRule: `remote:${remoteAnalysis.remoteHost} · ${remoteRisk.tag}`,
        rememberable: true,
        ephemeralSessionGrant: true,
        remoteHost: remoteAnalysis.remoteHost,
      };
    }
  }
  }

  // 4. External directory boundary check (MUST run BEFORE generic tool `sessionGrants` so
  // clicking "本会话放行" for a tool inside workspace can NEVER bypass the workspace boundary!)
  // Paths already explicitly covered by an active in-memory sensitive-path grant or an
  // `external_dir:<dir>` scoped session grant are exempt from redundant prompts.
  const boundaryPaths = targetPaths.filter((p) => !tempApprovedSensitivePaths.has(p));
  const readOnlyDirs = capability === "read" ? readOnlyAllowedDirectories || [] : [];
  const allInsideReadOnlyDirs =
    readOnlyDirs.length > 0 &&
    boundaryPaths.length > 0 &&
    boundaryPaths.every((p) => isInsideAllowedDirectories(p, readOnlyDirs));
  const effectiveAllowedDirs =
    policy.allowedDirectories.length > 0
      ? [...policy.allowedDirectories, ...readOnlyDirs]
      : [];
  const outsidePaths =
    !allInsideReadOnlyDirs && boundaryPaths.length > 0 && effectiveAllowedDirs.length > 0
      ? boundaryPaths.filter(
          (p) =>
            !isInsideAllowedDirectories(p, effectiveAllowedDirs) &&
            !isCoveredByExternalDirSessionGrants(p, sessionGrants),
        )
      : [];
  const hasOutsidePaths = outsidePaths.length > 0;
  const allInsideAllowedDirs =
    allInsideReadOnlyDirs ||
    (boundaryPaths.length === 0 && tempApprovedSensitivePaths.size > 0) ||
    (boundaryPaths.length > 0 &&
      effectiveAllowedDirs.length > 0 &&
      boundaryPaths.every(
        (p) =>
          isInsideAllowedDirectories(p, effectiveAllowedDirs) ||
          isCoveredByExternalDirSessionGrants(p, sessionGrants),
      ));

  if (hasOutsidePaths) {
    const extAction = policy.capabilities.external_directory || "ask";
    if (extAction === "deny") {
      return {
        action: "deny",
        capability: "external_directory",
        reason: "目标路径不在已授权目录白名单内（external_directory = deny）",
        grantKey: `${input.source}:external_directory`,
        targetPaths,
      };
    }
    if (extAction === "ask") {
      const uniqueOutsideDirs = Array.from(
        new Set(outsidePaths.map(resolvePathParentDirForGrant).filter(Boolean)),
      );
      const singleOutsideDir = uniqueOutsideDirs.length === 1 ? uniqueOutsideDirs[0] : null;
      return {
        action: "ask",
        capability: "external_directory",
        reason: singleOutsideDir
          ? `目标路径不在已授权目录白名单内（${singleOutsideDir}），需要人工确认`
          : "目标路径涉及多个未授权外部目录，需逐次人工确认",
        grantKey: singleOutsideDir
          ? makeExternalDirGrantKey(singleOutsideDir)
          : `${input.source}:external_directory:multi`,
        targetPaths,
        ...(singleOutsideDir ? {} : { rememberable: false }),
      };
    }
  }

  // 5. Session-level grant (user already clicked "本会话同类放行" for this tool within allowed boundaries)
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
