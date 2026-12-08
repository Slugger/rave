"use client";

import { PHONE_QUERY } from "@/lib/breakpoints";
import { useMediaQuery } from "./useMediaQuery";

/**
 * The phone layout: below 768 × 480px and 700 × 700px, and narrower than
 * 1024px. Foldable inner screens and small tablets get the desktop layout, a
 * phone turned sideways keeps this one. The same rule as Tailwind's `max-md:`
 * (see lib/breakpoints and app/globals.css).
 */
export function useIsMobile(): boolean {
  return useMediaQuery(PHONE_QUERY);
}
