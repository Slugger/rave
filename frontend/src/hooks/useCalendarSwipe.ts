"use client";

import { useEffect, useRef } from "react";
import { swipeMove, swipeStart, type SwipeState } from "@/lib/swipe";
import {
  addVelocitySample,
  calendarSwipeOutcome,
  CALENDAR_COMMIT_RATIO,
  velocityOf,
  type VelocitySample,
} from "@/lib/calendarSwipe";

export interface CalendarSwipeOptions {
  enabled: boolean;
  /** A horizontal swipe has been decided (the finger now moves the pages). */
  onSwipeStart?: () => void;
  /** The finger moved the pages: offset (px) from where it went down, positive = right. */
  onDrag: (dx: number) => void;
  /**
   * The finger was lifted after a swipe: 1 = next period, -1 = previous,
   * 0 = spring back. Also called with 0 when the swipe is cut short
   * (a second finger, touchcancel).
   */
  onRelease: (step: 1 | -1 | 0, dx: number) => void;
}

/** Touches starting inside an element with this attribute are never a page swipe (e.g. dragging an event). */
export const NO_CALENDAR_SWIPE_ATTR = "data-no-calendar-swipe";

/**
 * Paging the calendar by swiping on an element, with touch events, by the
 * same rules as the mail swipes (lib/swipe.ts): the first DIRECTION_LOCK_PX
 * of movement decide between paging and scrolling, so the time grid keeps
 * scrolling vertically (give the element `touch-action: pan-y pinch-zoom`);
 * touches near the screen edges (the system back gesture), a second finger
 * and a pinch-zoomed page are left alone. Crossing the threshold buzzes
 * once. The pages are moved by the callbacks, without React renders on each
 * move. A swipe swallows the click that may follow it.
 */
export function useCalendarSwipe(ref: React.RefObject<HTMLElement | null>, options: CalendarSwipeOptions): void {
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || !options.enabled) return;
    let state: SwipeState | null = null;
    let samples: VelocitySample[] = [];
    let suppressClickUntil = 0;

    const cancel = () => {
      const wasSwiping = state?.phase === "swiping";
      state = null;
      samples = [];
      if (wasSwiping) opts.current.onRelease(0, 0);
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        cancel();
        return;
      }
      if ((window.visualViewport?.scale ?? 1) > 1.01) {
        state = null;
        return;
      }
      const target = e.target as Element | null;
      if (target?.closest?.(`[${NO_CALENDAR_SWIPE_ATTR}]`)) {
        state = null;
        return;
      }
      const t = e.touches[0];
      state = swipeStart(t.clientX, t.clientY, window.innerWidth);
      samples = [{ t: Date.now(), x: t.clientX }];
    };

    const onMove = (e: TouchEvent) => {
      if (!state || state.phase === "ignored") return;
      if (e.touches.length !== 1) {
        cancel();
        return;
      }
      const t = e.touches[0];
      const before = state;
      state = swipeMove(state, t.clientX, t.clientY, {
        width: el.offsetWidth,
        canSwipeRight: true,
        canSwipeLeft: true,
        commitRatio: CALENDAR_COMMIT_RATIO,
      });
      if (state.phase !== "swiping") return;
      if (e.cancelable) e.preventDefault();
      samples = addVelocitySample(samples, Date.now(), t.clientX);
      if (before.phase !== "swiping") opts.current.onSwipeStart?.();
      if (state.armed && !before.armed) navigator.vibrate?.(10);
      opts.current.onDrag(state.dx);
    };

    const onEnd = (e: TouchEvent) => {
      if (!state) return;
      // A finger lifted while another stays down: the gesture is over.
      if (e.touches.length > 0) {
        cancel();
        return;
      }
      const s = state;
      const velocity = velocityOf(samples);
      state = null;
      samples = [];
      if (s.phase !== "swiping") return;
      suppressClickUntil = Date.now() + 400;
      opts.current.onRelease(calendarSwipeOutcome(s.dx, velocity, el.offsetWidth), s.dx);
    };

    const onClick = (e: Event) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", cancel);
      el.removeEventListener("click", onClick, true);
    };
  }, [ref, options.enabled]);
}
