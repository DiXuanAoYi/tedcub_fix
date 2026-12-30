import path from "node:path";
import type { Hono } from "hono";
import {
  FrustrationCircuitBreaker,
  GuardianEngine,
  ProtectedHostVault,
  SidecarBudgetManager,
  getCodeDiagnostics,
  getCodeOutline,
  getCodeSymbolCard,
  type CapabilityLeaseScope,
  type CustomVaultRuleInput,
  type GuardianConfig,
} from "@chat-sop/harness-pi";
import { DreamEngine, type DreamEngineConfig } from "../dream-engine.js";
import { KairosSentinel, type KairosConfig, type KairosSensorKind } from "../kairos-sentinel.js";
import { WorktreeSandboxManager } from "../worktree-sandbox.js";

export interface AgentOsRuntime {
  budget: SidecarBudgetManager;
  vault: ProtectedHostVault;
  guardian: GuardianEngine;
  dream: DreamEngine;
  kairos: KairosSentinel;
  frustration: FrustrationCircuitBreaker;
  worktrees: WorktreeSandboxManager;
}

export function createAgentOsRuntime(dataDir: string): AgentOsRuntime {
  const budget = new SidecarBudgetManager({ dataDir });
  const vault = new ProtectedHostVault({ dataDir });
  const guardian = new GuardianEngine({ dataDir, vault, budget });
  const dream = new DreamEngine({ dataDir, budget });
  const kairos = new KairosSentinel({ dataDir, budget });
  const frustration = new FrustrationCircuitBreaker({ budget });
  const worktrees = new WorktreeSandboxManager({ dataDir });
  return { budget, vault, guardian, dream, kairos, frustration, worktrees };
}

export interface AgentOsRouteDeps {
  runtime: AgentOsRuntime;
  getDefaultTrailsPath?: () => string | null;
  getDefaultWorkspaceRoot?: () => string | null;
}

/**
 * Unified Agent OS 100X Kernel routes:
 * - Sidecar Micro-Budget Guardrail
 * - Guardian Risk Engine & Protected Host Vault
 * - DreamEngine Memory Self-Healing & Diff Inbox
 * - KAIROS Zero-Token Sentinel
 * - Frustration Circuit Breaker
 * - Worktree Swarm Sandbox
 * - Semantic Code Graph (LSP+)
 */
export function registerAgentOsRoutes(app: Hono, deps: AgentOsRouteDeps): void {
  const { runtime, getDefaultTrailsPath, getDefaultWorkspaceRoot } = deps;

  // --- Sidecar Micro-Budget ---
  app.get("/api/agent-os/budget", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(runtime.budget.getSnapshot());
  });

  app.put("/api/agent-os/budget", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { dailyBudgetTokens?: number };
    if (typeof body.dailyBudgetTokens !== "number" || !Number.isFinite(body.dailyBudgetTokens)) {
      return c.json({ error: "dailyBudgetTokens 必须为有效数字" }, 400);
    }
    return c.json(runtime.budget.setDailyBudget(body.dailyBudgetTokens));
  });

  app.post("/api/agent-os/budget/reset", (c) => {
    return c.json(runtime.budget.resetToday());
  });

  // --- Guardian Engine & Protected Host Vault ---
  app.get("/api/agent-os/guardian", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      config: runtime.guardian.getConfig(),
      leases: runtime.guardian.listLeases(),
      vault: runtime.vault.listRules(),
      budget: runtime.budget.getSnapshot(),
    });
  });

  app.put("/api/agent-os/guardian/config", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<GuardianConfig>;
    return c.json(runtime.guardian.updateConfig(body));
  });

  app.post("/api/agent-os/guardian/evaluate", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      toolName?: string;
      args?: Record<string, unknown>;
      workspaceRoot?: string;
      userIntent?: string;
    };
    if (!body.toolName?.trim()) {
      return c.json({ error: "缺少 toolName" }, 400);
    }
    const result = runtime.guardian.evaluate({
      toolName: body.toolName,
      args: body.args || {},
      workspaceRoot: body.workspaceRoot || getDefaultWorkspaceRoot?.() || undefined,
      userIntent: body.userIntent,
    });
    return c.json(result);
  });

  app.post("/api/agent-os/guardian/leases", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      scope?: CapabilityLeaseScope;
      toolName?: string;
      matcher?: string;
      ttlMs?: number;
      note?: string;
    };
    if (!body.scope || !body.toolName) {
      return c.json({ error: "缺少 scope 或 toolName" }, 400);
    }
    const lease = runtime.guardian.grantLease({
      scope: body.scope,
      toolName: body.toolName,
      matcher: body.matcher || "",
      ttlMs: body.ttlMs,
      note: body.note,
    });
    return c.json({ lease });
  });

  app.delete("/api/agent-os/guardian/leases/:id", (c) => {
    const ok = runtime.guardian.revokeLease(c.req.param("id"));
    return c.json({ ok });
  });

  app.post("/api/agent-os/vault/rules", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as CustomVaultRuleInput;
    if (!body.pattern?.trim()) {
      return c.json({ error: "pattern 不能为空" }, 400);
    }
    const rule = runtime.vault.addCustomRule(body);
    return c.json({ rule });
  });

  app.delete("/api/agent-os/vault/rules/:id", (c) => {
    const ok = runtime.vault.removeCustomRule(c.req.param("id"));
    return c.json({ ok });
  });

  // --- DreamEngine ---
  app.get("/api/agent-os/dream", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(runtime.dream.getState());
  });

  app.put("/api/agent-os/dream/config", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<DreamEngineConfig>;
    return c.json(runtime.dream.updateConfig(body));
  });

  app.post("/api/agent-os/dream/run", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      trailsPath?: string;
      workspaceRoot?: string;
      force?: boolean;
    };
    const trailsPath = body.trailsPath?.trim() || getDefaultTrailsPath?.() || "";
    if (!trailsPath) {
      return c.json({ error: "未挂载 SOP 中枢且未提供 trailsPath" }, 400);
    }
    const result = await runtime.dream.runConsolidation({
      trailsPath,
      workspaceRoot: body.workspaceRoot || getDefaultWorkspaceRoot?.() || undefined,
      force: Boolean(body.force),
    });
    return c.json(result);
  });

  app.post("/api/agent-os/dream/patches/:id/accept", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { trailsPath?: string };
    const trailsPath = body.trailsPath?.trim() || getDefaultTrailsPath?.() || "";
    if (!trailsPath) return c.json({ error: "缺少 trailsPath" }, 400);
    return c.json(runtime.dream.acceptPatch(c.req.param("id"), trailsPath));
  });

  app.post("/api/agent-os/dream/patches/:id/reject", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { pin?: boolean };
    return c.json(runtime.dream.rejectPatch(c.req.param("id"), Boolean(body.pin)));
  });

  app.post("/api/agent-os/dream/snapshots/:id/rollback", (c) => {
    return c.json(runtime.dream.rollbackSnapshot(c.req.param("id")));
  });

  // --- KAIROS Sentinel ---
  app.get("/api/agent-os/kairos", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(runtime.kairos.getState());
  });

  app.put("/api/agent-os/kairos/config", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<KairosConfig>;
    return c.json(runtime.kairos.updateConfig(body));
  });

  app.post("/api/agent-os/kairos/sensors", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      kind?: KairosSensorKind;
      target?: string;
      enabled?: boolean;
    };
    if (!body.kind || !body.target?.trim()) {
      return c.json({ error: "缺少 kind 或 target" }, 400);
    }
    const sensor = runtime.kairos.addSensor({
      name: body.name || body.target,
      kind: body.kind,
      target: body.target,
      enabled: body.enabled,
    });
    return c.json({ sensor });
  });

  app.delete("/api/agent-os/kairos/sensors/:id", (c) => {
    return c.json({ ok: runtime.kairos.removeSensor(c.req.param("id")) });
  });

  app.post("/api/agent-os/kairos/poll", async (c) => {
    const res = await runtime.kairos.pollOnce();
    return c.json(res);
  });

  // --- Frustration Circuit Breaker ---
  app.get("/api/agent-os/frustration/:roomId", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(runtime.frustration.getSnapshot(c.req.param("roomId")));
  });

  app.post("/api/agent-os/frustration/:roomId/reset", (c) => {
    return c.json(runtime.frustration.resetRoom(c.req.param("roomId")));
  });

  // --- Worktree Swarm Sandbox ---
  app.get("/api/agent-os/worktrees", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      worktrees: runtime.worktrees.listWorktrees(),
      claims: runtime.worktrees.claims.listClaims(),
    });
  });

  app.post("/api/agent-os/worktrees", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      repoDir?: string;
      runId?: string;
      member?: string;
    };
    const repoDir = body.repoDir?.trim() || getDefaultWorkspaceRoot?.() || "";
    if (!repoDir) return c.json({ error: "缺少 repoDir" }, 400);
    try {
      const record = await runtime.worktrees.createWorktree({
        repoDir,
        runId: body.runId || `manual-${Date.now().toString(36)}`,
        member: body.member || "worker",
      });
      return c.json({ worktree: record });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.get("/api/agent-os/worktrees/:id/preview", async (c) => {
    try {
      const preview = await runtime.worktrees.previewMerge(c.req.param("id"));
      return c.json(preview);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/agent-os/worktrees/:id/apply", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { squash?: boolean };
    try {
      const res = await runtime.worktrees.applyWorktree(c.req.param("id"), Boolean(body.squash));
      return c.json(res, res.ok ? 200 : 409);
    } catch (err) {
      return c.json({ ok: false, message: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/agent-os/worktrees/:id/discard", async (c) => {
    const res = await runtime.worktrees.discardWorktree(c.req.param("id"));
    return c.json(res);
  });

  app.post("/api/agent-os/worktrees/prune", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { repoDir?: string };
    const res = await runtime.worktrees.pruneOrphans(body.repoDir || getDefaultWorkspaceRoot?.() || undefined);
    return c.json(res);
  });

  // --- Semantic Code Graph (LSP+) ---
  app.post("/api/agent-os/code-graph/outline", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { file?: string };
    if (!body.file?.trim()) return c.json({ error: "缺少 file" }, 400);
    try {
      return c.json(getCodeOutline(body.file));
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/agent-os/code-graph/symbol-card", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      file?: string;
      symbolOrLine?: string | number;
      workspaceRoot?: string;
    };
    if (!body.file?.trim() || (typeof body.symbolOrLine !== "string" && typeof body.symbolOrLine !== "number")) {
      return c.json({ error: "缺少 file 或 symbolOrLine" }, 400);
    }
    try {
      return c.json(
        getCodeSymbolCard({
          filePath: body.file,
          symbolOrLine: body.symbolOrLine,
          workspaceRoot: body.workspaceRoot || getDefaultWorkspaceRoot?.() || undefined,
        }),
      );
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/agent-os/code-graph/diagnostics", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      paths?: string[];
      workspaceRoot?: string;
    };
    const paths = Array.isArray(body.paths) ? body.paths.map(String).filter(Boolean) : [];
    if (paths.length === 0) return c.json({ error: "缺少 paths" }, 400);
    const items = getCodeDiagnostics({
      paths,
      workspaceRoot: body.workspaceRoot || getDefaultWorkspaceRoot?.() || undefined,
    });
    return c.json({ count: items.length, diagnostics: items });
  });
}

export function resolveHubTrailsPath(hubDir: string | null | undefined): string | null {
  if (!hubDir) return null;
  return path.join(hubDir, "trails.log");
}
