import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  buildIsolatedBrowserArgs,
  buildIsolatedBrowserLoginCommand,
  detectSystemChromiumBinary,
  ensureIsolatedBrowserWrapperScript,
  prepareIsolatedOAuthLoginSession,
} from "./isolated-oauth-browser.js";
import { localProxyRelayManager } from "./local-proxy-relay.js";

test("buildIsolatedBrowserArgs enforces loopback-only proxy, bypasses localhost for OAuth callbacks, and rejects credentials", () => {
  const args = buildIsolatedBrowserArgs({
    profileDir: "/tmp/acct-1/browser-profile",
    localProxyUrl: "http://127.0.0.1:45678",
    lang: "en-US",
    initialUrl: "https://example.com",
  });
  assert.ok(args.includes("--user-data-dir=/tmp/acct-1/browser-profile"));
  assert.ok(args.includes("--proxy-server=http://127.0.0.1:45678"));
  assert.ok(args.includes("--proxy-bypass-list=127.0.0.1;localhost;[::1]"));
  assert.ok(args.includes("--lang=en-US"));
  assert.ok(args.includes("https://example.com"));

  assert.throws(
    () =>
      buildIsolatedBrowserArgs({
        profileDir: "/tmp/p",
        localProxyUrl: "http://user:pass@127.0.0.1:45678",
      }),
    /禁止包含凭据/,
  );

  assert.throws(
    () =>
      buildIsolatedBrowserArgs({
        profileDir: "/tmp/p",
        localProxyUrl: "http://198.51.100.1:8080",
      }),
    /本机回环中继/,
  );
});

test("detectSystemChromiumBinary respects TEDCUB_ISOLATED_BROWSER_BIN override", () => {
  const found = detectSystemChromiumBinary(
    "linux",
    { TEDCUB_ISOLATED_BROWSER_BIN: "/opt/custom-chrome" },
    (p) => p === "/opt/custom-chrome",
  );
  assert.equal(found.found, true);
  assert.equal(found.binaryPath, "/opt/custom-chrome");
});

test("ensureIsolatedBrowserWrapperScript writes executable wrapper for POSIX and Windows", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-iso-browser-"));
  try {
    const posixPath = ensureIsolatedBrowserWrapperScript({
      accountDir: tmpDir,
      browserBin: "/usr/bin/google-chrome",
      profileDir: path.join(tmpDir, "browser-profile"),
      localProxyUrl: "http://127.0.0.1:41234",
      platform: "linux",
    });
    assert.ok(posixPath.endsWith("isolated-browser.sh"));
    const posixBody = fs.readFileSync(posixPath, "utf8");
    assert.ok(posixBody.includes("--proxy-server=http://127.0.0.1:41234"));
    assert.ok(posixBody.includes("--proxy-bypass-list=127.0.0.1;localhost;[::1]"));

    const winPath = ensureIsolatedBrowserWrapperScript({
      accountDir: tmpDir,
      browserBin: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      profileDir: path.join(tmpDir, "browser-profile"),
      localProxyUrl: "http://127.0.0.1:41234",
      platform: "win32",
    });
    assert.ok(winPath.endsWith("isolated-browser.cmd"));
    const winBody = fs.readFileSync(winPath, "utf8");
    assert.ok(winBody.includes("--proxy-server=http://127.0.0.1:41234"));
    assert.ok(winBody.includes('"%~1"'));

    const winCmd = buildIsolatedBrowserLoginCommand("agy login", winPath, "win32");
    assert.ok(winCmd.includes("$env:BROWSER="));
    assert.ok(winCmd.includes("agy login"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("prepareIsolatedOAuthLoginSession fails closed when upstream proxy is unreachable and succeeds when reachable", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-iso-session-"));
  const tcpServer = net.createServer((s) => s.end());
  await new Promise<void>((resolve) => tcpServer.listen(0, "127.0.0.1", () => resolve()));
  const openPort = (tcpServer.address() as net.AddressInfo).port;

  // Reserve a closed port
  const closedServer = net.createServer();
  await new Promise<void>((resolve) => closedServer.listen(0, "127.0.0.1", () => resolve()));
  const closedPort = (closedServer.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => closedServer.close(() => resolve()));

  try {
    await assert.rejects(
      () =>
        prepareIsolatedOAuthLoginSession({
          provider: "claude-code",
          accountId: "acct-fail",
          accountDir: tmpDir,
          proxyUrl: `socks5h://u:p@127.0.0.1:${closedPort}`,
          launchWindow: false,
          browserBinOverride: process.execPath,
        }),
      /Fail-Closed/,
    );

    const session = await prepareIsolatedOAuthLoginSession({
      provider: "claude-code",
      accountId: "acct-ok",
      accountDir: tmpDir,
      proxyUrl: `socks5h://secretuser:secretpass@127.0.0.1:${openPort}`,
      launchWindow: false,
      browserBinOverride: process.execPath,
    });
    assert.ok(session.localProxyUrl?.startsWith("http://127.0.0.1:"));
    assert.ok(!session.args.join(" ").includes("secretpass"));
    assert.ok(fs.existsSync(session.wrapperScriptPath));
    assert.ok(fs.existsSync(session.profileDir));
  } finally {
    await localProxyRelayManager.closeAll();
    await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
