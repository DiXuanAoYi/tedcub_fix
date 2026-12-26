import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { localProxyRelayManager, parseUpstreamProxyUrl } from "./local-proxy-relay.js";

export interface IsolatedBrowserDetection {
  found: boolean;
  binaryPath?: string;
  browserName?: string;
}

export interface BuildIsolatedBrowserArgsOptions {
  profileDir: string;
  localProxyUrl?: string;
  lang?: string;
  initialUrl?: string;
}

export interface PrepareIsolatedLoginSessionOptions {
  provider: string;
  accountId: string;
  accountDir: string;
  proxyUrl?: string;
  lang?: string;
  initialUrl?: string;
  launchWindow?: boolean;
  browserBinOverride?: string;
  platform?: NodeJS.Platform;
}

export interface IsolatedLoginSessionResult {
  browserBin: string;
  browserName: string;
  profileDir: string;
  wrapperScriptPath: string;
  localProxyUrl?: string;
  maskedProxy?: string;
  launchedWindow: boolean;
  args: string[];
}

function getCandidateChromiumPaths(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): Array<{ name: string; bin: string }> {
  const override = env.TEDCUB_ISOLATED_BROWSER_BIN?.trim();
  const candidates: Array<{ name: string; bin: string }> = [];
  if (override) {
    candidates.push({ name: "Custom Chromium", bin: override });
  }

  if (platform === "win32") {
    const pf = env["ProgramFiles"] || "C:\\Program Files";
    const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = env["LOCALAPPDATA"] || "";
    candidates.push(
      { name: "Google Chrome", bin: path.join(pf, "Google", "Chrome", "Application", "chrome.exe") },
      { name: "Google Chrome", bin: path.join(pf86, "Google", "Chrome", "Application", "chrome.exe") },
      ...(localAppData
        ? [
            {
              name: "Google Chrome",
              bin: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
            },
          ]
        : []),
      { name: "Microsoft Edge", bin: path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe") },
      { name: "Microsoft Edge", bin: path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe") },
      { name: "Brave", bin: path.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe") },
      ...(localAppData
        ? [
            {
              name: "Brave",
              bin: path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
            },
          ]
        : []),
    );
    return candidates;
  }

  if (platform === "darwin") {
    candidates.push(
      { name: "Google Chrome", bin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { name: "Microsoft Edge", bin: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
      { name: "Brave", bin: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
      { name: "Chromium", bin: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
    );
    return candidates;
  }

  // Linux / BSD
  candidates.push(
    { name: "Google Chrome", bin: "/usr/bin/google-chrome" },
    { name: "Google Chrome", bin: "/usr/bin/google-chrome-stable" },
    { name: "Chromium", bin: "/usr/bin/chromium" },
    { name: "Chromium", bin: "/usr/bin/chromium-browser" },
    { name: "Microsoft Edge", bin: "/usr/bin/microsoft-edge" },
    { name: "Brave", bin: "/usr/bin/brave-browser" },
  );
  return candidates;
}

export function detectSystemChromiumBinary(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existsSync: (p: string) => boolean = fs.existsSync,
): IsolatedBrowserDetection {
  for (const cand of getCandidateChromiumPaths(platform, env)) {
    if (cand.bin && existsSync(cand.bin)) {
      return {
        found: true,
        binaryPath: cand.bin,
        browserName: cand.name,
      };
    }
  }
  return { found: false };
}

export function ensureIsolatedBrowserProfileDir(accountDir: string): string {
  const profileDir = path.join(accountDir, "browser-profile");
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(profileDir, 0o700);
    } catch {
      /* ignore on filesystems that don't support chmod */
    }
  }
  return profileDir;
}

export function buildIsolatedBrowserArgs(options: BuildIsolatedBrowserArgsOptions): string[] {
  const args = [
    `--user-data-dir=${options.profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--new-window",
  ];
  if (options.localProxyUrl) {
    const trimmed = options.localProxyUrl.trim();
    if (trimmed.includes("@")) {
      throw new Error("隔离浏览器代理参数禁止包含凭据，必须使用本地 127.0.0.1 中继地址");
    }
    const parsed = new URL(trimmed);
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      throw new Error("隔离浏览器仅接受本机回环中继代理地址 (127.0.0.1)");
    }
    args.push(`--proxy-server=${trimmed}`);
    // Ensure local CLI OAuth callback (http://127.0.0.1:<port>/callback) bypasses remote proxy.
    args.push("--proxy-bypass-list=127.0.0.1;localhost;[::1]");
  }
  if (options.lang && /^[A-Za-z0-9_-]{2,16}$/.test(options.lang.trim())) {
    args.push(`--lang=${options.lang.trim()}`);
  }
  if (options.initialUrl && /^https?:\/\//i.test(options.initialUrl.trim())) {
    args.push(options.initialUrl.trim());
  }
  return args;
}

function escapeCmdArg(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function escapeShArg(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function ensureIsolatedBrowserWrapperScript(options: {
  accountDir: string;
  browserBin: string;
  profileDir: string;
  localProxyUrl?: string;
  lang?: string;
  platform?: NodeJS.Platform;
}): string {
  const platform = options.platform ?? process.platform;
  const binDir = path.join(options.accountDir, "bin");
  fs.mkdirSync(binDir, { recursive: true, mode: 0o700 });

  const baseArgs = buildIsolatedBrowserArgs({
    profileDir: options.profileDir,
    localProxyUrl: options.localProxyUrl,
    lang: options.lang,
  });

  if (platform === "win32") {
    const scriptPath = path.join(binDir, "isolated-browser.cmd");
    const renderedArgs = baseArgs.map(escapeCmdArg).join(" ");
    const content = [
      "@echo off",
      `start "" ${escapeCmdArg(options.browserBin)} ${renderedArgs} "%~1"`,
      "",
    ].join("\r\n");
    fs.writeFileSync(scriptPath, content, { encoding: "utf8", mode: 0o700 });
    return scriptPath;
  }

  const scriptPath = path.join(binDir, "isolated-browser.sh");
  const renderedArgs = baseArgs.map(escapeShArg).join(" ");
  const content = [
    "#!/usr/bin/env sh",
    `exec ${escapeShArg(options.browserBin)} ${renderedArgs} "$1"`,
    "",
  ].join("\n");
  fs.writeFileSync(scriptPath, content, { encoding: "utf8", mode: 0o700 });
  try {
    fs.chmodSync(scriptPath, 0o700);
  } catch {
    /* ignore */
  }
  return scriptPath;
}

function checkUpstreamTcpReachable(host: string, port: number, timeoutMs = 3500): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = net.createConnection({ host, port });
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      if (err) reject(err);
      else resolve();
    };
    sock.setTimeout(timeoutMs, () => done(new Error("代理端口连接超时 (3.5s)")));
    sock.once("connect", () => done());
    sock.once("error", (err) => done(err));
  });
}

export function buildIsolatedBrowserLoginCommand(
  baseLoginCommand: string,
  wrapperScriptPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    const escaped = wrapperScriptPath.replace(/'/g, "''");
    return `$env:BROWSER='${escaped}'; ${baseLoginCommand}`;
  }
  return `BROWSER=${escapeShArg(wrapperScriptPath)} ${baseLoginCommand}`;
}

export async function prepareIsolatedOAuthLoginSession(
  options: PrepareIsolatedLoginSessionOptions,
): Promise<IsolatedLoginSessionResult> {
  const platform = options.platform ?? process.platform;
  const detected = options.browserBinOverride
    ? { found: true, binaryPath: options.browserBinOverride, browserName: "Custom Chromium" }
    : detectSystemChromiumBinary(platform);

  if (!detected.found || !detected.binaryPath) {
    throw new Error(
      "未在本机检测到 Chrome / Edge / Chromium / Brave 浏览器。请先安装任一 Chromium 浏览器，或设置环境变量 TEDCUB_ISOLATED_BROWSER_BIN。",
    );
  }

  const profileDir = ensureIsolatedBrowserProfileDir(options.accountDir);
  let localProxyUrl: string | undefined;
  let maskedProxy: string | undefined;

  if (options.proxyUrl && options.proxyUrl.trim()) {
    const parsed = parseUpstreamProxyUrl(options.proxyUrl);
    try {
      await checkUpstreamTcpReachable(parsed.host, parsed.port);
    } catch (err) {
      throw new Error(
        `独立代理 (${parsed.maskedTarget}) 不可达：${err instanceof Error ? err.message : String(err)}。已按 Fail-Closed 策略阻止启动隔离浏览器，防止真实 IP 泄漏。`,
      );
    }
    const relayKey = `cli-acct:${options.provider}:${options.accountId}`;
    const relay = await localProxyRelayManager.ensureRelay(relayKey, options.proxyUrl);
    localProxyUrl = relay.localUrl;
    maskedProxy = relay.maskedUpstream;
  }

  const wrapperScriptPath = ensureIsolatedBrowserWrapperScript({
    accountDir: options.accountDir,
    browserBin: detected.binaryPath,
    profileDir,
    localProxyUrl,
    lang: options.lang,
    platform,
  });

  const args = buildIsolatedBrowserArgs({
    profileDir,
    localProxyUrl,
    lang: options.lang,
    initialUrl: options.initialUrl,
  });

  let launchedWindow = false;
  if (options.launchWindow) {
    const child = spawn(detected.binaryPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
    launchedWindow = true;
  }

  return {
    browserBin: detected.binaryPath,
    browserName: detected.browserName || "Chromium",
    profileDir,
    wrapperScriptPath,
    ...(localProxyUrl ? { localProxyUrl } : {}),
    ...(maskedProxy ? { maskedProxy } : {}),
    launchedWindow,
    args,
  };
}
