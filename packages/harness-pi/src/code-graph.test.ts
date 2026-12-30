import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  disposeCodeGraphPool,
  getCodeDiagnostics,
  getCodeOutline,
  getCodeSymbolCard,
} from "./code-graph.js";

test("Semantic Code Graph (LSP+) extracts outline, diagnostics, and 1-hop symbol card via TS Compiler API", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-codegraph-"));
  try {
    const libFile = path.join(tmp, "math.ts");
    const appFile = path.join(tmp, "app.ts");
    const brokenFile = path.join(tmp, "broken.ts");

    fs.writeFileSync(
      libFile,
      [
        "export interface CalcOptions { scale: number }",
        "export function computeTotal(a: number, b: number): number {",
        "  return a + b;",
        "}",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      appFile,
      [
        'import { computeTotal } from "./math.js";',
        "export const result = computeTotal(3, 4);",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(
      brokenFile,
      ["const x: number = 'not-a-number';", "export const y = x;"].join("\n"),
      "utf8",
    );

    const outline = getCodeOutline(libFile);
    assert.equal(outline.engine, "typescript-compiler-api");
    assert.ok(outline.symbols.some((s) => s.name === "CalcOptions" && s.kind === "interface"));
    assert.ok(outline.symbols.some((s) => s.name === "computeTotal" && s.kind === "function"));

    const card = getCodeSymbolCard({
      filePath: libFile,
      symbolOrLine: "computeTotal",
      workspaceRoot: tmp,
    });
    assert.equal(card.symbol, "computeTotal");
    assert.ok(card.definitionSnippet.includes("return a + b"));
    assert.ok(card.callerCount >= 1);

    const diags = getCodeDiagnostics({ paths: [brokenFile], workspaceRoot: tmp });
    assert.ok(diags.length >= 1);
    assert.equal(diags[0]!.code, "TS2322");
  } finally {
    disposeCodeGraphPool();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
