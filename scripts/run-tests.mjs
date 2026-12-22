import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = path.join(repoRoot, "packages");
const scriptsDir = path.join(repoRoot, "scripts");
const EXCLUDED_DIRS = new Set(["node_modules", "dist"]);

/** Recursively collect test files matching `suffix` under `dir`, skipping node_modules and dist. */
function collectTestFiles(dir, suffix = ".test.ts") {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      files.push(...collectTestFiles(full, suffix));
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      files.push(full);
    }
  }
  return files;
}

const files = [
  ...collectTestFiles(packagesDir, ".test.ts"),
  ...collectTestFiles(scriptsDir, ".test.mjs"),
];
if (files.length === 0) {
  console.error(`[run-tests] No packages/**/*.test.ts files found under ${packagesDir}`);
  process.exit(1);
}

console.log(`[run-tests] Running ${files.length} test file(s) with node --import tsx --test`);
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], {
  stdio: "inherit",
  cwd: repoRoot,
});

if (result.error) {
  console.error("[run-tests] Failed to start the test runner:", result.error);
  process.exit(1);
}
if (result.signal) {
  console.error(`[run-tests] Test runner terminated by signal ${result.signal}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
