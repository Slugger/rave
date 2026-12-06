/**
 * A recurrence rule (RFC 5545 RRULE, as imported from .ics files and Google)
 * in words, in the language shown: "Every 2 weeks on Monday and Wednesday",
 * "Monthly on the third Tuesday", "Varannan vecka på måndag och onsdag".
 * Each kind of rule is one ICU message (calendar.recurrence), so the
 * language decides the word order, "varannan" and the ordinals.
 */
import { translate } from "@/lib/i18n";
import { formatCalendarDate, formatDate, formatList, formatWeekday } from "@/lib/i18n/format";
import { appLocale } from "@/lib/dateLocale";

export const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
export type DayCode = (typeof DAY_CODES)[number];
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
    const nth = byDay.length === 1 ? (byDay[0].n ?? (Number(p.get("BYSETPOS")) || null)) : null;
    if (nth !== null && ORDINALS[nth] && month >= 1 && month <= 12) {
      const monthName = new Date(2024, month - 1, 1).toLocaleDateString(appLocale(), { month: "long" });
      text = t("yearlyOnWeekday", { interval, ordinal: ORDINALS[nth], weekday: byDay[0].day, month: monthName });
    } else {
      text =
        byDay.length === 0 && month >= 1 && month <= 12 && day >= 1
          ? t("yearlyOn", { interval, date: formatCalendarDate(new Date(2024, month - 1, day), "dayMonthLong") })
          : t("yearly", { interval });
    }
  } else {
    return t("other");
  }

  const count = Number(p.get("COUNT"));
  if (count > 0) return t("withCount", { rule: text, count });
  const until = p.get("UNTIL") ? parseUntil(p.get("UNTIL")!) : null;
  if (until) return t("withUntil", { rule: text, date: formatDate(until) });
  return text;
}

// ---------------------------------------------------------------------------
// Building a rule in the event form
// ---------------------------------------------------------------------------

export type RepeatFreq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

/** How a series ends: never, on a date (`YYYY-MM-DD`, inclusive) or after N times. */
export type RepeatEnd = { kind: "never" } | { kind: "until"; date: string } | { kind: "count"; count: number };

/** A repetition as the form edits it. */
export type RepeatSpec = {
  freq: RepeatFreq;
  interval: number;
  /** Weekly: the days (empty: the start's weekday). */
  weekdays: DayCode[];
  /** Monthly: on the start's day of the month, or on its nth weekday. */
  monthly: "day" | "weekday";
  end: RepeatEnd;
};

/** The quick choices; "custom" opens the full editor. */
export type RepeatPreset = "daily" | "weekdays" | "weekly" | "monthlyDay" | "monthlyWeekday" | "yearly" | "custom";

export const MAX_COUNT = 1000;
export const MAX_INTERVAL = 999;
const WORK_WEEK: DayCode[] = ["MO", "TU", "WE", "TH", "FR"];

/** The weekday of a date as a rule code. */
export function dayCode(d: Date): DayCode {
  return DAY_CODES[d.getDay()];
}

/** Which weekday of its month a date is: 1–4, or -1 for the fifth (the last). */
export function nthWeekday(d: Date): { n: number; day: DayCode } {
  const n = Math.ceil(d.getDate() / 7);
  return { n: n >= 5 ? -1 : n, day: dayCode(d) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The RFC 5545 RRULE value (without `RRULE:`) for a spec starting at `start`. */
export function buildRule(spec: RepeatSpec, start: Date): string {
  const parts = [`FREQ=${spec.freq}`];
  const interval = Math.max(1, Math.floor(spec.interval) || 1);
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (spec.freq === "WEEKLY") {
    const days = spec.weekdays.length > 0 ? [...new Set(spec.weekdays)] : [dayCode(start)];
    days.sort((a, b) => weekOrder(a) - weekOrder(b));
    parts.push(`BYDAY=${days.join(",")}`);
  } else if (spec.freq === "MONTHLY") {
    if (spec.monthly === "weekday") {
      const { n, day } = nthWeekday(start);
      parts.push(`BYDAY=${n}${day}`);
    } else {
      parts.push(`BYMONTHDAY=${start.getDate()}`);
    }
  } else if (spec.freq === "YEARLY") {
    parts.push(`BYMONTH=${start.getMonth() + 1}`, `BYMONTHDAY=${start.getDate()}`);
  }
  if (spec.end.kind === "count") parts.push(`COUNT=${Math.floor(spec.end.count)}`);
  if (spec.end.kind === "until") parts.push(`UNTIL=${spec.end.date.replaceAll("-", "")}`);
  return parts.join(";");
}

/** The rule of a quick choice for a series starting at `start`. */
export function presetRule(preset: Exclude<RepeatPreset, "custom">, start: Date): string {
  const base: RepeatSpec = { freq: "DAILY", interval: 1, weekdays: [], monthly: "day", end: { kind: "never" } };
  switch (preset) {
    case "daily":
      return buildRule(base, start);
    case "weekdays":
      return buildRule({ ...base, freq: "WEEKLY", weekdays: WORK_WEEK }, start);
    case "weekly":
      return buildRule({ ...base, freq: "WEEKLY", weekdays: [dayCode(start)] }, start);
    case "monthlyDay":
      return buildRule({ ...base, freq: "MONTHLY" }, start);
    case "monthlyWeekday":
      return buildRule({ ...base, freq: "MONTHLY", monthly: "weekday" }, start);
    case "yearly":
      return buildRule({ ...base, freq: "YEARLY" }, start);
  }
}

/** UNTIL (any form) as the form's inclusive end date. */
function untilDate(v: string): string | null {
  const d = parseUntil(v);
  return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null;
}

/**
 * A stored rule as the form's spec, or null when the form cannot show it
 * (parts it does not offer); the rule is then kept as it is unless changed.
 */
export function parseRepeat(rule: string | null | undefined, start: Date): RepeatSpec | null {
  if (!rule?.trim()) return null;
  const p = parseRule(rule);
  const freq = p.get("FREQ") as RepeatFreq | undefined;
  if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "COUNT", "UNTIL", "WKST"]);
  if ([...p.keys()].some((k) => !known.has(k))) return null;
  const byDay = (p.get("BYDAY") ?? "").split(",").filter(Boolean).map(parseByDay);
  if (byDay.some((d) => d === null)) return null;
  const days = byDay as { n: number | null; day: DayCode }[];
  const spec: RepeatSpec = {
    freq,
    interval: Math.max(1, Number(p.get("INTERVAL")) || 1),
    weekdays: [],
    monthly: "day",
    end: { kind: "never" },
  };
  if (freq === "WEEKLY") {
    if (days.some((d) => d.n !== null) || p.has("BYMONTHDAY") || p.has("BYMONTH")) return null;
    spec.weekdays = days.map((d) => d.day);
  } else if (freq === "MONTHLY") {
    if (days.length === 1 && days[0].n !== null && !p.has("BYMONTHDAY")) {
      const here = nthWeekday(start);
      if (days[0].day !== here.day || days[0].n !== here.n) return null;
      spec.monthly = "weekday";
    } else if (days.length > 0 || p.has("BYMONTH") || (p.has("BYMONTHDAY") && Number(p.get("BYMONTHDAY")) !== start.getDate())) {
      return null;
    }
  } else if (freq === "YEARLY") {
    if (days.length > 0) return null;
    const month = p.get("BYMONTH");
    const day = p.get("BYMONTHDAY");
    if ((month && Number(month) !== start.getMonth() + 1) || (day && Number(day) !== start.getDate())) return null;
  } else if (days.length > 0) {
    return null;
  }
  const count = Number(p.get("COUNT"));
  const until = p.get("UNTIL");
  if (count > 0) spec.end = { kind: "count", count };
  else if (until) {
    const date = untilDate(until);
    if (!date) return null;
    spec.end = { kind: "until", date };
  }
  return spec;
}

/** The quick choice a rule is, or "custom". */
export function presetOf(rule: string, start: Date): RepeatPreset {
  for (const preset of ["daily", "weekdays", "weekly", "monthlyDay", "monthlyWeekday", "yearly"] as const) {
    if (sameRule(presetRule(preset, start), rule)) return preset;
  }
  return "custom";
}

/** Whether two rules say the same (parts in any order). */
export function sameRule(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (r: string | null | undefined) =>
    [...parseRule(r ?? "").entries()].map(([k, v]) => `${k}=${v}`).sort().join(";");
  return norm(a) === norm(b);
}

/** Why a spec cannot be saved (a key of calendar.form.repeatInvalid), or null. */
export function repeatProblem(spec: RepeatSpec, start: Date): "interval" | "count" | "until" | "days" | null {
  if (!Number.isInteger(spec.interval) || spec.interval < 1 || spec.interval > MAX_INTERVAL) return "interval";
  if (spec.end.kind === "count" && (!Number.isInteger(spec.end.count) || spec.end.count < 1 || spec.end.count > MAX_COUNT)) {
    return "count";
  }
  if (spec.end.kind === "until") {
    const startDay = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spec.end.date) || spec.end.date < startDay) return "until";
  }
  if (spec.freq === "WEEKLY" && spec.weekdays.length === 0) return "days";
  return null;
}
