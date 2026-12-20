import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { iterateSmartGithubMirrors } from "@chat-sop/harness-pi";

const execFileAsync = promisify(execFile);

export const ANDROID_SCRCPY_REPO = "Genymobile/scrcpy";

export interface AndroidEmulatorStatus {
  installed: boolean;
  enabled: boolean;
  pluginDir: string;
  scrcpyPath: string | null;
  adbPath: string | null;
  emulatorPath: string | null;
  avds: string[];
  connectedDevices: Array<{ serial: string; state: string }>;
  installedVersion: string | null;
  platform: NodeJS.Platform;
  arch: string;
}

function findInPath(names: string[]): string | null {
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const full = path.join(dir, name.endsWith(ext) ? name : `${name}${ext}`);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
        } catch {
          // continue
        }
      }
    }
  }
  return null;
}

function findFileRecursive(dir: string, targetNames: string[], maxDepth = 3): string | null {
  if (!fs.existsSync(dir) || maxDepth < 0) return null;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && targetNames.includes(e.name.toLowerCase())) {
        return full;
      }
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        const found = findFileRecursive(path.join(dir, e.name), targetNames, maxDepth - 1);
        if (found) return found;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function detectAndroidSdkRoot(): string | null {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Android", "Sdk")
      : process.platform === "darwin"
        ? path.join(os.homedir(), "Library", "Android", "sdk")
        : path.join(os.homedir(), "Android", "Sdk"),
  ].filter((v): v is string => Boolean(v));
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export class AndroidEmulatorPluginManager {
  public readonly pluginDir: string;
  private readonly statePath: string;

  constructor(dataDir: string) {
    this.pluginDir = path.join(dataDir, "plugins", "android-emulator");
    this.statePath = path.join(this.pluginDir, "state.json");
  }

  private readState(): { enabled: boolean; installedVersion?: string } {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
        return {
          enabled: raw.enabled !== false,
          installedVersion: typeof raw.installedVersion === "string" ? raw.installedVersion : undefined,
        };
      }
    } catch {
      // ignore
    }
    return { enabled: true };
  }

  private writeState(state: { enabled: boolean; installedVersion?: string }): void {
    fs.mkdirSync(this.pluginDir, { recursive: true });
    fs.writeFileSync(this.statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }

  resolveBinaries(): { scrcpyPath: string | null; adbPath: string | null; emulatorPath: string | null } {
    const sdkRoot = detectAndroidSdkRoot();
    const scrcpyNames = process.platform === "win32" ? ["scrcpy.exe"] : ["scrcpy"];
    const adbNames = process.platform === "win32" ? ["adb.exe"] : ["adb"];
    const emuNames = process.platform === "win32" ? ["emulator.exe"] : ["emulator"];

    const scrcpyPath =
      findFileRecursive(this.pluginDir, scrcpyNames) || findInPath(["scrcpy"]);
    const adbPath =
      findFileRecursive(this.pluginDir, adbNames) ||
      (sdkRoot ? findFileRecursive(path.join(sdkRoot, "platform-tools"), adbNames, 1) : null) ||
      findInPath(["adb"]);
    const emulatorPath =
      (sdkRoot ? findFileRecursive(path.join(sdkRoot, "emulator"), emuNames, 1) : null) ||
      findInPath(["emulator"]);

    return { scrcpyPath, adbPath, emulatorPath };
  }

  async getStatus(): Promise<AndroidEmulatorStatus> {
    const state = this.readState();
    const { scrcpyPath, adbPath, emulatorPath } = this.resolveBinaries();
    const installed = Boolean(scrcpyPath || adbPath || emulatorPath);

    let avds: string[] = [];
    if (emulatorPath) {
      try {
        const { stdout } = await execFileAsync(emulatorPath, ["-list-avds"], { timeout: 5000 });
        avds = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      } catch {
        // ignore
      }
    }

    let connectedDevices: Array<{ serial: string; state: string }> = [];
    if (adbPath) {
      try {
        const { stdout } = await execFileAsync(adbPath, ["devices"], { timeout: 5000 });
        connectedDevices = stdout
          .split(/\r?\n/)
          .slice(1)
          .map((line) => line.trim().split(/\s+/))
          .filter((parts) => parts.length >= 2 && parts[0] && parts[1])
          .map((parts) => ({ serial: parts[0], state: parts[1] }));
      } catch {
        // ignore
      }
    }

    return {
      installed,
      enabled: state.enabled,
      pluginDir: this.pluginDir,
      scrcpyPath,
      adbPath,
      emulatorPath,
      avds,
      connectedDevices,
      installedVersion: state.installedVersion ?? null,
      platform: process.platform,
      arch: process.arch,
    };
  }

  setEnabled(enabled: boolean): void {
    const prev = this.readState();
    this.writeState({ ...prev, enabled });
  }

  async installOnDemand(
    onProgress: (ev: {
      stage: "resolving" | "downloading" | "extracting" | "mirror_fallback" | "done" | "error";
      percent?: number;
      mirrorLabel?: string;
      message: string;
    }) => void,
    preferredMirrorId?: string,
  ): Promise<AndroidEmulatorStatus> {
    fs.mkdirSync(this.pluginDir, { recursive: true });
    onProgress({
      stage: "resolving",
      percent: 5,
      message: "正在通过全局 GitHub 镜像查询安卓投屏与 ADB 运行时（scrcpy）最新版本…",
    });

    const { result: resolvedRelease } = await iterateSmartGithubMirrors(
      `https://api.github.com/repos/${ANDROID_SCRCPY_REPO}/releases/latest`,
      async (cand) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10_000);
        try {
          const res = await fetch(cand.url, {
            headers: { Accept: "application/vnd.github+json", "User-Agent": "Tedcub-Android-Plugin/1.0" },
            signal: ctrl.signal,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as {
            tag_name?: string;
            assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
          };
          const assets = (data.assets ?? []).filter((a) => a.name && a.browser_download_url);
          const picked = assets.find((a) => {
            const n = String(a.name).toLowerCase();
            if (process.platform === "win32") return n.includes("win64") && n.endsWith(".zip");
            if (process.platform === "darwin") {
              return (
                (process.arch === "arm64" ? n.includes("macos-aarch64") : n.includes("macos-x86_64")) &&
                (n.endsWith(".tar.gz") || n.endsWith(".zip"))
              );
            }
            return n.includes("linux-x86_64") && n.endsWith(".tar.gz");
          });
          if (!picked) throw new Error("未找到适配当前平台的资产");
          return {
            releaseTag: data.tag_name || "latest",
            assetName: String(picked.name),
            assetUrl: String(picked.browser_download_url),
            assetSize: Number(picked.size || 0),
          };
        } finally {
          clearTimeout(timer);
        }
      },
      {
        preferredMirrorId,
        onSpeedTestStart: () =>
          onProgress({
            stage: "mirror_fallback",
            message: "官方直连异常，正在自动测速并选择最快镜像源…",
          }),
      },
    );
    const { releaseTag, assetName: rawAssetName, assetUrl, assetSize } = resolvedRelease;
    const assetName = path.basename(rawAssetName).replace(/[^A-Za-z0-9._-]/g, "_") || "android-plugin.zip";
    const archivePath = path.join(this.pluginDir, assetName);
    const tmpPath = `${archivePath}.downloading`;

    await iterateSmartGithubMirrors(
      assetUrl,
      async (cand) => {
        onProgress({
          stage: "downloading",
          percent: 10,
          mirrorLabel: cand.mirrorLabel,
          message: `正在通过「${cand.mirrorLabel}」下载 ${assetName}（内置 ADB + 投屏控制引擎）…`,
        });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 18_000);
        try {
          const res = await fetch(cand.url, {
            headers: { "User-Agent": "Tedcub-Android-Plugin/1.0" },
            redirect: "follow",
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          const total = Number(res.headers.get("content-length") || assetSize || 0);
          const ws = fs.createWriteStream(tmpPath);
          const reader = res.body.getReader();
          let received = 0;
          let lastTs = 0;
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              ws.write(Buffer.from(value));
              received += value.byteLength;
              const now = Date.now();
              if (now - lastTs > 200 || received === total) {
                lastTs = now;
                const pct = total > 0 ? Math.min(88, 10 + Math.round((received / total) * 78)) : 45;
                onProgress({
                  stage: "downloading",
                  percent: pct,
                  mirrorLabel: cand.mirrorLabel,
                  message: `正在下载 ${assetName} (${Math.round(received / 1024)} KB)…`,
                });
              }
            }
          }
          await new Promise<void>((resolve, reject) => {
            ws.on("finish", resolve);
            ws.on("error", reject);
            ws.end();
          });
          if (received < 50_000) {
            try { fs.unlinkSync(tmpPath); } catch {}
            throw new Error("下载包异常偏小或镜像无此资源");
          }
          fs.renameSync(tmpPath, archivePath);
          return true;
        } catch (err) {
          clearTimeout(timer);
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
          throw err;
        }
      },
      {
        preferredMirrorId,
        onSpeedTestStart: () =>
          onProgress({
            stage: "mirror_fallback",
            message: "官方直连异常，正在并发测速并切换至最快镜像源…",
          }),
        onMirrorFallback: (failedLabel, reason, nextLabel) =>
          onProgress({
            stage: "mirror_fallback",
            mirrorLabel: failedLabel,
            message: nextLabel
              ? `${failedLabel} 不可用（${reason}），切换至「${nextLabel}」…`
              : `${failedLabel} 失败（${reason}）`,
          }),
      },
    );

    onProgress({ stage: "extracting", percent: 92, message: `正在解压 ${assetName} 到按需扩展目录…` });
    const extractDir = path.join(this.pluginDir, "runtime");
    fs.rmSync(extractDir, { recursive: true, force: true });
    fs.mkdirSync(extractDir, { recursive: true });

    if (archivePath.endsWith(".zip")) {
      if (process.platform === "win32") {
        await execFileAsync(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            "Expand-Archive -Force -LiteralPath $env:TEDCUB_ZIP_SRC -DestinationPath $env:TEDCUB_ZIP_DST",
          ],
          {
            timeout: 60_000,
            env: {
              ...process.env,
              TEDCUB_ZIP_SRC: archivePath,
              TEDCUB_ZIP_DST: extractDir,
            },
          },
        );
      } else {
        await execFileAsync("unzip", ["-o", archivePath, "-d", extractDir], { timeout: 60_000 });
      }
    } else if (archivePath.endsWith(".tar.gz")) {
      await execFileAsync("tar", ["-xzf", archivePath, "-C", extractDir], { timeout: 60_000 });
    }
    try { fs.unlinkSync(archivePath); } catch {}

    this.writeState({ enabled: true, installedVersion: releaseTag });
    const status = await this.getStatus();
    onProgress({
      stage: "done",
      percent: 100,
      message: `安装完成（${releaseTag}）！已就绪 ADB 与安卓画面投屏控制。`,
    });
    return status;
  }

  launch(params: { avdName?: string; serial?: string; mode?: "avd" | "scrcpy" }): { ok: boolean; message: string } {
    const { scrcpyPath, emulatorPath } = this.resolveBinaries();
    if (params.mode === "avd" || params.avdName) {
      if (!emulatorPath) {
        return {
          ok: false,
          message: "未检测到本机 Android SDK emulator，可先安装 Android Studio / AVD 或直接连接真机/雷电/MuMu 模拟器使用投屏控制。",
        };
      }
      const targetAvd = params.avdName;
      if (!targetAvd) return { ok: false, message: "请选择要启动的 AVD 虚拟设备" };
      spawn(emulatorPath, ["-avd", targetAvd], { detached: true, stdio: "ignore" }).unref();
      return { ok: true, message: `正在后台启动安卓虚拟设备「${targetAvd}」…` };
    }
    if (!scrcpyPath) {
      return { ok: false, message: "尚未安装安卓投屏引擎，请先点击「按需下载安装」。" };
    }
    const args = params.serial ? ["-s", params.serial, "--window-title", `Tedcub Android (${params.serial})`] : ["--window-title", "Tedcub Android"];
    spawn(scrcpyPath, args, { detached: true, stdio: "ignore" }).unref();
    return { ok: true, message: "已启动安卓模拟器 / 设备可视化投屏窗口。" };
  }

  uninstall(): void {
    fs.rmSync(this.pluginDir, { recursive: true, force: true });
  }
}
