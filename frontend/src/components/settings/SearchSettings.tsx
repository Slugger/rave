"use client";

import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { useUiStore } from "@/stores/useUiStore";
import { ResetButton, SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";

/** Settings → Search: how messages are indexed for search. */
export function SearchSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();
  const setSettingsTab = useUiStore((s) => s.setSettingsTab);

  if (isLoading) return <SettingsLoading label="Loading settings..." />;
  if (!prefs) return null;

  return (
    <SettingsPage title="Search" description="How messages are indexed for search on the server.">
      <SettingsSection title="Index">
        <SettingsRow
          id="setting-search-indexing"
          label="Search indexing"
          description="Full text downloads message bodies in the background so their text can be found (uses more bandwidth and disk)."
        >
          <SegmentedControl
            ariaLabel="Search indexing"
            value={prefs.deep_index ? "on" : "off"}
            options={[
              { value: "off", label: "Headers only" },
              { value: "on", label: "Full text" },
            ]}
            onChange={(v) => save({ deep_index: v === "on" })}
          />
        </SettingsRow>
        <SettingsRow label="Index status" description="Size of the search index, and rebuilding it, are under Account › Status.">
          <button
            type="button"
            onClick={() => setSettingsTab("status")}
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Open Status
          </button>
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={() => save({ deep_index: false })} />
    </SettingsPage>
  );
}
