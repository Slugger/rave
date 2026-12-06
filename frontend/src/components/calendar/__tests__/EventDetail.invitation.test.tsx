import { fireEvent, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderWithIntl } from "@/test/intl";
import type { CalendarEvent } from "@/types/calendar";

vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/motion/AnimatedDiv", () => ({
  AnimatedDiv: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { variants, initial, animate, exit, ...rest } = props;
    return <div {...(rest as React.HTMLAttributes<HTMLDivElement>)}>{children}</div>;
  },
}));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/useFloatingWindow", () => ({
  useFloatingWindow: () => ({
    attachWindow: () => {},
    style: {},
    resizeHandle: null,
    dragProps: { onPointerDown: undefined, onDoubleClick: undefined, style: undefined },
  }),
}));
vi.mock("@/stores/useCalendarStore", () => ({
  useCalendarStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ selectedEvent: "cal:21:gabc", selectEvent: () => {}, openEventForm: () => {} }),
}));
vi.mock("@/stores/useUiStore", () => ({
  useUiStore: (selector: (s: { effectiveAnimationMode: string }) => unknown) => selector({ effectiveAnimationMode: "off" }),
}));
vi.mock("@/hooks/useCalendarSubscriptions", () => ({ useCalendarSubscriptions: () => ({ data: undefined }) }));
vi.mock("@/hooks/useCalDavAccounts", () => ({ useCalDavAccounts: () => ({ data: undefined }), caldavOrigin: () => null }));
vi.mock("@/hooks/useGraphCalendars", () => ({
  useGraphCalendars: () => ({ data: undefined }),
  graphOrigin: () => ({ account: "anna@outlook.example", calendar: "Calendar" }),
}));
const state = vi.hoisted(() => ({ event: null as unknown, respond: vi.fn() }));
vi.mock("@/hooks/useCalendar", () => ({
  useCalendarEvent: () => ({ data: state.event }),
  useDeleteEvent: () => ({ isPending: false, mutate: vi.fn() }),
  useRespondEvent: () => ({ isPending: false, mutate: state.respond }),
}));

import { EventDetail } from "../EventDetail";

const invitation: CalendarEvent = {
  id: "cal:21:gabc",
  title: "Review",
  description: "",
  location: "",
  start_time: "2027-03-03T12:00:00Z",
  end_time: "2027-03-03T13:00:00Z",
  all_day: false,
  recurrence_rule: null,
  attendees: "[]",
  organizer: "boss@example.com",
  status: "confirmed",
  source: "graph",
  source_uid: null,
  meeting_url: "https://teams.example.com/l/meetup-join/1",
  color: "red",
  reminder_minutes: null,
  created_at: "",
  updated_at: "",
  guest_copy: true,
  my_response: "needsAction",
};

function renderIt() {
  return renderWithIntl(
    <QueryClientProvider client={new QueryClient()}>
      <EventDetail timeFormat="24h" />
    </QueryClientProvider>,
  );
}

describe("EventDetail for another calendar's invitation", () => {
  beforeEach(() => {
    state.respond.mockClear();
  });

  it("answers an Outlook invitation, shows its Teams link and hides Edit", () => {
    state.event = invitation;
    renderIt();
    expect(screen.getByTestId("graph-origin").textContent).toMatch(/anna@outlook.example/);
    expect(screen.getByRole("link", { name: /Join meeting/ }).getAttribute("href")).toBe("https://teams.example.com/l/meetup-join/1");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(state.respond).toHaveBeenCalledWith({ id: "cal:21:gabc", response: "accepted" }, expect.anything());
  });

  it("offers answers for a CalDAV invitation too, and Edit only to the organizer", () => {
    state.event = { ...invitation, source: "caldav", my_response: "tentative" };
    const first = renderIt();
    expect(screen.getByRole("button", { name: "Maybe" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    first.unmount();
    state.event = { ...invitation, source: "caldav", guest_copy: false, my_response: undefined };
    renderIt();
    expect(screen.getByRole("button", { name: "Edit" })).toBeDefined();
    expect(screen.queryByTestId("invitation-answer")).toBeNull();
  });
});
