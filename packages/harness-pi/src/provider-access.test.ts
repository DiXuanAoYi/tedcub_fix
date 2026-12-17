import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPresetPolicy, type HarnessAuthManager } from "@chat-sop/harness-auth";
import { SopKernel, type VirtualRoom } from "@chat-sop/sop-kernel";
import { ChatSopEngine, type EngineMode } from "./engine.js";
import { ConversationSummaryService } from "./summary.js";
import {
  canUseProviderInRoom,
  GENERIC_EXTERNAL_CLI_PROVIDER_IDS,
  isGenericExternalCliProvider,
} from "./provider-access.js";

type Preset = "readonly" | "workspace" | "full-auto";

function makeRoom(
  id: string,
  opts?: { preset?: Preset; parentGroupId?: string; orchestrate?: "allow" | "ask" | "deny" },
): VirtualRoom {
  const now = "2026-12-17T00:00:00.000Z";
  const authState =
    opts?.preset || opts?.orchestrate
      ? {
          preset: opts?.preset ?? "workspace",
          ...(opts?.orchestrate ? { capabilities: { orchestrate: opts.orchestrate } } : {}),
          autoBindFocusDir: false,
          updatedAt: now,
        }
      : undefined;
  return {
    id,
    kind: "direct",
    ...(opts?.parentGroupId ? { parentGroupId: opts.parentGroupId } : {}),
    name: id,
    description: "",
    icon: "",
    personas: [],
    activePersonaId: "",
    activeSegmentId: "seg_001",
    segments: [],
    runState: { goal: "", currentStep: "", lastDecision: "", status: "idle" },
    assets: [],
    createdAt: now,
    updatedAt: now,
    ...(authState ? { authState } : {}),
  } as unknown as VirtualRoom;
}

function makeKernel(rooms: VirtualRoom[], dataDir = path.join(os.tmpdir(), "tedcub-unused")): SopKernel {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  return {
    getRoom: (id: string) => byId.get(id) ?? null,
    listRooms: () => rooms,
    resolveRoomFocusedDirs: () => [],
    getConfig: () => ({ dataDir, sopHubDir: null }),
  } as unknown as SopKernel;
}

test("canUseProviderInRoom: readonly rooms reject every generic external CLI, others unaffected", () => {
  const kernel = makeKernel([makeRoom("readonly-room", { preset: "readonly" })]);
  const policy = createPresetPolicy("workspace");
  for (const providerId of GENERIC_EXTERNAL_CLI_PROVIDER_IDS) {
    const decision = canUseProviderInRoom(kernel, policy, "readonly-room", providerId);
    assert.equal(decision.allowed, false, providerId);
    assert.ok(decision.reason && decision.reason.includes(providerId), "reason names provider");
  }
  for (const providerId of [
    "gemini-cli",
    "ninerouter",
    "zengate",
    "ollama",
    "openai-compatible",
    "demo",
  ]) {
    assert.deepEqual(
      canUseProviderInRoom(kernel, policy, "readonly-room", providerId),
      { allowed: true },
      providerId,
    );
  }
});

test("canUseProviderInRoom: workspace rooms reject every generic external CLI", () => {
  const kernel = makeKernel([makeRoom("workspace-room", { preset: "workspace" })]);
  const policy = createPresetPolicy("workspace");
  for (const providerId of GENERIC_EXTERNAL_CLI_PROVIDER_IDS) {
    const decision = canUseProviderInRoom(kernel, policy, "workspace-room", providerId);
    assert.equal(decision.allowed, false, providerId);
    assert.match(decision.reason || "", /workspace/);
  }
  assert.equal(canUseProviderInRoom(kernel, policy, "workspace-room", "gemini-cli").allowed, true);
});

test("canUseProviderInRoom: full-auto rooms allow generic external CLIs", () => {
  const kernel = makeKernel([makeRoom("full-auto-room", { preset: "full-auto" })]);
  const policy = createPresetPolicy("workspace");
  for (const providerId of GENERIC_EXTERNAL_CLI_PROVIDER_IDS) {
    assert.deepEqual(
      canUseProviderInRoom(kernel, policy, "full-auto-room", providerId),
      { allowed: true },
      providerId,
    );
  }
  assert.equal(canUseProviderInRoom(kernel, policy, "full-auto-room", "gemini-cli").allowed, true);
});

test("canUseProviderInRoom: gemini-cli (agy permission bridge) is never gated by room preset", () => {
  const kernel = makeKernel([
    makeRoom("readonly-room", { preset: "readonly" }),
    makeRoom("workspace-room", { preset: "workspace" }),
    makeRoom("full-auto-room", { preset: "full-auto" }),
  ]);
  const policy = createPresetPolicy("readonly");
  for (const roomId of ["readonly-room", "workspace-room", "full-auto-room"]) {
    assert.equal(canUseProviderInRoom(kernel, policy, roomId, "gemini-cli").allowed, true, roomId);
  }
  assert.equal(isGenericExternalCliProvider("gemini-cli"), false);
  for (const providerId of GENERIC_EXTERNAL_CLI_PROVIDER_IDS) {
    assert.equal(isGenericExternalCliProvider(providerId), true);
  }
});

test("canUseProviderInRoom: missing room denies generic CLIs; unset room preset inherits default policy", () => {
  const kernel = makeKernel([
    makeRoom("inherits-default"),
    makeRoom("group", { preset: "full-auto" }),
    makeRoom("child", { parentGroupId: "group" }),
  ]);
  const workspacePolicy = createPresetPolicy("workspace");
  const fullAutoPolicy = createPresetPolicy("full-auto");

  assert.equal(
    canUseProviderInRoom(kernel, workspacePolicy, "no-such-room", "claude-cli").allowed,
    false,
  );
  assert.equal(
    canUseProviderInRoom(kernel, fullAutoPolicy, "no-such-room", "claude-cli").allowed,
    false,
  );
  assert.equal(
    canUseProviderInRoom(kernel, workspacePolicy, "inherits-default", "codex-cli").allowed,
    false,
  );
  assert.equal(
    canUseProviderInRoom(kernel, fullAutoPolicy, "inherits-default", "codex-cli").allowed,
    true,
  );
  assert.equal(
    canUseProviderInRoom(kernel, workspacePolicy, "child", "opencode-cli").allowed,
    true,
  );
  assert.equal(
    canUseProviderInRoom(kernel, workspacePolicy, "group", "opencode-cli").allowed,
    true,
  );
});

test("engine fallback eligibility: resolveFallbackCandidate(roomId, ...) skips a generic CLI for non-full-auto rooms", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-provider-access-"));
  const envKeys = ["CLAUDE_CLI_BIN", "AGY_CLI_BIN", "CODEX_CLI_BIN", "OPENCODE_CLI_BIN"] as const;
  const savedEnv = new Map<string, string | undefined>();
  for (const key of envKeys) savedEnv.set(key, process.env[key]);
  try {
    const fakeName = process.platform === "win32" ? "fake-claude.cmd" : "fake-claude";
    const fakeCli = path.join(tmp, fakeName);
    fs.writeFileSync(
      fakeCli,
      process.platform === "win32" ? "@echo off\r\nexit /b 0\r\n" : "#!/bin/sh\nexit 0\n",
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;
    for (const key of ["AGY_CLI_BIN", "CODEX_CLI_BIN", "OPENCODE_CLI_BIN"] as const) {
      process.env[key] = path.join(tmp, `missing-${key.toLowerCase()}`);
    }

    const kernel = makeKernel(
      [
        makeRoom("readonly-room", { preset: "readonly" }),
        makeRoom("workspace-room", { preset: "workspace" }),
        makeRoom("full-auto-room", { preset: "full-auto" }),
      ],
      tmp,
    );
    const authManager = {
      getPolicy: () => createPresetPolicy("workspace"),
    } as unknown as HarnessAuthManager;
    const engine = new ChatSopEngine(kernel, { mode: "demo" }, { authManager });
    // Never start/consult real gateway services in this unit test.
    (engine as unknown as { ensureGatewayModuleReady: () => Promise<boolean> }).ensureGatewayModuleReady =
      async () => false;
    // Fallback is fail-closed: only explicitly enabled modules are eligible candidates.
    (
      engine as unknown as {
        moduleConfigs: Record<string, { enabled: boolean; defaultModel?: string }>;
      }
    ).moduleConfigs["claude-cli"] = { enabled: true, defaultModel: "claude-sonnet-4-5" };

    const resolve = (roomId: string): Promise<{ config: { mode: string } } | null> =>
      (
        engine as unknown as {
          resolveFallbackCandidate(
            roomId: string,
            excludeModes: Set<EngineMode>,
          ): Promise<{ config: { mode: string } } | null>;
        }
      ).resolveFallbackCandidate(roomId, new Set<EngineMode>());

    assert.equal(await resolve("readonly-room"), null);
    assert.equal(await resolve("workspace-room"), null);
    const picked = await resolve("full-auto-room");
    assert.ok(picked, "full-auto room must still be able to fall back to the generic CLI");
    assert.equal(picked.config.mode, "claude-cli");
  } finally {
    for (const key of envKeys) {
      const previous = savedEnv.get(key);
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("sendMessage: workspace room rejects claude-cli with a visible error and never spawns the CLI binary", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-send-gate-"));
  const savedClaudeBin = process.env.CLAUDE_CLI_BIN;
  try {
    const marker = path.join(tmp, "cli-invoked.marker");
    const isWin = process.platform === "win32";
    const fakeCli = path.join(tmp, isWin ? "fake-claude.cmd" : "fake-claude");
    fs.writeFileSync(
      fakeCli,
      isWin
        ? `@echo off\r\necho invoked> "${marker}"\r\nexit /b 0\r\n`
        : `#!/bin/sh\necho invoked > "${marker}"\nexit 0\n`,
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;

    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(tmp, "workspaces"),
      fallbackWorkspaceDir: path.join(tmp, "fallback"),
    });
    const room = kernel.createRoom({
      name: "GateRoom",
      kind: "direct",
      authState: {
        preset: "workspace",
        autoBindFocusDir: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const engine = new ChatSopEngine(kernel, { mode: "claude-cli", model: "claude-sonnet-4-5" });
    assert.equal((await engine.resolveTurnLlmConfig(room.id)).mode, "claude-cli");

    const result = await engine.sendMessage(room.id, "hello");
    assert.match(result.assistantMessage.content, /claude-cli/);
    assert.match(result.assistantMessage.content, /full-auto/);
    assert.match(result.error || "", /claude-cli/);
    assert.ok(
      result.steps.some((s) => s.id === "provider_room_access_denied" && s.state === "blocked"),
      "a blocked step must be emitted so the UI never hangs",
    );
    assert.equal(fs.existsSync(marker), false, "the blocked CLI binary must never be executed");
    assert.equal(engine.channelHealth.getStatus("claude-cli", true).consecutiveFailures, 0);
  } finally {
    if (savedClaudeBin === undefined) delete process.env.CLAUDE_CLI_BIN;
    else process.env.CLAUDE_CLI_BIN = savedClaudeBin;
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows can keep the kernel's SQLite handle alive briefly; temp dir cleanup is best-effort.
    }
  }
});

test("summary: non-full-auto room never launches a generic CLI and falls back to a local summary with a clear reason", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-summary-gate-"));
  const savedClaudeBin = process.env.CLAUDE_CLI_BIN;
  try {
    const marker = path.join(tmp, "cli-invoked.marker");
    const isWin = process.platform === "win32";
    const fakeCli = path.join(tmp, isWin ? "fake-claude.cmd" : "fake-claude");
    fs.writeFileSync(
      fakeCli,
      isWin
        ? `@echo off\r\necho invoked> "${marker}"\r\nexit /b 0\r\n`
        : `#!/bin/sh\necho invoked > "${marker}"\nexit 0\n`,
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;

    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(tmp, "workspaces"),
      fallbackWorkspaceDir: path.join(tmp, "fallback"),
    });
    const room = kernel.createRoom({
      name: "SummaryGateRoom",
      kind: "direct",
      authState: {
        preset: "workspace",
        autoBindFocusDir: false,
        updatedAt: new Date().toISOString(),
      },
    });
    kernel.recordRoomMessage(room.id, {
      role: "user",
      content: "Please summarize our plan for the alpha launch.",
    });
    kernel.recordRoomMessage(room.id, {
      role: "assistant",
      content: "We agreed to ship alpha next week after the final security review.",
    });
    const engine = new ChatSopEngine(kernel, { mode: "claude-cli", model: "claude-sonnet-4-5" });
    assert.equal((await engine.resolveTurnLlmConfig(room.id)).mode, "claude-cli");

    // POST /api/rooms/:id/summary -> engine.generateSummaryBaton -> ConversationSummaryService.generate
    const summary = await engine.generateSummaryBaton(room.id, { forceRefresh: true });
    assert.equal(summary.generatedBy, "local");
    assert.match(summary.summaryMarkdown, /alpha/i);
    assert.match(summary.llmFallbackReason || "", /claude-cli/);
    assert.match(summary.llmFallbackReason || "", /workspace/);
    assert.match(summary.llmFallbackReason || "", /full-auto/);
    assert.equal(fs.existsSync(marker), false, "summary must not spawn the blocked generic CLI");

    // Rollover baton refinement path uses the same room gate and keeps the local fallback.
    const service = new ConversationSummaryService();
    const llmConfig = await engine.resolveTurnLlmConfig(room.id);
    const rollover = await service.generateRolloverBaton(
      kernel,
      room.id,
      room.activeSegmentId,
      llmConfig,
      {},
      engine.authManager.getPolicy(),
    );
    assert.ok(rollover);
    assert.equal(rollover!.generatedBy, "local");
    assert.match(rollover!.llmFallbackReason || "", /claude-cli/);
    assert.match(rollover!.baton, /alpha/i);
    assert.equal(fs.existsSync(marker), false, "rollover baton must not spawn the blocked generic CLI");
  } finally {
    if (savedClaudeBin === undefined) delete process.env.CLAUDE_CLI_BIN;
    else process.env.CLAUDE_CLI_BIN = savedClaudeBin;
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows can keep the kernel's SQLite handle alive briefly; temp dir cleanup is best-effort.
    }
  }
});

test("group review: non-full-auto room reports a clear error for generic CLI members and never spawns the binary", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-review-gate-"));
  const savedClaudeBin = process.env.CLAUDE_CLI_BIN;
  try {
    const marker = path.join(tmp, "cli-invoked.marker");
    const isWin = process.platform === "win32";
    const fakeCli = path.join(tmp, isWin ? "fake-claude.cmd" : "fake-claude");
    fs.writeFileSync(
      fakeCli,
      isWin
        ? `@echo off\r\necho invoked> "${marker}"\r\nexit /b 0\r\n`
        : `#!/bin/sh\necho invoked > "${marker}"\nexit 0\n`,
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;

    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(tmp, "workspaces"),
      fallbackWorkspaceDir: path.join(tmp, "fallback"),
    });
    const group = kernel.createRoom({
      name: "ReviewGateGroup",
      kind: "group",
      authState: {
        preset: "workspace",
        autoBindFocusDir: false,
        updatedAt: new Date().toISOString(),
      },
    });
    const engine = new ChatSopEngine(kernel, { mode: "claude-cli", model: "claude-sonnet-4-5" });
    assert.equal((await engine.resolveTurnLlmConfig(group.id)).mode, "claude-cli");

    const eventTypes: string[] = [];
    const result = await engine.runGroupReview(group.id, "Review the alpha launch plan", (ev) => {
      eventTypes.push(ev.type);
    });
    assert.equal(fs.existsSync(marker), false, "group review must not spawn the blocked generic CLI");
    assert.ok(result.opinions.length > 0, "review members should still produce error opinions");
    for (const opinion of result.opinions) {
      assert.match(opinion.content, /评审生成失败/);
      assert.match(opinion.content, /claude-cli/);
      assert.match(opinion.content, /workspace/);
      assert.match(opinion.content, /full-auto/);
    }
    assert.ok(eventTypes.includes("review_member_done"));
    assert.equal(eventTypes.includes("review_member_delta"), false);
  } finally {
    if (savedClaudeBin === undefined) delete process.env.CLAUDE_CLI_BIN;
    else process.env.CLAUDE_CLI_BIN = savedClaudeBin;
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows can keep the kernel's SQLite handle alive briefly; temp dir cleanup is best-effort.
    }
  }
});

test("summary: full-auto room still launches the configured generic CLI (gate is not over-broad)", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-summary-allow-"));
  const savedClaudeBin = process.env.CLAUDE_CLI_BIN;
  try {
    const marker = path.join(tmp, "cli-invoked.marker");
    const isWin = process.platform === "win32";
    const fakeCli = path.join(tmp, isWin ? "fake-claude.cmd" : "fake-claude");
    fs.writeFileSync(
      fakeCli,
      isWin
        ? `@echo off\r\necho invoked> "${marker}"\r\nexit /b 0\r\n`
        : `#!/bin/sh\necho invoked > "${marker}"\nexit 0\n`,
      { mode: 0o755 },
    );
    process.env.CLAUDE_CLI_BIN = fakeCli;

    const dataDir = path.join(tmp, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const kernel = new SopKernel({
      dataDir,
      rolloverSoftTokenLimit: 32000,
      rolloverWindowTurns: 12,
      sopHubDir: null,
      workspaceRootDir: path.join(tmp, "workspaces"),
      fallbackWorkspaceDir: path.join(tmp, "fallback"),
    });
    const room = kernel.createRoom({
      name: "SummaryFullAutoRoom",
      kind: "direct",
      authState: {
        preset: "full-auto",
        autoBindFocusDir: false,
        updatedAt: new Date().toISOString(),
      },
    });
    kernel.recordRoomMessage(room.id, {
      role: "user",
      content: "Summarize the full-auto launch plan.",
    });
    const engine = new ChatSopEngine(kernel, { mode: "claude-cli", model: "claude-sonnet-4-5" });
    await engine.generateSummaryBaton(room.id, { forceRefresh: true });
    assert.equal(
      fs.existsSync(marker),
      true,
      "a full-auto room must still be allowed to launch the configured generic CLI",
    );
  } finally {
    if (savedClaudeBin === undefined) delete process.env.CLAUDE_CLI_BIN;
    else process.env.CLAUDE_CLI_BIN = savedClaudeBin;
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows can keep the kernel's SQLite handle alive briefly; temp dir cleanup is best-effort.
    }
  }
});
