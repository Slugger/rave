"use client";

import { useEffect, useRef, useState } from "react";
import { swipeEnd, swipeMove, swipeStart, type SwipeState } from "@/lib/swipe";

export interface SwipeGestureOptions {
  enabled: boolean;
  canSwipeRight: boolean;
  canSwipeLeft: boolean;
  /** Whether letting go can perform the action (default yes); false = it always springs back. */
  canCommitRight?: boolean;
  canCommitLeft?: boolean;
  /**
   * Asked when a finger goes down: which sides may be taken over from there
   * (e.g. not while the content under it can still scroll that way).
   */
  sidesAt?: (target: EventTarget | null) => { right: boolean; left: boolean };
  /**
   * A same-origin iframe inside the element (a sandboxed mail body): touches
   * on it stay in its document, so the gesture listens there as well.
   */
  frameDoc?: Document | null;
  /** Letting go past the threshold. */
  onCommit: (side: "right" | "left") => void;
}

export interface SwipeGesture {
  /** Offset of the finger from where it went down, while it moves the element (0 otherwise). */
  dx: number;
  /** The finger is moving the element (no transition then). */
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
 * else for vertical gestures. Two fingers (pinch zoom) are left alone. A swipe
 * swallows the click that may follow it.
 */
export function useSwipeGesture(
  ref: React.RefObject<HTMLElement | null>,
  { enabled, canSwipeRight, canSwipeLeft, canCommitRight, canCommitLeft, sidesAt, frameDoc, onCommit }: SwipeGestureOptions,
): SwipeGesture {
  const [gesture, setGesture] = useState<SwipeGesture>(IDLE);
  const opts = useRef({ canSwipeRight, canSwipeLeft, canCommitRight, canCommitLeft, sidesAt, onCommit });
  useEffect(() => {
    opts.current = { canSwipeRight, canSwipeLeft, canCommitRight, canCommitLeft, sidesAt, onCommit };
  }, [canSwipeRight, canSwipeLeft, canCommitRight, canCommitLeft, sidesAt, onCommit]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let state: SwipeState | null = null;
    let sides = { right: true, left: true };
    let suppressClickUntil = 0;

    // A touch in the iframe has coordinates in the iframe's viewport; the
    // frame's position (it moves with the swipe) turns them into the page's.
    const point = (e: TouchEvent): { x: number; y: number } => {
      const t = e.touches[0];
      const doc = (e.currentTarget as Node | null)?.nodeType === Node.DOCUMENT_NODE ? (e.currentTarget as Document) : null;
      const frame = doc?.defaultView?.frameElement;
      if (!frame) return { x: t.clientX, y: t.clientY };
      const r = frame.getBoundingClientRect();
      return { x: t.clientX + r.left, y: t.clientY + r.top };
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        state = null;
        setGesture(IDLE);
        return;
      }
      // Zoomed in (pinch): a sideways drag pans the page, it is not a swipe.
      if ((window.visualViewport?.scale ?? 1) > 1.01) {
        state = null;
        return;
      }
      const p = point(e);
      state = swipeStart(p.x, p.y, window.innerWidth);
      sides = opts.current.sidesAt?.(e.target) ?? { right: true, left: true };
    };
    const onMove = (e: TouchEvent) => {
      if (!state || state.phase === "ignored") return;
      if (e.touches.length !== 1) {
        state = { ...state, phase: "ignored" };
        setGesture(IDLE);
        return;
      }
      const o = opts.current;
      const before = state;
      const p = point(e);
      state = swipeMove(state, p.x, p.y, {
        width: el.offsetWidth,
        canSwipeRight: o.canSwipeRight && sides.right,
        canSwipeLeft: o.canSwipeLeft && sides.left,
        canCommitRight: o.canCommitRight,
        canCommitLeft: o.canCommitLeft,
      });
      if (state.phase !== "swiping") return;
      if (e.cancelable) e.preventDefault();
      if (state.armed && !before.armed) navigator.vibrate?.(10);
      setGesture({ dx: state.dx, dragging: true, armed: state.armed });
    };
    const onEnd = (e: TouchEvent) => {
      // A finger lifted while another stays down: the gesture is over.
      if (!state || e.touches.length > 0) {
        if (state) state = { ...state, phase: "ignored" };
        return;
      }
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
    const onClick = (e: Event) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    const targets: EventTarget[] = frameDoc ? [el, frameDoc] : [el];
    for (const t of targets) {
      t.addEventListener("touchstart", onStart as EventListener, { passive: true });
      t.addEventListener("touchmove", onMove as EventListener, { passive: false });
      t.addEventListener("touchend", onEnd as EventListener, { passive: true });
      t.addEventListener("touchcancel", onCancel, { passive: true });
      t.addEventListener("click", onClick, true);
    }
    return () => {
      for (const t of targets) {
        t.removeEventListener("touchstart", onStart as EventListener);
        t.removeEventListener("touchmove", onMove as EventListener);
        t.removeEventListener("touchend", onEnd as EventListener);
        t.removeEventListener("touchcancel", onCancel);
        t.removeEventListener("click", onClick, true);
      }
    };
  }, [ref, enabled, frameDoc]);

  return gesture;
}
