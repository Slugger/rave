/**
 * The phone/desktop split, shared by JS (useIsMobile and friends) and CSS
 * (the `md:` and `max-md:` variants, redefined in app/globals.css with the
 * same queries; keep the two in step).
 *
 * The desktop layout (list beside the reading pane, desktop toolbars) needs
 * either 768px × 480px, or 672px × 600px: foldable inner screens (~690 × 730
 * on a 3.25× display)
 * and small tablets get it, a phone turned sideways (~900 × 420: wide but
 * short) keeps the phone layout. From 1024px wide (Tailwind's `lg:`) it is
 * always the desktop layout, however short the window.
 */

/** The desktop layout: Tailwind's `md:`. */
export const DESKTOP_QUERY =
  "(width >= 64rem), (width >= 48rem) and (height >= 30rem), (width >= 42rem) and (height >= 37.5rem)";

/** The phone layout: the complement of DESKTOP_QUERY, Tailwind's `max-md:`. */
export const PHONE_QUERY =
  "(width < 42rem), (width < 48rem) and (height < 37.5rem), (width < 64rem) and (height < 30rem)";

/**
 * The desktop layout below Tailwind's `lg:` (64rem): too narrow for three
 * columns, so the folder tree is a drawer and the list sits beside the
 * reading pane.
 */
export const COMPACT_DESKTOP_QUERY =
  "(width >= 48rem) and (width < 64rem) and (height >= 30rem), (width >= 42rem) and (width < 64rem) and (height >= 37.5rem)";

/** Whether a media query matches now (false without a window, e.g. on the server). */
export function matchesQuery(query: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

/** The phone layout, read once (outside React; components use useIsMobile). */
export function isPhoneLayout(): boolean {
  return matchesQuery(PHONE_QUERY);
}
