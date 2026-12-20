import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import { isUncOrDevicePath } from "./lan-access.js";

function resolveDefaultShell(): { bin: string; args: string[] } {
  if (process.platform === "win32") {
    return {
      bin: "powershell.exe",
      args: ["-NoLogo", "-NoExit", "-ExecutionPolicy", "Bypass"],
    };
  }
  const userShell = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : "/bin/bash";
  return { bin: userShell, args: ["-i"] };
}

/* ------------------------------------------------------------------ *
 * Recent terminal output ring buffer — consumed by the composer
 * `@终端输出` context reference (GET /api/terminal/recent).
 * Keeps roughly the last 60K chars of the most recent terminal session
 * with ANSI escape sequences stripped.
 * ------------------------------------------------------------------ */
const MAX_RECENT_TERMINAL_CHARS = 60_000;
const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Za-z0-9]/g;

interface TerminalBufferEntry {
  id: number;
  text: string;
  updatedAt: number;
  cwd: string;
  shell: string;
}

let nextTerminalSessionId = 1;
const terminalBuffers = new Map<number, TerminalBufferEntry>();
let latestTerminalSessionId = 0;

export function stripTerminalAnsi(raw: string): string {
  return String(raw || "")
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function appendRecentTerminal(sessionId: number, chunk: string): void {
  const entry = terminalBuffers.get(sessionId);
  if (!entry) return;
  const clean = stripTerminalAnsi(chunk);
  if (!clean) return;
  const next = entry.text + clean;
  entry.text =
    next.length > MAX_RECENT_TERMINAL_CHARS
      ? next.slice(next.length - MAX_RECENT_TERMINAL_CHARS)
      : next;
  entry.updatedAt = Date.now();
  latestTerminalSessionId = sessionId;
}

/** Latest terminal session output (ANSI-stripped, capped). Empty when the terminal never ran. */
export function getRecentTerminalOutput(): { text: string; updatedAt: number; cwd: string; shell: string } {
  const entry = terminalBuffers.get(latestTerminalSessionId);
  if (!entry) return { text: "", updatedAt: 0, cwd: "", shell: "" };
  return { text: entry.text, updatedAt: entry.updatedAt, cwd: entry.cwd, shell: entry.shell };
}

function buildSafeCdCommand(targetDir: string): string | null {
  const trimmed = targetDir.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed) || isUncOrDevicePath(trimmed)) return null;
  let resolved: string;
  try {
    resolved = fs.realpathSync(path.resolve(trimmed));
    if (!fs.statSync(resolved).isDirectory()) return null;
  } catch {
    return null;
  }
  if (process.platform === "win32") {
    // PowerShell single-quoted string: only `'` needs doubling (`''`), no `$`/backtick expansion.
    const psEscaped = resolved.replace(/'/g, "''");
    return `Set-Location -LiteralPath '${psEscaped}'\r\n`;
  }
  // POSIX sh/bash/zsh single-quoted string: close/escape/reopen single quotes.
  const shEscaped = resolved.replace(/'/g, "'\\''");
  return `cd -- '${shEscaped}'\n`;
}

export type WebSocketUpgradeAuthorizer = (req: IncomingMessage) => boolean;

export function attachTerminalWebSocket(
  httpServer: { on: (event: string, listener: (...args: any[]) => void) => void },
  defaultCwd: string,
  authorizeUpgrade?: WebSocketUpgradeAuthorizer,
): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 * 1024 * 1024 });

  httpServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url || "";
    let pathname = "";
    try {
      pathname = new URL(rawUrl, "http://127.0.0.1").pathname;
    } catch {
      return;
    }
    if (pathname !== "/api/terminal/ws") return;
    if (authorizeUpgrade && !authorizeUpgrade(req)) {
      try {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      } catch {
        // ignore
      }
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const parsed = new URL(req.url || "/api/terminal/ws", "http://127.0.0.1");
    const reqCwd = (parsed.searchParams.get("cwd") || "").trim();
    const cwd =
      reqCwd &&
      !/[\r\n\0]/.test(reqCwd) &&
      !isUncOrDevicePath(reqCwd) &&
      fs.existsSync(reqCwd) &&
      fs.statSync(reqCwd).isDirectory()
        ? path.resolve(reqCwd)
        : fs.existsSync(defaultCwd)
          ? defaultCwd
          : os.homedir();

    const { bin, args } = resolveDefaultShell();
    let shellProc: ChildProcessWithoutNullStreams | null = null;
    const sessionId = nextTerminalSessionId++;

    const sendJson = (obj: Record<string, unknown>) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(obj));
      }
    };

    try {
      shellProc = spawn(bin, args, {
        cwd,
        env: {
          ...process.env,
          TERM: "xterm-256color",
          FORCE_COLOR: "1",
        },
        stdio: "pipe",
      });

      // Each terminal connection owns its own ring buffer; bound map size to prevent leaks.
      if (terminalBuffers.size >= 16) {
        const oldestKey = terminalBuffers.keys().next().value;
        if (oldestKey !== undefined && oldestKey !== latestTerminalSessionId) {
          terminalBuffers.delete(oldestKey);
        }
      }
      terminalBuffers.set(sessionId, {
        id: sessionId,
        text: "",
        updatedAt: Date.now(),
        cwd,
        shell: path.basename(bin),
      });
      latestTerminalSessionId = sessionId;

      sendJson({
        type: "ready",
        cwd,
        shell: path.basename(bin),
        pid: shellProc.pid,
      });

      shellProc.stdout.on("data", (chunk: Buffer) => {
        const data = chunk.toString("utf8");
        appendRecentTerminal(sessionId, data);
        sendJson({ type: "stdout", data });
      });

      shellProc.stderr.on("data", (chunk: Buffer) => {
        const data = chunk.toString("utf8");
        appendRecentTerminal(sessionId, data);
        sendJson({ type: "stderr", data });
      });

      shellProc.on("exit", (code, signal) => {
        sendJson({ type: "exit", code, signal });
        try {
          ws.close();
        } catch {
          // ignore
        }
      });

      shellProc.on("error", (err) => {
        sendJson({ type: "error", message: `终端启动失败：${err.message}` });
      });
    } catch (err) {
      sendJson({ type: "error", message: (err as Error)?.message || "无法启动系统终端" });
      ws.close();
      return;
    }

    const killShell = () => {
      if (!shellProc) return;
      const proc = shellProc;
      shellProc = null;
      try {
        if (process.platform === "win32" && proc.pid) {
          spawn("taskkill", ["/pid", String(proc.pid), "/t", "/f"], { stdio: "ignore" }).unref();
        } else {
          proc.kill("SIGTERM");
        }
      } catch {
        // ignore
      }
    };

    ws.on("message", (raw) => {
      if (!shellProc) return;
      try {
        const msg = JSON.parse(raw.toString("utf8")) as {
          type?: string;
          data?: string;
          cwd?: string;
        };
        if (msg.type === "input" && typeof msg.data === "string") {
          shellProc.stdin.write(msg.data);
        } else if (msg.type === "ctrl_c") {
          if (process.platform === "win32") {
            shellProc.stdin.write("\x03\r\n");
          } else {
            shellProc.kill("SIGINT");
          }
        } else if (msg.type === "cd" && typeof msg.cwd === "string") {
          const safeCd = buildSafeCdCommand(msg.cwd);
          if (safeCd) {
            shellProc.stdin.write(safeCd);
          }
        }
      } catch {
        // ignore invalid frames
      }
    });

    ws.on("close", killShell);
    ws.on("error", killShell);
  });
}
