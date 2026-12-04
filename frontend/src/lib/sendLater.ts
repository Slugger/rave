/**
 * "Send later" times. Picks are in the browser's local time and built with
 * the local Date constructor (year, month, day, hour), so a daylight-saving
 * change in between still lands on 08:00 wall-clock time. The server gets
 * the resulting instant as UTC (`toISOString`).
 */
import { appLocale } from "@/lib/dateLocale";

export const MORNING_HOUR = 8;

/** Tomorrow at `hour`:00 local time. */
export function tomorrowAt(now: Date, hour = MORNING_HOUR): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour, 0, 0, 0);
}

/**
 * The next Monday at `hour`:00 local time that is still ahead: today when
 * it is Monday before that hour, otherwise the coming Monday.
 */
export function nextMondayAt(now: Date, hour = MORNING_HOUR): Date {
  const daysAhead = (1 - now.getDay() + 7) % 7;
  const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour, 0, 0, 0);
  if (candidate.getTime() > now.getTime()) return candidate;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead + 7, hour, 0, 0, 0);
}

/** One hour from now, to the minute. */
export function inOneHour(now: Date): Date {
  const t = new Date(now.getTime() + 60 * 60 * 1000);
  t.setSeconds(0, 0);
  return t;
}

export type QuickPick = { key: "hour" | "tomorrow" | "monday"; label: string; at: Date };

/** The quick picks shown next to Send, in menu order. */
export function quickPicks(now: Date): QuickPick[] {
  return [
    { key: "tomorrow", label: "Tomorrow 08:00", at: tomorrowAt(now) },
    { key: "monday", label: "Monday 08:00", at: nextMondayAt(now) },
    { key: "hour", label: "In 1 hour", at: inOneHour(now) },
  ];
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** A Date as the value of an `<input type="datetime-local">` (local time). */
export function toLocalInputValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The local time a `datetime-local` value names, or null if it is not one. */
export function fromLocalInputValue(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Short local wording of a send time: "Mon 7 Dec, 08:00" (year when not this year). */
export function formatSendTime(at: Date, now: Date = new Date()): string {
  return at.toLocaleString(appLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  });
}
