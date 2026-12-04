import { formatTag } from "@/lib/i18n/runtime";

/**
 * The locale Rave formats dates, times and numbers with. It follows the
 * language shown (lib/i18n): month and weekday names, relative times, the
 * decimal separator. The date format setting (Settings → Appearance) picks how
 * dates are written: "browser" uses the language's usual way (the browser's
 * own region when it speaks that language, e.g. en-GB), "iso" writes
 * ISO-style dates and 24-hour times (2026-12-03 08:23) in either language.
 */
export type DateFormat = "browser" | "iso";

const KEY = "rav-date-format";

export function getDateFormat(): DateFormat {
  try {
    return localStorage.getItem(KEY) === "iso" ? "iso" : "browser";
  } catch {
    return "browser";
  }
}

export function setDateFormat(f: DateFormat): void {
  try {
    if (f === "iso") localStorage.setItem(KEY, "iso");
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered on this device.
  }
}

/** Locale for toLocale*String / Intl, e.g. "sv-SE", "en-GB" or "en-SE" (ISO). */
export function appLocale(): string {
  return formatTag(getDateFormat());
}
