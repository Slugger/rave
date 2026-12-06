"use client";

import { create } from "zustand";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { useServerCapability } from "@/hooks/usePgp";

/** A calendar subscription (`.ics` / `webcal://` URL; backend calendar/subscriptions.rs). */
export interface CalendarSubscription {
  id: number;
  /** The calendar its events belong to (event ids are `cal:<calendar_id>:...`). */
  calendar_id: number;
  name: string;
  color: string;
  visible: boolean;
  refresh_minutes: number;
  /** Remind this many minutes before each timed event; null: no reminders. */
  reminder_minutes: number | null;
  /** The URL's host; the URL itself is never sent back. */
  host: string;
  status: "ok" | "error" | "pending";
  last_ok_at: number | null;
  last_attempt_at: number | null;
  /** Why the last fetch failed (a code, see `subscriptionErrorKey`). */
  error: string | null;
  error_detail: string | null;
  /** `unknown_zone:<tzid>`, `truncated`, `skipped:<n>`, comma-separated. */
  warning: string | null;
  events: number;
  next_sync_at: number;
  refreshing: boolean;
}

export interface SubscriptionsResponse {
  /** The server fetches subscriptions (off in the demo). */
  available: boolean;
  subscriptions: CalendarSubscription[];
  refresh_choices?: number[];
  default_refresh_minutes?: number;
}

export interface SubscriptionInput {
  url?: string;
  name?: string;
  color?: string;
  visible?: boolean;
  refresh_minutes?: number;
  reminder_minutes?: number | null;
}

/** Refresh intervals offered when the server does not say (minutes). */
export const REFRESH_CHOICES = [60, 180, 360, 720, 1440, 10080];
export const DEFAULT_REFRESH_MINUTES = 360;

const KEY = ["calendar-subscriptions"];

/** The subscriptions; polled while one is being fetched for the first time. */
export function useCalendarSubscriptions() {
  const enabled = useServerCapability("calendar_subscriptions", false);
  return useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<SubscriptionsResponse>("/calendar/subscriptions"),
    enabled,
    refetchInterval: (q) =>
      q.state.data?.subscriptions.some((s) => s.status === "pending" || s.refreshing) ? 3000 : false,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ["calendar-events"] });
  };
}

export function useAddSubscription() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (body: SubscriptionInput) => apiPost<CalendarSubscription>("/calendar/subscriptions", { ...body }),
    onSuccess: refresh,
  });
}

export function useUpdateSubscription() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...body }: SubscriptionInput & { id: number }) =>
      apiPut<CalendarSubscription>(`/calendar/subscriptions/${id}`, { ...body }),
    onSuccess: refresh,
  });
}

export function useRemoveSubscription() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiDelete(`/calendar/subscriptions/${id}`), onSuccess: refresh });
}

export function useRefreshSubscription() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: number) => apiPost<CalendarSubscription>(`/calendar/subscriptions/${id}/refresh`, {}),
    onSettled: refresh,
  });
}

/** The add/edit dialog: open from anywhere (a webcal: link in a mail, the Accounts page). */
interface SubscriptionDialogState {
  open: boolean;
  /** The subscription being edited; null: a new one. */
  editId: number | null;
  /** A URL to start with (from a link). */
  url: string;
  openNew: (url?: string) => void;
  openEdit: (id: number) => void;
  close: () => void;
}

export const useSubscriptionDialog = create<SubscriptionDialogState>((set) => ({
  open: false,
  editId: null,
  url: "",
  openNew: (url = "") => set({ open: true, editId: null, url }),
  openEdit: (id) => set({ open: true, editId: id, url: "" }),
  close: () => set({ open: false, editId: null, url: "" }),
}));
