import type { ReactElement } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import en from "@/messages/en.json";
import sv from "@/messages/sv.json";
import { withFallback, type Messages } from "@/lib/i18n/messages";
import { resetI18nForTests } from "@/lib/i18n/runtime";
import type { Locale } from "@/lib/i18n/languages";

type Tree = Parameters<typeof withFallback>[0];

const MESSAGES: Record<Locale, Messages> = {
  en,
  sv: withFallback(en as unknown as Tree, sv as unknown as Tree) as unknown as Messages,
};

/** Switch the app's language for this test (setup.ts goes back to English after each test). */
export function setTestLocale(locale: Locale): void {
  resetI18nForTests(locale, MESSAGES[locale]);
}

/**
 * render() in a given language. Plain render() already has the provider
 * (English); use this for a Swedish rendering:
 *
 *   renderWithIntl(<NavRail />, { locale: "sv" });
 *   expect(screen.getByLabelText("Inställningar")).toBeInTheDocument();
 */
export function renderWithIntl(ui: ReactElement, { locale = "en", ...options }: RenderOptions & { locale?: Locale } = {}) {
  setTestLocale(locale);
  return render(ui, options);
}
