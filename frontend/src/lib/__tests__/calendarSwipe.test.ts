import { describe, expect, it } from "vitest";
import {
  addVelocitySample,
  calendarPeriodKey,
  calendarSwipeOutcome,
  shiftCalendarDate,
  velocityOf,
  VELOCITY_WINDOW_MS,
} from "../calendarSwipe";
import { swipeMove, swipeStart } from "../swipe";

const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

describe("shiftCalendarDate", () => {
  it("steps a day in the day view", () => {
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 31), "day", 1, true))).toBe("2027-1-1");
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 1), "day", -1, true))).toBe("2026-11-30");
  });

  it("steps a week on desktop and three days on a phone", () => {
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 4), "week", 1, false))).toBe("2026-12-11");
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 4), "week", -1, false))).toBe("2026-11-27");
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 4), "week", 1, true))).toBe("2026-12-7");
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 4), "week", -1, true))).toBe("2026-12-1");
  });

  it("steps a month keeping the day, clamped to the month's length", () => {
    expect(ymd(shiftCalendarDate(new Date(2026, 11, 4), "month", 1, true))).toBe("2027-1-4");
    expect(ymd(shiftCalendarDate(new Date(2027, 0, 31), "month", 1, true))).toBe("2027-2-28");
    expect(ymd(shiftCalendarDate(new Date(2028, 0, 31), "month", 1, true))).toBe("2028-2-29");
    expect(ymd(shiftCalendarDate(new Date(2026, 2, 31), "month", -1, true))).toBe("2026-2-28");
    expect(ymd(shiftCalendarDate(new Date(2026, 0, 15), "month", -1, true))).toBe("2025-12-15");
  });

  it("does not change the date it is given", () => {
    const d = new Date(2026, 11, 4);
    shiftCalendarDate(d, "month", 1, false);
    expect(ymd(d)).toBe("2026-12-4");
  });
});

describe("calendarPeriodKey", () => {
  it("is the month in the month view", () => {
    expect(calendarPeriodKey(new Date(2026, 11, 1), "month", true, 1)).toBe(
      calendarPeriodKey(new Date(2026, 11, 31), "month", true, 1),
    );
    expect(calendarPeriodKey(new Date(2026, 11, 1), "month", true, 1)).not.toBe(
      calendarPeriodKey(new Date(2027, 0, 1), "month", true, 1),
    );
  });

  it("is the week (by the first weekday) on desktop, the date on a phone", () => {
    // Monday 30 Nov ... Sunday 6 Dec 2026, weeks starting on Monday.
    expect(calendarPeriodKey(new Date(2026, 10, 30), "week", false, 1)).toBe(
      calendarPeriodKey(new Date(2026, 11, 6), "week", false, 1),
    );
    expect(calendarPeriodKey(new Date(2026, 11, 6), "week", false, 1)).not.toBe(
      calendarPeriodKey(new Date(2026, 11, 7), "week", false, 1),
    );
    expect(calendarPeriodKey(new Date(2026, 11, 4), "week", true, 1)).not.toBe(
      calendarPeriodKey(new Date(2026, 11, 5), "week", true, 1),
    );
  });
});

describe("velocity", () => {
  it("is measured over the last stretch only", () => {
    let s = addVelocitySample([], 0, 300);
    s = addVelocitySample(s, 50, 290);
    s = addVelocitySample(s, 500, 280); // a pause: the old samples drop out
    expect(s).toHaveLength(1);
    expect(velocityOf(s)).toBe(0);
    s = addVelocitySample(s, 500 + VELOCITY_WINDOW_MS / 2, 230);
    expect(velocityOf(s)).toBe(-1);
  });
});

describe("calendarSwipeOutcome", () => {
  const W = 400;

  it("springs back before the threshold when slow", () => {
    expect(calendarSwipeOutcome(-100, -0.1, W)).toBe(0);
    expect(calendarSwipeOutcome(100, 0.1, W)).toBe(0);
  });

  it("pages past ~28% of the width: left = next, right = previous", () => {
    expect(calendarSwipeOutcome(-120, 0, W)).toBe(1);
    expect(calendarSwipeOutcome(120, 0, W)).toBe(-1);
  });

  it("pages on a quick flick before the threshold, but not on a twitch", () => {
    expect(calendarSwipeOutcome(-40, -0.8, W)).toBe(1);
    expect(calendarSwipeOutcome(40, 0.8, W)).toBe(-1);
    expect(calendarSwipeOutcome(-12, -2, W)).toBe(0);
  });

  it("springs back on a quick flick back towards the start, even past the threshold", () => {
    expect(calendarSwipeOutcome(-200, 0.9, W)).toBe(0);
  });

  it("does nothing without movement or width", () => {
    expect(calendarSwipeOutcome(0, -3, W)).toBe(0);
    expect(calendarSwipeOutcome(-200, 0, 0)).toBe(0);
  });
});

describe("gesture rules shared with the mail swipes", () => {
  const sides = { width: 400, canSwipeRight: true, canSwipeLeft: true, commitRatio: 0.28 };

  it("leaves a vertical movement to scrolling", () => {
    const s = swipeMove(swipeStart(200, 300, 400), 203, 315, sides);
    expect(s.phase).toBe("ignored");
  });

  it("leaves touches at the screen edges alone", () => {
    expect(swipeStart(8, 300, 400).phase).toBe("ignored");
    expect(swipeStart(395, 300, 400).phase).toBe("ignored");
  });

  it("arms at the calendar's commit ratio", () => {
    const start = swipeStart(300, 300, 400);
    expect(swipeMove(start, 300 - 100, 300, sides).armed).toBe(false);
    expect(swipeMove(start, 300 - 115, 300, sides).armed).toBe(true);
  });
});
