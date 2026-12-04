"use client";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { getEventColorClasses, resolveWeekStart } from "@/components/calendar/calendarUtils";
import { formatWeekday } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { useCalendarSettings, useUpdateCalendarSettings } from "@/hooks/useCalendar";
import { translate, useTranslations } from "@/lib/i18n";
import { SegmentedControl, SettingsCard, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";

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

const OUTCOMES = {
  connected: ["outcomeConnected", "success"],
  cancelled: ["outcomeCancelled", "error"],
  expired: ["outcomeExpired", "error"],
  failed: ["outcomeFailed", "error"],
  unavailable: ["outcomeUnavailable", "error"],
} as const;

/** Google accounts connected for calendars, and which of their calendars Rav shows. */
export function CalendarSettings() {
  const queryClient = useQueryClient();
  const t = useTranslations("settings.calendars");
  const tc = useTranslations("common");
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["google-calendars"],
    queryFn: () => apiGet<GoogleResponse>("/calendar/google"),
  });

  // Back from Google's login: say how it went, then drop the note from the URL.
  useEffect(() => {
    const m = window.location.search.match(/[?&]google=(\w+)/);
    if (!m) return;
    const [key, kind] = OUTCOMES[m[1] as keyof typeof OUTCOMES] ?? OUTCOMES.failed;
    const text = translate("settings.calendars")(key);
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
      toast.success(t("updated"));
    },
    onError: (e) => toast.error(e.message),
  });
  const disconnect = useMutation({
    mutationFn: (id: number) => apiDelete(`/calendar/google/accounts/${id}`),
    onSuccess: refreshAll,
    onError: (e) => toast.error(e.message),
  });

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection title={t("view")}>
        <SettingsRow id="setting-week-start" label={t("weekStart")}>
          <SegmentedControl
            ariaLabel={t("weekStart")}
            value={String(calSettings?.week_starts_on ?? -1)}
            options={[
              { value: "-1", label: t("weekStartAuto", { day: formatWeekday(resolveWeekStart(-1), "long") }) },
              { value: "1", label: t("monday") },
              { value: "0", label: t("sunday") },
            ]}
            onChange={(v) => updateCalSettings.mutate({ week_starts_on: Number(v) })}
          />
        </SettingsRow>
        <SettingsRow id="setting-week-numbers" label={t("weekNumbers")}>
          <SegmentedControl
            ariaLabel={t("weekNumbers")}
            value={(calSettings?.show_week_numbers ?? true) ? "show" : "hide"}
            options={[
              { value: "show", label: tc("show") },
              { value: "hide", label: tc("hide") },
            ]}
            onChange={(v) => updateCalSettings.mutate({ show_week_numbers: v === "show" })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="setting-google-calendars"
        title={t("google")}
        description={t("googleDescription")}
        card={false}
      >
        {!isLoading && data && !data.configured && (
          <div className="rounded-lg border border-border p-4 text-sm text-muted-foreground">
            {t.rich("notConfigured", { code: (chunks) => <code>{chunks}</code> })}
          </div>
        )}

        {data?.accounts.map((account) => (
          <SettingsCard key={account.id}>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1 truncate text-sm font-medium">{account.email}</div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (confirm(t("confirmDisconnect", { email: account.email }))) disconnect.mutate(account.id);
                }}
              >
                <Trash2 className="size-3.5" /> {t("disconnect")}
              </Button>
            </div>
            {account.calendars.length === 0 ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">{t("fetching")}</p>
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
                      {c.primary && <span className="text-[11px] text-muted-foreground">{t("primary")}</span>}
                      {c.access_role === "reader" || c.access_role === "freeBusyReader" ? (
                        <span className="text-[11px] text-muted-foreground">{t("readOnly")}</span>
                      ) : null}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </SettingsCard>
        ))}

        {data?.configured && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending}>
              <CalendarPlus className="size-4" /> {t("connect")}
            </Button>
            {data.accounts.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
                <RefreshCw className={cn("size-4", sync.isPending && "animate-spin")} /> {t("updateNow")}
              </Button>
            )}
          </div>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
