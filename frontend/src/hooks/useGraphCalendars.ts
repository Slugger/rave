"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";

/** A calendar of a Microsoft account (its events are `cal:<id>:...`). */
export interface GraphCalendar {
  id: number;
  name: string;
  color: string;
  visible: boolean;
  /** Outlook lets you change it: events can be created, changed and deleted in Rave. */
  can_write: boolean;
  /** The account's default calendar. */
  is_primary: boolean;
  owner: string | null;
  events: number;
}

/** The calendar side of a Microsoft connected account (backend calendar/graph_accounts.rs). */
export interface GraphAccount {
  id: number;
  /** The connected account (fetch account) whose sign-in it uses. */
  fetch_account_id: number;
  email: string;
  status: "ok" | "error" | "pending" | "needs_consent";
  last_ok_at: number | null;
  last_attempt_at: number | null;
  /** A fetch error code (see `caldavError`), or `needs_consent`. */
  error: string | null;
  error_detail: string | null;
  refreshing: boolean;
  calendars: GraphCalendar[];
}

export interface GraphResponse {
  /** Microsoft calendars are offered here (Microsoft sign-in set up, not the demo). */
  available: boolean;
  accounts: GraphAccount[];
}

const KEY = ["calendar-microsoft"];

/** The Microsoft accounts' calendars; polled while one syncs. */
export function useGraphCalendars() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<GraphResponse>("/calendar/microsoft"),
    refetchInterval: (q) => (q.state.data?.accounts.some((a) => a.status === "pending" || a.refreshing) ? 3000 : false),
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ["calendar-events"] });
  };
}

export function useUpdateGraphCalendar() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ account, calendar, ...body }: { account: number; calendar: number; visible?: boolean; color?: string }) =>
      apiPut<GraphAccount>(`/calendar/microsoft/${account}/calendars/${calendar}`, { ...body }),
    onSuccess: refresh,
  });
}

/** Calendar off: Rave forgets the calendars (nothing changes in Outlook). */
export function useRemoveGraph() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiDelete(`/calendar/microsoft/${id}`), onSuccess: refresh });
}

export function useRefreshGraph() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (id: number) => apiPost<GraphAccount>(`/calendar/microsoft/${id}/refresh`, {}),
    onSettled: refresh,
  });
}

/** The account and calendar an event (`cal:<calendar>:...`) comes from. */
export function graphOrigin(accounts: GraphAccount[] | undefined, calendarId: number | null) {
  if (calendarId == null) return null;
  for (const a of accounts ?? []) {
    const c = a.calendars.find((c) => c.id === calendarId);
    if (c) return { account: a.email, calendar: c.name };
  }
  return null;
}
