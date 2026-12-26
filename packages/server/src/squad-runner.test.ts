import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SopKernel, type SquadMemberRunState } from "@chat-sop/sop-kernel";
import { ActiveTurnHub } from "./active-turns.js";
import { SquadPipelineRunner } from "./squad-runner.js";

function withTempKernel(fn: (kernel: SopKernel, dir: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tedcub-squad-runner-"));
  const kernel = new SopKernel({
    dataDir: dir,
    rolloverSoftTokenLimit: 60_000,
    rolloverWindowTurns: 6,
    sopHubDir: null,
  });
  return fn(kernel, dir).finally(() => {
    kernel.dispose();
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // ignore
    }
  });
}

function createControllableEngine(kernel: SopKernel) {
  const abortedRooms: string[] = [];
  const startedSubRooms: string[] = [];
  const inFlight = new Map<
    string,
    {
      resolveDone: (result?: { ok?: boolean; text?: string; error?: string }) => void;
      onEvent: (ev: any) => void;
    }
  >();

  let waitForTwoStartedResolve: (() => void) | null = null;
  const twoStartedPromise = new Promise<void>((resolve) => {
    waitForTwoStartedResolve = resolve;
  });

  const engine: any = {
    getRoomActiveModelInfo: () => ({ mode: "demo", model: "demo-local" }),
    abortRoomTurn: (roomId: string, reason = "aborted") => {
      abortedRooms.push(roomId);
      const pending = inFlight.get(roomId);
      if (pending) {
        inFlight.delete(roomId);
        pending.onEvent({ type: "aborted" });
        pending.resolveDone({ ok: false, text: "", error: reason });
      }
    },
    sendMessage: async (
      roomId: string,
      _prompt: string,
      onEvent: (ev: any) => void,
    ) => {
      startedSubRooms.push(roomId);
      if (startedSubRooms.length >= 2 && waitForTwoStartedResolve) {
        waitForTwoStartedResolve();
        waitForTwoStartedResolve = null;
      }
      return await new Promise<void>((resolve) => {
        inFlight.set(roomId, {
          onEvent,
          resolveDone: (opts) => {
            const ok = opts?.ok ?? true;
            const text = opts?.text ?? "done";
            if (ok) {
              const msgRec = kernel.recordRoomMessage(roomId, { role: "assistant", content: text });
              onEvent({
                type: "done",
                result: {
                  assistantMessage: msgRec.message,
                },
              });
            } else {
              onEvent({
                type: "done",
                result: {
                  error: opts?.error || "failed",
                },
              });
            }
            resolve();
          },
        });
      });
    },
  };

  return { engine, abortedRooms, startedSubRooms, inFlight, twoStartedPromise };
}

test("SquadPipelineRunner concurrent DAG wave: stopFlowByRoom aborts ALL running wave members and leaves zero running", async () => {
  await withTempKernel(async (kernel) => {
    const direct = kernel.createRoom({
      name: "Boss",
      kind: "direct",
      authState: {
        capabilities: { orchestrate: "allow" },
        updatedAt: new Date().toISOString(),
      },
      personas: [
        {
          id: "p_boss",
          name: "主控",
          role: "manager",
          avatar: "a.png",
          accentColor: "#3b82f6",
          systemPrompt: "Lead",
        },
      ],
    });
    const hub = new ActiveTurnHub();
    const { engine, abortedRooms, startedSubRooms, twoStartedPromise } = createControllableEngine(kernel);
    const runner = new SquadPipelineRunner({ kernel, engine, activeTurnHub: hub });

    const dispatched = await runner.executeDispatch({
      recordKey: `sq_${Date.now()}_stop`,
      sourceRoomId: direct.id,
      originalUserMessage: "Parallel work",
      plan: {
        projectTitle: "Parallel Test",
        mainBrief: "Run A and B concurrently",
        delegates: [
          { name: "Alice", role: "engineer", task: "Task A" },
          { name: "Bob", role: "reviewer", task: "Task B" },
          { name: "Charlie", role: "summarizer", task: "Task C", dependsOn: ["Alice", "Bob"] },
        ],
      },
      selectedDelegates: [
        { name: "Alice", role: "engineer", task: "Task A" },
        { name: "Bob", role: "reviewer", task: "Task B" },
        { name: "Charlie", role: "summarizer", task: "Task C", dependsOn: ["Alice", "Bob"] },
      ],
    });

    await Promise.race([
      twoStartedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timed out waiting for parallel wave")), 3000)),
    ]);
    assert.equal(startedSubRooms.length, 2, "both independent wave members start concurrently");

    const stopRes = await runner.stopFlowByRoom(dispatched.groupRoom.id, "group", { wait: true });
    assert.equal(stopRes.stopped, true);
    assert.equal(stopRes.groupRoomId, dispatched.groupRoom.id);

    for (const rid of startedSubRooms) {
      assert.ok(abortedRooms.includes(rid), `expected subRoom ${rid} to be aborted`);
    }

    await new Promise((r) => setTimeout(r, 40));
    const finalRec = runner.findLatestRecordForRoom(dispatched.groupRoom.id)!;
    assert.equal(
      finalRec.members.filter((m: SquadMemberRunState) => m.status === "running").length,
      0,
      "no member may remain in running status after stopFlowByRoom",
    );
    assert.equal(
      finalRec.members.filter((m: SquadMemberRunState) => m.status === "paused").length,
      2,
      "both aborted wave members must be marked paused",
    );
  });
});

test("SquadPipelineRunner concurrent DAG wave: single-member error aborts sibling wave members cleanly", async () => {
  await withTempKernel(async (kernel) => {
    const direct = kernel.createRoom({
      name: "Boss2",
      kind: "direct",
      authState: {
        capabilities: { orchestrate: "allow" },
        updatedAt: new Date().toISOString(),
      },
      personas: [
        {
          id: "p_boss2",
          name: "主控",
          role: "manager",
          avatar: "a.png",
          accentColor: "#3b82f6",
          systemPrompt: "Lead",
        },
      ],
    });
    const hub = new ActiveTurnHub();
    const { engine, abortedRooms, startedSubRooms, inFlight, twoStartedPromise } =
      createControllableEngine(kernel);
    const runner = new SquadPipelineRunner({ kernel, engine, activeTurnHub: hub });

    const dispatched = await runner.executeDispatch({
      recordKey: `sq_${Date.now()}_err`,
      sourceRoomId: direct.id,
      originalUserMessage: "Parallel work with failure",
      plan: {
        projectTitle: "Failure Propagation Test",
        mainBrief: "Fail A while B is running",
        delegates: [
          { name: "Alice", role: "engineer", task: "Task A" },
          { name: "Bob", role: "reviewer", task: "Task B" },
          { name: "Charlie", role: "summarizer", task: "Task C", dependsOn: ["Alice", "Bob"] },
        ],
      },
      selectedDelegates: [
        { name: "Alice", role: "engineer", task: "Task A" },
        { name: "Bob", role: "reviewer", task: "Task B" },
        { name: "Charlie", role: "summarizer", task: "Task C", dependsOn: ["Alice", "Bob"] },
      ],
    });

    await Promise.race([
      twoStartedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timed out waiting for parallel wave")), 3000)),
    ]);

    const firstRoom = startedSubRooms[0];
    const secondRoom = startedSubRooms[1];
    inFlight.get(firstRoom)!.resolveDone({ ok: false, error: "boom failure" });

    await new Promise((r) => setTimeout(r, 80));

    assert.ok(abortedRooms.includes(secondRoom), "sibling wave member must be aborted on member failure");
    const rec = runner.findLatestRecordForRoom(dispatched.groupRoom.id)!;
    assert.equal(rec.phase, "error");
    assert.equal(
      rec.members.filter((m: SquadMemberRunState) => m.status === "running").length,
      0,
      "no wave sibling should stay stuck as running after wave halt",
    );
    assert.ok(rec.members.some((m: SquadMemberRunState) => m.status === "error"));
    assert.ok(rec.members.some((m: SquadMemberRunState) => m.status === "paused"));
  });
});
