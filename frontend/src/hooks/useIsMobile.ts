"use client";

import { useLayout } from "./useLayout";

/**
 * The phone layout: below 768 × 480px and 672 × 600px, and narrower than
 * 1024px. Foldable inner screens and small tablets get the desktop layout, a
 * phone turned sideways keeps this one, and a soft keyboard that shrinks the
 * window changes nothing. The same as Tailwind's `max-md:` (see lib/layout,
 * lib/breakpoints and app/globals.css).
 */
export function useIsMobile(): boolean {
  return useLayout() === "phone";
}
