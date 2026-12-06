"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, apiDelete } from "@/lib/api";
import type {
  CalendarEvent,
  CalendarEventsResponse,
  CalendarSettings,
  CreateEventRequest,
  UpdateEventRequest,
  RecurrenceScope,
  MeetingTemplate,
  MeetingTemplatesResponse,
} from "@/types/calendar";

/**
 * Events in a range. `background`: a page shown only beside the current one
 * (the calendar's swipe neighbours) - fetched once and kept, not polled.
 */
export function useCalendarEvents(start: string, end: string, { background = false }: { background?: boolean } = {}) {
  return useQuery({
    queryKey: ["calendar-events", start, end],
    queryFn: () =>
      apiGet<CalendarEventsResponse>(
        `/calendar/events?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
      ),
    enabled: !!start && !!end,
    // Google calendars are synced in the background on each fetch (at most once a minute).
    refetchInterval: background ? false : 60_000,
    staleTime: background ? 60_000 : undefined,
  });
}

export function useCalendarEvent(id: string | null) {
  return useQuery({
    queryKey: ["calendar-event", id],
    queryFn: () => apiGet<CalendarEvent>(`/calendar/events/${id}`),
    enabled: !!id,
  });
}

export function useCreateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEventRequest) =>
      apiPost<CalendarEvent>(
        "/calendar/events",
        body as unknown as Record<string, unknown>,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
    },
  });
}

export function useUpdateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, scope, ...body }: UpdateEventRequest & { id: string; scope?: RecurrenceScope }) =>
      apiPut<CalendarEvent>(
        `/calendar/events/${id}${scope ? `?scope=${scope}` : ""}`,
        body as unknown as Record<string, unknown>,
      ),
    // Also after a failure: a CalDAV conflict has reloaded the event.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
      queryClient.invalidateQueries({ queryKey: ["calendar-event"] });
    },
  });
}

export function useDeleteEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    /** An id, or an occurrence of a repeating event with which ones to delete. */
    mutationFn: (target: string | { id: string; scope: RecurrenceScope }) =>
      typeof target === "string"
        ? apiDelete(`/calendar/events/${target}`)
        : apiDelete(`/calendar/events/${target.id}?scope=${target.scope}`),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
      queryClient.invalidateQueries({ queryKey: ["calendar-event"] });
    },
  });
}

export function useCalendarSettings() {
  return useQuery({
    queryKey: ["calendar-settings"],
    queryFn: () => apiGet<CalendarSettings>("/calendar/settings"),
  });
}

export function useUpdateCalendarSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CalendarSettings>) =>
      apiPut<CalendarSettings>(
        "/calendar/settings",
        body as Record<string, unknown>,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar-settings"] });
    },
  });
}

export function useMeetingTemplates() {
  return useQuery({
    queryKey: ["meeting-templates"],
    queryFn: () =>
      apiGet<MeetingTemplatesResponse>("/calendar/meeting-templates"),
  });
}

export function useCreateMeetingTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name: string;
      url_template: string;
      icon?: string;
    }) =>
      apiPost<MeetingTemplate>(
        "/calendar/meeting-templates",
        body as Record<string, unknown>,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["meeting-templates"] });
    },
  });
}

export function useDeleteMeetingTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      apiDelete(`/calendar/meeting-templates/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["meeting-templates"] });
    },
  });
}

/** Google accounts and their calendars (Settings → Calendars). */
export interface GoogleCalendarsResponse {
  configured: boolean;
  accounts: {
    id: number;
    email: string;
    calendars: {
      calendar_id: string;
      summary: string;
      color: string | null;
      access_role: string;
      primary: boolean;
      selected: boolean;
    }[];
  }[];
}

export function useGoogleCalendars() {
  return useQuery({
    queryKey: ["google-calendars"],
    queryFn: () => apiGet<GoogleCalendarsResponse>("/calendar/google"),
    staleTime: 60_000,
  });
}

/** Extra details of a Google event (see `GET /calendar/events/{id}/details`). */
export interface GoogleEventDetails {
  html_link: string | null;
  conference: {
    name: string | null;
    entry_points: { kind: string; uri: string; label: string | null; pin: string | null }[];
  } | null;
  guests: {
    email: string;
    name: string | null;
    response: string;
    is_self: boolean;
    organizer: boolean;
    optional: boolean;
  }[];
  attachments: { url: string; title: string; mime_type: string | null; icon: string | null }[];
  my_response: string | null;
  ical_uid: string | null;
  summary: string;
  invitation: { folder: string; uid: number } | null;
}

export function useGoogleEventDetails(id: string | null) {
  return useQuery({
    queryKey: ["calendar-event-details", id],
    queryFn: () => apiGet<GoogleEventDetails>(`/calendar/events/${encodeURIComponent(id!)}/details`),
    enabled: !!id && id.startsWith("google:"),
    staleTime: 30_000,
  });
}

export function useRespondEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, response }: { id: string; response: "accepted" | "tentative" | "declined" }) =>
      apiPost(`/calendar/events/${encodeURIComponent(id)}/respond`, { response }),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["calendar-event-details", id] });
      queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
    },
  });
}
