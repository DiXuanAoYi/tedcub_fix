import type { Hono } from "hono";
import { buildModelTokenKey, type SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine } from "@chat-sop/harness-pi";

export interface ContextRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  getActiveTokenOptimizationState: (options?: { syncIfAuto?: boolean }) => unknown;
}

/** 上下文与 Token 优化配置：/api/config/context */
export function registerContextRoutes(app: Hono, deps: ContextRouteDeps): void {
  const { kernel, engine, getActiveTokenOptimizationState } = deps;

  app.get("/api/config/context", (c) => {
    const tokenOptimization = getActiveTokenOptimizationState({ syncIfAuto: true });
    return c.json({ context: kernel.getContextConfig(), tokenOptimization });
  });

  app.post("/api/config/context", async (c) => {
    const body = await c.req.json();
    const llm = engine.getLlmPublicConfig();
    const nextMode =
      body.rolloverSoftTokenMode === "auto" || body.rolloverSoftTokenMode === "manual"
        ? body.rolloverSoftTokenMode
        : undefined;

    if (body.modelTokenOverride && typeof body.modelTokenOverride === "object") {
      const ov = body.modelTokenOverride as {
        key?: string;
        provider?: string;
        model?: string;
        softTokenLimit?: number | null;
        source?: "calibrated" | "manual";
        note?: string;
      };
      const targetKey =
        typeof ov.key === "string" && ov.key.trim()
          ? ov.key.trim().toLowerCase()
          : buildModelTokenKey(ov.provider ?? llm.mode, ov.model ?? llm.model);
      const activeKey = buildModelTokenKey(llm.mode, llm.model);
      kernel.setModelTokenOverride({
        key: targetKey,
        softTokenLimit:
          ov.softTokenLimit === null
            ? null
            : typeof ov.softTokenLimit === "number"
              ? ov.softTokenLimit
              : null,
        source: ov.source === "calibrated" ? "calibrated" : "manual",
        note: typeof ov.note === "string" ? ov.note : undefined,
      });
      if (
        targetKey === activeKey &&
        typeof ov.softTokenLimit === "number" &&
        Number.isFinite(ov.softTokenLimit) &&
        ov.softTokenLimit >= 4000
      ) {
        kernel.updateContextConfig({ rolloverSoftTokenLimit: ov.softTokenLimit });
      }
    }

    const next = kernel.updateContextConfig({
      rolloverSoftTokenLimit:
        typeof body.rolloverSoftTokenLimit === "number" ? body.rolloverSoftTokenLimit : undefined,
      rolloverSoftTokenMode: nextMode,
      modelTokenOverrides:
        body.modelTokenOverrides && typeof body.modelTokenOverrides === "object"
          ? body.modelTokenOverrides
          : undefined,
      rolloverWindowTurns:
        typeof body.rolloverWindowTurns === "number" ? body.rolloverWindowTurns : undefined,
      autoRolloverBaton:
        typeof body.autoRolloverBaton === "boolean" ? body.autoRolloverBaton : undefined,
      rolloverCarryoverTurns:
        typeof body.rolloverCarryoverTurns === "number" ? body.rolloverCarryoverTurns : undefined,
      sopHubDir:
        body.sopHubDir === null || typeof body.sopHubDir === "string" ? body.sopHubDir : undefined,
      workspaceRootDir:
        body.workspaceRootDir === null || typeof body.workspaceRootDir === "string"
          ? body.workspaceRootDir
          : undefined,
    });
    const tokenOptimization = getActiveTokenOptimizationState({
      syncIfAuto: next.rolloverSoftTokenMode === "auto" || Boolean(body.modelTokenOverride),
    });
    return c.json({
      context: kernel.getContextConfig(),
      tokenOptimization,
      hub: kernel.getHubSnapshot(),
      defaultWorkDir: kernel.resolveDefaultWorkDir(),
    });
  });
}
