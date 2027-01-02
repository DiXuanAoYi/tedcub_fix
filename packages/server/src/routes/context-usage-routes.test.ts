import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import { SopKernel, type TurnTrace } from "@chat-sop/sop-kernel";
import { ChatSopEngine } from "@chat-sop/harness-pi";
import { registerContextUsageRoutes } from "./context-usage-routes.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTrace(overrides: Partial<TurnTrace> & { roomId: string; segmentId: string }): TurnTrace {
  return {
    traceId: `trace_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    roomName: "TestRoom",
    personaName: "Assistant",
    engineMode: "deepseek-harness",
    model: "deepseek-account/deepseek-flash",
    status: "ok",
    userPreview: "hello",
    timings: { preTurnMs: 1, ttftMs: 10, llmTotalMs: 100, postTurnMs: 1, totalMs: 112 },
    contextStats: {
      systemPromptChars: 100,
      windowMessagesCount: 1,
      inputTokens: 1000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      windowTokens: 1000,
      usageSource: "provider",
    },
    toolEvents: [],
    rolloverTriggered: false,
    bottleneckHint: "",
    ...overrides,
  };
}

test("context-usage-routes: filters out usageSource=estimated, resolves 3-tier window, and falls back to roomModule.defaultModel", async () => {
  const tmp = makeTempDir("tedcub-ctx-usage-route-");
  try {
    const kernel = new SopKernel({
      dataDir: tmp,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(tmp, "workspaces"),
      fallbackWorkspaceDir: path.join(tmp, "fallback"),
    });
    const engine = new ChatSopEngine(kernel, {
      mode: "claude-cli",
      model: "claude-sonnet-4-5",
      baseUrl: "",
      apiKey: "",
    });
    const app = new Hono();
    registerContextUsageRoutes(app, { kernel, engine });

    const room = kernel.createRoom({ name: "DSH Room", kind: "direct" });
    // Room overrides mode ONLY (empty model) -> must fall back to deepseek-harness's defaultModel, not claude-sonnet-4-5
    const origGetRoom = kernel.getRoom.bind(kernel);
    kernel.getRoom = ((id: string) => {
      const r = origGetRoom(id);
      if (r && id === room.id) {
        r.preferredLlm = { mode: "deepseek-harness", model: "" };
      }
      return r;
    }) as typeof kernel.getRoom;

    // Record an estimated-only trace: MUST be excluded from measured/series
    kernel.recordTrace(
      makeTrace({
        roomId: room.id,
        segmentId: room.activeSegmentId,
        contextStats: {
          systemPromptChars: 100,
          windowMessagesCount: 1,
          inputTokens: 45_000,
          outputTokens: 1200,
          windowTokens: 46_200,
          usageSource: "estimated",
        },
      }),
    );

    const res1 = await app.request(`/api/rooms/${room.id}/context-usage`);
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as any;
    assert.equal(body1.ok, true);
    assert.equal(body1.provider, "deepseek-harness");
    assert.equal(body1.model, "deepseek-account/deepseek-flash");
    assert.equal(body1.window, 1_000_000);
    assert.equal(body1.windowSource, "known");
    assert.equal(body1.measured, null, "estimated trace must not appear as measured");
    assert.equal(body1.series.length, 0);

    // Record a real provider trace (DSH without cache fields)
    kernel.recordTrace(
      makeTrace({
        roomId: room.id,
        segmentId: room.activeSegmentId,
        contextStats: {
          systemPromptChars: 100,
          windowMessagesCount: 2,
          inputTokens: 256_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          windowTokens: 256_000,
          usageSource: "provider",
        },
      }),
    );
    // Record runtime-observed context window from DSH `usage_update.size`
    engine.recordRuntimeModelContextWindow("deepseek-harness", "deepseek-account/deepseek-flash", 1_048_576);

    const res2 = await app.request(`/api/rooms/${room.id}/context-usage`);
    const body2 = (await res2.json()) as any;
    assert.equal(body2.window, 1_048_576);
    assert.equal(body2.windowSource, "runtime");
    assert.equal(body2.measured?.tokens, 256_000);
    assert.equal(body2.series.length, 1);
    assert.equal(body2.series[0].cacheHit, null, "provider without cache tokens must report cacheHit=null");
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // ignore Windows EPERM on recently closed handles
    }
  }
});
