#!/usr/bin/env node
/**
 * Automated Agent Quality & Invariant Gate (`npm run verify:gate`)
 *
 * Inspired by Dune's 5-layer enforcement hierarchy (convert recurring human review
 * corrections into fast, mechanical checks that fail hard before delivery).
 *
 * Usage:
 *   node scripts/verify-agent-gates.mjs          # Fast static & invariant gates (~0.3s)
 *   node scripts/verify-agent-gates.mjs --full   # Static gates + typecheck + tests + builds
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = process.cwd();
const FULL_MODE = process.argv.includes("--full");

const failures = [];
const warnings = [];
const passed = [];

function pass(gate, detail) {
  passed.push({ gate, detail });
}
function fail(gate, detail) {
  failures.push({ gate, detail });
}
function warn(gate, detail) {
  warnings.push({ gate, detail });
}

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function walkFiles(dirRel, exts, out = []) {
  const abs = path.join(ROOT, dirRel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      walkFiles(rel, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(rel);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gate 1: Built-in Browser Overlay SSOT Sync
// Ensures every BrowserOverlayId in browser-overlay-state.ts is registered in
// ALL_BROWSER_OVERLAY_IDS and wired in BrowserPaneTab.tsx overlays map.
// ---------------------------------------------------------------------------
function checkBrowserOverlaySsot() {
  const statePath = "packages/web-chat/src/utils/browser-overlay-state.ts";
  const panePath = "packages/web-chat/src/components/BrowserPaneTab.tsx";
  const stateSrc = readText(statePath);
  const paneSrc = readText(panePath);

  const unionMatch = /export type BrowserOverlayId =([\s\S]*?);/.exec(stateSrc);
  const arrayMatch = /export const ALL_BROWSER_OVERLAY_IDS[\s\S]*?=\s*\[([\s\S]*?)\]\s*as const;/.exec(stateSrc);
  if (!unionMatch || !arrayMatch) {
    fail("overlay-ssot", "Could not parse BrowserOverlayId or ALL_BROWSER_OVERLAY_IDS");
    return;
  }

  const unionIds = [...unionMatch[1].matchAll(/"([a-zA-Z0-9_]+)"/g)].map((m) => m[1]);
  const arrayIds = [...arrayMatch[1].matchAll(/"([a-zA-Z0-9_]+)"/g)].map((m) => m[1]);

  const missingInArray = unionIds.filter((id) => !arrayIds.includes(id));
  const extraInArray = arrayIds.filter((id) => !unionIds.includes(id));
  if (missingInArray.length || extraInArray.length) {
    fail(
      "overlay-ssot",
      `Mismatch between BrowserOverlayId and ALL_BROWSER_OVERLAY_IDS: missing=[${missingInArray.join(",")}] extra=[${extraInArray.join(",")}]`,
    );
    return;
  }

  const overlaysBlock = /overlays:\s*\{([\s\S]*?)\},/.exec(paneSrc);
  if (!overlaysBlock) {
    fail("overlay-ssot", `Could not find overlays map in ${panePath}`);
    return;
  }
  const missingInPane = unionIds.filter((id) => !new RegExp(`\\b${id}\\s*:`).test(overlaysBlock[1]));
  if (missingInPane.length) {
    fail("overlay-ssot", `Overlay IDs not wired in BrowserPaneTab.tsx: ${missingInPane.join(", ")}`);
    return;
  }

  pass("overlay-ssot", `${unionIds.length} browser overlays verified in SSOT & BrowserPaneTab`);
}

// ---------------------------------------------------------------------------
// Gate 2: Theme Contrast Anti-Pattern Guard
// Catches same-element invisible text (e.g. bg-white + text-white) in TSX files.
// ---------------------------------------------------------------------------
function checkThemeContrastGuard() {
  const tsxFiles = walkFiles("packages/web-chat/src", [".tsx"]);
  const violations = [];
  const classRe = /className\s*=\s*(?:"([^"]+)"|\{`([^`]+)`\})/g;

  for (const rel of tsxFiles) {
    const src = readText(rel);
    let m;
    while ((m = classRe.exec(src)) !== null) {
      const cls = (m[1] || m[2] || "").replace(/\$\{[^}]*\}/g, " ");
      const tokens = cls.split(/\s+/).filter(Boolean);
      const hasPlainBgWhite = tokens.includes("bg-white");
      const hasPlainTextWhite = tokens.includes("text-white");
      if (hasPlainBgWhite && hasPlainTextWhite) {
        const line = src.slice(0, m.index).split("\n").length;
        violations.push(`${rel}:${line} has both bg-white and text-white on the same element`);
      }
      const hasPlainBgBlack = tokens.includes("bg-black") || tokens.includes("bg-slate-950");
      const hasPlainTextDark = tokens.includes("text-slate-900") || tokens.includes("text-black");
      if (hasPlainBgBlack && hasPlainTextDark) {
        const line = src.slice(0, m.index).split("\n").length;
        violations.push(`${rel}:${line} has dark background paired with dark text`);
      }
    }
  }

  if (violations.length > 0) {
    fail("theme-contrast", violations.slice(0, 8).join("; "));
  } else {
    pass("theme-contrast", `Scanned ${tsxFiles.length} TSX files — 0 same-element contrast collisions`);
  }
}

// ---------------------------------------------------------------------------
// Gate 3: Server Route Security & Shell Injection Guard
// Prevents shell: true with template interpolation or unvalidated external URL open.
// ---------------------------------------------------------------------------
function checkServerRouteSecurity() {
  const routeFiles = walkFiles("packages/server/src/routes", [".ts"]).filter(
    (f) => !f.endsWith(".test.ts"),
  );
  const violations = [];

  for (const rel of routeFiles) {
    const src = readText(rel);
    if (/shell\s*:\s*true/.test(src)) {
      violations.push(`${rel}: avoid shell: true in route handlers (use execFile/spawn argv array)`);
    }
    if (/execSync\s*\(\s*`[^`]*\$\{/.test(src)) {
      violations.push(`${rel}: avoid execSync with template interpolation`);
    }
  }

  const browserRoutes = readText("packages/server/src/routes/builtin-browser-routes.ts");
  if (!browserRoutes.includes("validateExternalBrowserUrl")) {
    violations.push("builtin-browser-routes.ts: missing validateExternalBrowserUrl allowlist guard");
  }

  if (violations.length > 0) {
    fail("server-security", violations.join("; "));
  } else {
    pass("server-security", `Scanned ${routeFiles.length} route files — 0 shell-injection patterns`);
  }
}

// ---------------------------------------------------------------------------
// Gate 4: Core Invariant & Property Test Presence Guard
// Ensures critical architectural invariant suites remain intact.
// ---------------------------------------------------------------------------
function checkCoreInvariantSuites() {
  const requiredTests = [
    "packages/server/src/boost-100x-invariants.test.ts",
    "packages/server/src/routes/builtin-browser-routes.test.ts",
    "packages/web-chat/src/utils/browser-overlay-state.test.ts",
    "packages/web-chat/src/utils/browser-element-picker.test.ts",
    "packages/web-chat/src/stores/turnStreamStore.test.ts",
  ];
  const missing = requiredTests.filter((p) => !fs.existsSync(path.join(ROOT, p)));
  if (missing.length > 0) {
    fail("invariant-suites", `Missing required invariant test suites: ${missing.join(", ")}`);
  } else {
    pass("invariant-suites", `All ${requiredTests.length} core invariant test suites present`);
  }
}

function runNpmStep(label, args) {
  let res;
  if (process.env.npm_execpath) {
    res = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: ROOT,
      stdio: "inherit",
      shell: false,
    });
  } else if (process.platform === "win32") {
    res = spawnSync("cmd.exe", ["/d", "/s", "/c", "npm", ...args], {
      cwd: ROOT,
      stdio: "inherit",
      shell: false,
    });
  } else {
    res = spawnSync("npm", args, {
      cwd: ROOT,
      stdio: "inherit",
      shell: false,
    });
  }
  if (res.status !== 0) {
    fail(label, `Exited with status ${res.status}${res.error ? ` (${res.error.message})` : ""}`);
    return false;
  }
  pass(label, "Passed");
  return true;
}

function checkMonolithRatchet() {
  const limits = [
    ["packages/harness-pi/src/engine.ts", 8950],
    ["packages/sop-kernel/src/kernel.ts", 5450],
    ["packages/web-chat/src/App.tsx", 4880],
    ["packages/web-chat/src/components/BrowserPaneTab.tsx", 4780],
    ["packages/web-chat/src/api.ts", 4750],
  ];
  const violations = [];
  for (const [rel, maxLines] of limits) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const count = fs.readFileSync(abs, "utf8").split(/\r?\n/).length;
    if (count > maxLines) {
      violations.push(`${rel} has ${count} lines (ceiling ${maxLines})`);
    }
  }
  if (violations.length > 0) {
    fail("monolith-ratchet", violations.join("; "));
  } else {
    pass("monolith-ratchet", `All ${limits.length} core files within line-count ratchet ceilings`);
  }
}

checkBrowserOverlaySsot();
checkThemeContrastGuard();
checkServerRouteSecurity();
checkCoreInvariantSuites();
checkMonolithRatchet();

if (FULL_MODE && failures.length === 0) {
  runNpmStep("typecheck", ["run", "typecheck"]);
  runNpmStep("unit-tests", ["test"]);
  runNpmStep("build-web", ["run", "build:web"]);
  runNpmStep("build-server", ["run", "build:server"]);
}

console.log("\n=== Tedcub Automated Verification Gate Report ===");
for (const p of passed) {
  console.log(`  [PASS] ${p.gate}: ${p.detail}`);
}
for (const w of warnings) {
  console.log(`  [WARN] ${w.gate}: ${w.detail}`);
}
for (const f of failures) {
  console.error(`  [FAIL] ${f.gate}: ${f.detail}`);
}

if (failures.length > 0) {
  console.error(`\nGate FAILED (${failures.length} failure(s)). Fix before delivery.`);
  process.exit(1);
}
console.log(`\nGate PASSED (${passed.length} check(s)).`);
