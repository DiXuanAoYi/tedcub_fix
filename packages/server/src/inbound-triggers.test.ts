import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import {
  InboundTriggerStore,
  renderInboundPromptTemplate,
  signInboundPayload,
  verifyInboundSignature,
} from "./inbound-triggers.js";
import { registerInboundTriggerRoutes } from "./routes/inbound-triggers-routes.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-inbound-"));
}

describe("Inbound Webhook Triggers Gateway", () => {
  it("verifies HMAC-SHA256 signatures strictly and renders templates safely", () => {
    const secret = "tcin_super_secret_key_1234";
    const body = JSON.stringify({ action: "opened", pr: 42 });
    const sig = signInboundPayload(secret, body);
    assert.equal(verifyInboundSignature(secret, body, sig), true);
    assert.equal(verifyInboundSignature(secret, body, "sha256=deadbeef"), false);
    assert.equal(verifyInboundSignature(secret, body + " ", sig), false);
    assert.equal(verifyInboundSignature(secret, body, undefined), false);

    const rendered = renderInboundPromptTemplate("Event={{event}} Source={{source}} Data={{payload}}", {
      event: "pull_request",
      source: "GitHub-Hookshot",
      payloadText: body,
    });
    assert.ok(rendered.includes("Event=pull_request"));
    assert.ok(rendered.includes("Source=GitHub-Hookshot"));
    assert.ok(rendered.includes('"pr":42'));
  });

  it("rejects unsigned requests with 401 and dispatches signed requests to target room", async () => {
    const dir = makeTempDir();
    try {
      const store = new InboundTriggerStore(dir);
      const { trigger, secret } = store.create({
        name: "GitHub PR Trigger",
        targetKind: "room",
        roomId: "room-pr",
      });
      // Secret must never appear in public list
      assert.equal(JSON.stringify(store.list()).includes(secret), false);

      const scheduled: Array<Record<string, unknown>> = [];
      const app = new Hono();
      registerInboundTriggerRoutes(app, {
        kernel: {
          getRoom: (id: string) => (id === "room-pr" ? { id: "room-pr", name: "PR Room" } : undefined),
          createScheduledTask: (task: Record<string, unknown>) => {
            scheduled.push(task);
            return task;
          },
        } as any,
        engine: { authManager: { getPolicy: () => ({ preset: "readonly" }) } } as any,
        triggerStore: store,
        workflowStore: { getById: () => undefined } as any,
        isLocalDesktopRequest: () => true,
        emitRoomUpdated: () => {},
      });

      const payload = JSON.stringify({ ref: "refs/heads/main" });
      const badRes = await app.request(`/api/hooks/in/${trigger.id}`, {
        method: "POST",
        body: payload,
        headers: { "x-hub-signature-256": "sha256=0000" },
      });
      assert.equal(badRes.status, 401);
      assert.equal(scheduled.length, 0);

      const okRes = await app.request(`/api/hooks/in/${trigger.id}`, {
        method: "POST",
        body: payload,
        headers: {
          "x-hub-signature-256": signInboundPayload(secret, payload),
          "x-github-event": "push",
        },
      });
      assert.equal(okRes.status, 202);
      assert.equal(scheduled.length, 1);
      assert.equal(scheduled[0].roomId, "room-pr");
      assert.equal(store.getById(trigger.id)?.triggerCount, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
