"use client";

import { useFetchAccounts, type FetchAccount } from "@/hooks/useFetchAccounts";
import { useServerCapability } from "@/hooks/usePgp";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { Identity } from "@/types/identity";
import { routeOf, type Route } from "./model";

/** What deciding an address's route needs: the server's capabilities and the connected accounts. */
export function useRouting(): { identitySmtp: boolean; smtpDefault: boolean; mail: FetchAccount[]; route: (i: Identity) => Route } {
  const identitySmtp = useServerCapability("identity_smtp", false);
  // While loading, assume there is one: no red flash on servers that have it.
  const smtpDefault = useServerCapability("smtp_default", true);
  const fetchEnabled = useServerCapability("fetch_accounts", false);
  const { data } = useFetchAccounts({ enabled: fetchEnabled, poll: false });
  const mail = fetchEnabled ? (data?.accounts ?? []) : [];
  // With sending through other servers off, every address uses the default server.
  const route = (i: Identity) => routeOf(identitySmtp ? i : { ...i, smtp: null }, mail, smtpDefault);
  return { identitySmtp, smtpDefault, mail, route };
}

/** The route in words: "via Gmail", "via smtp.mailgun.org (user)" (`detail`) or "via Mailgun", "via this server", "cannot send yet". */
export function useRouteLabel(): (route: Route, detail?: boolean) => string {
  const t = useTranslations("settings.accounts");
  return (route, detail = false) => {
    switch (route.kind) {
      case "default":
        return t("viaThisServer");
      case "none":
        return t("cannotSend");
      case "account":
        return t("viaAccount", { name: route.name });
      case "custom":
        return detail ? t("viaServer", { host: route.host, user: route.username }) : t("viaAccount", { name: route.name });
    }
  };
}

/**
 * How an address sends, as a chip: muted for a route, red for "cannot send
 * yet". With `onClick` it is the button that opens the Send-through form.
 */
export function RouteChip({
  route,
  email,
  detail = false,
  expanded,
  onClick,
}: {
  route: Route;
  email: string;
  detail?: boolean;
  expanded?: boolean;
  onClick?: () => void;
}) {
  const t = useTranslations("settings.accounts");
  const label = useRouteLabel()(route, detail);
  const none = route.kind === "none";
  const className = cn(
    "inline-flex max-w-full items-center break-words rounded-full px-2 py-0.5 text-left text-xs font-medium",
    none ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
    onClick && "hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
  );
  // The short label in the chip, the full route (server and login) on hover.
  const full = useRouteLabel()(route, true);
  const title = none ? t("cannotSendTitle") : full !== label ? full : undefined;
  if (!onClick) {
    return (
      <span className={className} title={title} data-testid="route-chip" data-route={route.kind}>
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={className}
      title={title}
      onClick={onClick}
      aria-expanded={expanded}
      aria-label={t("changeRoute", { email, route: label })}
      data-testid="route-chip"
      data-route={route.kind}
    >
      {label}
    </button>
  );
}
