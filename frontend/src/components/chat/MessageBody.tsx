"use client";

import { useMemo } from "react";
import { sanitizeChatHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";

/** Formatting for the few tags chat HTML keeps (lib/sanitize: sanitizeChatHtml). */
const HTML_CLASS = cn(
  "break-words [&_a]:underline [&_a]:underline-offset-2",
  "[&_pre]:my-1 [&_pre]:max-w-full [&_pre]:whitespace-pre-wrap [&_pre]:break-words [&_pre]:rounded-md [&_pre]:bg-black/10 [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-xs dark:[&_pre]:bg-white/10",
  "[&_code]:font-mono [&_code]:text-[0.9em] [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-black/10 [&_:not(pre)>code]:px-1 dark:[&_:not(pre)>code]:bg-white/10",
  "[&_blockquote]:border-l-2 [&_blockquote]:border-current/40 [&_blockquote]:pl-2 [&_blockquote]:opacity-90",
  "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-0.5",
  "[&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold",
);

/**
 * A chat message's text: its Matrix HTML when it has some (sanitized with a
 * strict allow-list), else the plain body with its line breaks.
 */
export function MessageBody({ body, formatted }: { body: string; formatted?: string | null }) {
  const html = useMemo(() => (formatted ? sanitizeChatHtml(formatted) : null), [formatted]);
  if (html !== null && html.trim() !== "") {
    return <div className={HTML_CLASS} data-testid="chat-html" dangerouslySetInnerHTML={{ __html: html }} />;
  }
  return <div className="whitespace-pre-wrap break-words">{body}</div>;
}
