import { escapeHtml } from "@/lib/sanitize";

export type MailtoFields = { to: string; cc: string; bcc: string; subject: string; body: string };

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * A mailto: link (RFC 6068) as compose fields: the addresses before "?" and
 * to/cc/bcc/subject/body after it. "+" stays a plus (mailto escapes spaces as %20).
 */
export function parseMailto(href: string): MailtoFields | null {
  if (!/^mailto:/i.test(href)) return null;
  const rest = href.slice(7);
  const q = rest.indexOf("?");
  const fields: MailtoFields = { to: "", cc: "", bcc: "", subject: "", body: "" };
  const add = (key: "to" | "cc" | "bcc", value: string) => {
    const v = value.split(",").map((s) => s.trim()).filter(Boolean).join(", ");
    if (v) fields[key] = fields[key] ? `${fields[key]}, ${v}` : v;
  };
  add("to", decode(q < 0 ? rest : rest.slice(0, q)));
  if (q >= 0) {
    for (const pair of rest.slice(q + 1).split("&")) {
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      const key = decode(pair.slice(0, eq)).toLowerCase();
      const value = decode(pair.slice(eq + 1));
      if (key === "to" || key === "cc" || key === "bcc") add(key, value);
      else if (key === "subject" && !fields.subject) fields.subject = value;
      else if (key === "body" && !fields.body) fields.body = value;
    }
  }
  return fields;
}

/**
 * The mailto: link the app was opened with ("mail?mailto=mailto%3A..." from the
 * browser's protocol handler), or null. Read from the raw query, since an
 * unescaped link has its own "?" and "&".
 */
export function mailtoFromSearch(search: string): string | null {
  const m = /[?&]mailto=/.exec(search);
  if (!m) return null;
  const raw = search.slice(m.index + m[0].length);
  return /^mailto%3a/i.test(raw) ? decode(raw) : raw;
}

/** Plain text from a link's body as the editor's HTML. */
export function textToHtml(text: string): string {
  return text
    .split(/\r?\n\r?\n/)
    .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, "<br>")}</p>`)
    .join("");
}
