import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { registerAgent2ApiRoutes } from "./routes/agent2api-routes.js";
import { registerAndroidEmulatorRoutes } from "./routes/android-emulator-routes.js";

function makeAgent2ApiApp(downloadDir: string) {
  const standaloneProviders: any = {
    getById: (id: string) =>
      id === "agent2api-local" ? { id: "agent2api-local", baseUrl: "http://127.0.0.1:9/v1" } : undefined,
    list: () => ({ activeStandaloneProviderId: "p-active" }),
    listPublic: () => [{ id: "agent2api" }],
  };
  const githubMirrorStore: any = {
    load: () => ({
      preferredMirrorId: "m2",
      customPrefix: "https://custom/",
      mirrors: [
        { id: "m1", enabled: false, prefix: "https://a/" },
        { id: "m2", enabled: true, prefix: "https://b/" },
      ],
    }),
  };
  const app = new Hono();
  registerAgent2ApiRoutes(app, { standaloneProviders, githubMirrorStore, downloadDir } as any);
  return app;
}

test("agent2api routes: 登记 6 条", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2a-"));
  const paths = makeAgent2ApiApp(dir).routes.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(paths.sort(), [
    "GET /api/extensions/agent2api/latest",
    "GET /api/extensions/agent2api/ping",
    "GET /api/extensions/agent2api/status",
    "POST /api/extensions/agent2api/adapt",
    "POST /api/extensions/agent2api/download",
    "POST /api/extensions/agent2api/install",
  ]);
});

test("GET status: 列出可用镜像、provider 与最新下载文件（跳过 .downloading）", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2a-"));
  fs.writeFileSync(path.join(dir, "old.exe"), "a");
  const newFile = path.join(dir, "new.exe");
  fs.writeFileSync(newFile, "bb");
  fs.writeFileSync(path.join(dir, "part.downloading"), "ccc");
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(dir, "old.exe"), past, past);
  const app = makeAgent2ApiApp(dir);
  const res = await app.request("/api/extensions/agent2api/status");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.preferredMirrorId, "m2");
  assert.deepEqual(body.mirrors.map((m: any) => m.id), ["custom", "m2"]);
  assert.deepEqual(body.provider, {
    id: "agent2api-local",
    baseUrl: "http://127.0.0.1:9/v1",
    hasApiKey: false,
    headerNames: [],
    isActive: false,
  });
  assert.equal(body.latestDownload.name, "new.exe");
  assert.equal(body.latestDownload.size, 2);
});

test("GET status: 下载目录不存在时 latestDownload 为 null", async () => {
  const app = makeAgent2ApiApp(path.join(os.tmpdir(), "definitely-missing-a2a-dir"));
  const body = await (await app.request("/api/extensions/agent2api/status")).json();
  assert.equal(body.latestDownload, null);
});

test("POST install: 缺 filePath 返回 400", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2a-"));
  const app = makeAgent2ApiApp(dir);
  const res = await app.request("/api/extensions/agent2api/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "reveal" }),
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).ok, false);
});

function makeAndroidApp(overrides: Record<string, any> = {}) {
  const calls: string[] = [];
  const androidEmulatorPlugin: any = {
    getStatus: async () => ({ installed: true }),
    setEnabled: (v: boolean) => calls.push(`setEnabled:${v}`),
    uninstall: () => calls.push("uninstall"),
    launch: (body: any) => (body.avdName ? { ok: true, mode: body.mode } : { ok: false, error: "缺 avdName" }),
    installOnDemand: async (cb: (ev: any) => void, mirrorId?: string) => {
      cb({ stage: "download", mirrorId });
      return { installed: true };
    },
    ...overrides,
  };
  const app = new Hono();
  registerAndroidEmulatorRoutes(app, { androidEmulatorPlugin } as any);
  return { app, calls };
}

test("android-emulator routes: 登记 5 条", () => {
  const paths = makeAndroidApp().app.routes.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(paths.sort(), [
    "DELETE /api/plugins/android-emulator",
    "GET /api/plugins/android-emulator/status",
    "PATCH /api/plugins/android-emulator",
    "POST /api/plugins/android-emulator/install",
    "POST /api/plugins/android-emulator/launch",
  ]);
});

test("PATCH android-emulator: 仅布尔 enabled 才写 setEnabled", async () => {
  const { app, calls } = makeAndroidApp();
  const noop = await app.request("/api/plugins/android-emulator", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: "yes" }),
  });
  assert.deepEqual(await noop.json(), { ok: true, status: { installed: true } });
  await app.request("/api/plugins/android-emulator", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  assert.deepEqual(calls, ["setEnabled:false"]);
});

test("DELETE android-emulator: 调用 uninstall 并回传新状态", async () => {
  const { app, calls } = makeAndroidApp({ getStatus: async () => ({ installed: false }) });
  const res = await app.request("/api/plugins/android-emulator", { method: "DELETE" });
  assert.deepEqual(await res.json(), { ok: true, status: { installed: false } });
  assert.deepEqual(calls, ["uninstall"]);
});

test("POST launch: 插件失败映射 400，成功映射 200", async () => {
  const { app } = makeAndroidApp();
  const bad = await app.request("/api/plugins/android-emulator/launch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "avd" }),
  });
  assert.equal(bad.status, 400);
  const good = await app.request("/api/plugins/android-emulator/launch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ avdName: "Pixel_8", mode: "scrcpy" }),
  });
  assert.equal(good.status, 200);
  assert.deepEqual(await good.json(), { ok: true, mode: "scrcpy" });
});

test("POST install: SSE 流式输出 progress 与 status 事件", async () => {
  const { app } = makeAndroidApp();
  const res = await app.request("/api/plugins/android-emulator/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mirrorId: "m2" }),
  });
  assert.match(res.headers.get("content-type") || "", /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /event: progress/);
  assert.match(text, /"mirrorId":"m2"/);
  assert.match(text, /event: status/);
  assert.match(text, /"installed":true/);
});

test("POST install: 安装抛错时以 error progress 事件收尾", async () => {
  const { app } = makeAndroidApp({
    installOnDemand: async () => {
      throw new Error("镜像不可用");
    },
  });
  const res = await app.request("/api/plugins/android-emulator/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  const text = await res.text();
  assert.match(text, /event: progress/);
  assert.match(text, /"stage":"error"/);
  assert.match(text, /镜像不可用/);
});
