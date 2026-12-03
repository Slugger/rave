"use client";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { getEventColorClasses } from "@/components/calendar/calendarUtils";
import { cn } from "@/lib/utils";
import { useCalendarSettings, useUpdateCalendarSettings } from "@/hooks/useCalendar";

/** Two-way choice in the style of the other settings pages. */
function Choice<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border p-4">
      <div className="text-sm font-medium">{label}</div>
      <div className="flex rounded-lg border border-border bg-muted/50 p-0.5">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              value === o.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface GoogleCalendarItem {
  calendar_id: string;
  summary: string;
  color: string | null;
  access_role: string;
  primary: boolean;
  selected: boolean;
}

interface GoogleAccount {
  id: number;
  email: string;
  calendars: GoogleCalendarItem[];
}

interface GoogleResponse {
  configured: boolean;
  accounts: GoogleAccount[];
}

const OUTCOMES: Record<string, [string, "success" | "error"]> = {
  connected: ["Google account connected; its calendars are being fetched", "success"],
  cancelled: ["Connecting was cancelled", "error"],
  expired: ["The login took too long; try again", "error"],
  failed: ["Google did not accept the login; try again", "error"],
  unavailable: ["Google calendars are not set up on this server", "error"],
};

/** Google accounts connected for calendars, and which of their calendars Rav shows. */
export function CalendarSettings() {
  const queryClient = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["google-calendars"],
    queryFn: () => apiGet<GoogleResponse>("/calendar/google"),
  });

  // Back from Google's login: say how it went, then drop the note from the URL.
  useEffect(() => {
    const m = window.location.search.match(/[?&]google=(\w+)/);
    if (!m) return;
    const [text, kind] = OUTCOMES[m[1]] ?? OUTCOMES.failed;
    if (kind === "success") toast.success(text);
    else toast.error(text);
    history.replaceState(null, "", window.location.pathname + window.location.hash);
    // The first sync runs in the background; show its calendars when they arrive.
    const t1 = setTimeout(() => refetch(), 3000);
    const t2 = setTimeout(() => refetch(), 10000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [refetch]);

  const { data: calSettings } = useCalendarSettings();
  const updateCalSettings = useUpdateCalendarSettings();

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["google-calendars"] });
    queryClient.invalidateQueries({ queryKey: ["calendar-events"] });
  };

  const connect = useMutation({
    mutationFn: () => apiGet<{ url: string }>("/calendar/google/connect"),
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (e) => toast.error(e.message),
  });
  const select = useMutation({
    mutationFn: (b: { account_id: number; calendar_id: string; selected: boolean }) =>
      apiPut("/calendar/google/calendars", b),
    onSuccess: refreshAll,
    onError: (e) => toast.error(e.message),
  });
  const sync = useMutation({
    mutationFn: () => apiPost("/calendar/google/sync", {}),
    onSuccess: () => {
      refreshAll();
      toast.success("Calendars updated");
    },
    onError: (e) => toast.error(e.message),
  });
  const disconnect = useMutation({
    mutationFn: (id: number) => apiDelete(`/calendar/google/accounts/${id}`),
    onSuccess: refreshAll,
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Calendars</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Show the calendars of your Google accounts in Rave&apos;s calendar. Connect each account separately,
          e.g. a private and a work account; a meeting seen through both is shown once.
        </p>
      </div>

      <div className="space-y-3">
        <Choice
          label="Week starts on"
          value={calSettings?.week_starts_on}
          options={[
            { value: 1, label: "Monday" },
            { value: 0, label: "Sunday" },
          ]}
          onChange={(v) => updateCalSettings.mutate({ week_starts_on: v })}
        />
        <Choice
          label="Week numbers"
          value={calSettings?.show_week_numbers ?? true}
          options={[
            { value: true, label: "Show" },
            { value: false, label: "Hide" },
          ]}
          onChange={(v) => updateCalSettings.mutate({ show_week_numbers: v })}
        />
      </div>

      <h3 className="pt-2 text-sm font-semibold">Google accounts</h3>

      {!isLoading && data && !data.configured && (
        <div className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
          Google calendars are not set up on this server. An administrator needs to create an OAuth client in
          Google Cloud and set <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code> and{" "}
          <code>GOOGLE_REDIRECT_URI</code> (see the README).
        </div>
      )}

      {data?.accounts.map((account) => (
        <div key={account.id} className="rounded-lg border border-border">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1 truncate text-sm font-medium">{account.email}</div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (confirm(`Disconnect ${account.email}? Its calendars disappear from Rave.`)) disconnect.mutate(account.id);
              }}
            >
              <Trash2 className="size-3.5" /> Disconnect
            </Button>
          </div>
          {account.calendars.length === 0 ? (
            <p className="px-4 py-3 text-xs text-muted-foreground">Fetching calendars…</p>
          ) : (
            <ul className="divide-y divide-border">
              {account.calendars.map((c) => (
                <li key={c.calendar_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm">
                    <input
                      type="checkbox"
                      checked={c.selected}
                      disabled={select.isPending}
                      onChange={(e) =>
                        select.mutate({ account_id: account.id, calendar_id: c.calendar_id, selected: e.target.checked })
                      }
                    />
                    <span className={cn("size-3 shrink-0 rounded-full", getEventColorClasses(null).bg)} style={c.color ? { backgroundColor: c.color } : undefined} />
                    <span className="min-w-0 flex-1 truncate">{c.summary}</span>
                    {c.primary && <span className="text-[11px] text-muted-foreground">primary</span>}
                    {c.access_role === "reader" || c.access_role === "freeBusyReader" ? (
                      <span className="text-[11px] text-muted-foreground">read only</span>
                    ) : null}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {data?.configured && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending}>
            <CalendarPlus className="size-4" /> Connect Google account
          </Button>
          {data.accounts.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={cn("size-4", sync.isPending && "animate-spin")} /> Update now
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
