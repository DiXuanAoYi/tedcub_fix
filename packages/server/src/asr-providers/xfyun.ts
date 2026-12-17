import crypto from "node:crypto";
import WebSocket from "ws";
import type { XfyunAsrCredentials } from "../asr-config.js";
import type { AsrStreamCallbacks, AsrUpstreamSession } from "./types.js";

export function buildXfyunRtasrUrl(creds: XfyunAsrCredentials): string {
  const ts = String(Math.floor(Date.now() / 1000));
  const md5 = crypto.createHash("md5").update(creds.appId + ts).digest("hex");
  const signa = crypto.createHmac("sha1", creds.apiKey).update(md5).digest("base64");
  return `wss://rtasr.xfyun.cn/v1/ws?appid=${encodeURIComponent(creds.appId)}&ts=${ts}&signa=${encodeURIComponent(signa)}`;
}

export function createXfyunAsrSession(
  creds: XfyunAsrCredentials,
  cb: AsrStreamCallbacks,
): AsrUpstreamSession {
  if (!creds.appId || !creds.apiKey) {
    throw new Error("请先在设置中填写完整的讯飞 APPID 与 APIKey");
  }
  const url = buildXfyunRtasrUrl(creds);
  const ws = new WebSocket(url);
  let closed = false;

  ws.on("open", () => cb.onReady());
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8")) as {
        action?: string;
        code?: string;
        desc?: string;
        data?: string;
      };
      if (msg.action === "error" || (msg.code && msg.code !== "0")) {
        cb.onError(`讯飞 RTASR 错误 (${msg.code}): ${msg.desc || "认证或服务失败"}`);
        return;
      }
      if (msg.action === "result" && msg.data) {
        const parsed = JSON.parse(msg.data) as {
          cn?: {
            st?: {
              type?: string;
              rt?: Array<{ ws?: Array<{ cw?: Array<{ w?: string }> }> }>;
            };
          };
        };
        const st = parsed.cn?.st;
        if (!st?.rt) return;
        const text = st.rt
          .flatMap((r) => r.ws ?? [])
          .flatMap((w) => w.cw ?? [])
          .map((c) => c.w ?? "")
          .join("");
        if (!text) return;
        if (st.type === "0") {
          cb.onFinal(text);
        } else {
          cb.onInterim(text);
        }
      }
    } catch {
      // ignore malformed frames
    }
  });
  ws.on("error", (err) => cb.onError(`讯飞 RTASR 连接失败: ${err.message}`));
  ws.on("close", () => {
    if (!closed) closed = true;
    cb.onClose();
  });

  return {
    sendPcmChunk(chunk: Buffer) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(chunk);
      }
    },
    finish() {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ end: true }));
      }
    },
    close() {
      if (!closed) {
        closed = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    },
  };
}
