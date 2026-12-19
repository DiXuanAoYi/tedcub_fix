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

      sendJson({
        type: "ready",
        cwd,
        shell: path.basename(bin),
        pid: shellProc.pid,
      });

      shellProc.stdout.on("data", (chunk: Buffer) => {
        sendJson({ type: "stdout", data: chunk.toString("utf8") });
      });

      shellProc.stderr.on("data", (chunk: Buffer) => {
        sendJson({ type: "stderr", data: chunk.toString("utf8") });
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
