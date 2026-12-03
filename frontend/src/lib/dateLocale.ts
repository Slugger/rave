/**
 * The locale Rav formats dates and times with: the browser's, or Swedish
 * (sv-SE), which writes ISO-style dates and 24-hour times (2026-12-03 08:23).
 * Chosen under Settings → Display, kept per device.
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

/** Locale for toLocale*String / Intl: undefined means the browser's. */
export function appLocale(): string | undefined {
  return getDateFormat() === "iso" ? "sv-SE" : undefined;
}
