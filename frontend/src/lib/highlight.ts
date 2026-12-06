/**
 * Search-term highlights: `[start, end)` ranges (UTF-16 code units, as the
 * server sends them) over a plain-text string. Untrusted input on both sides:
 * ranges are clamped, sorted and merged here, and the text is only ever cut
 * into strings (rendered as React text, never as HTML).
 */
export type HighlightRange = readonly [number, number];

/** One piece of the text, marked when it is a search term. */
export interface HighlightPart {
  text: string;
  hit: boolean;
}

/** Valid ranges within `length`: whole numbers, sorted, overlaps merged. */
export function normalizeRanges(
  ranges: readonly HighlightRange[] | null | undefined,
  length: number,
): [number, number][] {
  if (!ranges || ranges.length === 0 || length <= 0) return [];
  const clean = ranges
    .filter((r) => Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]))
    .map(([s, e]): [number, number] => [
      Math.max(0, Math.min(length, Math.floor(s))),
      Math.max(0, Math.min(length, Math.floor(e))),
    ])
    .filter(([s, e]) => s < e)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const r of clean) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

/** `text` cut into plain and marked parts. */
export function splitHighlights(
  text: string,
  ranges: readonly HighlightRange[] | null | undefined,
): HighlightPart[] {
  const parts: HighlightPart[] = [];
  let at = 0;
  for (const [s, e] of normalizeRanges(ranges, text.length)) {
    if (s > at) parts.push({ text: text.slice(at, s), hit: false });
    parts.push({ text: text.slice(s, e), hit: true });
    at = e;
  }
  if (at < text.length || parts.length === 0) parts.push({ text: text.slice(at), hit: false });
  return parts;
}

// ---------------------------------------------------------------------------
// The search terms in an opened message
// ---------------------------------------------------------------------------

/** A letter or digit, as the search index splits words. */
const WORD_CHAR = "[\\p{Alphabetic}\\p{N}]";
const NON_WORD = "[^\\p{Alphabetic}\\p{N}]+";

/** Operators that filter without naming words in the text. */
const NON_TEXT_OPERATORS = new Set([
  "from", "to", "cc", "bcc", "subject", "filename", "in", "folder", "tag", "label", "date", "after",
  "before", "older", "newer", "has", "is", "larger", "smaller", "size", "list", "deliveredto",
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Lowercased words of `s`, split as the index splits them. */
function words(s: string): string[] {
  return (s.toLowerCase().match(new RegExp(`${WORD_CHAR}+`, "gu")) ?? []);
}

/** Query words as typed, quotes taken off (`quoted` remembered). */
function queryWords(query: string): Array<{ raw: string; quoted: boolean }> {
  const out: Array<{ raw: string; quoted: boolean }> = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (/\s/.test(ch)) {
      if (current) out.push({ raw: current, quoted });
      current = "";
      quoted = false;
    } else if (ch === '"') {
      quoted = true;
      const end = query.indexOf('"', i + 1);
      current += end < 0 ? query.slice(i + 1) : query.slice(i + 1, end);
      i = end < 0 ? query.length : end;
    } else {
      current += ch;
    }
  }
  if (current) out.push({ raw: current, quoted });
  return out;
}

/**
 * A pattern for the free-text terms of a search (as the server highlights
 * them in the message text: whole words, `word*` as a prefix, quoted phrases
 * as words in a row; negated terms and field filters left out). Null when the
 * query has no such terms.
 */
export function searchTermPattern(query: string): RegExp | null {
  const alternatives = new Set<string>();
  let negateNext = false;
  for (const { raw, quoted } of queryWords(query)) {
    if (!quoted && ["OR", "AND", "||", "&&"].includes(raw)) continue;
    if (!quoted && raw === "NOT") {
      negateNext = true;
      continue;
    }
    let s = raw.replace(/^\(+/, "").replace(/\)+$/, "").replace(/^\+/, "");
    const negated = negateNext || s.startsWith("-") || s.startsWith("!");
    negateNext = false;
    if (negated) continue;
    s = s.replace(/\^[\d.]+$/, "");
    const op = s.match(/^([A-Za-z]+):(.+)$/);
    if (op && NON_TEXT_OPERATORS.has(op[1].toLowerCase())) continue;
    const prefix = /\*+$/.test(s);
    const terms = words(s.replace(/\*+$/, ""));
    if (terms.length === 0) continue;
    const body = terms.map(escapeRegExp).join(NON_WORD);
    alternatives.add(`(?<!${WORD_CHAR})${body}${prefix ? `${WORD_CHAR}*` : `(?!${WORD_CHAR})`}`);
  }
  if (alternatives.size === 0) return null;
  // Longer alternatives first, so a phrase wins over its own words.
  const sorted = [...alternatives].sort((a, b) => b.length - a.length);
  return new RegExp(sorted.join("|"), "giu");
}

/** Where `pattern` matches in `text`, as ranges. */
export function matchRanges(text: string, pattern: RegExp | null | undefined, max = 1000): [number, number][] {
  if (!pattern || !text) return [];
  const re = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) {
    if (m[0].length === 0 || m.index === undefined) continue;
    out.push([m.index, m.index + m[0].length]);
    if (out.length >= max) break;
  }
  return out;
}

/** Marks put into a message by [`markSearchTerms`]. */
const HIT_ATTR = "data-rave-search-hit";
/** Elements whose text is not shown (or not plain text). */
const SKIP_PARENTS = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEXTAREA", "TITLE", "TEMPLATE", "OPTION"]);
const MAX_MARKS = 500;
const MAX_TEXT_NODES = 20000;

/** Take out marks put in before (their text stays). */
export function clearSearchMarks(root: Element): void {
  for (const mark of [...root.querySelectorAll(`mark[${HIT_ATTR}]`)]) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

/**
 * Wrap the search terms in a rendered message in `<mark>`. Works on the
 * document's text nodes (split, wrapped with elements made by the DOM): no
 * HTML is parsed or built, so the message's markup cannot change meaning.
 * Returns the number of marks.
 */
export function markSearchTerms(root: Element, pattern: RegExp | null): number {
  clearSearchMarks(root);
  if (!pattern) return 0;
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || SKIP_PARENTS.has(parent.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n && nodes.length < MAX_TEXT_NODES; n = walker.nextNode()) nodes.push(n as Text);
  let count = 0;
  for (const node of nodes) {
    if (count >= MAX_MARKS) break;
    const ranges = matchRanges(node.data, pattern, MAX_MARKS - count);
    // From the end, so earlier offsets stay valid.
    for (let i = ranges.length - 1; i >= 0; i--) {
      const [s, e] = ranges[i];
      const hit = node.splitText(s);
      hit.splitText(e - s);
      const mark = doc.createElement("mark");
      mark.setAttribute(HIT_ATTR, "");
      mark.style.setProperty("background-color", "#ffe066", "important");
      mark.style.setProperty("color", "#1a1a1a", "important");
      mark.style.setProperty("border-radius", "2px");
      hit.parentNode?.replaceChild(mark, hit);
      mark.appendChild(hit);
      count++;
    }
  }
  return count;
}
