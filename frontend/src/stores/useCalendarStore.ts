"use client";

import { create } from "zustand";

type CalendarViewMode = "month" | "week" | "day";

// The view you picked last is remembered on this device (reload, switching
// between mail and calendar); the server's default view only applies until then.
const VIEW_KEY = "rav-calendar-view";

function storedView(): CalendarViewMode | null {
  try {
    const v = typeof window !== "undefined" ? window.localStorage.getItem(VIEW_KEY) : null;
    return v === "month" || v === "week" || v === "day" ? v : null;
  } catch {
    return null;
  }
}

export function hasStoredCalendarView(): boolean {
  return storedView() !== null;
}

type CalendarState = {
  selectedDate: Date;
  viewMode: "month" | "week" | "day";
  selectedEvent: string | null;
  showEventForm: boolean;
  editingEventId: string | null;

  setDate: (date: Date) => void;
  /** Switch view and remember it on this device. */
  setViewMode: (mode: "month" | "week" | "day") => void;
  /** Switch view without remembering it (the account's default view). */
  applyDefaultView: (mode: "month" | "week" | "day") => void;
  selectEvent: (id: string | null) => void;
  openEventForm: (editId?: string) => void;
  closeEventForm: () => void;
};

export const useCalendarStore = create<CalendarState>((set) => ({
  selectedDate: new Date(),
  viewMode: storedView() ?? "month",
  selectedEvent: null,
  showEventForm: false,
  editingEventId: null,

  setDate: (date) => set({ selectedDate: date }),
  setViewMode: (mode) => {
    try {
      window.localStorage.setItem(VIEW_KEY, mode);
    } catch {
      // Storage blocked: the choice lasts until reload.
    }
    set({ viewMode: mode });
  },
  applyDefaultView: (mode) => set({ viewMode: mode }),
  selectEvent: (id) => set({ selectedEvent: id }),
  openEventForm: (editId) =>
    set({
      showEventForm: true,
      editingEventId: editId ?? null,
      selectedEvent: null,
    }),
  closeEventForm: () =>
    set({ showEventForm: false, editingEventId: null }),
}));
