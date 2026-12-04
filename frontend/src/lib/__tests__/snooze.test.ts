import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatSnoozeTime,
  fromLocalInputValue,
  laterToday,
  nextWeek,
  snoozeOptions,
  thisWeekend,
  toLocalInputValue,
  tomorrowMorning,
} from "../snooze";

// A zone with daylight saving time: summer time starts 29 March 2026
// (02:00 → 03:00) and ends 25 October 2026 (03:00 → 02:00).
const previousTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Stockholm";
});
afterAll(() => {
  process.env.TZ = previousTz;
});

const local = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const HOUR = 3_600_000;

describe("snooze quick picks", () => {
  it("later today is three hours ahead, rounded up to the hour", () => {
    expect(laterToday(local(2026, 12, 4, 10, 20))).toEqual(local(2026, 12, 4, 14));
    expect(laterToday(local(2026, 12, 4, 13, 0))).toEqual(local(2026, 12, 4, 16));
    expect(laterToday(local(2026, 12, 4, 22, 0))).toBeNull();
  });

  it("later today counts real hours across the spring change", () => {
    // 01:30 + 3 h = 05:30 local, as 02:00–03:00 does not exist that night.
    expect(laterToday(local(2026, 3, 29, 1, 30))).toEqual(local(2026, 3, 29, 6));
  });

  it("tomorrow is 08:00 local, also across a daylight saving change", () => {
    const now = local(2026, 3, 28, 21, 0);
    const at = tomorrowMorning(now);
    expect(at.getDate()).toBe(29);
    expect(at.getHours()).toBe(8);
    expect(at.getMinutes()).toBe(0);
    // Eleven wall-clock hours, but only ten pass: the clock skips one.
    expect(at.getTime() - now.getTime()).toBe(10 * HOUR);
  });

  it("this weekend is the coming Saturday 09:00, hidden once the weekend began", () => {
    expect(thisWeekend(local(2026, 12, 2, 15))).toEqual(local(2026, 12, 5, 9)); // Wednesday
    expect(thisWeekend(local(2026, 12, 4, 23))).toEqual(local(2026, 12, 5, 9)); // Friday night
    expect(thisWeekend(local(2026, 12, 5, 8))).toEqual(local(2026, 12, 5, 9)); // Saturday morning
    expect(thisWeekend(local(2026, 12, 5, 10))).toBeNull();
    expect(thisWeekend(local(2026, 12, 6, 10))).toBeNull(); // Sunday
  });

  it("next week is Monday 08:00, a full week ahead on a Monday", () => {
    // Friday before the autumn change: Monday is still 08:00 local.
    const at = nextWeek(local(2026, 10, 23, 17));
    expect(at).toEqual(local(2026, 10, 26, 8));
    expect(at.getHours()).toBe(8);
    expect(nextWeek(local(2026, 12, 7, 7))).toEqual(local(2026, 12, 14, 8)); // Monday
    expect(nextWeek(local(2026, 12, 6, 20))).toEqual(local(2026, 12, 7, 8)); // Sunday
  });

  it("offers only the picks that make sense now", () => {
    expect(snoozeOptions(local(2026, 12, 2, 10)).map((o) => o.id)).toEqual(["later", "tomorrow", "weekend", "nextweek"]);
    expect(snoozeOptions(local(2026, 12, 6, 22)).map((o) => o.id)).toEqual(["tomorrow", "nextweek"]);
  });

  it("wake times go to the server as UTC instants", () => {
    expect(tomorrowMorning(local(2026, 12, 4, 12)).toISOString()).toBe("2026-12-05T07:00:00.000Z");
    expect(tomorrowMorning(local(2026, 7, 4, 12)).toISOString()).toBe("2026-07-05T06:00:00.000Z");
  });
});

describe("custom time and labels", () => {
  it("round-trips the datetime-local value in local time", () => {
    const d = local(2026, 3, 29, 8, 5);
    expect(toLocalInputValue(d)).toBe("2026-03-29T08:05");
    expect(fromLocalInputValue("2026-03-29T08:05")).toEqual(d);
    expect(fromLocalInputValue("tomorrow")).toBeNull();
  });

  it("labels a wake time by weekday within the week", () => {
    const now = local(2026, 12, 4, 12); // Friday
    expect(formatSnoozeTime(local(2026, 12, 4, 18), now)).toMatch(/18[:.]00|0?6[:.]00\s?PM/i); // 24 h or 12 h clock, by locale
    expect(formatSnoozeTime(local(2026, 12, 7, 8), now)).toMatch(/Mon.*08[:.]00/);
    expect(formatSnoozeTime(local(2026, 12, 20, 8), now)).toMatch(/(Dec.*20|20.*Dec).*08[:.]00/);
  });
});
