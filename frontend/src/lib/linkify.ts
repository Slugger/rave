/**
 * Links in a plain-text body: http(s) URLs, www. addresses (as https) and
 * email addresses (as mailto:). The result is a list of text and link pieces
 * that React renders as text nodes and <a> elements, so nothing is ever parsed
 * as HTML.
 *
 * Linear time: the body is split into words (runs without whitespace, < > or
 * "), and each word is scanned with indexOf and character tests; no pattern
 * backtracks over the body. Bodies longer than [MAX_LINKIFY_CHARS] are only
 * linked up to there, words longer than [MAX_WORD] are left as text, and at
 * most [MAX_LINKS] links are made.
 */

export type LinkPiece =
  | { kind: "text"; text: string }
  | { kind: "url"; text: string; href: string }
  | { kind: "email"; text: string; href: string };

export const MAX_LINKIFY_CHARS = 200_000;
export const MAX_WORD = 4096;
export const MAX_LINKS = 5000;

/** Punctuation that ends a sentence rather than a link. */
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "'", '"', "*", "’", "”", "»", "›"]);
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const isWordChar = (c: string) => /[\p{L}\p{N}_]/u.test(c);
/** Characters of an address's local part (no quotes: they wrap addresses in prose). */
const isLocalChar = (c: string) => /[\p{L}\p{N}._%+-]/u.test(c);
const isDomainChar = (c: string) => /[\p{L}\p{N}.-]/u.test(c);

/** The URL without sentence punctuation after it, and without a closing bracket it did not open. */
export function trimUrl(url: string): string {
  // Brackets counted once; stripping one from the end updates the count.
  const counts: Record<string, number> = { "(": 0, ")": 0, "[": 0, "]": 0, "{": 0, "}": 0 };
  for (const c of url) if (c in counts) counts[c]++;
  let end = url.length;
  while (end > 0) {
    const c = url[end - 1];
    const opener = CLOSERS[c];
    if (TRAILING.has(c) || (opener && counts[c] > counts[opener])) {
      if (opener) counts[c]--;
      end--;
      continue;
    }
    break;
  }
  return url.slice(0, end);
}

/** An http(s) link for the text, or null when it is not one (no host, other scheme). */
function urlHref(text: string): string | null {
  const full = /^www\./i.test(text) ? `https://${text}` : text;
  let parsed: URL;
  try {
    parsed = new URL(full);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // A host, not "www." alone.
  const host = parsed.hostname;
  if (!host || host === "www" || host.endsWith(".")) return null;
  return parsed.href;
}

const MARKERS = ["https://", "http://", "www."];

/** Where the next URL starts in the word at or after `from` (-1: none). */
function nextUrlStart(lower: string, from: number): number {
  let best = -1;
  for (const marker of MARKERS) {
    let i = lower.indexOf(marker, from);
    // Only at the start of the word or after a non-word character ("awww.x" is not a link).
    while (i > 0 && isWordChar(lower[i - 1])) i = lower.indexOf(marker, i + 1);
    if (i >= 0 && (best < 0 || i < best)) best = i;
  }
  return best;
}

/** Candidates in one word that turn out not to be links before the rest of it stays text. */
const MAX_MISSES = 4;

/** Email addresses in a piece of a word, pushed as pieces. */
function pushEmails(part: string, out: LinkPiece[], budget: { links: number }) {
  let textStart = 0;
  let searchFrom = 0;
  for (;;) {
    const at = part.indexOf("@", searchFrom);
    if (at < 0 || budget.links <= 0) break;
    let start = at;
    while (start > textStart && isLocalChar(part[start - 1])) start--;
    while (start < at && part[start] === ".") start++;
    let end = at + 1;
    while (end < part.length && isDomainChar(part[end])) end++;
    while (end > at + 1 && (part[end - 1] === "." || part[end - 1] === "-")) end--;
    const local = part.slice(start, at);
    const domain = part.slice(at + 1, end);
    const labels = domain.split(".");
    const tld = labels[labels.length - 1];
    const ok =
      local.length > 0 &&
      local.length <= 64 &&
      labels.length >= 2 &&
      labels.every((l) => l.length > 0 && !l.startsWith("-") && !l.endsWith("-")) &&
      /^\p{L}{2,}$/u.test(tld) &&
      // Not part of a longer token ("a@b.com@c").
      part[end] !== "@";
    if (ok) {
      if (start > textStart) out.push({ kind: "text", text: part.slice(textStart, start) });
      const address = part.slice(start, end);
      out.push({ kind: "email", text: address, href: `mailto:${address}` });
      budget.links--;
      textStart = end;
      searchFrom = end;
    } else {
      searchFrom = at + 1;
    }
  }
  if (textStart < part.length) out.push({ kind: "text", text: part.slice(textStart) });
}

/** The links in one word (no whitespace, < > or " in it). */
function linkWord(word: string, out: LinkPiece[], budget: { links: number }) {
  if (word.length > MAX_WORD || budget.links <= 0 || (!word.includes(".") && !word.includes("@"))) {
    out.push({ kind: "text", text: word });
    return;
  }
  const lower = word.toLowerCase();
  let pos = 0;
  let misses = 0;
  while (pos < word.length && budget.links > 0) {
    const start = nextUrlStart(lower, pos);
    if (start < 0) break;
    const candidate = trimUrl(word.slice(start));
    const href = candidate ? urlHref(candidate) : null;
    if (!href) {
      // Not a link here: the rest of the word is text after a few such tries.
      if (++misses >= MAX_MISSES) {
        out.push({ kind: "text", text: word.slice(pos) });
        return;
      }
      pushEmails(word.slice(pos, start + 1), out, budget);
      pos = start + 1;
      continue;
    }
    if (start > pos) pushEmails(word.slice(pos, start), out, budget);
    out.push({ kind: "url", text: candidate, href });
    budget.links--;
    pos = start + candidate.length;
  }
  if (pos < word.length) pushEmails(word.slice(pos), out, budget);
}

/** Joins neighbouring text pieces. */
function merge(pieces: LinkPiece[]): LinkPiece[] {
  const out: LinkPiece[] = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (p.kind === "text" && last?.kind === "text") last.text += p.text;
    else if (p.text) out.push(p.kind === "text" ? { ...p } : p);
  }
  return out;
}

/** The text as text and link pieces (joined, they give the text back unchanged). */
export function linkify(text: string): LinkPiece[] {
  let head = text;
  if (text.length > MAX_LINKIFY_CHARS) {
    // Cut at whitespace, so the last word linked is a whole one.
    const cut = text.slice(0, MAX_LINKIFY_CHARS);
    const ws = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"), cut.lastIndexOf("\t"));
    head = ws > 0 ? cut.slice(0, ws) : "";
  }
  const out: LinkPiece[] = [];
  const budget = { links: MAX_LINKS };
  const words = /[^\s<>"]+/g;
  let last = 0;
  for (let m = words.exec(head); m; m = words.exec(head)) {
    if (m.index > last) out.push({ kind: "text", text: head.slice(last, m.index) });
    linkWord(m[0], out, budget);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return merge(out);
}
