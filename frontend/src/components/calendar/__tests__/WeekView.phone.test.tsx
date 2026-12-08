import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithIntl } from "@/test/intl";
import { useCalendarStore } from "@/stores/useCalendarStore";
import type { CalendarEvent } from "@/types/calendar";

const events = vi.hoisted(() => ({ list: [] as CalendarEvent[] }));

vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => true }));
vi.mock("@/hooks/useCalendar", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useCalendar")>()),
  useCalendarEvents: () => ({ data: { events: events.list } }),
}));
vi.mock("../TaskChip", () => ({ TaskChip: () => null, useTasksByDay: () => new Map() }));

import { WeekView } from "../WeekView";

const event = (id: string, start: string, end: string): CalendarEvent =>
  ({ id, title: id, start_time: start, end_time: end, all_day: false } as unknown as CalendarEvent);

describe("the week view on a phone (three days)", () => {
  // #20: an event outside the three days shown (from the rest of the fetched
  // range, or one that began earlier) made the day loop read a fourth day that
  // a phone does not have, and the calendar crashed with "getFullYear".
  it("does not crash on an event outside the days shown, and shows the ones inside", () => {
    useCalendarStore.setState({ selectedDate: new Date(2026, 11, 8) });
    events.list = [
      event("Inside", "2026-12-09T10:00:00", "2026-12-09T11:00:00"),
      event("Before", "2026-12-07T23:00:00", "2026-12-08T01:00:00"),
      event("After", "2026-12-13T10:00:00", "2026-12-13T11:00:00"),
    ];
    renderWithIntl(
      <QueryClientProvider client={new QueryClient()}>
        <WeekView weekStartsOn={1} timeFormat="24h" />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Inside")).toBeTruthy();
    expect(screen.queryByText("After")).toBeNull();
  });
});
