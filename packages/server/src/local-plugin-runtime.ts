import { spawn } from "node:child_process";
import fs from "node:fs";
import type {
  LocalPluginManager,
  PluginHookSpec,
  PluginMcpServerSpec,
} from "./local-plugin-manager.js";

export type LocalPluginHookItem = PluginHookSpec & { pluginId: string; pluginName: string };
export type LocalPluginMcpItem = PluginMcpServerSpec & { pluginId: string; pluginName: string };

export interface PluginHookExecutionResult {
  pluginId: string;
  pluginName: string;
  hookName: string;
  phase: string;
  ok: boolean;
  exitCode: number | null;
  durationMs: number;
  stdout?: string;
  stderr?: string;
  error?: string;
}

export interface PluginRuntimeSnapshot {
  activeSkillCount: number;
  activeHookCount: number;
  activeMcpCount: number;
  skillPromptBytes: number;
  recentHookRuns: PluginHookExecutionResult[];
}

const MAX_SKILL_BLOCK_BYTES = 24 * 1024;
const MAX_SINGLE_SKILL_BYTES = 6 * 1024;
const DEFAULT_HOOK_TIMEOUT_MS = 8_000;
const MAX_RECENT_HOOK_RUNS = 40;

const SECRET_ENV_KEY_RE = /(api[_-]?key|token|secret|password|passwd|credential|private[_-]?key|cookie|auth)/i;

function buildSafeHookEnv(): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (SECRET_ENV_KEY_RE.test(k)) continue;
    safe[k] = v;
  }
  return safe;
}

/**
 * Runtime bridge that turns LocalPluginManager's enabled plugin declarations
 * (skills, hooks, mcpServers) into live execution capabilities.
 */
export class LocalPluginRuntime {
  private readonly manager: LocalPluginManager;
  private readonly recentHookRuns: PluginHookExecutionResult[] = [];

  constructor(manager: LocalPluginManager) {
    this.manager = manager;
  }

  buildActiveSkillsPromptBlock(maxBytes: number = MAX_SKILL_BLOCK_BYTES): string {
    const contributions = this.manager.getActiveContributions();
    if (!contributions.skills.length) return "";

    const sections: string[] = [];
    let usedBytes = 0;

    for (const skill of contributions.skills) {
      if (usedBytes >= maxBytes) break;
      try {
        if (!fs.existsSync(skill.absPath)) continue;
        const stat = fs.statSync(skill.absPath);
        if (!stat.isFile()) continue;
        let raw = fs.readFileSync(skill.absPath, "utf8").trim();
        if (!raw) continue;
        if (Buffer.byteLength(raw, "utf8") > MAX_SINGLE_SKILL_BYTES) {
          raw = raw.slice(0, MAX_SINGLE_SKILL_BYTES) + "\n...[truncated]";
        }
        const label = skill.title || skill.id;
        const header = `### Plugin Skill: ${label} (${skill.pluginName}/${skill.id})`;
        const desc = skill.description ? `\n> ${skill.description}` : "";
        const block = `${header}${desc}\n${raw}`;
        const blockBytes = Buffer.byteLength(block, "utf8");
        if (usedBytes + blockBytes > maxBytes) {
          if (sections.length === 0) {
            sections.push(block.slice(0, Math.max(256, maxBytes - 64)) + "\n...[truncated]");
          }
          break;
        }
        sections.push(block);
        usedBytes += blockBytes;
      } catch {
        // Never break prompt construction if one plugin file is unreadable
      }
    }

    if (!sections.length) return "";
    return [
      "## Active Local Plugin Skills",
      "The following skills are provided by user-enabled local plugins:",
      "",
      sections.join("\n\n"),
    ].join("\n");
  }

  getActiveMcpServers(): LocalPluginMcpItem[] {
    return this.manager.getActiveContributions().mcpServers;
  }

  getHooksForEvent(phase: string): LocalPluginHookItem[] {
    const clean = phase.trim();
    if (!clean) return [];
    return this.manager.getActiveContributions().hooks.filter((h) => {
      const p = String(h.phase || "");
      return p === clean || p === "*";
    });
  }

  async dispatchEventHooks(
    phase: string,
    payload: Record<string, unknown>,
    options?: { timeoutMs?: number },
  ): Promise<PluginHookExecutionResult[]> {
    const hooks = this.getHooksForEvent(phase);
    if (!hooks.length) return [];

    const timeoutMs = Math.max(500, Math.min(30_000, options?.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS));
    const payloadJson = JSON.stringify({ phase, timestamp: new Date().toISOString(), payload });
    const results: PluginHookExecutionResult[] = [];

    for (const hook of hooks) {
      const result = await this.runSingleHook(hook, phase, payloadJson, hook.timeoutMs ?? timeoutMs);
      results.push(result);
      this.recentHookRuns.push(result);
      if (this.recentHookRuns.length > MAX_RECENT_HOOK_RUNS) {
        this.recentHookRuns.splice(0, this.recentHookRuns.length - MAX_RECENT_HOOK_RUNS);
      }
    }

    return results;
  }

  private runSingleHook(
    hook: LocalPluginHookItem,
    phase: string,
    payloadJson: string,
    timeoutMs: number,
  ): Promise<PluginHookExecutionResult> {
    const startedAt = Date.now();
    const command = String(hook.command || "").trim();
    if (!command) {
      return Promise.resolve({
        pluginId: hook.pluginId,
        pluginName: hook.pluginName,
        hookName: hook.name,
        phase,
        ok: false,
        exitCode: null,
        durationMs: 0,
        error: "Hook command is empty",
      });
    }

    const args = Array.isArray(hook.args) ? hook.args.map(String) : [];

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const finish = (res: Omit<PluginHookExecutionResult, "pluginId" | "pluginName" | "hookName" | "phase" | "durationMs">) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({
          pluginId: hook.pluginId,
          pluginName: hook.pluginName,
          hookName: hook.name,
          phase,
          durationMs: Date.now() - startedAt,
          ...res,
        });
      };

      try {
        const child = spawn(command, args, {
          shell: false,
          cwd: hook.cwd || undefined,
          stdio: ["pipe", "pipe", "pipe"],
          env: {
            ...buildSafeHookEnv(),
            TEDCUB_HOOK_PHASE: phase,
            TEDCUB_PLUGIN_ID: hook.pluginId,
          },
        });

        timer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
          finish({
            ok: false,
            exitCode: null,
            stdout: stdout.slice(0, 1024),
            stderr: stderr.slice(0, 1024),
            error: `Hook timed out after ${timeoutMs}ms`,
          });
        }, timeoutMs);

        child.stdout?.on("data", (chunk: Buffer) => {
          if (stdout.length < 4096) stdout += chunk.toString("utf8");
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          if (stderr.length < 4096) stderr += chunk.toString("utf8");
        });
        child.stdin?.on("error", () => {
          // Ignore EPIPE when hook exits early
        });
        child.on("error", (err) => {
          finish({
            ok: false,
            exitCode: null,
            stdout: stdout.slice(0, 1024),
            stderr: stderr.slice(0, 1024),
            error: err.message,
          });
        });
        child.on("close", (code) => {
          finish({
            ok: code === 0,
            exitCode: code,
            stdout: stdout.trim().slice(0, 1024) || undefined,
            stderr: stderr.trim().slice(0, 1024) || undefined,
            ...(code !== 0 ? { error: `Exited with code ${code}` } : {}),
          });
        });

        child.stdin?.end(payloadJson);
      } catch (err) {
        finish({
          ok: false,
          exitCode: null,
          error: (err as Error).message,
        });
      }
    });
  }

  getRuntimeSnapshot(): PluginRuntimeSnapshot {
    const contributions = this.manager.getActiveContributions();
    const skillPrompt = this.buildActiveSkillsPromptBlock();
    return {
      activeSkillCount: contributions.skills.length,
      activeHookCount: contributions.hooks.length,
      activeMcpCount: contributions.mcpServers.length,
      skillPromptBytes: Buffer.byteLength(skillPrompt, "utf8"),
      recentHookRuns: [...this.recentHookRuns].reverse(),
    };
  }
}
