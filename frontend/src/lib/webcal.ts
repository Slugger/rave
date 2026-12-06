/**
 * webcal: links ("subscribe to this calendar"): opened in Rave's own
 * subscription dialog instead of handed to another app. A link in a mail is
 * caught on click (EmailRenderer); the installed app is also the system's
 * webcal: handler (protocol_handlers in the manifest: `mail?webcal=%s`).
 */

/** Whether a link is a webcal:// or webcals:// link. */
export function isWebcalHref(href: string | null | undefined): boolean {
  return !!href && /^\s*webcals?:\/\//i.test(href);
}

/** The webcal link the page was opened with (`?webcal=webcal%3A...`), or null. */
export function webcalFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get("webcal");
  if (!raw) return null;
  return isWebcalHref(raw) || /^https:\/\//i.test(raw) ? raw.trim() : null;
}

/** `search` without its webcal parameter (to put back in the address bar). */
export function withoutWebcal(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("webcal");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
