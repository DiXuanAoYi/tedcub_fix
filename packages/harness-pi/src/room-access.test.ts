import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPresetPolicy, type HarnessAuthManager } from "@chat-sop/harness-auth";
import type { SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import { ChatSopEngine } from "./engine.js";
import { canRead } from "./room-access.js";

function makeRoom(
  id: string,
  opts?: {
    kind?: "direct" | "group";
    orchestrate?: "allow" | "ask" | "deny";
    grants?: string[];
    deleted?: boolean;
    parentGroupId?: string;
  },
): VirtualRoom {
  const now = "2026-12-17T00:00:00.000Z";
  return {
    id,
    kind: opts?.kind ?? "direct",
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
    ...(opts?.deleted ? { deletedAt: now } : {}),
    ...(opts?.parentGroupId ? { parentGroupId: opts.parentGroupId } : {}),
    ...(opts?.orchestrate || opts?.grants
      ? {
          authState: {
            preset: "workspace",
            ...(opts?.orchestrate ? { capabilities: { orchestrate: opts.orchestrate } } : {}),
            ...(opts?.grants
              ? { sessionGrants: opts.grants.map((g) => `room_read:${g}`) }
              : {}),
            autoBindFocusDir: true,
            updatedAt: now,
          },
        }
      : {}),
  } as unknown as VirtualRoom;
}

function makeKernel(rooms: VirtualRoom[]): SopKernel {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  return {
    getRoom: (id: string) => byId.get(id) ?? null,
    listRooms: () => rooms,
  } as unknown as SopKernel;
}

test("canRead: missing, empty, nonexistent and deleted actors read nothing", () => {
  const kernel = makeKernel([makeRoom("room-a"), makeRoom("room-b"), makeRoom("gone", { deleted: true })]);
  assert.equal(canRead(kernel, undefined, "room-a"), false);
  assert.equal(canRead(kernel, null, "room-a"), false);
  assert.equal(canRead(kernel, "", "room-a"), false);
  assert.equal(canRead(kernel, "no-such-room", "room-a"), false);
  assert.equal(canRead(kernel, "gone", "gone"), false);
  assert.equal(canRead(kernel, "room-a", ""), false);
});

test("canRead: employee reads own room, but not another room without a grant", () => {
  const kernel = makeKernel([makeRoom("room-a"), makeRoom("room-b")]);
  assert.equal(canRead(kernel, "room-a", "room-a"), true);
  assert.equal(canRead(kernel, "room-a", "room-b"), false);
});

test("canRead: employee can read another room only with an explicit room_read grant", () => {
  const kernel = makeKernel([
    makeRoom("room-a", { grants: ["room-b"] }),
    makeRoom("room-b"),
    makeRoom("room-c"),
  ]);
  assert.equal(canRead(kernel, "room-a", "room-b"), true);
  assert.equal(canRead(kernel, "room-a", "room-c"), false);
});

test("canRead: employee inherits a grant stored on its parent group", () => {
  const kernel = makeKernel([
    makeRoom("group", { kind: "group", grants: ["room-b"] }),
    makeRoom("child", { kind: "direct", parentGroupId: "group" }),
    makeRoom("room-b"),
  ]);
  assert.equal(canRead(kernel, "child", "room-b"), true);
});

test("canRead: manager (sudo) reads every room", () => {
  const kernel = makeKernel([
    makeRoom("boss", { kind: "direct", orchestrate: "allow" }),
    makeRoom("asker", { kind: "direct", orchestrate: "ask" }),
    makeRoom("room-a"),
    makeRoom("room-b"),
  ]);
  assert.equal(canRead(kernel, "boss", "room-a"), true);
  assert.equal(canRead(kernel, "boss", "room-b"), true);
  assert.equal(canRead(kernel, "asker", "room-a"), true);
  assert.equal(canRead(kernel, "boss", "no-such-room"), true);
});

test("canRead: only direct rooms with orchestrate allow/ask are managers", () => {
  const kernel = makeKernel([
    makeRoom("group", { kind: "group", orchestrate: "allow" }),
    makeRoom("room-b"),
  ]);
  assert.equal(canRead(kernel, "group", "room-b"), false);
});

function makeEngine(): ChatSopEngine {
  const kernel = {
    getConfig: () => ({
      dataDir: path.join(os.tmpdir(), "tedcub-room-access-test-unused"),
      sopHubDir: null,
    }),
  } as unknown as SopKernel;
  const authManager = {
    getPolicy: () => createPresetPolicy("readonly"),
  } as unknown as HarnessAuthManager;
  return new ChatSopEngine(kernel, { mode: "demo" }, { authManager });
}

test("engine MCP tokens: fresh >=32-byte hex tokens are fixed to room and optional persona", () => {
  const engine = makeEngine();
  const token1 = engine.issueMcpToken("room-a", "persona-1");
  assert.match(token1, /^[0-9a-f]{64}$/);
  assert.deepEqual(engine.resolveMcpBinding(token1), { roomId: "room-a", personaId: "persona-1" });

  const token2 = engine.issueMcpToken("room-a", "persona-1");
  assert.notEqual(token2, token1);
  assert.deepEqual(engine.resolveMcpBinding(token2), { roomId: "room-a", personaId: "persona-1" });

  const withoutPersona = engine.issueMcpToken("room-b");
  assert.match(withoutPersona, /^[0-9a-f]{64}$/);
  assert.deepEqual(engine.resolveMcpBinding(withoutPersona), { roomId: "room-b" });

  assert.equal(engine.resolveMcpBinding(""), null);
  assert.equal(engine.resolveMcpBinding("not-a-token"), null);
  assert.equal(engine.resolveMcpBinding(token1.slice(0, -1)), null);
});

test("engine MCP tokens: legacy service token resolves to an empty (guest) binding", () => {
  const engine = makeEngine();
  engine.setLocalMcpEndpoint({ url: "http://127.0.0.1:1/api/mcp", authToken: "legacy-service-token" });
  assert.deepEqual(engine.resolveMcpBinding("legacy-service-token"), {});
  assert.equal(engine.resolveMcpBinding("other-token"), null);
  assert.deepEqual(engine.getLocalMcpEndpoint(), {
    url: "http://127.0.0.1:1/api/mcp",
    authToken: "legacy-service-token",
  });

  engine.setLocalMcpEndpoint(null);
  assert.equal(engine.resolveMcpBinding("legacy-service-token"), null);
  assert.equal(engine.getLocalMcpEndpoint(), null);
});

test("engine buildAcpMcpServers: each call issues a fresh bound token, never the global legacy token", () => {
  const engine = makeEngine();
  engine.setLocalMcpEndpoint({ url: "http://127.0.0.1:1/api/mcp", authToken: "legacy-service-token" });
  type AcpServerLike = {
    type?: string;
    name: string;
    url?: string;
    headers?: Array<{ name: string; value: string }>;
  };
  const build = (roomId: string, personaId?: string): AcpServerLike[] =>
    (
      engine as unknown as {
        buildAcpMcpServers(roomId: string, personaId?: string): AcpServerLike[];
      }
    ).buildAcpMcpServers(roomId, personaId);

  const readToken = (servers: AcpServerLike[]): string => {
    const memory = servers.find((s) => s.name === "tedcub-memory");
    assert.ok(memory, "tedcub-memory ACP server must be present");
    assert.equal(memory.url, "http://127.0.0.1:1/api/mcp");
    const headers = memory.headers || [];
    assert.equal(
      headers.some((h) => /^x-tedcub-/i.test(h.name)),
      false,
      "ACP config must not carry forgeable room/persona identity headers",
    );
    const auth = headers.find((h) => /^authorization$/i.test(h.name));
    assert.ok(auth, "Authorization header must be present");
    const match = /^Bearer (\S+)$/.exec(auth.value);
    assert.ok(match, "Authorization must be a Bearer token");
    return match[1];
  };

  const token1 = readToken(build("room-a", "persona-1"));
  const token2 = readToken(build("room-a", "persona-1"));
  assert.match(token1, /^[0-9a-f]{64}$/);
  assert.notEqual(token1, token2);
  assert.notEqual(token1, "legacy-service-token");
  assert.notEqual(token2, "legacy-service-token");
  assert.deepEqual(engine.resolveMcpBinding(token1), { roomId: "room-a", personaId: "persona-1" });
  assert.deepEqual(engine.resolveMcpBinding(token2), { roomId: "room-a", personaId: "persona-1" });

  const token3 = readToken(build("room-b"));
  assert.notEqual(token3, token1);
  assert.deepEqual(engine.resolveMcpBinding(token3), { roomId: "room-b" });
  assert.deepEqual(engine.resolveMcpBinding("legacy-service-token"), {});
});
