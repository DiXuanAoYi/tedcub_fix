import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { registerForkCompareRoutes } from "./routes/fork-compare-routes.js";

test("POST /api/rooms/:id/fork validates input, emits updated room, and passes preferredLlm", async () => {
  const app = new Hono();
  const emitted: any[] = [];
  let lastForkCall: any = null;
  const fakeForkedRoom = { id: "room_fork_1", name: "原对话 · B模型", forkOrigin: { sourceRoomId: "r1" } };

  registerForkCompareRoutes(app, {
    kernel: {
      forkRoomAtMessage: (sourceRoomId: string, messageId: string, options: any) => {
        lastForkCall = { sourceRoomId, messageId, options };
        if (messageId === "missing") throw new Error("Fork target message not found in room: missing");
        return { room: fakeForkedRoom, copiedCount: 4, sourceSegmentId: "seg_001" };
      },
      listRooms: () => [{ id: "r1" }, fakeForkedRoom],
    } as any,
    engine: {} as any,
    emitRoomUpdated: (room) => emitted.push(room),
    normalizeEngineMode: (raw) => String(raw) as any,
  });

  // Missing messageId -> 400
  const badRes = await app.request("/api/rooms/r1/fork", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(badRes.status, 400);

  // Missing target message -> 404
  const notFoundRes = await app.request("/api/rooms/r1/fork", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId: "missing" }),
  });
  assert.equal(notFoundRes.status, 404);

  // Valid fork with preferredLlm -> 201
  const okRes = await app.request("/api/rooms/r1/fork", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messageId: "msg_2",
      mode: "after",
      label: "B模型",
      preferredLlm: { mode: "openai-compatible", model: "gpt-4.1" },
    }),
  });
  assert.equal(okRes.status, 201);
  const body = await okRes.json();
  assert.equal(body.copiedCount, 4);
  assert.equal(body.room.id, "room_fork_1");
  assert.equal(emitted.length, 1);
  assert.deepEqual(lastForkCall, {
    sourceRoomId: "r1",
    messageId: "msg_2",
    options: {
      mode: "after",
      name: undefined,
      label: "B模型",
      preferredLlm: { mode: "openai-compatible", model: "gpt-4.1" },
    },
  });
});

test("POST /api/rooms/:id/compare runs targets in parallel and isolates single-model errors", async () => {
  const app = new Hono();
  const seenOverrides: any[] = [];

  registerForkCompareRoutes(app, {
    kernel: {
      getRoom: (id: string) => (id === "r1" ? { id: "r1", clearedTs: null } : null),
      getRoomMessagesUpTo: () => ({
        found: true,
        segmentId: "seg_001",
        messages: [{ id: "m1", role: "user", content: "先介绍项目结构" }],
      }),
      getSegmentMessages: () => ({ messages: [] }),
    } as any,
    engine: {
      runModelCompareSingle: async (opts: any) => {
        seenOverrides.push(opts.override);
        if (opts.override?.model === "bad-model") {
          return {
            ok: false,
            mode: "openai-compatible",
            model: "bad-model",
            text: "",
            durationMs: 120,
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            error: "upstream 500",
          };
        }
        return {
          ok: true,
          mode: opts.override?.mode || "anthropic",
          model: opts.override?.model || "claude-sonnet",
          text: "Answer A",
          durationMs: 340,
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
        };
      },
    } as any,
    emitRoomUpdated: () => {},
    normalizeEngineMode: (raw) => String(raw) as any,
  });

  // Fewer than 2 targets -> 400
  const fewRes = await app.request("/api/rooms/r1/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "hello", targets: [{ mode: "anthropic", model: "a" }] }),
  });
  assert.equal(fewRes.status, 400);

  // Valid A/B request where B fails -> still returns 200 with isolated error
  const okRes = await app.request("/api/rooms/r1/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: "帮我总结差异",
      messageId: "m2",
      targets: [
        { mode: "anthropic", model: "claude-sonnet" },
        { mode: "openai-compatible", model: "bad-model" },
      ],
    }),
  });
  assert.equal(okRes.status, 200);
  const data = await okRes.json();
  assert.equal(data.ok, true);
  assert.equal(data.contextIncluded, true);
  assert.equal(data.results.length, 2);
  assert.equal(data.results[0].slot, "A");
  assert.equal(data.results[0].ok, true);
  assert.equal(data.results[1].slot, "B");
  assert.equal(data.results[1].ok, false);
  assert.equal(data.results[1].error, "upstream 500");
  assert.equal(seenOverrides.length, 2);
});
