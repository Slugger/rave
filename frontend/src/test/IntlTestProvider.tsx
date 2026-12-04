import type { ComponentType, ReactNode } from "react";
import { I18nProvider } from "@/components/I18nProvider";

/**
 * The app's I18nProvider, wrapped around a test's own wrapper (if any).
 * setup.ts makes every render/renderHook use it, so components that call
 * useTranslations work in tests without changes; the language is English
 * unless a test switches it (renderWithIntl in test/intl.tsx).
 */
export function withIntl(Inner?: ComponentType<{ children: ReactNode }>) {
  return function IntlTestWrapper({ children }: { children: ReactNode }) {
    return <I18nProvider>{Inner ? <Inner>{children}</Inner> : children}</I18nProvider>;
  };
}
