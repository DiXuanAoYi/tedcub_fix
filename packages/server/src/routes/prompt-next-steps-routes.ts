import type { Hono } from "hono";
import type { ChatSopEngine } from "@chat-sop/harness-pi";

export interface PromptNextStepsRouteDeps {
  engine: ChatSopEngine;
}

const MAX_SUMMARY_CHARS = 6_000;
const MAX_USER_PROMPT_CHARS = 2_000;
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200;

/**
 * 回复后「推荐下一步」的智能生成接口：调当前激活的 API 通道模型，基于本轮提问 + 回复摘要 + 改动文件产出 3 条推荐。
 * 前端先渲染零延迟的模板推荐，本接口成功后替换；失败时前端静默保留模板（不打扰用户）。
 */
export function registerPromptNextStepsRoutes(app: Hono, deps: PromptNextStepsRouteDeps): void {
  app.post("/api/prompt/next-steps", async (c) => {
    const raw = await c.req.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return c.json({ ok: false, error: "请求体必须是 JSON 对象" }, 400);
    }
    const body = raw as Record<string, unknown>;
    const summary = typeof body.summary === "string" ? body.summary.trim() : "";
    if (!summary) {
      return c.json({ ok: false, error: "缺少本轮回复内容，无法生成推荐" }, 400);
    }
    if (summary.length > MAX_SUMMARY_CHARS) {
      return c.json({ ok: false, error: `本轮回复摘要过长（上限 ${MAX_SUMMARY_CHARS} 字符）` }, 400);
    }
    const userPrompt =
      typeof body.userPrompt === "string"
        ? body.userPrompt.trim().slice(0, MAX_USER_PROMPT_CHARS)
        : "";
    const files = Array.isArray(body.files)
      ? body.files
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, MAX_FILE_CHARS))
          .filter(Boolean)
          .slice(0, MAX_FILES)
      : [];
    const isEn = Boolean(body.isEn);
    const roomId =
      typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : undefined;

    try {
      const result = await deps.engine.suggestNextSteps({
        summary,
        userPrompt,
        files,
        isEn,
        roomId,
        signal: c.req.raw.signal,
      });
      return c.json({
        ok: true,
        items: result.items,
        model: result.model,
        mode: result.mode,
      });
    } catch (err) {
      const message = ((err as Error)?.message || "生成下一步推荐失败").slice(0, 400);
      const status = /已取消/.test(message)
        ? 408
        : /缺少|不支持智能推荐|过长/.test(message)
          ? 400
          : 502;
      return c.json({ ok: false, error: message }, status as 400 | 408 | 502);
    }
  });
}
