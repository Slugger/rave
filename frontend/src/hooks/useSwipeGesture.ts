"use client";

import { useEffect, useRef, useState } from "react";
import { swipeEnd, swipeMove, swipeStart, type SwipeState } from "@/lib/swipe";

export interface SwipeGestureOptions {
  enabled: boolean;
  canSwipeRight: boolean;
  canSwipeLeft: boolean;
  /** Letting go past the threshold. */
  onCommit: (side: "right" | "left") => void;
}

export interface SwipeGesture {
  /** Offset of the row while the finger is down (0 otherwise). */
  dx: number;
  /** The finger is moving the row (no transition then). */
  dragging: boolean;
  armed: boolean;
}

const IDLE: SwipeGesture = { dx: 0, dragging: false, armed: false };

/**
 * Horizontal swipe on an element, with touch events. The browser keeps
 * vertical scrolling (the element should have `touch-action: pan-y`): the
 * first DIRECTION_LOCK_PX of movement decide, and only a horizontal gesture is
 * taken over. touchstart and touchend are passive; touchmove has to be able to
 * stop the list from scrolling once a swipe has been decided, and does nothing
 * else for vertical gestures. A swipe swallows the click that may follow it.
 */
export function useSwipeGesture(
  ref: React.RefObject<HTMLElement | null>,
  { enabled, canSwipeRight, canSwipeLeft, onCommit }: SwipeGestureOptions,
): SwipeGesture {
  const [gesture, setGesture] = useState<SwipeGesture>(IDLE);
  const opts = useRef({ canSwipeRight, canSwipeLeft, onCommit });
  useEffect(() => {
    opts.current = { canSwipeRight, canSwipeLeft, onCommit };
  }, [canSwipeRight, canSwipeLeft, onCommit]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let state: SwipeState | null = null;
    let suppressClickUntil = 0;

    const onStart = (e: TouchEvent) => {
      state = e.touches.length === 1 ? swipeStart(e.touches[0].clientX, e.touches[0].clientY, window.innerWidth) : null;
    };
    const onMove = (e: TouchEvent) => {
      if (!state || state.phase === "ignored") return;
      if (e.touches.length !== 1) {
        state = { ...state, phase: "ignored" };
        setGesture(IDLE);
        return;
      }
      const { canSwipeRight: right, canSwipeLeft: left } = opts.current;
      const before = state;
      state = swipeMove(state, e.touches[0].clientX, e.touches[0].clientY, {
        width: el.offsetWidth,
        canSwipeRight: right,
        canSwipeLeft: left,
      });
      if (state.phase !== "swiping") return;
      if (e.cancelable) e.preventDefault();
      if (state.armed && !before.armed) navigator.vibrate?.(10);
      setGesture({ dx: state.dx, dragging: true, armed: state.armed });
    };
    const onEnd = () => {
      if (!state) return;
      const side = swipeEnd(state);
      if (state.phase === "swiping") suppressClickUntil = Date.now() + 400;
      state = null;
      setGesture(IDLE);
      if (side) opts.current.onCommit(side);
    };
    const onCancel = () => {
      state = null;
      setGesture(IDLE);
    };
    const onClick = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onCancel, { passive: true });
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
      el.removeEventListener("click", onClick, true);
    };
  }, [ref, enabled]);

  return gesture;
}
