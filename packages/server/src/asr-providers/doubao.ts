import crypto from "node:crypto";
import zlib from "node:zlib";
import WebSocket from "ws";
import type { DoubaoAsrCredentials } from "../asr-config.js";
import type { AsrStreamCallbacks, AsrUpstreamSession } from "./types.js";

const PROTOCOL_VERSION = 0x1;
const HEADER_SIZE = 0x1; // 4 bytes
const MSG_TYPE_FULL_CLIENT_REQ = 0x1;
const MSG_TYPE_AUDIO_ONLY_REQ = 0x2;
const MSG_TYPE_FULL_SERVER_RESP = 0x9;
const MSG_TYPE_ERROR_RESP = 0xf;
const FLAG_NONE = 0x0;
const FLAG_LAST_NO_SEQUENCE = 0x2; // final packet without a sequence number
const SERIAL_NONE = 0x0;
const SERIAL_JSON = 0x1;
const COMP_NONE = 0x0;
const COMP_GZIP = 0x1;

function encodeDoubaoFrame(
  messageType: number,
  flags: number,
  serialization: number,
  compression: number,
  payload: Buffer,
): Buffer {
  const header = Buffer.from([
    (PROTOCOL_VERSION << 4) | HEADER_SIZE,
    (messageType << 4) | flags,
    (serialization << 4) | compression,
    0x00,
  ]);
  const body = compression === COMP_GZIP ? zlib.gzipSync(payload) : payload;
  const sizeBuf = Buffer.alloc(4);
  sizeBuf.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, sizeBuf, body]);
}

function decodeDoubaoServerFrame(buf: Buffer): {
  type: "json" | "error" | "unknown";
  payload?: any;
  errorMessage?: string;
} {
  if (buf.length < 8) return { type: "unknown" };
  const headerSizeBytes = (buf[0] & 0x0f) * 4;
  const msgType = (buf[1] >> 4) & 0x0f;
  const flags = buf[1] & 0x0f;
  const serialization = (buf[2] >> 4) & 0x0f;
  const compression = buf[2] & 0x0f;
  let offset = headerSizeBytes;

  if (msgType === MSG_TYPE_ERROR_RESP) {
    const errCode = buf.readUInt32BE(offset);
    const errSize = buf.readUInt32BE(offset + 4);
    const errText = buf.subarray(offset + 8, offset + 8 + errSize).toString("utf8");
    return { type: "error", errorMessage: `豆包 ASR 错误 (${errCode}): ${errText}` };
  }
  if (msgType !== MSG_TYPE_FULL_SERVER_RESP) return { type: "unknown" };

  // Only flags 0x1 (positive sequence) and 0x3 (negative sequence) carry a 4-byte sequence
  // number; flags 0x2 is the final packet WITHOUT a sequence number.
  if ((flags & 0x01) !== 0) {
    offset += 4;
  }
  if (offset + 4 > buf.length) return { type: "unknown" };
  const payloadSize = buf.readUInt32BE(offset);
  offset += 4;
  let rawPayload = buf.subarray(offset, offset + payloadSize);
  if (compression === COMP_GZIP) {
    rawPayload = zlib.gunzipSync(rawPayload);
  }
  if (serialization === SERIAL_JSON) {
    return { type: "json", payload: JSON.parse(rawPayload.toString("utf8")) };
  }
  return { type: "unknown" };
}

export function createDoubaoAsrSession(
  creds: DoubaoAsrCredentials,
  cb: AsrStreamCallbacks,
): AsrUpstreamSession {
  if (!creds.appId || !creds.accessToken) {
    throw new Error("请先在设置中填写完整的豆包（火山引擎）App ID 与 Access Token");
  }
  const connectId = crypto.randomUUID();
  const ws = new WebSocket("wss://openspeech.bytedance.com/api/v3/sauc/bigmodel", {
    headers: {
      "X-Api-App-Key": creds.appId,
      "X-Api-Access-Key": creds.accessToken,
      "X-Api-Resource-Id": creds.resourceId || "volc.bigasr.sauc.duration",
      "X-Api-Connect-Id": connectId,
    },
  });

  let closed = false;
  let lastFinalText = "";

  ws.on("open", () => {
    const initPayload = Buffer.from(
      JSON.stringify({
        user: { uid: "tedcub_user" },
        audio: {
          format: "pcm",
          rate: 16000,
          bits: 16,
          channel: 1,
        },
        request: {
          model_name: "bigmodel",
          enable_itn: true,
          enable_punc: true,
          show_utterances: true,
        },
      }),
      "utf8",
    );
    ws.send(
      encodeDoubaoFrame(
        MSG_TYPE_FULL_CLIENT_REQ,
        FLAG_NONE,
        SERIAL_JSON,
        COMP_GZIP,
        initPayload,
      ),
    );
    cb.onReady();
  });

  ws.on("message", (data) => {
    try {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      const decoded = decodeDoubaoServerFrame(buf);
      if (decoded.type === "error") {
        cb.onError(decoded.errorMessage || "豆包 ASR 返回错误");
        return;
      }
      if (decoded.type === "json" && decoded.payload?.result) {
        const res = decoded.payload.result as {
          text?: string;
          utterances?: Array<{ text?: string; definite?: boolean }>;
        };
        const utterances = Array.isArray(res.utterances) ? res.utterances : [];
        const hasDefinite = utterances.some((u) => u.definite && u.text);
        const fullText = (res.text || "").trim();
        if (!fullText) return;
        if (hasDefinite && fullText !== lastFinalText) {
          const delta = fullText.startsWith(lastFinalText)
            ? fullText.slice(lastFinalText.length).trim()
            : fullText;
          lastFinalText = fullText;
          if (delta) cb.onFinal(delta);
        } else {
          const interim = fullText.startsWith(lastFinalText)
            ? fullText.slice(lastFinalText.length).trim()
            : fullText;
          if (interim) cb.onInterim(interim);
        }
      }
    } catch {
      // ignore decode noise
    }
  });

  ws.on("error", (err) => cb.onError(`豆包 ASR 连接失败: ${err.message}`));
  ws.on("close", () => {
    if (!closed) closed = true;
    cb.onClose();
  });

  return {
    sendPcmChunk(chunk: Buffer) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          encodeDoubaoFrame(
            MSG_TYPE_AUDIO_ONLY_REQ,
            FLAG_NONE,
            SERIAL_NONE,
            COMP_GZIP,
            chunk,
          ),
        );
      }
    },
    finish() {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          encodeDoubaoFrame(
            MSG_TYPE_AUDIO_ONLY_REQ,
            FLAG_LAST_NO_SEQUENCE,
            SERIAL_NONE,
            COMP_GZIP,
            Buffer.alloc(0),
          ),
        );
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
