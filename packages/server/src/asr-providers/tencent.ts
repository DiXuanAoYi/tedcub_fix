import crypto from "node:crypto";
import WebSocket from "ws";
import type { TencentAsrCredentials } from "../asr-config.js";
import type { AsrStreamCallbacks, AsrUpstreamSession } from "./types.js";

export function buildTencentAsrSignedUrl(creds: TencentAsrCredentials): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const params: Record<string, string> = {
    engine_model_type: creds.engineModelType || "16k_zh",
    expired: String(nowSec + 3600),
    needvad: "1",
    nonce: String(Math.floor(Math.random() * 1_000_000_000)),
    secretid: creds.secretId,
    timestamp: String(nowSec),
    voice_format: "1", // 1 = PCM 16k 16bit mono
    voice_id: crypto.randomUUID(),
  };
  const sortedKeys = Object.keys(params).sort();
  const query = sortedKeys.map((k) => `${k}=${params[k]}`).join("&");
  const signSource = `asr.cloud.tencent.com/asr/v2/${creds.appId}?${query}`;
  const signature = crypto
    .createHmac("sha1", creds.secretKey)
    .update(signSource)
    .digest("base64");
  return `wss://asr.cloud.tencent.com/asr/v2/${encodeURIComponent(creds.appId)}?${query}&signature=${encodeURIComponent(signature)}`;
}

export function createTencentAsrSession(
  creds: TencentAsrCredentials,
  cb: AsrStreamCallbacks,
): AsrUpstreamSession {
  if (!creds.appId || !creds.secretId || !creds.secretKey) {
    throw new Error("请先在设置中填写完整的腾讯云 AppId、SecretId 与 SecretKey");
  }
  const url = buildTencentAsrSignedUrl(creds);
  const ws = new WebSocket(url);
  let closed = false;

  ws.on("open", () => cb.onReady());
  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8")) as {
        code?: number;
        message?: string;
        final?: number;
        result?: { slice_type?: number; voice_text_str?: string };
      };
      if (typeof msg.code === "number" && msg.code !== 0) {
        cb.onError(`腾讯云 ASR 错误 (${msg.code}): ${msg.message || "未知错误"}`);
        return;
      }
      const text = msg.result?.voice_text_str ?? "";
      if (text) {
        if (msg.result?.slice_type === 2) {
          cb.onFinal(text);
        } else {
          cb.onInterim(text);
        }
      }
      if (msg.final === 1 && !closed) {
        closed = true;
        ws.close();
      }
    } catch {
      // ignore non-json frames
    }
  });
  ws.on("error", (err) => {
    cb.onError(`腾讯云 ASR 连接失败: ${err.message}`);
  });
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
        ws.send(JSON.stringify({ type: "end" }));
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
