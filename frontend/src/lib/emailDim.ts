/**
 * How bright a light message is shown in the dark theme when it is dimmed
 * (Settings → Reading → Light mail in the dark theme: Dim). Per device, since
 * screens differ: kept in localStorage, with an event so an open message
 * follows the slider at once.
 */
import { useSyncExternalStore } from "react";

export const DEFAULT_EMAIL_DIM = 0.85;
export const MIN_EMAIL_DIM = 0.6;
export const MAX_EMAIL_DIM = 1;
const KEY = "rave.emailDim";
const EVENT = "rave-email-dim";

function clamp(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_EMAIL_DIM;
  return Math.min(MAX_EMAIL_DIM, Math.max(MIN_EMAIL_DIM, Math.round(v * 100) / 100));
}

export function getEmailDim(): number {
  try {
    const raw = localStorage.getItem(KEY);
    return raw == null ? DEFAULT_EMAIL_DIM : clamp(parseFloat(raw));
  } catch {
    return DEFAULT_EMAIL_DIM;
  }
}

export function setEmailDim(v: number): void {
  try {
    localStorage.setItem(KEY, String(clamp(v)));
  } catch {
    // not kept on this device; the default applies
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The dim level on this device (0.6–1), following changes made anywhere in the app. */
export function useEmailDim(): number {
  return useSyncExternalStore(subscribe, getEmailDim, () => DEFAULT_EMAIL_DIM);
}
