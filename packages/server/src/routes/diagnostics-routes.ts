import type { Context, Hono } from "hono";
import type { SopKernel } from "@chat-sop/sop-kernel";
import type { ChatSopEngine, GithubMirrorConfigStore } from "@chat-sop/harness-pi";
import type { ActiveTurnHub } from "../active-turns.js";
import type { SleepGuard } from "../sleep-guard.js";
import type { SchedulerRunner } from "../scheduler-runner.js";
import type { StandaloneProviderManager } from "../standalone-providers.js";
import type { AsrConfigStore } from "../asr-config.js";

export interface DiagnosticsRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  activeTurnHub: ActiveTurnHub;
  sleepGuard: SleepGuard;
  schedulerRunner: SchedulerRunner;
  processGuard: { getSnapshot: () => unknown };
  reconcileAllWithWhitelist: (reason?: string) => unknown;
  disposeIdleAgyAcpDaemons: (force: boolean) => unknown;
  isLocalDesktopRequest: (c: Context) => boolean;
  buildHostTelemetrySummary: () => unknown;
  standaloneProviders: StandaloneProviderManager;
  asrConfigStore: AsrConfigStore;
  githubMirrorStore: GithubMirrorConfigStore;
  detectInstalledExternalClis: () => unknown;
}

/** Diagnostics & runtime housekeeping: /api/diagnostics/*, /api/runtime/* */
export function registerDiagnosticsRoutes(app: Hono, deps: DiagnosticsRouteDeps): void {
  const {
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
  } = deps;

app.get("/api/diagnostics/traces", (c) => {
  const limit = Number(c.req.query("limit") || 30);
  const resolvedLimit = Number.isFinite(limit) ? limit : 30;
  return c.json({
    traces: kernel.listTraces(resolvedLimit),
    toolErrors: kernel.listToolErrors(resolvedLimit),
  });
});

app.delete("/api/diagnostics/traces", (c) => {
  kernel.clearTraces();
  return c.json({ ok: true });
});

app.get("/api/diagnostics/processes", (c) => {
  const whitelist = engine.getVisibleRoomWhitelist();
  return c.json({
    whitelistRoomIds: Array.from(whitelist.keys()),
    activeTurnRoomIds: activeTurnHub.listRunningRoomIds(),
    pendingApprovalsCount: engine.authManager.listPending().length,
    processGuard: processGuard.getSnapshot(),
  });
});

app.post("/api/diagnostics/processes/reconcile", (c) => {
  const result = reconcileAllWithWhitelist("manual_diagnostics_reconcile");
  return c.json({
    ok: true,
    result,
    processGuard: processGuard.getSnapshot(),
  });
});

app.post("/api/runtime/trim-idle", (c) => {
  const disposedIdleDaemons = disposeIdleAgyAcpDaemons(false);
  return c.json({
    ok: true,
    disposedIdleDaemons,
    processGuard: processGuard.getSnapshot(),
  });
});

app.post("/api/runtime/user-activity", (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Loopback only" }, 403);
  }
  const snapshot = sleepGuard.recordActivity();
  return c.json({ ok: true, sleepGuard: snapshot });
});

app.post("/api/runtime/system-wake", async (c) => {
  if (!isLocalDesktopRequest(c)) {
    return c.json({ error: "Loopback only" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    isDisplayAsleep?: boolean;
    hidIdleSeconds?: number;
  };
  const isGenuineUserWake =
    body.isDisplayAsleep === false ||
    (typeof body.hidIdleSeconds === "number" &&
      Number.isFinite(body.hidIdleSeconds) &&
      body.hidIdleSeconds < 45);
  // DarkWake must never refresh idle sleep countdown; only sync existing scheduled work.
  const snapshot = isGenuineUserWake ? sleepGuard.recordActivity() : sleepGuard.sync();
  schedulerRunner.nudge();
  return c.json({
    ok: true,
    isGenuineUserWake,
    sleepGuard: snapshot,
  });
});

// Sanitized Diagnostics Bundle Export
app.get("/api/diagnostics/export", (c) => {
  const bundle = {
    schema: "tedcub-diagnostics-v1",
    host: buildHostTelemetrySummary(),
    llm: engine.getLlmPublicConfig(),
    modules: engine.getModulesPublicState(),
    standaloneProviders: standaloneProviders.listPublic(),
    asr: asrConfigStore.getPublic(),
    githubMirrors: githubMirrorStore.load(),
    detectedClis: detectInstalledExternalClis(),
    contextConfig: kernel.getContextConfig(),
    recentTraces: kernel.listTraces(30),
  };
  c.header("Content-Disposition", `attachment; filename="tedcub-diagnostics-${Date.now()}.json"`);
  return c.json(bundle);
});

}
