/**
 * A recipient pasted from a link ("mailto:anna@example.com?subject=Hi", or
 * "Anna <mailto:anna@example.com>") as the plain address. The server does the
 * same, so a queued send never carries "mailto:".
 */
export function cleanRecipient(raw: string): string {
  const strip = (s: string): string => {
    const t = s.trim();
    if (!/^mailto:/i.test(t)) return t;
    const address = t.slice(7).split("?")[0].trim();
    try {
      return decodeURIComponent(address);
    } catch {
      return address;
    }
  };
  const t = raw.trim();
  const open = t.indexOf("<");
  if (open >= 0 && t.endsWith(">")) return `${t.slice(0, open)}<${strip(t.slice(open + 1, -1))}>`;
  return strip(t);
}
