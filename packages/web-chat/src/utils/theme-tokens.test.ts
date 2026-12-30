import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..");
const STYLES_PATH = path.join(SRC_ROOT, "styles.css");

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if ((entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

test("styles.css defines all core --tc-* tokens across all 4 skins", () => {
  const css = fs.readFileSync(STYLES_PATH, "utf8");
  const requiredTokens = [
    "--tc-surface",
    "--tc-surface-subtle",
    "--tc-surface-elevated",
    "--tc-hover",
    "--tc-border",
    "--tc-border-strong",
    "--tc-ink",
    "--tc-ink-muted",
    "--tc-input-bg",
    "--tc-input-text",
    "--tc-accent",
  ];
  for (const selector of [":root", 'html[data-theme="dark"]', 'html[data-skin="obsidian-pro"]', 'html[data-skin="apple-light"]']) {
    const idx = css.indexOf(selector);
    assert.ok(idx >= 0, `Missing theme block ${selector} in styles.css`);
    const blockEnd = css.indexOf("}", idx);
    const block = css.slice(idx, blockEnd);
    for (const token of requiredTokens) {
      assert.ok(block.includes(`${token}:`), `${selector} missing ${token}`);
    }
  }
});

test("no web-chat component references an undefined CSS custom property", () => {
  const css = fs.readFileSync(STYLES_PATH, "utf8");
  const defined = new Set<string>();
  for (const m of css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
    defined.add(m[1]);
  }
  // Tailwind internal vars allowed
  const violations: string[] = [];
  for (const file of collectSourceFiles(SRC_ROOT)) {
    const content = fs.readFileSync(file, "utf8");
    for (const m of content.matchAll(/var\((--[a-zA-Z0-9_-]+)/g)) {
      const name = m[1];
      if (name.startsWith("--tw-")) continue;
      if (!defined.has(name)) {
        violations.push(`${path.relative(SRC_ROOT, file)}: ${name}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Undefined CSS variables found:\n${violations.join("\n")}`);
});
