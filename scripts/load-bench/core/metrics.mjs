/**
 * Core metrics, latency aggregation, port allocation, RSS sampling & health polling.
 * Zero external dependencies.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";

export async function getFreePort() {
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

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

export function summarizeLatencies(samples) {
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

export function getProcessRssMb(pid) {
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

export async function waitForHealth(baseUrl, timeoutMs = 20_000, healthPath = "/api/health") {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}${healthPath}`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) return await res.json();
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server failed to become healthy within ${timeoutMs}ms: ${lastErr?.message || lastErr}`);
}
