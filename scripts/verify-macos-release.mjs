#!/usr/bin/env node
/**
 * Tedcub macOS Release Compatibility & Integrity Verification Gate
 *
 * Fixed post-packaging verification script invoked automatically at the end of
 * `shells/macos/build-dmg.sh` and manually via `npm run verify:macos:dmg`.
 *
 * Guarantees that every macOS DMG release:
 *   1. Keeps version/build parity across package.json, fallback constants, Info.plist, and Windows scripts
 *      with zero floating (^ / ~) semver ranges in workspace manifests.
 *   2. Ships a true Universal binary (arm64 + x86_64) targeting macOS <= 13.0 on every slice
 *      (eliminating host-SDK minos lockouts like minos 27.2 showing a prohibition icon on normal M1–M4 Macs).
 *   3. Weak-links macOS 26+ symbols (NSGlassEffectView) and links ONLY Apple system frameworks (no Homebrew dylibs).
 *   4. Contains zero single-arch Mach-O binaries in embedded node_modules and zero local paths/secrets/runtime DBs.
 *   5. Passes Developer ID Application + Hardened Runtime + Timestamp + Apple notarization stapler + Gatekeeper spctl.
 *   6. Passes real mounted-DMG execution of `--self-check` on arm64 (and x86_64 via Rosetta 2 when available)
 *      plus an isolated-port cold start of the embedded server (/api/health + GET / 200).
 */

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const prototypeDir = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const skipNotary =
  args.includes("--skip-notary") || process.env.TEDCUB_SKIP_NOTARIZE === "1";
const skipVersionParity = args.includes("--skip-version-parity");
const positionalArgs = args.filter((a) => !a.startsWith("--"));
const dmgPath = path.resolve(
  positionalArgs[0] || path.join(prototypeDir, "dist", "macos", "Tedcub-macOS.dmg"),
);
const expectedMinOs = (process.env.TEDCUB_MACOS_MIN_VERSION || "13.0").trim();

const checks = [];

function recordPass(name, detail) {
  checks.push({ ok: true, name, detail });
  console.log(`  [PASS] ${name}: ${detail}`);
}

function fail(name, detail) {
  checks.push({ ok: false, name, detail });
  throw new Error(`[FAIL] ${name}: ${detail}`);
}

function runCmd(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
  return {
    status: typeof res.status === "number" ? res.status : 1,
    stdout: typeof res.stdout === "string" ? res.stdout : String(res.stdout || ""),
    stderr: typeof res.stderr === "string" ? res.stderr : String(res.stderr || ""),
  };
}

function compareSemverTuple(aStr, bStr) {
  const parse = (s) =>
    String(s || "0")
      .trim()
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(aStr);
  const b = parse(bStr);
  for (let i = 0; i < 3; i += 1) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

function readPlistKey(plistPath, key) {
  const res = runCmd("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plistPath]);
  return res.status === 0 ? res.stdout.trim() : "";
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function findFreePort() {
  return new Promise((resolve, reject) => {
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

function httpGet(urlStr, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        resolve({ statusCode: res.statusCode || 0, body });
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("HTTP request timed out"));
    });
    req.on("error", reject);
  });
}

function walkFiles(dir, onFile, skipDirs = new Set()) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (skipDirs.has(ent.name)) continue;
      walkFiles(path.join(dir, ent.name), onFile, skipDirs);
    } else if (ent.isFile()) {
      onFile(path.join(dir, ent.name), ent.name);
    }
  }
}

function checkVersionAndDependencyLockParity() {
  const rootPkgPath = path.join(prototypeDir, "package.json");
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, "utf8"));
  const expectedVersion = String(rootPkg.version || "").trim();
  const expectedBuild = String(rootPkg.tedcubBuild || "").trim();
  if (!expectedVersion || !expectedBuild) {
    fail("Version source", "prototype/package.json missing version or tedcubBuild");
  }

  // 1. Exact semver lock check (forbid ^ or ~ in root, server, and web-chat manifests)
  const manifestPaths = [
    path.join(prototypeDir, "package.json"),
    path.join(prototypeDir, "packages", "server", "package.json"),
    path.join(prototypeDir, "packages", "web-chat", "package.json"),
  ];
  const floatingDeps = [];
  for (const mf of manifestPaths) {
    if (!fs.existsSync(mf)) continue;
    const j = JSON.parse(fs.readFileSync(mf, "utf8"));
    for (const field of ["dependencies", "devDependencies"]) {
      for (const [dep, ver] of Object.entries(j[field] || {})) {
        if (typeof ver === "string" && (ver.startsWith("^") || ver.startsWith("~"))) {
          floatingDeps.push(`${path.relative(prototypeDir, mf)} -> ${dep}: ${ver}`);
        }
      }
    }
  }
  if (floatingDeps.length > 0) {
    fail("Dependency exact-version lock", `Found floating semver ranges: ${floatingDeps.join(", ")}`);
  }
  recordPass("Dependency exact-version lock", "0 floating (^ / ~) ranges across workspace manifests");

  if (!skipVersionParity) {
    const parityChecks = [
      {
        file: path.join(prototypeDir, "packages", "server", "src", "index.ts"),
        verRe: /let\s+version\s*=\s*"([^"]+)"/,
        buildRe: /let\s+build\s*=\s*"([^"]+)"/,
      },
      {
        file: path.join(prototypeDir, "packages", "web-chat", "src", "components", "AboutSettingsPanel.tsx"),
        verRe: /APP_FALLBACK_VERSION\s*=\s*"([^"]+)"/,
        buildRe: /APP_FALLBACK_BUILD\s*=\s*"([^"]+)"/,
      },
      {
        file: path.join(prototypeDir, "shells", "windows", "build-app.ps1"),
        verRe: /\$AppVersion\s*=.*else\s*\{\s*"([^"]+)"\s*\}/,
        buildRe: /\$AppBuild\s*=.*else\s*\{\s*"([^"]+)"\s*\}/,
      },
      {
        file: path.join(prototypeDir, "shells", "windows", "build-zip.ps1"),
        verRe: /\$AppVersion\s*=.*else\s*\{\s*"([^"]+)"\s*\}/,
        buildRe: /\$AppBuild\s*=.*else\s*\{\s*"([^"]+)"\s*\}/,
      },
    ];
    const mismatches = [];
    for (const chk of parityChecks) {
      if (!fs.existsSync(chk.file)) continue;
      const content = fs.readFileSync(chk.file, "utf8");
      const vMatch = content.match(chk.verRe);
      const bMatch = content.match(chk.buildRe);
      if (!vMatch || vMatch[1] !== expectedVersion || !bMatch || bMatch[1] !== expectedBuild) {
        mismatches.push(
          `${path.relative(prototypeDir, chk.file)} (found v${vMatch?.[1] || "?"} / ${bMatch?.[1] || "?"}, expected v${expectedVersion} / ${expectedBuild})`,
        );
      }
    }
    if (mismatches.length > 0) {
      fail("Fallback version parity", mismatches.join("; "));
    }
    recordPass("Fallback version parity", `All server/web/Windows fallbacks aligned to v${expectedVersion} (${expectedBuild})`);
  }

  return { expectedVersion, expectedBuild };
}

function checkEmbeddedNodeModulesAndSanitization(embedDir) {
  if (!fs.existsSync(embedDir)) {
    fail("Embedded prototype", `Missing ${embedDir}`);
  }
  const requiredFiles = [
    "package.json",
    "packages/server/dist/server.mjs",
    "packages/web-chat/dist/index.html",
    "scripts/detach.mjs",
    "vendor/sop-md/SYNC_META.json",
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(embedDir, rel))) {
      fail("Embedded required asset", `Missing ${rel} inside embedded prototype`);
    }
  }
  recordPass("Embedded core layout", `Verified server.mjs, web-chat/dist, detach.mjs, vendor/sop-md`);

  // Check zero single-arch Mach-O binaries inside node_modules
  const nodeModulesDir = path.join(embedDir, "node_modules");
  let machOCount = 0;
  const singleArchBins = [];
  if (fs.existsSync(nodeModulesDir)) {
    walkFiles(nodeModulesDir, (fullPath, name) => {
      const st = fs.statSync(fullPath);
      const isCandidate =
        name.endsWith(".node") ||
        name.endsWith(".dylib") ||
        name.endsWith(".so") ||
        (st.mode & 0o111) !== 0;
      if (!isCandidate) return;
      const ft = runCmd("file", ["-b", fullPath]);
      const desc = ft.stdout.trim();
      if (desc.includes("Mach-O")) {
        machOCount += 1;
        if (!desc.includes("universal binary")) {
          singleArchBins.push(`${path.relative(embedDir, fullPath)} (${desc})`);
        }
      }
    });
  }
  if (singleArchBins.length > 0) {
    fail("Embedded node_modules arch purity", `Found single-arch Mach-O binaries: ${singleArchBins.slice(0, 5).join(", ")}`);
  }
  recordPass("Embedded node_modules arch purity", `${machOCount} Mach-O binaries (0 single-arch blockers)`);

  // Check forbidden private files
  const badFiles = [];
  const checkForbiddenWalk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      const rel = path.relative(embedDir, full);
      if (ent.isDirectory()) {
        if (["data", "runs", ".tedcub"].includes(ent.name)) {
          badFiles.push(rel);
          continue;
        }
        checkForbiddenWalk(full);
      } else if (ent.isFile()) {
        const isEnv = ent.name === ".env" || (ent.name.startsWith(".env.") && ent.name !== ".env.example");
        const isRuntimeDb =
          ent.name.endsWith(".db") ||
          ent.name.endsWith(".sqlite") ||
          ent.name.endsWith(".sqlite3") ||
          ent.name === "trails.log" ||
          ent.name === "sop-workspace.yaml" ||
          (ent.name.startsWith("hot-context") && ent.name.endsWith(".yaml"));
        if (isEnv || isRuntimeDb) {
          badFiles.push(rel);
        }
      }
    }
  };
  checkForbiddenWalk(embedDir);
  if (badFiles.length > 0) {
    fail("Embedded Zero-PII files", `Forbidden runtime/secret files found: ${badFiles.slice(0, 10).join(", ")}`);
  }

  // Check vendored Mach-O binaries (e.g. cua-driver) are also Universal (arm64 + x86_64)
  const cuaDriverBin = path.join(embedDir, "vendor", "cua-driver", "cua-driver");
  if (fs.existsSync(cuaDriverBin)) {
    const cuaFt = runCmd("file", ["-b", cuaDriverBin]).stdout.trim();
    if (!cuaFt.includes("Mach-O") || !cuaFt.includes("universal binary")) {
      fail("Embedded cua-driver arch purity", `Expected Universal Mach-O binary, got: ${cuaFt}`);
    }
    const cuaBuf = fs.readFileSync(cuaDriverBin).toString("latin1");
    const allowedCuaUsers = new Set(["runner", "Shared"]);
    const badCuaPaths = [
      ...new Set(
        Array.from(cuaBuf.matchAll(/\/Users\/([A-Za-z0-9._-]+)\//g))
          .map((m) => m[1])
          .filter((u) => !allowedCuaUsers.has(u)),
      ),
    ];
    if (badCuaPaths.length > 0) {
      fail("Embedded cua-driver Zero-PII", `Unexpected local user path(s) in binary: ${badCuaPaths.join(", ")}`);
    }
  }

  // Check zero local user paths or secrets inside embedded code/skills/vendor/scripts
  const piiRe =
    /\/Users\/(?!(?:you|username|user|Shared)\/)[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\(?!(?:you|username|user)\\)[A-Za-z0-9._-]+\\|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\b(?:sk-[A-Za-z0-9]{24,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z\-_]{30,})\b)/;
  const piiHits = [];
  const binaryExts = new Set([
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".icns", ".ico", ".woff", ".woff2",
    ".pdf", ".mp3", ".wav", ".zip", ".pyc", ".pyo", ".node", ".dylib", ".so", ".exe", ".dll",
  ]);
  for (const sub of ["packages", "skills", "vendor", "scripts"]) {
    const subDir = path.join(embedDir, sub);
    if (!fs.existsSync(subDir)) continue;
    walkFiles(subDir, (fullPath, name) => {
      if (binaryExts.has(path.extname(name).toLowerCase())) return;
      const rawBuf = fs.readFileSync(fullPath);
      if (rawBuf.includes(0)) return; // Skip compiled executables / binary blobs (Mach-O, archives, etc.)
      const content = rawBuf.toString("utf8");
      if (piiRe.test(content)) {
        piiHits.push(path.relative(embedDir, fullPath));
      }
    });
  }
  if (piiHits.length > 0) {
    fail("Embedded Zero-PII content", `Private path/secret pattern matched in: ${piiHits.slice(0, 8).join(", ")}`);
  }
  recordPass("Embedded Zero-PII audit", "0 forbidden runtime files, 0 local user paths or API keys");
}

function checkUniversalBinaryAndLinkage(mountedApp, expectedVersion, expectedBuild) {
  const infoPlist = path.join(mountedApp, "Contents", "Info.plist");
  const mainBin = path.join(mountedApp, "Contents", "MacOS", "Tedcub");

  const bundleVer = readPlistKey(infoPlist, "CFBundleShortVersionString");
  const bundleBuild = readPlistKey(infoPlist, "CFBundleVersion");
  const plistMinOs = readPlistKey(infoPlist, "LSMinimumSystemVersion");
  const protoPath = readPlistKey(infoPlist, "TedcubPrototypePath");

  if (bundleVer !== expectedVersion || bundleBuild !== expectedBuild) {
    fail("Info.plist version", `Found v${bundleVer} (${bundleBuild}), expected v${expectedVersion} (${expectedBuild})`);
  }
  if (protoPath) {
    fail("Info.plist TedcubPrototypePath", `Must be empty in release bundle, got '${protoPath}'`);
  }
  if (!plistMinOs || compareSemverTuple(plistMinOs, expectedMinOs) > 0) {
    fail("Info.plist LSMinimumSystemVersion", `Found '${plistMinOs}', expected <= '${expectedMinOs}'`);
  }
  recordPass("Info.plist metadata", `v${bundleVer} (${bundleBuild}), LSMinimumSystemVersion=${plistMinOs}, empty local path`);

  // Check Universal architectures
  const lipoRes = runCmd("lipo", ["-archs", mainBin]);
  const archs = lipoRes.stdout.trim().split(/\s+/).filter(Boolean);
  if (!archs.includes("arm64") || !archs.includes("x86_64")) {
    fail("Universal binary architectures", `Expected arm64 + x86_64, got '${archs.join(" ")}'`);
  }
  recordPass("Universal binary architectures", archs.join(" + "));

  // Check LC_BUILD_VERSION minos & system-only otool -L & weak NSGlassEffectView on every slice
  for (const slice of ["arm64", "x86_64"]) {
    const vt = runCmd("vtool", ["-arch", slice, "-show-build", mainBin]);
    const minosMatch = vt.stdout.match(/\bminos\s+([0-9.]+)/);
    const sliceMinOs = minosMatch ? minosMatch[1] : "";
    if (!sliceMinOs || compareSemverTuple(sliceMinOs, expectedMinOs) > 0) {
      fail(
        `Mach-O ${slice} minos`,
        `Slice minos='${sliceMinOs}' exceeds floor '${expectedMinOs}' (will show prohibition sign on older macOS!)`,
      );
    }

    const otool = runCmd("otool", ["-arch", slice, "-L", mainBin]);
    const badDylibs = otool.stdout
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim().split(/\s+/)[0] || "")
      .filter(Boolean)
      .filter((lib) => !lib.startsWith("/System/Library/") && !lib.startsWith("/usr/lib/"));
    if (badDylibs.length > 0) {
      fail(`Mach-O ${slice} linkage`, `Non-system dylib dependency found: ${badDylibs.join(", ")}`);
    }

    const nm = runCmd("nm", ["-arch", slice, "-m", mainBin]);
    const glassLines = nm.stdout
      .split(/\r?\n/)
      .filter((line) => line.includes("NSGlassEffectView"));
    const nonWeakGlass = glassLines.filter((line) => !line.includes("weak external"));
    if (nonWeakGlass.length > 0) {
      fail(`Mach-O ${slice} NSGlassEffectView weak link`, `Strong reference breaks macOS 13–15: ${nonWeakGlass[0]}`);
    }
  }
  recordPass(
    "Mach-O slices (arm64 & x86_64)",
    `minos <= ${expectedMinOs}, system frameworks only, NSGlassEffectView weak-linked`,
  );
}

function checkCodeSignNotaryAndGatekeeper(mountedApp) {
  const verifyApp = runCmd("codesign", ["--verify", "--deep", "--strict", mountedApp]);
  if (verifyApp.status !== 0) {
    fail("codesign --verify", verifyApp.stderr.trim() || verifyApp.stdout.trim());
  }

  const signInfo = runCmd("codesign", ["-dvv", mountedApp]);
  const combined = `${signInfo.stdout}\n${signInfo.stderr}`;
  if (combined.includes("Signature=adhoc") || combined.includes("Apple Development")) {
    fail("codesign authority", "Ad-hoc or Apple Development certificate detected in release DMG");
  }
  if (!combined.includes("Developer ID Application")) {
    fail("codesign authority", "Missing Developer ID Application signature");
  }
  if (!combined.includes("Runtime Version=")) {
    fail("Hardened Runtime", "Missing Hardened Runtime (--options runtime)");
  }
  if (!combined.includes("Timestamp=")) {
    fail("Secure Timestamp", "Missing secure timestamp (--timestamp)");
  }
  recordPass("Code signature", "Developer ID Application + Hardened Runtime + Timestamp (strict deep verify)");

  if (skipNotary) {
    recordPass("Apple notarization & Gatekeeper", "SKIPPED (--skip-notary / TEDCUB_SKIP_NOTARIZE=1)");
    return;
  }

  const staple = runCmd("xcrun", ["stapler", "validate", dmgPath]);
  if (staple.status !== 0) {
    fail("xcrun stapler validate", staple.stderr.trim() || staple.stdout.trim());
  }

  const spctl = runCmd("spctl", [
    "-a",
    "-t",
    "open",
    "--context",
    "context:primary-signature",
    "-vv",
    dmgPath,
  ]);
  const spctlOut = `${spctl.stdout}\n${spctl.stderr}`.trim();
  if (spctl.status !== 0 || !spctlOut.includes("accepted")) {
    fail("Gatekeeper spctl", spctlOut);
  }
  recordPass("Apple notarization & Gatekeeper", "stapler validate PASSED + spctl accepted");
}

function runDualArchSelfCheck(mountedApp, expectedVersion, expectedBuild) {
  const mainBin = path.join(mountedApp, "Contents", "MacOS", "Tedcub");
  const cleanEnv = { ...process.env };
  delete cleanEnv.TEDCUB_PROTOTYPE_DIR;

  const targetArchs = ["arm64"];
  const rosettaProbe = runCmd("arch", ["-x86_64", "/usr/bin/true"]);
  if (rosettaProbe.status === 0) {
    targetArchs.push("x86_64");
  }

  const summaries = [];
  for (const arch of targetArchs) {
    const res = runCmd("arch", [`-${arch}`, mainBin, "--self-check"], { env: cleanEnv });
    if (res.status !== 0) {
      fail(`Mounted --self-check (${arch})`, `Exit ${res.status}: ${res.stderr.trim() || res.stdout.trim()}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(res.stdout.trim());
    } catch {
      fail(`Mounted --self-check (${arch})`, `Invalid JSON output: ${res.stdout.trim()}`);
    }
    if (
      !parsed.ok ||
      parsed.arch !== arch ||
      !parsed.isEmbeddedRoot ||
      !parsed.serverDistExists ||
      !parsed.nodeSupported ||
      parsed.bundleVersion !== expectedVersion ||
      parsed.bundleBuild !== expectedBuild
    ) {
      fail(`Mounted --self-check (${arch})`, `Unexpected self-check payload: ${JSON.stringify(parsed)}`);
    }
    summaries.push(`${arch}(node ${parsed.nodeVersion})`);
  }
  recordPass("Mounted dual-arch --self-check", summaries.join(" + "));
}

async function runIsolatedColdStartTest(mountedApp, expectedVersion, expectedBuild) {
  const embedDir = path.join(mountedApp, "Contents", "Resources", "prototype");
  const serverEntry = path.join(embedDir, "packages", "server", "dist", "server.mjs");
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-verify-data-"));
  const port = await findFreePort();

  const childEnv = {
    ...process.env,
    PORT: String(port),
    TEDCUB_DATA_DIR: tmpDataDir,
    LLM_MODE: "demo",
  };
  delete childEnv.TEDCUB_PROTOTYPE_DIR;

  const child = spawn(process.execPath, [serverEntry], {
    cwd: embedDir,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderrBuf = "";
  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
  });

  try {
    const deadline = Date.now() + 20_000;
    let healthJson = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        fail("Isolated cold-start server", `Exited early with code ${child.exitCode}: ${stderrBuf.slice(-400)}`);
      }
      try {
        const res = await httpGet(`http://127.0.0.1:${port}/api/health`, 1500);
        if (res.statusCode === 200) {
          healthJson = JSON.parse(res.body);
          break;
        }
      } catch {
        // waiting for server bind
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    if (!healthJson || !healthJson.ok) {
      fail("Isolated cold-start /api/health", `Timed out waiting for healthy response (stderr: ${stderrBuf.slice(-300)})`);
    }
    const reportedVersion = healthJson.app?.version ?? healthJson.version;
    const reportedBuild = healthJson.app?.build ?? healthJson.build;
    if (reportedVersion !== expectedVersion || String(reportedBuild) !== expectedBuild) {
      fail(
        "Isolated cold-start version",
        `/api/health reported v${reportedVersion} (${reportedBuild}), expected v${expectedVersion} (${expectedBuild})`,
      );
    }

    const indexRes = await httpGet(`http://127.0.0.1:${port}/`, 3000);
    if (indexRes.statusCode !== 200 || (!indexRes.body.includes("<!doctype html>") && !indexRes.body.includes("<html"))) {
      fail("Isolated cold-start GET /", `Unexpected status=${indexRes.statusCode}`);
    }

    recordPass(
      "Mounted DMG isolated cold start",
      `127.0.0.1:${port} /api/health -> v${reportedVersion} (${reportedBuild}), GET / -> 200 OK`,
    );
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 400));
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
    }
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  }
}

async function main() {
  if (process.platform !== "darwin") {
    fail("Host platform", "verify-macos-release.mjs must run on macOS");
  }
  if (!fs.existsSync(dmgPath)) {
    fail("DMG artifact", `Not found: ${dmgPath}`);
  }

  console.log(`[verify-macos-release] Auditing DMG: ${dmgPath}`);
  const { expectedVersion, expectedBuild } = checkVersionAndDependencyLockParity();

  const mountDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-dmg-mnt-"));
  let attached = false;
  try {
    const attach = runCmd("hdiutil", [
      "attach",
      "-nobrowse",
      "-readonly",
      "-noverify",
      "-mountpoint",
      mountDir,
      dmgPath,
    ]);
    if (attach.status !== 0) {
      fail("Mount DMG", attach.stderr.trim() || attach.stdout.trim());
    }
    attached = true;

    const mountedApp = path.join(mountDir, "Tedcub.app");
    if (!fs.existsSync(mountedApp)) {
      fail("Mounted DMG layout", "Tedcub.app not found at root of mounted DMG");
    }

    checkUniversalBinaryAndLinkage(mountedApp, expectedVersion, expectedBuild);
    checkEmbeddedNodeModulesAndSanitization(path.join(mountedApp, "Contents", "Resources", "prototype"));
    checkCodeSignNotaryAndGatekeeper(mountedApp);
    runDualArchSelfCheck(mountedApp, expectedVersion, expectedBuild);
    await runIsolatedColdStartTest(mountedApp, expectedVersion, expectedBuild);
  } finally {
    if (attached) {
      runCmd("hdiutil", ["detach", mountDir, "-quiet"]);
      if (fs.existsSync(path.join(mountDir, "Tedcub.app"))) {
        runCmd("hdiutil", ["detach", mountDir, "-quiet", "-force"]);
      }
    }
    fs.rmSync(mountDir, { recursive: true, force: true });
  }

  const sizeBytes = fs.statSync(dmgPath).size;
  const sha256 = await sha256File(dmgPath);
  const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(2);
  console.log("");
  console.log(`[verify-macos-release] ALL ${checks.length} GATES PASSED`);
  console.log(`  version    : v${expectedVersion} (${expectedBuild})`);
  console.log(`  min_os     : macOS ${expectedMinOs} (Universal arm64 + x86_64)`);
  console.log(`  size_bytes : ${sizeBytes} (${sizeMb} MB)`);
  console.log(`  sha256     : ${sha256}`);
}

main().catch((err) => {
  console.error("");
  console.error(`[verify-macos-release] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
