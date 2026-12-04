"use client";

import { useCallback } from "react";
import { useCalendarStore } from "@/stores/useCalendarStore";
import { shiftCalendarDate } from "@/lib/calendarSwipe";
import { useIsMobile } from "./useIsMobile";

/** Shared calendar navigation - week steps by 3 on mobile, 7 on desktop. */
export function useCalendarNavigation() {
  const selectedDate = useCalendarStore((s) => s.selectedDate);
  const viewMode = useCalendarStore((s) => s.viewMode);
  const setDate = useCalendarStore((s) => s.setDate);
  const isMobile = useIsMobile();

  const goPrev = useCallback(() => {
    setDate(shiftCalendarDate(selectedDate, viewMode, -1, isMobile));
  }, [selectedDate, viewMode, isMobile, setDate]);

  const goNext = useCallback(() => {
    setDate(shiftCalendarDate(selectedDate, viewMode, 1, isMobile));
  }, [selectedDate, viewMode, isMobile, setDate]);

  return { goPrev, goNext, isMobile };
}
