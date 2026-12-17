import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import type { AsrConfigStore, AsrProviderId } from "./asr-config.js";
import { createTencentAsrSession } from "./asr-providers/tencent.js";
import { createXfyunAsrSession } from "./asr-providers/xfyun.js";
import { createDoubaoAsrSession } from "./asr-providers/doubao.js";
import type { AsrUpstreamSession } from "./asr-providers/types.js";

export interface AsrWebSocketProxyOptions {
  /** Mirrors the HTTP API's loopback / LAN-session gate for WebSocket upgrades. */
  authorizeUpgrade?: (req: IncomingMessage) => boolean;
}

export function attachAsrWebSocketProxy(
  httpServer: { on: (event: string, listener: (...args: any[]) => void) => void },
  asrConfigStore: AsrConfigStore,
  options: AsrWebSocketProxyOptions = {},
): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url || "";
    let pathname = "";
    try {
      pathname = new URL(rawUrl, "http://127.0.0.1").pathname;
    } catch {
      return;
    }
    if (pathname !== "/api/asr/stream") return;
    if (options.authorizeUpgrade && !options.authorizeUpgrade(req)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (clientWs) => {
      wss.emit("connection", clientWs, req);
    });
  });

  wss.on("connection", (clientWs: WebSocket, req: IncomingMessage) => {
    const parsedUrl = new URL(req.url || "/api/asr/stream", "http://127.0.0.1");
    const cfg = asrConfigStore.load();
    const requestedProvider = parsedUrl.searchParams.get("provider") as AsrProviderId | null;
    const provider = requestedProvider || cfg.activeProvider;

    const sendJson = (obj: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(obj));
      }
    };

    let upstream: AsrUpstreamSession | null = null;
    try {
      const callbacks = {
        onReady: () => sendJson({ type: "ready", provider }),
        onInterim: (text: string) => sendJson({ type: "interim", text }),
        onFinal: (text: string) => sendJson({ type: "final", text }),
        onError: (message: string) => sendJson({ type: "error", message }),
        onClose: () => {
          sendJson({ type: "closed" });
          try {
            clientWs.close();
          } catch {
            // ignore
          }
        },
      };
      if (provider === "tencent") {
        upstream = createTencentAsrSession(cfg.tencent, callbacks);
      } else if (provider === "xfyun") {
        upstream = createXfyunAsrSession(cfg.xfyun, callbacks);
      } else if (provider === "doubao") {
        upstream = createDoubaoAsrSession(cfg.doubao, callbacks);
      } else {
        sendJson({ type: "error", message: `当前语音服务商「${provider}」不支持云端代理流` });
        clientWs.close();
        return;
      }
    } catch (err) {
      sendJson({ type: "error", message: (err as Error)?.message || "初始化语音识别失败" });
      clientWs.close();
      return;
    }

    clientWs.on("message", (data, isBinary) => {
      if (!upstream) return;
      if (isBinary) {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        upstream.sendPcmChunk(buf);
      } else {
        try {
          const cmd = JSON.parse(data.toString("utf8")) as { type?: string };
          if (cmd.type === "stop" || cmd.type === "end") {
            upstream.finish();
          }
        } catch {
          // ignore
        }
      }
    });

    clientWs.on("close", () => {
      upstream?.close();
      upstream = null;
    });

    clientWs.on("error", () => {
      upstream?.close();
      upstream = null;
    });
  });
}
