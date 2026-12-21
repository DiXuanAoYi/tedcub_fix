import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { LocalSopStorage } from "./storage.js";

function withStorage(fn: (storage: LocalSopStorage, dataDir: string) => void) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-upload-delete-"));
  const storage = new LocalSopStorage(dataDir);
  try {
    fn(storage, dataDir);
  } finally {
    try {
      (storage as unknown as { db?: { close?: () => void } }).db?.close?.();
    } catch {}
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test("LocalSopStorage.deleteUploadIfUnreferenced removes orphan upload and protects referenced ones", () => {
  withStorage((storage, dataDir) => {
    const uploadsDir = path.join(dataDir, "uploads");

    // 1. Orphan upload is deleted from disk
    const orphan = storage.saveUpload({
      name: "temp-shot.png",
      mimeType: "image/png",
      buffer: Buffer.from("png-bytes"),
      kind: "image",
    });
    assert.ok(orphan.storageName);
    const orphanPath = path.join(uploadsDir, orphan.storageName!);
    assert.ok(fs.existsSync(orphanPath));
    assert.deepEqual(storage.deleteUploadIfUnreferenced(orphan.storageName!), {
      status: "deleted",
      storageName: orphan.storageName!,
    });
    assert.ok(!fs.existsSync(orphanPath));

    // Deleting again returns not_found
    assert.deepEqual(storage.deleteUploadIfUnreferenced(orphan.storageName!), {
      status: "not_found",
      storageName: orphan.storageName!,
    });

    // 2. Upload referenced by message attachments_json is kept
    const attRef = storage.saveUpload({
      name: "截图 1.png",
      mimeType: "image/png",
      buffer: Buffer.from("png-ref"),
      kind: "image",
    });
    storage.appendMessage("room_1", {
      id: "msg_1",
      segmentId: "seg_001",
      role: "user",
      content: "看下这张图",
      attachments: [attRef],
      estimatedTokens: 10,
      createdAt: new Date().toISOString(),
    });
    const attRefPath = path.join(uploadsDir, attRef.storageName!);
    assert.equal(storage.isUploadReferenced(attRef.storageName!), true);
    assert.equal(storage.deleteUploadIfUnreferenced(attRef.storageName!).status, "referenced");
    assert.ok(fs.existsSync(attRefPath));

    // 3. Upload referenced by /api/uploads/<encoded> URL inside message content is kept
    const urlRef = storage.saveUpload({
      name: "中文文档.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("doc-ref"),
      kind: "file",
    });
    storage.appendMessage("room_1", {
      id: "msg_2",
      segmentId: "seg_001",
      role: "assistant",
      content: `见附件：/api/uploads/${encodeURIComponent(urlRef.storageName!)}`,
      estimatedTokens: 10,
      createdAt: new Date().toISOString(),
    });
    const urlRefPath = path.join(uploadsDir, urlRef.storageName!);
    assert.equal(storage.isUploadReferenced(urlRef.storageName!), true);
    assert.equal(storage.deleteUploadIfUnreferenced(urlRef.storageName!).status, "referenced");
    assert.ok(fs.existsSync(urlRefPath));

    // 4. Path traversal is rejected
    assert.equal(storage.deleteUploadIfUnreferenced("../data.sqlite").status, "invalid");
  });
});
