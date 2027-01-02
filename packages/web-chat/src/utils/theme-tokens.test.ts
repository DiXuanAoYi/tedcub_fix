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
    "--tc-accent-bg",
    "--tc-accent-ink",
    "--tc-accent-border",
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

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test("all 4 skins satisfy contrast floors for --tc-accent-bg / --tc-accent-ink (obsidian-pro >= 7.0:1 AAA)", () => {
  const css = fs.readFileSync(STYLES_PATH, "utf8");
  for (const selector of [":root", 'html[data-theme="dark"]', 'html[data-skin="obsidian-pro"]', 'html[data-skin="apple-light"]']) {
    const idx = css.indexOf(selector);
    assert.ok(idx >= 0, `Missing ${selector}`);
    const block = css.slice(idx, css.indexOf("}", idx));
    const bgMatch = block.match(/--tc-accent-bg:\s*(#[0-9a-fA-F]{3,6})/);
    const fgMatch = block.match(/--tc-accent-ink:\s*(#[0-9a-fA-F]{3,6})/);
    assert.ok(bgMatch && fgMatch, `${selector} must define hex --tc-accent-bg and --tc-accent-ink`);
    const ratio = contrastRatio(bgMatch[1], fgMatch[1]);
    assert.ok(
      ratio >= 3.5,
      `${selector} accent contrast too low: ${fgMatch[1]} on ${bgMatch[1]} = ${ratio.toFixed(2)}:1 (expected >= 3.5:1)`,
    );
    if (selector.includes("obsidian-pro")) {
      assert.ok(
        ratio >= 7.0,
        `obsidian-pro accent contrast should pass WCAG AAA (>= 7.0:1), got ${ratio.toFixed(2)}:1`,
      );
    }
  }
});
