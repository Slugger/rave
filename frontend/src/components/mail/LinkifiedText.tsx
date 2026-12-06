"use client";

import { memo, useMemo, type MouseEvent } from "react";
import { linkify } from "@/lib/linkify";
import { openComposeFromMailto } from "@/hooks/useMailtoLaunch";

const linkClass = "text-primary underline underline-offset-2 break-all";

/** An address in a plain-text message: a new message in Rave, not the system's mail app. */
function openMailto(e: MouseEvent<HTMLAnchorElement>) {
  if (openComposeFromMailto(e.currentTarget.getAttribute("href") ?? "")) e.preventDefault();
}

/**
 * Plain text with its links clickable (see lib/linkify): web links open like
 * links in HTML mail (a new tab, no opener, no referrer; the Android app sends
 * them to the browser), addresses start a new message. Everything else stays
 * text: React escapes it, no HTML is parsed.
 */
export const LinkifiedText = memo(function LinkifiedText({ text }: { text: string }) {
  const pieces = useMemo(() => linkify(text), [text]);
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === "text" ? (
          p.text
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
