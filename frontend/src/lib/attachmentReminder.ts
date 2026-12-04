/**
 * Attachment reminder: does the text the user wrote say something is
 * attached? Checked on Send / Send later when no file is added.
 */

/**
 * Words that mention an attachment, in English, Swedish and German.
 * Matched as whole words, case-insensitively; each entry is a regular
 * expression source so a few inflections share one line.
 */
export const ATTACHMENT_WORDS: readonly string[] = [
  // English
  "attach(?:ed|es|ing|ment|ments)?",
  "enclosed",
  // Swedish
  "bifoga(?:d|de|r|s|t)?",
  "bilaga(?:n)?",
  "bilagor(?:na)?",
  // German
  "anh[aä]ng(?:e|en)?",
  "angeh[aä]ngt(?:e|en)?",
];

// \p{L} instead of \b: \b treats å, ä and ö as word breaks.
const PATTERN = new RegExp(`(?<!\\p{L})(?:${ATTACHMENT_WORDS.join("|")})(?!\\p{L})`, "iu");

/** Whether `text` mentions an attachment. */
export function mentionsAttachment(text: string): boolean {
  return PATTERN.test(text);
}

const FORWARD_MARKER = "---------- Forwarded message ----------";

/**
 * The part of a message body the user wrote: without quoted text, a
 * forwarded message, or the signature (an attachment named there is not
 * the user's).
 */
export function ownText(body: string, isHtml: boolean): string {
  if (isHtml) {
    const doc = new DOMParser().parseFromString(body, "text/html");
    doc.body
      .querySelectorAll('blockquote, [data-signature="true"], .email-signature')
      .forEach((el) => el.remove());
    // One line per top-level block, so words in separate paragraphs stay apart.
    const full = Array.from(doc.body.childNodes, (n) => n.textContent ?? "").join("\n");
    return cutAtForward(full);
  }
  const lines: string[] = [];
  for (const line of body.split("\n")) {
    // The signature delimiter ("-- ") ends the user's text.
    if (line === "-- " || line === "--") break;
    if (line.trim() === FORWARD_MARKER) break;
    if (line.trimStart().startsWith(">")) continue;
    lines.push(line);
  }
  return lines.join("\n");
}

function cutAtForward(text: string): string {
  const at = text.indexOf(FORWARD_MARKER);
  return at === -1 ? text : text.slice(0, at);
}

/** Should Send ask "you mentioned an attachment" before going ahead? */
export function needsAttachmentReminder(body: string, isHtml: boolean, attachmentCount: number): boolean {
  return attachmentCount === 0 && mentionsAttachment(ownText(body, isHtml));
}
