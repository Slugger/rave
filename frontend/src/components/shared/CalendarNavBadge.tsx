"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarClock, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";
import { safeLink } from "@/lib/safeLink";
import { calendarNow, type CalendarNow } from "@/lib/calendarNow";
import { useCalendarEvents, useCalendarSettings } from "@/hooks/useCalendar";
import { formatTime, getDayViewRange } from "@/components/calendar/calendarUtils";
import { useCalendarStore } from "@/stores/useCalendarStore";
import { useUiStore } from "@/stores/useUiStore";
import type { NavMenuItem } from "./NavBadge";

/** The time now, again every minute (the dot follows the clock, not the server). */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * The dot on the Calendar icon: filled (and gently pulsing, unless motion is
 * reduced) while a meeting is in progress, a ring when one starts soon.
 * Hidden from screen readers: the button's label says it.
 */
export function CalendarDot({ state, bar = false }: { state: CalendarNow["state"] | null; bar?: boolean }) {
  if (!state) return null;
  return (
    <span
      aria-hidden
      data-calendar-dot={state}
      className={cn(
        // The ring is the colour behind: the rail's, or the phone's bottom bar's.
        "pointer-events-none absolute -right-0.5 -top-0.5 size-2.5 rounded-full ring-2",
        bar ? "ring-background" : "ring-sidebar",
        state === "now" ? "bg-primary motion-safe:animate-pulse" : cn("border-2 border-primary", bar ? "bg-background" : "bg-sidebar"),
      )}
    />
  );
}

export interface CalendarNavState {
  state: CalendarNow["state"] | null;
  label: string;
  items: NavMenuItem[];
}

/**
 * The Calendar icon's dot, label and menu: the meeting in progress or starting
 * soon (today's events, as the day view loads them), "Open <title>" and its
 * meeting link. Re-evaluated every minute; no polling of its own (the query
 * is the day view's, in background mode).
 */
export function useCalendarNavBadge(): CalendarNavState {
  const t = useTranslations("nav");
  const now = useMinuteClock();
  const day = now.toDateString();
  const range = useMemo(() => getDayViewRange(new Date(day)), [day]);
  const { data } = useCalendarEvents(range.start, range.end, { background: true });
  const { data: settings } = useCalendarSettings();
  const current = useMemo(() => (data ? calendarNow(data.events, now) : null), [data, now]);

  if (!current) return { state: null, label: t("calendar"), items: [] };
  const ev = current.event;
  const title = ev.title || t("untitledEvent");
  const format = settings?.time_format ?? "auto";
  const what =
    current.state === "now"
      ? t("eventNow", { title, end: formatTime(ev.end_time, format) })
      : t("eventSoon", { title, start: formatTime(ev.start_time, format) });
  const shown = current.more > 0 ? `${what} +${current.more}` : what;
  const link = safeLink(ev.meeting_url);
  const items: NavMenuItem[] = [
    {
      key: "open",
      label: t("openEvent", { title }),
      icon: <CalendarClock className="size-3.5" aria-hidden />,
      onSelect: () => {
        const cal = useCalendarStore.getState();
        cal.setDate(new Date(ev.start_time));
        cal.selectEvent(ev.id);
        useUiStore.getState().setViewMode("calendar");
      },
    },
  ];
  if (link) {
    items.push({
      key: "join",
      label: t("joinMeeting"),
      icon: <Video className="size-3.5" aria-hidden />,
      onSelect: () => window.open(link, "_blank", "noopener,noreferrer"),
    });
  }
  return { state: current.state, label: t("calendarWithEvent", { label: t("calendar"), event: shown }), items };
}
