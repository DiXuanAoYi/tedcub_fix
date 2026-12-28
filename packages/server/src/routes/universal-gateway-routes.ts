import crypto from "node:crypto";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { SopKernel } from "@chat-sop/sop-kernel";
import { cliAccountManager, type ChatSopEngine } from "@chat-sop/harness-pi";
import {
  extractScopedApiToken,
  hasApiScope,
  type ScopedApiKeyManager,
} from "../scoped-api-keys.js";

export interface UniversalGatewayRouteDeps {
  kernel: SopKernel;
  engine: ChatSopEngine;
  scopedApiKeyManager: ScopedApiKeyManager;
  isLocalDesktopRequest: (c: Context) => boolean;
  getClientIp?: (c: Context) => string | undefined;
}

interface GatewayMessage {
  role: string;
  content: string | Array<{ type?: string; text?: string }>;
}

function flattenMessageContent(content: GatewayMessage["content"]): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function buildPromptFromMessages(messages: GatewayMessage[], system?: string): string {
  const lines: string[] = [];
  if (system && system.trim()) {
    lines.push(`[System]\n${system.trim()}`);
  }
  for (const m of messages) {
    const text = flattenMessageContent(m.content).trim();
    if (!text) continue;
    lines.push(`[${m.role || "user"}]\n${text}`);
  }
  return lines.join("\n\n").trim();
}

/**
 * Tedcub Universal Gateway (NS-3):
 * OpenAI (/v1/chat/completions, /v1/models) + Anthropic (/v1/messages)
 * dual-protocol local router backed by Tedcub's ChatSopEngine, multi-account CLI pool,
 * and EOQ / fallback routing.
 */
export function registerUniversalGatewayRoutes(app: Hono, deps: UniversalGatewayRouteDeps): void {
  const { kernel, engine, scopedApiKeyManager, isLocalDesktopRequest, getClientIp } = deps;

  const authorizeGateway = (c: Context): { ok: true; actor: string } | { ok: false; response: Response } => {
    if (isLocalDesktopRequest(c)) {
      return { ok: true, actor: "local-desktop" };
    }
    const rawToken = extractScopedApiToken({
      authorization: c.req.header("authorization"),
      xApiKey: c.req.header("x-api-key") || c.req.header("x-tedcub-api-key"),
    });
    const verified = scopedApiKeyManager.verify(rawToken, { clientIp: getClientIp?.(c) });
    if (!verified.ok) {
      return {
        ok: false,
        response: c.json(
          { error: { message: verified.error || "Unauthorized", type: "authentication_error" } },
          verified.status as 401 | 403,
        ),
      };
    }
    if (!hasApiScope(verified.key, "messages:write") && !hasApiScope(verified.key, "rooms:read")) {
      return {
        ok: false,
        response: c.json(
          { error: { message: "API key lacks gateway scope (messages:write)", type: "permission_error" } },
          403,
        ),
      };
    }
    return { ok: true, actor: `key:${verified.key.id}` };
  };

  const listGatewayModels = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const activeLlm = engine.getActiveModelInfo();
    const models = new Map<string, { id: string; owned_by: string }>();
    models.set("tedcub-auto", { id: "tedcub-auto", owned_by: "tedcub-router" });
    if (activeLlm.model) {
      models.set(activeLlm.model, { id: activeLlm.model, owned_by: activeLlm.provider || "tedcub" });
    }
    const cliSettings = cliAccountManager.exportPublicSettings();
    for (const [provider, cfg] of Object.entries(cliSettings)) {
      if (!cfg) continue;
      models.set(`cli/${provider}`, { id: `cli/${provider}`, owned_by: provider });
    }
    return Array.from(models.values()).map((m) => ({
      id: m.id,
      object: "model",
      created: nowSec,
      owned_by: m.owned_by,
    }));
  };

  app.get("/api/gateway/status", (c) => {
    const models = listGatewayModels();
    const activeLlm = engine.getActiveModelInfo();
    return c.json({
      ok: true,
      protocols: ["openai-chat-completions", "anthropic-messages"],
      endpoints: {
        models: "/v1/models",
        openaiChatCompletions: "/v1/chat/completions",
        anthropicMessages: "/v1/messages",
      },
      activeProvider: activeLlm.provider,
      activeModel: activeLlm.model,
      modelCount: models.length,
    });
  });

  app.get("/v1/models", (c) => {
    return c.json({
      object: "list",
      data: listGatewayModels(),
    });
  });

  async function runGatewayPrompt(prompt: string, requestedModel?: string): Promise<{
    text: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }> {
    const activeLlm = engine.getActiveModelInfo();
    const resolvedModel = requestedModel && requestedModel !== "tedcub-auto" ? requestedModel : activeLlm.model || "tedcub-auto";
    const tempRoom = kernel.createRoom({
      name: `Gateway ${new Date().toISOString().slice(11, 19)}`,
      kind: "direct",
      description: "Ephemeral Universal Gateway request",
    });

    try {
      const res = await engine.sendMessage(tempRoom.id, prompt);
      const finalText = (res.assistantMessage?.content || "").trim();
      const inputTokens = Math.max(1, Math.ceil(prompt.length / 4));
      const outputTokens = Math.max(1, Math.ceil(finalText.length / 4));
      return { text: finalText, model: resolvedModel, inputTokens, outputTokens };
    } finally {
      try {
        kernel.purgeRoom(tempRoom.id);
      } catch {
        // ignore cleanup error
      }
    }
  }

  // OpenAI-compatible Chat Completions endpoint
  app.post("/v1/chat/completions", async (c) => {
    const auth = authorizeGateway(c);
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => null)) as {
      model?: string;
      messages?: GatewayMessage[];
      stream?: boolean;
    } | null;

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return c.json({ error: { message: "messages[] is required", type: "invalid_request_error" } }, 400);
    }

    const prompt = buildPromptFromMessages(body.messages);
    if (!prompt) {
      return c.json({ error: { message: "messages contain no text content", type: "invalid_request_error" } }, 400);
    }

    const completionId = `chatcmpl-${crypto.randomBytes(10).toString("hex")}`;
    const created = Math.floor(Date.now() / 1000);

    try {
      const result = await runGatewayPrompt(prompt, body.model);
      if (body.stream) {
        return streamSSE(c, async (stream) => {
          await stream.writeSSE({
            data: JSON.stringify({
              id: completionId,
              object: "chat.completion.chunk",
              created,
              model: result.model,
              choices: [{ index: 0, delta: { role: "assistant", content: result.text }, finish_reason: null }],
            }),
          });
          await stream.writeSSE({
            data: JSON.stringify({
              id: completionId,
              object: "chat.completion.chunk",
              created,
              model: result.model,
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
            }),
          });
          await stream.writeSSE({ data: "[DONE]" });
        });
      }

      return c.json({
        id: completionId,
        object: "chat.completion",
        created,
        model: result.model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: result.text },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: result.inputTokens,
          completion_tokens: result.outputTokens,
          total_tokens: result.inputTokens + result.outputTokens,
        },
      });
    } catch (err) {
      return c.json(
        { error: { message: (err as Error).message || "Gateway execution failed", type: "server_error" } },
        502,
      );
    }
  });

  // Anthropic Messages API compatible endpoint
  app.post("/v1/messages", async (c) => {
    const auth = authorizeGateway(c);
    if (!auth.ok) return auth.response;

    const body = (await c.req.json().catch(() => null)) as {
      model?: string;
      system?: string;
      messages?: GatewayMessage[];
    } | null;

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      return c.json({ type: "error", error: { type: "invalid_request_error", message: "messages[] is required" } }, 400);
    }

    const prompt = buildPromptFromMessages(body.messages, body.system);
    const msgId = `msg_${crypto.randomBytes(10).toString("hex")}`;

    try {
      const result = await runGatewayPrompt(prompt, body.model);
      return c.json({
        id: msgId,
        type: "message",
        role: "assistant",
        model: result.model,
        content: [{ type: "text", text: result.text }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: {
          input_tokens: result.inputTokens,
          output_tokens: result.outputTokens,
        },
      });
    } catch (err) {
      return c.json(
        { type: "error", error: { type: "api_error", message: (err as Error).message || "Gateway execution failed" } },
        502,
      );
    }
  });
}
