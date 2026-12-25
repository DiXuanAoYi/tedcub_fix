import assert from "node:assert/strict";
import test from "node:test";
import { CuaControlBus, parseWindowObservation } from "./cua-guard.js";

const SAMPLE_WINDOW_JSON = JSON.stringify({
  snapshot_id: "s000a",
  app_name: "SystemSettings",
  title: "Settings",
  elements: [
    { element_token: "s000a:10", role: "TextField", label: "Search", enabled: true },
    { element_token: "s000a:11", role: "Button", label: "Save", enabled: true },
    { element_token: "s000a:12", role: "Button", label: "Cancel", enabled: true },
  ],
});

test("CuaControlBus property: never forwards bare coordinate pointer hijacks in semantic-only mode", async () => {
  const bus = new CuaControlBus({ mode: "semantic-only" });
  let ipcCount = 0;
  const driver = async () => {
    ipcCount += 1;
    return { ok: true, text: "ok" };
  };

  const hijackCases: Array<[string, Record<string, unknown>]> = [
    ["click", { pid: 100, x: 320, y: 240 }],
    ["double_click", { x: 10, y: 20 }],
    ["right_click", { coordinate: [50, 60] }],
    ["mouse_move", { x: 100, y: 100 }],
    ["drag", { start_x: 1, start_y: 2, end_x: 30, end_y: 40 }],
    ["scroll", { x: 100, y: 200, amount: 3 }],
  ];

  for (const [tool, args] of hijackCases) {
    const res = await bus.execute(tool, args, driver);
    assert.equal(res.ok, false, `expected ${tool} with raw coordinates to be blocked`);
    assert.match(res.text, /CuaGuard/);
  }
  assert.equal(ipcCount, 0, "no driver IPC should occur for blocked pointer hijacks");

  // Routing the exact same coordinate call to an isolated virtual desktop/session is permitted
  const isolatedRes = await bus.execute("click", { pid: 100, x: 320, y: 240, isolatedSessionId: "vdesk-1" }, driver);
  assert.equal(isolatedRes.ok, true);
  assert.equal(ipcCount, 1);
  assert.equal(bus.getStats().blockedCursorHijacks, hijackCases.length);
});

test("CuaControlBus enforces NOCA-style snapshot_id & state_hash TOCTOU guard", async () => {
  let now = 1000;
  const bus = new CuaControlBus({ mode: "semantic-only", snapshotTtlMs: 5000, now: () => now });
  let ipcCount = 0;
  const driver = async (tool: string) => {
    ipcCount += 1;
    if (tool === "get_window_state") {
      return {
        ok: true,
        text: JSON.stringify({
          snapshot_id: ipcCount === 1 ? "s0001" : "s0002",
          app_name: "Notepad",
          title: "Untitled",
          elements: [{ element_token: `${ipcCount === 1 ? "s0001" : "s0002"}:1`, role: "Button", label: "Save" }],
        }),
      };
    }
    return { ok: true, text: "clicked" };
  };

  const s1 = await bus.execute("get_window_state", { pid: 42, window_id: "w1" }, driver);
  assert.equal(s1.ok, true);
  const obs1 = parseWindowObservation(s1.text, { pid: 42, window_id: "w1" });
  assert.ok(obs1);

  // Wrong state_hash is rejected locally before IPC
  const wrongHash = await bus.execute(
    "click",
    { element_token: "s0001:1", expected_state_hash: "deadbeef" },
    driver,
  );
  assert.equal(wrongHash.ok, false);
  assert.match(wrongHash.text, /state_hash/);

  // Newer observation supersedes s0001 -> stale token s0001:1 is blocked
  const s2 = await bus.execute("get_window_state", { pid: 42, window_id: "w1" }, driver);
  assert.equal(s2.ok, true);
  const stale = await bus.execute("click", { element_token: "s0001:1" }, driver);
  assert.equal(stale.ok, false);
  assert.match(stale.text, /TOCTOU guard/);

  // Current token s0002:1 succeeds until TTL expires
  const fresh = await bus.execute("click", { element_token: "s0002:1" }, driver);
  assert.equal(fresh.ok, true);
  now += 10_000;
  const expired = await bus.execute("click", { element_token: "s0002:1" }, driver);
  assert.equal(expired.ok, false);
  assert.match(expired.text, /过期/);
  assert.equal(bus.getStats().blockedStaleTokens, 3);
});

test("CuaControlBus blocks browser set_value fallback and directs to agentlimb", async () => {
  const bus = new CuaControlBus();
  let ipcCount = 0;
  const driver = async (tool: string) => {
    ipcCount += 1;
    if (tool === "get_window_state") {
      return {
        ok: true,
        text: JSON.stringify({
          snapshot_id: "s000b",
          app_name: "chrome.exe",
          title: "GitHub",
          elements: [{ element_token: "s000b:5", role: "TextField", label: "Search" }],
        }),
      };
    }
    return { ok: true, text: "ok" };
  };
  await bus.execute("get_window_state", { pid: 900, window_id: "w9" }, driver);
  const blocked = await bus.execute("set_value", { pid: 900, window_id: "w9", element_token: "s000b:5", value: "abc" }, driver);
  assert.equal(blocked.ok, false);
  assert.match(blocked.text, /agentlimb/);
  assert.equal(ipcCount, 1);
});

test("CuaControlBus Action Graph atomic pre-flight & IPC savings benchmark", async () => {
  const bus = new CuaControlBus();
  let ipcCount = 0;
  const driver = async (tool: string) => {
    ipcCount += 1;
    if (tool === "get_window_state") {
      return { ok: true, text: SAMPLE_WINDOW_JSON };
    }
    return { ok: true, text: `${tool}:ok` };
  };

  // Atomic pre-flight abort: missing query prevents any mutating step from executing
  const aborted = await bus.execute(
    "run_action_graph",
    {
      pid: 77,
      window_id: "w7",
      steps: [
        { action: "type_text", query: "Search", text: "network" },
        { action: "click", query: "NonExistentButton" },
      ],
    },
    driver,
  );
  assert.equal(aborted.ok, false);
  assert.equal(ipcCount, 1, "only initial get_window_state should run before pre-flight abort");

  // Second run within 1500ms hits cached snapshot (0 extra get_window_state calls!)
  ipcCount = 0;
  const okRun = await bus.execute(
    "run_action_graph",
    {
      pid: 77,
      window_id: "w7",
      steps: [
        { action: "type_text", query: "Search", text: "network" },
        { action: "click", query: "Save", role: "Button" },
      ],
    },
    driver,
  );
  assert.equal(okRun.ok, true);
  assert.equal(ipcCount, 2, "cached snapshot + 2 semantic actions instead of 2x(get_window_state + action)");
  assert.ok(bus.getStats().cacheHits >= 1);
  assert.ok(bus.getStats().ipcCallsSaved >= 2);
});
