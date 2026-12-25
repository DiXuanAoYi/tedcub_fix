import { useCallback, useEffect, useRef } from "react";

/**
 * Shared hover-intent controller for floating browser popovers.
 * Trigger + invisible bridge (`pt-1.5` / `pt-2`) + popover share one wrapper so
 * moving between trigger and panel never prematurely closes the popover, while
 * leaving both auto-closes smoothly after `closeDelayMs`.
 */
export function useHoverIntentPopover(
  open: boolean,
  onClose: () => void,
  closeDelayMs = 190,
) {
  const closeTimerRef = useRef<number | null>(null);
  const pointerInsideRef = useRef(false);

  const cancelClose = useCallback(() => {
    pointerInsideRef.current = true;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    pointerInsideRef.current = false;
    if (!open) return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!pointerInsideRef.current) {
        onClose();
      }
    }, closeDelayMs);
  }, [open, onClose, closeDelayMs]);

  useEffect(() => {
    if (!open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  return {
    onMouseEnter: cancelClose,
    onMouseLeave: scheduleClose,
    cancelClose,
    scheduleClose,
  };
}
