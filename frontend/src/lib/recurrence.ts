/**
 * A recurrence rule (RFC 5545 RRULE, as imported from .ics files and Google)
 * in words, in the language shown: "Every 2 weeks on Monday and Wednesday",
 * "Monthly on the third Tuesday", "Varannan vecka på måndag och onsdag".
 * Each kind of rule is one ICU message (calendar.recurrence), so the
 * language decides the word order, "varannan" and the ordinals.
 */
import { translate } from "@/lib/i18n";
import { formatCalendarDate, formatDate, formatList, formatWeekday } from "@/lib/i18n/format";

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
type DayCode = (typeof DAY_CODES)[number];
const ORDINALS = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last" } as Record<number, string>;

function parseRule(rule: string): Map<string, string> {
  const parts = new Map<string, string>();
  for (const part of rule.replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = part.split("=");
    if (k && v !== undefined) parts.set(k.trim().toUpperCase(), v.trim().toUpperCase());
  }
  return parts;
}

/** "3TU" → { n: 3, day: "TU" }; "MO" → { n: null, day: "MO" }. */
function parseByDay(token: string): { n: number | null; day: DayCode } | null {
  const m = token.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/);
  if (!m) return null;
  return { n: m[1] ? Number(m[1]) : null, day: m[2] as DayCode };
}

/** UNTIL (`20261231` or `20261231T225959Z`) as a date. */
function parseUntil(v: string): Date | null {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2] - 1, +m[3]];
  if (!m[4]) return new Date(y, mo, d);
  return m[7] ? new Date(Date.UTC(y, mo, d, +m[4], +m[5], +m[6])) : new Date(y, mo, d, +m[4], +m[5], +m[6]);
}

/** Monday first, as the days are read out. */
const weekOrder = (d: DayCode) => (DAY_CODES.indexOf(d) + 6) % 7;

/**
 * The rule in words, or null when there is no rule. `start` (the first
 * occurrence) fills in what a rule leaves to it: the weekday of a weekly
 * rule, the day of a monthly or yearly one.
 */
export function describeRecurrence(rule: string | null | undefined, start?: Date): string | null {
  if (!rule?.trim()) return null;
  const t = translate("calendar.recurrence");
  const p = parseRule(rule);
  const freq = p.get("FREQ");
  const interval = Math.max(1, Number(p.get("INTERVAL")) || 1);
  const byDay = (p.get("BYDAY") ?? "")
    .split(",")
    .filter(Boolean)
    .map(parseByDay)
    .filter((d): d is NonNullable<ReturnType<typeof parseByDay>> => d !== null);
  const plainDays = byDay.filter((d) => d.n === null).map((d) => d.day);
  const isWorkWeek =
    byDay.length === 5 && plainDays.length === 5 && ["MO", "TU", "WE", "TH", "FR"].every((d) => plainDays.includes(d as DayCode));
  const validStart = start && !isNaN(start.getTime()) ? start : undefined;

  let text: string;
  if (freq === "DAILY") {
    text = isWorkWeek && interval === 1 ? t("weekdays") : t("daily", { interval });
  } else if (freq === "WEEKLY") {
    if (isWorkWeek && interval === 1) {
      text = t("weekdays");
    } else {
      const days = plainDays.length > 0 ? [...plainDays] : validStart ? [DAY_CODES[validStart.getDay()]] : [];
      days.sort((a, b) => weekOrder(a) - weekOrder(b));
      text = days.length
        ? t("weeklyOn", { interval, days: formatList(days.map((d) => formatWeekday(DAY_CODES.indexOf(d), "long"))) })
        : t("weekly", { interval });
    }
  } else if (freq === "MONTHLY") {
    const setPos = Number(p.get("BYSETPOS"));
    const nth = byDay.length === 1 ? (byDay[0].n ?? (setPos || null)) : null;
    const monthDays = (p.get("BYMONTHDAY") ?? "").split(",").filter(Boolean).map(Number);
    if (nth !== null && ORDINALS[nth]) {
      text = t("monthlyOnWeekday", { interval, ordinal: ORDINALS[nth], weekday: byDay[0].day });
    } else if (byDay.length === 0 && monthDays.length === 1 && monthDays[0] === -1) {
      text = t("monthlyOnLastDay", { interval });
    } else if (byDay.length === 0 && monthDays.length <= 1) {
      const day = monthDays[0] > 0 ? monthDays[0] : validStart?.getDate();
      text = day ? t("monthlyOnDay", { interval, day }) : t("monthly", { interval });
    } else {
      text = t("monthly", { interval });
    }
  } else if (freq === "YEARLY") {
    const month = Number(p.get("BYMONTH")) || (validStart ? validStart.getMonth() + 1 : 0);
    const day = Number(p.get("BYMONTHDAY")) || (validStart ? validStart.getDate() : 0);
    text =
      byDay.length === 0 && month >= 1 && month <= 12 && day >= 1
        ? t("yearlyOn", { interval, date: formatCalendarDate(new Date(2024, month - 1, day), "dayMonthLong") })
        : t("yearly", { interval });
  } else {
    return t("other");
  }

  const count = Number(p.get("COUNT"));
  if (count > 0) return t("withCount", { rule: text, count });
  const until = p.get("UNTIL") ? parseUntil(p.get("UNTIL")!) : null;
  if (until) return t("withUntil", { rule: text, date: formatDate(until) });
  return text;
}
