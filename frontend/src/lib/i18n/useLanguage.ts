"use client";

import { useSyncExternalStore } from "react";
import { getI18nState, getServerI18nState, subscribeI18n, type I18nState } from "./runtime";

/** The language setting and the language shown, re-rendering on a change. */
export function useLanguage(): Pick<I18nState, "pref" | "locale"> {
  const { pref, locale } = useSyncExternalStore(subscribeI18n, getI18nState, getServerI18nState);
  return { pref, locale };
}

/** The whole state (I18nProvider). */
export function useI18nState(): I18nState {
  return useSyncExternalStore(subscribeI18n, getI18nState, getServerI18nState);
}
