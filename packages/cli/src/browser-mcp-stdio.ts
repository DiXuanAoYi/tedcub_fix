#!/usr/bin/env node
/**
 * Standard MCP stdio JSON-RPC 2.0 proxy for Tedcub Built-in Browser.
 * Lets Claude Code, Codex CLI, Gemini CLI, Cursor, and any MCP client control
 * Tedcub's logged-in, fingerprint-isolated built-in browser over 127.0.0.1.
 */
import readline from "node:readline";

const MCP_URL = (process.env.TEDCUB_BROWSER_MCP_URL || "http://127.0.0.1:4310/api/builtin-browser/mcp").trim();
const MCP_TOKEN = (process.env.TEDCUB_BROWSER_MCP_TOKEN || "").trim();
const CLIENT_NAME = (process.env.TEDCUB_MCP_CLIENT_NAME || "external-cli-stdio").trim();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

function writeJsonRpc(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: { id?: string | number | null; method?: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(trimmed);
  } catch {
    writeJsonRpc({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }

  // Notifications without an id do not expect a response.
  if (req.id === undefined && req.method?.startsWith("notifications/")) {
    return;
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Tedcub-Mcp-Client": CLIENT_NAME,
    };
    if (MCP_TOKEN) {
      headers.Authorization = `Bearer ${MCP_TOKEN}`;
    }
    const res = await fetch(MCP_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(req),
    });
    const data = await res.json();
    writeJsonRpc(data);
  } catch (err) {
    writeJsonRpc({
      jsonrpc: "2.0",
      id: req.id ?? null,
      error: {
        code: -32000,
        message: `Failed to reach Tedcub Built-in Browser MCP (${MCP_URL}): ${err instanceof Error ? err.message : String(err)}`,
      },
    });
  }
});
