"use client";

import { Fragment, useMemo, type ReactNode } from "react";

/**
 * An event description as Google writes it (a little HTML: links, line breaks,
 * bold) or as plain text. Only text, line breaks, emphasis and http(s)/mailto
 * links are kept; nothing is injected as HTML. Bare URLs become links.
 */
export function EventDescription({ text }: { text: string }) {
  const nodes = useMemo(() => render(text), [text]);
  return <>{nodes}</>;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/g;
const BLOCKS = new Set(["P", "DIV", "LI", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "UL", "OL", "TABLE"]);

function safeHref(href: string | null): string | null {
  if (!href) return null;
  const h = href.trim();
  return /^(https?:|mailto:)/i.test(h) ? h : null;
}

function link(href: string, children: ReactNode, key: string) {
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline break-all">
      {children}
    </a>
  );
}

function linkify(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(link(m[0], m[0], `${key}u${i}`));
    last = i + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function render(text: string): ReactNode[] {
  if (!/<[a-z][\s\S]*>/i.test(text) || typeof DOMParser === "undefined") {
    return linkify(text, "t");
  }
  const doc = new DOMParser().parseFromString(text, "text/html");
  return walk(doc.body, "n", false);
}

function walk(node: Node, key: string, inLink: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  node.childNodes.forEach((child, idx) => {
    const k = `${key}.${idx}`;
    if (child.nodeType === Node.TEXT_NODE) {
      const t = child.textContent ?? "";
      out.push(...(inLink ? [t] : linkify(t, k)));
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const el = child as Element;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE") return;
    if (tag === "BR") {
      out.push("\n");
      return;
    }
    const inner = walk(el, k, inLink || tag === "A");
    if (tag === "A") {
      const href = safeHref(el.getAttribute("href"));
      out.push(href && !inLink ? link(href, inner, k) : <Fragment key={k}>{inner}</Fragment>);
    } else if (tag === "B" || tag === "STRONG") {
      out.push(<strong key={k}>{inner}</strong>);
    } else if (tag === "I" || tag === "EM") {
      out.push(<em key={k}>{inner}</em>);
    } else if (tag === "U") {
      out.push(<u key={k}>{inner}</u>);
    } else {
      out.push(<Fragment key={k}>{inner}</Fragment>);
      if (BLOCKS.has(tag)) out.push("\n");
    }
  });
  return out;
}

/** The description as editable plain text: links become "label (url)". */
export function descriptionToPlain(text: string): string {
  if (!/<[a-z][\s\S]*>/i.test(text) || typeof DOMParser === "undefined") return text;
  const doc = new DOMParser().parseFromString(text, "text/html");
  const parts: string[] = [];
  const visit = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        parts.push(child.textContent ?? "");
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const el = child as Element;
      if (el.tagName === "SCRIPT" || el.tagName === "STYLE") return;
      if (el.tagName === "BR") {
        parts.push("\n");
        return;
      }
      if (el.tagName === "A") {
        const label = (el.textContent ?? "").trim();
        const href = safeHref(el.getAttribute("href"));
        parts.push(href && label && label !== href ? `${label} (${href})` : href ?? label);
        return;
      }
      visit(el);
      if (BLOCKS.has(el.tagName)) parts.push("\n");
    });
  };
  visit(doc.body);
  return parts.join("").replace(/\n{3,}/g, "\n\n").trim();
}
