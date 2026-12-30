import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import {
  inspectStorageOverview,
  runStorageCleanup,
  type StorageBucketKey,
} from "./storage-governance.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function makeTempDataDir(prefix = "tedcub-storage-gov-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSizedFile(filePath: string, bytes: number, ageDays = 0): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(bytes, 0x61));
  if (ageDays !== 0) {
    const targetDate = new Date(Date.now() - ageDays * MS_PER_DAY);
    fs.utimesSync(filePath, targetDate, targetDate);
  }
}

function getBucket(
  overview: ReturnType<typeof inspectStorageOverview>,
  key: StorageBucketKey,
) {
  const found = overview.buckets.find((b) => b.key === key);
  assert.ok(found, `Expected bucket ${key} to exist`);
  return found;
}

describe("storage-governance", () => {
  it("handles missing dataDir safely without throwing", () => {
    const missingDir = path.join(os.tmpdir(), `tedcub-missing-${Date.now()}-${Math.random()}`);
    const overview = inspectStorageOverview(missingDir);

    assert.equal(overview.dataDir, path.resolve(missingDir));
    assert.equal(overview.totalBytes, 0);
    assert.equal(overview.totalFiles, 0);
    assert.equal(overview.reclaimableBytes, 0);
    assert.equal(overview.sqliteWalBytes, 0);
    assert.equal(overview.buckets.length, 9);
    assert.ok(!Number.isNaN(Date.parse(overview.scannedAt)));

    const cleanup = runStorageCleanup(missingDir, "all-safe");
    assert.equal(cleanup.action, "all-safe");
    assert.equal(cleanup.freedBytes, 0);
    assert.equal(cleanup.removedFiles, 0);
    assert.equal(cleanup.overview.totalBytes, 0);
  });

  it("computes accurate bucket stats and conservative reclaimableBytes across all 9 buckets", () => {
    const dataDir = makeTempDataDir();
    try {
      // 1. browser-extensions: active + temp/orphan
      writeSizedFile(path.join(dataDir, "browser-extensions", "active-ext", "manifest.json"), 120);
      writeSizedFile(path.join(dataDir, "browser-extensions", "active-ext", "content.js"), 300);
      writeSizedFile(path.join(dataDir, "browser-extensions", "active-ext", "assets", "keep.zip"), 400);
      writeSizedFile(path.join(dataDir, "browser-extensions", "tmp-extract-1", "partial.bin"), 500);
      writeSizedFile(path.join(dataDir, "browser-extensions", ".staging-2", "temp.js"), 600);
      writeSizedFile(path.join(dataDir, "browser-extensions", "broken.crx.part"), 700);
      writeSizedFile(path.join(dataDir, "browser-extensions", "archive.zip"), 800);
      fs.mkdirSync(path.join(dataDir, "browser-extensions", "old-ext", "0.1.0"), { recursive: true });

      // 2. rewind-backups: 2 recent + 1 old (> 7 days)
      writeSizedFile(path.join(dataDir, "rewind-backups", "recent-1.bak"), 1000, 1);
      writeSizedFile(path.join(dataDir, "rewind-backups", "recent-2.bak"), 1000, 2);
      writeSizedFile(path.join(dataDir, "rewind-backups", "nested", "old.bak"), 2500, 10);

      // 3. captures: 31 recent (1 beyond 30) + 1 old (> 14 days, oldest)
      for (let i = 0; i < 31; i++) {
        // Newer files have smaller ageDays
        writeSizedFile(path.join(dataDir, "captures", `cap-${i}.png`), 100, i * 0.01);
      }
      writeSizedFile(path.join(dataDir, "captures", "very-old.png"), 900, 20);

      // 4. uploads
      writeSizedFile(path.join(dataDir, "uploads", "doc.pdf"), 4096);

      // 5. plugins
      writeSizedFile(path.join(dataDir, "plugins", "my-plugin", "index.js"), 2048);

      // 6. diagnostics: 1 recent + 1 old (> 7 days)
      writeSizedFile(path.join(dataDir, "diagnostics", "recent.log"), 300, 2);
      writeSizedFile(path.join(dataDir, "diagnostics", "stale.log"), 1500, 9);

      // 7. chat-db (+ wal > 1MB + shm)
      const walSize = 1024 * 1024 + 512;
      writeSizedFile(path.join(dataDir, "chat.db"), 8192);
      writeSizedFile(path.join(dataDir, "chat.db-wal"), walSize);
      writeSizedFile(path.join(dataDir, "chat.db-shm"), 32768);

      // 8. browser-archive (+ wal)
      writeSizedFile(path.join(dataDir, "browser-archive.sqlite"), 4096);
      writeSizedFile(path.join(dataDir, "browser-archive.sqlite-wal"), 1024);

      // 9. other (protected config + misc dir)
      writeSizedFile(path.join(dataDir, "context-config.json"), 256);
      writeSizedFile(path.join(dataDir, "tedcub-api-keys.json"), 128);
      writeSizedFile(path.join(dataDir, "custom-cache", "misc.dat"), 512);

      const overview = inspectStorageOverview(dataDir);

      const ext = getBucket(overview, "browser-extensions");
      assert.equal(ext.bytes, 120 + 300 + 400 + 500 + 600 + 700 + 800);
      assert.equal(ext.fileCount, 7);
      // active-ext/assets/keep.zip (400) must NOT be reclaimable
      assert.equal(ext.reclaimableBytes, 500 + 600 + 700 + 800);
      assert.equal(ext.cleanable, true);

      const rewind = getBucket(overview, "rewind-backups");
      assert.equal(rewind.bytes, 4500);
      assert.equal(rewind.fileCount, 3);
      assert.equal(rewind.reclaimableBytes, 2500);
      assert.equal(rewind.cleanable, true);

      const captures = getBucket(overview, "captures");
      assert.equal(captures.bytes, 31 * 100 + 900);
      assert.equal(captures.fileCount, 32);
      // 30 newest kept -> 1 recent (100) + 1 very-old (900) are reclaimable
      assert.equal(captures.reclaimableBytes, 1000);
      assert.equal(captures.cleanable, true);

      const uploads = getBucket(overview, "uploads");
      assert.equal(uploads.bytes, 4096);
      assert.equal(uploads.fileCount, 1);
      assert.equal(uploads.reclaimableBytes, 0);
      assert.equal(uploads.cleanable, false);

      const plugins = getBucket(overview, "plugins");
      assert.equal(plugins.bytes, 2048);
      assert.equal(plugins.fileCount, 1);
      assert.equal(plugins.reclaimableBytes, 0);
      assert.equal(plugins.cleanable, false);

      const diag = getBucket(overview, "diagnostics");
      assert.equal(diag.bytes, 1800);
      assert.equal(diag.fileCount, 2);
      assert.equal(diag.reclaimableBytes, 1500);
      assert.equal(diag.cleanable, true);

      const chatDb = getBucket(overview, "chat-db");
      assert.equal(chatDb.bytes, 8192 + walSize + 32768);
      assert.equal(chatDb.fileCount, 3);
      assert.equal(chatDb.reclaimableBytes, walSize);
      assert.equal(chatDb.cleanable, true);

      const archive = getBucket(overview, "browser-archive");
      assert.equal(archive.bytes, 4096 + 1024);
      assert.equal(archive.fileCount, 2);
      assert.equal(archive.reclaimableBytes, 0);
      assert.equal(archive.cleanable, false);

      const other = getBucket(overview, "other");
      assert.equal(other.bytes, 256 + 128 + 512);
      assert.equal(other.fileCount, 3);
      assert.equal(other.reclaimableBytes, 0);
      assert.equal(other.cleanable, false);

      assert.equal(overview.sqliteWalBytes, walSize + 1024);
      assert.equal(
        overview.totalBytes,
        overview.buckets.reduce((acc, b) => acc + b.bytes, 0),
      );
      assert.equal(
        overview.totalFiles,
        overview.buckets.reduce((acc, b) => acc + b.fileCount, 0),
      );
      assert.equal(
        overview.reclaimableBytes,
        overview.buckets.reduce((acc, b) => acc + b.reclaimableBytes, 0),
      );
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("does not mark chat.db-wal <= 1MB as reclaimable", () => {
    const dataDir = makeTempDataDir();
    try {
      writeSizedFile(path.join(dataDir, "chat.db"), 4096);
      writeSizedFile(path.join(dataDir, "chat.db-wal"), 1024 * 1024); // exactly 1MB

      const overview = inspectStorageOverview(dataDir);
      assert.equal(getBucket(overview, "chat-db").reclaimableBytes, 0);
      assert.equal(overview.sqliteWalBytes, 1024 * 1024);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("rewind-prune removes old and excess files and prunes empty subdirectories", () => {
    const dataDir = makeTempDataDir();
    try {
      const rewindDir = path.join(dataDir, "rewind-backups");
      // 4 recent files (ages 0.1, 0.2, 0.3, 0.4 days) + 1 old file (10 days) in nested dir
      writeSizedFile(path.join(rewindDir, "r1.bak"), 100, 0.1);
      writeSizedFile(path.join(rewindDir, "r2.bak"), 200, 0.2);
      writeSizedFile(path.join(rewindDir, "r3.bak"), 300, 0.3);
      writeSizedFile(path.join(rewindDir, "r4.bak"), 400, 0.4);
      writeSizedFile(path.join(rewindDir, "old-session", "nested", "old.bak"), 500, 10);

      const res = runStorageCleanup(dataDir, "rewind-prune", {
        rewindKeepDays: 7,
        rewindKeepFiles: 2,
      });

      assert.equal(res.action, "rewind-prune");
      // Keeps r1 and r2; removes r3 (300), r4 (400), old.bak (500)
      assert.equal(res.removedFiles, 3);
      assert.equal(res.freedBytes, 1200);
      assert.equal(fs.existsSync(path.join(rewindDir, "r1.bak")), true);
      assert.equal(fs.existsSync(path.join(rewindDir, "r2.bak")), true);
      assert.equal(fs.existsSync(path.join(rewindDir, "r3.bak")), false);
      assert.equal(fs.existsSync(path.join(rewindDir, "r4.bak")), false);
      assert.equal(fs.existsSync(path.join(rewindDir, "old-session")), false);
      assert.equal(fs.existsSync(rewindDir), true);
      assert.equal(getBucket(res.overview, "rewind-backups").fileCount, 2);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("captures-prune keeps newest capturesKeepCount files and deletes older ones", () => {
    const dataDir = makeTempDataDir();
    try {
      const capDir = path.join(dataDir, "captures");
      for (let i = 0; i < 6; i++) {
        writeSizedFile(path.join(capDir, `cap-${i}.png`), 100 * (i + 1), i);
      }

      const res = runStorageCleanup(dataDir, "captures-prune", { capturesKeepCount: 3 });

      assert.equal(res.action, "captures-prune");
      assert.equal(res.removedFiles, 3);
      // Deleted cap-3 (400), cap-4 (500), cap-5 (600)
      assert.equal(res.freedBytes, 1500);
      assert.equal(fs.existsSync(path.join(capDir, "cap-0.png")), true);
      assert.equal(fs.existsSync(path.join(capDir, "cap-1.png")), true);
      assert.equal(fs.existsSync(path.join(capDir, "cap-2.png")), true);
      assert.equal(fs.existsSync(path.join(capDir, "cap-3.png")), false);
      assert.equal(getBucket(res.overview, "captures").fileCount, 3);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("diagnostics-prune removes files older than 7 days and keeps recent ones", () => {
    const dataDir = makeTempDataDir();
    try {
      const diagDir = path.join(dataDir, "diagnostics");
      writeSizedFile(path.join(diagDir, "fresh.json"), 200, 1);
      writeSizedFile(path.join(diagDir, "sub", "expired.json"), 800, 8);

      const res = runStorageCleanup(dataDir, "diagnostics-prune");

      assert.equal(res.action, "diagnostics-prune");
      assert.equal(res.removedFiles, 1);
      assert.equal(res.freedBytes, 800);
      assert.equal(fs.existsSync(path.join(diagDir, "fresh.json")), true);
      assert.equal(fs.existsSync(path.join(diagDir, "sub")), false);
      assert.equal(getBucket(res.overview, "diagnostics").reclaimableBytes, 0);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("orphan-extensions removes temp/staging/archives/empty dirs without touching active unpacked extensions", () => {
    const dataDir = makeTempDataDir();
    try {
      const extDir = path.join(dataDir, "browser-extensions");

      // Active flat extension (with an internal zip asset and empty subdir that must be preserved)
      writeSizedFile(path.join(extDir, "ext-flat", "manifest.json"), 100);
      writeSizedFile(path.join(extDir, "ext-flat", "bundle.zip"), 250);
      fs.mkdirSync(path.join(extDir, "ext-flat", "empty-inside-active"), { recursive: true });

      // Active versioned extension + stale empty version folder
      writeSizedFile(path.join(extDir, "ext-ver", "2.0.0", "manifest.json"), 150);
      fs.mkdirSync(path.join(extDir, "ext-ver", "1.0.0"), { recursive: true });

      // Registry metadata file
      writeSizedFile(path.join(extDir, "extensions.json"), 80);

      // Orphans & temps to remove
      writeSizedFile(path.join(extDir, "tmp-install-99", "manifest.json"), 50);
      writeSizedFile(path.join(extDir, "tmp-install-99", "payload.bin"), 450);
      writeSizedFile(path.join(extDir, ".staging-abc", "work.js"), 300);
      writeSizedFile(path.join(extDir, "download.crx"), 600);
      writeSizedFile(path.join(extDir, "download.crx.part"), 700);
      writeSizedFile(path.join(extDir, "partial.part"), 200);
      writeSizedFile(path.join(extDir, "pkg.zip"), 900);
      fs.mkdirSync(path.join(extDir, "empty-orphan-dir"), { recursive: true });

      const res = runStorageCleanup(dataDir, "orphan-extensions");

      assert.equal(res.action, "orphan-extensions");
      assert.equal(res.removedFiles, 7);
      assert.equal(res.freedBytes, 50 + 450 + 300 + 600 + 700 + 200 + 900);

      // Active extensions & metadata untouched
      assert.equal(fs.existsSync(path.join(extDir, "ext-flat", "manifest.json")), true);
      assert.equal(fs.existsSync(path.join(extDir, "ext-flat", "bundle.zip")), true);
      assert.equal(fs.existsSync(path.join(extDir, "ext-flat", "empty-inside-active")), true);
      assert.equal(fs.existsSync(path.join(extDir, "ext-ver", "2.0.0", "manifest.json")), true);
      assert.equal(fs.existsSync(path.join(extDir, "extensions.json")), true);

      // Orphans & empty version folders removed
      assert.equal(fs.existsSync(path.join(extDir, "ext-ver", "1.0.0")), false);
      assert.equal(fs.existsSync(path.join(extDir, "tmp-install-99")), false);
      assert.equal(fs.existsSync(path.join(extDir, ".staging-abc")), false);
      assert.equal(fs.existsSync(path.join(extDir, "download.crx")), false);
      assert.equal(fs.existsSync(path.join(extDir, "download.crx.part")), false);
      assert.equal(fs.existsSync(path.join(extDir, "partial.part")), false);
      assert.equal(fs.existsSync(path.join(extDir, "pkg.zip")), false);
      assert.equal(fs.existsSync(path.join(extDir, "empty-orphan-dir")), false);
      assert.equal(getBucket(res.overview, "browser-extensions").reclaimableBytes, 0);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("sqlite-optimize checkpoints real WAL chat.db, supports checkpointDb hook, and catches errors safely", () => {
    const dataDir = makeTempDataDir();
    let db: DatabaseSync | null = null;
    try {
      // Create a real WAL-mode SQLite database with active WAL frames while connection stays open
      const dbPath = path.join(dataDir, "chat.db");
      const walPath = path.join(dataDir, "chat.db-wal");
      db = new DatabaseSync(dbPath);
      db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
      db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT);");
      const insert = db.prepare("INSERT INTO messages (body) VALUES (?)");
      const update = db.prepare("UPDATE messages SET body = ? WHERE id = 1");
      insert.run("x".repeat(4096));
      for (let i = 0; i < 60; i++) {
        update.run(`v${i}-` + "y".repeat(4096));
      }

      const walBefore = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
      assert.ok(walBefore > 0, `Expected non-empty WAL before optimize, got ${walBefore}`);

      const res = runStorageCleanup(dataDir, "sqlite-optimize");
      assert.equal(res.action, "sqlite-optimize");
      assert.equal(res.removedFiles, 0);
      assert.equal(fs.existsSync(dbPath), true);

      const walAfter = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
      assert.equal(walAfter, 0, `Expected WAL to be truncated to 0, got ${walAfter}`);
      assert.ok(res.freedBytes > 0, `Expected freedBytes > 0 after WAL truncation, got ${res.freedBytes}`);

      db.close();
      db = null;

      // Verify data in chat.db is completely intact
      const verifyDb = new DatabaseSync(dbPath);
      const row = verifyDb.prepare("SELECT COUNT(*) AS c FROM messages").get() as { c: number };
      verifyDb.close();
      assert.equal(row.c, 1);

      // Verify custom checkpointDb hook is invoked
      let hookCalled = 0;
      const hookRes = runStorageCleanup(dataDir, "sqlite-optimize", {
        checkpointDb: () => {
          hookCalled += 1;
        },
      });
      assert.equal(hookCalled, 1);
      assert.ok(hookRes.details.some((d) => d.includes("custom checkpointDb")));

      // Verify throwing checkpointDb hook is caught safely
      const errRes = runStorageCleanup(dataDir, "sqlite-optimize", {
        checkpointDb: () => {
          throw new Error("simulated lock");
        },
      });
      assert.equal(errRes.action, "sqlite-optimize");
      assert.ok(errRes.details.some((d) => d.includes("simulated lock")));
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("sqlite-optimize safely handles corrupt chat.db without throwing or deleting it", () => {
    const dataDir = makeTempDataDir();
    try {
      const dbPath = path.join(dataDir, "chat.db");
      fs.writeFileSync(dbPath, "not-a-valid-sqlite-file", "utf8");

      const res = runStorageCleanup(dataDir, "sqlite-optimize");
      assert.equal(res.action, "sqlite-optimize");
      assert.equal(res.removedFiles, 0);
      assert.equal(fs.existsSync(dbPath), true);
      assert.equal(fs.readFileSync(dbPath, "utf8"), "not-a-valid-sqlite-file");
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("all-safe aggregates all 5 cleanup actions and never deletes protected configs or user data", () => {
    const dataDir = makeTempDataDir();
    try {
      // Protected & user data
      writeSizedFile(path.join(dataDir, "context-config.json"), 128);
      writeSizedFile(path.join(dataDir, "tedcub-api-keys.json"), 64);
      writeSizedFile(path.join(dataDir, "uploads", "avatar.png"), 512);
      writeSizedFile(path.join(dataDir, "plugins", "p1", "main.js"), 256);
      writeSizedFile(path.join(dataDir, "browser-archive.sqlite"), 1024);
      writeSizedFile(path.join(dataDir, "browser-extensions", "active", "manifest.json"), 90);

      // Cleanable items across all cleanable buckets
      writeSizedFile(path.join(dataDir, "rewind-backups", "keep.bak"), 100, 1);
      writeSizedFile(path.join(dataDir, "rewind-backups", "old.bak"), 500, 12);
      writeSizedFile(path.join(dataDir, "captures", "new.png"), 100, 0.1);
      writeSizedFile(path.join(dataDir, "captures", "old.png"), 400, 2);
      writeSizedFile(path.join(dataDir, "diagnostics", "stale.log"), 300, 9);
      writeSizedFile(path.join(dataDir, "browser-extensions", "tmp-bad", "a.bin"), 200);

      let checkpointCalled = false;
      const res = runStorageCleanup(dataDir, "all-safe", {
        rewindKeepDays: 7,
        capturesKeepCount: 1,
        checkpointDb: () => {
          checkpointCalled = true;
        },
      });

      assert.equal(res.action, "all-safe");
      assert.equal(checkpointCalled, true);
      assert.equal(res.removedFiles, 4);
      assert.equal(res.freedBytes, 500 + 400 + 300 + 200);
      assert.ok(res.details.length >= 5);

      // Protected files & active data strictly preserved
      assert.equal(fs.existsSync(path.join(dataDir, "context-config.json")), true);
      assert.equal(fs.existsSync(path.join(dataDir, "tedcub-api-keys.json")), true);
      assert.equal(fs.existsSync(path.join(dataDir, "uploads", "avatar.png")), true);
      assert.equal(fs.existsSync(path.join(dataDir, "plugins", "p1", "main.js")), true);
      assert.equal(fs.existsSync(path.join(dataDir, "browser-archive.sqlite")), true);
      assert.equal(
        fs.existsSync(path.join(dataDir, "browser-extensions", "active", "manifest.json")),
        true,
      );

      // Post-cleanup overview reflects 0 reclaimable bytes
      assert.equal(res.overview.reclaimableBytes, 0);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("measures all buckets consistently when dataDir itself is a symlink/junction", () => {
    const realDir = makeTempDataDir("tedcub-real-");
    const linkParent = makeTempDataDir("tedcub-link-");
    const linkDir = path.join(linkParent, "data-link");
    try {
      writeSizedFile(path.join(realDir, "context-config.json"), 256);
      writeSizedFile(path.join(realDir, "uploads", "doc.bin"), 512);
      writeSizedFile(path.join(realDir, "diagnostics", "old.log"), 300, 10);

      fs.symlinkSync(realDir, linkDir, process.platform === "win32" ? "junction" : "dir");

      const overview = inspectStorageOverview(linkDir);
      assert.equal(getBucket(overview, "other").bytes, 256);
      assert.equal(getBucket(overview, "other").fileCount, 1);
      assert.equal(getBucket(overview, "uploads").bytes, 512);
      assert.equal(getBucket(overview, "diagnostics").reclaimableBytes, 300);
      assert.equal(overview.totalBytes, 256 + 512 + 300);
    } finally {
      fs.rmSync(linkParent, { recursive: true, force: true });
      fs.rmSync(realDir, { recursive: true, force: true });
    }
  });

  it("never traverses or deletes symlinked directories pointing outside dataDir", () => {
    const dataDir = makeTempDataDir("tedcub-symlink-safe-");
    const outsideDir = makeTempDataDir("tedcub-outside-");
    try {
      const outsideSecret = path.join(outsideDir, "secret.txt");
      writeSizedFile(outsideSecret, 1024, 30);

      const rewindDir = path.join(dataDir, "rewind-backups");
      const extTempDir = path.join(dataDir, "browser-extensions", "tmp-with-link");
      fs.mkdirSync(rewindDir, { recursive: true });
      fs.mkdirSync(extTempDir, { recursive: true });
      writeSizedFile(path.join(extTempDir, "local.bin"), 100);

      const linkType = process.platform === "win32" ? "junction" : "dir";
      fs.symlinkSync(outsideDir, path.join(rewindDir, "linked-outside"), linkType);
      fs.symlinkSync(outsideDir, path.join(extTempDir, "linked-outside"), linkType);

      const overview = inspectStorageOverview(dataDir);
      assert.equal(getBucket(overview, "rewind-backups").bytes, 0);
      assert.equal(getBucket(overview, "browser-extensions").bytes, 100);

      const res = runStorageCleanup(dataDir, "all-safe");
      assert.equal(fs.existsSync(outsideSecret), true);
      assert.equal(fs.readFileSync(outsideSecret).length, 1024);
      // Local file inside tmp-with-link was deleted, but dir itself remains because of skipped symlink
      assert.equal(fs.existsSync(path.join(extTempDir, "local.bin")), false);
      assert.equal(fs.existsSync(extTempDir), true);
      assert.ok(
        res.details.some((d) => d.includes("removed 0 temp dir(s)")),
        `Expected accurate temp dir count in details, got: ${JSON.stringify(res.details)}`,
      );
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("falls back to safe defaults on negative or NaN retention options without wiping files", () => {
    const dataDir = makeTempDataDir();
    try {
      writeSizedFile(path.join(dataDir, "rewind-backups", "recent.bak"), 200, 1);
      writeSizedFile(path.join(dataDir, "captures", "recent.png"), 300, 1);

      const rewindRes = runStorageCleanup(dataDir, "rewind-prune", {
        rewindKeepDays: -5,
        rewindKeepFiles: -10,
      });
      assert.equal(rewindRes.removedFiles, 0);
      assert.equal(fs.existsSync(path.join(dataDir, "rewind-backups", "recent.bak")), true);

      const capRes = runStorageCleanup(dataDir, "captures-prune", {
        capturesKeepCount: Number.NaN,
      });
      assert.equal(capRes.removedFiles, 0);
      assert.equal(fs.existsSync(path.join(dataDir, "captures", "recent.png")), true);

      const capNegRes = runStorageCleanup(dataDir, "captures-prune", {
        capturesKeepCount: -1,
      });
      assert.equal(capNegRes.removedFiles, 0);
      assert.equal(fs.existsSync(path.join(dataDir, "captures", "recent.png")), true);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("enforces default 200-file rewind-backups limit in overview and rewind-prune", () => {
    const dataDir = makeTempDataDir();
    try {
      const rewindDir = path.join(dataDir, "rewind-backups");
      for (let i = 0; i < 205; i++) {
        // All recent (< 7 days), differing slightly in mtime
        writeSizedFile(path.join(rewindDir, `r-${String(i).padStart(3, "0")}.bak`), 100, i * 0.001);
      }

      const overview = inspectStorageOverview(dataDir);
      const rewind = getBucket(overview, "rewind-backups");
      assert.equal(rewind.fileCount, 205);
      assert.equal(rewind.reclaimableBytes, 500);

      const res = runStorageCleanup(dataDir, "rewind-prune");
      assert.equal(res.removedFiles, 5);
      assert.equal(res.freedBytes, 500);
      assert.equal(getBucket(res.overview, "rewind-backups").fileCount, 200);
      assert.equal(getBucket(res.overview, "rewind-backups").reclaimableBytes, 0);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("sqlite-optimize reports partial/busy checkpoint safely when another connection holds a read transaction", () => {
    const dataDir = makeTempDataDir();
    let reader: DatabaseSync | null = null;
    let writer: DatabaseSync | null = null;
    try {
      const dbPath = path.join(dataDir, "chat.db");
      writer = new DatabaseSync(dbPath);
      writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
      writer.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, v TEXT);");
      writer.prepare("INSERT INTO items (v) VALUES (?)").run("init");

      // Hold an open read transaction snapshot on reader
      reader = new DatabaseSync(dbPath);
      reader.exec("BEGIN;");
      reader.prepare("SELECT * FROM items").get();

      // Write additional WAL frames after reader's snapshot so TRUNCATE cannot finish
      const upd = writer.prepare("UPDATE items SET v = ? WHERE id = 1");
      for (let i = 0; i < 10; i++) {
        upd.run(`v${i}-` + "z".repeat(2048));
      }

      const res = runStorageCleanup(dataDir, "sqlite-optimize");
      assert.equal(res.action, "sqlite-optimize");
      assert.equal(res.removedFiles, 0);
      assert.equal(fs.existsSync(dbPath), true);
      assert.ok(
        res.details.some((d) => d.includes("partial/busy") || d.includes("busy=")),
        `Expected busy checkpoint detail, got: ${JSON.stringify(res.details)}`,
      );
    } finally {
      if (reader) {
        try {
          reader.exec("COMMIT;");
          reader.close();
        } catch {
          // ignore
        }
      }
      if (writer) {
        try {
          writer.close();
        } catch {
          // ignore
        }
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
