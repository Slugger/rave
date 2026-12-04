"use client";

import { IntlProvider } from "use-intl";
import { useI18nState } from "@/lib/i18n/useLanguage";

const TIME_ZONE = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;

/**
 * Gives the app its texts in the language shown (lib/i18n/runtime.ts). The
 * static HTML and hydration are English; after that, at start-up, nothing is
 * drawn until a non-English language's messages have loaded (a few ms, the
 * chunk was requested when the page's script started), so English does not
 * flash. A later change of language swaps the texts in place.
 */
export function I18nProvider({ children }: { children: React.ReactNode }) {
  const { locale, messages, ready } = useI18nState();
  if (!ready) return null;
  return (
    <IntlProvider
      locale={locale}
      messages={messages}
      timeZone={TIME_ZONE}
      onError={(error) => {
        if (process.env.NODE_ENV !== "production") console.warn(error.message);
      }}
      getMessageFallback={({ namespace, key }) => [namespace, key].filter(Boolean).join(".")}
    >
      {children}
    </IntlProvider>
  );
}
