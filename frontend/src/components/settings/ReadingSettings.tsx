"use client";

import { PanelBottom, PanelRight, Square } from "lucide-react";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useLayoutPrefs } from "@/hooks/useLayoutPrefs";
import { ResetButton, SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";

/** Mark-as-read choices: seconds, 0 = when opened, -1 = never. */
const MARK_READ_OPTIONS: { value: string; label: string }[] = [
  { value: "0", label: "On open" },
  { value: "2", label: "2s" },
  { value: "5", label: "5s" },
  { value: "10", label: "10s" },
  { value: "-1", label: "Never" },
];

/** Settings → Reading: how messages are listed and opened (all devices). */
export function ReadingSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const layout = useLayoutPrefs();

  const reset = () => {
    layout.setReadingPane("right");
    layout.setConversationView(true);
    layout.setMarkReadDelay(0);
  };

  if (isLoading) return <SettingsLoading label="Loading settings..." />;
  if (!prefs) return null;

  return (
    <SettingsPage title="Reading" description="How messages are listed and opened. Saved with your account.">
      <SettingsSection title="Message list">
        <SettingsRow id="setting-reading-pane" label="Reading pane" description="Where an opened message is shown. Phones always show it full screen.">
          <SegmentedControl
            ariaLabel="Reading pane"
            value={prefs.reading_pane ?? "right"}
            options={[
              { value: "right", label: "Right", icon: <PanelRight className="size-3.5" /> },
              { value: "bottom", label: "Bottom", icon: <PanelBottom className="size-3.5" /> },
              { value: "off", label: "Off", icon: <Square className="size-3.5" /> },
            ]}
            onChange={layout.setReadingPane}
          />
        </SettingsRow>
        <SettingsRow id="setting-conversation-view" label="Conversation view" description="Group messages of the same conversation into one row">
          <SegmentedControl
            ariaLabel="Conversation view"
            value={prefs.conversation_view === false ? "off" : "on"}
            options={[
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
            onChange={(v) => layout.setConversationView(v === "on")}
          />
        </SettingsRow>
        <SettingsRow id="setting-mark-read" label="Mark as read" description="When an opened message is marked as read. Moving on before then leaves it unread.">
          <SegmentedControl
            ariaLabel="Mark as read"
            value={String(prefs.mark_read_delay ?? 0)}
            options={MARK_READ_OPTIONS}
            onChange={(v) => layout.setMarkReadDelay(Number(v))}
          />
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
