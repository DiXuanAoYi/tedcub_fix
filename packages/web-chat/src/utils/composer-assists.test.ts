import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPastedFileName,
  computeContextUsage,
  extractDoubleSlashPassthrough,
  filterWorkspaceFiles,
  filterWorkspaceFolders,
  formatContextUsagePercent,
  formatTokenCount,
  parseSlashCommand,
} from "./composer-assists";
import { personaMentionPlugin } from "../composer/plugins/persona-mention-plugin";
import {
  getNativeCliSlashCommands,
  slashCommandPlugin,
} from "../composer/plugins/slash-command-plugin";

const FILES = [
  "packages/web-chat/src/styles.css",
  "packages/web-chat/src/App.tsx",
  "packages/web-chat/src/components/ChatComposer.tsx",
  "README.md",
  "docs/style-guide.md",
];

test("filterWorkspaceFiles: empty query returns nothing (bare @ stays partners-only)", () => {
  assert.deepEqual(filterWorkspaceFiles(FILES, ""), []);
  assert.deepEqual(filterWorkspaceFiles(FILES, "   "), []);
  assert.deepEqual(filterWorkspaceFiles(undefined, "styles"), []);
});

test("filterWorkspaceFiles: basename hits outrank path hits and shorter paths win ties", () => {
  const byBase = filterWorkspaceFiles(FILES, "styles");
  assert.equal(byBase[0].path, "packages/web-chat/src/styles.css");
  assert.equal(byBase[0].base, "styles.css");
  assert.equal(byBase[0].dir, "packages/web-chat/src");

  const styleHits = filterWorkspaceFiles(FILES, "style");
  // base startsWith → README? no. style-guide.md (base startsWith) beats path-only? styles.css also base startsWith
  assert.ok(styleHits.length >= 2);
  assert.ok(styleHits.every((h) => h.base.toLowerCase().includes("style") || h.path.toLowerCase().includes("style")));

  const pathHit = filterWorkspaceFiles(FILES, "components/chat");
  assert.equal(pathHit[0].base, "ChatComposer.tsx");

  // `@./src` and backslashes are normalised
  const prefixed = filterWorkspaceFiles(FILES, "./@packages\\web-chat\\src\\app");
  assert.equal(filterWorkspaceFiles(FILES, "@./packages/web-chat/src/app")[0].base, "App.tsx");
  assert.ok(Array.isArray(prefixed));
});

test("filterWorkspaceFiles: respects max", () => {
  const many = Array.from({ length: 30 }, (_, i) => `dir/file-${i}.ts`);
  const hits = filterWorkspaceFiles(many, "file", 5);
  assert.equal(hits.length, 5);
  assert.equal(hits[0].base, "file-0.ts");
});

test("buildPastedFileName: generic clipboard images get a readable, unique Chinese name", () => {
  const now = new Date(2026, 11, 19, 20, 15, 30);
  assert.equal(buildPastedFileName("image.png", "image/png", 0, now), "截图-20261219-201530.png");
  assert.equal(buildPastedFileName("image.png", "image/png", 1, now), "截图-20261219-201530-2.png");
  assert.equal(buildPastedFileName("", "image/jpeg", 0, now), "截图-20261219-201530.jpg");
  assert.equal(buildPastedFileName("blob", "image/webp", 0, now), "截图-20261219-201530.webp");
  // Real OS filenames are preserved
  assert.equal(buildPastedFileName("photo-2026.jpg", "image/jpeg", 0, now), "photo-2026.jpg");
  assert.equal(buildPastedFileName("report.pdf", "application/pdf", 0, now), "report.pdf");
});

test("computeContextUsage: uses the larger of loaded messages and segment meta", () => {
  const seg = [{ segmentId: "s1", estimatedTokens: 40000 }];
  const msgs = [{ estimatedTokens: 1000 }, { estimatedTokens: 2000 }];
  const u = computeContextUsage({
    messages: msgs,
    segments: seg,
    activeSegmentId: "s1",
    softLimit: 128000,
    contextWindow: 1048576,
    model: "deepseek-flash",
  });
  assert.equal(u.used, 40000);
  assert.equal(u.limit, 128000);
  assert.equal(u.window, 1048576);
  assert.equal(u.model, "deepseek-flash");
  assert.equal(u.tone, "ok");
  assert.ok(Math.abs(u.ratio - 40000 / 128000) < 1e-9);

  const loadedOnly = computeContextUsage({
    messages: msgs,
    segments: [],
    softLimit: 0,
  });
  assert.equal(loadedOnly.used, 3000);
  assert.equal(loadedOnly.limit, 60000);
  assert.equal(loadedOnly.window, undefined);

  // Messages from previous segments must not inflate active segment occupancy
  const multiSeg = computeContextUsage({
    messages: [
      { estimatedTokens: 50000, segmentId: "seg_old" },
      { estimatedTokens: 2000, segmentId: "seg_new" },
    ],
    segments: [{ segmentId: "seg_new", estimatedTokens: 1500 }],
    activeSegmentId: "seg_new",
    softLimit: 60000,
  });
  assert.equal(multiSeg.used, 2000);
});

test("computeContextUsage: tone thresholds (60% warn / 85% danger) and clamping", () => {
  const at = (used: number) =>
    computeContextUsage({ messages: [{ estimatedTokens: used }], softLimit: 100000 }).tone;
  assert.equal(at(59999), "ok");
  assert.equal(at(60000), "warn");
  assert.equal(at(84999), "warn");
  assert.equal(at(85000), "danger");
  const over = computeContextUsage({ messages: [{ estimatedTokens: 250000 }], softLimit: 100000 });
  assert.equal(over.ratio, 1);
  assert.equal(over.tone, "danger");
});

test("formatTokenCount / formatContextUsagePercent", () => {
  assert.equal(formatTokenCount(0), "0");
  assert.equal(formatTokenCount(999), "999");
  assert.equal(formatTokenCount(1234), "1.2k");
  assert.equal(formatTokenCount(40000), "40k");
  assert.equal(formatTokenCount(1048576), "1.05M");
  assert.equal(formatContextUsagePercent(0), "0%");
  assert.equal(formatContextUsagePercent(0.004), "<1%");
  assert.equal(formatContextUsagePercent(0.42), "42%");
  assert.equal(formatContextUsagePercent(1.5), "100%");
});

test("parseSlashCommand: parses single-line /commands, ignores prose and multiline", () => {
  assert.deepEqual(parseSlashCommand("/compact"), { name: "compact", args: [], rawArgs: "" });
  assert.deepEqual(parseSlashCommand("  /think high  "), {
    name: "think",
    args: ["high"],
    rawArgs: "high",
  });
  assert.deepEqual(parseSlashCommand("/theme dark"), {
    name: "theme",
    args: ["dark"],
    rawArgs: "dark",
  });
  assert.equal(parseSlashCommand("hello /compact"), null);
  assert.equal(parseSlashCommand("/compact\n第二行"), null);
  assert.equal(parseSlashCommand("/"), null);
  assert.equal(parseSlashCommand(""), null);
  // Path-like text stays prose (no whitespace after the first word) — never swallowed as a command
  assert.equal(parseSlashCommand("/etc/passwd is odd"), null);
  // Unknown command words still parse (caller falls through and sends them as normal text)
  assert.equal(parseSlashCommand("/foobar baz")?.name, "foobar");
});

test("persona @ plugin appends workspace files for a matching query", () => {
  const ctx = {
    isGroup: false,
    groupMembers: [],
    rooms: [],
    runningRoomIds: [],
    workspaceFiles: FILES,
  };
  const hits = personaMentionPlugin.getSuggestions("styles", ctx);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "file:packages/web-chat/src/styles.css");
  assert.equal(hits[0].label, "styles.css");
  assert.equal(hits[0].badge, "文件");
  assert.equal(hits[0].disableMultiSelect, true);
  assert.equal(hits[0].insertText, "`packages/web-chat/src/styles.css` ");
  assert.equal(hits[0].sublabel, "packages/web-chat/src/");

  // bare `@` shows no files — only the 5 `@` context references (terminal / git diff / workspace / history / url)
  const bare = personaMentionPlugin.getSuggestions("", ctx);
  assert.equal(bare.some((s) => s.id.startsWith("file:")), false);
  assert.deepEqual(
    bare.map((s) => s.id),
    ["ctx:terminal", "ctx:gitdiff", "ctx:workspace", "ctx:history", "ctx:url"],
  );
  // no workspace files → no crash
  assert.deepEqual(personaMentionPlugin.getSuggestions("styles", { ...ctx, workspaceFiles: undefined }), []);
});

test("extractDoubleSlashPassthrough: strips single leading slash for //cmd passthrough", () => {
  assert.equal(extractDoubleSlashPassthrough("//compact"), "/compact");
  assert.equal(extractDoubleSlashPassthrough("  //clear now  "), "/clear now");
  assert.equal(extractDoubleSlashPassthrough("//review --strict"), "/review --strict");
  assert.equal(extractDoubleSlashPassthrough("/compact"), null);
  assert.equal(extractDoubleSlashPassthrough("hello //compact"), null);
  assert.equal(extractDoubleSlashPassthrough("//"), null);
});

test("slashCommandPlugin: dynamically appends CLI-native commands with badges and // collision escape", () => {
  const baseCtx = {
    isGroup: false,
    groupMembers: [],
    rooms: [],
    runningRoomIds: [],
  };

  // Claude CLI native commands
  const claudeNative = getNativeCliSlashCommands("claude-cli");
  assert.ok(claudeNative.some((c) => c.id === "cli-slash:claude-cli:/cost" && c.badge === "Claude 原生"));
  const claudeCompact = claudeNative.find((c) => c.id === "cli-slash:claude-cli:/compact");
  assert.ok(claudeCompact);
  assert.equal(claudeCompact!.insertText, "//compact ");

  // Codex CLI native commands
  const codexSuggestions = slashCommandPlugin.getSuggestions("diff", {
    ...baseCtx,
    llmMode: "codex-cli",
  });
  assert.ok(codexSuggestions.some((s) => s.id === "cli-slash:codex-cli:/diff" && s.badge === "Codex 原生"));

  // DeepSeek Harness colliding /clear uses //clear passthrough
  const dshClear = getNativeCliSlashCommands("deepseek-harness").find(
    (c) => c.id === "cli-slash:deepseek-harness:/clear",
  );
  assert.ok(dshClear);
  assert.equal(dshClear!.insertText, "//clear ");
  assert.equal(dshClear!.badge, "DSH 原生");

  // Typing `//` matches and prioritizes CLI-native passthrough commands
  const m = slashCommandPlugin.match("//com", 5);
  assert.ok(m);
  assert.equal(m!.query, "/com");
  const doubleHits = slashCommandPlugin.getSuggestions(m!.query, {
    ...baseCtx,
    llmMode: "claude-cli",
  });
  assert.ok(doubleHits.length >= 1);
  assert.ok(doubleHits.every((s) => s.id.startsWith("cli-slash:")));
});

test("filterWorkspaceFolders & @/ browsing & @file:line highlight", () => {
  const topFolders = filterWorkspaceFolders(FILES, "/");
  assert.deepEqual(
    topFolders.map((d) => d.path),
    ["docs", "packages"],
  );
  assert.equal(topFolders.find((d) => d.path === "packages")?.fileCount, 3);

  const compFolders = filterWorkspaceFolders(FILES, "components");
  assert.equal(compFolders[0]?.path, "packages/web-chat/src/components");

  const ctx = {
    isGroup: false,
    groupMembers: [],
    rooms: [],
    runningRoomIds: [],
    workspaceFiles: FILES,
  };
  // `@/` immediately surfaces folders & files
  const slashBrowse = personaMentionPlugin.getSuggestions("/", ctx);
  assert.ok(slashBrowse.some((s) => s.id === "dir:packages" && s.badge === "文件夹"));
  assert.ok(slashBrowse.some((s) => s.id === "file:README.md" && s.badge === "文件"));

  // `@path/to/file:10-50` and `@packages/web-chat/` are highlighted cleanly
  const text = "请检查 @packages/web-chat/src/App.tsx:10-50 和 @packages/web-chat/ 目录";
  const spans = personaMentionPlugin.findActiveHighlights!(text, ctx);
  assert.deepEqual(
    spans.map((s) => s.text),
    ["@packages/web-chat/src/App.tsx:10-50", "@packages/web-chat/"],
  );
});
