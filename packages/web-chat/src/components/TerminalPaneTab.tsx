import { TERMINAL_RUN_EVENT, drainTerminalCommands } from "../terminal-bus";
import React, { useEffect, useRef, useState } from "react";
import {
  CornerDownLeft,
  MessageSquarePlus,
  RefreshCw,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";

interface TerminalPaneTabProps {
  cwd?: string;
  isEn?: boolean;
}

interface TermLine {
  id: number;
  stream: "stdout" | "stderr" | "system";
  text: string;
}

function stripAnsi(raw: string): string {
  return raw.replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, "").replace(/\r/g, "");
}

export function TerminalPaneTab({ cwd, isEn = false }: TerminalPaneTabProps) {
  const [status, setStatus] = useState<"connecting" | "connected" | "closed">("connecting");
  const [shellName, setShellName] = useState("shell");
  const [activeCwd, setActiveCwd] = useState(cwd || "");
  const [lines, setLines] = useState<TermLine[]>([]);
  const [cmdInput, setCmdInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [histCursor, setHistCursor] = useState(-1);
  const [reconnectSeq, setReconnectSeq] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lineIdRef = useRef(1);

  const flushQueuedCommands = () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    for (const cmd of drainTerminalCommands()) {
      appendLine("system", `> ${cmd}\n`);
      ws.send(JSON.stringify({ type: "input", data: `${cmd}\n` }));
    }
  };

  const appendLine = (stream: TermLine["stream"], rawText: string) => {
    const clean = stripAnsi(rawText);
    if (!clean) return;
    setLines((prev) => {
      const next = [...prev, { id: lineIdRef.current++, stream, text: clean }];
      return next.length > 600 ? next.slice(-600) : next;
    });
  };

  useEffect(() => {
    setStatus("connecting");
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const qs = cwd ? `?cwd=${encodeURIComponent(cwd)}` : "";
    const ws = new WebSocket(`${proto}//${window.location.host}/api/terminal/ws${qs}`);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          cwd?: string;
          shell?: string;
          message?: string;
          code?: number | null;
        };
        if (msg.type === "ready") {
          setStatus("connected");
          if (msg.shell) setShellName(msg.shell);
          if (msg.cwd) setActiveCwd(msg.cwd);
          appendLine("system", `[${msg.shell || "terminal"} 已就绪 · 目录: ${msg.cwd || ""}]\n`);
          flushQueuedCommands();
        } else if (msg.type === "stdout" && msg.data) {
          appendLine("stdout", msg.data);
        } else if (msg.type === "stderr" && msg.data) {
          appendLine("stderr", msg.data);
        } else if (msg.type === "error" && msg.message) {
          appendLine("stderr", `${msg.message}\n`);
        } else if (msg.type === "exit") {
          setStatus("closed");
          appendLine("system", `\n[进程已退出 code=${msg.code ?? 0}]\n`);
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      setStatus("closed");
    };

    return () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    };
  }, [reconnectSeq]);

  useEffect(() => {
    window.addEventListener(TERMINAL_RUN_EVENT, flushQueuedCommands);
    return () => window.removeEventListener(TERMINAL_RUN_EVENT, flushQueuedCommands);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onWsChanged = (ev: Event) => {
      const nextDir = (ev as CustomEvent<{ dir?: string }>).detail?.dir;
      if (!nextDir || nextDir === activeCwd) return;
      setActiveCwd(nextDir);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "cd", cwd: nextDir }));
        appendLine("system", `[已同步工作空间目录: ${nextDir}]
`);
      }
    };
    window.addEventListener("tedcub:workspace-changed", onWsChanged);
    return () => window.removeEventListener("tedcub:workspace-changed", onWsChanged);
  }, [activeCwd]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [lines]);

  const sendCommand = () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const cmd = cmdInput;
    if (cmd.trim()) {
      setHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 80));
    }
    setHistCursor(-1);
    setCmdInput("");
    appendLine("system", `> ${cmd}\n`);
    ws.send(JSON.stringify({ type: "input", data: `${cmd}\n` }));
  };

  const handleCtrlC = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "ctrl_c" }));
      appendLine("system", "^C\n");
    }
  };

  const handleSendLogsToAi = () => {
    const recent = lines
      .slice(-30)
      .map((l) => l.text)
      .join("")
      .trim()
      .slice(-1800);
    if (!recent) return;
    const snippet = `请帮我排查右侧终端的最近输出/报错：\n\`\`\`text\n${recent}\n\`\`\`\n`;
    window.dispatchEvent(new CustomEvent("tedcub:insert-composer-quote", { detail: { text: snippet } }));
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#0b1120] text-slate-200">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-[#0f172a] px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="font-mono font-semibold text-slate-100">{shellName}</span>
          <span
            className={`h-2 w-2 rounded-full ${
              status === "connected" ? "bg-emerald-400" : status === "connecting" ? "bg-amber-400 animate-pulse" : "bg-rose-500"
            }`}
          />
          {activeCwd && (
            <span className="truncate font-mono text-[10px] text-slate-400" title={activeCwd}>
              {activeCwd}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleSendLogsToAi}
            title={isEn ? "Send recent terminal output to chat" : "把终端报错/输出一键发到对话框排查"}
            className="inline-flex items-center gap-1 rounded-md border border-sky-700/70 bg-sky-950/70 px-2 py-0.5 text-[10.5px] font-medium text-sky-300 hover:bg-sky-900/80"
          >
            <MessageSquarePlus className="h-3 w-3" />
            <span>{isEn ? "Ask AI" : "报错发AI"}</span>
          </button>
          <button
            type="button"
            onClick={handleCtrlC}
            title="Ctrl+C"
            className="inline-flex items-center gap-1 rounded-md border border-rose-800/70 bg-rose-950/60 px-2 py-0.5 text-[10.5px] text-rose-300 hover:bg-rose-900/70"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>Ctrl+C</span>
          </button>
          <button
            type="button"
            onClick={() => setLines([])}
            title={isEn ? "Clear" : "清屏"}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setReconnectSeq((n) => n + 1)}
            title={isEn ? "Restart Shell" : "重连终端"}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed"
      >
        {lines.map((l) => (
          <span
            key={l.id}
            className={`whitespace-pre-wrap break-all ${
              l.stream === "stderr"
                ? "text-rose-400"
                : l.stream === "system"
                  ? "text-sky-400"
                  : "text-slate-100"
            }`}
          >
            {l.text}
          </span>
        ))}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-slate-800 bg-[#0f172a] px-3 py-2">
        <span className="font-mono text-xs font-bold text-emerald-400">&gt;</span>
        <input
          type="text"
          value={cmdInput}
          disabled={status !== "connected"}
          onChange={(e) => setCmdInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              sendCommand();
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (history.length > 0) {
                const next = Math.min(history.length - 1, histCursor + 1);
                setHistCursor(next);
                setCmdInput(history[next]);
              }
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              if (histCursor <= 0) {
                setHistCursor(-1);
                setCmdInput("");
              } else {
                const next = histCursor - 1;
                setHistCursor(next);
                setCmdInput(history[next]);
              }
            } else if (e.ctrlKey && (e.key === "c" || e.key === "C")) {
              e.preventDefault();
              handleCtrlC();
            }
          }}
          placeholder={isEn ? "Type command & press Enter…" : "输入命令回车执行（支持 ↑↓ 历史与 Ctrl+C）…"}
          className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-slate-100 outline-none placeholder:text-slate-500 disabled:opacity-40"
        />
        <button
          type="button"
          disabled={status !== "connected"}
          onClick={sendCommand}
          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          <CornerDownLeft className="h-3 w-3" />
          <span>{isEn ? "Run" : "执行"}</span>
        </button>
      </div>
    </div>
  );
}
