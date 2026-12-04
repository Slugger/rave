"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useFetchAccounts } from "@/hooks/useFetchAccounts";
import { useGoogleCalendars } from "@/hooks/useGoogleCalendars";
import { useIdentities } from "@/hooks/useIdentities";
import { useServerCapability } from "@/hooks/usePgp";
import { translate, useTranslations } from "@/lib/i18n";
import { SettingsLoading, SettingsPage, SettingsSection } from "../SettingsUi";
import { AccountCard } from "./AccountCard";
import { AddAccountForm } from "./AddAccountForm";
import { connectedAccounts, type AccountsContext } from "./model";

/** Back from a provider's sign-in: `?fetch_oauth=<outcome>` (mail) or `?google=<outcome>` (calendar). */
const MAIL_OUTCOMES = {
  connected: ["oauthConnected", "success"],
  cancelled: ["oauthCancelled", "error"],
  expired: ["oauthExpired", "error"],
  imap: ["oauthImap", "error"],
  limit: ["oauthLimit", "error"],
  unavailable: ["oauthFailed", "error"],
  failed: ["oauthFailed", "error"],
} as const;

const CALENDAR_OUTCOMES = {
  connected: ["outcomeConnected", "success"],
  cancelled: ["outcomeCancelled", "error"],
  expired: ["outcomeExpired", "error"],
  failed: ["outcomeFailed", "error"],
  unavailable: ["outcomeUnavailable", "error"],
} as const;

/** Say how a sign-in went, then drop the note from the URL. Returns whether there was one. */
function announceOutcome(): boolean {
  const mail = window.location.search.match(/[?&]fetch_oauth=(\w+)/);
  const calendar = window.location.search.match(/[?&]google=(\w+)/);
  if (!mail && !calendar) return false;
  const [key, kind] = mail
    ? (MAIL_OUTCOMES[mail[1] as keyof typeof MAIL_OUTCOMES] ?? MAIL_OUTCOMES.failed)
    : (CALENDAR_OUTCOMES[calendar![1] as keyof typeof CALENDAR_OUTCOMES] ?? CALENDAR_OUTCOMES.failed);
  const text = translate(mail ? "settings.otherAccounts" : "settings.calendars")(key);
  if (kind === "success") toast.success(text);
  else toast.error(text);
  history.replaceState(null, "", window.location.pathname + window.location.hash);
  return true;
}

/**
 * Settings → Accounts → Connected accounts: one card per account (Gmail, a
 * work account, Outlook...) with its services: mail in and out, its sender
 * identity, its calendar; and adding one.
 */
export function ConnectedAccountsSettings() {
  const t = useTranslations("settings.accounts");
  const fetchEnabled = useServerCapability("fetch_accounts", false);
  const identitySmtp = useServerCapability("identity_smtp", false);
  const fetch = useFetchAccounts();
  const identities = useIdentities();
  const google = useGoogleCalendars();
  const [adding, setAdding] = useState(false);
  const refetchCalendars = google.refetch;

  useEffect(() => {
    if (!announceOutcome()) return;
    // A first calendar sync runs in the background; show its calendars when they arrive.
    const t1 = setTimeout(() => void refetchCalendars(), 3000);
    const t2 = setTimeout(() => void refetchCalendars(), 10000);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [refetchCalendars]);

  const loading = (fetchEnabled && fetch.isLoading) || identities.isLoading || google.isLoading;
  if (loading) return <SettingsLoading label={t("loading")} />;

  const ctx: AccountsContext = {
    fetchEnabled: fetchEnabled && !fetch.isError,
    identitySmtp,
    lmtp: fetch.data?.lmtp ?? false,
    allowPlain: fetch.data?.allow_plain ?? false,
    oauth: fetch.data?.oauth ?? [],
    googleConfigured: google.data?.configured ?? false,
  };
  const accounts = connectedAccounts(fetchEnabled ? (fetch.data?.accounts ?? []) : [], identities.data ?? [], google.data?.accounts ?? []);
  const canAdd = ctx.fetchEnabled || ctx.googleConfigured;

  return (
    <SettingsPage
      title={t("title")}
      description={t("description")}
      actions={
        canAdd &&
        !adding && (
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            {t("addAccount")}
          </Button>
        )
      }
    >
      {fetch.isError && fetchEnabled && <p className="text-sm text-destructive">{t("loadFailed")}</p>}
      {adding && <AddAccountForm ctx={ctx} onDone={() => setAdding(false)} />}
      <SettingsSection id="setting-connected-accounts" title={t("connected")} card={false}>
        {accounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t("none")}</div>
        ) : (
          <div className="space-y-4">
            {accounts.map((a) => (
              <AccountCard key={a.key} account={a} ctx={ctx} />
            ))}
          </div>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
