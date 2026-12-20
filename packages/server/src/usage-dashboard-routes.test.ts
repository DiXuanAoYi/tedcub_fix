import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";
import { registerUsageDashboardRoutes } from "./routes/usage-dashboard-routes.js";
import { registerTerminalRoutes } from "./routes/terminal-routes.js";
import { extractReadableText } from "./routes/url-fetch-routes.js";

function makeTrace(over: {
  roomId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  timestamp?: string;
  model?: string;
}) {
  return {
    traceId: `t-${Math.random().toString(36).slice(2)}`,
    timestamp: over.timestamp ?? new Date().toISOString(),
    roomId: over.roomId,
    roomName: over.roomId,
    segmentId: "seg_001",
    personaName: "Partner",
    engineMode: "openai-compatible",
    model: over.model ?? "gpt-5",
    status: "ok",
    userPreview: "hello",
    timings: { preTurnMs: 1, ttftMs: 1, llmTotalMs: 1, postTurnMs: 1, totalMs: 4 },
    contextStats: {
      systemPromptChars: 100,
      windowMessagesCount: 2,
      inputTokens: over.inputTokens,
      outputTokens: over.outputTokens,
      cacheReadTokens: over.cacheReadTokens ?? 0,
      cacheWriteTokens: 0,
    },
    toolEvents: [],
    rolloverTriggered: false,
    bottleneckHint: "ok",
  };
}

function makeApp(traces: ReturnType<typeof makeTrace>[]) {
  const kernel = {
    listAllTraces: () => traces,
    listRooms: () => [
      { id: "room-a", name: "排版改造", kind: "direct", icon: "🎨" },
      { id: "room-b", name: "排障房间", kind: "direct", icon: "🛠" },
    ],
  };
  const app = new Hono();
  registerUsageDashboardRoutes(app, { kernel: kernel as never });
  return app;
}

test("GET /api/usage/dashboard aggregates totals, daily series and per-room ranking", async () => {
  const now = Date.now();
  const traces = [
    makeTrace({ roomId: "room-a", inputTokens: 1000, outputTokens: 200, cacheReadTokens: 9000, timestamp: new Date(now - 60_000).toISOString() }),
    makeTrace({
      roomId: "room-a",
      inputTokens: 2000,
      outputTokens: 300,
      cacheReadTokens: 18000,
      timestamp: new Date(now - 86_400_000).toISOString(),
    }),
    makeTrace({ roomId: "room-b", inputTokens: 500, outputTokens: 100, cacheReadTokens: 0 }),
    // Older than 30 days → excluded from the 30-day window but still counted all-time.
    makeTrace({ roomId: "room-b", inputTokens: 9999, outputTokens: 9999, timestamp: new Date(now - 90 * 86_400_000).toISOString() }),
  ];
  const app = makeApp(traces);

  const res30 = await app.request("/api/usage/dashboard?days=30");
  assert.equal(res30.status, 200);
  const data = asRecord(await res30.json());
  assert.equal(data.ok, true);
  assert.equal(data.days, 30);
  assert.equal((data.rawUsage as Record<string, number>).turns, 3);
  assert.equal(Array.isArray(data.daily), true);
  // dailySeries covers every day of the window; only 2 days actually have usage
  assert.equal((data.daily as unknown[]).length, 30);
  const activeDays = (data.daily as Array<{ turns: number }>).filter((d) => d.turns > 0);
  assert.equal(activeDays.length, 2, "two distinct UTC days in the 30d window carry usage");

  const byRoom = data.byRoom as Array<Record<string, unknown>>;
  assert.equal(byRoom.length, 2);
  // Highest-usage room ranks first and carries its display name + icon from kernel.listRooms()
  const top = byRoom[0];
  assert.equal(top.roomId, "room-a");
  assert.equal(top.name, "排版改造");
  assert.equal(top.icon, "🎨");
  assert.equal(top.turns, 2);
  assert.equal(top.totalTokens, 1000 + 200 + 9000 + 2000 + 300 + 18000);
  assert.ok(Number(top.apiEquivalentUsd) > 0);

  const month = data.monthToDate as Record<string, number | string>;
  const nowDate = new Date(now);
  const monthStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  const expectedMonthTurns = traces.filter((t) => Date.parse(t.timestamp) >= monthStartMs).length;
  assert.equal(month.turns, expectedMonthTurns, "month-to-date counts only traces inside the calendar month");
  assert.ok(expectedMonthTurns < 4, "the 90-day-old trace never lands in month-to-date");
  assert.ok(String(month.monthStart).length >= 10);

  // All-time keeps the 90-day-old trace.
  const resAll = await app.request("/api/usage/dashboard?days=0");
  const all = asRecord(await resAll.json());
  assert.equal((all.rawUsage as Record<string, number>).turns, 4);
});

test("GET /api/usage/dashboard tolerates empty ledgers and bad/empty days params", async () => {
  const app = makeApp([]);
  const res = await app.request("/api/usage/dashboard?days=abc");
  assert.equal(res.status, 200);
  const data = asRecord(await res.json());
  assert.equal(data.days, 30);
  assert.deepEqual(data.byRoom, []);
  assert.equal((data.rawUsage as Record<string, number>).turns, 0);
  assert.equal((data.monthToDate as Record<string, number>).turns, 0);

  // Empty ?days= must fall back to default 30 instead of coercing "" -> 0 (all-time).
  const emptyRes = await app.request("/api/usage/dashboard?days=");
  assert.equal(emptyRes.status, 200);
  assert.equal(asRecord(await emptyRes.json()).days, 30);
});

test("GET /api/terminal/recent returns an empty snapshot when no terminal session ran", async () => {
  const app = new Hono();
  registerTerminalRoutes(app);
  const res = await app.request("/api/terminal/recent");
  assert.equal(res.status, 200);
  const data = asRecord(await res.json());
  assert.equal(data.ok, true);
  assert.equal(typeof data.text, "string");
  assert.equal(typeof data.truncated, "boolean");
});

test("extractReadableText strips scripts/styles, decodes entities and collapses whitespace", () => {
  const html = `<!doctype html><html><head><title>  Hello &amp; 世界 </title>
    <style>.a{color:red}</style><script>console.log("x")</script></head>
    <body><!-- comment --><h1>标题</h1><p>第一段 &nbsp; a &lt; b &gt; c</p>
    <p>第一段 &nbsp; a &lt; b &gt; c</p><div>第二段</div></body></html>`;
  const { title, text } = extractReadableText(html);
  assert.equal(title, "Hello & 世界");
  assert.equal(text.includes("console.log"), false);
  assert.equal(text.includes("color:red"), false);
  assert.equal(text.includes("comment"), false);
  const lines = text.split("\n");
  assert.ok(lines.includes("标题"));
  assert.ok(lines.includes("第一段 a < b > c"));
  // Consecutive duplicate lines are collapsed
  assert.equal(lines.filter((l) => l === "第一段 a < b > c").length, 1);
  assert.ok(lines.includes("第二段"));
});

function asRecord(v: unknown): Record<string, any> {
  return (v && typeof v === "object" ? v : {}) as Record<string, any>;
}
