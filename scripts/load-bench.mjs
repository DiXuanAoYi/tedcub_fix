#!/usr/bin/env node
/**
 * Tedcub 零扣费并发压测与核心门禁脚本（零外部依赖）
 *
 * 内置本地 Mock OpenAI 兼容上游（支持 JSON / SSE 流、延迟与故障注入），
 * 在隔离临时数据目录自动拉起 packages/server/dist/server.mjs，验证：
 *   1. In-flight 并发去重 & LRU 缓存命中（N 个并发同键请求 -> Mock LLM 仅 1 次，二波 0 次）
 *   2. 辅助任务独立 trace 记账（kind === "aux_next_steps"）
 *   3. 混合并发负载下的错误率、p50/p95/p99 延迟与 RPS
 *   4. 突发故障注入（Mock 500/429）下的结构化错误处理与恢复能力
 *   5. （可选 / full 模式）Soak 稳压期间的 Node RSS 内存漂移
 *
 * Usage:
 *   node scripts/load-bench.mjs                        # quick 模式（CI / 每次发版默认）
 *   node scripts/load-bench.mjs --mode full            # full 模式（含 Soak 内存漂移采样）
 *   node scripts/load-bench.mjs --soak-sec 30          # 自定义 Soak 时长（秒）
 *   node scripts/load-bench.mjs --json report.json     # 输出 JSON 基线报告
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let mode = "quick";
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--mode" && argv[i + 1]) mode = argv[i + 1];
  }
  const isFull = mode === "full";
  const opts = {
    mode: isFull ? "full" : "quick",
    concurrency: isFull ? 24 : 12,
    durationSec: isFull ? 12 : 4,
    soakSec: isFull ? 20 : 0,
    spikeCount: isFull ? 16 : 8,
    mockDelayMs: 80,
    maxErrorRate: 0.01,
    maxReadP95Ms: isFull ? 1500 : 2000,
    maxNextStepsP95Ms: 6000,
    maxRssGrowthMb: 120,
    timeoutMs: 15_000,
    jsonPath: "",
  };

  const numArg = (flag, val, min = 0) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n < min) {
      throw new Error(`Invalid value for ${flag}: ${val}`);
    }
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) {
      i++;
    } else if (arg === "--concurrency" && argv[i + 1]) {
      opts.concurrency = Math.max(2, Math.floor(numArg(arg, argv[++i], 2)));
    } else if (arg === "--duration-sec" && argv[i + 1]) {
      opts.durationSec = Math.max(1, numArg(arg, argv[++i], 1));
    } else if (arg === "--soak-sec" && argv[i + 1]) {
      opts.soakSec = Math.max(0, numArg(arg, argv[++i], 0));
    } else if (arg === "--spike-count" && argv[i + 1]) {
      opts.spikeCount = Math.max(2, Math.floor(numArg(arg, argv[++i], 2)));
    } else if (arg === "--mock-delay-ms" && argv[i + 1]) {
      opts.mockDelayMs = Math.max(0, numArg(arg, argv[++i], 0));
    } else if (arg === "--max-rss-growth-mb" && argv[i + 1]) {
      opts.maxRssGrowthMb = Math.max(10, numArg(arg, argv[++i], 10));
    } else if (arg === "--max-read-p95-ms" && argv[i + 1]) {
      opts.maxReadP95Ms = Math.max(50, numArg(arg, argv[++i], 50));
    } else if (arg === "--json" && argv[i + 1]) {
      opts.jsonPath = argv[++i];
    }
  }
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

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

function summarizeLatencies(samples) {
  if (!samples.length) {
    return { count: 0, min: 0, avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sum = samples.reduce((a, b) => a + b, 0);
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  return {
    count: samples.length,
    min: Number(min.toFixed(1)),
    avg: Number((sum / samples.length).toFixed(1)),
    p50: percentile(samples, 50),
    p95: percentile(samples, 95),
    p99: percentile(samples, 99),
    max: Number(max.toFixed(1)),
  };
}

function getProcessRssMb(pid) {
  if (!pid || pid <= 0) return null;
  try {
    if (process.platform === "linux") {
      const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
      const m = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
      return m ? Number((Number(m[1]) / 1024).toFixed(1)) : null;
    }
    if (process.platform === "win32") {
      const res = spawnSync(
        "powershell",
        ["-NoProfile", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).WorkingSet64`],
        { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] },
      );
      if (res.status === 0) {
        const bytes = Number(res.stdout.trim());
        if (Number.isFinite(bytes) && bytes > 0) return Number((bytes / (1024 * 1024)).toFixed(1));
      }
      return null;
    }
    const res = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8", timeout: 3000 });
    if (res.status === 0) {
      const kb = Number(res.stdout.trim());
      if (Number.isFinite(kb) && kb > 0) return Number((kb / 1024).toFixed(1));
    }
  } catch {
    return null;
  }
  return null;
}

function startMockOpenAiServer(delayMs) {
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

  const payloadText = JSON.stringify([
    { label: "跑测试", prompt: "运行 npm test 验证相关单测是否全部通过" },
    { label: "查追踪", prompt: "打开诊断接口核对 aux_next_steps 的 token 与耗时" },
    { label: "看差异", prompt: "执行 git diff 复查本轮改动边界与回退逻辑" },
  ]);

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || "").split("?")[0];
    if (req.method === "GET" && (urlPath === "/v1/models" || urlPath === "/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: "mock-fast", object: "model", owned_by: "mock" }] }));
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
      const model = typeof parsed.model === "string" && parsed.model ? parsed.model : "mock-fast";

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

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) return await res.json();
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server failed to become healthy within ${timeoutMs}ms: ${lastErr?.message || lastErr}`);
}

async function postNextSteps(baseUrl, body, timeoutMs) {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/prompt/next-steps`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, ms: performance.now() - t0 };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const serverBundle = path.join(ROOT, "packages", "server", "dist", "server.mjs");
  assert.ok(fs.existsSync(serverBundle), `Missing ${serverBundle}; run npm run build:server first`);

  const mock = await startMockOpenAiServer(opts.mockDelayMs);
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-load-data-"));
  const baseUrl = `http://127.0.0.1:${port}`;
  let serverProc = null;
  let stderrTail = "";

  const report = {
    startedAt: new Date().toISOString(),
    mode: opts.mode,
    config: {
      concurrency: opts.concurrency,
      durationSec: opts.durationSec,
      soakSec: opts.soakSec,
      spikeCount: opts.spikeCount,
      mockDelayMs: opts.mockDelayMs,
    },
    thresholds: {
      maxErrorRate: opts.maxErrorRate,
      maxReadP95Ms: opts.maxReadP95Ms,
      maxNextStepsP95Ms: opts.maxNextStepsP95Ms,
      maxRssGrowthMb: opts.maxRssGrowthMb,
    },
    checks: [],
    metrics: {},
    rssMb: {},
    mockStats: {},
    passed: false,
  };

  const recordCheck = async (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = await fn();
      const ms = Date.now() - t0;
      report.checks.push({ name, status: "PASS", ms, detail: detail || "" });
      console.log(`✔ PASS [${ms}ms] ${name}${detail ? ` — ${detail}` : ""}`);
    } catch (err) {
      const ms = Date.now() - t0;
      const msg = err?.message || String(err);
      report.checks.push({ name, status: "FAIL", ms, detail: msg });
      console.error(`✖ FAIL [${ms}ms] ${name} — ${msg}`);
    }
  };

  console.log(
    `[load-bench] mode=${opts.mode} concurrency=${opts.concurrency} duration=${opts.durationSec}s soak=${opts.soakSec}s mockDelay=${opts.mockDelayMs}ms`,
  );

  try {
    serverProc = spawn(process.execPath, [serverBundle], {
      cwd: ROOT,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        CHAT_SOP_DATA_DIR: dataDir,
        TEDCUB_DATA_DIR: dataDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProc.stderr.on("data", (d) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });

    const health = await waitForHealth(baseUrl, 20_000);
    const serverPid = serverProc.pid;
    report.app = health?.app || null;

    // Register & activate isolated Mock OpenAI-compatible provider
    const createRes = await fetch(`${baseUrl}/api/config/llm/standalone`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: "standalone_mock_bench",
        name: "Mock Bench OpenAI",
        enabled: true,
        apiProtocol: "openai-completions",
        baseUrl: mock.url,
        apiKey: "sk-mock-bench-local",
        defaultModel: "mock-fast",
        models: ["mock-fast"],
      }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    assert.equal(createRes.status, 201, `Failed to register mock provider: ${await createRes.text()}`);

    const activateRes = await fetch(`${baseUrl}/api/config/llm/standalone/standalone_mock_bench/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "mock-fast" }),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
    assert.equal(activateRes.status, 200, `Failed to activate mock provider: ${await activateRes.text()}`);

    report.rssMb.baseline = getProcessRssMb(serverPid);
    console.log(
      `[load-bench] server ready pid=${serverPid} rss=${report.rssMb.baseline ?? "n/a"}MB mock=${mock.url}`,
    );

    const sampleSummary =
      "已完成全部改动并通过定向单测，typecheck 与 build 均退出码 0，同时已完成缓存与并发去重校验，准备进入下一阶段验收。";

    // 1. In-flight dedup + LRU cache hit + aux_next_steps trace
    await recordCheck("1. In-Flight Dedup, LRU Cache & Aux Trace", async () => {
      const beforeWave1 = mock.stats.totalRequests;
      const body = {
        roomId: "bench-room-dedup",
        msgId: "bench-msg-dedup-1",
        summary: sampleSummary,
        userPrompt: "请总结本轮修改并给出下一步建议",
        files: ["scripts/load-bench.mjs", "packages/server/src/routes/prompt-next-steps-routes.ts"],
        isEn: false,
      };
      const wave1 = await Promise.all(
        Array.from({ length: opts.concurrency }, () => postNextSteps(baseUrl, body, opts.timeoutMs)),
      );
      const afterWave1 = mock.stats.totalRequests;
      const wave1Delta = afterWave1 - beforeWave1;

      for (const r of wave1) {
        assert.equal(r.status, 200, `wave1 non-200: ${r.status} ${r.text}`);
        assert.equal(r.json?.ok, true, `wave1 ok!=true: ${r.text}`);
        assert.equal(r.json?.items?.length, 3, `expected 3 suggestions, got ${r.json?.items?.length}`);
      }
      assert.equal(
        wave1Delta,
        1,
        `expected exactly 1 upstream LLM request for ${opts.concurrency} concurrent identical calls, got ${wave1Delta}`,
      );

      const wave2 = await Promise.all(
        Array.from({ length: opts.concurrency }, () => postNextSteps(baseUrl, body, opts.timeoutMs)),
      );
      const afterWave2 = mock.stats.totalRequests;
      const wave2Delta = afterWave2 - afterWave1;
      for (const r of wave2) {
        assert.equal(r.status, 200, `wave2 non-200: ${r.status} ${r.text}`);
        assert.equal(r.json?.cached, true, "wave2 expected cached=true");
      }
      assert.equal(wave2Delta, 0, `expected 0 upstream calls on cached wave2, got ${wave2Delta}`);

      const tracesRes = await fetch(`${baseUrl}/api/diagnostics/traces?limit=20`, {
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      assert.equal(tracesRes.status, 200);
      const tracesJson = await tracesRes.json();
      const auxTraces = (tracesJson?.traces || []).filter((t) => t.kind === "aux_next_steps");
      assert.ok(auxTraces.length >= 1, "expected at least 1 aux_next_steps trace recorded");

      report.metrics.dedup = {
        concurrency: opts.concurrency,
        wave1UpstreamCalls: wave1Delta,
        wave2UpstreamCalls: wave2Delta,
        wave1Latencies: summarizeLatencies(wave1.map((r) => r.ms)),
        wave2Latencies: summarizeLatencies(wave2.map((r) => r.ms)),
        auxTraceCount: auxTraces.length,
      };
      return `wave1=${opts.concurrency}->${wave1Delta} upstream (p95=${report.metrics.dedup.wave1Latencies.p95}ms), wave2=${opts.concurrency}->${wave2Delta} upstream (p95=${report.metrics.dedup.wave2Latencies.p95}ms), auxTraces=${auxTraces.length}`;
    });

    // 2. Mixed sustained concurrent load
    await recordCheck(`2. Mixed Sustained Load (${opts.durationSec}s x ${opts.concurrency})`, async () => {
      const readLatencies = [];
      const nextStepLatencies = [];
      let total = 0;
      let errors = 0;
      const beforeMock = mock.stats.totalRequests;
      const deadline = Date.now() + opts.durationSec * 1000;
      const started = Date.now();
      let seq = 0;

      const worker = async () => {
        while (Date.now() < deadline) {
          const n = seq++;
          const slot = n % 20;
          total++;
          try {
            if (slot < 2) {
              // 10% next-steps against a rotating pool of 10 messages (mixes miss + cache hit)
              const poolId = (Math.floor(n / 20) * 2 + slot) % 10;
              const r = await postNextSteps(
                baseUrl,
                {
                  roomId: "bench-room-load",
                  msgId: `bench-msg-load-${poolId}`,
                  summary: `${sampleSummary} [pool=${poolId}]`,
                  isEn: false,
                },
                opts.timeoutMs,
              );
              nextStepLatencies.push(r.ms);
              if (r.status !== 200 || !r.json?.ok) errors++;
            } else {
              const urlPath =
                slot < 9
                  ? "/api/health"
                  : slot < 14
                    ? "/api/rooms"
                    : slot < 17
                      ? "/api/usage/dashboard?days=30"
                      : "/api/diagnostics/traces?limit=20";
              const t0 = performance.now();
              const res = await fetch(`${baseUrl}${urlPath}`, {
                signal: AbortSignal.timeout(opts.timeoutMs),
              });
              await res.text();
              readLatencies.push(performance.now() - t0);
              if (!res.ok) errors++;
            }
          } catch {
            errors++;
          }
        }
      };

      await Promise.all(Array.from({ length: opts.concurrency }, worker));
      const elapsedSec = Math.max(0.001, (Date.now() - started) / 1000);
      const errorRate = total > 0 ? errors / total : 1;
      const readSummary = summarizeLatencies(readLatencies);
      const nsSummary = summarizeLatencies(nextStepLatencies);
      const rps = Number((total / elapsedSec).toFixed(1));
      const upstreamCalls = mock.stats.totalRequests - beforeMock;

      report.metrics.load = {
        totalRequests: total,
        errors,
        errorRate: Number(errorRate.toFixed(4)),
        elapsedSec: Number(elapsedSec.toFixed(2)),
        rps,
        upstreamCalls,
        read: readSummary,
        nextSteps: nsSummary,
      };
      report.rssMb.afterLoad = getProcessRssMb(serverPid);

      assert.ok(
        errorRate <= opts.maxErrorRate,
        `errorRate ${(errorRate * 100).toFixed(2)}% > ${(opts.maxErrorRate * 100).toFixed(2)}% (${errors}/${total})`,
      );
      assert.ok(
        readSummary.p95 <= opts.maxReadP95Ms,
        `read p95 ${readSummary.p95}ms > ${opts.maxReadP95Ms}ms`,
      );
      if (nsSummary.count > 0) {
        assert.ok(
          nsSummary.p95 <= opts.maxNextStepsP95Ms,
          `next-steps p95 ${nsSummary.p95}ms > ${opts.maxNextStepsP95Ms}ms`,
        );
      }
      return `total=${total} rps=${rps} err=${errors} read.p95=${readSummary.p95}ms ns.p95=${nsSummary.p95}ms upstream=${upstreamCalls}`;
    });

    // 3. Spike & fault injection resilience + clean recovery
    await recordCheck(`3. Spike & Fault Resilience (${opts.spikeCount} burst, 100% fault -> recover)`, async () => {
      mock.stats.faultRate = 1.0;
      mock.stats.faultStatus = 500;
      const faultBurst = await Promise.all(
        Array.from({ length: opts.spikeCount }, (_, idx) =>
          postNextSteps(
            baseUrl,
            {
              roomId: "bench-room-spike",
              msgId: `bench-msg-fault-${Date.now()}-${idx}`,
              summary: `${sampleSummary} [fault=${idx}]`,
              isEn: false,
            },
            opts.timeoutMs,
          ),
        ),
      );
      const nonStructured = faultBurst.filter((r) => r.status < 400 || r.status >= 600 || !r.json || r.json.ok !== false);
      assert.equal(
        nonStructured.length,
        0,
        `expected all faulted calls to return structured 4xx/5xx {ok:false}, got ${nonStructured.length} unexpected`,
      );

      // Recover upstream and verify server health + fresh completion
      mock.stats.faultRate = 0;
      const healthAfter = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      assert.equal(healthAfter.status, 200, "server unhealthy after fault burst");

      const recover = await postNextSteps(
        baseUrl,
        {
          roomId: "bench-room-spike",
          msgId: `bench-msg-recover-${Date.now()}`,
          summary: `${sampleSummary} [recover=true]`,
          isEn: false,
        },
        opts.timeoutMs,
      );
      assert.equal(recover.status, 200, `recovery failed: ${recover.status} ${recover.text}`);
      assert.equal(recover.json?.ok, true, "recovery ok!=true");

      report.metrics.spike = {
        burstCount: opts.spikeCount,
        statuses: faultBurst.reduce((acc, r) => {
          acc[r.status] = (acc[r.status] || 0) + 1;
          return acc;
        }, {}),
        faultLatencies: summarizeLatencies(faultBurst.map((r) => r.ms)),
        recoveryMs: Number(recover.ms.toFixed(1)),
      };
      return `burst=${opts.spikeCount} statuses=${JSON.stringify(report.metrics.spike.statuses)} recover=${report.metrics.spike.recoveryMs}ms`;
    });

    // 4. Optional soak RSS drift test
    if (opts.soakSec > 0) {
      await recordCheck(`4. Soak RSS Stability (${opts.soakSec}s)`, async () => {
        const startRss = getProcessRssMb(serverPid);
        const deadline = Date.now() + opts.soakSec * 1000;
        const samples = [];
        let errors = 0;
        let total = 0;
        let nextSampleAt = Date.now() + Math.max(2000, Math.floor((opts.soakSec * 1000) / 4));
        const soakWorkers = Math.max(4, Math.floor(opts.concurrency / 2));

        const worker = async () => {
          let i = 0;
          while (Date.now() < deadline) {
            total++;
            const pathChoice = i++ % 3 === 0 ? "/api/usage/dashboard?days=30" : i % 2 === 0 ? "/api/rooms" : "/api/health";
            try {
              const res = await fetch(`${baseUrl}${pathChoice}`, {
                signal: AbortSignal.timeout(opts.timeoutMs),
              });
              await res.text();
              if (!res.ok) errors++;
            } catch {
              errors++;
            }
            if (Date.now() >= nextSampleAt) {
              nextSampleAt = Date.now() + Math.max(2000, Math.floor((opts.soakSec * 1000) / 4));
              const rss = getProcessRssMb(serverPid);
              if (rss !== null) samples.push(rss);
            }
          }
        };

        await Promise.all(Array.from({ length: soakWorkers }, worker));
        const endRss = getProcessRssMb(serverPid);
        const growthMb =
          startRss !== null && endRss !== null ? Number((endRss - startRss).toFixed(1)) : null;

        report.rssMb.soakStart = startRss;
        report.rssMb.soakSamples = samples;
        report.rssMb.soakEnd = endRss;
        report.rssMb.soakGrowthMb = growthMb;
        report.metrics.soak = { total, errors, durationSec: opts.soakSec, growthMb };

        assert.equal(errors, 0, `soak encountered ${errors} errors out of ${total}`);
        if (growthMb !== null) {
          assert.ok(
            growthMb <= opts.maxRssGrowthMb,
            `RSS grew by ${growthMb}MB > ${opts.maxRssGrowthMb}MB (${startRss}MB -> ${endRss}MB)`,
          );
        }
        return `reqs=${total} err=${errors} rss=${startRss ?? "n/a"}->${endRss ?? "n/a"}MB (delta=${growthMb ?? "n/a"}MB)`;
      });
    } else {
      report.checks.push({
        name: "4. Soak RSS Stability",
        status: "SKIP",
        ms: 0,
        detail: "use --mode full or --soak-sec N to enable",
      });
      console.log("• SKIP 4. Soak RSS Stability — use --mode full or --soak-sec N to enable");
    }

    report.mockStats = { ...mock.stats };
    report.rssMb.final = getProcessRssMb(serverPid);
  } finally {
    if (serverProc) {
      try {
        serverProc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    await mock.close().catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignore
    }
  }

  const passed = report.checks.filter((c) => c.status === "PASS").length;
  const failed = report.checks.filter((c) => c.status === "FAIL").length;
  const skipped = report.checks.filter((c) => c.status === "SKIP").length;
  report.passed = failed === 0;
  report.finishedAt = new Date().toISOString();

  if (opts.jsonPath) {
    const outPath = path.resolve(opts.jsonPath);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`[load-bench] Report saved to ${outPath}`);
  }

  console.log(
    `\n[load-bench] Summary: ${passed} passed, ${failed} failed, ${skipped} skipped | mockRequests=${report.mockStats.totalRequests ?? 0} maxInFlight=${report.mockStats.maxInFlight ?? 0} rssEnd=${report.rssMb.final ?? "n/a"}MB`,
  );
  if (failed > 0) {
    if (stderrTail.trim()) {
      console.error(`[load-bench] Server stderr tail:\n${stderrTail}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[load-bench] Fatal:", err);
  process.exit(1);
});
