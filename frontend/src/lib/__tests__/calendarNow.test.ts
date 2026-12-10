import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/types/calendar";
import { calendarNow } from "../calendarNow";

const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id, title: id, start_time: start, end_time: end, all_day: false, status: "confirmed", meeting_url: null, ...extra }) as CalendarEvent;

const now = new Date("2026-12-10T13:00:00Z");

describe("calendarNow", () => {
  it("names the meeting in progress, the one ending first, and counts the others", () => {
    const r = calendarNow(
      [ev("long", "2026-12-10T12:00:00Z", "2026-12-10T15:00:00Z"), ev("short", "2026-12-10T12:30:00Z", "2026-12-10T13:30:00Z"), ev("next", "2026-12-10T13:10:00Z", "2026-12-10T14:00:00Z")],
      now,
    );
    expect(r).toMatchObject({ state: "now", more: 2 });
    expect(r?.event.id).toBe("short");
  });

  it("a meeting within 15 minutes is starting soon; later or over ones are not", () => {
    expect(calendarNow([ev("soon", "2026-12-10T13:15:00Z", "2026-12-10T14:00:00Z")], now)).toMatchObject({ state: "soon", more: 0 });
    expect(calendarNow([ev("later", "2026-12-10T13:16:00Z", "2026-12-10T14:00:00Z")], now)).toBeNull();
    expect(calendarNow([ev("over", "2026-12-10T12:00:00Z", "2026-12-10T13:00:00Z")], now)).toBeNull();
  });

  it("leaves out all-day, cancelled and declined events", () => {
    const events = [
      ev("allday", "2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z", { all_day: true }),
      ev("cancelled", "2026-12-10T12:00:00Z", "2026-12-10T14:00:00Z", { status: "cancelled" }),
      ev("declined", "2026-12-10T12:00:00Z", "2026-12-10T14:00:00Z", { my_response: "declined" }),
    ];
    expect(calendarNow(events, now)).toBeNull();
  });
});
