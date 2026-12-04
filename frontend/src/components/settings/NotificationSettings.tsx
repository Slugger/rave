"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { apiPost } from "@/lib/api";
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from "@/hooks/useNotificationPreferences";
import { useNotifications } from "@/hooks/useNotifications";
import { useQuietHours } from "@/hooks/useQuietHours";
import { useFolders } from "@/hooks/useFolders";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { CheckRow, SettingsBlock, SettingsLoading, SettingsPage, SettingsRow, SettingsSection, fieldLabelClass } from "./SettingsUi";
import { decodeImapUtf7 } from "@/lib/imapUtf7";
import { DateTimeField } from "@/components/calendar/DateTimeField";

export function NotificationSettings() {
  const { data: prefs, isLoading } = useNotificationPreferences();
  const updatePrefs = useUpdateNotificationPreferences();
  const { data: foldersData } = useFolders();
  const { permission: browserPermission, requestPermission } = useNotifications();
  const { prefs: quietHours, update: updateQuietHours } = useQuietHours();

  const handleToggle = useCallback(
    (field: "enabled" | "sound", value: boolean) => {
      updatePrefs.mutate(
        { [field]: value },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [updatePrefs],
  );

  const handleFolderToggle = useCallback(
    (folderName: string, add: boolean) => {
      if (!prefs) return;
      const next = add
        ? [...prefs.folders, folderName]
        : prefs.folders.filter((f) => f !== folderName);
      updatePrefs.mutate(
        { folders: next },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [prefs, updatePrefs],
  );

  if (isLoading) return <SettingsLoading label="Loading notification settings..." />;

  if (!prefs) return null;

  const folders = foldersData?.folders ?? [];

  return (
    <SettingsPage title="Notifications" description="Notifications when new mail arrives, on this and your other devices.">
      {browserPermission === "default" && (
        <SettingsSection card>
          <SettingsRow label="Browser permission required" description="Allow this browser to show notifications.">
            <Button size="sm" onClick={requestPermission}>
              Allow
            </Button>
          </SettingsRow>
        </SettingsSection>
      )}

      {browserPermission === "denied" && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
          Notifications are blocked in this browser. Allow them in the browser&apos;s site settings to get alerts here.
        </div>
      )}

      <SettingsSection title="New mail">
        <SettingsRow id="setting-notifications" label="Desktop notifications" description="Show a notification when new mail arrives">
          <Switch aria-label="Desktop notifications" checked={prefs.enabled} onChange={(v) => handleToggle("enabled", v)} />
        </SettingsRow>
        <SettingsRow
          id="setting-notification-sound"
          label="Notification sound"
          description={prefs.enabled ? "Play a sound when a notification is shown" : "Turn on notifications to use a sound"}
        >
          <Switch aria-label="Notification sound" checked={prefs.sound} onChange={(v) => handleToggle("sound", v)} disabled={!prefs.enabled} />
        </SettingsRow>
        <SettingsBlock id="setting-notify-folders" label="Notify for folders" description="Which folders notify. Spam and Trash never do.">
          <div className="divide-y divide-border">
            {folders.map((folder) => {
              const isChecked = prefs.folders.includes(folder.name);
              return (
                <CheckRow
                  key={folder.name}
                  checked={isChecked}
                  disabled={!prefs.enabled}
                  onChange={() => handleFolderToggle(folder.name, !isChecked)}
                >
                  {decodeImapUtf7(folder.name)}
                </CheckRow>
              );
            })}
          </div>
        </SettingsBlock>
      </SettingsSection>

      <SettingsSection id="setting-quiet-hours" title="Quiet hours" description="No notifications during a time window. Messages inside Rave still show.">
        <SettingsRow label="Quiet hours" description="Silence notifications between the times below">
          <Switch
            aria-label="Quiet hours"
            checked={quietHours.enabled}
            onChange={(v) => updateQuietHours({ enabled: v })}
            disabled={!prefs.enabled}
          />
        </SettingsRow>
        {quietHours.enabled && (
          <div className="flex flex-wrap items-end gap-4 p-4">
            <div className="flex min-w-32 flex-1 flex-col gap-1">
              <label className={fieldLabelClass}>From</label>
              <DateTimeField timeOnly ariaLabel="From" value={quietHours.start} onChange={(v) => updateQuietHours({ start: v })} />
            </div>
            <div className="flex min-w-32 flex-1 flex-col gap-1">
              <label className={fieldLabelClass}>To</label>
              <DateTimeField timeOnly ariaLabel="To" value={quietHours.end} onChange={(v) => updateQuietHours({ end: v })} />
            </div>
            <p className="pb-2 text-xs text-muted-foreground">{quietHours.start > quietHours.end ? "Overnight" : "Same day"}</p>
          </div>
        )}
      </SettingsSection>

      <TestNotification />
    </SettingsPage>
  );
}

/** Sends a push to all your devices after a delay, so you can lock the phone
 *  and see how long it takes to arrive (the body says when it was sent). */
function TestNotification() {
  const send = useCallback(async (delay: number) => {
    try {
      await apiPost("/push/test", { delay_secs: delay });
      toast.success(delay ? `Test notification in ${delay / 60} min, lock the phone now` : "Test notification sent");
    } catch {
      toast.error("Could not send a test notification");
    }
  }, []);
  return (
    <SettingsSection title="Test">
      <SettingsRow
        id="setting-test-notification"
        label="Test notification"
        description="Sent to all your devices. Send one later and lock the phone to see how long it takes."
      >
        <div className="flex flex-wrap gap-2">
          {[0, 60, 300].map((d) => (
            <Button key={d} variant="outline" size="sm" onClick={() => send(d)}>
              {d === 0 ? "Send now" : `In ${d / 60} min`}
            </Button>
          ))}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
