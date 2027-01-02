import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import dotenv from "dotenv";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import {
  normalizeAppLocale,
  resolveEffectiveSoftTokenLimit,
  SopKernel,
  TOKEN_LIMIT_PRESETS,
  type VirtualRoom,
} from "@chat-sop/sop-kernel";
import {
  normalizeWorkspaceGovernance,
} from "@chat-sop/harness-auth";
import {
  ChatSopEngine,
  CoreCapabilitiesManager,
  CoreHealthMonitor,
  detectInstalledExternalClis,
  disposeIdleAgyAcpDaemons,
  getPiCapabilitiesSnapshot,
  GithubMirrorConfigStore,
  IosSimulatorPluginManager,
  setGlobalGithubMirrorStore,
  processGuard,
  resourceGate,
  stopAllManagedServicesSync,
  type EngineMode,
} from "@chat-sop/harness-pi";
import { isApiProtocol } from "@chat-sop/provider-plugins";
import { ActiveTurnHub, type ActiveTurnRun } from "./active-turns.js";
import {
  createInflightTurnHooks,
  reconcileInterruptedTurns,
} from "./inflight-recovery.js";
import { createWorkspaceHost } from "./workspace-host.js";
import { SchedulerRunner } from "./scheduler-runner.js";
import { SleepGuard } from "./sleep-guard.js";
import { createSopMaintenanceManager } from "./sop-maintenance.js";
import { initStandardSopHub, resolveDefaultSopHubDir } from "./sop-hub-init.js";
import {
  appendSopFieldNote,
  createSopHubNode,
  readSopHubFile,
  resetSopFieldNotes,
  writeSopHubFile,
} from "./sop-hub-ops.js";
import {
  inspectStorageOverview,
  runStorageCleanup,
  type CleanupAction,
} from "./storage-governance.js";
import { SquadPipelineRunner } from "./squad-runner.js";
import {
  isAllowedLocalOrLanOrigin,
  isDirectLoopbackRequest,
  isLanRouteAllowed,
  isSensitiveSecretPath,
  isValidLanCsrfOrigin,
  LAN_HTTP_HEADERS_TIMEOUT_MS,
  LAN_HTTP_REQUEST_TIMEOUT_MS,
  LanAccessManager,
  LanListenerManager,
  LanLoginRateLimiter,
  parseTrustedProxyIps,
  TRUSTED_PROXY_CLIENT_HEADER_ENV,
  TRUSTED_PROXY_IPS_ENV,
} from "./lan-access.js";
import { StaticCompressionCache } from "./static-compression.js";
import { createApiCompressionMiddleware } from "./http-compression.js";
import { projectTurnWirePayload } from "./room-projection.js";
import { createLlmConfigStore } from "./llm-config.js";
import { StandaloneProviderManager } from "./standalone-providers.js";
import { AsrConfigStore } from "./asr-config.js";
import { attachAsrWebSocketProxy } from "./asr-proxy.js";
import { AndroidEmulatorPluginManager } from "./android-emulator-plugin.js";
import { BlenderStudioPluginManager } from "./blender-studio-plugin.js";
import { RoboticsLabPluginManager } from "./robotics-lab-plugin.js";
import { handleBuiltInBrowserProxy } from "./browser-proxy.js";
import { attachTerminalWebSocket } from "./terminal-ws.js";
import { RoomWorkspaceStore } from "./room-workspace.js";
import { registerGitRoutes } from "./routes/git-routes.js";
import { registerWorkspaceTreeRoutes } from "./routes/workspace-tree-routes.js";
import { registerPromptOptimizeRoutes } from "./routes/prompt-optimize-routes.js";
import { registerPromptNextStepsRoutes } from "./routes/prompt-next-steps-routes.js";
import { registerUsageDashboardRoutes } from "./routes/usage-dashboard-routes.js";
import { UsageAlertStore } from "./usage-alerts.js";
import { registerForkCompareRoutes } from "./routes/fork-compare-routes.js";
import { registerMissionControlRoutes } from "./routes/mission-control-routes.js";
import { registerTemplatesRoutes } from "./routes/templates-routes.js";
import { registerAuditWebhooksRoutes } from "./routes/audit-webhooks-routes.js";
import {
  createAgentOsRuntime,
  registerAgentOsRoutes,
  resolveHubTrailsPath,
} from "./routes/agent-os-routes.js";
import { InboundTriggerStore } from "./inbound-triggers.js";
import { registerInboundTriggerRoutes } from "./routes/inbound-triggers-routes.js";
import { TemplateStore } from "./template-store.js";
import { AuditTrailStore, WebhookAndHookManager } from "./audit-webhooks.js";
import { LocalPluginManager } from "./local-plugin-manager.js";
import { LocalPluginRuntime } from "./local-plugin-runtime.js";
import { registerLocalPluginsRoutes } from "./routes/local-plugins-routes.js";
import { registerTraceRoutes } from "./routes/trace-routes.js";
import { registerUniversalGatewayRoutes } from "./routes/universal-gateway-routes.js";
import { EvalWorkbenchStore } from "./eval-workbench.js";
import { registerEvalRoutes } from "./routes/eval-routes.js";
import { registerHubRoutes } from "./routes/hub-routes.js";
import { registerSyncRoutes } from "./routes/sync-routes.js";
import { WorkflowStudioStore } from "./workflow-studio-store.js";
import { registerWorkflowStudioRoutes } from "./routes/workflow-studio-routes.js";
import {
  ScopedApiKeyManager,
  extractScopedApiToken,
  isScopedApiTokenFormat,
} from "./scoped-api-keys.js";
import { registerScopedOpenApiRoutes } from "./routes/scoped-openapi-routes.js";
import { registerTerminalRoutes } from "./routes/terminal-routes.js";
import { registerUrlFetchRoutes } from "./routes/url-fetch-routes.js";
import { registerScheduleRoutes } from "./routes/scheduled-routes.js";
import { registerTrailsRoutes } from "./routes/trails-routes.js";
import { registerArchiveRoutes } from "./routes/archive-routes.js";
import { registerSquadsRoutes } from "./routes/squads-routes.js";
import { registerIosSimulatorRoutes } from "./routes/ios-simulator-routes.js";
import { registerLlmConfigRoutes } from "./routes/llm-config-routes.js";
import { registerCliAccountsRoutes } from "./routes/cli-accounts-routes.js";
import { cliAccountManager, TurnTraceStore } from "@chat-sop/harness-pi";
import { registerSettingsBackupRoutes } from "./routes/settings-backup-routes.js";
import { registerContextRoutes } from "./routes/context-routes.js";
import { registerContextUsageRoutes } from "./routes/context-usage-routes.js";
import { registerAuthPolicyRoutes } from "./routes/auth-policy-routes.js";
import { registerArtifactRoutes } from "./routes/artifacts-routes.js";
import { registerArtifactAnnotationRoutes } from "./routes/artifact-annotation-routes.js";
import {
  ArtifactAnnotationsStore,
  computeFileFingerprint,
  formatVisualReviewText,
  type ArtifactAnnotationKind,
} from "./artifact-annotations-store.js";
import { registerAgent2ApiRoutes } from "./routes/agent2api-routes.js";
import { registerAndroidEmulatorRoutes } from "./routes/android-emulator-routes.js";
import { registerBlenderStudioRoutes } from "./routes/blender-studio-routes.js";
import { registerRoboticsLabRoutes } from "./routes/robotics-lab-routes.js";
import { registerDiagnosticsRoutes } from "./routes/diagnostics-routes.js";
import { registerLanRoutes } from "./routes/lan-routes.js";
import { registerCapabilitiesRoutes } from "./routes/capabilities-routes.js";
import { registerBuiltinBrowserRoutes } from "./routes/builtin-browser-routes.js";
import { registerBrowserExtensionsRoutes } from "./routes/browser-extensions-routes.js";
import { registerBrowserExpansionRoutes } from "./routes/browser-expansion-routes.js";
import { registerBrowserSessionRoutes } from "./routes/browser-session-routes.js";
import { BrowserExtensionsManager } from "./browser-extensions.js";
import { BrowserSessionVault } from "./browser-session-vault.js";
import { BrowserAdblockStore } from "./browser-adblock.js";
import { BrowserUserscriptsStore } from "./browser-userscripts.js";
import { BrowserPageWatchStore } from "./browser-page-watch.js";
import { BrowserArchiveStore } from "./browser-archive-store.js";
import { BrowserNetworkMockStore } from "./browser-network-mock.js";
import { BuiltinBrowserHub } from "./builtin-browser-hub.js";
import { WebSearchService } from "./web-search-service.js";
import { registerSetupRoutes } from "./routes/setup-routes.js";
import { registerRoomsRoutes } from "./routes/rooms-routes.js";
import { registerChatRoutes } from "./routes/chat-routes.js";
import { buildHostTelemetrySummary, computeLineDiff } from "./diagnostics-export.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const prototypeRoot = path.resolve(__dirname, "../../..");

function readAppVersionMeta(): {
  name: string;
  version: string;
  build: string;
  displayVersion: string;
} {
  let version = "1.1.0";
  let build = "052";
  try {
    const rawText = fs.readFileSync(path.join(prototypeRoot, "package.json"), "utf8").replace(/^\uFEFF/, "");
    const raw = JSON.parse(rawText) as {
      version?: string;
      tedcubBuild?: string;
    };
    if (raw.version && typeof raw.version === "string") version = raw.version.trim();
    if (raw.tedcubBuild && typeof raw.tedcubBuild === "string") build = raw.tedcubBuild.trim();
  } catch {
    // fallback to defaults
  }
  return {
    name: "Tedcub",
    version,
    build,
    displayVersion: `v${version} (${build})`,
  };
}

function computeBackendCodeMtimeMs(rootDir: string): number {
  let latestMs = 0;
  const checkFile = (filePath: string) => {
    try {
      const st = fs.statSync(filePath);
      if (st.mtimeMs > latestMs) latestMs = st.mtimeMs;
    } catch {
      // ignore missing paths
    }
  };
  const walkSrc = (dirPath: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") {
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkSrc(fullPath);
      } else if (
        entry.isFile() &&
        !entry.name.startsWith("verify-") &&
        !entry.name.startsWith("bench-") &&
        (entry.name.endsWith(".ts") || entry.name.endsWith(".mts") || entry.name.endsWith(".mjs") || entry.name.endsWith(".json"))
      ) {
        checkFile(fullPath);
      }
    }
  };
  checkFile(path.join(rootDir, "package.json"));
  checkFile(path.join(rootDir, "packages", "server", "dist", "server.mjs"));
  for (const pkg of ["sop-kernel", "harness-auth", "provider-plugins", "harness-pi", "server"]) {
    walkSrc(path.join(rootDir, "packages", pkg, "src"));
  }
  return Math.round(latestMs);
}

const serverStartedAtMs = Date.now();
const serverBootCodeMtimeMs = computeBackendCodeMtimeMs(prototypeRoot);

const appVersionMeta = readAppVersionMeta();
const isDevPrototype =
  !prototypeRoot.includes(".app/Contents/") &&
  fs.existsSync(path.join(prototypeRoot, "packages", "server", "src", "index.ts"));
let cachedBackendStaleProbe: { checkedAtMs: number; stale: boolean } | null = null;
let backendWatchedStale = false;
let backendWatchActive = false;
const backendCodeWatchers: fs.FSWatcher[] = [];

function startBackendCodeWatchers(): void {
  if (!isDevPrototype || backendWatchActive) return;
  const isRelevantSourceFile = (filename: string | Buffer | null): boolean => {
    if (!filename) return true;
    const rel = String(filename).replace(/\\/g, "/");
    const base = rel.slice(rel.lastIndexOf("/") + 1);
    if (
      !base ||
      base.startsWith(".") ||
      base.startsWith("verify-") ||
      base.startsWith("bench-") ||
      rel.includes("/node_modules/") ||
      rel.includes("/dist/")
    ) {
      return false;
    }
    return (
      base.endsWith(".ts") ||
      base.endsWith(".mts") ||
      base.endsWith(".mjs") ||
      base.endsWith(".json")
    );
  };
  try {
    const pkgJsonPath = path.join(prototypeRoot, "package.json");
    if (fs.existsSync(pkgJsonPath)) {
      const w = fs.watch(pkgJsonPath, () => {
        backendWatchedStale = true;
      });
      w.unref();
      backendCodeWatchers.push(w);
    }
    const distDir = path.join(prototypeRoot, "packages", "server", "dist");
    if (fs.existsSync(distDir)) {
      const w = fs.watch(distDir, (_ev, fname) => {
        if (!fname || String(fname) === "server.mjs") {
          backendWatchedStale = true;
        }
      });
      w.unref();
      backendCodeWatchers.push(w);
    }
    for (const pkg of ["sop-kernel", "harness-auth", "provider-plugins", "harness-pi", "server"]) {
      const srcDir = path.join(prototypeRoot, "packages", pkg, "src");
      if (!fs.existsSync(srcDir)) continue;
      const w = fs.watch(srcDir, { recursive: true }, (_ev, fname) => {
        if (isRelevantSourceFile(fname)) {
          backendWatchedStale = true;
        }
      });
      w.unref();
      backendCodeWatchers.push(w);
    }
    backendWatchActive = backendCodeWatchers.length > 0;
  } catch {
    for (const w of backendCodeWatchers.splice(0)) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    backendWatchActive = false;
  }
}

startBackendCodeWatchers();

function isBackendCodeStale(): boolean {
  if (!isDevPrototype) return false;
  if (backendWatchActive) return backendWatchedStale;
  const now = Date.now();
  if (cachedBackendStaleProbe && now - cachedBackendStaleProbe.checkedAtMs < 5000) {
    return cachedBackendStaleProbe.stale;
  }
  const latestMeta = readAppVersionMeta();
  const versionChanged =
    latestMeta.version !== appVersionMeta.version || latestMeta.build !== appVersionMeta.build;
  const codeChanged = computeBackendCodeMtimeMs(prototypeRoot) > serverBootCodeMtimeMs + 1500;
  const stale = versionChanged || codeChanged;
  cachedBackendStaleProbe = { checkedAtMs: now, stale };
  return stale;
}
// Zero-path-leak handle for agents: `node "$TEDCUB_DETACH_SCRIPT" --log <file> -- <cmd>` launches long jobs
// in their own session so they survive the agy daemon's process-group cleanup (macOS has no `setsid`).
if (!process.env.TEDCUB_DETACH_SCRIPT) {
  const detachScript = path.join(prototypeRoot, "scripts", "detach.mjs");
  if (fs.existsSync(detachScript)) process.env.TEDCUB_DETACH_SCRIPT = detachScript;
}
const defaultDataDir = process.env.TEDCUB_DATA_DIR?.trim()
  ? path.resolve(process.env.TEDCUB_DATA_DIR.trim())
  : path.resolve(prototypeRoot, "../data");
if (!process.env.TEDCUB_RUNTIME_JOBS_FILE) {
  process.env.TEDCUB_RUNTIME_JOBS_FILE = path.join(defaultDataDir, "runtime-jobs.json");
}

// Load user-persistent .env inside dataDir first (survives app bundle auto-updates),
// then fall back to prototypeRoot/.env for any unset defaults without overriding explicit env vars.
dotenv.config({ path: path.join(defaultDataDir, ".env") });
dotenv.config({ path: path.join(prototypeRoot, ".env") });

const port = Number(process.env.PORT || 3789);
const softLimit = Number(process.env.ROLLOVER_SOFT_TOKEN_LIMIT || 60000);
const windowTurns = Number(process.env.ROLLOVER_WINDOW_TURNS || 6);
const sopHubDir = process.env.SOP_HUB_DIR?.trim() || null;
const sopCoreDir = process.env.SOP_CORE_DIR?.trim() || null;

const kernel = new SopKernel({
  dataDir: defaultDataDir,
  rolloverSoftTokenLimit: Number.isFinite(softLimit) && softLimit > 0 ? softLimit : 60000,
  rolloverWindowTurns: Number.isFinite(windowTurns) && windowTurns > 0 ? windowTurns : 6,
  sopHubDir,
  sopCoreDir,
});

const llmConfigStore = createLlmConfigStore(path.join(defaultDataDir, "tedcub-llm-config.json"));
const llmConfigFilePath = llmConfigStore.filePath;
const standaloneProviders = new StandaloneProviderManager(llmConfigStore);
const asrConfigStore = new AsrConfigStore(path.join(defaultDataDir, "tedcub-asr-config.json"));
const githubMirrorStore = new GithubMirrorConfigStore(path.join(defaultDataDir, "tedcub-github-mirrors.json"));
setGlobalGithubMirrorStore(githubMirrorStore);
const androidEmulatorPlugin = new AndroidEmulatorPluginManager(defaultDataDir);
const blenderStudioPlugin = new BlenderStudioPluginManager(defaultDataDir);
const roboticsLabPlugin = new RoboticsLabPluginManager({
  dataDir: defaultDataDir,
  workspaceRoot: process.cwd(),
});
const roomWorkspaceStore = new RoomWorkspaceStore(defaultDataDir);
kernel.setExplicitRoomWorkDirResolver((roomId) => roomWorkspaceStore.resolveExplicitDir(roomId));

function normalizeEngineMode(raw: unknown): EngineMode {
  if (
    raw === "gemini-cli" ||
    raw === "deepseek-harness" ||
    raw === "claude-cli" ||
    raw === "codebuddy-cli" ||
    raw === "codex-cli" ||
    raw === "opencode-cli" ||
    raw === "ninerouter" ||
    raw === "zengate" ||
    raw === "ollama" ||
    raw === "openai-compatible" ||
    raw === "demo"
  ) {
    return raw;
  }
  return "demo";
}

// The store's raw `load()` preserves unknown fields for round-trip persistence; boot/engine
// consumes the sanitized view so damaged nested values can never throw during bootstrap.
const persistedLlm = llmConfigStore.loadNormalized();
cliAccountManager.configure(persistedLlm?.cliAccounts);
cliAccountManager.importHealth(persistedLlm?.cliAccountHealth);
cliAccountManager.setHealthChangeHook(() => {
  llmConfigStore.save({ cliAccountHealth: cliAccountManager.exportHealth() });
});
const initialLlmMode =
  (persistedLlm?.mode as EngineMode | undefined) ||
  (process.env.LLM_MODE as EngineMode | undefined);
const initialLlmBaseUrl = persistedLlm?.baseUrl || process.env.LLM_BASE_URL || "";
const initialLlmApiKey = persistedLlm?.apiKey || process.env.LLM_API_KEY || "";
const initialLlmModel =
  persistedLlm?.model || process.env.LLM_MODEL || "";

const engine = new ChatSopEngine(kernel, {
  mode: initialLlmMode,
  apiProtocol: isApiProtocol(persistedLlm?.apiProtocol) ? persistedLlm.apiProtocol : undefined,
  apiVersion: typeof persistedLlm?.apiVersion === "string" ? persistedLlm.apiVersion : undefined,
  baseUrl: initialLlmBaseUrl,
  apiKey: initialLlmApiKey,
  model: initialLlmModel,
  ...(persistedLlm?.reasoningEffort ? { reasoningEffort: persistedLlm.reasoningEffort } : {}),
  ...(typeof persistedLlm?.fastMode === "boolean" ? { fastMode: persistedLlm.fastMode } : {}),
});

engine.setOnLastWorkingChanged((route) => {
  llmConfigStore.save({ lastWorking: route });
});

engine.setOnActiveLlmChanged(() => {
  const cfg = engine.getLlmPublicConfig();
  const fbCfg = engine.getPersistedFallbackConfig();
  const snapshot = engine.getPersistedModulesSnapshot();
  llmConfigStore.save({
    mode: cfg.mode,
    apiProtocol: cfg.apiProtocol,
    apiVersion: cfg.apiVersion || undefined,
    ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}),
    model: cfg.model,
    reasoningEffort: cfg.reasoningEffort,
    ...(typeof cfg.fastMode === "boolean" ? { fastMode: cfg.fastMode } : {}),
    // Keep the top-level key in lockstep with the active Model API slot so a cleared or
    // rotated key can never survive in tedcub-llm-config.json and be reused on restart.
    apiKey: cfg.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
    modules: snapshot,
    fallbackModule: fbCfg.fallbackModule,
    lastWorking: fbCfg.lastWorking,
  });
});

// Zero-config modular bootstrap:
// - Restores saved module toggles & fallback safety net if present, or auto-enables detected local CLIs + available free pool (9Router #1 -> ZenGate #2)
// - Self-heals stale disabled/missing CLI toggles and warms enabled free gateways in background
engine
  .bootstrapEnabledModules(persistedLlm?.modules, {
    fallbackModule: persistedLlm?.fallbackModule ?? null,
    lastWorking: persistedLlm?.lastWorking ?? null,
  })
  .then(({ changed, modules }) => {
    const cfg = engine.getLlmPublicConfig();
    const fbCfg = engine.getPersistedFallbackConfig();
    const enabledNames = modules
      .filter((m) => m.enabled && m.available)
      .map((m) => m.id)
      .join(", ");
    if (changed) {
      const snapshot = engine.getPersistedModulesSnapshot();
      llmConfigStore.save({
        mode: cfg.mode,
        apiProtocol: cfg.apiProtocol,
        apiVersion: cfg.apiVersion || undefined,
        baseUrl: cfg.baseUrl || persistedLlm?.baseUrl,
        model: cfg.model,
        reasoningEffort: cfg.reasoningEffort,
        ...(typeof cfg.fastMode === "boolean" ? { fastMode: cfg.fastMode } : {}),
        apiKey: cfg.mode === "openai-compatible" ? (snapshot["openai-compatible"]?.apiKey ?? "") : "",
        modules: snapshot,
        fallbackModule: fbCfg.fallbackModule,
        lastWorking: fbCfg.lastWorking,
      });
    }
    console.log(
      `[Modules] active=${cfg.mode} (${cfg.model}) | enabled=[${enabledNames || "demo"}] | fallback=${cfg.fallback?.effectiveModuleId || "none"} (${cfg.fallback?.effectiveReason || "none"})`,
    );
  })
  .catch((err) => {
    console.warn("Provider modules bootstrap warning:", err);
  });

const app = new Hono();
const agentOsRuntime = createAgentOsRuntime(defaultDataDir);
app.onError((err, c) => {
  if (err instanceof SyntaxError) {
    return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
  }
  console.error("[server] unhandled route error:", err);
  try {
    const reqPath = c.req.path || "/unknown";
    const method = c.req.method || "GET";
    const msg = err instanceof Error ? err.message : String(err);
    agentOsRuntime.evolution.record(
      {
        fingerprint: `backend:500:${method}:${reqPath}:${msg.slice(0, 60)}`,
        source: "backend_runtime",
        category: "backend",
        severity: "P0",
        title: `后端接口 500 异常 (${method} ${reqPath})`,
        titleEn: `Backend 500 error (${method} ${reqPath})`,
        evidence: `${method} ${reqPath} -> ${msg}`,
        stack: err instanceof Error ? err.stack : undefined,
        recommendation: "检查该路由的边界参数与依赖服务状态，补充异常兜底与回归单测。",
        recommendationEn: "Inspect route input guards and dependencies, add graceful error handling and a regression test.",
        promptForAi: `后端路由 ${method} ${reqPath} 抛出未捕获 500 异常：${msg}。请定位根因、修复并补充边界测试。`,
      },
      "backend_error_handler",
    );
  } catch {
    // non-fatal
  }
  return c.json({ ok: false, error: "Internal server error" }, 500);
});
const templateStore = new TemplateStore(defaultDataDir);
const auditStore = new AuditTrailStore(defaultDataDir);
const usageAlertStore = new UsageAlertStore(defaultDataDir);
const localPluginManager = new LocalPluginManager(defaultDataDir);
const localPluginRuntime = new LocalPluginRuntime(localPluginManager);
const turnTraceStore = new TurnTraceStore(40);
const evalWorkbenchStore = new EvalWorkbenchStore(defaultDataDir);
const workflowStore = new WorkflowStudioStore(defaultDataDir);
const inboundTriggerStore = new InboundTriggerStore(defaultDataDir);
const scopedApiKeyManager = new ScopedApiKeyManager(defaultDataDir);
const webhookManager = new WebhookAndHookManager(
  defaultDataDir,
  auditStore,
  (roomId) => (roomId ? kernel.getRoom(roomId)?.name : undefined),
);
const inflightTurnHooks = createInflightTurnHooks(kernel);
const activeTurnHub = new ActiveTurnHub({
  onRunBound: (run) => {
    inflightTurnHooks.onRunBound?.(run);
    if (run.roomId) {
      void localPluginRuntime.dispatchEventHooks("turn_start", {
        roomId: run.roomId,
        runId: run.runId,
      });
      webhookManager.dispatchEvent({
        event: "turn.started",
        roomId: run.roomId,
        runId: run.runId,
        source: run.source || "chat",
        status: "running",
        model: run.model,
        textPreview: String(run.userText || "").replace(/\s+/g, " ").trim().slice(0, 240),
      });
    }
  },
  onRunEvent: (run, ev) => {
    inflightTurnHooks.onRunEvent?.(run, ev);
    if (ev.type === "permission_request" && run.roomId) {
      webhookManager.dispatchEvent({
        event: "approval.requested",
        roomId: run.roomId,
        runId: run.runId,
        status: "waiting_approval",
        textPreview: ev.request.title || ev.request.toolName,
      });
    }
  },
  onRunFinished: (roomId, runId, meta) => {
    inflightTurnHooks.onRunFinished?.(roomId, runId, meta);
    const roomName = kernel.getRoom(roomId)?.name || roomId;
    const status = meta?.status || "done";
    const event =
      status === "error"
        ? "turn.failed"
        : status === "aborted"
          ? "turn.aborted"
          : "turn.completed";
    auditStore.record({
      category: "turn",
      action: event,
      outcome: status === "error" ? "error" : status === "aborted" ? "info" : "ok",
      roomId,
      roomName,
      title:
        status === "error"
          ? `回合失败 · ${roomName}`
          : status === "aborted"
            ? `回合中止 · ${roomName}`
            : `回合完成 · ${roomName}`,
      detail: meta?.error || meta?.abortReason || meta?.textPreview || undefined,
      durationMs: meta?.durationMs,
      meta: {
        runId: runId || null,
        source: meta?.source || "chat",
        model: meta?.model || null,
      },
    });
    webhookManager.dispatchEvent({
      event,
      roomId,
      roomName,
      runId,
      source: meta?.source || "chat",
      status,
      model: meta?.model,
      durationMs: meta?.durationMs,
      error: meta?.error,
      abortReason: meta?.abortReason,
      textPreview: meta?.textPreview,
    });
  },
});
const squadRunner = new SquadPipelineRunner({ kernel, engine, activeTurnHub });
reconcileInterruptedTurns(kernel);
const schedulerRunner = new SchedulerRunner({
  kernel,
  engine,
  activeTurnHub,
  resourceGate,
  onRoomMessagesChanged: emitRoomMessagesUpdated,
});
const sopMaintenance = createSopMaintenanceManager(
  kernel,
  defaultDataDir,
  async ({ personaId, prompt }) => {
    const rooms = kernel.listRooms();
    const targetRoom = rooms.find(
      (r) =>
        r.kind !== "group" &&
        !r.parentGroupId &&
        !r.archived &&
        !r.deletedAt &&
        r.primaryPersonaId === personaId,
    );
    if (!targetRoom) return null;
    if (activeTurnHub.getRunningRun(targetRoom.id)) return null;
    const persona = kernel.getPersona(personaId);
    kernel.createScheduledTask({
      roomId: targetRoom.id,
      personaId,
      personaName: persona?.name,
      personaAvatar: persona?.avatar,
      mode: "execute",
      kind: "once",
      purpose: "user_task",
      title: "SOP 慢黏菌周期整理",
      prompt,
      runAt: new Date(Date.now() + 1000).toISOString(),
    });
    schedulerRunner.nudge();
    return targetRoom.id;
  },
);
function emitListenerSet<T>(listeners: Set<(payload: T) => void>, payload: T): void {
  for (const fn of Array.from(listeners)) {
    try {
      fn(payload);
    } catch {
      listeners.delete(fn);
    }
  }
}

const roomUpdateListeners = new Set<(room: VirtualRoom) => void>();
function emitRoomUpdated(room: VirtualRoom): void {
  activeTurnHub.syncRoom(room);
  emitListenerSet(roomUpdateListeners, room);
}

const roomDeleteListeners = new Set<(roomId: string) => void>();
function emitRoomDeleted(roomId: string): void {
  emitListenerSet(roomDeleteListeners, roomId);
}

const roomMessagesUpdateListeners = new Set<(ev: { roomId: string; room?: VirtualRoom }) => void>();
function emitRoomMessagesUpdated(roomId: string, room?: VirtualRoom): void {
  emitListenerSet(roomMessagesUpdateListeners, { roomId, room });
}

const lanAccess = new LanAccessManager(defaultDataDir);
const lanLoginLimiter = new LanLoginRateLimiter();
// Explicit trusted reverse-proxy IPs (comma-separated env). Empty default = socket only,
// so client-supplied X-Forwarded-For / CF-Connecting-IP headers are ignored unless the
// immediate peer is listed here.
const trustedProxyIps = parseTrustedProxyIps(process.env[TRUSTED_PROXY_IPS_ENV]);
// Optional explicit opt-in for a proxy that sets exactly one client-IP header
// (e.g. cf-connecting-ip). Unset = trusted proxies only contribute X-Forwarded-For.
const trustedProxyClientHeader = process.env[TRUSTED_PROXY_CLIENT_HEADER_ENV];
const staticCompression = new StaticCompressionCache();

const sleepGuard = new SleepGuard({
  listRooms: () => kernel.listRooms(),
  listRunningTurnRoomIds: () => activeTurnHub.listRunningRoomIds(),
  listRunningInteractiveTurnRoomIds: () => activeTurnHub.listRunningInteractiveRoomIds(),
  isSquadGroupRunning: (groupRoomId) => squadRunner.isGroupRunning(groupRoomId),
  hasRunningScheduledWork: () => {
    if (activeTurnHub.hasRunningScheduleTurn()) return true;
    // Hold sleep-guard across detached background jobs, pending `self_check` hops, and open
    // `active` / `waiting_job` goals — releasing immediately once paused/done/stopped/failed.
    try {
      if (resourceGate.listDetachedJobs().length > 0) return true;
    } catch {
      // non-fatal
    }
    try {
      const pendingSelfChecks = kernel
        .listScheduledTasks({ status: "active" })
        .some((t) => t.purpose === "self_check");
      if (pendingSelfChecks) return true;
    } catch {
      // non-fatal
    }
    try {
      return kernel
        .listOpenRoomGoals()
        .some((g) => g.state === "active" || g.state === "waiting_job");
    } catch {
      return false;
    }
  },
  getGlobalMode: () => lanAccess.getEffectiveSleepGuardMode(),
  getGlobalIdleTimeoutMs: () => lanAccess.getEffectiveSleepGuardIdleMs(),
  autoResetDelayMs: 300,
  onAutoResetRooms: (roomIds) => {
    for (const roomId of roomIds) {
      const existing = kernel.getRoom(roomId);
      if (!existing || !existing.preventSleep || existing.archived) continue;
      try {
        const updated = kernel.updateRoom(roomId, { preventSleep: false });
        console.log(`[SleepGuard] auto-reset preventSleep=false for finished room=${roomId}`);
        emitRoomUpdated(updated);
      } catch {
        // ignore concurrently deleted rooms
      }
    }
  },
});
activeTurnHub.subscribeGlobalStatus((ev) => {
  const isSupersededAbort =
    ev.status === "aborted" &&
    (ev.abortReason === "user_append_steer" || ev.abortReason === "superseded_by_new_turn");
  sleepGuard.sync(
    isSupersededAbort ? { suppressAutoResetRoomIds: [ev.roomId] } : undefined,
  );
});
squadRunner.subscribeRunningState(() => {
  sleepGuard.sync();
});
squadRunner.subscribe(() => {
  sleepGuard.sync();
});
kernel.onScheduledTasksChanged(() => {
  sleepGuard.sync();
});
const iosSimulatorPlugin = new IosSimulatorPluginManager({ dataDir: defaultDataDir });
engine.setIosSimulatorPlugin(iosSimulatorPlugin);
const coreCapabilities = new CoreCapabilitiesManager({ dataDir: defaultDataDir });
engine.setCoreCapabilities(coreCapabilities);

// Startup auto-sync for local AgentLimb extension copy (silent no-op for Web Store users)
try {
  const extSync = coreCapabilities.syncInstalledAgentLimbExtensionIfOutdated();
  if (extSync.synced) {
    console.log(
      `[Tedcub] Auto-synced local AgentLimb extension: v${extSync.previousVersion || "unknown"} -> v${extSync.version || "latest"}`,
    );
  }
} catch {
  // non-fatal startup sync
}

// Background once-per-app-version sync for installed & enabled iOS Simulator plugin
setImmediate(() => {
  const appMeta = readAppVersionMeta();
  void iosSimulatorPlugin
    .syncOnAppUpgrade(appMeta.displayVersion)
    .then((res) => {
      if (res.updated) {
        console.log(
          `[Tedcub] Auto-updated iOS Simulator plugin: ${res.previousSha?.slice(0, 7) || "unknown"} -> ${res.currentSha?.slice(0, 7) || "latest"}`,
        );
      }
    })
    .catch(() => {
      // non-fatal offline / git failure
    });
});
const mcpAuthToken = crypto.randomBytes(20).toString("hex");
app.use(
  "/api/*",
  cors({
    origin: (origin) => {
      if (!origin) return undefined;
      const cfg = lanAccess.getConfig();
      return isAllowedLocalOrLanOrigin(origin, cfg.enabled, cfg.customRemoteUrl, port)
        ? origin
        : undefined;
    },
    credentials: true,
  }),
);

// Bound request bodies before any API route runs. The LAN login endpoint gets a much
// smaller limit and is registered first so it is evaluated before the global 16MB cap.
app.use(
  "/api/lan/login",
  bodyLimit({
    maxSize: 8 * 1024,
    onError: (c) => c.json({ ok: false, error: "请求体过大（上限 8KB）", code: "BODY_TOO_LARGE" }, 413),
  }),
);
app.use(
  "/api/*",
  bodyLimit({
    maxSize: 16 * 1024 * 1024,
    onError: (c) =>
      c.json({ ok: false, error: "请求体过大（上限 16MB）", code: "BODY_TOO_LARGE" }, 413),
  }),
);

// Streaming-safe Brotli/Gzip API response compression (>= 1 KB JSON/text; skips SSE & binary)
app.use("/api/*", createApiCompressionMiddleware());

// Reject tiny malformed or non-object JSON payloads (e.g. `null`, `[]`, primitives, `{bad`)
// without buffering large uploads. Empty bodies pass through for action endpoints.
app.use("/api/*", async (c, next) => {
  const method = c.req.method;
  if (method === "POST" || method === "PUT" || method === "PATCH") {
    const reqPath = c.req.path;
    if (reqPath !== "/api/mcp") {
      const contentType = (c.req.header("content-type") || "").toLowerCase();
      const rawLen = c.req.header("content-length");
      const contentLen = rawLen !== undefined ? Number(rawLen) : NaN;
      if (contentType.includes("application/json") && Number.isFinite(contentLen) && contentLen > 0 && contentLen <= 64) {
        const text = (await c.req.raw.clone().text()).trim();
        if (text.length > 0) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            return c.json({ ok: false, error: "Invalid JSON payload" }, 400);
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return c.json({ ok: false, error: "Invalid JSON object payload" }, 400);
          }
        }
      }
    }
  }
  await next();
});

function getRemoteAddressFromContext(c: Context): string {
  const envObj = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  if (!envObj?.incoming) {
    // Synthetic Hono `app.request(...)` calls without a Node HTTP socket have no `incoming`.
    return "127.0.0.1";
  }
  return envObj.incoming.socket?.remoteAddress || "";
}

function isLocalDesktopRequest(c: Context): boolean {
  return isDirectLoopbackRequest({
    remoteAddress: getRemoteAddressFromContext(c),
    hostHeader: c.req.header("host"),
    originHeader: c.req.header("origin"),
    expectedPort: port,
    getHeader: (name) => c.req.header(name),
  });
}

function isTrustedDesktopOrAuthenticatedRemote(c: Context): boolean {
  if (isLocalDesktopRequest(c)) return true;
  if (!lanAccess.getConfig().enabled) return false;
  return lanAccess.isRequestAuthenticated({
    cookieHeader: c.req.header("cookie"),
  });
}

function isRequestHttps(c: Context): boolean {
  const remoteRaw = getRemoteAddressFromContext(c).trim();
  const remoteNorm = remoteRaw.replace(/^::ffff:/i, "");
  if (trustedProxyIps.length > 0 && (trustedProxyIps.includes(remoteRaw) || trustedProxyIps.includes(remoteNorm))) {
    const fwdProto = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (fwdProto === "https") return true;
    const cfVisitor = c.req.header("cf-visitor") ?? "";
    if (cfVisitor.includes('"https"')) return true;
  }
  return c.req.url.toLowerCase().startsWith("https://");
}

app.use("/api/*", async (c, next) => {
  const isLoopback = isLocalDesktopRequest(c);
  const reqPath = c.req.path;
  const method = c.req.method.toUpperCase();
  if (!isLoopback) {
    // External HMAC-authenticated inbound webhook endpoint bypasses LAN UI cookie auth;
    // the route itself enforces `exposeToNetwork`, 256KB body limit, rate limit, HMAC, and replay checks.
    const isInboundWebhook = method === "POST" && reqPath.startsWith("/api/hooks/in/");
    if (!isInboundWebhook) {
      if (!lanAccess.getConfig().enabled) {
        return c.json({ error: "LAN access is disabled" }, 403);
      }
      if (
        reqPath !== "/api/lan/status" &&
        reqPath !== "/api/lan/login" &&
        reqPath !== "/api/lan/logout"
      ) {
        if (reqPath === "/api/mcp") {
          return c.json({ error: "MCP endpoint is localhost-only" }, 403);
        }
        // Scoped OpenAPI v1 endpoints: bypass LAN cookie auth only for public spec
        // discovery or requests carrying a `tcub_` scoped API token (route verifies
        // hash, scope, expiry, rate limit, and room allowlist).
        const isScopedOpenApiBypass =
          reqPath === "/api/v1/openapi.json" ||
          (reqPath.startsWith("/api/v1/") &&
            isScopedApiTokenFormat(
              extractScopedApiToken({
                authorization: c.req.header("authorization"),
                xApiKey: c.req.header("x-tedcub-api-key") || c.req.header("x-api-key"),
              }),
            ));
        if (!isScopedOpenApiBypass) {
          const ok = lanAccess.isRequestAuthenticated({
            cookieHeader: c.req.header("cookie"),
          });
          if (!ok) {
            return c.json({ error: "LAN authentication required", lanAuthRequired: true }, 401);
          }
          // Block cross-site & same-host cross-port CSRF on mutating LAN-cookie requests.
          if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
            if (
              !isValidLanCsrfOrigin({
                originHeader: c.req.header("origin"),
                secFetchSiteHeader: c.req.header("sec-fetch-site"),
                hostHeader: c.req.header("host"),
              })
            ) {
              return c.json({ error: "Cross-origin LAN mutation blocked" }, 403);
            }
          }
          // Centralized default-deny LAN capability policy (fail closed for host-admin routes).
          if (!isLanRouteAllowed(method, reqPath)) {
            return c.json({ error: "此管理/宿主操作仅允许在本机桌面端执行" }, 403);
          }
        }
      }
    }
  }
  const isMutatingUserApi =
    (method === "POST" || method === "PATCH" || method === "PUT" || method === "DELETE") &&
    reqPath !== "/api/lan/login" &&
    reqPath !== "/api/lan/logout" &&
    reqPath !== "/api/runtime/trim-idle" &&
    reqPath !== "/api/runtime/system-wake" &&
    reqPath !== "/api/runtime/shell-session" &&
    reqPath !== "/api/plugins/ios-simulator/tab-closed" &&
    reqPath !== "/api/plugins/ios-simulator/sleep" &&
    reqPath !== "/api/mcp";
  const isRemoteRoomRead =
    !isLoopback &&
    method === "GET" &&
    /^\/api\/rooms\/[^/]+\/messages$/.test(reqPath);
  if (isMutatingUserApi || isRemoteRoomRead) {
    sleepGuard.recordActivity();
  }
  return next();
});

let workspaceHost: ReturnType<typeof createWorkspaceHost> | null = null;

/**
 * Immediately terminates all background execution (turn controller, pending approvals,
 * active SSE turn hub state, and isolated child process group) for a room that is being
 * deleted, cleared, hidden, dissolved, or unfollowed.
 */
function terminateRoomBackgroundWork(
  roomId: string,
  reason: string,
  options?: { force?: boolean; clearSessionGrants?: boolean },
) {
  const shouldAbandonSquad =
    reason === "room_cleared" ||
    reason === "room_deleted" ||
    reason === "group_dissolved" ||
    reason === "room_archived";
  if (shouldAbandonSquad) {
    void squadRunner.abandonFlow(roomId).catch(() => {});
  } else {
    void squadRunner.stopFlowByRoom(roomId, "group", { reason }).catch(() => {});
  }
  if (shouldAbandonSquad || reason === "room_deleted") {
    schedulerRunner.cancelTasksForRoom(roomId);
    kernel.purgeScheduledTasksForRoom(roomId);
  }
  const execRes = engine.terminateRoomExecution(roomId, reason, options);
  const hubAborted = activeTurnHub.forceAbortRoom(roomId);
  sleepGuard.sync();
  if (
    execRes.abortedController ||
    execRes.terminatedExecutions > 0 ||
    execRes.disposedDaemons > 0 ||
    execRes.cancelledApprovals > 0 ||
    hubAborted
  ) {
    console.log(
      `[ProcessGuard] terminated room=${roomId} reason=${reason} execs=${execRes.terminatedExecutions} daemons=${execRes.disposedDaemons} approvals=${execRes.cancelledApprovals} pids=[${execRes.killedPids.join(",")}]`,
    );
  }
  return { ...execRes, hubAborted };
}

/**
 * Authoritative whitelist safeguard: compares every tracked active turn, approval, and
 * Tedcub-owned child process against the visible non-archived rooms in SopKernel.
 * Any background task belonging to a room the user can no longer see is killed immediately.
 */
function reconcileAllWithWhitelist(reason = "whitelist_reconcile") {
  const whitelist = engine.getVisibleRoomWhitelist();
  const engineRes = engine.reconcileActiveRoomsWithWhitelist(reason);
  const reapedHubRoomIds = activeTurnHub.reconcileWhitelist(whitelist);
  const totalReaped =
    engineRes.reapedCount +
    engineRes.abortedControllers.length +
    engineRes.cancelledApprovals +
    reapedHubRoomIds.length;
  if (totalReaped > 0) {
    console.log(
      `[ProcessGuard:Reaper] reason=${reason} reapedExecs=${engineRes.reapedCount} controllers=${engineRes.abortedControllers.length} hubRuns=${reapedHubRoomIds.length} approvals=${engineRes.cancelledApprovals} pids=[${engineRes.killedPids.join(",")}]`,
    );
  }
  return {
    ...engineRes,
    reapedHubRoomIds,
    whitelistCount: whitelist.size,
  };
}

const stopPeriodicWhitelistReaper = (() => {
  const intervalMs = Math.max(
    1_000,
    Number(process.env.PROCESS_WHITELIST_REAPER_MS || 5_000) || 5_000,
  );
  let timer: NodeJS.Timeout | null = null;
  let disposed = false;

  const hasActiveWork = () =>
    processGuard.getActiveCount() > 0 ||
    activeTurnHub.listRunningRoomIds().length > 0 ||
    engine.authManager.listPending().length > 0;

  const syncTimer = () => {
    if (disposed) return;
    if (hasActiveWork()) {
      if (!timer) {
        timer = setInterval(() => {
          try {
            reconcileAllWithWhitelist("periodic_whitelist_reaper");
          } catch (err) {
            console.warn("[ProcessGuard:Reaper] sweep warning:", err);
          } finally {
            if (!hasActiveWork() && timer) {
              clearInterval(timer);
              timer = null;
            }
          }
        }, intervalMs);
        timer.unref();
      }
    } else if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  const unsubGuard = processGuard.onActiveCountChange(() => syncTimer());
  const unsubTurns = activeTurnHub.subscribeGlobalStatus(() => syncTimer());
  syncTimer();

  return () => {
    disposed = true;
    unsubGuard();
    unsubTurns();
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };
})();

/**
 * Streams a server-owned ActiveTurnRun to a browser SSE subscriber.
 * Disconnecting/refreshing the browser tab ONLY unsubscribes this HTTP stream
 * and NEVER kills the underlying AI turn; only explicit POST /abort cancels it.
 */
function streamAttachedRunResponse(
  c: Context,
  run: ActiveTurnRun,
  options?: { emitSnapshotFirst?: boolean; kickoff?: () => void },
) {
  c.header("Content-Type", "text/event-stream; charset=utf-8");
  c.header("Cache-Control", "no-cache, no-transform");
  c.header("Connection", "keep-alive");
  c.header("X-Accel-Buffering", "no");
  c.header("X-Tedcub-Run-Id", run.runId);

  return streamSSE(c, async (stream) => {
    let writeChain = Promise.resolve();
    let closed = false;
    let resolveDone!: () => void;
    const donePromise = new Promise<void>((r) => {
      resolveDone = r;
    });

    let unsubscribe: (() => void) | null = null;
    const closeSubscriber = () => {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      unsubscribe = null;
      resolveDone();
    };

    const enqueue = (fn: () => Promise<unknown>) => {
      writeChain = writeChain
        .then(async () => {
          if (!closed) await fn();
        })
        .catch(() => {
          closeSubscriber();
        });
    };

    stream.onAbort(closeSubscriber);
    const reqSignal = c.req.raw.signal;
    if (reqSignal) {
      if (reqSignal.aborted) {
        closeSubscriber();
      } else {
        reqSignal.addEventListener("abort", closeSubscriber, { once: true });
      }
    }

    enqueue(() => stream.write(": connected\n\n"));
    enqueue(() =>
      stream.writeSSE({
        event: "run_started",
        data: JSON.stringify({
          type: "run_started",
          runId: run.runId,
          roomId: run.roomId,
          kind: run.kind,
        }),
      }),
    );

    const heartbeat = setInterval(() => {
      enqueue(() => stream.write(": ping\n\n"));
    }, 10_000);

    try {
      if (!closed) {
        if (options?.emitSnapshotFirst) {
          const snap = activeTurnHub.getSnapshot(run);
          enqueue(() =>
            stream.writeSSE({
              event: "turn_snapshot",
              data: JSON.stringify(snap),
            }),
          );
        }

        if (run.status !== "running") {
          if (run.terminalEvent) {
            const term = run.terminalEvent;
            enqueue(() =>
              stream.writeSSE({
                event: term.type,
                data: JSON.stringify(term),
              }),
            );
          }
          resolveDone();
        } else {
          unsubscribe = activeTurnHub.subscribe(run, (ev) => {
            enqueue(() =>
              stream.writeSSE({
                event: ev.type,
                data: JSON.stringify(ev),
              }),
            );
            if (
              ev.type === "done" ||
              ev.type === "aborted" ||
              ev.type === "error" ||
              ev.type === "review_done" ||
              ev.type === "review_aborted"
            ) {
              unsubscribe?.();
              unsubscribe = null;
              resolveDone();
            }
          });
          options?.kickoff?.();
        }

        await donePromise;
      }
    } finally {
      clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribe = null;
      if (reqSignal) {
        reqSignal.removeEventListener("abort", closeSubscriber);
      }
      await writeChain;
      closed = true;
    }
  });
}

// ==================== Health & Upstream SOP Core ====================

function getActiveTokenOptimizationState(options?: { syncIfAuto?: boolean }) {
  const ctx = kernel.getContextConfig();
  const llm = engine.getLlmPublicConfig();
  const mode = ctx.rolloverSoftTokenMode === "manual" ? "manual" : "auto";
  const resolved = resolveEffectiveSoftTokenLimit({
    mode,
    configuredLimit: ctx.rolloverSoftTokenLimit,
    provider: llm.mode,
    model: llm.model,
    modelTokenOverrides: ctx.modelTokenOverrides,
  });
  if (
    options?.syncIfAuto &&
    (resolved.activeOverride || (mode === "auto" && resolved.profile.matched)) &&
    resolved.effectiveLimit !== ctx.rolloverSoftTokenLimit
  ) {
    kernel.updateContextConfig({
      rolloverSoftTokenLimit: resolved.effectiveLimit,
    });
  }
  const latestCtx = kernel.getContextConfig();
  return {
    mode: latestCtx.rolloverSoftTokenMode === "manual" ? ("manual" as const) : ("auto" as const),
    configuredLimit: latestCtx.rolloverSoftTokenLimit,
    effectiveLimit: resolved.effectiveLimit,
    effectiveSource: resolved.source,
    modelKey: resolved.modelKey,
    activeOverride: resolved.activeOverride,
    presets: [...TOKEN_LIMIT_PRESETS],
    provider: llm.mode,
    model: llm.model,
    profile: resolved.profile,
  };
}

const CORE_RESTART_EXIT_CODE = 75;
const coreShellSupervised = process.env.TEDCUB_SHELL_SUPERVISED === "1";
let coreRestartTimer: NodeJS.Timeout | null = null;

const runtimeShellPid = (() => {
  const n = Number(process.env.TEDCUB_SHELL_PID);
  return Number.isInteger(n) && n > 0 ? n : null;
})();
const runtimeLoginSessionId =
  process.env.TEDCUB_LOGIN_SESSION_ID?.trim() ||
  (process.env.SECURITYSESSIONID?.trim() ? `sec-${process.env.SECURITYSESSIONID.trim()}` : null);

function scheduleIdleHealthRecoveryRestart(reason: string): boolean {
  if (!coreShellSupervised) return false;
  if (coreRestartTimer) return true;
  let idleStreak = 0;
  coreRestartTimer = setInterval(() => {
    const busy = activeTurnHub.listRunningRoomIds().length + engine.getActiveTurnCount();
    idleStreak = busy === 0 ? idleStreak + 1 : 0;
    if (idleStreak >= 2) {
      if (coreRestartTimer) {
        clearInterval(coreRestartTimer);
        coreRestartTimer = null;
      }
      console.warn(`[CoreHealth] all rooms idle; auto-restarting core to recover (${reason})`);
      handleGracefulShutdown(`health_recovery:${reason}`, CORE_RESTART_EXIT_CODE);
    }
  }, 1_000);
  coreRestartTimer.unref();
  return true;
}

const coreHealthMonitor = new CoreHealthMonitor({
  runtimeLoginSessionId,
  runtimeShellPid,
  shellSupervised: coreShellSupervised,
  onRequestAutoRestart: (reason) => scheduleIdleHealthRecoveryRestart(reason),
});

engine.setChannelHealthReporter({
  onAuthOrTlsFailure: (input) => {
    if (input.provider === "gemini-cli") {
      disposeIdleAgyAcpDaemons(true);
    }
    return coreHealthMonitor.reportChannelAuthOrTlsFailure(input);
  },
  onRecovered: (provider) => coreHealthMonitor.reportChannelRecovered(provider),
});

app.get("/api/health", async (c) => {
  await engine.refreshOllamaStateIfStale(10_000);
  const hub = kernel.getHubSnapshot();
  const sopCore = kernel.getUpstreamCoreStatus();
  const authPolicy = engine.authManager.getPolicy();
  const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: true });
  const [coreCapSnap, iosSimSnap] = await Promise.all([
    coreCapabilities.getStatus(false).catch(() => null),
    iosSimulatorPlugin.getStatus({ probeEnv: false }).catch(() => null),
  ]);
  return c.json({
    ok: true,
    app: appVersionMeta,
    capabilityVersions: {
      tedcub: appVersionMeta.displayVersion,
      sopCore: sopCore.version,
      piSdk: "0.73.1",
      cuaDriver: coreCapSnap?.desktop.version ?? null,
      agentlimb: coreCapSnap?.browser.version ?? null,
      iosSimulator: iosSimSnap?.installed ? (iosSimSnap.commitSha?.slice(0, 7) ?? "installed") : null,
    },
    runtime: {
      pid: process.pid,
      shellSupervised: coreShellSupervised,
      healthAlert: coreHealthMonitor.getVisibleAlert(),
      startedAtMs: serverStartedAtMs,
      prototypeRoot,
      dataDir: defaultDataDir,
      codeMtimeMs: serverBootCodeMtimeMs,
      isDevMode: isDevPrototype,
      backendStale: isBackendCodeStale(),
      activeTurnCount: activeTurnHub.listRunningRoomIds().length,
      sleepGuard: sleepGuard.getSnapshot(),
      trafficLight: resourceGate.getSnapshot(),
      lan: {
        enabled: lanAccess.getConfig().enabled,
        sleepGuardMode: lanAccess.getConfig().sleepGuardMode,
        sleepGuardIdleMinutes: lanAccess.getConfig().sleepGuardIdleMinutes,
      },
    },
    kernelConfig: kernel.getContextConfig(),
    tokenOptimization,
    llm: engine.getLlmPublicConfig(),
    modules: engine.getModulesPublicState(),
    providers: engine.listProviderPlugins(),
    detectedClis: detectInstalledExternalClis(),
    auth: {
      preset: authPolicy.preset,
      defaultPreset: authPolicy.preset,
      sandboxMode: authPolicy.sandboxMode,
      approvalPolicy: authPolicy.approvalPolicy,
      allowedDirectoriesCount: authPolicy.allowedDirectories.length,
      pendingCount: engine.authManager.listPending().length,
      governance: normalizeWorkspaceGovernance(authPolicy.governance),
    },
    sopCore,
    hub: {
      connected: hub.connected,
      hubName: hub.hubName,
      workspaceVersion: hub.workspaceVersion,
      nodeCount: hub.nodes.length,
      trailCount: hub.trails.length,
      mountsCount: hub.mounts.length,
      runsCount: hub.runsCount,
    },
  });
});

app.get("/api/hub", (c) => {
  return c.json({ hub: kernel.getHubSnapshot(), sopCore: kernel.getUpstreamCoreStatus() });
});

app.get("/api/sop/status", (c) => {
  return c.json({
    sopCore: kernel.getUpstreamCoreStatus(),
    hub: kernel.getHubSnapshot(),
  });
});

app.post("/api/sop/sync", async (c) => {
  let source: "local" | "upstream" = "local";
  try {
    const body = await c.req.json();
    if (body?.source === "upstream") source = "upstream";
  } catch {
    // default local
  }
  const result = await kernel.syncUpstreamCore(source);
  return c.json(result, result.ok ? 200 : 500);
});

app.post("/api/sop/activate", async (c) => {
  const body = await c.req.json();
  const query = String(body?.query || "*").trim();
  const locale = body?.locale ? normalizeAppLocale(body.locale) : undefined;
  const res = await kernel.activateSopForQuery(query, locale);
  return c.json(res);
});

app.get("/api/sop/check-update", async (c) => {
  const result = await kernel.checkUpstreamCoreUpdate();
  return c.json(result, result.ok ? 200 : 502);
});

app.get("/api/sop/topology", (c) => {
  const report = sopMaintenance.inspectOnly();
  return c.json({
    report,
    maintenanceConfig: sopMaintenance.getConfig(),
    defaultHubDir: resolveDefaultSopHubDir(defaultDataDir),
  });
});

app.post("/api/sop/hub/init", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can initialize SOP hub" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    dir?: string;
    workspaceMountPath?: string | null;
  };
  const targetDir =
    typeof body.dir === "string" && body.dir.trim()
      ? path.resolve(body.dir.trim())
      : resolveDefaultSopHubDir(defaultDataDir);
  const currentWsRoot = kernel.getContextConfig().workspaceRootDir;
  const initResult = initStandardSopHub(targetDir, {
    workspaceMountPath:
      typeof body.workspaceMountPath === "string" && body.workspaceMountPath.trim()
        ? body.workspaceMountPath.trim()
        : currentWsRoot,
  });
  kernel.updateContextConfig({ sopHubDir: initResult.hubDir });
  const report = sopMaintenance.inspectOnly();
  return c.json({
    ok: true,
    ...initResult,
    report,
    maintenanceConfig: sopMaintenance.getConfig(),
  });
});

app.get("/api/sop/file", (c) => {
  const hubDir = kernel.getContextConfig().sopHubDir;
  if (!hubDir) {
    return c.json({ error: "SOP hub is not mounted" }, 400);
  }
  const relPath = c.req.query("path") || "";
  try {
    const file = readSopHubFile(hubDir, relPath);
    return c.json({ ok: true, file });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post("/api/sop/file", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can edit SOP hub files" }, 403);
  }
  const hubDir = kernel.getContextConfig().sopHubDir;
  if (!hubDir) {
    return c.json({ error: "SOP hub is not mounted" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as { path?: string; content?: string };
  if (typeof body.path !== "string" || typeof body.content !== "string") {
    return c.json({ error: "path and content are required" }, 400);
  }
  try {
    const file = writeSopHubFile(hubDir, body.path, body.content);
    const report = sopMaintenance.inspectOnly();
    return c.json({ ok: true, file, report });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post("/api/sop/backprop", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can append SOP field notes" }, 403);
  }
  const hubDir = kernel.getContextConfig().sopHubDir;
  if (!hubDir) {
    return c.json({ error: "SOP hub is not mounted" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    path?: string;
    note?: string;
    author?: string;
    outcome?: "success" | "partial" | "failed" | "lesson";
    target?: string;
  };
  if (typeof body.path !== "string" || typeof body.note !== "string" || !body.note.trim()) {
    return c.json({ error: "path and non-empty note are required" }, 400);
  }
  try {
    const result = appendSopFieldNote(hubDir, {
      relativePath: body.path,
      note: body.note,
      author: body.author,
      outcome: body.outcome,
      target: body.target,
    });
    const report = sopMaintenance.inspectOnly();
    return c.json({ ok: true, ...result, report });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post("/api/sop/field-notes/reset", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can reset SOP field notes" }, 403);
  }
  const hubDir = kernel.getContextConfig().sopHubDir;
  if (!hubDir) {
    return c.json({ error: "SOP hub is not mounted" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as { path?: string };
  if (typeof body.path !== "string" || !body.path.trim()) {
    return c.json({ error: "path is required" }, 400);
  }
  try {
    const result = resetSopFieldNotes(hubDir, body.path);
    const report = sopMaintenance.inspectOnly();
    return c.json({ ok: true, ...result, report });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.post("/api/sop/node", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can create SOP nodes" }, 403);
  }
  const hubDir = kernel.getContextConfig().sopHubDir;
  if (!hubDir) {
    return c.json({ error: "SOP hub is not mounted" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    kind?: "master" | "shared";
    slug?: string;
    title?: string;
    summary?: string;
    sharedDeps?: string[];
  };
  if ((body.kind !== "master" && body.kind !== "shared") || !body.slug || !body.title) {
    return c.json({ error: "kind ('master' | 'shared'), slug, and title are required" }, 400);
  }
  try {
    const created = createSopHubNode(hubDir, {
      kind: body.kind,
      slug: body.slug,
      title: body.title,
      summary: body.summary,
      sharedDeps: Array.isArray(body.sharedDeps) ? body.sharedDeps : undefined,
    });
    const report = sopMaintenance.inspectOnly();
    return c.json({ ok: true, ...created, report });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

app.get("/api/storage/overview", (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can inspect local storage" }, 403);
  }
  const overview = inspectStorageOverview(defaultDataDir);
  return c.json({ ok: true, overview });
});

app.post("/api/storage/cleanup", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Only local desktop can run storage cleanup" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    action?: CleanupAction;
    rewindKeepDays?: number;
    rewindKeepFiles?: number;
    capturesKeepCount?: number;
  };
  const validActions = new Set<CleanupAction>([
    "rewind-prune",
    "captures-prune",
    "diagnostics-prune",
    "orphan-extensions",
    "sqlite-optimize",
    "all-safe",
  ]);
  const action = body.action && validActions.has(body.action) ? body.action : "all-safe";
  try {
    const result = runStorageCleanup(defaultDataDir, action, {
      rewindKeepDays: typeof body.rewindKeepDays === "number" ? body.rewindKeepDays : undefined,
      rewindKeepFiles: typeof body.rewindKeepFiles === "number" ? body.rewindKeepFiles : undefined,
      capturesKeepCount: typeof body.capturesKeepCount === "number" ? body.capturesKeepCount : undefined,
    });
    return c.json({ ok: true, ...result });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.get("/api/sop/maintenance-config", (c) => {
  return c.json({
    config: sopMaintenance.getConfig(),
  });
});

app.put("/api/sop/maintenance-config", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    enabled?: boolean;
    interval?: "weekly" | "biweekly" | "monthly" | "manual";
    deliveryMode?: "notify_only" | "dispatch_partner";
    targetPersonaId?: string | null;
  };
  const config = sopMaintenance.updateConfig({
    enabled: body.enabled,
    interval: body.interval,
    deliveryMode: body.deliveryMode,
    targetPersonaId: body.targetPersonaId,
  });
  return c.json({ config });
});

app.post("/api/sop/maintenance-check", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    allowDispatch?: boolean;
    locale?: string;
  };
  const locale = normalizeAppLocale(body.locale) === "en" ? "en" : "zh-CN";
  const outcome = await sopMaintenance.runPreFlightCheck({
    allowDispatch: body.allowDispatch === true,
    locale,
  });
  return c.json(outcome);
});

function parseSemverParts(raw: string): number[] {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^[vV]/, "");
  if (!cleaned) return [0];
  return cleaned.split(".").map((part) => {
    const m = part.match(/^\d+/);
    return m ? Number(m[0]) : 0;
  });
}

function isRemoteVersionNewer(
  remoteVersion: string,
  remoteBuild: number,
  localVersion: string,
  localBuild: number,
): boolean {
  const pa = parseSemverParts(remoteVersion);
  const pb = parseSemverParts(localVersion);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = i < pa.length ? pa[i] : 0;
    const vb = i < pb.length ? pb[i] : 0;
    if (va !== vb) return va > vb;
  }
  return remoteBuild > localBuild;
}

app.get("/api/update/check", async (c) => {
  const manifestUrl =
    process.env.TEDCUB_UPDATE_URL?.trim() ||
    "https://api.github.com/repos/DiXuanAoYi/tedcub_fix/releases/latest";
  const lang = c.req.query("lang") === "en" ? "en" : "zh-Hans";
  const currentVersion = appVersionMeta.version;
  const currentBuild = Number.parseInt(appVersionMeta.build, 10) || 1;
  const checkedAt = Date.now();

  try {
    const res = await fetch(manifestUrl, {
      cache: "no-store",
      headers: {
        Accept: "application/vnd.github+json, application/json",
        "User-Agent": `Tedcub/${currentVersion}`,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return c.json({
        status: res.status === 404 ? "up_to_date" : "error",
        currentVersion,
        currentBuild,
        progress: 0,
        checkedAt,
        manifestUrl,
        message:
          res.status === 404
            ? lang === "en"
              ? "You are on the latest version."
              : "当前已是最新版本"
            : lang === "en"
              ? `Update server unavailable (HTTP ${res.status})`
              : `更新服务暂不可用（HTTP ${res.status}）`,
      });
    }
    const rawJson = (await res.json()) as Record<string, any>;
    // Support both GitHub Releases API JSON and custom Tedcub version.json manifest
    let latestVersion = "";
    let remoteBuild = 0;
    let downloadUrl = "";
    let fallbackDownloadUrl: string | undefined;
    let releasePageUrl: string | undefined;
    let publishedAt: string | undefined;
    let sizeBytes: number | undefined;
    let notes: string | undefined;

    if (typeof rawJson.tag_name === "string") {
      latestVersion = rawJson.tag_name.trim().replace(/^v/i, "");
      releasePageUrl =
        typeof rawJson.html_url === "string"
          ? rawJson.html_url
          : "https://github.com/DiXuanAoYi/tedcub_fix/releases";
      downloadUrl = releasePageUrl;
      publishedAt = typeof rawJson.published_at === "string" ? rawJson.published_at : undefined;
      notes = typeof rawJson.body === "string" ? rawJson.body : undefined;
      if (Array.isArray(rawJson.assets) && rawJson.assets.length > 0) {
        const preferredExt =
          process.platform === "win32" ? /\.zip$|\.exe$|\.msi$/i : process.platform === "darwin" ? /\.dmg$|\.zip$/i : /\.appimage$|\.tar\.gz$/i;
        const matchedAsset =
          rawJson.assets.find((a: any) => typeof a?.name === "string" && preferredExt.test(a.name)) ||
          rawJson.assets[0];
        if (matchedAsset?.browser_download_url) {
          downloadUrl = String(matchedAsset.browser_download_url);
          if (typeof matchedAsset.size === "number") sizeBytes = matchedAsset.size;
        }
      }
    } else if (rawJson.product_id === "tedcub" && rawJson.latest_version && rawJson.download_url) {
      latestVersion = String(rawJson.latest_version);
      remoteBuild = Number(rawJson.latest_build) || 0;
      downloadUrl = String(rawJson.download_url);
      fallbackDownloadUrl = rawJson.fallback_download_url ? String(rawJson.fallback_download_url) : undefined;
      publishedAt = rawJson.published_at ? String(rawJson.published_at) : undefined;
      sizeBytes = typeof rawJson.size_bytes === "number" ? rawJson.size_bytes : undefined;
      notes = rawJson.notes?.[lang] ?? rawJson.notes?.["zh-Hans"] ?? rawJson.notes?.en;
      releasePageUrl =
        rawJson.release_page_url?.[lang] ??
        rawJson.release_page_url?.["zh-Hans"] ??
        rawJson.release_page_url?.en;
    } else {
      return c.json({
        status: "error",
        currentVersion,
        currentBuild,
        progress: 0,
        checkedAt,
        manifestUrl,
        message: lang === "en" ? "Invalid update manifest format" : "更新清单格式校验失败",
      });
    }

    const newer = isRemoteVersionNewer(latestVersion, remoteBuild, currentVersion, currentBuild);
    if (newer) {
      return c.json({
        status: "available",
        currentVersion,
        currentBuild,
        progress: 0,
        checkedAt,
        manifestUrl,
        message:
          lang === "en"
            ? `New version v${latestVersion}${remoteBuild ? ` (${remoteBuild})` : ""} available`
            : `发现新版本 v${latestVersion}${remoteBuild ? ` (${remoteBuild})` : ""}`,
        release: {
          version: latestVersion,
          build: remoteBuild,
          downloadUrl,
          ...(fallbackDownloadUrl ? { fallbackDownloadUrl } : {}),
          ...(publishedAt ? { publishedAt } : {}),
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
          ...(notes ? { notes } : {}),
          ...(releasePageUrl ? { releasePageUrl } : {}),
        },
      });
    }
    return c.json({
      status: "up_to_date",
      currentVersion,
      currentBuild,
      progress: 0,
      checkedAt,
      manifestUrl,
      message: lang === "en" ? "You are on the latest version." : "当前已是最新版本",
    });
  } catch (err) {
    return c.json({
      status: "error",
      currentVersion,
      currentBuild,
      progress: 0,
      checkedAt,
      manifestUrl,
      message:
        lang === "en"
          ? `Unable to reach update server (${(err as Error).message})`
          : `暂时无法连接更新服务器（${(err as Error).message}）`,
    });
  }
});

app.get("/api/sop/validate", (c) => {
  const result = kernel.validateSopHubGraph();
  return c.json(result);
});

app.post("/api/sop/backprop", async (c) => {
  const body = await c.req.json();
  const unitRef = String(body?.unitRef || "").trim();
  const title = String(body?.title || "").trim();
  const note = String(body?.note || "").trim();
  const result = kernel.backpropFieldNote(unitRef, title, note);
  return c.json(result, result.ok ? 200 : 400);
});

// ==================== Personas (Global First-Class Registry) ====================

app.get("/api/personas", (c) => {
  return c.json({ personas: kernel.listPersonas() });
});

app.post("/api/personas", async (c) => {
  const body = await c.req.json();
  const persona = kernel.createPersona({
    name: String(body.name || ""),
    role: body.role ? String(body.role) : undefined,
    bio: body.bio ? String(body.bio) : undefined,
    systemPrompt: body.systemPrompt ? String(body.systemPrompt) : undefined,
    avatar: body.avatar ? String(body.avatar) : undefined,
    accentColor: body.accentColor ? String(body.accentColor) : undefined,
    inContacts: typeof body.inContacts === "boolean" ? body.inContacts : undefined,
  });
  return c.json({ persona }, 201);
});

app.patch("/api/personas/:id", async (c) => {
  const personaId = c.req.param("id");
  const body = await c.req.json();
  try {
    const { persona, updatedRooms } = kernel.updatePersona(personaId, {
      name: typeof body.name === "string" ? body.name : undefined,
      avatar: typeof body.avatar === "string" ? body.avatar : undefined,
      role: typeof body.role === "string" ? body.role : undefined,
      bio: typeof body.bio === "string" ? body.bio : undefined,
      systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
      accentColor: typeof body.accentColor === "string" ? body.accentColor : undefined,
      inContacts: typeof body.inContacts === "boolean" ? body.inContacts : undefined,
    });
    for (const updatedRoom of updatedRooms) {
      emitRoomUpdated(updatedRoom);
    }
    return c.json({ persona, updatedRooms, rooms: kernel.listRooms(), personas: kernel.listPersonas() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/personas/:id/contacts", async (c) => {
  const personaId = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const inContacts = typeof body.inContacts === "boolean" ? body.inContacts : true;
  try {
    const res = kernel.setPersonaInContacts(personaId, inContacts);
    return c.json(res);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/personas/:id/open-direct", async (c) => {
  const personaId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    observeOnly?: boolean;
    groupRoomId?: string;
  };
  try {
    const res = kernel.openDirectChatForPersona(personaId, {
      observeOnly: Boolean(body?.observeOnly),
      groupRoomId: typeof body?.groupRoomId === "string" ? body.groupRoomId : undefined,
    });
    return c.json({ ...res, personas: kernel.listPersonas() });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 404);
  }
});

app.post("/api/personas/:id/unfollow", (c) => {
  const personaId = c.req.param("id");
  const affectedDirectRooms = kernel
    .listRooms()
    .filter((r) => r.kind === "direct" && (r.primaryPersonaId === personaId || r.personas.some((p) => p.id === personaId)))
    .map((r) => r.id);
  const res = kernel.unfollowPersona(personaId);
  if (!res.unfollowed) {
    return c.json({ error: "Persona not found" }, 404);
  }
  for (const rid of affectedDirectRooms) {
    terminateRoomBackgroundWork(rid, "persona_unfollowed", {
      force: true,
      clearSessionGrants: true,
    });
    emitRoomDeleted(rid);
  }
  reconcileAllWithWhitelist("persona_unfollowed");
  return c.json(res);
});

// ==================== Uploads & Safe Artifact Preview ====================
registerArtifactRoutes(app, {
  kernel,
  engine,
  prototypeRoot,
  defaultDataDir,
  computeLineDiff,
  blenderStudioPlugin,
  isLocalDesktopRequest,
  isUploadInActiveTurn: (storageName) => {
    const encodedUrl = `/api/uploads/${encodeURIComponent(storageName)}`;
    const rawUrl = `/api/uploads/${storageName}`;
    for (const roomId of activeTurnHub.listRunningRoomIds()) {
      const run = activeTurnHub.getRunningRun(roomId);
      const atts = run?.attachments;
      if (!atts?.length) continue;
      if (
        atts.some(
          (a) =>
            a.storageName === storageName ||
            a.url === encodedUrl ||
            a.url === rawUrl,
        )
      ) {
        return true;
      }
    }
    return false;
  },
});

const artifactAnnotationsStore = new ArtifactAnnotationsStore(defaultDataDir);
registerArtifactAnnotationRoutes(app, {
  store: artifactAnnotationsStore,
  resolveLocalPath: (rawPath) => {
    const trimmed = String(rawPath || "").trim();
    const uploadMatch = trimmed.match(/\/api\/uploads\/([^/?#]+)$/);
    if (uploadMatch) {
      try {
        return kernel.resolveUploadPath(decodeURIComponent(uploadMatch[1]));
      } catch {
        return null;
      }
    }
    if (path.isAbsolute(trimmed)) return path.resolve(trimmed);
    return null;
  },
  blenderRaycast: async ({ u, v }) => {
    const status = await blenderStudioPlugin.getStatus();
    if (!status.enabled || !status.live?.online) {
      return {
        ok: false,
        reason: "bridge_offline",
        message: "Blender 实时视口桥接未连接；请在 Blender 中启动 Tedcub Live Bridge 后再定位 3D 物体。",
      };
    }
    const res = await blenderStudioPlugin.sendLiveCommand("raycast_screen_point", { u, v });
    if (!res.ok) {
      return { ok: false, reason: "bridge_error", message: res.error || "射线查询失败" };
    }
    const data = (res.data || {}) as Record<string, unknown>;
    if (!data.hit) {
      return {
        ok: false,
        reason: String(data.reason || "miss"),
        message: data.reason === "no_active_camera" ? "当前 Blender 场景没有活动相机。" : "该坐标未命中任何 3D 物体。",
      };
    }
    return {
      ok: true,
      source: "blender_live",
      objectName: typeof data.object_name === "string" ? data.object_name : null,
      materialName: typeof data.material_name === "string" ? data.material_name : null,
      location: Array.isArray(data.location) ? (data.location as number[]) : null,
      normal: Array.isArray(data.normal) ? (data.normal as number[]) : null,
    };
  },
});

// ==================== Pi Layer Capabilities (Read-Only Surface) & Safe Artifact Preview ====================
app.get("/api/pi/capabilities", async (c) => {
  const iosStatus = await iosSimulatorPlugin.getStatus().catch(() => null);
  const coreCapabilitiesStatus = await coreCapabilities.getStatus(false).catch(() => null);
  const providerPlugins = engine.listProviderPlugins().map((p) => ({
    id: p.id,
    name: p.name,
    nameZh: p.nameZh,
    shortName: p.shortName,
    shortNameZh: p.shortNameZh,
    kind: p.kind,
    active: p.active,
    description: p.description,
    descriptionZh: p.descriptionZh,
    capabilities: {
      streamingThought: p.capabilities.streamingThought,
      permissionBridge: p.capabilities.permissionBridge,
      ownsHarnessTools: p.capabilities.ownsHarnessTools,
      usageSemantics: p.capabilities.usageSemantics,
    },
  }));
  const snapshot = getPiCapabilitiesSnapshot({
    sopHubDir: kernel.getConfig().sopHubDir || undefined,
    localMcpUrl: engine.getLocalMcpEndpoint()?.url,
    iosSimulatorEnabled: Boolean(iosStatus?.installed && iosStatus?.enabled),
    coreCapabilitiesStatus,
    contextPlugins: engine.listContextPlugins(),
    providerPlugins,
  });
  const llmPub = engine.getLlmPublicConfig();
  return c.json({
    capabilities: snapshot,
    engineMode: llmPub.mode,
    model: llmPub.model,
  });
});

// Archive DB & Trash Routes
registerArchiveRoutes(app, { kernel, emitRoomUpdated, emitRoomDeleted, terminateRoomBackgroundWork });

app.get("/api/dataset/query", (c) => {
  const query = c.req.query("q") || undefined;
  const roomId = c.req.query("roomId") || undefined;
  const since = c.req.query("since") || undefined;
  const until = c.req.query("until") || undefined;
  const beforeTsRaw = c.req.query("beforeTs");
  const beforeId = c.req.query("beforeId") || undefined;
  const windowHoursRaw = c.req.query("windowHours");
  const limitRaw = Number(c.req.query("limit") || 50);
  const incRaw = c.req.query("includeDeleted");
  const includeDeleted = incRaw === undefined ? true : incRaw !== "0" && incRaw !== "false";

  const beforeTs = beforeTsRaw !== undefined && beforeTsRaw !== "" ? Number(beforeTsRaw) : undefined;
  const windowHours =
    windowHoursRaw !== undefined && windowHoursRaw !== "" ? Number(windowHoursRaw) : 24;

  const page = kernel.queryChatDatasetPaged({
    query,
    roomId,
    since,
    until,
    beforeTs: beforeTs !== undefined && Number.isFinite(beforeTs) ? beforeTs : undefined,
    beforeId,
    windowHours: Number.isFinite(windowHours) ? windowHours : 24,
    limit: Number.isFinite(limitRaw) ? limitRaw : 50,
    includeDeleted,
  });
  return c.json({ ...page, count: page.records.length });
});

// Rooms / groups / turn-events routes moved to ./routes/rooms-routes.ts (P6-B).
registerRoomsRoutes(app, {
  kernel,
  engine,
  activeTurnHub,
  schedulerRunner,
  sleepGuard,
  iosSimulatorPlugin,
  coreHealthMonitor,
  terminateRoomBackgroundWork,
  streamAttachedRunResponse,
  emitRoomUpdated,
  emitRoomDeleted,
  roomUpdateListeners,
  roomDeleteListeners,
  roomMessagesUpdateListeners,
  normalizeEngineMode,
  isLocalDesktopRequest,
});

// Squad Pipelines (Backend-Authoritative · Zero-Refresh-Coupling)
registerSquadsRoutes(app, { kernel, squadRunner });

// Streaming chat & execution control routes moved to ./routes/chat-routes.ts (P6-B).
registerChatRoutes(app, {
  kernel,
  engine,
  activeTurnHub,
  squadRunner,
  streamAttachedRunResponse,
  isLocalDesktopRequest,
});

// ==================== Diagnostics, Rollover, Personas, Trails, LLM ====================

// Diagnostics / runtime housekeeping moved to ./routes/diagnostics-routes.ts (P6-B).
registerDiagnosticsRoutes(app, {
  kernel,
  engine,
  activeTurnHub,
  sleepGuard,
  schedulerRunner,
  processGuard,
  reconcileAllWithWhitelist,
  disposeIdleAgyAcpDaemons,
  isLocalDesktopRequest,
  buildHostTelemetrySummary,
  standaloneProviders,
  asrConfigStore,
  githubMirrorStore,
  detectInstalledExternalClis,
});

// Trails & Hot-Context Routes
registerTrailsRoutes(app, { kernel });

// Scheduled Tasks Routes (Timers & Cron)
registerScheduleRoutes(app, { kernel, schedulerRunner });

workspaceHost = createWorkspaceHost({
  kernel,
  engine,
  activeTurnHub,
  terminateRoomBackgroundWork,
  emitRoomUpdated,
  emitRoomDeleted,
  emitRoomMessagesUpdated,
});
engine.setWorkspaceHost(workspaceHost);

// ==================== Self-iteration safe core restart ====================
// An AI editing Tedcub's own backend must never kill/relaunch the app from inside its own turn.
// Instead it asks for a deferred restart: pre-build first (refuse on errors → never brick the app),
// then exit with code 75 once every room has been idle for 3s; the native shell respawns the core.

app.post("/api/runtime/shell-session", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ ok: false, error: "Loopback only" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    loginSessionId?: string;
    shellPid?: number;
    source?: string;
  };
  const result = await coreHealthMonitor.reportShellSession({
    observedLoginSessionId:
      typeof body.loginSessionId === "string" ? body.loginSessionId.trim() : null,
    observedShellPid:
      typeof body.shellPid === "number" && Number.isInteger(body.shellPid) ? body.shellPid : null,
    source: typeof body.source === "string" ? body.source : "shell",
  });
  return c.json({ ok: true, ...result });
});

app.post("/api/runtime/health-alert/dismiss", async (c) => {
  if (!isTrustedDesktopOrAuthenticatedRemote(c)) {
    return c.json({ ok: false, error: "Authentication required" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { alertId?: string };
  const dismissed = coreHealthMonitor.dismiss(
    typeof body.alertId === "string" ? body.alertId.trim() : undefined,
  );
  return c.json({ ok: true, dismissed, alert: coreHealthMonitor.getVisibleAlert() });
});

app.post("/api/runtime/recover-core", async (c) => {
  if (!isTrustedDesktopOrAuthenticatedRemote(c)) {
    return c.json({ ok: false, error: "Authentication required to trigger core recovery" }, 403);
  }
  if (!coreShellSupervised) {
    return c.json(
      {
        ok: false,
        error: "当前核心未由桌面壳托管启动，请手动退出并重启本地核心服务",
      },
      400,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { force?: boolean; reason?: string };
  const force = Boolean(body.force);
  const runningRoomIds = activeTurnHub.listRunningRoomIds();
  const activeCount = runningRoomIds.length + engine.getActiveTurnCount();
  if (activeCount > 0 && !force) {
    return c.json(
      {
        ok: false,
        busy: true,
        activeTurnCount: activeCount,
        error: "当前仍有对话正在执行；可等待空闲后自动恢复，或强制重启内核恢复",
      },
      409,
    );
  }
  if (force && runningRoomIds.length > 0) {
    for (const rid of runningRoomIds) {
      try {
        terminateRoomBackgroundWork(rid, "core_health_recovery_restart", { force: true });
      } catch {
        // best-effort stop before restarting core
      }
    }
  }
  const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "user_recovery";
  if (coreRestartTimer) {
    clearInterval(coreRestartTimer);
    coreRestartTimer = null;
  }
  setTimeout(() => {
    handleGracefulShutdown(`recover_core:${reason}`, CORE_RESTART_EXIT_CODE);
  }, 150);
  return c.json({ ok: true, restarting: true, forced: force });
});

function runServerPrebuild(): Promise<{ ok: boolean; output: string }> {
  const script = path.join(prototypeRoot, "scripts", "build-server.mjs");
  if (prototypeRoot.includes(".app/Contents/") || !fs.existsSync(script)) {
    return Promise.resolve({ ok: true, output: "embedded core: prebuild skipped" });
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [script],
      { cwd: prototypeRoot, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({ ok: !err, output: `${stdout || ""}\n${stderr || ""}`.trim() });
      },
    );
  });
}

const builtinBrowserHub = new BuiltinBrowserHub({ dataDir: defaultDataDir });
const webSearchService = new WebSearchService({ dataDir: defaultDataDir });

const runtimeHost = {
  ...(coreShellSupervised
    ? {
        async requestRestartWhenIdle(requestedByRoomId?: string) {
          if (coreRestartTimer) {
            return { ok: true, text: "核心重启已在排队：本轮结束、全部房间空闲后自动生效。请直接给出本轮总结并结束，不要等待或轮询。" };
          }
          const build = await runServerPrebuild();
          if (!build.ok) {
            return {
              ok: false,
              text: `预构建失败，已取消重启（当前核心照常运行，未受影响）。请先修复以下错误再调用：\n${build.output.slice(-1500)}`,
            };
          }
          let idleStreak = 0;
          coreRestartTimer = setInterval(() => {
            const busy = activeTurnHub.listRunningRoomIds().length + engine.getActiveTurnCount();
            idleStreak = busy === 0 ? idleStreak + 1 : 0;
            if (idleStreak >= 3) {
              if (coreRestartTimer) clearInterval(coreRestartTimer);
              console.log(`[SelfRestart] all rooms idle; restarting core (requested by ${requestedByRoomId || "unknown"})`);
              handleGracefulShutdown("self_restart", CORE_RESTART_EXIT_CODE);
            }
          }, 1_000);
          return {
            ok: true,
            text: "预构建通过，已排队重启：本轮结束且全部房间空闲 3 秒后，核心自动重启（约 5 秒，界面会自动刷新），新代码随即生效。请现在直接给出本轮总结并结束，不要等待、轮询或自行重启。",
          };
        },
      }
    : {}),
  builtinBrowser: {
    isAvailable: () => builtinBrowserHub.isAvailable(),
    execute: (args: Record<string, unknown>, roomId?: string) => {
      const room = roomId ? kernel.getRoom(roomId) : undefined;
      return builtinBrowserHub.executeTool(args, {
        roomId,
        roomName: room?.name,
        roomPreset: room?.authState?.preset,
      });
    },
  },
  webSearch: {
    isAvailable: () => webSearchService.isAvailable(),
    search: (args: Record<string, unknown>) => webSearchService.search(args),
  },
  blenderStudio: {
    isAvailable: () => blenderStudioPlugin.isAvailable(),
    execute: (args: Record<string, unknown>) => blenderStudioPlugin.executeTool(args),
  },
  visualReview: {
    isAvailable: () => true,
    execute: async (args: Record<string, unknown>) => {
      const action = String(args.action || "").trim();
      if (action === "list_files") {
        const files = artifactAnnotationsStore.listFiles({
          kind: typeof args.kind === "string" ? (args.kind as ArtifactAnnotationKind) : undefined,
          onlyUnresolved: args.onlyUnresolved !== false,
        });
        if (files.length === 0) {
          return { ok: true, text: "当前没有包含视觉/代码批注的文件。" };
        }
        const lines = files.map(
          (f) =>
            `- ${f.filePath} [${f.kind}] 待处理=${f.counts.open} 待复核=${f.counts.pendingReview} 已解决=${f.counts.resolved}`,
        );
        return { ok: true, text: lines.join("\n") };
      }
      const targetPath = String(args.path || "").trim();
      if (!targetPath) {
        return { ok: false, text: "缺少 path 参数。" };
      }
      const fp = path.isAbsolute(targetPath) ? computeFileFingerprint(targetPath) : null;
      if (action === "get_annotations") {
        const { record } = artifactAnnotationsStore.get(targetPath, fp);
        return { ok: true, text: formatVisualReviewText(record, fp) };
      }
      if (action === "mark_pending_review" || action === "resolve" || action === "reopen") {
        const status =
          action === "mark_pending_review"
            ? "pending_review"
            : action === "resolve"
              ? "resolved"
              : "open";
        const ids = Array.isArray(args.ids)
          ? args.ids.map((v) => String(v)).filter(Boolean)
          : undefined;
        const res = artifactAnnotationsStore.updateStatus({
          filePath: targetPath,
          ids,
          status,
          reviewNote: typeof args.reviewNote === "string" ? args.reviewNote : undefined,
          currentFingerprint: fp,
        });
        if (res.updated === 0) {
          return { ok: false, text: `未找到可更新的批注记录（${targetPath}）。` };
        }
        return {
          ok: true,
          text: `已将 ${res.updated} 条批注更新为「${status}」。\n${formatVisualReviewText(res.record, fp)}`,
        };
      }
      return { ok: false, text: `未知 action: ${action}` };
    },
  },
  evolution: {
    isAvailable: () => true,
    onToolOutcome: ({
      roomId,
      toolName,
      ok,
      errorSignature,
    }: {
      roomId: string;
      toolName: string;
      ok: boolean;
      errorSignature?: string;
    }) => {
      const snap = agentOsRuntime.frustration.recordToolResult(roomId, toolName, ok, errorSignature);
      if (snap.circuitOpen && snap.evolutionCandidate) {
        agentOsRuntime.evolution.record(
          {
            fingerprint: `frustration:l3:${roomId}:${toolName}`,
            source: "frustration",
            category: "agent",
            severity: "P0",
            title: snap.evolutionCandidate.title,
            titleEn: `Room ${roomId} tripped frustration circuit breaker (score ${snap.score})`,
            evidence: snap.evolutionCandidate.evidence.join("\n"),
            recommendation:
              "排查该工具连续失败的根因（参数契约、权限边界或外部服务不可用），并在 SOP 经验或工具定义中加固。",
            recommendationEn:
              "Investigate repeated tool failure root cause (contract, permissions, or upstream service) and harden SOP/tool schema.",
            promptForAi: `房间 ${roomId} 触发死循环受挫熔断（工具 ${toolName}，分数 ${snap.score}）。最近信号：\n${snap.evolutionCandidate.evidence.join("\n")}\n请诊断根因并加固对应工具或提示词。`,
          },
          "frustration_breaker",
        );
      }
    },
    onUserMessage: ({ roomId, text }: { roomId: string; text: string }) => {
      const snap = agentOsRuntime.frustration.recordUserMessage(roomId, text);
      if (snap.circuitOpen && snap.evolutionCandidate) {
        agentOsRuntime.evolution.record(
          {
            fingerprint: `frustration:user:${roomId}`,
            source: "frustration",
            category: "agent",
            severity: "P1",
            title: snap.evolutionCandidate.title,
            titleEn: `High user-correction loop detected in room ${roomId}`,
            evidence: snap.evolutionCandidate.evidence.join("\n"),
            recommendation: "复盘该房间反复纠偏的上下文，提炼一条清晰的项目规则或 SOP 避坑笔记。",
            recommendationEn: "Review repeated user corrections in this room and distill a clear project rule or SOP note.",
            promptForAi: `房间 ${roomId} 出现高频用户纠偏并触发受挫熔断（分数 ${snap.score}）。信号：\n${snap.evolutionCandidate.evidence.join("\n")}\n请提炼根因并沉淀防复发规则。`,
          },
          "frustration_breaker",
        );
      }
    },
    execute: async (args: Record<string, unknown>, roomId?: string) => {
      const action = String(args.action || "").trim();
      if (action === "status") {
        const st = agentOsRuntime.evolution.getState();
        return {
          ok: true,
          text: JSON.stringify(
            {
              healthScore: st.healthScore,
              counts: st.counts,
              total: st.proposals.length,
              trend7d: st.trend7d,
            },
            null,
            2,
          ),
        };
      }
      if (action === "list") {
        const items = agentOsRuntime.evolution.list({
          status: typeof args.status === "string" ? (args.status as any) : "all",
          category: typeof args.category === "string" ? (args.category as any) : "all",
          severity: typeof args.severity === "string" ? (args.severity as any) : "all",
          q: typeof args.q === "string" ? args.q : undefined,
          limit: typeof args.limit === "number" ? args.limit : 20,
        });
        return { ok: true, text: JSON.stringify({ count: items.length, items }, null, 2) };
      }
      if (action === "get") {
        const id = String(args.id || "").trim();
        const item = id ? agentOsRuntime.evolution.getById(id) : null;
        return item
          ? { ok: true, text: JSON.stringify(item, null, 2) }
          : { ok: false, text: `未找到建议条目：${id}` };
      }
      if (action === "record") {
        const fp = String(args.fingerprint || "").trim();
        const title = String(args.title || "").trim();
        const evidence = String(args.evidence || "").trim();
        if (!fp || !title || !evidence) {
          return { ok: false, text: "record 需要 fingerprint、title 与 evidence 参数。" };
        }
        const rec = agentOsRuntime.evolution.record(
          {
            fingerprint: fp,
            source: "mcp",
            category: (typeof args.category === "string" && args.category !== "all" ? args.category : "agent") as any,
            severity: (typeof args.severity === "string" && args.severity !== "all" ? args.severity : "P1") as any,
            title,
            evidence,
            recommendation: String(args.recommendation || "请排查根因并补充回归测试。"),
            promptForAi: `${title}\n证据：${evidence}\n建议：${String(args.recommendation || "请定位修复。")}`,
          },
          roomId ? `agent:${roomId}` : "agent",
        );
        return rec
          ? { ok: true, text: `已记录自进化建议 ${rec.id}（${rec.severity} · ${rec.title}）` }
          : { ok: false, text: "该建议被静音规则过滤或触发限流。" };
      }
      if (action === "resolve" || action === "verify" || action === "reopen") {
        const id = String(args.id || "").trim();
        if (!id) return { ok: false, text: "缺少 id 参数。" };
        const nextStatus = action === "resolve" ? "resolved" : action === "verify" ? "verified" : "open";
        const updated = agentOsRuntime.evolution.updateProposal(
          id,
          {
            status: nextStatus,
            resolutionNote: typeof args.resolutionNote === "string" ? args.resolutionNote : undefined,
          },
          roomId ? `agent:${roomId}` : "agent",
        );
        return updated
          ? { ok: true, text: `已将 ${id} 更新为 ${nextStatus}。` }
          : { ok: false, text: `未找到建议条目：${id}` };
      }
      if (action === "run_dream") {
        const trailsPath = resolveHubTrailsPath(kernel.getConfig().sopHubDir);
        if (!trailsPath) return { ok: false, text: "未挂载 SOP 中枢，无法运行 DreamEngine。" };
        const res = await agentOsRuntime.dream.runConsolidation({
          trailsPath,
          workspaceRoot: process.cwd(),
          force: false,
        });
        return { ok: true, text: JSON.stringify(res, null, 2) };
      }
      return { ok: false, text: `未知 tedcub_evolution action: ${action}` };
    },
  },
};
engine.setRuntimeHost(runtimeHost);

// Dev-mode loopback endpoint: lets the web UI trigger a safe, prebuilt core hot-restart when idle.
app.post("/api/dev/reload-core", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ ok: false, error: "Only desktop localhost can trigger dev core reload" }, 403);
  }
  if (!isDevPrototype) {
    return c.json({ ok: false, error: "Dev core reload is only available in local source mode" }, 403);
  }
  if (!coreShellSupervised) {
    return c.json(
      { ok: false, error: "当前核心未由桌面壳托管启动，无法自动热重启，请手动重启本地服务" },
      400,
    );
  }
  const activeCount = activeTurnHub.listRunningRoomIds().length + engine.getActiveTurnCount();
  if (activeCount > 0) {
    return c.json(
      {
        ok: false,
        busy: true,
        activeTurnCount: activeCount,
        error: "当前仍有对话正在执行，暂不中断核心；等待空闲后再试",
      },
      409,
    );
  }
  if (coreRestartTimer) {
    return c.json({ ok: true, restarting: true });
  }
  const build = await runServerPrebuild();
  if (!build.ok) {
    return c.json(
      {
        ok: false,
        error: `后端预构建失败，已保持旧核心运行：\n${build.output.slice(-1200)}`,
      },
      500,
    );
  }
  setTimeout(() => {
    handleGracefulShutdown("dev_reload", CORE_RESTART_EXIT_CODE);
  }, 120);
  return c.json({ ok: true, restarting: true });
});

// MCP bridge & built-in capabilities moved to ./routes/capabilities-routes.ts (P6-B).
registerCapabilitiesRoutes(app, {
  kernel,
  engine,
  iosSimulatorPlugin,
  coreCapabilities,
  workspaceHost,
  runtimeHost,
  isLocalDesktopRequest,
});

const browserExtensionsManager = new BrowserExtensionsManager(defaultDataDir);
const browserAdblockStore = new BrowserAdblockStore(defaultDataDir);
const browserUserscriptsStore = new BrowserUserscriptsStore(defaultDataDir);
const browserPageWatchStore = new BrowserPageWatchStore(defaultDataDir);
const browserArchiveStore = new BrowserArchiveStore(defaultDataDir);
const browserNetworkMockStore = new BrowserNetworkMockStore(defaultDataDir);
const browserSessionVault = new BrowserSessionVault(defaultDataDir);

registerBuiltinBrowserRoutes(app, {
  builtinBrowserHub,
  webSearchService,
  isLocalDesktopRequest,
});

registerBrowserExpansionRoutes(app, {
  builtinBrowserHub,
  adblockStore: browserAdblockStore,
  userscriptsStore: browserUserscriptsStore,
  pageWatchStore: browserPageWatchStore,
  archiveStore: browserArchiveStore,
  networkMockStore: browserNetworkMockStore,
  sessionVault: browserSessionVault,
  isLocalDesktopRequest,
});

registerBrowserSessionRoutes(app, {
  sessionVault: browserSessionVault,
  isLocalDesktopRequest,
});

registerBrowserExtensionsRoutes(app, {
  browserExtensionsManager,
  isLocalDesktopRequest,
});

// External On-Demand Plugin: iOS Simulator
registerIosSimulatorRoutes(app, { iosSimulatorPlugin, isLocalDesktopRequest });

registerCliAccountsRoutes(app, { llmConfigStore, isLocalDesktopRequest });
registerLlmConfigRoutes(app, {
  engine,
  kernel,
  llmConfigStore,
  standaloneProviders,
  normalizeEngineMode,
  getActiveTokenOptimizationState,
  detectInstalledExternalClis,
  isLocalDesktopRequest,
});

const agent2apiDownloadDir = path.join(defaultDataDir, "downloads", "agent2api");

registerAgent2ApiRoutes(app, {
  standaloneProviders,
  githubMirrorStore,
  downloadDir: agent2apiDownloadDir,
  isLocalDesktopRequest,
});

// On-Demand Android Emulator Extension Routes
registerAndroidEmulatorRoutes(app, { androidEmulatorPlugin, isLocalDesktopRequest });

// Built-in Blender AI Studio Extension Routes (headless bpy + live bridge + 3D API slots + Sculta/Bob MCP slots)
registerBlenderStudioRoutes(app, { blenderStudioPlugin, localPluginManager, isLocalDesktopRequest });

// Built-in Robotics & Embodied Simulation Lab Routes (URDF/MJCF/LeRobot + 5 optional simulator MCP slots)
registerRoboticsLabRoutes(app, { roboticsLabPlugin, localPluginManager, isLocalDesktopRequest });

// True File Diff endpoint (reuses file-rewind backup snapshots)
// Explicit Room Workspace & Isolated Temp Sandbox Routes
app.get("/api/rooms/:id/workspace", (c) => {
  const roomId = c.req.param("id");
  const autoDir = kernel.resolveDefaultWorkDir(roomId);
  const snapshot = roomWorkspaceStore.getSnapshot(roomId, autoDir);
  return c.json({ ok: true, workspace: snapshot });
});

app.put("/api/rooms/:id/workspace", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ ok: false, error: "仅允许本机桌面端修改工作空间目录" }, 403);
  }
  const roomId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    mode?: "auto" | "project" | "temp";
    projectDir?: string;
    rulesDisabled?: boolean;
  };
  try {
    if (typeof body.rulesDisabled === "boolean") {
      roomWorkspaceStore.setRulesDisabled(roomId, body.rulesDisabled);
    }
    if (body.mode === "project") {
      if (!body.projectDir || !body.projectDir.trim()) {
        return c.json({ ok: false, error: "请提供有效的本地项目目录路径" }, 400);
      }
      const binding = roomWorkspaceStore.setProject(roomId, body.projectDir);
      if (binding.projectDir) {
        try {
          engine.updateRoomAuth(roomId, { addDirectory: binding.projectDir });
        } catch {
          // ignore
        }
      }
    } else if (body.mode === "temp") {
      roomWorkspaceStore.setTemp(roomId);
      const tDir = roomWorkspaceStore.getTempDirForRoom(roomId);
      try {
        engine.updateRoomAuth(roomId, { addDirectory: tDir });
      } catch {
        // ignore
      }
    } else if (body.mode === "auto") {
      roomWorkspaceStore.resetAuto(roomId);
    }
    const autoDir = kernel.resolveDefaultWorkDir(roomId);
    return c.json({ ok: true, workspace: roomWorkspaceStore.getSnapshot(roomId, autoDir) });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error)?.message || "设置工作空间失败" }, 400);
  }
});

app.post("/api/rooms/:id/workspace/clear-temp", (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ ok: false, error: "仅允许本机桌面端清理临时工作区" }, 403);
  }
  const roomId = c.req.param("id");
  const res = roomWorkspaceStore.clearTemp(roomId);
  const autoDir = kernel.resolveDefaultWorkDir(roomId);
  return c.json({
    ok: true,
    clearedCount: res.clearedCount,
    workspace: roomWorkspaceStore.getSnapshot(roomId, autoDir),
  });
});

app.post("/api/rooms/:id/workspace/reveal", (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ ok: false, error: "仅允许本机桌面端打开系统文件夹" }, 403);
  }
  const roomId = c.req.param("id");
  const autoDir = kernel.resolveDefaultWorkDir(roomId);
  const snap = roomWorkspaceStore.getSnapshot(roomId, autoDir);
  try {
    roomWorkspaceStore.revealDir(snap.effectiveDir);
    return c.json({ ok: true, dir: snap.effectiveDir });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error)?.message || "打开目录失败" }, 500);
  }
});

const isDirInsideRoot = (targetDir: string, rootDir: string): boolean => {
  try {
    const realRoot = fs.existsSync(rootDir) ? fs.realpathSync(rootDir) : path.resolve(rootDir);
    const realTarget = fs.existsSync(targetDir) ? fs.realpathSync(targetDir) : path.resolve(targetDir);
    const normRoot = process.platform === "win32" ? realRoot.toLowerCase() : realRoot;
    const normTarget = process.platform === "win32" ? realTarget.toLowerCase() : realTarget;
    return normTarget === normRoot || normTarget.startsWith(normRoot + path.sep);
  } catch {
    return false;
  }
};

const isAllowedWorkspaceDir = (rawDir: string): boolean => {
  const resolved = path.resolve(rawDir);
  if (isSensitiveSecretPath(resolved)) return false;
  try {
    if (fs.existsSync(resolved) && isSensitiveSecretPath(fs.realpathSync(resolved))) return false;
  } catch {
    return false;
  }
  const policy = engine.authManager.getPolicy();
  if (policy.preset === "full-auto") return true;
  const cfg = kernel.getConfig();
  const allowedRoots: string[] = [
    prototypeRoot,
    defaultDataDir,
    kernel.getFallbackWorkspaceDir({ ensure: false }),
    os.tmpdir(),
    "/tmp",
    "/private/tmp",
    ...(cfg.sopHubDir ? [cfg.sopHubDir] : []),
    ...(cfg.workspaceRootDir ? [cfg.workspaceRootDir] : []),
    ...policy.allowedDirectories,
    ...roomWorkspaceStore.getAllBoundDirs(),
  ];
  for (const room of kernel.listRooms()) {
    if (room.authState?.allowedDirectories) {
      allowedRoots.push(...room.authState.allowedDirectories);
    }
    const defDir = kernel.resolveDefaultWorkDir(room.id);
    if (defDir) allowedRoots.push(defDir);
  }
  return allowedRoots.some((root) => Boolean(root) && isDirInsideRoot(resolved, root));
};

// Workspace File Tree Route (right-pane 文件树 tab)
registerWorkspaceTreeRoutes(app, {
  resolveDefaultWorkDir: (roomId) => kernel.resolveDefaultWorkDir(roomId),
  isAllowedDir: isAllowedWorkspaceDir,
});

// Composer「优化」按钮：调用当前激活 API 通道模型做真实提示词改写
registerPromptOptimizeRoutes(app, { engine });

// 回复后「推荐下一步」：调用当前激活 API 通道模型生成 3 条智能推荐（失败时前端回退模板）
registerPromptNextStepsRoutes(app, { engine });

// 用量与成本看板（每日趋势 / 每房间排行 / 缓存命中 / 月度预算 / 服务端成本与失败率告警）
registerUsageDashboardRoutes(app, { kernel, alertStore: usageAlertStore, auditStore });

// 会话无损分叉（Message Fork）与 A/B 多模型对比模式
registerForkCompareRoutes(app, {
  kernel,
  engine,
  emitRoomUpdated,
  normalizeEngineMode,
});

// Mission Control 全局任务控制台（运行队列 / 待审批 / 续跑目标 / 定时任务 / 分支谱系 / 审计 / 决策收件箱）
registerMissionControlRoutes(app, {
  kernel,
  engine,
  activeTurnHub,
  builtinBrowserHub,
  getTrafficLight: () => resourceGate.getSnapshot(),
  startedAtMs: serverStartedAtMs,
});

// SOP 剧本与团队模板库（Squad / Workflow Templates）
registerTemplatesRoutes(app, {
  kernel,
  engine,
  templateStore,
  auditStore,
  webhookManager,
  emitRoomUpdated,
});

// 出站 Webhook + 轻量生命周期 Hooks + 统一审计日志页
registerAuditWebhooksRoutes(app, {
  kernel,
  engine,
  builtinBrowserHub,
  auditStore,
  webhookManager,
  isLocalDesktopRequest,
});

// Agent OS 100X 核心路由（Guardian / Vault / Sidecar 微预算 / DreamEngine / KAIROS / Frustration / Worktree / LSP+ / Self-Evolution）
registerAgentOsRoutes(app, {
  runtime: agentOsRuntime,
  getDefaultTrailsPath: () => resolveHubTrailsPath(kernel.getConfig().sopHubDir),
  getDefaultWorkspaceRoot: () => process.cwd(),
});

// SE-2: Idle background DreamEngine auto-consolidation (0-Token skip when healthy)
let lastAutoDreamMs = 0;
const dreamIdleTimer = setInterval(() => {
  try {
    const idleMins = agentOsRuntime.evolution.getState().config.autoDreamIdleMinutes;
    if (!idleMins || idleMins <= 0) return;
    if (Date.now() - lastAutoDreamMs < idleMins * 60_000) return;
    if (activeTurnHub.listRunningRoomIds().length > 0) return;
    const trailsPath = resolveHubTrailsPath(kernel.getConfig().sopHubDir);
    if (!trailsPath) return;
    lastAutoDreamMs = Date.now();
    void agentOsRuntime.dream
      .runConsolidation({ trailsPath, workspaceRoot: process.cwd(), force: false })
      .then((res) => {
        if (res.skippedZeroToken) return;
        const pending = agentOsRuntime.dream.getState().pendingPatches;
        for (const patch of pending) {
          agentOsRuntime.evolution.record(
            {
              fingerprint: `dream:${patch.id}`,
              source: "dream",
              category: "memory",
              severity: patch.kind === "resolve_conflict" ? "P1" : "P2",
              title: `记忆自愈待确认：${patch.summary}`,
              titleEn: `DreamEngine patch pending: ${patch.summary}`,
              evidence: `${patch.evidence}\n${patch.beforeLines.slice(0, 2).join("\n")}`,
              recommendation: "审阅该记忆差异并确认采纳、拒绝或锁定。",
              recommendationEn: "Review this semantic memory diff to accept, reject, or pin.",
              promptForAi: `DreamEngine 检测到记忆待整理项（${patch.id}）：${patch.summary}。证据：${patch.evidence}`,
            },
            "dream_idle_scheduler",
          );
        }
      })
      .catch(() => {
        // non-fatal background dream
      });
  } catch {
    // non-fatal
  }
}, 5 * 60_000);
dreamIdleTimer.unref?.();

// 入站触发器网关（HMAC-SHA256 签名校验 -> 自动触发房间或可视化剧本）
registerInboundTriggerRoutes(app, {
  kernel,
  engine,
  triggerStore: inboundTriggerStore,
  workflowStore,
  auditStore,
  isLocalDesktopRequest,
  emitRoomUpdated,
});

// 可安装本地插件协议 (Tedcub Plugin Manifest v1)
registerLocalPluginsRoutes(app, {
  localPluginManager,
  localPluginRuntime,
  templateStore,
  auditStore,
  isLocalDesktopRequest,
});

// 100x Expansion Routes: Turn Trace / Universal Gateway / Eval Lab / Tedcub Hub / E2EE Sync
registerTraceRoutes(app, {
  kernel,
  turnTraceStore,
  emitRoomUpdated,
});
registerUniversalGatewayRoutes(app, {
  kernel,
  engine,
  scopedApiKeyManager,
  isLocalDesktopRequest,
  getClientIp: (c) => getRemoteAddressFromContext(c),
});
registerEvalRoutes(app, {
  evalStore: evalWorkbenchStore,
  kernel,
  engine,
  isLocalDesktopRequest,
});
registerHubRoutes(app, {
  templateStore,
  workflowStore,
  isLocalDesktopRequest,
});
registerSyncRoutes(app, {
  kernel,
  dataDir: defaultDataDir,
  isLocalDesktopRequest,
});

// Live Workflow Studio (可视化 SOP 剧本编辑器 + 成本/成功率回放)
registerWorkflowStudioRoutes(app, {
  kernel,
  engine,
  templateStore,
  workflowStore,
  auditStore,
  isLocalDesktopRequest,
  emitRoomUpdated,
});

// Scoped OpenAPI 外部自动化出口 (/api/openapi/* 管理 + /api/v1/* 受限接口)
registerScopedOpenApiRoutes(app, {
  kernel,
  engine,
  activeTurnHub,
  templateStore,
  localPluginManager,
  scopedApiKeyManager,
  builtinBrowserHub,
  auditStore,
  webhookManager,
  getTrafficLight: () => resourceGate.getSnapshot(),
  isLocalDesktopRequest,
  getClientIp: (c) => getRemoteAddressFromContext(c),
  emitRoomUpdated,
  startedAtMs: serverStartedAtMs,
  serverVersion: appVersionMeta.version,
});

// 输入框 `@` 上下文引用扩容：终端最近输出 / 网页正文抓取
registerTerminalRoutes(app, { isLocalDesktopRequest });
registerUrlFetchRoutes(app);

// Git Panel Routes
registerGitRoutes(app, {
  resolveDefaultWorkDir: (roomId) => kernel.resolveDefaultWorkDir(roomId),
  defaultDir: prototypeRoot,
  isAllowedGitDir: isAllowedWorkspaceDir,
});

app.get("/api/browser/proxy", (c) => handleBuiltInBrowserProxy(c));

// Safe-Boundary /compact endpoint
app.post("/api/rooms/:id/compact", async (c) => {
  const roomId = c.req.param("id");
  const running = activeTurnHub.getRunningRun(roomId);
  if (running) {
    return c.json(
      {
        ok: false,
        deferred: true,
        error: "当前房间正在执行任务/编辑文件，为保证安全子任务边界，请等待本轮落盘后再执行 /compact。",
      },
      409,
    );
  }
  let reason = "用户手动触发压缩（/compact）";
  try {
    const body = await c.req.json();
    if (body?.reason) reason = String(body.reason);
  } catch {
    // empty body allowed
  }
  try {
    // 与 /api/rooms/:id/rollover 同源同语义：静默切段 + 接力摘要 Baton（受「切段自动生成接力摘要」开关控制）。
    // 之前这里只调了 kernel.forceRollover，既没挂 Baton，也没把 room / segment 回给前端，
    // 导致点完按钮水位条原地不动（前端拿不到新段，无从刷新）。
    const rawRollover = kernel.forceRollover(roomId, reason);
    const rollover = await engine.attachRolloverBatonIfEnabled(roomId, rawRollover);
    const room = kernel.getRoom(roomId);
    const segment = kernel.getSegmentMessages(roomId);
    return c.json({ ok: true, rollover, room, segment });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error)?.message || "压缩失败" }, 400);
  }
});

// Room Conversation Markdown/HTML Export
app.get("/api/rooms/:id/export", (c) => {
  const roomId = c.req.param("id");
  const format = c.req.query("format") === "html" ? "html" : "md";
  const room = kernel.getRoom(roomId);
  if (!room) return c.json({ ok: false, error: "Room not found" }, 404);
  const seg = kernel.getSegmentMessages(roomId, room.activeSegmentId);
  const lines = [
    `# ${room.name}`,
    ``,
    `> Exported by Tedcub · ${new Date().toISOString()}`,
    ``,
    ...seg.messages.map((m) => {
      const who = m.role === "user" ? "User" : m.personaName || "Assistant";
      return `## ${who} (${m.createdAt})

${m.content}
`;
    }),
  ];
  const md = lines.join("\n");
  const safeRoomId = roomId.replace(/[^A-Za-z0-9._-]/g, "_") || "room";
  if (format === "html") {
    const escaped = md.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const escapedTitle = room.name
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapedTitle}</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:32px auto;padding:0 20px;line-height:1.7;color:#0f172a}pre{white-space:pre-wrap;background:#f8fafc;padding:20px;border-radius:12px;border:1px solid #e2e8f0}</style></head><body><pre>${escaped}</pre></body></html>`;
    c.header("Content-Disposition", `attachment; filename="tedcub-${safeRoomId}.html"`);
    c.header("Content-Type", "text/html; charset=utf-8");
    return c.body(html);
  }
  c.header("Content-Disposition", `attachment; filename="tedcub-${safeRoomId}.md"`);
  c.header("Content-Type", "text/markdown; charset=utf-8");
  return c.body(md);
});

// Portable Settings Backup Export / Restore (sanitized by default)
registerSettingsBackupRoutes(app, {
  kernel,
  dataDir: defaultDataDir,
  llmConfigStore,
  standaloneProviders,
  asrConfigStore,
  githubMirrorStore,
  webSearchService,
  isLocalDesktopRequest,
});


// Setup / Ollama / token-optimization routes moved to ./routes/setup-routes.ts (P6-B).
registerSetupRoutes(app, {
  port,
  kernel,
  engine,
  llmConfigFilePath,
  llmConfigStore,
  getActiveTokenOptimizationState,
});

registerContextRoutes(app, { kernel, engine, getActiveTokenOptimizationState });
registerContextUsageRoutes(app, { kernel, engine });

// ==================== Standardized Harness Authorization (Layer 2B) ====================
registerAuthPolicyRoutes(app, { kernel, engine, emitRoomUpdated, isLocalDesktopRequest });

const authorizeWebSocketUpgrade = (
  req: { socket?: { remoteAddress?: string }; headers?: Record<string, string | string[] | undefined> },
): boolean => {
  const headerOf = (name: string): string | undefined => {
    const val = req.headers?.[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  };
  const cfg = lanAccess.getConfig();
  const origin = headerOf("origin");
  // Prevent Cross-Site WebSocket Hijacking (CSWSH): if a browser sends Origin, it MUST be allowed.
  if (origin && !isAllowedLocalOrLanOrigin(origin, cfg.enabled, cfg.customRemoteUrl, port)) {
    return false;
  }
  const isLoopback = isDirectLoopbackRequest({
    remoteAddress: req.socket?.remoteAddress || "",
    hostHeader: headerOf("host"),
    originHeader: origin,
    expectedPort: port,
    getHeader: headerOf,
  });
  if (isLoopback) return true;
  if (!cfg.enabled) return false;
  return lanAccess.isRequestAuthenticated({ cookieHeader: headerOf("cookie") });
};

/** Interactive local shell WebSocket is restricted to direct loopback desktop requests only. */
const authorizeLocalDesktopWebSocketUpgrade = (
  req: { socket?: { remoteAddress?: string }; headers?: Record<string, string | string[] | undefined> },
): boolean => {
  const headerOf = (name: string): string | undefined => {
    const val = req.headers?.[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : val;
  };
  const cfg = lanAccess.getConfig();
  const origin = headerOf("origin");
  if (origin && !isAllowedLocalOrLanOrigin(origin, cfg.enabled, cfg.customRemoteUrl, port)) {
    return false;
  }
  return isDirectLoopbackRequest({
    remoteAddress: req.socket?.remoteAddress || "",
    hostHeader: headerOf("host"),
    originHeader: origin,
    expectedPort: port,
    getHeader: headerOf,
  });
};

const bindHost = (process.env.TEDCUB_HOST || "127.0.0.1").trim() || "127.0.0.1";
const lanListenerManager = new LanListenerManager({
  fetch: app.fetch,
  port,
  mainBindHost: bindHost,
  logger: console,
  onServerCreated: (lanSrv) => {
    attachAsrWebSocketProxy(lanSrv, asrConfigStore, authorizeWebSocketUpgrade);
    attachUpgradeFallback404(lanSrv, new Set(["/api/asr/stream"]));
  },
});

// LAN access & remote login routes moved to ./routes/lan-routes.ts (P6-B).
registerLanRoutes(app, {
  port,
  lanAccess,
  lanListenerManager,
  lanLoginLimiter,
  sleepGuard,
  isLocalDesktopRequest,
  getRemoteAddressFromContext,
  isRequestHttps,
  trustedProxyIps,
  trustedProxyClientHeader,
});

// ==================== Static Web UI Hosting (Standalone Desktop Shell Mode) ====================

const webDistDir = path.resolve(prototypeRoot, "packages/web-chat/dist");
const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

const STATIC_ASSET_404_EXTS = new Set([
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".map",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".gif",
  ".mp3",
  ".m4a",
  ".wav",
  ".ogg",
  ".mp4",
  ".mov",
  ".woff2",
  ".woff",
]);

app.get("*", (c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "Not Found" }, 404);
  }
  if (!fs.existsSync(webDistDir)) {
    return c.text(
      "Tedcub web-chat/dist not built yet. Run `npm run build:web` or use Vite dev server.",
      503,
    );
  }
  const relPath = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
  const resolved = path.resolve(webDistDir, relPath);
  const reqExt = path.extname(relPath).toLowerCase();
  const realWebDistDir = (() => {
    try {
      return fs.realpathSync(webDistDir);
    } catch {
      return webDistDir;
    }
  })();
  let resolvedExists = false;
  if (
    (resolved === webDistDir || resolved.startsWith(webDistDir + path.sep)) &&
    fs.existsSync(resolved) &&
    fs.statSync(resolved).isFile()
  ) {
    try {
      const realResolved = fs.realpathSync(resolved);
      resolvedExists = realResolved.startsWith(realWebDistDir + path.sep);
    } catch {
      resolvedExists = false;
    }
  }

  // Never serve index.html as a fallback for missing audio/media/JS/CSS assets
  if (!resolvedExists && (relPath.startsWith("sounds/") || relPath.startsWith("assets/") || STATIC_ASSET_404_EXTS.has(reqExt))) {
    return c.text("Not Found", 404);
  }

  const safePath = resolvedExists ? resolved : path.join(webDistDir, "index.html");
  if (!fs.existsSync(safePath)) {
    return c.text("index.html not found", 404);
  }
  const ext = path.extname(safePath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const isHashedAsset = relPath.startsWith("assets/") && ext !== ".html";
  const cacheControl = isHashedAsset ? "public, max-age=31536000, immutable" : "no-cache";
  const fileStat = fs.statSync(safePath);
  const content = fs.readFileSync(safePath);
  const total = content.byteLength;
  const rangeHeader = c.req.header("range");

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    const startRaw = match[1];
    const endRaw = match[2];
    let start = startRaw ? Number.parseInt(startRaw, 10) : 0;
    let end = endRaw ? Number.parseInt(endRaw, 10) : total - 1;
    if (!startRaw && endRaw) {
      const suffixLen = Number.parseInt(endRaw, 10);
      start = Math.max(0, total - suffixLen);
      end = total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    end = Math.min(end, total - 1);
    const slice = content.subarray(start, end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        "Content-Type": mime,
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(slice.byteLength),
        "Cache-Control": cacheControl,
      },
    });
  }

  const compressed = staticCompression.compress({
    cacheKey: `${safePath}:${fileStat.mtimeMs}:${fileStat.size}`,
    ext,
    content,
    acceptEncoding: c.req.header("accept-encoding"),
  });
  const headers: Record<string, string> = {
    "Content-Type": mime,
    "Content-Length": String(compressed.body.byteLength),
    "Cache-Control": cacheControl,
  };
  if (compressed.compressible) {
    headers["Vary"] = "Accept-Encoding";
  }
  if (compressed.encoding) {
    headers["Content-Encoding"] = compressed.encoding;
  } else {
    headers["Accept-Ranges"] = "bytes";
  }

  return new Response(new Uint8Array(compressed.body), {
    status: 200,
    headers,
  });
});

engine.setStandaloneBackupResolver(() => standaloneProviders.getBackup());
engine.setProjectRulesDisabledResolver((roomId) => roomWorkspaceStore.isRulesDisabled(roomId));

const attachUpgradeFallback404 = (
  srv: { on: (event: string, listener: (...args: any[]) => void) => void },
  allowedPaths: ReadonlySet<string>,
) => {
  srv.on("upgrade", (req: { url?: string }, socket: { writable?: boolean; write: (s: string) => void; destroy: () => void }) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      pathname = "";
    }
    if (allowedPaths.has(pathname)) return;
    if (socket.writable !== false) {
      try {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      } catch {
        // ignore
      }
    }
    socket.destroy();
  });
};

const httpServer = serve({ fetch: app.fetch, port, hostname: bindHost }, (info) => {
  attachAsrWebSocketProxy(httpServer, asrConfigStore, authorizeWebSocketUpgrade);
  attachTerminalWebSocket(httpServer, prototypeRoot, authorizeLocalDesktopWebSocketUpgrade);
  attachUpgradeFallback404(httpServer, new Set(["/api/asr/stream", "/api/terminal/ws"]));
  engine.setLocalMcpEndpoint({
    url: `http://127.0.0.1:${info.port}/api/mcp`,
    authToken: mcpAuthToken,
  });
  schedulerRunner.start();
  sopMaintenance.start();
  lanListenerManager.sync(lanAccess.getConfig().enabled);
  sleepGuard.sync();
  const queuedDispatchesResumed = workspaceHost?.reconcileQueuedDispatches() ?? 0;
  if (queuedDispatchesResumed > 0) {
    console.log(`[WorkspaceDispatch] reconciled ${queuedDispatchesResumed} queued dispatch room(s) on startup`);
  }
  const hub = kernel.getHubSnapshot();
  const core = kernel.getUpstreamCoreStatus();
  const authPolicy = engine.authManager.getPolicy();
  console.log(`Tedcub Core server running at http://127.0.0.1:${info.port}`);
  console.log(`Tedcub MCP Bridge: http://127.0.0.1:${info.port}/api/mcp (Bearer token active)`);
  console.log(
    `Auth Policy: ${authPolicy.preset} (${authPolicy.sandboxMode} / ${authPolicy.approvalPolicy}, ${authPolicy.allowedDirectories.length} dirs)`,
  );
  console.log(
    `SOP Core: ${core.available ? `v${core.version} (${core.mode}${core.commitSha ? ` @${core.commitSha}` : ""})` : "fallback"}`,
  );
  console.log(
    `SOP Hub: ${hub.connected ? `${hub.hubName} (${hub.nodes.length} nodes, ${hub.trails.length} trails)` : "sandbox-only"}`,
  );
});

// Bound slow-body / slowloris exposure with finite timeouts. Node's requestTimeout only
// bounds receiving the complete request (not streaming the response), so a 300s
// requestTimeout / 30s headersTimeout leaves long-running SSE agent turns untouched.
if ("requestTimeout" in httpServer) {
  (httpServer as { requestTimeout: number }).requestTimeout = LAN_HTTP_REQUEST_TIMEOUT_MS;
}
if ("headersTimeout" in httpServer) {
  (httpServer as { headersTimeout: number }).headersTimeout = LAN_HTTP_HEADERS_TIMEOUT_MS;
}
if ("timeout" in httpServer) {
  (httpServer as { timeout: number }).timeout = 0;
}

let shutdownStarted = false;
function handleGracefulShutdown(signal: string, exitCode = 0): void {
  if (shutdownStarted) return;
  shutdownStarted = true;
  for (const w of backendCodeWatchers.splice(0)) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  stopPeriodicWhitelistReaper();
  workspaceHost?.dispose();
  schedulerRunner.stop();
  sopMaintenance.stop();
  lanListenerManager.dispose();
  sleepGuard.dispose();
  iosSimulatorPlugin.disposeSync();
  builtinBrowserHub.dispose();
  auditStore.flush();
  coreCapabilities.dispose();
  const stoppedServices = stopAllManagedServicesSync();
  if (stoppedServices.length > 0) {
    console.log(`[ServiceLifecycle] shutdown (${signal}) stopped managed services=[${stoppedServices.join(",")}]`);
  }
  const res = engine.terminateAllExecutions(`server_shutdown:${signal}`, true);
  if (res.terminatedExecutions > 0 || res.abortedControllers > 0) {
    console.log(
      `[ProcessGuard] shutdown (${signal}) cleaned controllers=${res.abortedControllers} execs=${res.terminatedExecutions} pids=[${res.killedPids.join(",")}]`,
    );
  }
  try {
    httpServer.close();
  } catch {
    // ignore
  }
  try {
    kernel.dispose();
  } catch {
    // ignore
  }
  process.exit(exitCode);
}

process.once("SIGINT", () => handleGracefulShutdown("SIGINT"));
process.once("SIGTERM", () => handleGracefulShutdown("SIGTERM"));
