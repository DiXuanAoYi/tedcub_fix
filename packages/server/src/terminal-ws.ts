import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";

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

let recentTerminal: { text: string; updatedAt: number; cwd: string; shell: string } = {
  text: "",
  updatedAt: 0,
  cwd: "",
  shell: "",
};

export function stripTerminalAnsi(raw: string): string {
  return String(raw || "")
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function appendRecentTerminal(chunk: string): void {
  const clean = stripTerminalAnsi(chunk);
  if (!clean) return;
  const next = recentTerminal.text + clean;
  recentTerminal.text =
    next.length > MAX_RECENT_TERMINAL_CHARS
      ? next.slice(next.length - MAX_RECENT_TERMINAL_CHARS)
      : next;
  recentTerminal.updatedAt = Date.now();
}

/** Latest terminal session output (ANSI-stripped, capped). Empty when the terminal never ran. */
export function getRecentTerminalOutput(): { text: string; updatedAt: number; cwd: string; shell: string } {
  return { ...recentTerminal };
}

export function attachTerminalWebSocket(
  httpServer: { on: (event: string, listener: (...args: any[]) => void) => void },
  defaultCwd: string,
): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url || "";
    if (!rawUrl.startsWith("/api/terminal/ws")) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const parsed = new URL(req.url || "/api/terminal/ws", "http://127.0.0.1");
    const reqCwd = (parsed.searchParams.get("cwd") || "").trim();
    const cwd =
      reqCwd && fs.existsSync(reqCwd) && fs.statSync(reqCwd).isDirectory()
        ? path.resolve(reqCwd)
        : fs.existsSync(defaultCwd)
          ? defaultCwd
          : os.homedir();

    const { bin, args } = resolveDefaultShell();
    let shellProc: ChildProcessWithoutNullStreams | null = null;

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

      // A new session becomes the "most recent terminal" for `@终端输出`.
      recentTerminal = { text: "", updatedAt: Date.now(), cwd, shell: path.basename(bin) };

      sendJson({
        type: "ready",
        cwd,
        shell: path.basename(bin),
        pid: shellProc.pid,
      });

      shellProc.stdout.on("data", (chunk: Buffer) => {
        const data = chunk.toString("utf8");
        appendRecentTerminal(data);
        sendJson({ type: "stdout", data });
      });

      shellProc.stderr.on("data", (chunk: Buffer) => {
        const data = chunk.toString("utf8");
        appendRecentTerminal(data);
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
        } else if (msg.type === "cd" && typeof msg.cwd === "string" && fs.existsSync(msg.cwd)) {
          const escaped = msg.cwd.replace(/"/g, '\\"');
          shellProc.stdin.write(`cd "${escaped}"${process.platform === "win32" ? "\r\n" : "\n"}`);
        }
      } catch {
        // ignore invalid frames
      }
    });

    ws.on("close", killShell);
    ws.on("error", killShell);
  });
}
