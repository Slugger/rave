"use client";

import { Children, type ReactNode } from "react";
import { useMailSource } from "@/hooks/useMailSources";
import { useTranslations } from "@/lib/i18n";
import { ProviderIcon } from "@/components/settings/accounts/ProviderIcon";

const ICON = "size-3.5 border-0 bg-transparent [&_svg]:size-3.5";

/*
 * The connected account an inbox message belongs to (`fetched_from`), shown
 * only with *Show the inbox by account* switched off: then it stands in for
 * the inbox's per-account entries. Only for an account that is configured
 * (hooks/useMailSources.ts), never the bare stored name: that could be a
 * header the sender wrote. The server sends `fetched_from` for inbox mail
 * only.
 */

/** In a message list row: the account's icon, its name in the tooltip. Nothing for direct mail. */
export function MailSourceIcon({ fetchedFrom }: { fetchedFrom?: string | null }) {
  // Most rows: nothing to look up, no subscription.
  return fetchedFrom ? <SourceIcon fetchedFrom={fetchedFrom} /> : null;
}

function SourceIcon({ fetchedFrom }: { fetchedFrom: string }) {
  const t = useTranslations("mailList");
  const source = useMailSource(fetchedFrom);
  if (!source) return null;
  const title = t("mailFor", { account: source.full });
  return (
    <span role="img" aria-label={title} title={title} data-testid="mail-source" className="flex shrink-0">
      <ProviderIcon provider={source.provider} className={ICON} />
    </span>
  );
}

/**
 * In the reading pane, at the right end of the From line: "via [icon] Gmail"
 * (the words around the account as the language orders them, left out on
 * phones, as there is no hover to show a tooltip; the name shortened when
 * the line is full). Nothing for direct mail.
 */
export function MailSourceLine({ fetchedFrom }: { fetchedFrom?: string | null }) {
  const t = useTranslations("reader");
  const tl = useTranslations("mailList");
  const source = useMailSource(fetchedFrom);
  if (!source) return null;
  const name = (chunks: ReactNode) => (
    <span className="flex min-w-0 shrink items-center gap-1">
      <ProviderIcon provider={source.provider} className={ICON} />
      <span className="truncate">{chunks}</span>
    </span>
  );
  // The message's own words ("via", "kautta") around the account: hidden on phones.
  const parts = Children.map(t.rich("headers.via", { account: source.label, name }), (part) =>
    typeof part === "string" ? <span className="hidden whitespace-pre md:inline">{part}</span> : part,
  );
  return (
    <span
      className="flex min-w-0 shrink items-center text-xs text-muted-foreground"
      title={tl("mailFor", { account: source.full })}
      data-testid="mail-source-line"
    >
      {parts}
    </span>
  );
}
