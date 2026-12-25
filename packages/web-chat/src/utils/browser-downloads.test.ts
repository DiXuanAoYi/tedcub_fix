import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BROWSER_DOWNLOADS_MAX_ITEMS,
  classifyDownloadCategory,
  clearFinishedDownloads,
  computeDownloadProgress,
  filterDownloads,
  formatDownloadBytes,
  formatDownloadEta,
  formatDownloadSpeed,
  isDangerousDownloadFile,
  reconcileDownloadList,
  recoverStaleDownloads,
  removeDownloadRecord,
  sanitizeDownloadFileName,
  summarizeDownloads,
  upsertDownloadRecord,
  type BrowserDownloadRecord,
} from "./browser-downloads.js";

test("classifyDownloadCategory and dangerous extension heuristics", () => {
  assert.equal(classifyDownloadCategory("report.pdf"), "document");
  assert.equal(classifyDownloadCategory("diagram.PNG"), "image");
  assert.equal(classifyDownloadCategory("backup.tar.gz"), "archive");
  assert.equal(classifyDownloadCategory("Tedcub-Setup.exe"), "installer");
  assert.equal(classifyDownloadCategory("demo.mp4"), "media");
  assert.equal(classifyDownloadCategory("index.ts"), "code");
  assert.equal(classifyDownloadCategory("data.bin", "application/zip"), "archive");
  assert.equal(classifyDownloadCategory("unknown.xyz"), "other");

  assert.equal(isDangerousDownloadFile("setup.exe"), true);
  assert.equal(isDangerousDownloadFile("installer.dmg"), true);
  assert.equal(isDangerousDownloadFile("script.PS1"), true);
  assert.equal(isDangerousDownloadFile("payload.sh"), true);
  assert.equal(isDangerousDownloadFile("notes.pdf"), false);
  assert.equal(isDangerousDownloadFile("photo.png"), false);
  assert.equal(sanitizeDownloadFileName("a/b:c*d?.txt"), "a_b_c_d_.txt");
});

test("formatters compute human-readable bytes, speed, ETA, and progress", () => {
  assert.equal(formatDownloadBytes(0), "0 B");
  assert.equal(formatDownloadBytes(512), "512 B");
  assert.equal(formatDownloadBytes(1536), "1.50 KB");
  assert.equal(formatDownloadBytes(5 * 1024 * 1024), "5.00 MB");
  assert.equal(formatDownloadSpeed(2 * 1024 * 1024), "2.00 MB/s");
  assert.equal(formatDownloadSpeed(0), "");
  assert.equal(formatDownloadEta(42), "42s");
  assert.equal(formatDownloadEta(125), "2m 5s");
  assert.equal(formatDownloadEta(3660), "1h 1m");
  assert.equal(computeDownloadProgress(50, 200), 25);
  assert.equal(computeDownloadProgress(300, 200), 100);
  assert.equal(computeDownloadProgress(50, -1), null);
});

test("upsertDownloadRecord tracks speed, ETA, ordering, and max cap", () => {
  let list: BrowserDownloadRecord[] = [];
  list = upsertDownloadRecord(
    list,
    {
      id: "dl_1",
      tabId: "t1",
      url: "https://example.com/a.zip",
      fileName: "a.zip",
      savePath: "C:\\Downloads\\a.zip",
      state: "in_progress",
      bytesReceived: 1000,
      totalBytes: 5000,
      startedAt: 1000,
    },
    1000,
  );
  list = upsertDownloadRecord(
    list,
    {
      id: "dl_1",
      tabId: "t1",
      url: "https://example.com/a.zip",
      fileName: "a.zip",
      savePath: "C:\\Downloads\\a.zip",
      state: "in_progress",
      bytesReceived: 2000,
      totalBytes: 5000,
      startedAt: 1000,
    },
    2000,
  );
  assert.equal(list.length, 1);
  assert.equal(list[0].speedBytesPerSec, 1000);
  assert.equal(list[0].etaSeconds, 3);

  for (let i = 0; i < BROWSER_DOWNLOADS_MAX_ITEMS + 20; i += 1) {
    list = upsertDownloadRecord(
      list,
      {
        id: `done_${i}`,
        tabId: "t1",
        url: `https://example.com/${i}.txt`,
        fileName: `${i}.txt`,
        savePath: `/tmp/${i}.txt`,
        state: "completed",
        bytesReceived: 10,
        totalBytes: 10,
        startedAt: 100 + i,
      },
      2000 + i,
    );
  }
  assert.equal(list.length, BROWSER_DOWNLOADS_MAX_ITEMS);
  assert.ok(list.some((item) => item.id === "dl_1"));
});

test("reconcile, recover stale, filter, clear, remove, and summarize", () => {
  const local: BrowserDownloadRecord[] = [
    {
      id: "stale_active",
      tabId: "t1",
      url: "https://example.com/old.zip",
      fileName: "old.zip",
      savePath: "/tmp/old.zip",
      state: "in_progress",
      bytesReceived: 50,
      totalBytes: 100,
      startedAt: 100,
    },
    {
      id: "done_1",
      tabId: "t1",
      url: "https://docs.test/guide.pdf",
      fileName: "guide.pdf",
      savePath: "/tmp/guide.pdf",
      state: "completed",
      bytesReceived: 200,
      totalBytes: 200,
      startedAt: 200,
    },
  ];
  const recovered = recoverStaleDownloads(local, "restarted");
  assert.equal(recovered[0].state, "interrupted");
  assert.equal(recovered[0].error, "restarted");

  const reconciled = reconcileDownloadList(
    local,
    [
      {
        id: "live_1",
        tabId: "t2",
        url: "https://cdn.test/video.mp4",
        fileName: "video.mp4",
        savePath: "/tmp/video.mp4",
        state: "in_progress",
        bytesReceived: 250,
        totalBytes: 1000,
        startedAt: 300,
      },
    ],
    400,
    "lost",
  );
  assert.equal(reconciled.find((r) => r.id === "stale_active")?.state, "interrupted");
  assert.equal(reconciled.find((r) => r.id === "live_1")?.state, "in_progress");

  assert.equal(filterDownloads(reconciled, { category: "active" }).length, 1);
  assert.equal(filterDownloads(reconciled, { category: "document" }).length, 1);
  assert.equal(filterDownloads(reconciled, { query: "video" }).length, 1);

  const summary = summarizeDownloads(reconciled);
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.aggregateProgress, 25);

  const onlyActive = clearFinishedDownloads(reconciled);
  assert.equal(onlyActive.length, 1);
  assert.equal(onlyActive[0].id, "live_1");

  const removed = removeDownloadRecord(onlyActive, "live_1");
  assert.equal(removed.length, 0);
});

test("clearFinishedDownloads preserves pending_confirm risky downloads", () => {
  const list: BrowserDownloadRecord[] = [
    {
      id: "pending_1",
      tabId: "t1",
      url: "https://example.com/installer.exe",
      fileName: "installer.exe",
      savePath: "C:\\Downloads\\installer.exe.tedcub-pending",
      state: "pending_confirm",
      bytesReceived: 1024,
      totalBytes: 1024,
      startedAt: 500,
      isDangerous: true,
    },
    {
      id: "done_1",
      tabId: "t1",
      url: "https://example.com/readme.txt",
      fileName: "readme.txt",
      savePath: "C:\\Downloads\\readme.txt",
      state: "completed",
      bytesReceived: 120,
      totalBytes: 120,
      startedAt: 400,
    },
  ];
  const kept = clearFinishedDownloads(list);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].id, "pending_1");
});
