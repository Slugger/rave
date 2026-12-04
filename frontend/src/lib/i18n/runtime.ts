/**
 * The language in use, outside React: what I18nProvider renders with, what
 * translate() and the date/number helpers read, and how the setting is
 * changed. One store, so a change reaches React and plain functions alike.
 */
import { createTranslator, type NamespaceKeys, type NestedKeyOf } from "use-intl/core";
import {
  DEFAULT_LOCALE,
  formatTagFor,
  getStoredLanguagePref,
  LANGUAGES,
  resolveLocale,
  storeLanguagePref,
  type LanguagePref,
  type Locale,
} from "./languages";
import { cachedMessages, EN_MESSAGES, loadMessages, type Messages } from "./messages";

export interface I18nState {
  /** The setting: "auto" or a language. */
  pref: LanguagePref;
  /** The language shown. */
  locale: Locale;
  messages: Messages;
  /** False only at start-up while the chosen language's messages load. */
  ready: boolean;
}

/** What the static HTML was rendered with (and what tests use). */
export const SERVER_STATE: I18nState = { pref: "auto", locale: DEFAULT_LOCALE, messages: EN_MESSAGES, ready: true };

let state: I18nState = SERVER_STATE;
const listeners = new Set<() => void>();
let wanted = 0;

function emit(next: I18nState) {
  state = next;
  if (typeof document !== "undefined") document.documentElement.lang = next.locale;
  listeners.forEach((l) => l());
}

export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getI18nState(): I18nState {
  return state;
}

export function getServerI18nState(): I18nState {
  return SERVER_STATE;
}

/** The language shown now. */
export function getLocale(): Locale {
  return state.locale;
}

/**
 * Switch to a setting ("auto" or a language). The text changes once the
 * language's messages have loaded (at once when they already are); the
 * previous language stays until then. Also remembered on this device so the
 * next load starts in it.
 */
export async function setLanguagePref(pref: LanguagePref): Promise<void> {
  storeLanguagePref(pref);
  const locale = resolveLocale(pref);
  const ticket = ++wanted;
  const cached = cachedMessages(locale);
  if (cached) {
    emit({ pref, locale, messages: cached, ready: true });
    return;
  }
  if (state.pref !== pref) state = { ...state, pref };
  try {
    const messages = await loadMessages(locale);
    if (ticket === wanted) emit({ pref, locale, messages, ready: true });
  } catch {
    // The chunk did not load (offline after an update?): stay as we are.
    if (ticket === wanted && !state.ready) emit({ ...SERVER_STATE, pref });
  }
}

/** Start-up in the browser: the saved setting, loading its messages at once. */
function boot() {
  if (typeof window === "undefined") return;
  const pref = getStoredLanguagePref();
  const locale = resolveLocale(pref);
  if (locale === DEFAULT_LOCALE) {
    state = { ...SERVER_STATE, pref };
  } else {
    // Rendering waits for these (I18nProvider) rather than flashing English.
    state = { ...SERVER_STATE, pref, ready: false };
    void setLanguagePref(pref);
  }
  // "auto" follows the browser when its languages change.
  window.addEventListener("languagechange", () => {
    if (state.pref === "auto") void setLanguagePref("auto");
  });
}
boot();

/** Tests: start over in a language (synchronously when already loaded). */
export function resetI18nForTests(locale: Locale = DEFAULT_LOCALE, messages?: Messages): void {
  storeLanguagePref("auto");
  wanted++;
  const m = messages ?? cachedMessages(locale) ?? EN_MESSAGES;
  emit({ pref: locale, locale, messages: m, ready: true });
}

// ---------------------------------------------------------------------------
// Outside React
// ---------------------------------------------------------------------------

/**
 * A translator for plain functions (toasts from hooks, helpers in lib/). Call
 * it where the text is needed, not at module load, so it follows the language:
 *
 *   translate("mailList")("movedToTrash", { count: 2 })
 */
export function translate<NS extends NamespaceKeys<Messages, NestedKeyOf<Messages>> = never>(namespace?: NS) {
  return createTranslator<Messages, NS>({
    locale: state.locale,
    messages: state.messages,
    namespace,
    onError: () => {},
    getMessageFallback: ({ namespace: ns, key }) => [ns, key].filter(Boolean).join("."),
  });
}

/** BCP 47 tag that dates and numbers are formatted with (see lib/dateLocale.ts). */
export function formatTag(dateFormat: "browser" | "iso"): string {
  return dateFormat === "iso" ? LANGUAGES[state.locale].isoTag : formatTagFor(state.locale);
}
