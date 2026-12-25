import { useCallback, useEffect, useRef, type MouseEvent } from "react";

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "file",
  "range",
  "color",
  "image",
  "hidden",
]);

function isTextEntryElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  if (tag === "INPUT") {
    const type = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function hasTextEntryFocusWithin(container: HTMLElement | null): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  if (!active || !isTextEntryElement(active)) return false;
  if (!container) return false;
  return container.contains(active);
}

/**
 * Shared hover-intent controller for floating browser popovers.
 * Trigger + invisible bridge (`pt-1.5` / `pt-2`) + popover share one wrapper so
 * moving between trigger and panel never prematurely closes the popover, while
 * leaving both auto-closes smoothly after `closeDelayMs`.
 *
 * Also guards against unexpected auto-close while a text input/textarea/select
 * inside the popover is focused or `holdOpen` is active (e.g. creating a folder).
 */
export function useHoverIntentPopover(
  open: boolean,
  onClose: () => void,
  closeDelayMs = 190,
  holdOpen = false,
) {
  const closeTimerRef = useRef<number | null>(null);
  const pointerInsideRef = useRef(false);
  const wrapperElRef = useRef<HTMLElement | null>(null);
  const holdOpenRef = useRef(holdOpen);
  holdOpenRef.current = holdOpen;

  const isHeldOrTyping = useCallback(() => {
    if (holdOpenRef.current) return true;
    return hasTextEntryFocusWithin(wrapperElRef.current);
  }, []);

  const clearTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const cancelClose = useCallback(
    (e?: MouseEvent<HTMLElement>) => {
      if (e?.currentTarget) {
        wrapperElRef.current = e.currentTarget;
      }
      pointerInsideRef.current = true;
      clearTimer();
    },
    [clearTimer],
  );

  const scheduleClose = useCallback(
    (e?: MouseEvent<HTMLElement>) => {
      if (e?.currentTarget) {
        wrapperElRef.current = e.currentTarget;
      }
      pointerInsideRef.current = false;
      if (!open || isHeldOrTyping()) return;
      clearTimer();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (!pointerInsideRef.current && !isHeldOrTyping()) {
          onClose();
        }
      }, closeDelayMs);
    },
    [open, onClose, closeDelayMs, clearTimer, isHeldOrTyping],
  );

  useEffect(() => {
    if (!open) {
      clearTimer();
      pointerInsideRef.current = false;
    } else if (holdOpen) {
      clearTimer();
    }
  }, [open, holdOpen, clearTimer]);

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  return {
    containerRef: wrapperElRef,
    onMouseEnter: cancelClose,
    onMouseLeave: scheduleClose,
    cancelClose,
    scheduleClose,
  };
}
