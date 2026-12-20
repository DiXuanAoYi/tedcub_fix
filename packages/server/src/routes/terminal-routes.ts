import type { Hono } from "hono";
import { getRecentTerminalOutput } from "../terminal-ws.js";

/**
 * Terminal context reference for the composer `@终端输出`.
 *
 * GET /api/terminal/recent?maxChars=6000
 * Returns the tail of the most recent terminal session buffer (ANSI stripped),
 * so the user can pull real command output into the prompt without copy-paste.
 */
export function registerTerminalRoutes(app: Hono): void {
  app.get("/api/terminal/recent", (c) => {
    const maxParam = c.req.query("maxChars");
    const maxRaw = maxParam !== undefined && maxParam.trim() !== "" ? Number(maxParam) : NaN;
    const maxChars =
      Number.isFinite(maxRaw) && maxRaw > 0
        ? Math.max(500, Math.min(40000, Math.floor(maxRaw)))
        : 6000;
    const snap = getRecentTerminalOutput();
    const full = snap.text;
    if (!full.trim()) {
      return c.json({
        ok: true,
        empty: true,
        cwd: snap.cwd,
        shell: snap.shell,
        updatedAt: snap.updatedAt,
        text: "",
        truncated: false,
      });
    }
    const truncated = full.length > maxChars;
    const text = truncated ? full.slice(full.length - maxChars) : full;
    return c.json({
      ok: true,
      empty: false,
      cwd: snap.cwd,
      shell: snap.shell,
      updatedAt: snap.updatedAt,
      text,
      truncated,
    });
  });
}
