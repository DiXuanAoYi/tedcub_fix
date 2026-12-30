import { useEffect, useRef } from "react";

/**
 * Visibility-aware polling interval hook.
 * Automatically pauses when the tab/window is hidden (`document.hidden === true`)
 * and triggers an immediate catch-up tick when the user returns to the app.
 */
export function useVisibilityInterval(
  callback: () => void,
  delayMs: number | null,
  options?: { immediateOnVisible?: boolean },
): void {
  const savedCallback = useRef(callback);
  savedCallback.current = callback;
  const immediateOnVisible = options?.immediateOnVisible ?? true;

  useEffect(() => {
    if (delayMs === null || delayMs <= 0) return;

    let timer: number | null = null;

    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          savedCallback.current();
        }
      }, delayMs);
    };

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stop();
      } else {
        if (immediateOnVisible) {
          savedCallback.current();
        }
        start();
      }
    };

    if (!document.hidden) {
      start();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [delayMs, immediateOnVisible]);
}
