import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerPromptNextStepsRoutes } from "./routes/prompt-next-steps-routes.js";

function makeApp(impl?: (options: Record<string, unknown>) => Promise<unknown>) {
  const calls: Array<Record<string, unknown>> = [];
  const engine = {
    suggestNextSteps: async (options: Record<string, unknown>) => {
      calls.push(options);
      if (impl) return impl(options);
      return {
        items: [
          { id: "smart-1", label: "🧪 派 Verify 复查改动", prompt: "检查 styles.css 的改动" },
          { id: "smart-2", label: "📦 生成提交说明", prompt: "整理提交说明" },
          { id: "smart-3", label: "🔍 排查边界", prompt: "补充单元测试" },
        ],
        model: "deepseek-flash",
        mode: "openai-compatible",
      };
    },
  };
  const app = new Hono();
  registerPromptNextStepsRoutes(app, { engine: engine as never });
  return { app, calls };
}

test("POST /api/prompt/next-steps forwards a sanitized request and returns 3 items", async () => {
  const { app, calls } = makeApp();
  const res = await app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: "已把 maxTokens 调到 32768 并验证通过。",
      userPrompt: "把 max_tokens 调高",
      files: ["styles.css", "  ", "App.tsx", 42],
      isEn: false,
      roomId: "room_1",
    }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as {
    ok: boolean;
    items: Array<{ id: string; label: string; prompt: string }>;
    model: string;
  };
  assert.equal(data.ok, true);
  assert.equal(data.items.length, 3);
  assert.equal(data.model, "deepseek-flash");
  assert.deepEqual(calls[0].files, ["styles.css", "App.tsx"]);
  assert.equal(calls[0].summary, "已把 maxTokens 调到 32768 并验证通过。");
  assert.equal(calls[0].userPrompt, "把 max_tokens 调高");
  assert.equal(calls[0].roomId, "room_1");
});

test("POST /api/prompt/next-steps rejects missing summary and non-object bodies", async () => {
  const { app, calls } = makeApp();
  const noSummary = await app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "   " }),
  });
  assert.equal(noSummary.status, 400);
  assert.equal((await noSummary.json()).ok, false);

  const arrayBody = await app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(["nope"]),
  });
  assert.equal(arrayBody.status, 400);

  const longSummary = await app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "x".repeat(6001) }),
  });
  assert.equal(longSummary.status, 400);
  assert.equal(calls.length, 0, "invalid requests never reach the model");
});

test("POST /api/prompt/next-steps maps engine failures to 400 / 502 so the UI can fall back", async () => {
  const unsupported = makeApp(async () => {
    throw new Error("当前通道不支持智能推荐（仅 API 通道可用）");
  });
  const res1 = await unsupported.app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "回复内容" }),
  });
  assert.equal(res1.status, 400);
  assert.equal((await res1.json()).ok, false);

  const boom = makeApp(async () => {
    throw new Error("模型调用失败：rate limited");
  });
  const res2 = await boom.app.request("/api/prompt/next-steps", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summary: "回复内容" }),
  });
  assert.equal(res2.status, 502);
  const body2 = (await res2.json()) as { ok: boolean; error: string };
  assert.equal(body2.ok, false);
  assert.match(body2.error, /rate limited/);
});
