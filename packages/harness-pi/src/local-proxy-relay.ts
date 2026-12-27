import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { maskCliAccountProxyUrl } from "./cli-account-manager.js";

export type SupportedUpstreamProxyProtocol = "http:" | "https:" | "socks5:" | "socks5h:";

export interface ParsedUpstreamProxy {
  protocol: SupportedUpstreamProxyProtocol;
  host: string;
  port: number;
  username?: string;
  password?: string;
  maskedTarget: string;
}

export interface LocalProxyRelayHandle {
  key: string;
  localUrl: string;
  localPort: number;
  maskedUpstream: string;
  activeConnections: number;
  lastUsedAt: number;
  close(): Promise<void>;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

export function parseUpstreamProxyUrl(raw: string): ParsedUpstreamProxy {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("代理地址不能为空");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("代理地址格式无效");
  }
  const protocol = parsed.protocol.toLowerCase();
  if (
    protocol !== "http:" &&
    protocol !== "https:" &&
    protocol !== "socks5:" &&
    protocol !== "socks5h:"
  ) {
    throw new Error(`不支持的代理协议: ${protocol}（仅支持 http/https/socks5/socks5h）`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!host) {
    throw new Error("代理地址缺少主机名");
  }
  const port = parsed.port
    ? Number(parsed.port)
    : protocol === "https:"
      ? 443
      : protocol === "http:"
        ? 80
        : 1080;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("代理端口无效");
  }
  const username = parsed.username ? decodeURIComponent(parsed.username) : undefined;
  const password = parsed.password ? decodeURIComponent(parsed.password) : undefined;
  const maskedTarget = maskCliAccountProxyUrl(trimmed) || `${protocol}//${host}:${port}`;
  return {
    protocol,
    host,
    port,
    ...(username !== undefined ? { username } : {}),
    ...(password !== undefined ? { password } : {}),
    maskedTarget,
  };
}

function buildBasicProxyAuthHeader(upstream: ParsedUpstreamProxy): string | null {
  if (upstream.username === undefined && upstream.password === undefined) return null;
  const user = upstream.username ?? "";
  const pass = upstream.password ?? "";
  return `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
}

function connectRawUpstream(
  upstream: ParsedUpstreamProxy,
  timeoutMs: number,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock: net.Socket =
      upstream.protocol === "https:"
        ? tls.connect({
            host: upstream.host,
            port: upstream.port,
            servername: net.isIP(upstream.host) ? undefined : upstream.host,
          })
        : net.createConnection({
            host: upstream.host,
            port: upstream.port,
          });

    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(new Error(`上游代理连接失败 (${upstream.maskedTarget}): ${err.message}`));
    };

    const onTimeout = () => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(new Error(`上游代理连接超时 (${upstream.maskedTarget})`));
    };

    const connectEvent = upstream.protocol === "https:" ? "secureConnect" : "connect";
    sock.setTimeout(timeoutMs, onTimeout);
    sock.once("error", onError);
    sock.once(connectEvent, () => {
      if (settled) return;
      settled = true;
      sock.removeListener("error", onError);
      sock.setTimeout(0);
      resolve(sock);
    });
  });
}

function readExactBytes(sock: net.Socket, count: number, timeoutMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let remaining = count;
    let settled = false;

    const cleanup = () => {
      sock.removeListener("readable", onReadable);
      sock.removeListener("error", onError);
      sock.removeListener("close", onClose);
      sock.removeListener("end", onEnd);
      clearTimeout(timer);
    };

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onReadable = () => {
      while (remaining > 0) {
        const chunk = sock.read(remaining) as Buffer | null;
        if (!chunk) {
          // Try reading whatever is currently buffered if fewer than `remaining` bytes are ready.
          const partial = sock.read() as Buffer | null;
          if (!partial) break;
          if (partial.length <= remaining) {
            chunks.push(partial);
            remaining -= partial.length;
          } else {
            chunks.push(partial.subarray(0, remaining));
            sock.unshift(partial.subarray(remaining));
            remaining = 0;
          }
          break;
        }
        chunks.push(chunk);
        remaining -= chunk.length;
      }
      if (remaining === 0 && !settled) {
        settled = true;
        cleanup();
        resolve(Buffer.concat(chunks, count));
      }
    };

    const onError = (err: Error) => finishErr(err);
    const onClose = () => finishErr(new Error("上游代理连接意外关闭"));
    const onEnd = () => finishErr(new Error("上游代理提前结束流"));
    const timer = setTimeout(() => finishErr(new Error("上游代理握手超时")), timeoutMs);

    sock.on("readable", onReadable);
    sock.once("error", onError);
    sock.once("close", onClose);
    sock.once("end", onEnd);
    onReadable();
  });
}

/**
 * Establish a TCP tunnel through a SOCKS5 / SOCKS5H proxy (RFC 1928 + RFC 1929).
 * Always uses ATYP=0x03 (domain name) for hostnames so DNS resolves on the proxy side.
 */
async function openSocks5Tunnel(
  upstream: ParsedUpstreamProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
): Promise<net.Socket> {
  const sock = await connectRawUpstream(upstream, timeoutMs);
  try {
    const hasAuth = upstream.username !== undefined || upstream.password !== undefined;
    const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    sock.write(greeting);

    const methodReply = await readExactBytes(sock, 2, timeoutMs);
    if (methodReply[0] !== 0x05) {
      throw new Error("上游代理返回无效 SOCKS5 版本");
    }
    const chosenMethod = methodReply[1];
    if (chosenMethod === 0xff) {
      throw new Error("上游 SOCKS5 代理拒绝了认证方式");
    }
    if (chosenMethod === 0x02) {
      const userBuf = Buffer.from(upstream.username ?? "", "utf8");
      const passBuf = Buffer.from(upstream.password ?? "", "utf8");
      if (userBuf.length > 255 || passBuf.length > 255) {
        throw new Error("SOCKS5 代理用户名或密码超过 255 字节");
      }
      const authReq = Buffer.concat([
        Buffer.from([0x01, userBuf.length]),
        userBuf,
        Buffer.from([passBuf.length]),
        passBuf,
      ]);
      sock.write(authReq);
      const authReply = await readExactBytes(sock, 2, timeoutMs);
      if (authReply[1] !== 0x00) {
        throw new Error("上游 SOCKS5 代理用户名或密码认证失败");
      }
    } else if (chosenMethod !== 0x00) {
      throw new Error(`上游 SOCKS5 代理要求不支持的认证方式: 0x${chosenMethod.toString(16)}`);
    }

    // Build CONNECT request (CMD=0x01)
    let addrPart: Buffer;
    const ipFamily = net.isIP(targetHost);
    if (ipFamily === 4) {
      const octets = targetHost.split(".").map((n) => Number.parseInt(n, 10));
      addrPart = Buffer.from([0x01, ...octets]);
    } else if (ipFamily === 6) {
      // Fallback to domain encoding for IPv6 if needed, or 16-byte address
      const hostBuf = Buffer.from(targetHost, "utf8");
      addrPart = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
    } else {
      const hostBuf = Buffer.from(targetHost, "utf8");
      if (hostBuf.length === 0 || hostBuf.length > 255) {
        throw new Error("目标主机名长度无效");
      }
      addrPart = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
    }
    const portBuf = Buffer.alloc(2);
    portBuf.writeUInt16BE(targetPort, 0);
    const connectReq = Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPart, portBuf]);
    sock.write(connectReq);

    const repHeader = await readExactBytes(sock, 4, timeoutMs);
    if (repHeader[0] !== 0x05) {
      throw new Error("上游 SOCKS5 响应格式无效");
    }
    if (repHeader[1] !== 0x00) {
      throw new Error(`上游 SOCKS5 连接目标失败 (code=0x${repHeader[1].toString(16)})`);
    }
    const atyp = repHeader[3];
    if (atyp === 0x01) {
      await readExactBytes(sock, 4 + 2, timeoutMs);
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(sock, 1, timeoutMs);
      await readExactBytes(sock, lenBuf[0] + 2, timeoutMs);
    } else if (atyp === 0x04) {
      await readExactBytes(sock, 16 + 2, timeoutMs);
    } else {
      throw new Error(`上游 SOCKS5 返回未知地址类型: 0x${atyp.toString(16)}`);
    }
    return sock;
  } catch (err) {
    sock.destroy();
    throw err;
  }
}

/**
 * Establish a TCP tunnel through an HTTP or HTTPS proxy using HTTP CONNECT.
 */
async function openHttpConnectTunnel(
  upstream: ParsedUpstreamProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
): Promise<net.Socket> {
  const sock = await connectRawUpstream(upstream, timeoutMs);
  return new Promise((resolve, reject) => {
    let settled = false;
    let buf = Buffer.alloc(0);

    const cleanup = () => {
      sock.removeListener("data", onData);
      sock.removeListener("error", onError);
      sock.removeListener("close", onClose);
      clearTimeout(timer);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      sock.destroy();
      reject(err);
    };

    const onError = (err: Error) => fail(new Error(`上游 HTTP 代理错误: ${err.message}`));
    const onClose = () => fail(new Error("上游 HTTP 代理在 CONNECT 期间关闭连接"));
    const timer = setTimeout(() => fail(new Error("上游 HTTP 代理 CONNECT 超时")), timeoutMs);

    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const headerEnd = buf.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        if (buf.length > 16 * 1024) {
          fail(new Error("上游 HTTP 代理响应头过大"));
        }
        return;
      }
      const headerText = buf.subarray(0, headerEnd).toString("latin1");
      const statusLine = headerText.split("\r\n")[0] || "";
      const match = /^HTTP\/\d+\.\d+\s+(\d{3})/.exec(statusLine);
      const statusCode = match ? Number.parseInt(match[1], 10) : 0;
      if (statusCode < 200 || statusCode >= 300) {
        fail(new Error(`上游 HTTP 代理拒绝 CONNECT (HTTP ${statusCode || "invalid"})`));
        return;
      }
      if (settled) return;
      settled = true;
      cleanup();
      const rest = buf.subarray(headerEnd + 4);
      if (rest.length > 0) {
        sock.unshift(rest);
      }
      resolve(sock);
    };

    sock.on("data", onData);
    sock.once("error", onError);
    sock.once("close", onClose);

    const authority = targetHost.includes(":") ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
    const authHeader = buildBasicProxyAuthHeader(upstream);
    const lines = [
      `CONNECT ${authority} HTTP/1.1`,
      `Host: ${authority}`,
      "Proxy-Connection: keep-alive",
      ...(authHeader ? [`Proxy-Authorization: ${authHeader}`] : []),
      "",
      "",
    ];
    sock.write(lines.join("\r\n"));
  });
}

async function openUpstreamTunnel(
  upstream: ParsedUpstreamProxy,
  targetHost: string,
  targetPort: number,
  timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
): Promise<net.Socket> {
  if (upstream.protocol === "socks5:" || upstream.protocol === "socks5h:") {
    return openSocks5Tunnel(upstream, targetHost, targetPort, timeoutMs);
  }
  return openHttpConnectTunnel(upstream, targetHost, targetPort, timeoutMs);
}

function parseConnectAuthority(rawAuthority: string): { host: string; port: number } | null {
  const trimmed = rawAuthority.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const endBracket = trimmed.indexOf("]");
    if (endBracket === -1) return null;
    const host = trimmed.slice(1, endBracket);
    const portStr = trimmed.slice(endBracket + 2);
    const port = portStr ? Number.parseInt(portStr, 10) : 443;
    if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { host, port };
  }
  const lastColon = trimmed.lastIndexOf(":");
  if (lastColon === -1) {
    return { host: trimmed, port: 443 };
  }
  const host = trimmed.slice(0, lastColon);
  const port = Number.parseInt(trimmed.slice(lastColon + 1), 10);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port };
}

function createSingleSocketAgent(sock: net.Socket): http.Agent {
  const agent = new http.Agent({ keepAlive: false });
  (agent as unknown as { createConnection: () => net.Socket }).createConnection = () => sock;
  return agent;
}

class LocalProxyRelayInstance {
  readonly server: http.Server;
  readonly sockets = new Set<net.Socket>();
  activeConnections = 0;
  lastUsedAt = Date.now();
  localPort = 0;
  closed = false;

  constructor(
    readonly key: string,
    public upstreamUrl: string,
    public upstream: ParsedUpstreamProxy,
    private readonly connectTimeoutMs: number,
  ) {
    this.server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    this.server.on("connect", (req, clientSocket, head) => {
      void this.handleConnect(req, clientSocket as net.Socket, head);
    });
    this.server.on("connection", (sock) => {
      this.sockets.add(sock);
      sock.once("close", () => this.sockets.delete(sock));
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.server.removeListener("error", reject);
        const addr = this.server.address();
        if (!addr || typeof addr === "string") {
          reject(new Error("无法获取本地代理中继监听端口"));
          return;
        }
        this.localPort = addr.port;
        this.server.unref();
        resolve();
      });
    });
  }

  get localUrl(): string {
    return `http://127.0.0.1:${this.localPort}`;
  }

  private async handleConnect(req: http.IncomingMessage, clientSocket: net.Socket, head: Buffer): Promise<void> {
    this.lastUsedAt = Date.now();
    this.activeConnections += 1;
    let upstreamSocket: net.Socket | null = null;
    const done = () => {
      this.activeConnections = Math.max(0, this.activeConnections - 1);
    };
    clientSocket.once("close", done);

    try {
      const target = parseConnectAuthority(req.url || "");
      if (!target) {
        clientSocket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
        return;
      }

      upstreamSocket = await openUpstreamTunnel(
        this.upstream,
        target.host,
        target.port,
        this.connectTimeoutMs,
      );

      if (clientSocket.destroyed) {
        upstreamSocket.destroy();
        return;
      }

      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }

      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);

      const teardown = () => {
        if (!clientSocket.destroyed) clientSocket.destroy();
        if (upstreamSocket && !upstreamSocket.destroyed) upstreamSocket.destroy();
      };
      upstreamSocket.once("error", teardown);
      clientSocket.once("error", teardown);
      upstreamSocket.once("close", () => {
        if (!clientSocket.destroyed) clientSocket.end();
      });
      clientSocket.once("close", () => {
        if (upstreamSocket && !upstreamSocket.destroyed) upstreamSocket.end();
      });
    } catch {
      if (!clientSocket.destroyed) {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
      }
      if (upstreamSocket && !upstreamSocket.destroyed) {
        upstreamSocket.destroy();
      }
    }
  }

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    req.pause();
    this.lastUsedAt = Date.now();
    this.activeConnections += 1;
    const finishCount = () => {
      this.activeConnections = Math.max(0, this.activeConnections - 1);
    };
    res.once("close", finishCount);

    let targetUrl: URL;
    try {
      const rawUrl = req.url || "";
      if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
        targetUrl = new URL(rawUrl);
      } else if (req.headers.host) {
        targetUrl = new URL(`http://${req.headers.host}${rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`}`);
      } else {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("Bad Request: missing absolute URL or Host header");
        return;
      }
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      res.end("Bad Request: invalid target URL");
      return;
    }

    const forwardHeaders: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      const lower = k.toLowerCase();
      if (lower === "proxy-connection" || lower === "proxy-authorization") continue;
      forwardHeaders[k] = v;
    }
    forwardHeaders.host = targetUrl.host;

    try {
      if (this.upstream.protocol === "http:" || this.upstream.protocol === "https:") {
        const authHeader = buildBasicProxyAuthHeader(this.upstream);
        if (authHeader) {
          forwardHeaders["proxy-authorization"] = authHeader;
        }
        const upstreamReqOptions: http.RequestOptions = {
          agent: false,
          host: this.upstream.host,
          port: this.upstream.port,
          method: req.method,
          path: targetUrl.toString(),
          headers: forwardHeaders,
          timeout: this.connectTimeoutMs,
        };
        const upstreamReq =
          this.upstream.protocol === "https:"
            ? https.request(upstreamReqOptions)
            : http.request(upstreamReqOptions);

        upstreamReq.once("response", (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        });
        upstreamReq.once("timeout", () => {
          upstreamReq.destroy(new Error("Upstream HTTP proxy timeout"));
        });
        upstreamReq.once("error", () => {
          if (!res.headersSent) {
            res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
            res.end("Bad Gateway: upstream proxy unreachable");
          } else {
            res.destroy();
          }
        });
        if (req.readableEnded) {
          upstreamReq.end();
        } else {
          req.pipe(upstreamReq);
          req.resume();
        }
        return;
      }

      // SOCKS5 / SOCKS5H plain HTTP forwarding: open SOCKS5 tunnel to target host:port and send HTTP/1.1 request over it
      const targetPort = targetUrl.port
        ? Number(targetUrl.port)
        : targetUrl.protocol === "https:"
          ? 443
          : 80;
      const tunnelSock = await openSocks5Tunnel(
        this.upstream,
        targetUrl.hostname.replace(/^\[|\]$/g, ""),
        targetPort,
        this.connectTimeoutMs,
      );

      const upstreamReq = http.request({
        agent: createSingleSocketAgent(tunnelSock),
        method: req.method,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        headers: {
          ...forwardHeaders,
          connection: "close",
        },
        timeout: this.connectTimeoutMs,
      });

      upstreamReq.once("response", (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      });
      upstreamReq.once("timeout", () => {
        upstreamReq.destroy(new Error("Upstream SOCKS5 HTTP timeout"));
      });
      upstreamReq.once("error", () => {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
          res.end("Bad Gateway: upstream SOCKS5 proxy failed");
        } else {
          res.destroy();
        }
      });
      if (req.readableEnded) {
        upstreamReq.end();
      } else {
        req.pipe(upstreamReq);
        req.resume();
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
        res.end("Bad Gateway: upstream proxy failed");
      }
    }
  }

  updateUpstream(nextUrl: string, nextParsed: ParsedUpstreamProxy): void {
    this.upstreamUrl = nextUrl;
    this.upstream = nextParsed;
    this.lastUsedAt = Date.now();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const sock of this.sockets) {
      sock.destroy();
    }
    this.sockets.clear();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }
}

export class LocalProxyRelayManager {
  private readonly relays = new Map<string, LocalProxyRelayInstance>();
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor(private readonly defaultIdleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS) {
    this.cleanupTimer = setInterval(() => {
      void this.reapIdleRelays();
    }, 60_000);
    if (typeof this.cleanupTimer.unref === "function") {
      this.cleanupTimer.unref();
    }
  }

  async ensureRelay(
    key: string,
    upstreamProxyUrl: string,
    options?: { connectTimeoutMs?: number; stablePort?: boolean },
  ): Promise<LocalProxyRelayHandle> {
    const normalizedKey = key.trim();
    if (!normalizedKey) {
      throw new Error("代理中继 key 不能为空");
    }
    const trimmedUrl = upstreamProxyUrl.trim();
    const parsed = parseUpstreamProxyUrl(trimmedUrl);
    const existing = this.relays.get(normalizedKey);
    if (existing && !existing.closed) {
      if (existing.upstreamUrl === trimmedUrl) {
        existing.lastUsedAt = Date.now();
        return this.toHandle(existing);
      }
      // When `stablePort` is enabled (e.g. browser profiles bound to a single UserDataFolder),
      // hot-swap the upstream proxy target in-place while preserving the exact loopback port.
      if (options?.stablePort) {
        existing.updateUpstream(trimmedUrl, parsed);
        return this.toHandle(existing);
      }
    }
    if (existing) {
      this.relays.delete(normalizedKey);
      await existing.close();
    }

    const instance = new LocalProxyRelayInstance(
      normalizedKey,
      trimmedUrl,
      parsed,
      options?.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
    );
    await instance.start();
    this.relays.set(normalizedKey, instance);
    return this.toHandle(instance);
  }

  getRelay(key: string): LocalProxyRelayHandle | null {
    const inst = this.relays.get(key.trim());
    if (!inst || inst.closed) return null;
    return this.toHandle(inst);
  }

  async closeRelay(key: string): Promise<void> {
    const inst = this.relays.get(key.trim());
    if (!inst) return;
    this.relays.delete(key.trim());
    await inst.close();
  }

  async closeAll(): Promise<void> {
    const all = Array.from(this.relays.values());
    this.relays.clear();
    await Promise.all(all.map((inst) => inst.close()));
  }

  private async reapIdleRelays(): Promise<void> {
    const now = Date.now();
    for (const [key, inst] of this.relays.entries()) {
      if (inst.activeConnections === 0 && now - inst.lastUsedAt > this.defaultIdleTimeoutMs) {
        this.relays.delete(key);
        await inst.close();
      }
    }
  }

  private toHandle(inst: LocalProxyRelayInstance): LocalProxyRelayHandle {
    return {
      key: inst.key,
      localUrl: inst.localUrl,
      localPort: inst.localPort,
      maskedUpstream: inst.upstream.maskedTarget,
      activeConnections: inst.activeConnections,
      lastUsedAt: inst.lastUsedAt,
      close: () => this.closeRelay(inst.key),
    };
  }
}

export const localProxyRelayManager = new LocalProxyRelayManager();

export interface HttpGetViaProxyOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  maxBytes?: number;
  rejectUnauthorized?: boolean;
}

export interface HttpGetViaProxyResult {
  status: number;
  body: string;
}

/**
 * Perform an HTTP or HTTPS GET request strictly through a local HTTP proxy relay
 * (e.g. `http://127.0.0.1:<port>`). Never falls back to direct network access.
 */
export async function httpGetViaLocalProxy(
  localProxyUrl: string,
  targetUrl: string,
  options?: HttpGetViaProxyOptions,
): Promise<HttpGetViaProxyResult> {
  const timeoutMs = options?.timeoutMs ?? 6000;
  const maxBytes = options?.maxBytes ?? 64 * 1024;
  const proxyParsed = new URL(localProxyUrl);
  const targetParsed = new URL(targetUrl);
  const proxyHost = proxyParsed.hostname.replace(/^\[|\]$/g, "");
  const proxyPort = Number(proxyParsed.port || 80);

  if (targetParsed.protocol === "http:") {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: proxyHost,
          port: proxyPort,
          method: "GET",
          path: targetParsed.toString(),
          headers: {
            host: targetParsed.host,
            accept: "application/json, text/plain;q=0.9, */*;q=0.1",
            "user-agent": "tedcub-proxy-health-check/1.0",
            connection: "close",
            ...(options?.headers ?? {}),
          },
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          let total = 0;
          res.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total <= maxBytes) chunks.push(chunk);
          });
          res.on("end", () => {
            resolve({
              status: res.statusCode || 0,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          });
        },
      );
      req.once("timeout", () => req.destroy(new Error("代理请求超时")));
      req.once("error", reject);
      req.end();
    });
  }

  if (targetParsed.protocol !== "https:") {
    throw new Error(`不支持的目标协议: ${targetParsed.protocol}`);
  }

  const targetHost = targetParsed.hostname.replace(/^\[|\]$/g, "");
  const targetPort = targetParsed.port ? Number(targetParsed.port) : 443;
  const tunnel = await openHttpConnectTunnel(
    {
      protocol: "http:",
      host: proxyHost,
      port: proxyPort,
      maskedTarget: localProxyUrl,
    },
    targetHost,
    targetPort,
    timeoutMs,
  );

  const tlsSock = tls.connect({
    socket: tunnel,
    servername: net.isIP(targetHost) ? undefined : targetHost,
    rejectUnauthorized: options?.rejectUnauthorized ?? true,
  });

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        agent: createSingleSocketAgent(tlsSock),
        method: "GET",
        path: `${targetParsed.pathname}${targetParsed.search}`,
        headers: {
          host: targetParsed.host,
          accept: "application/json, text/plain;q=0.9, */*;q=0.1",
          "user-agent": "tedcub-proxy-health-check/1.0",
          connection: "close",
          ...(options?.headers ?? {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total <= maxBytes) chunks.push(chunk);
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.once("timeout", () => {
      req.destroy(new Error("代理 HTTPS 请求超时"));
    });
    req.once("error", (err) => {
      tlsSock.destroy();
      reject(err);
    });
    req.end();
  });
}
