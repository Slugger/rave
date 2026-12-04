"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useVacation, useUpdateVacation } from "@/hooks/useVacation";
import type { UpdateVacationResponder } from "@/types/vacation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SettingsLoading, SettingsPage, SettingsRow, SettingsSection, fieldLabelClass, inputClass } from "./SettingsUi";
import { DateTimeField } from "@/components/calendar/DateTimeField";

export function VacationSettings() {
  const { data: vacation, isLoading } = useVacation();
  const update = useUpdateVacation();

  const [edits, setEdits] = useState<UpdateVacationResponder>({});

  const set = <K extends keyof UpdateVacationResponder>(key: K, value: UpdateVacationResponder[K]) =>
    setEdits((prev) => ({ ...prev, [key]: value }));

  // Derive display values: edits take priority over server data, then defaults.
  const enabled = edits.enabled ?? vacation?.enabled ?? false;
  const subject = edits.subject ?? vacation?.subject ?? "";
  const body = edits.body ?? vacation?.body ?? "";
  const startDate = ("start_date" in edits ? edits.start_date : vacation?.start_date) ?? "";
  const endDate = ("end_date" in edits ? edits.end_date : vacation?.end_date) ?? "";
  const intervalHours = edits.reply_interval_hours ?? vacation?.reply_interval_hours ?? 24;
  const dirty = Object.keys(edits).length > 0;

  const handleSave = () => {
    update.mutate(edits, {
      onSuccess: () => {
        toast.success("Vacation responder saved");
        setEdits({});
      },
      onError: (e) => toast.error(`Failed to save: ${e.message}`),
    });
  };

  if (isLoading) return <SettingsLoading label="Loading vacation settings..." />;

  return (
    <SettingsPage title="Vacation" description="Reply automatically to incoming messages while you are away.">
      <SettingsSection title="Vacation responder">
        <SettingsRow id="setting-vacation" label="Vacation responder" description="Send automatic replies to new messages">
          <Switch aria-label="Vacation responder" checked={enabled} onChange={(v) => set("enabled", v)} />
        </SettingsRow>
        <div className="space-y-4 p-4">
          <div>
            <label className={fieldLabelClass} htmlFor="vac-subject">
              Subject
            </label>
            <input
              id="vac-subject"
              type="text"
              value={subject}
              onChange={(e) => set("subject", e.target.value)}
              placeholder="Out of office: {subject}"
              className={inputClass}
            />
          </div>

          <div>
            <label className={fieldLabelClass} htmlFor="vac-body">
              Message
            </label>
            <textarea
              id="vac-body"
              rows={5}
              value={body}
              onChange={(e) => set("body", e.target.value)}
              placeholder="I am out of the office and will reply when I return."
              className={cn(inputClass, "resize-y")}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={fieldLabelClass} htmlFor="vac-start">
                Start date (optional)
              </label>
              <DateTimeField id="vac-start" dateOnly value={startDate ?? ""} onChange={(v) => set("start_date", v || null)} />
            </div>
            <div>
              <label className={fieldLabelClass} htmlFor="vac-end">
                End date (optional)
              </label>
              <DateTimeField id="vac-end" dateOnly value={endDate ?? ""} onChange={(v) => set("end_date", v || null)} />
            </div>
          </div>

          <div>
            <label className={fieldLabelClass} htmlFor="vac-interval">
              Reply interval (hours)
            </label>
            <input
              id="vac-interval"
              type="number"
              min={1}
              max={168}
              value={intervalHours}
              onChange={(e) => set("reply_interval_hours", Number(e.target.value))}
              className={cn(inputClass, "w-24")}
            />
            <p className="mt-1 text-xs text-muted-foreground">Minimum time between automatic replies to the same sender.</p>
          </div>
        </div>
      </SettingsSection>

      <Button onClick={handleSave} disabled={!dirty || update.isPending}>
        {update.isPending ? "Saving..." : "Save changes"}
      </Button>
    </SettingsPage>
  );
}
