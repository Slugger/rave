/**
 * A link from a calendar event (an imported .ics file, an invitation, Google)
 * as it may be used as an `href`: http(s) only, or also `tel:` for dial-in
 * numbers. Anything else (`javascript:`, `data:` ...) gives null. The server
 * checks the same; this covers rows stored before it did.
 */
export function safeLink(url: string | null | undefined, { tel = false }: { tel?: boolean } = {}): string | null {
  const u = url?.trim();
  if (!u) return null;
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.hostname ? u : null;
  if (tel && parsed.protocol === "tel:") return u;
  return null;
}
