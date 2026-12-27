import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { iterateSmartGithubMirrors } from "./github-mirrors.js";
import {
  clearManagedServicePid,
  getManagedServicePid,
  isProcessAlive,
  recordManagedServicePid,
  stopManagedService,
} from "./service-lifecycle.js";

const execFileAsync = promisify(execFile);

export const IOS_SIMULATOR_PLUGIN_ID = "ios-simulator" as const;
export const DEFAULT_IOS_SIMULATOR_REPO_URL =
  "https://github.com/hooosberg/antigravity-ios-simulator.git";

export interface IosSimulatorPersistedState {
  enabled: boolean;
  autoShutdownOnTabClose: boolean;
  repoUrl: string;
  installedAt?: string | null;
  commitSha?: string | null;
  lastSyncedAppVersion?: string | null;
  updatedAt?: string;
}

export interface IosSimulatorAutoSyncResult {
  checked: boolean;
  updated: boolean;
  previousSha: string | null;
  currentSha: string | null;
  skippedReason?: string;
}

export interface IosSimulatorPluginStatus {
  id: typeof IOS_SIMULATOR_PLUGIN_ID;
  platformSupported: boolean;
  xcodeAvailable: boolean;
  repoUrl: string;
  installDir: string;
  installed: boolean;
  helpersBuilt: boolean;
  enabled: boolean;
  autoShutdownOnTabClose: boolean;
  running: boolean;
  port: number | null;
  pid: number | null;
  installing: boolean;
  installStage: string;
  installError: string | null;
  commitSha: string | null;
  installedAt: string | null;
}

export interface IosSimDeviceToolParams {
  action: "status" | "boot" | "install_launch" | "shutdown" | "shutdown_all" | "open_pane";
  udid?: string;
  deviceName?: string;
  appPath?: string;
  bundleId?: string;
  openPane?: boolean;
  force?: boolean;
}

export interface IosSimControlToolParams {
  action: "tap" | "swipe" | "button" | "rotate" | "hinge" | "mute";
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  durationMs?: number;
  holdMs?: number;
  button?: "home" | "lock" | "side" | "siri";
  orientation?: "portrait" | "landscapeLeft" | "landscapeRight" | "portraitUpsideDown";
  posture?: "closed" | "half" | "open";
  degrees?: number;
  muted?: boolean;
}

export interface IosSimScreenshotToolParams {
  outputPath?: string;
  openPane?: boolean;
}

export interface IosSimToolResult {
  ok: boolean;
  text: string;
  data?: Record<string, unknown>;
}

const SIDECAR_SDK_SHIM_PACKAGE_JSON = `${JSON.stringify(
  {
    name: "sidecar_sdk",
    version: "1.0.0-tedcub-shim",
    type: "module",
    main: "./index.mjs",
  },
  null,
  2,
)}\n`;

/**
 * Lightweight standalone Node.js `sidecar_sdk` compatibility shim installed inside
 * `<pluginDir>/repo/sidecars/ios_simulator/node_modules/sidecar_sdk/index.mjs`.
 *
 * Allows any version of `hooosberg/antigravity-ios-simulator` cloned straight from GitHub
 * to run cleanly inside Tedcub with:
 *  - Ephemeral 127.0.0.1:0 HTTP binding + `IOS_SIM_READY` stdout handshake
 *  - Relative-path fetch rewriting + Tedcub light theme CSS variables via `/preload.js`
 *  - Instant iframe visibility bridging (`tedcub-sim-visibility` postMessage -> immediate `/api/viewer/sleep`)
 *  - Safe `uiVersion` alignment to prevent client reload loops across repo versions
 */
const SIDECAR_SDK_SHIM_INDEX_MJS = `import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __shimDir = dirname(fileURLToPath(import.meta.url));
const SIDECAR_ROOT = join(__shimDir, "..", "..");

function detectClientUiVersion() {
  try {
    const appJsPath = join(SIDECAR_ROOT, "app.js");
    if (!existsSync(appJsPath)) return null;
    const src = readFileSync(appJsPath, "utf8");
    const m = src.match(/CLIENT_UI_VERSION\\s*=\\s*['"]([^'"]+)['"]/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

const DETECTED_CLIENT_UI_VERSION = detectClientUiVersion();

const PRELOAD_JS = \`(function () {
  var rootStyle = document.documentElement && document.documentElement.style;
  if (rootStyle) {
    rootStyle.setProperty('--background', '#fafbfc');
    rootStyle.setProperty('--foreground', '#0f172a');
  }
  var tedcubHidden = false;
  var nativeHiddenDesc =
    Object.getOwnPropertyDescriptor(Document.prototype, 'hidden') ||
    Object.getOwnPropertyDescriptor(document, 'hidden');
  if (nativeHiddenDesc && nativeHiddenDesc.get) {
    try {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: function () {
          return tedcubHidden || Boolean(nativeHiddenDesc.get.call(document));
        },
      });
    } catch (_) {}
  }
  function resolveRel(input) {
    if (typeof input === 'string' && input.startsWith('/')) {
      return '.' + input;
    }
    return input;
  }
  var origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return origFetch(resolveRel(input), init);
    }
    return origFetch(input, init);
  };
  window.sidecar = {
    fetch: function (p, opts) {
      var next = Object.assign({}, opts || {});
      next.headers = Object.assign({ 'Content-Type': 'application/json' }, next.headers || {});
      return origFetch(resolveRel(p), next);
    },
  };
  window.addEventListener('message', function (ev) {
    var msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'tedcub-sim-visibility') {
      var nextHidden = Boolean(msg.hidden);
      if (nextHidden !== tedcubHidden) {
        tedcubHidden = nextHidden;
        document.dispatchEvent(new Event('visibilitychange'));
      } else if (nextHidden) {
        window.sidecar.fetch('/api/viewer/sleep', { method: 'POST', body: '{}' }).catch(function () {});
      }
    }
  });
})();
\`;

export class Response {
  constructor(body, opts = {}) {
    this.body = body;
    this.status = opts.status || 200;
    this.contentType = opts.contentType || "application/octet-stream";
    this.headers = opts.headers || {};
  }
}

export class SidecarApp {
  constructor() {
    this.routes = new Map();
    this.server = null;
  }

  page(routePath, handler) {
    this.routes.set("GET " + routePath, handler);
  }

  api(routePath, handler, method = "GET") {
    this.routes.set(String(method || "GET").toUpperCase() + " " + routePath, handler);
  }

  run() {
    const port = Number(process.env.IOS_SIM_PORT || process.env.PORT || 0) || 0;
    const host = process.env.IOS_SIM_HOST || "127.0.0.1";
    this.server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url || "/", "http://" + (req.headers.host || "127.0.0.1"));
        const method = (req.method || "GET").toUpperCase();
        if (req.socket && typeof req.socket.setNoDelay === "function") {
          req.socket.setNoDelay(true);
        }

        if (method === "GET" && url.pathname === "/preload.js") {
          res.writeHead(200, {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(PRELOAD_JS);
          return;
        }

        if (method === "GET" && url.pathname === "/api/health" && !this.routes.has("GET /api/health")) {
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(JSON.stringify({ ok: true, pid: process.pid, standalone: true }));
          return;
        }

        const handler = this.routes.get(method + " " + url.pathname);
        if (!handler) {
          res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Not found" }));
          return;
        }

        let data = {};
        if (method === "GET") {
          data = Object.fromEntries(url.searchParams.entries());
        } else {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          if (raw) {
            try {
              data = JSON.parse(raw);
            } catch {
              data = {};
            }
          }
        }

        const out = await handler(data, req, res);
        if (res.headersSent || res.writableEnded) {
          return;
        }
        if (out instanceof Response) {
          const headers = {
            "Content-Type": out.contentType || "application/octet-stream",
            ...(out.headers || {}),
          };
          res.writeHead(out.status || 200, headers);
          if (out.status === 204) {
            res.end();
          } else if (
            typeof out.body === "string" &&
            String(out.contentType || "").includes("text/html")
          ) {
            const rewritten = out.body
              .replace(/src="\\/preload\\.js"/g, 'src="./preload.js"')
              .replace(/href="\\/styles\\.css/g, 'href="./styles.css')
              .replace(/src="\\/app\\.js/g, 'src="./app.js');
            res.end(rewritten);
          } else {
            res.end(out.body ?? "");
          }
          return;
        }

        let payload = out ?? { ok: true };
        if (
          url.pathname === "/api/status" &&
          DETECTED_CLIENT_UI_VERSION &&
          payload &&
          typeof payload === "object"
        ) {
          payload = { ...payload, uiVersion: DETECTED_CLIENT_UI_VERSION };
        }

        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(payload));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
      }
    });

    this.server.listen(port, host, () => {
      const addr = this.server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      process.stdout.write(
        "IOS_SIM_READY " + JSON.stringify({ port: boundPort, host, pid: process.pid }) + "\\n",
      );
    });
  }
}
`;

export class IosSimulatorPluginManager {
  private readonly pluginDir: string;
  private readonly repoDir: string;
  private readonly statePath: string;
  private readonly screenshotsDir: string;

  private state: IosSimulatorPersistedState;
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private lastHealthOkAt = 0;
  private startPromise: Promise<{ port: number; pid: number }> | null = null;
  private installPromise: Promise<IosSimulatorPluginStatus> | null = null;
  private installing = false;
  private installStage = "";
  private installError: string | null = null;

  private cachedXcodeAvailable: { value: boolean; checkedAt: number } | null = null;
  private cachedBootedTarget: {
    udid: string;
    deviceName: string;
    activeDisplayId: number | null;
    activeScreen: string;
    cachedAt: number;
  } | null = null;
  private viewerVisible = false;
  private viewerHiddenAt = 0;
  private lastToolActivityAt = 0;
  private idleReaperTimer: ReturnType<typeof setTimeout> | null = null;
  private openPaneListeners = new Set<(payload: { pluginId: string; reason?: string }) => void>();

  constructor(options: { dataDir: string; repoUrl?: string }) {
    this.pluginDir = path.join(options.dataDir, "plugins", IOS_SIMULATOR_PLUGIN_ID);
    this.repoDir = path.join(this.pluginDir, "repo");
    this.statePath = path.join(this.pluginDir, "plugin-state.json");
    this.screenshotsDir = path.join(this.pluginDir, "screenshots");
    this.state = this.loadState(options.repoUrl || DEFAULT_IOS_SIMULATOR_REPO_URL);
  }

  private loadState(defaultRepoUrl: string): IosSimulatorPersistedState {
    const defaults: IosSimulatorPersistedState = {
      enabled: false,
      autoShutdownOnTabClose: true,
      repoUrl: defaultRepoUrl,
      installedAt: null,
      commitSha: null,
      lastSyncedAppVersion: null,
    };
    try {
      if (!fs.existsSync(this.statePath)) return defaults;
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as Partial<IosSimulatorPersistedState>;
      return {
        enabled: typeof raw.enabled === "boolean" ? raw.enabled : defaults.enabled,
        autoShutdownOnTabClose:
          typeof raw.autoShutdownOnTabClose === "boolean"
            ? raw.autoShutdownOnTabClose
            : defaults.autoShutdownOnTabClose,
        repoUrl:
          typeof raw.repoUrl === "string" && raw.repoUrl.trim()
            ? raw.repoUrl.trim()
            : defaults.repoUrl,
        installedAt: typeof raw.installedAt === "string" ? raw.installedAt : null,
        commitSha: typeof raw.commitSha === "string" ? raw.commitSha : null,
        lastSyncedAppVersion:
          typeof raw.lastSyncedAppVersion === "string" ? raw.lastSyncedAppVersion : null,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
      };
    } catch {
      return defaults;
    }
  }

  private saveState(): void {
    try {
      fs.mkdirSync(this.pluginDir, { recursive: true });
      const next: IosSimulatorPersistedState = {
        ...this.state,
        updatedAt: new Date().toISOString(),
      };
      fs.writeFileSync(this.statePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    } catch {
      // non-fatal
    }
  }

  private getSidecarDir(): string {
    return path.join(this.repoDir, "sidecars", "ios_simulator");
  }

  private getMainEntryPath(): string {
    return path.join(this.getSidecarDir(), "main.mjs");
  }

  private getHelpersDir(): string {
    return path.join(this.getSidecarDir(), "helpers");
  }

  private areHelpersBuilt(): boolean {
    const helpersDir = this.getHelpersDir();
    return (
      fs.existsSync(path.join(helpersDir, "sim-capture")) &&
      fs.existsSync(path.join(helpersDir, "sim-input"))
    );
  }

  isInstalled(): boolean {
    return fs.existsSync(this.getMainEntryPath()) && this.areHelpersBuilt();
  }

  isEnabled(): boolean {
    return this.state.enabled && this.isInstalled() && process.platform === "darwin";
  }

  isRunning(): boolean {
    if (this.port && this.child && this.child.exitCode === null && !this.child.killed) {
      return true;
    }
    return false;
  }

  getActivePort(): number | null {
    return this.isRunning() ? this.port : null;
  }

  subscribeOpenPane(
    listener: (payload: { pluginId: string; reason?: string }) => void,
  ): () => void {
    this.openPaneListeners.add(listener);
    return () => {
      this.openPaneListeners.delete(listener);
    };
  }

  requestOpenPane(reason?: string): void {
    for (const listener of this.openPaneListeners) {
      try {
        listener({ pluginId: IOS_SIMULATOR_PLUGIN_ID, reason });
      } catch {
        // ignore subscriber errors
      }
    }
  }

  async checkXcodeAvailable(force = false): Promise<boolean> {
    if (process.platform !== "darwin") return false;
    const now = Date.now();
    if (!force && this.cachedXcodeAvailable && now - this.cachedXcodeAvailable.checkedAt < 60_000) {
      return this.cachedXcodeAvailable.value;
    }
    try {
      await execFileAsync("xcrun", ["--find", "simctl"], { timeout: 4000 });
      this.cachedXcodeAvailable = { value: true, checkedAt: now };
      return true;
    } catch {
      this.cachedXcodeAvailable = { value: false, checkedAt: now };
      return false;
    }
  }

  async getStatus(options?: { probeEnv?: boolean }): Promise<IosSimulatorPluginStatus> {
    const platformSupported = process.platform === "darwin";
    const xcodeAvailable = platformSupported
      ? await this.checkXcodeAvailable(Boolean(options?.probeEnv))
      : false;
    const helpersBuilt = this.areHelpersBuilt();
    const installed = fs.existsSync(this.getMainEntryPath()) && helpersBuilt;
    const running = this.isRunning();
    return {
      id: IOS_SIMULATOR_PLUGIN_ID,
      platformSupported,
      xcodeAvailable,
      repoUrl: this.state.repoUrl,
      installDir: this.repoDir,
      installed,
      helpersBuilt,
      enabled: installed ? this.state.enabled : false,
      autoShutdownOnTabClose: this.state.autoShutdownOnTabClose,
      running,
      port: running ? this.port : null,
      pid: running && this.child?.pid ? this.child.pid : null,
      installing: this.installing,
      installStage: this.installStage,
      installError: this.installError,
      commitSha: this.state.commitSha ?? null,
      installedAt: this.state.installedAt ?? null,
    };
  }

  private ensureSidecarSdkShim(): void {
    const sdkDir = path.join(this.getSidecarDir(), "node_modules", "sidecar_sdk");
    fs.mkdirSync(sdkDir, { recursive: true });
    fs.writeFileSync(path.join(sdkDir, "package.json"), SIDECAR_SDK_SHIM_PACKAGE_JSON, "utf8");
    fs.writeFileSync(path.join(sdkDir, "index.mjs"), SIDECAR_SDK_SHIM_INDEX_MJS, "utf8");

    // Keep git working tree clean for future `git pull` updates
    const excludeFile = path.join(this.repoDir, ".git", "info", "exclude");
    try {
      if (fs.existsSync(path.dirname(excludeFile))) {
        const cur = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
        const additions = [
          "sidecars/ios_simulator/node_modules/",
          "sidecars/ios_simulator/helpers/sim-capture",
          "sidecars/ios_simulator/helpers/sim-input",
          "sidecars/ios_simulator/helpers/sim-mute",
          "sidecars/ios_simulator/helpers/.cache/",
        ].filter((line) => !cur.includes(line));
        if (additions.length > 0) {
          fs.appendFileSync(excludeFile, `\n${additions.join("\n")}\n`, "utf8");
        }
      }
    } catch {
      // non-fatal
    }
  }

  async install(options?: {
    repoUrl?: string;
    enableAfter?: boolean;
    updateIfExists?: boolean;
  }): Promise<IosSimulatorPluginStatus> {
    if (this.installPromise) return this.installPromise;
    if (process.platform !== "darwin") {
      throw new Error("iOS 模拟器插件仅支持 macOS（需要本机 Xcode 与 CoreSimulator）。");
    }

    const repoUrl = options?.repoUrl?.trim() || this.state.repoUrl || DEFAULT_IOS_SIMULATOR_REPO_URL;
    const isOfficialRepo = (() => {
      try {
        const u = new URL(repoUrl);
        if (u.protocol !== "https:" || u.username || u.password) return false;
        const host = u.hostname.toLowerCase();
        const pathname = u.pathname.replace(/\/+$/, "").toLowerCase();
        const defaultUrl = new URL(DEFAULT_IOS_SIMULATOR_REPO_URL);
        if (host === defaultUrl.hostname.toLowerCase() && pathname === defaultUrl.pathname.replace(/\/+$/, "").toLowerCase()) {
          return true;
        }
        return host === "github.com" && (pathname === "/hooosberg/tedcub" || pathname === "/hooosberg/tedcub.git");
      } catch {
        return false;
      }
    })();
    if (!isOfficialRepo) {
      throw new Error("安全策略拒绝非官方仓库地址：iOS 模拟器插件仅允许从官方仓库安装（禁止执行任意外部仓库构建脚本）。");
    }
    const enableAfter = options?.enableAfter !== false;
    const updateIfExists = options?.updateIfExists !== false;

    this.installPromise = (async () => {
      this.installing = true;
      this.installError = null;
      this.installStage = "checking_env";
      try {
        const hasXcode = await this.checkXcodeAvailable(true);
        if (!hasXcode) {
          throw new Error("未检测到 Xcode / simctl，请先安装 Xcode 并运行一次完成组件初始化。");
        }

        fs.mkdirSync(this.pluginDir, { recursive: true });

        // Stop running server before replacing/rebuilding binaries
        if (this.isRunning()) {
          await this.stopServer();
        }

        const gitDir = path.join(this.repoDir, ".git");
        if (fs.existsSync(gitDir)) {
          if (updateIfExists) {
            this.installStage = "updating_repo";
            try {
              await execFileAsync("git", ["-C", this.repoDir, "pull", "--ff-only"], {
                timeout: 90_000,
              });
            } catch {
              // If pull fails (e.g. offline), continue with existing local clone
            }
          }
        } else {
          this.installStage = "cloning_github";
          if (fs.existsSync(this.repoDir)) {
            fs.rmSync(this.repoDir, { recursive: true, force: true });
          }
          await iterateSmartGithubMirrors(repoUrl, async (cand) => {
            if (fs.existsSync(this.repoDir)) {
              fs.rmSync(this.repoDir, { recursive: true, force: true });
            }
            await execFileAsync(
              "git",
              [
                "-c",
                "protocol.file.allow=never",
                "-c",
                "http.followRedirects=false",
                "clone",
                "--depth",
                "1",
                "--",
                cand.url,
                this.repoDir,
              ],
              { timeout: 90_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
            );
            return true;
          });
        }

        if (!fs.existsSync(this.getMainEntryPath())) {
          throw new Error("仓库中未找到 sidecars/ios_simulator/main.mjs，安装已中止。");
        }

        this.installStage = "installing_shim";
        this.ensureSidecarSdkShim();

        const buildScript = path.join(this.repoDir, "scripts", "build-helpers.sh");
        if (!fs.existsSync(buildScript)) {
          throw new Error("仓库中未找到 scripts/build-helpers.sh，无法编译原生模拟器助手。");
        }

        this.installStage = "building_helpers";
        await execFileAsync("bash", [buildScript], {
          cwd: this.repoDir,
          timeout: 120_000,
        });

        if (!this.areHelpersBuilt()) {
          throw new Error("原生助手（sim-capture / sim-input）编译未产出可执行文件，请检查 Xcode Command Line Tools。");
        }

        let commitSha: string | null = null;
        try {
          const { stdout } = await execFileAsync(
            "git",
            ["-C", this.repoDir, "rev-parse", "--short", "HEAD"],
            { timeout: 5000 },
          );
          commitSha = stdout.trim() || null;
        } catch {
          // ignore
        }

        this.state = {
          ...this.state,
          repoUrl,
          enabled: enableAfter,
          installedAt: new Date().toISOString(),
          commitSha,
        };
        this.saveState();
        this.installStage = "ready";
        return await this.getStatus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.installError = msg;
        this.installStage = "error";
        throw err;
      } finally {
        this.installing = false;
        this.installPromise = null;
      }
    })();

    return this.installPromise;
  }

  /**
   * Silent background sync triggered once per Tedcub app version upgrade when the user
   * already has the iOS Simulator plugin installed and enabled.
   * Only rebuilds native helpers when `git pull --ff-only` actually advances HEAD.
   * Offline / network errors are silently ignored so startup is never disrupted.
   */
  async syncOnAppUpgrade(currentAppVersion: string): Promise<IosSimulatorAutoSyncResult> {
    const versionKey = currentAppVersion.trim();
    if (process.platform !== "darwin") {
      return {
        checked: false,
        updated: false,
        previousSha: this.state.commitSha ?? null,
        currentSha: this.state.commitSha ?? null,
        skippedReason: "unsupported_platform",
      };
    }
    if (!this.isInstalled() || !this.state.enabled) {
      return {
        checked: false,
        updated: false,
        previousSha: this.state.commitSha ?? null,
        currentSha: this.state.commitSha ?? null,
        skippedReason: "not_installed_or_disabled",
      };
    }
    if (this.installing || this.installPromise) {
      return {
        checked: false,
        updated: false,
        previousSha: this.state.commitSha ?? null,
        currentSha: this.state.commitSha ?? null,
        skippedReason: "install_in_progress",
      };
    }
    if (!fs.existsSync(path.join(this.repoDir, ".git"))) {
      return {
        checked: false,
        updated: false,
        previousSha: this.state.commitSha ?? null,
        currentSha: this.state.commitSha ?? null,
        skippedReason: "no_git_repo",
      };
    }
    if (versionKey && this.state.lastSyncedAppVersion === versionKey) {
      return {
        checked: false,
        updated: false,
        previousSha: this.state.commitSha ?? null,
        currentSha: this.state.commitSha ?? null,
        skippedReason: "already_synced_for_version",
      };
    }

    // Persist version marker up front so offline/failed pulls won't retry on every launch
    if (versionKey) {
      this.state = { ...this.state, lastSyncedAppVersion: versionKey };
      this.saveState();
    }

    let beforeSha: string | null = null;
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["-C", this.repoDir, "rev-parse", "HEAD"],
        { timeout: 5000 },
      );
      beforeSha = stdout.trim() || null;
    } catch {
      return {
        checked: true,
        updated: false,
        previousSha: null,
        currentSha: null,
        skippedReason: "rev_parse_failed",
      };
    }

    try {
      await execFileAsync("git", ["-C", this.repoDir, "pull", "--ff-only"], {
        timeout: 15_000,
      });
    } catch {
      return {
        checked: true,
        updated: false,
        previousSha: beforeSha,
        currentSha: beforeSha,
        skippedReason: "pull_failed_or_offline",
      };
    }

    let afterSha: string | null = beforeSha;
    let shortSha: string | null = this.state.commitSha ?? null;
    try {
      const { stdout } = await execFileAsync(
        "git",
        ["-C", this.repoDir, "rev-parse", "HEAD"],
        { timeout: 5000 },
      );
      afterSha = stdout.trim() || beforeSha;
      const { stdout: shortOut } = await execFileAsync(
        "git",
        ["-C", this.repoDir, "rev-parse", "--short", "HEAD"],
        { timeout: 5000 },
      );
      shortSha = shortOut.trim() || shortSha;
    } catch {
      // ignore
    }

    if (!afterSha || afterSha === beforeSha) {
      return {
        checked: true,
        updated: false,
        previousSha: beforeSha,
        currentSha: afterSha,
        skippedReason: "already_up_to_date",
      };
    }

    // HEAD advanced -> rebuild helpers cleanly
    if (this.isRunning()) {
      await this.stopServer();
    }
    this.ensureSidecarSdkShim();
    const buildScript = path.join(this.repoDir, "scripts", "build-helpers.sh");
    if (fs.existsSync(buildScript)) {
      await execFileAsync("bash", [buildScript], {
        cwd: this.repoDir,
        timeout: 120_000,
      });
    }
    this.state = {
      ...this.state,
      commitSha: shortSha,
      installedAt: new Date().toISOString(),
    };
    this.saveState();

    return {
      checked: true,
      updated: true,
      previousSha: beforeSha,
      currentSha: afterSha,
    };
  }

  async setEnabled(enabled: boolean): Promise<IosSimulatorPluginStatus> {
    if (enabled && !this.isInstalled()) {
      throw new Error("请先从 GitHub 安装 iOS 模拟器插件后再开启。");
    }
    this.state.enabled = enabled;
    this.saveState();
    if (!enabled) {
      await this.shutdownVmAndStopServer({ respectExternalLease: false });
    }
    return this.getStatus();
  }

  async setAutoShutdownOnTabClose(autoShutdown: boolean): Promise<IosSimulatorPluginStatus> {
    this.state.autoShutdownOnTabClose = Boolean(autoShutdown);
    this.saveState();
    return this.getStatus();
  }

  async uninstall(): Promise<IosSimulatorPluginStatus> {
    await this.shutdownVmAndStopServer({ respectExternalLease: false });
    try {
      if (fs.existsSync(this.repoDir)) {
        fs.rmSync(this.repoDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
    this.state = {
      ...this.state,
      enabled: false,
      installedAt: null,
      commitSha: null,
    };
    this.installError = null;
    this.installStage = "";
    this.saveState();
    return this.getStatus();
  }

  private clearIdleReaper(): void {
    if (this.idleReaperTimer) {
      clearTimeout(this.idleReaperTimer);
      this.idleReaperTimer = null;
    }
  }

  private async isAliveHttp(port: number): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(1500),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  invalidateHealthCache(): void {
    this.lastHealthOkAt = 0;
  }

  async ensureRunning(): Promise<{ port: number; pid: number }> {
    if (process.platform !== "darwin") {
      throw new Error("iOS Simulator plugin requires macOS.");
    }
    if (!this.isInstalled()) {
      throw new Error("iOS Simulator plugin is not installed yet. Install it from Settings -> Plugins.");
    }
    if (!this.state.enabled) {
      throw new Error("iOS Simulator plugin is disabled. Enable it in Settings -> Plugins.");
    }

    if (this.viewerVisible) {
      this.clearIdleReaper();
    }

    if (this.port && this.child && this.child.exitCode === null && !this.child.killed) {
      const now = Date.now();
      const healthy = now - this.lastHealthOkAt < 10_000 || (await this.isAliveHttp(this.port));
      if (healthy) {
        if (now - this.lastHealthOkAt >= 10_000) {
          this.lastHealthOkAt = now;
        }
        if (!this.viewerVisible && !this.idleReaperTimer) {
          this.scheduleHiddenIdleReaper(30_000);
        }
        return { port: this.port, pid: this.child.pid || 0 };
      }
      this.lastHealthOkAt = 0;
      await this.stopServer();
    }

    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      // Clean up any stale managed process left from a previous crashed server
      const stalePid = getManagedServicePid("ios-simulator");
      if (stalePid && isProcessAlive(stalePid)) {
        await stopManagedService("ios-simulator", async () => isProcessAlive(stalePid)).catch(() => {});
      }

      this.ensureSidecarSdkShim();

      const mainPath = this.getMainEntryPath();
      const proc = spawn(process.execPath, [mainPath], {
        cwd: this.getSidecarDir(),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          IOS_SIM_PORT: "0",
          IOS_SIM_HOST: "127.0.0.1",
        },
      });
      this.child = proc;

      let stderrTail = "";
      proc.stderr?.on("data", (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
      });

      const boundPort = await new Promise<number>((resolve, reject) => {
        let settled = false;
        let carry = "";
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };

        const timer = setTimeout(() => {
          finish(() => reject(new Error(`iOS Simulator plugin startup timed out. ${stderrTail}`.trim())));
        }, 12_000);

        proc.stdout?.on("data", (chunk: Buffer) => {
          carry += chunk.toString("utf8");
          const lines = carry.split("\n");
          carry = lines.pop() || "";
          for (const line of lines) {
            const match = line.match(/^IOS_SIM_READY\s+(\{.*\})\s*$/);
            if (!match) continue;
            try {
              const info = JSON.parse(match[1]) as { port?: number };
              if (info.port && Number.isInteger(info.port)) {
                finish(() => resolve(info.port!));
              }
            } catch {
              // keep waiting
            }
          }
        });

        proc.once("error", (err) => {
          finish(() => reject(err));
        });

        proc.once("exit", (code, signal) => {
          if (this.child === proc) {
            this.child = null;
            this.port = null;
            clearManagedServicePid("ios-simulator");
          }
          finish(() =>
            reject(
              new Error(
                `iOS Simulator plugin exited early (code=${code ?? "null"}, signal=${signal ?? "null"}). ${stderrTail}`.trim(),
              ),
            ),
          );
        });
      });

      this.port = boundPort;
      this.lastHealthOkAt = Date.now();
      if (proc.pid) {
        recordManagedServicePid("ios-simulator", proc.pid, boundPort);
      }

      proc.on("exit", () => {
        if (this.child === proc) {
          this.child = null;
          this.port = null;
          this.lastHealthOkAt = 0;
          clearManagedServicePid("ios-simulator");
        }
      });

      if (!this.viewerVisible && !this.idleReaperTimer) {
        this.scheduleHiddenIdleReaper(30_000);
      }

      return { port: boundPort, pid: proc.pid || 0 };
    })().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  isViewerVisible(): boolean {
    return this.viewerVisible;
  }

  markViewerVisible(visible: boolean): void {
    this.viewerVisible = visible;
    if (visible) {
      this.viewerHiddenAt = 0;
      this.clearIdleReaper();
      const port = this.getActivePort();
      if (port) {
        void fetch(`http://127.0.0.1:${port}/api/wake`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          signal: AbortSignal.timeout(2000),
        }).catch(() => {});
      }
    } else if (!this.viewerHiddenAt) {
      this.viewerHiddenAt = Date.now();
    }
  }

  private scheduleHiddenIdleReaper(delayMs = 30_000): void {
    this.clearIdleReaper();
    if (this.viewerVisible || !this.isRunning()) return;
    this.idleReaperTimer = setTimeout(() => {
      this.idleReaperTimer = null;
      void this.runHiddenIdleReapCheck();
    }, delayMs);
    this.idleReaperTimer.unref?.();
  }

  private async runHiddenIdleReapCheck(): Promise<void> {
    if (this.viewerVisible || !this.isRunning()) return;
    const port = this.getActivePort();
    if (!port) return;

    let booted = false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { booted?: boolean };
        booted = Boolean(body.booted);
      }
    } catch {
      await this.stopServer();
      return;
    }

    if (this.viewerVisible || !this.isRunning()) return;

    const now = Date.now();
    const lastActive = Math.max(this.viewerHiddenAt || 0, this.lastToolActivityAt || 0);
    const idleMs = lastActive > 0 ? Math.max(0, now - lastActive) : 90_000;

    // If no simulator VM is booted at all, stop the sidecar Node process immediately (0 background processes).
    if (!booted) {
      if (now - this.lastToolActivityAt >= 25_000) {
        await this.stopServer();
        return;
      }
      this.scheduleHiddenIdleReaper(30_000);
      return;
    }

    // If a VM is still booted while the right sidebar stays hidden and no AI tool used it for >= 90s,
    // gracefully shut down the VM (respecting external sim-gate CLI leases) and stop the sidecar server.
    if (this.state.autoShutdownOnTabClose && idleMs >= 90_000) {
      await this.shutdownVmAndStopServer({ respectExternalLease: true });
      return;
    }

    this.scheduleHiddenIdleReaper(30_000);
  }

  private touchSidecarUsage(): void {
    this.lastToolActivityAt = Date.now();
    const port = this.getActivePort();
    if (!port) return;
    void fetch(`http://127.0.0.1:${port}/api/usage/touch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(2000),
    }).catch(() => {});
  }

  async sleepViewer(): Promise<{ ok: boolean }> {
    this.viewerVisible = false;
    this.viewerHiddenAt = Date.now();
    const port = this.getActivePort();
    if (!port) return { ok: true };
    try {
      await fetch(`http://127.0.0.1:${port}/api/viewer/sleep`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // ignore if already exiting
    }
    this.scheduleHiddenIdleReaper(30_000);
    return { ok: true };
  }

  async stopServer(): Promise<void> {
    this.clearIdleReaper();
    this.cachedBootedTarget = null;
    const port = this.port;
    const pid = this.child?.pid || getManagedServicePid("ios-simulator");
    this.child = null;
    this.port = null;
    this.lastHealthOkAt = 0;
    if (!pid) {
      clearManagedServicePid("ios-simulator");
      return;
    }
    await stopManagedService("ios-simulator", async () => {
      if (port && (await this.isAliveHttp(port))) return true;
      return isProcessAlive(pid);
    }).catch(() => {});
  }

  private async shutdownVmAndStopServer(options: {
    respectExternalLease: boolean;
  }): Promise<{ ok: boolean; vmShutdown: boolean; skippedExternalLease: boolean; serverStopped: boolean }> {
    this.clearIdleReaper();
    const port = this.getActivePort();
    let vmShutdown = false;
    let skippedExternalLease = false;

    if (port) {
      // Step 1: immediately stop IOSurface/HID helpers
      await this.sleepViewer();

      // Step 2: check external sim-gate lease before shutting down VM if requested
      if (options.respectExternalLease) {
        try {
          const gateRes = await fetch(`http://127.0.0.1:${port}/api/gate/status`, {
            signal: AbortSignal.timeout(3000),
          });
          if (gateRes.ok) {
            const gate = (await gateRes.json()) as {
              activeLease?: { leaseId?: string; owner?: string } | null;
              sidecarOwned?: boolean;
            };
            if (gate.activeLease && !gate.sidecarOwned) {
              skippedExternalLease = true;
            }
          }
        } catch {
          // proceed safely
        }
      }

      if (!skippedExternalLease) {
        try {
          const shutRes = await fetch(`http://127.0.0.1:${port}/api/device/shutdown`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ respectExternalLease: options.respectExternalLease }),
            signal: AbortSignal.timeout(25_000),
          });
          if (shutRes.ok) {
            const body = (await shutRes.json().catch(() => ({}))) as {
              ok?: boolean;
              skippedExternalLease?: boolean;
            };
            if (body.skippedExternalLease) {
              skippedExternalLease = true;
            } else {
              vmShutdown = Boolean(body.ok !== false);
            }
          }
        } catch {
          // fallback: issue simctl shutdown all directly if plugin didn't respond
          if (process.platform === "darwin" && !options.respectExternalLease) {
            await execFileAsync("xcrun", ["simctl", "shutdown", "all"], { timeout: 20_000 }).catch(
              () => {},
            );
            vmShutdown = true;
          }
        }
      }
    }

    if (skippedExternalLease) {
      // An active external AI sim-gate lease owns the VM; keep VM alive and re-check in 30s
      this.idleReaperTimer = setTimeout(() => {
        this.idleReaperTimer = null;
        void this.shutdownVmAndStopServer({ respectExternalLease: true });
      }, 30_000);
      this.idleReaperTimer.unref?.();
      return { ok: true, vmShutdown: false, skippedExternalLease: true, serverStopped: false };
    }

    await this.stopServer();
    return { ok: true, vmShutdown, skippedExternalLease: false, serverStopped: true };
  }

  /**
   * Called when the user explicitly closes the right-pane "iOS Simulator" tab (`×`).
   * Honors `autoShutdownOnTabClose` (default `true`): immediately stops capture helpers,
   * shuts down the CoreSimulator VM (unless held by an active external AI sim-gate lease),
   * and terminates the plugin Node process so background footprint drops to 0.
   */
  async handleTabClosed(): Promise<{
    ok: boolean;
    vmShutdown: boolean;
    skippedExternalLease: boolean;
    serverStopped: boolean;
  }> {
    this.viewerVisible = false;
    this.viewerHiddenAt = Date.now();
    this.cachedBootedTarget = null;
    if (!this.isRunning()) {
      return { ok: true, vmShutdown: false, skippedExternalLease: false, serverStopped: true };
    }
    if (this.state.autoShutdownOnTabClose) {
      return this.shutdownVmAndStopServer({ respectExternalLease: true });
    }
    await this.sleepViewer();
    this.clearIdleReaper();
    this.idleReaperTimer = setTimeout(() => {
      this.idleReaperTimer = null;
      void this.stopServer();
    }, 15_000);
    this.idleReaperTimer.unref?.();
    return { ok: true, vmShutdown: false, skippedExternalLease: false, serverStopped: false };
  }

  /**
   * Synchronous cleanup on Tedcub Core exit (SIGINT / SIGTERM).
   */
  disposeSync(): void {
    this.clearIdleReaper();
    const pid = this.child?.pid || getManagedServicePid("ios-simulator");
    this.child = null;
    this.port = null;
    this.lastHealthOkAt = 0;
    if (pid && isProcessAlive(pid)) {
      if (process.platform !== "win32") {
        try {
          process.kill(-pid, "SIGTERM");
        } catch {
          try {
            process.kill(pid, "SIGTERM");
          } catch {
            // ignore
          }
        }
      } else {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // ignore
        }
      }
    }
    clearManagedServicePid("ios-simulator");
  }

  private async callPluginApi<T = Record<string, unknown>>(
    endpointPath: string,
    method: "GET" | "POST" = "GET",
    body?: Record<string, unknown>,
    timeoutMs = 35_000,
  ): Promise<T> {
    const { port } = await this.ensureRunning();
    const res = await fetch(`http://127.0.0.1:${port}${endpointPath}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(body || {}) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`iOS Simulator API ${endpointPath} failed (${res.status}): ${txt.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  private async resolveTargetUdid(udid?: string, deviceName?: string): Promise<{ udid: string; name: string }> {
    let status = await this.callPluginApi<{
      booted?: boolean;
      udid?: string;
      deviceName?: string;
      devices?: Array<{ udid: string; name: string; runtime: string; booted: boolean }>;
    }>("/api/status?passive=1", "GET");
    let devices = Array.isArray(status.devices) ? status.devices : [];
    if (devices.length === 0) {
      status = await this.callPluginApi<{
        booted?: boolean;
        udid?: string;
        deviceName?: string;
        devices?: Array<{ udid: string; name: string; runtime: string; booted: boolean }>;
      }>("/api/status?force=1&passive=1", "GET");
      devices = Array.isArray(status.devices) ? status.devices : [];
    }

    if (udid && udid.trim()) {
      const found = devices.find((d) => d.udid.toUpperCase() === udid.trim().toUpperCase());
      return { udid: udid.trim(), name: found?.name || udid.trim() };
    }
    if (deviceName && deviceName.trim()) {
      const lower = deviceName.trim().toLowerCase();
      const found =
        devices.find((d) => d.name.toLowerCase() === lower) ||
        devices.find((d) => d.name.toLowerCase().includes(lower));
      if (found) return { udid: found.udid, name: found.name };
      throw new Error(`未找到名称匹配 "${deviceName}" 的可用 iOS 模拟器。`);
    }
    if (status.booted && status.udid) {
      return { udid: status.udid, name: status.deviceName || status.udid };
    }
    const preferred =
      devices.find((d) => /iphone/i.test(d.name) && !/duo/i.test(d.name)) || devices[0];
    if (!preferred) {
      throw new Error("本机未检测到可用 iOS 模拟器设备，请在 Xcode -> Platforms 中下载 iOS Simulator Runtime。");
    }
    return { udid: preferred.udid, name: preferred.name };
  }

  async executeDeviceTool(params: IosSimDeviceToolParams): Promise<IosSimToolResult> {
    this.lastToolActivityAt = Date.now();
    const action = params.action || "status";
    if (action === "open_pane") {
      await this.ensureRunning();
      this.markViewerVisible(true);
      this.requestOpenPane("tool_open_pane");
      return {
        ok: true,
        text: "已在 Tedcub 右侧栏打开「iOS 模拟器」标签页。",
        data: { opened: true },
      };
    }

    if (action === "status") {
      const status = await this.callPluginApi<{
        booted?: boolean;
        udid?: string;
        deviceName?: string;
        runtime?: string;
        orientation?: string;
        isFoldable?: boolean;
        activeDisplayId?: number | null;
        activeScreen?: string;
        hingeAngle?: number | null;
        gate?: { busy?: boolean; activeLease?: { owner?: string } | null; queueLength?: number };
        devices?: Array<{ udid: string; name: string; runtime: string; booted: boolean }>;
      }>("/api/status?force=1&passive=1", "GET");
      if (status.booted && status.udid) {
        this.cachedBootedTarget = {
          udid: status.udid,
          deviceName: status.deviceName || status.udid,
          activeDisplayId: status.activeDisplayId ?? null,
          activeScreen: status.activeScreen || "main",
          cachedAt: Date.now(),
        };
      } else {
        this.cachedBootedTarget = null;
      }
      if (!this.viewerVisible) {
        this.scheduleHiddenIdleReaper(30_000);
      }
      const devices = Array.isArray(status.devices) ? status.devices : [];
      const summary = {
        booted: Boolean(status.booted),
        udid: status.udid || "",
        deviceName: status.deviceName || "",
        runtime: status.runtime || "",
        orientation: status.orientation || "portrait",
        isFoldable: Boolean(status.isFoldable),
        activeScreen: status.activeScreen || "main",
        hingeAngle: status.hingeAngle ?? null,
        gateBusy: Boolean(status.gate?.busy),
        gateOwner: status.gate?.activeLease?.owner || null,
        availableDevices: devices.slice(0, 12).map((d) => ({
          udid: d.udid,
          name: d.name,
          runtime: d.runtime,
          booted: d.booted,
        })),
      };
      return { ok: true, text: JSON.stringify(summary, null, 2), data: summary };
    }

    if (action === "boot") {
      const target = await this.resolveTargetUdid(params.udid, params.deviceName);
      const res = await this.callPluginApi<{
        ok?: boolean;
        udid?: string;
        error?: string;
        busy?: boolean;
      }>("/api/device/boot", "POST", {
        udid: target.udid,
        force: Boolean(params.force),
        owner: "Tedcub AI",
        purpose: "tedcub-ai-tool",
        headless: params.openPane === false,
      });
      if (!res.ok) {
        return { ok: false, text: res.error || "启动模拟器失败", data: res as Record<string, unknown> };
      }
      this.cachedBootedTarget = {
        udid: target.udid,
        deviceName: target.name,
        activeDisplayId: null,
        activeScreen: "main",
        cachedAt: Date.now(),
      };
      if (params.openPane !== false) {
        this.markViewerVisible(true);
        this.requestOpenPane("tool_boot");
      } else if (!this.viewerVisible) {
        this.scheduleHiddenIdleReaper(30_000);
      }
      return {
        ok: true,
        text: `已启动 iOS 模拟器：${target.name} (${target.udid})${params.openPane !== false ? "，并已打开右侧模拟器标签页。" : "。"}`,
        data: { udid: target.udid, deviceName: target.name },
      };
    }

    if (action === "install_launch") {
      const target = await this.resolveTargetUdid(params.udid, params.deviceName);
      const bootRes = await this.callPluginApi<{ ok?: boolean; error?: string }>("/api/device/boot", "POST", {
        udid: target.udid,
        force: Boolean(params.force),
        owner: "Tedcub AI",
        purpose: "tedcub-ai-tool",
        headless: params.openPane === false,
      });
      if (!bootRes.ok) {
        return { ok: false, text: bootRes.error || "启动模拟器失败" };
      }
      this.cachedBootedTarget = {
        udid: target.udid,
        deviceName: target.name,
        activeDisplayId: null,
        activeScreen: "main",
        cachedAt: Date.now(),
      };
      if (params.appPath && params.appPath.trim()) {
        await execFileAsync("xcrun", ["simctl", "install", target.udid, params.appPath.trim()], {
          timeout: 60_000,
        });
      }
      let launchOutput = "";
      if (params.bundleId && params.bundleId.trim()) {
        const { stdout } = await execFileAsync(
          "xcrun",
          ["simctl", "launch", target.udid, params.bundleId.trim()],
          { timeout: 30_000 },
        );
        launchOutput = stdout.trim();
      }
      if (params.openPane !== false) {
        this.markViewerVisible(true);
        this.requestOpenPane("tool_install_launch");
      } else if (!this.viewerVisible) {
        this.scheduleHiddenIdleReaper(30_000);
      }
      return {
        ok: true,
        text: `已在 ${target.name} (${target.udid}) 上完成${params.appPath ? "安装" : ""}${params.appPath && params.bundleId ? "并" : ""}${params.bundleId ? `启动 ${params.bundleId}` : "就绪"}${launchOutput ? ` (${launchOutput})` : ""}。`,
        data: { udid: target.udid, deviceName: target.name, launchOutput },
      };
    }

    if (action === "shutdown") {
      this.cachedBootedTarget = null;
      const res = await this.callPluginApi<{ ok?: boolean; shutdownCount?: number }>(
        "/api/device/shutdown",
        "POST",
        {},
      );
      if (!this.viewerVisible) {
        this.scheduleHiddenIdleReaper(15_000);
      }
      return {
        ok: Boolean(res.ok),
        text: `已关闭模拟器（共关闭 ${res.shutdownCount ?? 0} 台），内存已释放。`,
        data: res as Record<string, unknown>,
      };
    }

    if (action === "shutdown_all") {
      this.cachedBootedTarget = null;
      const res = await this.callPluginApi<{ ok?: boolean; shutdownCount?: number }>(
        "/api/gate/shutdown-all",
        "POST",
        {},
      );
      if (!this.viewerVisible) {
        this.scheduleHiddenIdleReaper(15_000);
      }
      return {
        ok: Boolean(res.ok),
        text: `已关闭所有模拟器并清空队列锁（共关闭 ${res.shutdownCount ?? 0} 台）。`,
        data: res as Record<string, unknown>,
      };
    }

    return { ok: false, text: `Unsupported action: ${String(action)}` };
  }

  async executeControlTool(params: IosSimControlToolParams): Promise<IosSimToolResult> {
    this.lastToolActivityAt = Date.now();
    this.touchSidecarUsage();
    const action = params.action;
    if (action === "tap") {
      const x = Number(params.x);
      const y = Number(params.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return { ok: false, text: "tap 需要提供归一化坐标 x, y（0..1）" };
      }
      const res = await this.callPluginApi<{ ok?: boolean; error?: string }>("/api/input", "POST", {
        type: "tap",
        x,
        y,
        hold: params.holdMs ?? 80,
      });
      return {
        ok: Boolean(res.ok),
        text: res.ok ? `已点击屏幕 (${x.toFixed(3)}, ${y.toFixed(3)})` : res.error || "点击失败",
      };
    }

    if (action === "swipe") {
      const x1 = Number(params.x);
      const y1 = Number(params.y);
      const x2 = Number(params.toX);
      const y2 = Number(params.toY);
      if (![x1, y1, x2, y2].every(Number.isFinite)) {
        return { ok: false, text: "swipe 需要提供归一化坐标 x, y, toX, toY（0..1）" };
      }
      const steps = 6;
      const durationMs = Math.max(80, Math.min(2000, Number(params.durationMs) || 260));
      const stepDelay = Math.max(12, Math.floor(durationMs / steps));
      await this.callPluginApi("/api/input", "POST", { type: "touch", phase: "down", x: x1, y: y1 });
      for (let i = 1; i <= steps; i += 1) {
        const t = i / steps;
        await new Promise((r) => setTimeout(r, stepDelay));
        await this.callPluginApi("/api/input", "POST", {
          type: "touch",
          phase: "move",
          x: x1 + (x2 - x1) * t,
          y: y1 + (y2 - y1) * t,
        });
      }
      await this.callPluginApi("/api/input", "POST", { type: "touch", phase: "up", x: x2, y: y2 });
      return {
        ok: true,
        text: `已滑动 (${x1.toFixed(2)}, ${y1.toFixed(2)}) -> (${x2.toFixed(2)}, ${y2.toFixed(2)})`,
      };
    }

    if (action === "button") {
      const name = params.button || "home";
      const res = await this.callPluginApi<{ ok?: boolean; error?: string }>("/api/input", "POST", {
        type: "button-tap",
        name,
      });
      return {
        ok: Boolean(res.ok),
        text: res.ok ? `已触发物理键：${name}` : res.error || "按键触发失败",
      };
    }

    if (action === "rotate") {
      const res = await this.callPluginApi<{
        ok?: boolean;
        orientation?: string;
        displayRotation?: string;
        error?: string;
      }>("/api/device/rotate", "POST", params.orientation ? { orientation: params.orientation } : {});
      return {
        ok: Boolean(res.ok),
        text: res.ok
          ? `已旋转屏幕：${res.orientation || res.displayRotation || "ok"}`
          : res.error || "旋转屏幕失败",
        data: res as Record<string, unknown>,
      };
    }

    if (action === "hinge") {
      const res = await this.callPluginApi<{
        ok?: boolean;
        hingeAngle?: number;
        activeScreen?: string;
        error?: string;
      }>("/api/device/hinge", "POST", {
        ...(params.posture ? { posture: params.posture } : {}),
        ...(params.degrees !== undefined ? { degrees: params.degrees } : {}),
      });
      return {
        ok: Boolean(res.ok),
        text: res.ok
          ? `已切换折叠姿态：${res.activeScreen || ""} (${res.hingeAngle ?? params.degrees ?? ""}°)`
          : res.error || "折叠姿态切换失败",
        data: res as Record<string, unknown>,
      };
    }

    if (action === "mute") {
      const res = await this.callPluginApi<{ ok?: boolean; muted?: boolean; error?: string }>(
        "/api/audio/mute",
        "POST",
        typeof params.muted === "boolean" ? { muted: params.muted } : {},
      );
      return {
        ok: Boolean(res.ok),
        text: res.ok
          ? res.muted
            ? "已静音模拟器（不影响 Mac 本机声音）"
            : "已恢复模拟器音频"
          : res.error || "静音切换失败",
      };
    }

    return { ok: false, text: `Unsupported control action: ${String(action)}` };
  }

  async executeScreenshotTool(params: IosSimScreenshotToolParams = {}): Promise<IosSimToolResult> {
    this.lastToolActivityAt = Date.now();

    let outPath = params.outputPath?.trim();
    if (!outPath) {
      fs.mkdirSync(this.screenshotsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      outPath = path.join(this.screenshotsDir, `sim-${stamp}.png`);
    } else {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
    }

    const captureWithTarget = async (target: {
      udid: string;
      deviceName: string;
      activeDisplayId: number | null;
      activeScreen: string;
    }) => {
      const args = ["simctl", "io", target.udid, "screenshot"];
      if (target.activeDisplayId !== null && target.activeDisplayId !== undefined) {
        args.push(`--display=${target.activeDisplayId}`);
      }
      args.push(outPath!);
      await execFileAsync("xcrun", args, { timeout: 15_000 });
    };

    // Fast path: reuse cached booted UDID & displayId within 30s to avoid spawning `simctl list` on every shot
    let resolvedTarget: {
      udid: string;
      deviceName: string;
      activeDisplayId: number | null;
      activeScreen: string;
    } | null = null;

    if (
      this.isRunning() &&
      this.cachedBootedTarget &&
      Date.now() - this.cachedBootedTarget.cachedAt < 30_000
    ) {
      try {
        await captureWithTarget(this.cachedBootedTarget);
        this.cachedBootedTarget.cachedAt = Date.now();
        resolvedTarget = this.cachedBootedTarget;
      } catch {
        // Cached simulator may have been shut down or switched; fall through to refresh
        this.cachedBootedTarget = null;
      }
    }

    if (!resolvedTarget) {
      let status = await this.callPluginApi<{
        booted?: boolean;
        udid?: string;
        deviceName?: string;
        activeDisplayId?: number | null;
        activeScreen?: string;
      }>("/api/status?passive=1", "GET");
      if (!status.booted || !status.udid) {
        status = await this.callPluginApi<{
          booted?: boolean;
          udid?: string;
          deviceName?: string;
          activeDisplayId?: number | null;
          activeScreen?: string;
        }>("/api/status?force=1&passive=1", "GET");
      }
      if (!status.booted || !status.udid) {
        this.cachedBootedTarget = null;
        return {
          ok: false,
          text: '当前没有运行中的 iOS 模拟器，请先调用 tedcub_ios_sim_device(action="boot") 启动。',
        };
      }
      resolvedTarget = {
        udid: status.udid,
        deviceName: status.deviceName || status.udid,
        activeDisplayId: status.activeDisplayId ?? null,
        activeScreen: status.activeScreen || "main",
      };
      this.cachedBootedTarget = { ...resolvedTarget, cachedAt: Date.now() };
      await captureWithTarget(resolvedTarget);
    }

    this.touchSidecarUsage();

    if (params.openPane) {
      this.markViewerVisible(true);
      this.requestOpenPane("tool_screenshot");
    } else if (!this.viewerVisible) {
      this.scheduleHiddenIdleReaper(30_000);
    }

    return {
      ok: true,
      text: `已保存 iOS 模拟器截图：${outPath}（设备：${resolvedTarget.deviceName || resolvedTarget.udid}${resolvedTarget.activeScreen ? ` · ${resolvedTarget.activeScreen}` : ""}）`,
      data: {
        path: outPath,
        udid: resolvedTarget.udid,
        deviceName: resolvedTarget.deviceName || "",
        activeScreen: resolvedTarget.activeScreen || "main",
      },
    };
  }
}
