import crypto from "node:crypto";
import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";
import {
  evaluateCaseOutput,
  type EvalCase,
  type EvalCaseRunResult,
  type EvalRunReport,
  type EvalWorkbenchStore,
} from "../eval-workbench.js";

export interface EvalRouteDeps {
  evalStore: EvalWorkbenchStore;
  kernel: SopKernel;
  engine: ChatSopEngine;
  isLocalDesktopRequest: (c: Context) => boolean;
}

/**
 * Autonomous Eval Workbench routes (NS-4).
 */
export function registerEvalRoutes(app: Hono, deps: EvalRouteDeps): void {
  const { evalStore, kernel, engine, isLocalDesktopRequest } = deps;

  app.get("/api/eval/suites", (c) => {
    return c.json({ suites: evalStore.listSuites() });
  });

  app.post("/api/eval/suites", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "Only local desktop can create eval suites" }, 403);
    }
    const body = (await c.req.json().catch(() => null)) as {
      name?: string;
      description?: string;
      cases?: EvalCase[];
    } | null;
    if (!body?.name || !Array.isArray(body.cases) || body.cases.length === 0) {
      return c.json({ error: "name and non-empty cases[] are required" }, 400);
    }
    const suite = evalStore.createSuite({
      name: body.name,
      description: body.description,
      cases: body.cases,
    });
    return c.json({ suite }, 201);
  });

  app.delete("/api/eval/suites/:id", (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "Only local desktop can delete eval suites" }, 403);
    }
    const ok = evalStore.deleteSuite(c.req.param("id"));
    if (!ok) return c.json({ error: "Custom eval suite not found" }, 404);
    return c.json({ ok: true });
  });

  app.get("/api/eval/runs", (c) => {
    const suiteId = c.req.query("suiteId") || undefined;
    return c.json({ runs: evalStore.listRuns(suiteId) });
  });

  /**
   * Run an eval suite. Supports:
   * - live execution via ChatSopEngine (default), OR
   * - offline/CI scoring when `outputsByCaseId` is provided.
   */
  app.post("/api/eval/suites/:id/run", async (c) => {
    if (!isLocalDesktopRequest(c)) {
      return c.json({ error: "Only local desktop can run eval suites" }, 403);
    }
    const suite = evalStore.getSuite(c.req.param("id"));
    if (!suite) return c.json({ error: "Eval suite not found" }, 404);

    const body = (await c.req.json().catch(() => ({}))) as {
      modelLabel?: string;
      outputsByCaseId?: Record<string, string>;
    };

    const activeLlm = engine.getActiveModelInfo();
    const modelLabel = body.modelLabel || `${activeLlm.provider || "tedcub"}/${activeLlm.model || "default"}`;
    const startedAt = new Date().toISOString();
    const results: EvalCaseRunResult[] = [];

    for (const tc of suite.cases) {
      const t0 = Date.now();
      let output = "";
      if (body.outputsByCaseId && typeof body.outputsByCaseId[tc.id] === "string") {
        output = body.outputsByCaseId[tc.id];
      } else {
        const tempRoom = kernel.createRoom({
          name: `Eval ${suite.name} / ${tc.id}`,
          kind: "direct",
        });
        try {
          const res = await engine.sendMessage(tempRoom.id, tc.prompt);
          output = (res.assistantMessage?.content || "").trim();
        } catch (err) {
          output = `[ERROR] ${(err as Error).message}`;
        } finally {
          try {
            kernel.purgeRoom(tempRoom.id);
          } catch {
            // ignore
          }
        }
      }
      const durationMs = Math.max(1, Date.now() - t0);
      const judged = evaluateCaseOutput(output, durationMs, tc.assertions);
      results.push({
        caseId: tc.id,
        caseName: tc.name,
        passed: judged.passed,
        durationMs,
        outputPreview: output.slice(0, 300),
        assertions: judged.outcomes,
      });
    }

    const passedCases = results.filter((r) => r.passed).length;
    const totalCases = results.length;
    const avgDurationMs =
      totalCases > 0 ? Math.round(results.reduce((acc, r) => acc + r.durationMs, 0) / totalCases) : 0;

    const report: EvalRunReport = evalStore.recordRun({
      runId: `evalrun_${crypto.randomBytes(6).toString("hex")}`,
      suiteId: suite.id,
      suiteName: suite.name,
      modelLabel,
      startedAt,
      finishedAt: new Date().toISOString(),
      totalCases,
      passedCases,
      passRate: totalCases > 0 ? Number((passedCases / totalCases).toFixed(4)) : 0,
      avgDurationMs,
      results,
    });

    return c.json({ ok: true, report }, 201);
  });
}
