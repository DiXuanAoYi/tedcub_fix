import type { Hono } from "hono";
import type { ChatSopEngine } from "@chat-sop/harness-pi";

export interface PromptOptimizeRouteDeps {
  engine: ChatSopEngine;
}

const MAX_RAW_INPUT_CHARS = 12_000;
const MAX_INSTRUCTION_CHARS = 6_000;
const MAX_MODIFIERS = 8;

/**
 * 输入框「优化」按钮的真实改写接口：调用当前激活的 API 通道模型，对用户草稿做一次性改写。
 * 预设模板只作为“风格/策略要求”交给模型，由模型产出改写后的最终提示词，而不是前端字符串拼接。
 */
export function registerPromptOptimizeRoutes(app: Hono, deps: PromptOptimizeRouteDeps): void {
  app.post("/api/prompt/optimize", async (c) => {
    const raw = await c.req.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return c.json({ ok: false, error: "请求体必须是 JSON 对象" }, 400);
    }
    const body = raw as Record<string, unknown>;
    const rawInput = typeof body.rawInput === "string" ? body.rawInput.trim() : "";
    if (!rawInput) {
      return c.json({ ok: false, error: "请先在输入框写下需求，再开始优化" }, 400);
    }
    if (rawInput.length > MAX_RAW_INPUT_CHARS) {
      return c.json(
        { ok: false, error: `输入过长（上限 ${MAX_RAW_INPUT_CHARS} 字符），请分段优化` },
        400,
      );
    }
    const instruction =
      typeof body.instruction === "string"
        ? body.instruction.trim().slice(0, MAX_INSTRUCTION_CHARS)
        : "";
    const instructionName =
      typeof body.instructionName === "string" ? body.instructionName.trim().slice(0, 80) : "";
    const modifiers = Array.isArray(body.modifiers)
      ? body.modifiers
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, 300))
          .filter(Boolean)
          .slice(0, MAX_MODIFIERS)
      : [];
    const roomId =
      typeof body.roomId === "string" && body.roomId.trim() ? body.roomId.trim() : undefined;

    try {
      const result = await deps.engine.optimizePromptText({
        rawInput,
        instruction,
        instructionName,
        modifiers,
        roomId,
        signal: c.req.raw.signal,
      });
      return c.json({
        ok: true,
        text: result.text,
        model: result.model,
        mode: result.mode,
        truncated: result.truncated,
      });
    } catch (err) {
      const message = ((err as Error)?.message || "提示词优化失败").slice(0, 400);
      const status = /已取消/.test(message)
        ? 408
        : /请先在输入框|不支持在线改写|输入过长/.test(message)
          ? 400
          : 502;
      return c.json({ ok: false, error: message }, status as 400 | 408 | 502);
    }
  });
}
