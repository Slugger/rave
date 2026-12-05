"use client";

import { Star } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import type { Identity } from "@/types/identity";
import type { Route } from "./model";
import { useRouting } from "./RouteChip";

/**
 * A card's addresses in its summary line: how many (★ when the default is
 * among them), and those that leave by another route than the card's own
 * ("1 via Mailgun"), red when they cannot send.
 */
export function AddressSummary({ identities, ownRoute }: { identities: Identity[]; ownRoute: (route: Route) => boolean }) {
  const t = useTranslations("settings.accounts");
  const { route } = useRouting();
  if (identities.length === 0) return null;
  const notes = new Map<string, number>();
  let cannot = 0;
  for (const i of identities) {
    const r = route(i);
    if (ownRoute(r)) continue;
    if (r.kind === "none") {
      cannot++;
      continue;
    }
    const name = r.kind === "default" ? t("thisServer") : r.name;
    notes.set(name, (notes.get(name) ?? 0) + 1);
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5" data-testid="address-summary">
      <span className="inline-flex items-center gap-1">
        {t("addressCount", { count: identities.length })}
        {identities.some((i) => i.is_default) && <Star className="size-3 fill-primary text-primary" aria-label={t("defaultAddress")} />}
      </span>
      {[...notes].map(([name, count]) => (
        <span key={name}>· {t("viaNote", { count, name })}</span>
      ))}
      {cannot > 0 && <span className="text-destructive">· {t("cannotSendCount", { count: cannot })}</span>}
    </span>
  );
}
