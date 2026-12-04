/**
 * Translations (use-intl). Components:
 *
 *   const t = useTranslations("mailList");
 *   t("empty");                        // "No messages"
 *   t("selected", { count: 3 });       // ICU plural
 *
 * Outside React: translate("mailList")("empty"). Dates and sizes: ./format.
 * See docs/translating.md.
 */
export { useTranslations, useLocale } from "use-intl";
export { translate, getLocale, setLanguagePref } from "./runtime";
export { useLanguage } from "./useLanguage";
export type { Locale, LanguagePref } from "./languages";
