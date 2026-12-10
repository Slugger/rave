import type { CalendarEvent } from "@/types/calendar";

/** How long before a meeting the Calendar icon shows it as starting soon. */
export const SOON_MINUTES = 15;

/** What the Calendar icon's dot says: a meeting in progress, or one starting soon. */
export interface CalendarNow {
  state: "now" | "soon";
  /** The meeting named: the current one ending first, else the next to start. */
  event: CalendarEvent;
  /** How many other meetings are in progress or starting soon. */
  more: number;
}

/**
 * Whether an event counts: a meeting with a time (not all-day), not cancelled
 * and not declined. Which calendars are shown is decided by the server's
 * event list (the calendar view's).
 */
function counts(ev: CalendarEvent): boolean {
  return !ev.all_day && ev.status !== "cancelled" && ev.my_response !== "declined";
}

/** The meeting in progress or starting within `soonMinutes` of `now`, or null. */
export function calendarNow(events: CalendarEvent[], now: Date, soonMinutes = SOON_MINUTES): CalendarNow | null {
  const t = now.getTime();
  const soonUntil = t + soonMinutes * 60_000;
  const timed = events
    .filter(counts)
    .map((ev) => ({ ev, start: new Date(ev.start_time).getTime(), end: new Date(ev.end_time).getTime() }))
    .filter((e) => !isNaN(e.start) && !isNaN(e.end));
  const current = timed.filter((e) => e.start <= t && t < e.end).sort((a, b) => a.end - b.end);
  const soon = timed.filter((e) => t < e.start && e.start <= soonUntil).sort((a, b) => a.start - b.start);
  const total = current.length + soon.length;
  if (current.length > 0) return { state: "now", event: current[0].ev, more: total - 1 };
  if (soon.length > 0) return { state: "soon", event: soon[0].ev, more: total - 1 };
  return null;
}
