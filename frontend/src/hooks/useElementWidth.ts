"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * The element's width in pixels from a ResizeObserver (null until measured,
 * or where there is no ResizeObserver). 0 while hidden keeps the last answer.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(w);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
