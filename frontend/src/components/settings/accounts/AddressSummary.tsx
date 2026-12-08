"use client";

import { Star } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import type { Identity } from "@/types/identity";
import type { Route } from "./model";
import { useRouting } from "./RouteChip";

/** The address table on top of the Accounts page. */
export const OVERVIEW_ID = "setting-accounts-overview";

/**
 * A card's addresses in its summary line: how many (★ when the default is
 * among them), and those that leave by another route than the card's own
 * ("1 via Mailgun"), red when they cannot send. The count is a link to the
 * address table on top (scrolled to and flashed), where they are managed.
 */
export function AddressSummary({ identities, ownRoute }: { identities: Identity[]; ownRoute: (route: Route) => boolean }) {
  const t = useTranslations("settings.accounts");
  const { route } = useRouting();
  const animationsOff = useUiStore((s) => s.effectiveAnimationMode === "off");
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
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => focusSettingsTarget(OVERVIEW_ID, !animationsOff)}
        title={t("showInOverview")}
        data-testid="address-summary-link"
      >
        {t("addressCount", { count: identities.length })}
        {identities.some((i) => i.is_default) && <Star className="size-3 fill-primary text-primary" aria-label={t("defaultAddress")} />}
        <span className="sr-only">: {t("showInOverview")}</span>
      </button>
      {[...notes].map(([name, count]) => (
        <span key={name}>· {t("viaNote", { count, name })}</span>
      ))}
      {cannot > 0 && <span className="text-destructive">· {t("cannotSendCount", { count: cannot })}</span>}
    </span>
  );
}
