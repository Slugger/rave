"use client";

import { useSyncExternalStore } from "react";
import { useLayout } from "./useLayout";

/**
 * Whether a media query matches, kept up to date: matchMedia's change event
 * fires on every resize or rotation that crosses it. False on the server.
 * Not for the phone/desktop split, which a soft keyboard would flip: use
 * useIsMobile, useIsCompactDesktop or useLayout.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (callback) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const mq = window.matchMedia(query);
      mq.addEventListener("change", callback);
      return () => mq.removeEventListener("change", callback);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    () => false,
  );
}

/** The desktop layout without room for three columns (see lib/breakpoints, lib/layout). */
export function useIsCompactDesktop(): boolean {
  return useLayout() === "compact";
}
