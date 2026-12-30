import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type ts from "typescript";

/**
 * Pillar 5: Semantic Code Graph (LSP+) — 100X beyond Claude Code raw LSP tools.
 *
 * Strictly 0-Token deterministic semantic engine.
 * Lazily loads `typescript` from the target workspace's `node_modules` (or host runtime if present)
 * with ZERO static boot-time dependency — so portable desktop builds without devDependencies
 * never crash on startup and gracefully degrade to the built-in structural AST/regex engine.
 *
 * Exposes 4 high-leverage queries:
 *   1. `getCodeOutline`      — AST symbol skeleton without reading 3,000 lines
 *   2. `getCodeDiagnostics`  — millisecond local type/syntax check on touched files
 *   3. `getCodeReferences`   — cross-file callers/references grouped by directory
 *   4. `getCodeSymbolCard`   — 1-hop compound card (signature + definition snippet + Top-N callers + diagnostics)
 */

export interface CodeOutlineSymbol {
  name: string;
  kind: "class" | "interface" | "type" | "enum" | "function" | "method" | "const" | "export";
  line: number;
  endLine: number;
  exported: boolean;
  signature: string;
}

export interface CodeDiagnosticItem {
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface CodeReferenceItem {
  file: string;
  line: number;
  column: number;
  preview: string;
  isDefinition: boolean;
}

export interface CodeSymbolCard {
  symbol: string;
  file: string;
  line: number;
  signature: string;
  definitionSnippet: string;
  callerCount: number;
  callersByDir: Record<string, CodeReferenceItem[]>;
  diagnostics: CodeDiagnosticItem[];
  engine: "typescript-compiler-api" | "structural-fallback";
}

const TS_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;

type TsModule = typeof ts;

let cachedHostTs: TsModule | null | undefined;
const workspaceTsCache = new Map<string, TsModule | null>();

function loadTypeScript(workspaceRoot?: string): TsModule | null {
  if (workspaceRoot) {
    const key = normalizeRoot(workspaceRoot);
    if (workspaceTsCache.has(key)) {
      const hit = workspaceTsCache.get(key) ?? null;
      if (hit) return hit;
    } else {
      try {
        const req = createRequire(path.join(path.resolve(workspaceRoot), "package.json"));
        const mod = req("typescript") as TsModule;
        workspaceTsCache.set(key, mod);
        return mod;
      } catch {
        workspaceTsCache.set(key, null);
      }
    }
  }
  if (cachedHostTs !== undefined) return cachedHostTs;
  try {
    const req = createRequire(import.meta.url);
    cachedHostTs = req("typescript") as TsModule;
    return cachedHostTs;
  } catch {
    cachedHostTs = null;
    return null;
  }
}

interface CachedLanguageService {
  workspaceRoot: string;
  tsMod: TsModule;
  service: ts.LanguageService;
  fileVersions: Map<string, { version: number; mtimeMs: number }>;
  lastAccessMs: number;
}

const servicePool = new Map<string, CachedLanguageService>();
const MAX_POOL_SIZE = 4;

function normalizeRoot(root: string): string {
  return path.resolve(root).replace(/\\/g, "/").toLowerCase();
}

function collectProjectFiles(tsMod: TsModule, workspaceRoot: string, seedFile?: string): string[] {
  const tsconfigPath = tsMod.findConfigFile(
    seedFile ? path.dirname(seedFile) : workspaceRoot,
    tsMod.sys.fileExists,
    "tsconfig.json",
  );
  if (tsconfigPath) {
    const configFile = tsMod.readConfigFile(tsconfigPath, tsMod.sys.readFile);
    if (!configFile.error) {
      const parsed = tsMod.parseJsonConfigFileContent(
        configFile.config,
        tsMod.sys,
        path.dirname(tsconfigPath),
      );
      const files = parsed.fileNames.slice(0, 600);
      if (seedFile && !files.some((f) => path.resolve(f) === path.resolve(seedFile))) {
        files.push(path.resolve(seedFile));
      }
      return files;
    }
  }
  const out: string[] = [];
  const skip = new Set(["node_modules", "dist", "build", ".git", ".tedcub-worktrees"]);
  const walk = (dir: string, depth: number) => {
    if (depth > 5 || out.length >= 300) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (TS_EXT_RE.test(e.name)) out.push(full);
    }
  };
  walk(workspaceRoot, 0);
  if (seedFile && !out.some((f) => path.resolve(f) === path.resolve(seedFile))) {
    out.push(path.resolve(seedFile));
  }
  return out;
}

function getOrCreateLanguageService(
  workspaceRoot: string,
  seedFile?: string,
): { tsMod: TsModule; service: ts.LanguageService } | null {
  const tsMod = loadTypeScript(workspaceRoot);
  if (!tsMod) return null;

  const key = normalizeRoot(workspaceRoot);
  const existing = servicePool.get(key);
  if (existing) {
    existing.lastAccessMs = Date.now();
    if (seedFile) {
      const abs = path.resolve(seedFile);
      if (!existing.fileVersions.has(abs) && fs.existsSync(abs)) {
        const mtimeMs = fs.statSync(abs).mtimeMs;
        existing.fileVersions.set(abs, { version: 1, mtimeMs });
      }
    }
    return { tsMod: existing.tsMod, service: existing.service };
  }

  if (servicePool.size >= MAX_POOL_SIZE) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [k, v] of servicePool.entries()) {
      if (v.lastAccessMs < oldestTime) {
        oldestTime = v.lastAccessMs;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      servicePool.get(oldestKey)?.service.dispose();
      servicePool.delete(oldestKey);
    }
  }

  const fileVersions = new Map<string, { version: number; mtimeMs: number }>();
  const initialFiles = collectProjectFiles(tsMod, workspaceRoot, seedFile);
  for (const f of initialFiles) {
    try {
      fileVersions.set(path.resolve(f), { version: 1, mtimeMs: fs.statSync(f).mtimeMs });
    } catch {
      // ignore
    }
  }

  const servicesHost: ts.LanguageServiceHost = {
    getScriptFileNames: () => Array.from(fileVersions.keys()),
    getScriptVersion: (fileName) => {
      const abs = path.resolve(fileName);
      const entry = fileVersions.get(abs);
      try {
        const mtimeMs = fs.statSync(abs).mtimeMs;
        if (!entry) {
          fileVersions.set(abs, { version: 1, mtimeMs });
          return "1";
        }
        if (mtimeMs !== entry.mtimeMs) {
          entry.version += 1;
          entry.mtimeMs = mtimeMs;
        }
        return String(entry.version);
      } catch {
        return String(entry?.version ?? 0);
      }
    },
    getScriptSnapshot: (fileName) => {
      if (!fs.existsSync(fileName)) return undefined;
      return tsMod.ScriptSnapshot.fromString(fs.readFileSync(fileName, "utf8"));
    },
    getCurrentDirectory: () => workspaceRoot,
    getCompilationSettings: () => ({
      target: tsMod.ScriptTarget.ES2022,
      module: tsMod.ModuleKind.NodeNext,
      moduleResolution: tsMod.ModuleResolutionKind.NodeNext,
      allowJs: true,
      checkJs: false,
      strict: false,
      skipLibCheck: true,
      noEmit: true,
      esModuleInterop: true,
      jsx: tsMod.JsxEmit.ReactJSX,
    }),
    getDefaultLibFileName: (options) => tsMod.getDefaultLibFilePath(options),
    fileExists: tsMod.sys.fileExists,
    readFile: tsMod.sys.readFile,
    readDirectory: tsMod.sys.readDirectory,
    directoryExists: tsMod.sys.directoryExists,
    getDirectories: tsMod.sys.getDirectories,
  };

  const service = tsMod.createLanguageService(servicesHost, tsMod.createDocumentRegistry());
  servicePool.set(key, {
    workspaceRoot,
    tsMod,
    service,
    fileVersions,
    lastAccessMs: Date.now(),
  });
  return { tsMod, service };
}

export function disposeCodeGraphPool(): void {
  for (const entry of servicePool.values()) {
    entry.service.dispose();
  }
  servicePool.clear();
}

function hasExportModifier(tsMod: TsModule, node: ts.Node): boolean {
  const mods = tsMod.canHaveModifiers(node) ? tsMod.getModifiers(node) : undefined;
  return Boolean(mods?.some((m) => m.kind === tsMod.SyntaxKind.ExportKeyword));
}

function buildStructuralOutline(lines: string[]): CodeOutlineSymbol[] {
  const symbols: CodeOutlineSymbol[] = [];
  const declRe =
    /^(?:export\s+(?:default\s+)?|pub\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(class|struct|enum|trait|interface|type|function|def|fn|func|const)\s+([A-Za-z_][A-Za-z0-9_]*)/;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    const m = trimmed.match(declRe);
    if (!m) continue;
    const kw = m[1]!;
    if (kw === "const" && !/^export\b/.test(trimmed)) continue;
    const kind: CodeOutlineSymbol["kind"] =
      kw === "class" || kw === "struct"
        ? "class"
        : kw === "interface" || kw === "trait"
          ? "interface"
          : kw === "type"
            ? "type"
            : kw === "enum"
              ? "enum"
              : kw === "const"
                ? "const"
                : "function";
    symbols.push({
      name: m[2]!,
      kind,
      line: i + 1,
      endLine: i + 1,
      exported: /^(?:export|pub)\b/.test(trimmed),
      signature: trimmed.slice(0, 120),
    });
  }
  return symbols;
}

/**
 * 1. `code_outline`: AST symbol skeleton without reading the full file.
 */
export function getCodeOutline(filePath: string, workspaceRoot?: string): {
  file: string;
  lineCount: number;
  symbols: CodeOutlineSymbol[];
  engine: "typescript-compiler-api" | "structural-fallback";
} {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`文件不存在：${abs}`);
  }
  const content = fs.readFileSync(abs, "utf8");
  const lines = content.split(/\r?\n/);

  const tsMod = TS_EXT_RE.test(abs) ? loadTypeScript(workspaceRoot || path.dirname(abs)) : null;
  if (!tsMod) {
    return {
      file: abs,
      lineCount: lines.length,
      symbols: buildStructuralOutline(lines),
      engine: "structural-fallback",
    };
  }

  const sf = tsMod.createSourceFile(abs, content, tsMod.ScriptTarget.Latest, true);
  const symbols: CodeOutlineSymbol[] = [];

  const pushSym = (
    node: ts.Node,
    name: string,
    kind: CodeOutlineSymbol["kind"],
    exported: boolean,
  ) => {
    const start = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    const end = sf.getLineAndCharacterOfPosition(node.getEnd());
    const sigLine = (lines[start.line] || "").trim().slice(0, 120);
    symbols.push({
      name,
      kind,
      line: start.line + 1,
      endLine: end.line + 1,
      exported,
      signature: sigLine,
    });
  };

  const visit = (node: ts.Node) => {
    if (tsMod.isFunctionDeclaration(node) && node.name) {
      pushSym(node, node.name.text, "function", hasExportModifier(tsMod, node));
    } else if (tsMod.isClassDeclaration(node) && node.name) {
      pushSym(node, node.name.text, "class", hasExportModifier(tsMod, node));
      for (const member of node.members) {
        if (tsMod.isMethodDeclaration(member) && member.name) {
          pushSym(
            member,
            `${node.name.text}.${member.name.getText(sf)}`,
            "method",
            hasExportModifier(tsMod, node),
          );
        }
      }
      return;
    } else if (tsMod.isInterfaceDeclaration(node)) {
      pushSym(node, node.name.text, "interface", hasExportModifier(tsMod, node));
    } else if (tsMod.isTypeAliasDeclaration(node)) {
      pushSym(node, node.name.text, "type", hasExportModifier(tsMod, node));
    } else if (tsMod.isEnumDeclaration(node)) {
      pushSym(node, node.name.text, "enum", hasExportModifier(tsMod, node));
    } else if (tsMod.isVariableStatement(node) && hasExportModifier(tsMod, node)) {
      for (const decl of node.declarationList.declarations) {
        if (tsMod.isIdentifier(decl.name)) {
          pushSym(node, decl.name.text, "const", true);
        }
      }
    }
    tsMod.forEachChild(node, visit);
  };
  visit(sf);

  return { file: abs, lineCount: lines.length, symbols, engine: "typescript-compiler-api" };
}

/**
 * 2. `code_diagnostics`: fast syntactic + semantic diagnostics for specific files.
 */
export function getCodeDiagnostics(params: {
  paths: string[];
  workspaceRoot?: string;
}): CodeDiagnosticItem[] {
  const out: CodeDiagnosticItem[] = [];
  for (const rawPath of params.paths) {
    const abs = path.resolve(rawPath);
    if (!fs.existsSync(abs) || !TS_EXT_RE.test(abs)) continue;
    const root = params.workspaceRoot ? path.resolve(params.workspaceRoot) : path.dirname(abs);
    const ctx = getOrCreateLanguageService(root, abs);
    if (!ctx) continue;
    const { tsMod, service } = ctx;
    const diags = [
      ...service.getSyntacticDiagnostics(abs),
      ...service.getSemanticDiagnostics(abs),
    ];
    for (const d of diags) {
      if (!d.file || typeof d.start !== "number") continue;
      const pos = d.file.getLineAndCharacterOfPosition(d.start);
      out.push({
        file: abs,
        line: pos.line + 1,
        column: pos.character + 1,
        severity: d.category === tsMod.DiagnosticCategory.Warning ? "warning" : "error",
        code: `TS${d.code}`,
        message: tsMod.flattenDiagnosticMessageText(d.messageText, " "),
      });
    }
  }
  return out;
}

/**
 * 3. `code_references`: cross-file callers/references at a given 1-indexed line/column.
 */
export function getCodeReferences(params: {
  filePath: string;
  line: number;
  column?: number;
  workspaceRoot?: string;
  limit?: number;
}): CodeReferenceItem[] {
  const abs = path.resolve(params.filePath);
  if (!fs.existsSync(abs) || !TS_EXT_RE.test(abs)) return [];
  const root = params.workspaceRoot ? path.resolve(params.workspaceRoot) : path.dirname(abs);
  const ctx = getOrCreateLanguageService(root, abs);
  if (!ctx) return [];
  const program = ctx.service.getProgram();
  const sf = program?.getSourceFile(abs);
  if (!sf) return [];

  const lineIdx = Math.max(0, params.line - 1);
  const colIdx = Math.max(0, (params.column ?? 1) - 1);
  const offset = sf.getPositionOfLineAndCharacter(lineIdx, colIdx);

  const refs = ctx.service.getReferencesAtPosition(abs, offset) || [];
  const limit = Math.max(1, Math.min(100, params.limit ?? 30));
  const out: CodeReferenceItem[] = [];

  for (const r of refs.slice(0, limit)) {
    const targetSf = program?.getSourceFile(r.fileName);
    if (!targetSf) continue;
    const pos = targetSf.getLineAndCharacterOfPosition(r.textSpan.start);
    const lineText = (targetSf.getFullText().split(/\r?\n/)[pos.line] || "").trim().slice(0, 140);
    out.push({
      file: path.resolve(r.fileName),
      line: pos.line + 1,
      column: pos.character + 1,
      preview: lineText,
      isDefinition: Boolean((r as { isDefinition?: boolean }).isDefinition),
    });
  }
  return out;
}

/**
 * 4. `code_symbol_card`: 1-hop compound semantic card (signature + definition snippet + Top-N callers + diagnostics).
 */
export function getCodeSymbolCard(params: {
  filePath: string;
  symbolOrLine: string | number;
  workspaceRoot?: string;
  callerLimit?: number;
}): CodeSymbolCard {
  const abs = path.resolve(params.filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`文件不存在：${abs}`);
  }
  const outline = getCodeOutline(abs, params.workspaceRoot);
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);

  let targetSym: CodeOutlineSymbol | undefined;
  if (typeof params.symbolOrLine === "number") {
    const targetLine = params.symbolOrLine;
    targetSym = outline.symbols.find(
      (s) => targetLine >= s.line && targetLine <= s.endLine,
    );
  } else {
    const query = params.symbolOrLine.trim().toLowerCase();
    targetSym =
      outline.symbols.find((s) => s.name.toLowerCase() === query) ||
      outline.symbols.find((s) => s.name.toLowerCase().includes(query));
  }

  const lineNum = targetSym?.line ?? (typeof params.symbolOrLine === "number" ? params.symbolOrLine : 1);
  const endLineNum = Math.min(lines.length, targetSym?.endLine ?? Math.min(lines.length, lineNum + 15));
  const snippetLines = lines.slice(Math.max(0, lineNum - 1), Math.min(endLineNum, lineNum + 24));

  const lineText = lines[Math.max(0, lineNum - 1)] || "";
  const symName = targetSym?.name.split(".").pop() || String(params.symbolOrLine);
  const colIdx = symName ? Math.max(0, lineText.indexOf(symName)) + 1 : 1;

  const refs = TS_EXT_RE.test(abs)
    ? getCodeReferences({
        filePath: abs,
        line: lineNum,
        column: colIdx,
        workspaceRoot: params.workspaceRoot,
        limit: params.callerLimit ?? 25,
      })
    : [];

  const callers = refs.filter((r) => !r.isDefinition);
  const callersByDir: Record<string, CodeReferenceItem[]> = {};
  for (const c of callers) {
    const relDir = params.workspaceRoot
      ? path.relative(params.workspaceRoot, path.dirname(c.file)).replace(/\\/g, "/") || "."
      : path.dirname(c.file);
    if (!callersByDir[relDir]) callersByDir[relDir] = [];
    callersByDir[relDir]!.push(c);
  }

  const diagnostics = TS_EXT_RE.test(abs)
    ? getCodeDiagnostics({ paths: [abs], workspaceRoot: params.workspaceRoot }).slice(0, 15)
    : [];

  return {
    symbol: targetSym?.name || String(params.symbolOrLine),
    file: abs,
    line: lineNum,
    signature: targetSym?.signature || lineText.trim(),
    definitionSnippet: snippetLines.join("\n"),
    callerCount: callers.length,
    callersByDir,
    diagnostics,
    engine: outline.engine,
  };
}
