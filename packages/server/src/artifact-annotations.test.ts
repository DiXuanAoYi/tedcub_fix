import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import {
  ArtifactAnnotationsStore,
  computeFileFingerprint,
  formatVisualReviewText,
} from "./artifact-annotations-store.js";
import { registerArtifactAnnotationRoutes } from "./routes/artifact-annotation-routes.js";

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-ann-test-"));
  const store = new ArtifactAnnotationsStore(dir);
  const app = new Hono();
  registerArtifactAnnotationRoutes(app, {
    store,
    resolveLocalPath: (p) => (path.isAbsolute(p) ? p : null),
    blenderRaycast: async ({ u, v }) => ({
      ok: true,
      source: "blender_live",
      objectName: "HeroLamp",
      materialName: "BrushedBrass",
      location: [u, v, 1.2],
      normal: [0, 0, 1],
    }),
  });
  return { dir, store, app };
}

test("ArtifactAnnotationsStore persists, detects stale fingerprint, and updates status", () => {
  const { dir, store } = makeTempEnv();
  const imgFile = path.join(dir, "render.png");
  fs.writeFileSync(imgFile, Buffer.from("fake-png-v1"));
  const fp1 = computeFileFingerprint(imgFile);
  assert.ok(fp1);

  const saved = store.set({
    filePath: imgFile,
    kind: "image",
    fingerprint: fp1,
    width: 1280,
    height: 720,
    annotations: [
      {
        id: "ann_1",
        kind: "image",
        status: "open",
        comment: "灯罩边缘穿模",
        tag: "穿模",
        createdAt: 1000,
        payload: { type: "pin", x: 0.42, y: 0.31 },
      },
    ],
  });
  assert.equal(saved.counts.total, 1);
  assert.equal(saved.counts.open, 1);
  assert.equal(saved.counts.stale, 0);

  // Modify file -> fingerprint changes -> stale count becomes 1
  fs.writeFileSync(imgFile, Buffer.from("fake-png-v2-changed"));
  const fp2 = computeFileFingerprint(imgFile);
  assert.notEqual(fp1, fp2);

  const reloaded = new ArtifactAnnotationsStore(dir);
  const loaded = reloaded.get(imgFile, fp2);
  assert.equal(loaded.counts.total, 1);
  assert.equal(loaded.counts.stale, 1);

  const text = formatVisualReviewText(loaded.record, fp2);
  assert.match(text, /灯罩边缘穿模/);
  assert.match(text, /旧版本/);
  assert.match(text, /42%, 31%/);

  const updated = reloaded.updateStatus({
    filePath: imgFile,
    ids: ["ann_1"],
    status: "pending_review",
    reviewNote: "已抬高灯罩 2mm 并重渲染",
    currentFingerprint: fp2,
  });
  assert.equal(updated.updated, 1);
  assert.equal(updated.counts.pendingReview, 1);
  assert.equal(updated.counts.stale, 0);
});

test("artifact annotation routes support CRUD, summary, proxy validation, and resolve-element", async () => {
  const { dir, app } = makeTempEnv();
  const imgFile = path.join(dir, "ui.png");
  fs.writeFileSync(imgFile, Buffer.from("v1"));

  const putRes = await app.request("/api/artifacts/annotations", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: imgFile,
      kind: "image",
      width: 800,
      height: 600,
      annotations: [
        {
          id: "p1",
          kind: "image",
          status: "open",
          comment: "按钮未对齐",
          tag: "对齐",
          createdAt: Date.now(),
          payload: { type: "rect", x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
        },
      ],
    }),
  });
  assert.equal(putRes.status, 200);
  const putJson = (await putRes.json()) as { ok: boolean; counts: { open: number } };
  assert.equal(putJson.ok, true);
  assert.equal(putJson.counts.open, 1);

  const sumRes = await app.request(
    `/api/artifacts/annotations/summary?paths=${encodeURIComponent(imgFile)}`,
  );
  assert.equal(sumRes.status, 200);
  const sumJson = (await sumRes.json()) as { summary: Record<string, { open: number }> };
  assert.equal(sumJson.summary[imgFile].open, 1);

  const listRes = await app.request("/api/artifacts/annotations/list?unresolved=1");
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as { files: Array<{ filePath: string }> };
  assert.equal(listJson.files.length, 1);

  // Proxy rejects non-http schemes and localhost SSRF targets
  const badScheme = await app.request("/api/artifacts/proxy-image?url=file:///etc/passwd");
  assert.equal(badScheme.status, 400);
  const badHost = await app.request("/api/artifacts/proxy-image?url=http://127.0.0.1:8080/a.png");
  assert.equal(badHost.status, 403);

  // Resolve element validates bounds and calls raycast hook
  const badUv = await app.request("/api/artifacts/resolve-element", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: imgFile, u: 1.5, v: 0.2 }),
  });
  assert.equal(badUv.status, 400);

  const hitRes = await app.request("/api/artifacts/resolve-element", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: imgFile, u: 0.5, v: 0.5 }),
  });
  assert.equal(hitRes.status, 200);
  const hitJson = (await hitRes.json()) as { ok: boolean; objectName: string; materialName: string };
  assert.equal(hitJson.ok, true);
  assert.equal(hitJson.objectName, "HeroLamp");
  assert.equal(hitJson.materialName, "BrushedBrass");
});
