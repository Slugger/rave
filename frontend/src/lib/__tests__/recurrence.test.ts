import { describe, expect, it } from "vitest";
import {
  buildRule,
  describeRecurrence,
  nthWeekday,
  parseRepeat,
  presetOf,
  presetRule,
  repeatProblem,
  sameRule,
  type RepeatSpec,
} from "@/lib/recurrence";
import { setTestLocale } from "@/test/intl";

// Friday 4 December 2026
const start = new Date(2026, 11, 4, 9, 0);

const CASES: [string, string, string][] = [
  ["FREQ=DAILY", "Daily", "Varje dag"],
  ["FREQ=DAILY;INTERVAL=2", "Every 2 days", "Varannan dag"],
  ["FREQ=DAILY;INTERVAL=3", "Every 3 days", "Var 3:e dag"],
  ["FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday (Monday to Friday)", "Varje vardag (måndag till fredag)"],
  ["FREQ=WEEKLY", "Weekly on Friday", "Varje vecka på fredag"],
  ["RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,MO", "Every 2 weeks on Monday and Wednesday", "Varannan vecka på måndag och onsdag"],
  ["FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,WE,FR", "Every 3 weeks on Monday, Wednesday, and Friday", "Var 3:e vecka på måndag, onsdag och fredag"],
  ["FREQ=MONTHLY;BYDAY=3TU", "Monthly on the third Tuesday", "Varje månad den tredje tisdagen"],
  ["FREQ=MONTHLY;BYDAY=TU;BYSETPOS=3", "Monthly on the third Tuesday", "Varje månad den tredje tisdagen"],
  ["FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR", "Every 2 months on the last Friday", "Varannan månad den sista fredagen"],
  ["FREQ=MONTHLY", "Monthly on the 4th", "Varje månad den 4:e"],
  ["FREQ=MONTHLY;BYMONTHDAY=22", "Monthly on the 22nd", "Varje månad den 22:a"],
  ["FREQ=MONTHLY;BYMONTHDAY=-1", "Monthly on the last day", "Varje månad den sista dagen"],
  ["FREQ=YEARLY", "Annually on December 4", "Varje år den 4 december"],
  ["FREQ=YEARLY;INTERVAL=2;BYMONTH=6;BYMONTHDAY=1", "Every 2 years on June 1", "Vartannat år den 1 juni"],
  ["FREQ=WEEKLY;BYDAY=MO;COUNT=10", "Weekly on Monday, 10 times", "Varje vecka på måndag, 10 gånger"],
  ["FREQ=DAILY;COUNT=1", "Daily, once", "Varje dag, en gång"],
  ["FREQ=DAILY;UNTIL=20261231", "Daily, until Dec 31, 2026", "Varje dag, till och med 31 dec. 2026"],
  ["FREQ=HOURLY", "Repeats", "Upprepas"],
];

describe("describeRecurrence", () => {
  it("is null without a rule", () => {
    expect(describeRecurrence(null)).toBeNull();
    expect(describeRecurrence("")).toBeNull();
  });

  it.each(CASES)("%s in English", (rule, en) => {
    setTestLocale("en");
    expect(describeRecurrence(rule, start)).toBe(en);
  });

  it.each(CASES)("%s in Swedish", (rule, _en, sv) => {
    setTestLocale("sv");
    expect(describeRecurrence(rule, start)).toBe(sv);
  });

  it("leaves the weekday out when neither the rule nor a start gives it", () => {
    setTestLocale("sv");
    expect(describeRecurrence("FREQ=WEEKLY;INTERVAL=2")).toBe("Varannan vecka");
    expect(describeRecurrence("FREQ=MONTHLY")).toBe("Varje månad");
  });
});

describe("the form's repeat rules", () => {
  // Wednesday 16 December 2026, the third Wednesday.
  const wed = new Date(2026, 11, 16, 18, 0);
  // Thursday 31 December 2026, the fifth (last) Thursday.
  const lastThu = new Date(2026, 11, 31, 9, 0);

  it("builds the quick choices from the start", () => {
    expect(presetRule("daily", wed)).toBe("FREQ=DAILY");
    expect(presetRule("weekdays", wed)).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    expect(presetRule("weekly", wed)).toBe("FREQ=WEEKLY;BYDAY=WE");
    expect(presetRule("monthlyDay", wed)).toBe("FREQ=MONTHLY;BYMONTHDAY=16");
    expect(presetRule("monthlyWeekday", wed)).toBe("FREQ=MONTHLY;BYDAY=3WE");
    expect(presetRule("monthlyWeekday", lastThu)).toBe("FREQ=MONTHLY;BYDAY=-1TH");
    expect(presetRule("yearly", wed)).toBe("FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=16");
    expect(nthWeekday(new Date(2026, 11, 1))).toEqual({ n: 1, day: "TU" });
  });

  it("builds custom rules with an interval, days and an end", () => {
    const spec: RepeatSpec = { freq: "WEEKLY", interval: 2, weekdays: ["WE", "MO"], monthly: "day", end: { kind: "until", date: "2027-03-31" } };
    const rule = buildRule(spec, wed);
    expect(rule).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270331");
    expect(describeRecurrence(rule, wed)).toBe("Every 2 weeks on Monday and Wednesday, until Mar 31, 2027");
    setTestLocale("sv");
    expect(describeRecurrence(rule, wed)).toBe("Varannan vecka på måndag och onsdag, till och med 31 mars 2027");
    setTestLocale("en");
    expect(buildRule({ ...spec, freq: "MONTHLY", interval: 3, monthly: "weekday", end: { kind: "count", count: 12 } }, wed)).toBe(
      "FREQ=MONTHLY;INTERVAL=3;BYDAY=3WE;COUNT=12",
    );
    expect(buildRule({ ...spec, freq: "DAILY", interval: 1, end: { kind: "never" } }, wed)).toBe("FREQ=DAILY");
  });

  it("reads stored rules back, the server's UNTIL forms included", () => {
    for (const rule of [
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270331",
      "FREQ=MONTHLY;BYDAY=3WE;COUNT=5",
      "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=16",
      "FREQ=DAILY;INTERVAL=3",
    ]) {
      expect(buildRule(parseRepeat(rule, wed)!, wed)).toBe(rule);
    }
    // A floating UNTIL (Rave's calendar) and a UTC one (Google) end on the same day.
    expect(parseRepeat("FREQ=DAILY;UNTIL=20270331T235959", wed)?.end).toEqual({ kind: "until", date: "2027-03-31" });
    expect(parseRepeat("FREQ=DAILY;UNTIL=20270331T120000Z", wed)?.end).toEqual({ kind: "until", date: "2027-03-31" });
    // What the form cannot show is kept as it is.
    expect(parseRepeat("FREQ=MONTHLY;BYDAY=MO,TU", wed)).toBeNull();
    expect(parseRepeat("FREQ=HOURLY", wed)).toBeNull();
    expect(parseRepeat("FREQ=DAILY;BYHOUR=9", wed)).toBeNull();
    expect(presetOf("BYDAY=WE;FREQ=WEEKLY", wed)).toBe("weekly");
    expect(presetOf("FREQ=WEEKLY;BYDAY=WE;COUNT=3", wed)).toBe("custom");
    expect(sameRule("FREQ=WEEKLY;BYDAY=WE", "RRULE:BYDAY=WE;FREQ=WEEKLY")).toBe(true);
  });

  it("finds what cannot be saved", () => {
    const ok: RepeatSpec = { freq: "WEEKLY", interval: 1, weekdays: ["WE"], monthly: "day", end: { kind: "never" } };
    expect(repeatProblem(ok, wed)).toBeNull();
    expect(repeatProblem({ ...ok, interval: 0 }, wed)).toBe("interval");
    expect(repeatProblem({ ...ok, interval: 1000 }, wed)).toBe("interval");
    expect(repeatProblem({ ...ok, interval: NaN }, wed)).toBe("interval");
    expect(repeatProblem({ ...ok, end: { kind: "count", count: 1001 } }, wed)).toBe("count");
    expect(repeatProblem({ ...ok, end: { kind: "count", count: 1000 } }, wed)).toBeNull();
    expect(repeatProblem({ ...ok, end: { kind: "until", date: "2026-12-15" } }, wed)).toBe("until");
    expect(repeatProblem({ ...ok, end: { kind: "until", date: "2026-12-16" } }, wed)).toBeNull();
    expect(repeatProblem({ ...ok, weekdays: [] }, wed)).toBe("days");
  });

  it("describes yearly rules on a weekday", () => {
    expect(describeRecurrence("FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", wed)).toBe("Annually on the second Sunday of March");
    setTestLocale("sv");
    expect(describeRecurrence("FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", wed)).toBe("Varje år den sista söndagen i mars");
  });
});
