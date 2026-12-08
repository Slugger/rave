"use client";

import { useCallback, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useDisplayPreferences, type ReadingPaneButtons } from "@/hooks/useDisplayPreferences";
import { getDateFormat, setDateFormat, type DateFormat } from "@/lib/dateLocale";
import { applyPalette } from "@/lib/palette";
import { runThemeSpreadTransition } from "@/lib/motion/theme-spread";
import type { AnimationMode } from "@/lib/motion/config";
import { useUiStore, type ThemeMode } from "@/stores/useUiStore";
import { setLanguagePref, useLanguage, useTranslations, type LanguagePref } from "@/lib/i18n";
import { detectLocale, isLanguagePref, LANGUAGES, LOCALES } from "@/lib/i18n/languages";
import { PalettePicker } from "./PalettePicker";
import { ResetButton, SegmentedControl, SettingsBlock, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";

/** Settings → Appearance: theme, colours, density, motion, language and dates. */
export function AppearanceSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();
  const setDensity = useUiStore((s) => s.setDensity);
  const setTheme = useUiStore((s) => s.setTheme);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const [dateFormat, setDateFormatState] = useState<DateFormat>(() => getDateFormat());
  const t = useTranslations("settings.appearance");
  const tl = useTranslations("language");
  const tp = useTranslations("settings.panel");
  const { pref: shownPref } = useLanguage();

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

  // Shown at once (the texts swap in place), then saved with the account.
  const changeLanguage = (language: LanguagePref) => {
    void setLanguagePref(language);
    save({ language });
  };

  const reset = () => {
    setDensity("comfortable");
    setTheme("system");
    applyPalette({ palette: "rave", accent: prefs?.custom_accent ?? "#d9772b", tint: "warm" });
    const dateChanges = dateFormat !== "browser";
    void setLanguagePref("auto");
    save(
      { density: "comfortable", theme: "system", language: "auto", animation_mode: null, palette: "rave", date_format: "browser", reading_pane_buttons: "auto" },
      dateChanges
        ? () => {
            setDateFormat("browser");
            window.location.reload();
          }
        : undefined,
    );
  };

  if (isLoading) return <SettingsLoading label={tp("loading")} />;
  if (!prefs) return null;

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection title={t("themeSection")}>
        <SettingsRow id="setting-theme" label={t("theme")} description={t("themeDescription")}>
          <SegmentedControl
            ariaLabel={t("theme")}
            value={prefs.theme}
            options={[
              { value: "light", label: t("themeLight"), icon: <Sun className="size-3.5" /> },
              { value: "dark", label: t("themeDark"), icon: <Moon className="size-3.5" /> },
              { value: "system", label: t("themeSystem"), icon: <Monitor className="size-3.5" /> },
            ]}
            onChange={changeTheme}
          />
        </SettingsRow>
        <SettingsBlock id="setting-palette" label={t("colours")} description={t("coloursDescription")}>
          <PalettePicker prefs={prefs} />
        </SettingsBlock>
      </SettingsSection>

      <SettingsSection title={t("layoutSection")}>
        <SettingsRow id="setting-density" label={t("density")} description={t("densityDescription")}>
          <SegmentedControl
            ariaLabel={t("density")}
            value={prefs.density}
            options={[
              { value: "compact", label: t("densityCompact") },
              { value: "comfortable", label: t("densityComfortable") },
            ]}
            onChange={changeDensity}
          />
        </SettingsRow>
        <SettingsRow id="setting-reading-buttons" label={t("readingButtons")} description={t("readingButtonsDescription")}>
          <SegmentedControl<ReadingPaneButtons>
            ariaLabel={t("readingButtons")}
            value={prefs.reading_pane_buttons ?? "auto"}
            options={[
              { value: "auto", label: t("readingButtonsAuto") },
              { value: "text", label: t("readingButtonsText") },
              { value: "icons", label: t("readingButtonsIcons") },
            ]}
            onChange={(reading_pane_buttons) => save({ reading_pane_buttons })}
          />
        </SettingsRow>
        <SettingsRow id="setting-animations" label={t("animations")} description={t("animationsDescription")}>
          <SegmentedControl<AnimationMode>
            ariaLabel={t("animations")}
            value={prefs.animation_mode ?? "medium"}
            options={[
              { value: "rich", label: t("animationsRich") },
              { value: "medium", label: t("animationsMedium") },
              { value: "subtle", label: t("animationsSubtle") },
              { value: "off", label: t("animationsOff") },
            ]}
            onChange={(animation_mode) => save({ animation_mode })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title={t("languageSection")}>
        <SettingsRow id="setting-language" label={t("language")} description={t("languageDescription")}>
          <SegmentedControl<LanguagePref>
            ariaLabel={t("language")}
            value={isLanguagePref(prefs.language) ? prefs.language : shownPref}
            options={[
              { value: "auto", label: tl("autoDetected", { language: LANGUAGES[detectLocale()].name }) },
              ...LOCALES.map((code) => ({ value: code, label: LANGUAGES[code].name })),
            ]}
            onChange={changeLanguage}
          />
        </SettingsRow>
        <SettingsRow id="setting-date-format" label={t("dateFormat")} description={t("dateFormatDescription")}>
          <SegmentedControl
            ariaLabel={t("dateFormat")}
            value={dateFormat}
            options={[
              { value: "browser", label: t("dateFormatBrowser") },
              { value: "iso", label: t("dateFormatIso") },
            ]}
            onChange={changeDateFormat}
          />
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
