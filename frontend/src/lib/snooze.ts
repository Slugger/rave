import { appLocale } from "@/lib/dateLocale";
import { translate } from "@/lib/i18n";

/**
 * Snooze quick picks, in the browser's local time. Dates are built with the
 * local Date constructor (year, month, day, hour), so "08:00 tomorrow" stays
 * 08:00 across a daylight saving change; the server gets the absolute instant
 * (toISOString, UTC).
 */
export interface SnoozeOption {
  id: "later" | "tomorrow" | "weekend" | "nextweek";
  label: string;
  at: Date;
}

const HOUR = 3_600_000;

/** Three hours from now, rounded up to the full hour; null once that is tomorrow. */
export function laterToday(now: Date): Date | null {
  const at = new Date(now.getTime() + 3 * HOUR);
  if (at.getMinutes() || at.getSeconds() || at.getMilliseconds()) {
    at.setMinutes(60, 0, 0);
  }
  return sameDay(at, now) ? at : null;
}

/** Tomorrow 08:00. */
export function tomorrowMorning(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8, 0, 0, 0);
}

/**
 * The coming Saturday 09:00 (today, if it is Saturday before 09:00). Null
 * during the weekend, when "this weekend" has already begun.
 */
export function thisWeekend(now: Date): Date | null {
  const day = now.getDay();
  if (day === 0) return null;
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((6 - day + 7) % 7), 9, 0, 0, 0);
  return at > now ? at : null;
}

/** Next Monday 08:00 (a week ahead on a Monday). */
export function nextWeek(now: Date): Date {
  const days = (1 - now.getDay() + 7) % 7 || 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 8, 0, 0, 0);
}

/** The quick picks that make sense right now, soonest first. */
export function snoozeOptions(now: Date = new Date()): SnoozeOption[] {
  const t = translate("snooze");
  const options: SnoozeOption[] = [];
  const later = laterToday(now);
  if (later) options.push({ id: "later", label: t("laterToday"), at: later });
  options.push({ id: "tomorrow", label: t("tomorrow"), at: tomorrowMorning(now) });
  const weekend = thisWeekend(now);
  if (weekend) options.push({ id: "weekend", label: t("thisWeekend"), at: weekend });
  options.push({ id: "nextweek", label: t("nextWeek"), at: nextWeek(now) });
  return options;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function time(d: Date): string {
  return d.toLocaleTimeString(appLocale(), { hour: "2-digit", minute: "2-digit" });
}

/**
 * Short wake time: "18:00" today, "Mon 08:00" within the coming week,
 * otherwise the date ("Dec 14 08:00").
 */
export function formatSnoozeTime(at: Date, now: Date = new Date()): string {
  if (sameDay(at, now)) return time(at);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (at.getTime() - startOfToday.getTime() < 7 * 24 * HOUR && at > now) {
    return `${at.toLocaleDateString(appLocale(), { weekday: "short" })} ${time(at)}`;
  }
  const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  if (at.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return `${at.toLocaleDateString(appLocale(), opts)} ${time(at)}`;
}

/** `<input type="datetime-local">` value for a date, in local time. */
export function toLocalInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parse a datetime-local value as local time (null if invalid). */
export function fromLocalInputValue(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  return isNaN(d.getTime()) ? null : d;
}
