"use client";

import { Keyboard, PanelBottom, PanelRight, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiStore } from "@/stores/useUiStore";
import { useDisplayPreferences, useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { Switch } from "@/components/ui/switch";
import { useLayoutPrefs } from "@/hooks/useLayoutPrefs";
import { useTranslations } from "@/lib/i18n";
import { ResetButton, SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";

/** Mark-as-read choices: seconds, 0 = when opened, -1 = never. */
const MARK_READ_SECONDS = [2, 5, 10];

/** Settings → Reading: how messages are listed and opened (all devices). */
export function ReadingSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const layout = useLayoutPrefs();
  const updatePrefs = useUpdateDisplayPreferences();
  const t = useTranslations("settings.reading");
  const tt = useTranslations("time");
  const tc = useTranslations("common");
  const markReadOptions = [
    { value: "0", label: t("markReadOnOpen") },
    ...MARK_READ_SECONDS.map((s) => ({ value: String(s), label: t("seconds", { count: s }) })),
    { value: "-1", label: tt("never") },
  ];

  const reset = () => {
    layout.setReadingPane("right");
    layout.setConversationView(true);
    layout.setMarkReadDelay(0);
    if (prefs?.archive_by_year === false) updatePrefs.mutate({ archive_by_year: true });
    if (prefs?.darken_light_emails === true) updatePrefs.mutate({ darken_light_emails: false });
  };

  if (isLoading) return <SettingsLoading label={t("loading")} />;
  if (!prefs) return null;

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection title={t("messageList")}>
        <SettingsRow id="setting-reading-pane" label={t("readingPane")} description={t("readingPaneDescription")}>
          <SegmentedControl
            ariaLabel={t("readingPane")}
            value={prefs.reading_pane ?? "right"}
            options={[
              { value: "right", label: t("paneRight"), icon: <PanelRight className="size-3.5" /> },
              { value: "bottom", label: t("paneBottom"), icon: <PanelBottom className="size-3.5" /> },
              { value: "off", label: t("paneOff"), icon: <Square className="size-3.5" /> },
            ]}
            onChange={layout.setReadingPane}
          />
        </SettingsRow>
        <SettingsRow id="setting-conversation-view" label={t("conversationView")} description={t("conversationViewDescription")}>
          <SegmentedControl
            ariaLabel={t("conversationView")}
            value={prefs.conversation_view === false ? "off" : "on"}
            options={[
              { value: "on", label: tc("on") },
              { value: "off", label: tc("off") },
            ]}
            onChange={(v) => layout.setConversationView(v === "on")}
          />
        </SettingsRow>
        <SettingsRow id="setting-archive-by-year" label={t("archiveByYear")} description={t("archiveByYearDescription")}>
          <Switch
            aria-label={t("archiveByYear")}
            checked={prefs.archive_by_year !== false}
            onChange={(on) => updatePrefs.mutate({ archive_by_year: on })}
          />
        </SettingsRow>
        <SettingsRow id="setting-darken-light-emails" label={t("darkenLightEmails")} description={t("darkenLightEmailsDescription")}>
          <Switch
            aria-label={t("darkenLightEmails")}
            checked={prefs.darken_light_emails === true}
            onChange={(on) => updatePrefs.mutate({ darken_light_emails: on })}
          />
        </SettingsRow>
        <SettingsRow id="setting-mark-read" label={t("markRead")} description={t("markReadDescription")}>
          <SegmentedControl
            ariaLabel={t("markRead")}
            value={String(prefs.mark_read_delay ?? 0)}
            options={markReadOptions}
            onChange={(v) => layout.setMarkReadDelay(Number(v))}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title={t("keyboard")}>
        <SettingsRow id="setting-shortcuts" label={t("shortcuts")} description={t("shortcutsDescription")}>
          <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setShortcutsOpen(true)}>
            <Keyboard className="size-4" /> {tc("show")}
          </Button>
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
