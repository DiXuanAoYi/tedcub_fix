import fs from "node:fs";

const args = process.argv.slice(2);
if (!args.includes("acp") || !args.includes("--profile")) {
  console.error("bad dsh args: " + args.join(" "));
  process.exit(2);
}

let buf = "";
let permSeq = 0;
const sessions = new Map();
const pendingPerm = new Map();

function send(o) {
  process.stdout.write(JSON.stringify(o) + "\n");
}
function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}
function fail(id, message) {
  send({ jsonrpc: "2.0", id, error: { code: -32602, message } });
}
function update(sid, u) {
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update: u } });
}
function optionsFor(s) {
  const tuple = (p, m) => JSON.stringify([p, m]);
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: s.config.model,
      options: [
        {
          group: "deepseek-account",
          name: "DeepSeek Account",
          options: [
            { value: tuple("deepseek-account", "deepseek-flash"), name: "DeepSeek Flash" },
            { value: tuple("deepseek-account", "deepseek-v4-pro"), name: "DeepSeek Pro" },
          ],
        },
      ],
    },
    {
      id: "reasoning_effort",
      name: "Reasoning effort",
      category: "thought_level",
      type: "select",
      currentValue: s.config.reasoning_effort,
      options: [
        { value: "off", name: "Off" },
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
        { value: "max", name: "Max" },
      ],
    },
  ];
}
function askPermission(sid, callId) {
  return new Promise((resolve) => {
    const id = "mock-perm-" + ++permSeq;
    pendingPerm.set(id, resolve);
    send({
      jsonrpc: "2.0",
      id,
      method: "session/request_permission",
      params: {
        sessionId: sid,
        toolCall: { toolCallId: callId },
        options: [
          { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
          { optionId: "reject-once", name: "Reject", kind: "reject_once" },
        ],
      },
    });
  });
}

async function handle(msg) {
  const id = msg.id;
  const method = msg.method;
  const params = msg.params || {};
  if (method === "initialize") {
    return reply(id, {
      protocolVersion: 1,
      agentInfo: { name: "mock-dsh-acp", version: "0.0.1" },
      agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } },
      authMethods: [],
    });
  }
  if (method === "session/new") {
    const sid = "dsh_mock_sess_001";
    sessions.set(sid, {
      cwd: params.cwd,
      active: true,
      config: {
        model: JSON.stringify(["deepseek-official", "deepseek-v4-flash"]),
        reasoning_effort: "high",
      },
    });
    return reply(id, { sessionId: sid, configOptions: optionsFor(sessions.get(sid)) });
  }
  if (method === "session/set_config_option") {
    const s = sessions.get(params.sessionId);
    if (!s) return fail(id, "unknown session");
    s.config[params.configId] = params.value;
    return reply(id, { configOptions: optionsFor(s) });
  }
  if (method === "session/resume") {
    const s = sessions.get(params.sessionId);
    if (!s) return fail(id, "unknown session");
    if (s.active) return fail(id, "session is already active");
    s.active = true;
    return reply(id, { configOptions: optionsFor(s) });
  }
  if (method === "session/prompt") {
    const sid = params.sessionId;
    const s = sessions.get(sid);
    if (!s) return fail(id, "unknown session");
    const text = (params.prompt || []).map((p) => p.text || "").join("");
    if (
      s.config.model !== JSON.stringify(["deepseek-account", "deepseek-flash"]) ||
      s.config.reasoning_effort !== "low"
    ) {
      return fail(id, "model/effort config not applied: " + JSON.stringify(s.config));
    }
    update(sid, {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "mock dsh thinking" },
    });
    update(sid, { sessionUpdate: "usage_update", used: 1234, size: 100000 });
    let answer = "DSH hello";
    if (text.includes("TOOL_STEP")) {
      const callId = "dsh_mock_tool_1";
      update(sid, {
        sessionUpdate: "tool_call",
        toolCallId: callId,
        title: "write",
        kind: "other",
        status: "in_progress",
        rawInput: {
          file_path: "mock-dsh.txt",
          content: "hello",
          sandbox_permissions: "workspace-write",
          justification: "mock approval",
        },
      });
      const choice = await askPermission(sid, callId);
      if (choice === "allow-once") {
        fs.writeFileSync("mock-dsh.txt", "hello");
        update(sid, {
          sessionUpdate: "tool_call_update",
          toolCallId: callId,
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: "Created file" } }],
        });
        answer = "DSH tool ok";
      } else {
        update(sid, {
          sessionUpdate: "tool_call_update",
          toolCallId: callId,
          status: "failed",
          content: [{ type: "content", content: { type: "text", text: "permission rejected" } }],
        });
        answer = "DSH tool rejected";
      }
    } else if (text.includes("second dsh")) {
      answer = "DSH resumed ok";
    }
    update(sid, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: answer },
    });
    update(sid, { sessionUpdate: "usage_update", used: 1800, size: 100000 });
    return reply(id, { stopReason: "end_turn" });
  }
  if (method === "session/close") {
    const s = sessions.get(params.sessionId);
    if (s) s.active = false;
    return reply(id, {});
  }
  if (method === "session/cancel") return;
  if (id !== undefined) fail(id, "unsupported method " + method);
}

let chain = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.id !== undefined && m.method === undefined && pendingPerm.has(m.id)) {
      const resolve = pendingPerm.get(m.id);
      pendingPerm.delete(m.id);
      resolve(m.result && m.result.outcome ? m.result.outcome.optionId : "");
      continue;
    }
    chain = chain.then(() => handle(m)).catch((e) => console.error(String(e)));
  }
});
process.stdin.on("end", () => {});
