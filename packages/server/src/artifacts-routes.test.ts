import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { registerArtifactRoutes } from "./routes/artifacts-routes.js";
import { computeLineDiff } from "./diagnostics-export.js";

function makeEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-artifacts-test-"));
  const dataDir = path.join(root, "data");
  const protoRoot = path.join(root, "proto");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(protoRoot, { recursive: true });

  const uploads = new Map<string, string>();
  const referenced = new Set<string>();
  const activeUploads = new Set<string>();
  const saveCalls: Array<Record<string, unknown>> = [];
  const kernel = {
    saveUpload: (opts: Record<string, unknown>) => {
      saveCalls.push(opts);
      return { id: "att_1", name: opts.name, kind: opts.kind, mimeType: opts.mimeType };
    },
    resolveUploadPath: (name: string) => uploads.get(name) ?? null,
    deleteUploadIfUnreferenced: (name: string) => {
      const safe = path.basename(name || "");
      if (!safe || safe !== name || safe.includes("..") || safe.includes("/") || safe.includes("\\")) {
        return { status: "invalid", storageName: name };
      }
      const p = uploads.get(safe);
      if (!p || !fs.existsSync(p)) {
        return { status: "not_found", storageName: safe };
      }
      if (referenced.has(safe)) {
        return { status: "referenced", storageName: safe };
      }
      fs.unlinkSync(p);
      uploads.delete(safe);
      return { status: "deleted", storageName: safe };
    },
    getConfig: () => ({ sopHubDir: undefined }),
    getFallbackWorkspaceDir: () => path.join(root, "fallback"),
  };
  const policy = { preset: "standard", allowedDirectories: [] as string[] };
  const engine = { authManager: { getPolicy: () => policy } };
  const deps = {
    kernel,
    engine,
    prototypeRoot: protoRoot,
    defaultDataDir: dataDir,
    computeLineDiff,
    isUploadInActiveTurn: (name: string) => activeUploads.has(name),
  } as any;
  const app = new Hono();
  registerArtifactRoutes(app, deps);
  return { app, root, dataDir, protoRoot, uploads, referenced, activeUploads, saveCalls };
}

function writeFile(dir: string, name: string, content: string | Buffer): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

test("registerArtifactRoutes registers the full uploads/artifacts surface", () => {
  const { app } = makeEnv();
  const routes = app.routes.map((r) => `${r.method} ${r.path}`);
  const expected = [
    "POST /api/uploads",
    "GET /api/uploads/:name",
    "DELETE /api/uploads/:name",
    "GET /api/artifacts/meta",
    "GET /api/artifacts/raw",
    "GET /api/artifacts/audio-peaks",
    "GET /api/artifacts/video-frame",
    "GET /api/artifacts/siblings",
    "POST /api/artifacts/reveal",
    "GET /api/artifacts/diff",
    "GET /api/rooms/:id/deliverables",
    "GET /api/rooms/:id/deliverables/export.html",
  ];
  assert.equal(routes.length, expected.length);
  for (const item of expected) assert.ok(routes.includes(item), `missing route ${item}`);
});

test("POST /api/uploads validates payload and classifies image / text / svg", async () => {
  const { app, saveCalls } = makeEnv();

  const badJson = await app.request("/api/uploads", { method: "POST", body: "{not-json" });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, "Invalid JSON upload payload");

  const noData = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({ name: "a.txt" }),
  });
  assert.equal(noData.status, 400);
  assert.equal((await noData.json()).error, "base64Data is required");

  const tooLarge = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({ base64Data: "A".repeat(Math.ceil(10 * 1024 * 1024 * 1.45) + 4) }),
  });
  assert.equal(tooLarge.status, 413);

  const b64 = Buffer.from("hello world").toString("base64");
  const text = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({
      name: "notes.md",
      mimeType: "text/markdown",
      base64Data: `data:text/markdown;base64,${b64}`,
    }),
  });
  assert.equal(text.status, 201);
  assert.equal(saveCalls[0].kind, "file");
  assert.equal(saveCalls[0].textExcerpt, "hello world");
  assert.deepEqual((saveCalls[0].buffer as Buffer).toString("utf8"), "hello world");
  assert.deepEqual(await text.json(), {
    attachment: { id: "att_1", name: "notes.md", kind: "file", mimeType: "text/markdown" },
  });

  const img = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({ name: "pic.png", mimeType: "image/png", base64Data: b64 }),
  });
  assert.equal(img.status, 201);
  assert.equal(saveCalls[1].kind, "image");
  assert.equal(saveCalls[1].textExcerpt, undefined);

  const svg = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({ name: "x.svg", mimeType: "image/svg+xml", base64Data: b64 }),
  });
  assert.equal(svg.status, 201);
  assert.equal(saveCalls[2].kind, "file");
  assert.equal(saveCalls[2].textExcerpt, undefined);

  const empty = await app.request("/api/uploads", {
    method: "POST",
    body: JSON.stringify({ name: "e.bin", base64Data: "data:application/octet-stream;base64," }),
  });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error, "Empty upload payload");
});

test("GET /api/uploads/:name serves inline images and forces download for other types", async () => {
  const { app, root, uploads } = makeEnv();

  const missing = await app.request("/api/uploads/unknown");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, "Attachment not found");

  const png = writeFile(root, "pic.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  uploads.set("pic.png", png);
  const imgRes = await app.request("/api/uploads/pic.png");
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get("content-type"), "image/png");
  assert.equal(imgRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(imgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  assert.equal(imgRes.headers.get("content-disposition"), null);
  assert.equal(imgRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.deepEqual(Buffer.from(await imgRes.arrayBuffer()), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const txt = writeFile(root, "note.txt", "plain");
  uploads.set("note.txt", txt);
  const txtRes = await app.request("/api/uploads/note.txt");
  assert.equal(txtRes.status, 200);
  assert.equal(txtRes.headers.get("content-type"), "application/octet-stream");
  assert.equal(txtRes.headers.get("content-disposition"), 'attachment; filename="note.txt"');
});

test("GET /api/artifacts/meta resolves paths, blocks secrets, previews text & directories", async () => {
  const { app, root } = makeEnv();

  const empty = await app.request("/api/artifacts/meta");
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error, "path 不能为空");

  const missing = await app.request(
    `/api/artifacts/meta?path=${encodeURIComponent(path.join(root, "nope.txt"))}`,
  );
  assert.equal(missing.status, 404);

  const secret = writeFile(root, ".env", "API_KEY=1");
  const secretRes = await app.request(`/api/artifacts/meta?path=${encodeURIComponent(secret)}`);
  assert.equal(secretRes.status, 403);

  const md = writeFile(root, "doc.md", "# Title\nbody");
  const mdRes = await app.request(`/api/artifacts/meta?path=${encodeURIComponent(md)}`);
  assert.equal(mdRes.status, 200);
  const { artifact } = await mdRes.json();
  assert.equal(artifact.name, "doc.md");
  assert.equal(artifact.ext, ".md");
  assert.equal(artifact.previewKind, "markdown");
  assert.equal(artifact.mimeType, "text/markdown; charset=utf-8");
  assert.equal(artifact.isDirectory, false);
  assert.equal(artifact.textContent, "# Title\nbody");
  assert.equal(artifact.truncated, false);
  assert.equal(artifact.rawUrl, `/api/artifacts/raw?path=${encodeURIComponent(artifact.path)}`);

  const big = writeFile(root, "big.txt", "x".repeat(600 * 1024));
  const bigRes = await app.request(`/api/artifacts/meta?path=${encodeURIComponent(big)}`);
  const bigArtifact = (await bigRes.json()).artifact;
  assert.equal(bigArtifact.truncated, true);
  assert.equal(bigArtifact.textContent.length, 512 * 1024);

  const dirRes = await app.request(`/api/artifacts/meta?path=${encodeURIComponent(root)}`);
  const dirArtifact = (await dirRes.json()).artifact;
  assert.equal(dirArtifact.previewKind, "unsupported");
  assert.equal(dirArtifact.mimeType, "inode/directory");

  // relative paths resolve against prototypeRoot when not found elsewhere
  const rel = writeFile(path.join(root, "proto"), "rel.txt", "rel text");
  const relRes = await app.request("/api/artifacts/meta?path=rel.txt");
  const relArtifact = (await relRes.json()).artifact;
  assert.equal(relArtifact.path.toLowerCase(), rel.toLowerCase());
  assert.equal(relArtifact.textContent, "rel text");
});

test("GET /api/artifacts/raw streams files, supports byte ranges and html sandbox CSP", async () => {
  const { app, root } = makeEnv();

  const dir = await app.request(`/api/artifacts/raw?path=${encodeURIComponent(root)}`);
  assert.equal(dir.status, 400);
  assert.equal((await dir.json()).error, "Cannot stream a directory");

  const txt = writeFile(root, "data.txt", "0123456789");
  const full = await app.request(`/api/artifacts/raw?path=${encodeURIComponent(txt)}`);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(full.headers.get("accept-ranges"), "bytes");
  assert.equal(full.headers.get("content-length"), "10");
  assert.equal(full.headers.get("cache-control"), "no-store");
  assert.equal(full.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await full.text(), "0123456789");

  const ranged = await app.request(`/api/artifacts/raw?path=${encodeURIComponent(txt)}`, {
    headers: { Range: "bytes=2-5" },
  });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(ranged.headers.get("content-length"), "4");
  assert.equal(await ranged.text(), "2345");

  const html = writeFile(root, "page.html", "<script>1</script>");
  const htmlRes = await app.request(`/api/artifacts/raw?path=${encodeURIComponent(html)}`);
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get("content-security-policy"), "sandbox allow-scripts allow-forms");
  assert.equal(htmlRes.headers.get("content-type"), "text/html; charset=utf-8");
});

test("POST /api/artifacts/reveal rejects empty / UNC / unknown upload paths early", async () => {
  const { app } = makeEnv();

  const empty = await app.request("/api/artifacts/reveal", {
    method: "POST",
    body: JSON.stringify({}),
  });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error, "path is required");

  const unc = await app.request("/api/artifacts/reveal", {
    method: "POST",
    body: JSON.stringify({ path: "\\\\server\\share\\file.txt" }),
  });
  assert.equal(unc.status, 400);
  assert.equal((await unc.json()).error, "安全策略拒绝 UNC 或设备路径");

  const upload = await app.request("/api/artifacts/reveal", {
    method: "POST",
    body: JSON.stringify({ path: "/api/uploads/missing.png" }),
  });
  assert.equal(upload.status, 404);
  assert.equal((await upload.json()).error, "上传附件不存在：/api/uploads/missing.png");
});

test("GET /api/artifacts/diff compares target with backups limited to rewind-backups", async () => {
  const { app, root, dataDir } = makeEnv();

  const missing = await app.request("/api/artifacts/diff");
  assert.equal(missing.status, 400);
  assert.deepEqual(await missing.json(), { ok: false, error: "Missing path" });

  const target = writeFile(root, "code.ts", "line a\nline b\nline c");

  const noBackup = await app.request(`/api/artifacts/diff?path=${encodeURIComponent(target)}`);
  assert.equal(noBackup.status, 200);
  const noBackupJson = await noBackup.json();
  assert.equal(noBackupJson.ok, true);
  assert.equal(noBackupJson.hasBackup, false);
  assert.equal(noBackupJson.added, 3);
  assert.equal(noBackupJson.removed, 0);
  assert.equal(noBackupJson.lines.length, 3);

  const backupDir = path.join(dataDir, "rewind-backups", "r1");
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = writeFile(backupDir, "code.ts", "line a\nline B\nline c");
  const withBackup = await app.request(
    `/api/artifacts/diff?path=${encodeURIComponent(target)}&backupPath=${encodeURIComponent(backup)}`,
  );
  const withBackupJson = await withBackup.json();
  assert.equal(withBackupJson.hasBackup, true);
  assert.equal(withBackupJson.added, 1);
  assert.equal(withBackupJson.removed, 1);
  assert.equal(withBackupJson.lines.length, 4);

  const outside = writeFile(root, "outside.ts", "line a\nline B\nline c");
  const ignored = await app.request(
    `/api/artifacts/diff?path=${encodeURIComponent(target)}&backupPath=${encodeURIComponent(outside)}`,
  );
  const ignoredJson = await ignored.json();
  assert.equal(ignoredJson.hasBackup, false);
  assert.equal(ignoredJson.removed, 0);

  const goneTarget = path.join(root, "deleted.ts");
  const gone = await app.request(
    `/api/artifacts/diff?path=${encodeURIComponent(goneTarget)}&backupPath=${encodeURIComponent(backup)}`,
  );
  const goneJson = await gone.json();
  assert.equal(goneJson.ok, true);
  assert.equal(goneJson.hasBackup, true);
  assert.equal(goneJson.added, 0);
  assert.equal(goneJson.removed, 3);
});

test("DELETE /api/uploads/:name deletes unreferenced files and protects referenced/active ones", async () => {
  const { app, root, uploads, referenced, activeUploads } = makeEnv();

  // Invalid traversal-like name
  const bad = await app.request(`/api/uploads/${encodeURIComponent("../secret.txt")}`, {
    method: "DELETE",
  });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).reason, "invalid");

  // Missing file
  const missing = await app.request("/api/uploads/missing.png", { method: "DELETE" });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).reason, "not_found");

  // Active turn protection
  const activeFile = writeFile(root, "att_live_a.png", Buffer.from([1, 2, 3]));
  uploads.set("att_live_a.png", activeFile);
  activeUploads.add("att_live_a.png");
  const activeRes = await app.request("/api/uploads/att_live_a.png", { method: "DELETE" });
  assert.equal(activeRes.status, 409);
  assert.equal((await activeRes.json()).reason, "referenced");
  assert.ok(fs.existsSync(activeFile));

  // History message reference protection
  const refFile = writeFile(root, "att_hist_b.png", Buffer.from([4, 5, 6]));
  uploads.set("att_hist_b.png", refFile);
  referenced.add("att_hist_b.png");
  const refRes = await app.request("/api/uploads/att_hist_b.png", { method: "DELETE" });
  assert.equal(refRes.status, 409);
  assert.equal((await refRes.json()).reason, "referenced");
  assert.ok(fs.existsSync(refFile));

  // Unreferenced file is really deleted from disk
  const freeFile = writeFile(root, "att_free_c.txt", "temp upload");
  uploads.set("att_free_c.txt", freeFile);
  const delRes = await app.request("/api/uploads/att_free_c.txt", { method: "DELETE" });
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), { deleted: true, storageName: "att_free_c.txt" });
  assert.ok(!fs.existsSync(freeFile));
});

test("GET /api/artifacts/audio-peaks validates path and media extension", async () => {
  const { app, root } = makeEnv();

  const missing = await app.request("/api/artifacts/audio-peaks");
  assert.equal(missing.status, 400);

  const dirRes = await app.request(`/api/artifacts/audio-peaks?path=${encodeURIComponent(root)}`);
  assert.equal(dirRes.status, 400);

  const textFile = writeFile(root, "notes.txt", "not audio");
  const badExt = await app.request(`/api/artifacts/audio-peaks?path=${encodeURIComponent(textFile)}`);
  assert.equal(badExt.status, 400);
});

test("GET /api/artifacts/video-frame validates path and video extension", async () => {
  const { app, root } = makeEnv();

  const missing = await app.request("/api/artifacts/video-frame");
  assert.equal(missing.status, 400);

  const dirRes = await app.request(`/api/artifacts/video-frame?path=${encodeURIComponent(root)}`);
  assert.equal(dirRes.status, 400);

  const textFile = writeFile(root, "notes.txt", "not video");
  const badExt = await app.request(`/api/artifacts/video-frame?path=${encodeURIComponent(textFile)}`);
  assert.equal(badExt.status, 400);
});

test("GET /api/artifacts/siblings lists same-kind versions and matched subtitles", async () => {
  const { app, root } = makeEnv();

  const missing = await app.request("/api/artifacts/siblings");
  assert.equal(missing.status, 400);

  const dirRes = await app.request(`/api/artifacts/siblings?path=${encodeURIComponent(root)}`);
  assert.equal(dirRes.status, 400);

  const v1 = writeFile(root, "demo_v1.mp4", "v1");
  writeFile(root, "demo_v2.mp4", "v2");
  writeFile(root, "other.mp4", "other");
  writeFile(root, "demo_v1.zh.srt", "1\n00:00:00,000 --> 00:00:01,000\nhello\n");
  writeFile(root, "unrelated.vtt", "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhi\n");
  writeFile(root, "notes.txt", "ignored");

  const res = await app.request(`/api/artifacts/siblings?path=${encodeURIComponent(v1)}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.kind, "video");
  assert.deepEqual(
    body.siblings.map((s: { name: string }) => s.name),
    ["demo_v1.mp4", "demo_v2.mp4", "other.mp4"],
  );
  assert.equal(body.siblings[0].isCurrent, true);
  assert.deepEqual(
    body.subtitles.map((s: { name: string; matched: boolean }) => [s.name, s.matched]),
    [
      ["demo_v1.zh.srt", true],
      ["unrelated.vtt", false],
    ],
  );
});
