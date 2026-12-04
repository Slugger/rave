import type en from "@/messages/en.json";
import type { Locale } from "@/lib/i18n/languages";

// Typed message keys: t("misspelt") or a key missing from en.json fails tsc.
declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof en;
  }
}
