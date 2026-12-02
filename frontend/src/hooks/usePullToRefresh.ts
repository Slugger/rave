"use client";

import { useEffect, useRef, useState } from "react";

/** How far (after damping) the list must be pulled to refresh. */
const TRIGGER_PX = 64;
const MAX_PULL_PX = 96;

/**
 * Pull-to-refresh on a scroll container (touch only): pulling down while the
 * list is at the top calls `onRefresh`. The browser's own pull-to-refresh,
 * which reloads the whole page, is turned off in globals.css.
 */
export function usePullToRefresh(
  ref: React.RefObject<HTMLElement | null>,
  onRefresh: () => Promise<unknown>,
  enabled: boolean,
): { pull: number; refreshing: boolean; ready: boolean } {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startY: number | null = null;
    let distance = 0;

    const onStart = (e: TouchEvent) => {
      startY = el.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
      distance = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || el.scrollTop > 0) {
        distance = 0;
        setPull(0);
        return;
      }
      distance = Math.min(dy / 2, MAX_PULL_PX);
      setPull(distance);
    };
    const onEnd = () => {
      if (startY !== null && distance >= TRIGGER_PX) {
        setRefreshing(true);
        setPull(TRIGGER_PX);
        onRefreshRef.current()
          .catch(() => {})
          .finally(() => {
            setRefreshing(false);
            setPull(0);
          });
      } else {
        setPull(0);
      }
      startY = null;
      distance = 0;
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [ref, enabled]);

  return { pull, refreshing, ready: pull >= TRIGGER_PX };
}
