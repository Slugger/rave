/**
 * Attachment reminder: does the text the user wrote say something is
 * attached? Checked on Send / Send later when no file is added.
 */
import { translate } from "@/lib/i18n";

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

const ENGLISH_FORWARD_MARKER = "---------- Forwarded message ----------";

/**
 * The line that starts a forwarded message: in the language shown (the forward
 * is built in it) and in English (a draft begun before a change of language).
 */
function forwardMarkers(): string[] {
  const local = translate("reader.quote")("forwardedMessage");
  return local === ENGLISH_FORWARD_MARKER ? [local] : [local, ENGLISH_FORWARD_MARKER];
}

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
  const markers = forwardMarkers();
  const lines: string[] = [];
  for (const line of body.split("\n")) {
    // The signature delimiter ("-- ") ends the user's text.
    if (line === "-- " || line === "--") break;
    if (markers.includes(line.trim())) break;
    if (line.trimStart().startsWith(">")) continue;
    lines.push(line);
  }
  return lines.join("\n");
}

function cutAtForward(text: string): string {
  const at = Math.min(...forwardMarkers().map((m) => text.indexOf(m)).filter((i) => i !== -1));
  return Number.isFinite(at) ? text.slice(0, at) : text;
}

/** Should Send ask "you mentioned an attachment" before going ahead? */
export function needsAttachmentReminder(body: string, isHtml: boolean, attachmentCount: number): boolean {
  return attachmentCount === 0 && mentionsAttachment(ownText(body, isHtml));
}
