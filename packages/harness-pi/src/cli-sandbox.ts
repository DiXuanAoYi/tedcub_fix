import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CliAccountIsolationMode,
  CliAccountSandboxCheckResult,
  CliAccountSandboxConfig,
  CliContainerRuntime,
  ExternalCliPluginId,
} from "@chat-sop/provider-plugins";

/**
 * OS-User & Container/VM (Claude-Cage style) isolation wrappers for external CLIs.
 *
 * Security invariants:
 * - Never stores plaintext OS passwords; Unix `os-user` relies solely on passwordless `sudo -n -u`.
 * - Strictly validates usernames, images, WSL distros, and network names against safe allowlist regexes.
 * - Never breaks stdio pipes needed by `agy acp` and streaming CLI protocols.
 */

const SAFE_OS_USER_RE = /^[a-zA-Z_][a-zA-Z0-9._-]{0,63}$/;
const SAFE_IMAGE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,127}$/;
const SAFE_DISTRO_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SAFE_NET_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export const DEFAULT_SANDBOX_CONTAINER_IMAGE = "node:22-slim";

export const CLI_PORTABLE_COMMAND_NAME: Record<ExternalCliPluginId, string> = {
  "gemini-cli": "agy",
  "claude-cli": "claude",
  "codebuddy-cli": "codebuddy",
  "codex-cli": "codex",
  "opencode-cli": "opencode",
  "deepseek-harness": "dsh",
};

export interface CliAccountSandboxLaunchSpec {
  isolationMode: CliAccountIsolationMode;
  sandboxConfig: CliAccountSandboxConfig;
  sandboxHomeDir?: string;
}

export function normalizeCliIsolationMode(raw: unknown): CliAccountIsolationMode {
  if (raw === "os-user" || raw === "container") return raw;
  return "dir";
}

export function normalizeCliSandboxConfig(
  mode: CliAccountIsolationMode,
  raw: unknown,
  platform: NodeJS.Platform = process.platform,
): { ok: true; value?: CliAccountSandboxConfig } | { ok: false; error: string } {
  if (mode === "dir") return { ok: true, value: undefined };
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  let osUser: string | undefined;
  if (typeof rec.osUser === "string" && rec.osUser.trim()) {
    const trimmed = rec.osUser.trim();
    if (!SAFE_OS_USER_RE.test(trimmed)) {
      return { ok: false, error: "系统用户名格式无效（仅支持字母/数字/._-，且不能以 - 开头）" };
    }
    osUser = trimmed;
  }

  let containerRuntime: CliContainerRuntime | undefined;
  if (rec.containerRuntime === "docker" || rec.containerRuntime === "podman" || rec.containerRuntime === "wsl") {
    containerRuntime = rec.containerRuntime;
  } else if (mode === "container") {
    containerRuntime = platform === "win32" ? "wsl" : "docker";
  }

  let containerImage: string | undefined;
  if (typeof rec.containerImage === "string" && rec.containerImage.trim()) {
    const trimmed = rec.containerImage.trim();
    if (!SAFE_IMAGE_RE.test(trimmed)) {
      return { ok: false, error: "容器镜像名包含非法字符或以 - 开头" };
    }
    containerImage = trimmed;
  } else if (mode === "container" && containerRuntime !== "wsl") {
    containerImage = DEFAULT_SANDBOX_CONTAINER_IMAGE;
  }

  let wslDistro: string | undefined;
  if (typeof rec.wslDistro === "string" && rec.wslDistro.trim()) {
    const trimmed = rec.wslDistro.trim();
    if (!SAFE_DISTRO_RE.test(trimmed)) {
      return { ok: false, error: "WSL 发行版名称格式无效" };
    }
    wslDistro = trimmed;
  }

  let networkMode: string | undefined;
  if (typeof rec.networkMode === "string" && rec.networkMode.trim()) {
    const trimmed = rec.networkMode.trim();
    if (!SAFE_NET_RE.test(trimmed)) {
      return { ok: false, error: "容器网络模式格式无效" };
    }
    networkMode = trimmed;
  }

  if (mode === "os-user" && !osUser) {
    return { ok: false, error: "启用 OS 多系统用户隔离时必须填写目标系统用户名" };
  }

  const out: CliAccountSandboxConfig = {
    ...(osUser ? { osUser } : {}),
    ...(containerRuntime ? { containerRuntime } : {}),
    ...(containerImage ? { containerImage } : {}),
    ...(wslDistro ? { wslDistro } : {}),
    ...(networkMode ? { networkMode } : {}),
  };
  return { ok: true, value: Object.keys(out).length > 0 ? out : undefined };
}

/** Rewrite localhost/127.0.0.1 proxy hosts so Docker/Podman containers can reach host proxy software cleanly. */
export function rewriteProxyUrlForContainer(proxyUrl: string): string {
  try {
    const parsed = new URL(proxyUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]") {
      parsed.hostname = "host.docker.internal";
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    /* ignore */
  }
  return proxyUrl;
}

/** Translate Windows paths (C:\Users\a\repo) to WSL (/mnt/c/Users/a/repo); passes POSIX paths unchanged. */
export function toWslPath(hostPath: string): string {
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(String(hostPath || "").trim());
  if (!m) return hostPath.replace(/\\/g, "/");
  const drive = m[1].toLowerCase();
  const rest = m[2].replace(/\\/g, "/");
  return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
}

export interface WrapSandboxInput {
  provider: ExternalCliPluginId;
  accountId: string;
  binary: string;
  args: string[];
  /** Explicit extra env vars intended for the isolated CLI process (proxy, NO_COLOR, provider dirs). */
  extraEnv: Record<string, string>;
  /** Full spawn env used when running unwrapped in `dir` mode. */
  baseEnv: NodeJS.ProcessEnv;
  workspaceCwd: string;
  sandbox?: CliAccountSandboxLaunchSpec;
  platform?: NodeJS.Platform;
}

export interface WrappedCliCommand {
  wrapped: boolean;
  sandboxKind: CliAccountIsolationMode | CliContainerRuntime;
  command: string;
  args: string[];
  hostCwd: string;
  env: NodeJS.ProcessEnv;
  containerName?: string;
  cleanupCommand?: { command: string; args: string[] };
}

let containerSeq = 0;
const PROXY_ENV_NAME_SET = new Set(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]);
const PROVIDER_CONFIG_ENV_KEYS = new Set([
  "CLAUDE_CONFIG_DIR",
  "CODEBUDDY_CONFIG_DIR",
  "CODEX_HOME",
  "DSH_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
]);

function mapArgsForContainer(
  args: string[],
  resolvedHostCwd: string,
): { mappedArgs: string[]; extraMounts: Array<{ hostDir: string; containerDir: string }> } {
  const mappedArgs: string[] = [];
  const extraMounts: Array<{ hostDir: string; containerDir: string }> = [];
  const mountByHost = new Map<string, string>();
  const isWin = process.platform === "win32";
  const normCwd = isWin ? resolvedHostCwd.toLowerCase() : resolvedHostCwd;

  const resolveContainerExtraDir = (rawHostDir: string): string => {
    const hostDir = path.resolve(rawHostDir);
    const key = isWin ? hostDir.toLowerCase() : hostDir;
    if (key === normCwd) {
      return "/workspace";
    }
    if (mountByHost.has(key)) {
      return mountByHost.get(key)!;
    }
    const containerDir = `/workspace-extra/dir_${extraMounts.length}`;
    mountByHost.set(key, containerDir);
    extraMounts.push({ hostDir, containerDir });
    return containerDir;
  };

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === "--gemini-dir" || a === "--gemini_dir") && i + 1 < args.length) {
      mappedArgs.push(a, "/home/agent/.gemini");
      i += 1;
      continue;
    }
    if (a.startsWith("--gemini-dir=") || a.startsWith("--gemini_dir=")) {
      const flag = a.slice(0, a.indexOf("="));
      mappedArgs.push(`${flag}=/home/agent/.gemini`);
      continue;
    }
    if (a === "--add-dir" && i + 1 < args.length) {
      mappedArgs.push(a, resolveContainerExtraDir(args[i + 1]));
      i += 1;
      continue;
    }
    if (a.startsWith("--add-dir=")) {
      mappedArgs.push(`--add-dir=${resolveContainerExtraDir(a.slice("--add-dir=".length))}`);
      continue;
    }
    mappedArgs.push(a);
  }
  return { mappedArgs, extraMounts };
}

function mapArgsForWsl(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === "--gemini-dir" || a === "--gemini_dir" || a === "--add-dir") && i + 1 < args.length) {
      out.push(a, toWslPath(args[i + 1]));
      i += 1;
      continue;
    }
    if (a.startsWith("--gemini-dir=") || a.startsWith("--gemini_dir=") || a.startsWith("--add-dir=")) {
      const eq = a.indexOf("=");
      out.push(`${a.slice(0, eq + 1)}${toWslPath(a.slice(eq + 1))}`);
      continue;
    }
    out.push(a);
  }
  return out;
}

function buildContainerScopedProviderEnv(provider: ExternalCliPluginId, extraEnv: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { HOME: "/home/agent" };
  for (const [k, v] of Object.entries(extraEnv)) {
    if (PROXY_ENV_NAME_SET.has(k)) {
      out[k] = rewriteProxyUrlForContainer(v);
    } else if (k === "NO_COLOR" || k === "FORCE_COLOR" || k === "DSH_PERMISSION_MODE" || k === "TEDCUB_ROOM_ID") {
      out[k] = v;
    }
  }
  switch (provider) {
    case "claude-cli":
      out.CLAUDE_CONFIG_DIR = "/home/agent/.claude";
      break;
    case "codebuddy-cli":
      out.CODEBUDDY_CONFIG_DIR = "/home/agent/.codebuddy";
      break;
    case "codex-cli":
      out.CODEX_HOME = "/home/agent/.codex";
      break;
    case "deepseek-harness":
      out.DSH_HOME = "/home/agent/.dsh";
      break;
    case "opencode-cli":
      out.XDG_CONFIG_HOME = "/home/agent/.config";
      out.XDG_DATA_HOME = "/home/agent/.local/share";
      out.XDG_STATE_HOME = "/home/agent/.local/state";
      out.XDG_CACHE_HOME = "/home/agent/.cache";
      break;
    case "gemini-cli":
      break;
  }
  return out;
}

/**
 * Wraps an external CLI invocation into its configured OS-user or Container/WSL2 sandbox.
 * In default `"dir"` mode (or `host-default`), returns the host command & env directly.
 */
export function wrapCliCommandWithSandbox(input: WrapSandboxInput): WrappedCliCommand {
  const platform = input.platform ?? process.platform;
  const sb = input.sandbox;
  if (!sb || sb.isolationMode === "dir") {
    return {
      wrapped: false,
      sandboxKind: "dir",
      command: input.binary,
      args: input.args,
      hostCwd: input.workspaceCwd,
      env: input.baseEnv,
    };
  }

  const cliCmd = CLI_PORTABLE_COMMAND_NAME[input.provider] || path.basename(input.binary);
  const safeExtraEntries = Object.entries(input.extraEnv)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${v}`);

  if (sb.isolationMode === "os-user") {
    const osUser = sb.sandboxConfig.osUser;
    if (!osUser || !SAFE_OS_USER_RE.test(osUser)) {
      throw new Error("未配置有效的目标系统用户名（osUser）");
    }
    if (platform === "win32") {
      throw new Error(
        "Windows 宿主机下跨系统用户无法安全无密维持 stdio 管道（ACP/流式协议），请将此账号切换为「容器 / WSL2 隔离」模式（WSL2 或 Docker/Podman）。",
      );
    }
    // Unix: run inside target OS user's own $HOME and Keychain via passwordless `sudo -n -u`.
    const sudoEnvAssignments = safeExtraEntries.filter(
      (entry) =>
        PROXY_ENV_NAME_SET.has(entry.split("=")[0]) ||
        entry.startsWith("NO_COLOR=") ||
        entry.startsWith("FORCE_COLOR=") ||
        entry.startsWith("DSH_PERMISSION_MODE=") ||
        entry.startsWith("TEDCUB_ROOM_ID="),
    );
    const hostPath = process.env.PATH || "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin";
    sudoEnvAssignments.unshift(`PATH=${hostPath}`);
    const hostLang = process.env.LC_ALL || process.env.LANG || "C.UTF-8";
    sudoEnvAssignments.push(`LANG=${process.env.LANG || hostLang}`);
    if (process.env.LC_ALL) sudoEnvAssignments.push(`LC_ALL=${process.env.LC_ALL}`);
    if (process.env.LC_CTYPE) sudoEnvAssignments.push(`LC_CTYPE=${process.env.LC_CTYPE}`);
    const wrappedArgs = [
      "-n",
      "-u",
      osUser,
      "-H",
      "--",
      "env",
      ...sudoEnvAssignments,
      cliCmd,
      ...input.args,
    ];
    return {
      wrapped: true,
      sandboxKind: "os-user",
      command: "sudo",
      args: wrappedArgs,
      hostCwd: input.workspaceCwd,
      env: { PATH: hostPath, NO_COLOR: "1" },
    };
  }

  // Container / VM mode (`docker` | `podman` | `wsl`)
  const runtime: CliContainerRuntime =
    sb.sandboxConfig.containerRuntime || (platform === "win32" ? "wsl" : "docker");

  if (runtime === "wsl") {
    const wslArgs: string[] = [];
    if (sb.sandboxConfig.wslDistro) wslArgs.push("-d", sb.sandboxConfig.wslDistro);
    if (sb.sandboxConfig.osUser) wslArgs.push("-u", sb.sandboxConfig.osUser);
    wslArgs.push("--cd", toWslPath(input.workspaceCwd), "--");
    const wslEnvEntries: string[] = [];
    for (const [k, v] of Object.entries(input.extraEnv)) {
      if (v === undefined || v === "") continue;
      if (
        PROXY_ENV_NAME_SET.has(k) ||
        k === "NO_COLOR" ||
        k === "FORCE_COLOR" ||
        k === "DSH_PERMISSION_MODE" ||
        k === "TEDCUB_ROOM_ID"
      ) {
        wslEnvEntries.push(`${k}=${v}`);
      } else if (PROVIDER_CONFIG_ENV_KEYS.has(k)) {
        wslEnvEntries.push(`${k}=${toWslPath(v)}`);
      }
    }
    if (wslEnvEntries.length > 0) {
      wslArgs.push("env", ...wslEnvEntries);
    }
    wslArgs.push(cliCmd, ...mapArgsForWsl(input.args));
    return {
      wrapped: true,
      sandboxKind: "wsl",
      command: platform === "win32" ? "wsl.exe" : "wsl",
      args: wslArgs,
      hostCwd: fs.existsSync(input.workspaceCwd) ? input.workspaceCwd : os.homedir(),
      env: { SystemRoot: process.env.SystemRoot || "", PATH: process.env.PATH || "" },
    };
  }

  // Docker / Podman container isolation (Claude-Cage architecture)
  containerSeq += 1;
  const shortAcct = input.accountId.replace(/[^a-zA-Z0-9_-]/g, "").slice(-12) || "iso";
  const containerName = `tedcub-cli-${shortAcct}-${process.pid}-${containerSeq}`;
  const image = sb.sandboxConfig.containerImage || DEFAULT_SANDBOX_CONTAINER_IMAGE;
  const containerEnv = buildContainerScopedProviderEnv(input.provider, input.extraEnv);
  const resolvedHostCwd = path.resolve(input.workspaceCwd || os.homedir());
  const { mappedArgs, extraMounts } = mapArgsForContainer(input.args, resolvedHostCwd);

  const runArgs: string[] = [
    "run",
    "--rm",
    "-i",
    "--init",
    "--name",
    containerName,
    "--hostname",
    `cli-${shortAcct}`,
  ];
  if (sb.sandboxConfig.networkMode) {
    runArgs.push("--network", sb.sandboxConfig.networkMode);
  }
  if (runtime === "docker") {
    runArgs.push("--add-host", "host.docker.internal:host-gateway");
  }
  if (sb.sandboxHomeDir) {
    runArgs.push("-v", `${sb.sandboxHomeDir}:/home/agent`);
  }
  runArgs.push("-v", `${resolvedHostCwd}:/workspace`, "-w", "/workspace");
  for (const m of extraMounts) {
    runArgs.push("-v", `${m.hostDir}:${m.containerDir}`);
  }
  for (const [k, v] of Object.entries(containerEnv)) {
    runArgs.push("-e", `${k}=${v}`);
  }
  runArgs.push(image, cliCmd, ...mappedArgs);

  return {
    wrapped: true,
    sandboxKind: runtime,
    command: runtime,
    args: runArgs,
    hostCwd: fs.existsSync(resolvedHostCwd) ? resolvedHostCwd : os.homedir(),
    env: { ...process.env },
    containerName,
    cleanupCommand: { command: runtime, args: ["rm", "-f", containerName] },
  };
}

/** Build an interactive shell command the user can run in terminal to sign in inside the sandbox. */
export function buildSandboxedLoginCommand(opts: {
  provider: ExternalCliPluginId;
  accountId: string;
  baseLoginCmd: string;
  sandbox?: CliAccountSandboxLaunchSpec;
  platform?: NodeJS.Platform;
  proxyUrl?: string;
  extraEnv?: Record<string, string>;
}): string {
  const platform = opts.platform ?? process.platform;
  const sb = opts.sandbox;
  const cliCmd = CLI_PORTABLE_COMMAND_NAME[opts.provider];
  const loginSub = opts.provider === "opencode-cli" || opts.provider === "claude-cli" ? "auth login" : "login";

  if (!sb || sb.isolationMode === "dir") return opts.baseLoginCmd;

  if (sb.isolationMode === "os-user") {
    const u = sb.sandboxConfig.osUser || "cli-user";
    if (platform === "win32") {
      return `wsl -u ${u} -- ${cliCmd} ${loginSub}`;
    }
    return `sudo -u ${u} -H ${cliCmd} ${loginSub}`;
  }

  const runtime = sb.sandboxConfig.containerRuntime || (platform === "win32" ? "wsl" : "docker");
  const mergedEnv: Record<string, string> = {
    ...(opts.extraEnv || {}),
    ...(opts.proxyUrl
      ? {
          HTTP_PROXY: opts.proxyUrl,
          HTTPS_PROXY: opts.proxyUrl,
          ALL_PROXY: opts.proxyUrl,
          http_proxy: opts.proxyUrl,
          https_proxy: opts.proxyUrl,
          all_proxy: opts.proxyUrl,
        }
      : {}),
  };

  if (runtime === "wsl") {
    const parts = ["wsl"];
    if (sb.sandboxConfig.wslDistro) parts.push("-d", sb.sandboxConfig.wslDistro);
    if (sb.sandboxConfig.osUser) parts.push("-u", sb.sandboxConfig.osUser);
    parts.push("--");
    const wslEnv: string[] = [];
    const quotePosixArg = (val: string) =>
      /[\s"'$`\\!&;|<>()?*~]/.test(val) ? `'${val.replace(/'/g, `'\\''`)}'` : val;
    for (const [k, v] of Object.entries(mergedEnv)) {
      if (!v) continue;
      if (PROXY_ENV_NAME_SET.has(k)) wslEnv.push(quotePosixArg(`${k}=${v}`));
      else if (PROVIDER_CONFIG_ENV_KEYS.has(k)) wslEnv.push(quotePosixArg(`${k}=${toWslPath(v)}`));
    }
    if (wslEnv.length > 0) {
      parts.push("env", ...wslEnv);
    }
    parts.push(cliCmd, loginSub);
    return parts.join(" ");
  }

  const img = sb.sandboxConfig.containerImage || DEFAULT_SANDBOX_CONTAINER_IMAGE;
  const vol = sb.sandboxHomeDir ? ` -v "${sb.sandboxHomeDir}:/home/agent"` : "";
  const net = sb.sandboxConfig.networkMode ? ` --network ${sb.sandboxConfig.networkMode}` : "";
  const addHost = runtime === "docker" ? " --add-host host.docker.internal:host-gateway" : "";
  const containerEnv = buildContainerScopedProviderEnv(opts.provider, mergedEnv);
  const envFlags = Object.entries(containerEnv)
    .map(([k, v]) => ` -e "${k}=${v}"`)
    .join("");
  return `${runtime} run --rm -it --hostname cli-${opts.accountId.slice(-8)}${addHost}${net}${vol}${envFlags} ${img} ${cliCmd} ${loginSub}`;
}

export function cleanupContainerBestEffort(cleanup?: { command: string; args: string[] }): void {
  if (!cleanup) return;
  try {
    execFile(cleanup.command, cleanup.args, { timeout: 4000, windowsHide: true }, () => {
      /* ignore best-effort cleanup */
    });
  } catch {
    /* ignore */
  }
}

function runLocalCheck(
  command: string,
  args: string[],
  timeoutMs = 4000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || "").trim(),
        stderr: String(stderr || "").trim(),
      });
    });
  });
}

/** Local preflight check for OS-user / container / WSL2 sandbox readiness (never hits AI endpoints). */
export async function checkCliAccountSandbox(opts: {
  provider: ExternalCliPluginId;
  mode: CliAccountIsolationMode;
  sandboxConfig?: CliAccountSandboxConfig;
  profileDir: string;
}): Promise<CliAccountSandboxCheckResult> {
  const { provider, mode, sandboxConfig } = opts;
  const cliCmd = CLI_PORTABLE_COMMAND_NAME[provider];

  if (mode === "dir") {
    return {
      ok: true,
      ready: true,
      mode,
      platformSupported: true,
      summary: "当前使用标准目录隔离模式（轻量环境变量与独立目录，就绪）",
    };
  }

  if (mode === "os-user") {
    const osUser = sandboxConfig?.osUser;
    if (process.platform === "win32") {
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: false,
        summary: "Windows 不支持无密跨本地用户维持 stdio 管道，请改用「容器 / WSL2 隔离」模式",
        setupHint: `在 PowerShell 安装隔离发行版或切换为 WSL2 模式：wsl --install -d Ubuntu`,
      };
    }
    if (!osUser) {
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: true,
        summary: "请先填写目标系统用户名",
      };
    }
    const userRes = await runLocalCheck("id", ["-u", osUser]);
    if (!userRes.ok) {
      const hint =
        process.platform === "darwin"
          ? `sudo sysadminctl -addUser ${osUser} -password - && sudo visudo`
          : `sudo useradd -m -s /bin/bash ${osUser} && echo "${process.env.USER || "$USER"} ALL=(${osUser}) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/tedcub-${osUser}`;
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: true,
        summary: `系统用户「${osUser}」不存在`,
        setupHint: hint,
      };
    }
    const sudoRes = await runLocalCheck("sudo", ["-n", "-u", osUser, "true"]);
    if (!sudoRes.ok) {
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: true,
        summary: `系统用户「${osUser}」已存在（uid=${userRes.stdout}），但未配置无密 sudo`,
        setupHint: `echo "${process.env.USER || "$USER"} ALL=(${osUser}) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/tedcub-${osUser} && sudo chmod 440 /etc/sudoers.d/tedcub-${osUser}`,
      };
    }
    return {
      ok: true,
      ready: true,
      mode,
      platformSupported: true,
      summary: `OS 系统用户「${osUser}」(uid=${userRes.stdout}) 无密隔离就绪`,
    };
  }

  // Container / VM mode
  const runtime = sandboxConfig?.containerRuntime || (process.platform === "win32" ? "wsl" : "docker");
  if (runtime === "wsl") {
    if (process.platform !== "win32") {
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: false,
        summary: "WSL2 仅适用于 Windows；macOS/Linux 请选择 Docker 或 Podman",
      };
    }
    const wslCheck = await runLocalCheck("wsl.exe", [
      ...(sandboxConfig?.wslDistro ? ["-d", sandboxConfig.wslDistro] : []),
      ...(sandboxConfig?.osUser ? ["-u", sandboxConfig.osUser] : []),
      "--",
      "sh",
      "-lc",
      `id -un && command -v ${cliCmd}`,
    ]);
    if (!wslCheck.ok) {
      return {
        ok: true,
        ready: false,
        mode,
        platformSupported: true,
        summary: `WSL2 检测未就绪：请确认发行版已启动且容器内已安装 \`${cliCmd}\``,
        setupHint: `wsl${sandboxConfig?.wslDistro ? ` -d ${sandboxConfig.wslDistro}` : ""} -- bash -lc "which ${cliCmd} || echo '请先在 WSL 内安装 ${cliCmd}'"`,
      };
    }
    return {
      ok: true,
      ready: true,
      mode,
      platformSupported: true,
      summary: `WSL2 隔离就绪（${wslCheck.stdout.replace(/\s+/g, " ")}）`,
    };
  }

  const infoRes = await runLocalCheck(runtime, ["info", "--format", "{{.ServerVersion}}"], 5000);
  if (!infoRes.ok) {
    return {
      ok: true,
      ready: false,
      mode,
      platformSupported: true,
      summary: `${runtime} 守护进程未运行或未安装：${infoRes.stderr || "连接失败"}`,
      setupHint: `请先启动 Docker Desktop / Podman，再拉取或构建包含 \`${cliCmd}\` 的镜像`,
    };
  }
  const img = sandboxConfig?.containerImage || DEFAULT_SANDBOX_CONTAINER_IMAGE;
  const imgRes = await runLocalCheck(runtime, ["image", "inspect", img, "--format", "{{.Id}}"]);
  if (!imgRes.ok) {
    return {
      ok: true,
      ready: false,
      mode,
      platformSupported: true,
      summary: `${runtime} v${infoRes.stdout} 运行中，但本地尚未找到镜像「${img}」`,
      setupHint: `${runtime} pull ${img} 或使用已安装 ${cliCmd} 的自定义镜像`,
    };
  }
  return {
    ok: true,
    ready: true,
    mode,
    platformSupported: true,
    summary: `${runtime} v${infoRes.stdout} 与镜像「${img}」就绪`,
  };
}
