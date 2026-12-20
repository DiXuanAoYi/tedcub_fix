import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFileRefs,
  linkifyMarkdownFileRefs,
  parseFileRef,
  parseFileRefHref,
} from "./file-refs";

const ROUND = [
  "C:\\repo\\packages\\web-chat\\src\\components\\PromptPresetsSafeguard.tsx",
  "C:\\repo\\packages\\web-chat\\src\\styles.css",
  "C:\\repo\\layout-design\\_show.mjs",
  "C:\\repo\\layout-design\\output-layout-dedupe-v4-prototype.html",
];

test("buildFileRefs indexes known files by lowercase basename and ignores virtual targets", () => {
  const refs = buildFileRefs([...ROUND, "diff-preview://path=x", "code-preview://1", ""]);
  assert.ok(refs);
  assert.equal(refs!.byName.get("promptpresetssafeguard.tsx"), ROUND[0]);
  assert.equal(refs!.byName.get("styles.css"), ROUND[1]);
  assert.equal(refs!.byName.size, 4);
  assert.equal(refs!.roundPaths.length, 4);
  assert.equal(buildFileRefs([]), null);
  assert.equal(buildFileRefs(null), null);
});

test("parseFileRef recognises relative / absolute paths with optional :line", () => {
  const rel = parseFileRef("packages/web-chat/src/components/PromptPresetsSafeguard.tsx:132");
  assert.deepEqual(rel, {
    rawPath: "packages/web-chat/src/components/PromptPresetsSafeguard.tsx",
    base: "PromptPresetsSafeguard.tsx",
    hasDir: true,
    line: 132,
  });
  const bare = parseFileRef("styles.css");
  assert.deepEqual(bare, { rawPath: "styles.css", base: "styles.css", hasDir: false, line: undefined });
  const abs = parseFileRef("C:\\repo\\styles.css:42");
  assert.equal(abs?.base, "styles.css");
  assert.equal(abs?.line, 42);
  assert.equal(parseFileRef("not a file"), null);
  // parses syntactically, but never resolves against the registry (hashed build output)
  assert.equal(parseFileRef("index-CIw181IP.js")?.base, "index-CIw181IP.js");
  assert.equal(buildFileRefs(ROUND)!.byName.get("index-ciw181ip.js"), undefined);
});

test("linkifyMarkdownFileRefs rewrites only known files in plain prose", () => {
  const refs = buildFileRefs(ROUND)!;
  const out = linkifyMarkdownFileRefs(
    "改动集中在 packages/web-chat/src/components/PromptPresetsSafeguard.tsx:132 和 styles.css:42，另见 index-CIw181IP.js。",
    refs,
  );
  assert.ok(out.includes("[packages/web-chat/src/components/PromptPresetsSafeguard.tsx:132](fileref://locate?"));
  assert.ok(out.includes("[styles.css:42](fileref://locate?"));
  // unknown / hashed build output stays plain text
  assert.ok(out.endsWith("另见 index-CIw181IP.js。"));
  assert.equal(out.includes("index-CIw181IP.js](fileref"), false);

  // round-trip the generated href
  const m = /\((fileref:\/\/locate\?[^)]+)\)/.exec(out);
  assert.ok(m);
  const parsed = parseFileRefHref(m![1]);
  assert.equal(parsed?.absPath, ROUND[0]);
  assert.equal(parsed?.line, 132);
  assert.equal(parsed?.showDir, true);
});

test("linkifyMarkdownFileRefs never touches code spans, fenced blocks, markdown links or URLs", () => {
  const refs = buildFileRefs(ROUND)!;
  const src = [
    "inline `styles.css:42` stays as code",
    "",
    "```ts",
    "const x = 'styles.css';",
    "```",
    "",
    "see [styles.css](file:///C:/repo/styles.css) and https://example.com/styles.css here",
  ].join("\n");
  const out = linkifyMarkdownFileRefs(src, refs);
  assert.equal(out.includes("fileref://"), false);
  assert.equal(out, src);
});

test("linkifyMarkdownFileRefs is a no-op without a registry", () => {
  const src = "check styles.css:42";
  assert.equal(linkifyMarkdownFileRefs(src, null), src);
});

test("supports Chinese paths and video deliverables (.mp4) without swallowing leading prose verbs", () => {
  const videoPath = "C:\\Users\\13727\\Documents\\Tedcub\\山水画\\天门飞仙\\天门飞仙.mp4";
  const refs = buildFileRefs([videoPath])!;
  assert.deepEqual(parseFileRef("天门飞仙\\天门飞仙.mp4"), {
    rawPath: "天门飞仙\\天门飞仙.mp4",
    base: "天门飞仙.mp4",
    hasDir: true,
    line: undefined,
  });
  const out = linkifyMarkdownFileRefs("已完成，请查看天门飞仙\\天门飞仙.mp4 或天门飞仙.mp4。", refs);
  assert.ok(out.includes("[天门飞仙\\\\天门飞仙.mp4](fileref://locate?"), `got: ${out}`);
  assert.ok(out.includes("或[天门飞仙.mp4](fileref://locate?"), `got: ${out}`);
  assert.ok(!out.includes("[请查看"), `should not swallow prose verb: ${out}`);
});
