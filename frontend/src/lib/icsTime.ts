import { appLocale } from "@/lib/dateLocale";
/** Formatting iCalendar dates and times (as written in an invitation) for display. */

function parts(v: string) {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  return {
    y: +m[1], mo: +m[2], d: +m[3],
    h: m[4] ? +m[4] : null, mi: m[5] ? +m[5] : 0, utc: !!m[7],
  };
}

/**
 * "Thu 3 Dec 2026, 09:30–10:30" in the reader's time zone when the invitation
 * gives UTC; local times with a different time zone keep their own clock and
 * name the zone.
 */
export function formatIcsRange(start: string, end: string | null, tzid: string | null, allDay: boolean): string {
  const s = parts(start);
  if (!s) return start;
  const e = end ? parts(end) : null;
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateFmt: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
  const timeFmt: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

  if (allDay || s.h === null) {
    const d = new Date(s.y, s.mo - 1, s.d);
    return d.toLocaleDateString(appLocale(), dateFmt);
  }
  const toDate = (p: NonNullable<ReturnType<typeof parts>>) =>
    p.utc ? new Date(Date.UTC(p.y, p.mo - 1, p.d, p.h ?? 0, p.mi)) : new Date(p.y, p.mo - 1, p.d, p.h ?? 0, p.mi);
  const sd = toDate(s);
  let out = `${sd.toLocaleDateString(appLocale(), dateFmt)}, ${sd.toLocaleTimeString(appLocale(), timeFmt)}`;
  if (e && e.h !== null) {
    const ed = toDate(e);
    const sameDay = ed.toDateString() === sd.toDateString();
    out += `–${sameDay ? "" : ed.toLocaleDateString(appLocale(), dateFmt) + ", "}${ed.toLocaleTimeString(appLocale(), timeFmt)}`;
  }
  if (!s.utc && tzid && tzid !== here) out += ` (${tzid})`;
  return out;
}
