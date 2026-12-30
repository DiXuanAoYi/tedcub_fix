import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { defaultProtectedHostVault } from "@chat-sop/harness-pi";
import { computeLineDiff, type DiffLineItem } from "./diagnostics-export.js";

const execFileAsync = promisify(execFile);

export interface GitFileChange {
  path: string;
  indexStatus: string;
  workTreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  sensitive: boolean;
}

export interface GitStatusSnapshot {
  gitAvailable: boolean;
  dir: string;
  isRepo: boolean;
  repoRoot: string | null;
  branch: string;
  branches: string[];
  remoteUrl: string;
  ahead: number;
  behind: number;
  files: GitFileChange[];
  stagedSensitiveFiles: string[];
  recentCommits: Array<{ hash: string; subject: string; date: string }>;
  error?: string;
}

const SENSITIVE_FILE_RE =
  /(?:^|\/)(?:\.env(?:\..+)?|id_rsa(?:\.pub)?|id_ed25519(?:\.pub)?|.*\.pem|.*\.key|.*\.p12|.*secret.*\.json|.*credentials.*\.json|tedcub-llm-config\.json|tedcub-asr-config\.json)$/i;

export function isSensitiveGitPath(filePath: string): boolean {
  const norm = filePath.replace(/\\/g, "/").trim();
  if (/\.env\.example$/i.test(norm) || /\.env\.sample$/i.test(norm)) return false;
  if (SENSITIVE_FILE_RE.test(norm)) return true;
  const vaultCheck = defaultProtectedHostVault.checkPath(norm, "read");
  return !vaultCheck.allowed && (vaultCheck.domain === "secrets_keys" || vaultCheck.domain === "package_creds" || vaultCheck.domain === "shell_git_ssh");
}

async function runGit(cwd: string, args: string[], timeoutMs = 25_000): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
}

export async function getGitStatus(targetDir: string): Promise<GitStatusSnapshot> {
  if (!targetDir || isUncOrDevicePath(targetDir)) {
    return {
      gitAvailable: true,
      dir: targetDir || "",
      isRepo: false,
      repoRoot: null,
      branch: "",
      branches: [],
      remoteUrl: "",
      ahead: 0,
      behind: 0,
      files: [],
      stagedSensitiveFiles: [],
      recentCommits: [],
      error: "安全策略拒绝 UNC 或设备路径",
    };
  }
  const dir = path.resolve(targetDir);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return {
      gitAvailable: true,
      dir,
      isRepo: false,
      repoRoot: null,
      branch: "",
      branches: [],
      remoteUrl: "",
      ahead: 0,
      behind: 0,
      files: [],
      stagedSensitiveFiles: [],
      recentCommits: [],
      error: `目录不存在：${dir}`,
    };
  }

  try {
    await runGit(dir, ["--version"], 4000);
  } catch {
    return {
      gitAvailable: false,
      dir,
      isRepo: false,
      repoRoot: null,
      branch: "",
      branches: [],
      remoteUrl: "",
      ahead: 0,
      behind: 0,
      files: [],
      stagedSensitiveFiles: [],
      recentCommits: [],
      error: "本机未检测到 git 命令行工具，请先安装 Git。",
    };
  }

  let repoRoot: string | null = null;
  try {
    const top = await runGit(dir, ["rev-parse", "--show-toplevel"], 5000);
    repoRoot = top.stdout.trim() || null;
  } catch {
    return {
      gitAvailable: true,
      dir,
      isRepo: false,
      repoRoot: null,
      branch: "",
      branches: [],
      remoteUrl: "",
      ahead: 0,
      behind: 0,
      files: [],
      stagedSensitiveFiles: [],
      recentCommits: [],
    };
  }

  const workRoot = repoRoot || dir;
  let branch = "main";
  let ahead = 0;
  let behind = 0;
  const files: GitFileChange[] = [];

  try {
    const st = await runGit(workRoot, ["status", "--porcelain=v1", "-b"], 10_000);
    const lines = st.stdout.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      if (line.startsWith("## ")) {
        const header = line.slice(3).trim();
        const noCommits = /^No commits yet on (.+)$/i.exec(header);
        if (noCommits) {
          branch = noCommits[1].trim();
        } else {
          const dotIdx = header.indexOf("...");
          branch = (dotIdx >= 0 ? header.slice(0, dotIdx) : header.split(" ")[0]).trim() || "HEAD";
        }
        const aheadM = /ahead (\d+)/i.exec(header);
        const behindM = /behind (\d+)/i.exec(header);
        if (aheadM) ahead = Number(aheadM[1]);
        if (behindM) behind = Number(behindM[1]);
        continue;
      }
      if (line.length < 4) continue;
      const x = line[0];
      const y = line[1];
      let filePath = line.slice(3).trim();
      if (filePath.includes(" -> ")) {
        filePath = filePath.split(" -> ").pop()!.trim();
      }
      filePath = filePath.replace(/^"|"$/g, "");
      const untracked = x === "?" && y === "?";
      const staged = !untracked && x !== " ";
      const unstaged = untracked || y !== " ";
      files.push({
        path: filePath,
        indexStatus: x,
        workTreeStatus: y,
        staged,
        unstaged,
        untracked,
        sensitive: isSensitiveGitPath(filePath),
      });
    }
  } catch {
    // ignore
  }

  let branches: string[] = [];
  try {
    const br = await runGit(workRoot, ["branch", "--format=%(refname:short)"], 5000);
    branches = br.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (branch && !branches.includes(branch)) branches.unshift(branch);
  } catch {
    if (branch) branches = [branch];
  }

  let remoteUrl = "";
  try {
    const rem = await runGit(workRoot, ["remote", "get-url", "origin"], 4000);
    remoteUrl = rem.stdout.trim();
  } catch {
    // no origin remote yet
  }

  let recentCommits: Array<{ hash: string; subject: string; date: string }> = [];
  try {
    const log = await runGit(workRoot, ["log", "-n", "6", "--pretty=format:%h\t%s\t%cr"], 5000);
    recentCommits = log.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        const [hash = "", subject = "", date = ""] = l.split("\t");
        return { hash, subject, date };
      });
  } catch {
    // empty repo without commits
  }

  return {
    gitAvailable: true,
    dir,
    isRepo: true,
    repoRoot: workRoot,
    branch,
    branches,
    remoteUrl,
    ahead,
    behind,
    files,
    stagedSensitiveFiles: files.filter((f) => f.staged && f.sensitive).map((f) => f.path),
    recentCommits,
  };
}

const DEFAULT_GITIGNORE = `# Dependencies & build outputs
node_modules/
dist/
build/
.venv/
__pycache__/

# Secrets & local env
.env
.env.local
.env.*.local
*.pem
*.key

# OS files
.DS_Store
Thumbs.db
`;

import { isSensitiveSecretPath, isUncOrDevicePath } from "./lan-access.js";

const MAX_GIT_DIFF_FILE_BYTES = 2 * 1024 * 1024;

function validateGitRemoteUrl(raw: string): string {
  const clean = raw.trim();
  if (!clean) throw new Error("请输入有效的 Git 仓库地址（HTTPS 或 SSH）");
  if (clean.startsWith("-") || /[\r\n\0]/.test(clean)) {
    throw new Error("远程仓库地址包含非法前导符或控制字符");
  }
  const isHttps = /^https?:\/\/[^\s]+$/i.test(clean);
  const isSshUrl = /^ssh:\/\/[^\s]+$/i.test(clean);
  const isScpSsh = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^\s]+$/.test(clean);
  if (!isHttps && !isSshUrl && !isScpSsh) {
    throw new Error("仅支持 https://、http://、ssh:// 或 git@host:path 格式的远程仓库地址");
  }
  return clean;
}

function validateGitBranchName(raw: string): string {
  const branch = raw.trim();
  if (
    !branch ||
    branch.startsWith("-") ||
    branch.includes("..") ||
    branch.endsWith(".lock") ||
    !/^[a-zA-Z0-9._/-]+$/.test(branch)
  ) {
    throw new Error("分支名格式不合法（不得以 - 开头或包含 ..，仅允许字母、数字、点、下划线、连字符和斜杠）");
  }
  return branch;
}

function resolveContainedRepoFile(repoDir: string, filePath: string): string {
  if (!filePath || isUncOrDevicePath(filePath) || isUncOrDevicePath(repoDir)) {
    throw new Error("文件路径不合法");
  }
  const realRepo = fs.realpathSync(path.resolve(repoDir));
  const candidate = path.resolve(realRepo, filePath);
  if (!candidate.startsWith(realRepo + path.sep)) {
    throw new Error("文件路径超出当前 Git 仓库范围");
  }
  const relSegments = path.relative(realRepo, candidate).split(/[\\/]+/);
  if (relSegments.some((seg) => seg.toLowerCase() === ".git")) {
    throw new Error("安全策略禁止读取或删除 .git 内部目录");
  }
  if (isSensitiveSecretPath(candidate)) {
    throw new Error("安全策略禁止读取或删除密钥/凭证类敏感文件");
  }
  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (!realTarget.startsWith(realRepo + path.sep) || isSensitiveSecretPath(realTarget)) {
      throw new Error("目标文件（或符号链接指向）超出当前 Git 仓库安全范围");
    }
    const realRelSegments = path.relative(realRepo, realTarget).split(/[\\/]+/);
    if (realRelSegments.some((seg) => seg.toLowerCase() === ".git")) {
      throw new Error("安全策略禁止读取或删除 .git 内部目录");
    }
    return realTarget;
  }
  return candidate;
}

export async function gitInitRepo(
  targetDir: string,
  options?: { branch?: string; remoteUrl?: string; createGitignore?: boolean },
): Promise<{ ok: boolean; message: string; status: GitStatusSnapshot }> {
  if (isUncOrDevicePath(targetDir)) throw new Error("安全策略拒绝 UNC 或设备路径");
  const dir = path.resolve(targetDir);
  if (isSensitiveSecretPath(dir)) throw new Error("安全策略禁止在敏感目录初始化 Git 仓库");
  fs.mkdirSync(dir, { recursive: true });
  const rawBranch = (options?.branch || "main").trim().replace(/[^a-zA-Z0-9._/-]/g, "").replace(/^-+/, "") || "main";
  const branch = validateGitBranchName(rawBranch);

  try {
    await runGit(dir, ["init", "-b", branch], 10_000);
  } catch {
    await runGit(dir, ["init"], 10_000);
    try {
      await runGit(dir, ["checkout", "-B", branch], 5000);
    } catch {
      // ignore
    }
  }

  if (options?.createGitignore !== false) {
    const giPath = path.join(dir, ".gitignore");
    if (!fs.existsSync(giPath)) {
      fs.writeFileSync(giPath, DEFAULT_GITIGNORE, "utf8");
    }
  }

  const remoteUrlRaw = (options?.remoteUrl || "").trim();
  if (remoteUrlRaw) {
    const remoteUrl = validateGitRemoteUrl(remoteUrlRaw);
    try {
      await runGit(dir, ["remote", "set-url", "--", "origin", remoteUrl], 5000);
    } catch {
      await runGit(dir, ["remote", "add", "--", "origin", remoteUrl], 5000);
    }
  }

  const status = await getGitStatus(dir);
  return {
    ok: true,
    message: remoteUrlRaw
      ? `已初始化 Git 仓库（分支 ${branch}）并绑定远程 origin`
      : `已初始化 Git 仓库（分支 ${branch}）`,
    status,
  };
}

export async function gitSetRemote(
  targetDir: string,
  remoteUrl: string,
): Promise<{ ok: boolean; message: string; status: GitStatusSnapshot }> {
  if (isUncOrDevicePath(targetDir)) throw new Error("安全策略拒绝 UNC 或设备路径");
  const dir = path.resolve(targetDir);
  const clean = validateGitRemoteUrl(remoteUrl);
  try {
    await runGit(dir, ["remote", "set-url", "--", "origin", clean], 5000);
  } catch {
    await runGit(dir, ["remote", "add", "--", "origin", clean], 5000);
  }
  return { ok: true, message: `已更新远程仓库 origin：${clean}`, status: await getGitStatus(dir) };
}

export async function gitSwitchBranch(
  targetDir: string,
  params: { branch: string; create?: boolean },
): Promise<{ ok: boolean; message: string; status: GitStatusSnapshot }> {
  const dir = path.resolve(targetDir);
  const branch = validateGitBranchName(params.branch);
  if (params.create) {
    await runGit(dir, ["checkout", "-b", branch, "--"], 10_000);
  } else {
    await runGit(dir, ["checkout", branch, "--"], 10_000);
  }
  return {
    ok: true,
    message: params.create ? `已创建并切换至新分支 ${branch}` : `已切换至分支 ${branch}`,
    status: await getGitStatus(dir),
  };
}

export async function gitStageFiles(targetDir: string, files: string[] | "all"): Promise<GitStatusSnapshot> {
  const dir = path.resolve(targetDir);
  if (files === "all") {
    await runGit(dir, ["add", "-A"], 10_000);
  } else if (files.length > 0) {
    await runGit(dir, ["add", "--", ...files], 10_000);
  }
  return getGitStatus(dir);
}

export async function gitUnstageFiles(targetDir: string, files: string[] | "all"): Promise<GitStatusSnapshot> {
  const dir = path.resolve(targetDir);
  try {
    if (files === "all") {
      await runGit(dir, ["reset", "HEAD"], 10_000);
    } else if (files.length > 0) {
      await runGit(dir, ["reset", "HEAD", "--", ...files], 10_000);
    }
  } catch {
    if (files === "all") {
      await runGit(dir, ["rm", "-r", "--cached", "."], 10_000).catch(() => {});
    } else if (files.length > 0) {
      await runGit(dir, ["rm", "--cached", "--", ...files], 10_000).catch(() => {});
    }
  }
  return getGitStatus(dir);
}

export async function gitDiscardFile(targetDir: string, filePath: string, untracked?: boolean): Promise<GitStatusSnapshot> {
  const dir = path.resolve(targetDir);
  // Verify targetDir is a real git repository before allowing destructive discard/delete
  const status = await getGitStatus(dir);
  if (!status.isRepo) {
    throw new Error("目标目录不是有效的 Git 仓库，已拒绝丢弃/删除操作");
  }
  const safeAbs = resolveContainedRepoFile(dir, filePath);
  if (untracked) {
    if (fs.existsSync(safeAbs)) {
      fs.rmSync(safeAbs, { recursive: true, force: true });
    }
  } else {
    await runGit(dir, ["checkout", "--", filePath], 10_000);
  }
  return getGitStatus(dir);
}

export async function gitGetFileDiff(
  targetDir: string,
  filePath: string,
  staged = false,
): Promise<{ path: string; added: number; removed: number; lines: DiffLineItem[] }> {
  if (isUncOrDevicePath(targetDir)) {
    throw new Error("安全策略拒绝 UNC 或设备路径");
  }
  const dir = path.resolve(targetDir);
  const status = await getGitStatus(dir);
  if (!status.isRepo) {
    throw new Error("目标目录不是有效的 Git 仓库，已拒绝读取 Diff");
  }
  const safeAbs = resolveContainedRepoFile(dir, filePath);
  let beforeText = "";
  let afterText = "";

  try {
    const rev = staged ? `HEAD:${filePath}` : `:${filePath}`;
    const res = await runGit(dir, ["show", rev], 6000);
    beforeText = res.stdout.slice(0, MAX_GIT_DIFF_FILE_BYTES);
  } catch {
    beforeText = "";
  }

  if (staged) {
    try {
      const res = await runGit(dir, ["show", `:${filePath}`], 6000);
      afterText = res.stdout.slice(0, MAX_GIT_DIFF_FILE_BYTES);
    } catch {
      afterText = "";
    }
  } else {
    if (fs.existsSync(safeAbs) && fs.statSync(safeAbs).isFile()) {
      const st = fs.statSync(safeAbs);
      if (st.size > MAX_GIT_DIFF_FILE_BYTES) {
        throw new Error("文件过大，超出 Diff 上限（2MB）");
      }
      afterText = fs.readFileSync(safeAbs, "utf8");
    }
  }

  const diff = computeLineDiff(beforeText, afterText);
  return { path: filePath, ...diff };
}

export interface GitWorktreeDiffResult {
  ok: boolean;
  isRepo: boolean;
  branch: string;
  /** Unified diff text (tracked changes vs HEAD, staged + unstaged), possibly truncated. */
  diff: string;
  truncated: boolean;
  changedFiles: number;
  untracked: string[];
  error?: string;
}

/**
 * Whole-worktree unified diff for the composer `@git diff` context reference.
 * Tries `git diff HEAD` (staged + unstaged vs last commit); falls back to worktree + index diffs
 * when the repo has no commits yet. Untracked files are returned as a name list (never inlined).
 */
export async function gitGetWorktreeDiff(
  targetDir: string,
  maxChars = 30000,
): Promise<GitWorktreeDiffResult> {
  const dir = path.resolve(targetDir);
  const status = await getGitStatus(dir);
  if (!status.isRepo) {
    return {
      ok: false,
      isRepo: false,
      branch: status.branch || "",
      diff: "",
      truncated: false,
      changedFiles: 0,
      untracked: [],
      error: status.error || "当前目录不是 git 仓库",
    };
  }
  let diff = "";
  try {
    const head = await runGit(dir, ["-c", "core.quotepath=false", "diff", "HEAD", "--no-color"], 15000);
    diff = head.stdout;
  } catch {
    try {
      const wt = await runGit(dir, ["-c", "core.quotepath=false", "diff", "--no-color"], 15000);
      let staged = "";
      try {
        staged = (await runGit(dir, ["-c", "core.quotepath=false", "diff", "--cached", "--no-color"], 15000)).stdout;
      } catch {
        staged = "";
      }
      diff = `${staged}${wt.stdout}`;
    } catch {
      diff = "";
    }
  }
  const untracked = status.files.filter((f) => f.untracked).map((f) => f.path);
  let truncated = false;
  if (diff.length > maxChars) {
    diff = `${diff.slice(0, maxChars)}\n…（diff 过长，已截断，仅保留前 ${maxChars} 个字符）`;
    truncated = true;
  }
  return {
    ok: true,
    isRepo: true,
    branch: status.branch,
    diff,
    truncated,
    changedFiles: status.files.length,
    untracked,
  };
}

export async function gitSuggestCommitMessage(targetDir: string): Promise<string> {
  const status = await getGitStatus(targetDir);
  const activeFiles = status.files.filter((f) => f.staged);
  const list = activeFiles.length > 0 ? activeFiles : status.files;
  if (list.length === 0) return "chore: update workspace";

  const hasTests = list.some((f) => /\.test\.|__tests__|spec\./i.test(f.path));
  const hasDocs = list.every((f) => /\.md$|README|CHANGELOG|docs\//i.test(f.path));
  const hasFix = list.some((f) => /fix|bug|patch|error/i.test(f.path));
  const hasNew = list.some((f) => f.untracked || f.indexStatus === "A");

  const prefix = hasDocs ? "docs" : hasTests && list.length <= 2 ? "test" : hasFix ? "fix" : hasNew ? "feat" : "chore";
  const names = list.slice(0, 3).map((f) => path.basename(f.path));
  const suffix = list.length > 3 ? ` 等 ${list.length} 个文件` : "";
  return `${prefix}: 更新 ${names.join(", ")}${suffix}`;
}

export async function gitCommit(
  targetDir: string,
  params: { message: string; confirmSecrets?: boolean },
): Promise<{ ok: boolean; needsSecretConfirm?: boolean; sensitiveFiles?: string[]; output?: string; status: GitStatusSnapshot }> {
  const dir = path.resolve(targetDir);
  const msg = params.message.trim();
  if (!msg) throw new Error("请输入 Commit 提交说明");

  const status = await getGitStatus(dir);
  const staged = status.files.filter((f) => f.staged);
  if (staged.length === 0) {
    throw new Error("当前没有已暂存（Staged）的文件，请先勾选暂存要提交的改动");
  }
  if (status.stagedSensitiveFiles.length > 0 && !params.confirmSecrets) {
    return {
      ok: false,
      needsSecretConfirm: true,
      sensitiveFiles: status.stagedSensitiveFiles,
      status,
    };
  }
  const { stdout, stderr } = await runGit(dir, ["commit", "-m", msg], 20_000);
  return {
    ok: true,
    output: (stdout || stderr).trim(),
    status: await getGitStatus(dir),
  };
}

export async function gitPull(targetDir: string): Promise<{ ok: boolean; output: string; status: GitStatusSnapshot }> {
  const dir = path.resolve(targetDir);
  const { stdout, stderr } = await runGit(dir, ["pull", "--rebase"], 45_000);
  return {
    ok: true,
    output: (stdout || stderr || "已同步最新代码").trim(),
    status: await getGitStatus(dir),
  };
}

export async function gitPush(targetDir: string): Promise<{ ok: boolean; output: string; status: GitStatusSnapshot }> {
  const dir = path.resolve(targetDir);
  const status = await getGitStatus(dir);
  if (!status.remoteUrl) {
    throw new Error("当前仓库尚未配置远程 GitHub 地址（origin），请先填写并保存 Remote URL");
  }
  const args = status.branch ? ["push", "-u", "origin", status.branch] : ["push"];
  const { stdout, stderr } = await runGit(dir, args, 60_000);
  return {
    ok: true,
    output: (stdout || stderr || `已推送至 origin/${status.branch}`).trim(),
    status: await getGitStatus(dir),
  };
}

// ==================== NS-2: Time-Travel Workspace Checkpoints ====================
const CHECKPOINT_REF_PREFIX = "refs/tedcub/checkpoints/";
const SAFE_CHECKPOINT_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

export interface GitCheckpointEntry {
  id: string;
  ref: string;
  hash: string;
  createdAt: string;
  label: string;
}

export async function gitCreateCheckpoint(
  targetDir: string,
  label?: string,
): Promise<GitCheckpointEntry> {
  const dir = path.resolve(targetDir);
  const cleanLabel = (label || "checkpoint")
    .trim()
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "checkpoint";
  const ts = Date.now();
  const id = `cp-${ts}-${cleanLabel.replace(/[^\w-]+/g, "").slice(0, 20) || "snap"}`;
  const ref = `${CHECKPOINT_REF_PREFIX}${id}`;

  // `git stash create` snapshots tracked dirty state without touching working tree, index, or stash stack.
  let hash = "";
  try {
    const stashRes = await runGit(dir, ["stash", "create", `tedcub:${cleanLabel}`], 15_000);
    hash = stashRes.stdout.trim();
  } catch {
    hash = "";
  }
  if (!hash) {
    const headRes = await runGit(dir, ["rev-parse", "HEAD"], 10_000);
    hash = headRes.stdout.trim();
  }
  if (!hash) throw new Error("当前仓库尚无提交，无法创建快照");
  await runGit(dir, ["update-ref", ref, hash], 10_000);
  return {
    id,
    ref,
    hash,
    createdAt: new Date(ts).toISOString(),
    label: (label || cleanLabel).trim().slice(0, 80),
  };
}

export async function gitListCheckpoints(targetDir: string): Promise<GitCheckpointEntry[]> {
  const dir = path.resolve(targetDir);
  const { stdout } = await runGit(
    dir,
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname)\t%(objectname:short)\t%(committerdate:iso-strict)\t%(subject)", CHECKPOINT_REF_PREFIX],
    10_000,
  );
  const out: GitCheckpointEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, hash, createdAt, subject] = line.split("\t");
    if (!ref || !ref.startsWith(CHECKPOINT_REF_PREFIX)) continue;
    const id = ref.slice(CHECKPOINT_REF_PREFIX.length);
    out.push({
      id,
      ref,
      hash: hash || "",
      createdAt: createdAt || "",
      label: (subject || id).slice(0, 80),
    });
  }
  return out;
}

export async function gitDiffCheckpoint(targetDir: string, checkpointId: string): Promise<{ diff: string }> {
  if (!SAFE_CHECKPOINT_ID_RE.test(checkpointId)) {
    throw new Error("非法的 checkpointId");
  }
  const dir = path.resolve(targetDir);
  const ref = `${CHECKPOINT_REF_PREFIX}${checkpointId}`;
  const { stdout } = await runGit(dir, ["diff", ref], 15_000);
  return { diff: stdout.slice(0, 200_000) };
}

export async function gitRestoreCheckpoint(
  targetDir: string,
  checkpointId: string,
): Promise<{ ok: true; restoredId: string; safetyCheckpoint: GitCheckpointEntry; status: GitStatusSnapshot }> {
  if (!SAFE_CHECKPOINT_ID_RE.test(checkpointId)) {
    throw new Error("非法的 checkpointId");
  }
  const dir = path.resolve(targetDir);
  const ref = `${CHECKPOINT_REF_PREFIX}${checkpointId}`;
  // Verify target ref exists before mutating working tree
  await runGit(dir, ["rev-parse", "--verify", ref], 10_000);
  // Always take a pre-restore safety snapshot so time-travel is itself reversible
  const safetyCheckpoint = await gitCreateCheckpoint(dir, "pre-restore");
  await runGit(dir, ["checkout", ref, "--", "."], 20_000);
  return {
    ok: true,
    restoredId: checkpointId,
    safetyCheckpoint,
    status: await getGitStatus(dir),
  };
}
