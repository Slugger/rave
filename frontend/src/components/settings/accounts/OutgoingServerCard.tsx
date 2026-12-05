"use client";

import { Send } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { focusSettingsTarget } from "@/lib/settingsTarget";
import { useUiStore } from "@/stores/useUiStore";
import { CardShell, ServiceChip } from "./CardShell";
import type { OutgoingServer } from "./model";

/** The addresses an outgoing server is used by, as links to their rows. */
function UsedBy({ server }: { server: OutgoingServer }) {
  const t = useTranslations("settings.accounts");
  const animationsOff = useUiStore((s) => s.effectiveAnimationMode === "off");
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground" data-testid="used-by">
      <span>{t("usedBy")}</span>
      {server.identities.map((i, n) => (
        <span key={i.id}>
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => focusSettingsTarget(`address-${i.id}`, !animationsOff)}>
            {i.email}
          </button>
          {n < server.identities.length - 1 && ","}
        </span>
      ))}
    </p>
  );
}

/**
 * An outgoing (SMTP) server, made from the addresses that send through it
 * (one per host and login): read-only, each address keeps its own login and
 * is changed with Send through on its row.
 */
export function OutgoingServerCard({ server, open, onToggle }: { server: OutgoingServer; open: boolean; onToggle: () => void }) {
  const t = useTranslations("settings.accounts");
  return (
    <CardShell
      cardKey={server.key}
      label={server.name}
      open={open}
      onToggle={onToggle}
      icon={
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-background text-muted-foreground">
          <Send className="size-4.5" />
        </span>
      }
      title={server.name}
      subtitle={t("outgoingSummary", { host: server.host, user: server.username })}
      summary={
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <ServiceChip tone="ok">{t("chipSending")}</ServiceChip>
            <span className="text-xs text-muted-foreground">{t("addressCount", { count: server.identities.length })}</span>
          </div>
          <UsedBy server={server} />
        </>
      }
    >
      <div className="space-y-1 border-t border-border p-4 text-xs text-muted-foreground">
        <p>{t("outgoingServer")}: {server.host} ({server.username})</p>
        <p>{t("outgoingHint")}</p>
      </div>
    </CardShell>
  );
}
