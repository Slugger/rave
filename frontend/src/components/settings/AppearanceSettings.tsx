"use client";

import { useCallback, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { getDateFormat, setDateFormat, type DateFormat } from "@/lib/dateLocale";
import { applyPalette } from "@/lib/palette";
import { runThemeSpreadTransition } from "@/lib/motion/theme-spread";
import type { AnimationMode } from "@/lib/motion/config";
import { useUiStore, type ThemeMode } from "@/stores/useUiStore";
import { PalettePicker } from "./PalettePicker";
import { ResetButton, SegmentedControl, SettingsBlock, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";

/** Settings → Appearance: theme, colours, density, motion and dates. */
export function AppearanceSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();
  const setDensity = useUiStore((s) => s.setDensity);
  const setTheme = useUiStore((s) => s.setTheme);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const [dateFormat, setDateFormatState] = useState<DateFormat>(() => getDateFormat());

  const changeTheme = useCallback(
    (theme: ThemeMode) => {
      runThemeSpreadTransition({
        mode: effectiveAnimationMode,
        trigger: "explicit",
        applyTheme: () => setTheme(theme),
        nextTheme: theme,
      });
      save({ theme });
    },
    [effectiveAnimationMode, setTheme, save],
  );

  const changeDensity = (density: "compact" | "comfortable") => {
    setDensity(density);
    save({ density });
  };

  // Saved with the account, so every device follows; then everything is
  // redrawn, as dates are formatted when they are drawn.
  const changeDateFormat = (v: DateFormat) => {
    setDateFormatState(v);
    save({ date_format: v }, () => {
      setDateFormat(v);
      window.location.reload();
    });
  };

  const reset = () => {
    setDensity("comfortable");
    setTheme("system");
    applyPalette({ palette: "rave", accent: prefs?.custom_accent ?? "#d9772b", tint: "warm" });
    const dateChanges = dateFormat !== "browser";
    save(
      { density: "comfortable", theme: "system", language: "en", animation_mode: null, palette: "rave", date_format: "browser" },
      dateChanges
        ? () => {
            setDateFormat("browser");
            window.location.reload();
          }
        : undefined,
    );
  };

  if (isLoading) return <SettingsLoading label="Loading settings..." />;
  if (!prefs) return null;

  return (
    <SettingsPage title="Appearance" description="How Rave looks. Saved with your account, so all your devices follow.">
      <SettingsSection title="Theme and colours">
        <SettingsRow id="setting-theme" label="Theme" description="Light, dark, or match your system">
          <SegmentedControl
            ariaLabel="Theme"
            value={prefs.theme}
            options={[
              { value: "light", label: "Light", icon: <Sun className="size-3.5" /> },
              { value: "dark", label: "Dark", icon: <Moon className="size-3.5" /> },
              { value: "system", label: "System", icon: <Monitor className="size-3.5" /> },
            ]}
            onChange={changeTheme}
          />
        </SettingsRow>
        <SettingsBlock id="setting-palette" label="Colours" description="A palette with a light and a dark variant">
          <PalettePicker prefs={prefs} />
        </SettingsBlock>
      </SettingsSection>

      <SettingsSection title="Layout and motion">
        <SettingsRow id="setting-density" label="Density" description="Spacing of the message list">
          <SegmentedControl
            ariaLabel="Density"
            value={prefs.density}
            options={[
              { value: "compact", label: "Compact" },
              { value: "comfortable", label: "Comfortable" },
            ]}
            onChange={changeDensity}
          />
        </SettingsRow>
        <SettingsRow id="setting-animations" label="Animations" description="How much motion the interface uses">
          <SegmentedControl<AnimationMode>
            ariaLabel="Animations"
            value={prefs.animation_mode ?? "medium"}
            options={[
              { value: "rich", label: "Rich" },
              { value: "medium", label: "Medium" },
              { value: "subtle", label: "Subtle" },
              { value: "off", label: "Off" },
            ]}
            onChange={(animation_mode) => save({ animation_mode })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Dates">
        <SettingsRow id="setting-date-format" label="Date format" description="How dates and times are written">
          <SegmentedControl
            ariaLabel="Date format"
            value={dateFormat}
            options={[
              { value: "browser", label: "Browser" },
              { value: "iso", label: "ISO 2026-12-03 14:00" },
            ]}
            onChange={changeDateFormat}
          />
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
