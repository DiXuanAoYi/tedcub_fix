import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerSettingsBackupRoutes } from "./routes/settings-backup-routes.js";
import { registerContextRoutes } from "./routes/context-routes.js";
import { registerAuthPolicyRoutes } from "./routes/auth-policy-routes.js";

// ---------- settings backup ----------

function makeBackupApp() {
  const calls: string[] = [];
  const upserted: any[] = [];
  const kernel: any = { getContextConfig: () => ({ rolloverSoftTokenLimit: 100000 }) };
  const standaloneProviders: any = {
    listPublic: () => ({ providers: [{ id: "p1", name: "P1" }], activeStandaloneProviderId: "p1" }),
    upsert: (input: any) => { upserted.push(input); return { provider: { id: input.id } }; },
  };
  const asrConfigStore: any = {
    getPublic: () => ({ activeProvider: "whisper", triggerMode: "manual" }),
    save: (cfg: any) => { calls.push(`asr.save:${JSON.stringify(cfg)}`); return cfg; },
  };
  const githubMirrorStore: any = {
    load: () => ({ enabled: true, prefix: "https://mirror.example/" }),
    save: (cfg: any) => { calls.push(`mirror.save:${JSON.stringify(cfg)}`); return cfg; },
  };
  const app = new Hono();
  registerSettingsBackupRoutes(app, { kernel, standaloneProviders, asrConfigStore, githubMirrorStore } as any);
  return { app, calls, upserted };
}

test("settings routes: 登记备份/镜像/ASR 共 10 条", () => {
  const paths = makeBackupApp().app.routes.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(paths.sort(), [
    "GET /api/settings/asr",
    "GET /api/settings/backup",
    "GET /api/settings/github-mirrors",
    "POST /api/settings/asr/test",
    "POST /api/settings/backup/export-encrypted",
    "POST /api/settings/backup/restore",
    "POST /api/settings/backup/restore-encrypted",
    "POST /api/settings/github-mirrors/test",
    "PUT /api/settings/asr",
    "PUT /api/settings/github-mirrors",
  ]);
});

test("GET / PUT /api/settings/github-mirrors 透传 store", async () => {
  const { app, calls } = makeBackupApp();
  const got = await app.request("/api/settings/github-mirrors");
  assert.deepEqual(await got.json(), { enabled: true, prefix: "https://mirror.example/" });
  const put = await app.request("/api/settings/github-mirrors", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ preferredMirrorId: "ghproxy" }),
  });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).ok, true);
  assert.deepEqual(calls, ['mirror.save:{"preferredMirrorId":"ghproxy"}']);
});

test("GET / PUT /api/settings/asr 读写 asrConfigStore", async () => {
  const { app, calls } = makeBackupApp();
  const got = await app.request("/api/settings/asr");
  assert.deepEqual(await got.json(), { activeProvider: "whisper", triggerMode: "manual" });
  const put = await app.request("/api/settings/asr", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ activeProvider: "tencent" }),
  });
  assert.equal((await put.json()).ok, true);
  assert.deepEqual(calls, ['asr.save:{"activeProvider":"tencent"}']);
});

test("GET /api/settings/backup 汇总四类配置并带附件头", async () => {
  const { app } = makeBackupApp();
  const res = await app.request("/api/settings/backup");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Disposition") || "", /attachment; filename="tedcub-settings-backup-\d+\.json"/);
  const body = await res.json();
  assert.equal(body.schema, "tedcub-settings-backup-v2");
  assert.deepEqual(body.standaloneProviders, { providers: [{ id: "p1", name: "P1" }], activeStandaloneProviderId: "p1" });
  assert.deepEqual(body.asr, { activeProvider: "whisper", triggerMode: "manual" });
  assert.deepEqual(body.githubMirrors, { enabled: true, prefix: "https://mirror.example/" });
  assert.deepEqual(body.contextConfig, { rolloverSoftTokenLimit: 100000 });
});

test("POST restore: schema 不符或坏 JSON 返回 400", async () => {
  const { app, calls } = makeBackupApp();
  const bad = await app.request("/api/settings/backup/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ schema: "other-v9" }),
  });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).ok, false);
  const broken = await app.request("/api/settings/backup/restore", { method: "POST", body: "{not-json" });
  assert.equal(broken.status, 400);
  assert.deepEqual(calls, []);
});

test("POST restore: 恢复镜像、ASR、独立 API，并跳过缺 id/baseUrl 的条目", async () => {
  const { app, calls, upserted } = makeBackupApp();
  const res = await app.request("/api/settings/backup/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      schema: "tedcub-settings-backup-v1",
      githubMirrors: { enabled: false },
      asr: { activeProvider: "sensevoice", triggerMode: "auto", hotwords: ["Tedcub"], autoStopSilenceSec: 3, autoSendOnFinish: true, extra: "dropped" },
      standaloneProviders: {
        providers: [
          { id: "p1", baseUrl: "https://a/v1", name: "A", apiKey: "sk-should-not-be-copied", models: ["m1"] },
          { id: "p2" },
          { baseUrl: "https://c/v1" },
          null,
          { id: "p3", baseUrl: "https://c/v1", defaultModel: "m3" },
        ],
      },
    }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.restored.length, 3);
  assert.deepEqual(calls[0], 'mirror.save:{"enabled":false}');
  assert.equal(
    calls[1],
    'asr.save:{"activeProvider":"sensevoice","triggerMode":"auto","hotwords":["Tedcub"],"autoStopSilenceSec":3,"autoSendOnFinish":true}',
  );
  assert.deepEqual(upserted.map((u) => u.id), ["p1", "p3"]);
  assert.equal("apiKey" in upserted[0], false);
  // 提示文案按实际成功恢复条数计（5 条原始记录中 2 条有效，3 条被跳过）
  assert.match(body.restored[2], /2 项/);
});

test("POST restore: 仅 githubMirrors 时只恢复一项", async () => {
  const { app, calls } = makeBackupApp();
  const res = await app.request("/api/settings/backup/restore", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ schema: "tedcub-settings-backup-v1", githubMirrors: { enabled: true } }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).restored, ["GitHub 加速镜像"]);
  assert.equal(calls.length, 1);
});

// ---------- config/context ----------

function makeContextApp() {
  const calls: string[] = [];
  let ctx: any = { rolloverSoftTokenLimit: 100000, rolloverSoftTokenMode: "manual" };
  const overrides: any[] = [];
  const engine: any = { getLlmPublicConfig: () => ({ mode: "openai-compatible", model: "gpt-x" }) };
  const kernel: any = {
    getContextConfig: () => ctx,
    setModelTokenOverride: (ov: any) => { overrides.push(ov); calls.push(`override:${JSON.stringify(ov)}`); },
    updateContextConfig: (patch: any) => {
      calls.push(`updateCtx:${JSON.stringify(patch)}`);
      ctx = { ...ctx, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      return ctx;
    },
    getHubSnapshot: () => ({ hub: true }),
    resolveDefaultWorkDir: () => "/tmp/work",
  };
  const tokenCalls: any[] = [];
  const getActiveTokenOptimizationState = (opts?: { syncIfAuto?: boolean }) => {
    tokenCalls.push(opts ?? {});
    return { effectiveLimit: 100000 };
  };
  const app = new Hono();
  registerContextRoutes(app, { kernel, engine, getActiveTokenOptimizationState } as any);
  return { app, calls, overrides, tokenCalls };
}

test("context routes: 只登记 GET/POST /api/config/context", () => {
  const paths = makeContextApp().app.routes.map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(paths.sort(), ["GET /api/config/context", "POST /api/config/context"]);
});

test("GET /api/config/context 总是强制同步自动档", async () => {
  const { app, tokenCalls } = makeContextApp();
  const res = await app.request("/api/config/context");
  assert.equal(res.status, 200);
  assert.deepEqual(tokenCalls, [{ syncIfAuto: true }]);
  const body = await res.json();
  assert.deepEqual(body.context, { rolloverSoftTokenLimit: 100000, rolloverSoftTokenMode: "manual" });
  assert.deepEqual(body.tokenOptimization, { effectiveLimit: 100000 });
});

test("POST context: 活跃模型覆盖值 ≥4000 时同步写 rolloverSoftTokenLimit", async () => {
  const { app, calls, overrides, tokenCalls } = makeContextApp();
  const res = await app.request("/api/config/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      modelTokenOverride: { key: "  OpenAI-Compatible::GPT-X ", softTokenLimit: 60000, source: "calibrated", note: "n" },
      rolloverSoftTokenMode: "auto",
      rolloverWindowTurns: 8,
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(overrides.length, 1);
  assert.deepEqual(overrides[0], {
    key: "openai-compatible::gpt-x",
    softTokenLimit: 60000,
    source: "calibrated",
    note: "n",
  });
  // calls[0] = override, calls[1] = updateCtx with synced limit, calls[2] = main update
  assert.match(calls[1], /"rolloverSoftTokenLimit":60000/);
  assert.match(calls[2], /"rolloverSoftTokenMode":"auto"/);
  assert.match(calls[2], /"rolloverWindowTurns":8/);
  assert.deepEqual(tokenCalls, [{ syncIfAuto: true }]);
  const body = await res.json();
  assert.deepEqual(body.hub, { hub: true });
  assert.equal(body.defaultWorkDir, "/tmp/work");
});

test("POST context: 默认 key 由 provider/model 拼装；非活跃模型不写全局 limit；null 表示清除", async () => {
  const { app, overrides, calls, tokenCalls } = makeContextApp();
  const res = await app.request("/api/config/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      modelTokenOverride: { provider: "ollama", model: "llama3", softTokenLimit: null },
      rolloverSoftTokenMode: "bogus",
      autoRolloverBaton: "yes",
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(overrides[0].key.includes("ollama"), true);
  assert.equal(overrides[0].softTokenLimit, null);
  const updateCtx = calls.filter((x) => x.startsWith("updateCtx"));
  assert.equal(updateCtx.length, 1);
  // 非法 mode / 非布尔 baton 都被过滤成 undefined，JSON 化后即空对象
  assert.equal(updateCtx[0], "updateCtx:{}");
  // 只要带了 modelTokenOverride 就会强制同步一次自动档
  assert.deepEqual(tokenCalls, [{ syncIfAuto: true }]);
});

test("POST context: 非活跃模型的大数值不触发全局 limit；活跃模型但 <4000 也不触发", async () => {
  const a = makeContextApp();
  await a.app.request("/api/config/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ modelTokenOverride: { provider: "ollama", model: "m", softTokenLimit: 90000 } }),
  });
  assert.equal(a.calls.filter((x) => x.startsWith("updateCtx")).length, 1);

  const b = makeContextApp();
  await b.app.request("/api/config/context", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ modelTokenOverride: { provider: "openai-compatible", model: "gpt-x", softTokenLimit: 3999 } }),
  });
  assert.equal(b.calls.filter((x) => x.startsWith("updateCtx")).length, 1);
});

// ---------- auth policy ----------

function makeAuthApp() {
  const calls: string[] = [];
  const emitted: any[] = [];
  // isManagerRoom 要求 kind === "direct" 且 orchestrate 为 allow/ask
  const rooms = [
    {
      id: "m1",
      kind: "direct",
      name: "managers",
      primaryPersonaId: "p1",
      personas: [{ id: "p1", name: "管家", role: "manager", avatar: "a.png" }],
      authState: { capabilities: { orchestrate: "ask" } },
    },
    {
      id: "m2",
      kind: "direct",
      name: "managers2",
      primaryPersonaId: "px",
      personas: [{ id: "p2", name: "", role: "" }],
      authState: { capabilities: { orchestrate: "allow" } },
    },
    { id: "r1", kind: "direct", name: "normal", primaryPersonaId: "p3", personas: [{ id: "p3", name: "N" }] },
  ];
  let pending: any[] = [];
  const authManager: any = {
    getPolicy: () => ({ mode: "safe" }),
    listPending: (roomId?: string) => {
      calls.push(`listPending:${roomId ?? "*"}`);
      return roomId ? pending.filter((p) => p.roomId === roomId) : pending;
    },
    getAuditLog: (limit: number, roomId?: string) => { calls.push(`audit:${limit}:${roomId ?? "*"}`); return [{ limit, roomId }]; },
    applyPreset: (name: string) => { calls.push(`applyPreset:${name}`); return { preset: name }; },
    updatePolicy: (body: any) => { calls.push(`updatePolicy:${JSON.stringify(body)}`); return { updated: true }; },
    addAllowedDirectory: (d: string) => { calls.push(`addDir:${d}`); return { dirs: [d] }; },
    removeAllowedDirectory: (d: string) => { calls.push(`removeDir:${d}`); return { dirs: [] }; },
    resolveRequest: (id: string, decision: string) => {
      calls.push(`resolve:${id}:${decision}`);
      const hit = pending.find((p) => p.requestId === id);
      if (!hit || id === "expired") return false;
      pending = pending.filter((p) => p.requestId !== id);
      return true;
    },
  };
  const kernel: any = {
    listRooms: () => rooms,
    getRoom: (id: string) => rooms.find((r) => r.id === id) ?? null,
  };
  const engine: any = {
    authManager,
    getRoomAuthSnapshot: (id: string) => (id === "r1" ? { mode: "room", id } : null),
    updateRoomAuth: (id: string, body: any) => {
      calls.push(`updateRoomAuth:${id}:${JSON.stringify(body)}`);
      if (id === "missing") throw new Error("Room not found");
      return { room: { id, authState: body }, snapshot: { id, updated: true } };
    },
  };
  const app = new Hono();
  registerAuthPolicyRoutes(app, { kernel, engine, emitRoomUpdated: (room: any) => emitted.push(room) } as any);
  return { app, calls, emitted, setPending: (p: any[]) => { pending = p; } };
}

test("auth routes: 登记 10 条路由", () => {
  const paths = makeAuthApp().app.routes.map((r) => `${r.method} ${r.path}`).sort();
  assert.deepEqual(paths, [
    "DELETE /api/auth/directories",
    "DELETE /api/rooms/:id/auth/directories",
    "GET /api/auth/pending",
    "GET /api/auth/policy",
    "GET /api/rooms/:id/auth",
    "POST /api/auth/directories",
    "POST /api/auth/pending/:requestId/resolve",
    "POST /api/rooms/:id/auth/directories",
    "PUT /api/auth/policy",
    "PUT /api/rooms/:id/auth",
  ].sort());
});

test("GET /api/auth/policy 输出管家治理快照（仅 manager 房间）", async () => {
  const { app, calls } = makeAuthApp();
  const res = await app.request("/api/auth/policy");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.policy, { mode: "safe" });
  assert.equal(body.platform, process.platform);
  assert.equal(body.managers.length, 2);
  assert.deepEqual(body.managers[0], {
    roomId: "m1",
    name: "管家",
    role: "manager",
    avatar: "a.png",
    orchestrate: "ask",
    dispatchesToday: 0,
    dailyOverrideActive: false,
  });
  // 没有 persona 名称时回退到房间名；orchestrate 默认 allow
  assert.equal(body.managers[1].name, "managers2");
  assert.equal(body.managers[1].orchestrate, "allow");
  assert.deepEqual(body.audit, [{ limit: 30 }]);
  assert.deepEqual(body.pending, []);
  assert.equal(calls.includes("listPending:*"), true);
});

test("PUT /api/auth/policy 支持 applyPresetOnly 与整包更新", async () => {
  const { app, calls } = makeAuthApp();
  const a = await app.request("/api/auth/policy", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ applyPresetOnly: "workspace-write" }),
  });
  assert.equal(a.status, 200);
  assert.deepEqual((await a.json()).policy, { preset: "workspace-write" });
  assert.equal(calls.includes("applyPreset:workspace-write"), true);

  const b = await app.request("/api/auth/policy", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ defaultDecision: "ask" }),
  });
  assert.deepEqual((await b.json()).policy, { updated: true });
  assert.equal(calls.includes('updatePolicy:{"defaultDecision":"ask"}'), true);
});

test("全局允许目录：POST 空路径 400、成功 201；DELETE 支持 body/query/缺参", async () => {
  const { app, calls } = makeAuthApp();
  const empty = await app.request("/api/auth/directories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "   " }),
  });
  assert.equal(empty.status, 400);

  const ok = await app.request("/api/auth/directories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "  C:/work  " }),
  });
  assert.equal(ok.status, 201);
  assert.deepEqual(await ok.json(), { policy: { dirs: ["C:/work"] } });

  const viaBody = await app.request("/api/auth/directories", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "C:/work" }),
  });
  assert.equal(viaBody.status, 200);
  const viaQuery = await app.request("/api/auth/directories?path=C%3A%2Fq", { method: "DELETE" });
  assert.equal(viaQuery.status, 200);
  const missing = await app.request("/api/auth/directories", { method: "DELETE" });
  assert.equal(missing.status, 400);
  assert.equal(calls.includes("removeDir:C:/q"), true);
});

test("房间授权 GET：不存在房间 404，存在房间带 roomId 过滤的 pending/audit", async () => {
  const { app } = makeAuthApp();
  const miss = await app.request("/api/rooms/nope/auth");
  assert.equal(miss.status, 404);
  const hit = await app.request("/api/rooms/r1/auth");
  assert.equal(hit.status, 200);
  const body = await hit.json();
  assert.deepEqual(body.snapshot, { mode: "room", id: "r1" });
  assert.deepEqual(body.audit, [{ limit: 30, roomId: "r1" }]);
  assert.equal(body.platform, process.platform);
});

test("房间授权 PUT：成功推事件并回传 pending/audit；异常转 404", async () => {
  const { app, calls, emitted } = makeAuthApp();
  const ok = await app.request("/api/rooms/r1/auth", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "ask" }),
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(body.room, { id: "r1", authState: { mode: "ask" } });
  assert.deepEqual(body.snapshot, { id: "r1", updated: true });
  assert.deepEqual(body.audit, [{ limit: 30, roomId: "r1" }]);
  assert.equal(emitted.length, 1);
  assert.equal(calls.includes('updateRoomAuth:r1:{"mode":"ask"}'), true);

  const fail = await app.request("/api/rooms/missing/auth", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(fail.status, 404);
  assert.deepEqual(await fail.json(), { error: "Room not found" });
  assert.equal(emitted.length, 1);
});

test("房间授权目录 POST/DELETE：校验 path、转 addDirectory/removeDirectory、异常 404", async () => {
  const { app, calls, emitted } = makeAuthApp();
  const noPath = await app.request("/api/rooms/r1/auth/directories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(noPath.status, 400);
  const add = await app.request("/api/rooms/r1/auth/directories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: " /data " }),
  });
  assert.equal(add.status, 201);
  assert.deepEqual((await add.json()).snapshot, { id: "r1", updated: true });
  const del = await app.request("/api/rooms/r1/auth/directories", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "/data" }),
  });
  assert.equal(del.status, 200);
  assert.equal(calls.includes('updateRoomAuth:r1:{"addDirectory":"/data"}'), true);
  assert.equal(calls.includes('updateRoomAuth:r1:{"removeDirectory":"/data"}'), true);
  assert.equal(emitted.length, 2);
  const delNoPath = await app.request("/api/rooms/r1/auth/directories", { method: "DELETE" });
  assert.equal(delNoPath.status, 400);
  const gone = await app.request("/api/rooms/missing/auth/directories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "/x" }),
  });
  assert.equal(gone.status, 404);
});

test("GET /api/auth/pending 支持 roomId 过滤", async () => {
  const { app, setPending } = makeAuthApp();
  setPending([{ requestId: "q1", roomId: "r1" }, { requestId: "q2", roomId: "r2" }]);
  const all = await app.request("/api/auth/pending");
  assert.equal((await all.json()).pending.length, 2);
  const scoped = await app.request("/api/auth/pending?roomId=r1");
  assert.deepEqual(await scoped.json(), { pending: [{ requestId: "q1", roomId: "r1" }] });
});

test("POST resolve：非法决策 400；过期 404；成功推房事件并回传 roomAuth", async () => {
  const { app, emitted, setPending } = makeAuthApp();
  setPending([{ requestId: "q1", roomId: "r1" }, { requestId: "q2", roomId: "ghost" }]);

  const bad = await app.request("/api/auth/pending/q1/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "allow_forever" }),
  });
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: "Invalid approval decision" });

  const expired = await app.request("/api/auth/pending/expired/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "deny" }),
  });
  assert.equal(expired.status, 404);
  assert.equal((await expired.json()).ok, false);

  const ok = await app.request("/api/auth/pending/q1/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "allow_session" }),
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.decision, "allow_session");
  assert.deepEqual(body.room, { id: "r1", kind: "direct", name: "normal", primaryPersonaId: "p3", personas: [{ id: "p3", name: "N" }] });
  assert.deepEqual(body.roomAuth, { mode: "room", id: "r1" });
  assert.equal(emitted.length, 1);

  // 目标房间不存在时不带 room / roomAuth 字段
  const ghost = await app.request("/api/auth/pending/q2/resolve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "allow_once" }),
  });
  const gbody = await ghost.json();
  assert.equal("room" in gbody, false);
  assert.equal("roomAuth" in gbody, false);
  assert.equal(emitted.length, 1);
});

test("auth-policy-routes blocks non-local LAN requests with 403", async () => {
  const lanApp = new Hono();
  registerAuthPolicyRoutes(lanApp, {
    kernel: { getRoom: () => ({ id: "r1", kind: "direct", personas: [] }), listRooms: () => [] } as any,
    engine: {} as any,
    emitRoomUpdated: () => {},
    isLocalDesktopRequest: () => false,
  });
  for (const [method, url] of [
    ["GET", "/api/auth/policy"],
    ["PUT", "/api/auth/policy"],
    ["POST", "/api/auth/directories"],
    ["GET", "/api/rooms/r1/auth"],
    ["PUT", "/api/rooms/r1/auth"],
    ["GET", "/api/auth/pending"],
    ["POST", "/api/auth/pending/q1/resolve"],
  ] as const) {
    const res = await lanApp.request(url, {
      method,
      ...(method !== "GET" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
    });
    assert.equal(res.status, 403, `${method} ${url} should return 403 for LAN caller`);
  }
});
