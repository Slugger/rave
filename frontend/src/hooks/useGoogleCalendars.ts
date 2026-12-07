"use client";

import { isNativeApp } from "@/lib/nativeBridge";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import type { AccountTasksView } from "@/types/task";

/** One calendar of a connected Google account (backend calendar/google.rs). */
export interface GoogleCalendarItem {
  calendar_id: string;
  summary: string;
  color: string | null;
  access_role: string;
  primary: boolean;
  selected: boolean;
}

/** A Google account connected for calendars. */
export interface GoogleAccount {
  id: number;
  email: string;
  /** The connected account (Settings → Accounts) it belongs to. */
  fetch_account_id?: number | null;
  calendars: GoogleCalendarItem[];
  /** Its Google Tasks lists (absent from servers before Tasks). */
  tasks?: AccountTasksView;
  /** Google has granted Rave the Tasks scope for this account. */
  tasks_scope?: boolean;
}

export interface GoogleResponse {
  /** The server has a Google OAuth client. */
  configured: boolean;
  accounts: GoogleAccount[];
}

const KEY = ["google-calendars"];

export function useGoogleCalendars() {
  return useQuery({ queryKey: KEY, queryFn: () => apiGet<GoogleResponse>("/calendar/google") });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ["calendar-events"] });
    void qc.invalidateQueries({ queryKey: ["task-lists"] });
    void qc.invalidateQueries({ queryKey: ["tasks"] });
  };
}

/** Go to Google to connect an account for its calendars (`hint`: the address to sign in as). */
export function useConnectGoogle() {
  return useMutation({
    mutationFn: (arg?: string | { hint?: string; tasks?: boolean }) => {
      const { hint, tasks } = typeof arg === "string" || arg === undefined ? { hint: arg, tasks: false } : arg;
      const q = new URLSearchParams();
      if (hint) q.set("hint", hint);
      // Asks Google for the Tasks scope too (an added grant; calendars keep theirs).
      if (tasks) q.set("tasks", "1");
      // In the Android app: back through the app (see backend routes/oauth_bounce.rs).
      if (isNativeApp()) q.set("app", "1");
      const query = q.toString();
      return apiGet<{ url: string }>(`/calendar/google/connect${query ? `?${query}` : ""}`);
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
  });
}

export function useSelectGoogleCalendar() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (b: { account_id: number; calendar_id: string; selected: boolean }) => apiPut("/calendar/google/calendars", b),
    onSuccess: refresh,
  });
}

export function useSyncGoogle() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: () => apiPost("/calendar/google/sync", {}), onSuccess: refresh });
}

/** Disconnect; `keepTasks` (the default) keeps its tasks in Rave as local lists. */
export function useDisconnectGoogle() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (arg: number | { id: number; keepTasks?: boolean }) => {
      const { id, keepTasks = true } = typeof arg === "number" ? { id: arg } : arg;
      return apiDelete(`/calendar/google/accounts/${id}${keepTasks ? "" : "?tasks=remove"}`);
    },
    onSuccess: refresh,
  });
}

/**
 * The account's Google Tasks on or off (`keep` as for CalDAV). `needs_scope`:
 * Google has not granted the Tasks scope yet; the user approves it at Google.
 */
export function useGoogleTasksSwitch() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, enabled, keep }: { id: number; enabled: boolean; keep?: boolean }) =>
      apiPut<{ tasks: AccountTasksView; needs_scope: boolean }>(`/tasks/google/${id}`, keep === undefined ? { enabled } : { enabled, keep }),
    onSettled: refresh,
  });
}

/** One Google task list on or off. */
export function useGoogleTaskList() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, list, enabled, keep }: { id: number; list: number; enabled: boolean; keep?: boolean }) =>
      apiPut(`/tasks/google/${id}/lists/${list}`, keep === undefined ? { enabled } : { enabled, keep }),
    onSettled: refresh,
  });
}
