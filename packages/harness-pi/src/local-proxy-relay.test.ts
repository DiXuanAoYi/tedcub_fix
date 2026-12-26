import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import {
  LocalProxyRelayManager,
  httpGetViaLocalProxy,
  parseUpstreamProxyUrl,
} from "./local-proxy-relay.js";

function listenServer(server: http.Server | net.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to get address"));
        return;
      }
      resolve(addr.port);
    });
  });
}

function closeServer(server: http.Server | net.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

/**
 * Minimal in-process RFC 1928 + RFC 1929 SOCKS5 server for testing.
 */
function createMockSocks5Server(expectedUser: string, expectedPass: string) {
  const seenTargets: Array<{ atyp: number; host: string; port: number }> = [];
  const server = net.createServer((client) => {
    let stage: "greeting" | "auth" | "request" | "relay" = "greeting";
    let buf = Buffer.alloc(0);

    const processBuf = () => {
      if (stage === "greeting") {
        if (buf.length < 2) return;
        const nmethods = buf[1];
        if (buf.length < 2 + nmethods) return;
        const methods = buf.subarray(2, 2 + nmethods);
        buf = buf.subarray(2 + nmethods);
        if (methods.includes(0x02)) {
          stage = "auth";
          client.write(Buffer.from([0x05, 0x02]));
        } else {
          client.write(Buffer.from([0x05, 0xff]));
          client.end();
          return;
        }
      }
      if (stage === "auth") {
        if (buf.length < 2) return;
        const ulen = buf[1];
        if (buf.length < 2 + ulen + 1) return;
        const user = buf.subarray(2, 2 + ulen).toString("utf8");
        const plen = buf[2 + ulen];
        if (buf.length < 2 + ulen + 1 + plen) return;
        const pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString("utf8");
        buf = buf.subarray(3 + ulen + plen);
        if (user === expectedUser && pass === expectedPass) {
          stage = "request";
          client.write(Buffer.from([0x01, 0x00]));
        } else {
          client.write(Buffer.from([0x01, 0x01]));
          client.end();
          return;
        }
      }
      if (stage === "request") {
        if (buf.length < 4) return;
        const atyp = buf[3];
        let host = "";
        let offset = 4;
        if (atyp === 0x01) {
          if (buf.length < 4 + 4 + 2) return;
          host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
          offset = 8;
        } else if (atyp === 0x03) {
          if (buf.length < 5) return;
          const dlen = buf[4];
          if (buf.length < 5 + dlen + 2) return;
          host = buf.subarray(5, 5 + dlen).toString("utf8");
          offset = 5 + dlen;
        } else {
          client.write(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.end();
          return;
        }
        const port = buf.readUInt16BE(offset);
        const rest = buf.subarray(offset + 2);
        buf = Buffer.alloc(0);
        seenTargets.push({ atyp, host, port });

        const connectHost = host === "mock.local" ? "127.0.0.1" : host;
        const target = net.createConnection({ host: connectHost, port }, () => {
          stage = "relay";
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (rest.length > 0) target.write(rest);
          client.pipe(target);
          target.pipe(client);
        });
        target.once("error", () => {
          client.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.end();
        });
        client.once("error", () => target.destroy());
      }
    };

    client.on("data", (chunk) => {
      if (stage === "relay") return;
      const chunkBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      buf = Buffer.concat([buf, chunkBuf]);
      processBuf();
    });
  });
  return { server, seenTargets };
}

test("parseUpstreamProxyUrl parses and masks credentials and rejects unsupported schemes", () => {
  const parsed = parseUpstreamProxyUrl("socks5h://alice:s3cr3t@proxy.example.com:1080");
  assert.equal(parsed.protocol, "socks5h:");
  assert.equal(parsed.host, "proxy.example.com");
  assert.equal(parsed.port, 1080);
  assert.equal(parsed.username, "alice");
  assert.equal(parsed.password, "s3cr3t");
  assert.ok(!parsed.maskedTarget.includes("s3cr3t"));
  assert.ok(!parsed.maskedTarget.includes("alice"));

  assert.throws(() => parseUpstreamProxyUrl("ftp://proxy.example.com:21"), /不支持的代理协议/);
  assert.throws(() => parseUpstreamProxyUrl(""), /不能为空/);
});

test("LocalProxyRelay forwards HTTP requests through authenticated upstream HTTP proxy without credential leaks", async () => {
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  const targetPort = await listenServer(targetServer);

  let receivedProxyAuth = "";
  const upstreamProxy = http.createServer((req, res) => {
    receivedProxyAuth = String(req.headers["proxy-authorization"] || "");
    const targetUrl = new URL(req.url || "");
    const fwd = http.request(
      {
        host: "127.0.0.1",
        port: Number(targetUrl.port),
        path: targetUrl.pathname + targetUrl.search,
        method: req.method,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 200, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    req.pipe(fwd);
  });
  const upstreamPort = await listenServer(upstreamProxy);
  const mgr = new LocalProxyRelayManager();

  try {
    const handle = await mgr.ensureRelay(
      "acct-http",
      `http://proxyuser:supersecret@127.0.0.1:${upstreamPort}`,
    );
    assert.match(handle.localUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(!handle.localUrl.includes("supersecret"));
    assert.ok(!handle.maskedUpstream.includes("supersecret"));

    const resp = await httpGetViaLocalProxy(handle.localUrl, `http://127.0.0.1:${targetPort}/ping`);
    assert.equal(resp.status, 200);
    assert.deepEqual(JSON.parse(resp.body), { ok: true, path: "/ping" });
    assert.equal(
      receivedProxyAuth,
      `Basic ${Buffer.from("proxyuser:supersecret", "utf8").toString("base64")}`,
    );
  } finally {
    await mgr.closeAll();
    await closeServer(upstreamProxy);
    await closeServer(targetServer);
  }
});

test("LocalProxyRelay relays HTTP and CONNECT traffic through authenticated SOCKS5H proxy with ATYP=0x03", async () => {
  const targetServer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ via: "socks5h", url: req.url }));
  });
  const targetPort = await listenServer(targetServer);

  const { server: socksServer, seenTargets } = createMockSocks5Server("u1", "p1");
  const socksPort = await listenServer(socksServer);
  const mgr = new LocalProxyRelayManager();

  try {
    const handle = await mgr.ensureRelay("acct-socks", `socks5h://u1:p1@127.0.0.1:${socksPort}`);
    const resp = await httpGetViaLocalProxy(handle.localUrl, `http://mock.local:${targetPort}/hello`);
    assert.equal(resp.status, 200);
    assert.deepEqual(JSON.parse(resp.body), { via: "socks5h", url: "/hello" });
    assert.ok(seenTargets.length >= 1);
    assert.deepEqual(seenTargets[0], { atyp: 0x03, host: "mock.local", port: targetPort });

    // Also test HTTP CONNECT tunneling through the relay -> SOCKS5H -> echo TCP server
    const echoServer = net.createServer((s) => s.pipe(s));
    const echoPort = await listenServer(echoServer);
    try {
      const echoed = await new Promise<string>((resolve, reject) => {
        const sock = net.createConnection({ host: "127.0.0.1", port: handle.localPort }, () => {
          sock.write(`CONNECT mock.local:${echoPort} HTTP/1.1\r\nHost: mock.local:${echoPort}\r\n\r\n`);
        });
        let stage: "headers" | "body" = "headers";
        let buf = "";
        sock.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (stage === "headers" && buf.includes("\r\n\r\n")) {
            assert.ok(buf.startsWith("HTTP/1.1 200"));
            stage = "body";
            buf = "";
            sock.write("PING-TUNNEL");
          } else if (stage === "body" && buf.includes("PING-TUNNEL")) {
            sock.destroy();
            resolve(buf);
          }
        });
        sock.once("error", reject);
      });
      assert.equal(echoed, "PING-TUNNEL");
    } finally {
      await closeServer(echoServer);
    }
  } finally {
    await mgr.closeAll();
    await closeServer(socksServer);
    await closeServer(targetServer);
  }
});

test("LocalProxyRelay fails closed with 502 when upstream SOCKS5 auth fails", async () => {
  const { server: socksServer } = createMockSocks5Server("right-user", "right-pass");
  const socksPort = await listenServer(socksServer);
  const mgr = new LocalProxyRelayManager();

  try {
    const handle = await mgr.ensureRelay(
      "acct-bad-auth",
      `socks5h://wrong-user:wrong-pass@127.0.0.1:${socksPort}`,
    );
    const resp = await httpGetViaLocalProxy(handle.localUrl, "http://mock.local:80/test");
    assert.equal(resp.status, 502);
    assert.ok(!resp.body.includes("wrong-pass"));
  } finally {
    await mgr.closeAll();
    await closeServer(socksServer);
  }
});

test("LocalProxyRelayManager reuses relay for same URL and replaces when URL changes", async () => {
  const mgr = new LocalProxyRelayManager();
  try {
    const h1 = await mgr.ensureRelay("acct-1", "http://127.0.0.1:18080");
    const h2 = await mgr.ensureRelay("acct-1", "http://127.0.0.1:18080");
    assert.equal(h2.localPort, h1.localPort);

    const h3 = await mgr.ensureRelay("acct-1", "http://127.0.0.1:18081");
    assert.notEqual(h3.localPort, h1.localPort);
  } finally {
    await mgr.closeAll();
  }
});
