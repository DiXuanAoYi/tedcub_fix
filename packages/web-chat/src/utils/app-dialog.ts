import { useSyncExternalStore } from "react";

export type AppDialogKind = "confirm" | "prompt";

export interface AppDialogRequest {
  id: number;
  kind: AppDialogKind;
  title?: string;
  message: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  resolve: (result: boolean | string | null) => void;
}

let nextId = 1;
const queue: AppDialogRequest[] = [];
const listeners = new Set<() => void>();

function notify() {
  for (const l of listeners) l();
}

function getSnapshot(): AppDialogRequest | null {
  return queue.length > 0 ? queue[0] : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useActiveAppDialog(): AppDialogRequest | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

export function resolveActiveAppDialog(result: boolean | string | null): void {
  const current = queue.shift();
  if (current) {
    current.resolve(result);
    notify();
  }
}

export function appConfirm(
  message: string,
  options?: {
    title?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  },
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    queue.push({
      id: nextId++,
      kind: "confirm",
      message,
      title: options?.title,
      confirmLabel: options?.confirmLabel,
      cancelLabel: options?.cancelLabel,
      danger: options?.danger,
      resolve: (val) => resolve(Boolean(val)),
    });
    notify();
  });
}

export function appPrompt(
  message: string,
  defaultValue = "",
  options?: {
    title?: string;
    placeholder?: string;
    confirmLabel?: string;
    cancelLabel?: string;
  },
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    queue.push({
      id: nextId++,
      kind: "prompt",
      message,
      defaultValue,
      title: options?.title,
      placeholder: options?.placeholder,
      confirmLabel: options?.confirmLabel,
      cancelLabel: options?.cancelLabel,
      resolve: (val) => resolve(typeof val === "string" ? val : null),
    });
    notify();
  });
}
