import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyPreviewKind,
  decodeFileUriToLocalPath,
  inferContentType,
  isUnderDir,
  isMacOSPackagePath,
} from "./artifact-preview-paths.js";

test("classifyPreviewKind routes by extension and README fallback", () => {
  assert.equal(classifyPreviewKind(".md"), "markdown");
  assert.equal(classifyPreviewKind(".svg"), "svg");
  assert.equal(classifyPreviewKind(".xlsx"), "spreadsheet");
  assert.equal(classifyPreviewKind(".ts"), "code");
  assert.equal(classifyPreviewKind(".srt"), "text");
  assert.equal(classifyPreviewKind("", "readme"), "markdown");
  assert.equal(classifyPreviewKind(".bin"), "unsupported");
});

test("inferContentType keeps text charsets and octet-stream fallback", () => {
  assert.equal(inferContentType("/a/b/c.png"), "image/png");
  assert.equal(inferContentType("/a/b/c.md"), "text/markdown; charset=utf-8");
  assert.equal(inferContentType("/a/b/c.zzz"), "application/octet-stream");
});

test("isUnderDir rejects sibling-prefix escapes", () => {
  assert.equal(isUnderDir("/tmp/a/b", "/tmp/a"), true);
  assert.equal(isUnderDir("/tmp/ab", "/tmp/a"), false);
});

test("decodeFileUriToLocalPath strips the file:// scheme", () => {
  assert.equal(decodeFileUriToLocalPath("file:///tmp/x%20y.txt"), "/tmp/x y.txt");
});

test("isMacOSPackagePath only flags packages on darwin", () => {
  assert.equal(isMacOSPackagePath("/Applications/Safari.app"), process.platform === "darwin");
});
