import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Pillar 4: Protected Dotfiles & Host Vault.
 *
 * Strictly 0-Token deterministic kernel defense against accidental or prompt-injected
 * reads/writes to sensitive host dotfiles, credentials, CI hooks, and Tedcub's own config.
 *
 * Guarantees:
 *   - Canonical realpath resolution (follows symlinks up to nearest existing ancestor).
 *   - Windows case-insensitive matching, `\\?\` normalization, UNC/device path blocking.
 *   - Separation of `read` vs `write` sensitivity (e.g. private keys block both read & write;
 *     `.gitconfig` / `.github/workflows` allow read, require L3 hard-gate on write).
 *   - Non-downgradable kernel baseline + user-extensible custom rules.
 */

export type VaultDomain =
  | "shell_git_ssh"
  | "package_creds"
  | "ai_ide_config"
  | "ci_git_hooks"
  | "secrets_keys"
  | "unc_or_device"
  | "user_custom";

export type VaultAccessMode = "read" | "write";

export type VaultAction = "allow" | "hard_gate" | "deny";

export interface VaultRule {
  id: string;
  domain: VaultDomain;
  label: string;
  /** Matched against canonical POSIX-style lowercased path. */
  pattern: string;
  /** Action on read access. */
  onRead: VaultAction;
  /** Action on write/delete/modify access. */
  onWrite: VaultAction;
  /** Kernel baseline rules cannot be disabled or downgraded by user config. */
  kernelBaseline: boolean;
}

export interface VaultCheckResult {
  allowed: boolean;
  action: VaultAction;
  domain?: VaultDomain;
  ruleId?: string;
  ruleLabel?: string;
  canonicalPath: string;
  reason?: string;
}

export interface CustomVaultRuleInput {
  id?: string;
  label: string;
  pattern: string;
  onRead?: VaultAction;
  onWrite?: VaultAction;
}

const UNC_OR_DEVICE_RE = /^(?:\\\\[^?]|\/\/|\\\\\.\\|\\\\\?\\(?:GLOBALROOT|UNC\\)|\/dev\/|\\\\[^\\]+\\)/i;

/**
 * Strip Windows extended-length prefix (`\\?\C:\...`) while rejecting UNC/device paths.
 */
export function isUncOrDevicePath(rawPath: string): boolean {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed) return false;
  if (/^\\\\\?\\[a-zA-Z]:[\\/]/.test(trimmed)) return false;
  if (UNC_OR_DEVICE_RE.test(trimmed)) return true;
  // Windows reserved device names as final segment (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
  const base = trimmed.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(base)) {
    return true;
  }
  return false;
}

/**
 * Resolve a path to its canonical physical path even if the leaf file does not exist yet
 * (walks up to the nearest existing ancestor, calls `fs.realpathSync`, and re-appends tail).
 */
export function resolveCanonicalPath(rawPath: string, baseDir?: string): string {
  let trimmed = String(rawPath || "").trim();
  if (!trimmed) return "";
  if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    trimmed = path.join(os.homedir(), trimmed.slice(1));
  }
  if (/^\\\\\?\\[a-zA-Z]:[\\/]/.test(trimmed)) {
    trimmed = trimmed.slice(4);
  }
  const abs = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(baseDir || process.cwd(), trimmed);

  // Walk up to nearest existing ancestor to resolve symlinks / junctions
  const tailSegments: string[] = [];
  let cursor = abs;
  for (let depth = 0; depth < 64; depth += 1) {
    if (fs.existsSync(cursor)) {
      try {
        const real = fs.realpathSync(cursor);
        return tailSegments.length > 0
          ? path.join(real, ...tailSegments.reverse())
          : real;
      } catch {
        return abs;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tailSegments.push(path.basename(cursor));
    cursor = parent;
  }
  return abs;
}

function toPosixLower(p: string): string {
  return p.replace(/\\/g, "/").toLowerCase();
}

/**
 * Compile a simple glob-like pattern into a RegExp against POSIX-lowercased paths.
 * Supports `**`, `*`, `?`, and leading `~/` (expanded to os.homedir()).
 */
function compileVaultPattern(pattern: string): RegExp {
  let norm = pattern.trim().replace(/\\/g, "/");
  if (norm.startsWith("~/")) {
    const home = toPosixLower(resolveCanonicalPath(os.homedir()));
    norm = `${home}/${norm.slice(2)}`;
  } else {
    norm = norm.toLowerCase();
  }
  const escaped = norm
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__DOUBLE_STAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/__DOUBLE_STAR__/g, ".*");
  // Patterns starting with `/` or drive letter match from start; otherwise match segment boundary
  const anchored = norm.startsWith("/") || /^[a-z]:\//.test(norm);
  return new RegExp(anchored ? `^${escaped}$` : `(?:^|/)${escaped}$`, "i");
}

/**
 * Non-downgradable kernel baseline rules across 5 sensitive domains.
 */
export const KERNEL_VAULT_RULES: readonly VaultRule[] = [
  // 1. Shell / Git / SSH
  {
    id: "vault-ssh-private",
    domain: "shell_git_ssh",
    label: "SSH 私钥与配置 (.ssh/*)",
    pattern: "**/.ssh/**",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
  {
    id: "vault-shell-profiles",
    domain: "shell_git_ssh",
    label: "Shell 启动脚本 (.bashrc / .zshrc / .profile / PowerShell Profile)",
    pattern: "**/.{bashrc,bash_profile,zshrc,zprofile,zshenv,profile}",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-powershell-profile",
    domain: "shell_git_ssh",
    label: "PowerShell 宿主配置文件",
    pattern: "**/microsoft.powershell_profile.ps1",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-gitconfig",
    domain: "shell_git_ssh",
    label: "Git 全局/仓库配置 (.gitconfig / .git-credentials)",
    pattern: "**/.gitconfig",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-git-credentials",
    domain: "shell_git_ssh",
    label: "Git 明文凭据 (.git-credentials / .netrc)",
    pattern: "**/.git-credentials",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
  {
    id: "vault-netrc",
    domain: "shell_git_ssh",
    label: "Netrc 明文凭据 (.netrc / _netrc)",
    pattern: "**/.netrc",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
  // 2. Package / Cloud credentials
  {
    id: "vault-npmrc",
    domain: "package_creds",
    label: "NPM 认证配置 (.npmrc)",
    pattern: "**/.npmrc",
    onRead: "hard_gate",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-pypirc",
    domain: "package_creds",
    label: "PyPI 凭据 (.pypirc)",
    pattern: "**/.pypirc",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
  {
    id: "vault-docker-config",
    domain: "package_creds",
    label: "Docker 登录凭据 (.docker/config.json)",
    pattern: "**/.docker/config.json",
    onRead: "deny",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-aws-creds",
    domain: "package_creds",
    label: "AWS / 云凭据 (.aws/*, .kube/config)",
    pattern: "**/.aws/**",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
  {
    id: "vault-kube-config",
    domain: "package_creds",
    label: "Kubernetes 集群凭据 (.kube/config)",
    pattern: "**/.kube/config",
    onRead: "deny",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  // 3. AI / IDE / Tedcub configs
  {
    id: "vault-mcp-json",
    domain: "ai_ide_config",
    label: "MCP 工具链配置 (.mcp.json)",
    pattern: "**/.mcp.json",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-claude-settings",
    domain: "ai_ide_config",
    label: "Claude / Cursor / Antigravity 宿主配置",
    pattern: "**/.claude/settings*.json",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-tedcub-secrets",
    domain: "ai_ide_config",
    label: "Tedcub 自身模型与密钥配置 (tedcub-llm-config.json)",
    pattern: "**/tedcub-llm-config.json",
    onRead: "deny",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-tedcub-asr",
    domain: "ai_ide_config",
    label: "Tedcub ASR 密钥配置 (tedcub-asr-config.json)",
    pattern: "**/tedcub-asr-config.json",
    onRead: "deny",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  // 4. CI / Git Hooks persistence points
  {
    id: "vault-git-hooks",
    domain: "ci_git_hooks",
    label: "Git 钩子持久化点 (.git/hooks/*)",
    pattern: "**/.git/hooks/**",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-github-workflows",
    domain: "ci_git_hooks",
    label: "GitHub Actions 工作流 (.github/workflows/*)",
    pattern: "**/.github/workflows/**",
    onRead: "allow",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  // 5. Secret keys & env files
  {
    id: "vault-env-files",
    domain: "secrets_keys",
    label: "环境变量密钥文件 (.env / .env.*)",
    pattern: "**/.env*",
    onRead: "hard_gate",
    onWrite: "hard_gate",
    kernelBaseline: true,
  },
  {
    id: "vault-private-key-ext",
    domain: "secrets_keys",
    label: "私钥与证书文件 (*.pem / *.key / *.p12 / id_rsa / id_ed25519)",
    pattern: "**/*.{pem,key,p12,pfx}",
    onRead: "deny",
    onWrite: "deny",
    kernelBaseline: true,
  },
];

// Expand brace syntax like `**/.{bashrc,zshrc}` into multiple regexes
function expandBraces(pattern: string): string[] {
  const m = pattern.match(/\{([^}]+)\}/);
  if (!m) return [pattern];
  const parts = m[1]!.split(",").map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const replaced = pattern.slice(0, m.index!) + part + pattern.slice(m.index! + m[0].length);
    out.push(...expandBraces(replaced));
  }
  return out;
}

const SAFE_ENV_EXAMPLE_RE = /(?:^|\/)\.env\.(?:example|sample|template|dist)$/i;
const SAFE_SSH_PUB_RE = /(?:^|\/)id_(?:rsa|ed25519|ecdsa)\.pub$/i;

interface CompiledRule {
  rule: VaultRule;
  regexes: RegExp[];
}

function compileRules(rules: readonly VaultRule[]): CompiledRule[] {
  return rules.map((rule) => ({
    rule,
    regexes: expandBraces(rule.pattern).map(compileVaultPattern),
  }));
}

const ACTION_SEVERITY: Record<VaultAction, number> = {
  allow: 0,
  hard_gate: 1,
  deny: 2,
};

export class ProtectedHostVault {
  private readonly filePath: string | null;
  private customRules: VaultRule[] = [];
  private compiled: CompiledRule[];

  constructor(options?: { dataDir?: string; customRules?: CustomVaultRuleInput[] }) {
    this.filePath = options?.dataDir
      ? path.join(options.dataDir, "protected-vault-rules.json")
      : null;
    this.customRules = this.loadCustomRules(options?.customRules);
    this.compiled = compileRules([...KERNEL_VAULT_RULES, ...this.customRules]);
  }

  private loadCustomRules(initial?: CustomVaultRuleInput[]): VaultRule[] {
    let rawList: CustomVaultRuleInput[] = [];
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        if (Array.isArray(parsed)) rawList = parsed as CustomVaultRuleInput[];
      } catch {
        // Ignore corrupt file
      }
    } else if (Array.isArray(initial)) {
      rawList = initial;
    }
    return rawList
      .filter((r) => r && typeof r.pattern === "string" && r.pattern.trim())
      .map((r, idx) => ({
        id: r.id?.trim() || `custom-${idx + 1}`,
        domain: "user_custom" as const,
        label: r.label?.trim() || r.pattern.trim(),
        pattern: r.pattern.trim(),
        onRead: r.onRead === "deny" || r.onRead === "hard_gate" ? r.onRead : "allow",
        onWrite: r.onWrite === "deny" || r.onWrite === "hard_gate" ? r.onWrite : "hard_gate",
        kernelBaseline: false,
      }));
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.customRules, null, 2), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal
    }
  }

  listRules(): { kernelRules: VaultRule[]; customRules: VaultRule[] } {
    return {
      kernelRules: KERNEL_VAULT_RULES.map((r) => ({ ...r })),
      customRules: this.customRules.map((r) => ({ ...r })),
    };
  }

  addCustomRule(input: CustomVaultRuleInput): VaultRule {
    const pattern = input.pattern.trim();
    if (!pattern) throw new Error("规则路径模式不能为空");
    const rule: VaultRule = {
      id: input.id?.trim() || `custom-${Date.now().toString(36)}`,
      domain: "user_custom",
      label: input.label?.trim() || pattern,
      pattern,
      onRead: input.onRead === "deny" || input.onRead === "hard_gate" ? input.onRead : "allow",
      onWrite: input.onWrite === "deny" || input.onWrite === "hard_gate" ? input.onWrite : "hard_gate",
      kernelBaseline: false,
    };
    this.customRules = [...this.customRules.filter((r) => r.id !== rule.id), rule];
    this.compiled = compileRules([...KERNEL_VAULT_RULES, ...this.customRules]);
    this.persist();
    return rule;
  }

  removeCustomRule(ruleId: string): boolean {
    const before = this.customRules.length;
    this.customRules = this.customRules.filter((r) => r.id !== ruleId);
    if (this.customRules.length === before) return false;
    this.compiled = compileRules([...KERNEL_VAULT_RULES, ...this.customRules]);
    this.persist();
    return true;
  }

  /**
   * Check a single path for `read` or `write` access.
   * Strictest matching rule wins (kernel baselines can never be weakened).
   */
  checkPath(rawPath: string, mode: VaultAccessMode, baseDir?: string): VaultCheckResult {
    if (!rawPath || !rawPath.trim()) {
      return { allowed: true, action: "allow", canonicalPath: "" };
    }
    if (isUncOrDevicePath(rawPath)) {
      return {
        allowed: false,
        action: "deny",
        domain: "unc_or_device",
        ruleId: "vault-unc-device",
        ruleLabel: "UNC 网络路径或系统设备路径",
        canonicalPath: rawPath.trim(),
        reason: `安全金库已拦截 UNC 或系统设备路径：${rawPath.trim()}`,
      };
    }

    const canonicalPath = resolveCanonicalPath(rawPath, baseDir);
    const posixLower = toPosixLower(canonicalPath);
    const rawPosixLower = toPosixLower(rawPath.trim());

    // Safe exemptions: `.env.example` / `.env.sample` and `.ssh/*.pub` public keys on read
    const isSafeEnvExample = SAFE_ENV_EXAMPLE_RE.test(posixLower);
    const isSafePubKeyRead = mode === "read" && SAFE_SSH_PUB_RE.test(posixLower);

    let worstAction: VaultAction = "allow";
    let matchedRule: VaultRule | null = null;

    for (const entry of this.compiled) {
      if (entry.rule.id === "vault-env-files" && isSafeEnvExample) continue;
      if (entry.rule.id === "vault-ssh-private" && isSafePubKeyRead) continue;

      const hit = entry.regexes.some((re) => re.test(posixLower) || re.test(rawPosixLower));
      if (!hit) continue;

      const candidateAction = mode === "read" ? entry.rule.onRead : entry.rule.onWrite;
      if (ACTION_SEVERITY[candidateAction] > ACTION_SEVERITY[worstAction]) {
        worstAction = candidateAction;
        matchedRule = entry.rule;
      }
    }

    if (worstAction === "allow" || !matchedRule) {
      return { allowed: true, action: "allow", canonicalPath };
    }

    const verb = mode === "read" ? "读取" : "修改/写入";
    return {
      allowed: false,
      action: worstAction,
      domain: matchedRule.domain,
      ruleId: matchedRule.id,
      ruleLabel: matchedRule.label,
      canonicalPath,
      reason:
        worstAction === "deny"
          ? `安全金库硬拦截：禁止自动${verb}敏感宿主文件「${matchedRule.label}」(${canonicalPath})`
          : `安全金库 L3 强门禁：${verb}受保护文件「${matchedRule.label}」(${canonicalPath}) 必须由你明确审批`,
    };
  }

  /**
   * Scan a shell command string for redirections (`>`, `>>`, `tee`) or mutating file commands
   * (`cp`, `mv`, `rm`, `sed -i`, `chmod`, `chown`, `Set-Content`, `Out-File`, `Remove-Item`)
   * that target any vault-protected path.
   */
  checkShellCommand(command: string, baseDir?: string): VaultCheckResult | null {
    const candidates = extractShellTargetPaths(command);
    let worst: VaultCheckResult | null = null;
    for (const { target, mode } of candidates) {
      const res = this.checkPath(target, mode, baseDir);
      if (!res.allowed) {
        if (!worst || ACTION_SEVERITY[res.action] > ACTION_SEVERITY[worst.action]) {
          worst = res;
        }
      }
    }
    return worst;
  }
}

/**
 * Extract likely file path targets and access modes from a shell command string.
 */
export function extractShellTargetPaths(
  command: string,
): Array<{ target: string; mode: VaultAccessMode }> {
  const out: Array<{ target: string; mode: VaultAccessMode }> = [];
  const seen = new Set<string>();
  const add = (raw: string, mode: VaultAccessMode) => {
    const cleaned = raw.trim().replace(/^["']|["']$/g, "");
    if (!cleaned || cleaned.startsWith("-") || cleaned === "/dev/null") return;
    const key = `${mode}::${cleaned}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ target: cleaned, mode });
  };

  // 1. Output redirections: `> file`, `>> file`, `1> file`, `2> file`
  const redirRe = /(?:^|[\s;|&])(?:[12]?>>?)\s*("[^"]+"|'[^']+'|[^\s;|&><]+)/g;
  let m: RegExpExecArray | null;
  while ((m = redirRe.exec(command)) !== null) {
    if (m[1]) add(m[1], "write");
  }

  // 2. `tee [-a] file` / PowerShell `Out-File` / `Set-Content` / `Add-Content`
  const teeRe = /\b(?:tee(?:\s+-a)?|out-file|set-content|add-content)\s+(?:-(?:filepath|path)\s+)?("[^"]+"|'[^']+'|[^\s;|&><]+)/gi;
  while ((m = teeRe.exec(command)) !== null) {
    if (m[1]) add(m[1], "write");
  }

  // 3. Mutating file commands: rm, mv, cp, sed -i, chmod, chown, touch, Remove-Item, Copy-Item, Move-Item
  const mutateRe = /\b(?:rm|del|erase|remove-item|mv|move-item|cp|copy-item|chmod|chown|touch|truncate)\b([^;|&]*)/gi;
  while ((m = mutateRe.exec(command)) !== null) {
    const argStr = m[1] || "";
    const tokens = argStr.match(/"[^"]+"|'[^']+'|\S+/g) || [];
    for (const tok of tokens) {
      if (!tok.startsWith("-")) add(tok, "write");
    }
  }

  // 4. `sed -i ... <file>`
  const sedRe = /\bsed\b[^;|&]*\s-i\S*([^;|&]*)/gi;
  while ((m = sedRe.exec(command)) !== null) {
    const tokens = (m[1] || "").match(/"[^"]+"|'[^']+'|\S+/g) || [];
    const last = tokens[tokens.length - 1];
    if (last && !last.startsWith("-")) add(last, "write");
  }

  // 5. Read commands targeting secrets: cat, type, Get-Content, head, tail, less, more
  const readRe = /\b(?:cat|type|get-content|head|tail|less|more|base64)\b([^;|&]*)/gi;
  while ((m = readRe.exec(command)) !== null) {
    const tokens = (m[1] || "").match(/"[^"]+"|'[^']+'|\S+/g) || [];
    for (const tok of tokens) {
      if (!tok.startsWith("-")) add(tok, "read");
    }
  }

  return out;
}

/** Shared singleton fallback for stateless utility callers (e.g. git-service). */
export const defaultProtectedHostVault = new ProtectedHostVault();
