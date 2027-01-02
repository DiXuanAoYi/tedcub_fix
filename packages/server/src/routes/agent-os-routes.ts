import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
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
import {
  EvolutionStore,
  evaluateSandboxParetoGate,
  type EvolutionMuteRule,
  type EvolutionProbeConfig,
  type EvolutionProposalInput,
  type EvolutionStatus,
} from "../evolution-store.js";
import { KairosSentinel, type KairosConfig, type KairosSensorKind } from "../kairos-sentinel.js";
import { WorktreeSandboxManager } from "../worktree-sandbox.js";

const execFileAsync = promisify(execFile);

export interface AgentOsRuntime {
  budget: SidecarBudgetManager;
  vault: ProtectedHostVault;
  guardian: GuardianEngine;
  dream: DreamEngine;
  kairos: KairosSentinel;
  frustration: FrustrationCircuitBreaker;
  worktrees: WorktreeSandboxManager;
  evolution: EvolutionStore;
}

export function createAgentOsRuntime(dataDir: string): AgentOsRuntime {
  const budget = new SidecarBudgetManager({ dataDir });
  const vault = new ProtectedHostVault({ dataDir });
  const guardian = new GuardianEngine({ dataDir, vault, budget });
  const dream = new DreamEngine({ dataDir, budget });
  const kairos = new KairosSentinel({ dataDir, budget });
  const frustration = new FrustrationCircuitBreaker({ budget });
  const worktrees = new WorktreeSandboxManager({ dataDir });
  const evolution = new EvolutionStore({ dataDir });
  return { budget, vault, guardian, dream, kairos, frustration, worktrees, evolution };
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

  // --- Unified Full-Stack Self-Evolution Toolbox (SE-1 + SE-2 + NS-1 + NS-2) ---
  app.get("/api/evolution/state", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      ...runtime.evolution.getState(),
      dream: runtime.dream.getState(),
      worktrees: runtime.worktrees.listWorktrees().filter((w) => w.status === "active"),
    });
  });

  app.get("/api/evolution/stream", (c) => {
    c.header("Cache-Control", "no-store");
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "hello",
        data: JSON.stringify({
          healthScore: runtime.evolution.getHealthScore(),
          at: new Date().toISOString(),
        }),
      });
      const unsub = runtime.evolution.subscribe((ev) => {
        void stream.writeSSE({
          event: ev.type,
          data: JSON.stringify(ev),
        });
      });
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: "{}" });
      }, 25_000);
      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
      clearInterval(heartbeat);
      unsub();
    });
  });

  app.post("/api/evolution/proposals", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      proposal?: EvolutionProposalInput;
      proposals?: EvolutionProposalInput[];
      actor?: string;
    };
    const actor = body.actor || "frontend_probe";
    const list = Array.isArray(body.proposals)
      ? body.proposals
      : body.proposal
        ? [body.proposal]
        : [];
    if (list.length === 0) {
      return c.json({ error: "缺少 proposal 或 proposals" }, 400);
    }
    const recorded = list
      .slice(0, 60)
      .map((item) => runtime.evolution.record(item, actor))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
    return c.json({
      ok: true,
      recordedCount: recorded.length,
      proposals: recorded,
      healthScore: runtime.evolution.getHealthScore(),
    });
  });

  app.patch("/api/evolution/proposals/:id", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      status?: EvolutionStatus;
      resolutionNote?: string;
      dispatchedRoomId?: string;
      actor?: string;
    };
    const updated = runtime.evolution.updateProposal(
      c.req.param("id"),
      {
        status: body.status,
        resolutionNote: body.resolutionNote,
        dispatchedRoomId: body.dispatchedRoomId,
      },
      body.actor || "user",
    );
    if (!updated) return c.json({ error: "未找到该建议条目" }, 404);
    return c.json({
      ok: true,
      proposal: updated,
      healthScore: runtime.evolution.getHealthScore(),
    });
  });

  app.post("/api/evolution/proposals/batch", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      ids?: string[];
      action?: "ignore" | "restore" | "resolve" | "verify" | "delete";
    };
    if (!Array.isArray(body.ids) || !body.action) {
      return c.json({ error: "缺少 ids 或 action" }, 400);
    }
    const res = runtime.evolution.batchAction(body.ids.map(String), body.action, "user");
    return c.json({
      ok: true,
      ...res,
      healthScore: runtime.evolution.getHealthScore(),
    });
  });

  app.post("/api/evolution/clear", (c) => {
    const res = runtime.evolution.clearAll("user");
    return c.json({ ok: true, ...res, healthScore: runtime.evolution.getHealthScore() });
  });

  app.post("/api/evolution/undo-clear", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { undoToken?: string };
    const res = runtime.evolution.undoClear(body.undoToken, "user");
    return c.json(
      { ...res, healthScore: runtime.evolution.getHealthScore() },
      res.ok ? 200 : 400,
    );
  });

  app.put("/api/evolution/config", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<EvolutionProbeConfig>;
    return c.json({ ok: true, config: runtime.evolution.updateConfig(body) });
  });

  app.post("/api/evolution/mute-rules", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      pattern?: string;
      field?: EvolutionMuteRule["field"];
      note?: string;
    };
    if (!body.pattern?.trim()) return c.json({ error: "pattern 不能为空" }, 400);
    const rule = runtime.evolution.addMuteRule({
      pattern: body.pattern,
      field: body.field,
      note: body.note,
    });
    return c.json({ ok: true, rule });
  });

  app.delete("/api/evolution/mute-rules/:id", (c) => {
    return c.json({ ok: runtime.evolution.removeMuteRule(c.req.param("id")) });
  });

  app.post("/api/evolution/export", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      format?: "json" | "markdown" | "github_issue";
      ids?: string[];
    };
    const fmt = body.format || "markdown";
    return c.json(runtime.evolution.exportBundle(fmt, body.ids));
  });

  app.post("/api/evolution/import", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      proposals?: EvolutionProposalInput[];
    };
    if (!Array.isArray(body.proposals)) {
      return c.json({ error: "缺少 proposals 数组" }, 400);
    }
    const res = runtime.evolution.importBundle(body.proposals, "import");
    return c.json({ ok: true, ...res, healthScore: runtime.evolution.getHealthScore() });
  });

  // SE-2: Run DreamEngine and mirror pending conflicts / poison blocks into EvolutionStore
  app.post("/api/evolution/sync-dream", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      trailsPath?: string;
      workspaceRoot?: string;
      force?: boolean;
    };
    const trailsPath = body.trailsPath?.trim() || getDefaultTrailsPath?.() || "";
    if (!trailsPath) {
      return c.json({ error: "未挂载 SOP 中枢且未提供 trailsPath" }, 400);
    }
    const dreamResult = await runtime.dream.runConsolidation({
      trailsPath,
      workspaceRoot: body.workspaceRoot || getDefaultWorkspaceRoot?.() || undefined,
      force: Boolean(body.force),
    });
    const pending = runtime.dream.getState().pendingPatches;
    let syncedCount = 0;
    for (const patch of pending) {
      const rec = runtime.evolution.record(
        {
          fingerprint: `dream:${patch.id}`,
          source: "dream",
          category: "memory",
          severity: patch.kind === "resolve_conflict" ? "P1" : "P2",
          title: `记忆自愈待确认：${patch.summary}`,
          titleEn: `DreamEngine patch pending: ${patch.summary}`,
          evidence: `${patch.evidence}\n${patch.beforeLines.slice(0, 3).join("\n")}`,
          recommendation: "前往 Agent OS 治理面板或直接审阅该记忆差异，确认采纳或锁定保留。",
          recommendationEn: "Review this semantic memory diff in Agent OS Dream Inbox to accept, reject, or pin.",
          promptForAi: `DreamEngine 检测到 SOP 记忆冲突/待整理项（${patch.id}）：${patch.summary}。证据：${patch.evidence}。请核对对应 SOP/trails 记忆并给出清理建议。`,
        },
        "dream_engine",
      );
      if (rec) syncedCount += 1;
    }
    runtime.evolution.recordAudit({
      action: "dream_sync",
      actor: "dream_engine",
      detail: `DreamEngine 完成：自动清理 ${dreamResult.autoAppliedCount} 项，同步 ${syncedCount} 项待确认冲突`,
    });
    return c.json({
      ok: true,
      dreamResult,
      syncedCount,
      healthScore: runtime.evolution.getHealthScore(),
    });
  });

  // NS-2: Worktree Sandbox Self-Healing Workflow (create -> verify -> apply / discard)
  app.post("/api/evolution/proposals/:id/sandbox", async (c) => {
    const id = c.req.param("id");
    const proposal = runtime.evolution.getById(id);
    if (!proposal) return c.json({ error: "未找到该建议条目" }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { repoDir?: string };
    const repoDir = body.repoDir?.trim() || getDefaultWorkspaceRoot?.() || "";
    if (!repoDir) return c.json({ error: "缺少 Git 工作区路径 repoDir" }, 400);
    try {
      const shortId = id.replace(/[^a-zA-Z0-9_-]/g, "").slice(-10);
      const wt = await runtime.worktrees.createWorktree({
        repoDir,
        runId: `evo-${shortId}`,
        member: "healer",
      });
      const updated = runtime.evolution.updateProposal(
        id,
        {
          status: "dispatched",
          sandboxWorktreeId: wt.id,
          sandboxBranch: wt.branchName,
          sandboxPath: wt.worktreePath,
        },
        "sandbox",
      );
      runtime.evolution.recordAudit({
        action: "sandbox_create",
        proposalId: id,
        actor: "sandbox",
        detail: `创建隔离 Worktree 沙箱 ${wt.branchName} (${wt.worktreePath})`,
      });
      const promptForSandbox = [
        `【隔离沙箱自愈任务 · Proposal ${id}】`,
        `工作目录（已为你创建独立 Git Worktree，请仅在此目录内修改代码）：${wt.worktreePath}`,
        `分支：${wt.branchName}`,
        ``,
        proposal.promptForAi,
        ``,
        `完成后请在该 Worktree 内运行类型检查与相关单元测试，并调用 tedcub_evolution(action="resolve", id="${id}", resolutionNote="...") 回写修复说明；不要自行合并主分支，由用户在自进化工具箱审核 Diff 后一键合并。`,
      ].join("\n");
      return c.json({ ok: true, worktree: wt, proposal: updated, promptForSandbox });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/evolution/proposals/:id/sandbox/verify", async (c) => {
    const id = c.req.param("id");
    const proposal = runtime.evolution.getById(id);
    if (!proposal || !proposal.sandboxWorktreeId || !proposal.sandboxPath) {
      return c.json({ error: "该建议未绑定活跃的隔离沙箱" }, 400);
    }
    try {
      const preview = await runtime.worktrees.previewMerge(proposal.sandboxWorktreeId);
      let typecheckPassed = true;
      let outputTail = "";
      try {
        const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
        const { stdout, stderr } = await execFileAsync(npmBin, ["run", "typecheck"], {
          cwd: proposal.sandboxPath,
          timeout: 90_000,
          maxBuffer: 2 * 1024 * 1024,
          windowsHide: true,
        });
        outputTail = `${stdout}\n${stderr}`.trim().slice(-1200);
      } catch (err) {
        typecheckPassed = false;
        const e = err as { stdout?: string; stderr?: string; message?: string };
        outputTail = `${e.stdout || ""}\n${e.stderr || ""}\n${e.message || ""}`.trim().slice(-1200);
      }
      const paretoGate = evaluateSandboxParetoGate({
        typecheckPassed,
        hasConflicts: preview.hasConflicts,
        changedFiles: preview.changedFiles,
        proposalFingerprint: proposal.fingerprint,
        activeGuards: runtime.evolution.getRegressionGuards(),
      });
      runtime.evolution.recordAudit({
        action: "sandbox_verify",
        proposalId: id,
        actor: "sandbox",
        detail: `沙箱自检：typecheck=${typecheckPassed ? "PASS" : "FAIL"}，变更文件=${preview.changedFiles.length}，冲突=${preview.hasConflicts ? "YES" : "NO"}，${paretoGate.verdictZh}`,
      });
      return c.json({
        ok: true,
        typecheckPassed,
        outputTail,
        preview,
        paretoGate,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/evolution/proposals/:id/sandbox/apply", async (c) => {
    const id = c.req.param("id");
    const proposal = runtime.evolution.getById(id);
    if (!proposal || !proposal.sandboxWorktreeId) {
      return c.json({ error: "该建议未绑定活跃的隔离沙箱" }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as { squash?: boolean };
    try {
      const res = await runtime.worktrees.applyWorktree(
        proposal.sandboxWorktreeId,
        body.squash !== false,
      );
      if (!res.ok) return c.json(res, 409);
      const updated = runtime.evolution.updateProposal(
        id,
        {
          status: "resolved",
          resolutionNote: `通过隔离沙箱 ${proposal.sandboxBranch || proposal.sandboxWorktreeId} 合并应用`,
          sandboxWorktreeId: "",
          sandboxBranch: "",
          sandboxPath: "",
        },
        "sandbox",
      );
      runtime.evolution.recordAudit({
        action: "sandbox_apply",
        proposalId: id,
        actor: "sandbox",
        detail: `沙箱变更已合并到主分支：${res.message}`,
      });
      return c.json({ ok: true, result: res, proposal: updated });
    } catch (err) {
      return c.json({ ok: false, message: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/api/evolution/proposals/:id/sandbox/discard", async (c) => {
    const id = c.req.param("id");
    const proposal = runtime.evolution.getById(id);
    if (!proposal || !proposal.sandboxWorktreeId) {
      return c.json({ error: "该建议未绑定活跃的隔离沙箱" }, 400);
    }
    const res = await runtime.worktrees.discardWorktree(proposal.sandboxWorktreeId);
    const updated = runtime.evolution.updateProposal(
      id,
      {
        sandboxWorktreeId: "",
        sandboxBranch: "",
        sandboxPath: "",
      },
      "sandbox",
    );
    runtime.evolution.recordAudit({
      action: "sandbox_discard",
      proposalId: id,
      actor: "sandbox",
      detail: `已丢弃隔离沙箱 ${proposal.sandboxWorktreeId}`,
    });
    return c.json({ ok: true, result: res, proposal: updated });
  });

  // Phase 2: Distill defensive rule/skill patch & manage co-evolved regression guards
  app.post("/api/evolution/proposals/:id/distill", (c) => {
    const id = c.req.param("id");
    const updated = runtime.evolution.distillProposal(id, "user");
    if (!updated) return c.json({ error: "未找到该建议条目" }, 404);
    return c.json({ ok: true, proposal: updated });
  });

  app.patch("/api/evolution/proposals/:id/patch", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      status?: "draft" | "applied" | "dismissed";
    };
    if (!body.status || !["draft", "applied", "dismissed"].includes(body.status)) {
      return c.json({ error: "无效的补丁状态" }, 400);
    }
    const updated = runtime.evolution.setDistilledPatchStatus(id, body.status, "user");
    if (!updated) return c.json({ error: "未找到该建议或补丁草案" }, 404);
    return c.json({ ok: true, proposal: updated });
  });

  app.patch("/api/evolution/guards/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };
    const updated = runtime.evolution.toggleRegressionGuard(id, Boolean(body.enabled));
    if (!updated) return c.json({ error: "未找到该回归守卫" }, 404);
    return c.json({ ok: true, guard: updated });
  });

  app.delete("/api/evolution/guards/:id", (c) => {
    const removed = runtime.evolution.removeRegressionGuard(c.req.param("id"));
    return c.json({ ok: removed });
  });
}

export function resolveHubTrailsPath(hubDir: string | null | undefined): string | null {
  if (!hubDir) return null;
  return path.join(hubDir, "trails.log");
}
