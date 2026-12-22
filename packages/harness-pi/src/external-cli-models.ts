import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CLAUDE_CLI_PRESET_MODELS,
  CODEBUDDY_CLI_PRESET_MODELS,
  CODEX_CLI_PRESET_MODELS,
  OPENCODE_CLI_PRESET_MODELS,
} from "@chat-sop/provider-plugins";
import {
  resolveExternalCliBinary,
  type GenericExternalCliProvider,
} from "./external-cli.js";
import { killProcessTree, resolvePlatformSpawn } from "./process-guard.js";

type DiscoverableExternalCliProvider = Exclude<GenericExternalCliProvider, "codebuddy-cli">;

const EXTERNAL_CLI_MODELS_CACHE_TTL_MS = 15 * 60_000;

const cachedDiscoveredModels: Record<DiscoverableExternalCliProvider, string[]> = {
  "claude-cli": [],
  "codex-cli": [],
  "opencode-cli": [],
};

const lastRefreshedAt: Record<DiscoverableExternalCliProvider, number> = {
  "claude-cli": 0,
  "codex-cli": 0,
  "opencode-cli": 0,
};

const refreshInFlight: Record<DiscoverableExternalCliProvider, Promise<string[]> | null> = {
  "claude-cli": null,
  "codex-cli": null,
  "opencode-cli": null,
};

function dedupeStrings(items: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function getPresetModelsForProvider(provider: GenericExternalCliProvider): string[] {
  if (provider === "claude-cli") return CLAUDE_CLI_PRESET_MODELS;
  if (provider === "codebuddy-cli") return CODEBUDDY_CLI_PRESET_MODELS;
  if (provider === "codex-cli") return CODEX_CLI_PRESET_MODELS;
  return OPENCODE_CLI_PRESET_MODELS;
}

function isCustomMockEnvBinary(provider: GenericExternalCliProvider, bin: string): boolean {
  if (provider === "claude-cli" && process.env.CLAUDE_CLI_BIN) {
    return !/^claude(?:\.(?:cmd|exe|bat))?$/i.test(path.basename(bin));
  }
  if (provider === "codex-cli" && process.env.CODEX_CLI_BIN) {
    return !/^codex(?:\.(?:cmd|exe|bat))?$/i.test(path.basename(bin));
  }
  if (provider === "opencode-cli" && process.env.OPENCODE_CLI_BIN) {
    return !/^opencode(?:\.(?:cmd|exe|bat))?$/i.test(path.basename(bin));
  }
  return false;
}

function stripAnsi(raw: string): string {
  return raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "\n");
}

/**
 * Parses model IDs from Claude Code CLI `control_request: initialize` stdout (stream-json).
 * Prefers concrete `resolvedModel` IDs so the picker shows exact model versions (e.g. `claude-opus-5-5`).
 */
export function parseClaudeInitModels(stdout: string): string[] {
  if (!stdout) return [];
  const ids: string[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    let obj: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== "object") continue;
      obj = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    if (obj.type !== "control_response") continue;
    const outer = obj.response as Record<string, unknown> | undefined;
    const inner = outer?.response as Record<string, unknown> | undefined;
    const models = inner?.models;
    if (!Array.isArray(models)) continue;
    for (const item of models) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const resolved = typeof rec.resolvedModel === "string" ? rec.resolvedModel.trim() : "";
      const value = typeof rec.value === "string" ? rec.value.trim() : "";
      const chosen = resolved || (value && value !== "default" ? value : "");
      if (chosen) ids.push(chosen);
    }
  }
  return dedupeStrings(ids);
}

/**
 * Parses Claude Code's hosted local cache file (`~/.claude/cache/model-catalog/published-*.json`),
 * putting `section: "main"` entries ahead of `"overflow"` legacy entries.
 */
export function parseClaudeModelCatalogJson(rawJson: string): string[] {
  if (!rawJson) return [];
  let outer: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object") return [];
    outer = parsed as Record<string, unknown>;
  } catch {
    return [];
  }
  const b64 = typeof outer.documentBytes === "string" ? outer.documentBytes : "";
  if (!b64) return [];
  let doc: Record<string, unknown>;
  try {
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object") return [];
    doc = parsed as Record<string, unknown>;
  } catch {
    return [];
  }
  const surfaces = doc.surfaces as Record<string, unknown> | undefined;
  const cc = surfaces?.cc as Record<string, unknown> | undefined;
  const configs = cc?.model_selector_config;
  if (!Array.isArray(configs)) return [];
  const mainIds: string[] = [];
  const overflowIds: string[] = [];
  for (const cfg of configs) {
    if (!cfg || typeof cfg !== "object") continue;
    const models = (cfg as Record<string, unknown>).models;
    if (!Array.isArray(models)) continue;
    for (const m of models) {
      if (!m || typeof m !== "object") continue;
      const rec = m as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (!id) continue;
      if (rec.section === "main") mainIds.push(id);
      else overflowIds.push(id);
    }
  }
  return dedupeStrings([...mainIds, ...overflowIds]);
}

function readClaudeLocalCatalogModels(): string[] {
  const catalogDir = path.join(os.homedir(), ".claude", "cache", "model-catalog");
  try {
    if (!fs.existsSync(catalogDir)) return [];
    const files = fs
      .readdirSync(catalogDir)
      .filter((f) => /^published-.*\.json$/i.test(f) && !/floor/i.test(f))
      .map((f) => ({
        full: path.join(catalogDir, f),
        mtimeMs: fs.statSync(path.join(catalogDir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const file of files) {
      const ids = parseClaudeModelCatalogJson(fs.readFileSync(file.full, "utf8"));
      if (ids.length > 0) return ids;
    }
  } catch {
    // best-effort fallback
  }
  return [];
}

/**
 * Parses `codex app-server` JSON-RPC `model/list` result object (handles both `result.data` and `result.models`).
 */
export function parseCodexModelListResult(resultObj: unknown): string[] {
  if (!resultObj || typeof resultObj !== "object") return [];
  const rec = resultObj as Record<string, unknown>;
  const list = Array.isArray(rec.data)
    ? rec.data
    : Array.isArray(rec.models)
      ? rec.models
      : [];
  const defaultIds: string[] = [];
  const otherIds: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (m.hidden === true || m.visibility === "hide") continue;
    const id =
      (typeof m.slug === "string" && m.slug.trim()) ||
      (typeof m.id === "string" && m.id.trim()) ||
      (typeof m.model === "string" && m.model.trim()) ||
      "";
    if (!id) continue;
    if (m.isDefault === true || m.default === true) defaultIds.push(id);
    else otherIds.push(id);
  }
  return dedupeStrings([...defaultIds, ...otherIds]);
}

/**
 * Parses local Codex CLI `$CODEX_HOME/models_cache.json` (default `~/.codex/models_cache.json`).
 */
export function parseCodexModelsCacheJson(rawJson: string): string[] {
  if (!rawJson) return [];
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object") return [];
    obj = parsed as Record<string, unknown>;
  } catch {
    return [];
  }
  const models = Array.isArray(obj.models)
    ? obj.models
    : Array.isArray(obj.data)
      ? obj.data
      : [];
  const defaultModel = typeof obj.default_model === "string" ? obj.default_model.trim() : "";
  const candidates: Array<{ id: string; priority: number; idx: number }> = [];
  models.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const m = item as Record<string, unknown>;
    if (m.hidden === true || m.visibility === "hide") return;
    const id =
      (typeof m.slug === "string" && m.slug.trim()) ||
      (typeof m.id === "string" && m.id.trim()) ||
      "";
    if (!id) return;
    const priority = typeof m.priority === "number" && Number.isFinite(m.priority) ? m.priority : Number.MAX_SAFE_INTEGER;
    candidates.push({ id, priority, idx });
  });
  candidates.sort((a, b) => a.priority - b.priority || a.idx - b.idx);
  const ids: string[] = [];
  if (defaultModel) ids.push(defaultModel);
  for (const c of candidates) ids.push(c.id);
  return dedupeStrings(ids);
}

function readCodexLocalModelsCache(): string[] {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  const cachePath = path.join(codexHome, "models_cache.json");
  try {
    if (!fs.existsSync(cachePath)) return [];
    return parseCodexModelsCacheJson(fs.readFileSync(cachePath, "utf8"));
  } catch {
    return [];
  }
}

/**
 * Parses model IDs from `opencode models` stdout while stripping ANSI sequences and noise lines.
 */
export function parseOpenCodeModelsOutput(stdout: string): string[] {
  if (!stdout) return [];
  const cleaned = stripAnsi(stdout);
  const ids: string[] = [];
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.trim();
    if (!line || /^(?:fetching|loading|available|models|usage:|error:)/i.test(line)) continue;
    const token = line.split(/\s+/)[0] || "";
    if (/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9._:-]+)+$/i.test(token)) {
      ids.push(token);
    }
  }
  return dedupeStrings(ids);
}

async function probeClaudeCliModels(bin: string): Promise<string[]> {
  return await new Promise<string[]>((resolve) => {
    const launch = resolvePlatformSpawn(bin, [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
    ]);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(launch.command, launch.args, {
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        shell: launch.shell,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      });
    } catch {
      resolve([]);
      return;
    }

    let settled = false;
    let stdout = "";
    const finish = (ids: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ids);
    };
    const timer = setTimeout(() => {
      if (child.pid) void killProcessTree(child.pid, { graceMs: 300 });
      finish(parseClaudeInitModels(stdout));
    }, 6_000);
    timer.unref();

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.includes('"control_response"')) {
        const parsed = parseClaudeInitModels(stdout);
        if (parsed.length > 0) {
          if (child.pid) void killProcessTree(child.pid, { graceMs: 200 });
          finish(parsed);
        }
      }
    });
    child.on("error", () => finish([]));
    child.on("close", () => finish(parseClaudeInitModels(stdout)));

    try {
      child.stdin?.write(
        `${JSON.stringify({
          type: "control_request",
          request_id: "tedcub_models_1",
          request: { subtype: "initialize" },
        })}\n`,
      );
      child.stdin?.end();
    } catch {
      if (child.pid) void killProcessTree(child.pid, { graceMs: 200 });
      finish([]);
    }
  });
}

async function probeCodexCliModels(bin: string): Promise<string[]> {
  return await new Promise<string[]>((resolve) => {
    const launch = resolvePlatformSpawn(bin, ["app-server"]);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(launch.command, launch.args, {
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
        shell: launch.shell,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      });
    } catch {
      resolve([]);
      return;
    }

    let settled = false;
    let lineBuf = "";
    let sentModelList = false;

    const cleanup = () => {
      if (child.pid) void killProcessTree(child.pid, { graceMs: 250 });
    };
    const finish = (ids: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(ids);
    };

    const timer = setTimeout(() => finish([]), 8_000);
    timer.unref();

    const sendJson = (payload: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify(payload)}\n`);
      } catch {
        finish([]);
      }
    };

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("{")) return;
      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== "object") return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.id === 1 && !sentModelList) {
        if (msg.error) {
          finish([]);
          return;
        }
        sentModelList = true;
        sendJson({ jsonrpc: "2.0", method: "initialized" });
        sendJson({
          jsonrpc: "2.0",
          id: 2,
          method: "model/list",
          params: { limit: 50, includeHidden: false },
        });
        return;
      }

      if (msg.id === 2) {
        if (msg.error) {
          finish([]);
          return;
        }
        finish(parseCodexModelListResult(msg.result));
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      lineBuf += chunk.toString("utf8");
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? "";
      for (const l of lines) handleLine(l);
    });
    child.on("error", () => finish([]));
    child.on("close", () => {
      if (lineBuf.trim()) handleLine(lineBuf);
      finish([]);
    });

    sendJson({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "tedcub", version: "0.1.42" },
        capabilities: {},
      },
    });
  });
}

async function runOpenCodeModelsArgs(bin: string, args: string[]): Promise<{ models: string[]; unknownFlag: boolean }> {
  return await new Promise((resolve) => {
    const launch = resolvePlatformSpawn(bin, args);
    execFile(
      launch.command,
      launch.args,
      {
        timeout: 10_000,
        shell: launch.shell,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      },
      (err, stdout, stderr) => {
        const stderrText = String(stderr || "");
        const errText = err ? `${err.message || ""}\n${stderrText}` : "";
        const unknownFlag =
          Boolean(err) &&
          args.includes("--standalone") &&
          /(?:unknown|unrecognized|invalid)\s+(?:flag|option|argument)|--standalone/i.test(errText);
        if (err || !stdout) {
          resolve({ models: [], unknownFlag });
          return;
        }
        resolve({ models: parseOpenCodeModelsOutput(String(stdout)), unknownFlag: false });
      },
    );
  });
}

async function probeOpenCodeCliModels(bin: string): Promise<string[]> {
  // OpenCode v2+ starts a persistent background `opencode serve --service` daemon (~500MB RAM)
  // unless `--standalone` is passed. Try `--standalone` first; fall back to plain `models` on v1.
  const standalone = await runOpenCodeModelsArgs(bin, ["models", "--standalone"]);
  if (standalone.models.length > 0 || !standalone.unknownFlag) {
    return standalone.models;
  }
  const legacy = await runOpenCodeModelsArgs(bin, ["models"]);
  return legacy.models;
}

function mergeWithPresets(provider: GenericExternalCliProvider, discovered: string[]): string[] {
  const presets = getPresetModelsForProvider(provider);
  if (provider === "opencode-cli") {
    return dedupeStrings(["default", ...discovered, ...presets]);
  }
  return dedupeStrings([...discovered, ...presets]);
}

function readLocalFallbackModels(provider: GenericExternalCliProvider): string[] {
  if (provider === "claude-cli") return readClaudeLocalCatalogModels();
  if (provider === "codex-cli") return readCodexLocalModelsCache();
  return [];
}

/**
 * Forces a fresh non-daemon model discovery pass for an external CLI provider.
 * Zero LLM tokens burned; falls back cleanly to local cache files and presets on error.
 */
export async function refreshExternalCliModels(
  provider: GenericExternalCliProvider,
): Promise<string[]> {
  if (provider === "codebuddy-cli") {
    return CODEBUDDY_CLI_PRESET_MODELS;
  }
  const existing = refreshInFlight[provider];
  if (existing) return existing;

  const task = (async () => {
    lastRefreshedAt[provider] = Date.now();
    const bin = resolveExternalCliBinary(provider);
    let live: string[] = [];
    if (bin) {
      if (provider === "claude-cli") live = await probeClaudeCliModels(bin);
      else if (provider === "codex-cli") live = await probeCodexCliModels(bin);
      else live = await probeOpenCodeCliModels(bin);
    }
    if (live.length > 0) {
      cachedDiscoveredModels[provider] = live;
    } else {
      const localFallback = readLocalFallbackModels(provider);
      if (localFallback.length > 0 && cachedDiscoveredModels[provider].length === 0) {
        cachedDiscoveredModels[provider] = localFallback;
      }
    }
    return mergeWithPresets(provider, cachedDiscoveredModels[provider]);
  })();

  refreshInFlight[provider] = task;
  try {
    return await task;
  } finally {
    refreshInFlight[provider] = null;
  }
}

function triggerBackgroundRefresh(provider: GenericExternalCliProvider): void {
  if (provider === "codebuddy-cli") return;
  if (refreshInFlight[provider]) return;
  const now = Date.now();
  if (now - lastRefreshedAt[provider] < EXTERNAL_CLI_MODELS_CACHE_TTL_MS) return;
  const bin = resolveExternalCliBinary(provider);
  if (!bin) return;
  if (isCustomMockEnvBinary(provider, bin)) return;
  void refreshExternalCliModels(provider);
}

/**
 * Non-blocking model list for external CLIs (`claude-cli`, `codex-cli`, `opencode-cli`).
 * Immediately returns live-cached models (or zero-subprocess local cache fallback) merged with presets,
 * and triggers a background refresh when the 15-min TTL has expired.
 */
export function getExternalCliModels(provider: GenericExternalCliProvider): string[] {
  if (provider === "codebuddy-cli") {
    return CODEBUDDY_CLI_PRESET_MODELS;
  }
  triggerBackgroundRefresh(provider);
  const cached = cachedDiscoveredModels[provider];
  if (cached.length > 0) {
    return mergeWithPresets(provider, cached);
  }
  const localFallback = readLocalFallbackModels(provider);
  if (localFallback.length > 0) {
    return mergeWithPresets(provider, localFallback);
  }
  return getPresetModelsForProvider(provider);
}

export function resetExternalCliModelsCacheForTests(): void {
  for (const p of ["claude-cli", "codex-cli", "opencode-cli"] as const) {
    cachedDiscoveredModels[p] = [];
    lastRefreshedAt[p] = 0;
    refreshInFlight[p] = null;
  }
}
