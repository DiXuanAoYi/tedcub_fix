/**
 * Local Mock OpenAI-compatible upstream server.
 * Supports JSON & SSE streaming responses, configurable latency, and fault injection.
 * Zero external dependencies.
 */

import http from "node:http";

const DEFAULT_PAYLOAD = JSON.stringify([
  { label: "跑测试", prompt: "运行 npm test 验证相关单测是否全部通过" },
  { label: "查追踪", prompt: "打开诊断接口核对 aux_next_steps 的 token 与耗时" },
  { label: "看差异", prompt: "执行 git diff 复查本轮改动边界与回退逻辑" },
]);

export function startMockOpenAiServer(delayMs = 80, options = {}) {
  const modelId = options.modelId || "mock-fast";
  const payloadText = typeof options.payloadText === "string" ? options.payloadText : DEFAULT_PAYLOAD;

  const stats = {
    totalRequests: 0,
    inFlight: 0,
    maxInFlight: 0,
    failedRequests: 0,
    streamRequests: 0,
    jsonRequests: 0,
    faultRate: 0,
    faultStatus: 500,
  };

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || "").split("?")[0];
    if (req.method === "GET" && (urlPath === "/v1/models" || urlPath === "/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: modelId, object: "model", owned_by: "mock" }] }));
      return;
    }

    if (req.method === "POST" && (urlPath === "/v1/chat/completions" || urlPath === "/chat/completions")) {
      let rawBody = "";
      for await (const chunk of req) rawBody += chunk;
      let parsed = {};
      try {
        parsed = JSON.parse(rawBody || "{}");
      } catch {
        parsed = {};
      }
      const isStream = Boolean(parsed.stream);
      const model = typeof parsed.model === "string" && parsed.model ? parsed.model : modelId;

      stats.totalRequests++;
      stats.inFlight++;
      if (stats.inFlight > stats.maxInFlight) stats.maxInFlight = stats.inFlight;
      if (isStream) stats.streamRequests++;
      else stats.jsonRequests++;

      const finish = () => {
        stats.inFlight = Math.max(0, stats.inFlight - 1);
      };

      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }

      if (res.destroyed || res.writableEnded) {
        finish();
        return;
      }

      if (stats.faultRate > 0 && Math.random() < stats.faultRate) {
        stats.failedRequests++;
        const code = stats.faultStatus;
        res.writeHead(code, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message: `mock upstream injected HTTP ${code}`,
              type: code === 429 ? "rate_limit_error" : "server_error",
            },
          }),
        );
        finish();
        return;
      }

      const created = Math.floor(Date.now() / 1000);
      const id = `chatcmpl-mock-${stats.totalRequests}`;
      if (isStream) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        send({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
        });
        const half = Math.floor(payloadText.length / 2);
        send({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { content: payloadText.slice(0, half) }, finish_reason: null }],
        });
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, Math.max(5, Math.floor(delayMs / 4))));
        }
        send({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: { content: payloadText.slice(half) }, finish_reason: null }],
        });
        send({
          id,
          object: "chat.completion.chunk",
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 48, total_tokens: 168 },
        });
        res.write("data: [DONE]\n\n");
        res.end();
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id,
            object: "chat.completion",
            created,
            model,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: payloadText },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 48, total_tokens: 168 },
          }),
        );
      }
      finish();
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: `Unhandled mock path: ${urlPath}` } }));
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        stats,
        close: () =>
          new Promise((r) => {
            const timer = setTimeout(r, 1500);
            try {
              server.closeAllConnections?.();
            } catch {
              // ignore
            }
            server.close(() => {
              clearTimeout(timer);
              r();
            });
          }),
      });
    });
  });
}
