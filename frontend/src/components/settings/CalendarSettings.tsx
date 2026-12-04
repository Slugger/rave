"use client";

import { CalendarDays } from "lucide-react";
import { resolveWeekStart } from "@/components/calendar/calendarUtils";
import { formatWeekday } from "@/lib/i18n/format";
import { useCalendarSettings, useUpdateCalendarSettings } from "@/hooks/useCalendar";
import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";
import { SegmentedControl, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";

/** How the calendar is shown. The calendars of Google accounts are under Accounts. */
export function CalendarSettings() {
  const t = useTranslations("settings.calendars");
  const tc = useTranslations("common");
  const { data: calSettings } = useCalendarSettings();
  const updateCalSettings = useUpdateCalendarSettings();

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

      <SettingsSection title={t("accountsMoved")} card={false}>
        <p className="text-sm text-muted-foreground">
          {t.rich("accountsMovedHint", {
            link: (chunks) => (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                onClick={() => useUiStore.getState().setSettingsTab("connected")}
              >
                <CalendarDays className="size-3.5" />
                {chunks}
              </button>
            ),
          })}
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
