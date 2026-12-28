#!/usr/bin/env node
/**
 * Tedcub Headless CLI (NS-6).
 * Usage:
 *   node packages/cli/src/index.mjs status [--url http://127.0.0.1:4310] [--json]
 *   node packages/cli/src/index.mjs search "<structured query>"
 *   node packages/cli/src/index.mjs eval list|run <suiteId>
 *   node packages/cli/src/index.mjs hub list [query]
 *   node packages/cli/src/index.mjs gateway models
 */

const args = process.argv.slice(2);
let baseUrl = process.env.TEDCUB_URL || "http://127.0.0.1:4310";
const apiKey = process.env.TEDCUB_API_KEY || "";
let asJson = false;
const positional = [];

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--url" && args[i + 1]) {
    baseUrl = args[++i];
  } else if (args[i] === "--json") {
    asJson = true;
  } else {
    positional.push(args[i]);
  }
}

async function req(method, path, body) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function out(data) {
  console.log(asJson ? JSON.stringify(data) : JSON.stringify(data, null, 2));
}

async function main() {
  const [cmd, sub, rest] = positional;
  switch (cmd) {
    case "status":
      return out(await req("GET", "/api/health"));
    case "search":
      return out(await req("GET", `/api/archive/search-structured?q=${encodeURIComponent(sub || "")}`));
    case "eval":
      if (sub === "run" && rest) return out(await req("POST", `/api/eval/suites/${encodeURIComponent(rest)}/run`, {}));
      return out(await req("GET", "/api/eval/suites"));
    case "hub":
      return out(await req("GET", `/api/hub/catalog${sub ? `?q=${encodeURIComponent(sub)}` : ""}`));
    case "gateway":
      return out(await req("GET", "/v1/models"));
    default:
      console.log("Tedcub CLI — commands: status | search <q> | eval [list|run <id>] | hub [q] | gateway");
  }
}

main().catch((err) => {
  console.error(`[tedcub-cli] ${err.message}`);
  process.exit(1);
});
