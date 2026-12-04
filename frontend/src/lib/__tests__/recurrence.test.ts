import { describe, expect, it } from "vitest";
import { describeRecurrence } from "@/lib/recurrence";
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
