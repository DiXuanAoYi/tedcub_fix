#!/usr/bin/env node
/**
 * Tedcub 1–11 全功能端到端 API + 页面冒烟校验脚本（零外部依赖）
 *
 * Usage:
 *   node scripts/smoke-e2e.mjs                         # 默认校验 http://127.0.0.1:3789（写入测试均带 __smoke_ 前缀并在 finally 清理）
 *   node scripts/smoke-e2e.mjs --base http://host:port # 指定目标服务
 *   node scripts/smoke-e2e.mjs --read-only             # 纯只读巡检，零写入
 *   node scripts/smoke-e2e.mjs --skip-browser          # 跳过无头浏览器页面挂载校验
 *   node scripts/smoke-e2e.mjs --allow-stale           # 允许运行中 backendStale=true
 *   node scripts/smoke-e2e.mjs --spawn                 # 在隔离临时数据目录自动拉起 server.mjs 随机端口执行完再退出
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    base: process.env.TEDCUB_SMOKE_URL || "http://127.0.0.1:3789",
    readOnly: false,
    skipBrowser: false,
    allowStale: false,
    spawnServer: false,
    timeoutMs: 12_000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1]) {
      opts.base = argv[++i].replace(/\/+$/, "");
    } else if (arg === "--read-only") {
      opts.readOnly = true;
    } else if (arg === "--skip-browser") {
      opts.skipBrowser = true;
    } else if (arg === "--allow-stale") {
      opts.allowStale = true;
    } else if (arg === "--spawn") {
      opts.spawnServer = true;
    } else if (arg === "--timeout" && argv[i + 1]) {
      const ms = Number(argv[++i]);
      if (Number.isFinite(ms) && ms >= 1000) opts.timeoutMs = ms;
    }
  }
  opts.base = opts.base.replace(/\/+$/, "");
  return opts;
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server failed to become healthy within ${timeoutMs}ms: ${lastErr?.message || lastErr}`);
}

function findHeadlessBrowser() {
  const envBin = process.env.TEDCUB_SMOKE_BROWSER;
  const candidates =
    process.platform === "win32"
      ? [
          envBin,
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        ]
      : process.platform === "darwin"
        ? [
            envBin,
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : [envBin, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) return bin;
  }
  return null;
}

async function runHeadlessDomCheck(baseUrl, timeoutMs = 15_000) {
  const browserPath = findHeadlessBrowser();
  if (!browserPath) {
    return { skipped: true, reason: "No Chrome/Edge binary detected" };
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-smoke-browser-"));
  let proc = null;
  let ws = null;
  try {
    proc = spawn(
      browserPath,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-sync",
        "--disable-extensions",
        `--user-data-dir=${userDataDir}`,
        "--remote-debugging-port=0",
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    const wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for DevTools endpoint")), 8000);
      let buf = "";
      const onData = (chunk) => {
        buf += chunk.toString("utf8");
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      proc.stderr.on("data", onData);
      proc.stdout.on("data", onData);
      proc.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early with code ${code}`));
      });
    });

    const parsed = new URL(wsUrl);
    const listRes = await fetch(`http://${parsed.host}/json/list`, { signal: AbortSignal.timeout(4000) });
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl, "Missing CDP page target");

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket open timeout")), 5000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    let seq = 1;
    const pending = new Map();
    const exceptions = [];
    const consoleErrors = [];
    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const details = msg.params?.exceptionDetails;
        const text =
          details?.exception?.description ||
          details?.text ||
          "Uncaught runtime exception";
        exceptions.push(String(text).slice(0, 300));
      } else if (msg.method === "Console.messageAdded") {
        const entry = msg.params?.message;
        if (entry?.level === "error") {
          consoleErrors.push(String(entry.text || "").slice(0, 240));
        }
      }
    });

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (res) => {
            clearTimeout(timer);
            resolve(res);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Console.enable");
    await send("Page.navigate", { url: `${baseUrl}/` });

    const deadline = Date.now() + timeoutMs;
    let mounted = false;
    let snapshot = null;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 350));
      const evalRes = await send("Runtime.evaluate", {
        expression: `(() => {
          const root = document.getElementById("root");
          return {
            readyState: document.readyState,
            title: document.title,
            rootChildren: root ? root.childElementCount : 0,
            rootHtmlLen: root ? root.innerHTML.length : 0,
            bodyTextLen: document.body ? (document.body.innerText || "").trim().length : 0
          };
        })()`,
        returnByValue: true,
      });
      snapshot = evalRes?.result?.value || null;
      if (snapshot && snapshot.rootChildren > 0 && snapshot.rootHtmlLen > 50) {
        mounted = true;
        if (snapshot.bodyTextLen > 0) break;
      }
    }

    assert.equal(mounted, true, `React #root did not mount within ${timeoutMs}ms (last=${JSON.stringify(snapshot)})`);
    assert.equal(exceptions.length, 0, `Uncaught page exceptions: ${exceptions.join(" | ")}`);
    const fatalConsole = consoleErrors.filter(
      (msg) => !/favicon|ERR_CONNECTION_REFUSED.*(9router|8787|11434)|ResizeObserver loop/i.test(msg),
    );
    return {
      skipped: false,
      browser: path.basename(browserPath),
      snapshot,
      consoleWarningsIgnored: consoleErrors.length - fatalConsole.length,
      fatalConsoleErrors: fatalConsole,
    };
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    try {
      proc?.kill("SIGKILL");
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 150));
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "package.json"), "utf8").replace(/^\uFEFF/, ""),
  );

  let spawnedProc = null;
  let spawnedDataDir = null;
  let baseUrl = opts.base;

  if (opts.spawnServer) {
    const serverBundle = path.join(ROOT, "packages", "server", "dist", "server.mjs");
    assert.ok(fs.existsSync(serverBundle), `Missing ${serverBundle}; run npm run build:server first`);
    const port = await getFreePort();
    spawnedDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-smoke-data-"));
    baseUrl = `http://127.0.0.1:${port}`;
    spawnedProc = spawn(process.execPath, [serverBundle], {
      cwd: ROOT,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        CHAT_SOP_DATA_DIR: spawnedDataDir,
        TEDCUB_DATA_DIR: spawnedDataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderrTail = "";
    spawnedProc.stderr.on("data", (d) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });
    try {
      await waitForHealth(baseUrl, 20_000);
    } catch (err) {
      throw new Error(`${err.message}\n${stderrTail}`);
    }
  }

  const results = [];
  const cleanup = [];
  const stamp = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const req = async (urlPath, init = {}) => {
    const url = urlPath.startsWith("http") ? urlPath : `${baseUrl}${urlPath}`;
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { res, text, json };
  };

  const check = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      results.push({ name, status: "PASS", ms, detail: detail || "" });
      console.log(`✔ PASS [${ms}ms] ${name}${detail ? ` — ${detail}` : ""}`);
    } catch (err) {
      const ms = Date.now() - t0;
      results.push({ name, status: "FAIL", ms, detail: err?.message || String(err) });
      console.error(`✖ FAIL [${ms}ms] ${name} — ${err?.message || err}`);
    }
  };

  console.log(
    `[smoke-e2e] Target=${baseUrl} mode=${opts.readOnly ? "read-only" : "full-crud-cleanup"} browser=${opts.skipBrowser ? "skip" : "auto"} spawn=${opts.spawnServer}`,
  );

  try {
    // 0. Health & version alignment
    await check("0. Health & Version Gate", async () => {
      const { res, json } = await req("/api/health");
      assert.equal(res.status, 200);
      assert.equal(json?.ok, true);
      assert.equal(json?.app?.version, pkg.version, `version mismatch: ${json?.app?.version} != ${pkg.version}`);
      assert.equal(json?.app?.build, pkg.tedcubBuild, `build mismatch: ${json?.app?.build} != ${pkg.tedcubBuild}`);
      if (!opts.allowStale && !opts.spawnServer) {
        assert.equal(json?.runtime?.backendStale, false, "backendStale is true — restart Tedcub to load latest build");
      }
      return `${json.app.displayVersion} pid=${json.runtime?.pid} light=${json.runtime?.trafficLight?.light}`;
    });

    // 1. Archive / export & rooms ETag
    await check("1. Archive Stats, Export & Room ETag", async () => {
      const stats = await req("/api/archive/stats");
      assert.equal(stats.res.status, 200);
      const deleted = await req("/api/archive/deleted");
      assert.equal(deleted.res.status, 200);
      const exp = await req("/api/archive/export");
      assert.equal(exp.res.status, 200);
      assert.ok(exp.json && typeof exp.json === "object", "archive export must return JSON object");
      const rooms = await req("/api/rooms");
      assert.equal(rooms.res.status, 200);
      const list = Array.isArray(rooms.json?.rooms) ? rooms.json.rooms : [];
      if (list.length > 0) {
        const single = await req(`/api/rooms/${encodeURIComponent(list[0].id)}`);
        assert.equal(single.res.status, 200);
        assert.ok(single.res.headers.get("etag"), "GET /api/rooms/:id must return ETag header");
      }
      return `rooms=${list.length}`;
    });

    // 2. Settings backup & encrypted vault
    await check("2. Settings Backup & Encrypted Vault", async () => {
      const bk = await req("/api/settings/backup");
      assert.equal(bk.res.status, 200);
      const enc = await req("/api/settings/backup/export-encrypted", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ passphrase: `smoke-pass-${stamp}`, includeSecrets: false }),
      });
      assert.equal(enc.res.status, 200);
      assert.equal(enc.json?.ok, true);
      assert.ok(enc.json?.envelope?.ciphertext, "encrypted envelope missing ciphertext");
      return `schema=${enc.json?.envelope?.format || enc.json?.envelope?.version || "ok"}`;
    });

    // 3. Mission Control snapshot
    await check("3. Mission Control Snapshot", async () => {
      const mc = await req("/api/mission-control/snapshot");
      assert.equal(mc.res.status, 200);
      assert.ok(mc.json && typeof mc.json === "object");
      assert.ok(mc.json.trafficLight?.light, "missing trafficLight.light");
      return `light=${mc.json.trafficLight.light} cores=${mc.json.trafficLight?.host?.cpuCores ?? "?"}`;
    });

    // 4. Fork & A/B compare routes
    await check("4. Fork & A/B Compare Route Contracts", async () => {
      const fork = await req(`/api/rooms/__smoke_missing_${stamp}__/fork`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messageId: `__smoke_msg_${stamp}` }),
      });
      assert.equal(fork.res.status, 404, `expected 404 on missing room fork, got ${fork.res.status}`);
      const cmp = await req(`/api/rooms/__smoke_missing_${stamp}__/compare`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "ping", targets: [] }),
      });
      assert.ok([400, 404].includes(cmp.res.status), `unexpected compare status: ${cmp.res.status}`);
      return `fork=${fork.res.status} compare=${cmp.res.status}`;
    });

    // 5. Builtin browser bridge & web search settings
    await check("5. Builtin Browser Bridge & Web Search", async () => {
      const st = await req("/api/builtin-browser/status");
      assert.equal(st.res.status, 200);
      const aud = await req("/api/builtin-browser/audit");
      assert.equal(aud.res.status, 200);
      const ws = await req("/api/settings/web-search");
      assert.equal(ws.res.status, 200);
      return "status+audit+web-search ok";
    });

    // 6. Templates library + ETag optimistic concurrency
    await check("6. Templates Library & ETag 409/200 Gate", async () => {
      const list = await req("/api/templates");
      assert.equal(list.res.status, 200);
      assert.ok(Array.isArray(list.json?.templates));
      if (opts.readOnly) return `templates=${list.json.templates.length} (read-only)`;

      const create = await req("/api/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: `__smoke_tpl_${stamp}`,
          description: "Smoke test template",
          kind: "direct",
          personas: [{ name: "SmokeTester", role: "QA" }],
        }),
      });
      assert.equal(create.res.status, 201, create.text);
      const tplId = create.json?.template?.id;
      assert.ok(tplId, "missing created template id");
      cleanup.push(async () => {
        await req(`/api/templates/${encodeURIComponent(tplId)}`, { method: "DELETE" });
      });

      const getRes = await req(`/api/templates/${encodeURIComponent(tplId)}`);
      assert.equal(getRes.res.status, 200);
      const etag1 = getRes.res.headers.get("etag");
      assert.ok(etag1, "GET /api/templates/:id missing ETag");

      const conflict = await req(`/api/templates/${encodeURIComponent(tplId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": '"v1-000000000000"' },
        body: JSON.stringify({ description: "should fail" }),
      });
      assert.equal(conflict.res.status, 409, `expected 409 on stale ETag, got ${conflict.res.status}`);
      assert.equal(conflict.json?.code, "CONFLICT_PRECONDITION_FAILED");

      const okPut = await req(`/api/templates/${encodeURIComponent(tplId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": etag1 },
        body: JSON.stringify({ description: "updated cleanly" }),
      });
      assert.equal(okPut.res.status, 200, okPut.text);
      const etag2 = okPut.res.headers.get("etag");
      assert.ok(etag2, "PUT /api/templates/:id missing ETag");
      return `templates=${list.json.templates.length} crud+409+200 ok`;
    });

    // 7. Webhooks, lifecycle hooks & audit log
    await check("7. Webhooks, Lifecycle Hooks & Audit Log", async () => {
      const aud = await req("/api/audit-logs");
      assert.equal(aud.res.status, 200);
      const wh = await req("/api/webhooks");
      assert.equal(wh.res.status, 200);
      const hk = await req("/api/hooks");
      assert.equal(hk.res.status, 200);
      return `audit=${aud.json?.entries?.length ?? aud.json?.logs?.length ?? 0} webhooks=${wh.json?.webhooks?.length ?? 0} hooks=${hk.json?.hooks?.length ?? 0}`;
    });

    // 8. Local Plugin Manifest v1
    await check("8. Local Plugin Manifest v1 & Validator", async () => {
      const list = await req("/api/local-plugins");
      assert.equal(list.res.status, 200);
      const schema = await req("/api/local-plugins/manifest-schema");
      assert.equal(schema.res.status, 200);
      const validCheck = await req("/api/local-plugins/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          manifest: {
            schemaVersion: "1.0",
            id: `smoke-plugin-${stamp}`,
            name: "Smoke Plugin",
            version: "0.1.0",
            description: "Validation smoke check",
          },
        }),
      });
      assert.ok([200, 400].includes(validCheck.res.status));
      const badCheck = await req("/api/local-plugins/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ manifest: { invalid: true } }),
      });
      assert.equal(badCheck.res.status, 400, "invalid manifest must return 400");
      return `plugins=${list.json?.plugins?.length ?? 0} schema+validator ok`;
    });

    // 9. Scoped OpenAPI v1 Gateway (401 / 200 / 403)
    await check("9. Scoped OpenAPI v1 Spec & Key RBAC", async () => {
      const spec = await req("/api/openapi/spec");
      assert.equal(spec.res.status, 200);
      assert.equal(spec.json?.openapi, "3.1.0");
      const v1Spec = await req("/api/v1/openapi.json");
      assert.equal(v1Spec.res.status, 200);
      const keys = await req("/api/openapi/keys");
      assert.equal(keys.res.status, 200);
      const unauth = await req("/api/v1/rooms");
      assert.equal(unauth.res.status, 401, "unauthenticated /api/v1/rooms must return 401");
      if (opts.readOnly) return `openapi=${spec.json.openapi} 401-gate ok (read-only)`;

      const createKey = await req("/api/openapi/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: `__smoke_key_${stamp}`,
          scopes: ["rooms:read"],
        }),
      });
      assert.equal(createKey.res.status, 201, createKey.text);
      const keyId = createKey.json?.key?.id;
      const secret = createKey.json?.token || createKey.json?.secret;
      assert.ok(keyId && secret, "missing created API key id/secret");
      cleanup.push(async () => {
        await req(`/api/openapi/keys/${encodeURIComponent(keyId)}`, { method: "DELETE" });
      });

      const authHeaders = { authorization: `Bearer ${secret}` };
      const meta = await req("/api/v1/meta", { headers: authHeaders });
      assert.equal(meta.res.status, 200);
      const v1Rooms = await req("/api/v1/rooms", { headers: authHeaders });
      assert.equal(v1Rooms.res.status, 200);
      const denied = await req("/api/v1/audit-logs", { headers: authHeaders });
      assert.equal(denied.res.status, 403, `expected 403 for missing audit:read scope, got ${denied.res.status}`);
      return `openapi=${spec.json.openapi} 401/200/403 ok`;
    });

    // 10. Workflow Studio, Replay & ETag 409/200
    await check("10. Workflow Studio, Replay & ETag Gate", async () => {
      const list = await req("/api/workflows");
      assert.equal(list.res.status, 200);
      const workflows = list.json?.workflows || [];
      assert.ok(workflows.length >= 1, "expected builtin workflows");
      const replay = await req("/api/workflows/builtin_wf_feature_delivery/replay");
      assert.equal(replay.res.status, 200);
      const report = replay.json?.report || replay.json;
      assert.ok(report?.summary && Array.isArray(report?.nodeStats), "replay payload missing report.summary/nodeStats");

      const val = await req("/api/workflows/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nodes: [], edges: [] }),
      });
      assert.ok([200, 400].includes(val.res.status));
      if (opts.readOnly) return `workflows=${workflows.length} replay=200 (read-only)`;

      const created = await req("/api/workflows", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: `__smoke_wf_${stamp}`,
          description: "Smoke test workflow",
          nodes: [
            { id: "n1", type: "start", label: "Start", x: 0, y: 0 },
            { id: "n2", type: "agent", label: "Worker", personaName: "QA", x: 240, y: 0 },
          ],
          edges: [{ id: "e1", from: "n1", to: "n2", label: "next" }],
        }),
      });
      assert.equal(created.res.status, 201, created.text);
      const wfId = created.json?.workflow?.id;
      assert.ok(wfId, "missing created workflow id");
      cleanup.push(async () => {
        await req(`/api/workflows/${encodeURIComponent(wfId)}`, { method: "DELETE" });
      });

      const getWf = await req(`/api/workflows/${encodeURIComponent(wfId)}`);
      assert.equal(getWf.res.status, 200);
      const etag1 = getWf.res.headers.get("etag");
      assert.ok(etag1, "GET /api/workflows/:id missing ETag");

      const conflict = await req(`/api/workflows/${encodeURIComponent(wfId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": '"v1-000000000000"' },
        body: JSON.stringify({ description: "stale write" }),
      });
      assert.equal(conflict.res.status, 409, `expected 409 on stale workflow ETag, got ${conflict.res.status}`);

      const okPut = await req(`/api/workflows/${encodeURIComponent(wfId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": etag1 },
        body: JSON.stringify({ description: "updated cleanly" }),
      });
      assert.equal(okPut.res.status, 200, okPut.text);
      return `workflows=${workflows.length} replay=200 crud+409+200 ok`;
    });

    // 11. Usage Dashboard, Alerts ETag 409, Diagnostics, Schedules, Trails, LAN
    await check("11. Usage Alerts, Diagnostics & Runtime APIs", async () => {
      const dash = await req("/api/usage/dashboard?days=30");
      assert.equal(dash.res.status, 200);
      assert.ok(Array.isArray(dash.json?.alerts), "dashboard missing alerts array");
      assert.ok(dash.json?.alertConfig, "dashboard missing alertConfig");

      const alerts = await req("/api/usage/alerts");
      assert.equal(alerts.res.status, 200);
      const alertsEtag = alerts.res.headers.get("etag");
      assert.ok(alertsEtag, "GET /api/usage/alerts missing ETag");

      // Safe non-mutating ETag conflict probe
      const staleAlertPut = await req("/api/usage/alerts", {
        method: "PUT",
        headers: { "content-type": "application/json", "if-match": '"v1-000000000000"' },
        body: JSON.stringify({ dailyCostUsd: 1234 }),
      });
      assert.equal(staleAlertPut.res.status, 409, `expected 409 on stale alerts ETag, got ${staleAlertPut.res.status}`);

      const traces = await req("/api/diagnostics/traces");
      assert.equal(traces.res.status, 200);
      const procs = await req("/api/diagnostics/processes");
      assert.equal(procs.res.status, 200);
      const sched = await req("/api/schedules");
      assert.equal(sched.res.status, 200);
      const trails = await req("/api/trails");
      assert.equal(trails.res.status, 200);
      const hot = await req("/api/hot-context");
      assert.equal(hot.res.status, 200);
      const lan = await req("/api/lan/status");
      assert.equal(lan.res.status, 200);
      return `alerts=${dash.json.alerts.length} etag409=ok`;
    });

    // 12. Web UI HTML & Static Assets Integrity
    await check("12. Web UI HTML & Static Asset Bundles", async () => {
      const root = await req("/");
      assert.equal(root.res.status, 200);
      assert.ok(root.text.includes('id="root"'), "index.html missing #root");
      const assetUrls = [];
      for (const m of root.text.matchAll(/<script[^>]+src="([^"]+)"/g)) assetUrls.push({ url: m[1], type: "js" });
      for (const m of root.text.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)) assetUrls.push({ url: m[1], type: "css" });
      assert.ok(assetUrls.length >= 2, `expected JS+CSS assets in index.html, found ${assetUrls.length}`);

      for (const asset of assetUrls) {
        const res = await fetch(`${baseUrl}${asset.url}`, { signal: AbortSignal.timeout(opts.timeoutMs) });
        assert.equal(res.status, 200, `asset ${asset.url} returned ${res.status}`);
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (asset.type === "js") {
          assert.ok(ct.includes("javascript"), `asset ${asset.url} unexpected content-type: ${ct}`);
        } else {
          assert.ok(ct.includes("css"), `asset ${asset.url} unexpected content-type: ${ct}`);
        }
        const buf = await res.arrayBuffer();
        assert.ok(buf.byteLength > 100, `asset ${asset.url} unexpectedly tiny (${buf.byteLength}B)`);
      }

      const logo = await req("/tedcub-logo.svg");
      assert.equal(logo.res.status, 200);
      const manifest = await req("/manifest.webmanifest");
      assert.equal(manifest.res.status, 200);
      return `${assetUrls.length} bundles + logo + manifest ok`;
    });

    // 13. Headless Browser React Mount Check
    if (opts.skipBrowser) {
      results.push({ name: "13. Headless Browser Mount", status: "SKIP", ms: 0, detail: "--skip-browser" });
      console.log("• SKIP 13. Headless Browser Mount — --skip-browser");
    } else {
      const t0 = Date.now();
      try {
        const res = await runHeadlessDomCheck(baseUrl, 15_000);
        const ms = Date.now() - t0;
        if (res.skipped) {
          results.push({ name: "13. Headless Browser Mount", status: "SKIP", ms, detail: res.reason });
          console.log(`• SKIP [${ms}ms] 13. Headless Browser Mount — ${res.reason}`);
        } else {
          assert.equal(
            res.fatalConsoleErrors.length,
            0,
            `fatal console errors: ${res.fatalConsoleErrors.join(" | ")}`,
          );
          const detail = `${res.browser} rootChildren=${res.snapshot.rootChildren} htmlLen=${res.snapshot.rootHtmlLen} textLen=${res.snapshot.bodyTextLen}`;
          results.push({ name: "13. Headless Browser Mount", status: "PASS", ms, detail });
          console.log(`✔ PASS [${ms}ms] 13. Headless Browser Mount — ${detail}`);
        }
      } catch (err) {
        const ms = Date.now() - t0;
        results.push({ name: "13. Headless Browser Mount", status: "FAIL", ms, detail: err?.message || String(err) });
        console.error(`✖ FAIL [${ms}ms] 13. Headless Browser Mount — ${err?.message || err}`);
      }
    }
  } finally {
    for (const fn of cleanup.reverse()) {
      try {
        await fn();
      } catch {
        // best-effort cleanup
      }
    }
    if (spawnedProc) {
      try {
        spawnedProc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    if (spawnedDataDir) {
      await new Promise((r) => setTimeout(r, 150));
      try {
        fs.rmSync(spawnedDataDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const skipped = results.filter((r) => r.status === "SKIP").length;
  console.log(`\n[smoke-e2e] Summary: ${passed} passed, ${failed} failed, ${skipped} skipped (${results.length} checks)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[smoke-e2e] Fatal:", err);
  process.exit(1);
});
