/** Tiny bus: queue a command for the built-in terminal pane and ask the app to open it. */
const QUEUE_KEY = "__tedcubTerminalQueue";
export const TERMINAL_RUN_EVENT = "tedcub:terminal-run";
export const OPEN_TERMINAL_EVENT = "tedcub:open-terminal-pane";

type QueueHost = Window & { [QUEUE_KEY]?: string[] };

export function queueTerminalCommand(command: string): void {
  const w = window as QueueHost;
  (w[QUEUE_KEY] ||= []).push(command);
  window.dispatchEvent(new CustomEvent(OPEN_TERMINAL_EVENT));
  window.dispatchEvent(new CustomEvent(TERMINAL_RUN_EVENT));
}

export function drainTerminalCommands(): string[] {
  const w = window as QueueHost;
  const q = w[QUEUE_KEY] || [];
  w[QUEUE_KEY] = [];
  return q;
}
