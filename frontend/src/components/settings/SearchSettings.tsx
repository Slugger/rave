"use client";

import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useUiStore } from "@/stores/useUiStore";
import { ResetButton, SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";
import { useTranslations } from "@/lib/i18n";

/** Settings → Search: how messages are indexed for search. */
export function SearchSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();
  const setSettingsTab = useUiStore((s) => s.setSettingsTab);
  const t = useTranslations("settings.search");

  if (isLoading) return <SettingsLoading label={t("loading")} />;
  if (!prefs) return null;

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection title={t("index")}>
        <SettingsRow
          id="setting-search-indexing"
          label={t("indexing")}
          description={t("indexingDescription")}
        >
          <SegmentedControl
            ariaLabel={t("indexing")}
            value={prefs.deep_index ? "on" : "off"}
            options={[
              { value: "off", label: t("headersOnly") },
              { value: "on", label: t("fullText") },
            ]}
            onChange={(v) => save({ deep_index: v === "on" })}
          />
        </SettingsRow>
        <SettingsRow label={t("indexStatus")} description={t("indexStatusDescription")}>
          <button
            type="button"
            onClick={() => setSettingsTab("status")}
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("openStatus")}
          </button>
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={() => save({ deep_index: false })} />
    </SettingsPage>
  );
}
