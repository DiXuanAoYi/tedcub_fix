import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Hono } from "hono";
import { AuditTrailStore } from "./audit-webhooks.js";
import { registerTemplatesRoutes } from "./routes/templates-routes.js";
import { BUILTIN_WORKFLOW_TEMPLATES, TemplateStore } from "./template-store.js";

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-tpl-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test("TemplateStore supports CRUD, protects builtins, and saves from room", async () => {
  await withTempDir((dir) => {
    const store = new TemplateStore(dir);
    const initial = store.list();
    assert.ok(BUILTIN_WORKFLOW_TEMPLATES.length >= 14);
    assert.ok(initial.length >= BUILTIN_WORKFLOW_TEMPLATES.length);
    const ids = new Set<string>();
    for (const tpl of BUILTIN_WORKFLOW_TEMPLATES) {
      assert.ok(!ids.has(tpl.id), `duplicate template id: ${tpl.id}`);
      ids.add(tpl.id);
      assert.ok(tpl.personas.length > 0, `empty personas in ${tpl.id}`);
      assert.ok(tpl.kickoffPrompt.trim().length > 0, `empty kickoffPrompt in ${tpl.id}`);
    }

    const builtinId = BUILTIN_WORKFLOW_TEMPLATES[0].id;
    assert.throws(() => store.update(builtinId, { name: "篡改" }), /内置模板/);
    assert.throws(() => store.delete(builtinId), /内置模板/);

    const created = store.create({
      name: "接口安全审查小队",
      category: "audit",
      tags: ["security", "api"],
      sopGoal: "扫描鉴权与 SSRF 边界",
      kickoffPrompt: "开始审查",
      personas: [
        { name: "红队", avatar: "🛡️", role: "攻击面", systemPrompt: "找漏洞" },
        { name: "蓝队", avatar: "🔧", role: "加固", systemPrompt: "修漏洞" },
      ],
    });
    assert.equal(created.builtin, false);
    assert.equal(created.kind, "group");
    assert.equal(created.personas.length, 2);

    // Reload from disk confirms persistence
    const reloaded = new TemplateStore(dir);
    assert.equal(reloaded.getById(created.id)?.name, "接口安全审查小队");
    assert.equal(reloaded.list({ category: "audit", q: "ssrf" }).length >= 1, true);

    const updated = reloaded.update(created.id, { name: "安全审查 v2" });
    assert.equal(updated.name, "安全审查 v2");

    const fromRoom = reloaded.createFromRoom(
      {
        id: "r1",
        name: "线上排障室",
        kind: "direct",
        description: "排查日志",
        icon: "🩺",
        runState: { goal: "定位崩溃", activeSopName: "bug.sop" },
        personas: [
          {
            id: "p1",
            name: "方启明",
            avatar: "🧰",
            role: "排障",
            systemPrompt: "查根因",
            profileInitialized: true,
            inContacts: false,
            createdAt: "",
            updatedAt: "",
          },
        ],
      } as any,
      { category: "debugging" },
    );
    assert.equal(fromRoom.category, "debugging");
    assert.equal(fromRoom.sopGoal, "定位崩溃");

    const personas = reloaded.buildRoomPersonas(updated);
    assert.equal(personas.length, 2);
    assert.ok(personas[0].id.startsWith("persona_tpl_"));

    assert.equal(reloaded.delete(created.id), true);
    assert.equal(reloaded.getById(created.id), null);
  });
});

test("templates routes instantiate room and record audit + webhook event", async () => {
  await withTempDir(async (dir) => {
    const app = new Hono();
    const templateStore = new TemplateStore(dir);
    const auditStore = new AuditTrailStore(dir);
    const dispatched: Array<{ event: string; roomId?: string }> = [];
    const createdRooms: any[] = [];
    const emitted: any[] = [];

    registerTemplatesRoutes(app, {
      templateStore,
      auditStore,
      webhookManager: {
        dispatchEvent: (ev: any) => dispatched.push({ event: ev.event, roomId: ev.roomId }),
      } as any,
      engine: {
        authManager: {
          getPolicy: () => ({ preset: "ask" }),
        },
      } as any,
      kernel: {
        createRoom: (input: any) => {
          const room = { id: "room_new", ...input };
          createdRooms.push(room);
          return room;
        },
        listRooms: () => createdRooms,
        getRoom: (id: string) => createdRooms.find((r) => r.id === id) || null,
      } as any,
      emitRoomUpdated: (room) => emitted.push(room),
    });

    const builtinId = BUILTIN_WORKFLOW_TEMPLATES[0].id;
    const res = await app.request(`/api/templates/${builtinId}/instantiate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "自定义交付房", goal: "上线 v8" }),
    });
    assert.equal(res.status, 201);
    const data = (await res.json()) as any;
    assert.equal(data.room.name, "自定义交付房");
    assert.equal(data.room.goal, "上线 v8");
    assert.ok(data.kickoffPrompt.length > 0);
    assert.equal(emitted.length, 1);
    assert.equal(dispatched[0]?.event, "template.instantiated");
    assert.equal(auditStore.list(10)[0]?.action, "template.instantiated");
  });
});
