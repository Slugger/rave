"use client";

import { isNativeApp } from "@/lib/nativeBridge";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";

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
  };
}

/** Go to Google to connect an account for its calendars (`hint`: the address to sign in as). */
export function useConnectGoogle() {
  return useMutation({
    mutationFn: (hint?: string) => {
      const q = new URLSearchParams();
      if (hint) q.set("hint", hint);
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

export function useDisconnectGoogle() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: number) => apiDelete(`/calendar/google/accounts/${id}`), onSuccess: refresh });
}
