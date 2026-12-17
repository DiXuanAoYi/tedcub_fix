import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SopKernel } from "@chat-sop/sop-kernel";
import { ChatSopEngine } from "@chat-sop/harness-pi";
import type { HealthInfo } from "../api";
import {
  extractLlmSettingsFormSnapshot,
  shouldSeedLlmSettingsForm,
} from "./llmSettingsFormSync";
import { createLlmSettingsFormState } from "./llm-settings-form";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTOTYPE_DIR = path.resolve(__dirname, "../../../..");

const SHARED_BRIDGE_PATH = path.join(PROTOTYPE_DIR, "shells/shared/native-bridge.js");
const WINDOWS_BRIDGE_SOURCE = path.join(PROTOTYPE_DIR, "shells/windows/GeneratedNativeBridge.cs");
const MACOS_BRIDGE_SOURCE = path.join(
  PROTOTYPE_DIR,
  "shells/macos/Sources/GeneratedNativeBridge.swift",
);
const APPEARANCE_PLACEHOLDER = "__TEDCUB_SYSTEM_APPEARANCE__";

interface SharedBridgeModule {
  NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER: string;
  NATIVE_BRIDGE_HOSTS: readonly string[];
  buildNativeBridgeScript(host: "windows" | "macos"): string;
}

async function loadSharedBridge(): Promise<SharedBridgeModule> {
  // The shared shell source is plain ESM JavaScript outside packages/, so import it by file URL
  // (keeps tsc from pulling the shell JS into the web-chat TS program) while still exercising the
  // real shared module at test runtime.
  const moduleUrl = pathToFileURL(SHARED_BRIDGE_PATH).href;
  return (await import(moduleUrl)) as SharedBridgeModule;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** Reads a C# verbatim string literal (doubled quotes) whose opening `@"` ends at `start`. */
function readCSharpVerbatimLiteral(source: string, start: number): string {
  let out = "";
  let i = start;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '"') {
      if (source[i + 1] === '"') {
        out += '"';
        i += 2;
        continue;
      }
      return out;
    }
    out += ch;
    i += 1;
  }
  throw new Error("Unterminated C# verbatim string literal");
}

/** Extracts the embedded JS template from the generated Windows C# source. */
function extractWindowsGeneratedScript(cs: string): string {
  const marker = 'private const string ScriptTemplate = @"';
  const markerIdx = cs.indexOf(marker);
  assert.ok(markerIdx >= 0, "ScriptTemplate verbatim literal not found in GeneratedNativeBridge.cs");
  return normalizeNewlines(readCSharpVerbatimLiteral(cs, markerIdx + marker.length));
}

/** Extracts the embedded JS template from the generated macOS Swift source. */
function extractMacosGeneratedScript(swift: string): string {
  const match = swift.match(
    /private let generatedNativeBridgeScriptTemplate = """\r?\n([\s\S]*?)\r?\n"""/,
  );
  assert.ok(match, "generatedNativeBridgeScriptTemplate not found in GeneratedNativeBridge.swift");
  return normalizeNewlines(match[1]).replace(/\\\\/g, "\\");
}

/** Simulates structured-clone transport so cross-realm vm values compare as plain host objects. */
function cloneMessage<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

function makeFakeWindowEnv(platform: "windows" | "macos") {
  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const postedMessages: unknown[] = [];
  const dispatchedEvents: Array<{ type: string; detail: unknown }> = [];
  const doc: { documentElement: { dataset: Record<string, string> } | null } = {
    documentElement: null,
  };

  const sandbox: Record<string, unknown> = {
    document: doc,
    CustomEvent: class CustomEvent {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    dispatchEvent(ev: { type?: string; detail?: unknown }) {
      dispatchedEvents.push({ type: String(ev?.type ?? ""), detail: cloneMessage(ev?.detail) });
      return true;
    },
  };

  if (platform === "windows") {
    sandbox.chrome = {
      webview: {
        postMessage(msg: unknown) {
          postedMessages.push(cloneMessage(msg));
        },
        postMessageWithAdditionalObjects(msg: unknown) {
          postedMessages.push(cloneMessage(msg));
        },
      },
    };
  } else {
    sandbox.webkit = {
      messageHandlers: {
        tedcubBridge: {
          postMessage(msg: unknown) {
            postedMessages.push(cloneMessage(msg));
          },
        },
      },
    };
  }

  sandbox.window = sandbox;
  return { sandbox, doc, listeners, postedMessages, dispatchedEvents };
}

test("Windows Program.cs awaits bridge preload, registers NavigationCompleted fallback, and calls the generated bridge", () => {
  const programCs = fs.readFileSync(
    path.join(PROTOTYPE_DIR, "shells/windows/Program.cs"),
    "utf8",
  );
  const generatedCs = fs.readFileSync(WINDOWS_BRIDGE_SOURCE, "utf8");
  assert.match(programCs, /await\s+ConfigureWebView2Async\(\);/);
  assert.match(programCs, /private\s+async\s+Task\s+ConfigureWebView2Async\(\)/);
  assert.match(programCs, /await\s+core\.AddScriptToExecuteOnDocumentCreatedAsync\(BuildBridgeInjectionScript\(\)\);/);
  assert.match(programCs, /core\.NavigationCompleted\s*\+=\s*OnNavigationCompleted;/);
  assert.match(
    programCs,
    /GeneratedNativeBridge\.BuildNativeBridgeInjectionScript\(_lastSystemAppearance\)/,
    "Program.cs must delegate the embedded bridge to the generated source",
  );
  assert.equal(
    programCs.includes("window.TedcubNativeShell = {"),
    false,
    "the inline bridge body must not be duplicated in Program.cs",
  );
  // The Windows-only diagnostic report now lives in the generated/shared bridge source.
  assert.match(generatedCs, /internal static string BuildNativeBridgeInjectionScript\(string appearance\)/);
  assert.match(generatedCs, /bridge-error/);
});

test("macOS main.swift injects the generated native bridge source", () => {
  const mainSwift = fs.readFileSync(
    path.join(PROTOTYPE_DIR, "shells/macos/Sources/main.swift"),
    "utf8",
  );
  const generatedSwift = fs.readFileSync(MACOS_BRIDGE_SOURCE, "utf8");
  assert.match(mainSwift, /let bridgeScript = nativeBridgeScript\(initialSystemAppearance\)/);
  assert.match(
    mainSwift,
    /WKUserScript\(source: bridgeScript, injectionTime: \.atDocumentStart, forMainFrameOnly: true\)/,
  );
  assert.equal(
    mainSwift.includes('let bridgeScript = """'),
    false,
    "the inline bridge body must not be duplicated in main.swift",
  );
  assert.match(generatedSwift, /func nativeBridgeScript\(_ appearance: String\) -> String/);
  assert.match(generatedSwift, /generatedNativeBridgeScriptTemplate/);
});

test("generated bridge sources match the shared JS builder and build scripts compile them", async () => {
  const shared = await loadSharedBridge();
  assert.equal(shared.NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER, APPEARANCE_PLACEHOLDER);
  assert.deepEqual([...shared.NATIVE_BRIDGE_HOSTS], ["windows", "macos"]);

  const windowsTemplate = extractWindowsGeneratedScript(fs.readFileSync(WINDOWS_BRIDGE_SOURCE, "utf8"));
  const macosTemplate = extractMacosGeneratedScript(fs.readFileSync(MACOS_BRIDGE_SOURCE, "utf8"));
  assert.equal(
    windowsTemplate,
    normalizeNewlines(shared.buildNativeBridgeScript("windows")),
    "GeneratedNativeBridge.cs must be regenerated from shells/shared/native-bridge.js",
  );
  assert.equal(
    macosTemplate,
    normalizeNewlines(shared.buildNativeBridgeScript("macos")),
    "GeneratedNativeBridge.swift must be regenerated from shells/shared/native-bridge.js",
  );
  assert.ok(windowsTemplate.includes(`'${APPEARANCE_PLACEHOLDER}'`));
  assert.ok(macosTemplate.includes(`'${APPEARANCE_PLACEHOLDER}'`));

  // Host-only surfaces are preserved by the shared builder.
  assert.ok(windowsTemplate.includes("window.chrome.webview.postMessageWithAdditionalObjects"));
  assert.ok(windowsTemplate.includes("tedcub:native-drag-state"));
  assert.ok(!windowsTemplate.includes("startWindowDrag"));
  assert.ok(macosTemplate.includes("startWindowDrag: () => invoke('startWindowDrag'),"));
  assert.ok(macosTemplate.includes("toggleWindowZoom: () => invoke('toggleWindowZoom'),"));
  assert.ok(macosTemplate.includes("playNotificationSound: (payload) => invoke('playNotificationSound', payload || {}),"));
  assert.ok(macosTemplate.includes("root.dataset.tedcubVibrancy = 'macos';"));
  assert.ok(!macosTemplate.includes("window.chrome.webview"));
  assert.ok(!macosTemplate.includes("tedcub:native-drag-state"));

  const windowsBuild = fs.readFileSync(path.join(PROTOTYPE_DIR, "shells/windows/build-app.ps1"), "utf8");
  assert.match(windowsBuild, /generate-native-bridge\.mjs/);
  assert.match(windowsBuild, /GeneratedNativeBridge\.cs/);
  assert.match(windowsBuild, /\$CscArgs \+= \$GeneratedCs/);
  const macosBuild = fs.readFileSync(path.join(PROTOTYPE_DIR, "shells/macos/build-app.sh"), "utf8");
  assert.match(macosBuild, /generate-native-bridge\.mjs/);
  assert.match(macosBuild, /Sources\/GeneratedNativeBridge\.swift/);
});

test("Windows generated bridge injection succeeds when document.documentElement is null at document_start", async () => {
  const shared = await loadSharedBridge();
  const template = extractWindowsGeneratedScript(fs.readFileSync(WINDOWS_BRIDGE_SOURCE, "utf8"));
  assert.equal(template, normalizeNewlines(shared.buildNativeBridgeScript("windows")));
  const script = template.replaceAll(shared.NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER, "light");
  const { sandbox, doc, listeners, postedMessages, dispatchedEvents } = makeFakeWindowEnv("windows");

  vm.runInNewContext(script, sandbox);

  const shell = sandbox.TedcubNativeShell as Record<string, (...args: unknown[]) => Promise<unknown>>;
  assert.equal(typeof shell, "object", "window.TedcubNativeShell must be attached even when documentElement is null");
  assert.equal(typeof shell.pickDirectory, "function");
  assert.equal(typeof shell.pickLocalPaths, "function");
  assert.equal(typeof shell.setAppearance, "function");
  assert.equal(shell.startWindowDrag, undefined, "macOS-only window chrome methods stay macOS-only");
  assert.equal(shell.playNotificationSound, undefined, "macOS-only notification methods stay macOS-only");
  assert.equal(postedMessages.length, 0, "No bridge-error should be posted");

  // Simulate pickDirectory round-trip
  const pickPromise = shell.pickDirectory("Select workspace");
  assert.equal(postedMessages.length, 1);
  const req = postedMessages[0] as { id: number; method: string; args: { prompt: string } };
  assert.equal(req.method, "pickDirectory");
  assert.equal(req.args.prompt, "Select workspace");
  const resolveFn = sandbox.__tedcubBridgeResolve as (id: number, ok: boolean, payload: unknown) => void;
  resolveFn(req.id, true, "C:\\Users\\demo\\workspace");
  assert.equal(await pickPromise, "C:\\Users\\demo\\workspace");

  // Simulate DOM becoming available on DOMContentLoaded
  doc.documentElement = { dataset: {} };
  for (const fn of listeners.get("DOMContentLoaded") || []) {
    fn({});
  }
  assert.equal(doc.documentElement.dataset.tedcubShell, "windows");
  assert.equal(doc.documentElement.dataset.tedcubSystemAppearance, "light");
  assert.equal(doc.documentElement.dataset.tedcubVibrancy, undefined, "vibrancy flag is macOS-only");

  // Windows-only native file drag/drop bridge using WebView2 postMessageWithAdditionalObjects.
  const dragoverListeners = listeners.get("dragover") || [];
  assert.equal(dragoverListeners.length, 1);
  dragoverListeners[0]({ dataTransfer: { types: ["Files"] } });
  assert.deepEqual(dispatchedEvents.at(-1), {
    type: "tedcub:native-drag-state",
    detail: { active: true },
  });
  const droppedFiles = [{ name: "alpha.txt" }];
  let prevented = false;
  let stopped = false;
  for (const fn of listeners.get("drop") || []) {
    fn({
      dataTransfer: { files: droppedFiles },
      preventDefault: () => {
        prevented = true;
      },
      stopImmediatePropagation: () => {
        stopped = true;
      },
    });
  }
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.deepEqual(postedMessages.at(-1), { type: "native-file-drop" });
  assert.deepEqual(dispatchedEvents.at(-1), {
    type: "tedcub:native-drag-state",
    detail: { active: false },
  });

  // Re-running script (NavigationCompleted fallback) must be idempotent
  const dragoverCountBefore = (listeners.get("dragover") || []).length;
  vm.runInNewContext(script, sandbox);
  assert.equal((listeners.get("dragover") || []).length, dragoverCountBefore);
  assert.equal((listeners.get("drop") || []).length, 1);
});

test("macOS generated bridge injection succeeds when document.documentElement is null at document_start", async () => {
  const shared = await loadSharedBridge();
  const template = extractMacosGeneratedScript(fs.readFileSync(MACOS_BRIDGE_SOURCE, "utf8"));
  assert.equal(template, normalizeNewlines(shared.buildNativeBridgeScript("macos")));
  const script = template.replaceAll(shared.NATIVE_BRIDGE_APPEARANCE_PLACEHOLDER, "dark");
  const { sandbox, doc, listeners, postedMessages } = makeFakeWindowEnv("macos");

  vm.runInNewContext(script, sandbox);

  const shell = sandbox.TedcubNativeShell as Record<string, (...args: unknown[]) => Promise<unknown>>;
  assert.equal(typeof shell, "object", "macOS window.TedcubNativeShell must attach when documentElement is null");
  for (const method of [
    "pickDirectory",
    "pickLocalPaths",
    "startWindowDrag",
    "toggleWindowZoom",
    "getSystemAppearance",
    "setAppearance",
    "getUpdateState",
    "checkForUpdates",
    "installUpdate",
    "reloadApp",
    "playNotificationSound",
  ]) {
    assert.equal(typeof shell[method], "function", `macOS bridge must expose ${method}()`);
  }
  assert.equal((listeners.get("dragover") || []).length, 0, "file drop bridge is Windows-only");
  const pickPromise = shell.pickDirectory("Choose folder");
  assert.equal(postedMessages.length, 1);
  const req = postedMessages[0] as { id: number; method: string; args: { prompt: string } };
  assert.equal(req.method, "pickDirectory");
  const resolveFn = sandbox.__tedcubBridgeResolve as (id: number, ok: boolean, payload: unknown) => void;
  resolveFn(req.id, true, "/tmp/example-workspace");
  assert.equal(await pickPromise, "/tmp/example-workspace");

  // macOS-only bridge methods ride the same WKWebView message handler and resolve/reject correctly.
  const dragPromise = shell.startWindowDrag();
  assert.deepEqual(postedMessages.at(-1), { id: 2, method: "startWindowDrag", args: {} });
  resolveFn(2, true, null);
  assert.equal(await dragPromise, null);

  const soundPromise = shell.playNotificationSound({ kind: "done" });
  const soundReq = postedMessages.at(-1) as { id: number; method: string; args: unknown };
  assert.equal(soundReq.method, "playNotificationSound");
  assert.deepEqual(soundReq.args, { kind: "done" });
  const soundRejected = assert.rejects(soundPromise, /playback blocked/);
  resolveFn(soundReq.id, false, "playback blocked");
  await soundRejected;

  doc.documentElement = { dataset: {} };
  for (const fn of listeners.get("DOMContentLoaded") || []) {
    fn({});
  }
  assert.equal(doc.documentElement.dataset.tedcubShell, "macos");
  assert.equal(doc.documentElement.dataset.tedcubVibrancy, "macos");
  assert.equal(doc.documentElement.dataset.tedcubSystemAppearance, "dark");
});

test("LlmSettingsDialog form sync seeds once per open and ignores window-focus health refreshes", () => {
  // 1. Dialog opens with health already present -> seeds once
  const first = shouldSeedLlmSettingsForm(true, true, false);
  assert.deepEqual(first, { shouldSeed: true, nextSeeded: true });

  // 2. Native folder picker closes -> window refocus triggers /api/health refresh -> must NOT re-seed
  const afterFocusRefresh = shouldSeedLlmSettingsForm(true, true, first.nextSeeded);
  assert.deepEqual(afterFocusRefresh, { shouldSeed: false, nextSeeded: true });

  // 3. Embedded panel opens before health arrives -> waits until health arrives, then seeds once
  const waitingForHealth = shouldSeedLlmSettingsForm(true, false, false);
  assert.deepEqual(waitingForHealth, { shouldSeed: false, nextSeeded: false });
  const healthArrived = shouldSeedLlmSettingsForm(true, true, waitingForHealth.nextSeeded);
  assert.deepEqual(healthArrived, { shouldSeed: true, nextSeeded: true });
  const subsequentRefresh = shouldSeedLlmSettingsForm(true, true, healthArrived.nextSeeded);
  assert.deepEqual(subsequentRefresh, { shouldSeed: false, nextSeeded: true });

  // 4. Closing dialog resets seed flag so reopening picks up latest persisted health
  const closed = shouldSeedLlmSettingsForm(false, true, subsequentRefresh.nextSeeded);
  assert.deepEqual(closed, { shouldSeed: false, nextSeeded: false });
  const reopened = shouldSeedLlmSettingsForm(true, true, closed.nextSeeded);
  assert.deepEqual(reopened, { shouldSeed: true, nextSeeded: true });
});

test("extractLlmSettingsFormSnapshot maps kernelConfig directories and custom API fields", () => {
  const fakeHealth = {
    llm: { mode: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "gpt-4.1-mini" },
    modules: [
      {
        id: "openai-compatible",
        baseUrl: "https://custom.example.com/v1",
        models: ["model-a", "model-b"],
      },
    ],
    kernelConfig: {
      rolloverSoftTokenLimit: 90000,
      autoRolloverBaton: false,
      rolloverCarryoverTurns: 4,
      sopHubDir: "C:\\Users\\demo\\sop-hub",
      workspaceRootDir: "C:\\Users\\demo\\projects",
    },
  } as unknown as HealthInfo;

  const snap = extractLlmSettingsFormSnapshot(fakeHealth);
  assert.equal(snap.customBaseUrl, "https://custom.example.com/v1");
  assert.equal(snap.customApiKey, "");
  assert.equal(snap.customModelsText, "model-a, model-b");
  assert.equal(snap.softTokenLimit, 90000);
  assert.equal(snap.autoRolloverBaton, false);
  assert.equal(snap.carryoverTurns, 4);
  assert.equal(snap.sopHubDir, "C:\\Users\\demo\\sop-hub");
  assert.equal(snap.workspaceRootDir, "C:\\Users\\demo\\projects");
});

test("extractLlmSettingsFormSnapshot reads protocol, compat, metadata and saved header names from the module", () => {
  const fakeHealth = {
    llm: {
      mode: "openai-compatible",
      apiProtocol: "anthropic-messages",
      apiVersion: "2023-06-01",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-5",
      hasApiKey: true,
      headerNames: ["X-Trace"],
    },
    modules: [
      {
        id: "openai-compatible",
        enabled: true,
        available: true,
        defaultModel: "claude-sonnet-4-5",
        baseUrl: "https://api.anthropic.com",
        models: ["claude-sonnet-4-5", "claude-haiku-4-5"],
        apiProtocol: "anthropic-messages",
        apiVersion: "2023-06-01",
        clientCompatibility: "claude-code",
        headerNames: ["X-Trace", "X-Title"],
        reasoningLevel: "high",
        modelMetadata: {
          "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true },
        },
        hasApiKey: true,
      },
    ],
    kernelConfig: {
      rolloverSoftTokenLimit: 60000,
      autoRolloverBaton: true,
      rolloverCarryoverTurns: 2,
    },
    tokenOptimization: { mode: "auto", effectiveLimit: 90000 },
  } as unknown as HealthInfo;

  const snap = extractLlmSettingsFormSnapshot(fakeHealth);
  assert.equal(snap.customApiProtocol, "anthropic-messages");
  assert.equal(snap.customApiVersion, "2023-06-01");
  assert.equal(snap.customDefaultModel, "claude-sonnet-4-5");
  assert.equal(snap.customClientCompatibility, "claude-code");
  assert.equal(snap.customReasoningLevel, "high");
  assert.equal(snap.customContextWindow, 200000);
  assert.equal(snap.customMaxOutputTokens, 16000);
  assert.deepEqual(snap.customModelMetadata, {
    "claude-sonnet-4-5": { contextWindow: 200000, maxTokens: 16000, reasoning: true },
  });
  assert.equal(snap.hasSavedCustomHeaders, true);
  assert.deepEqual(snap.savedCustomHeaderNames, ["X-Trace", "X-Title"]);
  // The dialog shows the actually effective limit (runtime token optimization).
  assert.equal(snap.softTokenLimit, 90000);

  // Round-trip snapshot -> editable form state.
  const state = createLlmSettingsFormState(snap);
  assert.equal(state.apiProtocol, "anthropic-messages");
  assert.equal(state.apiVersion, "2023-06-01");
  assert.equal(state.baseUrl, "https://api.anthropic.com");
  assert.equal(state.defaultModel, "claude-sonnet-4-5");
  assert.equal(state.modelsText, "claude-sonnet-4-5, claude-haiku-4-5");
  assert.equal(state.clientCompatibility, "claude-code");
  assert.equal(state.reasoningLevel, "high");
  assert.deepEqual(state.modelMetadataDrafts["claude-sonnet-4-5"], {
    contextWindow: "200000",
    maxTokens: "16000",
    reasoning: "true",
  });
  // Write-only fields never round-trip from health.
  assert.equal(state.apiKey, "");
  assert.equal(state.headersText, "");
  assert.equal(state.clearApiKey, false);
  assert.equal(state.headersCleared, false);
});

test("extractLlmSettingsFormSnapshot prefers customMod.defaultModel and never falls back to hardcoded gpt-4.1", () => {
  const withModule = {
    llm: { mode: "openai-compatible", apiProtocol: "openai-completions", baseUrl: "https://x/v1", model: "llm-model", hasApiKey: true },
    modules: [
      {
        id: "openai-compatible",
        enabled: true,
        available: true,
        defaultModel: "module-default",
        baseUrl: "https://x/v1",
        models: ["module-default", "other"],
        apiProtocol: "openai-completions",
      },
    ],
    kernelConfig: { rolloverSoftTokenLimit: 60000 },
  } as unknown as HealthInfo;
  const snap = extractLlmSettingsFormSnapshot(withModule);
  assert.equal(snap.customDefaultModel, "module-default");
  assert.equal(snap.customModelsText, "module-default, other");
  assert.equal(snap.hasSavedCustomHeaders, false);
  assert.deepEqual(snap.customModelMetadata, {});
  assert.equal(snap.customClientCompatibility, "default");
  assert.equal(snap.customReasoningLevel, "");

  const nonCustomNoModule = {
    llm: { mode: "demo", apiProtocol: "openai-completions", baseUrl: "", model: "demo-local", hasApiKey: false },
    modules: [],
    kernelConfig: { rolloverSoftTokenLimit: 60000 },
  } as unknown as HealthInfo;
  const emptySnap = extractLlmSettingsFormSnapshot(nonCustomNoModule);
  assert.equal(emptySnap.customModelsText, "");
  assert.equal(emptySnap.customDefaultModel, "");
  assert.equal(JSON.stringify(emptySnap).includes("gpt-4.1"), false);

  // Only without a module slot does the live custom runtime model become the default model text.
  const liveCustomNoModule = {
    llm: { mode: "openai-compatible", apiProtocol: "openai-responses", baseUrl: "https://live/v1", model: "live-model", hasApiKey: true },
    modules: [],
    kernelConfig: { rolloverSoftTokenLimit: 60000 },
  } as unknown as HealthInfo;
  const liveSnap = extractLlmSettingsFormSnapshot(liveCustomNoModule);
  assert.equal(liveSnap.customDefaultModel, "live-model");
  assert.equal(liveSnap.customModelsText, "live-model");
  assert.equal(liveSnap.customApiProtocol, "openai-responses");
});

test("fresh engine projection -> snapshot/form state has empty models/default (integration-shaped, real kernel + temp dataDir)", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-task6-fresh-"));
  try {
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 60000,
      rolloverWindowTurns: 6,
      sopHubDir: null,
    });
    const engine = new ChatSopEngine(kernel, { mode: "demo" });

    const freshMod = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.ok(freshMod, "engine exposes the standalone Model API module");
    // Real engine projection of an unconfigured slot must not fabricate models or a default.
    assert.deepEqual(freshMod.models, []);
    assert.equal(freshMod.defaultModel, "");
    assert.equal(freshMod.enabled, false);
    assert.equal(freshMod.available, false);
    assert.equal(JSON.stringify(freshMod).includes("gpt-4.1"), false);

    const healthOf = (): HealthInfo =>
      ({
        ok: true,
        llm: engine.getLlmPublicConfig(),
        modules: engine.getModulesPublicState(),
        providers: engine.listProviderPlugins(),
        kernelConfig: kernel.getContextConfig(),
      }) as unknown as HealthInfo;

    const freshSnap = extractLlmSettingsFormSnapshot(healthOf());
    assert.equal(freshSnap.customModelsText, "");
    assert.equal(freshSnap.customDefaultModel, "");
    assert.equal(freshSnap.customModelMetadata && Object.keys(freshSnap.customModelMetadata).length, 0);
    assert.equal(freshSnap.hasSavedCustomHeaders, false);
    const freshState = createLlmSettingsFormState(freshSnap);
    assert.equal(freshState.modelsText, "");
    assert.equal(freshState.defaultModel, "");
    assert.deepEqual(freshState.modelMetadataDrafts, {});
    assert.equal(JSON.stringify(freshSnap).includes("gpt-4.1"), false);

    // Enabling with base URL + key but no model must be rejected and stay disabled; the persisted
    // snapshot must not contain the fabricated vendor default.
    const rejected = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-fresh-1",
    });
    assert.equal(rejected.applied, false);
    assert.match(String(rejected.warning || ""), /模型/);
    const afterReject = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.equal(afterReject?.enabled, false);
    assert.deepEqual(afterReject?.models, []);
    assert.equal(afterReject?.defaultModel, "");
    assert.equal(JSON.stringify(engine.getPersistedModulesSnapshot()).includes("gpt-4.1"), false);

    // Even with a partial saved draft (baseUrl/key, no model), the UI still seeds no model.
    const partialSnap = extractLlmSettingsFormSnapshot(healthOf());
    assert.equal(partialSnap.customBaseUrl, "https://api.example.com/v1");
    assert.equal(partialSnap.customModelsText, "");
    assert.equal(partialSnap.customDefaultModel, "");
    assert.equal(createLlmSettingsFormState(partialSnap).defaultModel, "");

    // POST /api/config/llm path (updateLlmConfig) also refuses to invent a model for the custom slot.
    const rejectedPost = await engine.updateLlmConfig({
      mode: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-fresh-1",
    });
    assert.equal(rejectedPost.applied, false);
    assert.equal(JSON.stringify(engine.getPersistedModulesSnapshot()).includes("gpt-4.1"), false);

    // Configured flows still work: an explicit model is accepted and projected/snapshot correctly.
    const accepted = await engine.updateProviderModule("openai-compatible", {
      enabled: true,
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-fresh-1",
      defaultModel: "real-model",
      models: ["real-model"],
    });
    assert.equal(accepted.applied, true);
    const configuredMod = engine.getModulesPublicState().find((m) => m.id === "openai-compatible");
    assert.equal(configuredMod?.defaultModel, "real-model");
    assert.deepEqual(configuredMod?.models, ["real-model"]);
    assert.equal(configuredMod?.enabled, true);
    const configuredSnap = extractLlmSettingsFormSnapshot(healthOf());
    assert.equal(configuredSnap.customDefaultModel, "real-model");
    assert.equal(configuredSnap.customModelsText, "real-model");
  } finally {
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows may keep a handle briefly; best-effort cleanup.
    }
  }
});
