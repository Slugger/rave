"use client";

import { useDisplayPreferences, parseMobileNavTabs } from "@/hooks/useDisplayPreferences";
import {
  DEFAULT_SWIPE_LEFT,
  DEFAULT_SWIPE_RIGHT,
  parseSwipeAction,
  SWIPE_ACTION_LABELS,
  SWIPE_ACTIONS,
  DEFAULT_READER_SWIPE_LEFT,
  DEFAULT_READER_SWIPE_RIGHT,
  parseReaderSwipeAction,
  READER_SWIPE_ACTION_LABELS,
  READER_SWIPE_ACTIONS,
} from "@/lib/swipe";
import { CheckRow, ResetButton, SettingsBlock, SettingsLoading, SettingsPage, SettingsRow, SettingsSection, selectClass } from "./SettingsUi";
import { useSavePrefs, type PrefsPatch } from "./useSavePrefs";

const OPTIONAL_TABS = [
  { id: "calendar", label: "Calendar" },
  { id: "contacts", label: "Contacts" },
  { id: "search", label: "Search" },
] as const;

/** Settings → Mobile: swipes and the bottom navigation on phones. */
export function MobileSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();

  if (isLoading) return <SettingsLoading label="Loading settings..." />;
  if (!prefs) return null;

  const options = (actions: readonly string[], labels: Record<string, string>) =>
    actions.map((a) => ({ value: a, label: labels[a] }));
  const listOptions = options(SWIPE_ACTIONS, SWIPE_ACTION_LABELS);
  const readerOptions = options(READER_SWIPE_ACTIONS, READER_SWIPE_ACTION_LABELS);

  const enabledTabs = parseMobileNavTabs(prefs.mobile_nav_tabs);
  const composeInTabs = (prefs.mobile_compose ?? "fab") === "tab";
  // At most 3 optional tabs; compose counts when it is one.
  const optionalCount = enabledTabs.filter((t) => t !== "compose").length + (composeInTabs ? 1 : 0);
  const atMax = optionalCount >= 3;

  const toggleTab = (tab: string) => {
    const next = enabledTabs.includes(tab) ? enabledTabs.filter((t) => t !== tab) : [...enabledTabs, tab];
    save({ mobile_nav_tabs: JSON.stringify(next) });
  };

  const select = (key: keyof PrefsPatch, value: string, opts: { value: string; label: string }[], label: string) => (
    <select aria-label={label} value={value} onChange={(e) => save({ [key]: e.target.value })} className={selectClass}>
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );

  const reset = () =>
    save({
      swipe_right: DEFAULT_SWIPE_RIGHT,
      swipe_left: DEFAULT_SWIPE_LEFT,
      reader_swipe_right: DEFAULT_READER_SWIPE_RIGHT,
      reader_swipe_left: DEFAULT_READER_SWIPE_LEFT,
      mobile_nav_tabs: null,
      mobile_compose: null,
    });

  return (
    <SettingsPage title="Mobile" description="Phones and other small touch screens. Saved with your account.">
      <SettingsSection
        id="setting-swipe-list"
        title="Swipe actions"
        description="Swiping a message in the list. Archive deletes instead when the account has no archive folder."
      >
        <SettingsRow label="Swipe right">
          {select("swipe_right", parseSwipeAction(prefs.swipe_right, DEFAULT_SWIPE_RIGHT), listOptions, "Swipe right")}
        </SettingsRow>
        <SettingsRow label="Swipe left">
          {select("swipe_left", parseSwipeAction(prefs.swipe_left, DEFAULT_SWIPE_LEFT), listOptions, "Swipe left")}
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        id="setting-swipe-reader"
        title="Swipe in an open message"
        description="Previous and next follow the order of the list the message was opened from."
      >
        <SettingsRow label="Swipe right">
          {select(
            "reader_swipe_right",
            parseReaderSwipeAction(prefs.reader_swipe_right, DEFAULT_READER_SWIPE_RIGHT),
            readerOptions,
            "Swipe right in an open message",
          )}
        </SettingsRow>
        <SettingsRow label="Swipe left">
          {select(
            "reader_swipe_left",
            parseReaderSwipeAction(prefs.reader_swipe_left, DEFAULT_READER_SWIPE_LEFT),
            readerOptions,
            "Swipe left in an open message",
          )}
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Bottom navigation" description="The tab bar on small screens.">
        <SettingsBlock id="setting-mobile-nav" label="Tabs" description="Mail is always first. Choose up to 3 more.">
          <div className="divide-y divide-border">
            {OPTIONAL_TABS.map((tab) => {
              const checked = enabledTabs.includes(tab.id);
              return (
                <CheckRow key={tab.id} checked={checked} disabled={!checked && atMax} onChange={() => toggleTab(tab.id)}>
                  {tab.label}
                </CheckRow>
              );
            })}
            <div id="setting-mobile-compose" className="scroll-mt-6">
              <CheckRow
                checked={composeInTabs}
                disabled={!composeInTabs && atMax}
                onChange={() => save({ mobile_compose: composeInTabs ? "fab" : "tab" })}
                hint="Replaces the floating button"
              >
                Compose
              </CheckRow>
            </div>
          </div>
        </SettingsBlock>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
