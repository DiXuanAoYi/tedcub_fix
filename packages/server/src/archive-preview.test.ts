import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import {
  extractZipEntryBuffer,
  extractZipToDirectory,
  listZipEntriesFromBuffer,
} from "./archive-preview.js";
import { classifyPreviewKind } from "./artifact-preview-paths.js";

function buildTestZip(files: Array<{ name: string; content: Buffer; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const method = f.deflate ? 8 : 0;
    const payload = f.deflate ? zlib.deflateRawSync(f.content) : f.content;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(f.content.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lfh, nameBuf, payload);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(f.content.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);

    cdParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe("Archive Preview & .blend Showroom Classification", () => {
  it("classifies archive formats and .blend cleanly", () => {
    assert.equal(classifyPreviewKind(".zip", "delivery.zip"), "archive");
    assert.equal(classifyPreviewKind(".7z", "pack.7z"), "archive");
    assert.equal(classifyPreviewKind(".gz", "bundle.tar.gz"), "archive");
    assert.equal(classifyPreviewKind(".rar", "assets.rar"), "archive");
    assert.equal(classifyPreviewKind(".blend", "HELIOS-7.blend"), "model3d");
  });

  it("lists, extracts single entries, and safely extracts full ZIP (blocking zip-slip)", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-zip-test-"));
    try {
      const zipPath = path.join(tmpDir, "demo.zip");
      const zipBuf = buildTestZip([
        { name: "README.md", content: Buffer.from("# HELIOS-7\nOK", "utf8"), deflate: true },
        { name: "nested/info.txt", content: Buffer.from("stored content", "utf8"), deflate: false },
        { name: "../evil.txt", content: Buffer.from("should be skipped", "utf8"), deflate: false },
      ]);
      fs.writeFileSync(zipPath, zipBuf);

      const listed = listZipEntriesFromBuffer(zipBuf);
      assert.equal(listed.format, "zip");
      assert.equal(listed.entries.length, 3);

      const entryRes = extractZipEntryBuffer(zipPath, "README.md");
      assert.equal(entryRes.buffer.toString("utf8"), "# HELIOS-7\nOK");

      const outDir = path.join(tmpDir, "out");
      const extracted = extractZipToDirectory(zipPath, outDir);
      assert.equal(extracted.extractedCount, 2);
      assert.equal(fs.readFileSync(path.join(outDir, "README.md"), "utf8"), "# HELIOS-7\nOK");
      assert.equal(fs.readFileSync(path.join(outDir, "nested", "info.txt"), "utf8"), "stored content");
      assert.equal(fs.existsSync(path.join(tmpDir, "evil.txt")), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
