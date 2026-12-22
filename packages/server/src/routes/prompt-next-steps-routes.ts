import crypto from "node:crypto";
import type { Hono } from "hono";
import type { ChatSopEngine, EngineMode, NextStepSuggestionItem } from "@chat-sop/harness-pi";

export interface PromptNextStepsRouteDeps {
  engine: ChatSopEngine;
}

const MAX_SUMMARY_CHARS = 6_000;
const MAX_USER_PROMPT_CHARS = 2_000;
const MAX_FILES = 20;
const MAX_FILE_CHARS = 200;
const MAX_CACHE_ENTRIES = 200;

interface CachedNextSteps {
  items: NextStepSuggestionItem[];
  model: string;
  mode: EngineMode;
  durationMs: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
}

/**
 * 回复后「推荐下一步」的智能生成接口：
 * - 支持轻量副模型覆盖（mode / model）；
 * - 按 roomId + msgId + isEn + modelOverride + 内容哈希做 LRU 缓存与 in-flight 并发合并，避免刷新/切房/并发重复扣费；
 * - 实际模型调用的 tokens 与耗时通过 engine 记录到 diagnostics trace（kind: "aux_next_steps"）。
 */
export function registerPromptNextStepsRoutes(app: Hono, deps: PromptNextStepsRouteDeps): void {
  const resultCache = new Map<string, CachedNextSteps>();
  const inflight = new Map<string, Promise<CachedNextSteps>>();

  const remember = (key: string, value: CachedNextSteps) => {
    if (resultCache.has(key)) resultCache.delete(key);
    if (resultCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = resultCache.keys().next().value;
      if (oldest !== undefined) resultCache.delete(oldest);
    }
    resultCache.set(key, value);
  };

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
    const msgId =
      typeof body.msgId === "string" && body.msgId.trim() ? body.msgId.trim().slice(0, 120) : "";
    const force = Boolean(body.force);
    const overrideMode =
      typeof body.mode === "string" && body.mode.trim()
        ? (body.mode.trim().slice(0, 60) as EngineMode)
        : undefined;
    const overrideModel =
      typeof body.model === "string" && body.model.trim()
        ? body.model.trim().slice(0, 160)
        : undefined;
    const modelOverride =
      overrideMode || overrideModel
        ? { ...(overrideMode ? { mode: overrideMode } : {}), ...(overrideModel ? { model: overrideModel } : {}) }
        : undefined;

    const digest = crypto
      .createHash("sha256")
      .update(`${summary}\n--\n${files.join("|")}\n--\n${userPrompt.slice(0, 400)}`)
      .digest("hex")
      .slice(0, 16);
    const cacheKey = [
      roomId || "global",
      msgId || digest,
      isEn ? "en" : "zh",
      overrideMode || "",
      overrideModel || "",
      digest,
    ].join("|");

    if (!force) {
      const cached = resultCache.get(cacheKey);
      if (cached) {
        // Refresh LRU order.
        resultCache.delete(cacheKey);
        resultCache.set(cacheKey, cached);
        return c.json({ ok: true, cached: true, ...cached });
      }
      const existing = inflight.get(cacheKey);
      if (existing) {
        try {
          const shared = await existing;
          return c.json({ ok: true, cached: true, ...shared });
        } catch (err) {
          const message = ((err as Error)?.message || "生成下一步推荐失败").slice(0, 400);
          return c.json({ ok: false, error: message }, 502);
        }
      }
    }

    const work = deps.engine
      .suggestNextSteps({
        summary,
        userPrompt,
        files,
        isEn,
        roomId,
        modelOverride,
        // Do not tie a shared inflight request to a single caller's abort when deduping.
        signal: force ? c.req.raw.signal : undefined,
      })
      .then((res) => {
        remember(cacheKey, res);
        return res;
      })
      .finally(() => {
        if (inflight.get(cacheKey) === work) inflight.delete(cacheKey);
      });

    if (!force) inflight.set(cacheKey, work);

    try {
      const result = await work;
      return c.json({
        ok: true,
        cached: false,
        items: result.items,
        model: result.model,
        mode: result.mode,
        durationMs: result.durationMs,
        usage: result.usage,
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
