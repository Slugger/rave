import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatSendTime,
  fromLocalInputValue,
  inOneHour,
  nextMondayAt,
  quickPicks,
  toLocalInputValue,
  tomorrowAt,
} from "../sendLater";

// Stockholm has daylight saving (last Sunday of March / October), so the
// DST cases below mean something. Node applies a changed TZ at once.
const savedTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Stockholm";
});
afterAll(() => {
  process.env.TZ = savedTz;
});
const tzApplied = () => new Date(2026, 0, 1).getTimezoneOffset() === -60;

/** Local wall-clock reading of a Date: "2026-12-07 Mon 08:00". */
function wall(d: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${days[d.getDay()]} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

describe("nextMondayAt", () => {
  // Week of Monday 7 December 2026.
  it.each([
    ["Tuesday", new Date(2026, 11, 1, 15, 30), "2026-12-07 Mon 08:00"],
    ["Friday", new Date(2026, 11, 4, 12, 0), "2026-12-07 Mon 08:00"],
    ["Saturday", new Date(2026, 11, 5, 23, 59), "2026-12-07 Mon 08:00"],
    ["Sunday", new Date(2026, 11, 6, 9, 0), "2026-12-07 Mon 08:00"],
    ["Monday before 08:00", new Date(2026, 11, 7, 6, 45), "2026-12-07 Mon 08:00"],
    ["Monday at 08:00", new Date(2026, 11, 7, 8, 0), "2026-12-14 Mon 08:00"],
    ["Monday afternoon", new Date(2026, 11, 7, 14, 0), "2026-12-14 Mon 08:00"],
  ])("from %s", (_name, now, expected) => {
    expect(wall(nextMondayAt(now))).toBe(expected);
  });

  it("crosses month and year ends", () => {
    expect(wall(nextMondayAt(new Date(2026, 11, 30, 10, 0)))).toBe("2027-01-04 Mon 08:00");
  });

  it("stays at 08:00 across the spring DST change", () => {
    // Clocks go forward on Sunday 29 March 2026.
    const at = nextMondayAt(new Date(2026, 2, 27, 12, 0));
    expect(wall(at)).toBe("2026-03-30 Mon 08:00");
    if (tzApplied()) expect(at.toISOString()).toBe("2026-03-30T06:00:00.000Z");
  });

  it("stays at 08:00 across the autumn DST change", () => {
    // Clocks go back on Sunday 25 October 2026.
    const at = nextMondayAt(new Date(2026, 9, 23, 12, 0));
    expect(wall(at)).toBe("2026-10-26 Mon 08:00");
    if (tzApplied()) expect(at.toISOString()).toBe("2026-10-26T07:00:00.000Z");
  });
});

describe("tomorrowAt", () => {
  it("is the next calendar day at 08:00", () => {
    expect(wall(tomorrowAt(new Date(2026, 11, 4, 23, 30)))).toBe("2026-12-05 Sat 08:00");
    expect(wall(tomorrowAt(new Date(2026, 11, 31, 0, 5)))).toBe("2027-01-01 Fri 08:00");
  });

  it("is 08:00 on the day after a DST change night", () => {
    // Saturday 28 March -> Sunday 29 March, the night that is an hour short.
    const at = tomorrowAt(new Date(2026, 2, 28, 20, 0));
    expect(wall(at)).toBe("2026-03-29 Sun 08:00");
    if (tzApplied()) expect(at.toISOString()).toBe("2026-03-29T06:00:00.000Z");
  });
});

describe("inOneHour", () => {
  it("is an hour ahead, to the minute", () => {
    const now = new Date(2026, 11, 4, 12, 34, 56, 789);
    const at = inOneHour(now);
    expect(wall(at)).toBe("2026-12-04 Fri 13:34");
    expect(at.getSeconds()).toBe(0);
  });
});

describe("quickPicks", () => {
  it("lists tomorrow, Monday and in one hour, all in the future", () => {
    const now = new Date(2026, 11, 4, 12, 0);
    const picks = quickPicks(now);
    expect(picks.map((p) => p.key)).toEqual(["tomorrow", "monday", "hour"]);
    for (const p of picks) expect(p.at.getTime()).toBeGreaterThan(now.getTime());
  });
});

describe("datetime-local values", () => {
  it("round-trip in local time", () => {
    const d = new Date(2026, 2, 30, 8, 0);
    expect(toLocalInputValue(d)).toBe("2026-03-30T08:00");
    expect(fromLocalInputValue("2026-03-30T08:00")?.getTime()).toBe(d.getTime());
  });

  it("reject anything else", () => {
    expect(fromLocalInputValue("")).toBeNull();
    expect(fromLocalInputValue("tomorrow")).toBeNull();
  });
});

describe("formatSendTime", () => {
  it("adds the year only when it is not this year", () => {
    const now = new Date(2026, 11, 4, 12, 0);
    expect(formatSendTime(new Date(2026, 11, 7, 8, 0), now)).not.toContain("2026");
    expect(formatSendTime(new Date(2027, 0, 4, 8, 0), now)).toContain("2027");
  });
});
