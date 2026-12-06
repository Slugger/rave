"use client";

import { memo, useMemo, type MouseEvent } from "react";
import { linkify } from "@/lib/linkify";
import { openComposeFromMailto } from "@/hooks/useMailtoLaunch";
import { matchRanges } from "@/lib/highlight";
import { Highlighted } from "./Highlighted";

const linkClass = "text-primary underline underline-offset-2 break-all";

/** An address in a plain-text message: a new message in Rave, not the system's mail app. */
function openMailto(e: MouseEvent<HTMLAnchorElement>) {
  if (openComposeFromMailto(e.currentTarget.getAttribute("href") ?? "")) e.preventDefault();
}

/**
 * Plain text with its links clickable (see lib/linkify): web links open like
 * links in HTML mail (a new tab, no opener, no referrer; the Android app sends
 * them to the browser), addresses start a new message. Everything else stays
 * text: React escapes it, no HTML is parsed. `highlight`: search terms to
 * mark in the text.
 */
export const LinkifiedText = memo(function LinkifiedText({
  text,
  highlight,
}: {
  text: string;
  highlight?: RegExp | null;
}) {
  const pieces = useMemo(() => linkify(text), [text]);
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === "text" ? (
          highlight ? <Highlighted key={i} text={p.text} ranges={matchRanges(p.text, highlight)} /> : p.text
        ) : p.kind === "url" ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {p.text}
          </a>
        ) : (
          <a key={i} href={p.href} onClick={openMailto} className={linkClass}>
            {p.text}
          </a>
        ),
      )}
    </>
  );
});
