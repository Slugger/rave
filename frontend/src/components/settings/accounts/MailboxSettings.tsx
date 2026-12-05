"use client";

import { useState } from "react";
import { Download, Inbox, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useExportNotice } from "@/hooks/useAdmin";
import { useIdentities } from "@/hooks/useIdentities";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { useTranslations } from "@/lib/i18n";
import { formatDate } from "../format";
import { emptyIdentity, IdentityForm, IdentityRow, useSaveIdentity } from "../Identities";
import { SettingsLoading, SettingsPage, SettingsSection, StatusBadge } from "../SettingsUi";

/**
 * Settings → Accounts → Your mailbox: the mailbox you sign in to Rave with,
 * and its addresses (identities that belong to no connected account), each
 * with sender name, signature, Reply-To and how it sends.
 */
export function MailboxSettings() {
  const t = useTranslations("settings.mailbox");
  const ti = useTranslations("settings.identities");
  const { data: identities, isLoading } = useIdentities();
  const accounts = useAuthStore((s) => s.accounts);
  const activeId = useAuthStore((s) => s.activeAccountId);
  const me = accounts.find((a) => a.id === activeId) ?? accounts[0];
  const [adding, setAdding] = useState(false);
  const { save, saving } = useSaveIdentity();
  // An administrator exported this mailbox: told here until dismissed.
  const exportNotice = useExportNotice();

  if (isLoading) return <SettingsLoading label={ti("loading")} />;
  const own = (identities ?? []).filter((i) => i.account_id == null);

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {exportNotice.exportedAt != null && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
          <Download className="size-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <p className="min-w-48 flex-1 text-sm">{t("exportNotice", { date: formatDate(exportNotice.exportedAt) })}</p>
          <Button variant="outline" size="sm" disabled={exportNotice.dismissing} onClick={exportNotice.dismiss}>
            {t("exportNoticeDismiss")}
          </Button>
        </div>
      )}
      <SettingsSection id="setting-mailbox" title={t("mailbox")}>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Inbox className="size-5" />
          </span>
          <div className="min-w-0 flex-1 basis-40">
            <div className="truncate text-sm font-medium">{me?.email ?? t("thisMailbox")}</div>
            {me?.imapHost && <div className="truncate text-xs text-muted-foreground">{t("server", { host: me.imapHost })}</div>}
          </div>
          <StatusBadge tone="ok">{t("signedIn")}</StatusBadge>
        </div>
        <p className="px-4 py-3 text-xs text-muted-foreground">
          {t.rich("signInHint", {
            link: (chunks) => (
              <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => useUiStore.getState().setSettingsTab("signin")}>
                {chunks}
              </button>
            ),
          })}
        </p>
      </SettingsSection>

      <SettingsSection
        id="setting-mailbox-addresses"
        title={t("addresses")}
        description={t("addressesDescription")}
        actions={
          !adding && (
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              {t("addAddress")}
            </Button>
          )
        }
      >
        {adding && (
          <div className="p-3">
            <IdentityForm initial={emptyIdentity} saving={saving} onCancel={() => setAdding(false)} onSave={(d) => save(null, d, null, () => setAdding(false))} />
          </div>
        )}
        {own.length === 0 && !adding ? (
          <p className="p-4 text-sm text-muted-foreground">{t("noAddresses")}</p>
        ) : (
          own.map((identity) => <IdentityRow key={identity.id} identity={identity} />)
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
