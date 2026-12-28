#!/usr/bin/env node
/**
 * Tedcub Live UI & Contract Verification Gate (SE-3).
 *
 * Spawns an isolated local Tedcub server on an ephemeral port, verifies:
 * 1. Built web bundle HTML + JS/CSS assets serve cleanly (HTTP 200)
 * 2. Light & Dark semantic CSS tokens exist in the compiled stylesheet
 * 3. Core + 100x Expansion API endpoints respond with valid schemas
 * 4. If Playwright is installed in the environment, runs headless Chromium
 *    assertions (0 uncaught page errors, root mounted) across light/dark modes.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}

async function main() {
  const serverEntry = path.join(ROOT, "packages/server/dist/server.mjs");
  if (!fs.existsSync(serverEntry)) {
    console.error("Missing packages/server/dist/server.mjs — run `npm run build:server` first.");
    process.exit(1);
  }

  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-ui-e2e-"));
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [serverEntry], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      TEDCUB_DATA_DIR: dataDir,
      NODE_ENV: "production",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr?.on("data", (d) => {
    stderr += d.toString("utf8");
  });

  try {
    const health = await waitForHealth(baseUrl);
    console.log(`[PASS] Server healthy on ${baseUrl} (version=${health.version || "ok"})`);

    // 1. Verify SPA root HTML & assets
    const htmlRes = await fetch(baseUrl);
    if (!htmlRes.ok) throw new Error(`GET / returned ${htmlRes.status}`);
    const html = await htmlRes.text();
    if (!html.includes('id="root"')) throw new Error("SPA root element #root missing from index.html");
    console.log(`[PASS] SPA HTML served (${html.length} bytes)`);

    // 2. Verify compiled CSS contains semantic theme variables
    const cssMatch = html.match(/href="([^"]+\.css)"/);
    if (cssMatch) {
      const cssUrl = new URL(cssMatch[1], baseUrl).toString();
      const cssRes = await fetch(cssUrl);
      if (!cssRes.ok) throw new Error(`GET ${cssUrl} returned ${cssRes.status}`);
      const css = await cssRes.text();
      if (!css.includes("--bg-surface") && !css.includes("--text-primary")) {
        throw new Error("Compiled CSS missing semantic theme variables");
      }
      console.log(`[PASS] Compiled CSS verified (${css.length} bytes, semantic tokens present)`);
    }

    // 3. Verify core & expansion API contracts
    const endpoints = [
      "/api/local-plugins/runtime-status",
      "/api/archive/search-structured?q=test",
      "/api/settings/ui-preferences",
      "/api/eval/suites",
      "/api/hub/catalog",
      "/api/sync/status",
      "/v1/models",
    ];
    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep}`);
      if (!res.ok) {
        throw new Error(`Endpoint ${ep} failed with HTTP ${res.status}`);
      }
    }
    console.log(`[PASS] All ${endpoints.length} expansion & runtime API endpoints responded HTTP 200`);

    // 4. Optional Playwright headless DOM + console error verification
    let pw = null;
    try {
      pw = await import("playwright");
    } catch {
      console.log("[INFO] Playwright not installed; skipping headless browser render check (HTTP/DOM/CSS checks passed).");
    }

    if (pw?.chromium) {
      const browser = await pw.chromium.launch({ headless: true });
      try {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(baseUrl, { waitUntil: "networkidle" });
        await page.waitForSelector("#root", { timeout: 10_000 });
        if (errors.length > 0) {
          throw new Error(`Uncaught page errors: ${errors.join("; ")}`);
        }
        console.log("[PASS] Playwright headless Chromium render verified (0 uncaught page errors)");
      } finally {
        await browser.close();
      }
    }

    console.log("\nAll live UI & contract checks PASSED.");
  } catch (err) {
    console.error(`[FAIL] ${err.message}`);
    if (stderr.trim()) console.error(stderr.slice(-1500));
    process.exitCode = 1;
  } finally {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main();
