import assert from "node:assert/strict";
import test from "node:test";
import type { HotContextData, SopKernel, VirtualRoom } from "@chat-sop/sop-kernel";
import {
  handleTedcubMcpRequest,
  handleTedcubMcpRequestAsync,
  type McpHttpResult,
  type TedcubToolSurfaceContext,
} from "./mcp-bridge.js";

type RoomOpts = {
  topic?: string;
  preview?: string;
  updatedAt?: string;
  orchestrate?: "allow" | "ask" | "deny";
  grants?: string[];
  deleted?: boolean;
};

function makeRoom(id: string, name: string, opts: RoomOpts = {}): VirtualRoom {
  const now = opts.updatedAt ?? "2026-12-17T00:00:00.000Z";
  const authState = opts.orchestrate
    ? {
        preset: "workspace",
        capabilities: { orchestrate: opts.orchestrate },
        autoBindFocusDir: false,
        updatedAt: now,
      }
    : opts.grants
      ? {
          preset: "workspace",
          sessionGrants: opts.grants.map((g) => `room_read:${g}`),
          autoBindFocusDir: false,
          updatedAt: now,
        }
      : undefined;
  return {
    id,
    kind: "direct",
    name,
    description: "",
    icon: "",
    personas: [
      {
        id: `persona-${id}`,
        name: `Partner_${id}`,
        avatar: "",
        role: "assistant",
        bio: "",
        systemPrompt: "",
        createdAt: now,
        updatedAt: now,
      },
    ],
    activePersonaId: `persona-${id}`,
    activeSegmentId: "seg_001",
    segments: [],
    runState: { goal: "", currentStep: "", lastDecision: "", status: "idle" },
    assets: [],
    createdAt: now,
    updatedAt: now,
    ...(opts.deleted ? { deletedAt: now } : {}),
    ...(opts.topic ? { latestTopicSummary: opts.topic } : {}),
    ...(opts.preview ? { lastMessagePreview: opts.preview } : {}),
    ...(authState ? { authState } : {}),
  } as unknown as VirtualRoom;
}

type DatasetRecord = {
  createdAt: string;
  roomId: string;
  roomName: string;
  role: "user" | "assistant";
  personaName?: string;
  content: string;
};

const RECORDS: DatasetRecord[] = [
  {
    createdAt: "2026-12-17T01:00:00.000Z",
    roomId: "room-a",
    roomName: "AlphaRoom",
    role: "user",
    content: "AlphaMessageSecret",
  },
  {
    createdAt: "2026-12-17T02:00:00.000Z",
    roomId: "room-b",
    roomName: "BetaRoom",
    role: "assistant",
    personaName: "Partner_room-b",
    content: "BetaMessageSecret",
  },
  {
    createdAt: "2026-12-17T03:00:00.000Z",
    roomId: "room-c",
    roomName: "GammaRoom",
    role: "user",
    content: "GammaMessageSecret",
  },
];

function makeKernel(
  rooms: VirtualRoom[],
  records: DatasetRecord[] = RECORDS,
  hotContext?: Partial<HotContextData>,
): { kernel: SopKernel; scheduledListCalls: { count: number } } {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const scheduledListCalls = { count: 0 };
  const kernel = {
    getRoom: (id: string) => byId.get(id) ?? null,
    listRooms: () => rooms,
    queryChatDataset: (opts: {
      query?: string;
      roomId?: string;
      since?: string;
      until?: string;
      limit?: number;
    }) => {
      let out = records.filter((r) => !opts.roomId || r.roomId === opts.roomId);
      if (opts.query) out = out.filter((r) => r.content.includes(opts.query as string));
      return out.slice(0, opts.limit ?? 100);
    },
    getHotContext: () => ({
      version: "1",
      updatedAt: "2026-12-17T00:00:00.000Z",
      projects: hotContext?.projects ?? [],
      scripts: hotContext?.scripts ?? [],
      decisions: hotContext?.decisions ?? [],
    }),
    getHubSnapshot: () => ({ connected: false, mounts: [] }),
    getHotContextPath: () => "/tmp/tedcub-test-hot-context.yaml",
    resolveDefaultWorkDir: () => "/tmp/tedcub-test-workdir",
    recordToolError: () => {},
    listScheduledTasks: () => {
      scheduledListCalls.count += 1;
      return [];
    },
  } as unknown as SopKernel;
  return { kernel, scheduledListCalls };
}

function callTool(
  kernel: SopKernel,
  name: string,
  args: Record<string, unknown>,
  context?: { defaultRoomId?: string; defaultPersonaId?: string },
): McpHttpResult {
  return handleTedcubMcpRequest(
    kernel,
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } },
    context,
  );
}

function callToolAsync(
  kernel: SopKernel,
  name: string,
  args: Record<string, unknown>,
  context?: TedcubToolSurfaceContext,
): Promise<McpHttpResult> {
  return handleTedcubMcpRequestAsync(
    kernel,
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } },
    context,
  );
}

function resultOf(res: McpHttpResult): { text: string; isError: boolean } {
  const body = res.body as {
    result?: { content?: Array<{ text?: string }>; isError?: boolean };
    error?: unknown;
  };
  assert.ok(body.result, `expected a JSON-RPC tool result, got ${JSON.stringify(res.body)}`);
  return {
    text: (body.result.content || []).map((c) => c.text || "").join("\n"),
    isError: body.result.isError === true,
  };
}

test("query_chat_dataset: guest without roomId is denied (sync and async) and returns no cross-room records", async () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(callTool(kernel, "tedcub_query_chat_dataset", {}, undefined));
  const asyncOut = resultOf(
    await callToolAsync(kernel, "tedcub_query_chat_dataset", {}, undefined),
  );
  for (const res of [out, asyncOut]) {
    assert.equal(res.isError, true);
    assert.match(res.text, /缺少有效的房间身份/);
    assert.equal(res.text.includes("AlphaMessageSecret"), false);
    assert.equal(res.text.includes("BetaMessageSecret"), false);
    assert.equal(res.text.includes("GammaMessageSecret"), false);
    assert.equal(res.text.includes("BetaRoom"), false);
  }
});

test("query_chat_dataset: guest explicitly naming a room is denied", () => {
  const rooms = [makeRoom("room-a", "AlphaRoom"), makeRoom("room-b", "BetaRoom")];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_query_chat_dataset", { roomId: "room-b" }, undefined),
  );
  assert.equal(out.isError, true);
  assert.equal(out.text.includes("BetaMessageSecret"), false);
});

test("query_chat_dataset: employee without grants without roomId sees only own-room records", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_query_chat_dataset", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.isError, false);
  assert.equal(out.text.includes("AlphaMessageSecret"), true);
  assert.equal(out.text.includes("BetaMessageSecret"), false);
  assert.equal(out.text.includes("GammaMessageSecret"), false);
});

test("query_chat_dataset: employee with a room_read grant sees own plus granted room only", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", { grants: ["room-b"] }),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_query_chat_dataset", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.text.includes("AlphaMessageSecret"), true);
  assert.equal(out.text.includes("BetaMessageSecret"), true);
  assert.equal(out.text.includes("GammaMessageSecret"), false);
});

test("query_chat_dataset: manager (sudo) still reads across all rooms", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_query_chat_dataset", {}, { defaultRoomId: "manager-room" }),
  );
  assert.equal(out.text.includes("AlphaMessageSecret"), true);
  assert.equal(out.text.includes("BetaMessageSecret"), true);
  assert.equal(out.text.includes("GammaMessageSecret"), true);
});

test("get_hot_context: guest is denied and no recentChats/topics leak", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", { topic: "AlphaTopics", updatedAt: "2026-12-17T03:00:00.000Z" }),
    makeRoom("room-b", "BetaRoom", { topic: "BetaTopicsSecret", updatedAt: "2026-12-17T04:00:00.000Z" }),
    makeRoom("room-c", "GammaRoom", { topic: "GammaTopics", updatedAt: "2026-12-17T02:00:00.000Z" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(callTool(kernel, "tedcub_get_hot_context", {}, undefined));
  assert.equal(out.isError, true);
  for (const leaked of ["BetaRoom", "BetaTopicsSecret", "GammaRoom", "AlphaRoom"]) {
    assert.equal(out.text.includes(leaked), false, leaked);
  }
});

test("get_hot_context: employee without grants sees no unauthorized recentChats/topics", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", { topic: "AlphaTopics", updatedAt: "2026-12-17T03:00:00.000Z" }),
    makeRoom("room-b", "BetaRoom", { topic: "BetaTopicsSecret", updatedAt: "2026-12-17T04:00:00.000Z" }),
    makeRoom("room-c", "GammaRoom", { topic: "GammaTopics", updatedAt: "2026-12-17T02:00:00.000Z" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as { recentChats: Array<{ roomId: string }> };
  assert.equal(payload.recentChats.length, 0);
  assert.equal(out.text.includes("BetaTopicsSecret"), false);
  assert.equal(out.text.includes("GammaTopics"), false);
  assert.equal(out.text.includes("BetaRoom"), false);
});

test("get_hot_context: employee with a grant sees only readable rooms' recentChats", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", {
      grants: ["room-c"],
      updatedAt: "2026-12-17T03:00:00.000Z",
    }),
    makeRoom("room-b", "BetaRoom", { topic: "BetaTopicsSecret", updatedAt: "2026-12-17T04:00:00.000Z" }),
    makeRoom("room-c", "GammaRoom", { topic: "GammaTopics", updatedAt: "2026-12-17T02:00:00.000Z" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as {
    recentChats: Array<{ roomId: string; topic?: string }>;
  };
  assert.deepEqual(
    payload.recentChats.map((c) => c.roomId),
    ["room-c"],
  );
  assert.equal(out.text.includes("BetaTopicsSecret"), false);
  assert.equal(out.text.includes("BetaRoom"), false);
});

test("get_hot_context: manager (sudo) still sees every room's recentChats", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", { topic: "AlphaTopics", updatedAt: "2026-12-17T03:00:00.000Z" }),
    makeRoom("room-b", "BetaRoom", { topic: "BetaTopicsSecret", updatedAt: "2026-12-17T04:00:00.000Z" }),
    makeRoom("room-c", "GammaRoom", { topic: "GammaTopics", updatedAt: "2026-12-17T02:00:00.000Z" }),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "manager-room" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as { recentChats: Array<{ roomId: string }> };
  const ids = payload.recentChats.map((c) => c.roomId).sort();
  assert.deepEqual(ids, ["room-a", "room-b", "room-c"]);
});

test("get_hot_context: employee cannot target an unauthorized room via args", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom", { topic: "BetaTopicsSecret" }),
  ];
  const { kernel } = makeKernel(rooms);
  const out = resultOf(
    callTool(
      kernel,
      "tedcub_get_hot_context",
      { roomId: "room-b" },
      { defaultRoomId: "room-a" },
    ),
  );
  assert.equal(out.isError, true);
  assert.equal(out.text.includes("BetaTopicsSecret"), false);
  assert.equal(out.text.includes("BetaRoom"), false);
});

test("tedcub_schedule: guest cannot list scheduled tasks across rooms via allRooms", () => {
  const rooms = [makeRoom("room-a", "AlphaRoom")];
  const { kernel, scheduledListCalls } = makeKernel(rooms);
  const out = resultOf(
    callTool(kernel, "tedcub_schedule", { action: "list", allRooms: true }, undefined),
  );
  assert.equal(out.isError, true);
  assert.equal(scheduledListCalls.count, 0);
});

test("guest tools/call is fail-closed for powerful non-room tools (restart/browser), while a real room is unaffected", async () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("deleted-room", "DeletedRoom", { deleted: true }),
  ];
  const { kernel } = makeKernel(rooms);
  let restartCalls = 0;
  let browserCalls = 0;
  let desktopCalls = 0;
  const runtimeHost = {
    requestRestartWhenIdle: async () => {
      restartCalls += 1;
      return { ok: true, text: "restart queued" };
    },
  };
  const coreCapabilities = {
    isBrowserEnabled: () => true,
    isDesktopEnabled: () => true,
    callBrowserTool: async () => {
      browserCalls += 1;
      return { ok: true, text: "browser executed" };
    },
    callDesktopTool: async () => {
      desktopCalls += 1;
      return { ok: true, text: "desktop executed" };
    },
  };
  const privilegedContext = {
    runtimeHost,
    coreCapabilities,
  } as unknown as TedcubToolSurfaceContext;

  // Guest (legacy token / no room identity), nonexistent room, and deleted room are all denied.
  for (const context of [
    privilegedContext,
    { ...privilegedContext, defaultRoomId: "no-such-room" },
    { ...privilegedContext, defaultRoomId: "deleted-room" },
  ] as TedcubToolSurfaceContext[]) {
    const restart = resultOf(
      await callToolAsync(kernel, "tedcub_restart_core", { reason: "test" }, context),
    );
    assert.equal(restart.isError, true);
    assert.match(restart.text, /缺少有效的房间身份/);
    const browser = resultOf(
      await callToolAsync(kernel, "tedcub_browser_control", { tool: "list_tools" }, context),
    );
    assert.equal(browser.isError, true);
    assert.match(browser.text, /缺少有效的房间身份/);
    const desktop = resultOf(
      await callToolAsync(kernel, "tedcub_desktop_control", { tool: "list_tools" }, context),
    );
    assert.equal(desktop.isError, true);
  }
  assert.equal(restartCalls, 0, "guest must never reach runtimeHost.requestRestartWhenIdle");
  assert.equal(browserCalls, 0, "guest must never reach coreCapabilities.callBrowserTool");
  assert.equal(desktopCalls, 0, "guest must never reach coreCapabilities.callDesktopTool");

  // tools/list remains available to guests.
  const listRes = await handleTedcubMcpRequestAsync(
    kernel,
    { jsonrpc: "2.0", id: 9, method: "tools/list" },
    undefined,
  );
  const listBody = listRes.body as { result?: { tools?: Array<{ name: string }> } };
  assert.ok(Array.isArray(listBody.result?.tools));

  // A valid room identity can still use the same host tool.
  const allowed = resultOf(
    await callToolAsync(
      kernel,
      "tedcub_restart_core",
      { reason: "test" },
      { ...privilegedContext, defaultRoomId: "room-a" },
    ),
  );
  assert.equal(allowed.isError, false);
  assert.equal(restartCalls, 1);
  assert.equal(browserCalls, 0);
  assert.equal(desktopCalls, 0);
});

const HOT_CONTEXT_FIXTURE = {
  projects: [
    {
      id: "proj-alpha",
      label: "AlphaProject",
      root: "/projects/alpha",
      topic: "AlphaProjectTopic",
      partners: ["Partner_room-a"],
      keyFiles: [],
      hits: 1,
      lastActive: "2026-12-17T00:00:00.000Z",
    },
    {
      id: "proj-beta",
      label: "BetaProjectSecret",
      root: "/projects/beta",
      topic: "BetaProjectTopicSecret",
      partners: ["Partner_room-b"],
      keyFiles: [],
      hits: 2,
      lastActive: "2026-12-17T01:00:00.000Z",
    },
    {
      id: "proj-mixed",
      label: "MixedProjectSecret",
      root: "/projects/mixed",
      topic: "MixedProjectTopicSecret",
      partners: ["Partner_room-a", "Partner_room-b"],
      keyFiles: [],
      hits: 1,
      lastActive: "2026-12-17T01:30:00.000Z",
    },
    {
      id: "proj-shared",
      label: "SharedProject",
      root: "/projects/shared",
      topic: "SharedProjectTopic",
      partners: [],
      keyFiles: [],
      hits: 1,
      lastActive: "2026-12-17T02:00:00.000Z",
    },
  ],
  scripts: [
    {
      label: "shared-script.sh",
      path: "/tmp/shared-script.sh",
      purpose: "SharedScriptPurpose",
      lastUsed: "2026-12-17T00:00:00.000Z",
      hits: 1,
    },
  ],
  decisions: [
    {
      decision: "AlphaDecisionText",
      room: "AlphaRoom",
      partner: "Partner_room-a",
      timestamp: "2026-12-17T00:00:00.000Z",
    },
    {
      decision: "BetaDecisionSecret",
      room: "BetaRoom",
      partner: "Partner_room-b",
      timestamp: "2026-12-17T01:00:00.000Z",
    },
    {
      decision: "SharedDecisionText",
      room: "未知会话",
      timestamp: "2026-12-17T02:00:00.000Z",
    },
  ],
} satisfies Partial<HotContextData>;

test("get_hot_context: ordinary user does not receive hot projects/decisions attributed to unreadable rooms", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms, RECORDS, HOT_CONTEXT_FIXTURE);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as HotContextData;
  assert.deepEqual(
    payload.projects.map((p) => p.label).sort(),
    ["AlphaProject", "SharedProject"],
  );
  assert.deepEqual(
    payload.decisions.map((d) => d.decision).sort(),
    ["AlphaDecisionText", "SharedDecisionText"],
  );
  assert.deepEqual(
    payload.scripts.map((s) => s.purpose),
    ["SharedScriptPurpose"],
  );
  for (const hidden of [
    "BetaProjectSecret",
    "BetaProjectTopicSecret",
    "MixedProjectSecret",
    "BetaDecisionSecret",
    "Partner_room-b",
  ]) {
    assert.equal(out.text.includes(hidden), false, hidden);
  }
  for (const visible of ["AlphaProject", "SharedProject", "AlphaDecisionText", "SharedDecisionText"]) {
    assert.equal(out.text.includes(visible), true, visible);
  }
});

test("get_hot_context: a room_read grant reveals the granted room's attributed hot entries", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom", { grants: ["room-b"] }),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
  ];
  const { kernel } = makeKernel(rooms, RECORDS, HOT_CONTEXT_FIXTURE);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "room-a" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as HotContextData;
  assert.deepEqual(
    payload.projects.map((p) => p.label).sort(),
    ["AlphaProject", "BetaProjectSecret", "MixedProjectSecret", "SharedProject"],
  );
  assert.deepEqual(
    payload.decisions.map((d) => d.decision).sort(),
    ["AlphaDecisionText", "BetaDecisionSecret", "SharedDecisionText"],
  );
});

test("get_hot_context: manager (sudo) still receives every hot project/script/decision", () => {
  const rooms = [
    makeRoom("room-a", "AlphaRoom"),
    makeRoom("room-b", "BetaRoom"),
    makeRoom("room-c", "GammaRoom"),
    makeRoom("manager-room", "ManagerRoom", { orchestrate: "allow" }),
  ];
  const { kernel } = makeKernel(rooms, RECORDS, HOT_CONTEXT_FIXTURE);
  const out = resultOf(
    callTool(kernel, "tedcub_get_hot_context", {}, { defaultRoomId: "manager-room" }),
  );
  assert.equal(out.isError, false);
  const payload = JSON.parse(out.text) as HotContextData;
  assert.deepEqual(
    payload.projects.map((p) => p.label).sort(),
    ["AlphaProject", "BetaProjectSecret", "MixedProjectSecret", "SharedProject"],
  );
  assert.deepEqual(
    payload.decisions.map((d) => d.decision).sort(),
    ["AlphaDecisionText", "BetaDecisionSecret", "SharedDecisionText"],
  );
  assert.equal(out.text.includes("BetaProjectSecret"), true);
  assert.equal(out.text.includes("BetaDecisionSecret"), true);
});

test("tools/list omits browser/desktop control when enabled in config but host asset is not ready", async () => {
  const { kernel } = makeKernel([makeRoom("room-a", "AlphaRoom")], RECORDS);
  const coreCapabilities = {
    isBrowserEnabled: () => true,
    isDesktopEnabled: () => true,
    isBrowserToolReady: () => false,
    isDesktopToolReady: () => false,
  };
  const res = await handleTedcubMcpRequestAsync(
    kernel,
    { jsonrpc: "2.0", id: 91, method: "tools/list", params: {} },
    { defaultRoomId: "room-a", coreCapabilities } as unknown as TedcubToolSurfaceContext,
  );
  const tools = (((res.body as Record<string, unknown>).result as Record<string, unknown>).tools ||
    []) as Array<{ name: string }>;
  const names = tools.map((t) => t.name);
  assert.equal(names.includes("tedcub_browser_control"), false);
  assert.equal(names.includes("tedcub_desktop_control"), false);
});
