import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import type { AsrConfigStore, AsrProviderId } from "./asr-config.js";
import { createTencentAsrSession } from "./asr-providers/tencent.js";
import { createXfyunAsrSession } from "./asr-providers/xfyun.js";
import { createDoubaoAsrSession } from "./asr-providers/doubao.js";
import type { AsrUpstreamSession } from "./asr-providers/types.js";

export async function testAsrProviderConnection(
  provider: AsrProviderId,
  asrConfigStore: AsrConfigStore,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const t0 = Date.now();
  if (provider === "browser") {
    return {
      ok: true,
      latencyMs: 0,
      message: "浏览器内置语音无需服务端密钥，可直接在聊天框点击麦克风试用。",
    };
  }
  const cfg = asrConfigStore.load();
  return new Promise((resolve) => {
    let settled = false;
    let session: AsrUpstreamSession | null = null;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        session?.close();
      } catch {
        // ignore
      }
      resolve({ ok, latencyMs: Date.now() - t0, message });
    };
    const timer = setTimeout(() => {
      finish(false, "握手连接超时（6s），请检查网络或代理设置");
    }, 6000);

    try {
      const cb = {
        onReady: () => finish(true, "鉴权与实时 WebSocket 握手成功，可以正常使用！"),
        onInterim: () => {},
        onFinal: () => {},
        onError: (msg: string) => finish(false, msg),
        onClose: () => finish(false, "服务端提前关闭了连接，请核对 AppId / 密钥或服务开通状态"),
      };
      if (provider === "tencent") {
        session = createTencentAsrSession(cfg.tencent, cb);
      } else if (provider === "xfyun") {
        session = createXfyunAsrSession(cfg.xfyun, cb);
      } else if (provider === "doubao") {
        session = createDoubaoAsrSession(cfg.doubao, cb);
      } else {
        finish(false, `不支持的语音服务商：${provider}`);
      }
    } catch (err) {
      finish(false, (err as Error)?.message || "参数校验失败");
    }
  });
}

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
